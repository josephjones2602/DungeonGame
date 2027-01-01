/**
 * Real edge HUD (2027-01-01, Joseph: "Make the hud a real hud.
 * Put it on the edges as text with a see through background").
 * Pure-model coverage: edge zone assignment, priority within zone,
 * independent expiry/fade, transparent background, centre-clear
 * placement math, label-scale, desktop/VR parity zones, and no
 * world description sprites for the covered categories.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  HUD_BACKGROUND,
  HUD_CATEGORY_ZONE,
  HUD_DISTANCE_M,
  HUD_DOM_ZONE_CSS,
  HUD_LINE_HEIGHT_M,
  HUD_ZONE_LAYOUT,
  HUD_ZONES,
  HudFollower,
  HudModel,
  hudScaleFactor,
  hudZoneWorldPosition,
} from '../src/scene/hud.js';

describe('edge zone assignment + priority within zone', () => {
  it('objective TL, toast TR, status BL, hover/dialogue BC, mode BR', () => {
    expect(HUD_CATEGORY_ZONE).toEqual({
      objective: 'topLeft',
      toast: 'topRight',
      status: 'bottomLeft',
      dialogue: 'bottomCenter',
      refusal: 'bottomCenter',
      hover: 'bottomCenter',
      mode: 'bottomRight',
    });
    const hud = new HudModel();
    hud.set('objective', 'Dig a corridor', 0);
    hud.set('toast', 'Saved', 0);
    hud.set('status', 'Mana 40 · LV 1', 0);
    hud.set('hover', 'Pull trigger to dig — 10 mana', 0);
    hud.set('mode', 'BUILD · Corridor', 0);
    const frame = hud.compose(0);
    expect(frame.zones.topLeft.text).toContain('Dig a corridor');
    expect(frame.zones.topRight.text).toContain('Saved');
    expect(frame.zones.bottomLeft.text).toContain('Mana 40');
    expect(frame.zones.bottomCenter.text).toContain('Pull trigger');
    expect(frame.zones.bottomRight.text).toContain('BUILD');
    // Every zone populated independently, none stacked/duplicated.
    for (const zone of HUD_ZONES) expect(frame.zones[zone].lines).toHaveLength(1);
  });

  it('bottom-centre priority: dialogue > refusal > hover, one line only', () => {
    const hud = new HudModel();
    hud.set('hover', 'Wall — dig beyond', 0);
    hud.set('refusal', 'Cannot dig — need 4 more mana', 0);
    expect(hud.compose(0).zones.bottomCenter.lines[0].category).toBe('refusal');
    hud.set('dialogue', 'Maud: “Filed under assets.”', 0);
    const frame = hud.compose(0);
    expect(frame.zones.bottomCenter.lines).toHaveLength(1);
    expect(frame.zones.bottomCenter.text).toContain('Maud');
    hud.clear('dialogue');
    expect(hud.compose(0).zones.bottomCenter.lines[0].category).toBe('refusal');
  });

  it('one entry per category: newer text replaces, never duplicates', () => {
    const hud = new HudModel();
    hud.set('toast', 'first', 0);
    hud.set('toast', 'second', 1);
    const frame = hud.compose(1);
    expect(frame.zones.topRight.lines).toHaveLength(1);
    expect(frame.zones.topRight.text).toContain('second');
    expect(frame.text).not.toContain('first');
  });

  it('zones expire/fade independently; persistent edges remain', () => {
    const hud = new HudModel();
    hud.set('objective', 'Grow teeth', 0);
    hud.set('toast', 'Party entering', 0, 6);
    const fading = hud.compose(5.5);
    expect(fading.zones.topRight.opacity).toBeLessThan(0.96);
    expect(fading.zones.topLeft.opacity).toBe(0.96); // unaffected
    expect(hud.compose(5.5, { reducedFlashing: true }).zones.topRight.opacity).toBe(0.96);
    const after = hud.compose(7);
    expect(after.zones.topRight.opacity).toBe(0);
    expect(after.zones.topLeft.text).toContain('Grow teeth');
    hud.clear('objective');
    expect(hud.compose(7).opacity).toBe(0); // nothing anywhere: hidden
  });

  it('hover clears when aim leaves; long text truncates plainly', () => {
    const hud = new HudModel();
    hud.set('hover', 'x'.repeat(400), 0);
    const frame = hud.compose(0);
    expect(frame.zones.bottomCenter.text.length).toBeLessThan(150);
    expect(frame.zones.bottomCenter.text.endsWith('…')).toBe(true);
    hud.clear('hover');
    expect(hud.compose(0).zones.bottomCenter.lines).toHaveLength(0);
  });
});

describe('transparent background, centre clear, edge placement', () => {
  it('see-through: no opaque panel fill anywhere in HUD surfaces', () => {
    expect(HUD_BACKGROUND).toBe('transparent');
    const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
    const hud = read('../src/scene/hud.ts');
    const controls = read('../src/scene/inWorldControls.ts');
    expect(hud).toContain('background:transparent');
    expect(hud).toContain('text-shadow');
    expect(hud).not.toMatch(/background:rgba/);
    expect(hud).not.toMatch(/border:1px/);
    expect(controls).toContain('background: HUD_BACKGROUND');
    expect(controls).toContain('textShadow: true');
  });

  it('zone centres are peripheral; inner edges stay clear of centre', () => {
    expect(HUD_DISTANCE_M).toBeGreaterThanOrEqual(1.2);
    expect(HUD_DISTANCE_M).toBeLessThanOrEqual(1.5);
    expect(HUD_LINE_HEIGHT_M).toBeLessThan(0.05);
    for (const zone of HUD_ZONES) {
      const layout = HUD_ZONE_LAYOUT[zone];
      const halfWidthRad = Math.atan(layout.maxWidthM / 2 / HUD_DISTANCE_M);
      if (zone === 'bottomCenter') {
        // Subtitle zone: well below centre vertically.
        expect(Math.abs(layout.pitchOffsetRad)).toBeGreaterThan(0.35);
      } else {
        // Corner zones: inner horizontal edge >15° from centre.
        expect(Math.abs(layout.yawOffsetRad) - halfWidthRad).toBeGreaterThan(0.26);
        expect(Math.abs(layout.pitchOffsetRad)).toBeGreaterThan(0.32);
      }
    }
    // Left/right/top/bottom actually land on their edges (yaw 0 = -z).
    const head = { x: 0, y: 1.6, z: 0 };
    expect(hudZoneWorldPosition(head, 0, 0, 'topLeft').x).toBeLessThan(-0.4);
    expect(hudZoneWorldPosition(head, 0, 0, 'topLeft').y).toBeGreaterThan(1.6 + 0.3);
    expect(hudZoneWorldPosition(head, 0, 0, 'topRight').x).toBeGreaterThan(0.4);
    expect(hudZoneWorldPosition(head, 0, 0, 'bottomLeft').y).toBeLessThan(1.6 - 0.3);
    const bc = hudZoneWorldPosition(head, 0, 0, 'bottomCenter');
    expect(Math.abs(bc.x)).toBeLessThan(0.01);
    expect(bc.y).toBeLessThan(1.6 - 0.4);
    expect(hudZoneWorldPosition(head, 0, 0, 'bottomRight').x).toBeGreaterThan(0.4);
  });

  it('desktop DOM zones pin to the same screen edges', () => {
    expect(HUD_DOM_ZONE_CSS.topLeft).toContain('top:');
    expect(HUD_DOM_ZONE_CSS.topLeft).toContain('left:');
    expect(HUD_DOM_ZONE_CSS.topRight).toContain('right:');
    expect(HUD_DOM_ZONE_CSS.bottomLeft).toContain('bottom:');
    expect(HUD_DOM_ZONE_CSS.bottomLeft).toContain('left:');
    expect(HUD_DOM_ZONE_CSS.bottomCenter).toContain('left:50%');
    expect(HUD_DOM_ZONE_CSS.bottomRight).toContain('right:');
  });

  it('deadzone holds still, larger turns lag, huge jumps snap', () => {
    const f = new HudFollower();
    expect(f.follow(0, 0, 1 / 72)).toEqual({ yaw: 0, pitch: 0 });
    expect(f.follow(0.03, 0.02, 1 / 72).yaw).toBe(0);
    const step = f.follow(0.6, 0, 1 / 72);
    expect(step.yaw).toBeGreaterThan(0);
    expect(step.yaw).toBeLessThan(0.6);
    let out = step;
    for (let i = 0; i < 240; i++) out = f.follow(0.6, 0, 1 / 72);
    expect(Math.abs(out.yaw - 0.6)).toBeLessThan(0.08);
    expect(f.follow(2.5, 0, 1 / 72).yaw).toBe(2.5);
  });

  it('label-scale comfort setting scales all zones (clamped)', () => {
    expect(hudScaleFactor(1)).toBe(1);
    expect(hudScaleFactor(1.5)).toBe(1.5);
    expect(hudScaleFactor(9)).toBe(2);
    expect(hudScaleFactor(0.1)).toBe(0.5);
    expect(hudScaleFactor(Number.NaN)).toBe(1);
    const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
    const controls = read('../src/scene/inWorldControls.ts');
    // VR: every zone sprite rescales; DOM: font size via hudScaleFactor.
    expect(controls).toContain('for (const label of this.hudLabels.values())');
    expect(read('../src/scene/hud.ts')).toContain('hudScaleFactor(labelScale)');
  });
});

describe('no world description sprites; desktop/VR parity zones', () => {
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
    expect(controls).toContain('new HudModel()');
    expect(controls).toContain('new DomHud()');
    expect(scene).toContain("descriptionSink?.('dialogue'");
    expect(scene).toContain("descriptionSink?.('toast'");
  });

  it('one model drives VR zone sprites and DOM edge text identically', () => {
    const controls = read('../src/scene/inWorldControls.ts');
    expect(controls).toContain('label.setText(zoneFrame.text)');
    expect(controls).toContain(
      'hudZoneWorldPosition(this.tmpPos, followed.yaw, followed.pitch, zone)',
    );
    expect(controls).toContain('this.domHud?.update(frame');
    expect(controls).toContain("this.hud.set('mode'");
    const hud = new HudModel();
    hud.set('hover', 'Wall — dig beyond, 10 mana', 0);
    hud.set('status', 'Mana 12', 0);
    const frame = hud.compose(0);
    expect(frame.zones.bottomCenter.text).toContain('Wall');
    expect(frame.zones.bottomLeft.text).toContain('Mana 12');
  });
});
