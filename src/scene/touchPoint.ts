/**
 * Ray touch-point helpers (pure, no Three/DOM).
 *
 * Descriptions are edge-HUD text now (hud.ts); these helpers locate
 * the exact point a ray touches a wall/object, used for room-menu
 * placement at the touched wall.
 */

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
