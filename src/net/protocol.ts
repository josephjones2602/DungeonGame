/**
 * Multiplayer wire protocol: pure logic, no DOM, no sockets.
 *
 * The host (the Dungeon Core player) is authoritative. A guest joins as
 * a guest adventurer inside the host's dungeon: the guest sends `hello`
 * and a stream of `input`, the host replies `welcome` and a stream of
 * `snapshot`s, and both sides may send `event` / `chat` / `ping` /
 * `pong` / `bye`. Transport (WebRTC data channels) lives in peer.ts;
 * this module only defines the messages and how to trust them.
 *
 * Wire format is one JSON object per message: `{ v, type, ...fields }`
 * where `v` is PROTOCOL_VERSION. The version lives only on the wire —
 * encodeMessage stamps it, decodeMessage checks and strips it — so
 * in-memory NetMessage values never carry it and round-trip exactly.
 *
 * Everything arriving from a peer is untrusted. decodeMessage validates
 * the full shape (types, finiteness, string/array caps), drops unknown
 * fields, and returns null on anything malformed, oversized, or from a
 * different protocol version. It never throws. Guest input gets a
 * second, stricter pass through applyGuestInput (magnitude clamp, yaw
 * wrap, token-bucket rate limit, optional guest-id match) before the
 * host simulation may look at it.
 */

import { isRecord } from '../util';

export const PROTOCOL_VERSION = 1;

/** Hard cap on one encoded message; snapshots are the only big ones. */
export const MAX_MESSAGE_CHARS = 256 * 1024;

export const MAX_NAME_CHARS = 32;
export const MAX_ID_CHARS = 64;
export const MAX_KIND_CHARS = 48;
export const MAX_CHAT_CHARS = 500;
export const MAX_EVENT_CHARS = 500;
export const MAX_ROOMS = 512;
export const MAX_MONSTERS = 512;
export const MAX_INTRUDERS = 128;
export const MAX_TERRAIN_CELLS = 8192;
/** Sanity bound for any world coordinate, in meters. */
export const MAX_COORD = 10000;

/* ------------------------------------------------------------------ */
/* Messages                                                            */
/* ------------------------------------------------------------------ */

export type GuestRole = 'guest-adventurer';

/** Guest -> host, first message on the reliable channel. */
export interface HelloMessage {
  type: 'hello';
  name: string;
  role: GuestRole;
  /** Adventurer class id from the game's catalog, e.g. 'fighter'. */
  classId: string;
}

/** Host -> guest, answers hello; seed lets the guest mirror ambience. */
export interface WelcomeMessage {
  type: 'welcome';
  guestId: string;
  dungeonName: string;
  /** uint32 world seed. */
  seed: number;
}

export interface RoomSummary {
  id: string;
  /** Room kind id, e.g. 'core', 'lair', 'trap', 'entrance'. */
  kind: string;
  floor: number;
  /** Cell-space origin and footprint (cells, not meters). */
  x: number;
  z: number;
  w: number;
  d: number;
}

export interface MonsterSnapshot {
  id: string;
  /** Monster kind id from the game's catalog. */
  kind: string;
  x: number;
  y: number;
  z: number;
  floor: number;
  hp: number;
  maxHp: number;
  /** Coarse behaviour state, e.g. 'idle', 'hunting', 'fleeing'. */
  state: string;
}

export interface IntruderSnapshot {
  id: string;
  name: string;
  classId: string;
  x: number;
  y: number;
  z: number;
  floor: number;
  hp: number;
  maxHp: number;
  /** True for human guest adventurers, false for NPC party members. */
  guest: boolean;
}

/** Legacy host-avatar snapshot (ignored; kept for wire compat). */
export interface WispSnapshot {
  x: number;
  y: number;
  z: number;
  floor: number;
  /** Current form id, e.g. 'wisp', 'hand', 'eye'. */
  form: string;
}

export interface TerrainCell {
  /** Cell-space coordinates. */
  x: number;
  z: number;
  floor: number;
  /** Terrain kind id, e.g. 'floor', 'wall', 'water', 'lava', 'rubble'. */
  kind: string;
}

export interface VillageSnapshot {
  /** Village growth stage id, e.g. 'hamlet', 'village', 'town'. */
  stage: string;
  /** Season id, e.g. 'spring', 'summer', 'autumn', 'winter'. */
  season: string;
  /** Day phase id, e.g. 'dawn', 'day', 'dusk', 'night'. */
  phase: string;
}

/** Host -> guest authoritative world state, sent on the state channel. */
export interface SnapshotMessage {
  type: 'snapshot';
  /** Host simulation tick, monotonically increasing. */
  tick: number;
  /** Host simulation time in seconds. */
  time: number;
  rooms: RoomSummary[];
  monsters: MonsterSnapshot[];
  intruders: IntruderSnapshot[];
  coreHp: number;
  coreMaxHp?: number;
  /**
   * Legacy host-avatar field (wisp removed 2027-01-01). New hosts do
   * not send it; old hosts may, and it is accepted and ignored.
   */
  wisp?: WispSnapshot;
  terrain: TerrainCell[];
  village: VillageSnapshot;
}

/** Guest -> host controller intent, sent on the state channel. */
export interface InputMessage {
  type: 'input';
  guestId: string;
  /** Desired move axes, each -1..1 before clamping; magnitude <= 1. */
  moveX: number;
  moveZ: number;
  attack: boolean;
  ability: boolean;
  interact: boolean;
  /** Facing in radians; wrapped to [-PI, PI] by applyGuestInput. */
  yaw: number;
  /** Optional client sequence number; stale/replayed inputs drop. */
  seq?: number;
  /**
   * Optional arc-teleport landing in GRID coordinates, edge-triggered
   * on stick release. Host engine validates range/floor/adjacency/
   * lock-in; an old host simply drops the unknown field.
   */
  teleport?: { x: number; z: number; floor: number };
}

/** Either direction: a notable happening, for logs and toasts. */
export interface EventMessage {
  type: 'event';
  kind: string;
  text: string;
}

export interface ChatMessage {
  type: 'chat';
  /** Sender display name (host stamps the real one before relaying). */
  from: string;
  text: string;
}

export interface PingMessage {
  type: 'ping';
  /** Sender clock in ms; echoed back verbatim in pong. */
  t: number;
}

export interface PongMessage {
  type: 'pong';
  t: number;
}

export interface ByeMessage {
  type: 'bye';
  reason?: string;
}

export type NetMessage =
  | HelloMessage
  | WelcomeMessage
  | SnapshotMessage
  | InputMessage
  | EventMessage
  | ChatMessage
  | PingMessage
  | PongMessage
  | ByeMessage;

/* ------------------------------------------------------------------ */
/* Validation                                                          */
/* ------------------------------------------------------------------ */

function str(value: unknown, maxChars: number): string | null {
  return typeof value === 'string' && value.length <= maxChars ? value : null;
}

function nonEmptyStr(value: unknown, maxChars: number): string | null {
  const s = str(value, maxChars);
  return s !== null && s.length > 0 ? s : null;
}

function num(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function coord(value: unknown): number | null {
  const n = num(value);
  return n !== null && Math.abs(n) <= MAX_COORD ? n : null;
}

function intIn(value: unknown, min: number, max: number): number | null {
  const n = num(value);
  return n !== null && Number.isInteger(n) && n >= min && n <= max ? n : null;
}

function bool(value: unknown): boolean | null {
  return typeof value === 'boolean' ? value : null;
}

function arrayOf<T>(
  value: unknown,
  maxItems: number,
  parse: (item: unknown) => T | null,
): T[] | null {
  if (!Array.isArray(value) || value.length > maxItems) return null;
  const out: T[] = [];
  for (const item of value) {
    const parsed = parse(item);
    if (parsed === null) return null;
    out.push(parsed);
  }
  return out;
}

function parseRoom(value: unknown): RoomSummary | null {
  if (!isRecord(value)) return null;
  const id = nonEmptyStr(value.id, MAX_ID_CHARS);
  const kind = nonEmptyStr(value.kind, MAX_KIND_CHARS);
  const floor = intIn(value.floor, -64, 64);
  const x = coord(value.x);
  const z = coord(value.z);
  const w = intIn(value.w, 1, 256);
  const d = intIn(value.d, 1, 256);
  if (id === null || kind === null || floor === null || x === null || z === null) return null;
  if (w === null || d === null) return null;
  return { id, kind, floor, x, z, w, d };
}

function parseMonster(value: unknown): MonsterSnapshot | null {
  if (!isRecord(value)) return null;
  const id = nonEmptyStr(value.id, MAX_ID_CHARS);
  const kind = nonEmptyStr(value.kind, MAX_KIND_CHARS);
  const x = coord(value.x);
  const y = coord(value.y);
  const z = coord(value.z);
  const floor = intIn(value.floor, -64, 64);
  const hp = num(value.hp);
  const maxHp = num(value.maxHp);
  const state = str(value.state, MAX_KIND_CHARS);
  if (id === null || kind === null || state === null) return null;
  if (x === null || y === null || z === null || floor === null) return null;
  if (hp === null || maxHp === null) return null;
  return { id, kind, x, y, z, floor, hp, maxHp, state };
}

function parseIntruder(value: unknown): IntruderSnapshot | null {
  if (!isRecord(value)) return null;
  const id = nonEmptyStr(value.id, MAX_ID_CHARS);
  const name = str(value.name, MAX_NAME_CHARS);
  const classId = nonEmptyStr(value.classId, MAX_KIND_CHARS);
  const x = coord(value.x);
  const y = coord(value.y);
  const z = coord(value.z);
  const floor = intIn(value.floor, -64, 64);
  const hp = num(value.hp);
  const maxHp = num(value.maxHp);
  const guest = bool(value.guest);
  if (id === null || name === null || classId === null || guest === null) return null;
  if (x === null || y === null || z === null || floor === null) return null;
  if (hp === null || maxHp === null) return null;
  return { id, name, classId, x, y, z, floor, hp, maxHp, guest };
}

function parseWisp(value: unknown): WispSnapshot | null {
  if (!isRecord(value)) return null;
  const x = coord(value.x);
  const y = coord(value.y);
  const z = coord(value.z);
  const floor = intIn(value.floor, -64, 64);
  const form = nonEmptyStr(value.form, MAX_KIND_CHARS);
  if (x === null || y === null || z === null || floor === null || form === null) return null;
  return { x, y, z, floor, form };
}

function parseTerrainCell(value: unknown): TerrainCell | null {
  if (!isRecord(value)) return null;
  const x = coord(value.x);
  const z = coord(value.z);
  const floor = intIn(value.floor, -64, 64);
  const kind = nonEmptyStr(value.kind, MAX_KIND_CHARS);
  if (x === null || z === null || floor === null || kind === null) return null;
  return { x, z, floor, kind };
}

function parseVillage(value: unknown): VillageSnapshot | null {
  if (!isRecord(value)) return null;
  const stage = nonEmptyStr(value.stage, MAX_KIND_CHARS);
  const season = nonEmptyStr(value.season, MAX_KIND_CHARS);
  const phase = nonEmptyStr(value.phase, MAX_KIND_CHARS);
  if (stage === null || season === null || phase === null) return null;
  return { stage, season, phase };
}

/**
 * Validate an untrusted value as a NetMessage, rebuilding it field by
 * field so unknown/extra fields never survive. Returns null on any
 * shape violation. Does not check the wire version; decodeMessage does.
 */
export function validateMessage(value: unknown): NetMessage | null {
  if (!isRecord(value)) return null;
  switch (value.type) {
    case 'hello': {
      const name = str(value.name, MAX_NAME_CHARS);
      const classId = nonEmptyStr(value.classId, MAX_KIND_CHARS);
      if (name === null || classId === null || value.role !== 'guest-adventurer') return null;
      return { type: 'hello', name, role: 'guest-adventurer', classId };
    }
    case 'welcome': {
      const guestId = nonEmptyStr(value.guestId, MAX_ID_CHARS);
      const dungeonName = str(value.dungeonName, MAX_NAME_CHARS * 2);
      const seed = intIn(value.seed, 0, 0xffffffff);
      if (guestId === null || dungeonName === null || seed === null) return null;
      return { type: 'welcome', guestId, dungeonName, seed };
    }
    case 'snapshot': {
      const tick = intIn(value.tick, 0, Number.MAX_SAFE_INTEGER);
      const time = num(value.time);
      const rooms = arrayOf(value.rooms, MAX_ROOMS, parseRoom);
      const monsters = arrayOf(value.monsters, MAX_MONSTERS, parseMonster);
      const intruders = arrayOf(value.intruders, MAX_INTRUDERS, parseIntruder);
      const coreHp = num(value.coreHp);
      const coreMaxHp = value.coreMaxHp === undefined ? undefined : num(value.coreMaxHp);
      // Legacy wisp: accepted if well-formed, ignored either way.
      const wisp = value.wisp === undefined ? undefined : (parseWisp(value.wisp) ?? undefined);
      const terrain = arrayOf(value.terrain, MAX_TERRAIN_CELLS, parseTerrainCell);
      const village = parseVillage(value.village);
      if (tick === null || time === null || coreHp === null || coreMaxHp === null) return null;
      if (rooms === null || monsters === null || intruders === null) return null;
      if (terrain === null || village === null) return null;
      const snapshot: SnapshotMessage = {
        type: 'snapshot',
        tick,
        time,
        rooms,
        monsters,
        intruders,
        coreHp,
        ...(wisp ? { wisp } : {}),
        terrain,
        village,
      };
      if (coreMaxHp !== undefined) snapshot.coreMaxHp = coreMaxHp;
      return snapshot;
    }
    case 'input': {
      const guestId = nonEmptyStr(value.guestId, MAX_ID_CHARS);
      const moveX = num(value.moveX);
      const moveZ = num(value.moveZ);
      const attack = bool(value.attack);
      const ability = bool(value.ability);
      const interact = bool(value.interact);
      const yaw = num(value.yaw);
      const seq =
        value.seq === undefined ? undefined : intIn(value.seq, 0, Number.MAX_SAFE_INTEGER);
      if (guestId === null || moveX === null || moveZ === null || yaw === null) return null;
      if (attack === null || ability === null || interact === null || seq === null) return null;
      const input: InputMessage = {
        type: 'input',
        guestId,
        moveX,
        moveZ,
        attack,
        ability,
        interact,
        yaw,
      };
      if (seq !== undefined) input.seq = seq;
      if (value.teleport !== undefined) {
        if (!isRecord(value.teleport)) return null;
        const tx = coord(value.teleport.x);
        const tz = coord(value.teleport.z);
        const tfloor = intIn(value.teleport.floor, -64, 64);
        if (tx === null || tz === null || tfloor === null) return null;
        input.teleport = { x: tx, z: tz, floor: tfloor };
      }
      return input;
    }
    case 'event': {
      const kind = nonEmptyStr(value.kind, MAX_KIND_CHARS);
      const text = str(value.text, MAX_EVENT_CHARS);
      if (kind === null || text === null) return null;
      return { type: 'event', kind, text };
    }
    case 'chat': {
      const from = str(value.from, MAX_NAME_CHARS);
      const text = str(value.text, MAX_CHAT_CHARS);
      if (from === null || text === null) return null;
      return { type: 'chat', from, text };
    }
    case 'ping':
    case 'pong': {
      const t = num(value.t);
      if (t === null) return null;
      return { type: value.type, t };
    }
    case 'bye': {
      const reason = value.reason === undefined ? undefined : str(value.reason, MAX_EVENT_CHARS);
      if (reason === null) return null;
      const bye: ByeMessage = { type: 'bye' };
      if (reason !== undefined) bye.reason = reason;
      return bye;
    }
    default:
      return null;
  }
}

/**
 * Encode a message for the wire, stamping the protocol version. The
 * message is validated first, so a malformed or oversized message
 * encodes to null instead of reaching the peer. Never throws.
 */
export function encodeMessage(msg: NetMessage): string | null {
  const valid = validateMessage(msg);
  if (valid === null) return null;
  const wire = JSON.stringify({ v: PROTOCOL_VERSION, ...valid });
  return wire.length <= MAX_MESSAGE_CHARS ? wire : null;
}

/**
 * Decode one wire message. Accepts the raw string from a data channel
 * (or an already-parsed value). Returns null — never throws — on
 * garbage, oversized input, a version mismatch, or any shape violation.
 */
export function decodeMessage(raw: unknown): NetMessage | null {
  let value: unknown = raw;
  if (typeof raw === 'string') {
    if (raw.length === 0 || raw.length > MAX_MESSAGE_CHARS) return null;
    try {
      value = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!isRecord(value) || value.v !== PROTOCOL_VERSION) return null;
  return validateMessage(value);
}

/* ------------------------------------------------------------------ */
/* Guest input: clamping + rate gate (anti-cheat)                      */
/* ------------------------------------------------------------------ */

/** Sustained accepted inputs per second, per guest. */
export const INPUT_RATE_PER_SEC = 30;
/** Token-bucket burst allowance, so normal jitter never drops input. */
export const INPUT_BURST = 5;
/** Move axes below this magnitude are treated as centred. */
export const INPUT_DEADZONE = 0.05;

/** Wrap an angle to [-PI, PI]. Non-finite input becomes 0. */
export function wrapYaw(yaw: number): number {
  if (!Number.isFinite(yaw)) return 0;
  const wrapped = ((((yaw + Math.PI) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2)) - Math.PI;
  return wrapped === -Math.PI ? Math.PI : wrapped;
}

/**
 * Clamp one input to legal ranges without judging its rate: move
 * vector magnitude capped at 1 (direction preserved, so diagonal speed
 * hacks and 10x axes both collapse to full tilt), sub-deadzone axes
 * zeroed, yaw wrapped. Returns a new message; never mutates.
 */
export function clampGuestInput(input: InputMessage): InputMessage {
  let moveX = Number.isFinite(input.moveX) ? input.moveX : 0;
  let moveZ = Number.isFinite(input.moveZ) ? input.moveZ : 0;
  const magnitude = Math.hypot(moveX, moveZ);
  if (magnitude > 1) {
    moveX /= magnitude;
    moveZ /= magnitude;
  } else if (magnitude < INPUT_DEADZONE) {
    moveX = 0;
    moveZ = 0;
  }
  const clamped: InputMessage = { ...input, moveX, moveZ, yaw: wrapYaw(input.yaw) };
  if (
    clamped.teleport &&
    (!Number.isFinite(clamped.teleport.x) ||
      !Number.isFinite(clamped.teleport.z) ||
      !Number.isFinite(clamped.teleport.floor))
  ) {
    delete clamped.teleport;
  }
  return clamped;
}

/**
 * Per-guest rate/sequence gate state. Create one per connected guest
 * with createInputGate() and thread the returned gate into the next
 * applyGuestInput call; the gate is never mutated in place.
 */
export interface InputGate {
  tokens: number;
  lastRefillAt: number | null;
  lastSeq: number | null;
  accepted: number;
  dropped: number;
}

export function createInputGate(): InputGate {
  return { tokens: INPUT_BURST, lastRefillAt: null, lastSeq: null, accepted: 0, dropped: 0 };
}

export type InputDropReason = 'rate' | 'stale-seq' | 'guest-mismatch';

export interface AppliedInput {
  accepted: boolean;
  /** Present iff accepted is false. */
  reason?: InputDropReason;
  /** The clamped input to simulate, or null when dropped. */
  input: InputMessage | null;
  gate: InputGate;
}

/**
 * Host-side gate for one guest input: rejects inputs claiming a
 * different guestId than the connection was welcomed with (when
 * expectedGuestId is given), replayed/out-of-order seq numbers, and
 * anything over the token-bucket rate; clamps the rest. nowMs is a
 * monotonic millisecond clock (performance.now()-style).
 */
export function applyGuestInput(
  gate: InputGate,
  input: InputMessage,
  nowMs: number,
  expectedGuestId?: string,
): AppliedInput {
  const now = Number.isFinite(nowMs) ? nowMs : 0;
  const elapsedMs = gate.lastRefillAt === null ? 0 : Math.max(0, now - gate.lastRefillAt);
  const tokens = Math.min(INPUT_BURST, gate.tokens + (elapsedMs / 1000) * INPUT_RATE_PER_SEC);
  const refilled: InputGate = { ...gate, tokens, lastRefillAt: now };

  if (expectedGuestId !== undefined && input.guestId !== expectedGuestId) {
    return {
      accepted: false,
      reason: 'guest-mismatch',
      input: null,
      gate: { ...refilled, dropped: gate.dropped + 1 },
    };
  }
  if (input.seq !== undefined && gate.lastSeq !== null && input.seq <= gate.lastSeq) {
    return {
      accepted: false,
      reason: 'stale-seq',
      input: null,
      gate: { ...refilled, dropped: gate.dropped + 1 },
    };
  }
  if (tokens < 1) {
    return {
      accepted: false,
      reason: 'rate',
      input: null,
      gate: { ...refilled, dropped: gate.dropped + 1 },
    };
  }
  return {
    accepted: true,
    input: clampGuestInput(input),
    gate: {
      ...refilled,
      tokens: tokens - 1,
      lastSeq: input.seq ?? gate.lastSeq,
      accepted: gate.accepted + 1,
    },
  };
}
