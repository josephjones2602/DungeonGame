/**
 * Landing surfaces for arc teleport, built from live game state:
 * every ready room footprint cell (all floors, boss room included),
 * the entrance stair ramp, and the surface village plateau minus
 * building footprints. Ghost/dig cells, excavating rooms, roofs and
 * the void are never surfaces. Pure over GameState so tests can pin
 * the geometry.
 */
import type { GameState } from '../game/types.js';
import type { TeleportSurface } from './arcTeleport.js';
import { baseFloorOf, floorYOffset, roomCells, roomFloor } from './contract.js';
import { VILLAGE_BOUNDS, VILLAGE_PLOTS, VILLAGE_Y } from './modes.js';
import { CELL_SIZE } from './scale.js';

/** Building footprint half-extents (metres) excluded from the plateau. */
const BUILDING_HALF: Record<string, number> = {
  campfire: 1.6,
  tents: 2.6,
  inn: 3.2,
  guild_hall: 3.2,
  market: 2.8,
  shrine: 2.4,
  notice_board: 1.0,
  watchtower: 2.0,
};

export function teleportSurfaces(state: GameState): TeleportSurface[] {
  const baseFloor = baseFloorOf(state.rooms);
  const surfaces: TeleportSurface[] = [];
  const bossRoomId = state.bossGate?.bossRoomId ?? null;

  for (const room of state.rooms) {
    if (room.status !== 'ready') continue; // excavating earth is not a floor
    const floor = roomFloor(room);
    const y = floorYOffset(floor, baseFloor);
    const kind =
      room.id === bossRoomId || room.isBossRoom === true
        ? 'boss'
        : room.stairToFloor !== undefined || room.kind === 'stairwell'
          ? 'stair'
          : 'room';
    for (const cell of roomCells(room)) {
      surfaces.push({
        kind,
        roomId: room.id,
        floor,
        y,
        minX: cell.x * CELL_SIZE - CELL_SIZE / 2,
        maxX: cell.x * CELL_SIZE + CELL_SIZE / 2,
        minZ: cell.z * CELL_SIZE - CELL_SIZE / 2,
        maxZ: cell.z * CELL_SIZE + CELL_SIZE / 2,
        label: floor > baseFloor ? `${room.name} · floor ${floor + 1}` : room.name,
      });
    }
  }

  // Entrance stair ramp: three steps from the arch up to the plateau.
  // Modelled as three flat treads so the analytic arc can land on it.
  const entrance = state.rooms.find((room) => room.kind === 'entrance');
  if (entrance) {
    const ex = entrance.x * CELL_SIZE;
    const ez = entrance.z * CELL_SIZE;
    for (let i = 0; i < 3; i++) {
      surfaces.push({
        kind: 'stair',
        roomId: entrance.id,
        floor: roomFloor(entrance),
        y: (VILLAGE_Y / 3) * (i + 1),
        minX: ex - 1.6,
        maxX: ex + 1.6,
        minZ: ez - 2.7 - (i + 1) * 1.5,
        maxZ: ez - 2.7 - i * 1.5,
        label: 'Entrance stairs',
      });
    }
  }

  // Village plateau, split around built buildings so the arc cannot
  // land inside the inn. Simple approach: one plateau surface plus
  // exclusion handled by ordering — building rects are NOT surfaces,
  // and the plateau is emitted as strips between building rows.
  const built = new Set(state.village?.buildings ?? []);
  const blockers = VILLAGE_PLOTS.filter((plot) => built.has(plot.buildingId)).map((plot) => {
    const half = BUILDING_HALF[plot.buildingId] ?? 2.4;
    return {
      minX: plot.x - half,
      maxX: plot.x + half,
      minZ: plot.z - half,
      maxZ: plot.z + half,
    };
  });
  // Emit plateau as a grid of 2m tiles, skipping blocked tiles. The
  // arc crossing test is cheap and tiles keep validity honest.
  for (let x = VILLAGE_BOUNDS.minX; x < VILLAGE_BOUNDS.maxX; x += 2) {
    for (let z = VILLAGE_BOUNDS.minZ; z < VILLAGE_BOUNDS.maxZ; z += 2) {
      const tile = { minX: x, maxX: x + 2, minZ: z, maxZ: z + 2 };
      const blocked = blockers.some(
        (b) => tile.minX < b.maxX && tile.maxX > b.minX && tile.minZ < b.maxZ && tile.maxZ > b.minZ,
      );
      if (blocked) continue;
      surfaces.push({
        kind: 'village',
        floor: baseFloor,
        y: VILLAGE_Y,
        ...tile,
        label: state.village?.name ? `${state.village.name} (village)` : 'Village',
      });
    }
  }

  // Boss/stair surfaces first so shared planes resolve to them.
  const rank = (surface: TeleportSurface): number =>
    surface.kind === 'boss' ? 0 : surface.kind === 'stair' ? 1 : surface.kind === 'room' ? 2 : 3;
  return surfaces.sort((a, b) => rank(a) - rank(b));
}
