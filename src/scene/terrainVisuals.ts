/**
 * Terrain cell visuals: animated irregular voxel clusters for fire,
 * water, ice, lava, oil, spores, steam, and rubble. Render-capped
 * (highest intensity first); animation is cheap scale/rotation pulsing
 * of a few cubes per cell, calmed by reduced flashing.
 */
import { AdditiveBlending, Group, type Mesh, MeshBasicMaterial } from '@iwsdk/core';
import type { TerrainCell, TerrainKind } from '../game/terrain.js';
import { FLOOR_DROP } from './contract.js';
import { TERRAIN_RENDER_CAP, TERRAIN_SPECS, voxelJitter } from './modes.js';
import { CELL_SIZE } from './scale.js';
import { colorMaterial, disposeObject, hashString, voxelBox, voxelCone } from './voxel.js';

interface Cluster {
  group: Group;
  kind: TerrainKind;
  phase: number;
  intensity: number;
  animated: Mesh[];
}

export class TerrainVisuals {
  readonly group = new Group();
  private signature = '';
  private clusters: Cluster[] = [];

  sync(cells: TerrainCell[]): void {
    const visible = cells
      .filter((c) => c.kind !== 'none')
      .sort((a, b) => b.intensity - a.intensity)
      .slice(0, TERRAIN_RENDER_CAP);
    const signature = visible
      .map((c) => `${c.x},${c.z},${c.floor}:${c.kind}${c.intensity}`)
      .join(';');
    if (signature === this.signature) return;
    this.signature = signature;
    disposeObject(this.group);
    this.group.clear();
    this.clusters = [];
    for (const cell of visible) {
      const cluster = this.buildCluster(cell);
      this.group.add(cluster.group);
      this.clusters.push(cluster);
    }
  }

  private buildCluster(cell: TerrainCell): Cluster {
    const spec = cell.kind === 'none' ? TERRAIN_SPECS.rubble : TERRAIN_SPECS[cell.kind];
    const g = new Group();
    g.position.set(cell.x * CELL_SIZE, -cell.floor * FLOOR_DROP, cell.z * CELL_SIZE);
    const animated: Mesh[] = [];
    const glow = cell.kind === 'fire' || cell.kind === 'lava' || cell.kind === 'spores';
    const baseMat = colorMaterial(spec.color, { basic: glow });
    const accentMat = colorMaterial(spec.glow, { basic: true });
    // Irregular patch of flat-ish cubes covering most of the cell.
    const tiles = spec.cubes + cell.intensity * 2;
    for (let i = 0; i < tiles; i++) {
      const j = voxelJitter(hashString(`terrain:${cell.x},${cell.z},${cell.floor}:${i}`));
      const x = j.dx * 4.4;
      const z = j.dz * 4.4;
      const tile = voxelBox(
        i % 3 === 0 ? accentMat : baseMat,
        1.5 * j.scale + cell.intensity * 0.22,
        0.34 * (0.7 + j.scale * 0.5),
        1.5 * j.scale,
        x,
        0.16,
        z,
        j.ry,
      );
      tile.rotation.z = j.tilt * 0.6;
      g.add(tile);
      if (spec.motion !== 'still' && i < 4) animated.push(tile);
    }
    // Rising tongues / shards / bubbles by kind.
    const risers = spec.motion !== 'still' ? 2 + cell.intensity : 2;
    for (let i = 0; i < risers; i++) {
      const j = voxelJitter(hashString(`riser:${cell.x},${cell.z}:${i}`));
      const x = j.dx * 3.4;
      const z = j.dz * 3.4;
      let mesh: Mesh;
      if (cell.kind === 'fire' || cell.kind === 'lava' || cell.kind === 'steam') {
        const mat =
          cell.kind === 'steam'
            ? new MeshBasicMaterial({
                color: spec.glow,
                transparent: true,
                opacity: 0.4,
                depthWrite: false,
              })
            : accentMat;
        if (mat instanceof MeshBasicMaterial && cell.kind === 'steam') {
          mat.userData.owned = true;
        }
        mesh = voxelCone(mat, 0.42 * j.scale, 1.15 * j.scale, x, 0.62, z);
      } else if (cell.kind === 'ice') {
        mesh = voxelCone(accentMat, 0.34, 1.3 * j.scale, x, 0.6, z);
        mesh.rotation.z = j.tilt * 1.6;
      } else if (cell.kind === 'spores') {
        mesh = voxelBox(accentMat, 0.2, 0.2, 0.2, x, 0.55 + j.scale * 0.3, z, j.ry);
      } else if (cell.kind === 'water' || cell.kind === 'oil') {
        mesh = voxelBox(
          new MeshBasicMaterial({
            color: spec.glow,
            transparent: true,
            opacity: 0.55,
            blending: AdditiveBlending,
            depthWrite: false,
          }),
          0.9 * j.scale,
          0.08,
          0.5,
          x,
          0.3,
          z,
          j.ry,
        );
        (mesh.material as MeshBasicMaterial).userData.owned = true;
      } else {
        mesh = voxelBox(baseMat, 0.7 * j.scale, 0.55, 0.7, x, 0.3, z, j.ry);
        mesh.rotation.z = j.tilt;
      }
      g.add(mesh);
      if (spec.motion !== 'still') animated.push(mesh);
    }
    return {
      group: g,
      kind: cell.kind,
      phase: (hashString(`phase:${cell.x},${cell.z}`) % 100) / 16,
      intensity: cell.intensity,
      animated,
    };
  }

  update(time: number, reducedFlashing: boolean): void {
    const damp = reducedFlashing ? 0.3 : 1;
    for (const cluster of this.clusters) {
      const spec = cluster.kind === 'none' ? undefined : TERRAIN_SPECS[cluster.kind];
      if (!spec || spec.motion === 'still') continue;
      cluster.animated.forEach((mesh, i) => {
        const wave = Math.sin(time * (2.1 + cluster.intensity * 0.5) + cluster.phase + i * 1.3);
        mesh.scale.y = 1 + wave * 0.22 * damp;
        if (cluster.kind === 'steam' || cluster.kind === 'spores') {
          mesh.position.y += Math.sin(time * 1.4 + i) * 0.0016 * damp;
        }
        if (cluster.kind === 'fire' || cluster.kind === 'lava') {
          mesh.rotation.y = time * 0.8 * damp + i;
        }
      });
    }
  }

  dispose(): void {
    disposeObject(this.group);
  }
}
