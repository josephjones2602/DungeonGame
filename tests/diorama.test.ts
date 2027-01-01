import { describe, expect, it } from 'vitest';
import { CHARACTER_COUNT, choiceForRaid, STORYLET_COUNT } from '../src/game/content.js';
import {
  attachChoice,
  cleansingRate,
  clickPressure,
  craftCards,
  createDiorama,
  type DioramaState,
  delve,
  detectLegacySave,
  exposureTolerance,
  inviteTourists,
  legalTargets,
  manaCap,
  parseSave,
  playCard,
  poisoningStage,
  previewPath,
  raidStep,
  rearrangeRoom,
  rerollHand,
  resolveChoice,
  ringBell,
  roomAt,
  selectCard,
  serializeSave,
  setLure,
  touristStep,
  usePower,
} from '../src/game/diorama.js';

function connectPath(state: DioramaState): void {
  // Starting hand: den, corridor, trap, vault, delve. (2,1) and (2,2)
  // join entrance corridor (1,1) to the far corridor (3,2) and Core.
  expect(playCard(state, 1, { x: 2, y: 1 }).ok).toBe(true); // corridor
  const denIndex = state.hand.indexOf('den');
  expect(playCard(state, denIndex, { x: 2, y: 2 }).ok).toBe(true);
}

function runRaid(state: DioramaState): void {
  let guard = 0;
  while (state.phase === 'raid' && guard++ < 60) raidStep(state);
  expect(guard).toBeLessThan(60);
}

describe('diorama phase loop', () => {
  it('starts disconnected with a teaching hand', () => {
    const state = createDiorama(42);
    expect(state.phase).toBe('build');
    expect(previewPath(state)).toEqual([]);
    expect(state.hand).toEqual(['den', 'corridor', 'trap', 'vault', 'delve']);
    expect(ringBell(state).ok).toBe(false);
  });

  it('placing two rooms connects entrance to Core and previews the path', () => {
    const state = createDiorama(42);
    connectPath(state);
    const path = previewPath(state);
    expect(path[0]).toEqual({ x: 0, y: 1 });
    expect(path[path.length - 1]).toEqual({ x: 4, y: 2 });
    expect(path).toContainEqual({ x: 2, y: 2 });
    expect(state.tutorialStep).toBe(1);
  });

  it('rejects floating rooms and unaffordable cards with plain reasons', () => {
    const state = createDiorama(42);
    const floating = playCard(state, 1, { x: 4, y: 0 });
    expect(floating.ok).toBe(false);
    expect(floating.message).toMatch(/touch the dungeon/);
    state.mana = 1;
    expect(playCard(state, 0, { x: 2, y: 1 }).message).toMatch(/more cleansed mana/);
  });

  it('legal targets respect adjacency and room-only upgrades', () => {
    const state = createDiorama(42);
    expect(legalTargets(state, 'corridor')).toContainEqual({ x: 2, y: 1 });
    expect(legalTargets(state, 'corridor')).not.toContainEqual({ x: 0, y: 3 });
    expect(legalTargets(state, 'guardian')).toContainEqual({ x: 1, y: 1 });
    expect(legalTargets(state, 'guardian')).not.toContainEqual({ x: 0, y: 1 });
  });

  it('scripted first raid: build, ring, watch, choose, build again', () => {
    const state = createDiorama(42);
    connectPath(state);
    expect(ringBell(state).ok).toBe(true);
    expect(state.phase).toBe('raid');
    expect(state.party?.members.length).toBeGreaterThanOrEqual(3);
    expect(state.party?.members.length).toBeLessThanOrEqual(5);
    runRaid(state);
    expect(state.phase).toBe('choice');
    expect(state.lastOutcome).not.toBeNull();
    attachChoice(state, choiceForRaid(state, state.lastOutcome as never));
    expect(state.choice?.title.length).toBeGreaterThan(0);
    const manaBefore = state.mana;
    expect(resolveChoice(state, 'spare').ok).toBe(true);
    expect(state.phase).toBe('build');
    expect(state.raidNumber).toBe(2);
    expect(state.hand.length).toBeGreaterThan(0);
    expect(state.mana).toBeGreaterThanOrEqual(manaBefore);
    expect(state.personality.merciful).toBe(2);
  });

  it('powers work during raids and respect cooldowns', () => {
    const state = createDiorama(7);
    connectPath(state);
    ringBell(state);
    expect(usePower(state, 'slam').ok).toBe(true);
    expect(state.party?.slow).toBeGreaterThan(0);
    expect(usePower(state, 'slam').ok).toBe(false);
    expect(usePower(state, 'stir').ok).toBe(true);
    expect(state.party?.stirTicks).toBe(2);
    expect(usePower(state, 'vent').ok).toBe(true);
  });

  it('choice consequences move reputation and personality', () => {
    const state = createDiorama(7);
    connectPath(state);
    ringBell(state);
    runRaid(state);
    const repBefore = state.reputation;
    resolveChoice(state, 'feed');
    expect(state.reputation).toBeLessThan(repBefore);
    expect(state.personality.cruel).toBe(2);
  });

  it('boss raid every fifth, depth grows after surviving it', () => {
    const state = createDiorama(99);
    connectPath(state);
    state.raidNumber = 5;
    state.mana = 200;
    ringBell(state);
    expect(state.party?.boss).toBe(true);
    runRaid(state);
    if (state.phase === 'choice') {
      resolveChoice(state, 'bargain');
      expect(state.depth).toBe(1);
      expect(state.raidNumber).toBe(6);
    } else {
      expect(state.phase).toBe('gameover');
    }
  });

  it('delve draws cards for mana', () => {
    const state = createDiorama(3);
    const handBefore = state.hand.length;
    expect(delve(state).ok).toBe(true);
    expect(state.hand.length).toBe(handBefore + 1);
    expect(selectCard(state, 0).ok).toBe(true);
  });

  it('same seed replays the same deck and party', () => {
    const a = createDiorama(1234);
    const b = createDiorama(1234);
    expect(a.deck).toEqual(b.deck);
    connectPath(a);
    connectPath(b);
    ringBell(a);
    ringBell(b);
    expect(a.party?.members.map((m) => m.name)).toEqual(b.party?.members.map((m) => m.name));
  });
});

describe('mana cleansing, poisoning, death release', () => {
  it('cleansing scales with visitor count and strength', () => {
    const state = createDiorama(42);
    connectPath(state);
    ringBell(state);
    const room = roomAt(state, 2, 2) as never;
    const member = state.party?.members[0] as never;
    const weak = { ...(member as object), strength: 1, exposure: 0 } as never;
    const strong = { ...(member as object), strength: 4, exposure: 0 } as never;
    expect(cleansingRate(strong, room)).toBeGreaterThan(cleansingRate(weak, room) * 3.9);
    const manaBefore = state.mana;
    const rawBefore = state.rawMana;
    raidStep(state);
    expect(state.mana).toBeGreaterThan(manaBefore);
    expect(state.rawMana).toBeLessThan(rawBefore);
    expect(state.party?.cleansed).toBeGreaterThan(0);
    expect(state.party?.members.every((m) => m.exposure > 0)).toBe(true);
  });

  it('poisoning thresholds damage, sicken, and drive exit', () => {
    const state = createDiorama(42);
    connectPath(state);
    ringBell(state);
    const party = state.party as NonNullable<typeof state.party>;
    for (const m of party.members) m.exposure = exposureTolerance(m) + 4;
    expect(poisoningStage(party.members[0] as never)).toBe('poisoned');
    const hpBefore = party.members.reduce((s, m) => s + m.hp, 0);
    raidStep(state);
    expect(party.members.reduce((s, m) => s + Math.max(0, m.hp), 0)).toBeLessThan(hpBefore);
    // Vent is the counterplay.
    const exposureBefore = party.members[0]?.exposure ?? 0;
    if (state.phase === 'raid') {
      expect(usePower(state, 'vent').ok).toBe(true);
      expect(party.members[0]?.exposure).toBeLessThan(exposureBefore);
    }
  });

  it('death releases mana scaled by strength and exposure', () => {
    const state = createDiorama(42);
    connectPath(state);
    // Make the den lethal and the party fragile and saturated.
    const den = roomAt(state, 2, 2) as NonNullable<ReturnType<typeof roomAt>>;
    den.guardian = 60;
    ringBell(state);
    const party = state.party as NonNullable<typeof state.party>;
    for (const m of party.members) {
      m.hp = 3;
      m.maxHp = 3;
      m.exposure = 6;
    }
    const manaBefore = state.mana;
    let guard = 0;
    while (state.phase === 'raid' && guard++ < 20) {
      party.morale = 100;
      raidStep(state);
    }
    expect(state.kills).toBeGreaterThan(0);
    expect(state.deathManaTotal).toBeGreaterThan(0);
    expect(state.mana).toBeGreaterThan(manaBefore);
    expect(state.mana).toBeLessThanOrEqual(manaCap(state));
  });

  it('mid-raid building spends freshly cleansed mana', () => {
    const state = createDiorama(42);
    connectPath(state);
    ringBell(state);
    raidStep(state);
    raidStep(state);
    expect(state.phase).toBe('raid');
    state.mana = 20;
    const index = state.hand.findIndex((id) => id === 'trap' || id === 'vault');
    expect(index).toBeGreaterThanOrEqual(0);
    const targets = legalTargets(state, state.hand[index] as string);
    expect(targets.length).toBeGreaterThan(0);
    expect(playCard(state, index, targets[0]).ok).toBe(true);
    expect(state.phase).toBe('raid');
  });

  it('scout, lure, craft, reroll, rearrange, tourists, pressure', () => {
    const state = createDiorama(11);
    expect(state.nextParty.size).toBeGreaterThanOrEqual(3);
    expect(state.nextParty.totalStrength).toBeGreaterThan(0);
    expect(state.request.text.length).toBeGreaterThan(0);
    state.mana = 30;
    expect(setLure(state, 'glory').ok).toBe(true);
    expect(state.lure).toBe('glory');
    const handBefore = state.hand.length;
    expect(craftCards(state, 0, 1).ok).toBe(true);
    expect(state.hand.length).toBe(handBefore - 1);
    expect(rerollHand(state).ok).toBe(true);
    state.hand = ['den', 'corridor', 'trap', 'vault', 'delve'];
    state.mana = 30;
    connectPath(state);
    expect(rearrangeRoom(state, { x: 2, y: 2 }, { x: 2, y: 3 }).ok).toBe(true);
    expect(roomAt(state, 2, 3)?.kind).toBe('den');
    expect(rearrangeRoom(state, { x: 2, y: 3 }, { x: 2, y: 2 }).ok).toBe(true);
    state.reputation = 30;
    expect(inviteTourists(state).ok).toBe(true);
    const manaBefore = state.mana;
    let guard = 0;
    while (state.tourists && guard++ < 10) touristStep(state);
    expect(state.mana).toBeGreaterThan(manaBefore);
    expect(state.reputation).toBe(32);
    state.pressure = { kind: 'vent', x: 1, y: 1, amount: 5, stepsLeft: 3 };
    const beforeVent = state.mana;
    expect(clickPressure(state).ok).toBe(true);
    expect(state.mana).toBeGreaterThan(beforeVent);
    state.pressure = { kind: 'leak', x: 1, y: 1, amount: 5, stepsLeft: 3 };
    expect(clickPressure(state).ok).toBe(true);
    expect(state.pressure).toBeNull();
  });

  it('stalling farms diminishing cleansing and guild heat', () => {
    const state = createDiorama(42);
    connectPath(state);
    ringBell(state);
    const party = state.party as NonNullable<typeof state.party>;
    for (const m of party.members) {
      m.hp = 500;
      m.maxHp = 500;
    }
    party.morale = 100;
    let guard = 0;
    while (state.phase === 'raid' && guard++ < 40) {
      party.slow += 1;
      party.morale = 100;
      raidStep(state);
    }
    expect(guard).toBeLessThan(40);
    expect(state.phase).not.toBe('raid');
  });
});

describe('save v6, v5 migration and legacy detection', () => {
  it('round-trips and reloads a mid-raid save as build', () => {
    const state = createDiorama(42);
    connectPath(state);
    ringBell(state);
    const loaded = parseSave(serializeSave(state));
    expect(loaded?.phase).toBe('build');
    expect(loaded?.rooms.length).toBe(state.rooms.length);
    expect(loaded?.seed).toBe(42);
  });

  it('rejects corrupt and old-version saves', () => {
    expect(parseSave(null)).toBeNull();
    expect(parseSave('not json')).toBeNull();
    expect(parseSave(JSON.stringify({ version: 4, rooms: [], hand: [] }))).toBeNull();
    const v5 = createDiorama(9) as unknown as Record<string, unknown>;
    v5.version = 5;
    v5.mana = 80;
    const migrated = parseSave(JSON.stringify(v5));
    expect(migrated?.version).toBe(6);
    expect(migrated?.mana).toBe(30);
    expect(migrated?.rawMana).toBe(90);
    expect(migrated?.rooms.length).toBeGreaterThan(0);
  });

  it('detects a legacy save without touching it', () => {
    const store = new Map([['dungeon-core-save', '{"old":true}']]);
    const storage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    };
    expect(detectLegacySave(storage)).toBe('{"old":true}');
    expect(store.get('dungeon-core-save')).toBe('{"old":true}');
  });
});

describe('content reuse', () => {
  it('keeps 100 storylets and 10 characters as choice cards', () => {
    expect(STORYLET_COUNT).toBe(100);
    expect(CHARACTER_COUNT).toBe(10);
    const state = createDiorama(5);
    for (const outcome of ['wiped', 'fled', 'tolled', 'core'] as const) {
      const card = choiceForRaid(state, outcome);
      expect(card.title.length).toBeGreaterThan(0);
      expect(card.speaker).toContain('“');
      expect(card.outcome).toBe(outcome);
    }
  });
});
