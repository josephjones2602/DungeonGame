/**
 * Arc point-and-teleport: pure math + landing validity.
 *
 * Joseph's VR locomotion directive: push the OFF-hand thumbstick
 * forward and hold to throw a parabolic arc from the dominant
 * controller ray, release the stick to blink to the landing marker.
 * The trigger stays editing/manipulation, the off-hand grip stays
 * the wrist wheel, dominant stick flicks cycle tools/selection, and
 * off-hand stick sideways is snap-turn/facing — one gesture each.
 *
 * This module is pure (no Three, no DOM, no IWSDK) so the arc shape,
 * surface crossing, barrier/lock-in validity, and stick hysteresis
 * are unit-tested in tests/vr-editing-teleport.test.ts. The visual
 * (arc dots, marker, blink fade) lives in arcTeleportVisual.ts; the
 * surfaces are built by the controls/session from live game state.
 */

export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

export type TeleportSurfaceKind = 'room' | 'village' | 'boss' | 'stair';

/** One flat, landable rectangle (a room footprint cell, the village…). */
export interface TeleportSurface {
  kind: TeleportSurfaceKind;
  /** Room id for room/boss/stair surfaces; absent for the village. */
  roomId?: string;
  floor: number;
  /** Floor height in world metres. */
  y: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  label: string;
}

export interface TeleportBounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
}

export interface ArcOptions {
  /** Initial speed along the controller ray, m/s. */
  speed?: number;
  /** Downward acceleration, m/s^2 (positive number). */
  gravity?: number;
  /** Longest simulated flight, seconds. */
  maxTime?: number;
  /** Sample count (inclusive of origin). */
  steps?: number;
}

export const ARC_SPEED = 9.5;
export const ARC_GRAVITY = 9.8;
export const ARC_MAX_TIME = 2.2;
export const ARC_STEPS = 28;
/** Farthest a single blink may carry the player, metres. */
export const TELEPORT_MAX_RANGE_M = 18;
/** Landing must sit this far inside a surface edge / the barrier. */
export const TELEPORT_EDGE_MARGIN_M = 0.35;

/**
 * Sample the parabolic arc from a controller pose. Direction need not
 * be normalised; a degenerate direction falls back to facing -z.
 * Points are evenly spaced in time, origin first.
 */
export function sampleArc(
  origin: Vec3Like,
  direction: Vec3Like,
  opts: ArcOptions = {},
): Vec3Like[] {
  const speed = opts.speed ?? ARC_SPEED;
  const gravity = opts.gravity ?? ARC_GRAVITY;
  const maxTime = opts.maxTime ?? ARC_MAX_TIME;
  const steps = Math.max(2, Math.floor(opts.steps ?? ARC_STEPS));
  const len = Math.hypot(direction.x, direction.y, direction.z);
  const d =
    len > 1e-6
      ? { x: direction.x / len, y: direction.y / len, z: direction.z / len }
      : { x: 0, y: 0, z: -1 };
  const points: Vec3Like[] = [];
  for (let i = 0; i < steps; i++) {
    const t = (i / (steps - 1)) * maxTime;
    points.push({
      x: origin.x + d.x * speed * t,
      y: origin.y + d.y * speed * t - 0.5 * gravity * t * t,
      z: origin.z + d.z * speed * t,
    });
  }
  return points;
}

export type LandingInvalidReason =
  'no-surface' | 'outside-barrier' | 'locked-in' | 'too-far' | 'wrong-floor' | 'not-allowed';

export interface LandingResult {
  valid: boolean;
  /** Landing point (surface height) when the arc crossed a surface. */
  point: Vec3Like | null;
  surface: TeleportSurface | null;
  reason: LandingInvalidReason | null;
  /** Short player-facing explanation for the marker label. */
  label: string;
}

export interface LandingOptions {
  bounds: TeleportBounds;
  /** Where the blink starts (range is measured from here). */
  origin: Vec3Like;
  maxRange?: number;
  /**
   * Boss-possession / boss-fight lock-in: when set, only this room's
   * surfaces are valid; everything else reads as sealed.
   */
  lockedRoomId?: string | null;
  /** Adventurer bodies may only land on these floors (stairs cross). */
  allowedFloors?: readonly number[] | null;
  /** Restrict surface kinds (e.g. adventurers: no village shortcut). */
  allowedKinds?: readonly TeleportSurfaceKind[] | null;
  /**
   * Adventurer bodies stay in their current room (arc is movement,
   * not a wall-skip): when set, only this room is valid.
   */
  stayInRoomId?: string | null;
}

function insideRect(
  x: number,
  z: number,
  rect: { minX: number; maxX: number; minZ: number; maxZ: number },
  margin: number,
): boolean {
  return (
    x >= rect.minX + margin &&
    x <= rect.maxX - margin &&
    z >= rect.minZ + margin &&
    z <= rect.maxZ - margin
  );
}

/**
 * Find where the arc lands: the earliest downward crossing of a
 * surface plane whose rectangle contains the crossing point. The
 * crossing is then validated (barrier, range, lock-in, floor/kind
 * restrictions). An arc that crosses nothing is void/wall — invalid.
 * When several surfaces share a plane (adjacent room cells), the
 * first containing rectangle wins; callers order boss/stair first.
 */
export function findArcLanding(
  points: readonly Vec3Like[],
  surfaces: readonly TeleportSurface[],
  opts: LandingOptions,
): LandingResult {
  const maxRange = opts.maxRange ?? TELEPORT_MAX_RANGE_M;
  let best: { point: Vec3Like; surface: TeleportSurface; segment: number } | null = null;

  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i];
    const b = points[i + 1];
    if (b.y >= a.y) continue; // only land while falling
    for (const surface of surfaces) {
      if (a.y < surface.y || b.y > surface.y) continue;
      const span = a.y - b.y;
      const t = span > 1e-9 ? (a.y - surface.y) / span : 0;
      const x = a.x + (b.x - a.x) * t;
      const z = a.z + (b.z - a.z) * t;
      if (!insideRect(x, z, surface, 0)) continue;
      if (!best || i < best.segment) {
        best = { point: { x, y: surface.y, z }, surface, segment: i };
      }
    }
    if (best) break; // earliest falling segment that hits anything
  }

  if (!best) {
    return {
      valid: false,
      point: null,
      surface: null,
      reason: 'no-surface',
      label: 'No floor there — aim at a room or the village',
    };
  }

  const { point, surface } = best;
  const invalid = (reason: LandingInvalidReason, label: string): LandingResult => ({
    valid: false,
    point,
    surface,
    reason,
    label,
  });

  if (!insideRect(point.x, point.z, opts.bounds, TELEPORT_EDGE_MARGIN_M)) {
    return invalid('outside-barrier', 'Beyond the clear barrier');
  }
  if (point.y < opts.bounds.minY || point.y > opts.bounds.maxY) {
    return invalid('outside-barrier', 'Beyond the clear barrier');
  }
  const range = Math.hypot(point.x - opts.origin.x, point.z - opts.origin.z);
  if (range > maxRange) {
    return invalid('too-far', `Too far — blink range is ${Math.round(maxRange)} m`);
  }
  if (opts.lockedRoomId && surface.roomId !== opts.lockedRoomId) {
    return invalid('locked-in', 'Sealed — boss or party dies first');
  }
  if (opts.stayInRoomId && surface.roomId !== opts.stayInRoomId) {
    return invalid('locked-in', 'Stay in this room — doors and stairs still matter');
  }
  if (opts.allowedFloors && !opts.allowedFloors.includes(surface.floor)) {
    return invalid('wrong-floor', 'Take the stairs to change floors');
  }
  if (opts.allowedKinds && !opts.allowedKinds.includes(surface.kind)) {
    return invalid('not-allowed', 'You cannot blink there');
  }
  if (!insideRect(point.x, point.z, surface, TELEPORT_EDGE_MARGIN_M)) {
    return invalid('no-surface', 'Too close to the wall — aim into the room');
  }
  return {
    valid: true,
    point,
    surface,
    reason: null,
    label: `Release stick to blink — ${surface.label}`,
  };
}

/* ------------------------------------------------------------------ */
/* Stick gesture: push forward to aim, release to blink                */
/* ------------------------------------------------------------------ */

/** Off-hand stick Y (negative = pushed forward/up) that starts aiming. */
export const TELEPORT_AIM_START_Y = -0.55;
/** While aiming, stick Y above this (near centre) commits the blink. */
export const TELEPORT_AIM_RELEASE_Y = -0.25;
/** Pulling the stick fully back while aiming cancels instead. */
export const TELEPORT_AIM_CANCEL_Y = 0.65;

export type TeleportGesture = 'idle' | 'aiming' | 'commit' | 'cancel';

/**
 * Hysteresis for the aim gesture so a held stick does not flicker:
 * start past -0.55, commit when it returns above -0.25, cancel when
 * pulled back past +0.65. `aiming` is the caller's current state.
 */
export function teleportGesture(stickY: number, aiming: boolean): TeleportGesture {
  const y = Number.isFinite(stickY) ? stickY : 0;
  if (!aiming) return y <= TELEPORT_AIM_START_Y ? 'aiming' : 'idle';
  if (y >= TELEPORT_AIM_CANCEL_Y) return 'cancel';
  if (y >= TELEPORT_AIM_RELEASE_Y) return 'commit';
  return 'aiming';
}

/**
 * Facing control while aiming: off-hand stick X nudges the landing
 * facing in snap steps. Returns the signed step (-1, 0, +1) for this
 * frame given the previous X, edge-triggered past ±0.55 and re-armed
 * below ±0.3, so holding the stick sideways does not spin.
 */
export const FACING_STEP_DEGREES = 15;
export function facingStep(stickX: number, prevStickX: number): -1 | 0 | 1 {
  const x = Number.isFinite(stickX) ? stickX : 0;
  const prev = Number.isFinite(prevStickX) ? prevStickX : 0;
  if (x >= 0.55 && prev < 0.3) return 1;
  if (x <= -0.55 && prev > -0.3) return -1;
  return 0;
}
