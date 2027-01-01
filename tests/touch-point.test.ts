import { describe, expect, it } from 'vitest';
import { LABEL_LINEAR_SCALE } from '../src/scene/labels.js';
import { MENU_SCALE, STAT_PANEL_SIZE, WHEEL_RADIUS } from '../src/scene/modes.js';
import { anchorAtHitPoint, rayBoxHit } from '../src/scene/touchPoint.js';

describe('description boxes: much smaller', () => {
  it('label sprites shrink to ~40-50% of their previous area', () => {
    expect(LABEL_LINEAR_SCALE).toBeGreaterThanOrEqual(0.63);
    expect(LABEL_LINEAR_SCALE).toBeLessThanOrEqual(0.71);
    expect(LABEL_LINEAR_SCALE * LABEL_LINEAR_SCALE).toBeGreaterThanOrEqual(0.4);
    expect(LABEL_LINEAR_SCALE * LABEL_LINEAR_SCALE).toBeLessThanOrEqual(0.5);
  });

  it('ledger panel and wheel ring are about half their old area', () => {
    expect(STAT_PANEL_SIZE.w * STAT_PANEL_SIZE.h).toBeLessThan(0.78 * 0.98 * 0.55);
    expect(MENU_SCALE).toBeLessThan(0.7);
    expect(WHEEL_RADIUS).toBeLessThan(0.52 * 0.7);
  });
});

describe('touch point: ray hit + menu anchor', () => {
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
});
