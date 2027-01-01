/**
 * Comfort / accessibility settings (snap turn, vignette, height offset,
 * label scale, handedness, flashing, volume, locomotion mode, seated).
 *
 * Pure data + pure helpers: no DOM, no storage. Persistence lives in
 * save.ts (readSettings/writeSettings); the scene reads a normalized
 * ComfortSettings and applies it. Every helper returns a new object and
 * never mutates its input, so callers can keep the previous value around
 * for diffing or undo.
 */

import { clamp, isRecord } from '../util';

export interface ComfortSettings {
  /** Degrees per snap turn; 0 = smooth turning. */
  snapTurnDegrees: 0 | 15 | 30 | 45;
  /** Comfort vignette while moving/turning. */
  vignette: boolean;
  /** Eye-height adjustment in meters, added to the tracked headset height. */
  heightOffsetM: number;
  /** Multiplier for in-world text label size. */
  labelScale: number;
  /** Swap primary/secondary controller roles. */
  leftHanded: boolean;
  /** Damp flashes and strobing effects. */
  reducedFlashing: boolean;
  /** 0..1 master volume. */
  masterVolume: number;
  muted: boolean;
  /** VR movement (Rec Room): arc teleport (default), thumbstick walk, or both. */
  locomotionMode: 'teleport' | 'walk' | 'both';
  /** Seated play: lowers the eye height (scene applies the drop). */
  seated: boolean;
}

export const DEFAULT_SETTINGS: ComfortSettings = {
  snapTurnDegrees: 30,
  vignette: true,
  heightOffsetM: 0,
  labelScale: 1,
  leftHanded: false,
  reducedFlashing: false,
  masterVolume: 0.8,
  muted: false,
  locomotionMode: 'teleport',
  seated: false,
};

/** Allowed snap-turn steps, in cycle order (0 = smooth). */
export const SNAP_TURN_OPTIONS = [0, 15, 30, 45] as const;
export type SnapTurnDegrees = (typeof SNAP_TURN_OPTIONS)[number];

/** Clamp ranges, exported so settings UI steppers share the same bounds. */
export const HEIGHT_OFFSET_MIN_M = -0.5;
export const HEIGHT_OFFSET_MAX_M = 0.5;
export const LABEL_SCALE_MIN = 0.5;
export const LABEL_SCALE_MAX = 2;
export const VOLUME_MIN = 0;
export const VOLUME_MAX = 1;

/** Round to 2 decimals so repeated stepper presses don't accumulate dust. */
function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function boolOr(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function clampedNumber(value: unknown, fallback: number, min: number, max: number): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? round2(clamp(value, min, max))
    : fallback;
}

/** Nearest allowed snap step; non-numeric input falls back to the default. */
function snapOr(value: unknown): SnapTurnDegrees {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return DEFAULT_SETTINGS.snapTurnDegrees;
  }
  let best: SnapTurnDegrees = SNAP_TURN_OPTIONS[0];
  for (const option of SNAP_TURN_OPTIONS) {
    if (Math.abs(option - value) < Math.abs(best - value)) best = option;
  }
  return best;
}

/**
 * Tolerant merge of any partial/corrupt input over the defaults: unknown
 * fields are dropped, wrong-typed fields fall back, numbers are clamped
 * to their ranges, and snap turn snaps to the nearest allowed step.
 * Never throws; normalizeSettings(null) is the defaults.
 */
export function normalizeSettings(raw: unknown): ComfortSettings {
  const source = isRecord(raw) ? raw : {};
  return {
    snapTurnDegrees: snapOr(source.snapTurnDegrees),
    vignette: boolOr(source.vignette, DEFAULT_SETTINGS.vignette),
    heightOffsetM: clampedNumber(
      source.heightOffsetM,
      DEFAULT_SETTINGS.heightOffsetM,
      HEIGHT_OFFSET_MIN_M,
      HEIGHT_OFFSET_MAX_M,
    ),
    labelScale: clampedNumber(
      source.labelScale,
      DEFAULT_SETTINGS.labelScale,
      LABEL_SCALE_MIN,
      LABEL_SCALE_MAX,
    ),
    leftHanded: boolOr(source.leftHanded, DEFAULT_SETTINGS.leftHanded),
    reducedFlashing: boolOr(source.reducedFlashing, DEFAULT_SETTINGS.reducedFlashing),
    masterVolume: clampedNumber(
      source.masterVolume,
      DEFAULT_SETTINGS.masterVolume,
      VOLUME_MIN,
      VOLUME_MAX,
    ),
    muted: boolOr(source.muted, DEFAULT_SETTINGS.muted),
    // Legacy saves used 'smooth' for what is now 'walk'.
    locomotionMode:
      source.locomotionMode === 'walk' || source.locomotionMode === 'smooth'
        ? 'walk'
        : source.locomotionMode === 'both'
          ? 'both'
          : 'teleport',
    seated: boolOr(source.seated, DEFAULT_SETTINGS.seated),
  };
}

/** Next snap step in cycle order: 0 -> 15 -> 30 -> 45 -> 0 (smooth). */
export function cycleSnapTurn(s: ComfortSettings): ComfortSettings {
  const current = normalizeSettings(s);
  const index = SNAP_TURN_OPTIONS.indexOf(current.snapTurnDegrees);
  const next = SNAP_TURN_OPTIONS[(index + 1) % SNAP_TURN_OPTIONS.length];
  return { ...current, snapTurnDegrees: next };
}

/** Nudge eye height by deltaM meters (clamped to ±0.5 m). */
export function adjustHeight(s: ComfortSettings, deltaM: number): ComfortSettings {
  const current = normalizeSettings(s);
  const delta = Number.isFinite(deltaM) ? deltaM : 0;
  return {
    ...current,
    heightOffsetM: round2(
      clamp(current.heightOffsetM + delta, HEIGHT_OFFSET_MIN_M, HEIGHT_OFFSET_MAX_M),
    ),
  };
}

/** Nudge label scale by delta (clamped to 0.5x..2x). */
export function adjustLabelScale(s: ComfortSettings, delta: number): ComfortSettings {
  const current = normalizeSettings(s);
  const step = Number.isFinite(delta) ? delta : 0;
  return {
    ...current,
    labelScale: round2(clamp(current.labelScale + step, LABEL_SCALE_MIN, LABEL_SCALE_MAX)),
  };
}

/** Nudge master volume by delta (clamped to 0..1); does not unmute. */
export function adjustVolume(s: ComfortSettings, delta: number): ComfortSettings {
  const current = normalizeSettings(s);
  const step = Number.isFinite(delta) ? delta : 0;
  return {
    ...current,
    masterVolume: round2(clamp(current.masterVolume + step, VOLUME_MIN, VOLUME_MAX)),
  };
}

/** Cycle teleport -> walk -> both -> teleport (comfort setting). */
export function nextLocomotionMode(
  mode: ComfortSettings['locomotionMode'],
): ComfortSettings['locomotionMode'] {
  return mode === 'teleport' ? 'walk' : mode === 'walk' ? 'both' : 'teleport';
}

/** Can the player arc-teleport under this locomotion setting? */
export function locomotionAllowsTeleport(mode: ComfortSettings['locomotionMode']): boolean {
  return mode === 'teleport' || mode === 'both';
}

/** Can the player thumbstick-walk under this locomotion setting? */
export function locomotionAllowsWalk(mode: ComfortSettings['locomotionMode']): boolean {
  return mode === 'walk' || mode === 'both';
}
