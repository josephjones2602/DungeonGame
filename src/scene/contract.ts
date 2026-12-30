/**
 * Scene-side mirror of the engine contract for floors, room shapes,
 * threat, plot drops, boss rooms, and stairs.
 *
 * The engine agent owns src/game/*; this module codes against the exact
 * agreed names so the scene compiles in either landing order:
 * - Room: floor, cells (footprint), shapeId?, isBossRoom?, bossTheme?,
 *   stairToFloor?; locked/lockReason are DERIVED live (locked = currently
 *   uneditable because adventurers are near; entrance/tutorial permanent).
 * - Intruder: threatLevel, partyStrength, partyName, floor.
 *   Monster: floor, isFloorBoss?, bossTheme?.
 * - DroppedItem + state.droppedItems / loreCollection / dungeonLevel /
 *   floorsUnlocked / bossGate{nextFloor,required,bossRoomId,bossName,
 *   bossTheme}. ManipulateTarget kind 'drop' reads/collects a plot drop.
 * - Engine: canBuildAt/buildAt(optionId,x,z,opts?{floor,reroll}),
 *   candidateCells(floor?) items carry floor, digHint(x,z,floor?),
 *   footprintFor(optionId,x,z,opts?) -> {cells,shapeId,manaCost,dpCost},
 *   roomEditable(roomId) -> {editable,reason,depth},
 *   designateBossRoom(roomId), buildStairDown(roomId).
 *
 * Every accessor is defensive: missing fields fall back to the pre-floor
 * behaviour (single cell, floor = base floor, no drops), so the game
 * still renders if the engine half lands later. Pure module (no Three,
 * no DOM) so tests can pin the helpers.
 */
import type {
  ActionResult,
  DigHint,
  GameEngine,
  GameState,
  Room,
} from '../game/types.js';

export interface CellRef {
  x: number;
  z: number;
}

/** Vertical drop between stacked floors, metres. Walls are 4.5m tall. */
export const FLOOR_DROP = 7;

const finite = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v);

/* ------------------------------------------------------------------ */
/* Rooms: floor + footprint                                            */
/* ------------------------------------------------------------------ */

export interface RoomContract {
  floor?: number;
  cells?: CellRef[];
  shapeId?: string;
  isBossRoom?: boolean;
  bossTheme?: string;
  stairToFloor?: number;
}

export type RoomLike = Room & RoomContract;

export const roomContract = (room: Room): RoomLike => room as RoomLike;

/** A room's floor index (0-based or 1-based per engine; scene normalises). */
export function roomFloor(room: Room): number {
  const floor = roomContract(room).floor;
  return finite(floor) ? Math.round(floor) : 0;
}

/**
 * The topmost floor present. The entrance always sits on it, so the
 * scene renders that floor at y=0 and deeper floors below, whichever
 * numbering the engine chose.
 */
export function baseFloorOf(rooms: readonly Room[]): number {
  let base = Number.POSITIVE_INFINITY;
  for (const room of rooms) base = Math.min(base, roomFloor(room));
  return Number.isFinite(base) ? base : 0;
}

/** World Y of a floor's ground plane, relative to the base floor. */
export function floorYOffset(floor: number, baseFloor = 0): number {
  return (baseFloor - floor) * FLOOR_DROP;
}

/**
 * A room's footprint cells (absolute grid coords), de-duplicated.
 * Falls back to the single anchor cell for pre-shape rooms.
 */
export function roomCells(room: Room): CellRef[] {
  const cells = roomContract(room).cells;
  if (Array.isArray(cells) && cells.length > 0) {
    const seen = new Set<string>();
    const out: CellRef[] = [];
    for (const cell of cells) {
      if (!cell || !finite(cell.x) || !finite(cell.z)) continue;
      const key = `${Math.round(cell.x)},${Math.round(cell.z)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ x: Math.round(cell.x), z: Math.round(cell.z) });
    }
    if (out.length > 0) return out;
  }
  return [{ x: room.x, z: room.z }];
}

export function cellKey(x: number, z: number, floor?: number): string {
  return floor === undefined ? `${x},${z}` : `${floor}:${x},${z}`;
}

/** Permanent edit-locks (entrance/tutorial) vs derived adventurer locks. */
export function isPermanentLock(room: Room): boolean {
  return room.kind === 'entrance' || (room.kind as string) === 'tutorial';
}

/** Live lock label: derived locks clear when adventurers move on. */
export function lockLabelFor(room: Room): string {
  return isPermanentLock(room) ? '🔒 sealed' : '🔒 adventurers near';
}

/* ------------------------------------------------------------------ */
/* Creatures                                                           */
/* ------------------------------------------------------------------ */

export interface IntruderContract {
  threatLevel?: number;
  partyStrength?: number;
  partyName?: string;
  floor?: number;
  isPartyLeader?: boolean;
  isInspector?: boolean;
  isEnforcement?: boolean;
}

export interface MonsterContract {
  floor?: number;
  isFloorBoss?: boolean;
  bossTheme?: string;
}

/** Floor a creature stands on; falls back to its room, then base floor. */
export function creatureFloor(
  creature: { floor?: number; roomId: string },
  rooms: readonly Room[],
  baseFloor: number,
): number {
  if (finite(creature.floor)) return Math.round(creature.floor);
  const room = rooms.find((r) => r.id === creature.roomId);
  return room ? roomFloor(room) : baseFloor;
}

/* ------------------------------------------------------------------ */
/* State: drops, level, floors, boss gate                              */
/* ------------------------------------------------------------------ */

export interface DroppedItemLike {
  id: string;
  name: string;
  roomId: string;
  floor: number;
  pos: { x: number; z: number };
  plotTitle: string;
  plotText: string;
  partyName: string;
  partyThreat: number;
  partyStrength: number;
  collected: boolean;
}

export interface BossGateLike {
  nextFloor?: number;
  required?: boolean;
  bossRoomId?: string | null;
  bossName?: string | null;
  bossTheme?: string | null;
}

interface StateContract {
  droppedItems?: unknown;
  loreCollection?: unknown;
  dungeonLevel?: unknown;
  floorsUnlocked?: unknown;
  bossGate?: BossGateLike | null;
}

const stateContract = (state: GameState): StateContract =>
  state as GameState & StateContract;

/** Plot drops still lying in the dungeon (collected ones disappear). */
export function droppedItemsOf(state: GameState): DroppedItemLike[] {
  const raw = stateContract(state).droppedItems;
  if (!Array.isArray(raw)) return [];
  const out: DroppedItemLike[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const d = entry as Partial<DroppedItemLike>;
    if (typeof d.id !== 'string' || d.collected) continue;
    const room = state.rooms.find((r) => r.id === d.roomId);
    out.push({
      id: d.id,
      name: typeof d.name === 'string' ? d.name : 'a dropped letter',
      roomId: typeof d.roomId === 'string' ? d.roomId : '',
      floor: finite(d.floor) ? Math.round(d.floor) : room ? roomFloor(room) : 0,
      pos:
        d.pos && finite(d.pos.x) && finite(d.pos.z)
          ? { x: d.pos.x, z: d.pos.z }
          : room
            ? { x: room.x, z: room.z }
            : { x: 0, z: 0 },
      plotTitle: typeof d.plotTitle === 'string' ? d.plotTitle : '',
      plotText: typeof d.plotText === 'string' ? d.plotText : '',
      partyName: typeof d.partyName === 'string' ? d.partyName : '',
      partyThreat: finite(d.partyThreat) ? d.partyThreat : 0,
      partyStrength: finite(d.partyStrength) ? d.partyStrength : 0,
      collected: false,
    });
  }
  return out;
}

/** Dungeon level (every 200 mana spent); undefined until engine lands it. */
export function dungeonLevelOf(state: GameState): number | undefined {
  const level = stateContract(state).dungeonLevel;
  return finite(level) ? Math.max(1, Math.round(level)) : undefined;
}

export function floorsUnlockedOf(state: GameState): number | undefined {
  // Engine semantics: highest floor INDEX available (0 = first floor only).
  const floors = stateContract(state).floorsUnlocked;
  return finite(floors) ? Math.max(0, Math.round(floors)) : undefined;
}

export function bossGateOf(state: GameState): BossGateLike | null {
  const gate = stateContract(state).bossGate;
  return gate && typeof gate === 'object' ? gate : null;
}

/** Collected plot lore count, for the tool/status labels. */
export function loreCountOf(state: GameState): number {
  const lore = stateContract(state).loreCollection;
  return Array.isArray(lore) ? lore.length : 0;
}

/**
 * Deepest floor the player may focus/dig: the deepest room floor, or
 * one past it when more floors are unlocked (the stair landing), never
 * above the base floor.
 */
export function deepestKnownFloor(state: GameState): number {
  const base = baseFloorOf(state.rooms);
  let deepest = base;
  for (const room of state.rooms) deepest = Math.max(deepest, roomFloor(room));
  const unlocked = floorsUnlockedOf(state);
  if (unlocked !== undefined) {
    deepest = Math.max(deepest, base + unlocked);
  }
  const gate = bossGateOf(state);
  if (gate && finite(gate.nextFloor)) {
    // The next floor is focusable once its stair exists (a room there)
    // or the gate says it is no longer required to wait.
    const hasRoom = state.rooms.some((r) => roomFloor(r) === gate.nextFloor);
    if (hasRoom) deepest = Math.max(deepest, Math.round(gate.nextFloor));
  }
  return deepest;
}

/* ------------------------------------------------------------------ */
/* Engine calls (opts-aware, with pre-contract fallbacks)              */
/* ------------------------------------------------------------------ */

export interface BuildOpts {
  floor?: number;
  /** Shape re-roll seed: bump it (R key) for a new footprint preview. */
  reroll?: number;
}

export interface BuildCheck extends ActionResult {
  hint?: DigHint;
  footprint?: CellRef[];
  manaCost?: number;
  dpCost?: number;
  shapeId?: string;
}

export interface FootprintLike {
  cells: CellRef[];
  shapeId?: string;
  manaCost?: number;
  dpCost?: number;
}

interface EngineContract {
  canBuildAt?: (
    optionId: string,
    x: number,
    z: number,
    opts?: BuildOpts,
  ) => BuildCheck;
  buildAt?: (
    optionId: string,
    x: number,
    z: number,
    opts?: BuildOpts,
  ) => BuildCheck & { roomId?: string };
  candidateCells?: (
    floor?: number,
  ) => Array<{ x: number; z: number; floor?: number; hint: DigHint }>;
  digHint?: (x: number, z: number, floor?: number) => DigHint;
  footprintFor?: (
    optionId: string,
    x: number,
    z: number,
    opts?: BuildOpts,
  ) => FootprintLike | CellRef[] | null;
  roomEditable?: (
    roomId: string,
  ) => { editable: boolean; reason?: string; depth?: number } | null;
  designateBossRoom?: (roomId: string) => ActionResult;
  buildStairDown?: (roomId: string) => ActionResult;
  manipulate?: (target: {
    kind: string;
    id?: string;
    roomId?: string;
    action?: string;
  }) => ActionResult;
}

const engineContract = (engine: GameEngine): EngineContract =>
  engine as unknown as EngineContract;

/** Normalise any footprint-shaped value to absolute cells. */
export function normalizeFootprint(
  raw: unknown,
  anchor: CellRef,
): CellRef[] {
  const list = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object'
      ? ((raw as { cells?: unknown; footprint?: unknown }).cells ??
        (raw as { footprint?: unknown }).footprint)
      : undefined;
  if (Array.isArray(list) && list.length > 0) {
    const seen = new Set<string>();
    const out: CellRef[] = [];
    for (const cell of list) {
      if (!cell || typeof cell !== 'object') continue;
      const c = cell as Partial<CellRef>;
      if (!finite(c.x) || !finite(c.z)) continue;
      const key = `${Math.round(c.x)},${Math.round(c.z)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ x: Math.round(c.x), z: Math.round(c.z) });
    }
    if (out.length > 0) return out;
  }
  return [{ x: anchor.x, z: anchor.z }];
}

export function engineCanBuild(
  engine: GameEngine,
  optionId: string,
  x: number,
  z: number,
  opts: BuildOpts,
): BuildCheck {
  const check = engineContract(engine).canBuildAt?.(optionId, x, z, opts);
  return check ?? { ok: false, message: 'The dungeon cannot dig there.' };
}

export function engineBuild(
  engine: GameEngine,
  optionId: string,
  x: number,
  z: number,
  opts: BuildOpts,
): BuildCheck & { roomId?: string } {
  const result = engineContract(engine).buildAt?.(optionId, x, z, opts);
  return result ?? { ok: false, message: 'The dungeon cannot dig there.' };
}

/**
 * Exact ghost footprint: footprintFor when the engine provides it, else
 * the footprint riding on canBuildAt, else the single anchor cell.
 */
export function engineFootprint(
  engine: GameEngine,
  optionId: string,
  x: number,
  z: number,
  opts: BuildOpts,
  check?: BuildCheck,
): FootprintLike {
  try {
    const raw = engineContract(engine).footprintFor?.(optionId, x, z, opts);
    if (raw) {
      const cells = normalizeFootprint(raw, { x, z });
      const meta: Partial<FootprintLike> = Array.isArray(raw) ? {} : raw;
      return {
        cells,
        shapeId: meta.shapeId,
        manaCost: meta.manaCost,
        dpCost: meta.dpCost,
      };
    }
  } catch {
    // Fall through to the canBuildAt footprint.
  }
  return {
    cells: normalizeFootprint(check?.footprint, { x, z }),
    shapeId: check?.shapeId,
    manaCost: check?.manaCost,
    dpCost: check?.dpCost,
  };
}

/**
 * Dig candidate cells on one floor. Items that carry no floor (older
 * engine) are only accepted on the base floor, so lower-floor focus
 * never shows ghosts that would dig on the wrong level.
 */
export function engineCandidates(
  engine: GameEngine,
  floor: number,
  baseFloor: number,
): Array<{ x: number; z: number; floor: number; hint: DigHint }> {
  let raw: Array<{ x: number; z: number; floor?: number; hint: DigHint }> = [];
  try {
    raw = engineContract(engine).candidateCells?.(floor) ?? [];
  } catch {
    raw = [];
  }
  const out: Array<{ x: number; z: number; floor: number; hint: DigHint }> = [];
  for (const candidate of raw) {
    if (!candidate || !finite(candidate.x) || !finite(candidate.z)) continue;
    const candidateFloor = finite(candidate.floor)
      ? Math.round(candidate.floor)
      : floor === baseFloor
        ? floor
        : null;
    if (candidateFloor === null || candidateFloor !== floor) continue;
    out.push({
      x: Math.round(candidate.x),
      z: Math.round(candidate.z),
      floor,
      hint: candidate.hint,
    });
  }
  return out;
}

/** Live editability (derived lock); null when the engine lacks it. */
export function engineRoomEditable(
  engine: GameEngine,
  roomId: string,
): { editable: boolean; reason?: string; depth?: number } | null {
  try {
    return engineContract(engine).roomEditable?.(roomId) ?? null;
  } catch {
    return null;
  }
}

export function engineDesignateBoss(
  engine: GameEngine,
  roomId: string,
): ActionResult | null {
  try {
    return engineContract(engine).designateBossRoom?.(roomId) ?? null;
  } catch {
    return null;
  }
}

export function engineBuildStair(
  engine: GameEngine,
  roomId: string,
): ActionResult | null {
  try {
    return engineContract(engine).buildStairDown?.(roomId) ?? null;
  } catch {
    return null;
  }
}

/** Read/collect a plot drop via manipulate kind 'drop'. */
export function engineReadDrop(
  engine: GameEngine,
  dropId: string,
  roomId?: string,
): ActionResult | null {
  try {
    return (
      engineContract(engine).manipulate?.({
        kind: 'drop',
        id: dropId,
        roomId,
        action: 'read-drop',
      }) ?? null
    );
  } catch {
    return null;
  }
}
