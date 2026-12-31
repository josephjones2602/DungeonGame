/**
 * Save game + settings + legacy persistence.
 *
 * GameState is plain JSON data, so a save is just a versioned envelope
 * around it. Loading is migration-tolerant: parseSave validates the few
 * fields a save cannot live without (rooms, mana, coreRoomId) and
 * hydrateState fills every other missing/corrupt field with the same
 * default a fresh game would start with, so saves from older builds —
 * or hand-edited exports — keep loading as the state shape grows.
 * Nothing here throws on bad input; storage is injected (StorageLike)
 * so the browser passes localStorage and tests pass an in-memory fake.
 *
 * Deliberately does not import engine.ts (the engine will import this
 * module to offer Continue; importing back would be circular). Fresh-
 * game defaults are mirrored manually from engine.initialState.
 */
import { bandForValue, initialResonanceState, topResonance } from './resonance';
import { type ComfortSettings, normalizeSettings } from './settings';
import {
  AFFINITIES,
  type AffinityKey,
  CORE_ROOM_ID,
  type DiscoveryKind,
  type EmotionalState,
  type GameState,
  type Intruder,
  type Monster,
  type MonsterSpecies,
  ROOM_KINDS,
  type Room,
  type RoomKind,
} from './types';

export const SAVE_VERSION = 1;
export const SAVE_KEY = 'dungeongame.save.v1';
export const SETTINGS_KEY = 'dungeongame.settings.v1';
export const LEGACY_KEY = 'dungeongame.legacy.v1';

export interface SaveEnvelope {
  version: number;
  /** ISO timestamp of when the save was written. */
  savedAt: string;
  state: GameState;
  settings: ComfortSettings;
}

/** The slice of the Web Storage API this module needs. */
export interface StorageLike {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
  removeItem(k: string): void;
}

export type LoadResult =
  | { ok: true; envelope: SaveEnvelope; migrated: boolean }
  | { ok: false; reason: 'empty' | 'corrupt' | 'future_version' | 'invalid'; message: string };

/**
 * What a finished dungeon leaves behind for the next one: resonance
 * scars, the trait/ending it earned, and when it completed. Written at
 * game over, read when a new dungeon starts.
 */
export interface LegacyRecord {
  /** Resonance vector id -> scar value carried into the next dungeon. */
  scars: Record<string, number>;
  trait: string;
  traitLabel: string;
  endingId: string;
  /** ISO timestamp of completion. */
  completedAt: string;
}

/* ------------------------------------------------------------------ */
/* Tolerant field readers. Each records into `notes` when it had to    */
/* fall back, clamp, or drop something, which is how parseSave knows   */
/* the save was migrated rather than loaded verbatim.                  */
/* ------------------------------------------------------------------ */

interface Notes {
  changed: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function num(
  notes: Notes,
  value: unknown,
  fallback: number,
  min = Number.NEGATIVE_INFINITY,
  max = Number.POSITIVE_INFINITY,
): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    notes.changed = true;
    return fallback;
  }
  const clamped = Math.min(max, Math.max(min, value));
  if (clamped !== value) notes.changed = true;
  return clamped;
}

function int(
  notes: Notes,
  value: unknown,
  fallback: number,
  min = Number.NEGATIVE_INFINITY,
  max = Number.POSITIVE_INFINITY,
): number {
  const floored = Math.floor(num(notes, value, fallback, min, max));
  if (typeof value === 'number' && floored !== value) notes.changed = true;
  return floored;
}

function bool(notes: Notes, value: unknown, fallback: boolean): boolean {
  if (typeof value === 'boolean') return value;
  notes.changed = true;
  return fallback;
}

function str(notes: Notes, value: unknown, fallback: string): string {
  if (typeof value === 'string' && value.length > 0) return value;
  notes.changed = true;
  return fallback;
}

function strOrNull(notes: Notes, value: unknown): string | null {
  if (value === null || typeof value === 'string') return value;
  notes.changed = true;
  return null;
}

function strArray(notes: Notes, value: unknown): string[] {
  if (!Array.isArray(value)) {
    notes.changed = true;
    return [];
  }
  const out = value.filter((v): v is string => typeof v === 'string');
  if (out.length !== value.length) notes.changed = true;
  return out;
}

/** Arrays of plain-data records (inventory, logs, lore, ...): keep records, drop junk. */
function recordArray<T>(notes: Notes, value: unknown): T[] {
  if (!Array.isArray(value)) {
    notes.changed = true;
    return [];
  }
  const out = value.filter(isRecord) as T[];
  if (out.length !== value.length) notes.changed = true;
  return out;
}

function oneOf<T extends string>(
  notes: Notes,
  value: unknown,
  allowed: readonly T[],
  fallback: T,
): T {
  if (typeof value === 'string' && (allowed as readonly string[]).includes(value)) {
    return value as T;
  }
  notes.changed = true;
  return fallback;
}

/** Optional field: keep it only when present and valid, else remove the key. */
function optional<T>(
  notes: Notes,
  out: Record<string, unknown>,
  key: string,
  value: unknown,
  valid: (v: unknown) => v is T,
): void {
  if (value === undefined) {
    delete out[key];
  } else if (valid(value)) {
    out[key] = value;
  } else {
    notes.changed = true;
    delete out[key];
  }
}

const isFiniteNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isBoolean = (v: unknown): v is boolean => typeof v === 'boolean';
const isString = (v: unknown): v is string => typeof v === 'string';

/* ------------------------------------------------------------------ */
/* Entity hydration                                                    */
/* ------------------------------------------------------------------ */

const DISCOVERY_KINDS: readonly DiscoveryKind[] = [
  'empty',
  'minerals',
  'ancient_ruins',
  'rival_dungeon',
  'fungal_grotto',
  'treasure_cache',
  'hazard',
  'buried_relic',
];

const MONSTER_SPECIES: readonly MonsterSpecies[] = [
  'slime',
  'skeleton',
  'spider',
  'goblin',
  'mimic',
  'spore_priest',
  'gargoyle',
  'wraith',
];

const EMOTIONAL_STATES: readonly EmotionalState[] = [
  'wary',
  'terrified',
  'greedy',
  'suspicious',
  'hostile',
  'intrigued',
  'dead',
];

function hydrateRoom(notes: Notes, raw: unknown): Room | null {
  if (!isRecord(raw) || typeof raw.id !== 'string' || raw.id.length === 0) {
    notes.changed = true;
    return null;
  }
  // Spread first so unknown (future) fields survive a load/save cycle;
  // every known field is then overwritten with its sanitized value.
  const out: Record<string, unknown> = { ...raw };
  const x = num(notes, raw.x, 0);
  const z = num(notes, raw.z, 0);
  let cells: { x: number; z: number }[] = [];
  if (Array.isArray(raw.cells)) {
    cells = raw.cells
      .filter(isRecord)
      .filter((c) => isFiniteNumber(c.x) && isFiniteNumber(c.z))
      .map((c) => ({ x: c.x as number, z: c.z as number }));
    if (cells.length !== raw.cells.length) notes.changed = true;
  }
  if (cells.length === 0) {
    notes.changed = true;
    cells = [{ x, z }];
  }
  out.id = raw.id;
  out.kind = oneOf<RoomKind>(notes, raw.kind, ROOM_KINDS, 'chamber');
  out.name = str(notes, raw.name, raw.id);
  out.x = x;
  out.z = z;
  out.floor = int(notes, raw.floor, 0, 0);
  out.cells = cells;
  out.level = int(notes, raw.level, 1, 1);
  out.tags = strArray(notes, raw.tags);
  out.locked = bool(notes, raw.locked, false);
  out.status = oneOf(notes, raw.status, ['ready', 'excavating'] as const, 'ready');
  out.buildRemaining = num(notes, raw.buildRemaining, 0, 0);
  out.buildTotal = num(notes, raw.buildTotal, 0, 0);
  out.traps = int(notes, raw.traps, 0, 0, 3);
  out.trapCooldownUntil = num(notes, raw.trapCooldownUntil, 0);
  out.effectCooldownUntil = num(notes, raw.effectCooldownUntil, 0);
  out.discovery =
    raw.discovery === null
      ? null
      : oneOf<DiscoveryKind>(notes, raw.discovery, DISCOVERY_KINDS, 'empty');
  out.contested = bool(notes, raw.contested, false);
  optional(notes, out, 'shapeId', raw.shapeId, isString);
  optional(notes, out, 'isBossRoom', raw.isBossRoom, isBoolean);
  optional(notes, out, 'bossTheme', raw.bossTheme, isString);
  optional(notes, out, 'stairToFloor', raw.stairToFloor, isFiniteNumber);
  optional(notes, out, 'lockReason', raw.lockReason, isString);
  optional(notes, out, 'builtOrder', raw.builtOrder, isFiniteNumber);
  optional(notes, out, 'baseName', raw.baseName, isString);
  optional(notes, out, 'trapArmed', raw.trapArmed, isBoolean);
  optional(notes, out, 'harvestReadyAt', raw.harvestReadyAt, isFiniteNumber);
  return out as unknown as Room;
}

function hydratePos(
  notes: Notes,
  raw: unknown,
  fallback: { x: number; z: number },
): { x: number; z: number } {
  if (isRecord(raw) && isFiniteNumber(raw.x) && isFiniteNumber(raw.z)) {
    return { x: raw.x, z: raw.z };
  }
  notes.changed = true;
  return { ...fallback };
}

function hydrateMonster(
  notes: Notes,
  raw: unknown,
  fallbackRoom: Room,
  roomsById: Map<string, Room>,
): Monster | null {
  if (!isRecord(raw) || typeof raw.id !== 'string' || raw.id.length === 0) {
    notes.changed = true;
    return null;
  }
  const out: Record<string, unknown> = { ...raw };
  const species = oneOf<MonsterSpecies>(notes, raw.species, MONSTER_SPECIES, 'slime');
  const roomId = str(notes, raw.roomId, fallbackRoom.id);
  const room = roomsById.get(roomId) ?? fallbackRoom;
  const maxHp = num(notes, raw.maxHp, 10, 1);
  out.id = raw.id;
  out.species = species;
  out.name = str(notes, raw.name, species);
  out.stage = raw.stage === 2 ? 2 : 1;
  if (raw.stage !== 1 && raw.stage !== 2) notes.changed = true;
  out.boss = bool(notes, raw.boss, false);
  out.maxHp = maxHp;
  out.hp = num(notes, raw.hp, maxHp, 0, maxHp);
  out.loyalty = num(notes, raw.loyalty, 50, 0, 100);
  out.fear = num(notes, raw.fear, 0, 0, 100);
  out.quirk = typeof raw.quirk === 'string' ? raw.quirk : '';
  if (typeof raw.quirk !== 'string') notes.changed = true;
  out.deeds = int(notes, raw.deeds, 0, 0);
  out.roomId = roomId;
  out.floor = int(notes, raw.floor, room.floor, 0);
  out.alive = bool(notes, raw.alive, true);
  out.faction = oneOf(notes, raw.faction, ['dungeon', 'rival'] as const, 'dungeon');
  out.homeRoomId = str(notes, raw.homeRoomId, roomId);
  out.pos = hydratePos(notes, raw.pos, { x: room.x, z: room.z });
  out.heading = num(notes, raw.heading, 0);
  out.attackCooldown = num(notes, raw.attackCooldown, 0, 0);
  optional(notes, out, 'isFloorBoss', raw.isFloorBoss, isBoolean);
  optional(notes, out, 'bossTheme', raw.bossTheme, isString);
  if (
    raw.command === 'guard' ||
    raw.command === 'follow' ||
    raw.command === 'hunt' ||
    raw.command === undefined
  ) {
    if (raw.command === undefined) delete out.command;
  } else {
    notes.changed = true;
    delete out.command;
  }
  return out as unknown as Monster;
}

function hydrateIntruder(
  notes: Notes,
  raw: unknown,
  fallbackRoom: Room,
  roomsById: Map<string, Room>,
): Intruder | null {
  if (!isRecord(raw) || typeof raw.id !== 'string' || raw.id.length === 0) {
    notes.changed = true;
    return null;
  }
  const out: Record<string, unknown> = { ...raw };
  const roomId = str(notes, raw.roomId, fallbackRoom.id);
  const room = roomsById.get(roomId) ?? fallbackRoom;
  const maxHp = num(notes, raw.maxHp, 20, 1);
  out.id = raw.id;
  out.characterId = str(notes, raw.characterId, raw.id);
  out.name = str(notes, raw.name, 'Adventurer');
  out.role = typeof raw.role === 'string' ? raw.role : '';
  if (typeof raw.role !== 'string') notes.changed = true;
  out.maxHp = maxHp;
  out.hp = num(notes, raw.hp, maxHp, 0, maxHp);
  out.roomId = roomId;
  out.fear = num(notes, raw.fear, 0, 0, 100);
  out.greed = num(notes, raw.greed, 0, 0, 100);
  out.suspicion = num(notes, raw.suspicion, 0, 0, 100);
  out.trust = num(notes, raw.trust, 0, 0, 100);
  out.loyalty = num(notes, raw.loyalty, 0, 0, 100);
  out.alive = bool(notes, raw.alive, true);
  out.emotionalState = oneOf<EmotionalState>(notes, raw.emotionalState, EMOTIONAL_STATES, 'wary');
  out.pos = hydratePos(notes, raw.pos, { x: room.x, z: room.z });
  out.heading = num(notes, raw.heading, 0);
  out.goal = oneOf(notes, raw.goal, ['core', 'loot', 'flee', 'explore'] as const, 'explore');
  out.attackCooldown = num(notes, raw.attackCooldown, 0, 0);
  out.path = strArray(notes, raw.path);
  out.partyId = str(notes, raw.partyId, 'party_unknown');
  out.threatLevel = int(notes, raw.threatLevel, 1, 1);
  out.partyStrength = num(notes, raw.partyStrength, 0, 0);
  out.partyName = typeof raw.partyName === 'string' ? raw.partyName : '';
  if (typeof raw.partyName !== 'string') notes.changed = true;
  out.floor = int(notes, raw.floor, room.floor, 0);
  optional(notes, out, 'isPartyLeader', raw.isPartyLeader, isBoolean);
  optional(notes, out, 'isInspector', raw.isInspector, isBoolean);
  optional(notes, out, 'isEnforcement', raw.isEnforcement, isBoolean);
  optional(notes, out, 'marked', raw.marked, isBoolean);
  return out as unknown as Intruder;
}

/* ------------------------------------------------------------------ */
/* Sub-state hydration (guild / story / tutorial / boss gate /         */
/* resonance / stats / affinities)                                     */
/* ------------------------------------------------------------------ */

function hydrateResonance(notes: Notes, raw: unknown): GameState['resonance'] {
  const base = initialResonanceState();
  if (!isRecord(raw)) {
    notes.changed = true;
    return base;
  }
  const vectors: GameState['resonance']['vectors'] = { ...base.vectors };
  if (isRecord(raw.vectors)) {
    for (const [id, entry] of Object.entries(raw.vectors)) {
      if (!isRecord(entry)) {
        notes.changed = true;
        continue;
      }
      const value = num(notes, entry.value, 0, 0, 100);
      vectors[id] = {
        value,
        peak: num(notes, entry.peak, value, 0, 100),
        scar: num(notes, entry.scar, 0, 0, 100),
        // Band is derived from value; recompute rather than trust the file.
        band: bandForValue(value),
        passiveEarned: num(notes, entry.passiveEarned, 0, 0, 100),
      };
      if (entry.band !== vectors[id].band) notes.changed = true;
    }
    // Vectors added in newer builds start latent instead of missing.
    for (const id of Object.keys(base.vectors)) {
      if (!(id in raw.vectors)) notes.changed = true;
    }
  } else {
    notes.changed = true;
  }
  const verbCooldownUntil: Record<string, number> = {};
  if (isRecord(raw.verbCooldownUntil)) {
    for (const [id, until] of Object.entries(raw.verbCooldownUntil)) {
      if (isFiniteNumber(until)) verbCooldownUntil[id] = until;
      else notes.changed = true;
    }
  } else if (raw.verbCooldownUntil !== undefined) {
    notes.changed = true;
  } else {
    notes.changed = true;
  }
  const gatekeeperRaw = isRecord(raw.gatekeeper) ? raw.gatekeeper : {};
  if (!isRecord(raw.gatekeeper)) notes.changed = true;
  const resonance: GameState['resonance'] = {
    vectors,
    topIds: [],
    habits: [],
    unlockedVerbs: strArray(notes, raw.unlockedVerbs),
    verbCooldownUntil,
    gatekeeper: {
      mode: oneOf(notes, gatekeeperRaw.mode, ['open', 'tolled', 'locked'] as const, 'open'),
      until: num(notes, gatekeeperRaw.until, 0),
    },
    suggestedCombo: Array.isArray(raw.suggestedCombo) ? strArray(notes, raw.suggestedCombo) : null,
    mycelialSightUntil: num(notes, raw.mycelialSightUntil, 0, 0),
    mutations: strArray(notes, raw.mutations),
  };
  if (raw.suggestedCombo !== null && !Array.isArray(raw.suggestedCombo)) notes.changed = true;
  // topIds/habits are derived; keep the saved ones, else derive from vectors.
  if (Array.isArray(raw.topIds) && Array.isArray(raw.habits)) {
    resonance.topIds = strArray(notes, raw.topIds);
    resonance.habits = strArray(notes, raw.habits);
  } else {
    notes.changed = true;
    const top = topResonance(resonance, 3);
    resonance.topIds = top.map((t) => t.id);
    resonance.habits = top.slice(0, 2).map((t) => t.habit);
  }
  return resonance;
}

const STAT_KEYS = [
  'kills',
  'spared',
  'absorbed',
  'built',
  'combos',
  'bossPromotions',
  'intrudersRepelled',
  'liesTold',
  'discoveries',
  'elementsDiscovered',
] as const;

const TUTORIAL_STATIONS = ['dig', 'absorb', 'trap', 'speak', 'stat_screen', 'manipulate'] as const;

/* ------------------------------------------------------------------ */
/* Whole-state hydration                                               */
/* ------------------------------------------------------------------ */

function hydrate(notes: Notes, partial: unknown): GameState {
  const raw: Record<string, unknown> = isRecord(partial) ? partial : {};
  if (!isRecord(partial)) notes.changed = true;
  const out: Record<string, unknown> = { ...raw };

  // Rooms first: coreRoomId repair and entity fallbacks depend on them.
  let rooms: Room[] = [];
  if (Array.isArray(raw.rooms)) {
    rooms = raw.rooms.map((r) => hydrateRoom(notes, r)).filter((r): r is Room => r !== null);
  } else {
    notes.changed = true;
  }
  if (rooms.length === 0) {
    // hydrateState is total: even {} yields a playable bare core chamber.
    // (parseSave rejects room-less saves before reaching here.)
    notes.changed = true;
    rooms = [
      {
        id: CORE_ROOM_ID,
        kind: 'core_chamber',
        name: 'Core Chamber',
        x: 0,
        z: 0,
        floor: 0,
        cells: [{ x: 0, z: 0 }],
        level: 1,
        tags: ['core', 'crystal'],
        locked: false,
        status: 'ready',
        buildRemaining: 0,
        buildTotal: 0,
        traps: 0,
        trapCooldownUntil: 0,
        effectCooldownUntil: 0,
        discovery: null,
        contested: false,
      },
    ];
  }
  const roomsById = new Map(rooms.map((r) => [r.id, r]));
  let coreRoomId = typeof raw.coreRoomId === 'string' ? raw.coreRoomId : '';
  if (!roomsById.has(coreRoomId)) {
    notes.changed = true;
    coreRoomId = rooms.find((r) => r.kind === 'core_chamber')?.id ?? rooms[0].id;
  }
  const coreRoom = roomsById.get(coreRoomId) ?? rooms[0];

  const affinities = {} as Record<AffinityKey, number>;
  const affinitiesRaw = isRecord(raw.affinities) ? raw.affinities : {};
  if (!isRecord(raw.affinities)) notes.changed = true;
  for (const key of AFFINITIES) {
    affinities[key] = num(notes, affinitiesRaw[key], 0, 0, 100);
  }

  const statsRaw = isRecord(raw.stats) ? raw.stats : {};
  if (!isRecord(raw.stats)) notes.changed = true;
  const stats = {} as GameState['stats'];
  for (const key of STAT_KEYS) {
    stats[key] = int(notes, statsRaw[key], 0, 0);
  }
  // killCount mirrors stats.kills; fill whichever one the save lacks.
  const killCount = isFiniteNumber(raw.killCount)
    ? int(notes, raw.killCount, stats.kills, 0)
    : stats.kills;
  if (!isFiniteNumber(raw.killCount)) notes.changed = true;
  if (!isFiniteNumber(statsRaw.kills) && isFiniteNumber(raw.killCount)) {
    stats.kills = killCount;
  }

  const guildRaw = isRecord(raw.guild) ? raw.guild : {};
  if (!isRecord(raw.guild)) notes.changed = true;
  const storyRaw = isRecord(raw.story) ? raw.story : {};
  if (!isRecord(raw.story)) notes.changed = true;
  const tutorialRaw = isRecord(raw.tutorial) ? raw.tutorial : {};
  if (!isRecord(raw.tutorial)) notes.changed = true;
  const stationsRaw = isRecord(tutorialRaw.stations) ? tutorialRaw.stations : {};
  const stations: Record<string, boolean> = {};
  for (const station of TUTORIAL_STATIONS) {
    stations[station] = bool(notes, stationsRaw[station], false);
  }
  for (const [station, done] of Object.entries(stationsRaw)) {
    if (!(station in stations) && typeof done === 'boolean') stations[station] = done;
  }

  const floorsUnlocked = int(
    notes,
    raw.floorsUnlocked,
    Math.max(0, ...rooms.map((r) => r.floor)),
    0,
  );
  const bossGateRaw = isRecord(raw.bossGate) ? raw.bossGate : {};
  if (!isRecord(raw.bossGate)) notes.changed = true;

  const manaSpentTotal = num(notes, raw.manaSpentTotal, 0, 0);
  const coreMaxHp = num(notes, raw.coreMaxHp, 150, 1);

  out.mana = num(notes, raw.mana, 12, 0);
  out.dp = num(notes, raw.dp, 0, 0);
  out.turn = int(notes, raw.turn, 1, 1);
  out.time = num(notes, raw.time, 0, 0);
  out.paused = bool(notes, raw.paused, false);
  out.seed = int(notes, raw.seed, 1337);
  out.discoveredElements = strArray(notes, raw.discoveredElements);
  // Derived from rooms by the engine each tick; 0 is a safe load value.
  out.manaEmission = num(notes, raw.manaEmission, 0, 0);
  out.recentEvents = recordArray(notes, raw.recentEvents);
  out.threat = num(notes, raw.threat, 0, 0, 100);
  out.infamy = num(notes, raw.infamy, 0, 0, 100);
  out.coreMaxHp = coreMaxHp;
  out.coreHp = num(notes, raw.coreHp, coreMaxHp, 0, coreMaxHp);
  out.coreLevel = int(notes, raw.coreLevel, 1, 1);
  out.affinities = affinities;
  out.unlockedVerbs = strArray(notes, raw.unlockedVerbs);
  out.lockedPaths = strArray(notes, raw.lockedPaths).filter((p): p is AffinityKey =>
    (AFFINITIES as readonly string[]).includes(p),
  );
  if (
    Array.isArray(raw.lockedPaths) &&
    (out.lockedPaths as string[]).length !== raw.lockedPaths.length
  ) {
    notes.changed = true;
  }
  out.rooms = rooms;
  if (!Array.isArray(raw.monsters)) notes.changed = true;
  out.monsters = Array.isArray(raw.monsters)
    ? raw.monsters
        .map((m) => hydrateMonster(notes, m, coreRoom, roomsById))
        .filter((m): m is Monster => m !== null)
    : [];
  if (!Array.isArray(raw.intruders)) notes.changed = true;
  out.intruders = Array.isArray(raw.intruders)
    ? raw.intruders
        .map((i) => hydrateIntruder(notes, i, coreRoom, roomsById))
        .filter((i): i is Intruder => i !== null)
    : [];
  out.inventory = recordArray(notes, raw.inventory);
  out.blueprints = strArray(notes, raw.blueprints);
  out.memoryTags = strArray(notes, raw.memoryTags);
  out.eventLog = recordArray(notes, raw.eventLog);
  out.narrativeFeed = recordArray(notes, raw.narrativeFeed);
  out.activeStoryletId = strOrNull(notes, raw.activeStoryletId);
  out.activeCharacterId = strOrNull(notes, raw.activeCharacterId);
  out.combinations = recordArray(notes, raw.combinations);
  out.stats = stats;
  out.ending = strOrNull(notes, raw.ending);
  out.gameOver = bool(notes, raw.gameOver, false);
  out.coreRoomId = coreRoomId;
  out.manaSpentTotal = manaSpentTotal;
  // 67 mana spent is when the surface discovers the dungeon (engine gate).
  out.dungeonDiscovered = bool(notes, raw.dungeonDiscovered, manaSpentTotal >= 67);
  out.killCount = killCount;
  out.guild = {
    inspectorVisited: bool(notes, guildRaw.inspectorVisited, false),
    inspectorPresent: bool(notes, guildRaw.inspectorPresent, false),
    rulesKnown: bool(notes, guildRaw.rulesKnown, false),
    warnings: strArray(notes, guildRaw.warnings),
    breaches: strArray(notes, guildRaw.breaches),
    enforcementActive: bool(notes, guildRaw.enforcementActive, false),
    enforcementRepelled: int(notes, guildRaw.enforcementRepelled, 0, 0),
    standing: num(notes, guildRaw.standing, 0),
    lastImpressAt:
      typeof guildRaw.lastImpressAt === 'number' && Number.isFinite(guildRaw.lastImpressAt)
        ? guildRaw.lastImpressAt
        : undefined,
  };
  out.story = {
    chapter: str(notes, storyRaw.chapter, 'Chapter I — Bare Stone'),
    beatsFired: strArray(notes, storyRaw.beatsFired),
  };
  out.tutorial = {
    active: bool(notes, tutorialRaw.active, true),
    completed: bool(notes, tutorialRaw.completed, false),
    stations,
  };
  out.charactersMet = strArray(notes, raw.charactersMet);
  // Derived (1 + floor(manaSpentTotal / 200)); only filled when missing,
  // a saved value is trusted so valid saves round-trip verbatim.
  out.dungeonLevel = int(notes, raw.dungeonLevel, 1 + Math.floor(manaSpentTotal / 200), 1);
  out.droppedItems = recordArray(notes, raw.droppedItems);
  out.loreCollection = recordArray(notes, raw.loreCollection);
  out.floorsUnlocked = floorsUnlocked;
  out.bossGate = {
    nextFloor: int(notes, bossGateRaw.nextFloor, floorsUnlocked + 1, 1),
    required: bool(notes, bossGateRaw.required, false),
    bossRoomId: strOrNull(notes, bossGateRaw.bossRoomId),
    bossName: strOrNull(notes, bossGateRaw.bossName),
    bossTheme: strOrNull(notes, bossGateRaw.bossTheme),
  };
  out.aiMode = oneOf(notes, raw.aiMode, ['mock', 'live'] as const, 'mock');
  out.resonance = hydrateResonance(notes, raw.resonance);
  // Ten-improvements systems: absent in older saves, defaulted here.
  out.reputation = Math.max(
    -100,
    Math.min(100, num(notes, raw.reputation, (out.guild as { standing: number }).standing)),
  );
  out.contracts = recordArray(notes, raw.contracts);
  out.contractsCompleted = int(notes, raw.contractsCompleted, 0, 0);
  out.guildMemory =
    raw.guildMemory && typeof raw.guildMemory === 'object'
      ? raw.guildMemory
      : {
          trapKills: {},
          monsterKills: {},
          elementKills: {},
          bossKills: 0,
          reports: 0,
          lastReportAt: 0,
        };
  out.pacing =
    raw.pacing && typeof raw.pacing === 'object'
      ? raw.pacing
      : {
          guidanceFired: [],
          discoveredAt: null,
          firstPartyDeadline: null,
          firstPartyArrived: false,
          lastEventAt: 0,
          ambientCount: 0,
        };
  out.worldEvents =
    raw.worldEvents && typeof raw.worldEvents === 'object'
      ? raw.worldEvents
      : {
          nextEventAt: 420,
          lastKind: null,
          cooldownUntil: {},
          activeKind: null,
          activeUntil: 0,
          omenAt: 375,
          omenKind: null,
        };
  out.merchantOffers = recordArray(notes, raw.merchantOffers);
  out.merchantUntil = num(notes, raw.merchantUntil, 0);
  out.festivalUntil = num(notes, raw.festivalUntil, 0);
  out.manaStormUntil = num(notes, raw.manaStormUntil, 0);
  out.tollIncomeTotal = num(notes, raw.tollIncomeTotal, 0);
  out.touristsHosted = int(notes, raw.touristsHosted, 0, 0);
  out.eventsSeen = strArray(notes, raw.eventsSeen);
  out.memorials = strArray(notes, raw.memorials);
  out.endingId = strOrNull(notes, raw.endingId);
  out.epilogue = strOrNull(notes, raw.epilogue);
  out.continueAfterEnding = bool(notes, raw.continueAfterEnding, false);
  out.legacy = raw.legacy && typeof raw.legacy === 'object' ? raw.legacy : null;
  return out as unknown as GameState;
}

/**
 * Fill a partial/corrupt state out to a complete GameState with
 * fresh-game defaults. Total and never throws: hydrateState({}) is a
 * playable bare dungeon. Valid fields are preserved verbatim (unknown
 * extra fields too); only missing, wrong-typed, or out-of-range values
 * are replaced or clamped.
 */
export function hydrateState(partial: unknown): GameState {
  return hydrate({ changed: false }, partial);
}

/* ------------------------------------------------------------------ */
/* Serialize / parse                                                   */
/* ------------------------------------------------------------------ */

function envelopeFor(state: GameState, settings: ComfortSettings, now?: Date): SaveEnvelope {
  return {
    version: SAVE_VERSION,
    savedAt: (now ?? new Date()).toISOString(),
    state,
    settings: normalizeSettings(settings),
  };
}

/** Compact JSON envelope for storage. */
export function serializeSave(state: GameState, settings: ComfortSettings, now?: Date): string {
  return JSON.stringify(envelopeFor(state, settings, now));
}

/** Pretty-printed JSON for export/share; importSaveJson reads it back. */
export function exportSaveJson(state: GameState, settings: ComfortSettings): string {
  return JSON.stringify(envelopeFor(state, settings), null, 2);
}

/**
 * Parse a save envelope (or a bare pre-envelope GameState, treated as
 * version 0). Never throws. `migrated` is true when the save predates
 * SAVE_VERSION or hydration had to fill/repair anything.
 */
export function parseSave(json: string | null): LoadResult {
  try {
    if (json === null || json.trim() === '') {
      return { ok: false, reason: 'empty', message: 'No saved game found.' };
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(json);
    } catch {
      return { ok: false, reason: 'corrupt', message: 'Saved game is not valid JSON.' };
    }
    if (!isRecord(parsed)) {
      return { ok: false, reason: 'invalid', message: 'Saved game is not an object.' };
    }

    const isEnvelope = 'state' in parsed || 'version' in parsed;
    const rawState: unknown = isEnvelope ? parsed.state : parsed;
    let version = 0;
    if (isEnvelope && parsed.version !== undefined) {
      if (
        !isFiniteNumber(parsed.version) ||
        parsed.version < 0 ||
        !Number.isInteger(parsed.version)
      ) {
        return { ok: false, reason: 'invalid', message: 'Saved game has no valid version.' };
      }
      version = parsed.version;
    }
    if (version > SAVE_VERSION) {
      return {
        ok: false,
        reason: 'future_version',
        message:
          `This save is version ${version}, but this build only understands ` +
          `up to version ${SAVE_VERSION}. Update the game to load it.`,
      };
    }

    // The fields a save cannot live without; everything else hydrates.
    if (!isRecord(rawState)) {
      return { ok: false, reason: 'invalid', message: 'Saved game has no dungeon state.' };
    }
    if (!Array.isArray(rawState.rooms) || rawState.rooms.length === 0) {
      return { ok: false, reason: 'invalid', message: 'Saved dungeon has no rooms.' };
    }
    if (!isFiniteNumber(rawState.mana)) {
      return { ok: false, reason: 'invalid', message: 'Saved dungeon has no valid mana.' };
    }
    if (typeof rawState.coreRoomId !== 'string' || rawState.coreRoomId.length === 0) {
      return { ok: false, reason: 'invalid', message: 'Saved dungeon has no core room.' };
    }

    const notes: Notes = { changed: version < SAVE_VERSION };
    const state = hydrate(notes, rawState);
    const rawSettings = isEnvelope ? parsed.settings : undefined;
    if (!isRecord(rawSettings)) notes.changed = true;
    let savedAt = new Date(0).toISOString();
    if (
      isEnvelope &&
      typeof parsed.savedAt === 'string' &&
      !Number.isNaN(Date.parse(parsed.savedAt))
    ) {
      savedAt = parsed.savedAt;
    } else {
      notes.changed = true;
    }
    return {
      ok: true,
      envelope: {
        version: SAVE_VERSION,
        savedAt,
        state,
        settings: normalizeSettings(rawSettings),
      },
      migrated: notes.changed,
    };
  } catch (err) {
    return {
      ok: false,
      reason: 'invalid',
      message: `Saved game could not be loaded: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

/** Import an exported save; identical validation to loading from storage. */
export function importSaveJson(json: string): LoadResult {
  return parseSave(json);
}

/* ------------------------------------------------------------------ */
/* Storage                                                             */
/* ------------------------------------------------------------------ */

/** Write the save; quota/private-mode failures come back, never throw. */
export function writeSave(
  storage: StorageLike,
  state: GameState,
  settings: ComfortSettings,
): { ok: boolean; message: string } {
  try {
    storage.setItem(SAVE_KEY, serializeSave(state, settings));
    return { ok: true, message: 'Game saved.' };
  } catch (err) {
    return {
      ok: false,
      message: `Could not save: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

export function readSave(storage: StorageLike): LoadResult {
  let json: string | null;
  try {
    json = storage.getItem(SAVE_KEY);
  } catch (err) {
    return {
      ok: false,
      reason: 'corrupt',
      message: `Saved game could not be read: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
  return parseSave(json);
}

export function clearSave(storage: StorageLike): void {
  try {
    storage.removeItem(SAVE_KEY);
  } catch {
    // Clearing is best-effort; a stuck save is overwritten on next write.
  }
}

/** Settings persist separately so they survive starting a new dungeon. */
export function readSettings(storage: StorageLike): ComfortSettings {
  try {
    const json = storage.getItem(SETTINGS_KEY);
    return normalizeSettings(json === null ? null : JSON.parse(json));
  } catch {
    return normalizeSettings(null);
  }
}

export function writeSettings(storage: StorageLike, settings: ComfortSettings): void {
  try {
    storage.setItem(SETTINGS_KEY, JSON.stringify(normalizeSettings(settings)));
  } catch {
    // Best-effort: comfort settings failing to persist must not break play.
  }
}

/* ------------------------------------------------------------------ */
/* Legacy record                                                       */
/* ------------------------------------------------------------------ */

function normalizeLegacy(raw: unknown): LegacyRecord | null {
  if (!isRecord(raw)) return null;
  const scars: Record<string, number> = {};
  if (isRecord(raw.scars)) {
    for (const [id, value] of Object.entries(raw.scars)) {
      if (isFiniteNumber(value)) scars[id] = Math.min(100, Math.max(0, value));
    }
  }
  const text = (v: unknown): string => (typeof v === 'string' ? v : '');
  return {
    scars,
    trait: text(raw.trait),
    traitLabel: text(raw.traitLabel),
    endingId: text(raw.endingId),
    completedAt: text(raw.completedAt),
  };
}

export function readLegacy(storage: StorageLike): LegacyRecord | null {
  try {
    const json = storage.getItem(LEGACY_KEY);
    return json === null ? null : normalizeLegacy(JSON.parse(json));
  } catch {
    return null;
  }
}

export function writeLegacy(storage: StorageLike, record: LegacyRecord): void {
  try {
    const normalized = normalizeLegacy(record);
    if (normalized) storage.setItem(LEGACY_KEY, JSON.stringify(normalized));
  } catch {
    // Best-effort, like settings.
  }
}

export function clearLegacy(storage: StorageLike): void {
  try {
    storage.removeItem(LEGACY_KEY);
  } catch {
    // Best-effort.
  }
}

/* ------------------------------------------------------------------ */
/* Continue prompt                                                     */
/* ------------------------------------------------------------------ */

/** One-line save description, e.g. "Level 3 dungeon · 2 floors · 14 kills · saved Dec 30, 2026, 3:49 PM". */
export function saveSummary(env: SaveEnvelope): string {
  const { state } = env;
  const floors = state.floorsUnlocked + 1;
  const kills = state.killCount ?? state.stats?.kills ?? 0;
  const when = new Date(env.savedAt);
  const saved =
    Number.isNaN(when.getTime()) || when.getTime() === 0
      ? 'saved date unknown'
      : `saved ${when.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}`;
  return (
    `Level ${state.dungeonLevel} dungeon · ${floors} floor${floors === 1 ? '' : 's'} · ` +
    `${kills} kill${kills === 1 ? '' : 's'} · ${saved}`
  );
}
