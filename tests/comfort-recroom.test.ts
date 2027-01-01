/**
 * Comfort pass (2027-01-01, Joseph): nothing floating in front of
 * the eyes, wisp avatar removed, Rec Room movement. Pure-logic
 * coverage for the watch gesture, low-periphery panels, walking,
 * 180° quick turn, and locomotion settings migration.
 */
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SETTINGS,
  locomotionAllowsTeleport,
  locomotionAllowsWalk,
  nextLocomotionMode,
  normalizeSettings,
} from '../src/game/settings.js';
import { lowPeripheryAnchor, walkVelocity, watchRaised } from '../src/scene/comfortUi.js';
import { initialQuickTurnState, quickTurnStep } from '../src/scene/turning.js';

describe('wrist watch: read only when raised and turned to face', () => {
  const head = { x: 0, y: 1.6, z: 0 };

  it('raised wrist facing the head reads; hip/resting wrist does not', () => {
    // Wrist up in front of chest, watch face turned toward head.
    expect(watchRaised(head, { x: -0.25, y: 1.25, z: -0.4 }, { x: 0.4, y: 0.6, z: 0.7 })).toBe(
      true,
    );
    // Arm down by the hip.
    expect(watchRaised(head, { x: -0.35, y: 0.75, z: -0.05 }, { x: 0, y: 1, z: 0 })).toBe(false);
    // Raised but face turned away (palm-out pointing).
    expect(watchRaised(head, { x: -0.25, y: 1.15, z: -0.55 }, { x: 0, y: -0.2, z: -1 })).toBe(
      false,
    );
    // Too far / too close to read.
    expect(watchRaised(head, { x: 0, y: 1.4, z: -1.4 }, { x: 0, y: 0.5, z: 1 })).toBe(false);
    expect(watchRaised(head, { x: 0, y: 1.55, z: -0.08 }, { x: 0, y: 0, z: 1 })).toBe(false);
  });

  it('on-demand panels anchor low, in front, never at eye line', () => {
    const anchor = lowPeripheryAnchor(head, { x: 0, y: 0, z: -1 });
    expect(anchor.z).toBeLessThan(-1);
    expect(anchor.y).toBeLessThan(head.y - 0.35);
    expect(anchor.y).toBeGreaterThan(0.3);
    // Facing east anchors east; pitch in forward is flattened.
    const east = lowPeripheryAnchor(head, { x: 1, y: -0.8, z: 0 }, { distance: 1.25 });
    expect(east.x).toBeCloseTo(1.25);
    expect(east.z).toBeCloseTo(0);
  });
});

describe('Rec Room walking: head-relative, proportional, sprint', () => {
  it('stick up walks where you look; sideways strafes; deadzone rests', () => {
    const fwd = walkVelocity(0, -1, 0); // yaw 0 looks along -Z
    expect(fwd.z).toBeLessThan(-3);
    expect(Math.abs(fwd.x)).toBeLessThan(0.01);
    const strafe = walkVelocity(1, 0, 0);
    expect(strafe.x).toBeGreaterThan(3);
    expect(Math.abs(strafe.z)).toBeLessThan(0.01);
    expect(walkVelocity(0.05, -0.05, 0).magnitude).toBe(0);
    // Gentle push = slow walk; sprint multiplies.
    const gentle = walkVelocity(0, -0.4, 0);
    expect(Math.abs(gentle.z)).toBeLessThan(Math.abs(fwd.z) * 0.5);
    const sprint = walkVelocity(0, -1, 0, { sprint: true });
    expect(Math.abs(sprint.z)).toBeGreaterThan(Math.abs(fwd.z) * 1.4);
    // Turned 180°: stick up walks +Z.
    expect(walkVelocity(0, -1, Math.PI).z).toBeGreaterThan(3);
  });
});

describe('180° quick turn: flick down, edge-triggered, re-arms', () => {
  it('fires once per flick and needs centring to fire again', () => {
    let step = quickTurnStep(initialQuickTurnState(), 0.9);
    expect(step.deltaRad).toBeCloseTo(Math.PI);
    step = quickTurnStep(step.state, 0.95); // held down: no spin
    expect(step.deltaRad).toBe(0);
    step = quickTurnStep(step.state, 0.1); // centre: re-arm
    expect(step.deltaRad).toBe(0);
    step = quickTurnStep(step.state, 0.85);
    expect(step.deltaRad).toBeCloseTo(Math.PI);
    // Partial push never fires.
    expect(quickTurnStep(initialQuickTurnState(), 0.5).deltaRad).toBe(0);
  });
});

describe('locomotion settings: teleport/walk/both + legacy smooth', () => {
  it('defaults to teleport; cycle visits all three', () => {
    expect(DEFAULT_SETTINGS.locomotionMode).toBe('teleport');
    expect(nextLocomotionMode('teleport')).toBe('walk');
    expect(nextLocomotionMode('walk')).toBe('both');
    expect(nextLocomotionMode('both')).toBe('teleport');
    expect(locomotionAllowsTeleport('walk')).toBe(false);
    expect(locomotionAllowsTeleport('both')).toBe(true);
    expect(locomotionAllowsWalk('teleport')).toBe(false);
    expect(locomotionAllowsWalk('both')).toBe(true);
  });

  it('legacy smooth saves load as walk; garbage loads as teleport', () => {
    expect(normalizeSettings({ locomotionMode: 'smooth' }).locomotionMode).toBe('walk');
    expect(normalizeSettings({ locomotionMode: 'both' }).locomotionMode).toBe('both');
    expect(normalizeSettings({ locomotionMode: 'fly' }).locomotionMode).toBe('teleport');
    expect(normalizeSettings(null).locomotionMode).toBe('teleport');
  });
});
