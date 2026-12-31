import { describe, expect, it } from 'vitest';
import { discoveryForCell, hintForCell } from '../src/game/delving';
import { createGameEngine } from '../src/game/engine';
import type { CharacterDef, GameEngine, Storylet } from '../src/game/types';
import { CORE_ROOM_ID, ENTRANCE_ROOM_ID, TUNNEL_ROOM_ID } from '../src/game/types';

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
    few_shot_lines: ['I have come for the treasure.', 'The dark does not scare me.'],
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

function fixtureStorylet(): Storylet {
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
  };
}

/**
 * Fixture engine. The real game starts bare; tests grant starting
 * resources/discoveries explicitly (and glowing fixtures hoard mana)
 * so they can exercise their own mechanic. Arrivals are driven by
 * mana emission now, so intruder tests use a glowing dungeon and
 * tick until a party is drawn in.
 */
function fixtureEngine(
  seed = 42,
  initialOverrides: Parameters<typeof createGameEngine>[0]['initialOverrides'] = {
    mana: 60,
    dp: 25,
    discoveredElements: ['explosive_spore', 'gold_coin_pile'],
  },
): GameEngine {
  return createGameEngine({
    seed,
    characters: [fixtureCharacter()],
    storylets: [fixtureStorylet()],
    initialOverrides,
  });
}

function glowingEngine(seed = 42): GameEngine {
  return fixtureEngine(seed, {
    mana: 600,
    dp: 100,
    threat: 40,
    dungeonDiscovered: true,
    discoveredElements: ['explosive_spore', 'gold_coin_pile'],
  });
}

function tickUntil(
  engine: GameEngine,
  predicate: (state: ReturnType<GameEngine['getState']>) => boolean,
  maxSeconds = 900,
): boolean {
  for (let t = 0; t < maxSeconds; t++) {
    engine.tick(1);
    if (predicate(engine.getState())) return true;
  }
  return false;
}

/** Tick in 1s slices (tick clamps a single call to 5s). */
function tickSeconds(engine: GameEngine, seconds: number): void {
  for (let t = 0; t < seconds; t += 1) engine.tick(Math.min(1, seconds - t));
}

describe('real-time API surface', () => {
  it('has no turn button: advanceTurn and build are gone', () => {
    const engine = fixtureEngine() as unknown as Record<string, unknown>;
    expect(engine.advanceTurn).toBeUndefined();
    expect(engine.build).toBeUndefined();
    expect(typeof engine.tick).toBe('function');
    expect(typeof engine.buildAt).toBe('function');
  });

  it('tick clamps dt to 5s and pause stops time', () => {
    const engine = fixtureEngine();
    engine.tick(100);
    expect(engine.getState().time).toBe(5);
    engine.setPaused(true);
    expect(engine.getState().paused).toBe(true);
    engine.tick(10);
    expect(engine.getState().time).toBe(5);
    engine.setPaused(false);
    engine.tick(1);
    expect(engine.getState().time).toBe(6);
  });

  it('notifies subscribers at most every 0.1s of sim time', () => {
    const engine = fixtureEngine();
    let seen = 0;
    engine.subscribe(() => {
      seen += 1;
    });
    engine.tick(0.05); // no full substep yet
    expect(seen).toBe(0);
    engine.tick(0.05); // completes one 0.1s substep
    expect(seen).toBe(1);
    engine.tick(1); // ten substeps, one notification
    expect(seen).toBe(2);
  });
});

describe('entrance, arrivals, and pathing', () => {
  it('intruders spawn outside the entrance and walk in, locking rooms', () => {
    const engine = glowingEngine();
    expect(tickUntil(engine, (s) => s.intruders.some((i) => i.alive))).toBe(true);
    let state = engine.getState();
    const intruder = state.intruders.find((i) => i.alive);
    expect(intruder).toBeDefined();
    expect(state.recentEvents.some((e) => e.type === 'arrival')).toBe(true);
    // Spawned just outside the entrance cell (0, -2) and already moving in.
    expect(intruder!.pos.z).toBeGreaterThan(-2.8);
    expect(intruder!.path.length + (intruder!.roomId === ENTRANCE_ROOM_ID ? 0 : 1)).toBeGreaterThan(
      0,
    );

    const posBefore = { ...intruder!.pos };
    tickSeconds(engine, 3);
    state = engine.getState();
    const moved = state.intruders.find((i) => i.id === intruder!.id)!;
    expect(Math.hypot(moved.pos.x - posBefore.x, moved.pos.z - posBefore.z)).toBeGreaterThan(0.5);

    // Given time it reaches the tunnel/core and locks them behind it.
    tickSeconds(engine, 20);
    state = engine.getState();
    const tunnel = state.rooms.find((r) => r.id === TUNNEL_ROOM_ID)!;
    expect(tunnel.locked).toBe(true);
    expect(tunnel.lockReason).toMatch(/occupied|between you and the entrance/);
    expect(
      state.recentEvents.some((e) => e.type === 'room_locked' && e.roomId === TUNNEL_ROOM_ID),
    ).toBe(true);
    const core = state.rooms.find((r) => r.id === CORE_ROOM_ID)!;
    expect(core.locked).toBe(true);
    expect(state.coreHp).toBeLessThan(100); // it has been striking the core
  });

  it('a terrified intruder flees back out through the entrance', async () => {
    const engine = glowingEngine();
    expect(tickUntil(engine, (s) => s.intruders.some((i) => i.alive))).toBe(true);
    for (let i = 0; i < 6; i++) await engine.quickReply('THREATEN');
    tickSeconds(engine, 30);
    const state = engine.getState();
    expect(state.stats.intrudersRepelled).toBeGreaterThanOrEqual(1);
  });

  it('arrivals and combat continue without any turns', () => {
    const engine = glowingEngine();
    expect(engine.spawnMonster('slime').ok).toBe(true);
    for (let i = 0; i < 420 && !engine.getState().gameOver; i++) {
      engine.tick(1);
      if (i % 15 === 14) {
        const s = engine.getState();
        const inv = s.inventory[0];
        if (inv) engine.absorbItem(inv.id);
        const den = s.rooms.find((r) => r.status === 'ready' && !r.locked);
        if (den && s.mana > 30) engine.spawnMonster('slime', den.id);
      }
    }
    const state = engine.getState();
    expect(state.time).toBeGreaterThan(60);
    expect(state.intruders.length).toBeGreaterThan(0);
    expect(
      state.stats.kills +
        state.stats.intrudersRepelled +
        state.intruders.filter((i) => i.alive).length,
    ).toBeGreaterThan(0);
    expect(state.eventLog.some((e) => /entrance/.test(e.text))).toBe(true);
    expect(state.eventLog.some((e) => e.kind === 'combat')).toBe(true);
    expect(state.narrativeFeed.length).toBeGreaterThan(0);
  });
});

describe('room edit-lock', () => {
  it('edit verbs work before entry and are rejected after', () => {
    const engine = glowingEngine();

    // Entrance and core refusals from the start.
    expect(engine.placeTrap(ENTRANCE_ROOM_ID).ok).toBe(false);
    expect(engine.spawnMonster('slime', ENTRANCE_ROOM_ID).ok).toBe(false);
    expect(engine.combine(['explosive_spore', 'gold_coin_pile'], ENTRANCE_ROOM_ID).ok).toBe(false);
    expect(engine.repurposeRoom(ENTRANCE_ROOM_ID, 'build_corridor').ok).toBe(false);
    expect(engine.repurposeRoom(CORE_ROOM_ID, 'build_corridor').ok).toBe(false);

    // The tunnel is editable until an intruder enters it.
    expect(engine.placeTrap(TUNNEL_ROOM_ID).ok).toBe(true);
    expect(engine.getState().rooms.find((r) => r.id === TUNNEL_ROOM_ID)!.traps).toBe(1);
    const manaBeforeRemove = engine.getState().mana;
    expect(engine.removeTrap(TUNNEL_ROOM_ID).ok).toBe(true);
    expect(engine.getState().mana).toBe(manaBeforeRemove + 2);
    expect(engine.placeTrap(TUNNEL_ROOM_ID).ok).toBe(true);
    const combo = engine.combine(['explosive_spore', 'gold_coin_pile'], TUNNEL_ROOM_ID);
    expect(combo.ok).toBe(true);
    expect(combo.result?.roomId).toBe(TUNNEL_ROOM_ID);
    // (Spawning into the tunnel itself is covered elsewhere; a tunnel
    // defender would intercept the intruder in the entrance, by design.)
    expect(engine.spawnMonster('slime', CORE_ROOM_ID).ok).toBe(true);

    // Let the first intruder walk in; the tunnel locks behind it.
    tickUntil(engine, (s) => s.rooms.find((r) => r.id === TUNNEL_ROOM_ID)!.locked);
    expect(engine.getState().rooms.find((r) => r.id === TUNNEL_ROOM_ID)!.locked).toBe(true);

    for (const attempt of [
      () => engine.placeTrap(TUNNEL_ROOM_ID),
      () => engine.removeTrap(TUNNEL_ROOM_ID),
      () => engine.spawnMonster('slime', TUNNEL_ROOM_ID),
      () => engine.combine(['explosive_spore', 'gold_coin_pile'], TUNNEL_ROOM_ID),
      () => engine.repurposeRoom(TUNNEL_ROOM_ID, 'build_corridor'),
    ]) {
      const result = attempt();
      expect(result.ok).toBe(false);
      expect(result.message).toMatch(/locked/i);
    }
  });

  it('repurpose changes kind, name, and tags at half cost', () => {
    const engine = fixtureEngine();
    const result = engine.repurposeRoom(TUNNEL_ROOM_ID, 'build_torchlit_hall');
    expect(result.ok).toBe(true);
    const room = engine.getState().rooms.find((r) => r.id === TUNNEL_ROOM_ID)!;
    expect(room.kind).toBe('torchlit_hall');
    expect(room.name).toBe('Torchlit Hall');
    expect(room.tags).toContain('flame');
    expect(engine.getState().mana).toBe(60 - 8); // ceil(15 / 2)
    expect(engine.getState().dp).toBe(25 - 3); // ceil(5 / 2)
    expect(engine.repurposeRoom(TUNNEL_ROOM_ID, 'build_torchlit_hall').ok).toBe(false);
  });

  it('delving deeper than adventurers is allowed; shallow digging is not; spawn falls back clearly', () => {
    const engine = glowingEngine();
    // No defenders: the intruder locks tunnel and core.
    tickUntil(engine, (s) => s.rooms.find((r) => r.id === CORE_ROOM_ID)!.locked);
    expect(engine.getState().rooms.find((r) => r.id === CORE_ROOM_ID)!.locked).toBe(true);
    const refused = engine.spawnMonster('slime');
    expect(refused.ok).toBe(false);
    expect(refused.message).toMatch(/unlocked room/i);
    // Shallow rock beside the entrance is at/above their depth: refused.
    let shallow = engine.buildAt('build_corridor', 1, -2);
    for (let reroll = 0; reroll < 30 && !/between you/i.test(shallow.message); reroll++) {
      shallow = engine.buildAt('build_corridor', 1, -2, { reroll });
    }
    expect(shallow.ok).toBe(false);
    expect(shallow.message).toMatch(/between you and the entrance/i);
    // But delving deeper than the deepest adventurer is allowed, even
    // outward from the locked, occupied core chamber.
    const dug = engine.buildAt('build_corridor', 1, 0);
    expect(dug.ok).toBe(true);
    tickSeconds(engine, 15);
    const room = engine.getState().rooms.find((r) => r.id === dug.roomId)!;
    expect(room.status).toBe('ready');
    // The core reseated in the deeper room and the party followed it
    // in, so the room is now occupied-locked.
    expect(engine.getState().coreRoomId).toBe(room.id);
    expect(engine.roomEditable(room.id).editable).toBe(false);
    expect(engine.roomEditable(room.id).reason).toMatch(/occupied|between you/i);
  });
});

describe('delving', () => {
  it('discovery and hint are deterministic per seed and cell', () => {
    for (const [x, z] of [
      [1, 0],
      [3, -4],
      [-5, 2],
      [0, -3],
    ] as const) {
      expect(discoveryForCell(1337, x, z)).toBe(discoveryForCell(1337, x, z));
      expect(hintForCell(1337, x, z)).toEqual(hintForCell(1337, x, z));
    }
    const engine = fixtureEngine(1337);
    expect(engine.digHint(1, 0)).toEqual(hintForCell(1337, 1, 0));
    // Hint kind is the category of the hidden discovery, never the exact kind.
    const category: Record<string, string> = {
      empty: 'quiet',
      minerals: 'glint',
      treasure_cache: 'glint',
      buried_relic: 'glint',
      ancient_ruins: 'echo',
      rival_dungeon: 'echo',
      fungal_grotto: 'damp',
      hazard: 'danger',
    };
    for (let x = -6; x <= 6; x++) {
      for (let z = -6; z <= 6; z++) {
        expect(hintForCell(99, x, z).kind).toBe(category[discoveryForCell(99, x, z)]);
      }
    }
    // Strength grows with depth.
    expect(hintForCell(99, 8, 0).strength).toBeGreaterThan(hintForCell(99, 1, 0).strength);
  });

  it('a grid scan finds minerals, ruins, and rival dungeons', () => {
    const found = new Set<string>();
    for (let x = -12; x <= 12; x++) {
      for (let z = -12; z <= 12; z++) found.add(discoveryForCell(1337, x, z));
    }
    expect(found.has('minerals')).toBe(true);
    expect(found.has('ancient_ruins')).toBe(true);
    expect(found.has('rival_dungeon')).toBe(true);
    expect(found.size).toBe(8); // every discovery kind is reachable
  });

  it('candidateCells are the empty cells beside ready rooms, with hints', () => {
    const engine = fixtureEngine(1337);
    const cells = engine.candidateCells();
    const keys = cells.map((c) => `${c.x},${c.z}`).sort();
    expect(keys).toEqual(
      ['-1,-2', '-1,0', '0,-3', '0,1', '1,-1', '1,-2', '1,0'].sort(), // (-1,-1) is the tutorial alcove
    );
    for (const cell of cells) {
      expect(cell.hint).toEqual(engine.digHint(cell.x, cell.z));
    }
    // An excavating room is not a digging front; a ready one is.
    expect(engine.buildAt('build_corridor', 1, 0).ok).toBe(true);
    let after = engine.candidateCells().map((c) => `${c.x},${c.z}`);
    expect(after).not.toContain('1,0');
    expect(after).not.toContain('2,0');
    tickSeconds(engine, 15);
    after = engine.candidateCells().map((c) => `${c.x},${c.z}`);
    // The ready footprint (which includes 2,0) is a digging front now.
    expect(after).not.toContain('2,0');
    expect(after).toContain('3,0');
  });

  it('excavation completion applies the discovery effect', () => {
    // Seed 1337 hides ancient ruins at (1, 0).
    expect(discoveryForCell(1337, 1, 0)).toBe('ancient_ruins');
    const engine = fixtureEngine(1337);
    const dug = engine.buildAt('build_corridor', 1, 0);
    expect(dug.ok).toBe(true);
    expect(dug.hint?.kind).toBe('echo');
    tickSeconds(engine, 10);
    const state = engine.getState();
    const room = state.rooms.find((r) => r.id === dug.roomId)!;
    expect(room.status).toBe('ready');
    expect(room.discovery).toBe('ancient_ruins');
    expect(state.stats.discoveries).toBe(1);
    expect(state.blueprints).toHaveLength(1);
    expect(state.inventory.some((i) => i.id === 'ancient_tome')).toBe(true);
    expect(state.memoryTags).toContain('ancient_ruins_found');
    expect(state.recentEvents.some((e) => e.type === 'discovery' && e.roomId === room.id)).toBe(
      true,
    );
  });

  it('a rival dungeon contests the room until its servants are destroyed', () => {
    // Find a seed hiding a rival dungeon in the first diggable cell.
    let seed = 1;
    while (
      discoveryForCell(seed, 1, 0) !== 'rival_dungeon' ||
      !fixtureEngine(seed).canBuildAt('build_corridor', 1, 0).ok
    )
      seed += 1;
    const engine = fixtureEngine(seed, {
      mana: 600,
      dp: 200,
      discoveredElements: ['explosive_spore', 'gold_coin_pile'],
    });
    const dug = engine.buildAt('build_corridor', 1, 0);
    expect(dug.ok).toBe(true);
    tickSeconds(engine, 15);
    let state = engine.getState();
    const room = state.rooms.find((r) => r.id === dug.roomId)!;
    expect(room.discovery).toBe('rival_dungeon');
    expect(room.contested).toBe(true);
    const rivals = state.monsters.filter((m) => m.faction === 'rival' && m.alive);
    expect(rivals).toHaveLength(2);
    expect(state.memoryTags).toContain('rival_dungeon_found');

    // Raise defenders in the contested room and let them settle it.
    for (let i = 0; i < 5; i++) engine.spawnMonster('skeleton', room.id);
    for (
      let i = 0;
      i < 180 && engine.getState().rooms.find((r) => r.id === room.id)!.contested;
      i++
    ) {
      engine.tick(1);
    }
    state = engine.getState();
    expect(state.rooms.find((r) => r.id === room.id)!.contested).toBe(false);
    expect(state.monsters.some((m) => m.faction === 'rival' && m.alive)).toBe(false);
    expect(state.memoryTags).toContain('rival_room_claimed');
    expect(state.recentEvents.some((e) => e.type === 'rival_claimed')).toBe(true);
  });
});
