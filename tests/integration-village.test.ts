import { describe, expect, it } from 'vitest';
import { createGameEngine } from '../src/game/engine';
import { parseSave, SAVE_VERSION, serializeSave } from '../src/game/save';
import { buildStatScreen } from '../src/game/statScreen';
import type { GameEngine, GameState, Intruder, Monster, Room } from '../src/game/types';
import {
  CORE_ROOM_ID,
  ENTRANCE_ROOM_ID,
  TUNNEL_ROOM_ID,
  TUTORIAL_ROOM_ID,
} from '../src/game/types';
import { arrivalProfile, calendarAt } from '../src/game/village';

/* ------------------------------------------------------------------ */
/* Fixtures: entrance - tunnel - core - a - b - c, branch d off a.    */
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

let counter = 0;
function intruder(partial: Partial<Intruder> = {}): Intruder {
  counter += 1;
  const roomId = partial.roomId ?? 'room_b';
  const posByRoom: Record<string, { x: number; z: number }> = {
    [ENTRANCE_ROOM_ID]: { x: 0, z: -2 },
    [TUNNEL_ROOM_ID]: { x: 0, z: -1 },
    [CORE_ROOM_ID]: { x: 0, z: 0 },
    room_a: { x: 1, z: 0 },
    room_b: { x: 2, z: 0 },
    room_c: { x: 3, z: 0 },
    room_d: { x: 1, z: 1 },
  };
  return {
    id: `intruder_${counter}`,
    characterId: `archetype_${counter}`,
    name: `Adventurer ${counter}`,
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
    partyId: `party_${counter}`,
    threatLevel: 1,
    partyStrength: 25,
    partyName: `Party ${counter}`,
    floor: 0,
    ...partial,
  };
}

function monster(partial: Partial<Monster> = {}): Monster {
  counter += 1;
  return {
    id: `monster_${counter}`,
    species: 'gargoyle',
    name: `Monster ${counter}`,
    stage: 2,
    boss: false,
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
    initialOverrides: { rooms: chainRooms(), ...overrides },
  });
}

function tickSeconds(engine: GameEngine, seconds: number): void {
  for (let t = 0; t < seconds; t += 1) engine.tick(1);
}

function tickUntil(
  engine: GameEngine,
  predicate: (s: GameState) => boolean,
  maxSeconds = 300,
): boolean {
  for (let t = 0; t < maxSeconds; t += 1) {
    engine.tick(1);
    if (predicate(engine.getState())) return true;
  }
  return predicate(engine.getState());
}

/* ------------------------------------------------------------------ */

describe('village, seasons, graveyard', () => {
  it('village grows from reputation/level/tourists/contracts and never regresses', () => {
    const engine = engineWith({
      reputation: 60,
      manaSpentTotal: 1000, // dungeon level 6
      touristsHosted: 80,
      contractsCompleted: 6,
      dungeonDiscovered: true,
    });
    tickSeconds(engine, 2);
    const village = engine.getState().village;
    expect(village.stage).toBeGreaterThanOrEqual(3);
    expect(village.buildings).toContain('inn');
    expect(village.population).toBeGreaterThan(0);
    expect(village.noticeBoard.join(' ')).toMatch(/shrine|threshold|notice board/i);
    // Reputation crash does not shrink the village.
    const crashed = engine.getState();
    crashed.reputation = -100;
    engine.loadState(crashed);
    tickSeconds(engine, 2);
    expect(engine.getState().village.stage).toBe(village.stage);
  });

  it('victims are recorded in the graveyard with name and cause', () => {
    const victim = intruder({ name: 'Doomed Dana', hp: 1, maxHp: 1 });
    const engine = engineWith({ intruders: [victim], monsters: [monster()] });
    expect(tickUntil(engine, (s) => s.village.graveyard.length > 0, 30)).toBe(true);
    const stone = engine.getState().village.graveyard[0];
    expect(stone.name).toBe('Doomed Dana');
    expect(stone.epitaph.length).toBeGreaterThan(0);
    expect(stone.day).toBeGreaterThanOrEqual(1);
  });

  it('season/phase modulates arrivals; threat level stays dungeon level', () => {
    // Spring day vs winter night profiles differ as documented.
    const springDay = arrivalProfile('spring', 'day');
    const winterNight = arrivalProfile('winter', 'night');
    expect(springDay.touristWeight).toBeGreaterThan(winterNight.touristWeight);
    expect(winterNight.darkPartyChance).toBeGreaterThan(springDay.darkPartyChance);
    expect(winterNight.threatBias).toBeGreaterThan(springDay.threatBias);

    const arrive = (time: number, seed: number) => {
      const engine = engineWith(
        {
          time,
          mana: 9999,
          threat: 500,
          manaSpentTotal: 1000, // level 6
          dungeonDiscovered: true,
        },
        seed,
      );
      expect(tickUntil(engine, (s) => s.intruders.some((i) => i.alive), 240)).toBe(true);
      return engine.getState().intruders.filter((i) => i.alive);
    };

    const dayParty = arrive(60, 11); // day 1, spring, daytime
    for (const member of dayParty) {
      expect(member.threatLevel).toBe(6);
      expect(member.origin).toBeDefined();
      expect(member.arrivalThreatBias).toBeLessThanOrEqual(0);
    }
    // Winter night: day 22 (winter), deep night fraction.
    const nightParty = arrive(21 * 480 + 430, 11);
    for (const member of nightParty) {
      expect(member.threatLevel).toBe(6); // bias never moves the number
      expect(member.arrivalThreatBias).toBeGreaterThan(0);
    }
    expect(calendarAt(21 * 480 + 430).season).toBe('winter');
  });

  it('dark parties come at night, countermeasure-heavy', () => {
    let dark: Intruder[] | null = null;
    for (let seed = 1; seed <= 24 && !dark; seed += 1) {
      const engine = engineWith(
        {
          time: 21 * 480 + 430, // winter night
          mana: 9999,
          threat: 500,
          manaSpentTotal: 1000,
          dungeonDiscovered: true,
        },
        seed,
      );
      if (tickUntil(engine, (s) => s.intruders.some((i) => i.alive), 120)) {
        const party = engine.getState().intruders.filter((i) => i.alive);
        if (party[0]?.isDarkParty) dark = party;
      }
    }
    expect(dark).not.toBeNull();
    expect(dark![0].origin).toBe('dark');
    expect(dark![0].partyName).toMatch(/Night|Dark|Unlit|Grave/);
    expect(dark!.some((m) => (m.countermeasures ?? []).some((c) => c.kind === 'trap_kit'))).toBe(
      true,
    );
  });
});

describe('avatar evolution', () => {
  it('combining fire elements evolves the wisp', () => {
    const engine = engineWith({
      mana: 9999,
      dp: 9999,
      discoveredElements: ['torch_flame', 'water'],
    });
    expect(engine.getState().avatar.form).toBe('wisp');
    for (let i = 0; i < 8; i += 1) {
      expect(engine.combine(['torch_flame', 'water']).ok).toBe(true);
    }
    const state = engine.getState();
    expect(state.avatar.interactions.ember).toBeGreaterThanOrEqual(24);
    expect(state.avatar.form).toBe('ember_wisp');
    expect(state.avatar.formName.length).toBeGreaterThan(0);
    expect(state.recentEvents.some((e) => e.type === 'avatar_evolved')).toBe(true);
    // Fire combination seeded terrain somewhere.
    expect(state.terrain.cells.some((c) => c.kind === 'fire' || c.kind === 'steam')).toBe(true);
  });
});

describe('terrain in engine', () => {
  it('fire hurts intruders and monsters in the cell, inspector immune, spreads to oil', () => {
    const delver = intruder({ name: 'Toasty Tom' });
    const inspector = intruder({
      name: 'Inspector-General Maud Vellum',
      isInspector: true,
    });
    const beast = monster();
    const engine = engineWith({
      intruders: [delver, inspector],
      monsters: [beast],
      terrain: {
        cells: [
          { roomId: 'room_b', x: 2, z: 0, floor: 0, kind: 'fire', intensity: 2, ttl: 120 },
          { roomId: 'room_c', x: 3, z: 0, floor: 0, kind: 'oil', intensity: 1, ttl: 120 },
        ],
      },
    });
    tickSeconds(engine, 6);
    const state = engine.getState();
    const tom = state.intruders.find((i) => i.id === delver.id)!;
    const maud = state.intruders.find((i) => i.id === inspector.id)!;
    const mob = state.monsters.find((m) => m.id === beast.id)!;
    expect(tom.hp).toBeLessThan(100);
    expect(maud.hp).toBe(100); // inspector immunity
    expect(mob.hp).toBeLessThan(999);
    // Oil next door caught (fire spread) or burned away.
    const oilCell = state.terrain.cells.find((c) => c.x === 3 && c.z === 0);
    expect(oilCell?.kind).not.toBe('oil');
  });

  it('spore terrain kills count as spore deeds and graveyard causes', () => {
    const victim = intruder({ name: 'Spore Sam', hp: 1, maxHp: 1 });
    const engine = engineWith({
      intruders: [victim],
      terrain: {
        cells: [{ roomId: 'room_b', x: 2, z: 0, floor: 0, kind: 'spores', intensity: 3, ttl: 120 }],
      },
    });
    expect(tickUntil(engine, (s) => !s.intruders[0].alive, 30)).toBe(true);
    const state = engine.getState();
    expect(state.deedStats.sporeKills).toBeGreaterThanOrEqual(1);
    expect(state.village.graveyard[0]?.name).toBe('Spore Sam');
    expect(state.village.graveyard[0]?.epitaph).toMatch(/spore/i);
  });

  it('parties path around fire when another way exists', () => {
    const rooms = [
      ...chainRooms(),
      room({ id: 'room_e', kind: 'corridor', name: 'Room E', x: 2, z: 1 }),
      room({ id: 'room_g', kind: 'corridor', name: 'Room G', x: 0, z: 1 }),
    ];
    const delver = intruder({ goal: 'core', fear: 0 });
    const engine = engineWith({
      rooms,
      intruders: [delver],
      terrain: {
        cells: [{ roomId: 'room_a', x: 1, z: 0, floor: 0, kind: 'fire', intensity: 3, ttl: 300 }],
      },
    });
    engine.tick(0.5);
    const after = engine.getState().intruders[0];
    expect(after.path).not.toContain('room_a');
  });
});

describe('nemesis lifecycle', () => {
  it('first fleeing survivor becomes the nemesis, delayed return', () => {
    const survivor = intruder({
      name: 'Lucky Lou',
      roomId: ENTRANCE_ROOM_ID,
      fear: 100,
      partyId: 'party_doomed',
    });
    const mate = intruder({
      name: 'Unlucky Uma',
      hp: 0,
      alive: false,
      partyId: 'party_doomed',
    });
    const engine = engineWith({
      intruders: [survivor, mate],
      manaSpentTotal: 100,
      dungeonDiscovered: true,
    });
    expect(tickUntil(engine, (s) => s.nemesis !== null, 60)).toBe(true);
    const nemesis = engine.getState().nemesis!;
    expect(nemesis.name).toBe('Lucky Lou');
    expect(nemesis.status).toBe('active');
    expect(nemesis.nextRaidAfter).toBeGreaterThan(engine.getState().time);
    expect(nemesis.grudges.length).toBeGreaterThan(0);
  });

  function nemesisFixture(overrides: Overrides = {}, seed = 42): GameEngine {
    return engineWith(
      {
        time: 1000,
        manaSpentTotal: 1000,
        dungeonDiscovered: true,
        nemesis: {
          name: 'Lucky Lou',
          title: 'the Returning',
          classId: 'fighter',
          level: 3,
          gearTier: 1,
          grudges: [{ cause: 'monster:gargoyle', count: 2 }],
          raids: 1,
          escapes: 1,
          status: 'active',
          lastSeenAt: 0,
          nextRaidAfter: 0,
          dialogueSeed: 7,
        },
        ...overrides,
      },
      seed,
    );
  }

  it('scheduled raid leads a party with countermeasures and dialogue', () => {
    const engine = nemesisFixture();
    expect(tickUntil(engine, (s) => s.intruders.some((i) => i.isNemesis && i.alive), 60)).toBe(
      true,
    );
    const state = engine.getState();
    const party = state.intruders.filter((i) => i.alive);
    expect(party.length).toBeGreaterThanOrEqual(3);
    expect(party.length).toBeLessThanOrEqual(5);
    const nemesisBody = party.find((i) => i.isNemesis)!;
    expect(nemesisBody.name).toBe('Lucky Lou');
    expect(nemesisBody.threatLevel).toBe(state.dungeonLevel);
    expect(nemesisBody.origin).toBe('nemesis');
    expect(state.eventLog.map((e) => e.text).join('\n')).toMatch(/Lucky Lou/);
    expect(state.village.noticeBoard.join('\n')).toMatch(/Lucky Lou/);
  });

  it('convertNemesis gated on low hp, resolves outcome', () => {
    const engine = nemesisFixture();
    tickUntil(engine, (s) => s.intruders.some((i) => i.isNemesis && i.alive), 60);
    // Full hp + neutral reputation: refuses.
    expect(engine.convertNemesis().ok).toBe(false);
    const wounded = engine.getState();
    const body = wounded.intruders.find((i) => i.isNemesis)!;
    body.hp = Math.max(1, Math.floor(body.maxHp * 0.2));
    engine.loadState(wounded);
    const result = engine.convertNemesis();
    expect(result.ok, result.message).toBe(true);
    const state = engine.getState();
    expect(state.nemesis?.status).toBe('converted');
    expect(state.intruders.some((i) => i.isNemesis && i.alive)).toBe(false);
    expect(state.deedStats.nemesisOutcomes).toBe(1);
  });

  it('champion nemesis leads enforcement raid; escape crowns them', () => {
    const engine = nemesisFixture();
    const seeded = engine.getState();
    seeded.nemesis!.escapes = 5;
    engine.loadState(seeded);
    expect(tickUntil(engine, (s) => s.intruders.some((i) => i.isNemesis && i.alive), 60)).toBe(
      true,
    );
    const raid = engine.getState().intruders.filter((i) => i.alive);
    expect(raid.every((i) => i.isEnforcement)).toBe(true);
    // Nemesis slips away at full hp -> champion.
    const fleeing = engine.getState();
    const body = fleeing.intruders.find((i) => i.isNemesis)!;
    body.roomId = ENTRANCE_ROOM_ID;
    body.pos = { x: 0, z: -2 };
    body.fear = 100;
    body.goal = 'flee';
    body.path = [];
    engine.loadState(fleeing);
    expect(tickUntil(engine, (s) => s.nemesis?.status === 'champion', 60)).toBe(true);
    expect(engine.getState().deedStats.nemesisOutcomes).toBe(1);
  });
});

describe('titles and letters', () => {
  it('kills earn titles, auto-equip first, letters drop and collect into lore', () => {
    const intruders = Array.from({ length: 80 }, () =>
      intruder({ hp: 1, maxHp: 1, partyName: 'The Doomed Ledger-Keepers' }),
    );
    const monsters = Array.from({ length: 80 }, () => monster());
    const engine = engineWith({ intruders, monsters, guild: { inspectorVisited: true } }, 7);
    tickSeconds(engine, 3);
    const state = engine.getState();
    expect(state.titles.earned.map((e) => e.id)).toContain('one_under_the_hill');
    expect(state.titles.activeTitleId).toBe('one_under_the_hill');
    expect(state.village.noticeBoard.join('\n')).toMatch(/now called the One Under the Hill/);
    expect(state.eventLog.some((e) => /surface names the dungeon/i.test(e.text))).toBe(true);
    const letter = state.droppedItems.find((d) => d.letterSubject && d.letterBody);
    expect(letter).toBeDefined();
    expect(letter!.letterBody!.length).toBeGreaterThan(20);
    const read = engine.manipulate({ kind: 'drop', id: letter!.id });
    expect(read.ok, read.message).toBe(true);
    const lore = engine.getState().loreCollection.find((l) => l.letterSubject);
    expect(lore?.letterSubject).toBe(letter!.letterSubject);
    // setActiveTitle only for earned titles.
    expect(engine.setActiveTitle('not_a_title').ok).toBe(false);
    const other = state.titles.earned.find((e) => e.id !== 'one_under_the_hill');
    if (other) expect(engine.setActiveTitle(other.id).ok).toBe(true);
  });
});

describe('boss possession', () => {
  function possessionFixture(): GameEngine {
    const rooms = chainRooms().map((r) =>
      r.id === 'room_b'
        ? {
            ...r,
            name: 'Boss Arena',
            bossRoom: true,
            bossTheme: 'flame',
            cells: [
              { x: 2, z: 0 },
              { x: 3, z: 0 },
              { x: 2, z: 1 },
              { x: 3, z: 1 },
            ],
          }
        : r,
    );
    const boss = monster({
      name: 'Arena Boss',
      boss: true,
      isFloorBoss: true,
      hp: 500,
      maxHp: 500,
    });
    const party = [
      intruder({ name: 'Locked Lisa', hp: 60, maxHp: 60, fear: 100 }),
      intruder({ name: 'Locked Lars', hp: 60, maxHp: 60, fear: 100 }),
    ];
    return engineWith({ rooms, monsters: [boss], intruders: party });
  }

  it('available, lock-in, boss input, ability terrain, party-dead end', () => {
    const engine = possessionFixture();
    expect(engine.getState().possessionAvailable).toBe(true);
    // Decline puts it on cooldown.
    expect(engine.declineBossPossession().ok).toBe(true);
    expect(engine.startBossPossession().ok).toBe(false);
    const reset = engine.getState();
    reset.possession.declinedUntil = 0;
    engine.loadState(reset);

    const started = engine.startBossPossession();
    expect(started.ok, started.message).toBe(true);
    let state = engine.getState();
    expect(state.possession.active).toBe(true);
    expect(state.possession.lockedIntruderIds).toHaveLength(2);
    // Locked party cannot flee the boss room.
    tickSeconds(engine, 5);
    state = engine.getState();
    for (const member of state.intruders.filter((i) => i.alive)) {
      expect(member.roomId).toBe('room_b');
    }
    // Boss input moves/attacks; ability seeds flame terrain.
    const bossBefore = state.monsters[0].pos;
    engine.bossInput({ moveX: 1, moveZ: 0, attack: true, ability: true }, 1);
    state = engine.getState();
    expect(state.monsters[0].pos.x !== bossBefore.x || state.intruders.some((i) => i.hp < 60)).toBe(
      true,
    );
    expect(state.terrain.cells.some((c) => c.kind === 'fire')).toBe(true);
    // Wipe the locked party through boss attacks -> possession ends.
    const weakened = engine.getState();
    for (const member of weakened.intruders) member.hp = 1;
    engine.loadState(weakened);
    for (let i = 0; i < 12 && engine.getState().possession.active; i += 1) {
      engine.bossInput({ moveX: 0, moveZ: 0, attack: true, ability: true }, 1);
      engine.tick(1);
    }
    state = engine.getState();
    expect(state.possession.active).toBe(false);
    expect(state.possession.endReason).toBe('party_dead');
  });

  it('release and AFK timeout end possession; absent player cannot possess', () => {
    const engine = possessionFixture();
    engine.setPlayerPresent(false);
    expect(engine.getState().possessionAvailable).toBe(false);
    expect(engine.startBossPossession().ok).toBe(false);
    engine.setPlayerPresent(true);
    expect(engine.startBossPossession().ok).toBe(true);
    expect(engine.releaseBossPossession().ok).toBe(true);
    expect(engine.getState().possession.endReason).toBe('released');

    const idle = possessionFixture();
    expect(idle.startBossPossession().ok).toBe(true);
    tickSeconds(idle, 50);
    expect(idle.getState().possession.active).toBe(false);
    expect(idle.getState().possession.endReason).toBe('timeout');
  });
});

describe('adventurer mode', () => {
  it('run starts at entrance, moves, attacks, ability ignites (mage)', () => {
    const beast = monster({
      roomId: ENTRANCE_ROOM_ID,
      homeRoomId: ENTRANCE_ROOM_ID,
      pos: { x: 0, z: -2 },
      hp: 12,
      maxHp: 12,
    });
    const engine = engineWith({ monsters: [beast] });
    const started = engine.startAdventurerRun('mage');
    expect(started.ok, started.message).toBe(true);
    let state = engine.getState();
    expect(state.mode).toBe('adventurer');
    expect(state.playerAdventurer?.classId).toBe('mage');
    expect(state.playerAdventurer?.roomId).toBe(ENTRANCE_ROOM_ID);
    expect(state.adventurerMeta.raids).toBe(1);
    // Attack the beast, then fireball terrain.
    for (let i = 0; i < 4 && engine.getState().monsters[0].alive; i += 1) {
      engine.adventurerInput({ moveX: 0, moveZ: 0, attack: true, ability: false }, 1);
    }
    expect(engine.getState().monsters[0].alive).toBe(false);
    expect(engine.getState().playerAdventurer?.kills).toBeGreaterThanOrEqual(1);
    engine.adventurerInput({ moveX: 0, moveZ: 0, attack: false, ability: true }, 1);
    state = engine.getState();
    expect(state.terrain.cells.some((c) => c.kind === 'fire')).toBe(true);
    // Move toward the tunnel.
    const zBefore = state.playerAdventurer!.z;
    engine.adventurerInput({ moveX: 0, moveZ: 1, attack: false, ability: false }, 1);
    expect(engine.getState().playerAdventurer!.z).toBeGreaterThan(zBefore);
  });

  it('death records meta + graveyard and respawns a successor; core strike wins', () => {
    const beast = monster({
      roomId: ENTRANCE_ROOM_ID,
      homeRoomId: ENTRANCE_ROOM_ID,
      pos: { x: 0, z: -2 },
    });
    const engine = engineWith({ monsters: [beast] });
    engine.startAdventurerRun('fighter');
    const firstName = engine.getState().playerAdventurer!.name;
    const fragile = engine.getState();
    fragile.playerAdventurer!.hp = 1;
    engine.loadState(fragile);
    expect(tickUntil(engine, (s) => s.adventurerMeta.deaths >= 1, 60)).toBe(true);
    let state = engine.getState();
    expect(state.village.graveyard.some((g) => g.name === firstName)).toBe(true);
    expect(state.playerAdventurer?.alive).toBe(true);
    expect(state.playerAdventurer?.roomId).toBe(ENTRANCE_ROOM_ID);
    expect(state.adventurerRun?.outcome).toBe('dead');

    // Successor reaches the core and strikes it: victory, core reforms.
    const atCore = engine.getState();
    atCore.monsters = [];
    atCore.coreHp = 5;
    atCore.playerAdventurer!.x = 0;
    atCore.playerAdventurer!.z = 0;
    atCore.playerAdventurer!.roomId = CORE_ROOM_ID;
    atCore.adventurerRun!.outcome = 'active';
    engine.loadState(atCore);
    const strike = engine.adventurerInput({ moveX: 0, moveZ: 0, attack: true, ability: false }, 1);
    expect(strike.ok, strike.message).toBe(true);
    state = engine.getState();
    expect(state.adventurerMeta.victories).toBe(1);
    expect(state.mode).toBe('dungeon');
    expect(state.coreHp).toBeGreaterThanOrEqual(Math.floor(state.coreMaxHp / 2));
    // Explicit respawn starts a fresh raid.
    expect(engine.respawnAdventurer().ok).toBe(true);
    expect(engine.getState().mode).toBe('adventurer');
  });
});

describe('guest adventurers', () => {
  it('add/input/remove; guests are flagged intruders', () => {
    const beast = monster({
      roomId: ENTRANCE_ROOM_ID,
      homeRoomId: ENTRANCE_ROOM_ID,
      pos: { x: 0, z: -2 },
      hp: 10,
      maxHp: 10,
    });
    const engine = engineWith({ monsters: [beast] });
    const added = engine.addGuestAdventurer('guest-1', 'Visiting Vera', 'mage');
    expect(added.ok, added.message).toBe(true);
    let state = engine.getState();
    const guestBody = state.intruders.find((i) => i.isGuest)!;
    expect(guestBody.name).toBe('Visiting Vera');
    expect(guestBody.origin).toBe('guest');
    expect(state.guestAdventurers).toHaveLength(1);
    // Duplicate add is a no-op success.
    expect(engine.addGuestAdventurer('guest-1', 'Visiting Vera', 'mage').ok).toBe(true);
    expect(engine.getState().guestAdventurers).toHaveLength(1);
    // Input: attack kills the beast, ability ignites terrain, move works.
    for (let i = 0; i < 4 && engine.getState().monsters[0].alive; i += 1) {
      engine.guestInput('guest-1', { moveX: 0, moveZ: 0, attack: true, ability: false }, 1);
    }
    expect(engine.getState().monsters[0].alive).toBe(false);
    engine.guestInput('guest-1', { moveX: 0, moveZ: 0, attack: false, ability: true }, 1);
    expect(engine.getState().terrain.cells.some((c) => c.kind === 'fire')).toBe(true);
    const zBefore = engine.getState().intruders.find((i) => i.isGuest)!.pos.z;
    engine.guestInput('guest-1', { moveX: 0, moveZ: 1, attack: false, ability: false }, 1);
    expect(engine.getState().intruders.find((i) => i.isGuest)!.pos.z).toBeGreaterThan(zBefore);
    // Unknown guest + removal.
    expect(
      engine.guestInput('nobody', { moveX: 0, moveZ: 0, attack: false, ability: false }, 1).ok,
    ).toBe(false);
    expect(engine.removeGuest('guest-1').ok).toBe(true);
    state = engine.getState();
    expect(state.guestAdventurers).toHaveLength(0);
    expect(state.intruders.some((i) => i.isGuest)).toBe(false);
  });
});

describe('save v2 migration', () => {
  it('v1 saves migrate with fresh slices; v2 round-trips verbatim', () => {
    const engine = engineWith({ manaSpentTotal: 100, dungeonDiscovered: true });
    engine.addGuestAdventurer('g1', 'Saver Sue', 'healer');
    tickSeconds(engine, 2);
    const state = engine.getState();

    // Verbatim v2 round-trip.
    const parsed = parseSave(serializeSave(state));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) throw new Error(parsed.message);
    expect(parsed.envelope.version).toBe(SAVE_VERSION);
    expect(parsed.envelope.version).toBe(2);
    expect(parsed.migrated).toBe(false);
    expect(parsed.envelope.state).toEqual(state);

    // Strip every v2 slice -> a v1-shaped save migrates.
    const v1State = JSON.parse(JSON.stringify(state)) as Record<string, unknown>;
    for (const key of [
      'village',
      'avatar',
      'terrain',
      'titles',
      'deedStats',
      'nemesis',
      'possession',
      'possessionAvailable',
      'playerPresent',
      'mode',
      'playerAdventurer',
      'adventurerRun',
      'adventurerMeta',
      'guestAdventurers',
    ]) {
      delete v1State[key];
    }
    const migrated = parseSave(
      JSON.stringify({ version: 1, savedAt: new Date().toISOString(), state: v1State }),
    );
    expect(migrated.ok).toBe(true);
    if (!migrated.ok) throw new Error(migrated.message);
    expect(migrated.migrated).toBe(true);
    expect(migrated.envelope.version).toBe(2);
    expect(migrated.envelope.state.village.stage).toBe(0);
    expect(migrated.envelope.state.avatar.form).toBe('wisp');
    expect(migrated.envelope.state.terrain.cells).toEqual([]);
    expect(migrated.envelope.state.titles.earned).toEqual([]);
    expect(migrated.envelope.state.nemesis).toBeNull();
    expect(migrated.envelope.state.mode).toBe('dungeon');
    expect(migrated.envelope.state.guestAdventurers).toEqual([]);
    // Migrated state loads and ticks.
    const loaded = engineWith();
    loaded.loadState(migrated.envelope.state);
    tickSeconds(loaded, 2);
    expect(loaded.getState().village.name.length).toBeGreaterThan(0);

    // Corrupt slices repair instead of throwing.
    const corrupt = JSON.parse(JSON.stringify(state)) as Record<string, unknown>;
    corrupt.village = 'a hill of lies';
    corrupt.terrain = { cells: [{ kind: 'lava-ish' }, null, 42] };
    corrupt.nemesis = { name: 5 };
    corrupt.avatar = { interactions: { ember: 'lots' } };
    const repaired = parseSave(
      JSON.stringify({ version: 2, savedAt: new Date().toISOString(), state: corrupt }),
    );
    expect(repaired.ok).toBe(true);
    if (!repaired.ok) throw new Error(repaired.message);
    expect(repaired.migrated).toBe(true);
    expect(repaired.envelope.state.terrain.cells).toEqual([]);
    expect(repaired.envelope.state.nemesis).toBeNull();
    expect(repaired.envelope.state.avatar.interactions.ember).toBe(0);
  });
});

describe('share export / load raid', () => {
  it('exports and loads a raid state for adventurer mode; challenge seeds load', () => {
    const rooms = chainRooms().map((r) => (r.id === 'room_b' ? { ...r, traps: 2 } : r));
    const engine = engineWith({
      rooms,
      monsters: [monster({ name: 'Shared Slime', species: 'slime' })],
      manaSpentTotal: 400,
      dungeonDiscovered: true,
      reputation: 25,
    });
    const shared = engine.exportSharedDungeon('The Test Warren');
    expect(shared.name).toBe('The Test Warren');
    expect(shared.rooms.length).toBe(rooms.length);
    expect(shared.monsters.length).toBe(1);

    const raid = engineWith({}, 99);
    const loaded = raid.loadSharedDungeon(shared);
    expect(loaded.ok, loaded.message).toBe(true);
    let state = raid.getState();
    expect(state.rooms.length).toBe(rooms.length);
    expect(state.monsters).toHaveLength(1);
    expect(state.rooms.some((r) => r.traps === 2)).toBe(true); // room ids remap on load
    expect(state.dungeonDiscovered).toBe(true);
    expect(state.dungeonLevel).toBe(shared.dungeonLevel);
    expect(raid.startAdventurerRun('rogue').ok).toBe(true);
    state = raid.getState();
    expect(state.mode).toBe('adventurer');
    expect(state.adventurerRun?.dungeonName).toBe('The Test Warren');

    const challenge = engineWith({}, 7);
    expect(challenge.loadChallengeDungeon(1234, 3).ok).toBe(true);
    state = challenge.getState();
    expect(state.dungeonLevel).toBe(3);
    expect(state.rooms.length).toBeGreaterThan(3);
    expect(challenge.startAdventurerRun().ok).toBe(true);
  });
});

describe('reset / NG+ legacy and stat screen', () => {
  it('reset carries titles + adventurer meta, fresh village/avatar/terrain/nemesis', () => {
    const engine = engineWith({
      titles: {
        earned: [{ id: 'one_under_the_hill', at: 10 }],
        activeTitleId: 'one_under_the_hill',
        achievements: [{ id: 'first_steps', at: 5 }],
      },
      adventurerMeta: { deaths: 3, raids: 4, victories: 1, totalKills: 9, bestDepth: 2 },
      terrain: {
        cells: [{ roomId: 'room_b', x: 2, z: 0, floor: 0, kind: 'fire', intensity: 1, ttl: 60 }],
      },
    });
    engine.reset(123);
    const state = engine.getState();
    expect(state.titles.earned.map((e) => e.id)).toContain('one_under_the_hill');
    expect(state.titles.achievements).toHaveLength(1);
    expect(state.adventurerMeta.deaths).toBe(3);
    expect(state.village.stage).toBe(0);
    expect(state.village.graveyard).toEqual([]);
    expect(state.avatar.form).toBe('wisp');
    expect(state.terrain.cells).toEqual([]);
    expect(state.nemesis).toBeNull();
    expect(state.mode).toBe('dungeon');
    expect(state.guestAdventurers).toEqual([]);
  });

  it('stat screen carries the five integration sections', () => {
    const engine = engineWith({ reputation: 60, manaSpentTotal: 1000, touristsHosted: 80 });
    tickSeconds(engine, 2);
    const screen = buildStatScreen(engine.getState());
    const headings = screen.sections.map((s) => s.heading);
    for (const heading of [
      'Village & Seasons',
      'Wisp Avatar',
      'Titles & Achievements',
      'Nemesis',
      'Terrain',
    ]) {
      expect(headings).toContain(heading);
    }
    const all = screen.sections.flatMap((s) => s.lines).join('\n');
    expect(all).toContain(engine.getState().village.name);
    expect(all).toMatch(/Calendar: day/);
    expect(all).toMatch(/No nemesis yet/);
  });
});
