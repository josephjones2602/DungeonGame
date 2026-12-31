/**
 * Arc teleport visual: dotted parabolic arc, landing ring + facing
 * arrow + one-line label, and a blink fade. Preallocated meshes,
 * updated in place; no per-frame allocation beyond label text when
 * the landing label changes.
 */
import {
  AdditiveBlending,
  BoxGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  Quaternion,
  Vector3,
  type World,
} from '@iwsdk/core';
import type { LandingResult, Vec3Like } from './arcTeleport.js';
import { makeTextSprite, type TextSprite } from './labels.js';

const ARC_DOTS = 28;

export class ArcTeleportVisual {
  readonly group = new Group();
  private readonly dots: Mesh[] = [];
  private readonly dotMat: MeshBasicMaterial;
  private readonly marker = new Group();
  private readonly markerMat: MeshBasicMaterial;
  private readonly arrowMat: MeshBasicMaterial;
  private readonly label: TextSprite;
  private lastLabel = '';
  private readonly fade: Mesh;
  private readonly fadeMat: MeshBasicMaterial;
  private fadeUntil = -1;
  private fadeStartedAt = -1;

  constructor(world: World) {
    this.dotMat = new MeshBasicMaterial({
      color: '#59ffc0',
      transparent: true,
      opacity: 0.9,
      depthTest: false,
      blending: AdditiveBlending,
    });
    this.dotMat.userData.owned = true;
    const dotGeo = new BoxGeometry(0.07, 0.07, 0.07);
    for (let i = 0; i < ARC_DOTS; i++) {
      const dot = new Mesh(dotGeo, this.dotMat);
      dot.renderOrder = 20;
      dot.visible = false;
      this.dots.push(dot);
      this.group.add(dot);
    }
    this.markerMat = new MeshBasicMaterial({
      color: '#59ffc0',
      transparent: true,
      opacity: 0.85,
      depthTest: false,
      blending: AdditiveBlending,
    });
    this.markerMat.userData.owned = true;
    this.arrowMat = new MeshBasicMaterial({
      color: '#ffffff',
      transparent: true,
      opacity: 0.95,
      depthTest: false,
      blending: AdditiveBlending,
    });
    this.arrowMat.userData.owned = true;
    // Ring of four bars + a facing arrow (points -z at yaw 0).
    const bar = (w: number, d: number, x: number, z: number) => {
      const mesh = new Mesh(new BoxGeometry(w, 0.05, d), this.markerMat);
      mesh.position.set(x, 0.04, z);
      mesh.renderOrder = 21;
      this.marker.add(mesh);
    };
    bar(0.9, 0.09, 0, -0.45);
    bar(0.9, 0.09, 0, 0.45);
    bar(0.09, 0.9, -0.45, 0);
    bar(0.09, 0.9, 0.45, 0);
    const arrow = new Mesh(new BoxGeometry(0.16, 0.06, 0.55), this.arrowMat);
    arrow.position.set(0, 0.06, -0.2);
    arrow.renderOrder = 22;
    this.marker.add(arrow);
    const tip = new Mesh(new BoxGeometry(0.34, 0.06, 0.16), this.arrowMat);
    tip.position.set(0, 0.06, -0.52);
    tip.renderOrder = 22;
    this.marker.add(tip);
    this.marker.visible = false;
    this.group.add(this.marker);

    this.label = makeTextSprite('', {
      lineHeight: 0.13,
      maxWorldWidth: 2.2,
      depthTest: false,
      background: 'rgba(8, 20, 18, 0.82)',
      borderColor: 'rgba(89, 255, 192, 0.6)',
    });
    this.label.sprite.visible = false;
    this.group.add(this.label.sprite);

    // Blink fade: a dark plane held just in front of the head.
    this.fadeMat = new MeshBasicMaterial({
      color: '#000000',
      transparent: true,
      opacity: 0,
      depthTest: false,
    });
    this.fadeMat.userData.owned = true;
    this.fade = new Mesh(new PlaneGeometry(3, 3), this.fadeMat);
    this.fade.renderOrder = 40;
    this.fade.visible = false;
    this.group.add(this.fade);
    this.group.visible = true;
    world.createTransformEntity(this.group);
  }

  /** Show the arc up to the landing (or full arc when invalid/void). */
  show(points: readonly Vec3Like[], landing: LandingResult, facingYaw: number): void {
    const valid = landing.valid;
    this.dotMat.color.set(valid ? '#59ffc0' : '#ff5566');
    this.markerMat.color.set(valid ? '#59ffc0' : '#ff4455');
    // Truncate dots at the landing point when there is one.
    let shown = points.length;
    if (landing.point) {
      let best = 0;
      let bestDist = Infinity;
      points.forEach((point, i) => {
        const dist = Math.hypot(
          point.x - landing.point!.x,
          point.y - landing.point!.y,
          point.z - landing.point!.z,
        );
        if (dist < bestDist) {
          bestDist = dist;
          best = i;
        }
      });
      shown = Math.max(2, best + 1);
    }
    this.dots.forEach((dot, i) => {
      const point = points[Math.min(i, points.length - 1)];
      dot.visible = i < shown && i % 1 === 0;
      if (point) dot.position.set(point.x, point.y, point.z);
      const scale = i === shown - 1 ? 1.7 : 1;
      dot.scale.setScalar(scale);
    });
    if (landing.point) {
      this.marker.visible = true;
      this.marker.position.set(landing.point.x, landing.point.y + 0.03, landing.point.z);
      this.marker.rotation.y = facingYaw;
      this.label.sprite.visible = true;
      this.label.sprite.position.set(landing.point.x, landing.point.y + 1.05, landing.point.z);
      if (landing.label !== this.lastLabel) {
        this.lastLabel = landing.label;
        this.label.setText(landing.label);
      }
    } else {
      this.marker.visible = false;
      const end = points[points.length - 1];
      if (end) {
        this.label.sprite.visible = true;
        this.label.sprite.position.set(end.x, Math.max(end.y, 0.6), end.z);
        if (landing.label !== this.lastLabel) {
          this.lastLabel = landing.label;
          this.label.setText(landing.label);
        }
      }
    }
  }

  hide(): void {
    for (const dot of this.dots) dot.visible = false;
    this.marker.visible = false;
    this.label.sprite.visible = false;
    this.lastLabel = '';
  }

  /** Start the blink fade (skipped entirely when reduced flashing). */
  blink(now: number, reducedFlashing: boolean): void {
    if (reducedFlashing) return;
    this.fadeStartedAt = now;
    this.fadeUntil = now + 0.22;
    this.fade.visible = true;
  }

  update(now: number, headPos: Vector3 | null, headQuat: Quaternion | null): void {
    if (!this.fade.visible) return;
    if (now >= this.fadeUntil || !headPos || !headQuat) {
      this.fade.visible = false;
      this.fadeMat.opacity = 0;
      return;
    }
    const t = (now - this.fadeStartedAt) / Math.max(0.01, this.fadeUntil - this.fadeStartedAt);
    this.fadeMat.opacity = Math.sin(Math.min(1, t) * Math.PI) * 0.92;
    const forward = new Vector3(0, 0, -1).applyQuaternion(headQuat);
    this.fade.position.copy(headPos).addScaledVector(forward, 0.35);
    this.fade.quaternion.copy(headQuat);
  }

  dispose(): void {
    this.hide();
    this.fade.visible = false;
  }
}

/** Controller ray pose from IWSDK player spaces (typed, no cast). */
export function controllerRayPose(
  world: World,
  side: 'left' | 'right',
): { origin: Vector3; direction: Vector3 } | null {
  try {
    const entity = world.playerSpaceEntities.raySpaces[side];
    const object = entity?.object3D;
    if (!object) return null;
    const origin = new Vector3();
    const quat = new Quaternion();
    object.getWorldPosition(origin);
    object.getWorldQuaternion(quat);
    const direction = new Vector3(0, 0, -1).applyQuaternion(quat).normalize();
    if (!Number.isFinite(origin.x + origin.y + origin.z + direction.x)) return null;
    return { origin, direction };
  } catch {
    return null;
  }
}

/** Grip-space pose for the wrist chip (falls back to ray space). */
export function controllerGripPose(
  world: World,
  side: 'left' | 'right',
): { origin: Vector3; quaternion: Quaternion } | null {
  try {
    const entity =
      world.playerSpaceEntities.gripSpaces[side] ?? world.playerSpaceEntities.raySpaces[side];
    const object = entity?.object3D;
    if (!object) return null;
    const origin = new Vector3();
    const quaternion = new Quaternion();
    object.getWorldPosition(origin);
    object.getWorldQuaternion(quaternion);
    return { origin, quaternion };
  } catch {
    return null;
  }
}

/** Best-effort controller haptic pulse; silently no-ops elsewhere. */
export function pulseHaptics(world: World, side: 'left' | 'right', strength = 0.6, ms = 45): void {
  try {
    const session = (
      world as unknown as {
        session?: {
          inputSources?: Array<{
            handedness?: string;
            gamepad?: {
              hapticActuators?: Array<{ pulse?: (v: number, d: number) => Promise<boolean> }>;
              vibrationActuator?: { playEffect?: (t: string, p: object) => Promise<string> };
            };
          }>;
        };
      }
    ).session;
    const source = session?.inputSources?.find((s) => s.handedness === side);
    const actuator = source?.gamepad?.hapticActuators?.[0];
    if (actuator?.pulse) {
      void actuator.pulse(Math.min(1, Math.max(0, strength)), ms).catch(() => undefined);
      return;
    }
    void source?.gamepad?.vibrationActuator
      ?.playEffect?.('dual-rumble', {
        duration: ms,
        strongMagnitude: strength,
        weakMagnitude: strength * 0.6,
      })
      .catch(() => undefined);
  } catch {
    // Haptics are garnish; never break input for them.
  }
}
