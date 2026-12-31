/**
 * Room graph queries over GameState: footprint cells, adjacency
 * (same-floor touch + stair edges), BFS depths/distances/paths,
 * depth-based editability, and small movement helpers. Extracted
 * mechanically from the createGameEngine closure during cleanup;
 * createRoomGraph binds the queries to a live state getter (the
 * engine reassigns state on reset/load, so queries must never
 * capture a stale snapshot). Lock refreshing and Core relocation
 * stay in engine.ts because they emit events/storylet flags.
 */
import { DEPTH_FLOOR_STRIDE } from './engineSetup';
import type { GameState, Intruder, Room } from './types';
import { ENTRANCE_ROOM_ID } from './types';

export function createRoomGraph(getState: () => GameState) {
  const roomById = (id: string) => getState().rooms.find((r) => r.id === id);
  const readyRooms = () => getState().rooms.filter((r) => r.status === 'ready');
  const aliveIntruders = () => getState().intruders.filter((i) => i.alive);
  const aliveMonsters = () => getState().monsters.filter((m) => m.alive);

  /** Footprint cells of a room (anchor-only for legacy/fixture rooms). */
  function roomCells(room: Room): { x: number; z: number }[] {
    return room.cells && room.cells.length > 0 ? room.cells : [{ x: room.x, z: room.z }];
  }

  /**
   * Graph adjacency: same-floor rooms whose footprints touch
   * (Manhattan-adjacent cells), plus stair edges — a boss room and
   * its landing share anchor coordinates on adjacent floors with
   * stairToFloor pointing at each other.
   */
  function roomsAdjacent(a: Room, b: Room): boolean {
    if (a.id === b.id) return false;
    if (a.floor !== b.floor) {
      return a.stairToFloor === b.floor && b.stairToFloor === a.floor && a.x === b.x && a.z === b.z;
    }
    for (const ca of roomCells(a)) {
      for (const cb of roomCells(b)) {
        if (Math.abs(ca.x - cb.x) + Math.abs(ca.z - cb.z) === 1) return true;
      }
    }
    return false;
  }

  /**
   * Adjacency cache: BFS/depth queries run many times per sim second
   * (lock refresh, pathing, hunt), and recomputing footprint adjacency
   * from scratch dominated engine CPU. The graph only changes when a
   * room is added, finishes excavating, or gains a stair, so cache it
   * keyed by a topology signature covering exactly those fields.
   * Behavior is identical; this is purely a speed fix.
   */
  let adjacencyCache: { signature: string; byRoomId: Map<string, Room[]> } | null = null;
  function adjacency(): Map<string, Room[]> {
    const signature = getState()
      .rooms.map(
        (r) =>
          `${r.id}:${r.status}:${r.floor}:${r.x},${r.z}:${r.cells?.length ?? 1}:${r.stairToFloor ?? ''}:${r.kind}`,
      )
      .join('|');
    if (adjacencyCache?.signature === signature) return adjacencyCache.byRoomId;
    const ready = readyRooms().filter((r) => r.kind !== 'tutorial');
    const byRoomId = new Map<string, Room[]>();
    // Keys cover every non-tutorial room (even excavating ones, whose
    // ready neighbours the uncached version would also return);
    // neighbour lists contain ready rooms only.
    for (const room of getState().rooms) {
      if (room.kind === 'tutorial') continue;
      byRoomId.set(
        room.id,
        ready.filter((r) => roomsAdjacent(room, r)),
      );
    }
    adjacencyCache = { signature, byRoomId };
    return byRoomId;
  }

  function adjacentReadyRooms(room: Room): Room[] {
    // The tutorial alcove is off the adventurer graph entirely: nobody
    // paths into, out of, or through it.
    if (room.kind === 'tutorial') return [];
    return adjacency().get(room.id) ?? [];
  }

  /**
   * Depth of every ready room: BFS graph distance from the entrance
   * (stair edges count 1) + floor * DEPTH_FLOOR_STRIDE, so lower
   * floors are always deeper than upper ones. Unreachable rooms
   * (tutorial) are absent from the map.
   */
  function roomDepths(): Map<string, number> {
    const distances = graphDistances(ENTRANCE_ROOM_ID);
    const depths = new Map<string, number>();
    for (const room of getState().rooms) {
      const dist = distances.get(room.id);
      if (dist !== undefined) depths.set(room.id, dist + room.floor * DEPTH_FLOOR_STRIDE);
    }
    return depths;
  }

  function roomDepth(room: Room): number {
    return roomDepths().get(room.id) ?? -1;
  }

  /**
   * Intruders who lock editing: hostile parties, the inspector,
   * enforcement, guests, and the nemesis. Harmless visitors
   * (tourists/pilgrims, isVisitor) never lock rooms — they are
   * guests of the legal dungeon, and counting them sealed the whole
   * dungeon during tours (Joseph's VR playtest). Village NPCs are
   * scene dressing, never intruders, so they cannot lock either.
   */
  const lockIntruders = () => aliveIntruders().filter((i) => !i.isVisitor);

  /**
   * Deepest adventurer currently inside, by room depth. Inspector
   * and enforcement count as adventurers for edit-locking: while
   * Maud Vellum or Brandt's team stand in your halls, you may only
   * reshape what lies deeper than them. Visitors do not count.
   * Null when nobody hostile is inside.
   */
  function deepestAdventurer(
    precomputedDepths?: Map<string, number>,
  ): { intruder: Intruder; depth: number } | null {
    const depths = precomputedDepths ?? roomDepths();
    let best: { intruder: Intruder; depth: number } | null = null;
    for (const intruder of lockIntruders()) {
      const depth = depths.get(intruder.roomId) ?? 0;
      if (!best || depth > best.depth) best = { intruder, depth };
    }
    return best;
  }

  /**
   * Depth-based editability (the authority behind Room.locked):
   * editable iff nobody is in the room and its depth exceeds every
   * adventurer inside. Entrance/tutorial never; excavating not yet.
   */
  function roomEditableInternal(
    room: Room,
    precomputed?: {
      depths: Map<string, number>;
      deepest: { intruder: Intruder; depth: number } | null;
    },
  ): { editable: boolean; reason: string; depth: number } {
    const depth = precomputed ? (precomputed.depths.get(room.id) ?? -1) : roomDepth(room);
    if (room.kind === 'entrance') {
      return {
        editable: false,
        depth,
        reason: 'The entrance can never be reshaped — every intruder comes through it.',
      };
    }
    if (room.kind === 'tutorial') {
      return {
        editable: false,
        depth,
        reason: 'The practice alcove is for learning, not building. Practice its stations instead.',
      };
    }
    if (room.status === 'excavating') {
      return {
        editable: false,
        depth,
        reason: `${room.name} is still being excavated (${Math.ceil(room.buildRemaining)}s left).`,
      };
    }
    const occupants = lockIntruders().filter((i) => i.roomId === room.id);
    if (occupants.length > 0) {
      return {
        editable: false,
        depth,
        reason: `${room.name} is locked: occupied by ${occupants.map((i) => i.name).join(', ')} — adventurers are standing in it.`,
      };
    }
    const deepest = precomputed ? precomputed.deepest : deepestAdventurer();
    if (deepest && depth <= deepest.depth) {
      return {
        editable: false,
        depth,
        reason:
          `${room.name} is locked: adventurers are between you and the entrance ` +
          `(${deepest.intruder.name} is at depth ${deepest.depth % DEPTH_FLOOR_STRIDE}` +
          `${deepest.intruder.floor > 0 ? ` on floor ${deepest.intruder.floor + 1}` : ''}). ` +
          'Only rooms deeper than every adventurer can be reshaped.',
      };
    }
    return {
      editable: true,
      depth,
      reason: deepest
        ? `${room.name} is deeper than every adventurer inside; it can be reshaped.`
        : `${room.name} is editable; no adventurers are inside.`,
    };
  }

  /** BFS graph distances from a room over ready, non-tutorial rooms. */
  function graphDistances(fromId: string): Map<string, number> {
    const dist = new Map<string, number>([[fromId, 0]]);
    const queue = [fromId];
    while (queue.length > 0) {
      const current = roomById(queue.shift()!);
      if (!current) continue;
      for (const next of adjacentReadyRooms(current)) {
        if (dist.has(next.id)) continue;
        dist.set(next.id, (dist.get(current.id) ?? 0) + 1);
        queue.push(next.id);
      }
    }
    return dist;
  }

  /** BFS over ready rooms; returns room ids to walk through, destination last. */
  function bfsPath(fromId: string, toId: string): string[] {
    if (fromId === toId) return [];
    const prev = new Map<string, string | null>([[fromId, null]]);
    const queue = [fromId];
    while (queue.length > 0) {
      const currentId = queue.shift()!;
      const current = roomById(currentId);
      if (!current) continue;
      for (const next of adjacentReadyRooms(current)) {
        if (prev.has(next.id)) continue;
        prev.set(next.id, currentId);
        if (next.id === toId) {
          const path: string[] = [];
          let cursor: string | null = toId;
          while (cursor && cursor !== fromId) {
            path.unshift(cursor);
            cursor = prev.get(cursor) ?? null;
          }
          return path;
        }
        queue.push(next.id);
      }
    }
    return [];
  }

  function roomAtPos(pos: { x: number; z: number }, floor = 0): Room | undefined {
    return readyRooms().find(
      (r) =>
        r.kind !== 'tutorial' &&
        r.floor === floor &&
        roomCells(r).some((c) => Math.abs(pos.x - c.x) < 0.5 && Math.abs(pos.z - c.z) < 0.5),
    );
  }

  /** Small deterministic per-entity offset so creatures don't stack exactly. */
  function offsetFor(id: string): { x: number; z: number } {
    let h = 2166136261;
    for (let i = 0; i < id.length; i++) {
      h ^= id.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    const a = ((h >>> 0) % 5) - 2;
    const b = ((h >>> 8) % 5) - 2;
    return { x: a * 0.09, z: b * 0.09 };
  }

  function headingToward(from: { x: number; z: number }, to: { x: number; z: number }): number {
    // Yaw convention: 0 faces -z; rotation.y = heading for -z-forward models.
    return Math.atan2(-(to.x - from.x), -(to.z - from.z));
  }

  /** Move an entity toward a target; returns true when it arrives. */
  function moveToward(
    entity: { pos: { x: number; z: number }; heading: number },
    target: { x: number; z: number },
    step: number,
  ): boolean {
    const dx = target.x - entity.pos.x;
    const dz = target.z - entity.pos.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 1e-9) return true;
    entity.heading = headingToward(entity.pos, target);
    if (dist <= step) {
      entity.pos = { x: target.x, z: target.z };
      return true;
    }
    entity.pos = {
      x: entity.pos.x + (dx / dist) * step,
      z: entity.pos.z + (dz / dist) * step,
    };
    return false;
  }

  /* ------------------------- life and death ------------------------- */

  /**
   * 30% seeded chance: the dead adventurer drops a plot fragment in
   * the room where they fell, party name/threat/strength attached.
   * Fragments are progression-aware and do not repeat until the
   * eligible pool is exhausted (see plotDrops.ts).
   */
  return {
    roomById,
    readyRooms,
    aliveIntruders,
    aliveMonsters,
    roomCells,
    roomsAdjacent,
    adjacency,
    adjacentReadyRooms,
    roomDepths,
    roomDepth,
    deepestAdventurer,
    roomEditableInternal,
    graphDistances,
    bfsPath,
    roomAtPos,
    offsetFor,
    headingToward,
    moveToward,
  };
}
