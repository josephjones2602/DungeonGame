/**
 * Joystick turning: one scheme everywhere in VR.
 *
 * Rec Room scheme: the DOMINANT thumbstick sideways turns the
 * player — dungeon, adventurer body, guest, possessed boss alike —
 * and flicking it fully down is a 180° quick turn. The off-hand
 * stick walks. While arc-aiming, dominant sideways sets landing
 * facing instead.
 *
 * Snap mode (comfort setting 15/30/45°): push past the threshold to
 * turn one step immediately; keep holding to repeat at a comfortable
 * cadence; release toward centre to re-arm. Smooth mode (0°):
 * continuous turn proportional to stick deflection.
 *
 * Pure logic, unit-tested in tests/movement-turning.test.ts.
 */

/** Deflection that starts a snap turn (was 0.85 — too hard to hit). */
export const TURN_THRESHOLD = 0.6;
/** Deflection below which the snap re-arms for the next flick. */
export const TURN_REARM = 0.35;
/** Repeat cadence while the stick stays held sideways, ms. */
export const TURN_REPEAT_MS = 300;
/** Smooth-turn speed at full deflection, degrees/second. */
export const SMOOTH_TURN_DEG_PER_SEC = 90;

export interface TurnState {
  /** Side currently held (-1 left, 0 centred, 1 right). */
  heldSide: -1 | 0 | 1;
  /** Timestamp (ms) of the last snap step. */
  lastStepAt: number;
}

export function initialTurnState(): TurnState {
  return { heldSide: 0, lastStepAt: -Infinity };
}

export interface TurnStep {
  state: TurnState;
  /** Radians to add to rig rotation.y (stick right = turn right = negative). */
  deltaRad: number;
  /** True when this step is a discrete snap (for haptics/logging). */
  snapped: boolean;
}

/**
 * Advance turning one frame.
 * @param stickX off-hand stick X (-1..1)
 * @param snapDegrees comfort setting; 0 = smooth continuous turn
 * @param nowMs monotonic timestamp
 * @param dtSec frame delta (smooth mode)
 */
export function turnStep(
  state: TurnState,
  stickX: number,
  snapDegrees: number,
  nowMs: number,
  dtSec: number,
): TurnStep {
  const x = Math.max(-1, Math.min(1, Number.isFinite(stickX) ? stickX : 0));
  if (snapDegrees <= 0) {
    // Smooth: deadzone, then proportional. Stick right turns right.
    const mag = Math.abs(x);
    if (mag < 0.25) return { state: initialTurnState(), deltaRad: 0, snapped: false };
    const scaled = ((mag - 0.25) / 0.75) * Math.sign(x);
    const deltaRad = ((-scaled * SMOOTH_TURN_DEG_PER_SEC * Math.PI) / 180) * Math.max(0, dtSec);
    return {
      state: { heldSide: x > 0 ? 1 : -1, lastStepAt: nowMs },
      deltaRad,
      snapped: false,
    };
  }
  const side: -1 | 0 | 1 = x > TURN_THRESHOLD ? 1 : x < -TURN_THRESHOLD ? -1 : 0;
  if (side === 0) {
    // Re-arm only once the stick comes back near centre, so a held
    // stick repeats but a wobbling one does not double-fire.
    const heldSide = Math.abs(x) < TURN_REARM ? 0 : state.heldSide;
    return { state: { heldSide, lastStepAt: state.lastStepAt }, deltaRad: 0, snapped: false };
  }
  const freshFlick = state.heldSide !== side;
  const repeatDue = nowMs - state.lastStepAt >= TURN_REPEAT_MS;
  if (!freshFlick && !repeatDue) {
    return { state, deltaRad: 0, snapped: false };
  }
  const deltaRad = (-side * snapDegrees * Math.PI) / 180;
  return { state: { heldSide: side, lastStepAt: nowMs }, deltaRad, snapped: true };
}

/**
 * Rotate a rig around the player's head (XZ), so snap-turning does
 * not swing the player sideways when they stand off-centre in their
 * play space. Mutates rig position + rotation.y; returns new yaw.
 */
export function rotateRigAroundHead(
  rig: { position: { x: number; z: number }; rotation: { y: number } },
  headWorld: { x: number; z: number },
  deltaRad: number,
): number {
  if (deltaRad !== 0) {
    const dx = rig.position.x - headWorld.x;
    const dz = rig.position.z - headWorld.z;
    const cos = Math.cos(deltaRad);
    const sin = Math.sin(deltaRad);
    rig.position.x = headWorld.x + dx * cos + dz * sin;
    rig.position.z = headWorld.z - dx * sin + dz * cos;
    rig.rotation.y += deltaRad;
  }
  return rig.rotation.y;
}

/** Rec Room quick turn: flick the turn stick fully down for 180°. */
export const QUICK_TURN_THRESHOLD = 0.72;
export const QUICK_TURN_REARM = 0.4;

export interface QuickTurnState {
  armed: boolean;
}

export function initialQuickTurnState(): QuickTurnState {
  return { armed: true };
}

/**
 * Edge-triggered 180° turn from a downward stick flick. Fires once
 * per flick; the stick must come back toward centre to re-arm, so
 * holding it down does not spin the player repeatedly.
 */
export function quickTurnStep(
  state: QuickTurnState,
  stickY: number,
): { state: QuickTurnState; deltaRad: number } {
  if (stickY < QUICK_TURN_REARM) {
    return { state: { armed: true }, deltaRad: 0 };
  }
  if (state.armed && stickY >= QUICK_TURN_THRESHOLD) {
    return { state: { armed: false }, deltaRad: Math.PI };
  }
  return { state, deltaRad: 0 };
}
