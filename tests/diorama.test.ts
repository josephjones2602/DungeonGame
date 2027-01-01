import { describe, expect, it } from 'vitest';
import { CHARACTER_COUNT, choiceForRaid, STORYLET_COUNT } from '../src/game/content.js';
import {
  attachChoice,
  createDiorama,
  type DioramaState,
  delve,
  detectLegacySave,
  legalTargets,
  parseSave,
  playCard,
  previewPath,
  raidStep,
  resolveChoice,
  ringBell,
  selectCard,
  serializeSave,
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
    expect(playCard(state, 0, { x: 2, y: 1 }).message).toMatch(/more mana/);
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
    expect(usePower(state, 'surge').ok).toBe(true);
    expect(state.surgeArmed).toBe(true);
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

describe('save v5 and legacy detection', () => {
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
