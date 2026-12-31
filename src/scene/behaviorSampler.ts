/**
 * BehaviorSampler: reads the player pose every frame (VR head or
 * desktop camera/mouse proxy), aggregates it, and feeds
 * engine.observeBehavior ~4x/sec plus immediately for discrete
 * actions (noteAction). Extracted mechanically from
 * inWorldControls.ts during cleanup; host exposes the few control
 * states the sampler reads.
 */
import { Quaternion, Vector3, VisibilityState, type World } from '@iwsdk/core';
import type { GameEngine, GameState } from '../game/types.js';
import { ROOM_NEAR_TAGS } from './controlsData.js';
import { computeCoreMount } from './coreMount.js';
import { headObject } from './headPose.js';
import { CELL_SIZE, coreRoomOf } from './scale.js';

export interface BehaviorSamplerHost {
  world: World;
  engine: GameEngine;
  /** Overview cutaway eye is not a body: skip pose sampling. */
  overviewActive: () => boolean;
  postureOffset: () => number;
  elapsed: () => number;
}

export class BehaviorSampler {
  constructor(private readonly host: BehaviorSamplerHost) {}

  /* Behavior sampler state (aggregated per frame, sent ~4Hz). */
  private sampleAccum = 0;
  private pendingEvents: string[] = [];
  private pendingActionTags: string[] = [];
  private pendingInteractedTags: string[] = [];
  private poseGridX = 0;
  private poseGridZ = 0.9;
  private poseHeight = 1.6;
  private posePitch = 0;
  private poseYaw = 0;
  private poseSpeed = 0;
  private poseYawRate = 0;
  private prevGridX: number | null = null;
  private prevGridZ: number | null = null;
  private prevYaw: number | null = null;
  private prevPitch: number | null = null;
  private headMoveWindow = 0;
  private interactionsWindow = 0;
  private subSpotWindow = 0;
  private lastSubSpot = '';
  private stillTime = 0;
  private prevIntruderDist: number | null = null;
  private lastWalkAwayAt = -10;
  private mousePitch = 0;
  private mouseYaw = 0;
  private lastMouseAt = -10;
  private readonly tmpPos = new Vector3();
  private readonly tmpQuat = new Quaternion();
  private readonly tmpFwd = new Vector3();
  readonly onPointerMove = (event: PointerEvent): void => {
    if (window.innerWidth > 0 && window.innerHeight > 0) {
      this.mouseYaw = (event.clientX / window.innerWidth - 0.5) * 1.7;
      this.mousePitch = (0.5 - event.clientY / window.innerHeight) * 1.5;
      this.lastMouseAt = this.host.elapsed();
    }
  };

  /* ---------------------------------------------------------------- */
  /* Behavior sampler                                                  */
  /* ---------------------------------------------------------------- */

  /**
   * Record a discrete action and flush it to the engine immediately
   * (with the pose aggregated so far). Public so the flat-page whisper
   * box can report speech too. Events: dig/place_trap/spawn/reshape/
   * combine/absorb_item/speak/interrupt_dialogue/spare_intruder/
   * slaughter_intruder/walk_away_mid_sentence/jump/crouch/verb_*.
   */
  noteAction(event: string, actionTags: string[] = [], interactedTags: string[] = []): void {
    this.pendingEvents.push(event);
    for (const t of actionTags)
      if (!this.pendingActionTags.includes(t)) this.pendingActionTags.push(t);
    for (const t of interactedTags)
      if (!this.pendingInteractedTags.includes(t)) this.pendingInteractedTags.push(t);
    this.interactionsWindow++;
    this.stillTime = 0;
    this.flushSample();
  }

  dialogueActive(state: GameState): boolean {
    if (state.activeCharacterId) return true;
    const last = state.narrativeFeed[state.narrativeFeed.length - 1];
    return !!last && state.time - last.time < 12;
  }

  /**
   * Per-frame pose read + aggregation; sends ~4Hz.
   * VR: head world position/quaternion (player.head, else camera) mapped
   * world->grid by CELL_SIZE (rooms are 6m cells; core room moves);
   * height is real head height, so crouch/jump come from the body.
   * Desktop/IWER: pan target (player rig x/z) is the lingering position,
   * gaze from camera quaternion with mouse-position pitch/yaw as the
   * look proxy when the camera itself is still, wheel zoom lifts the
   * sampled height a little, WASD pan is movement, C/V are crouch/jump.
   */
  sample(dt: number, time: number): void {
    if (dt <= 0) return;
    // Overview rig pose is a cutaway eye, not a body in the dungeon:
    // do not feed it to resonance (discrete actions still noteAction).
    if (this.host.overviewActive()) {
      this.prevGridX = null;
      this.prevGridZ = null;
      return;
    }
    const immersive = this.host.world.visibilityState.peek() !== VisibilityState.NonImmersive;
    const head = headObject(this.host.world);
    let worldX = this.host.world.player.position.x;
    let worldZ = this.host.world.player.position.z;
    let height =
      1.6 +
      this.host.postureOffset() +
      Math.min(
        0.9,
        Math.max(0, (this.host.world.player.position.y - this.host.postureOffset()) * 0.12),
      );
    let pitch = 0;
    let yaw = 0;
    if (head) {
      head.getWorldPosition(this.tmpPos);
      head.getWorldQuaternion(this.tmpQuat);
      this.tmpFwd.set(0, 0, -1).applyQuaternion(this.tmpQuat);
      pitch = Math.asin(Math.min(1, Math.max(-1, this.tmpFwd.y)));
      yaw = Math.atan2(-this.tmpFwd.x, -this.tmpFwd.z);
      if (immersive) {
        worldX = this.tmpPos.x;
        worldZ = this.tmpPos.z;
        height = Math.max(0.2, this.tmpPos.y);
      }
    }
    if (!immersive && time - this.lastMouseAt < 3) {
      if (Math.abs(pitch) < 0.05) pitch = this.mousePitch;
      yaw += this.mouseYaw * 0.6;
    }
    const gridX = worldX / CELL_SIZE;
    const gridZ = worldZ / CELL_SIZE;
    if (this.prevGridX !== null && this.prevGridZ !== null) {
      const dist = Math.hypot(gridX - this.prevGridX, gridZ - this.prevGridZ);
      const instSpeed = dist / dt;
      this.poseSpeed += (Math.min(instSpeed, 3) - this.poseSpeed) * Math.min(1, dt * 6);
      const subSpot = `${Math.round(gridX * 4)},${Math.round(gridZ * 4)}`;
      if (subSpot !== this.lastSubSpot) {
        this.lastSubSpot = subSpot;
        if (dist > 0.01) this.subSpotWindow++;
      }
    }
    if (this.prevYaw !== null && this.prevPitch !== null) {
      let dyaw = yaw - this.prevYaw;
      if (dyaw > Math.PI) dyaw -= Math.PI * 2;
      if (dyaw < -Math.PI) dyaw += Math.PI * 2;
      const dpitch = pitch - this.prevPitch;
      this.poseYawRate = dyaw / dt;
      this.headMoveWindow += Math.abs(dyaw) + Math.abs(dpitch);
      const active =
        this.poseSpeed > 0.03 || Math.abs(dyaw) / dt > 0.04 || Math.abs(dpitch) / dt > 0.04;
      this.stillTime = active ? 0 : this.stillTime + dt;
    }
    this.prevGridX = gridX;
    this.prevGridZ = gridZ;
    this.prevYaw = yaw;
    this.prevPitch = pitch;
    this.poseGridX = gridX;
    this.poseGridZ = gridZ;
    this.poseHeight = height;
    this.posePitch = pitch;
    this.poseYaw = yaw;

    this.sampleAccum += dt;
    if (this.sampleAccum >= 0.25) this.flushSample();
  }

  private flushSample(): void {
    const dt = Math.max(0.001, this.sampleAccum);
    this.sampleAccum = 0;
    if (!this.host.engine.observeBehavior) {
      this.pendingEvents = [];
      this.pendingActionTags = [];
      this.pendingInteractedTags = [];
      this.headMoveWindow = 0;
      this.interactionsWindow = 0;
      this.subSpotWindow = 0;
      return;
    }
    const state = this.host.engine.getState();
    // Nearest room (kind if within 0.6 grid) + nearTags from nearby rooms.
    let roomKind: string | null = null;
    let bestRoomDist = Infinity;
    const nearTags: string[] = [];
    const addTag = (t: string): void => {
      if (nearTags.length < 14 && !nearTags.includes(t)) nearTags.push(t);
    };
    for (const room of state.rooms) {
      const d = Math.hypot(room.x - this.poseGridX, room.z - this.poseGridZ);
      if (d < bestRoomDist) {
        bestRoomDist = d;
        roomKind = d <= 0.6 ? room.kind : null;
      }
      if (d <= 1.25) {
        for (const t of ROOM_NEAR_TAGS[room.kind] ?? []) addTag(t);
        if (room.status === 'excavating') {
          addTag('loose_rocks');
          addTag('excavating');
        }
        if (room.discovery) for (const t of ROOM_NEAR_TAGS[room.discovery] ?? []) addTag(t);
        if (room.traps > 0) addTag('traps');
        for (const t of room.tags) addTag(t);
      }
    }
    // Inventory hovers at the Core: lingering there means lingering near it.
    const coreRoom = coreRoomOf(state.rooms, state.coreRoomId);
    const mount = computeCoreMount(state.rooms, state.coreRoomId, 0);
    const coreGridX = mount ? mount.crystal.x / CELL_SIZE : (coreRoom?.x ?? 0);
    const coreGridZ = mount ? mount.crystal.z / CELL_SIZE : (coreRoom?.z ?? 0);
    if (Math.hypot(this.poseGridX - coreGridX, this.poseGridZ - coreGridZ) <= 1) {
      for (const item of state.inventory.slice(0, 8)) {
        addTag(item.id);
        for (const t of item.tags) addTag(t);
      }
    }
    let nearestIntruderDist: number | null = null;
    for (const intruder of state.intruders) {
      if (!intruder.alive) continue;
      const d = Math.hypot(intruder.pos.x - this.poseGridX, intruder.pos.z - this.poseGridZ);
      if (nearestIntruderDist === null || d < nearestIntruderDist) nearestIntruderDist = d;
    }
    const dialogue = this.dialogueActive(state);
    const events = this.pendingEvents;
    // Walking away mid-sentence: dialogue live, moving fast, distance growing.
    if (
      dialogue &&
      this.poseSpeed > 0.35 &&
      nearestIntruderDist !== null &&
      this.prevIntruderDist !== null &&
      nearestIntruderDist > this.prevIntruderDist + 0.04 &&
      nearestIntruderDist < 3.5 &&
      this.host.elapsed() - this.lastWalkAwayAt > 5
    ) {
      events.push('walk_away_mid_sentence');
      this.lastWalkAwayAt = this.host.elapsed();
    }
    this.prevIntruderDist = nearestIntruderDist;
    const engagement = Math.min(
      1,
      Math.max(
        0,
        0.12 +
          Math.min(0.4, this.headMoveWindow * 0.55) +
          Math.min(0.3, this.interactionsWindow * 0.16) +
          Math.min(0.25, this.subSpotWindow * 0.07) +
          Math.min(0.2, this.poseSpeed * 0.25),
      ),
    );
    this.host.engine.observeBehavior({
      dt,
      pos: { x: this.poseGridX, z: this.poseGridZ },
      height: this.poseHeight,
      gazePitch: this.posePitch,
      gazeYaw: this.poseYaw,
      yawRate: this.poseYawRate,
      speed: this.poseSpeed,
      roomKind,
      nearTags,
      nearestIntruderDist,
      dialogueActive: dialogue,
      interactedTags: this.pendingInteractedTags,
      actionTags: this.pendingActionTags,
      events,
      engagement: this.stillTime > 5 ? Math.min(engagement, 0.08) : engagement,
      idle: this.stillTime > 5,
    });
    this.pendingEvents = [];
    this.pendingActionTags = [];
    this.pendingInteractedTags = [];
    this.headMoveWindow = 0;
    this.interactionsWindow = 0;
    this.subSpotWindow = 0;
  }
}
