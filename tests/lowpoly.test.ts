import { BoxGeometry, Group, MeshStandardMaterial } from '@iwsdk/core';
import { describe, expect, it } from 'vitest';
import {
  colorMaterial,
  facetGeometry,
  geometryFor,
  getLowPolyMaterials,
  InstanceBatch,
  jitterColor,
  PALETTE,
  ROCK_VARIANTS,
  triangleCount,
  UNIT_BOX,
  UNIT_CONE,
  UNIT_CRYSTAL,
  UNIT_PRISM,
  UNIT_SPHERE,
} from '../src/scene/lowpoly.js';

describe('low-poly palette + jitter', () => {
  it('defines the documented palette anchors', () => {
    expect(PALETTE.fog).toBe('#16121f');
    expect(PALETTE.torchAmber).toBe('#ffb84d');
    expect(PALETTE.manaCyan).toBe('#59d8ff');
    expect(PALETTE.manaViolet).toBe('#9a6bff');
    expect(PALETTE.gold).toBe('#e9b93f');
    expect(PALETTE.bone).toBe('#e6dcc4');
  });

  it('jitterColor is deterministic per seed and varies across seeds', () => {
    const a = jitterColor(PALETTE.stone, 1234);
    const b = jitterColor(PALETTE.stone, 1234);
    const c = jitterColor(PALETTE.stone, 9876);
    expect(a.getHexString()).toBe(b.getHexString());
    expect(a.getHexString()).not.toBe(c.getHexString());
  });
});

describe('faceted geometry builders', () => {
  it('shared unit geometries are non-indexed, vertex-coloured, low-tri', () => {
    for (const geo of [UNIT_BOX, UNIT_CONE, UNIT_SPHERE, UNIT_PRISM, UNIT_CRYSTAL]) {
      expect(geo.index).toBeNull();
      expect(geo.getAttribute('color')).toBeTruthy();
      expect(geo.getAttribute('normal')).toBeTruthy();
      expect(geo.userData.shared).toBe(true);
    }
    expect(triangleCount(UNIT_BOX)).toBe(48); // 2x2 subdivided faces
    expect(triangleCount(UNIT_SPHERE)).toBe(20); // icosahedron detail 0
    expect(triangleCount(UNIT_CRYSTAL)).toBe(8); // octahedron
    expect(triangleCount(UNIT_CONE)).toBeLessThanOrEqual(42);
    expect(triangleCount(UNIT_PRISM)).toBeLessThanOrEqual(42);
  });

  it('facetGeometry is deterministic and paints per-face tints', () => {
    const g1 = facetGeometry(new BoxGeometry(1, 1, 1), 42, 0.03);
    const g2 = facetGeometry(new BoxGeometry(1, 1, 1), 42, 0.03);
    const p1 = g1.getAttribute('position');
    const p2 = g2.getAttribute('position');
    for (let i = 0; i < p1.count; i++) {
      expect(p1.getX(i)).toBeCloseTo(p2.getX(i), 6);
      expect(p1.getY(i)).toBeCloseTo(p2.getY(i), 6);
    }
    const colors = g1.getAttribute('color');
    const seen = new Set<string>();
    for (let f = 0; f < colors.count; f += 3) {
      seen.add(colors.getX(f).toFixed(3));
      // All three verts of a face share the tint (flat facet).
      expect(colors.getX(f)).toBe(colors.getX(f + 1));
      expect(colors.getX(f)).toBe(colors.getX(f + 2));
    }
    expect(seen.size).toBeGreaterThan(3);
  });

  it('rock variants cycle by seed', () => {
    expect(ROCK_VARIANTS).toHaveLength(3);
    expect(geometryFor('rock', 0)).toBe(ROCK_VARIANTS[0]);
    expect(geometryFor('rock', 4)).toBe(ROCK_VARIANTS[1]);
    expect(geometryFor('box')).toBe(UNIT_BOX);
    expect(geometryFor('crystal')).toBe(UNIT_CRYSTAL);
  });
});

describe('low-poly materials', () => {
  it('dungeon materials are flat-shaded standard materials, no textures', () => {
    const mats = getLowPolyMaterials();
    for (const mat of Object.values(mats)) {
      expect(mat).toBeInstanceOf(MeshStandardMaterial);
      const std = mat as MeshStandardMaterial;
      expect(std.flatShading).toBe(true);
      expect(std.vertexColors).toBe(true);
      expect(std.map).toBeNull();
    }
    expect(getLowPolyMaterials()).toBe(mats); // cached singleton
  });

  it('colorMaterial caches and honours metalness/emissive options', () => {
    const a = colorMaterial('#b9bec9', { metalness: 0.8, roughness: 0.3 });
    const b = colorMaterial('#b9bec9', { metalness: 0.8, roughness: 0.3 });
    expect(a).toBe(b);
    expect((a as MeshStandardMaterial).metalness).toBe(0.8);
    expect((a as MeshStandardMaterial).flatShading).toBe(true);
  });
});

describe('InstanceBatch', () => {
  it('groups by material+geometry and jitters instance colours', () => {
    const mats = getLowPolyMaterials();
    const batch = new InstanceBatch();
    batch.add(mats.rock, 0, 0, 0, 1, 1, 1);
    batch.add(mats.rock, 1, 0, 0, 1, 1, 1);
    batch.add(mats.rock, 2, 0, 0, 0.5, 0.5, 0.5, 0, { geometry: 'rock' });
    batch.add(mats.woodDark, 3, 0, 0, 0.3, 2, 0.3, 0, { geometry: 'prism' });
    expect(batch.drawCalls).toBe(3);
    const group = new Group();
    batch.buildInto(group);
    expect(group.children.length).toBe(3);
    for (const child of group.children) {
      const inst = child as unknown as { instanceColor: unknown; count: number };
      expect(inst.instanceColor).toBeTruthy();
      expect(inst.count).toBeGreaterThan(0);
    }
    expect(batch.drawCalls).toBe(0); // cleared after build
  });
});
