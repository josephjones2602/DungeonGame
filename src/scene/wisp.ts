/**
 * The dungeon player embodied: a glowing voxel wisp (core-like energy).
 * Form colours/trail style come from avatar state; evolution stage
 * grows the body and adds ornaments (horns, halo shards, crown motes).
 * Desktop it hovers at the cursor/focus point, in VR at the head /
 * controller, and guests see the host's wisp through snapshots.
 * Trail particles are capped; reduced flashing calms the pulse.
 */
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  Group,
  Mesh,
  MeshBasicMaterial,
  Points,
  PointsMaterial,
} from '@iwsdk/core';
import { type WispFormId, wispFormDef } from '../game/avatar.js';
import { disposeLabelsIn, makeTextSprite, type TextSprite } from './labels.js';
import { wispScale } from './modes.js';
import { colorMaterial, disposeObject, voxelBox, voxelCone, voxelSphere } from './voxel.js';

const TRAIL_CAP = 90;

export class WispVisual {
  readonly group = new Group();
  private body = new Group();
  private coreMat = new MeshBasicMaterial({ color: '#ffd76b' });
  private glowMat = new MeshBasicMaterial({
    color: '#ffb84d',
    transparent: true,
    opacity: 0.32,
    blending: AdditiveBlending,
    depthWrite: false,
  });
  private trailMat = new PointsMaterial({
    color: '#ffb84d',
    size: 0.09,
    transparent: true,
    opacity: 0.8,
    blending: AdditiveBlending,
    depthWrite: false,
  });
  private trail: Points;
  private trailPos = new Float32Array(TRAIL_CAP * 3);
  private trailHead = 0;
  private form = '';
  private stage = -1;
  private label: TextSprite | null = null;
  private readonly targetPos = { x: 0, y: 1.6, z: -2 };
  private pulse = 0;

  constructor() {
    for (const mat of [this.coreMat, this.glowMat, this.trailMat]) {
      mat.userData.owned = true;
    }
    this.group.add(this.body);
    const geo = new BufferGeometry();
    geo.setAttribute('position', new BufferAttribute(this.trailPos, 3));
    this.trail = new Points(geo, this.trailMat);
    this.trail.frustumCulled = false;
    this.group.add(this.trail);
    this.group.position.set(0, 1.6, -2);
  }

  setForm(
    form: WispFormId | string,
    evolutionStage: number,
    labelScale: number,
    regaliaTier = 0,
  ): void {
    const key = `${form}:${evolutionStage}:${Math.round(labelScale * 20)}:regalia${regaliaTier}`;
    if (key === this.form) return;
    this.form = key;
    this.stage = evolutionStage;
    const def = wispFormDef(form as WispFormId);
    this.coreMat.color.set(def.color);
    this.glowMat.color.set(def.glowColor);
    this.trailMat.color.set(def.trailColor);
    // Rebuild the little body.
    disposeLabelsIn(this.body);
    disposeObject(this.body);
    this.body.clear();
    const s = wispScale(evolutionStage) / 0.16; // radius -> size multiplier
    this.body.add(voxelSphere(this.coreMat, 0.21 * s, 0, 0, 0, 1.18));
    this.body.add(voxelSphere(this.glowMat, 0.34 * s, 0, 0, 0, 1.1));
    // Eyes (dark voxel chips) keep it a character, not a lamp.
    const eye = colorMaterial('#16121f', { basic: true });
    this.body.add(voxelBox(eye, 0.05 * s, 0.09 * s, 0.03, -0.08 * s, 0.03 * s, 0.2 * s));
    this.body.add(voxelBox(eye, 0.05 * s, 0.09 * s, 0.03, 0.08 * s, 0.03 * s, 0.2 * s));
    // Flame tongue on top.
    const tongue = voxelCone(this.coreMat, 0.13 * s, 0.34 * s, 0, 0.36 * s, 0);
    tongue.rotation.z = 0.18;
    this.body.add(tongue);
    if (evolutionStage >= 1) {
      // Horn shards.
      for (const side of [-1, 1]) {
        const horn = voxelCone(this.glowMat, 0.07 * s, 0.3 * s, side * 0.2 * s, 0.22 * s, 0);
        horn.rotation.z = side * -0.7;
        this.body.add(horn);
      }
    }
    if (evolutionStage >= 2) {
      // Orbiting motes.
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * Math.PI * 2;
        this.body.add(
          voxelBox(
            this.coreMat,
            0.06 * s,
            0.06 * s,
            0.06 * s,
            Math.cos(a) * 0.42 * s,
            Math.sin(a * 2) * 0.12 * s,
            Math.sin(a) * 0.42 * s,
            a,
          ),
        );
      }
    }
    if (evolutionStage >= 3) {
      // Crown shards.
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * Math.PI * 2;
        const shard = voxelCone(
          this.coreMat,
          0.06 * s,
          0.3 * s,
          Math.cos(a) * 0.16 * s,
          0.52 * s,
          Math.sin(a) * 0.16 * s,
        );
        shard.rotation.z = Math.cos(a) * 0.35;
        this.body.add(shard);
      }
    }
    if (regaliaTier > 0) {
      // Wisp Regalia prestige: halo motes + prouder trail per tier.
      const motes = Math.min(12, 4 + regaliaTier * 2);
      for (let i = 0; i < motes; i++) {
        const a = (i / motes) * Math.PI * 2;
        this.body.add(
          voxelBox(
            this.coreMat,
            0.05 * s,
            0.05 * s,
            0.05 * s,
            Math.cos(a) * 0.55 * s,
            0.28 * s + Math.sin(a * 3) * 0.06 * s,
            Math.sin(a) * 0.55 * s,
            a,
          ),
        );
      }
      this.trailMat.size = 0.09 + Math.min(0.09, regaliaTier * 0.02);
    } else {
      this.trailMat.size = 0.09;
    }
    this.label = makeTextSprite(
      `✦ ${def.name}${regaliaTier > 0 ? ` · regalia ${regaliaTier}` : ''}`,
      {
        lineHeight: 0.13,
        maxWorldWidth: 1.6,
        scaleFactor: labelScale,
        color: '#ffe9b0',
        borderColor: 'rgba(255, 184, 77, 0.55)',
      },
    );
    this.label.sprite.position.set(0, 0.62 * s, 0);
    this.body.add(this.label.sprite);
  }

  /** Where the wisp should hover (world metres). */
  setTarget(x: number, y: number, z: number): void {
    this.targetPos.x = x;
    this.targetPos.y = y;
    this.targetPos.z = z;
  }

  get position(): { x: number; y: number; z: number } {
    const p = this.group.position;
    return { x: p.x, y: p.y, z: p.z };
  }

  update(dt: number, time: number, reducedFlashing: boolean): void {
    const k = Math.min(1, dt * 7);
    const p = this.group.position;
    p.x += (this.targetPos.x - p.x) * k;
    p.y += (this.targetPos.y - p.y) * k;
    p.z += (this.targetPos.z - p.z) * k;
    this.pulse += dt * (reducedFlashing ? 1.6 : 3.4);
    const bob = Math.sin(time * 2.3) * 0.07;
    this.body.position.y = bob;
    const s = 1 + Math.sin(this.pulse) * (reducedFlashing ? 0.03 : 0.08);
    this.body.scale.setScalar(s);
    this.body.rotation.y += dt * 0.9;
    // Trail: ring buffer of recent positions (world -> local offset).
    const head = this.trailHead;
    this.trailPos[head * 3] = 0;
    this.trailPos[head * 3 + 1] = bob - 0.12;
    this.trailPos[head * 3 + 2] = 0;
    this.trailHead = (head + 1) % TRAIL_CAP;
    // Age the trail downward/outward a touch.
    for (let i = 0; i < TRAIL_CAP; i++) {
      if (i === head) continue;
      this.trailPos[i * 3 + 1] -= dt * 0.22;
      this.trailPos[i * 3] += Math.sin(time * 3 + i) * dt * 0.05;
    }
    const attr = this.trail.geometry.getAttribute('position') as BufferAttribute;
    attr.needsUpdate = true;
    void this.stage;
    void Color;
    void Mesh;
  }

  dispose(): void {
    disposeLabelsIn(this.group);
    disposeObject(this.group);
    this.coreMat.dispose();
    this.glowMat.dispose();
    this.trailMat.dispose();
  }
}
