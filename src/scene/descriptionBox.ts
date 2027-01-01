/**
 * Description-box sizing + touch-point anchoring (pure, no Three/DOM).
 *
 * Joseph's direction (2027-01-01): every description box much
 * smaller. Placement was later superseded: descriptions are a HUD
 * on the player screen (hud.ts). The touch-point helpers below now
 * serve room-menu placement only; the size scale still applies to
 * remaining world signage/panels.
 *
 * One linear scale drives every TextSprite (labels.ts multiplies its
 * line height and width cap by it), so no box can quietly stay giant:
 * 0.68 linear ≈ 46% of the previous area. The comfort label-scale
 * setting still multiplies on top of this.
 */

export const DESCRIPTION_BOX_LINEAR_SCALE = 0.68;
export const DESCRIPTION_BOX_AREA_SCALE =
  DESCRIPTION_BOX_LINEAR_SCALE * DESCRIPTION_BOX_LINEAR_SCALE;

/** Effective (post-shrink) line heights in metres, for tests/docs. */
export const DESCRIPTION_BOX_LINE_HEIGHTS = {
  hover: 0.12 * DESCRIPTION_BOX_LINEAR_SCALE,
  wrist: 0.075 * DESCRIPTION_BOX_LINEAR_SCALE,
  objective: 0.09 * DESCRIPTION_BOX_LINEAR_SCALE,
  toast: 0.26 * DESCRIPTION_BOX_LINEAR_SCALE,
  narrative: 0.27 * DESCRIPTION_BOX_LINEAR_SCALE,
  status: 0.3 * DESCRIPTION_BOX_LINEAR_SCALE,
  wheelItem: 0.07 * DESCRIPTION_BOX_LINEAR_SCALE,
  wheelTitle: 0.09 * DESCRIPTION_BOX_LINEAR_SCALE,
  ledgerTool: 0.11 * DESCRIPTION_BOX_LINEAR_SCALE,
  report: 0.07 * DESCRIPTION_BOX_LINEAR_SCALE,
  saveChoice: 0.1 * DESCRIPTION_BOX_LINEAR_SCALE,
  ghost: 0.16 * DESCRIPTION_BOX_LINEAR_SCALE,
} as const;

export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

/**
 * Anchor for a description box at the exact ray hit point, nudged a
 * little toward the viewer so the sprite never clips into the wall,
 * and lifted so the box's lower edge sits at the touch point.
 */
export function anchorAtHitPoint(
  hit: Vec3Like,
  viewer: Vec3Like,
  opts: { towardViewer?: number; lift?: number } = {},
): Vec3Like {
  const toward = opts.towardViewer ?? 0.07;
  const lift = opts.lift ?? 0;
  let dx = viewer.x - hit.x;
  let dy = viewer.y - hit.y;
  let dz = viewer.z - hit.z;
  const len = Math.hypot(dx, dy, dz);
  if (len < 1e-6) {
    dx = 0;
    dy = 0;
    dz = 1;
  } else {
    dx /= len;
    dy /= len;
    dz /= len;
  }
  return {
    x: hit.x + dx * toward,
    y: hit.y + dy * toward + lift,
    z: hit.z + dz * toward,
  };
}

/**
 * Smooth anchor follow: exponential approach with a hard speed cap so
 * the box glides after the aim point without jitter or lagging
 * streaks; snaps when the target jumps far (new target).
 */
export function smoothAnchor(
  current: Vec3Like,
  target: Vec3Like,
  dt: number,
  opts: { maxSpeed?: number; snapDistance?: number } = {},
): Vec3Like {
  const maxSpeed = opts.maxSpeed ?? 7;
  const snapDistance = opts.snapDistance ?? 2.5;
  const dx = target.x - current.x;
  const dy = target.y - current.y;
  const dz = target.z - current.z;
  const dist = Math.hypot(dx, dy, dz);
  if (dist > snapDistance || dt <= 0) return { ...target };
  const k = Math.min(1, dt * 18);
  let stepX = dx * k;
  let stepY = dy * k;
  let stepZ = dz * k;
  const stepLen = Math.hypot(stepX, stepY, stepZ);
  const cap = maxSpeed * dt;
  if (stepLen > cap && stepLen > 1e-9) {
    const s = cap / stepLen;
    stepX *= s;
    stepY *= s;
    stepZ *= s;
  }
  return { x: current.x + stepX, y: current.y + stepY, z: current.z + stepZ };
}

/**
 * Ray vs axis-aligned box (slab method). Returns the entry point —
 * the exact spot the ray touches the wall/object — or null. Shared
 * by the VR controller rays and the desktop mouse ray so anchoring
 * is identical on both. (Hover/press detection itself stays with
 * IWSDK RayInteractable; this only locates the touch point.)
 */
export function rayBoxHit(
  origin: Vec3Like,
  direction: Vec3Like,
  min: Vec3Like,
  max: Vec3Like,
): Vec3Like | null {
  let tMin = 0;
  let tMax = Number.POSITIVE_INFINITY;
  const axes: Array<[number, number, number, number]> = [
    [origin.x, direction.x, min.x, max.x],
    [origin.y, direction.y, min.y, max.y],
    [origin.z, direction.z, min.z, max.z],
  ];
  for (const [o, d, lo, hi] of axes) {
    if (Math.abs(d) < 1e-9) {
      if (o < lo || o > hi) return null;
      continue;
    }
    let t1 = (lo - o) / d;
    let t2 = (hi - o) / d;
    if (t1 > t2) [t1, t2] = [t2, t1];
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return null;
  }
  if (!Number.isFinite(tMin)) return null;
  return {
    x: origin.x + direction.x * tMin,
    y: origin.y + direction.y * tMin,
    z: origin.z + direction.z * tMin,
  };
}
