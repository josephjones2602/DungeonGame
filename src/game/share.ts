/**
 * Shareable dungeon codec + procedural challenge dungeons (pure logic).
 *
 * A SharedDungeon is the minimal raid-relevant subset of a GameState:
 * room layout/kinds/traps, monster placement, the core room, and just
 * enough identity (name/seed/level/reputation) to frame the raid. It is
 * plain JSON data; nothing here touches the engine, DOM, or storage.
 *
 * Wire format (v1): a compact tuple encoding of the dungeon, JSON'd,
 * UTF-8 encoded, and base64url'd behind a `d1.` prefix, e.g.
 * `d1.WzEsIlRoZSB...`. Tuple encoding is the size trick: room kinds and
 * monster species are dictionary-coded as indices into ROOM_KINDS /
 * MONSTER_SPECIES, room cells are stored as flat [dx, dz, ...] offsets
 * from the room anchor, optional fields collapse to null, and no key
 * names repeat per room. That keeps a typical dungeon to a few hundred
 * characters — comfortably inside a URL hash — without async
 * CompressionStream (unavailable to pure sync code) or a deflate
 * dependency. Decoding is total: any garbage, wrong version, oversized
 * payload, or out-of-range field yields null, never a throw.
 */
import { clamp, hashString, mulberry32 } from '../util';
import { type GameState, type MonsterSpecies, ROOM_KINDS, type RoomKind } from './types';

export const SHARE_VERSION = 1;
/** Hard cap on an encoded payload; longer strings decode to null. */
export const MAX_ENCODED_LENGTH = 16384;
const MAX_ROOMS = 256;
const MAX_MONSTERS = 512;
const MAX_CELLS_PER_ROOM = 64;
const MAX_NAME_LENGTH = 80;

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

export interface SharedRoom {
  kind: RoomKind;
  /** Anchor grid coordinates (matches Room.x / Room.z). */
  x: number;
  z: number;
  floor: number;
  /** Footprint cells, including the anchor. */
  cells: { x: number; z: number }[];
  /** Placed traps, 0..3. */
  traps: number;
  isBossRoom?: boolean;
  bossTheme?: string;
  stairToFloor?: number;
}

export interface SharedMonster {
  species: MonsterSpecies;
  /** Index into SharedDungeon.rooms. */
  roomIndex: number;
  level?: number;
  name?: string;
}

export interface SharedDungeon {
  v: 1;
  name: string;
  seed: number;
  dungeonLevel: number;
  /** Guild reputation, -100..100. */
  reputation: number;
  rooms: SharedRoom[];
  monsters: SharedMonster[];
  /** Index into rooms of the room holding the core. */
  coreRoomIndex: number;
  discoveredElements?: string[];
}

/** Outcome of a raid, from the dungeon's point of view. */
export type RaidOutcome = 'core_destroyed' | 'party_wiped' | 'fled';

export interface RaidResult {
  dungeonName: string;
  outcome: RaidOutcome;
  /** Adventurers killed during the raid. */
  kills: number;
  timeSec: number;
  adventurerName: string;
}

/**
 * Extract the shareable subset from a live GameState. Only living
 * dungeon-faction monsters travel; rooms keep their order so monster
 * roomIndex values line up. `name` defaults to a level-based label —
 * pass the player's dungeon name when there is one.
 */
export function sharedDungeonFromState(state: GameState, name?: string): SharedDungeon {
  const roomIndexById = new Map(state.rooms.map((room, i) => [room.id, i]));
  const rooms: SharedRoom[] = state.rooms.map((room) => {
    const shared: SharedRoom = {
      kind: room.kind,
      x: room.x,
      z: room.z,
      floor: room.floor,
      cells: room.cells.map((c) => ({ x: c.x, z: c.z })),
      traps: room.traps,
    };
    if (room.isBossRoom !== undefined) shared.isBossRoom = room.isBossRoom;
    if (room.bossTheme !== undefined) shared.bossTheme = room.bossTheme;
    if (room.stairToFloor !== undefined) shared.stairToFloor = room.stairToFloor;
    return shared;
  });
  const monsters: SharedMonster[] = [];
  for (const monster of state.monsters) {
    if (!monster.alive || monster.faction !== 'dungeon') continue;
    const roomIndex = roomIndexById.get(monster.roomId);
    if (roomIndex === undefined) continue;
    const shared: SharedMonster = { species: monster.species, roomIndex };
    if (monster.level !== undefined) shared.level = monster.level;
    if (monster.name) shared.name = monster.name;
    monsters.push(shared);
  }
  const coreRoomIndex = Math.max(0, roomIndexById.get(state.coreRoomId) ?? 0);
  return {
    v: 1,
    name: name?.trim() || `Level ${state.dungeonLevel} Dungeon`,
    seed: state.seed,
    dungeonLevel: state.dungeonLevel,
    reputation: state.reputation,
    rooms,
    monsters,
    coreRoomIndex,
    discoveredElements: [...state.discoveredElements],
  };
}

/* ------------------------------------------------------------------ */
/* base64url over UTF-8 bytes (sync, no Buffer/atob dependency)        */
/* ------------------------------------------------------------------ */

const B64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const B64_VALUES = new Map([...B64_ALPHABET].map((ch, i) => [ch, i]));

function bytesToBase64Url(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = bytes[i + 1];
    const c = bytes[i + 2];
    out += B64_ALPHABET[a >> 2];
    out += B64_ALPHABET[((a & 0x03) << 4) | ((b ?? 0) >> 4)];
    if (b !== undefined) out += B64_ALPHABET[((b & 0x0f) << 2) | ((c ?? 0) >> 6)];
    if (c !== undefined) out += B64_ALPHABET[c & 0x3f];
  }
  return out;
}

function base64UrlToBytes(text: string): Uint8Array | null {
  if (text.length === 0 || text.length % 4 === 1) return null;
  const bytes: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (const ch of text) {
    const value = B64_VALUES.get(ch);
    if (value === undefined) return null;
    buffer = (buffer << 6) | value;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >> bits) & 0xff);
    }
  }
  return new Uint8Array(bytes);
}

function encodePayload(prefix: string, payload: unknown): string {
  const json = JSON.stringify(payload);
  return `${prefix}.${bytesToBase64Url(new TextEncoder().encode(json))}`;
}

function decodePayload(text: unknown, prefix: string): unknown {
  if (typeof text !== 'string' || text.length === 0 || text.length > MAX_ENCODED_LENGTH) {
    return null;
  }
  const trimmed = text.trim();
  const body = trimmed.startsWith(`${prefix}.`) ? trimmed.slice(prefix.length + 1) : trimmed;
  // A payload carrying some other version prefix is not ours to guess at.
  if (/^[a-z]\d+\./.test(trimmed) && !trimmed.startsWith(`${prefix}.`)) return null;
  const bytes = base64UrlToBytes(body);
  if (!bytes) return null;
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* Tuple wire format                                                   */
/*                                                                     */
/* Dungeon: [1, name, seed, level, reputation, coreRoomIndex,          */
/*           discoveredElements|null, rooms, monsters]                 */
/* Room:    [kindIndex, x, z, floor, [dx,dz,...], traps,               */
/*           isBossRoom (0 absent | 1 false | 2 true),                 */
/*           bossTheme|null, stairToFloor|null]                        */
/* Monster: [speciesIndex, roomIndex, level|null, name|null]           */
/* ------------------------------------------------------------------ */

type WireRoom = [
  number,
  number,
  number,
  number,
  number[],
  number,
  number,
  string | null,
  number | null,
];
type WireMonster = [number, number, number | null, string | null];

function toWire(d: SharedDungeon): unknown {
  const rooms: WireRoom[] = d.rooms.map((room) => [
    Math.max(0, ROOM_KINDS.indexOf(room.kind)),
    room.x,
    room.z,
    room.floor,
    room.cells.flatMap((c) => [c.x - room.x, c.z - room.z]),
    room.traps,
    room.isBossRoom === undefined ? 0 : room.isBossRoom ? 2 : 1,
    room.bossTheme ?? null,
    room.stairToFloor ?? null,
  ]);
  const monsters: WireMonster[] = d.monsters.map((monster) => [
    Math.max(0, MONSTER_SPECIES.indexOf(monster.species)),
    monster.roomIndex,
    monster.level ?? null,
    monster.name ?? null,
  ]);
  return [
    SHARE_VERSION,
    d.name,
    d.seed,
    d.dungeonLevel,
    d.reputation,
    d.coreRoomIndex,
    d.discoveredElements ?? null,
    rooms,
    monsters,
  ];
}

function isIntIn(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
}

function isShortString(value: unknown, max = MAX_NAME_LENGTH): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= max;
}

function fromWire(raw: unknown): SharedDungeon | null {
  if (!Array.isArray(raw) || raw.length !== 9) return null;
  const [v, name, seed, dungeonLevel, reputation, coreRoomIndex, elements, rawRooms, rawMonsters] =
    raw as unknown[];
  if (v !== SHARE_VERSION) return null;
  if (!isShortString(name)) return null;
  if (!isIntIn(seed, -2147483648, 2147483647)) return null;
  if (!isIntIn(dungeonLevel, 1, 100)) return null;
  if (typeof reputation !== 'number' || !Number.isFinite(reputation)) return null;
  if (reputation < -100 || reputation > 100) return null;
  if (!Array.isArray(rawRooms) || rawRooms.length === 0 || rawRooms.length > MAX_ROOMS) {
    return null;
  }
  if (!Array.isArray(rawMonsters) || rawMonsters.length > MAX_MONSTERS) return null;
  if (!isIntIn(coreRoomIndex, 0, rawRooms.length - 1)) return null;
  let discoveredElements: string[] | undefined;
  if (elements !== null) {
    if (!Array.isArray(elements) || elements.length > 64) return null;
    if (!elements.every((e) => isShortString(e, 64))) return null;
    discoveredElements = [...elements];
  }

  const rooms: SharedRoom[] = [];
  for (const rawRoom of rawRooms) {
    if (!Array.isArray(rawRoom) || rawRoom.length !== 9) return null;
    const [kindIndex, x, z, floor, offsets, traps, bossFlag, bossTheme, stairToFloor] =
      rawRoom as unknown[];
    if (!isIntIn(kindIndex, 0, ROOM_KINDS.length - 1)) return null;
    if (!isIntIn(x, -256, 256) || !isIntIn(z, -256, 256)) return null;
    if (!isIntIn(floor, 0, 32)) return null;
    if (!isIntIn(traps, 0, 3)) return null;
    if (!Array.isArray(offsets) || offsets.length === 0 || offsets.length % 2 !== 0) return null;
    if (offsets.length / 2 > MAX_CELLS_PER_ROOM) return null;
    if (!offsets.every((o) => isIntIn(o, -32, 32))) return null;
    if (bossFlag !== 0 && bossFlag !== 1 && bossFlag !== 2) return null;
    if (bossTheme !== null && !isShortString(bossTheme, 64)) return null;
    if (stairToFloor !== null && !isIntIn(stairToFloor, 0, 32)) return null;
    const cells: { x: number; z: number }[] = [];
    for (let i = 0; i < offsets.length; i += 2) {
      cells.push({ x: x + (offsets[i] as number), z: z + (offsets[i + 1] as number) });
    }
    const room: SharedRoom = { kind: ROOM_KINDS[kindIndex], x, z, floor, cells, traps };
    if (bossFlag !== 0) room.isBossRoom = bossFlag === 2;
    if (bossTheme !== null) room.bossTheme = bossTheme;
    if (stairToFloor !== null) room.stairToFloor = stairToFloor;
    rooms.push(room);
  }

  const monsters: SharedMonster[] = [];
  for (const rawMonster of rawMonsters) {
    if (!Array.isArray(rawMonster) || rawMonster.length !== 4) return null;
    const [speciesIndex, roomIndex, level, monsterName] = rawMonster as unknown[];
    if (!isIntIn(speciesIndex, 0, MONSTER_SPECIES.length - 1)) return null;
    if (!isIntIn(roomIndex, 0, rooms.length - 1)) return null;
    if (level !== null && !isIntIn(level, 1, 100)) return null;
    if (monsterName !== null && !isShortString(monsterName)) return null;
    const monster: SharedMonster = { species: MONSTER_SPECIES[speciesIndex], roomIndex };
    if (level !== null) monster.level = level;
    if (monsterName !== null) monster.name = monsterName;
    monsters.push(monster);
  }

  const dungeon: SharedDungeon = {
    v: 1,
    name,
    seed,
    dungeonLevel,
    reputation,
    rooms,
    monsters,
    coreRoomIndex,
  };
  if (discoveredElements !== undefined) dungeon.discoveredElements = discoveredElements;
  return dungeon;
}

/** Encode a dungeon as a compact URL-safe `d1.…` string. */
export function encodeSharedDungeon(d: SharedDungeon): string {
  return encodePayload('d1', toWire(d));
}

/**
 * Decode an encoded dungeon. Total and graceful: garbage, truncation,
 * a future/foreign version prefix, an oversized payload, or any
 * out-of-range field all return null.
 */
export function decodeSharedDungeon(encoded: string): SharedDungeon | null {
  return fromWire(decodePayload(encoded, 'd1'));
}

/* ------------------------------------------------------------------ */
/* Links                                                               */
/* ------------------------------------------------------------------ */

function withHash(baseUrl: string, hash: string): string {
  const base = baseUrl.split('#')[0];
  return `${base}#${hash}`;
}

function hashParam(hash: string, key: string): string | null {
  if (typeof hash !== 'string' || hash.length === 0) return null;
  const fragment = hash.includes('#') ? hash.slice(hash.indexOf('#') + 1) : hash;
  for (const part of fragment.split('&')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    if (part.slice(0, eq) === key) {
      const value = part.slice(eq + 1).trim();
      return value.length > 0 && value.length <= MAX_ENCODED_LENGTH ? value : null;
    }
  }
  return null;
}

/** `https://…/game#raid=d1.…` — any existing hash on baseUrl is replaced. */
export function shareLink(baseUrl: string, d: SharedDungeon): string {
  return withHash(baseUrl, `raid=${encodeSharedDungeon(d)}`);
}

/** Extract the encoded dungeon from a `#raid=…` hash (or full URL), else null. */
export function parseShareHash(hash: string): string | null {
  return hashParam(hash, 'raid');
}

/* ------------------------------------------------------------------ */
/* Raid results                                                        */
/* ------------------------------------------------------------------ */

const RAID_OUTCOMES: readonly RaidOutcome[] = ['core_destroyed', 'party_wiped', 'fled'];

/** Encode a raid result as a compact URL-safe `r1.…` string. */
export function encodeRaidResult(result: RaidResult): string {
  return encodePayload('r1', [
    SHARE_VERSION,
    result.dungeonName,
    result.outcome,
    result.kills,
    result.timeSec,
    result.adventurerName,
  ]);
}

/** Decode a raid result; null on garbage, wrong version, or bad fields. */
export function decodeRaidResult(encoded: string): RaidResult | null {
  const raw = decodePayload(encoded, 'r1');
  if (!Array.isArray(raw) || raw.length !== 6) return null;
  const [v, dungeonName, outcome, kills, timeSec, adventurerName] = raw as unknown[];
  if (v !== SHARE_VERSION) return null;
  if (!isShortString(dungeonName) || !isShortString(adventurerName)) return null;
  if (typeof outcome !== 'string' || !(RAID_OUTCOMES as readonly string[]).includes(outcome)) {
    return null;
  }
  if (!isIntIn(kills, 0, 100000)) return null;
  if (typeof timeSec !== 'number' || !Number.isFinite(timeSec) || timeSec < 0 || timeSec > 86400) {
    return null;
  }
  return {
    dungeonName,
    outcome: outcome as RaidOutcome,
    kills,
    timeSec,
    adventurerName,
  };
}

/** `https://…/game#result=r1.…` for sharing how a raid went. */
export function raidResultLink(baseUrl: string, result: RaidResult): string {
  return withHash(baseUrl, `result=${encodeRaidResult(result)}`);
}

/** Extract + decode a `#result=…` hash (or full URL); null when absent/invalid. */
export function parseRaidResultHash(hash: string): RaidResult | null {
  const encoded = hashParam(hash, 'result');
  return encoded === null ? null : decodeRaidResult(encoded);
}

/* ------------------------------------------------------------------ */
/* Procedural challenge dungeons                                       */
/* ------------------------------------------------------------------ */

const CHALLENGE_KINDS: readonly RoomKind[] = [
  'corridor',
  'chamber',
  'trap_room',
  'fungal_cavern',
  'torchlit_hall',
  'mossy_ruins',
  'prison',
  'library',
  'treasure_vault',
  'spawner_den',
  'alchemy_lab',
  'runic_chamber',
  'locked_gate',
];

const BOSS_THEMES = ['ember', 'spore', 'bone', 'frost', 'greed', 'echo', 'thorn', 'abyss'] as const;

const NAME_ADJECTIVES = [
  'Sunken',
  'Howling',
  'Gilded',
  'Patient',
  'Hungry',
  'Silent',
  'Crooked',
  'Ember',
  'Mossy',
  'Nameless',
] as const;

const NAME_NOUNS = [
  'Maw',
  'Throat',
  'Vault',
  'Warren',
  'Cathedral',
  'Stair',
  'Garden',
  'Engine',
  'Choir',
  'Pantry',
] as const;

const BOSS_NAMES = [
  'Vesskar',
  'Mother Loom',
  'Old Brass',
  'The Undertaker',
  'Sister Static',
  'Ghorza',
  'The Landlord',
  'Pale Ansel',
] as const;

/** Element ids (catalog.ts) a challenge dungeon of this level has found. */
const CHALLENGE_ELEMENTS = ['iron', 'bone', 'explosive_spore', 'gold_coin_pile', 'greed_trigger'];

const DIRS = [
  { x: 1, z: 0 },
  { x: -1, z: 0 },
  { x: 0, z: 1 },
  { x: 0, z: -1 },
] as const;

function cellKey(x: number, z: number): string {
  return `${x},${z}`;
}

/**
 * A deterministic procedural dungeon for challenge links: same
 * (seed, level) always yields the identical dungeon. Layout is a chain
 * of polyomino rooms grown cell-by-cell into free rock, biased away
 * from the entrance so depth increases along the chain; the boss room
 * sits second-to-last and the core chamber is the deepest room.
 * Room/monster/trap density scale with level (clamped 1..20).
 */
export function challengeDungeon(seed: number, level: number): SharedDungeon {
  const dungeonLevel = clamp(Math.floor(level) || 1, 1, 20);
  const rng = mulberry32((hashString(`challenge:${seed}:${dungeonLevel}`) ^ (seed >>> 0)) >>> 0);
  const pick = <T>(items: readonly T[]): T => items[Math.floor(rng() * items.length)];

  const roomCount = clamp(6 + dungeonLevel, 7, 18);
  const occupied = new Set<string>([cellKey(0, 0)]);
  const rooms: SharedRoom[] = [
    { kind: 'entrance', x: 0, z: 0, floor: 0, cells: [{ x: 0, z: 0 }], traps: 0 },
  ];

  for (let i = 1; i < roomCount; i++) {
    const prev = rooms[i - 1];
    const isCore = i === roomCount - 1;
    const isBoss = i === roomCount - 2;
    // Anchor candidates: free cells adjacent to the previous room,
    // scored by distance from the entrance plus jitter; deepest wins.
    let anchor = { x: prev.x, z: prev.z + 1 };
    let bestScore = Number.NEGATIVE_INFINITY;
    for (const cell of prev.cells) {
      for (const dir of DIRS) {
        const cx = cell.x + dir.x;
        const cz = cell.z + dir.z;
        if (occupied.has(cellKey(cx, cz))) continue;
        const score = Math.abs(cx) + Math.abs(cz) + rng() * 2;
        if (score > bestScore) {
          bestScore = score;
          anchor = { x: cx, z: cz };
        }
      }
    }
    // Grow a polyomino footprint from the anchor into free cells.
    const targetCells = isBoss || isCore ? 4 : 2 + Math.floor(rng() * 3);
    const cells = [{ ...anchor }];
    occupied.add(cellKey(anchor.x, anchor.z));
    while (cells.length < targetCells) {
      const from = cells[Math.floor(rng() * cells.length)];
      const dir = pick(DIRS);
      const cx = from.x + dir.x;
      const cz = from.z + dir.z;
      if (occupied.has(cellKey(cx, cz))) {
        // Deterministic escape hatch so growth always terminates.
        let placed = false;
        for (const cell of cells) {
          for (const d of DIRS) {
            const ex = cell.x + d.x;
            const ez = cell.z + d.z;
            if (!occupied.has(cellKey(ex, ez))) {
              cells.push({ x: ex, z: ez });
              occupied.add(cellKey(ex, ez));
              placed = true;
              break;
            }
          }
          if (placed) break;
        }
        if (!placed) break;
        continue;
      }
      cells.push({ x: cx, z: cz });
      occupied.add(cellKey(cx, cz));
    }

    const kind: RoomKind = isCore
      ? 'core_chamber'
      : isBoss
        ? 'torchlit_hall'
        : pick(CHALLENGE_KINDS);
    let traps = 0;
    if (!isCore && rng() < 0.25 + dungeonLevel * 0.03) {
      traps = 1 + Math.floor(rng() * Math.min(3, 1 + Math.floor(dungeonLevel / 3)));
    }
    if (kind === 'trap_room') traps = Math.max(1, traps);
    const room: SharedRoom = {
      kind,
      x: anchor.x,
      z: anchor.z,
      floor: 0,
      cells,
      traps: clamp(traps, 0, 3),
    };
    if (isBoss) {
      room.isBossRoom = true;
      room.bossTheme = pick(BOSS_THEMES);
    }
    rooms.push(room);
  }

  const speciesPool: MonsterSpecies[] = ['slime', 'skeleton', 'spider', 'goblin'];
  if (dungeonLevel >= 2) speciesPool.push('mimic', 'spore_priest');
  if (dungeonLevel >= 4) speciesPool.push('gargoyle');
  if (dungeonLevel >= 6) speciesPool.push('wraith');

  const monsters: SharedMonster[] = [];
  rooms.forEach((room, roomIndex) => {
    if (room.kind === 'entrance') return;
    if (room.isBossRoom) {
      monsters.push({
        species: pick(speciesPool),
        roomIndex,
        level: dungeonLevel + 2,
        name: pick(BOSS_NAMES),
      });
      return;
    }
    const count = rng() < 0.35 + dungeonLevel * 0.04 ? 1 + (rng() < 0.3 ? 1 : 0) : 0;
    for (let m = 0; m < count; m++) {
      monsters.push({
        species: pick(speciesPool),
        roomIndex,
        level: clamp(dungeonLevel + Math.floor(rng() * 3) - 1, 1, 100),
      });
    }
  });

  return {
    v: 1,
    name: `The ${pick(NAME_ADJECTIVES)} ${pick(NAME_NOUNS)}`,
    seed: Math.floor(seed),
    dungeonLevel,
    reputation: clamp(-dungeonLevel * 4, -60, 0),
    rooms,
    monsters,
    coreRoomIndex: rooms.length - 1,
    discoveredElements: CHALLENGE_ELEMENTS.slice(0, clamp(1 + Math.floor(dungeonLevel / 2), 1, 5)),
  };
}
