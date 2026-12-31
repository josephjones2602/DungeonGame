/**
 * Experimental varied voxel dressing: seeded irregular cube clusters,
 * hanging growths, glowing veins, and wall sprouts layered over the
 * regular room shells so rooms/props read organic and varied — still
 * the voxel/pixel-art family, never flat-shaded low-poly. Authored
 * room coordinates (4m cells, group scaled 1.5x); dressing hugs
 * corners/walls/beams so doorways, centres, hit volumes, and threat
 * readability stay clear. Capped meshes per room, shared materials.
 */
import type { Group } from '@iwsdk/core';
import { type BiomeKey, biomeForRoomKind } from '../game/avatar.js';
import type { Room } from '../game/types.js';
import { floorPalette, voxelJitter } from './modes.js';
import { colorMaterial, hashString, mulberry32, voxelBox, voxelCone } from './voxel.js';

const BIOME_COLORS: Partial<Record<BiomeKey, { growth: string; vein: string; sprout: string }>> = {
  fungal: { growth: '#7a4da6', vein: '#c44dff', sprout: '#59ffc0' },
  ember: { growth: '#8a3b2b', vein: '#ff7a3d', sprout: '#ffd23d' },
  frost: { growth: '#5b7fa6', vein: '#bdf3ff', sprout: '#ffffff' },
  shadow: { growth: '#3a3350', vein: '#8a6bff', sprout: '#c9b8ff' },
  radiant: { growth: '#a8894d', vein: '#ffe9a8', sprout: '#ffffff' },
  arcane: { growth: '#4d5ba6', vein: '#7fe7ff', sprout: '#ff7ad9' },
  blood: { growth: '#6e2434', vein: '#ff4455', sprout: '#ffb3ba' },
  chaos: { growth: '#5b3a6e', vein: '#ff7ad9', sprout: '#7fe7ff' },
  verdant: { growth: '#3d6e3a', vein: '#8aff7a', sprout: '#d8ffb0' },
};

const MAX_DRESSING_PER_ROOM = 22;

/**
 * Add dressing to a room group. `cells` are footprint cells with
 * authored offsets already computed by the caller.
 */
export function addExperimentalDressing(
  room: Room,
  group: Group,
  cells: Array<{ ox: number; oz: number }>,
): void {
  if (room.kind === 'entrance') return; // surface stays pastoral
  const biome = biomeForRoomKind(room.kind);
  const colors = BIOME_COLORS[biome] ?? { growth: '#6b6f7a', vein: '#ffd76b', sprout: '#9aa3b2' };
  const palette = floorPalette(room.floor ?? 0);
  const growthMat = colorMaterial(colors.growth);
  const veinMat = colorMaterial(colors.vein, { basic: true });
  const sproutMat = colorMaterial(colors.sprout, { basic: true });
  const accentMat = colorMaterial(palette.accent);
  const rng = mulberry32(hashString(`dress:${room.id}:${room.kind}:${room.floor ?? 0}`));
  let added = 0;
  const add = (mesh: ReturnType<typeof voxelBox>): void => {
    if (added >= MAX_DRESSING_PER_ROOM) return;
    group.add(mesh);
    added++;
  };

  for (const cell of cells) {
    // Corner organic clusters: uneven stacked cubes, tilted.
    for (const [cx, cz] of [
      [-1.55, -1.55],
      [1.55, -1.55],
      [-1.55, 1.55],
      [1.55, 1.55],
    ] as const) {
      if (rng() < 0.45) continue;
      const stack = 2 + Math.floor(rng() * 3);
      let y = 0;
      for (let i = 0; i < stack; i++) {
        const j = voxelJitter(hashString(`${room.id}:${cell.ox},${cell.oz}:${cx},${cz}:${i}`));
        const s = (0.52 - i * 0.09) * j.scale;
        const cube = voxelBox(
          i === stack - 1 ? sproutMat : i % 2 ? accentMat : growthMat,
          s,
          s * (0.8 + j.scale * 0.4),
          s,
          cell.ox + cx + j.dx * 0.5,
          y + s / 2,
          cell.oz + cz + j.dz * 0.5,
          j.ry,
        );
        cube.rotation.z = j.tilt;
        cube.rotation.x = j.tilt * 0.6;
        add(cube);
        y += s * 0.82;
      }
    }
    // Hanging growths from the beams.
    for (let i = 0; i < 3; i++) {
      if (rng() < 0.4) continue;
      const j = voxelJitter(hashString(`hang:${room.id}:${cell.ox},${cell.oz}:${i}`));
      const x = cell.ox + j.dx * 3;
      const z = cell.oz + j.dz * 3;
      const len = 0.5 + rng() * 0.9;
      const strand = voxelBox(growthMat, 0.09, len, 0.09, x, 3.05 - len / 2, z, j.ry);
      strand.rotation.z = j.tilt;
      add(strand);
      const tip = voxelCone(sproutMat, 0.13 * j.scale, 0.3, x + j.tilt, 3.0 - len, z);
      tip.rotation.x = Math.PI; // point down
      add(tip);
    }
    // Glowing veins: thin bright strips crawling floor -> wall.
    for (let i = 0; i < 2; i++) {
      if (rng() < 0.35) continue;
      const j = voxelJitter(hashString(`vein:${room.id}:${cell.ox},${cell.oz}:${i}`));
      const horizontal = rng() < 0.5;
      const vein = voxelBox(
        veinMat,
        horizontal ? 1.7 * j.scale : 0.07,
        0.05,
        horizontal ? 0.07 : 1.7 * j.scale,
        cell.ox + j.dx * 2.2,
        0.045,
        cell.oz + j.dz * 2.2,
        j.ry * 0.7,
      );
      add(vein);
      const riser = voxelBox(
        veinMat,
        0.07,
        1.1 * j.scale,
        0.07,
        cell.ox + (horizontal ? 1.78 : j.dx * 2.2),
        0.55,
        cell.oz + (horizontal ? j.dz * 2.2 : 1.78),
        j.ry,
      );
      riser.rotation.z = j.tilt;
      add(riser);
    }
    // Wall sprouts: little bright cubes budding off the walls.
    for (let i = 0; i < 3; i++) {
      if (rng() < 0.5) continue;
      const j = voxelJitter(hashString(`sprout:${room.id}:${cell.ox},${cell.oz}:${i}`));
      const side = Math.floor(rng() * 4);
      const along = j.dx * 3;
      const x = cell.ox + (side === 2 ? -1.7 : side === 3 ? 1.7 : along);
      const z = cell.oz + (side === 0 ? -1.7 : side === 1 ? 1.7 : j.dz * 3);
      const bud = voxelBox(
        sproutMat,
        0.16 * j.scale,
        0.22 * j.scale,
        0.16 * j.scale,
        x,
        0.9 + rng() * 1.5,
        z,
        j.ry,
      );
      bud.rotation.z = j.tilt * 1.4;
      add(bud);
    }
  }
}
