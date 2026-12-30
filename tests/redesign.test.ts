import { describe, expect, it } from 'vitest';
import {
  BUILD_OPTIONS,
  COMBINE_ELEMENTS,
  ITEM_CATALOG,
  MONSTER_OPTIONS,
} from '../src/game/catalog';
import { validateCombination } from '../src/game/combinations';
import { DISCOVERY_LABELS, discoveryForCell } from '../src/game/delving';
import { DELVING_DISCOVERIES, ELEMENT_DISCOVERY_SOURCES } from '../src/game/discovery';
import { arrivalLambda, computeManaEmission, EMISSION_CONFIG } from '../src/game/emission';
import {
  createGameEngine,
  createRng,
  initialState,
  OPENING_MESSAGE,
  STARTING_MANA,
} from '../src/game/engine';
import { RESONANCE_VECTORS } from '../src/game/resonance';
import type {
  BehaviorSample,
  CharacterDef,
  DiscoveryKind,
  GameEngine,
  GameState,
  Monster,
  Room,
  Storylet,
} from '../src/game/types';
import { CORE_ROOM_ID, ENTRANCE_ROOM_ID, TUNNEL_ROOM_ID } from '../src/game/types';

/* ------------------------------------------------------------------ */
/* Fixtures                                                            */
/* ------------------------------------------------------------------ */

function fixtureCharacter(overrides: Partial<CharacterDef> = {}): CharacterDef {
  return {
    id: 'fixture_hero',
    name: 'Fixture Hero',
    role: 'Delver',
    archetype: 'Test subject',
    faction: 'Guild of Tests',
    visual_preset: { body: '#fff', accent: '#000', gear: 'sword', silhouette: 'heroic' },
    persona: 'Brave, curious, and conveniently deterministic.',
    speech_style: 'Short declarative sentences.',
    few_shot_lines: ['I have come for the treasure.'],
    base_weight: 10,
    appearance_modifiers: [],
    fear: 10,
    greed: 20,
    suspicion: 30,
    trust: 40,
    loyalty: 10,
    alive: true,
    ...overrides,
  };
}

function fixtureStorylet(overrides: Partial<Storylet> = {}): Storylet {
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

function fixtureEngine(
  seed = 42,
  initialOverrides?: Parameters<typeof createGameEngine>[0]['initialOverrides'],
  character: CharacterDef = fixtureCharacter(),
  storylet: Storylet = fixtureStorylet(),
): GameEngine {
  return createGameEngine({
    seed,
    characters: [character],
    storylets: [storylet],
    initialOverrides,
  });
}

function tickSeconds(engine: GameEngine, seconds: number): void {
  for (let t = 0; t < seconds; t += 1) engine.tick(Math.min(1, seconds - t));
}

function tickUntil(
  engine: GameEngine,
  predicate: (state: GameState) => boolean,
  maxSeconds = 900,
): boolean {
  for (let t = 0; t < maxSeconds; t++) {
    engine.tick(1);
    if (predicate(engine.getState())) return true;
  }
  return false;
}

function sample(overrides: Partial<BehaviorSample> = {}): BehaviorSample {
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

function feed(engine: GameEngine, overrides: Partial<BehaviorSample>, seconds: number, dt = 0.5) {
  const s = sample({ ...overrides, dt });
  for (let t = 0; t < seconds; t += dt) engine.observeBehavior(s);
}

let roomCounter = 0;
function readyRoom(kind: Room['kind'], tags: string[] = [], traps = 0): Room {
  roomCounter += 1;
  return {
    id: `fixture_room_${roomCounter}`,
    kind,
    name: kind,
    x: roomCounter,
    z: 5,
    floor: 0,
    cells: [{ x: roomCounter, z: 5 }],
    level: 1,
    tags,
    locked: false,
    status: 'ready',
    buildRemaining: 0,
    buildTotal: 0,
    traps,
    trapCooldownUntil: 0,
    effectCooldownUntil: 0,
    discovery: null,
    contested: false,
  };
}

function fixtureMonster(species: Monster['species'], maxHp: number, stage: 1 | 2 = 1): Monster {
  roomCounter += 1;
  return {
    id: `fixture_monster_${roomCounter}`,
    species,
    name: species,
    stage,
    boss: stage === 2,
    hp: maxHp,
    maxHp,
    loyalty: 50,
    fear: 0,
    quirk: 'fixture',
    deeds: 0,
    roomId: CORE_ROOM_ID,
    floor: 0,
    alive: true,
    faction: 'dungeon',
    homeRoomId: CORE_ROOM_ID,
    pos: { x: 0, z: 0 },
    heading: 0,
    attackCooldown: 0,
  };
}

/** A mid-game dungeon: 8 extra rooms, 4 monsters, hoarded mana/wealth. */
function midState(): GameState {
  const state = initialState(1);
  state.manaSpentTotal = 200;
  state.dungeonDiscovered = true;
  state.mana = 80;
  state.threat = 30;
  state.infamy = 20;
  state.rooms.push(
    readyRoom('treasure_vault', ['treasure']),
    readyRoom('fungal_cavern', ['fungal']),
    readyRoom('runic_chamber'),
    readyRoom('library'),
    readyRoom('torchlit_hall'),
    readyRoom('mossy_ruins'),
    readyRoom('spawner_den'),
    readyRoom('corridor', ['mineral'], 1),
  );
  state.monsters.push(
    fixtureMonster('slime', 18),
    fixtureMonster('skeleton', 22),
    fixtureMonster('spider', 20),
    fixtureMonster('goblin', 20),
  );
  state.inventory.push(
    { id: 'gold_coins', name: 'Gold Coins', tags: ['gold'], manaValue: 8, dpValue: 4, count: 3 },
    { id: 'loot_sack', name: 'Loot Sack', tags: ['loot'], manaValue: 10, dpValue: 5, count: 2 },
    { id: 'gem', name: 'Cut Gem', tags: ['gem'], manaValue: 14, dpValue: 7, count: 1 },
  );
  state.combinations.push(
    {
      id: 'combo_a',
      name: 'A',
      description: '',
      elementIds: [],
      tags: [],
      manaCost: 1,
      dpCost: 1,
      stability: 50,
      effect: '',
      affinity: 'Chaos_Synthesis',
    },
    {
      id: 'combo_b',
      name: 'B',
      description: '',
      elementIds: [],
      tags: [],
      manaCost: 1,
      dpCost: 1,
      stability: 50,
      effect: '',
      affinity: 'Chaos_Synthesis',
    },
  );
  state.manaEmission = computeManaEmission(state);
  return state;
}

/** A glowing late dungeon that adventurers can smell from the next hill. */
function glowingState(): GameState {
  const state = initialState(1);
  state.manaSpentTotal = 400;
  state.dungeonDiscovered = true;
  state.mana = 250;
  state.threat = 70;
  state.infamy = 80;
  state.coreLevel = 2;
  state.rooms.push(
    readyRoom('treasure_vault', ['treasure']),
    readyRoom('treasure_vault', ['treasure']),
    readyRoom('runic_chamber'),
    readyRoom('runic_chamber'),
    readyRoom('fungal_cavern', ['fungal']),
    readyRoom('fungal_cavern', ['fungal']),
    readyRoom('alchemy_lab'),
    readyRoom('library'),
    readyRoom('library', ['ruins']),
    readyRoom('torchlit_hall'),
    readyRoom('spawner_den'),
    readyRoom('trap_room', [], 3),
    readyRoom('corridor', ['mineral']),
  );
  state.monsters.push(
    fixtureMonster('slime', 18),
    fixtureMonster('skeleton', 22),
    fixtureMonster('spider', 20),
    fixtureMonster('goblin', 20),
    fixtureMonster('mimic', 30),
    fixtureMonster('spore_priest', 26),
    fixtureMonster('gargoyle', 44, 2),
    fixtureMonster('wraith', 34),
    fixtureMonster('slime', 18),
    fixtureMonster('skeleton', 22),
  );
  state.inventory.push(
    { id: 'gold_coins', name: 'Gold Coins', tags: ['gold'], manaValue: 8, dpValue: 4, count: 5 },
    { id: 'loot_sack', name: 'Loot Sack', tags: ['loot'], manaValue: 10, dpValue: 5, count: 3 },
    { id: 'gem', name: 'Cut Gem', tags: ['gem'], manaValue: 14, dpValue: 7, count: 2 },
    { id: 'relic', name: 'Holy Relic', tags: ['relic'], manaValue: 18, dpValue: 9, count: 1 },
    {
      id: 'mana_crystal',
      name: 'Mana Crystal',
      tags: ['crystal'],
      manaValue: 20,
      dpValue: 6,
      count: 2,
    },
  );
  for (let i = 0; i < 6; i++) {
    state.combinations.push({
      id: `combo_${i}`,
      name: `C${i}`,
      description: '',
      elementIds: [],
      tags: [],
      manaCost: 1,
      dpCost: 1,
      stability: 50,
      effect: '',
      affinity: 'Chaos_Synthesis',
    });
  }
  state.resonance.mutations.push('loose_rocks', 'fungal_room');
  state.manaEmission = computeManaEmission(state);
  return state;
}

/* ------------------------------------------------------------------ */
/* 1. Empty start                                                      */
/* ------------------------------------------------------------------ */

describe('empty start', () => {
  it('starts with nothing but an empty room and a path to the surface', () => {
    const state = initialState(42);
    expect(state.rooms.map((r) => [r.id, r.kind, r.x, r.z])).toEqual([
      [CORE_ROOM_ID, 'core_chamber', 0, 0],
      [TUNNEL_ROOM_ID, 'starter_tunnel', 0, -1],
      [ENTRANCE_ROOM_ID, 'entrance', 0, -2],
      ['room_tutorial', 'tutorial', -1, -1],
    ]);
    expect(state.coreRoomId).toBe(CORE_ROOM_ID);
    expect(state.manaSpentTotal).toBe(0);
    expect(state.dungeonDiscovered).toBe(false);
    expect(state.killCount).toBe(0);
    expect(state.rooms[0].locked).toBe(false);
    expect(state.rooms[1].locked).toBe(false);
    expect(state.rooms[2].locked).toBe(true);
    expect(state.rooms.every((r) => r.status === 'ready' && r.traps === 0)).toBe(true);
    expect(state.inventory).toEqual([]);
    expect(state.monsters).toEqual([]);
    expect(state.intruders).toEqual([]);
    expect(state.combinations).toEqual([]);
    expect(state.blueprints).toEqual([]);
    expect(state.discoveredElements).toEqual([]);
    expect(state.dp).toBe(0);
    expect(state.mana).toBe(STARTING_MANA);
    expect(state.mana).toBe(12);
    expect(state.threat).toBe(0);
    expect(state.infamy).toBe(0);
    expect(state.coreLevel).toBe(1);
    expect(Object.values(state.affinities).every((v) => v === 0)).toBe(true);
    expect(Object.values(state.stats).every((v) => v === 0)).toBe(true);
    expect(state.memoryTags).toEqual([]);
    expect(state.resonance.suggestedCombo).toBeNull();
    expect(state.manaEmission).toBeCloseTo(computeManaEmission(state), 10);
    expect(state.eventLog[0].text).toBe(OPENING_MESSAGE);
    expect(state.recentEvents[0].message).toBe(OPENING_MESSAGE);
    expect(OPENING_MESSAGE).toMatch(/bare stone/);
    expect(OPENING_MESSAGE).toMatch(/path up to daylight/);
  });

  it('first dig is immediate; second room / first slime within ~40s', () => {
    const engine = fixtureEngine(42);
    // Time-to-first-affordable-dig is 0s: some candidate anchor/reroll
    // gives a minimum-size corridor for 10 mana / 0 DP (72 m²).
    let dug: ReturnType<typeof engine.buildAt> | null = null;
    for (const cell of engine.candidateCells()) {
      for (let reroll = 0; reroll < 20 && !dug?.ok; reroll++) {
        const preview = engine.canBuildAt('build_corridor', cell.x, cell.z, { reroll });
        if (preview.ok && preview.manaCost === 10) {
          dug = engine.buildAt('build_corridor', cell.x, cell.z, { reroll });
        }
      }
      if (dug?.ok) break;
    }
    expect(dug?.ok).toBe(true);
    expect(dug?.footprint).toHaveLength(2);
    expect(engine.getState().mana).toBeCloseTo(2, 5);
    expect(engine.getState().dp).toBe(0);

    // A pricier room is not affordable at the bare start...
    const fresh = fixtureEngine(42);
    expect(fresh.canBuildAt('build_mossy_ruins', 1, 0).ok).toBe(false);
    // ...but ambient regen (0.35 mana/s, 0.15 DP/s bare, growing with
    // rooms) makes some mossy-ruins footprint affordable inside a minute.
    tickSeconds(fresh, 40);
    const mossyAffordable = fresh
      .candidateCells()
      .some((cell) =>
        Array.from(
          { length: 20 },
          (_, reroll) => fresh.canBuildAt('build_mossy_ruins', cell.x, cell.z, { reroll }).ok,
        ).some(Boolean),
      );
    expect(mossyAffordable).toBe(true);

    const slimeEngine = fixtureEngine(42);
    tickSeconds(slimeEngine, 30);
    expect(slimeEngine.spawnMonster('slime').ok).toBe(true);
  });

  it('reset returns to the bare start', () => {
    const engine = fixtureEngine(42, { mana: 500, dp: 100 });
    engine.buildAt('build_corridor', 1, 0);
    tickSeconds(engine, 30);
    engine.reset(42);
    expect(engine.getState()).toEqual(initialState(42));
  });
});

/* ------------------------------------------------------------------ */
/* 2. Mana-emission arrivals                                           */
/* ------------------------------------------------------------------ */

describe('mana emission', () => {
  it('is monotonic in stored mana, rooms, wealth, monsters, combos, mutations, core level', () => {
    const base = initialState(1);
    const baseEmission = computeManaEmission(base);

    const hoarding = initialState(1);
    hoarding.mana += 100;
    expect(computeManaEmission(hoarding)).toBeGreaterThan(baseEmission);

    const dug = initialState(1);
    dug.rooms.push(readyRoom('corridor'));
    expect(computeManaEmission(dug)).toBeGreaterThan(baseEmission);
    const vaulted = initialState(1);
    vaulted.rooms.push(readyRoom('treasure_vault', ['treasure']));
    expect(computeManaEmission(vaulted)).toBeGreaterThan(computeManaEmission(dug));

    const rich = initialState(1);
    rich.inventory.push({
      id: 'gem',
      name: 'Cut Gem',
      tags: ['gem'],
      manaValue: 14,
      dpValue: 7,
      count: 3,
    });
    expect(computeManaEmission(rich)).toBeGreaterThan(baseEmission);

    const monstered = initialState(1);
    monstered.monsters.push(fixtureMonster('slime', 18));
    expect(computeManaEmission(monstered)).toBeGreaterThan(baseEmission);
    const bossed = initialState(1);
    bossed.monsters.push(fixtureMonster('gargoyle', 44, 2));
    expect(computeManaEmission(bossed)).toBeGreaterThan(computeManaEmission(monstered));

    const combined = initialState(1);
    combined.combinations.push({
      id: 'c',
      name: 'C',
      description: '',
      elementIds: [],
      tags: [],
      manaCost: 1,
      dpCost: 1,
      stability: 50,
      effect: '',
      affinity: 'Chaos_Synthesis',
    });
    expect(computeManaEmission(combined)).toBeGreaterThan(baseEmission);

    const mutated = initialState(1);
    mutated.resonance.mutations.push('loose_rocks');
    expect(computeManaEmission(mutated)).toBeGreaterThan(baseEmission);

    const levelled = initialState(1);
    levelled.coreLevel = 2;
    expect(computeManaEmission(levelled)).toBeGreaterThan(baseEmission);
  });

  it('lambda is zero before the 67 gate, near-zero bare after it, far higher glowing', () => {
    const bare = initialState(1);
    expect(computeManaEmission(bare)).toBeCloseTo(5.56, 1);
    // Undiscovered: nobody comes, however the emission looks.
    expect(arrivalLambda(bare)).toBe(0);
    bare.manaSpentTotal = 67;
    bare.dungeonDiscovered = true;
    const bareLambda = arrivalLambda(bare);
    expect(bareLambda).toBeGreaterThan(0);
    expect(bareLambda).toBeLessThan(0.001);
    // Expected wait for a first party at bare emission: many minutes.
    expect(1 / bareLambda).toBeGreaterThan(20 * 60);

    const mid = midState();
    const midLambda = arrivalLambda(mid);
    expect(computeManaEmission(mid)).toBeGreaterThan(60);
    expect(midLambda).toBeGreaterThan(bareLambda * 20);
    // Parties of 3-5 now: rarer than the old 1-3 arrivals.
    expect(1 / midLambda).toBeGreaterThan(60);
    expect(1 / midLambda).toBeLessThan(180);

    const glowing = glowingState();
    const glowingLambda = arrivalLambda(glowing);
    expect(computeManaEmission(glowing)).toBeGreaterThan(150);
    expect(glowingLambda).toBeGreaterThan(midLambda);
    expect(1 / glowingLambda).toBeLessThan(60);
    expect(glowingLambda).toBeLessThanOrEqual(EMISSION_CONFIG.lambdaCapPerSecond);
  });

  it('gatekeeper locked => lambda 0; tolled reduces it; resonance/threat scale it', () => {
    const state = glowingState();
    const open = arrivalLambda(state);
    expect(open).toBeGreaterThan(0);

    state.resonance.gatekeeper = { mode: 'locked', until: state.time + 30 };
    expect(arrivalLambda(state)).toBe(0);

    state.resonance.gatekeeper = { mode: 'tolled', until: state.time + 30 };
    expect(arrivalLambda(state)).toBeCloseTo(open * EMISSION_CONFIG.tolledLambdaFactor, 10);

    state.resonance.gatekeeper = { mode: 'open', until: 0 };
    state.resonance.vectors.jumping_repeatedly.value = 95;
    expect(arrivalLambda(state)).toBeGreaterThan(open);
    state.resonance.vectors.jumping_repeatedly.value = 0;
    state.resonance.vectors.threshold_entrance.value = 40;
    expect(arrivalLambda(state)).toBeLessThan(open);
    state.resonance.vectors.threshold_entrance.value = 0;

    const feared = glowingState();
    feared.threat = 0;
    feared.infamy = 0;
    expect(arrivalLambda(feared)).toBeLessThan(open);
  });

  it('spending stored mana lowers emission and lambda', () => {
    const state = midState();
    const before = computeManaEmission(state);
    const lambdaBefore = arrivalLambda(state);
    state.mana -= 60; // as if spent on rooms/monsters/combinations
    expect(computeManaEmission(state)).toBeLessThan(before);
    expect(arrivalLambda(state)).toBeLessThan(lambdaBefore);

    // In the engine, the displayed emission updates right after spending.
    const engine = fixtureEngine(42, { mana: 600, dp: 100 });
    const emissionBefore = engine.getState().manaEmission;
    expect(engine.buildAt('build_corridor', 1, 0).ok).toBe(true);
    expect(engine.getState().manaEmission).toBeLessThan(emissionBefore);
    expect(engine.getState().manaEmission).toBeCloseTo(computeManaEmission(engine.getState()), 10);
  });

  it('manaEmission is recomputed every tick and band crossings whisper once', () => {
    const engine = fixtureEngine(42);
    tickSeconds(engine, 10);
    const state = engine.getState();
    expect(state.manaEmission).toBeCloseTo(computeManaEmission(state), 10);

    // Idle hoarding slowly brightens the bare dungeon across the first
    // emission band (~87s); the whisper fires, but does not spam.
    tickSeconds(engine, 110);
    const whispers = engine.getState().recentEvents.filter((e) => e.type === 'emission');
    expect(whispers.length).toBeGreaterThanOrEqual(1);
    expect(whispers.length).toBeLessThanOrEqual(2);
    expect(engine.getState().eventLog.some((e) => /mana-glow|glimmer|glow/.test(e.text))).toBe(
      true,
    );
  });

  it('locked gate: no arrivals in the engine while locked', () => {
    const engine = fixtureEngine(7, { mana: 600, dp: 100, threat: 40, dungeonDiscovered: true });
    feed(engine, { roomKind: 'entrance', pos: { x: 0, z: -2 } }, 220);
    expect(engine.getState().resonance.unlockedVerbs).toContain('gatekeeper');
    expect(engine.useResonanceVerb('gatekeeper').ok).toBe(true); // tolled
    engine.tick(3);
    expect(engine.useResonanceVerb('gatekeeper').ok).toBe(true); // locked
    const locked = engine.getState();
    expect(locked.resonance.gatekeeper.mode).toBe('locked');
    expect(arrivalLambda(locked)).toBe(0);
    // Even glowing brightly, nobody arrives while the gate is locked
    // (gate duration is 30s; stay inside it).
    tickSeconds(engine, 25);
    expect(engine.getState().intruders).toEqual([]);
    expect(engine.getState().recentEvents.some((e) => e.type === 'arrival')).toBe(false);
  });

  it('seeded determinism: same seed + actions => same arrival times', () => {
    const arrivalTimes = (engine: GameEngine, seconds: number) => {
      tickSeconds(engine, seconds);
      return engine
        .getState()
        .eventLog.filter((e) => /appears at the dungeon entrance/.test(e.text))
        .map((e) => e.time);
    };
    const a = fixtureEngine(123, { mana: 600, dp: 100, threat: 40, dungeonDiscovered: true });
    const b = fixtureEngine(123, { mana: 600, dp: 100, threat: 40, dungeonDiscovered: true });
    const timesA = arrivalTimes(a, 600);
    const timesB = arrivalTimes(b, 600);
    expect(timesA.length).toBeGreaterThan(0);
    expect(timesA).toEqual(timesB);
    expect(a.getState()).toEqual(b.getState());
  });

  it('statistical sanity: Bernoulli arrivals track lambda * T', () => {
    // Pure process at fixed emission: p = 1 - exp(-lambda * dt) per
    // 0.1s substep, exactly as the engine rolls it (no refractory/cap).
    const lambda = arrivalLambda(midState());
    const dt = 0.1;
    const totalSeconds = 20000;
    const rng = createRng(2024);
    const p = 1 - Math.exp(-lambda * dt);
    let arrivals = 0;
    for (let t = 0; t < totalSeconds / dt; t++) {
      if (rng() < p) arrivals += 1;
    }
    const expected = lambda * totalSeconds;
    expect(arrivals).toBeGreaterThan(expected * 0.8);
    expect(arrivals).toBeLessThan(expected * 1.2);
  });

  it('refractory period is respected between parties', () => {
    // Pure process with the refractory rule at glowing lambda.
    const lambda = arrivalLambda(glowingState());
    const dt = 0.1;
    const p = 1 - Math.exp(-lambda * dt);
    const rng = createRng(99);
    const times: number[] = [];
    let lastArrivalAt = -Infinity;
    for (let step = 0; step < 200000; step++) {
      const time = step * dt;
      if (time - lastArrivalAt < EMISSION_CONFIG.refractorySeconds) continue;
      if (rng() < p) {
        times.push(time);
        lastArrivalAt = time;
      }
    }
    expect(times.length).toBeGreaterThan(50);
    for (let i = 1; i < times.length; i++) {
      expect(times[i] - times[i - 1]).toBeGreaterThanOrEqual(EMISSION_CONFIG.refractorySeconds);
    }
    // Refractory meaningfully throttles the naive lambda * T rate.
    expect(times.length).toBeLessThan(lambda * 20000 * 0.75);

    // And in the engine: party arrival times are never closer than the
    // refractory period.
    const engine = fixtureEngine(123, { mana: 900, dp: 200, threat: 40, dungeonDiscovered: true });
    tickSeconds(engine, 600);
    const partyTimes = [
      ...new Set(
        engine
          .getState()
          .eventLog.filter((e) => /appears at the dungeon entrance/.test(e.text))
          .map((e) => e.time),
      ),
    ].sort((x, y) => x - y);
    expect(partyTimes.length).toBeGreaterThanOrEqual(1);
    for (let i = 1; i < partyTimes.length; i++) {
      expect(partyTimes[i] - partyTimes[i - 1]).toBeGreaterThanOrEqual(
        EMISSION_CONFIG.refractorySeconds - 1e-9,
      );
    }
  });
});

/* ------------------------------------------------------------------ */
/* 3. Discovery-gated combinations                                     */
/* ------------------------------------------------------------------ */

describe('element discovery', () => {
  it('every element has at least one concrete, wired source', () => {
    expect(Object.keys(ELEMENT_DISCOVERY_SOURCES).sort()).toEqual(
      COMBINE_ELEMENTS.map((e) => e.id).sort(),
    );
    const itemIds = new Set(ITEM_CATALOG.map((i) => i.id));
    const delvingKinds = new Set(Object.keys(DISCOVERY_LABELS));
    const roomKinds = new Set(BUILD_OPTIONS.map((o) => o.kind));
    const species = new Set(MONSTER_OPTIONS.map((o) => o.species));
    const vectorIds = new Set(RESONANCE_VECTORS.map((v) => v.id));
    for (const element of COMBINE_ELEMENTS) {
      const sources = ELEMENT_DISCOVERY_SOURCES[element.id];
      expect(sources.length, element.id).toBeGreaterThanOrEqual(1);
      for (const source of sources) {
        expect(source.label.length).toBeGreaterThan(0);
        if (source.kind === 'absorb') expect(itemIds.has(source.id), source.id).toBe(true);
        if (source.kind === 'delving') expect(delvingKinds.has(source.id), source.id).toBe(true);
        if (source.kind === 'room')
          expect(roomKinds.has(source.id as Room['kind']), source.id).toBe(true);
        if (source.kind === 'monster')
          expect(species.has(source.id as Monster['species']), source.id).toBe(true);
        if (source.kind === 'resonance') expect(vectorIds.has(source.id), source.id).toBe(true);
      }
    }
  });

  it('discovery via absorbing an item', () => {
    const engine = fixtureEngine(42, {
      inventory: [
        {
          id: 'scrap_iron',
          name: 'Scrap Iron',
          tags: ['iron', 'metal'],
          manaValue: 6,
          dpValue: 3,
          count: 1,
        },
      ],
    });
    expect(engine.getState().discoveredElements).toEqual([]);
    const result = engine.absorbItem('scrap_iron');
    expect(result.ok).toBe(true);
    expect(result.message).toMatch(/Discovered: iron/);
    const state = engine.getState();
    expect(state.discoveredElements).toEqual(['iron']);
    expect(state.memoryTags).toContain('discovered_iron');
    expect(state.stats.elementsDiscovered).toBe(1);
    expect(
      state.recentEvents.some(
        (e) =>
          e.type === 'element_discovered' && /Discovered: Iron — now combinable/.test(e.message),
      ),
    ).toBe(true);
    expect(state.eventLog.some((e) => /Discovered: Iron — now combinable/.test(e.text))).toBe(true);
  });

  it('discovery via a delving outcome', () => {
    // Seed 1337 hides ancient ruins at (1, 0).
    expect(discoveryForCell(1337, 1, 0)).toBe('ancient_ruins');
    const engine = fixtureEngine(1337, { mana: 100, dp: 50 });
    expect(engine.buildAt('build_corridor', 1, 0).ok).toBe(true);
    // Shaping the corridor itself teaches iron before excavation ends.
    expect(engine.getState().discoveredElements).toContain('iron');
    tickSeconds(engine, 15);
    const state = engine.getState();
    expect(state.discoveredElements).toContain('mirror');
    expect(state.discoveredElements).toContain('gravity_rune');
  });

  it('discovery via building a room kind', () => {
    const engine = fixtureEngine(42, { mana: 100, dp: 50 });
    expect(engine.buildAt('build_torchlit_hall', 1, 0).ok).toBe(true);
    expect(engine.getState().discoveredElements).toContain('torch_flame');
    expect(engine.buildAt('build_mossy_ruins', -1, 0).ok).toBe(true);
    expect(engine.getState().discoveredElements).toContain('memory_moss');
  });

  it('discovery via spawning a monster', () => {
    const engine = fixtureEngine(42, { mana: 100, dp: 50 });
    expect(engine.spawnMonster('spider').ok).toBe(true);
    expect(engine.getState().discoveredElements).toContain('shadow_silk');
    expect(engine.spawnMonster('slime').ok).toBe(true);
    expect(engine.getState().discoveredElements).toContain('slime_core');
  });

  it('discovery via meeting an intruder, a storylet tag, and resonance', async () => {
    const paladin = fixtureCharacter({ id: 'pal', name: 'Pal', role: 'Paladin Inquisitor' });
    const engine = fixtureEngine(
      42,
      { mana: 900, dp: 100, threat: 40, dungeonDiscovered: true },
      paladin,
    );
    expect(tickUntil(engine, (s) => s.intruders.some((i) => i.alive))).toBe(true);
    expect(engine.getState().discoveredElements).toContain('holy_water');

    const bardStorylet = fixtureStorylet({
      default_effects: {
        mana_change: 0,
        dp_change: 0,
        npc_suspicion_delta: 0,
        npc_trust_delta: 0,
        world_threat_delta: 0,
        affinity_deltas: {},
        new_memory_tags: ['bard_song'],
        items_absorbed: [],
        events_summary_line: '',
      },
    });
    const storyEngine = fixtureEngine(42, undefined, fixtureCharacter(), bardStorylet);
    await storyEngine.submitPlayerInput('I bluff them: pretend a dragon sleeps below.');
    expect(storyEngine.getState().discoveredElements).toContain('pun_essence');

    const rocky = fixtureEngine(7);
    feed(rocky, { interactedTags: ['loose_rocks'] }, 45, 0.5);
    expect(rocky.getState().resonance.vectors.loose_rocks.value).toBeGreaterThanOrEqual(30);
    expect(rocky.getState().discoveredElements).toContain('iron');
  });

  it('combine rejects undiscovered elements by name, then succeeds after discovery', () => {
    const bare = fixtureEngine(42, { mana: 200, dp: 100 });
    const rejected = bare.combine(['iron', 'gravity_rune']);
    expect(rejected.ok).toBe(false);
    expect(rejected.message).toMatch(/Iron is undiscovered/);
    expect(bare.getState().combinations).toEqual([]);
    expect(bare.getState().mana).toBe(200);

    // The validation path itself gates when discoveries are provided,
    // and stays a pure recipe check when they are not.
    expect(validateCombination(['iron', 'gravity_rune'], undefined, []).ok).toBe(false);
    expect(validateCombination(['iron', 'gravity_rune'], undefined, ['iron']).reason).toMatch(
      /Gravity Rune is undiscovered/,
    );
    expect(
      validateCombination(['iron', 'gravity_rune'], undefined, ['iron', 'gravity_rune']).ok,
    ).toBe(true);
    expect(validateCombination(['iron', 'gravity_rune']).ok).toBe(true);

    // Discover both in play (corridor -> iron, ancient ruins -> gravity
    // rune), then the same combination succeeds.
    const engine = fixtureEngine(1337, { mana: 200, dp: 100 });
    expect(engine.combine(['iron', 'gravity_rune']).ok).toBe(false);
    expect(engine.buildAt('build_corridor', 1, 0).ok).toBe(true);
    tickSeconds(engine, 15);
    expect(engine.getState().discoveredElements).toEqual(
      expect.arrayContaining(['iron', 'gravity_rune']),
    );
    const combined = engine.combine(['iron', 'gravity_rune']);
    expect(combined.ok).toBe(true);
    expect(engine.getState().combinations).toHaveLength(1);
  });

  it('bootstrap: the first dig always yields a combinable pair', () => {
    // Every delving outcome teaches elements that (with the room built
    // and its loot absorbed) include a pair validateCombination accepts.
    const outcomes = Object.keys(DELVING_DISCOVERIES) as DiscoveryKind[];
    expect(outcomes).toHaveLength(8);
    for (const outcome of outcomes) {
      let seed = 1;
      while (
        discoveryForCell(seed, 1, 0) !== outcome ||
        !fixtureEngine(seed, { mana: 200, dp: 100 }).canBuildAt('build_corridor', 1, 0).ok
      )
        seed += 1;
      const engine = fixtureEngine(seed, { mana: 200, dp: 100 });
      expect(engine.buildAt('build_corridor', 1, 0).ok, outcome).toBe(true);
      tickSeconds(engine, 15);
      for (const item of [...engine.getState().inventory]) {
        engine.absorbItem(item.id);
      }
      const discovered = engine.getState().discoveredElements;
      expect(discovered.length, outcome).toBeGreaterThanOrEqual(2);
      const hasCombinablePair = discovered.some((a, i) =>
        discovered.slice(i + 1).some((b) => validateCombination([a, b]).ok),
      );
      expect(hasCombinablePair, `${outcome}: ${discovered.join(',')}`).toBe(true);
    }
  });

  it('suggestedCombo stays null until all its elements are discovered', () => {
    const engine = fixtureEngine(7, {
      mana: 200,
      dp: 100,
      inventory: [
        {
          id: 'spore_cluster',
          name: 'Spore Cluster',
          tags: ['spore', 'fungus'],
          manaValue: 10,
          dpValue: 4,
          blueprint: 'fungal_cavern',
          count: 1,
        },
      ],
    });
    feed(engine, { events: ['jump'], height: 2 }, 8, 0.5);
    feed(engine, { interactedTags: ['mushrooms'] }, 8, 0.5);
    feed(engine, { interactedTags: ['loose_rocks'] }, 8, 0.5);
    // Resonance condition met, but nothing discovered yet: no suggestion.
    expect(engine.getState().resonance.suggestedCombo).toBeNull();

    expect(engine.absorbItem('spore_cluster').ok).toBe(true); // explosive_spore
    expect(engine.spawnMonster('slime').ok).toBe(true); // slime_core
    expect(engine.getState().resonance.suggestedCombo).toBeNull(); // iron missing

    // Dig a corridor somewhere it fits; shaping it teaches iron.
    let corridorDug = false;
    for (const cell of engine.candidateCells()) {
      for (let reroll = 0; reroll < 20 && !corridorDug; reroll++) {
        corridorDug = engine.buildAt('build_corridor', cell.x, cell.z, { reroll }).ok;
      }
      if (corridorDug) break;
    }
    expect(corridorDug).toBe(true); // iron
    const state = engine.getState();
    expect(state.resonance.suggestedCombo).toEqual(['explosive_spore', 'iron', 'slime_core']);
    expect(state.recentEvents.some((e) => e.type === 'resonance_combo')).toBe(true);
    const combined = engine.combine(state.resonance.suggestedCombo!);
    expect(combined.ok).toBe(true);
    expect(combined.result?.name).toBe('Bouncing Spore-Boulders');
  });
});
