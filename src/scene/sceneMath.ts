/**
 * Pure scene math extracted from dungeonScene.ts: resonance band
 * intensity/colours for diegetic feedback, per-creature lateral
 * offset, entrance-stair ground height, shortest-arc angle lerp.
 * No Three/DOM; unit-testable in isolation.
 */
import type { ResonanceState, ResonanceVectorState } from '../game/types.js';
import { CELL_SIZE, ROOM_SCALE } from './scale.js';
import { hashString } from './voxel.js';

/** Band -> 0..1 diegetic intensity (latent 0 … obsessed 1). */
export function bandFactor(v: ResonanceVectorState | undefined): number {
  if (!v) return 0;
  switch ((v.band ?? '').toLowerCase()) {
    case 'obsessed':
      return 1;
    case 'resonant':
      return 0.75;
    case 'attuned':
      return 0.5;
    case 'noticed':
      return 0.25;
    case 'latent':
      return 0;
    default: {
      const n = v.value > 1 ? v.value / 100 : v.value;
      return Math.min(1, Math.max(0, n));
    }
  }
}
export function vectorFactor(r: ResonanceState, aliases: string[]): number {
  let best = 0;
  for (const id of aliases) best = Math.max(best, bandFactor(r.vectors[id]));
  if (best === 0) {
    // Fallback: substring match so engine id wording can evolve.
    for (const id of Object.keys(r.vectors)) {
      if (aliases.some((a) => id.includes(a) || a.includes(id)))
        best = Math.max(best, bandFactor(r.vectors[id]));
    }
  }
  return best;
}
const VECTOR_COLORS: Array<[string, string]> = [
  ['ceiling', '#7fe7ff'],
  ['fungal', '#59ffc0'],
  ['mushroom', '#59ffc0'],
  ['spore', '#59ffc0'],
  ['rock', '#c9b896'],
  ['threshold', '#ffd94d'],
  ['entrance', '#ffd94d'],
  ['jump', '#ff9a3d'],
  ['bounc', '#ff9a3d'],
  ['kinetic', '#ff9a3d'],
  ['torch', '#ffb347'],
  ['flame', '#ffb347'],
  ['crouch', '#9aa3b2'],
  ['linger', '#c44dff'],
  ['dialogue', '#ff7ad9'],
  ['interrupt', '#ff5566'],
  ['spare', '#57d977'],
  ['slaughter', '#a63d40'],
  ['gold', '#ffd94d'],
  ['book', '#4dd2ff'],
  ['bone', '#e8e0cc'],
  ['water', '#2fd8c8'],
  ['core', '#7fe7ff'],
];
export function vectorColor(id: string): string {
  for (const [key, color] of VECTOR_COLORS) if (id.includes(key)) return color;
  return '#c44dff';
}

/**
 * Tiny deterministic per-creature offset (<= 0.53m at the new scale) so
 * creatures sharing a
 * position do not perfectly overlap, while intruders still visibly walk
 * their true pos from the entrance through the rooms.
 */
export function lateralOffset(key: string): readonly [number, number] {
  const h = hashString(key);
  const angle = ((h % 6283) / 1000) % (Math.PI * 2);
  const radius = (0.12 + (((h >> 8) % 100) / 100) * 0.23) * ROOM_SCALE;
  return [Math.cos(angle) * radius, Math.sin(angle) * radius];
}

/**
 * Ground height for creature feet. Flat 0 everywhere except the entrance
 * stair cut (entrance centre world z = -2 cells * CELL_SIZE; authored
 * local z un-scales by ROOM_SCALE), where intruders spawn above the
 * stairs and walk down into the dungeon.
 */
export function groundHeightAt(worldX: number, worldZ: number): number {
  if (Math.abs(worldX) > 1.25 * ROOM_SCALE) return 0;
  // Entrance centre z = -2 cells * 6m; authored local z un-scales by 1.5.
  const localZ = (worldZ + 2 * CELL_SIZE) / ROOM_SCALE;
  if (localZ > -1.7 || localZ < -5.6) return 0;
  return ROOM_SCALE * Math.min(1.76, Math.max(0, (-1.7 - localZ) * (0.22 / 0.42)));
}

/** Shortest-arc angle lerp factor application, allocation-free. */
export function lerpAngle(current: number, target: number, t: number): number {
  let diff = (target - current) % (Math.PI * 2);
  if (diff > Math.PI) diff -= Math.PI * 2;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return current + diff * t;
}
