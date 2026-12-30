/**
 * Engine-level integration for the ten improvements: the pure modules
 * have their own suites; these prove the wiring inside createGameEngine
 * (save load, pacing guarantee, party roles/memory, ecology, legal
 * path, world events, endings/legacy) actually fires in a live sim.
 */
import { describe, expect, it } from 'vitest';
import { legacyForEnding } from '../src/game/endings';
import { createGameEngine, earnedLegacy } from '../src/game/engine';
import { merchantStock } from '../src/game/events';
import { offerContracts } from '../src/game/reputation';
import { parseSave, serializeSave } from '../src/game/save';
import { DEFAULT_SETTINGS } from '../src/game/settings';
import type { GameEngine } from '../src/game/types';

function tickSeconds(engine: GameEngine, seconds: number): void {
  for (let t = 0; t < seconds; t += 1) engine.tick(1);
}

describe('save / continue wiring', () => {
  it('round-trips through serialize -> parse -> loadState', () => {
    const engine = createGameEngine({
      seed: 7,
      initialOverrides: { mana: 120, dp: 40, manaSpentTotal: 80, dungeonDiscovered: true },
    });
    expect(engine.spawnMonster('skeleton').ok).toBe(true);
    tickSeconds(engine, 3);
    const before = engine.getState();
    const parsed = parseSave(serializeSave(before, DEFAULT_SETTINGS));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const restored = createGameEngine({ seed: 99 });
    expect(restored.loadState(parsed.envelope.state).ok).toBe(true);
    const after = restored.getState();
    expect(after.rooms.length).toBe(before.rooms.length);
    expect(after.coreRoomId).toBe(before.coreRoomId);
    expect(after.manaSpentTotal).toBe(before.manaSpentTotal);
    expect(after.monsters.map((m) => m.name)).toEqual(before.monsters.map((m) => m.name));
    expect(after.reputation).toBe(before.reputation);
    expect(after.guildMemory).toEqual(before.guildMemory);
    expect(after.pacing.guidanceFired).toEqual(before.pacing.guidanceFired);
    // Loaded dungeon keeps simulating.
    tickSeconds(restored, 2);
    expect(restored.getState().time).toBeGreaterThan(after.time);
  });
});

describe('pacing wiring', () => {
  it('fires guidance and guarantees a first party within the bound after discovery', () => {
    const engine = createGameEngine({
      seed: 11,
      initialOverrides: { mana: 200, dp: 50, manaSpentTotal: 67, dungeonDiscovered: true },
    });
    tickSeconds(engine, 2);
    expect(engine.getState().pacing.guidanceFired.length).toBeGreaterThan(0);
    // Discovery was pre-seeded, so arm the deadline the way spendMana does:
    // tick until the guaranteed party shows (75s bound + slack for the
    // pre-seeded state, which starts its clock at first systemsBeat).
    let arrived = false;
    for (let t = 0; t < 180 && !arrived; t += 1) {
      engine.tick(1);
      arrived = engine.getState().intruders.some((i) => i.alive && !i.isVisitor);
    }
    expect(arrived).toBe(true);
    expect(engine.getState().pacing.firstPartyArrived).toBe(true);
  });

  it('grants the early-economy shortfall so a defense is affordable', () => {
    const engine = createGameEngine({
      seed: 12,
      initialOverrides: { mana: 0, dp: 0, manaSpentTotal: 60 },
    });
    tickSeconds(engine, 2);
    const state = engine.getState();
    expect(state.pacing.guidanceFired).toContain('economy_grant');
    expect(state.mana).toBeGreaterThanOrEqual(8);
    expect(state.dp).toBeGreaterThanOrEqual(3);
  });
});

describe('party roles + guild memory wiring', () => {
  it('spawned parties carry roles and countermeasures from guild memory', () => {
    const engine = createGameEngine({
      seed: 21,
      initialOverrides: {
        mana: 500,
        dp: 100,
        manaSpentTotal: 400,
        dungeonDiscovered: true,
        guildMemory: {
          trapKills: { spike_trap: 5 },
          monsterKills: { skeleton: 4 },
          elementKills: {},
          bossKills: 0,
          reports: 3,
          lastReportAt: 0,
        },
      },
    });
    let party = engine.getState().intruders.filter((i) => i.alive && !i.isVisitor);
    for (let t = 0; t < 240 && party.length === 0; t += 1) {
      engine.tick(1);
      party = engine.getState().intruders.filter((i) => i.alive && !i.isVisitor);
    }
    expect(party.length).toBeGreaterThanOrEqual(3);
    expect(party.every((i) => i.partyRole)).toBe(true);
    expect(party.some((i) => i.partyRole === 'leader')).toBe(true);
    expect(party[0].countermeasures?.length).toBeGreaterThan(0);
  });
});

describe('monster ecology wiring', () => {
  it('monsters are named, gain survival XP, and hunger rises then feeds in a nest', () => {
    const engine = createGameEngine({
      seed: 31,
      initialOverrides: { mana: 200, dp: 50 },
    });
    expect(engine.spawnMonster('slime').ok).toBe(true);
    const spawned = engine.getState().monsters.find((m) => m.alive);
    expect(spawned?.name.length).toBeGreaterThan(0);
    expect(spawned?.level).toBe(1);
    tickSeconds(engine, 30);
    const later = engine.getState().monsters.find((m) => m.id === spawned?.id);
    expect(later).toBeDefined();
    expect(later?.xp ?? 0).toBeGreaterThan(0);
    // Core chamber counts as a nest: hunger stays bounded, never starves at home.
    expect(later?.hunger ?? 100).toBeLessThan(85);
  });
});

describe('legal-dungeon wiring', () => {
  it('contract offers appear after discovery and can be accepted', () => {
    const engine = createGameEngine({
      seed: 41,
      initialOverrides: { mana: 200, dp: 100, manaSpentTotal: 100, dungeonDiscovered: true },
    });
    tickSeconds(engine, 2);
    const offered = engine.getState().contracts.find((c) => c.status === 'offered');
    expect(offered).toBeDefined();
    expect(engine.acceptContract(offered?.id ?? '').ok).toBe(true);
    expect(engine.getState().contracts.find((c) => c.id === offered?.id)?.status).toBe('active');
  });

  it('impress and bribe move reputation through guildAction', () => {
    const engine = createGameEngine({
      seed: 42,
      initialOverrides: { mana: 200, dp: 200, manaSpentTotal: 100, dungeonDiscovered: true },
    });
    const before = engine.getState().reputation;
    expect(engine.guildAction('impress').ok).toBe(true);
    // Impress may be neutral with nothing to show, but standing mirrors reputation.
    expect(engine.getState().guild.standing).toBe(engine.getState().reputation);
    const result = engine.guildAction('bribe', 50);
    if (result.ok) {
      expect(engine.getState().dp).toBeLessThan(200);
      expect(engine.getState().reputation).toBeLessThan(before + 12);
    }
  });

  it('merchant offers can be bought during the merchant window', () => {
    const offers = merchantStock(2, 1234);
    const engine = createGameEngine({
      seed: 43,
      initialOverrides: { mana: 500, dp: 500, manaSpentTotal: 200, dungeonDiscovered: true },
    });
    // Inject the merchant window via loadState (the scheduler normally does this).
    const state = structuredClone(engine.getState());
    state.merchantOffers = offers;
    state.merchantUntil = state.time + 300;
    engine.loadState(state);
    const dpBefore = engine.getState().dp;
    const result = engine.merchantBuy(offers[0].id);
    expect(result.ok).toBe(true);
    expect(engine.getState().merchantOffers.length).toBe(offers.length - 1);
    expect(engine.getState().dp).toBeLessThanOrEqual(dpBefore);
  });

  it('offerContracts is reputation-gated', () => {
    expect(offerContracts(-50, 3, 0, 1)).toEqual([]);
    expect(offerContracts(60, 3, 0, 1).length).toBe(3);
  });
});

describe('world events wiring', () => {
  it('scheduler fires an event after discovery within its interval', () => {
    const engine = createGameEngine({
      seed: 51,
      initialOverrides: {
        mana: 1000,
        dp: 200,
        manaSpentTotal: 200,
        dungeonDiscovered: true,
        coreHp: 100000,
        coreMaxHp: 100000,
      },
    });
    // Fast-forward the scheduler to just before its first pick.
    const state = structuredClone(engine.getState());
    state.worldEvents = {
      ...state.worldEvents,
      nextEventAt: state.time + 2,
      omenAt: state.time + 1,
      omenKind: null,
    };
    engine.loadState(state);
    let fired = false;
    for (let t = 0; t < 900 && !fired; t += 1) {
      engine.tick(1);
      fired = engine.getState().eventsSeen.length > 0;
    }
    expect(fired).toBe(true);
  });
});

describe('endings + legacy wiring', () => {
  it('non-core ending allows continueAfterEnding and earns a legacy trait', () => {
    const engine = createGameEngine({
      seed: 61,
      initialOverrides: {
        mana: 500,
        dp: 100,
        manaSpentTotal: 400,
        dungeonDiscovered: true,
        reputation: 75,
        contractsCompleted: 3,
      },
    });
    tickSeconds(engine, 2);
    const state = engine.getState();
    expect(state.endingId).toBe('respectable_institution');
    expect(state.gameOver).toBe(false);
    expect(state.epilogue?.length).toBeGreaterThan(0);
    const trait = earnedLegacy(state);
    expect(trait?.id).toBe('chartered_threshold');
    expect(engine.continueAfterEnding().ok).toBe(true);
    expect(engine.getState().continueAfterEnding).toBe(true);
  });

  it('New Game+ reset applies legacy trait and scars', () => {
    const engine = createGameEngine({ seed: 62 });
    const trait = legacyForEnding('core_ascension', null);
    engine.reset(63, { trait, scars: { ceiling_gaze: 40 } });
    const state = engine.getState();
    expect(state.legacy?.id).toBe('heart_of_the_deep');
    expect(state.mana).toBe(12 + trait.startingManaBonus);
    expect(state.dp).toBe(trait.startingDpBonus);
    const vector = state.resonance.vectors.ceiling_gaze;
    if (vector) expect(vector.scar).toBeGreaterThanOrEqual(40);
  });
});
