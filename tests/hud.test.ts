/**
 * Description HUD (2027-01-01, Joseph: "Make all description boxes
 * a hud on the player screen"). Pure-model coverage: priority
 * routing, expiry/fade, truncation, head-follow lag/deadzone,
 * placement size, label-scale, and no world description sprites
 * for the covered categories (source scan).
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  HUD_DISTANCE_M,
  HUD_DROP_RAD,
  HUD_LINE_HEIGHT_M,
  HUD_MAX_WIDTH_M,
  HudFollower,
  HudModel,
  hudScaleFactor,
  hudWorldPosition,
} from '../src/scene/hud.js';

describe('HUD routing + priority', () => {
  it('dialogue > refusal > hover > toast > objective > status, footers stacked', () => {
    const hud = new HudModel();
    hud.set('status', 'BUILD · Mana 40', 0);
    hud.set('objective', 'Dig a corridor', 0);
    hud.set('toast', 'Saved', 0);
    hud.set('hover', 'Pull trigger to dig — 10 mana', 0);
    let frame = hud.compose(0);
    expect(frame.lines.map((l) => l.category)).toEqual(['hover', 'objective', 'status']);

    hud.set('refusal', 'Cannot dig — need 4 more mana', 0);
    frame = hud.compose(0);
    expect(frame.lines[0].category).toBe('refusal');

    hud.set('dialogue', 'Maud: “Filed under assets.”', 0);
    frame = hud.compose(0);
    expect(frame.lines.map((l) => l.category)).toEqual(['dialogue', 'objective', 'status']);
    expect(frame.text).toContain('Maud');
  });

  it('one entry per category: newer text replaces, never duplicates', () => {
    const hud = new HudModel();
    hud.set('toast', 'first', 0);
    hud.set('toast', 'second', 1);
    const frame = hud.compose(1);
    expect(frame.lines).toHaveLength(1);
    expect(frame.text).toContain('second');
    expect(frame.text).not.toContain('first');
  });

  it('transient entries expire and fade; persistent footer remains', () => {
    const hud = new HudModel();
    hud.set('objective', 'Grow teeth', 0);
    hud.set('toast', 'Party entering', 0, 6);
    expect(hud.compose(5.5).opacity).toBeLessThan(0.96); // fading
    expect(hud.compose(5.5, { reducedFlashing: true }).opacity).toBe(0.96);
    const after = hud.compose(7);
    expect(after.lines.map((l) => l.category)).toEqual(['objective']);
    hud.clear('objective');
    expect(hud.compose(7).opacity).toBe(0); // nothing to describe: hidden
  });

  it('hover clears when aim leaves; long text truncates plainly', () => {
    const hud = new HudModel();
    hud.set('hover', 'x'.repeat(400), 0);
    const frame = hud.compose(0);
    expect(frame.text.length).toBeLessThan(150);
    expect(frame.text.endsWith('…')).toBe(true);
    hud.clear('hover');
    expect(hud.compose(0).lines).toHaveLength(0);
  });
});

describe('HUD placement: small, low, lag + deadzone follow', () => {
  it('angular size is small and dropped below centre', () => {
    expect(HUD_DISTANCE_M).toBeGreaterThanOrEqual(1.2);
    expect(HUD_DISTANCE_M).toBeLessThanOrEqual(1.5);
    const widthDeg = (2 * Math.atan(HUD_MAX_WIDTH_M / 2 / HUD_DISTANCE_M) * 180) / Math.PI;
    expect(widthDeg).toBeLessThan(35);
    expect(HUD_LINE_HEIGHT_M).toBeLessThan(0.05);
    expect(HUD_DROP_RAD).toBeGreaterThan(0.3); // low in view
    const pos = hudWorldPosition({ x: 0, y: 1.6, z: 0 }, 0, 0);
    expect(pos.z).toBeLessThan(-1.1);
    expect(pos.y).toBeLessThan(1.6 - 0.4);
  });

  it('deadzone holds still, larger turns lag, huge jumps snap', () => {
    const f = new HudFollower();
    expect(f.follow(0, 0, 1 / 72)).toEqual({ yaw: 0, pitch: 0 });
    // Inside deadzone: no swim.
    expect(f.follow(0.03, 0.02, 1 / 72).yaw).toBe(0);
    // Real turn: eases after, does not teleport onto the head.
    const step = f.follow(0.6, 0, 1 / 72);
    expect(step.yaw).toBeGreaterThan(0);
    expect(step.yaw).toBeLessThan(0.6);
    // Converges near head minus deadzone.
    let out = step;
    for (let i = 0; i < 240; i++) out = f.follow(0.6, 0, 1 / 72);
    expect(Math.abs(out.yaw - 0.6)).toBeLessThan(0.08);
    // Teleport-scale jump re-centres immediately.
    expect(f.follow(2.5, 0, 1 / 72).yaw).toBe(2.5);
  });

  it('label-scale comfort setting scales the HUD (clamped)', () => {
    expect(hudScaleFactor(1)).toBe(1);
    expect(hudScaleFactor(1.5)).toBe(1.5);
    expect(hudScaleFactor(9)).toBe(2);
    expect(hudScaleFactor(0.1)).toBe(0.5);
    expect(hudScaleFactor(Number.NaN)).toBe(1);
  });
});

describe('no world description sprites for covered categories', () => {
  const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

  it('hover/dialogue/toast/objective/status have no world sprites left', () => {
    const controls = read('../src/scene/inWorldControls.ts');
    const scene = read('../src/scene/dungeonScene.ts');
    const arc = read('../src/scene/arcTeleportVisual.ts');
    for (const banned of [
      'this.hoverLabel',
      'this.contextPrompt',
      'this.watchToast',
      'this.toastLabel',
      'buildToastLabel',
      'ghostIdleLabel({',
    ]) {
      expect(controls).not.toContain(banned);
    }
    for (const banned of [
      'this.statusLabel',
      'this.narrativeLabel',
      'this.toastLabel',
      'this.partyIndicatorLabel',
      'GUILD INSPECTOR',
      '⚔ RIVAL',
    ]) {
      expect(scene).not.toContain(banned);
    }
    expect(arc).not.toContain('makeTextSprite');
    // Routing exists instead: HUD model + description sink.
    expect(controls).toContain('new HudModel()');
    expect(controls).toContain('new DomHud()');
    expect(scene).toContain("descriptionSink?.('dialogue'");
    expect(scene).toContain("descriptionSink?.('toast'");
  });

  it('desktop/VR parity: one model text drives sprite and DOM panel', () => {
    const hud = new HudModel();
    hud.set('hover', 'Wall — dig beyond, 10 mana', 0);
    hud.set('status', 'BUILD · Mana 12', 0);
    expect(hud.compose(0).text).toContain('Wall');
    // VR sprite and DomHud both render frame.text verbatim.
    const controls = read('../src/scene/inWorldControls.ts');
    expect(controls).toContain('this.hudLabel.setText(frame.text)');
    expect(controls).toContain('this.domHud?.update(frame');
  });
});
