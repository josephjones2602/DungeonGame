import { describe, expect, it } from 'vitest';
import {
  anchorAtHitPoint,
  DESCRIPTION_BOX_AREA_SCALE,
  DESCRIPTION_BOX_LINE_HEIGHTS,
  DESCRIPTION_BOX_LINEAR_SCALE,
  rayBoxHit,
  smoothAnchor,
} from '../src/scene/descriptionBox.js';
import { MENU_SCALE, STAT_PANEL_SIZE, WHEEL_RADIUS } from '../src/scene/modes.js';

describe('description boxes: much smaller', () => {
  it('every box shrinks to ~40-50% of its previous area', () => {
    expect(DESCRIPTION_BOX_LINEAR_SCALE).toBeGreaterThanOrEqual(0.63);
    expect(DESCRIPTION_BOX_LINEAR_SCALE).toBeLessThanOrEqual(0.71);
    expect(DESCRIPTION_BOX_AREA_SCALE).toBeGreaterThanOrEqual(0.4);
    expect(DESCRIPTION_BOX_AREA_SCALE).toBeLessThanOrEqual(0.5);
    // Spot-check effective line heights vs the old authored sizes.
    expect(DESCRIPTION_BOX_LINE_HEIGHTS.hover).toBeCloseTo(0.12 * 0.68);
    expect(DESCRIPTION_BOX_LINE_HEIGHTS.narrative).toBeLessThan(0.27 * 0.7);
    expect(DESCRIPTION_BOX_LINE_HEIGHTS.toast).toBeLessThan(0.26 * 0.7);
    expect(DESCRIPTION_BOX_LINE_HEIGHTS.objective).toBeLessThan(0.09 * 0.7);
  });

  it('ledger panel and wheel ring are about half their old area', () => {
    expect(STAT_PANEL_SIZE.w * STAT_PANEL_SIZE.h).toBeLessThan(0.78 * 0.98 * 0.55);
    expect(MENU_SCALE).toBeLessThan(0.7);
    expect(WHEEL_RADIUS).toBeLessThan(0.52 * 0.7);
  });
});

describe('description boxes: anchored at the touch point', () => {
  it('rayBoxHit returns the exact wall touch point (VR + desktop share it)', () => {
    // Wall proxy: 6m wide, 4.5m tall, thin, centred at z=-3.
    const min = { x: -3, y: 0, z: -3.1 };
    const max = { x: 3, y: 4.5, z: -2.9 };
    const hit = rayBoxHit({ x: 1, y: 2, z: 2 }, { x: 0, y: 0, z: -1 }, min, max);
    expect(hit).not.toBeNull();
    expect(hit?.x).toBeCloseTo(1);
    expect(hit?.y).toBeCloseTo(2);
    expect(hit?.z).toBeCloseTo(-2.9); // front face of the wall
    // Aiming higher on the same wall moves the touch point up with it.
    const high = rayBoxHit({ x: -2, y: 4, z: 2 }, { x: 0, y: 0, z: -1 }, min, max);
    expect(high?.x).toBeCloseTo(-2);
    expect(high?.y).toBeCloseTo(4);
    // Missing the wall entirely: no anchor.
    expect(rayBoxHit({ x: 9, y: 2, z: 2 }, { x: 0, y: 0, z: -1 }, min, max)).toBeNull();
    expect(rayBoxHit({ x: 0, y: 2, z: 2 }, { x: 0, y: 1, z: 0 }, min, max)).toBeNull();
  });

  it('anchor sits at the hit point, nudged toward the viewer, lifted by half the box', () => {
    const hit = { x: 1, y: 2, z: -2.9 };
    const viewer = { x: 1, y: 2, z: 2 };
    const anchor = anchorAtHitPoint(hit, viewer, { towardViewer: 0.07, lift: 0.1 });
    expect(anchor.x).toBeCloseTo(1);
    expect(anchor.y).toBeCloseTo(2.1);
    expect(anchor.z).toBeCloseTo(-2.83); // off the wall face, toward viewer
    // Degenerate viewer==hit still returns a finite anchor.
    const same = anchorAtHitPoint(hit, hit, {});
    expect(Number.isFinite(same.x + same.y + same.z)).toBe(true);
  });

  it('smoothAnchor follows without jitter, caps speed, snaps on target jump', () => {
    const start = { x: 0, y: 2, z: -2.9 };
    const near = { x: 0.3, y: 2.1, z: -2.9 };
    const step = smoothAnchor(start, near, 1 / 72);
    // Moves toward the target but does not teleport onto it.
    expect(step.x).toBeGreaterThan(0);
    expect(step.x).toBeLessThan(near.x);
    // Speed cap: one frame never moves more than maxSpeed*dt.
    const far = { x: 2, y: 2, z: -2.9 };
    const capped = smoothAnchor(start, far, 1 / 72, { maxSpeed: 7 });
    expect(Math.hypot(capped.x - start.x, capped.y - start.y)).toBeLessThanOrEqual(7 / 72 + 1e-9);
    // A jump beyond snap distance (new target) snaps immediately.
    const jumped = smoothAnchor(start, { x: 9, y: 2, z: 9 }, 1 / 72);
    expect(jumped).toEqual({ x: 9, y: 2, z: 9 });
    // Converges onto a steady target.
    let pos = start;
    for (let i = 0; i < 120; i++) pos = smoothAnchor(pos, near, 1 / 72);
    expect(Math.hypot(pos.x - near.x, pos.y - near.y, pos.z - near.z)).toBeLessThan(0.01);
  });
});
