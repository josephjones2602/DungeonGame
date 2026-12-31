/**
 * Scene-side helpers over the engine contract: floors, room shapes,
 * plot drops, boss gate, and the dig/boss/stair engine calls.
 *
 * This module used to mirror the engine types defensively (optional
 * fields, unknown-shape repair) from when engine and scene landed in
 * parallel. src/game/types.ts now guarantees those fields, so these
 * are thin typed accessors plus the scene's real logic (floor
 * normalisation, footprint de-duplication, lock labels, candidate
 * floor filtering). Untrusted inputs (saves, share links, P2P) are
 * validated at their own boundaries, not here. Pure module (no
 * Three, no DOM) so tests can pin the helpers.
 */
import type {
  ActionResult,
  BossGate,
  DigHint,
  DroppedItem,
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

/* ------------------------------------------------------------------ */
/* Rooms: floor + footprint                                            */
/* ------------------------------------------------------------------ */

/** A room's floor index (0 = top floor, deeper floors count up). */
export function roomFloor(room: Room): number {
  return Math.round(room.floor);
}

/**
 * The topmost floor present. The entrance always sits on it, so the
 * scene renders that floor at y=0 and deeper floors below.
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
 * A room's footprint cells (absolute grid coords), de-duplicated and
 * rounded. Falls back to the single anchor cell for an empty list.
 */
export function roomCells(room: Room): CellRef[] {
  return dedupeCells(room.cells, room);
}

function dedupeCells(cells: readonly CellRef[] | undefined, anchor: CellRef): CellRef[] {
  const seen = new Set<string>();
  const out: CellRef[] = [];
  for (const cell of cells ?? []) {
    const x = Math.round(cell.x);
    const z = Math.round(cell.z);
    const key = `${x},${z}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ x, z });
  }
  return out.length > 0 ? out : [{ x: anchor.x, z: anchor.z }];
}

export function cellKey(x: number, z: number, floor?: number): string {
  return floor === undefined ? `${x},${z}` : `${floor}:${x},${z}`;
}

/** Permanent edit-locks (entrance/tutorial) vs derived adventurer locks. */
export function isPermanentLock(room: Room): boolean {
  return room.kind === 'entrance' || room.kind === 'tutorial';
}

/** Live lock label: derived locks clear when adventurers move on. */
export function lockLabelFor(room: Room): string {
  if (room.kind === 'entrance') return 'entrance — not editable';
  if (room.kind === 'tutorial') return 'practice alcove';
  return '🔒 adventurers near';
}

/** Floor a creature stands on. */
export function creatureFloor(creature: { floor: number }): number {
  return Math.round(creature.floor);
}

/* ------------------------------------------------------------------ */
/* State: drops, level, floors, boss gate                              */
/* ------------------------------------------------------------------ */

/** A plot drop still lying in the dungeon (see DroppedItem). */
export type DroppedItemLike = DroppedItem;

/** Plot drops still lying in the dungeon (collected ones disappear). */
export function droppedItemsOf(state: GameState): DroppedItem[] {
  return state.droppedItems.filter((d) => !d.collected);
}

/** Dungeon level: 1 + floor(mana spent / 200). */
export function dungeonLevelOf(state: GameState): number {
  return Math.max(1, Math.round(state.dungeonLevel));
}

export function bossGateOf(state: GameState): BossGate {
  return state.bossGate;
}

/** Collected plot lore count, for the tool/status labels. */
export function loreCountOf(state: GameState): number {
  return state.loreCollection.length;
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
  // floorsUnlocked is the highest floor INDEX available (0 = first only).
  deepest = Math.max(deepest, base + Math.max(0, Math.round(state.floorsUnlocked)));
  const gate = state.bossGate;
  // The next floor is focusable once its stair exists (a room there).
  if (state.rooms.some((r) => roomFloor(r) === gate.nextFloor)) {
    deepest = Math.max(deepest, Math.round(gate.nextFloor));
  }
  return deepest;
}

/* ------------------------------------------------------------------ */
/* Engine calls                                                        */
/* ------------------------------------------------------------------ */

export type BuildOpts = { floor?: number; reroll?: number };
export type BuildCheck = ReturnType<GameEngine['canBuildAt']>;
export type FootprintLike = ReturnType<GameEngine['footprintFor']>;

export function engineCanBuild(
  engine: GameEngine,
  optionId: string,
  x: number,
  z: number,
  opts: BuildOpts,
): BuildCheck {
  return engine.canBuildAt(optionId, x, z, opts);
}

export function engineBuild(
  engine: GameEngine,
  optionId: string,
  x: number,
  z: number,
  opts: BuildOpts,
): ReturnType<GameEngine['buildAt']> {
  return engine.buildAt(optionId, x, z, opts);
}

/**
 * Exact ghost footprint. footprintFor throws on an unknown build
 * option, so fall back to the footprint riding on canBuildAt, else
 * the single anchor cell.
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
    const raw = engine.footprintFor(optionId, x, z, opts);
    return { ...raw, cells: dedupeCells(raw.cells, { x, z }) };
  } catch {
    return {
      cells: dedupeCells(check?.footprint, { x, z }),
      shapeId: check?.shapeId ?? '',
      manaCost: check?.manaCost ?? 0,
      dpCost: check?.dpCost ?? 0,
    };
  }
}

/** Dig candidate cells on one floor (exact floor match only). */
export function engineCandidates(
  engine: GameEngine,
  floor: number,
): Array<{ x: number; z: number; floor: number; hint: DigHint }> {
  return engine
    .candidateCells(floor)
    .filter((candidate) => Math.round(candidate.floor) === floor)
    .map((candidate) => ({
      x: Math.round(candidate.x),
      z: Math.round(candidate.z),
      floor,
      hint: candidate.hint,
    }));
}

/** Live editability (derived lock); roomEditable is the authority. */
export function engineRoomEditable(
  engine: GameEngine,
  roomId: string,
): ReturnType<GameEngine['roomEditable']> {
  return engine.roomEditable(roomId);
}

export function engineDesignateBoss(engine: GameEngine, roomId: string): ActionResult {
  return engine.designateBossRoom(roomId);
}

export function engineBuildStair(engine: GameEngine, roomId: string): ActionResult {
  return engine.buildStairDown(roomId);
}

/** Read/collect a plot drop via manipulate kind 'drop'. */
export function engineReadDrop(engine: GameEngine, dropId: string, roomId?: string): ActionResult {
  return engine.manipulate({ kind: 'drop', id: dropId, roomId, action: 'read-drop' });
}
