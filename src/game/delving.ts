/**
 * Delving: what the rock hides.
 *
 * Every cell's discovery is a pure function of (seed, x, z, floor) — deterministic
 * and order-independent, so digging cells in any order (or previewing hints)
 * can never change what a cell contains. Deeper cells (further from the
 * origin cell) hide richer and riskier things. Hints only ever reveal a category,
 * never the exact discovery.
 */
import type { DigHint, DigHintKind, DiscoveryKind } from './types';

/** Depth of a cell: Manhattan distance from the origin cell (0, 0). */
export function cellDepth(x: number, z: number): number {
  return Math.abs(x) + Math.abs(z);
}

/**
 * Integer hash of (seed, x, z) -> [0, 1). Splitmix-style finalizer over a
 * mixed seed so neighbouring cells decorrelate completely.
 */
export function cellHash(seed: number, x: number, z: number): number {
  let h = (seed >>> 0) ^ 0x9e3779b9;
  h = Math.imul(h ^ (x | 0), 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h ^ (z | 0), 0xc2b2ae35);
  h ^= h >>> 16;
  h = Math.imul(h, 0x27d4eb2f);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

/**
 * Discovery weights at a given depth. Empty rock dominates near the core;
 * minerals, ruins, relics, treasure, hazards, and rival dungeons all grow
 * with depth. Every kind stays reachable at every depth.
 */
function discoveryWeights(depth: number): Array<[DiscoveryKind, number]> {
  const d = Math.min(depth, 16);
  return [
    ['empty', Math.max(10, 38 - d * 2)],
    ['minerals', 14 + d * 1.6],
    ['fungal_grotto', 9 + d * 0.4],
    ['hazard', 7 + d * 0.9],
    ['treasure_cache', 6 + d * 0.8],
    ['ancient_ruins', 5 + d * 0.9],
    ['rival_dungeon', 1.5 + d * 0.7],
    ['buried_relic', 3 + d * 0.6],
  ];
}

/**
 * Optional resonance bias: per-discovery weight multipliers plus a hint
 * strength bonus. Bias is a pure function of the player's current top
 * resonance vectors (see resonance.delvingBiasFor), so discovery stays
 * deterministic for a given (seed, cell, bias). Changing your obsessions
 * can change what undug cells hold — the dungeon warps the rock around
 * your habits; that is intended. The engine passes the SAME bias to hint
 * and discovery, so hints stay consistent with what digging reveals now.
 */
export interface DelvingBias {
  weights?: Partial<Record<DiscoveryKind, number>>;
  strengthBonus?: number;
}

/** The discovery waiting in a cell. Pure: same seed + cell (+ bias), same answer. */
export function discoveryForCell(
  seed: number,
  x: number,
  z: number,
  bias?: DelvingBias,
  floor = 0,
): DiscoveryKind {
  const weights = discoveryWeights(cellDepth(x, z) + floor * 4).map(
    ([kind, w]) => [kind, w * (bias?.weights?.[kind] ?? 1)] as [DiscoveryKind, number],
  );
  const total = weights.reduce((sum, [, w]) => sum + w, 0);
  let roll = cellHash(seed + floor * 1000003, x, z) * total;
  for (const [kind, weight] of weights) {
    roll -= weight;
    if (roll < 0) return kind;
  }
  return weights[weights.length - 1][0];
}

const HINT_FOR_DISCOVERY: Record<DiscoveryKind, DigHintKind> = {
  empty: 'quiet',
  minerals: 'glint',
  treasure_cache: 'glint',
  buried_relic: 'glint',
  ancient_ruins: 'echo',
  rival_dungeon: 'echo',
  fungal_grotto: 'damp',
  hazard: 'danger',
};

const HINT_WORD: Record<DigHintKind, string> = {
  quiet: 'quiet stone',
  glint: 'glinting',
  echo: 'echoing',
  damp: 'dampness',
  danger: 'danger',
};

/**
 * The category hint sensed through the rock at a cell. Strength (and the
 * label's intensity) grows with depth: deep cells announce themselves.
 */
export function hintForCell(
  seed: number,
  x: number,
  z: number,
  bias?: DelvingBias,
  floor = 0,
): DigHint {
  const depth = cellDepth(x, z) + floor * 4;
  const kind = HINT_FOR_DISCOVERY[discoveryForCell(seed, x, z, bias, floor)];
  const strength = Math.min(1, 0.25 + depth * 0.07 + (bias?.strengthBonus ?? 0));
  const intensity = strength < 0.45 ? 'faint' : strength < 0.75 ? 'clear' : 'strong';
  const label = kind === 'quiet' ? HINT_WORD.quiet : `${intensity} ${HINT_WORD[kind]}`;
  return { x, z, kind, strength, label };
}

/** Human-readable discovery names for logs and events. */
export const DISCOVERY_LABELS: Record<DiscoveryKind, string> = {
  empty: 'Empty Rock',
  minerals: 'Mineral Vein',
  ancient_ruins: 'Ancient Ruins',
  rival_dungeon: 'Rival Dungeon',
  fungal_grotto: 'Fungal Grotto',
  treasure_cache: 'Treasure Cache',
  hazard: 'Hazard Vent',
  buried_relic: 'Buried Relic',
};
