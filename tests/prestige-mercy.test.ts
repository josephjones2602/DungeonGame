import { describe, expect, it } from 'vitest';
import { Bot } from '../scripts/balance/harness';
import { createGameEngine } from '../src/game/engine';
import { isMercySpared } from '../src/game/mercy';
import { levelScaledDpCost, levelScaledManaCost, prestigeNextCost } from '../src/game/prestige';
import { parseSave, serializeSave } from '../src/game/save';
import { DEFAULT_SETTINGS } from '../src/game/settings';
import { buildStatScreen } from '../src/game/statScreen';
import { bindingForKey } from '../src/scene/keymap';
import { createChainFixtures, tickSeconds } from './helpers';

const { intruder, monster, engineWith } = createChainFixtures({ sharedCounter: true });

describe('level-scaled costs', () => {
  it('level 1 is exactly catalog price; scaling is gentle and monotonic', () => {
    expect(levelScaledManaCost(10, 1)).toBe(10); // first corridor
    expect(levelScaledDpCost(0, 9)).toBe(0);
    expect(levelScaledManaCost(0, 9)).toBe(0);
    expect(levelScaledManaCost(10, 5)).toBe(14); // ceil(10*1.32)
    expect(levelScaledManaCost(10, 10)).toBe(18); // ceil(10*1.72)
    expect(levelScaledDpCost(10, 10)).toBe(14); // ceil(10*1.36)
    for (let level = 2; level <= 12; level++) {
      expect(levelScaledManaCost(25, level)).toBeGreaterThanOrEqual(
        levelScaledManaCost(25, level - 1),
      );
    }
  });

  it('bare start intact: 12 mana, first corridor preview 10 at level 1', () => {
    const engine = createGameEngine({ seed: 7 });
    const state = engine.getState();
    expect(state.mana).toBe(12);
    expect(state.dungeonLevel).toBe(1);
    expect(state.prestige.totalSpent).toBe(0);
    expect(state.mercy.stance).toBe(false);
    // Some anchor/reroll offers the 10-mana minimum corridor.
    let found = false;
    for (const cell of engine.candidateCells()) {
      for (let reroll = 0; reroll < 8; reroll++) {
        if (engine.footprintFor('build_corridor', cell.x, cell.z, { reroll }).manaCost === 10) {
          found = true;
        }
      }
    }
    expect(found).toBe(true);
  });

  it('ghost preview, canBuildAt, and charged cost agree at level 6', () => {
    const engine = engineWith({ mana: 5000, dp: 5000, manaSpentTotal: 1000 });
    expect(engine.getState().dungeonLevel).toBe(6);
    const cell = engine
      .candidateCells()
      .find((c) => engine.canBuildAt('build_corridor', c.x, c.z).ok);
    if (!cell) throw new Error('no buildable candidate cell');
    const preview = engine.footprintFor('build_corridor', cell.x, cell.z);
    const check = engine.canBuildAt('build_corridor', cell.x, cell.z);
    expect(check.manaCost).toBe(preview.manaCost);
    expect(check.dpCost).toBe(preview.dpCost);
    const before = engine.getState().mana;
    const built = engine.buildAt('build_corridor', cell.x, cell.z);
    expect(built.ok).toBe(true);
    expect(built.manaCost).toBe(preview.manaCost);
    expect(before - engine.getState().mana).toBe(preview.manaCost);
  });

  it('trap/spawn/reshape/combine charges scale with level', () => {
    const engine = engineWith({
      mana: 5000,
      dp: 5000,
      manaSpentTotal: 800, // level 5: mana x1.32, DP x1.16
      discoveredElements: ['torch_flame', 'slime_core'],
    });
    expect(engine.getState().dungeonLevel).toBe(5);
    // Past the free-experimentation window, reshape charges apply.
    const seasoned = structuredClone(engine.getState());
    seasoned.pacing.firstPartyArrived = true;
    engine.loadState(seasoned);
    let before = engine.getState().mana;
    expect(engine.placeTrap('room_c').ok).toBe(true);
    expect(before - engine.getState().mana).toBe(15); // trap mana+legacy dp, one resource
    before = engine.getState().mana;
    expect(engine.spawnMonster('slime', 'room_c').ok).toBe(true);
    expect(before - engine.getState().mana).toBe(levelScaledManaCost(12, 5));
    before = engine.getState().mana;
    expect(engine.repurposeRoom('room_d', 'build_library').ok).toBe(true);
    expect(before - engine.getState().mana).toBeGreaterThan(0);
    const combo = engine.combine(['torch_flame', 'slime_core'], 'room_c');
    expect(combo.ok).toBe(true);
    expect(combo.result?.manaCost).toBeGreaterThan(0);
    // Stat screen shows scaled element costs.
    const screen = buildStatScreen(engine.getState());
    const section = screen.sections.find((s) => s.heading === 'Organ Growth & Mercy');
    expect(section?.lines.join('\n')).toMatch(/Level-scaled costs at dungeon level 5/);
  });
});

describe('prestige spending', () => {
  it('escalates 1.65x per tier and does not count toward mana spent/level', () => {
    expect(prestigeNextCost('wisp_regalia', 0)).toBe(100);
    expect(prestigeNextCost('wisp_regalia', 1)).toBe(165);
    expect(prestigeNextCost('wisp_regalia', 2)).toBe(270);
    const engine = engineWith({ mana: 5000, dp: 0, manaSpentTotal: 150 });
    const before = engine.getState().manaSpentTotal;
    expect(engine.purchasePrestige('core_sanctum').ok).toBe(true);
    const state = engine.getState();
    expect(state.prestige.tiers.core_sanctum).toBe(1);
    expect(state.prestige.totalSpent).toBe(180);
    expect(state.manaSpentTotal).toBe(before); // pure sink, no level farming
    expect(state.coreMaxHp).toBe(155);
    // Next tier is dearer.
    const manaBefore = state.mana;
    expect(engine.purchasePrestige('core_sanctum').ok).toBe(true);
    expect(manaBefore - engine.getState().mana).toBe(prestigeNextCost('core_sanctum', 1));
  });

  it('refuses when unaffordable; monument grants reputation; lens gates bias', () => {
    const poor = engineWith({ mana: 50 });
    expect(poor.purchasePrestige('core_sanctum').ok).toBe(false);
    expect(poor.cycleEmissionBias().ok).toBe(false);
    const engine = engineWith({ mana: 5000, reputation: 10 });
    expect(engine.purchasePrestige('village_monument').ok).toBe(true);
    expect(engine.getState().reputation).toBe(12);
    expect(engine.purchasePrestige('emission_lens').ok).toBe(true);
    expect(engine.cycleEmissionBias().ok).toBe(true);
    expect(engine.getState().prestige.emissionBias).toBe(1);
    expect(engine.cycleEmissionBias().ok).toBe(true);
    expect(engine.getState().prestige.emissionBias).toBe(-1);
  });

  it('persists through save round-trip; v2 saves migrate with defaults', () => {
    const engine = engineWith({ mana: 5000 });
    engine.purchasePrestige('trap_masterwork');
    engine.setMercyStance(true);
    const parsed = parseSave(serializeSave(engine.getState(), DEFAULT_SETTINGS));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) throw new Error(parsed.message);
    expect(parsed.envelope.state.prestige.tiers.trap_masterwork).toBe(1);
    expect(parsed.envelope.state.mercy.stance).toBe(true);
    // v2-shaped: strip prestige/mercy.
    const v2 = JSON.parse(JSON.stringify(engine.getState())) as Record<string, unknown>;
    delete v2.prestige;
    delete v2.mercy;
    const migrated = parseSave(
      JSON.stringify({ version: 2, savedAt: new Date().toISOString(), state: v2 }),
    );
    expect(migrated.ok).toBe(true);
    if (!migrated.ok) throw new Error(migrated.message);
    expect(migrated.migrated).toBe(true);
    expect(migrated.envelope.state.prestige.totalSpent).toBe(0);
    expect(migrated.envelope.state.mercy.stance).toBe(false);
  });
});

describe('spare the fleeing', () => {
  it('keymap: Z spares, Shift+Z stance, ; buys prestige, Shift+; lens', () => {
    expect(bindingForKey('KeyZ', false)?.id).toBe('mercy-spare');
    expect(bindingForKey('KeyZ', true)?.id).toBe('mercy-stance');
    expect(bindingForKey('Semicolon', false)?.id).toBe('prestige-buy');
    expect(bindingForKey('Semicolon', true)?.id).toBe('emission-bias');
    expect(bindingForKey('Comma', false)?.id).toBe('prestige-prev');
    expect(bindingForKey('Period', false)?.id).toBe('prestige-next');
  });

  it('monsters break off spared fleeing and retarget non-fleeing', () => {
    const fleeing = intruder({
      name: 'Fleeing Fran',
      goal: 'flee',
      hp: 50,
      partyId: 'party_flee',
      partyName: 'Fran Party',
    });
    const fighting = intruder({
      name: 'Fighting Fred',
      goal: 'core',
      hp: 500,
      maxHp: 500,
      partyId: 'party_fight',
      partyName: 'Fred Party',
    });
    const engine = engineWith({
      intruders: [fleeing, fighting],
      monsters: [monster()],
      manaSpentTotal: 100,
      dungeonDiscovered: true,
      guild: { rulesKnown: true },
    });
    expect(engine.spareFleeing().ok).toBe(true);
    expect(isMercySpared(engine.getState(), engine.getState().intruders[0])).toBe(true);
    tickSeconds(engine, 6);
    const state = engine.getState();
    const fran = state.intruders.find((i) => i.name === 'Fleeing Fran');
    const fred = state.intruders.find((i) => i.name === 'Fighting Fred');
    expect(fran?.hp).toBe(50); // untouched by the monster
    expect(fred?.hp).toBeLessThan(500); // retargeted
    expect(state.guild.breaches).not.toContain('fleeing_mercy');
  });

  it('traps do not trigger on spared fleeing; stance auto-spares', () => {
    const fleeing = intruder({
      name: 'Trap Runner',
      goal: 'flee',
      hp: 80,
      roomId: 'room_c',
      pos: { x: 3, z: 0 },
      partyId: 'party_trap',
      partyName: 'Trap Party',
    });
    const rooms = engineWith({}).getState().rooms;
    for (const room of rooms) if (room.id === 'room_b') room.traps = 3;
    const engine = engineWith({
      rooms,
      intruders: [fleeing],
      manaSpentTotal: 100,
      dungeonDiscovered: true,
    });
    expect(engine.setMercyStance(true).ok).toBe(true);
    tickSeconds(engine, 20);
    const state = engine.getState();
    const runner = state.intruders.find((i) => i.name === 'Trap Runner');
    // Walked room_c -> room_b (3 traps) -> ... -> out, unbitten.
    expect(runner?.hp).toBe(80);
    expect(runner?.alive).toBe(false); // left through the gate
    expect(state.deedStats.sparedParties).toBe(1);
    expect(state.reputation).toBeGreaterThan(0); // spared_party
  });

  it('spared party grants reputation once, no breach, still reports', () => {
    const members = [0, 1, 2].map((n) =>
      intruder({
        name: `Runner ${n}`,
        goal: 'flee',
        hp: 60,
        roomId: 'room_a',
        pos: { x: 1, z: 0 },
        partyId: 'party_runners',
        partyName: 'Runners',
      }),
    );
    const engine = engineWith({
      intruders: members,
      manaSpentTotal: 100,
      dungeonDiscovered: true,
      reputation: 0,
      guild: { rulesKnown: true },
    });
    engine.spareFleeing('party_runners');
    tickSeconds(engine, 30);
    const state = engine.getState();
    expect(state.intruders.every((i) => !i.alive)).toBe(true);
    expect(state.reputation).toBe(3); // spared_party once, not per head
    expect(state.guild.breaches).toEqual([]);
    expect(state.deedStats.sparedParties).toBe(1);
    expect(state.deedStats.fleeingKills).toBe(0);
  });

  it('without mercy, slaughter is unchanged: fleeing can be killed + breach', () => {
    const fleeing = intruder({
      name: 'Doomed Runner',
      goal: 'flee',
      hp: 5,
      maxHp: 5,
      partyId: 'party_doomed',
      partyName: 'Doomed',
    });
    const engine = engineWith({
      intruders: [fleeing],
      monsters: [monster()],
      manaSpentTotal: 100,
      dungeonDiscovered: true,
      guild: { rulesKnown: true },
    });
    tickSeconds(engine, 10);
    const state = engine.getState();
    expect(state.deedStats.fleeingKills).toBe(1);
    expect(state.guild.breaches).toContain('fleeing_mercy');
  });

  it('click-manipulate spare verb spares the party', () => {
    const fleeing = intruder({ goal: 'flee', partyId: 'party_click', partyName: 'Clickers' });
    const engine = engineWith({ intruders: [fleeing] });
    const result = engine.manipulate({
      kind: 'adventurer',
      id: fleeing.id,
      action: 'spare',
    });
    expect(result.ok).toBe(true);
    expect(engine.getState().intruders[0].mercySpared).toBe(true);
  });

  it('balance bots: legal enables mercy stance; surplus buys prestige', () => {
    const engine = engineWith({ mana: 2000, dp: 500, manaSpentTotal: 1000 });
    const legal = new Bot('legal', () => 0.5);
    legal.decide(engine);
    expect(engine.getState().mercy.stance).toBe(true);
    tickSeconds(engine, 1);
    legal.decide(engine);
    legal.decide(engine);
    expect(engine.getState().prestige.totalSpent).toBeGreaterThan(0);
  });
});
