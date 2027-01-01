/**
 * Comfort UI placement (2027-01-01, Joseph: "I dislike it when things
 * float right in front of my eyes").
 *
 * Pure geometry only — no Three.js — so the rules are unit-testable:
 *
 * - Persistent information (objective, mode/resources, latest toast)
 *   lives on a Rec Room-style wrist watch and is only readable while
 *   the wrist is raised and turned toward the face.
 * - On-demand panels (ledger, save choice, test report) open once at
 *   a low-periphery anchor and stay in the world; they never follow
 *   the head or sit in central vision.
 * - Hover/description boxes stay at the ray touch point (existing
 *   descriptionBox.ts behaviour, unchanged).
 */

export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

function sub(a: Vec3Like, b: Vec3Like): Vec3Like {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

function length(v: Vec3Like): number {
  return Math.hypot(v.x, v.y, v.z);
}

function normalize(v: Vec3Like): Vec3Like {
  const len = length(v);
  if (len < 1e-9) return { x: 0, y: 0, z: -1 };
  return { x: v.x / len, y: v.y / len, z: v.z / len };
}

function dot(a: Vec3Like, b: Vec3Like): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

/**
 * Is the wrist watch raised and turned toward the face?
 *
 * `watchNormal` is the world direction the watch face points (the
 * controller grip-space up axis, roughly the back of the wrist).
 * Rec Room's gesture is "rotate your wrist to face you", so we ask
 * for: watch within comfortable reading distance, not down by the
 * hip, and its face turned at least partly toward the head. A wrist
 * held high in front of the chest also counts even if the normal is
 * imperfect, because headset pose tracking varies.
 */
export function watchRaised(head: Vec3Like, wrist: Vec3Like, watchNormal: Vec3Like): boolean {
  const toHead = sub(head, wrist);
  const dist = length(toHead);
  if (dist < 0.18 || dist > 1.05) return false;
  // Down by the hip / resting at the side: not reading the watch.
  if (wrist.y < head.y - 0.72) return false;
  const facing = dot(normalize(watchNormal), normalize(toHead));
  if (facing > 0.22) return true;
  // Raised high and close: the player is clearly looking at it even
  // if the grip-space normal estimate is off.
  return wrist.y > head.y - 0.38 && dist < 0.75 && facing > -0.15;
}

/**
 * Anchor for an on-demand panel: in front of the player but well
 * below eye line (low periphery), captured once when the panel
 * opens. The panel then stays world-anchored — turning the head
 * looks away from it, exactly like a physical board.
 */
export function lowPeripheryAnchor(
  head: Vec3Like,
  forward: Vec3Like,
  opts: { distance?: number; drop?: number; side?: number } = {},
): Vec3Like {
  const distance = opts.distance ?? 1.25;
  const drop = opts.drop ?? 0.48;
  const side = opts.side ?? 0;
  const flat = normalize({ x: forward.x, y: 0, z: forward.z });
  // Right-hand side vector for the optional lateral offset.
  const right = { x: -flat.z, y: 0, z: flat.x };
  return {
    x: head.x + flat.x * distance + right.x * side,
    y: Math.max(0.35, head.y - drop),
    z: head.z + flat.z * distance + right.z * side,
  };
}

/**
 * Walk velocity from a thumbstick, head-relative (Rec Room walking):
 * stick up = walk where you look, stick sideways = strafe. Small
 * deflections are deadzoned; magnitude is proportional so a gentle
 * push walks slowly. No head-bob is ever added on top of this.
 */
export function walkVelocity(
  stickX: number,
  stickY: number,
  headYawRad: number,
  opts: { speed?: number; sprint?: boolean; deadzone?: number } = {},
): { x: number; z: number; magnitude: number } {
  const deadzone = opts.deadzone ?? 0.18;
  const raw = Math.hypot(stickX, stickY);
  if (raw < deadzone) return { x: 0, z: 0, magnitude: 0 };
  const magnitude = Math.min(1, (raw - deadzone) / (1 - deadzone));
  const speed = (opts.speed ?? 3.2) * (opts.sprint ? 1.6 : 1);
  // Head forward on the ground plane; yaw 0 looks along -Z.
  const fx = -Math.sin(headYawRad);
  const fz = -Math.cos(headYawRad);
  const rx = Math.cos(headYawRad);
  const rz = -Math.sin(headYawRad);
  const forwardAmt = -stickY / raw;
  const strafeAmt = stickX / raw;
  return {
    x: (fx * forwardAmt + rx * strafeAmt) * magnitude * speed,
    z: (fz * forwardAmt + rz * strafeAmt) * magnitude * speed,
    magnitude,
  };
}
