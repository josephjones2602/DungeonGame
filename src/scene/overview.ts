/**
 * Whole-dungeon overview (zoom-out cutaway): pure helpers.
 *
 * Marker assignment (who is an attacker, who defends, where the Core
 * and entrance are) and framing computation (where to put the elevated
 * camera so every floor fits) live here with no Three/DOM imports, so
 * tests/controls.test.ts can pin them. Rendering lives in
 * dungeonScene.ts (through-wall beacons); the camera move lives in
 * inWorldControls.ts (M key / VR B-Y / thumbstick click).
 */
import { FLOOR_DROP, floorYOffset, type CellRef } from './contract.js';
import { CELL_SIZE } from './scale.js';

export type MarkerKind =
  | 'attacker'
  | 'defender'
  | 'boss'
  | 'core'
  | 'entrance'
  | 'drop';

export interface MarkerStyle {
  kind: MarkerKind;
  /** Beacon / diamond colour (hex). */
  color: string;
  /** Short label for core/entrance/drop markers. */
  label: string;
  /** Beacon height in metres (through-wall beam). */
  beamHeight: number;
  /** Diamond size in metres. */
  size: number;
}

const MARKER_STYLES: Record<MarkerKind, MarkerStyle> = {
  // Attackers burn red/orange so they read through walls at a glance.
  attacker: { kind: 'attacker', color: '#ff3b1f', label: '⚔', beamHeight: 5.2, size: 0.55 },
  // Defenders answer in blue/green.
  defender: { kind: 'defender', color: '#2fd8c8', label: '🛡', beamHeight: 4.2, size: 0.45 },
  // The floor boss defends, but bigger and gold-green.
  boss: { kind: 'boss', color: '#ffd94d', label: '👑', beamHeight: 6.4, size: 0.8 },
  core: { kind: 'core', color: '#ffd94d', label: '◆ CORE', beamHeight: 8.5, size: 0.95 },
  entrance: { kind: 'entrance', color: '#7fe7ff', label: '☀ ENTRANCE', beamHeight: 7.5, size: 0.8 },
  drop: { kind: 'drop', color: '#c44dff', label: '✉', beamHeight: 3.4, size: 0.4 },
};

export function markerStyleFor(kind: MarkerKind): MarkerStyle {
  return MARKER_STYLES[kind];
}

/**
 * Which marker a creature gets in overview. Intruders (and rival
 * monsters) attack; the dungeon's own monsters defend; a floor boss is
 * its own louder kind. Threat only brightens an attacker, never
 * reclassifies it.
 */
export function markerKindForCreature(input: {
  side: 'intruder' | 'monster';
  faction?: string;
  isFloorBoss?: boolean;
  boss?: boolean;
}): MarkerKind {
  if (input.side === 'intruder') return 'attacker';
  if (input.faction === 'rival') return 'attacker';
  if (input.isFloorBoss) return 'boss';
  return 'defender';
}

/** Attacker beacon colour by threat: red, hotter orange at high threat. */
export function attackerColor(threatLevel: number | undefined): string {
  if (threatLevel === undefined || !Number.isFinite(threatLevel)) return '#ff3b1f';
  if (threatLevel >= 6) return '#ff7a1a';
  if (threatLevel >= 4) return '#ff5522';
  return '#ff3b1f';
}

/** Threat pips for party-leader labels: filled per threat, capped. */
export function threatPips(threatLevel: number | undefined): string {
  if (threatLevel === undefined || !Number.isFinite(threatLevel)) return '';
  const filled = Math.max(0, Math.min(8, Math.round(threatLevel)));
  return '◆'.repeat(filled) + '◇'.repeat(Math.max(0, 6 - filled));
}

export interface FramedCell extends CellRef {
  floor?: number;
}

export interface DungeonFrame {
  /** World centre of the whole dungeon (all floors). */
  center: { x: number; y: number; z: number };
  /** Elevated camera/rig position south of the dungeon, looking north. */
  eye: { x: number; y: number; z: number };
  /** Bounding radius in metres (horizontal + vertical extent). */
  radius: number;
  /** Distinct floors framed, topmost first. */
  floors: number[];
}

/**
 * Frame the entire dungeon (every footprint cell on every floor) from
 * an elevated cutaway eye point. Floors stack downward at FLOOR_DROP
 * per level, so the eye rises and pulls back as the dungeon grows
 * wider or deeper. FOV is the desktop 55 unless overridden.
 */
export function frameDungeon(
  cells: readonly FramedCell[],
  opts: { baseFloor?: number; fovDeg?: number; aspect?: number } = {},
): DungeonFrame {
  const baseFloor = opts.baseFloor ?? 0;
  const fovDeg = opts.fovDeg ?? 55;
  const aspect = Math.max(0.5, opts.aspect ?? 1.6);
  const list = cells.length > 0 ? cells : [{ x: 0, z: 0, floor: baseFloor }];

  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  const floorSet = new Set<number>();
  for (const cell of list) {
    const floor = cell.floor ?? baseFloor;
    floorSet.add(floor);
    const wx = cell.x * CELL_SIZE;
    const wz = cell.z * CELL_SIZE;
    const wy = floorYOffset(floor, baseFloor);
    minX = Math.min(minX, wx - CELL_SIZE / 2);
    maxX = Math.max(maxX, wx + CELL_SIZE / 2);
    minZ = Math.min(minZ, wz - CELL_SIZE / 2);
    maxZ = Math.max(maxZ, wz + CELL_SIZE / 2);
    minY = Math.min(minY, wy);
    maxY = Math.max(maxY, wy + 4.5); // wall top
  }
  const center = {
    x: (minX + maxX) / 2,
    y: (minY + maxY) / 2,
    z: (minZ + maxZ) / 2,
  };
  const spanX = maxX - minX;
  const spanZ = maxZ - minZ;
  const spanY = maxY - minY;
  const radius = Math.max(6, Math.hypot(spanX, spanZ, spanY) / 2);

  // Distance so the bounding sphere fits the tighter of vertical /
  // horizontal FOV, with headroom. Eye sits south (+z, the spawn side)
  // and above, pitched down at the centre by construction: the rig
  // keeps its default north-facing yaw, so height + pullback is the
  // whole move and toggling back restores the exact saved rig pose.
  const vHalf = ((fovDeg / 2) * Math.PI) / 180;
  const hHalf = Math.atan(Math.tan(vHalf) * aspect);
  const fit = radius / Math.sin(Math.min(vHalf, hHalf));
  const distance = Math.min(90, Math.max(14, fit * 1.08));
  const rise = distance * 0.62;
  const pullback = distance * 0.78;
  return {
    center,
    eye: {
      x: center.x,
      y: center.y + rise,
      z: center.z + pullback,
    },
    radius,
    floors: [...floorSet].sort((a, b) => a - b),
  };
}

/** Re-exported so callers framing floors share one drop constant. */
export { FLOOR_DROP };
