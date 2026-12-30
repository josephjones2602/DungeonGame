import { describe, expect, it } from 'vitest';
import {
  ambientDue,
  EMISSION_FLOOR_CAP,
  earlyEconomyCheck,
  emissionFloor,
  FIRST_PARTY_MAX_WAIT_SECONDS,
  firstPartyDue,
  guidanceFor,
  initialPacingState,
  MAX_QUIET_SECONDS,
  noteAmbient,
  noteEvent,
  onDiscovered,
  onFirstPartyArrived,
  pickAmbientBeat,
} from '../src/game/pacing';

type GuidanceArgs = Parameters<typeof guidanceFor>[0];

function guidance(overrides: Partial<GuidanceArgs> = {}): GuidanceArgs {
  return {
    manaSpentTotal: 0,
    roomsBuilt: 0,
    trapsPlaced: 0,
    monstersSpawned: 0,
    dungeonDiscovered: false,
    firstPartyArrived: false,
    fired: [],
    ...overrides,
  };
}

describe('guidanceFor', () => {
  it('walks the full sequence in order as the player progresses', () => {
    const fired: string[] = [];
    const stages: Array<Partial<GuidanceArgs>> = [
      {},
      { roomsBuilt: 1, manaSpentTotal: 10 },
      { roomsBuilt: 1, trapsPlaced: 1, manaSpentTotal: 18 },
      { roomsBuilt: 2, trapsPlaced: 1, manaSpentTotal: 67, dungeonDiscovered: true },
      { roomsBuilt: 2, trapsPlaced: 1, manaSpentTotal: 67, dungeonDiscovered: true },
      {
        roomsBuilt: 2,
        trapsPlaced: 1,
        manaSpentTotal: 67,
        dungeonDiscovered: true,
        firstPartyArrived: true,
      },
    ];
    const seen: string[] = [];
    for (const stage of stages) {
      const beat = guidanceFor(guidance({ ...stage, fired }));
      expect(beat).not.toBeNull();
      expect(beat?.text.length).toBeGreaterThan(0);
      seen.push(beat?.id ?? '');
      fired.push(beat?.id ?? '');
    }
    expect(seen).toEqual([
      'first_dig',
      'first_trap_or_monster',
      'spend_toward_discovery',
      'discovered_prepare',
      'first_party_coming',
      'after_first_party',
    ]);
    // Everything fired: silence, however the state looks afterwards.
    expect(guidanceFor(guidance({ ...stages[5], fired }))).toBeNull();
  });

  it('fires each beat once only', () => {
    expect(guidanceFor(guidance())?.id).toBe('first_dig');
    expect(guidanceFor(guidance({ fired: ['first_dig'] }))).toBeNull();
    const discovered = { dungeonDiscovered: true, roomsBuilt: 1, trapsPlaced: 1 };
    expect(guidanceFor(guidance({ ...discovered, fired: ['discovered_prepare'] }))?.id).toBe(
      'first_party_coming',
    );
    expect(
      guidanceFor(guidance({ ...discovered, fired: ['discovered_prepare', 'first_party_coming'] })),
    ).toBeNull();
  });

  it('a monster counts as a defence, same as a trap', () => {
    const beat = guidanceFor(guidance({ roomsBuilt: 1, monstersSpawned: 1, manaSpentTotal: 20 }));
    expect(beat?.id).toBe('spend_toward_discovery');
  });

  it('defence advice outranks discovery warnings for an undefended dungeon', () => {
    const beat = guidanceFor(
      guidance({ roomsBuilt: 3, manaSpentTotal: 80, dungeonDiscovered: true }),
    );
    expect(beat?.id).toBe('first_trap_or_monster');
  });

  it('skips stale beats when the player races ahead', () => {
    const beat = guidanceFor(
      guidance({
        roomsBuilt: 4,
        trapsPlaced: 2,
        manaSpentTotal: 90,
        dungeonDiscovered: true,
        firstPartyArrived: true,
      }),
    );
    expect(beat?.id).toBe('after_first_party');
  });

  it('spend hint stops at the 67 gate', () => {
    const ready = { roomsBuilt: 1, trapsPlaced: 1 };
    expect(guidanceFor(guidance({ ...ready, manaSpentTotal: 66 }))?.id).toBe(
      'spend_toward_discovery',
    );
    expect(guidanceFor(guidance({ ...ready, manaSpentTotal: 67 }))).toBeNull();
  });
});

describe('first party guarantee', () => {
  it('sets a deadline 75s after discovery and is due exactly then', () => {
    const state = onDiscovered(initialPacingState(), 100);
    expect(state.discoveredAt).toBe(100);
    expect(state.firstPartyDeadline).toBe(100 + FIRST_PARTY_MAX_WAIT_SECONDS);
    expect(FIRST_PARTY_MAX_WAIT_SECONDS).toBe(75);
    expect(firstPartyDue(state, 174)).toBe(false);
    expect(firstPartyDue(state, 175)).toBe(true);
    expect(firstPartyDue(state, 10_000)).toBe(true);
  });

  it('is not due before discovery, and re-discovery never extends it', () => {
    expect(firstPartyDue(initialPacingState(), 10_000)).toBe(false);
    const state = onDiscovered(onDiscovered(initialPacingState(), 100), 500);
    expect(state.discoveredAt).toBe(100);
    expect(state.firstPartyDeadline).toBe(175);
  });

  it('arrival discharges the guarantee for good', () => {
    const discovered = onDiscovered(initialPacingState(), 100);
    const arrived = onFirstPartyArrived(discovered, 140);
    expect(arrived.firstPartyArrived).toBe(true);
    expect(arrived.firstPartyDeadline).toBeNull();
    expect(firstPartyDue(arrived, 10_000)).toBe(false);
    expect(arrived.lastEventAt).toBe(140);
    // The input state was not mutated.
    expect(discovered.firstPartyArrived).toBe(false);
  });
});

describe('ambient beats', () => {
  it('is due only after discovery and 90 quiet seconds', () => {
    const state = onDiscovered(initialPacingState(), 100);
    expect(MAX_QUIET_SECONDS).toBe(90);
    expect(ambientDue(state, 189, true)).toBe(false);
    expect(ambientDue(state, 190, true)).toBe(true);
    expect(ambientDue(state, 10_000, false)).toBe(false);
  });

  it('events and ambient beats restart the quiet clock', () => {
    let state = onDiscovered(initialPacingState(), 100);
    state = noteEvent(state, 250);
    expect(ambientDue(state, 339, true)).toBe(false);
    expect(ambientDue(state, 340, true)).toBe(true);
    state = noteAmbient(state, 340);
    expect(state.ambientCount).toBe(1);
    expect(ambientDue(state, 429, true)).toBe(false);
    // A rewound clock never moves the quiet clock backwards.
    expect(noteEvent(state, 10).lastEventAt).toBe(340);
  });

  it('rotates through every kind before repeating, deterministically', () => {
    let state = initialPacingState();
    const kinds: string[] = [];
    const texts: string[] = [];
    for (let i = 0; i < 12; i += 1) {
      const beat = pickAmbientBeat(state, 0);
      kinds.push(beat.kind);
      texts.push(beat.text);
      state = noteAmbient(state, i * MAX_QUIET_SECONDS);
    }
    expect(kinds.slice(0, 6)).toEqual([
      'delving_hint',
      'visitor',
      'omen',
      'monster_moment',
      'mana_surge',
      'guild_rumor',
    ]);
    expect(kinds.slice(6)).toEqual(kinds.slice(0, 6));
    // Second cycle uses the other text variant of each kind.
    for (let i = 0; i < 6; i += 1) {
      expect(texts[i + 6]).not.toBe(texts[i]);
      expect(texts[i].length).toBeGreaterThan(0);
    }
    // Same state and seed, same beat; the seed flips the variant.
    const fresh = initialPacingState();
    expect(pickAmbientBeat(fresh, 7)).toEqual(pickAmbientBeat(fresh, 7));
    expect(pickAmbientBeat(fresh, 1).kind).toBe(pickAmbientBeat(fresh, 0).kind);
    expect(pickAmbientBeat(fresh, 1).text).not.toBe(pickAmbientBeat(fresh, 0).text);
    expect(pickAmbientBeat(fresh, -1).text).toBe(pickAmbientBeat(fresh, 1).text);
  });
});

describe('earlyEconomyCheck', () => {
  it('grants exactly the trap shortfall near discovery with no defence', () => {
    // Trap: 8 mana / 3 DP. Player has 2 mana / 1 DP at 55 spent.
    const result = earlyEconomyCheck({ mana: 2, dp: 1, manaSpentTotal: 55, defenseCount: 0 });
    expect(result.canAffordDefense).toBe(false);
    expect(result.grantMana).toBe(6);
    expect(result.grantDp).toBe(2);
    expect(result.message).not.toBeNull();
    // After the grant a trap is exactly affordable.
    expect(2 + result.grantMana).toBe(8);
    expect(1 + result.grantDp).toBe(3);
  });

  it('also grants past the 67 gate, topping up only the short currency', () => {
    const result = earlyEconomyCheck({ mana: 20, dp: 0, manaSpentTotal: 67, defenseCount: 0 });
    expect(result.grantMana).toBe(0);
    expect(result.grantDp).toBe(3);
    expect(result.message).not.toBeNull();
  });

  it('grants nothing when a defence is affordable or already exists', () => {
    const rich = earlyEconomyCheck({ mana: 8, dp: 3, manaSpentTotal: 67, defenseCount: 0 });
    expect(rich).toEqual({ canAffordDefense: true, grantMana: 0, grantDp: 0, message: null });
    const defended = earlyEconomyCheck({ mana: 0, dp: 0, manaSpentTotal: 67, defenseCount: 1 });
    expect(defended.grantMana).toBe(0);
    expect(defended.grantDp).toBe(0);
    expect(defended.message).toBeNull();
    expect(defended.canAffordDefense).toBe(false);
  });

  it('grants nothing before the net arms at 55 mana spent', () => {
    const early = earlyEconomyCheck({ mana: 0, dp: 0, manaSpentTotal: 54, defenseCount: 0 });
    expect(early).toEqual({ canAffordDefense: false, grantMana: 0, grantDp: 0, message: null });
  });
});

describe('emissionFloor', () => {
  it('never boosts before discovery, however long the quiet', () => {
    expect(emissionFloor(5, false, 0)).toBe(5);
    expect(emissionFloor(5, false, 100_000)).toBe(5);
    expect(emissionFloor(0, false, 100_000)).toBe(0);
  });

  it('leaves emission alone for the first 180s after a party', () => {
    expect(emissionFloor(5, true, 0)).toBe(5);
    expect(emissionFloor(5, true, 180)).toBe(5);
    expect(emissionFloor(5, true, 181)).toBeGreaterThan(5);
  });

  it('rises progressively and caps, bounding the expected wait', () => {
    expect(emissionFloor(5, true, 240)).toBe(65);
    expect(emissionFloor(5, true, 300)).toBe(95);
    expect(emissionFloor(5, true, 430)).toBe(EMISSION_FLOOR_CAP);
    expect(emissionFloor(5, true, 100_000)).toBe(EMISSION_FLOOR_CAP);
    expect(EMISSION_FLOOR_CAP).toBe(160);
  });

  it('is monotonic in time and never lowers a bright dungeon', () => {
    let previous = 0;
    for (let seconds = 0; seconds <= 1200; seconds += 15) {
      const floored = emissionFloor(5, true, seconds);
      expect(floored).toBeGreaterThanOrEqual(previous);
      previous = floored;
    }
    // A glowing dungeon keeps its own emission until the floor passes it.
    expect(emissionFloor(100, true, 181)).toBe(100);
    expect(emissionFloor(100, true, 400)).toBe(145);
    expect(emissionFloor(200, true, 100_000)).toBe(200);
  });
});
