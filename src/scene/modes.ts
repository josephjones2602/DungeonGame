/**
 * Play modes, menu scale, world barrier, village layout, sky/weather,
 * locomotion choice, and share-hash routing — pure helpers (no Three,
 * no DOM) so tests/controls.test.ts can pin every number the scene,
 * controls, overlay, and session controller share.
 *
 * Joseph's directives folded in here:
 * - Menus smaller: stat screen / wrist wheel / overlays render at
 *   MENU_SCALE (~0.5x); label-scale comfort still multiplies. There
 *   are no giant in-world key placards (removed after VR playtest).
 * - A clear barrier at the map edge: computeWorldBounds covers the
 *   dungeon footprints AND the surface village, and every locomotion
 *   path (desktop pan, VR teleport/smooth, adventurer/boss/guest
 *   camera) clamps through clampToBounds so nobody falls off.
 * - Comfort locomotion, Rec Room scheme (2027-01-01): hold A/X to
 *   cast the teleport arc, release to blink; off-hand stick walks
 *   (teleport / walk / both comfort setting); dominant stick
 *   sideways snap-turns, flick down = 180° quick turn. Nothing
 *   persistent floats in front of the eyes — objective, resources
 *   and toasts live on the wrist watch (comfortUi.ts).
 * - The village sits on the surface plateau north of the entrance
 *   (entrance cell 0,-2; stair top at world z ~-20.4, y 2.64).
 */
import type { ComfortSettings } from '../game/settings.js';
import type { RaidResult, SharedDungeon } from '../game/share.js';
import { decodeSharedDungeon, parseRaidResultHash, parseShareHash } from '../game/share.js';
import type { DayPhase, Season } from '../game/village.js';
import { CELL_SIZE } from './scale.js';

/* ------------------------------------------------------------------ */
/* Menus                                                               */
/* ------------------------------------------------------------------ */

/** Stat screen / wrist wheel / overlay scale (was 1, then 0.7). */
export const MENU_SCALE = 0.5;
/** Stat panel face size in metres: modest pull-up ledger, not a placard. */
export const STAT_PANEL_SIZE = { w: 0.55, h: 0.69 } as const;
/** Wrist wheel item ring radius at MENU_SCALE (was 0.52, then 0.364). */
export const WHEEL_RADIUS = 0.52 * MENU_SCALE;
/** Pull-up distance for the stat panel; closer because it is smaller. */
export const STAT_PANEL_DISTANCE = 1.0;

/* ------------------------------------------------------------------ */
/* Play modes                                                          */
/* ------------------------------------------------------------------ */

export type PlayMode = 'dungeon' | 'adventurer' | 'raid' | 'host' | 'join';

export const PLAY_MODES: readonly { id: PlayMode; label: string; detail: string }[] = [
  { id: 'dungeon', label: 'Dungeon', detail: 'Be the Core. Build, spawn, bluff.' },
  { id: 'adventurer', label: 'Adventurer solo', detail: 'Raid your own dungeon on foot.' },
  { id: 'raid', label: 'Raid shared / challenge', detail: 'Paste a #raid link or a seed.' },
  { id: 'host', label: 'Host multiplayer', detail: 'Guests raid your dungeon live (P2P).' },
  { id: 'join', label: 'Join multiplayer', detail: 'Raid a friend\u2019s dungeon as a guest.' },
];

/** True while the camera/body is driven outside dungeon editing. */
export function isBodyMode(mode: PlayMode): boolean {
  return mode === 'adventurer' || mode === 'raid' || mode === 'join';
}

/* ------------------------------------------------------------------ */
/* Village layout (world metres; entrance cell 0,-2, stair top north)  */
/* ------------------------------------------------------------------ */

/** Surface plateau height: the entrance stair top (1.76 authored x1.5). */
export const VILLAGE_Y = 2.64;
/** Plateau extent: x -22..22, z -50..-19 (path runs south to the arch). */
export const VILLAGE_BOUNDS = { minX: -22, maxX: 22, minZ: -50, maxZ: -19 };
/** Village centre (campfire / market square). */
export const VILLAGE_CENTER = { x: 0, z: -35 } as const;
/** Path waypoints from the village square to the entrance stairs. */
export const VILLAGE_PATH: readonly { x: number; z: number }[] = [
  { x: 0, z: -35 },
  { x: 0.8, z: -29 },
  { x: 0, z: -24 },
  { x: 0, z: -20.6 },
  { x: 0, z: -16.8 },
];
/** Grid cells the overview framing must include so the village shows. */
export const VILLAGE_OVERVIEW_CELLS: readonly { x: number; z: number; floor: number }[] = [
  { x: -3, z: -8, floor: 0 },
  { x: 3, z: -8, floor: 0 },
  { x: -3, z: -4, floor: 0 },
  { x: 3, z: -4, floor: 0 },
  { x: 0, z: -6, floor: 0 },
];
/** Grave markers rendered at most (labels capped for Quest perf). */
export const GRAVEYARD_RENDER_CAP = 12;
/** Ambient villager figures at most, whatever the population number. */
export const VILLAGER_RENDER_CAP = 14;

export interface VillagePlot {
  buildingId: string;
  x: number;
  z: number;
  /** Facing yaw (radians); buildings face the square/path. */
  ry: number;
}

/** Where each village building stands (village.ts ids, stage order). */
export const VILLAGE_PLOTS: readonly VillagePlot[] = [
  { buildingId: 'campfire', x: 0, z: -35, ry: 0 },
  { buildingId: 'tents', x: -7.5, z: -31, ry: 0.5 },
  { buildingId: 'inn', x: -9, z: -38, ry: Math.PI / 2 },
  { buildingId: 'guild_hall', x: 9, z: -38, ry: -Math.PI / 2 },
  { buildingId: 'market', x: 6.5, z: -32, ry: -0.4 },
  { buildingId: 'shrine', x: -6, z: -44, ry: 0.3 },
  { buildingId: 'notice_board', x: 2.6, z: -27.5, ry: Math.PI },
  { buildingId: 'watchtower', x: 10.5, z: -45, ry: -0.6 },
];
/** Graveyard plot (east of the path, south of the guild hall). */
export const GRAVEYARD_PLOT = { x: 12.5, z: -30 } as const;

/* ------------------------------------------------------------------ */
/* World barrier                                                       */
/* ------------------------------------------------------------------ */

export interface WorldBounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  minY: number;
  maxY: number;
}

export interface BoundsCell {
  x: number;
  z: number;
  floor?: number;
}

/**
 * The clear barrier box: every dungeon footprint cell (all floors,
 * FLOOR_DROP metres per level down) plus the village plateau, padded
 * by one cell so the wall stands just outside the playable edge.
 */
export function computeWorldBounds(
  cells: readonly BoundsCell[],
  opts: { baseFloor?: number; floorDrop?: number; pad?: number } = {},
): WorldBounds {
  const baseFloor = opts.baseFloor ?? 0;
  const floorDrop = opts.floorDrop ?? 7;
  const pad = opts.pad ?? CELL_SIZE * 0.75;
  let minX = VILLAGE_BOUNDS.minX;
  let maxX = VILLAGE_BOUNDS.maxX;
  let minZ = VILLAGE_BOUNDS.minZ;
  let maxZ = VILLAGE_BOUNDS.maxZ;
  let minY = -floorDrop;
  let maxY = VILLAGE_Y + 9;
  for (const cell of cells) {
    const wx = cell.x * CELL_SIZE;
    const wz = cell.z * CELL_SIZE;
    minX = Math.min(minX, wx - CELL_SIZE / 2);
    maxX = Math.max(maxX, wx + CELL_SIZE / 2);
    minZ = Math.min(minZ, wz - CELL_SIZE / 2);
    maxZ = Math.max(maxZ, wz + CELL_SIZE / 2);
    const floorY = -((cell.floor ?? baseFloor) - baseFloor) * floorDrop;
    minY = Math.min(minY, floorY - 1);
    maxY = Math.max(maxY, floorY + 10);
  }
  return {
    minX: minX - pad,
    maxX: maxX + pad,
    minZ: minZ - pad,
    maxZ: maxZ + pad,
    minY,
    maxY,
  };
}

/** Clamp a position into the barrier box (margin keeps bodies inside). */
export function clampToBounds<T extends { x: number; y: number; z: number }>(
  pos: T,
  bounds: WorldBounds,
  margin = 0.4,
): T {
  pos.x = Math.min(bounds.maxX - margin, Math.max(bounds.minX + margin, pos.x));
  pos.z = Math.min(bounds.maxZ - margin, Math.max(bounds.minZ + margin, pos.z));
  pos.y = Math.min(bounds.maxY, Math.max(bounds.minY, pos.y));
  return pos;
}

export function insideBounds(
  pos: { x: number; y: number; z: number },
  bounds: WorldBounds,
  margin = 0,
): boolean {
  return (
    pos.x >= bounds.minX + margin &&
    pos.x <= bounds.maxX - margin &&
    pos.z >= bounds.minZ + margin &&
    pos.z <= bounds.maxZ - margin &&
    pos.y >= bounds.minY &&
    pos.y <= bounds.maxY
  );
}

/* ------------------------------------------------------------------ */
/* Sky, season palette, weather                                        */
/* ------------------------------------------------------------------ */

export interface SkyPalette {
  sky: string;
  fog: string;
  sun: string;
  sunIntensity: number;
  ambient: number;
  ground: string;
  leaf: string;
}

const SKY: Record<DayPhase, SkyPalette> = {
  dawn: {
    sky: '#f2b183',
    fog: '#4a3550',
    sun: '#ffb37a',
    sunIntensity: 0.75,
    ambient: 0.8,
    ground: '#5d7a3d',
    leaf: '#4d7a38',
  },
  day: {
    sky: '#8fd0f2',
    fog: '#3d4a63',
    sun: '#fff0c8',
    sunIntensity: 1.15,
    ambient: 1.05,
    ground: '#6d9448',
    leaf: '#579c42',
  },
  dusk: {
    sky: '#e07a4d',
    fog: '#45304d',
    sun: '#ff9a5c',
    sunIntensity: 0.65,
    ambient: 0.75,
    ground: '#55703a',
    leaf: '#466b32',
  },
  night: {
    sky: '#10142e',
    fog: '#0b0814',
    sun: '#8fb7ff',
    sunIntensity: 0.22,
    ambient: 0.55,
    ground: '#2e4429',
    leaf: '#24402a',
  },
};

const SEASON_TINT: Record<Season, { ground: string; leaf: string }> = {
  spring: { ground: '#6d9448', leaf: '#6fbf5a' },
  summer: { ground: '#7aa24c', leaf: '#4d9440' },
  autumn: { ground: '#8a7a3d', leaf: '#c47a2e' },
  winter: { ground: '#cfd8e2', leaf: '#7d9a8a' },
};

export function skyPalette(phase: DayPhase, season: Season): SkyPalette {
  const base = SKY[phase] ?? SKY.day;
  const tint = SEASON_TINT[season] ?? SEASON_TINT.spring;
  // Night keeps its own dim ground; daylight takes the season tint.
  return phase === 'night' ? base : { ...base, ground: tint.ground, leaf: tint.leaf };
}

export type WeatherKind = 'petals' | 'fireflies' | 'leaves' | 'snow' | 'none';

/** Season/phase weather particles (capped counts live in the scene). */
export function weatherFor(season: Season, phase: DayPhase): WeatherKind {
  if (season === 'winter') return 'snow';
  if (phase === 'night') return 'fireflies';
  if (season === 'spring') return 'petals';
  if (season === 'autumn') return 'leaves';
  return 'none';
}

export const WEATHER_PARTICLE_CAP = 220;

/* ------------------------------------------------------------------ */
/* Comfort locomotion                                                  */
/* ------------------------------------------------------------------ */

export type LocomotionMode = 'teleport' | 'walk' | 'both';

export interface LocomotionPlan {
  mode: LocomotionMode;
  /** Arc teleport allowed (teleport or both). */
  teleport: boolean;
  /** Thumbstick walking allowed (walk or both). */
  walk: boolean;
  /** Back-compat alias for walk (older call sites/tests). */
  smooth: boolean;
  snapTurnDegrees: number;
  vignette: boolean;
  /** Eye-height offset incl. seated mode, metres. */
  heightOffsetM: number;
}

/**
 * Resolve comfort settings into the locomotion plan the scene
 * enforces (Rec Room scheme): teleport is the comfort default,
 * walking is opt-in, 'both' allows either; seated mode lowers the
 * eye by SEATED_DROP_M on top of the height offset.
 */
export const SEATED_DROP_M = 0.45;

export function locomotionPlan(settings: ComfortSettings): LocomotionPlan {
  const mode = settings.locomotionMode;
  const walk = mode === 'walk' || mode === 'both';
  return {
    mode,
    teleport: mode === 'teleport' || mode === 'both',
    walk,
    smooth: walk,
    snapTurnDegrees: settings.snapTurnDegrees,
    vignette: settings.vignette,
    heightOffsetM: settings.heightOffsetM - (settings.seated ? SEATED_DROP_M : 0),
  };
}

/**
 * In teleport mode a small continuous rig delta is smooth sliding and
 * gets reverted; a large jump is a blink/teleport and is allowed
 * (then barrier-clamped). Threshold sits well above one frame of
 * sliding at 3.6 m/s and well below any real teleport.
 */
export const BLINK_MIN_DELTA_M = 0.55;
export function isBlinkDelta(dx: number, dz: number): boolean {
  return Math.hypot(dx, dz) >= BLINK_MIN_DELTA_M;
}

/* ------------------------------------------------------------------ */
/* Terrain visual specs                                         */
/* ------------------------------------------------------------------ */

export type TerrainVisualKind =
  'fire' | 'water' | 'ice' | 'lava' | 'oil' | 'spores' | 'steam' | 'rubble';

export interface TerrainSpec {
  color: string;
  glow: string;
  /** Cluster cube count at intensity 1 (scales with intensity). */
  cubes: number;
  /** Animation: rise (flames/steam), bob (water), pulse, still. */
  motion: 'rise' | 'bob' | 'pulse' | 'still';
  opacity: number;
}

export const TERRAIN_SPECS: Record<TerrainVisualKind, TerrainSpec> = {
  fire: { color: '#ff7a2e', glow: '#ffd23d', cubes: 9, motion: 'rise', opacity: 0.92 },
  water: { color: '#2e7fd9', glow: '#7fd4ff', cubes: 7, motion: 'bob', opacity: 0.78 },
  ice: { color: '#bfeaff', glow: '#e8fbff', cubes: 6, motion: 'still', opacity: 0.9 },
  lava: { color: '#e63d1f', glow: '#ffb03a', cubes: 8, motion: 'pulse', opacity: 0.96 },
  oil: { color: '#2a2438', glow: '#7a5fd9', cubes: 6, motion: 'bob', opacity: 0.88 },
  spores: { color: '#59ffc0', glow: '#c4ffb8', cubes: 8, motion: 'rise', opacity: 0.8 },
  steam: { color: '#dfe8f2', glow: '#ffffff', cubes: 7, motion: 'rise', opacity: 0.45 },
  rubble: { color: '#6d6a78', glow: '#9aa3b2', cubes: 7, motion: 'still', opacity: 1 },
};

/** Cap on rendered terrain cells (nearest/most intense win). */
export const TERRAIN_RENDER_CAP = 96;

/* ------------------------------------------------------------------ */
/* Experimental voxel jitter (seeded, irregular but readable)          */
/* ------------------------------------------------------------------ */

/**
 * Deterministic irregularity for one voxel cluster: size/rotation/
 * offset jitter from a seed. Bounded so silhouettes stay readable and
 * hit volumes (which never use these) stay honest.
 */
export function voxelJitter(seed: number): {
  scale: number;
  ry: number;
  dx: number;
  dz: number;
  tilt: number;
} {
  let s = seed | 0 || 1;
  const next = (): number => {
    s = (s * 1664525 + 1013904223) | 0;
    return ((s >>> 0) % 10000) / 10000;
  };
  return {
    scale: 0.72 + next() * 0.62,
    ry: (next() - 0.5) * 0.9,
    dx: (next() - 0.5) * 0.34,
    dz: (next() - 0.5) * 0.34,
    tilt: (next() - 0.5) * 0.22,
  };
}

/** Per-floor palette shift: deeper floors run colder/darker. */
export function floorPalette(floor: number): { vein: string; growth: string; accent: string } {
  const palettes = [
    { vein: '#7fe7ff', growth: '#59ffc0', accent: '#ffd94d' },
    { vein: '#c44dff', growth: '#7ee08a', accent: '#ff9a3d' },
    { vein: '#4dd2ff', growth: '#4fe3a5', accent: '#ff7ad9' },
    { vein: '#ff5a3d', growth: '#a8ffd8', accent: '#ffd23d' },
  ];
  return palettes[Math.abs(Math.floor(floor) || 0) % palettes.length];
}

/* ------------------------------------------------------------------ */
/* Share-hash routing                                                  */
/* ------------------------------------------------------------------ */

export type HashRoute =
  | { kind: 'raid'; dungeon: SharedDungeon }
  | { kind: 'result'; result: RaidResult }
  | { kind: 'invalid-raid' }
  | { kind: 'none' };

/**
 * Route a location hash: #raid= loads a shared dungeon to raid,
 * #result= shows a raid summary, anything else is a normal boot.
 * A present-but-undecodable raid payload is reported, not ignored.
 */
export function routeHash(hash: string): HashRoute {
  const result = parseRaidResultHash(hash);
  if (result) return { kind: 'result', result };
  const encoded = parseShareHash(hash);
  if (encoded) {
    const dungeon = decodeSharedDungeon(encoded);
    return dungeon ? { kind: 'raid', dungeon } : { kind: 'invalid-raid' };
  }
  // A result payload that fails to decode is still just a normal boot.
  return { kind: 'none' };
}

/** Snapshot broadcast rate for the multiplayer host (~10 Hz). */
export const SNAPSHOT_HZ = 10;
/** Guest input send rate (~20 Hz; the host gate allows 30/s). */
export const GUEST_INPUT_HZ = 20;
