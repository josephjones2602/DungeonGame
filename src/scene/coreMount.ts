/**
 * Core wall mount: the crystal attaches to the wall furthest from
 * the entrance.
 *
 * The engine already relocates the Core to the ready room with the
 * greatest graph depth from the entrance (relocateCore). But the
 * scene rendered it at a fixed north offset from that room's anchor
 * cell — floating near whichever wall happened to be north, even
 * when the entrance path arrived from the north. Joseph's direction:
 * attach it to whatever wall is furthest from the entrance.
 *
 * This pure module picks, inside the Core room, the exterior wall
 * segment whose cell has the greatest path distance from the
 * entrance (cell-level BFS over ready rooms, stair edges included),
 * tie-broken deterministically. The crystal mounts on that wall,
 * facing back into the room toward the entrance path.
 */
import type { Room } from '../game/types.js';
import { roomFloor } from './contract.js';
import { CELL_SIZE } from './scale.js';

export interface CoreMount {
  roomId: string;
  floor: number;
  /** Core-room cell the mount wall belongs to. */
  cellX: number;
  cellZ: number;
  /** Outward direction from cell centre to the mount wall. */
  dirX: number;
  dirZ: number;
  /** Facing into the room (toward the entrance path) = -dir. */
  facingX: number;
  facingZ: number;
  /** Yaw for a group whose local +Z faces into the room. */
  yaw: number;
  /** Cell path distance from the entrance (the winning score). */
  distance: number;
  /** World position of the mount base (floor plane at the wall face). */
  world: { x: number; y: number; z: number };
  /** World position of the crystal centre. */
  crystal: { x: number; y: number; z: number };
}

/** Crystal height above the floor plane, metres. */
export const CORE_CRYSTAL_HEIGHT = 2.2;
/** Crystal stands this far off the wall face, into the room. */
export const CORE_WALL_STANDOFF = 0.45;

const DIRS: ReadonlyArray<readonly [number, number]> = [
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0],
];

type RoomLike = Pick<
  Room,
  'id' | 'kind' | 'x' | 'z' | 'floor' | 'cells' | 'status' | 'stairToFloor'
>;

function cellsOf(room: RoomLike): Array<{ x: number; z: number }> {
  return room.cells && room.cells.length > 0 ? room.cells : [{ x: room.x, z: room.z }];
}

/**
 * Cell-level BFS distances from the entrance over ready, non-tutorial
 * rooms. Stair edges connect a boss room's anchor cell to the landing
 * anchor cell on the adjacent floor (same x,z), mirroring roomGraph.
 */
export function cellDistancesFromEntrance(rooms: readonly RoomLike[]): Map<string, number> {
  const owner = new Map<string, RoomLike>();
  for (const room of rooms) {
    if (room.status !== 'ready' || room.kind === 'tutorial') continue;
    for (const cell of cellsOf(room)) {
      owner.set(`${roomFloor(room as Room)}:${cell.x},${cell.z}`, room);
    }
  }
  const entrance = rooms.find((r) => r.kind === 'entrance');
  const dist = new Map<string, number>();
  if (!entrance) return dist;
  const queue: Array<{ floor: number; x: number; z: number }> = [];
  for (const cell of cellsOf(entrance)) {
    const key = `${roomFloor(entrance as Room)}:${cell.x},${cell.z}`;
    if (!dist.has(key)) {
      dist.set(key, 0);
      queue.push({ floor: roomFloor(entrance as Room), x: cell.x, z: cell.z });
    }
  }
  while (queue.length > 0) {
    const cur = queue.shift()!;
    const curDist = dist.get(`${cur.floor}:${cur.x},${cur.z}`) ?? 0;
    const visit = (floor: number, x: number, z: number) => {
      const key = `${floor}:${x},${z}`;
      if (dist.has(key) || !owner.has(key)) return;
      dist.set(key, curDist + 1);
      queue.push({ floor, x, z });
    };
    for (const [dx, dz] of DIRS) visit(cur.floor, cur.x + dx, cur.z + dz);
    // Stair edge: anchor cell of a room with stairToFloor connects to
    // the same x,z on that floor.
    const room = owner.get(`${cur.floor}:${cur.x},${cur.z}`);
    if (room && room.x === cur.x && room.z === cur.z && room.stairToFloor !== undefined) {
      visit(room.stairToFloor, cur.x, cur.z);
    }
  }
  return dist;
}

/**
 * Pick the Core mount wall inside `coreRoomId` (authoritative from
 * the engine; falls back to core_chamber kind, then deepest room).
 * `floorY` is the world Y of the core room's floor plane.
 */
export function computeCoreMount(
  rooms: readonly RoomLike[],
  coreRoomId: string | undefined | null,
  floorY: number,
): CoreMount | null {
  const distances = cellDistancesFromEntrance(rooms);
  let coreRoom =
    rooms.find((r) => r.id === coreRoomId) ?? rooms.find((r) => r.kind === 'core_chamber');
  if (!coreRoom) {
    // Deepest reachable ready room (deterministic tie: latest in list).
    let best = -1;
    for (const room of rooms) {
      if (room.status !== 'ready' || room.kind === 'entrance' || room.kind === 'tutorial') {
        continue;
      }
      const d = Math.max(
        -1,
        ...cellsOf(room).map(
          (c) => distances.get(`${roomFloor(room as Room)}:${c.x},${c.z}`) ?? -1,
        ),
      );
      if (d >= best) {
        best = d;
        coreRoom = room;
      }
    }
  }
  if (!coreRoom) return null;
  const floor = roomFloor(coreRoom as Room);
  const occupied = new Map<string, string>();
  for (const room of rooms) {
    if (roomFloor(room as Room) !== floor) continue;
    for (const cell of cellsOf(room)) occupied.set(`${cell.x},${cell.z}`, room.id);
  }
  let best: {
    cellX: number;
    cellZ: number;
    dirX: number;
    dirZ: number;
    score: number;
  } | null = null;
  for (const cell of cellsOf(coreRoom)) {
    const cellDist = distances.get(`${floor}:${cell.x},${cell.z}`) ?? 0;
    for (const [dirX, dirZ] of DIRS) {
      const beyondId = occupied.get(`${cell.x + dirX},${cell.z + dirZ}`);
      // Attach only to a solid exterior wall: empty rock beyond.
      // A door wall (another room) or same-room opening cannot hold it.
      if (beyondId !== undefined) continue;
      // Score: path distance to the cell, plus a half-step for the
      // wall itself, plus alignment away from the entrance path: the
      // gradient neighbour (distance-1) marks where intruders arrive
      // from, so the wall opposite it is furthest from the entrance.
      let gradientX = 0;
      let gradientZ = 0;
      for (const [gx, gz] of DIRS) {
        if (distances.get(`${floor}:${cell.x + gx},${cell.z + gz}`) === cellDist - 1) {
          gradientX = gx;
          gradientZ = gz;
          break;
        }
      }
      const alignment = -(dirX * gradientX + dirZ * gradientZ) * 0.25;
      const score = cellDist + 0.5 + alignment;
      if (
        !best ||
        score > best.score ||
        (score === best.score &&
          (cell.x < best.cellX ||
            (cell.x === best.cellX && cell.z < best.cellZ) ||
            (cell.x === best.cellX &&
              cell.z === best.cellZ &&
              DIRS.findIndex(([x, z]) => x === dirX && z === dirZ) <
                DIRS.findIndex(([x, z]) => x === best!.dirX && z === best!.dirZ))))
      ) {
        best = { cellX: cell.x, cellZ: cell.z, dirX, dirZ, score };
      }
    }
  }
  // Degenerate room ringed by doors: mount on the anchor's north wall.
  const pick = best ?? {
    cellX: coreRoom.x,
    cellZ: coreRoom.z,
    dirX: 0,
    dirZ: -1,
    score: distances.get(`${floor}:${coreRoom.x},${coreRoom.z}`) ?? 0,
  };
  const facingX = pick.dirX === 0 ? 0 : -pick.dirX;
  const facingZ = pick.dirZ === 0 ? 0 : -pick.dirZ;
  // Wall face sits ~2.73m from cell centre (authored 1.82 * 1.5).
  const wallDist = CELL_SIZE / 2 - 0.27;
  const world = {
    x: pick.cellX * CELL_SIZE + pick.dirX * wallDist,
    y: floorY,
    z: pick.cellZ * CELL_SIZE + pick.dirZ * wallDist,
  };
  return {
    roomId: coreRoom.id,
    floor,
    cellX: pick.cellX,
    cellZ: pick.cellZ,
    dirX: pick.dirX,
    dirZ: pick.dirZ,
    facingX,
    facingZ,
    yaw: Math.atan2(facingX, facingZ),
    distance: pick.score,
    world,
    crystal: {
      x: world.x + facingX * CORE_WALL_STANDOFF,
      y: floorY + CORE_CRYSTAL_HEIGHT,
      z: world.z + facingZ * CORE_WALL_STANDOFF,
    },
  };
}
