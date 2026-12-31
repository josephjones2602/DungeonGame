/**
 * Intuitive-mechanics rework: progressive unlocks, one objective,
 * contextual room menu, plain resources, self-explaining failure —
 * plus a scripted new-player flow that uses ONLY the contextual
 * verb (ghost = dig, room menu = defend) from a fresh dungeon to
 * the first party, mirroring what point+trigger does in VR/desktop.
 */
import { describe, expect, it } from 'vitest';
import { createGameEngine } from '../src/game/engine';
import {
  affordabilityText,
  contextualRoomMenu,
  costText,
  emissionMeter,
  explainRefusal,
  isUnlocked,
  objectiveFor,
  partyIntentLabel,
  plainText,
  roomPurpose,
  unlocksFor,
} from '../src/game/ux';
import { fixtureCharacter, fixtureStorylet, tickSeconds } from './helpers';

function freshEngine(seed = 7) {
  return createGameEngine({
    seed,
    characters: [fixtureCharacter()],
    storylets: [fixtureStorylet()],
  });
}

/** Dig the first diggable ghost, exactly like trigger on a ghost. */
function digFirstGhost(engine: ReturnType<typeof freshEngine>, optionId = 'build_corridor') {
  for (const candidate of engine.candidateCells(0)) {
    for (let reroll = 0; reroll < 60; reroll++) {
      if (engine.canBuildAt(optionId, candidate.x, candidate.z, { reroll }).ok) {
        return engine.buildAt(optionId, candidate.x, candidate.z, { reroll });
      }
    }
  }
  return { ok: false, message: 'no diggable ghost' };
}

describe('progressive unlocks', () => {
  it('fresh dungeon: dig only, everything else explains its unlock', () => {
    const state = freshEngine().getState();
    const unlocks = unlocksFor(state);
    expect(unlocks.filter((u) => u.unlocked).map((u) => u.id)).toEqual(['dig']);
    for (const locked of unlocks.filter((u) => !u.unlocked)) {
      expect(locked.unlockHint).toMatch(/Unlocks/);
    }
    expect(isUnlocked(state, 'defend')).toBe(false);
    expect(isUnlocked(state, 'prestige')).toBe(false);
  });

  it('veteran save state derives unlocks from progress (nothing lost)', () => {
    const engine = createGameEngine({
      seed: 3,
      characters: [fixtureCharacter()],
      storylets: [fixtureStorylet()],
      initialOverrides: { mana: 500, dp: 100, dungeonDiscovered: true, manaSpentTotal: 450 },
    });
    const state = engine.getState();
    // Level derives from mana spent; discovered + spent unlocks most.
    expect(isUnlocked(state, 'speak')).toBe(true);
    expect(isUnlocked(state, 'guild')).toBe(true);
    expect(isUnlocked(state, 'prestige')).toBe(true);
  });
});

describe('objective chain + plain resources', () => {
  it('fresh objective is dig, with mana explained', () => {
    const state = freshEngine().getState();
    const objective = objectiveFor(state);
    expect(objective.id).toBe('dig_first');
    expect(objective.detail).toMatch(/Mana pays for digging/);
    expect(emissionMeter(state).label).toMatch(/Undiscovered 0\/67/);
    expect(costText(10, 3)).toBe('10 mana · 3 Dread');
    expect(plainText('costs 8 mana / 3 DP')).toBe('costs 8 mana / 3 Dread');
  });

  it('unaffordable explains need + refill time; refusals carry remedies', () => {
    const state = freshEngine().getState();
    const text = affordabilityText(state, 100, 50);
    expect(text).toMatch(/need \d+ more mana \(~\d+s/);
    expect(text).toMatch(/Dread/);
    expect(explainRefusal('Not enough resources: a trap costs 8 mana / 3 DP.', state)).toMatch(
      /Dread refill/,
    );
    expect(explainRefusal('Room is locked: adventurers near.', state)).toMatch(/deeper room/);
  });

  it('room purposes are plain; party intent is readable', () => {
    expect(roomPurpose('spawner_den').plainName).toBe('Monster Den');
    expect(roomPurpose('treasure_vault').effect).toMatch(/draws parties deeper/);
    const engine = freshEngine();
    const state = engine.getState();
    expect(state.intruders).toHaveLength(0);
    expect(
      partyIntentLabel({
        goal: 'flee',
        hp: 2,
        maxHp: 10,
        threatLevel: 1,
      } as never),
    ).toMatch(/Fleeing — point \+ trigger to spare/);
  });
});

describe('new-player flow via contextual verb only', () => {
  it('dig → defend via room menu → discovery objective → first party', () => {
    const engine = freshEngine(11);
    expect(objectiveFor(engine.getState()).id).toBe('dig_first');

    // 1. Trigger on a glowing ghost digs.
    const dug = digFirstGhost(engine);
    expect(dug.ok).toBe(true);
    tickSeconds(engine, 30); // excavation completes
    let state = engine.getState();
    expect(isUnlocked(state, 'defend')).toBe(true);
    expect(objectiveFor(state).id).toBe('place_defense');

    // 2. Trigger on the dug room opens its menu; choose the trap.
    const room = state.rooms.find((r) => r.id === dug.roomId) ?? state.rooms.at(-1)!;
    const menu = contextualRoomMenu(state, room, {
      trapCostText: costText(8, 3),
      monsterLabel: 'Slime',
      monsterCostText: costText(10, 3),
    });
    expect(menu[0].id).toBe('place_trap');
    expect(menu.map((m) => m.id)).toContain('spawn_monster');
    expect(menu.map((m) => m.id)).toContain('change_purpose');
    // Wait for Dread/mana refill if needed, like a player would.
    for (let t = 0; t < 180 && !engine.placeTrap(room.id).ok; t++) engine.tick(1);
    state = engine.getState();
    expect(state.rooms.find((r) => r.id === room.id)?.traps).toBeGreaterThan(0);

    // 3. Objective now teaches discovery: spend 67, parties come.
    expect(objectiveFor(state).id).toBe('be_discovered');
    expect(objectiveFor(state).progress).toMatch(/\/67/);

    // Keep digging (contextual verb) until discovered.
    for (let i = 0; i < 12 && !engine.getState().dungeonDiscovered; i++) {
      const result = digFirstGhost(engine);
      if (!result.ok) tickSeconds(engine, 20);
      tickSeconds(engine, 15);
    }
    state = engine.getState();
    expect(state.dungeonDiscovered).toBe(true);
    expect(isUnlocked(state, 'speak')).toBe(true);
    expect(isUnlocked(state, 'guild')).toBe(true);
    expect(['first_party', 'survive_party', 'spare_fleeing']).toContain(objectiveFor(state).id);

    // 4. First party arrives (guaranteed ≤75s after discovery).
    let arrived = false;
    for (let t = 0; t < 240 && !arrived; t++) {
      engine.tick(1);
      arrived = engine.getState().intruders.some((i) => i.alive && !i.isVisitor);
    }
    expect(arrived).toBe(true);
    const objective = objectiveFor(engine.getState());
    expect(['survive_party', 'spare_fleeing']).toContain(objective.id);
    const intruder = engine.getState().intruders.find((i) => i.alive && !i.isVisitor)!;
    expect(partyIntentLabel(intruder)).toMatch(/Threat|Fleeing|Enforcement/);
  }, 60_000);
});
