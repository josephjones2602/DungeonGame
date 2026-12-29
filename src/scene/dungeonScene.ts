/**
 * DungeonScene: the voxel 3D dungeon, driven entirely by GameState.
 *
 * Layout: rooms sit on a 4m grid (state.rooms x/z), Core Chamber at (0,0)
 * around the player origin, tunnel extending -Z. The Core orb floats on a
 * pedestal at (0, 1.55, -1.4), in front of the spawn. Inventory items hover
 * in an arc around the pedestal: on desktop, ray-clicking one absorbs it;
 * in VR, distance-grab one (trigger) and carry it into the Core orb to
 * absorb it (ray-press alone does not absorb in VR, so grabbing is never
 * pre-empted by a click). The VR panel's Absorb button is the no-grab path.
 *
 * Performance (Quest 2): instanced room shells, shared geometry/materials,
 * MeshLambert/Basic only, no shadow maps, <= 6 point lights, and update()
 * performs zero allocations. Rooms/creatures/items are diffed by id on
 * engine.subscribe — nothing rebuilds per frame.
 */
import {
  AdditiveBlending,
  AmbientLight,
  BufferAttribute,
  BufferGeometry,
  Color,
  DirectionalLight,
  DistanceGrabbable,
  FogExp2,
  Grabbed,
  Group,
  HemisphereLight,
  IcosahedronGeometry,
  LocomotionSystem,
  Mesh,
  MovementMode,
  PokeInteractable,
  PointLight,
  Points,
  PointsMaterial,
  Pressed,
  RayInteractable,
  TurningMethod,
  Vector3,
  VisibilityState,
  type Entity,
  type Material,
  type Object3D,
  type World,
} from '@iwsdk/core';
import type {
  GameEngine,
  GameState,
  InventoryItem,
  Room,
  RoomKind,
} from '../game/types.js';
import { DungeonAudio } from './audio.js';
import { buildIntruderMesh, buildMonsterMesh, type CreatureParts } from './creatures.js';
import {
  InstanceBatch,
  colorMaterial,
  disposeObject,
  getVoxelMaterials,
  mulberry32,
  phaseFor,
  voxelBox,
  voxelCone,
  voxelSphere,
  type VoxelMaterialKey,
} from './voxel.js';

export const CELL_SIZE = 4;
const WALL_HEIGHT = 3;
const MAX_POINT_LIGHTS = 6;
const MAX_ITEM_PROPS = 8;
const CORE_POS = new Vector3(0, 1.55, -1.4);

interface RoomVisual {
  entity: Entity;
  group: Group;
  signature: string;
  lightCount: number;
}

interface CreatureVisual {
  entity: Entity;
  group: Group;
  signature: string;
  baseY: number;
  phase: number;
  kind: 'monster' | 'intruder';
  speciesOrRole: string;
  emotionalState: string;
  parts: CreatureParts;
  jawBase: number;
  hpBarFg: Mesh;
  hpFrac: number;
}

interface ItemVisual {
  entity: Entity;
  group: Group;
  itemId: string;
  signature: string;
  home: Vector3;
  phase: number;
  wasPressed: boolean;
  lastAbsorbAt: number;
}

interface FlameVisual {
  roomId: string;
  mesh: Mesh;
  light: PointLight | null;
  phase: number;
  baseScaleY: number;
  baseIntensity: number;
}

interface SpinnerVisual {
  roomId: string;
  obj: Object3D;
  speed: number;
}

interface BubbleVisual {
  roomId: string;
  mesh: Mesh;
  phase: number;
  baseScale: number;
}

const SLOT_OFFSETS: ReadonlyArray<readonly [number, number]> = [
  [-1.1, -0.9],
  [1.1, -0.9],
  [-1.25, 0.35],
  [1.25, 0.35],
  [-0.55, -1.35],
  [0.55, -1.35],
  [-0.55, 1.0],
  [0.55, 1.0],
  [0, 0.1],
  [-1.4, -1.4],
  [1.4, -1.4],
  [0, 1.45],
];

export class DungeonScene {
  private readonly world: World;
  private readonly engine: GameEngine;
  private readonly audio: DungeonAudio;
  private readonly unsubscribe: () => void;
  private disposed = false;

  private readonly rooms = new Map<string, RoomVisual>();
  private readonly creatures = new Map<string, CreatureVisual>();
  private readonly items = new Map<string, ItemVisual>();
  private flames: FlameVisual[] = [];
  private spinners: SpinnerVisual[] = [];
  private bubbles: BubbleVisual[] = [];

  private readonly staticEntities: Entity[] = [];
  private coreOrb: Mesh | null = null;
  private coreCrystal: Mesh | null = null;
  private coreLight: PointLight | null = null;
  private coreRoomId: string | null = null;
  private coreOrbBaseScale = 0.62;
  private particles: Points | null = null;
  private particleGroup: Group | null = null;

  private prevState: GameState | null = null;
  private elapsed = 0;
  private readonly tmpVec = new Vector3();
  private readonly onFirstGesture = (): void => this.audio.resume();

  /**
   * @param audio Optional shared DungeonAudio (so the desktop mute toggle
   * and UI cues use the same context). If omitted, the scene creates its
   * own and cues world events (build/spawn/absorb/death/turn/combo/ending)
   * by diffing state.
   */
  constructor(world: World, engine: GameEngine, audio?: DungeonAudio) {
    this.world = world;
    this.engine = engine;
    this.audio = audio ?? new DungeonAudio();

    world.scene.background = new Color('#05060a');
    world.scene.fog = new FogExp2('#05060a', 0.038);

    const ambient = new Group();
    ambient.add(new AmbientLight('#8a93b8', 0.85));
    ambient.add(new HemisphereLight('#5a6a9c', '#2b2118', 0.9));
    const dir = new DirectionalLight('#ffe0b8', 0.55);
    dir.position.set(3, 8, 2);
    dir.castShadow = false;
    ambient.add(dir);
    this.staticEntities.push(world.createTransformEntity(ambient));

    this.buildParticles();
    window.addEventListener('pointerdown', this.onFirstGesture);

    this.sync(engine.getState(), false);
    this.unsubscribe = engine.subscribe((state) => this.sync(state, true));
  }

  /* ---------------------------------------------------------------- */
  /* Public API                                                        */
  /* ---------------------------------------------------------------- */

  update(delta: number, time: number): void {
    if (this.disposed) return;
    this.elapsed = time;
    void delta;

    // Core pulse.
    if (this.coreOrb && this.coreLight) {
      const pulse = 1 + Math.sin(time * 2.4) * 0.09;
      this.coreOrb.scale.setScalar(this.coreOrbBaseScale * pulse);
      this.coreLight.intensity = 14 + Math.sin(time * 2.4) * 3.5;
    }
    if (this.coreCrystal) {
      this.coreCrystal.rotation.y = time * 0.9;
      this.coreCrystal.rotation.x = Math.sin(time * 0.7) * 0.35;
    }

    // Torch / brazier flames.
    for (const flame of this.flames) {
      const flicker =
        0.82 +
        0.28 * Math.sin(time * 11 + flame.phase) * Math.sin(time * 5.3 + flame.phase * 2);
      flame.mesh.scale.y = flame.baseScaleY * flicker;
      flame.mesh.scale.x = flame.mesh.scale.z =
        flame.baseScaleY * 0.62 * (2 - flicker) * 0.9;
      if (flame.light) flame.light.intensity = flame.baseIntensity * flicker;
    }

    for (const spinner of this.spinners) {
      spinner.obj.rotation.y = time * spinner.speed;
    }
    for (const bubble of this.bubbles) {
      const s = bubble.baseScale * (0.75 + 0.45 * (0.5 + 0.5 * Math.sin(time * 3.2 + bubble.phase)));
      bubble.mesh.scale.set(s, s, s);
    }

    // Mana motes drift.
    if (this.particleGroup) {
      this.particleGroup.rotation.y = time * 0.02;
      this.particleGroup.position.y = Math.sin(time * 0.35) * 0.12;
    }

    // Creatures: chunky bob / hop / wiggle.
    for (const c of this.creatures.values()) {
      const t = time + c.phase;
      const terrified = c.emotionalState === 'terrified';
      const shake = terrified ? Math.sin(time * 34 + c.phase) * 0.02 : 0;
      if (c.speciesOrRole === 'slime') {
        const hop = Math.abs(Math.sin(t * 3.4));
        c.group.position.y = c.baseY + hop * 0.22;
        const squash = 1 - hop * 0.18;
        const widen = 1 / Math.sqrt(squash);
        c.group.scale.set(widen, squash, widen);
        if (c.group.userData.bossScale) c.group.scale.multiplyScalar(1.45);
      } else if (c.speciesOrRole === 'wraith') {
        c.group.position.y = c.baseY + 0.25 + Math.sin(t * 1.6) * 0.14;
        c.group.rotation.z = Math.sin(t * 1.3) * 0.07;
      } else if (c.speciesOrRole === 'spider') {
        c.group.position.y = c.baseY + Math.abs(Math.sin(t * 7)) * 0.035;
        c.group.rotation.y = c.group.userData.faceY + Math.sin(t * 2.2) * 0.16;
      } else {
        const amp = c.kind === 'monster' ? 0.05 : 0.025;
        c.group.position.y = c.baseY + Math.abs(Math.sin(t * 2.6)) * amp;
        c.group.rotation.z = Math.sin(t * 2.6) * 0.03 + shake;
      }
      c.group.position.x = c.group.userData.homeX + shake;
      if (c.parts.jaw) {
        const laugh = c.speciesOrRole === 'skeleton' ? Math.abs(Math.sin(t * 6)) * 0.4 : Math.abs(Math.sin(t * 2.8)) * 0.3;
        c.parts.jaw.rotation.x = c.jawBase + laugh;
      }
      if (c.parts.armL) c.parts.armL.rotation.x = Math.sin(t * 2.6) * 0.35;
      if (c.parts.armR) c.parts.armR.rotation.x = -Math.sin(t * 2.6) * 0.35;
      if (c.parts.head) c.parts.head.rotation.y = Math.sin(t * 0.9) * 0.22;
    }

    // Inventory props: bob, click-to-absorb (desktop), grab-to-Core (VR).
    const immersive = this.world.visibilityState.peek() !== VisibilityState.NonImmersive;
    for (const item of this.items.values()) {
      const grabbed = item.entity.hasComponent(Grabbed);
      if (!grabbed) {
        item.group.position.y = item.home.y + Math.sin(time * 1.8 + item.phase) * 0.06;
        item.group.rotation.y = time * 0.6 + item.phase;
      }
      const pressed = item.entity.hasComponent(Pressed);
      if (pressed && !item.wasPressed && !immersive) {
        this.tryAbsorb(item);
      }
      item.wasPressed = pressed;

      item.group.getWorldPosition(this.tmpVec);
      const distToCore = this.tmpVec.distanceTo(CORE_POS);
      if ((grabbed && distToCore < 1.05) || (!grabbed && distToCore < 0.7)) {
        this.tryAbsorb(item);
      }
    }
  }

  /**
   * Comfort: 'teleport' disables smooth sliding (teleport arc remains the
   * locomotion), 'smooth' enables thumbstick sliding with a comfort
   * vignette. Snap turning is independent. No-op if the coordinator did
   * not enable locomotion in the world features.
   */
  setComfort(mode: 'teleport' | 'smooth', snapTurn: boolean): void {
    const locomotion = this.world.getSystem(LocomotionSystem);
    if (!locomotion) return;
    locomotion.config.slidingSpeed.value = mode === 'smooth' ? 2.4 : 0;
    locomotion.config.comfortAssist.value = mode === 'smooth' ? 0.55 : 0;
    locomotion.config.turningMethod.value = snapTurn
      ? TurningMethod.SnapTurn
      : TurningMethod.SmoothTurn;
  }

  setMuted(muted: boolean): void {
    this.audio.setMuted(muted);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.unsubscribe();
    window.removeEventListener('pointerdown', this.onFirstGesture);
    for (const room of this.rooms.values()) this.destroyVisual(room.entity, room.group);
    for (const c of this.creatures.values()) this.destroyVisual(c.entity, c.group);
    for (const item of this.items.values()) this.destroyVisual(item.entity, item.group);
    for (const entity of this.staticEntities) {
      if (entity.object3D) disposeObject(entity.object3D);
      entity.dispose({ disposeResources: false });
    }
    this.rooms.clear();
    this.creatures.clear();
    this.items.clear();
    this.world.scene.fog = null;
    this.world.scene.background = null;
  }

  /* ---------------------------------------------------------------- */
  /* State sync (diff by id)                                           */
  /* ---------------------------------------------------------------- */

  private sync(state: GameState, cue: boolean): void {
    if (cue && this.prevState) this.cueDiffs(this.prevState, state);
    this.syncRooms(state);
    this.syncCreatures(state);
    this.syncItems(state);
    this.coreOrbBaseScale = 0.62 + Math.min(0.3, (state.coreLevel - 1) * 0.08);
    this.prevState = state;
  }

  private cueDiffs(prev: GameState, next: GameState): void {
    if (next.rooms.length > prev.rooms.length) {
      const added = next.rooms[next.rooms.length - 1];
      this.audio.playCue('build', { x: added.x * CELL_SIZE, y: 1, z: added.z * CELL_SIZE });
    }
    if (next.monsters.length > prev.monsters.length) {
      const added = next.monsters[next.monsters.length - 1];
      const room = next.rooms.find((r) => r.id === added.roomId);
      this.audio.playCue('spawn', room ? { x: room.x * CELL_SIZE, y: 1, z: room.z * CELL_SIZE } : undefined);
    }
    if (next.stats.absorbed > prev.stats.absorbed) {
      this.audio.playCue('absorb', { x: CORE_POS.x, y: CORE_POS.y, z: CORE_POS.z });
    }
    if (next.combinations.length > prev.combinations.length) this.audio.playCue('combo');
    if (next.stats.kills > prev.stats.kills) this.audio.playCue('death');
    if (next.coreHp < prev.coreHp) this.audio.playCue('hit', { x: 0, y: 1.5, z: -1.4 });
    if (next.ending && !prev.ending) this.audio.playCue('ending');
    else if (next.turn > prev.turn) this.audio.playCue('turn');
  }

  private syncRooms(state: GameState): void {
    const occupied = new Set(state.rooms.map((r) => `${r.x},${r.z}`));
    const seen = new Set<string>();
    for (const room of state.rooms) {
      seen.add(room.id);
      const mask =
        (occupied.has(`${room.x},${room.z - 1}`) ? 1 : 0) |
        (occupied.has(`${room.x},${room.z + 1}`) ? 2 : 0) |
        (occupied.has(`${room.x - 1},${room.z}`) ? 4 : 0) |
        (occupied.has(`${room.x + 1},${room.z}`) ? 8 : 0);
      const signature = `${room.kind}|${room.level}|${mask}`;
      const existing = this.rooms.get(room.id);
      if (existing && existing.signature === signature) continue;
      if (existing) this.removeRoom(room.id, existing);
      this.rooms.set(room.id, this.buildRoom(room, mask, signature));
    }
    for (const [id, visual] of [...this.rooms]) {
      if (!seen.has(id)) {
        this.removeRoom(id, visual);
        this.rooms.delete(id);
      }
    }
  }

  private removeRoom(id: string, visual: RoomVisual): void {
    this.flames = this.flames.filter((f) => f.roomId !== id);
    this.spinners = this.spinners.filter((s) => s.roomId !== id);
    this.bubbles = this.bubbles.filter((b) => b.roomId !== id);
    if (id === this.coreRoomId) {
      this.coreRoomId = null;
      this.coreOrb = null;
      this.coreCrystal = null;
      this.coreLight = null;
    }
    this.destroyVisual(visual.entity, visual.group);
  }

  private syncCreatures(state: GameState): void {
    const roomById = new Map(state.rooms.map((r) => [r.id, r]));
    const slotCounters = new Map<string, number>();
    const seen = new Set<string>();

    const place = (
      key: string,
      signature: string,
      roomId: string,
      kind: 'monster' | 'intruder',
      speciesOrRole: string,
      emotionalState: string,
      hpFrac: number,
      build: () => Group,
    ): void => {
      const room = roomById.get(roomId);
      if (!room) return;
      seen.add(key);
      const slotKey = `${roomId}|${kind}`;
      const slot = slotCounters.get(slotKey) ?? 0;
      slotCounters.set(slotKey, slot + 1);
      const offset = SLOT_OFFSETS[slot % SLOT_OFFSETS.length];
      // Monsters guard the back of the room, intruders enter from the front.
      const localX = offset[0] * (kind === 'monster' ? 1 : -1);
      const localZ = kind === 'monster' ? offset[1] : -offset[1] + 0.4;
      const homeX = room.x * CELL_SIZE + localX;
      const homeZ = room.z * CELL_SIZE + localZ;
      const faceY = kind === 'monster' ? 0 : Math.PI;

      let visual = this.creatures.get(key);
      if (!visual || visual.signature !== signature) {
        if (visual) this.destroyVisual(visual.entity, visual.group);
        const group = build();
        const parts = (group.userData.parts ?? {}) as CreatureParts;
        const topY = (group.userData.topY as number) ?? 1.6;
        // HP bar above the head.
        const bar = new Group();
        bar.position.set(0, topY + 0.22, 0);
        bar.add(voxelBox(colorMaterial('#14161c'), 0.64, 0.09, 0.04, 0, 0, 0));
        const fg = voxelBox(
          colorMaterial(kind === 'monster' ? '#57d977' : '#ff5566', { basic: true }),
          0.6,
          0.06,
          0.05,
          0,
          0,
          0.01,
        );
        bar.add(fg);
        group.add(bar);
        group.userData.bossScale = signature.endsWith('|2');
        const entity = this.world.createTransformEntity(group);
        visual = {
          entity,
          group,
          signature,
          baseY: 0,
          phase: phaseFor(key),
          kind,
          speciesOrRole,
          emotionalState,
          parts,
          jawBase: parts.jaw ? parts.jaw.rotation.x : 0,
          hpBarFg: fg,
          hpFrac: -1,
        };
        this.creatures.set(key, visual);
      }
      visual.emotionalState = emotionalState;
      visual.group.position.set(homeX, visual.baseY, homeZ);
      visual.group.rotation.y = faceY;
      visual.group.userData.homeX = homeX;
      visual.group.userData.faceY = faceY;
      if (Math.abs(visual.hpFrac - hpFrac) > 0.001) {
        visual.hpFrac = hpFrac;
        const w = Math.max(0.02, 0.6 * hpFrac);
        visual.hpBarFg.scale.x = w;
        visual.hpBarFg.position.x = -(0.6 - w) / 2;
      }
    };

    for (const m of state.monsters) {
      if (!m.alive) continue;
      place(
        `m:${m.id}`,
        `${m.species}|${m.stage}`,
        m.roomId,
        'monster',
        m.species,
        m.fear > 60 ? 'terrified' : 'wary',
        m.maxHp > 0 ? m.hp / m.maxHp : 1,
        () => buildMonsterMesh(m.species, m.stage),
      );
    }
    for (const intruder of state.intruders) {
      if (!intruder.alive) continue;
      place(
        `i:${intruder.id}`,
        `${intruder.role}|${intruder.name}`,
        intruder.roomId,
        'intruder',
        intruder.role,
        intruder.emotionalState,
        intruder.maxHp > 0 ? intruder.hp / intruder.maxHp : 1,
        () => buildIntruderMesh(intruder.role, intruder.name),
      );
    }
    for (const [key, visual] of [...this.creatures]) {
      if (!seen.has(key)) {
        this.destroyVisual(visual.entity, visual.group);
        this.creatures.delete(key);
      }
    }
  }

  private syncItems(state: GameState): void {
    const shown = state.inventory.slice(0, MAX_ITEM_PROPS);
    const seen = new Set<string>();
    shown.forEach((item, index) => {
      seen.add(item.id);
      const signature = `${item.name}|${item.tags.join(',')}`;
      let visual = this.items.get(item.id);
      if (!visual || visual.signature !== signature) {
        if (visual) this.destroyVisual(visual.entity, visual.group);
        const group = buildItemProp(item);
        const entity = this.world.createTransformEntity(group);
        entity.addComponent(RayInteractable);
        entity.addComponent(PokeInteractable);
        entity.addComponent(DistanceGrabbable, {
          movementMode: MovementMode.MoveFromTarget,
          returnToOrigin: true,
          scale: false,
        });
        visual = {
          entity,
          group,
          itemId: item.id,
          signature,
          home: new Vector3(),
          phase: phaseFor(item.id),
          wasPressed: false,
          lastAbsorbAt: -10,
        };
        this.items.set(item.id, visual);
      }
      // Arc around the Core pedestal, opening toward the player (+Z).
      const count = Math.max(1, shown.length);
      const angle = Math.PI * (0.15 + 0.7 * (count === 1 ? 0.5 : index / (count - 1)));
      const radius = 1.25;
      visual.home.set(
        CORE_POS.x + Math.cos(angle) * radius,
        1.0,
        CORE_POS.z + Math.sin(angle) * radius * 0.72,
      );
      if (!visual.entity.hasComponent(Grabbed)) {
        visual.group.position.copy(visual.home);
      }
    });
    for (const [id, visual] of [...this.items]) {
      if (!seen.has(id)) {
        this.destroyVisual(visual.entity, visual.group);
        this.items.delete(id);
      }
    }
  }

  private tryAbsorb(item: ItemVisual): void {
    if (this.elapsed - item.lastAbsorbAt < 0.9) return;
    item.lastAbsorbAt = this.elapsed;
    this.audio.resume();
    this.engine.absorbItem(item.itemId);
  }

  private destroyVisual(entity: Entity, group: Group): void {
    disposeObject(group);
    entity.dispose({ disposeResources: false });
  }

  /* ---------------------------------------------------------------- */
  /* Particles                                                         */
  /* ---------------------------------------------------------------- */

  private buildParticles(): void {
    const count = 320;
    const positions = new Float32Array(count * 3);
    const rng = mulberry32(1337);
    for (let i = 0; i < count; i++) {
      positions[i * 3] = (rng() - 0.5) * 9;
      positions[i * 3 + 1] = 0.2 + rng() * 3.1;
      positions[i * 3 + 2] = 2.5 - rng() * 16;
    }
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(positions, 3));
    const material = new PointsMaterial({
      color: '#7fe7ff',
      size: 0.035,
      transparent: true,
      opacity: 0.65,
      depthWrite: false,
      blending: AdditiveBlending,
      sizeAttenuation: true,
    });
    this.particles = new Points(geometry, material);
    this.particles.frustumCulled = false;
    this.particleGroup = new Group();
    this.particleGroup.add(this.particles);
    this.staticEntities.push(this.world.createTransformEntity(this.particleGroup));
  }

  /* ---------------------------------------------------------------- */
  /* Room construction                                                 */
  /* ---------------------------------------------------------------- */

  private lightBudgetLeft(): number {
    let used = 0;
    for (const room of this.rooms.values()) used += room.lightCount;
    return MAX_POINT_LIGHTS - used;
  }

  private buildRoom(room: Room, mask: number, signature: string): RoomVisual {
    const mats = getVoxelMaterials();
    const group = new Group();
    group.position.set(room.x * CELL_SIZE, 0, room.z * CELL_SIZE);
    const rng = mulberry32(room.x * 73856093 ^ room.z * 19349663 ^ room.kind.length * 83492791);
    let lightCount = 0;
    const usedByOthers = MAX_POINT_LIGHTS - this.lightBudgetLeft();
    const wantLight = (): boolean => {
      if (lightCount + usedByOthers >= MAX_POINT_LIGHTS) return false;
      lightCount++;
      return true;
    };

    const floorMat = floorMaterialFor(room.kind, mats);
    const wallMat = wallMaterialFor(room.kind, mats);
    const batch = new InstanceBatch();

    // Floor: 4x4 one-metre tiles, top surface at y=0.
    for (let ix = 0; ix < 4; ix++) {
      for (let iz = 0; iz < 4; iz++) {
        const checker = (ix + iz) % 2 === 0;
        batch.add(
          checker ? floorMat : mats.stoneDark,
          -1.5 + ix,
          -0.25,
          -1.5 + iz,
          1,
          0.5,
          1,
        );
      }
    }

    // Walls: perimeter voxel blocks, door gaps (2 wide, lintel on top)
    // wherever a neighbouring room exists. mask: 1=N(-z) 2=S(+z) 4=W 8=E.
    const sides: Array<{ dx: number; dz: number; door: boolean }> = [
      { dx: 0, dz: -1, door: (mask & 1) !== 0 },
      { dx: 0, dz: 1, door: (mask & 2) !== 0 },
      { dx: -1, dz: 0, door: (mask & 4) !== 0 },
      { dx: 1, dz: 0, door: (mask & 8) !== 0 },
    ];
    for (const side of sides) {
      for (let i = 0; i < 4; i++) {
        const along = -1.5 + i;
        const isDoorCell = side.door && (i === 1 || i === 2);
        for (let level = 0; level < WALL_HEIGHT; level++) {
          if (isDoorCell && level < 2) continue;
          const mat = rng() < 0.14 ? mats.stoneDark : wallMat;
          const x = side.dx !== 0 ? side.dx * 1.82 : along;
          const z = side.dz !== 0 ? side.dz * 1.82 : along;
          batch.add(
            mat,
            x,
            0.5 + level,
            z,
            side.dx !== 0 ? 0.36 : 1,
            1,
            side.dz !== 0 ? 0.36 : 1,
          );
        }
      }
      // Door frame posts.
      if (side.door) {
        for (const s of [-1.05, 1.05]) {
          const x = side.dx !== 0 ? side.dx * 1.82 : s;
          const z = side.dz !== 0 ? side.dz * 1.82 : s;
          batch.add(mats.woodDark, x, 1, z, 0.22, 2, 0.22);
        }
      }
    }
    batch.buildInto(group);

    // Ceiling beams (open top: light + VR comfort, still reads as a dungeon).
    for (const bx of [-1.2, 0, 1.2]) {
      group.add(voxelBox(mats.woodDark, 0.24, 0.24, 3.9, bx, WALL_HEIGHT + 0.12, 0));
    }

    this.addRoomProps(room, group, rng, wantLight);

    const entity = this.world.createTransformEntity(group);
    return { entity, group, signature, lightCount };
  }

  private addTorch(
    room: Room,
    group: Group,
    x: number,
    y: number,
    z: number,
    wantLight: () => boolean,
    lightColor = '#ff9a3d',
  ): void {
    const mats = getVoxelMaterials();
    group.add(voxelBox(mats.woodDark, 0.09, 0.42, 0.09, x, y, z));
    const flame = voxelCone(
      colorMaterial('#ff8c2e', { basic: true, transparent: true, opacity: 0.92 }),
      0.13,
      0.42,
      x,
      y + 0.42,
      z,
    );
    group.add(flame);
    const inner = voxelCone(colorMaterial('#ffd94d', { basic: true }), 0.07, 0.26, x, y + 0.4, z);
    group.add(inner);
    let light: PointLight | null = null;
    if (wantLight()) {
      light = new PointLight(lightColor, 7, 8.5, 1.8);
      light.position.set(x, y + 0.55, z);
      light.castShadow = false;
      group.add(light);
    }
    this.flames.push({
      roomId: room.id,
      mesh: flame,
      light,
      phase: phaseFor(`${room.id}:${x}:${z}`),
      baseScaleY: 0.42,
      baseIntensity: 7,
    });
  }

  /** Kind-specific dressing. Returns extra point lights used. */
  private addRoomProps(
    room: Room,
    group: Group,
    rng: () => number,
    wantLight: () => boolean,
  ): number {
    const mats = getVoxelMaterials();
    let lights = 0;
    const torch = (x: number, y: number, z: number, color?: string): void => {
      const before = this.flames.length;
      this.addTorch(room, group, x, y, z, wantLight, color);
      if (this.flames.length > before && this.flames[this.flames.length - 1].light) lights++;
    };
    const rubble = (n: number): void => {
      for (let i = 0; i < n; i++) {
        const s = 0.14 + rng() * 0.3;
        group.add(
          voxelBox(
            rng() < 0.5 ? mats.stone : mats.stoneDark,
            s,
            s * 0.7,
            s,
            (rng() - 0.5) * 3.1,
            s * 0.32,
            (rng() - 0.5) * 3.1,
            rng() * Math.PI,
          ),
        );
      }
    };
    const pillars = (matKey: VoxelMaterialKey = 'stone'): void => {
      for (const [x, z] of [
        [-1.45, -1.45],
        [1.45, -1.45],
        [-1.45, 1.45],
        [1.45, 1.45],
      ] as const) {
        group.add(voxelBox(mats[matKey], 0.42, WALL_HEIGHT, 0.42, x, WALL_HEIGHT / 2, z));
        group.add(voxelBox(mats.stoneDark, 0.56, 0.22, 0.56, x, WALL_HEIGHT - 0.1, z));
      }
    };

    switch (room.kind) {
      case 'core_chamber': {
        pillars('runes');
        // Pedestal + steps at local (0,-1.4) == world CORE_POS xz.
        group.add(voxelBox(mats.stoneDark, 1.5, 0.22, 1.5, 0, 0.11, -1.4));
        group.add(voxelBox(mats.stone, 1.05, 0.5, 1.05, 0, 0.47, -1.4));
        group.add(voxelBox(mats.runes, 0.72, 0.42, 0.72, 0, 0.93, -1.4));
        const orbGroup = new Group();
        orbGroup.position.set(0, CORE_POS.y, -1.4);
        const orb = voxelSphere(
          colorMaterial('#7fe7ff', { basic: true, transparent: true, opacity: 0.5 }),
          0.31,
          0,
          0,
          0,
        );
        orbGroup.add(orb);
        const crystal = new Mesh(
          new IcosahedronGeometry(0.2, 0),
          colorMaterial('#d8fbff', { basic: true }),
        );
        orbGroup.add(crystal);
        this.coreOrb = orb;
        this.coreRoomId = room.id;
        this.coreCrystal = crystal;
        if (wantLight()) {
          lights++;
          this.coreLight = new PointLight('#59d8ff', 14, 11, 1.7);
          this.coreLight.castShadow = false;
          orbGroup.add(this.coreLight);
        }
        group.add(orbGroup);
        // Rotating rune ring around the pedestal.
        const ring = new Group();
        ring.position.set(0, 0.06, -1.4);
        for (let i = 0; i < 12; i++) {
          const a = (i / 12) * Math.PI * 2;
          ring.add(
            voxelBox(mats.runes, 0.3, 0.05, 0.18, Math.cos(a) * 1.05, 0, Math.sin(a) * 1.05, -a),
          );
        }
        group.add(ring);
        this.spinners.push({ roomId: room.id, obj: ring, speed: 0.25 });
        torch(-1.55, 1.15, -1.55);
        torch(1.55, 1.15, -1.55);
        // Banners.
        for (const x of [-1.1, 1.1]) {
          group.add(voxelBox(colorMaterial('#5e2b6e'), 0.55, 1.5, 0.06, x, 2, -1.58));
          group.add(voxelBox(mats.gold, 0.2, 0.2, 0.07, x, 2.25, -1.58, Math.PI / 4));
        }
        break;
      }
      case 'starter_tunnel':
      case 'corridor': {
        // Timber support frames + crates + rubble.
        for (const z of [-1.2, 0.6]) {
          group.add(voxelBox(mats.woodDark, 0.22, 2.6, 0.22, -1.35, 1.3, z));
          group.add(voxelBox(mats.woodDark, 0.22, 2.6, 0.22, 1.35, 1.3, z));
          group.add(voxelBox(mats.woodDark, 3, 0.24, 0.24, 0, 2.65, z));
        }
        group.add(voxelBox(mats.wood, 0.62, 0.62, 0.62, -1.25, 0.31, 1.2, 0.3));
        group.add(voxelBox(mats.wood, 0.48, 0.48, 0.48, -1.2, 0.86, 1.25, -0.2));
        group.add(voxelBox(mats.woodDark, 0.55, 0.55, 0.55, 1.3, 0.28, -1.3, 0.5));
        rubble(7);
        torch(1.55, 1.5, 0.2);
        break;
      }
      case 'mossy_ruins': {
        for (const [x, z, h] of [
          [-1.4, -1.4, 2.2],
          [1.4, -1.4, 1.1],
          [-1.4, 1.4, 0.7],
          [1.4, 1.4, 1.8],
        ] as const) {
          group.add(voxelBox(mats.mossy, 0.45, h, 0.45, x, h / 2, z));
          group.add(voxelBox(mats.mossy, 0.5, 0.3, 0.5, x + 0.45, 0.15, z + 0.3, rng()));
        }
        // Vines: hanging leaf boxes on two walls.
        for (let i = 0; i < 26; i++) {
          const onNorth = rng() < 0.5;
          const along = (rng() - 0.5) * 3.2;
          const len = 0.3 + rng() * 1.3;
          group.add(
            voxelBox(
              mats.leaf,
              0.2,
              len,
              0.12,
              onNorth ? along : -1.58,
              WALL_HEIGHT - len / 2,
              onNorth ? -1.58 : along,
            ),
          );
        }
        rubble(9);
        break;
      }
      case 'library': {
        for (const [x, z, ry] of [
          [-1.05, -1.5, 0],
          [0.15, -1.5, 0],
          [1.35, -1.5, 0],
          [-1.5, 0.4, Math.PI / 2],
          [1.5, 0.4, -Math.PI / 2],
        ] as const) {
          group.add(voxelBox(mats.woodDark, 1.1, 2.5, 0.34, x, 1.25, z, ry));
          group.add(voxelBox(mats.books, 1.0, 2.3, 0.1, x, 1.25, z, ry));
          // Offset the book face toward the room centre.
          const face = group.children[group.children.length - 1];
          if (Math.abs(x) > 1.4) face.position.x += x < 0 ? 0.16 : -0.16;
          else face.position.z += 0.16;
        }
        // Reading table + stacked books + candle.
        group.add(voxelBox(mats.wood, 1.3, 0.12, 0.8, 0, 0.78, 0.5));
        for (const [x, z] of [
          [-0.55, 0.2],
          [0.55, 0.2],
          [-0.55, 0.8],
          [0.55, 0.8],
        ] as const) {
          group.add(voxelBox(mats.woodDark, 0.12, 0.78, 0.12, x, 0.39, z));
        }
        const bookColors = ['#a63d40', '#3d6ea6', '#4d9c57'];
        bookColors.forEach((color, i) => {
          group.add(voxelBox(colorMaterial(color), 0.4 - i * 0.05, 0.09, 0.3, -0.3, 0.89 + i * 0.1, 0.5, i * 0.25));
        });
        torch(0.42, 0.86, 0.5, '#ffc46b');
        break;
      }
      case 'prison': {
        // Two barred cells along the west wall.
        for (const z of [-0.85, 0.85]) {
          group.add(voxelBox(mats.iron, 0.08, 2.4, 1.6, -0.85, 1.2, z));
          group.add(voxelBox(mats.iron, 0.85, 2.4, 0.08, -1.25, 1.2, z - 0.8));
          group.add(voxelBox(mats.iron, 0.85, 2.4, 0.08, -1.25, 1.2, z + 0.8));
          group.add(voxelBox(mats.dirt, 0.8, 0.1, 1.4, -1.25, 0.05, z)); // straw-ish floor
          group.add(voxelBox(mats.bone, 0.3, 0.12, 0.16, -1.35, 0.14, z + 0.4, 0.6)); // old bones
        }
        // Chains from the ceiling.
        for (const [x, z] of [
          [0.8, -1.2],
          [1.2, 0.9],
        ] as const) {
          for (let i = 0; i < 5; i++) {
            group.add(voxelBox(colorMaterial('#33383f'), 0.09, 0.16, 0.09, x, 2.85 - i * 0.18, z, i * 0.6));
          }
        }
        torch(1.55, 1.6, -0.4);
        rubble(4);
        break;
      }
      case 'fungal_cavern': {
        const mushroom = (x: number, z: number, s: number): void => {
          group.add(voxelBox(colorMaterial('#d8cfb8'), 0.16 * s, 0.5 * s, 0.16 * s, x, 0.25 * s, z));
          const cap = voxelCone(mats.fungus, 0.42 * s, 0.4 * s, x, 0.68 * s, z);
          group.add(cap);
          const glow = voxelSphere(mats.fungusGlow, 0.09 * s, x + 0.18 * s, 0.78 * s, z + 0.1 * s, 0.6);
          group.add(glow);
          this.bubbles.push({ roomId: room.id, mesh: glow, phase: phaseFor(`${room.id}:${x}:${z}`), baseScale: 0.18 * s });
        };
        mushroom(-1.3, -1.25, 1.5);
        mushroom(1.35, -1.1, 1.15);
        mushroom(-1.45, 0.9, 0.9);
        mushroom(1.2, 1.3, 1.3);
        mushroom(0.4, -1.5, 0.7);
        mushroom(-0.7, 1.5, 0.65);
        for (let i = 0; i < 14; i++) {
          group.add(
            voxelSphere(mats.fungusGlow, 0.05 + rng() * 0.05, (rng() - 0.5) * 3.3, 0.06, (rng() - 0.5) * 3.3, 0.55),
          );
        }
        if (wantLight()) {
          lights++;
          const light = new PointLight('#3fe8a8', 8, 9, 1.8);
          light.position.set(0, 1.8, 0);
          light.castShadow = false;
          group.add(light);
        }
        break;
      }
      case 'torchlit_hall': {
        pillars('torchStone');
        // Red carpet down the middle.
        for (let i = 0; i < 4; i++) {
          group.add(voxelBox(colorMaterial('#7a2436'), 1.1, 0.05, 0.96, 0, 0.03, -1.5 + i));
          group.add(voxelBox(mats.gold, 1.16, 0.03, 0.08, 0, 0.02, -1.02 + i));
        }
        torch(-1.58, 1.7, -0.8);
        torch(1.58, 1.7, -0.8);
        torch(-1.58, 1.7, 0.8);
        torch(1.58, 1.7, 0.8);
        for (const x of [-0.9, 0.9]) {
          group.add(voxelBox(colorMaterial('#7a2436'), 0.6, 1.6, 0.06, x, 1.95, -1.58));
        }
        break;
      }
      case 'treasure_vault': {
        const pile = (x: number, z: number, s: number): void => {
          group.add(voxelCone(mats.gold, 0.55 * s, 0.5 * s, x, 0.25 * s, z));
          group.add(voxelSphere(mats.gold, 0.34 * s, x + 0.3 * s, 0.1, z + 0.2 * s, 0.45));
        };
        pile(-1.15, -1.15, 1.25);
        pile(1.2, -1.2, 1);
        pile(-1.25, 1.15, 0.9);
        pile(0.2, -1.45, 0.8);
        // Chests with gems.
        for (const [x, z, ry] of [
          [1.25, 1.1, -0.4],
          [0.9, 0.2, 0.3],
        ] as const) {
          group.add(voxelBox(mats.woodDark, 0.72, 0.42, 0.5, x, 0.21, z, ry));
          group.add(voxelBox(mats.gold, 0.76, 0.12, 0.54, x, 0.48, z, ry));
        }
        const gemColors = ['#ff4d6d', '#4dd2ff', '#7dff8a', '#c44dff'];
        gemColors.forEach((color, i) => {
          group.add(
            voxelSphere(colorMaterial(color, { basic: true }), 0.09, -0.9 + i * 0.55, 0.12, 1.45 - (i % 2) * 0.3),
          );
        });
        torch(0, 1.9, -1.58, '#ffc46b');
        break;
      }
      case 'trap_room': {
        // Pressure plates with rune centres.
        for (const [x, z] of [
          [-0.8, -0.6],
          [0.7, 0.1],
          [-0.2, 1.0],
          [1.0, -1.1],
        ] as const) {
          group.add(voxelBox(mats.stoneDark, 0.85, 0.09, 0.85, x, 0.05, z));
          group.add(voxelBox(colorMaterial('#d93b4d', { basic: true }), 0.3, 0.11, 0.3, x, 0.06, z, Math.PI / 4));
        }
        // Spike strips (some sprung).
        for (let row = 0; row < 2; row++) {
          for (let i = 0; i < 6; i++) {
            const sprung = rng() < 0.55;
            const spike = voxelCone(
              colorMaterial('#b9bec9'),
              0.09,
              sprung ? 0.55 : 0.16,
              -1.35 + i * 0.54,
              (sprung ? 0.55 : 0.16) / 2,
              row === 0 ? -1.45 : 1.5,
            );
            group.add(spike);
          }
        }
        // Dart holes + warning stripes.
        for (let i = 0; i < 5; i++) {
          group.add(voxelBox(colorMaterial('#0d0e13'), 0.16, 0.16, 0.06, -1.2 + i * 0.6, 1.5, -1.6));
          group.add(
            voxelBox(
              colorMaterial(i % 2 ? '#c9a227' : '#24222e'),
              0.5,
              0.14,
              0.05,
              -1.25 + i * 0.62,
              2.45,
              -1.6,
            ),
          );
        }
        torch(1.58, 1.8, 1.2, '#ff7a4d');
        break;
      }
      case 'spawner_den': {
        // Nest ring of dirt/wood with eggs.
        for (let i = 0; i < 10; i++) {
          const a = (i / 10) * Math.PI * 2;
          group.add(
            voxelBox(
              i % 2 ? mats.dirt : mats.woodDark,
              0.42,
              0.34,
              0.3,
              Math.cos(a) * 0.95,
              0.17,
              Math.sin(a) * 0.95,
              -a,
            ),
          );
        }
        for (const [x, z, s] of [
          [-0.3, -0.2, 0.3],
          [0.28, 0.12, 0.36],
          [0, 0.42, 0.26],
          [-0.05, -0.45, 0.24],
        ] as const) {
          group.add(voxelSphere(mats.bone, s, x, s * 0.8, z, 1.25));
          group.add(voxelSphere(mats.fungusGlow, s * 0.35, x + s * 0.4, s * 1.5, z, 0.6));
        }
        group.add(voxelBox(mats.bone, 0.5, 0.1, 0.14, -1.3, 0.08, 1.2, 0.7));
        group.add(voxelBox(mats.bone, 0.4, 0.1, 0.14, 1.35, 0.08, -1.1, -0.4));
        rubble(5);
        break;
      }
      case 'locked_gate': {
        // Heavy barred gate across the north side + padlock.
        group.add(voxelBox(mats.iron, 2.3, 2.6, 0.12, 0, 1.3, -1.55));
        group.add(voxelBox(mats.woodDark, 2.5, 0.3, 0.2, 0, 2.72, -1.55));
        group.add(voxelBox(mats.woodDark, 0.3, 2.9, 0.24, -1.3, 1.45, -1.55));
        group.add(voxelBox(mats.woodDark, 0.3, 2.9, 0.24, 1.3, 1.45, -1.55));
        group.add(voxelBox(mats.gold, 0.34, 0.42, 0.18, 0, 1.25, -1.42));
        group.add(voxelBox(colorMaterial('#24222e'), 0.12, 0.18, 0.2, 0, 1.28, -1.42));
        for (const x of [-0.8, 0.8]) {
          group.add(voxelBox(mats.runes, 0.4, 0.4, 0.06, x, 2.1, -1.46));
        }
        torch(-1.58, 1.7, 0.6);
        torch(1.58, 1.7, 0.6);
        rubble(4);
        break;
      }
      case 'alchemy_lab': {
        // Workbench with bubbling flasks.
        group.add(voxelBox(mats.wood, 2.2, 0.12, 0.85, 0, 0.85, -1.15));
        for (const x of [-1, 1]) group.add(voxelBox(mats.woodDark, 0.14, 0.85, 0.7, x, 0.42, -1.15));
        const flaskColors = ['#59ffc0', '#c44dff', '#4dd2ff', '#ffb84d'];
        flaskColors.forEach((color, i) => {
          const x = -0.8 + i * 0.52;
          const flask = voxelSphere(
            colorMaterial(color, { transparent: true, opacity: 0.75, emissive: color, emissiveIntensity: 0.55 }),
            0.17,
            x,
            1.08,
            -1.15,
            1.1,
          );
          group.add(flask);
          group.add(voxelBox(colorMaterial('#cfd8e3', { transparent: true, opacity: 0.6 }), 0.09, 0.22, 0.09, x, 1.32, -1.15));
          const bubble = voxelSphere(colorMaterial(color, { basic: true }), 0.06, x, 1.5, -1.15);
          group.add(bubble);
          this.bubbles.push({ roomId: room.id, mesh: bubble, phase: i * 1.7, baseScale: 0.12 });
        });
        // Cauldron.
        const cauldron = voxelSphere(colorMaterial('#24222e'), 0.48, 1.15, 0.42, 0.9, 0.85);
        group.add(cauldron);
        const brew = voxelSphere(
          colorMaterial('#57d977', { basic: true, transparent: true, opacity: 0.9 }),
          0.4,
          1.15,
          0.72,
          0.9,
          0.3,
        );
        group.add(brew);
        this.bubbles.push({ roomId: room.id, mesh: brew, phase: 0.6, baseScale: 0.8 });
        // Bottle shelf.
        group.add(voxelBox(mats.woodDark, 1.6, 0.1, 0.32, -1.5, 1.7, 0.3, Math.PI / 2));
        for (let i = 0; i < 5; i++) {
          group.add(
            voxelBox(
              colorMaterial(flaskColors[i % flaskColors.length], { transparent: true, opacity: 0.8 }),
              0.14,
              0.3 + (i % 3) * 0.08,
              0.14,
              -1.5,
              1.92,
              -0.3 + i * 0.3,
            ),
          );
        }
        if (wantLight()) {
          lights++;
          const light = new PointLight('#8affc0', 6, 8, 1.8);
          light.position.set(0, 1.9, -0.6);
          light.castShadow = false;
          group.add(light);
        }
        break;
      }
      case 'runic_chamber': {
        pillars('runes');
        // Floor rune ring + orbiting rune stones.
        const ring = new Group();
        ring.position.set(0, 0.05, 0);
        for (let i = 0; i < 16; i++) {
          const a = (i / 16) * Math.PI * 2;
          ring.add(voxelBox(mats.runes, 0.36, 0.06, 0.22, Math.cos(a) * 1.25, 0, Math.sin(a) * 1.25, -a));
        }
        group.add(ring);
        this.spinners.push({ roomId: room.id, obj: ring, speed: -0.18 });
        const orbit = new Group();
        orbit.position.set(0, 1.7, 0);
        for (let i = 0; i < 5; i++) {
          const a = (i / 5) * Math.PI * 2;
          orbit.add(voxelBox(mats.runes, 0.24, 0.36, 0.12, Math.cos(a) * 1.05, Math.sin(a * 3) * 0.18, Math.sin(a) * 1.05, -a));
        }
        group.add(orbit);
        this.spinners.push({ roomId: room.id, obj: orbit, speed: 0.45 });
        // Obelisks.
        for (const [x, z] of [
          [-1.35, 0],
          [1.35, 0],
        ] as const) {
          group.add(voxelBox(mats.stoneDark, 0.4, 1.5, 0.4, x, 0.75, z));
          const tip = voxelCone(mats.runes, 0.3, 0.5, x, 1.75, z);
          group.add(tip);
        }
        if (wantLight()) {
          lights++;
          const light = new PointLight('#9a6bff', 9, 9.5, 1.8);
          light.position.set(0, 2, 0);
          light.castShadow = false;
          group.add(light);
        }
        break;
      }
    }
    return lights;
  }
}

function floorMaterialFor(kind: RoomKind, mats: Record<VoxelMaterialKey, Material>) {
  switch (kind) {
    case 'starter_tunnel':
    case 'spawner_den':
      return mats.dirt;
    case 'mossy_ruins':
      return mats.mossy;
    case 'fungal_cavern':
      return mats.fungus;
    case 'torchlit_hall':
    case 'treasure_vault':
      return mats.torchStone;
    case 'runic_chamber':
    case 'core_chamber':
      return mats.stoneDark;
    default:
      return mats.floor;
  }
}

function wallMaterialFor(kind: RoomKind, mats: Record<VoxelMaterialKey, Material>) {
  switch (kind) {
    case 'mossy_ruins':
      return mats.mossy;
    case 'fungal_cavern':
      return mats.fungus;
    case 'torchlit_hall':
    case 'treasure_vault':
      return mats.torchStone;
    case 'starter_tunnel':
    case 'corridor':
    case 'spawner_den':
      return mats.stoneDark;
    case 'runic_chamber':
      return mats.runes;
    default:
      return mats.stone;
  }
}

/* ------------------------------------------------------------------ */
/* Inventory item props                                                */
/* ------------------------------------------------------------------ */

function buildItemProp(item: InventoryItem): Group {
  const mats = getVoxelMaterials();
  const g = new Group();
  const s = `${item.name} ${item.tags.join(' ')}`.toLowerCase();
  const has = (...words: string[]) => words.some((w) => s.includes(w));

  if (has('sword', 'blade', 'dagger', 'weapon', 'axe', 'spear')) {
    g.add(voxelBox(colorMaterial('#cfd8e3'), 0.07, 0.62, 0.03, 0, 0.12, 0));
    const tip = voxelCone(colorMaterial('#cfd8e3'), 0.05, 0.16, 0, 0.5, 0);
    g.add(tip);
    g.add(voxelBox(mats.gold, 0.26, 0.06, 0.07, 0, -0.2, 0));
    g.add(voxelBox(mats.woodDark, 0.08, 0.2, 0.08, 0, -0.32, 0));
  } else if (has('potion', 'flask', 'elixir', 'vial', 'alchemy', 'brew')) {
    const color = has('health', 'red', 'blood') ? '#ff4d6d' : has('mana', 'blue') ? '#4dd2ff' : '#59ffc0';
    g.add(
      voxelSphere(
        colorMaterial(color, { transparent: true, opacity: 0.85, emissive: color, emissiveIntensity: 0.6 }),
        0.19,
        0,
        -0.05,
        0,
        1.1,
      ),
    );
    g.add(voxelBox(colorMaterial('#cfd8e3', { transparent: true, opacity: 0.6 }), 0.1, 0.2, 0.1, 0, 0.24, 0));
    g.add(voxelBox(mats.wood, 0.12, 0.09, 0.12, 0, 0.37, 0));
  } else if (has('book', 'tome', 'scroll', 'letter', 'map', 'paper', 'knowledge')) {
    g.add(voxelBox(colorMaterial('#7a2b3a'), 0.42, 0.12, 0.32, 0, 0, 0, 0.3));
    g.add(voxelBox(colorMaterial('#f0e6cc'), 0.38, 0.09, 0.28, 0.02, 0.01, 0, 0.3));
    g.add(voxelBox(mats.gold, 0.14, 0.13, 0.14, 0, 0.02, 0, Math.PI / 4));
  } else if (has('gold', 'coin', 'treasure', 'money', 'gem', 'jewel', 'crystal')) {
    g.add(voxelCone(mats.gold, 0.3, 0.3, 0, -0.08, 0));
    g.add(voxelSphere(colorMaterial('#ff4d6d', { basic: true }), 0.1, 0.12, 0.12, 0.08));
    g.add(voxelSphere(colorMaterial('#4dd2ff', { basic: true }), 0.08, -0.14, 0.1, -0.05));
  } else if (has('mushroom', 'spore', 'fung', 'herb', 'plant')) {
    g.add(voxelBox(colorMaterial('#d8cfb8'), 0.16, 0.34, 0.16, 0, -0.08, 0));
    g.add(voxelCone(colorMaterial('#b84d4d'), 0.34, 0.3, 0, 0.22, 0));
    g.add(voxelSphere(colorMaterial('#f4efdd'), 0.06, 0.14, 0.34, 0.08, 0.6));
  } else if (has('key', 'lock')) {
    g.add(voxelBox(mats.gold, 0.07, 0.44, 0.05, 0, -0.05, 0));
    g.add(voxelBox(mats.gold, 0.2, 0.07, 0.05, 0.1, -0.22, 0));
    g.add(voxelBox(mats.gold, 0.14, 0.07, 0.05, 0.07, -0.1, 0));
    const bow = voxelSphere(mats.gold, 0.13, 0, 0.28, 0, 1);
    bow.scale.z = 0.35;
    g.add(bow);
  } else if (has('food', 'bread', 'meat', 'ration', 'cheese', 'apple')) {
    g.add(voxelSphere(colorMaterial('#c98f4d'), 0.24, 0, 0, 0, 0.75));
    g.add(voxelBox(colorMaterial('#8a6238'), 0.3, 0.06, 0.08, 0, 0.14, 0, 0.5));
  } else if (has('bone', 'skull', 'corpse', 'remains')) {
    g.add(voxelBox(mats.bone, 0.34, 0.3, 0.32, 0, 0.05, 0));
    g.add(voxelBox(colorMaterial('#14161c'), 0.08, 0.1, 0.04, -0.09, 0.08, 0.17));
    g.add(voxelBox(colorMaterial('#14161c'), 0.08, 0.1, 0.04, 0.09, 0.08, 0.17));
    g.add(voxelBox(mats.bone, 0.24, 0.1, 0.24, 0, -0.16, 0.02));
  } else if (has('armor', 'shield', 'helmet', 'gear', 'equipment')) {
    g.add(voxelBox(colorMaterial('#8a8f99'), 0.44, 0.52, 0.08, 0, 0, 0));
    g.add(voxelBox(mats.gold, 0.18, 0.3, 0.1, 0, 0, 0.01));
  } else {
    // Generic loot crate with a glowing seam.
    g.add(voxelBox(mats.wood, 0.44, 0.4, 0.44, 0, 0, 0, 0.4));
    g.add(voxelBox(mats.woodDark, 0.48, 0.1, 0.48, 0, 0.22, 0, 0.4));
    g.add(voxelBox(colorMaterial('#7fe7ff', { basic: true }), 0.12, 0.12, 0.12, 0, 0.02, 0.2, Math.PI / 4));
  }
  // Soft glow ring so props read as interactive.
  const ring = voxelBox(
    colorMaterial('#7fe7ff', { basic: true, transparent: true, opacity: 0.35 }),
    0.62,
    0.03,
    0.62,
    0,
    -0.42,
    0,
    Math.PI / 4,
  );
  g.add(ring);
  return g;
}
