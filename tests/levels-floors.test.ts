import { describe, expect, it } from 'vitest';
import {
  BOSS_ROOM_MIN_CELLS,
  createGameEngine,
  dungeonLevelForManaSpent,
  levelRequiredForFloor,
  MIN_ROOM_AREA_M2,
  PLOT_FRAGMENTS,
  partyStrengthFor,
  pickPlotFragment,
  scaledBuildCost,
  threatScaling,
} from '../src/game/engine';
import { buildStatScreen } from '../src/game/statScreen';
import type { GameEngine, GameState, Intruder, Monster, Room } from '../src/game/types';
import {
  CORE_ROOM_ID,
  ENTRANCE_ROOM_ID,
  TUNNEL_ROOM_ID,
  TUTORIAL_ROOM_ID,
} from '../src/game/types';

/* ------------------------------------------------------------------ */
/* Fixtures                                                            */
/* ------------------------------------------------------------------ */

type Overrides = Parameters<typeof createGameEngine>[0]['initialOverrides'];

function room(partial: Partial<Room> & Pick<Room, 'id' | 'kind' | 'name' | 'x' | 'z'>): Room {
  return {
    floor: 0,
    cells: [{ x: partial.x, z: partial.z }],
    level: 1,
    tags: [],
    locked: false,
    status: 'ready',
    buildRemaining: 0,
    buildTotal: 0,
    traps: 0,
    trapCooldownUntil: 0,
    effectCooldownUntil: 0,
    discovery: null,
    contested: false,
    ...partial,
  };
}

/**
 * Linear dungeon: entrance(0) - tunnel(1) - core(2) - a(3) - b(4) - c(5),
 * plus a branch d(4) off a, and the tutorial alcove. Depths in parens.
 */
function chainRooms(): Room[] {
  return [
    room({
      id: CORE_ROOM_ID,
      kind: 'core_chamber',
      name: 'Core Chamber',
      x: 0,
      z: 0,
      tags: ['core'],
    }),
    room({ id: TUNNEL_ROOM_ID, kind: 'starter_tunnel', name: 'Starter Tunnel', x: 0, z: -1 }),
    room({
      id: ENTRANCE_ROOM_ID,
      kind: 'entrance',
      name: 'Dungeon Entrance',
      x: 0,
      z: -2,
      locked: true,
    }),
    room({
      id: TUTORIAL_ROOM_ID,
      kind: 'tutorial',
      name: 'Practice Alcove',
      x: -1,
      z: -1,
      locked: true,
    }),
    room({ id: 'room_a', kind: 'corridor', name: 'Room A', x: 1, z: 0 }),
    room({ id: 'room_b', kind: 'corridor', name: 'Room B', x: 2, z: 0 }),
    room({ id: 'room_c', kind: 'corridor', name: 'Room C', x: 3, z: 0 }),
    room({ id: 'room_d', kind: 'corridor', name: 'Room D', x: 1, z: 1 }),
  ];
}

let intruderCounter = 0;
function intruder(partial: Partial<Intruder> = {}): Intruder {
  intruderCounter += 1;
  const roomId = partial.roomId ?? 'room_b';
  const posByRoom: Record<string, { x: number; z: number }> = {
    [ENTRANCE_ROOM_ID]: { x: 0, z: -2 },
    [TUNNEL_ROOM_ID]: { x: 0, z: -1 },
    [CORE_ROOM_ID]: { x: 0, z: 0 },
    room_a: { x: 1, z: 0 },
    room_b: { x: 2, z: 0 },
    room_c: { x: 3, z: 0 },
    room_d: { x: 1, z: 1 },
    room_big: { x: 2, z: 0 },
  };
  return {
    id: `intruder_${intruderCounter}`,
    characterId: `archetype_${intruderCounter}`,
    name: `Adventurer ${intruderCounter}`,
    role: 'Delver',
    hp: 100,
    maxHp: 100,
    roomId,
    fear: 10,
    greed: 20,
    suspicion: 30,
    trust: 30,
    loyalty: 40,
    alive: true,
    emotionalState: 'wary',
    pos: posByRoom[roomId] ?? { x: 0, z: 0 },
    heading: 0,
    goal: 'explore',
    attackCooldown: 0,
    path: [],
    partyId: `party_${intruderCounter}`,
    threatLevel: 1,
    partyStrength: 25,
    partyName: `Party ${intruderCounter}`,
    floor: 0,
    ...partial,
  };
}

let monsterCounter = 0;
function monster(partial: Partial<Monster> = {}): Monster {
  monsterCounter += 1;
  return {
    id: `monster_${monsterCounter}`,
    species: 'gargoyle',
    name: `Monster ${monsterCounter}`,
    stage: 2,
    boss: true,
    hp: 999,
    maxHp: 999,
    loyalty: 90,
    fear: 0,
    quirk: 'fixture',
    deeds: 0,
    roomId: 'room_b',
    floor: 0,
    alive: true,
    faction: 'dungeon',
    homeRoomId: 'room_b',
    pos: { x: 2, z: 0 },
    heading: 0,
    attackCooldown: 0,
    command: 'guard',
    ...partial,
  };
}

function engineWith(overrides: Overrides = {}, seed = 42): GameEngine {
  return createGameEngine({
    seed,
    characters: [],
    storylets: [],
    initialOverrides: {
      mana: 10000,
      dp: 1000,
      discoveredElements: ['iron', 'gravity_rune'],
      rooms: chainRooms(),
      ...overrides,
    },
  });
}

function tickSeconds(engine: GameEngine, seconds: number): void {
  for (let t = 0; t < seconds; t += 1) engine.tick(1);
}

function tickUntil(
  engine: GameEngine,
  predicate: (state: GameState) => boolean,
  maxSeconds = 600,
): boolean {
  for (let t = 0; t < maxSeconds; t++) {
    engine.tick(1);
    if (predicate(engine.getState())) return true;
  }
  return false;
}

/* ------------------------------------------------------------------ */
/* 1. Depth-based re-editing                                           */
/* ------------------------------------------------------------------ */

describe('depth-based editing', () => {
  it('occupied and shallower/equal rooms lock; deeper rooms stay editable', () => {
    const engine = engineWith({ intruders: [intruder({ roomId: 'room_b' })] });
    // Depths: entrance 0, tunnel 1, core 2, a 3, b 4 (occupied), c 5, d 4.
    expect(engine.roomEditable('room_b')).toMatchObject({ editable: false, depth: 4 });
    expect(engine.roomEditable('room_b').reason).toMatch(/occupied/i);
    expect(engine.roomEditable('room_c')).toMatchObject({ editable: true, depth: 5 });
    expect(engine.roomEditable('room_a').editable).toBe(false);
    expect(engine.roomEditable('room_a').reason).toMatch(/between you and the entrance/i);
    // Equal depth (branch room d) locks too.
    expect(engine.roomEditable('room_d')).toMatchObject({ editable: false, depth: 4 });
    expect(engine.roomEditable(CORE_ROOM_ID).editable).toBe(false);
    expect(engine.roomEditable(TUNNEL_ROOM_ID).editable).toBe(false);
    expect(engine.roomEditable(ENTRANCE_ROOM_ID).editable).toBe(false);
    expect(engine.roomEditable(TUTORIAL_ROOM_ID).editable).toBe(false);
    // Derived Room.locked mirrors this for the scene trim.
    const state = engine.getState();
    const lockedById = new Map(state.rooms.map((r) => [r.id, r.locked]));
    expect(lockedById.get('room_b')).toBe(true);
    expect(lockedById.get('room_c')).toBe(false);
    expect(lockedById.get('room_a')).toBe(true);
    expect(lockedById.get(ENTRANCE_ROOM_ID)).toBe(true);
    expect(lockedById.get(TUTORIAL_ROOM_ID)).toBe(true);
  });

  it('with nobody inside, everything except entrance/tutorial is editable', () => {
    const engine = engineWith();
    for (const id of [CORE_ROOM_ID, TUNNEL_ROOM_ID, 'room_a', 'room_b', 'room_c', 'room_d']) {
      expect(engine.roomEditable(id).editable, id).toBe(true);
    }
    expect(engine.roomEditable(ENTRANCE_ROOM_ID).editable).toBe(false);
    expect(engine.roomEditable(TUTORIAL_ROOM_ID).editable).toBe(false);
    expect(engine.roomEditable('nope')).toMatchObject({ editable: false, depth: -1 });
  });

  it('a shallow adventurer locks only their room and shallower', () => {
    const engine = engineWith({ intruders: [intruder({ roomId: TUNNEL_ROOM_ID })] });
    expect(engine.roomEditable(TUNNEL_ROOM_ID).editable).toBe(false);
    expect(engine.roomEditable(CORE_ROOM_ID).editable).toBe(true);
    expect(engine.roomEditable('room_a').editable).toBe(true);
  });

  it('inspector and enforcement count as adventurers for edit-locking', () => {
    for (const flags of [{ isInspector: true }, { isEnforcement: true }]) {
      const engine = engineWith({
        intruders: [intruder({ roomId: 'room_b', ...flags })],
      });
      expect(engine.roomEditable('room_a').editable).toBe(false);
      expect(engine.roomEditable('room_c').editable).toBe(true);
    }
  });

  it('edit verbs enforce the depth rule; deeper rooms accept them', () => {
    const engine = engineWith({ intruders: [intruder({ roomId: 'room_b' })] });
    // Shallower/occupied: every edit verb refuses.
    expect(engine.placeTrap('room_a').ok).toBe(false);
    expect(engine.placeTrap('room_b').message).toMatch(/occupied/i);
    expect(engine.spawnMonster('slime', 'room_a').ok).toBe(false);
    expect(engine.repurposeRoom('room_a', 'build_library').ok).toBe(false);
    expect(engine.combine(['iron', 'gravity_rune'], 'room_a').ok).toBe(false);
    expect(engine.manipulate({ kind: 'room', roomId: 'room_a', action: 'harvest' }).ok).toBe(false);
    // Deeper than the adventurer: all fine.
    expect(engine.placeTrap('room_c').ok).toBe(true);
    expect(engine.removeTrap('room_c').ok).toBe(true);
    expect(engine.spawnMonster('slime', 'room_c').ok).toBe(true);
    expect(engine.combine(['iron', 'gravity_rune'], 'room_c').ok).toBe(true);
    expect(engine.repurposeRoom('room_c', 'build_library').ok).toBe(true);
  });

  it('locks follow adventurers as they advance and retreat', () => {
    const engine = engineWith({
      intruders: [intruder({ roomId: ENTRANCE_ROOM_ID, goal: 'core', hp: 500, maxHp: 500 })],
    });
    // At the entrance (depth 0) the core chamber is editable.
    expect(engine.roomEditable(CORE_ROOM_ID).editable).toBe(true);
    // They advance to the core; now it is occupied-locked.
    expect(tickUntil(engine, (s) => s.intruders[0].roomId === CORE_ROOM_ID, 120)).toBe(true);
    expect(engine.roomEditable(CORE_ROOM_ID).editable).toBe(false);
    expect(engine.roomEditable('room_a').editable).toBe(true);

    // Retreat: a fleeing adventurer leaves, and everything unlocks.
    const retreating = engineWith({
      intruders: [intruder({ roomId: CORE_ROOM_ID, goal: 'flee', hp: 500, maxHp: 500 })],
    });
    expect(retreating.roomEditable('room_a').editable).toBe(true);
    expect(retreating.roomEditable(TUNNEL_ROOM_ID).editable).toBe(false);
    expect(tickUntil(retreating, (s) => !s.intruders[0].alive, 120)).toBe(true);
    for (const id of [CORE_ROOM_ID, TUNNEL_ROOM_ID, 'room_a', 'room_b']) {
      expect(retreating.roomEditable(id).editable, id).toBe(true);
      expect(retreating.getState().rooms.find((r) => r.id === id)!.locked).toBe(false);
    }
  });

  it('delving is allowed only deeper than the deepest adventurer', () => {
    const engine = engineWith({ intruders: [intruder({ roomId: 'room_b' })] });
    // Shallow dig beside the entrance: refused by depth (some reroll
    // fits the rock, so the depth reason is what surfaces).
    let shallow = engine.buildAt('build_corridor', 1, -2);
    for (let reroll = 0; reroll < 30 && !/between you/i.test(shallow.message); reroll++) {
      shallow = engine.buildAt('build_corridor', 1, -2, { reroll });
    }
    expect(shallow.ok).toBe(false);
    expect(shallow.message).toMatch(/between you and the entrance/i);
    // Digging beyond room C (depth 5 -> 6) is allowed.
    let dug: ReturnType<typeof engine.buildAt> | null = null;
    for (const [x, z] of [
      [4, 0],
      [3, 1],
      [3, -1],
    ] as const) {
      for (let reroll = 0; reroll < 30 && !dug?.ok; reroll++) {
        dug = engine.buildAt('build_corridor', x, z, { reroll });
      }
      if (dug?.ok) break;
    }
    expect(dug?.ok).toBe(true);
  });
});

/* ------------------------------------------------------------------ */
/* 2. Dungeon level + party threat                                     */
/* ------------------------------------------------------------------ */

describe('dungeon level and threat', () => {
  it('level = 1 + floor(manaSpentTotal / 200) at every threshold', () => {
    expect(dungeonLevelForManaSpent(0)).toBe(1);
    expect(dungeonLevelForManaSpent(199)).toBe(1);
    expect(dungeonLevelForManaSpent(200)).toBe(2);
    expect(dungeonLevelForManaSpent(399)).toBe(2);
    expect(dungeonLevelForManaSpent(400)).toBe(3);
    expect(dungeonLevelForManaSpent(800)).toBe(5);
    expect(dungeonLevelForManaSpent(1000)).toBe(6);
    expect(levelRequiredForFloor(1)).toBe(5);
    expect(levelRequiredForFloor(2)).toBe(10);
  });

  it('spending across a threshold levels up with event and stat line', () => {
    const engine = engineWith({ manaSpentTotal: 199 });
    expect(engine.getState().dungeonLevel).toBe(1);
    expect(engine.placeTrap(CORE_ROOM_ID).ok).toBe(true); // 8 mana -> 207
    const state = engine.getState();
    expect(state.dungeonLevel).toBe(2);
    expect(state.recentEvents.some((e) => e.type === 'dungeon_level_up')).toBe(true);
    const all = buildStatScreen(state)
      .sections.flatMap((s) => s.lines)
      .join('\n');
    expect(all).toMatch(/Dungeon level: 2/);
    expect(all).toMatch(/threat level 2/);
  });

  it('reaching level 5 raises the boss gate', () => {
    const engine = engineWith({ manaSpentTotal: 792 });
    expect(engine.getState().bossGate.required).toBe(false);
    expect(engine.placeTrap(CORE_ROOM_ID).ok).toBe(true); // -> 800, level 5
    const state = engine.getState();
    expect(state.dungeonLevel).toBe(5);
    expect(state.bossGate).toMatchObject({ nextFloor: 1, required: true, bossRoomId: null });
    expect(state.recentEvents.some((e) => e.type === 'boss_gate_required')).toBe(true);
  });

  it('threat scaling is monotonic in HP/damage/speed/morale/gear/rewards', () => {
    let prev = threatScaling(1);
    for (let level = 2; level <= 12; level++) {
      const next = threatScaling(level);
      expect(next.leaderHp).toBeGreaterThan(prev.leaderHp);
      expect(next.damageBonus).toBeGreaterThanOrEqual(prev.damageBonus);
      expect(next.speed).toBeGreaterThanOrEqual(prev.speed);
      expect(next.fearReduction).toBeGreaterThanOrEqual(prev.fearReduction);
      expect(next.fleeHpFraction).toBeLessThanOrEqual(prev.fleeHpFraction);
      expect(next.rewardMana).toBeGreaterThan(prev.rewardMana);
      expect(next.rewardDp).toBeGreaterThanOrEqual(prev.rewardDp);
      prev = next;
    }
    expect(threatScaling(1).gear).not.toBe(threatScaling(5).gear);
    expect(threatScaling(5).gear).not.toBe(threatScaling(10).gear);
    // Party strength grows with threat, size, and leader quality.
    expect(partyStrengthFor(5, 4, 'named')).toBeGreaterThan(partyStrengthFor(1, 4, 'named'));
    expect(partyStrengthFor(5, 5, 'named')).toBeGreaterThan(partyStrengthFor(5, 3, 'named'));
    expect(partyStrengthFor(5, 4, 'named')).toBeGreaterThan(partyStrengthFor(5, 4, 'archetype'));
  });

  it('arriving parties are threat level = dungeon level exactly', () => {
    const engine = createGameEngine({
      seed: 42,
      characters: [
        {
          id: 'leader_fixture',
          name: 'Wren Fixture',
          role: 'Guild Scout',
          archetype: 'Surveyor',
          faction: 'Concord',
          visual_preset: { body: '#fff', accent: '#000', gear: 'compass', silhouette: 'scout' },
          persona: 'Maps.',
          speech_style: 'Precise.',
          few_shot_lines: ['Down.'],
          base_weight: 10,
          appearance_modifiers: [],
          fear: 10,
          greed: 20,
          suspicion: 30,
          trust: 40,
          loyalty: 10,
          alive: true,
        },
      ],
      storylets: [],
      initialOverrides: {
        mana: 2000,
        dp: 500,
        threat: 80,
        manaSpentTotal: 1000, // dungeon level 6
        dungeonDiscovered: true,
      },
    });
    expect(engine.getState().dungeonLevel).toBe(6);
    expect(tickUntil(engine, (s) => s.intruders.some((i) => i.alive), 900)).toBe(true);
    const party = engine.getState().intruders.filter((i) => i.alive);
    expect(party.length).toBeGreaterThanOrEqual(3);
    expect(party.length).toBeLessThanOrEqual(5);
    for (const member of party) {
      expect(member.threatLevel).toBe(6);
      expect(member.floor).toBe(0);
      expect(member.partyName).toBe(party[0].partyName);
      expect(member.partyStrength).toBe(partyStrengthFor(6, party.length, 'named'));
    }
    const leader = party.find((i) => i.isPartyLeader)!;
    // Season/phase threatBias is a small HP modifier only; the threat
    // level number above stays exactly the dungeon level.
    expect(leader.maxHp).toBeGreaterThanOrEqual(Math.floor(threatScaling(6).leaderHp * 0.9));
    expect(leader.maxHp).toBeLessThanOrEqual(Math.ceil(threatScaling(6).leaderHp * 1.2));
    const arrival = engine.getState().recentEvents.find((e) => e.type === 'arrival');
    expect(arrival?.message).toMatch(/threat level 6/);
    expect(arrival?.message).toContain(threatScaling(6).gear);
  });
});

/* ------------------------------------------------------------------ */
/* 4. Plot drops                                                       */
/* ------------------------------------------------------------------ */

describe('plot drops', () => {
  it('pool has 18+ fragments and never repeats until exhausted', () => {
    expect(PLOT_FRAGMENTS.length).toBeGreaterThanOrEqual(18);
    const used = new Set<string>();
    const titles: string[] = [];
    for (let i = 0; i < PLOT_FRAGMENTS.length; i++) {
      const fragment = pickPlotFragment(used, 10, 100, 0);
      titles.push(fragment.title);
      used.add(fragment.title);
    }
    expect(new Set(titles).size).toBe(PLOT_FRAGMENTS.length);
    // Progression-aware: at level 1 / 0 kills only early fragments.
    const early = pickPlotFragment(new Set(), 1, 0, 0.99);
    expect(early.minLevel).toBe(1);
    expect(early.minKills).toBe(0);
  });

  function massacreEngine(seed: number, count: number): GameEngine {
    const intruders = Array.from({ length: count }, () =>
      intruder({
        roomId: 'room_b',
        hp: 1,
        maxHp: 1,
        threatLevel: 2,
        partyStrength: 41,
        partyName: 'The Doomed Ledger-Keepers',
      }),
    );
    const monsters = Array.from({ length: count }, () => monster({ roomId: 'room_b' }));
    return engineWith({ intruders, monsters, guild: { inspectorVisited: true } }, seed);
  }

  it('30% of the dead drop a fragment, seeded and statistical', () => {
    const engine = massacreEngine(7, 240);
    tickSeconds(engine, 3);
    const state = engine.getState();
    const dead = state.intruders.filter((i) => !i.alive && !i.isInspector).length;
    expect(dead).toBeGreaterThanOrEqual(200);
    const drops = state.droppedItems;
    const rate = drops.length / dead;
    expect(rate).toBeGreaterThan(0.18);
    expect(rate).toBeLessThan(0.42);
    for (const drop of drops) {
      expect(drop.roomId).toBe('room_b');
      expect(drop.floor).toBe(0);
      expect(drop.partyName).toBe('The Doomed Ledger-Keepers');
      expect(drop.partyThreat).toBe(2);
      expect(drop.partyStrength).toBe(41);
      expect(drop.plotTitle.length).toBeGreaterThan(0);
      expect(drop.plotText.length).toBeGreaterThan(0);
      expect(drop.collected).toBe(false);
    }
    // No fragment repeats until the pool is exhausted (letter drops
    // are a separate share of the same 30% and carry no fragment).
    const fragmentDrops = drops.filter((d) => !d.letterSubject);
    const firstPool = fragmentDrops.slice(0, PLOT_FRAGMENTS.length).map((d) => d.plotTitle);
    expect(new Set(firstPool).size).toBe(firstPool.length);
  });

  it('drops are seeded-deterministic and collect into lore', () => {
    const a = massacreEngine(99, 24);
    const b = massacreEngine(99, 24);
    tickSeconds(a, 3);
    tickSeconds(b, 3);
    expect(a.getState().droppedItems.map((d) => d.plotTitle)).toEqual(
      b.getState().droppedItems.map((d) => d.plotTitle),
    );
    expect(a.getState().droppedItems.length).toBeGreaterThan(0);

    const drop = a.getState().droppedItems[0];
    const read = a.manipulate({ kind: 'drop', id: drop.id });
    expect(read.ok, read.message).toBe(true);
    expect(read.message).toContain(drop.plotTitle);
    let state = a.getState();
    expect(state.droppedItems.find((d) => d.id === drop.id)!.collected).toBe(true);
    expect(state.loreCollection).toHaveLength(1);
    expect(state.loreCollection[0]).toMatchObject({
      title: drop.plotTitle,
      partyName: drop.partyName,
      partyThreat: drop.partyThreat,
      partyStrength: drop.partyStrength,
    });
    // Re-reading does not duplicate the lore entry.
    expect(a.manipulate({ kind: 'drop', id: drop.id }).ok).toBe(true);
    expect(a.getState().loreCollection).toHaveLength(1);
    // Absorb path collects too.
    const second = a.getState().droppedItems.find((d) => !d.collected);
    if (second) {
      expect(a.absorbItem(second.id).ok).toBe(true);
      state = a.getState();
      expect(state.droppedItems.find((d) => d.id === second.id)!.collected).toBe(true);
      expect(state.loreCollection.length).toBeGreaterThanOrEqual(2);
    }
    // Stat screen lore section lists collected fragments.
    const all = buildStatScreen(a.getState())
      .sections.flatMap((s) => s.lines)
      .join('\n');
    expect(all).toMatch(/Collected lore/);
    expect(all).toContain(drop.plotTitle);
  });
});

/* ------------------------------------------------------------------ */
/* 5. Floors + boss gate                                               */
/* ------------------------------------------------------------------ */

/** Chain plus an imposing 2x2 room at depth 4 (anchor 2,0). */
function bossRooms(): Room[] {
  return [
    room({
      id: CORE_ROOM_ID,
      kind: 'core_chamber',
      name: 'Core Chamber',
      x: 0,
      z: 0,
      tags: ['core'],
    }),
    room({ id: TUNNEL_ROOM_ID, kind: 'starter_tunnel', name: 'Starter Tunnel', x: 0, z: -1 }),
    room({
      id: ENTRANCE_ROOM_ID,
      kind: 'entrance',
      name: 'Dungeon Entrance',
      x: 0,
      z: -2,
      locked: true,
    }),
    room({
      id: TUTORIAL_ROOM_ID,
      kind: 'tutorial',
      name: 'Practice Alcove',
      x: -1,
      z: -1,
      locked: true,
    }),
    room({ id: 'room_a', kind: 'corridor', name: 'Room A', x: 1, z: 0 }),
    room({
      id: 'room_big',
      kind: 'torchlit_hall',
      name: 'Great Hall',
      x: 2,
      z: 0,
      cells: [
        { x: 2, z: 0 },
        { x: 3, z: 0 },
        { x: 2, z: 1 },
        { x: 3, z: 1 },
      ],
      shapeId: 'rectangle_2x2_r0',
    }),
  ];
}

function bossEngine(overrides: Overrides = {}, seed = 42): GameEngine {
  return engineWith(
    {
      rooms: bossRooms(),
      manaSpentTotal: 800, // dungeon level 5
      dungeonDiscovered: true,
      affinities: {
        Trap_Architecture: 40,
        Alchemy_Spores: 0,
        Blood_Slaughter: 10,
        Psychological_Deception: 0,
        Arcane_Engineering: 0,
        Chaos_Synthesis: 0,
        Dungeon_Ecology: 0,
      },
      guild: { inspectorVisited: true },
      // No random parties crashing the fixture: gate locked shut.
      resonance: { gatekeeper: { mode: 'locked' as const, until: 100000 } },
      ...overrides,
    },
    seed,
  );
}

describe('floors and boss gate', () => {
  it('designate requires an imposing room on the deepest floor', () => {
    const engine = bossEngine();
    const small = engine.designateBossRoom('room_a');
    expect(small.ok).toBe(false);
    expect(small.message).toMatch(/not imposing/i);
    expect(small.message).toContain(`${BOSS_ROOM_MIN_CELLS} cells`);
    expect(engine.designateBossRoom(ENTRANCE_ROOM_ID).ok).toBe(false);
    expect(engine.designateBossRoom('nope').ok).toBe(false);
    // Stair before designation is refused.
    expect(engine.buildStairDown('room_big').ok).toBe(false);
    expect(engine.buildStairDown('room_big').message).toMatch(/boss room/i);
  });

  it('designation spawns a themed boss and satisfies the gate', () => {
    const engine = bossEngine({
      combinations: [
        {
          id: 'combo_1',
          name: 'Test Combo',
          description: '',
          elementIds: ['iron'],
          tags: [],
          manaCost: 1,
          dpCost: 1,
          stability: 50,
          effect: '',
          affinity: 'Trap_Architecture',
        },
      ],
      stats: { kills: 25 },
      killCount: 25,
    });
    expect(engine.getState().bossGate.required).toBe(true);
    const result = engine.designateBossRoom('room_big');
    expect(result.ok).toBe(true);
    const state = engine.getState();
    expect(state.bossGate.required).toBe(false);
    expect(state.bossGate.bossRoomId).toBe('room_big');
    expect(state.bossGate.bossTheme).toMatch(/Trap Architecture/);
    expect(state.bossGate.bossTheme).toMatch(/slaughterhouse/);
    expect(state.bossGate.bossTheme).toMatch(/combination/);
    const bossRoom = state.rooms.find((r) => r.id === 'room_big')!;
    expect(bossRoom.isBossRoom).toBe(true);
    expect(bossRoom.bossTheme).toBe(state.bossGate.bossTheme);
    expect(bossRoom.tags).toContain('boss_room');
    const boss = state.monsters.find((m) => m.isFloorBoss)!;
    expect(boss).toBeDefined();
    expect(boss.species).toBe('gargoyle'); // Trap Architecture guardian
    expect(boss.stage).toBe(2);
    expect(boss.roomId).toBe('room_big');
    expect(boss.floor).toBe(0);
    expect(boss.name).toBe(state.bossGate.bossName);
    expect(boss.maxHp).toBeGreaterThan(80);
    // Idempotent re-designation.
    expect(engine.designateBossRoom('room_big').ok).toBe(true);
    const all = buildStatScreen(state)
      .sections.flatMap((s) => s.lines)
      .join('\n');
    expect(all).toMatch(/Boss gate: satisfied/);
  });

  it('theme follows dominant affinity and kill style; promotes residents', () => {
    const engine = bossEngine({
      affinities: {
        Trap_Architecture: 0,
        Alchemy_Spores: 55,
        Blood_Slaughter: 0,
        Psychological_Deception: 0,
        Arcane_Engineering: 0,
        Chaos_Synthesis: 0,
        Dungeon_Ecology: 0,
      },
      stats: { kills: 2, spared: 9 },
      killCount: 2,
      monsters: [
        monster({
          id: 'resident',
          species: 'slime',
          name: 'Gloob',
          stage: 1,
          boss: false,
          hp: 18,
          maxHp: 18,
          roomId: 'room_big',
          homeRoomId: 'room_big',
          pos: { x: 2, z: 0 },
        }),
      ],
    });
    expect(engine.designateBossRoom('room_big').ok).toBe(true);
    const state = engine.getState();
    expect(state.bossGate.bossTheme).toMatch(/Alchemy & Spores/);
    expect(state.bossGate.bossTheme).toMatch(/merciful/);
    const boss = state.monsters.find((m) => m.isFloorBoss)!;
    expect(boss.id).toBe('resident'); // promoted, not spawned
    expect(boss.species).toBe('slime');
    expect(boss.stage).toBe(2);
    expect(boss.name).toMatch(/Gloob/);
  });

  it('stair needs the level gate, then opens floor 1 with a landing', () => {
    const early = bossEngine({ manaSpentTotal: 600 }); // level 4
    expect(early.designateBossRoom('room_big').ok).toBe(true);
    const refused = early.buildStairDown('room_big');
    expect(refused.ok).toBe(false);
    expect(refused.message).toMatch(/dungeon level 5/);
    expect(early.getState().floorsUnlocked).toBe(0);

    const engine = bossEngine();
    expect(engine.designateBossRoom('room_big').ok).toBe(true);
    // Stair must come from the boss room itself.
    expect(engine.buildStairDown('room_a').ok).toBe(false);
    const result = engine.buildStairDown('room_big');
    expect(result.ok).toBe(true);
    const state = engine.getState();
    expect(state.floorsUnlocked).toBe(1);
    const bossRoom = state.rooms.find((r) => r.id === 'room_big')!;
    expect(bossRoom.stairToFloor).toBe(1);
    const landing = state.rooms.find((r) => r.floor === 1)!;
    expect(landing).toBeDefined();
    expect(landing.kind).toBe('stairwell');
    expect(landing.stairToFloor).toBe(0);
    expect(landing.cells.length).toBeGreaterThanOrEqual(2);
    // Core migrates to maximum depth: the landing.
    expect(state.coreRoomId).toBe(landing.id);
    // Lower floor is deeper than every upper room.
    const landingDepth = engine.roomEditable(landing.id).depth;
    for (const r of state.rooms.filter((x) => x.floor === 0)) {
      expect(landingDepth).toBeGreaterThan(engine.roomEditable(r.id).depth);
    }
    // Gate resets for floor 2 (needs level 10).
    expect(state.bossGate).toMatchObject({ nextFloor: 2, required: false, bossRoomId: null });
    // Digging on floor 1 works; floor 2 is not open.
    const candidates = engine.candidateCells(1);
    expect(candidates.length).toBeGreaterThan(0);
    expect(candidates.every((c) => c.floor === 1)).toBe(true);
    let dug: ReturnType<typeof engine.buildAt> | null = null;
    for (const cell of candidates) {
      for (let reroll = 0; reroll < 30 && !dug?.ok; reroll++) {
        dug = engine.buildAt('build_corridor', cell.x, cell.z, { floor: 1, reroll });
      }
      if (dug?.ok) break;
    }
    expect(dug?.ok).toBe(true);
    expect(engine.getState().rooms.find((r) => r.id === dug!.roomId)!.floor).toBe(1);
    expect(engine.buildAt('build_corridor', 0, 3, { floor: 2 }).message).toMatch(/not open/i);
    // Boss designation must now be on floor 1.
    expect(engine.designateBossRoom('room_big').message).toMatch(/deepest floor/i);
    // Core migrates deeper on floor 1 after excavation.
    tickSeconds(engine, 15);
    expect(engine.getState().coreRoomId).toBe(dug!.roomId);
  });

  it('at level 10 the next boss gate is required immediately', () => {
    const engine = bossEngine({ manaSpentTotal: 1800 }); // level 10
    expect(engine.designateBossRoom('room_big').ok).toBe(true);
    expect(engine.buildStairDown('room_big').ok).toBe(true);
    expect(engine.getState().bossGate).toMatchObject({ nextFloor: 2, required: true });
  });

  it('adventurers descend the stair toward the core, fighting the boss', () => {
    const engine = bossEngine({
      intruders: [
        intruder({
          roomId: ENTRANCE_ROOM_ID,
          goal: 'core',
          hp: 9999,
          maxHp: 9999,
          // Enforcement never breaks morale: they fight through.
          isEnforcement: true,
          threatLevel: 8,
          partyName: 'The Descenders',
          partyStrength: 90,
        }),
      ],
    });
    expect(engine.designateBossRoom('room_big').ok).toBe(true);
    expect(engine.buildStairDown('room_big').ok).toBe(true);
    expect(engine.getState().coreRoomId).not.toBe('room_big');
    // The party must fight through the guardian, then descend.
    const descended = tickUntil(engine, (s) => s.intruders[0].floor === 1, 600);
    expect(
      descended,
      JSON.stringify({
        intruder: engine.getState().intruders[0],
        boss: engine.getState().monsters.find((m) => m.isFloorBoss),
        coreRoomId: engine.getState().coreRoomId,
        gameOver: engine.getState().gameOver,
        ending: engine.getState().ending,
        time: engine.getState().time,
      }),
    ).toBe(true);
    const state = engine.getState();
    expect(state.intruders[0].alive).toBe(true);
    // While they are below, every floor-0 room is locked and the
    // landing (occupied/deeper) follows the same depth rule.
    expect(engine.roomEditable('room_a').editable).toBe(false);
  });

  it('a slain floor boss reforms after 60s at a cost', () => {
    const engine = bossEngine({
      coreHp: 100000,
      coreMaxHp: 100000, // rivals claw it meanwhile
      monsters: [
        monster({
          id: 'rival_1',
          species: 'wraith',
          name: 'Rival Revenant',
          faction: 'rival',
          hp: 9999,
          maxHp: 9999,
          roomId: 'room_big',
          homeRoomId: 'room_big',
          pos: { x: 2, z: 0 },
        }),
        monster({
          id: 'rival_2',
          species: 'skeleton',
          name: 'Rival Thrall',
          faction: 'rival',
          hp: 9999,
          maxHp: 9999,
          roomId: 'room_big',
          homeRoomId: 'room_big',
          pos: { x: 2, z: 0 },
        }),
      ],
    });
    expect(engine.designateBossRoom('room_big').ok).toBe(true);
    const bossId = engine.getState().monsters.find((m) => m.isFloorBoss)!.id;
    expect(tickUntil(engine, (s) => !s.monsters.find((m) => m.id === bossId)!.alive, 300)).toBe(
      true,
    );
    expect(engine.getState().recentEvents.some((e) => e.type === 'floor_boss_slain')).toBe(true);
    // Reforming takes the full delay.
    tickSeconds(engine, 30);
    expect(engine.getState().monsters.find((m) => m.id === bossId)!.alive).toBe(false);
    const reformed = tickUntil(engine, (s) => s.monsters.find((m) => m.id === bossId)!.alive, 120);
    expect(
      reformed,
      JSON.stringify({
        boss: engine.getState().monsters.find((m) => m.id === bossId),
        mana: engine.getState().mana,
        dp: engine.getState().dp,
        gameOver: engine.getState().gameOver,
        ending: engine.getState().ending,
        time: engine.getState().time,
        events: engine.getState().recentEvents.slice(-5),
      }),
    ).toBe(true);
    const boss = engine.getState().monsters.find((m) => m.id === bossId)!;
    expect(boss.hp).toBe(boss.maxHp);
    expect(boss.roomId).toBe('room_big');
    expect(engine.getState().recentEvents.some((e) => e.type === 'floor_boss_reformed')).toBe(true);
  });
});

/* ------------------------------------------------------------------ */
/* 7. Random footprints                                                */
/* ------------------------------------------------------------------ */

describe('random footprints', () => {
  it('minimum footprint is 2 cells = 72 m²; shapes vary and include anchor', () => {
    expect(MIN_ROOM_AREA_M2).toBe(72);
    const engine = engineWith();
    const shapeBases = new Set<string>();
    for (let x = -6; x <= 6; x++) {
      for (let z = -6; z <= 6; z++) {
        for (const optionId of ['build_corridor', 'build_library']) {
          const fp = engine.footprintFor(optionId, x, z);
          expect(fp.cells.length).toBeGreaterThanOrEqual(2);
          expect(fp.cells.length).toBeLessThanOrEqual(6);
          expect(fp.cells.some((c) => c.x === x && c.z === z)).toBe(true);
          expect(new Set(fp.cells.map((c) => `${c.x},${c.z}`)).size).toBe(fp.cells.length);
          shapeBases.add(fp.shapeId.replace(/_r\d+m?$/, ''));
        }
      }
    }
    expect(shapeBases.size).toBeGreaterThanOrEqual(6);
    expect(shapeBases.has('domino')).toBe(true);
    expect([...shapeBases].some((s) => s.startsWith('rectangle'))).toBe(true);
    expect([...shapeBases].some((s) => s.startsWith('l_'))).toBe(true);
    expect([...shapeBases].some((s) => s.startsWith('t_'))).toBe(true);
    expect([...shapeBases].some((s) => s.startsWith('u_'))).toBe(true);
    expect([...shapeBases].some((s) => s.startsWith('hall'))).toBe(true);
  });

  it('preview is deterministic and identical to what buildAt excavates', () => {
    const engine = engineWith();
    const preview = engine.footprintFor('build_corridor', 4, 0, { reroll: 3 });
    expect(engine.footprintFor('build_corridor', 4, 0, { reroll: 3 })).toEqual(preview);
    const can = engine.canBuildAt('build_corridor', 4, 0, { reroll: 3 });
    expect(can.footprint).toEqual(preview.cells);
    expect(can.manaCost).toBe(preview.manaCost);
    expect(can.dpCost).toBe(preview.dpCost);
    if (can.ok) {
      const built = engine.buildAt('build_corridor', 4, 0, { reroll: 3 });
      expect(built.ok).toBe(true);
      const room = engine.getState().rooms.find((r) => r.id === built.roomId)!;
      expect(room.cells).toEqual(preview.cells);
      expect(room.shapeId).toBe(preview.shapeId);
    }
    // Reroll changes the shape somewhere.
    const shapes = new Set(
      Array.from(
        { length: 12 },
        (_, reroll) => engine.footprintFor('build_corridor', 4, 0, { reroll }).shapeId,
      ),
    );
    expect(shapes.size).toBeGreaterThan(1);
    expect(() => engine.footprintFor('build_nope', 0, 0)).toThrow(/unknown/i);
  });

  it('cost and build time scale with footprint area', () => {
    expect(scaledBuildCost(10, 2)).toBe(10);
    expect(scaledBuildCost(10, 4)).toBe(16);
    expect(scaledBuildCost(10, 6)).toBe(22);
    expect(scaledBuildCost(0, 6)).toBe(0);
    const engine = engineWith();
    // Find a small and a large corridor footprint at the same anchor.
    let small: ReturnType<typeof engine.footprintFor> | null = null;
    let large: ReturnType<typeof engine.footprintFor> | null = null;
    for (let reroll = 0; reroll < 60; reroll++) {
      const fp = engine.footprintFor('build_corridor', 6, 6, { reroll });
      if (fp.cells.length === 2 && !small) small = fp;
      if (fp.cells.length >= 5 && !large) large = fp;
    }
    expect(small).not.toBeNull();
    expect(large).not.toBeNull();
    expect(large!.manaCost).toBeGreaterThan(small!.manaCost);
  });

  it('placement rejects footprint overlap, bounds, and non-adjacency', () => {
    const engine = engineWith();
    // Anchor on the core cell: footprint overlaps.
    expect(engine.buildAt('build_corridor', 0, 0).message).toMatch(/overlap/i);
    // Far from any room.
    expect(engine.buildAt('build_corridor', 8, 8).message).toMatch(/next to/i);
    // Footprint crossing the build bounds.
    let bounds = engine.buildAt('build_corridor', 12, 0);
    for (let reroll = 0; reroll < 30 && !/within 12/.test(bounds.message); reroll++) {
      bounds = engine.buildAt('build_corridor', 12, 0, { reroll });
    }
    expect(bounds.ok).toBe(false);
    expect(bounds.message).toMatch(/within 12/);
    // Candidate cells carry floor + hint.
    const cells = engine.candidateCells(0);
    expect(cells.length).toBeGreaterThan(0);
    expect(cells.every((c) => c.floor === 0)).toBe(true);
    expect(cells[0].hint).toEqual(engine.digHint(cells[0].x, cells[0].z, 0));
  });
});
