/**
 * Random room footprints: every player-dug room is a polyomino of
 * 2-6 cells (rectangles, halls, L/T/U bends), never a single cell.
 * Each grid cell is 6m x 6m = 36 m², so the minimum footprint
 * (a 2-cell domino, 6m x 12m) is 72 m² and the largest is 216 m².
 *
 * The footprint is a pure deterministic function of
 * (seed, x, z, floor, optionId, reroll): previewing with
 * footprintFor and then building with buildAt under the same opts
 * excavates exactly the previewed cells. Changing `reroll` re-rolls
 * the shape (and its area-scaled cost) without moving the anchor.
 *
 * Costs scale with area over the catalog base (which prices the
 * minimum 2-cell room): each extra cell adds ceil(base/4) mana and
 * ceil(base/4) DP, so area 2 = base, area 4 = 1.5x, area 6 = 2x.
 * The first corridor therefore still costs its catalog 10 mana at
 * minimum size, affordable from the 12-mana bare start.
 */
import { BUILD_OPTIONS } from './catalog';

export interface Footprint {
  cells: { x: number; z: number }[];
  shapeId: string;
  manaCost: number;
  dpCost: number;
}

/** Cell edge in meters; a cell is 36 m², minimum room 72 m². */
export const CELL_METERS = 6;
export const MIN_ROOM_CELLS = 2;
export const MIN_ROOM_AREA_M2 = MIN_ROOM_CELLS * CELL_METERS * CELL_METERS; // 72

interface ShapeDef {
  id: string;
  /** Offsets from the anchor; always includes (0,0). */
  offsets: Array<[number, number]>;
  weight: number;
  /** Corridors favour halls/bends; chambers favour blocks. */
  corridorWeight?: number;
}

const SHAPES: ShapeDef[] = [
  {
    id: 'domino',
    offsets: [
      [0, 0],
      [1, 0],
    ],
    weight: 10,
    corridorWeight: 6,
  },
  {
    id: 'hall_3',
    offsets: [
      [0, 0],
      [1, 0],
      [2, 0],
    ],
    weight: 6,
    corridorWeight: 14,
  },
  {
    id: 'l_tromino',
    offsets: [
      [0, 0],
      [1, 0],
      [0, 1],
    ],
    weight: 9,
    corridorWeight: 8,
  },
  {
    id: 'rectangle_2x2',
    offsets: [
      [0, 0],
      [1, 0],
      [0, 1],
      [1, 1],
    ],
    weight: 9,
    corridorWeight: 2,
  },
  {
    id: 't_tetromino',
    offsets: [
      [0, 0],
      [1, 0],
      [2, 0],
      [1, 1],
    ],
    weight: 7,
    corridorWeight: 8,
  },
  {
    id: 'l_tetromino',
    offsets: [
      [0, 0],
      [1, 0],
      [2, 0],
      [0, 1],
    ],
    weight: 7,
    corridorWeight: 9,
  },
  {
    id: 'bend_4',
    offsets: [
      [0, 0],
      [1, 0],
      [1, 1],
      [1, 2],
    ],
    weight: 6,
    corridorWeight: 10,
  },
  {
    id: 'stair_step',
    offsets: [
      [0, 0],
      [1, 0],
      [1, 1],
      [2, 1],
    ],
    weight: 6,
    corridorWeight: 8,
  },
  {
    id: 'hall_4',
    offsets: [
      [0, 0],
      [1, 0],
      [2, 0],
      [3, 0],
    ],
    weight: 3,
    corridorWeight: 10,
  },
  {
    id: 'u_pentomino',
    offsets: [
      [0, 0],
      [2, 0],
      [0, 1],
      [1, 1],
      [2, 1],
    ],
    weight: 5,
    corridorWeight: 3,
  },
  {
    id: 't_pentomino',
    offsets: [
      [0, 0],
      [1, 0],
      [2, 0],
      [1, 1],
      [1, 2],
    ],
    weight: 5,
    corridorWeight: 6,
  },
  {
    id: 'l_pentomino',
    offsets: [
      [0, 0],
      [1, 0],
      [2, 0],
      [0, 1],
      [0, 2],
    ],
    weight: 5,
    corridorWeight: 7,
  },
  {
    id: 'rectangle_2x3',
    offsets: [
      [0, 0],
      [1, 0],
      [2, 0],
      [0, 1],
      [1, 1],
      [2, 1],
    ],
    weight: 5,
    corridorWeight: 1,
  },
  {
    id: 'hall_5',
    offsets: [
      [0, 0],
      [1, 0],
      [2, 0],
      [3, 0],
      [4, 0],
    ],
    weight: 2,
    corridorWeight: 6,
  },
  {
    id: 'p_pentomino',
    offsets: [
      [0, 0],
      [1, 0],
      [0, 1],
      [1, 1],
      [0, 2],
    ],
    weight: 4,
    corridorWeight: 2,
  },
];

/** All footprint shape ids (before rotation suffix). */
export const FOOTPRINT_SHAPE_IDS = SHAPES.map((s) => s.id);

/** Splitmix-style hash of the footprint key -> [0, 1). */
function footprintHash(
  seed: number,
  x: number,
  z: number,
  floor: number,
  optionId: string,
  reroll: number,
  salt: number,
): number {
  let h = (seed >>> 0) ^ 0x9e3779b9 ^ Math.imul(salt + 1, 0x85ebca6b);
  h = Math.imul(h ^ (x | 0), 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h ^ (z | 0), 0xc2b2ae35);
  h ^= h >>> 16;
  h = Math.imul(h ^ ((floor | 0) + 0x100), 0x27d4eb2f);
  h ^= h >>> 15;
  h = Math.imul(h ^ ((reroll | 0) + 0x1000), 0x165667b1);
  for (let i = 0; i < optionId.length; i++) {
    h ^= optionId.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  h ^= h >>> 13;
  h = Math.imul(h, 0x27d4eb2f);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

function rotate([dx, dz]: [number, number], rotation: number): [number, number] {
  switch (rotation & 3) {
    case 1:
      return [-dz, dx];
    case 2:
      return [-dx, -dz];
    case 3:
      return [dz, -dx];
    default:
      return [dx, dz];
  }
}

/** Area-scaled cost for a catalog base cost at a footprint area. */
export function scaledBuildCost(baseCost: number, area: number): number {
  if (baseCost <= 0) return 0;
  return baseCost + Math.max(0, area - MIN_ROOM_CELLS) * Math.ceil(baseCost / 4);
}

/**
 * The deterministic footprint for digging `optionId` anchored at
 * (x, z) on `floor` with the given `reroll`. Pure: same inputs,
 * same cells/shape/costs, forever. Throws on an unknown option.
 */
export function footprintForSeed(
  seed: number,
  optionId: string,
  x: number,
  z: number,
  opts?: { floor?: number; reroll?: number },
): Footprint {
  const option = BUILD_OPTIONS.find((o) => o.id === optionId);
  if (!option) throw new Error(`Unknown build option: ${optionId}.`);
  const floor = opts?.floor ?? 0;
  const reroll = opts?.reroll ?? 0;
  const isCorridor = option.kind === 'corridor';
  const weights = SHAPES.map((s) => (isCorridor ? (s.corridorWeight ?? s.weight) : s.weight));
  const total = weights.reduce((sum, w) => sum + w, 0);
  let roll = footprintHash(seed, x, z, floor, optionId, reroll, 0) * total;
  let shape = SHAPES[SHAPES.length - 1];
  for (let i = 0; i < SHAPES.length; i++) {
    roll -= weights[i];
    if (roll < 0) {
      shape = SHAPES[i];
      break;
    }
  }
  const rotation = Math.floor(footprintHash(seed, x, z, floor, optionId, reroll, 1) * 4);
  const mirror = footprintHash(seed, x, z, floor, optionId, reroll, 2) < 0.5;
  const cells = shape.offsets.map(([dx, dz]) => {
    const [rx, rz] = rotate(mirror ? [-dx, dz] : [dx, dz], rotation);
    return { x: x + rx, z: z + rz };
  });
  // Anchor first, then a stable reading order for the rest.
  cells.sort((a, b) => {
    const aAnchor = a.x === x && a.z === z ? 0 : 1;
    const bAnchor = b.x === x && b.z === z ? 0 : 1;
    return aAnchor - bAnchor || a.z - b.z || a.x - b.x;
  });
  const area = cells.length;
  return {
    cells,
    shapeId: `${shape.id}_r${rotation}${mirror ? 'm' : ''}`,
    manaCost: scaledBuildCost(option.manaCost, area),
    dpCost: scaledBuildCost(option.dpCost, area),
  };
}
