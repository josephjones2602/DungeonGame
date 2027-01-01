import { describe, expect, it } from 'vitest';
import { vrContextPrompt } from '../src/scene/editAffordances.js';
import {
  initialTurnState,
  rotateRigAroundHead,
  TURN_REPEAT_MS,
  TURN_THRESHOLD,
  turnStep,
} from '../src/scene/turning.js';

const DEG = Math.PI / 180;

describe('joystick turning', () => {
  it('snap-turns at a reachable threshold, stick right = turn right', () => {
    expect(TURN_THRESHOLD).toBeLessThanOrEqual(0.7);
    const right = turnStep(initialTurnState(), 0.65, 30, 1000, 0.016);
    expect(right.snapped).toBe(true);
    expect(right.deltaRad).toBeCloseTo(-30 * DEG);
    const left = turnStep(initialTurnState(), -0.65, 30, 1000, 0.016);
    expect(left.deltaRad).toBeCloseTo(30 * DEG);
    // Below threshold: nothing.
    expect(turnStep(initialTurnState(), 0.5, 30, 1000, 0.016).deltaRad).toBe(0);
  });

  it('holding the stick repeats at a comfortable cadence', () => {
    let state = initialTurnState();
    let steps = 0;
    for (let t = 0; t <= 1000; t += 16) {
      const step = turnStep(state, 0.9, 30, t, 0.016);
      state = step.state;
      if (step.snapped) steps++;
    }
    // Immediate step + repeats every TURN_REPEAT_MS: ~4 in a second,
    // enough to turn around (6 x 30°) in about 1.5s of holding.
    expect(steps).toBeGreaterThanOrEqual(3);
    expect(steps).toBeLessThanOrEqual(5);
    expect(TURN_REPEAT_MS).toBeLessThanOrEqual(350);
  });

  it('re-arms after centring and turns the other way immediately', () => {
    let step = turnStep(initialTurnState(), 0.9, 45, 0, 0.016);
    expect(step.snapped).toBe(true);
    step = turnStep(step.state, 0.1, 45, 50, 0.016);
    expect(step.deltaRad).toBe(0);
    step = turnStep(step.state, -0.9, 45, 100, 0.016);
    expect(step.snapped).toBe(true);
    expect(step.deltaRad).toBeCloseTo(45 * DEG);
    // Direction flip without centring also fires immediately.
    step = turnStep(step.state, 0.9, 45, 150, 0.016);
    expect(step.snapped).toBe(true);
  });

  it('smooth mode (0°) turns continuously, proportional, with deadzone', () => {
    expect(turnStep(initialTurnState(), 0.1, 0, 0, 0.1).deltaRad).toBe(0);
    const full = turnStep(initialTurnState(), 1, 0, 0, 0.5);
    expect(full.deltaRad).toBeCloseTo(-45 * DEG); // 90°/s for 0.5s, right
    const half = turnStep(initialTurnState(), -0.625, 0, 0, 0.5);
    expect(half.deltaRad).toBeGreaterThan(0);
    expect(Math.abs(half.deltaRad)).toBeLessThan(Math.abs(full.deltaRad));
  });

  it('rotates the rig around the head, not the play-space origin', () => {
    const rig = { position: { x: 10, z: 10 }, rotation: { y: 0 } };
    const head = { x: 11, z: 10 }; // standing 1m east of rig origin
    rotateRigAroundHead(rig, head, Math.PI / 2);
    expect(rig.rotation.y).toBeCloseTo(Math.PI / 2);
    // Head world position is invariant: rig moved so head stays put.
    // Head local offset (1,0) rotated by +90° yaw becomes (0,-1)... in
    // rig space the head offset rotates with the rig, so new rig pos
    // must satisfy rig + R(yaw)*(1,0) = head.
    const yaw = rig.rotation.y;
    const headAfter = {
      x: rig.position.x + Math.cos(yaw) * 1 + Math.sin(yaw) * 0,
      z: rig.position.z - Math.sin(yaw) * 1 + Math.cos(yaw) * 0,
    };
    expect(headAfter.x).toBeCloseTo(head.x);
    expect(headAfter.z).toBeCloseTo(head.z);
  });

  it('teaches turning in the VR context prompt before teleporting', () => {
    const prompt = vrContextPrompt({
      wheelOpened: false,
      dug: true,
      teleported: false,
      turned: false,
      secondsInVr: 30,
    });
    expect(prompt).toMatch(/dominant stick sideways/i);
    expect(prompt).toMatch(/180/);
  });
});
