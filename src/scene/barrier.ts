/**
 * The clear barrier: visible translucent walls at the map edges
 * (dungeon bounds + village + overview), plus the sealed-door barriers
 * shown while a boss is possessed. Locomotion clamping lives in
 * modes.ts (clampToBounds); this module is only the visual.
 */
import { AdditiveBlending, BoxGeometry, Group, Mesh, MeshBasicMaterial } from '@iwsdk/core';
import { makeTextSprite } from './labels.js';
import type { WorldBounds } from './modes.js';
import { colorMaterial, disposeObject, voxelBox } from './voxel.js';

export class BarrierVisual {
  readonly group = new Group();
  private signature = '';
  private wallMat = new MeshBasicMaterial({
    color: '#7fe7ff',
    transparent: true,
    opacity: 0.13,
    blending: AdditiveBlending,
    depthWrite: false,
    side: 2, // DoubleSide
  });
  private edgeMat = new MeshBasicMaterial({
    color: '#bdf3ff',
    transparent: true,
    opacity: 0.5,
    blending: AdditiveBlending,
    depthWrite: false,
  });

  constructor() {
    this.wallMat.userData.owned = true;
    this.edgeMat.userData.owned = true;
  }

  sync(bounds: WorldBounds, labelScale: number): void {
    const signature = [
      bounds.minX,
      bounds.maxX,
      bounds.minZ,
      bounds.maxZ,
      bounds.minY,
      bounds.maxY,
      Math.round(labelScale * 20),
    ].join(',');
    if (signature === this.signature) return;
    this.signature = signature;
    const disposers: Array<() => void> = [];
    this.group.traverse((obj) => {
      const dispose = obj.userData.disposeLabel as (() => void) | undefined;
      if (dispose) disposers.push(dispose);
    });
    for (const dispose of disposers) dispose();
    disposeObject(this.group);
    this.group.clear();

    const height = Math.max(6, bounds.maxY - bounds.minY);
    const cy = bounds.minY + height / 2;
    const w = bounds.maxX - bounds.minX;
    const d = bounds.maxZ - bounds.minZ;
    const cx = (bounds.minX + bounds.maxX) / 2;
    const cz = (bounds.minZ + bounds.maxZ) / 2;
    const walls: Array<[number, number, number, number]> = [
      // x, z, width, depth
      [cx, bounds.minZ, w, 0.18],
      [cx, bounds.maxZ, w, 0.18],
      [bounds.minX, cz, 0.18, d],
      [bounds.maxX, cz, 0.18, d],
    ];
    for (const [x, z, ww, dd] of walls) {
      const wall = new Mesh(new BoxGeometry(ww, height, dd), this.wallMat);
      wall.position.set(x, cy, z);
      wall.renderOrder = 5;
      this.group.add(wall);
      // Bright top edge + corner posts so the edge reads at a glance.
      const edge = new Mesh(new BoxGeometry(ww, 0.14, Math.max(dd, 0.14)), this.edgeMat);
      edge.position.set(x, bounds.minY + height, z);
      this.group.add(edge);
      const base = new Mesh(new BoxGeometry(ww, 0.14, Math.max(dd, 0.14)), this.edgeMat);
      base.position.set(x, bounds.minY + 0.07, z);
      this.group.add(base);
    }
    for (const [x, z] of [
      [bounds.minX, bounds.minZ],
      [bounds.maxX, bounds.minZ],
      [bounds.minX, bounds.maxZ],
      [bounds.maxX, bounds.maxZ],
    ] as const) {
      const post = new Mesh(new BoxGeometry(0.3, height, 0.3), this.edgeMat);
      post.position.set(x, cy, z);
      this.group.add(post);
    }
    const label = makeTextSprite('✧ the clear barrier — the world ends here', {
      lineHeight: 0.2,
      maxWorldWidth: 5.5,
      scaleFactor: labelScale,
      color: '#bdf3ff',
      borderColor: 'rgba(127, 231, 255, 0.6)',
    });
    label.sprite.position.set(cx, bounds.maxY + 0.6, bounds.minZ);
    this.group.add(label.sprite);
  }

  update(time: number, reducedFlashing: boolean): void {
    const pulse = reducedFlashing ? 0.02 : 0.045;
    this.wallMat.opacity = 0.13 + Math.sin(time * 1.3) * pulse;
  }

  dispose(): void {
    const disposers: Array<() => void> = [];
    this.group.traverse((obj) => {
      const dispose = obj.userData.disposeLabel as (() => void) | undefined;
      if (dispose) disposers.push(dispose);
    });
    for (const dispose of disposers) dispose();
    disposeObject(this.group);
    this.wallMat.dispose();
    this.edgeMat.dispose();
  }
}

/**
 * Sealed boss-room doors during possession: translucent red/gold
 * barriers across each door edge of the boss room. `doors` are world
 * positions + facing (0 = door on north/south wall, 1 = east/west).
 */
export function buildDoorSeals(
  doors: Array<{ x: number; y: number; z: number; axis: 'x' | 'z' }>,
): Group {
  const g = new Group();
  const sealMat = new MeshBasicMaterial({
    color: '#ff4455',
    transparent: true,
    opacity: 0.34,
    blending: AdditiveBlending,
    depthWrite: false,
    side: 2,
  });
  sealMat.userData.owned = true;
  for (const door of doors) {
    const w = door.axis === 'x' ? 0.22 : 2.6;
    const d = door.axis === 'x' ? 2.6 : 0.22;
    const seal = new Mesh(new BoxGeometry(w, 4.2, d), sealMat);
    seal.position.set(door.x, door.y + 2.1, door.z);
    seal.renderOrder = 6;
    g.add(seal);
    g.add(
      voxelBox(
        colorMaterial('#ffd76b', { basic: true }),
        w === 0.22 ? 0.3 : 0.5,
        0.5,
        d === 0.22 ? 0.3 : 0.5,
        door.x,
        door.y + 3.4,
        door.z,
        Math.PI / 4,
      ),
    );
    const label = makeTextSprite('🔒 sealed — boss or party dies', {
      lineHeight: 0.16,
      maxWorldWidth: 3.2,
      color: '#ffb3ba',
      borderColor: 'rgba(255, 68, 85, 0.8)',
      depthTest: false,
    });
    label.sprite.position.set(door.x, door.y + 4.7, door.z);
    g.add(label.sprite);
  }
  return g;
}
