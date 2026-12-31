/**
 * Wall dig targets: every solid wall segment is itself clickable.
 *
 * Root cause (Joseph's VR playtest): room click plates are thin floor
 * slabs and ghost footprints sit low behind the wall, so a VR ray
 * pointed at the upper half of a wall — the natural thing to point
 * at — hit nothing, while desktop overview clicks landed on ghosts
 * from above. VR and web therefore behaved differently.
 *
 * This pure module maps each exterior wall segment to the dig
 * candidate beyond it (or explains why there is none), so controls
 * can hang a full-height invisible proxy on the wall itself. Point
 * at wall + trigger digs exactly the ghost previewed beyond it, on
 * both VR and desktop (shared code path).
 */
import type { Room } from '../game/types.js';
import { roomCells, roomFloor } from './contract.js';
import { CELL_SIZE, WALL_HEIGHT } from './scale.js';

export interface WallTarget {
  /** Stable key: floor:cellX,cellZ:dirX,dirZ */
  key: string;
  roomId: string;
  roomName: string;
  floor: number;
  /** Room cell the wall belongs to. */
  cellX: number;
  cellZ: number;
  /** Outward direction through the wall. */
  dirX: number;
  dirZ: number;
  /** Candidate cell beyond the wall (dig target anchor). */
  targetX: number;
  targetZ: number;
  kind: 'dig' | 'blocked';
  /** Why this wall cannot be dug through (kind === 'blocked'). */
  reason?: string;
  /** World centre of the wall segment (y = floor plane + half height). */
  world: { x: number; y: number; z: number };
  /** Proxy box dimensions covering the full wall segment. */
  size: { w: number; h: number; d: number };
}

const DIRS: ReadonlyArray<readonly [number, number]> = [
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0],
];

/** Build bounds mirror engineSetup BUILD_BOUNDS (candidate cutoff). */
const BUILD_BOUNDS = 12;

/**
 * Compute wall targets for one focus floor. `candidates` are the
 * engine's dig candidate cells on that floor; a wall facing one is a
 * dig target, a wall facing empty rock with no candidate explains
 * itself, and door walls (another room beyond) are skipped — the
 * opening already leads somewhere and the floor plate covers it.
 */
export function computeWallTargets(
  rooms: readonly Room[],
  candidates: ReadonlyArray<{ x: number; z: number; floor: number }>,
  floor: number,
  floorY: number,
): WallTarget[] {
  const candidateSet = new Set(
    candidates.filter((c) => c.floor === floor).map((c) => `${c.x},${c.z}`),
  );
  const occupied = new Map<string, Room>();
  for (const room of rooms) {
    if (roomFloor(room) !== floor) continue;
    for (const cell of roomCells(room)) occupied.set(`${cell.x},${cell.z}`, room);
  }
  const out: WallTarget[] = [];
  for (const room of rooms) {
    if (roomFloor(room) !== floor) continue;
    for (const cell of roomCells(room)) {
      for (const [dirX, dirZ] of DIRS) {
        const targetX = cell.x + dirX;
        const targetZ = cell.z + dirZ;
        const beyond = occupied.get(`${targetX},${targetZ}`);
        if (beyond) continue; // same room (open) or door wall
        const isCandidate = candidateSet.has(`${targetX},${targetZ}`);
        let kind: WallTarget['kind'] = 'dig';
        let reason: string | undefined;
        if (!isCandidate) {
          kind = 'blocked';
          if (room.kind === 'tutorial') {
            reason =
              'The practice alcove walls are solid — dig from a glowing ghost in the dungeon.';
          } else if (room.status === 'excavating') {
            reason = `${room.name} is still being excavated — its walls open for digging when it is ready.`;
          } else if (Math.abs(targetX) > BUILD_BOUNDS || Math.abs(targetZ) > BUILD_BOUNDS) {
            reason = 'Bedrock. The dungeon can grow no further this way.';
          } else {
            reason = 'Solid rock — no dig site beyond this wall. Try a glowing ghost.';
          }
        }
        out.push({
          key: `${floor}:${cell.x},${cell.z}:${dirX},${dirZ}`,
          roomId: room.id,
          roomName: room.name,
          floor,
          cellX: cell.x,
          cellZ: cell.z,
          dirX,
          dirZ,
          targetX,
          targetZ,
          kind,
          reason,
          world: {
            x: (cell.x + dirX * 0.5) * CELL_SIZE,
            y: floorY + WALL_HEIGHT / 2,
            z: (cell.z + dirZ * 0.5) * CELL_SIZE,
          },
          size:
            dirX !== 0
              ? { w: 0.7, h: WALL_HEIGHT, d: CELL_SIZE }
              : { w: CELL_SIZE, h: WALL_HEIGHT, d: 0.7 },
        });
      }
    }
  }
  return out;
}

/** Ghost map key for the candidate beyond a wall target. */
export function wallGhostKey(target: WallTarget): string {
  return `${target.floor}:${target.targetX},${target.targetZ}`;
}
