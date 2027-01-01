/**
 * Shared test fixtures. Suites that historically diverged (character
 * fear/greed, glowing-engine grants, tickUntil budgets, monster boss
 * flag, id counters) keep those differences explicit via overrides /
 * factory options at the call site — defaults here match the most
 * common historical fixture.
 */
import { createGameEngine } from '../src/game/engine';
import type {
  BehaviorSample,
  CharacterDef,
  GameEngine,
  GameState,
  Intruder,
  Monster,
  Room,
  Storylet,
} from '../src/game/types';
import {
  CORE_ROOM_ID,
  ENTRANCE_ROOM_ID,
  TUNNEL_ROOM_ID,
  TUTORIAL_ROOM_ID,
} from '../src/game/types';

export type Overrides = NonNullable<Parameters<typeof createGameEngine>[0]>['initialOverrides'];

export function fixtureCharacter(overrides: Partial<CharacterDef> = {}): CharacterDef {
  return {
    id: 'fixture_hero',
    name: 'Fixture Hero',
    role: 'Delver',
    archetype: 'Test subject',
    faction: 'Guild of Tests',
    visual_preset: { body: '#fff', accent: '#000', gear: 'sword', silhouette: 'heroic' },
    persona: 'Brave, curious, and conveniently deterministic.',
    speech_style: 'Short declarative sentences.',
    few_shot_lines: ['I have come for the treasure.', 'The dark does not scare me.'],
    base_weight: 10,
    appearance_modifiers: [],
    fear: 20,
    greed: 50,
    suspicion: 30,
    trust: 40,
    loyalty: 10,
    alive: true,
    ...overrides,
  };
}

export function fixtureStorylet(overrides: Partial<Storylet> = {}): Storylet {
  return {
    storylet_id: 'fixture_scene',
    title: 'Fixture Scene',
    category: 'negotiation_bluffing',
    conditions: {},
    priority: 5,
    cooldown: 0,
    repeatable: true,
    scene_goal: 'the intruder hesitates before a whispering door',
    relevant_facts_keys: ['turn', 'threat'],
    allowed_outcomes: ['BLUFF', 'THREATEN', 'SPARE', 'KILL'],
    default_effects: {
      mana_change: 0,
      dp_change: 0,
      npc_suspicion_delta: 0,
      npc_trust_delta: 0,
      world_threat_delta: 0,
      affinity_deltas: {},
      new_memory_tags: [],
      items_absorbed: [],
      events_summary_line: '',
    },
    ...overrides,
  };
}

/** Tick in 1s slices (tick clamps a single call to 5s). */
export function tickSeconds(engine: GameEngine, seconds: number): void {
  for (let t = 0; t < seconds; t += 1) engine.tick(Math.min(1, seconds - t));
}

/**
 * Tick 1s at a time until predicate holds. `recheckAtEnd` preserves
 * the integration-village variant that re-tests the predicate once
 * after the budget is exhausted.
 */
export function tickUntil(
  engine: GameEngine,
  predicate: (state: GameState) => boolean,
  maxSeconds = 900,
  recheckAtEnd = false,
): boolean {
  for (let t = 0; t < maxSeconds; t++) {
    engine.tick(1);
    if (predicate(engine.getState())) return true;
  }
  return recheckAtEnd ? predicate(engine.getState()) : false;
}

export function sample(overrides: Partial<BehaviorSample> = {}): BehaviorSample {
  return {
    dt: 0.5,
    pos: { x: 0, z: 0 },
    height: 1.6,
    gazePitch: 0,
    gazeYaw: 0,
    yawRate: 0,
    speed: 0,
    roomKind: null,
    nearTags: [],
    nearestIntruderDist: null,
    dialogueActive: false,
    interactedTags: [],
    actionTags: [],
    events: [],
    engagement: 1,
    idle: false,
    ...overrides,
  };
}

/** Feed the same behavior sample for `seconds` of behavior time. */
export function feed(
  engine: GameEngine,
  overrides: Partial<BehaviorSample>,
  seconds: number,
  dt = 0.5,
): void {
  const s = sample({ ...overrides, dt });
  for (let t = 0; t < seconds; t += dt) engine.observeBehavior(s);
}

export function fixtureRoom(
  partial: Partial<Room> & Pick<Room, 'id' | 'kind' | 'name' | 'x' | 'z'>,
): Room {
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
 * Linear chain-dungeon fixtures shared by levels-floors and
 * integration-village: entrance(0) - tunnel(1) - core(2) - a(3) -
 * b(4) - c(5), branch d(4) off a, plus the tutorial alcove.
 * Historical divergences are options: levels used separate
 * intruder/monster counters, a boss monster, a room_big position,
 * and rich default grants; village shared one counter, a non-boss
 * monster, and bare grants.
 */
export function createChainFixtures(options: {
  sharedCounter?: boolean;
  monsterBoss?: boolean;
  includeBigRoomPos?: boolean;
  defaultOverrides?: Overrides;
}) {
  let intruderCounter = 0;
  let monsterCounter = 0;
  const nextIntruderId = () => ++intruderCounter;
  const nextMonsterId = () => (options.sharedCounter ? ++intruderCounter : ++monsterCounter);

  const room = fixtureRoom;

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

  function intruder(partial: Partial<Intruder> = {}): Intruder {
    const n = nextIntruderId();
    const roomId = partial.roomId ?? 'room_b';
    const posByRoom: Record<string, { x: number; z: number }> = {
      [ENTRANCE_ROOM_ID]: { x: 0, z: -2 },
      [TUNNEL_ROOM_ID]: { x: 0, z: -1 },
      [CORE_ROOM_ID]: { x: 0, z: 0 },
      room_a: { x: 1, z: 0 },
      room_b: { x: 2, z: 0 },
      room_c: { x: 3, z: 0 },
      room_d: { x: 1, z: 1 },
      ...(options.includeBigRoomPos ? { room_big: { x: 2, z: 0 } } : {}),
    };
    return {
      id: `intruder_${n}`,
      characterId: `archetype_${n}`,
      name: `Adventurer ${n}`,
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
      partyId: `party_${n}`,
      threatLevel: 1,
      partyStrength: 25,
      partyName: `Party ${n}`,
      floor: 0,
      ...partial,
    };
  }

  function monster(partial: Partial<Monster> = {}): Monster {
    const n = nextMonsterId();
    return {
      id: `monster_${n}`,
      species: 'gargoyle',
      name: `Monster ${n}`,
      stage: 2,
      boss: options.monsterBoss ?? false,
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
        ...options.defaultOverrides,
        rooms: chainRooms(),
        ...overrides,
      },
    });
  }

  return { room, chainRooms, intruder, monster, engineWith };
}
