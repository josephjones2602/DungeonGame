/**
 * DungeonScene: the voxel 3D dungeon, driven entirely by GameState.
 *
 * Layout: rooms sit on a 6m grid (state.rooms x/z; authored at 4m and
 * scaled 1.5x, walls 4.5m — see scale.ts), tunnel extending -Z to the
 * entrance at (0,-2), whose grand arch opens onto stairs rising to
 * daylight. People are scaled 0.65 (~1.11m adventurers) against the big
 * rooms. The Core assembly (pedestal, glow, crystal, light, rune ring,
 * labels, motes, item arc) lives in whichever room state.coreRoomId
 * names — the engine moves it to the very back whenever a new room is
 * built, and the assembly visibly migrates there (rumble, arc, trail,
 * whisper). The player is never yanked: in VR only the Core moves;
 * desktop recentres gently (inWorldControls). Inventory items hover
 * in an arc around the pedestal: on desktop, ray-clicking one absorbs it;
 * in VR, distance-grab one (trigger) and carry it into the Core glow to
 * absorb it (ray-press alone does not absorb in VR, so grabbing is never
 * pre-empted by a click). The start is bare: Core chamber, tunnel,
 * entrance, and tutorial alcove, with no items.
 *
 * Mana emission is diegetic: state.manaEmission drives the Core glow and
 * light, the mana motes, and light spilling at the entrance arch. The
 * brighter the dungeon glows, the sooner adventurers come; spending mana
 * visibly dims it. No numeric emission readout anywhere.
 *
 * Continual sim: creatures walk on continuous pos/heading (lerped here
 * between ~10Hz state notifies), rooms excavate over time (earth mound
 * shrinks), and delving discoveries dress the room they were found in.
 * Rooms are multi-cell footprints (room.cells) stacked on floors
 * (room.floor, rendered FLOOR_DROP metres lower per level, stairs
 * connecting them); locked is derived live — trim/label appear while
 * adventurers make a room uneditable and clear when they move on
 * (entrance/tutorial stay sealed). Adventurer gear follows threatLevel
 * (creatures.ts threatAppearance), plot drops glow where adventurers
 * fell, boss rooms dress by theme, and the whole-dungeon overview
 * (setOverview, M key in controls) clips ceiling beams, thins the fog,
 * and lights through-wall beacons: red/orange attackers, teal
 * defenders, gold Core, cyan entrance. Editing controls live in
 * inWorldControls.ts; status/narrative/toast are floating labels here —
 * there is no screen outside the dungeon.
 *
 * Performance (Quest 2): instanced room shells, shared geometry/materials,
 * MeshLambert/Basic only, no shadow maps, <= 6 point lights; update()
 * avoids per-frame rebuilds (label strings aside). Rooms/creatures/items
 * are diffed by id on
 * engine.subscribe — nothing rebuilds per frame.
 *
 * Total Behavioral Resonance is shown diegetically, never numerically:
 * motes orbit the Core in the colours of the strongest habits, ceiling
 * cracks glow for a ceiling-watcher, spores drift for the fungal-minded,
 * pebbles twitch toward the Core for rock kin, entrance runes brighten
 * (with a toll bowl / barred arch for the gatekeeper), torch flames lean,
 * dust falls after a shockwave, NPCs glance up at an obsessed ceiling,
 * and mycelial sight leaves glowing footprints through walls. Band
 * transitions arrive as whispered toasts + a soft hum (audio.ts).
 *
 * Expansion visuals: the surface village grows on the plateau north of
 * the entrance (villageScene.ts: buildings by stage, labelled
 * graveyard, villagers, notice board, day/night + season weather);
 * the player has no avatar body (controllers/ray only; biome
 * attunement tints the Core); rooms carry seeded experimental dressing
 * (experimental.ts — irregular clusters, hanging growths, glowing
 * veins, per-biome/floor palettes, still voxel/pixel-art); terrain
 * cells render as animated voxel clusters (terrainVisuals.ts); a
 * translucent clear barrier walls the map edge (barrier.ts) and
 * sealed-door barriers show during boss possession. Parties walk in
 * from the village path; nemesis/guest/player-adventurer bodies are
 * distinct; letter drops get a gold envelope. Guest multiplayer
 * renders the host snapshot via guestView.ts (setGuestMode).
 */
import {
  AdditiveBlending,
  AmbientLight,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Color,
  DirectionalLight,
  DistanceGrabbable,
  type Entity,
  FogExp2,
  Grabbed,
  Group,
  HemisphereLight,
  IcosahedronGeometry,
  type Material,
  Mesh,
  MeshBasicMaterial,
  MovementMode,
  PlaneGeometry,
  PointLight,
  Points,
  PointsMaterial,
  PokeInteractable,
  Pressed,
  Quaternion,
  RayInteractable,
  SRGBColorSpace,
  Vector3,
  VisibilityState,
  type World,
} from '@iwsdk/core';
import { CLASSES } from '../game/adventurer.js';
import { type ComfortSettings, DEFAULT_SETTINGS, normalizeSettings } from '../game/settings.js';
import { DISCOVERY_MANA_GATE } from '../game/story.js';
import type { GameEngine, GameState, ResonanceState, ResonanceVectorState } from '../game/types.js';
import type { SnapshotMessage } from '../net/protocol.js';
import { ambienceParams, DungeonAmbience, type StingerKind } from './ambience.js';
import { DungeonAudio } from './audio.js';
import { BarrierVisual, buildDoorSeals } from './barrier.js';
import {
  baseFloorOf,
  bossGateOf,
  cellKey,
  creatureFloor,
  droppedItemsOf,
  dungeonLevelOf,
  floorYOffset,
  loreCountOf,
  roomCells,
  roomFloor,
} from './contract.js';
import {
  CORE_CRYSTAL_HEIGHT,
  CORE_WALL_STANDOFF,
  type CoreMount,
  computeCoreMount,
} from './coreMount.js';
import {
  buildIntruderMesh,
  buildMonsterMesh,
  type CreatureParts,
  threatAppearance,
} from './creatures.js';
import { GuestView } from './guestView.js';
import { headObject } from './headPose.js';
import { BurstPool, feedbackFor, indicatorOpacity } from './juice.js';
import { emissionFactor } from './keymap.js';
import { disposeLabelsIn, makeTextSprite, type TextSprite, truncateText } from './labels.js';
import { TUTORIAL_STATIONS } from './manipulation.js';
import { computeWorldBounds, VILLAGE_PATH, VILLAGE_Y, type WorldBounds } from './modes.js';
import {
  attackerColor,
  type MarkerKind,
  markerKindForCreature,
  markerStyleFor,
  threatPips,
} from './overview.js';
import { buildDropProp, buildItemProp } from './propBuilders.js';
import {
  AUTHORED_WALL_HEIGHT,
  type BubbleVisual,
  type FlameVisual,
  RoomBuilder,
  type RoomVisual,
  type SpinnerVisual,
} from './roomBuilder.js';
import {
  CELL_SIZE,
  coreRoomOf,
  HIT_VOLUMES,
  INSPECTOR_SCALE,
  PEOPLE_SCALE,
  ROOM_SCALE,
} from './scale.js';
import { TerrainVisuals } from './terrainVisuals.js';
import { VillageVisuals } from './villageScene.js';
import {
  colorMaterial,
  disposeObject,
  getVoxelMaterials,
  hashString,
  mulberry32,
  phaseFor,
  voxelBox,
  voxelCone,
  voxelSphere,
} from './voxel.js';

const MAX_ITEM_PROPS = 8;

/** Band -> 0..1 diegetic intensity (latent 0 … obsessed 1). */
function bandFactor(v: ResonanceVectorState | undefined): number {
  if (!v) return 0;
  switch ((v.band ?? '').toLowerCase()) {
    case 'obsessed':
      return 1;
    case 'resonant':
      return 0.75;
    case 'attuned':
      return 0.5;
    case 'noticed':
      return 0.25;
    case 'latent':
      return 0;
    default: {
      const n = v.value > 1 ? v.value / 100 : v.value;
      return Math.min(1, Math.max(0, n));
    }
  }
}
function vectorFactor(r: ResonanceState, aliases: string[]): number {
  let best = 0;
  for (const id of aliases) best = Math.max(best, bandFactor(r.vectors[id]));
  if (best === 0) {
    // Fallback: substring match so engine id wording can evolve.
    for (const id of Object.keys(r.vectors)) {
      if (aliases.some((a) => id.includes(a) || a.includes(id)))
        best = Math.max(best, bandFactor(r.vectors[id]));
    }
  }
  return best;
}
const VECTOR_COLORS: Array<[string, string]> = [
  ['ceiling', '#7fe7ff'],
  ['fungal', '#59ffc0'],
  ['mushroom', '#59ffc0'],
  ['spore', '#59ffc0'],
  ['rock', '#c9b896'],
  ['threshold', '#ffd94d'],
  ['entrance', '#ffd94d'],
  ['jump', '#ff9a3d'],
  ['bounc', '#ff9a3d'],
  ['kinetic', '#ff9a3d'],
  ['torch', '#ffb347'],
  ['flame', '#ffb347'],
  ['crouch', '#9aa3b2'],
  ['linger', '#c44dff'],
  ['dialogue', '#ff7ad9'],
  ['interrupt', '#ff5566'],
  ['spare', '#57d977'],
  ['slaughter', '#a63d40'],
  ['gold', '#ffd94d'],
  ['book', '#4dd2ff'],
  ['bone', '#e8e0cc'],
  ['water', '#2fd8c8'],
  ['core', '#7fe7ff'],
];
function vectorColor(id: string): string {
  for (const [key, color] of VECTOR_COLORS) if (id.includes(key)) return color;
  return '#c44dff';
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
  topY: number;
  /** Continuous movement: lerp toward these between state notifies. */
  targetX: number;
  targetZ: number;
  targetHeading: number;
  heading: number;
  /** PEOPLE_SCALE (x boss/inspector factors); animation multiplies this. */
  baseScale: number;
  /** World Y of this creature's floor ground plane. */
  floorY: number;
}

interface DropVisual {
  entity: Entity;
  group: Group;
  signature: string;
  homeY: number;
  phase: number;
}

interface MarkerVisual {
  entity: Entity;
  group: Group;
  kind: MarkerKind;
  /** Creature key to follow ('m:id'/'i:id'), or 'core'/'entrance'/drop id. */
  follow: string;
  signature: string;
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

/**
 * Tiny deterministic per-creature offset (<= 0.53m at the new scale) so
 * creatures sharing a
 * position do not perfectly overlap, while intruders still visibly walk
 * their true pos from the entrance through the rooms.
 */
function lateralOffset(key: string): readonly [number, number] {
  const h = hashString(key);
  const angle = ((h % 6283) / 1000) % (Math.PI * 2);
  const radius = (0.12 + (((h >> 8) % 100) / 100) * 0.23) * ROOM_SCALE;
  return [Math.cos(angle) * radius, Math.sin(angle) * radius];
}

/**
 * Ground height for creature feet. Flat 0 everywhere except the entrance
 * stair cut (entrance centre world z = -2 cells * CELL_SIZE; authored
 * local z un-scales by ROOM_SCALE), where intruders spawn above the
 * stairs and walk down into the dungeon.
 */
function groundHeightAt(worldX: number, worldZ: number): number {
  if (Math.abs(worldX) > 1.25 * ROOM_SCALE) return 0;
  // Entrance centre z = -2 cells * 6m; authored local z un-scales by 1.5.
  const localZ = (worldZ + 2 * CELL_SIZE) / ROOM_SCALE;
  if (localZ > -1.7 || localZ < -5.6) return 0;
  return ROOM_SCALE * Math.min(1.76, Math.max(0, (-1.7 - localZ) * (0.22 / 0.42)));
}

/** Shortest-arc angle lerp factor application, allocation-free. */
function lerpAngle(current: number, target: number, t: number): number {
  let diff = (target - current) % (Math.PI * 2);
  if (diff > Math.PI) diff -= Math.PI * 2;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return current + diff * t;
}

export class DungeonScene {
  private readonly world: World;
  private readonly engine: GameEngine;
  private readonly audio: DungeonAudio;
  private readonly unsubscribe: () => void;
  private disposed = false;

  private readonly rooms = new Map<string, RoomVisual>();
  private readonly roomBuilder: RoomBuilder;
  private readonly creatures = new Map<string, CreatureVisual>();
  private readonly items = new Map<string, ItemVisual>();
  private readonly drops = new Map<string, DropVisual>();
  private readonly markers = new Map<string, MarkerVisual>();
  /** Topmost floor index present; rendered at y=0, deeper floors below. */
  private baseFloor = 0;
  private overviewOn = false;
  private lastDungeonLevel: number | undefined;
  private flames: FlameVisual[] = [];
  private spinners: SpinnerVisual[] = [];
  private bubbles: BubbleVisual[] = [];

  private readonly staticEntities: Entity[] = [];
  private coreGlow: Mesh | null = null;
  private coreGlowMat: MeshBasicMaterial | null = null;
  private coreCrystal: Mesh | null = null;
  private coreRing: Group | null = null;
  private coreLight: PointLight | null = null;
  private coreRoomId: string | null = null;
  private coreGlowBaseScale = 0.85;
  /* Core assembly: follows state.coreRoomId with a migration animation. */
  private coreGroup: Group | null = null;
  private readonly coreAnchor = new Vector3(0, 0, 0); // wall mount base (animated)
  private readonly coreTarget = new Vector3(0, 0, 0); // wall mount base (state)
  private readonly coreFrom = new Vector3(0, 0, 0);
  private readonly corePos = new Vector3(0, CORE_CRYSTAL_HEIGHT, 0);
  private coreMountInfo: CoreMount | null = null;
  private coreYaw = 0;
  private coreYawFrom = 0;
  private coreYawTarget = 0;
  private coreMigrationT = 1; // 1 = settled
  private coreTrail: Points | null = null;
  private coreTrailPos: Float32Array | null = null;
  private coreTrailMat: PointsMaterial | null = null;
  private entranceFlashUntil = -1;
  /* Juice: pooled burst particles + party-entry direction indicator. */
  private readonly burstPool = new BurstPool();
  private burstPoints: Points | null = null;
  private burstPos: Float32Array | null = null;
  private burstCol: Float32Array | null = null;
  private partyIndicator: Group | null = null;
  private partyIndicatorMat: MeshBasicMaterial | null = null;
  private partyIndicatorLabel: TextSprite | null = null;
  private partyIndicatorUntil = -1;
  private seenCoreRoom = false;
  private particles: Points | null = null;
  private particleMat: PointsMaterial | null = null;
  private particleGroup: Group | null = null;
  private particleAngle = 0;
  /* Mana emission glow factor (0..1), smoothed so spending visibly dims. */
  private emission = 0;
  private emissionTarget = 0;
  private entranceGlowMat: MeshBasicMaterial | null = null;
  private entranceSpillMat: MeshBasicMaterial | null = null;

  private prevState: GameState | null = null;
  private latestState: GameState | null = null;
  private elapsed = 0;
  private readonly tmpVec = new Vector3();
  private readonly tmpQuat = new Quaternion();
  private settings: ComfortSettings = DEFAULT_SETTINGS;
  private readonly ambience = new DungeonAmbience();
  private ambienceTimer = 0;
  private vignetteMesh: Mesh | null = null;
  private vignetteMat: MeshBasicMaterial | null = null;
  private vignetteOpacity = 0;
  private lastPlayerPos: Vector3 | null = null;
  private readonly onFirstGesture = (): void => {
    this.audio.resume();
    this.ambience.start();
  };

  // Floating in-world labels (no external screen).
  private statusLabel: TextSprite | null = null;
  private narrativeLabel: TextSprite | null = null;
  private toastLabel: TextSprite | null = null;
  private toastUntil = -1;
  private labelTimer = 0;
  private lastNarrativeKey = '';
  private narrativeAnchorKey: string | null = null;
  /** Cursor into state.recentEvents for cues/toasts (object identity). */
  private lastEvent: GameState['recentEvents'][number] | null = null;

  /* Resonance diegetic visuals (built once, driven by band factors). */
  private resCeiling = 0;
  private resFungal = 0;
  private resRocks = 0;
  private resThreshold = 0;
  private resJumping = 0;
  private resTorch = 0;
  private resMotes: Points | null = null;
  private resMotePos: Float32Array | null = null;
  private resMoteCount = 0;
  private resCrackMat: MeshBasicMaterial | null = null;
  private resCrackGroup: Group | null = null;
  private resSpores: Points | null = null;
  private resSporeMat: PointsMaterial | null = null;
  private resSporeGroup: Group | null = null;
  private resSporeBaseY = 0;
  private resPebbles: Array<{ mesh: Mesh; angle: number; radius: number; phase: number }> = [];
  private resRuneMat: MeshBasicMaterial | null = null;
  private resTollBowl: Group | null = null;
  private resBars: Group | null = null;
  private resDust: Points | null = null;
  private resDustPos: Float32Array | null = null;
  private resDustMat: PointsMaterial | null = null;
  private dustUntil = -1;
  private corePulseUntil = -1;
  private resPrints: Mesh[] = [];
  /* Expansion visuals. */
  private readonly village = new VillageVisuals();
  private readonly terrainVis = new TerrainVisuals();
  private readonly barrierVis = new BarrierVisual();
  private readonly guestView = new GuestView();
  private guestMode = false;
  private doorSeals: Group | null = null;
  private doorSealSignature = '';
  private prestigeGroup: Group | null = null;
  private prestigeSignature = '';
  private bounds: WorldBounds = computeWorldBounds([]);
  private dirLight: DirectionalLight | null = null;
  private hemiLight: HemisphereLight | null = null;
  private ambientLight: AmbientLight | null = null;
  /** VR toast sink: wrist watch (nothing floats in front of eyes). */
  private toastSink: ((message: string) => void) | null = null;
  private lastPlayerYaw: number | null = null;
  /** Village walk-ins: creature key -> progress + formation offset. */
  private readonly walkIns = new Map<string, { t: number; fx: number; fz: number }>();
  private resPrintMat: MeshBasicMaterial | null = null;
  private mycelialActive = false;
  private readonly tmpColor = new Color();

  /**
   * @param audio Optional shared DungeonAudio (so the desktop mute toggle
   * and UI cues use the same context). If omitted, the scene creates its
   * own and cues world events (build/spawn/absorb/death/combo/ending/lock)
   * by diffing state.
   */
  constructor(world: World, engine: GameEngine, audio?: DungeonAudio, settings?: ComfortSettings) {
    this.world = world;
    this.engine = engine;
    this.audio = audio ?? new DungeonAudio();
    this.roomBuilder = new RoomBuilder({
      world,
      rooms: this.rooms,
      flames: () => this.flames,
      spinners: () => this.spinners,
      bubbles: () => this.bubbles,
      latestState: () => this.latestState,
      baseFloor: () => this.baseFloor,
      overviewOn: () => this.overviewOn,
    });

    world.scene.background = new Color('#0b0814');
    // Matches the scene document fog colour; density lowered for 6m cells
    // so the grander dungeon does not fog out at two rooms.
    world.scene.fog = new FogExp2('#0b0814', 0.02);

    const ambient = new Group();
    this.ambientLight = new AmbientLight('#8a93b8', 0.85);
    ambient.add(this.ambientLight);
    this.hemiLight = new HemisphereLight('#5a6a9c', '#2b2118', 0.9);
    ambient.add(this.hemiLight);
    const dir = new DirectionalLight('#ffe0b8', 0.55);
    dir.position.set(3, 8, 2);
    dir.castShadow = false;
    this.dirLight = dir;
    ambient.add(dir);
    this.staticEntities.push(world.createTransformEntity(ambient));
    // Expansion visual roots (village, terrain, barrier, guest).
    this.staticEntities.push(world.createTransformEntity(this.village.group));
    this.staticEntities.push(world.createTransformEntity(this.terrainVis.group));
    this.staticEntities.push(world.createTransformEntity(this.barrierVis.group));
    this.staticEntities.push(world.createTransformEntity(this.guestView.group));

    this.settings = normalizeSettings(settings ?? DEFAULT_SETTINGS);
    this.buildParticles();
    this.buildJuice();
    this.buildCoreAssembly();
    this.buildEmissionVisuals();
    this.buildResonanceVisuals();
    this.buildLabels();
    this.buildVignette();
    this.applySettings(this.settings);
    window.addEventListener('pointerdown', this.onFirstGesture);

    this.sync(engine.getState(), false);
    this.unsubscribe = engine.subscribe((state) => this.sync(state, true));
  }

  /* ---------------------------------------------------------------- */
  /* Public API                                                        */
  /* ---------------------------------------------------------------- */

  /** Wire the VR wrist-watch toast sink (InWorldControls). */
  setToastSink(sink: ((message: string) => void) | null): void {
    this.toastSink = sink;
  }

  private immersive(): boolean {
    return this.world.visibilityState.peek() !== VisibilityState.NonImmersive;
  }

  /**
   * Toasts: desktop shows a fading label near the Core; in VR they go
   * to the wrist watch only — nothing floats in front of the eyes.
   */
  showToast(message: string): void {
    if (!message) return;
    if (this.immersive()) {
      this.toastSink?.(message);
      return;
    }
    if (!this.toastLabel) return;
    this.toastLabel.setText(truncateText(message, 160));
    this.toastLabel.setOpacity(1);
    this.toastUntil = this.elapsed + 4.5;
  }

  /** Apply comfort settings live: audio, ambience, labels, vignette. */
  applySettings(settings: ComfortSettings): void {
    this.settings = normalizeSettings(settings);
    this.audio.setMuted(this.settings.muted);
    this.audio.setVolume(this.settings.masterVolume);
    this.ambience.setMuted(this.settings.muted);
    this.ambience.setVolume(this.settings.masterVolume);
    for (const label of [this.statusLabel, this.narrativeLabel, this.toastLabel]) {
      label?.setScaleFactor(this.settings.labelScale);
    }
    if (this.vignetteMesh) this.vignetteMesh.visible = this.settings.vignette;
  }

  /** Start procedural ambience; call only from a user gesture. */
  startAmbience(): void {
    this.audio.resume();
    this.ambience.start();
  }

  /** Musical punctuation (arrival horn, boss, inspector, event, save...). */
  playStinger(kind: StingerKind): void {
    this.ambience.stinger(kind);
  }

  /** Head-locked comfort vignette: darkened edges, clear centre. */
  private buildVignette(): void {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const grad = ctx.createRadialGradient(128, 128, 52, 128, 128, 150);
    grad.addColorStop(0, 'rgba(0,0,0,0)');
    grad.addColorStop(0.65, 'rgba(0,0,0,0.12)');
    grad.addColorStop(1, 'rgba(0,0,0,0.92)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 256);
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    const material = new MeshBasicMaterial({
      map: texture,
      transparent: true,
      opacity: 0,
      depthTest: false,
      depthWrite: false,
    });
    material.userData.owned = true;
    const mesh = new Mesh(new PlaneGeometry(1.15, 0.85), material);
    mesh.renderOrder = 90;
    mesh.visible = this.settings.vignette;
    this.vignetteMesh = mesh;
    this.vignetteMat = material;
    this.staticEntities.push(this.world.createTransformEntity(mesh));
  }

  private updateComfort(dt: number): void {
    const state = this.latestState;
    // Ambience parameters at ~4Hz; drip scheduling advances with dt.
    this.ambienceTimer -= dt;
    if (state && this.ambienceTimer <= 0) {
      this.ambienceTimer = 0.25;
      const coreRoom = state.rooms.find((r) => r.id === state.coreRoomId);
      const eventActive = state.guild.inspectorPresent
        ? 'inspector'
        : state.guild.enforcementActive
          ? 'enforcement'
          : state.worldEvents.activeKind;
      this.ambience.update(
        ambienceParams({
          emission: this.emission,
          dungeonLevel: state.dungeonLevel,
          intrudersInside: state.intruders.filter((i) => i.alive && !i.isVisitor).length,
          bossAlive: state.monsters.some((m) => m.alive && (m.boss || m.isFloorBoss)),
          eventActive,
          roomTheme: state.bossGate.bossTheme ?? coreRoom?.kind ?? null,
        }),
        0.25,
      );
    }
    // Vignette follows the head/camera; opacity rises while the rig moves.
    if (this.vignetteMesh && this.vignetteMat) {
      const head = headObject(this.world);
      const pos = this.world.player.position;
      const speed = this.lastPlayerPos && dt > 0 ? pos.distanceTo(this.lastPlayerPos) / dt : 0;
      if (!this.lastPlayerPos) this.lastPlayerPos = pos.clone();
      else this.lastPlayerPos.copy(pos);
      const yaw = this.world.player.rotation.y;
      const yawRate =
        this.lastPlayerYaw !== null && dt > 0 ? Math.abs(yaw - this.lastPlayerYaw) / dt : 0;
      this.lastPlayerYaw = yaw;
      // Comfort vignette ONLY while walking/turning — at rest there
      // is nothing in front of the eyes at all.
      const moving = speed > 0.25 && speed < 8; // blink jumps excluded
      const target = this.settings.vignette && (moving || yawRate > 0.35) ? 0.72 : 0;
      this.vignetteOpacity += (target - this.vignetteOpacity) * Math.min(1, dt * 6);
      this.vignetteMat.opacity = this.vignetteOpacity;
      this.vignetteMesh.visible = this.settings.vignette && this.vignetteOpacity > 0.01;
      if (head && this.vignetteMesh.visible) {
        head.getWorldPosition(this.tmpVec);
        head.getWorldQuaternion(this.tmpQuat);
        const forward = new Vector3(0, 0, -1).applyQuaternion(this.tmpQuat);
        this.vignetteMesh.position.copy(this.tmpVec).addScaledVector(forward, 0.55);
        this.vignetteMesh.quaternion.copy(this.tmpQuat);
      }
    }
  }

  /** Animated Core wall-mount base (world). Controls anchor UI here. */
  get coreRoomAnchor(): { x: number; y: number; z: number } {
    return this.coreAnchor;
  }

  /** Current Core wall mount (furthest wall from entrance), if known. */
  get coreMount(): CoreMount | null {
    return this.coreMountInfo;
  }

  /** Current world bounds (dungeon + village) for locomotion clamping. */
  get worldBounds(): WorldBounds {
    return this.guestMode ? this.guestView.bounds : this.bounds;
  }

  /**
   * Guest multiplayer: hide the local dungeon and render the host
   * snapshot instead (rooms/monsters/intruders/terrain/village).
   * Pass null to return to the local dungeon.
   */
  setGuestSnapshot(snapshot: SnapshotMessage | null): void {
    if (snapshot) {
      if (!this.guestMode) {
        this.guestMode = true;
        this.setLocalVisible(false);
        this.guestView.group.visible = true;
      }
      this.guestView.setLabelScale(this.settings.labelScale);
      this.guestView.applySnapshot(snapshot);
    } else if (this.guestMode) {
      this.guestMode = false;
      this.guestView.group.visible = false;
      this.setLocalVisible(true);
      const state = this.engine.getState();
      this.prevState = state;
      this.sync(state, false);
    }
  }

  /** Guest's own body position in the snapshot (camera follow). */
  guestBodyPosition(guestId: string): { x: number; y: number; z: number } | null {
    return this.guestView.bodyPosition(guestId);
  }

  private setLocalVisible(visible: boolean): void {
    for (const room of this.rooms.values()) room.group.visible = visible;
    for (const c of this.creatures.values()) c.group.visible = visible;
    for (const item of this.items.values()) item.group.visible = visible;
    for (const drop of this.drops.values()) drop.group.visible = visible;
    for (const marker of this.markers.values()) marker.group.visible = visible && this.overviewOn;
    this.village.group.visible = visible;
    this.terrainVis.group.visible = visible;
    this.barrierVis.group.visible = visible;
    if (this.coreGroup) this.coreGroup.visible = visible;
    if (this.statusLabel) this.statusLabel.sprite.visible = visible;
    if (this.narrativeLabel) this.narrativeLabel.sprite.visible = visible;
    if (this.toastLabel) this.toastLabel.sprite.visible = visible;
    if (this.doorSeals) this.doorSeals.visible = visible;
  }
  /**
   * Whole-dungeon overview cutaway: ceiling beams clipped, fog thinned,
   * through-wall beacons lit (attackers red/orange, defenders teal,
   * floor boss + Core gold, entrance cyan, drops violet). The camera
   * move itself lives in InWorldControls (M / VR B-Y).
   */
  setOverview(on: boolean): void {
    if (on === this.overviewOn) return;
    this.overviewOn = on;
    for (const room of this.rooms.values()) {
      if (room.ceiling) room.ceiling.visible = !on;
    }
    for (const marker of this.markers.values()) {
      marker.group.visible = on;
    }
    const fog = this.world.scene.fog as FogExp2 | null;
    if (fog) fog.density = on ? 0.005 : 0.02;
    if (on && this.latestState) this.syncMarkers(this.latestState);
  }

  private buildLabels(): void {
    // Core status: desktop furniture. In VR resources live on the
    // wrist watch, so this never floats in front of the eyes.
    this.statusLabel = makeTextSprite('Mana – (dig/build) · Dread – (traps/monsters)', {
      lineHeight: 0.3,
      maxWorldWidth: 3.8,
      depthTest: false,
      borderColor: 'rgba(127, 231, 255, 0.65)',
    });
    this.statusLabel.sprite.position.set(0, 3.6, 0);
    this.staticEntities.push(this.world.createTransformEntity(this.statusLabel.sprite));

    // Narrative speech: world-anchored above the speaker, depth-tested
    // so it never renders through walls into central vision.
    this.narrativeLabel = makeTextSprite('', {
      lineHeight: 0.27,
      maxWorldWidth: 4.4,
      wrapWidthPx: 760,
      depthTest: true,
      background: 'rgba(24, 14, 38, 0.82)',
      borderColor: 'rgba(255, 217, 77, 0.55)',
    });
    this.narrativeLabel.sprite.position.set(0, 4.7, 0);
    this.narrativeLabel.setOpacity(0);
    this.staticEntities.push(this.world.createTransformEntity(this.narrativeLabel.sprite));

    // Toast: last action result / event, fades out.
    this.toastLabel = makeTextSprite('', {
      lineHeight: 0.26,
      maxWorldWidth: 4.3,
      wrapWidthPx: 760,
      depthTest: false,
      background: 'rgba(8, 20, 18, 0.82)',
      borderColor: 'rgba(89, 255, 192, 0.5)',
    });
    this.toastLabel.sprite.position.set(0, 0.85, 1.1);
    this.toastLabel.setOpacity(0);
    this.staticEntities.push(this.world.createTransformEntity(this.toastLabel.sprite));
  }

  update(delta: number, time: number): void {
    if (this.disposed) return;
    this.elapsed = time;
    const dt = Math.min(Math.max(delta, 0), 0.1);
    this.updateComfort(dt);
    const flashDamp = this.settings.reducedFlashing ? 0 : 1;

    // Juice bursts: pooled sim -> preallocated Points buffers.
    if (this.burstPoints && this.burstPos) {
      this.burstPool.update(dt);
      const particles = this.burstPool.particles;
      for (let i = 0; i < particles.length; i++) {
        this.burstPos[i * 3] = particles[i].x;
        this.burstPos[i * 3 + 1] = particles[i].y;
        this.burstPos[i * 3 + 2] = particles[i].z;
      }
      const geo = this.burstPoints.geometry;
      (geo.getAttribute('position') as BufferAttribute).needsUpdate = true;
      if (this.burstCol) {
        (geo.getAttribute('color') as BufferAttribute).needsUpdate = true;
      }
      this.burstPoints.visible = this.burstPool.aliveCount() > 0;
    }
    // Party-entry indicator above the entrance arch.
    if (this.partyIndicator && this.partyIndicatorMat) {
      const opacity = indicatorOpacity(
        time,
        this.partyIndicatorUntil,
        this.settings.reducedFlashing,
      );
      this.partyIndicator.visible = opacity > 0;
      if (opacity > 0) {
        const entrance = this.latestState?.rooms.find((r) => r.kind === 'entrance');
        const ex = entrance ? entrance.x * CELL_SIZE : 0;
        const ez = entrance ? entrance.z * CELL_SIZE : -2 * CELL_SIZE;
        const bob = this.settings.reducedFlashing ? 0 : Math.sin(time * 3.2) * 0.18;
        this.partyIndicator.position.set(ex, 5.6 + bob, ez);
        this.partyIndicatorMat.opacity = opacity;
        this.partyIndicatorLabel?.setOpacity(opacity);
      }
    }

    // Core migration: arc from the old room to the new back room over
    // ~2.2s with a fading mote trail. The player never moves with it.
    if (this.coreMigrationT < 1) {
      this.coreMigrationT = Math.min(1, this.coreMigrationT + dt / 2.2);
      const t = this.coreMigrationT;
      const ease = t * t * (3 - 2 * t);
      this.coreAnchor.lerpVectors(this.coreFrom, this.coreTarget, ease);
      let yawDelta = this.coreYawTarget - this.coreYawFrom;
      while (yawDelta > Math.PI) yawDelta -= Math.PI * 2;
      while (yawDelta < -Math.PI) yawDelta += Math.PI * 2;
      this.coreYaw = this.coreYawFrom + yawDelta * ease;
      if (this.coreGroup) {
        this.coreGroup.position.copy(this.coreAnchor);
        this.coreGroup.position.y = this.coreAnchor.y + Math.sin(t * Math.PI) * 1.5;
        this.coreGroup.rotation.y = this.coreYaw;
      }
      if (this.coreTrail && this.coreTrailPos && this.coreTrailMat) {
        const n = this.coreTrailPos.length / 3;
        for (let i = 0; i < n; i++) {
          const k = Math.max(0, t - (i / n) * 0.55);
          const e = k * k * (3 - 2 * k);
          this.coreTrailPos[i * 3] = this.coreFrom.x + (this.coreTarget.x - this.coreFrom.x) * e;
          this.coreTrailPos[i * 3 + 1] =
            this.coreFrom.y +
            (this.coreTarget.y - this.coreFrom.y) * e +
            CORE_CRYSTAL_HEIGHT +
            Math.sin(k * Math.PI) * 1.5 +
            Math.sin(i * 1.7) * 0.12;
          this.coreTrailPos[i * 3 + 2] =
            this.coreFrom.z + (this.coreTarget.z - this.coreFrom.z) * e;
        }
        (this.coreTrail.geometry.getAttribute('position') as BufferAttribute).needsUpdate = true;
        this.coreTrailMat.opacity = 0.85 * (1 - t * 0.55);
        this.coreTrail.visible = true;
      }
    } else if (this.coreTrail) {
      this.coreTrail.visible = false;
      this.coreYaw = this.coreYawTarget;
      if (this.coreGroup) {
        this.coreGroup.position.copy(this.coreAnchor);
        this.coreGroup.rotation.y = this.coreYaw;
      }
    }
    const facingX = Math.sin(this.coreYaw);
    const facingZ = Math.cos(this.coreYaw);
    this.corePos.set(
      this.coreAnchor.x + facingX * CORE_WALL_STANDOFF,
      (this.coreGroup?.position.y ?? this.coreAnchor.y) + CORE_CRYSTAL_HEIGHT,
      this.coreAnchor.z + facingZ * CORE_WALL_STANDOFF,
    );
    // Status/toast labels ride in front of the wall-mounted Core on
    // desktop only; VR reads the wrist watch instead.
    if (this.statusLabel) {
      this.statusLabel.sprite.visible = !this.immersive() && !this.guestMode;
      this.statusLabel.sprite.position.set(
        this.coreAnchor.x + facingX * 0.65,
        this.coreAnchor.y + 2.7,
        this.coreAnchor.z + facingZ * 0.65,
      );
    }
    if (this.toastLabel) {
      this.toastLabel.sprite.visible = !this.immersive() && !this.guestMode;
      this.toastLabel.sprite.position.set(
        this.coreAnchor.x + facingX * 1.6,
        this.coreAnchor.y + 0.7,
        this.coreAnchor.z + facingZ * 1.6,
      );
    }
    if (this.resMotes) this.resMotes.position.copy(this.corePos);

    // Mana emission: smooth toward the engine value so spending mana
    // visibly dims the Core and gaining it brightens the dungeon.
    this.emission += (this.emissionTarget - this.emission) * Math.min(1, dt * 2.4);
    const glow = this.emission;
    // Core pulse (swells after a shockwave / jumping band transition),
    // scaled by emission: a dim dungeon barely breathes.
    if (this.coreGlow && this.coreLight) {
      const boost =
        time < this.corePulseUntil
          ? Math.sin(Math.min(1, (this.corePulseUntil - time) / 1.2) * Math.PI) * 0.35 * flashDamp
          : 0;
      const pulse =
        (0.82 + glow * 0.3) *
        (1 +
          Math.sin(time * 2.4) * (0.05 + glow * 0.06 + this.resJumping * 0.05) * flashDamp +
          boost);
      this.coreGlow.scale.setScalar(this.coreGlowBaseScale * pulse);
      this.coreLight.intensity =
        4.5 + glow * 16 + Math.sin(time * 2.4) * (1 + glow * 3) * flashDamp + boost * 22;
      this.coreLight.distance = 10 + glow * 9;
    }
    if (this.coreGlowMat) this.coreGlowMat.opacity = 0.22 + glow * 0.58;
    // Light spilling at the entrance arch + along the floor toward the
    // tunnel: the dungeon's signature leaking into the daylight.
    if (this.entranceGlowMat) {
      const flash =
        time < this.entranceFlashUntil
          ? 0.75 * Math.max(0, (this.entranceFlashUntil - time) / 2.5) * flashDamp
          : 0;
      this.entranceGlowMat.opacity = Math.max(
        glow * (0.3 + 0.07 * Math.sin(time * 2.1) * flashDamp),
        flash,
      );
    }
    if (this.entranceSpillMat) {
      this.entranceSpillMat.opacity = glow * (0.34 + 0.06 * Math.sin(time * 1.7 + 1.3) * flashDamp);
    }
    if (this.coreRing) {
      this.coreRing.rotation.z = this.settings.reducedFlashing ? 0 : time * 0.25;
    }
    if (this.coreCrystal) {
      const calm = this.settings.reducedFlashing;
      this.coreCrystal.rotation.y = calm ? 0.6 : time * 0.9;
      this.coreCrystal.rotation.x = calm ? 0 : Math.sin(time * 0.7) * 0.35;
    }

    // Torch / brazier flames.
    for (const flame of this.flames) {
      const flicker =
        0.82 +
        0.28 *
          flashDamp *
          Math.sin(time * 11 + flame.phase) *
          Math.sin(time * 5.3 + flame.phase * 2);
      const grow = 1 + this.resTorch * 0.45;
      flame.mesh.scale.y = flame.baseScaleY * flicker * grow;
      flame.mesh.scale.x = flame.mesh.scale.z =
        flame.baseScaleY * 0.62 * (2 - flicker) * 0.9 * grow;
      // Flames lean toward the Core as torch resonance grows.
      flame.mesh.rotation.z = this.resTorch * 0.38 * Math.sin(time * 1.7 + flame.phase);
      if (flame.light) flame.light.intensity = flame.baseIntensity * flicker * grow;
    }

    for (const spinner of this.spinners) {
      spinner.obj.rotation.y = time * spinner.speed;
    }
    for (const bubble of this.bubbles) {
      const s =
        bubble.baseScale * (0.75 + 0.45 * (0.5 + 0.5 * Math.sin(time * 3.2 + bubble.phase)));
      bubble.mesh.scale.set(s, s, s);
    }

    // Mana motes drift faster and brighter as emission rises.
    if (this.particleGroup) {
      this.particleAngle += dt * (0.008 + glow * 0.07);
      this.particleGroup.rotation.y = this.particleAngle;
      this.particleGroup.position.y = Math.sin(time * 0.35) * 0.12;
    }
    if (this.particleMat) {
      this.particleMat.opacity = 0.16 + glow * 0.72;
      this.particleMat.size = 0.024 + glow * 0.04;
    }
    this.updateResonance(dt, time);

    // Creatures: walk their continuous pos (lerped between state
    // notifies), face their heading, chunky bob / hop / wiggle on top.
    // Engine heading 0 faces -z; creature models face +z, hence +PI.
    const moveT = 1 - Math.exp(-dt * 5.5);
    for (const [creatureKey, c] of this.creatures) {
      const t = time + c.phase;
      const terrified = c.emotionalState === 'terrified';
      const shake = terrified ? Math.sin(time * 34 + c.phase) * 0.02 : 0;
      const walkIn = this.walkIns.get(creatureKey);
      if (walkIn) {
        walkIn.t += dt / 6.5;
        if (walkIn.t >= 1 || c.targetZ > -6) {
          this.walkIns.delete(creatureKey);
        } else {
          // Along the village path: square -> lanterns -> stair top ->
          // arch, holding formation offset; blends to sim at the end.
          const path = VILLAGE_PATH;
          const seg = Math.min(path.length - 2, Math.floor(walkIn.t * (path.length - 1)));
          const local = walkIn.t * (path.length - 1) - seg;
          const a = path[seg];
          const b = path[seg + 1];
          const px = a.x + (b.x - a.x) * local + walkIn.fx;
          const pz = a.z + (b.z - a.z) * local + walkIn.fz;
          const blend = walkIn.t > 0.82 ? (walkIn.t - 0.82) / 0.18 : 0;
          c.group.position.x = px + (c.targetX - px) * blend;
          c.group.position.z = pz + (c.targetZ - pz) * blend;
          c.baseY = pz < -20.4 ? VILLAGE_Y : groundHeightAt(c.group.position.x, c.group.position.z);
          c.group.position.y = c.baseY + Math.abs(Math.sin(t * 3.4)) * 0.05;
          c.group.rotation.y = Math.atan2(b.x - a.x, b.z - a.z);
          continue;
        }
      }
      c.group.position.x += (c.targetX - c.group.position.x) * moveT;
      c.group.position.z += (c.targetZ - c.group.position.z) * moveT;
      // Feet follow their floor plane (+ entrance stairs on the top
      // floor, where spawn is up in the daylight).
      const groundY =
        c.floorY + (c.floorY === 0 ? groundHeightAt(c.group.position.x, c.group.position.z) : 0);
      c.baseY += (groundY - c.baseY) * moveT;
      c.heading = lerpAngle(c.heading, c.targetHeading, moveT);
      c.group.rotation.y = c.heading + Math.PI;
      if (c.speciesOrRole === 'slime') {
        const hop = Math.abs(Math.sin(t * 3.4));
        c.group.position.y = c.baseY + hop * 0.16;
        const squash = 1 - hop * 0.18;
        const widen = 1 / Math.sqrt(squash);
        c.group.scale.set(widen * c.baseScale, squash * c.baseScale, widen * c.baseScale);
      } else if (c.speciesOrRole === 'wraith') {
        c.group.position.y = c.baseY + 0.18 + Math.sin(t * 1.6) * 0.1;
        c.group.rotation.z = Math.sin(t * 1.3) * 0.07;
      } else if (c.speciesOrRole === 'spider') {
        c.group.position.y = c.baseY + Math.abs(Math.sin(t * 7)) * 0.035;
        c.group.rotation.y += Math.sin(t * 2.2) * 0.16;
      } else {
        const amp = c.kind === 'monster' ? 0.05 : 0.025;
        c.group.position.y = c.baseY + Math.abs(Math.sin(t * 2.6)) * amp;
        c.group.rotation.z = Math.sin(t * 2.6) * 0.03 + shake;
      }
      c.group.position.x += shake;
      if (c.parts.jaw) {
        const laugh =
          c.speciesOrRole === 'skeleton'
            ? Math.abs(Math.sin(t * 6)) * 0.4
            : Math.abs(Math.sin(t * 2.8)) * 0.3;
        c.parts.jaw.rotation.x = c.jawBase + laugh;
      }
      if (c.parts.armL) c.parts.armL.rotation.x = Math.sin(t * 2.6) * 0.35;
      if (c.parts.armR) c.parts.armR.rotation.x = -Math.sin(t * 2.6) * 0.35;
      if (c.parts.head) {
        c.parts.head.rotation.y = Math.sin(t * 0.9) * 0.22;
        // At ceiling-obsessed, the dungeon's creatures start glancing up too.
        const glance =
          this.resCeiling >= 0.99
            ? -0.55 * (0.6 + 0.4 * Math.sin(time * 0.7 + c.phase))
            : this.resCeiling >= 0.74
              ? -0.22
              : 0;
        c.parts.head.rotation.x += (glance - c.parts.head.rotation.x) * Math.min(1, dt * 2);
      }
    }

    // Sealed / contested trim pulse.
    for (const room of this.rooms.values()) {
      if (room.pulseMat) {
        room.pulseMat.opacity = room.pulseBase * (0.72 + 0.28 * flashDamp * Math.sin(time * 3.4));
      }
    }

    // Excavation mounds shrink with buildRemaining; progress labels and
    // the core status label refresh at 4Hz (setText no-ops if unchanged).
    this.labelTimer -= dt;
    const refreshLabels = this.labelTimer <= 0;
    if (refreshLabels) this.labelTimer = 0.25;
    const state = this.latestState;
    if (state) {
      for (const room of state.rooms) {
        if (room.status !== 'excavating') continue;
        const visual = this.rooms.get(room.id);
        if (!visual?.earthGroup) continue;
        const frac =
          room.buildTotal > 0 ? Math.min(1, Math.max(0, room.buildRemaining / room.buildTotal)) : 0;
        visual.earthGroup.scale.y = 0.12 + 0.88 * frac;
        if (refreshLabels && visual.earthLabel) {
          visual.earthLabel.setText(`⛏ EXCAVATING ${Math.round((1 - frac) * 100)}%`);
        }
      }
      if (refreshLabels && this.statusLabel) {
        const paused = state.paused ? ' · ⏸ PAUSED' : '';
        const ending = state.ending ? `\n${truncateText(state.ending, 60)}` : '';
        const contract = state;
        const discoveryLine = contract.dungeonDiscovered
          ? '⚠ Discovered — louder glow = more parties'
          : `Discovery ${Math.floor(contract.manaSpentTotal)}/${DISCOVERY_MANA_GATE} — spending mana draws parties`;
        const guildLine = contract.guild.inspectorPresent
          ? '\n⚖ GUILD INSPECTOR INSIDE'
          : contract.guild.enforcementActive
            ? '\n⚔ GUILD ENFORCEMENT COMING'
            : '';
        const level = dungeonLevelOf(state);
        const gate = bossGateOf(state);
        const lore = loreCountOf(state);
        const levelLine =
          `\n⬆ DUNGEON LV ${level}` +
          (gate.required
            ? ` · 👑 designate a boss room (B) for floor ${gate.nextFloor}`
            : gate.bossRoomId
              ? ` · 👑 ${gate.bossName ?? 'boss'} guards the stair (N)`
              : '') +
          (lore > 0 ? ` · ✉ lore ${lore}` : '');
        this.statusLabel.setText(
          `Mana ${Math.floor(state.mana)} (dig/build) · Dread ${Math.floor(state.dp)} (traps/monsters)\nCore ${Math.ceil(state.coreHp)}/${state.coreMaxHp} · Threat ${Math.round(state.threat)}${paused}${ending}\n${discoveryLine}${guildLine}${levelLine}`,
        );
      }
    }

    // Narrative speech follows the active intruder, else hovers at Core.
    if (this.narrativeLabel && this.narrativeLabel.opacity > 0) {
      const anchor = this.narrativeAnchorKey
        ? this.creatures.get(this.narrativeAnchorKey)
        : undefined;
      const tx = anchor ? anchor.group.position.x : this.corePos.x;
      const ty = anchor ? anchor.baseY + anchor.topY + 0.3 : this.coreAnchor.y + 2.9;
      const tz = anchor ? anchor.group.position.z : this.corePos.z;
      const pos = this.narrativeLabel.sprite.position;
      pos.x += (tx - pos.x) * moveT;
      pos.y += (ty - pos.y) * moveT;
      pos.z += (tz - pos.z) * moveT;
    }

    // Toast fade.
    if (this.toastLabel && this.toastLabel.opacity > 0 && time > this.toastUntil) {
      this.toastLabel.setOpacity(Math.max(0, this.toastLabel.opacity - dt * 1.4));
    }

    // Plot drops: hover, spin slowly, glow pulse via scale.
    for (const drop of this.drops.values()) {
      drop.group.position.y = drop.homeY + Math.sin(time * 2.2 + drop.phase) * 0.09;
      drop.group.rotation.y = time * 0.9 + drop.phase;
    }

    // Overview beacons follow their creatures/Core/entrance/drops.
    if (this.overviewOn) {
      for (const marker of this.markers.values()) {
        if (marker.follow === 'core') {
          marker.group.position.set(this.corePos.x, this.coreAnchor.y, this.corePos.z);
        } else if (marker.follow === 'village') {
          marker.group.position.set(0, VILLAGE_Y, -35);
        } else if (marker.follow === 'entrance') {
          const entrance = state?.rooms.find((r) => r.kind === 'entrance');
          if (entrance) {
            marker.group.position.set(
              entrance.x * CELL_SIZE,
              floorYOffset(roomFloor(entrance), this.baseFloor),
              entrance.z * CELL_SIZE,
            );
          }
        } else if (marker.follow.startsWith('drop:')) {
          const drop = this.drops.get(marker.follow.slice(5));
          if (drop) {
            marker.group.position.set(
              drop.group.position.x,
              drop.homeY - 0.55,
              drop.group.position.z,
            );
          }
        } else {
          const creature = this.creatures.get(marker.follow);
          if (creature) {
            marker.group.position.set(
              creature.group.position.x,
              creature.baseY,
              creature.group.position.z,
            );
          }
        }
        const pulse = 1 + Math.sin(time * 4 + marker.group.position.x) * 0.12 * flashDamp;
        marker.group.scale.set(pulse, 1, pulse);
      }
    }

    // Expansion visuals: village sky/weather/villagers drive the
    // scene background/fog/light by day phase + season; terrain/
    // barrier pulse; guest view lerps its snapshot creatures.
    // No avatar body: the player is controllers/ray only.
    if (this.guestMode) {
      this.guestView.update(dt, time, this.settings.reducedFlashing);
    } else if (state) {
      const sky = this.village.update(dt, time, state, this.settings);
      const bg = this.world.scene.background as Color | null;
      if (bg) bg.lerp(this.tmpColor.set(sky.sky), Math.min(1, dt * 1.2));
      const fog = this.world.scene.fog as FogExp2 | null;
      if (fog && !this.overviewOn) {
        fog.color.lerp(this.tmpColor.set(sky.fog), Math.min(1, dt * 1.2));
        fog.density += (0.02 - fog.density) * Math.min(1, dt * 2);
      }
      const day = sky.sky !== '#10142e'; // night palette sky
      if (this.dirLight) {
        this.dirLight.intensity +=
          ((day ? 0.85 : 0.22) - this.dirLight.intensity) * Math.min(1, dt * 1.5);
      }
      if (this.ambientLight) {
        this.ambientLight.intensity +=
          ((day ? 1.0 : 0.72) - this.ambientLight.intensity) * Math.min(1, dt * 1.5);
      }
      this.terrainVis.update(time, this.settings.reducedFlashing);
      this.barrierVis.update(time, this.settings.reducedFlashing);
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
      const distToCore = this.tmpVec.distanceTo(this.corePos);
      if ((grabbed && distToCore < 1.45) || (!grabbed && distToCore < 0.95)) {
        this.tryAbsorb(item);
      }
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.unsubscribe();
    this.ambience.stop();
    window.removeEventListener('pointerdown', this.onFirstGesture);
    for (const room of this.rooms.values()) this.destroyVisual(room.entity, room.group);
    for (const c of this.creatures.values()) this.destroyVisual(c.entity, c.group);
    for (const item of this.items.values()) this.destroyVisual(item.entity, item.group);
    for (const drop of this.drops.values()) this.destroyVisual(drop.entity, drop.group);
    for (const marker of this.markers.values()) this.destroyVisual(marker.entity, marker.group);
    for (const entity of this.staticEntities) {
      if (entity.object3D) {
        disposeObject(entity.object3D);
        disposeLabelsIn(entity.object3D);
      }
      entity.dispose({ disposeResources: false });
    }
    this.village.dispose();
    this.terrainVis.dispose();
    this.barrierVis.dispose();
    this.guestView.dispose();
    this.statusLabel = null;
    this.narrativeLabel = null;
    this.toastLabel = null;
    this.rooms.clear();
    this.creatures.clear();
    this.items.clear();
    this.drops.clear();
    this.markers.clear();
    this.world.scene.fog = null;
    this.world.scene.background = null;
  }

  /* ---------------------------------------------------------------- */
  /* State sync (diff by id)                                           */
  /* ---------------------------------------------------------------- */

  private sync(state: GameState, cue: boolean): void {
    if (this.guestMode) {
      this.latestState = state;
      return;
    }
    this.baseFloor = baseFloorOf(state.rooms);
    // Core follows state.coreRoomId (authoritative; kind fallback),
    // across floors: the anchor Y is the core room's floor plane.
    const coreRoom = coreRoomOf(state.rooms, state.coreRoomId);
    if (coreRoom) {
      // Core attaches to the wall furthest from the entrance inside
      // the deepest room (engine picks the room; mount picks the wall).
      const ty = floorYOffset(roomFloor(coreRoom), this.baseFloor);
      const mount = computeCoreMount(state.rooms, state.coreRoomId, ty);
      const tx = mount?.world.x ?? coreRoom.x * CELL_SIZE;
      const tz = mount?.world.z ?? coreRoom.z * CELL_SIZE;
      const mountKey = mount
        ? `${mount.roomId}:${mount.cellX},${mount.cellZ}:${mount.dirX},${mount.dirZ}`
        : coreRoom.id;
      const prevKey = this.coreMountInfo
        ? `${this.coreMountInfo.roomId}:${this.coreMountInfo.cellX},${this.coreMountInfo.cellZ}:${this.coreMountInfo.dirX},${this.coreMountInfo.dirZ}`
        : null;
      this.coreMountInfo = mount;
      if (!this.seenCoreRoom) {
        this.seenCoreRoom = true;
        this.coreRoomId = coreRoom.id;
        this.coreAnchor.set(tx, ty, tz);
        this.coreTarget.set(tx, ty, tz);
        this.coreFrom.set(tx, ty, tz);
        this.coreYaw = this.coreYawFrom = this.coreYawTarget = mount?.yaw ?? 0;
        if (this.coreGroup) {
          this.coreGroup.position.set(tx, ty, tz);
          this.coreGroup.rotation.y = this.coreYaw;
        }
      } else if (mountKey !== prevKey) {
        const roomChanged = coreRoom.id !== this.coreRoomId;
        this.coreRoomId = coreRoom.id;
        this.coreFrom.copy(this.coreAnchor);
        this.coreTarget.set(tx, ty, tz);
        this.coreYawFrom = this.coreYaw;
        this.coreYawTarget = mount?.yaw ?? this.coreYaw;
        this.coreMigrationT = 0;
        this.audio.playCue('rumble', { x: tx, y: ty + 1.5, z: tz });
        this.dustUntil = this.elapsed + 2.4;
        this.corePulseUntil = this.elapsed + 1.4;
        if (roomChanged) {
          this.showToast('The dungeon rumbles — the Core withdraws to the farthest wall…');
        }
      }
    }
    if (cue && this.prevState) this.cueDiffs(this.prevState, state);
    else this.lastEvent = state.recentEvents[state.recentEvents.length - 1] ?? null;
    this.latestState = state;
    // Dungeon level feedback: flash + whisper when the level rises
    // (party threat rises with it; their gear shows it on arrival).
    const level = dungeonLevelOf(state);
    if (cue && this.lastDungeonLevel !== undefined && level > this.lastDungeonLevel) {
      this.corePulseUntil = this.elapsed + 1.8;
      this.audio.playCue('combo', {
        x: this.corePos.x,
        y: this.corePos.y,
        z: this.corePos.z,
      });
      this.ambience.stinger('levelup');
      this.showToast(
        `⬆ Dungeon level ${level} — the deep places stir, and stronger parties will come.`,
      );
    }
    if (level !== undefined) this.lastDungeonLevel = level;
    this.syncRooms(state);
    this.syncCreatures(state);
    // Expansion: village, terrain, barrier bounds, seals.
    this.village.sync(state, this.settings.labelScale);
    this.terrainVis.sync(state.terrain.cells);
    const boundCells = state.rooms.flatMap((room) =>
      roomCells(room).map((cell) => ({ x: cell.x, z: cell.z, floor: roomFloor(room) })),
    );
    this.bounds = computeWorldBounds(boundCells);
    this.barrierVis.sync(this.bounds, this.settings.labelScale);
    this.syncPrestigeVisuals(state);
    this.syncDoorSeals(state);
    this.syncItems(state);
    this.syncDrops(state);
    if (this.overviewOn) this.syncMarkers(state);
    this.syncNarrativeLabel(state);
    this.syncResonance(state);
    this.emissionTarget = emissionFactor(state.manaEmission, state.mana);
    this.coreGlowBaseScale = 0.85 + Math.min(0.4, (state.coreLevel - 1) * 0.1);
    this.prevState = state;
  }

  /** Prestige visuals: sanctum rings, village monument, masterwork trim. */
  private syncPrestigeVisuals(state: GameState): void {
    const tiers = state.prestige?.tiers;
    if (!tiers) return;
    const core = state.rooms.find((r) => r.id === state.coreRoomId);
    const signature = [
      tiers.core_sanctum,
      tiers.village_monument,
      tiers.lair_masterwork,
      tiers.trap_masterwork,
      tiers.emission_lens,
      state.coreRoomId,
      this.coreMountInfo
        ? `${this.coreMountInfo.cellX},${this.coreMountInfo.cellZ}:${this.coreMountInfo.dirX},${this.coreMountInfo.dirZ}`
        : '',
      state.rooms.filter((r) => r.kind === 'spawner_den' || r.traps > 0).length,
    ].join(':');
    if (signature === this.prestigeSignature) return;
    this.prestigeSignature = signature;
    if (this.prestigeGroup) {
      disposeObject(this.prestigeGroup);
      disposeLabelsIn(this.prestigeGroup);
      this.prestigeGroup.removeFromParent();
      this.prestigeGroup = null;
    }
    const total = Object.values(tiers).reduce((a, b) => a + b, 0);
    if (total === 0 || !core) return;
    const group = new Group();
    const gold = colorMaterial('#ffd76b', { basic: true });
    const rockMat = colorMaterial('#8a7f9e');
    const coreY = floorYOffset(roomFloor(core), this.baseFloor);
    // Core Sanctum: gilded arc of pillars in front of the wall mount.
    const mount = computeCoreMount(state.rooms, state.coreRoomId, coreY);
    const mx = mount?.crystal.x ?? core.x * CELL_SIZE;
    const mz = mount?.crystal.z ?? core.z * CELL_SIZE;
    const fx = mount?.facingX ?? 0;
    const fz = mount?.facingZ ?? 1;
    for (let ring = 0; ring < Math.min(3, tiers.core_sanctum); ring++) {
      const radius = 1.6 + ring * 0.55;
      const pillars = 8 + ring * 4;
      for (let i = 0; i < pillars; i++) {
        const a = (i / pillars) * Math.PI * 2;
        // Keep pillars inside the room: skip the half behind the wall.
        if (Math.cos(a) * fx + Math.sin(a) * fz < -0.2) continue;
        group.add(
          voxelBox(
            ring % 2 ? rockMat : gold,
            0.16,
            0.7 + ring * 0.35,
            0.16,
            mx + Math.cos(a) * radius,
            coreY + 0.4 + ring * 0.18,
            mz + Math.sin(a) * radius,
            a,
          ),
        );
      }
    }
    // Village Monument: obelisk beside the entrance, taller per tier.
    if (tiers.village_monument > 0) {
      const h = 1.2 + Math.min(3, tiers.village_monument) * 0.8;
      group.add(
        voxelBox(rockMat, 0.7, 0.4, 0.7, (1.6 * CELL_SIZE) / 2, 0.2, (-3.4 * CELL_SIZE) / 2),
      );
      group.add(
        voxelBox(gold, 0.34, h, 0.34, (1.6 * CELL_SIZE) / 2, 0.4 + h / 2, (-3.4 * CELL_SIZE) / 2),
      );
      group.add(voxelCone(gold, 0.3, 0.6, (1.6 * CELL_SIZE) / 2, 0.7 + h, (-3.4 * CELL_SIZE) / 2));
    }
    // Lair / trap masterworks: gold trim in dens and trapped rooms.
    for (const room of state.rooms) {
      const y = floorYOffset(roomFloor(room), this.baseFloor);
      if (tiers.lair_masterwork > 0 && room.kind === 'spawner_den' && room.status === 'ready') {
        group.add(voxelBox(gold, 1.4, 0.14, 0.14, room.x * CELL_SIZE, y + 2.6, room.z * CELL_SIZE));
      }
      if (tiers.trap_masterwork > 0 && room.traps > 0) {
        group.add(voxelBox(gold, 0.9, 0.1, 0.1, room.x * CELL_SIZE, y + 0.25, room.z * CELL_SIZE));
      }
    }
    // Emission Lens: a floating lens ring over the entrance.
    if (tiers.emission_lens > 0) {
      for (let i = 0; i < 10; i++) {
        const a = (i / 10) * Math.PI * 2;
        group.add(
          voxelBox(
            gold,
            0.14,
            0.14,
            0.14,
            Math.cos(a) * 1.1,
            3.4,
            -2 * CELL_SIZE + Math.sin(a) * 1.1,
            a,
          ),
        );
      }
    }
    this.prestigeGroup = group;
    this.staticEntities.push(this.world.createTransformEntity(group));
  }

  /** Sealed boss-room doors while a boss is possessed. */
  private syncDoorSeals(state: GameState): void {
    const possession = state.possession;
    const signature = possession?.active && possession.roomId ? `sealed:${possession.roomId}` : '';
    if (signature === this.doorSealSignature) return;
    this.doorSealSignature = signature;
    if (this.doorSeals) {
      disposeObject(this.doorSeals);
      disposeLabelsIn(this.doorSeals);
      this.doorSeals.removeFromParent();
      this.doorSeals = null;
    }
    if (!signature || !possession?.roomId) return;
    const room = state.rooms.find((r) => r.id === possession.roomId);
    if (!room) return;
    const floor = roomFloor(room);
    const occupied = new Map<string, string>();
    for (const other of state.rooms) {
      for (const cell of roomCells(other)) {
        occupied.set(cellKey(cell.x, cell.z, roomFloor(other)), other.id);
      }
    }
    const doors: Array<{ x: number; y: number; z: number; axis: 'x' | 'z' }> = [];
    const y = floorYOffset(floor, this.baseFloor);
    for (const cell of roomCells(room)) {
      const sides: Array<[number, number, 'x' | 'z']> = [
        [0, -1, 'z'],
        [0, 1, 'z'],
        [-1, 0, 'x'],
        [1, 0, 'x'],
      ];
      for (const [dx, dz, axis] of sides) {
        const owner = occupied.get(cellKey(cell.x + dx, cell.z + dz, floor));
        if (owner && owner !== room.id) {
          doors.push({
            x: (cell.x + dx * 0.5) * CELL_SIZE,
            y,
            z: (cell.z + dz * 0.5) * CELL_SIZE,
            axis,
          });
        }
      }
    }
    this.doorSeals = buildDoorSeals(doors);
    this.staticEntities.push(this.world.createTransformEntity(this.doorSeals));
  }

  /** Latest narrative beat as a speech sprite (title + line, truncated). */
  private syncNarrativeLabel(state: GameState): void {
    if (!this.narrativeLabel) return;
    const entry = state.narrativeFeed[state.narrativeFeed.length - 1];
    if (!entry) {
      this.narrativeLabel.setOpacity(0);
      this.lastNarrativeKey = '';
      this.narrativeAnchorKey = null;
      return;
    }
    const key = `${entry.storyletId}|${entry.time}|${state.narrativeFeed.length}`;
    if (key !== this.lastNarrativeKey) {
      this.lastNarrativeKey = key;
      const line = entry.dialogue[0]
        ? `${entry.dialogue[0].speakerName}: “${entry.dialogue[0].text}”`
        : entry.narration;
      this.narrativeLabel.setText(`${entry.title}\n${truncateText(line, 130)}`);
      this.narrativeLabel.setOpacity(1);
    }
    const active = state.activeCharacterId
      ? state.intruders.find((i) => i.alive && i.characterId === state.activeCharacterId)
      : undefined;
    this.narrativeAnchorKey = active ? `i:${active.id}` : null;
  }

  /**
   * Audio cues + toasts from stat diffs and the discrete event stream.
   * Continual sim: no per-turn cue. Event `type` strings are matched
   * loosely (substring) so engine wording can evolve without silence.
   */
  private cueDiffs(prev: GameState, next: GameState): void {
    // Reset (sim time ran backwards): drop the event cursor, stay quiet.
    if (next.time < prev.time) {
      this.lastEvent = next.recentEvents[next.recentEvents.length - 1] ?? null;
      return;
    }
    if (next.rooms.length > prev.rooms.length) {
      const added = next.rooms[next.rooms.length - 1];
      const at = {
        x: added.x * CELL_SIZE,
        y: floorYOffset(roomFloor(added), this.baseFloor) + 1,
        z: added.z * CELL_SIZE,
      };
      this.audio.playCue('dig', at);
      this.burstAt('dig', at.x, at.y, at.z);
    }
    if (next.rooms.length < prev.rooms.length) {
      // Undo: rock closes over the room.
      this.audio.playCue('undo', { x: this.corePos.x, y: this.corePos.y, z: this.corePos.z });
      this.burstAt('undo', this.corePos.x, this.corePos.y, this.corePos.z);
    }
    if (next.monsters.length > prev.monsters.length) {
      const added = next.monsters[next.monsters.length - 1];
      const at = { x: added.pos.x * CELL_SIZE, y: 1, z: added.pos.z * CELL_SIZE };
      this.audio.playCue('spawn', at);
      this.burstAt('monster_spawn', at.x, at.y, at.z);
    }
    if (next.stats.absorbed > prev.stats.absorbed) {
      this.audio.playCue('absorb', { x: this.corePos.x, y: this.corePos.y, z: this.corePos.z });
    }
    if (next.combinations.length > prev.combinations.length) this.audio.playCue('combo');
    if (next.stats.kills > prev.stats.kills) this.audio.playCue('death');
    if (next.coreHp < prev.coreHp)
      this.audio.playCue('hit', { x: this.corePos.x, y: this.corePos.y, z: this.corePos.z });
    if (next.ending && !prev.ending) {
      this.audio.playCue('ending');
      this.ambience.stinger('event');
    }
    // Contract beats: discovery moment, inspector, enforcement, chapter.
    const prevC = prev;
    const nextC = next;
    if (nextC.dungeonDiscovered && !prevC.dungeonDiscovered) {
      this.entranceFlashUntil = this.elapsed + 2.5;
      this.audio.playCue('horn', { x: 0, y: 3, z: -2 * CELL_SIZE });
      this.ambience.stinger('horn');
      this.showToast('A distant horn. Light spills from your entrance — you have been discovered.');
    }
    if (nextC.guild.inspectorPresent && !prevC.guild.inspectorPresent) {
      this.audio.playCue('horn', { x: 0, y: 3, z: -2 * CELL_SIZE });
      this.ambience.stinger('inspector');
      this.showToast('⚖ The Guild Inspector has come to lay out the rules.');
    }
    if (nextC.guild.enforcementActive && !prevC.guild.enforcementActive) {
      this.audio.playCue('horn', { x: 0, y: 3, z: -2 * CELL_SIZE });
      this.ambience.stinger('boss');
      this.showToast('⚔ Guild enforcement: an elite party comes to destroy the dungeon.');
    }
    if (nextC.story.chapter !== prevC.story.chapter) {
      this.showToast(`— Chapter ${String(nextC.story.chapter)} —`);
    }

    // Discrete events since the cursor: lock / arrival / build-complete
    // cues, and the newest message as a toast. Cap cues per notify.
    const events = next.recentEvents;
    let start = 0;
    if (this.lastEvent) {
      const idx = events.lastIndexOf(this.lastEvent);
      start = idx >= 0 ? idx + 1 : events.length;
    }
    let cuesPlayed = 0;
    let resonanceToasted = false;
    // Emission and discovery whispers must surface even when they are
    // not the newest event in this notify batch.
    const priorityMessages: string[] = [];
    for (let i = start; i < events.length; i++) {
      const event = events[i];
      const room = event.roomId ? next.rooms.find((r) => r.id === event.roomId) : undefined;
      const at = room
        ? {
            x: room.x * CELL_SIZE,
            y: floorYOffset(roomFloor(room), this.baseFloor) + 1.2,
            z: room.z * CELL_SIZE,
          }
        : undefined;
      // Engine event types (kill/combination/spawn/ending are covered by
      // the stat diffs above, so they are not re-cued here).
      if (
        /emission|discover|inspector|guild|core_moved|story|tutorial|dungeon_level|level_up|floor|boss|stair|drop|plot|mercy|prestige/.test(
          event.type,
        ) &&
        event.message
      ) {
        priorityMessages.push(event.message);
      }
      const cueForType: Record<
        string,
        | 'build'
        | 'hit'
        | 'death'
        | 'combo'
        | 'resonance_band'
        | 'party'
        | 'trap'
        | 'undo'
        | undefined
      > = {
        trap_placed: 'trap',
        dig_undone: 'undo',
        discovery: 'build', // excavation complete + delving discovery
        element_discovered: 'combo',
        emission: 'resonance_band', // soft hum as the glow changes
        room_locked: 'hit',
        arrival: 'party', // directional horn + boots at the entrance
        trap_triggered: 'hit',
        hazard_vent: 'hit',
        rival_claimed: 'hit',
        monster_slain: 'death',
        rival_slain: 'death',
        boss_promoted: 'combo',
        core_moved: 'build',
        dungeon_discovered: 'resonance_band',
        inspector_arrived: 'death',
        guild_warning: 'hit',
        guild_breach: 'hit',
        enforcement: 'death',
        tutorial_station: 'combo',
        story_beat: 'resonance_band',
        dungeon_level: 'combo',
        level_up: 'combo',
        floor_unlocked: 'build',
        boss_designated: 'death',
        stair_built: 'build',
        plot_drop: 'resonance_band',
        drop_collected: 'combo',
        mercy_ordered: 'resonance_band',
        mercy_stance: 'resonance_band',
        mercy_guidance: 'resonance_band',
        prestige_purchased: 'combo',
        emission_bias: 'resonance_band',
      };
      let cue = cueForType[event.type];
      // Resonance whispers: distinct soft cue + in-world toast, priority
      // over the generic newest-event toast below.
      if (event.type === 'resonance_band' || event.type === 'resonance_verb') {
        const kind = `${event.type} ${event.message}`.toLowerCase();
        const resCue = /shockwave|kinetic/.test(kind)
          ? 'shockwave'
          : /mycelial|spore|fungal/.test(kind)
            ? 'spore'
            : event.type === 'resonance_band'
              ? 'resonance_band'
              : 'resonance_verb';
        this.audio.playCue(
          resCue,
          at ?? { x: this.corePos.x, y: this.corePos.y, z: this.corePos.z },
        );
        if (/shockwave|kinetic|jump|bounc/.test(kind)) {
          this.dustUntil = this.elapsed + 2.2;
          this.corePulseUntil = this.elapsed + 1.2;
        }
        if (event.message) {
          this.showToast(event.message);
          resonanceToasted = true;
        }
        continue;
      }
      if (!cue) {
        const kind = `${event.type} ${event.message}`.toLowerCase();
        if (/lock|seal/.test(kind)) cue = 'hit';
        else if (/arriv/.test(kind)) cue = 'death';
      }
      if (/arrival|party_arrived/.test(event.type)) {
        this.ambience.stinger('horn');
        // Directional cue + visual indicator over the entrance arch.
        this.partyIndicatorUntil = this.elapsed + 8;
        this.entranceFlashUntil = this.elapsed + 2.5;
        const entrance = next.rooms.find((r) => r.kind === 'entrance');
        const ex = entrance ? entrance.x * CELL_SIZE : 0;
        const ez = entrance ? entrance.z * CELL_SIZE : -2 * CELL_SIZE;
        this.burstAt('party_entry', ex, 2.2, ez);
      } else if (event.type === 'trap_placed' && at) {
        this.burstAt('trap_place', at.x, at.y, at.z);
      } else if (event.type === 'discovery' && at) {
        this.burstAt('dig', at.x, at.y, at.z);
      } else if (/boss/.test(event.type)) this.ambience.stinger('boss');
      else if (
        /world_event|merchant|festival|earthquake|mana_storm|pilgrim|rival_raid/.test(event.type)
      )
        this.ambience.stinger('event');
      else if (/save_loaded/.test(event.type)) this.ambience.stinger('save');
      if (cue && cuesPlayed < 3) {
        this.audio.playCue(cue, at);
        cuesPlayed++;
      }
      if (
        i === events.length - 1 &&
        event.message &&
        !resonanceToasted &&
        priorityMessages.length === 0
      ) {
        this.showToast(event.message);
      }
    }
    if (priorityMessages.length > 0) {
      this.showToast(priorityMessages.join(' · '));
    }
    if (events.length > 0) this.lastEvent = events[events.length - 1];
  }

  private syncRooms(state: GameState): void {
    // Occupancy per floor: footprint cells -> owning room id. A cell
    // edge is OPEN (no wall) toward the same room, a DOOR toward
    // another room on the same floor, SOLID toward empty rock.
    const occupied = new Map<string, string>();
    for (const room of state.rooms) {
      const floor = roomFloor(room);
      for (const cell of roomCells(room)) {
        occupied.set(cellKey(cell.x, cell.z, floor), room.id);
      }
    }
    const seen = new Set<string>();
    for (const room of state.rooms) {
      seen.add(room.id);
      const floor = roomFloor(room);
      const cells = roomCells(room);
      // Packed per-cell masks: door bits 1/2/4/8 (N/S/W/E), open << 4.
      const cellMasks = new Map<string, number>();
      for (const cell of cells) {
        let packed = 0;
        const sides: Array<[number, number, number]> = [
          [0, -1, 1],
          [0, 1, 2],
          [-1, 0, 4],
          [1, 0, 8],
        ];
        for (const [dx, dz, bit] of sides) {
          const owner = occupied.get(cellKey(cell.x + dx, cell.z + dz, floor));
          if (owner === room.id) packed |= bit << 4;
          else if (owner !== undefined) packed |= bit;
        }
        cellMasks.set(cellKey(cell.x, cell.z), packed);
      }
      const tutorialSig =
        room.kind === 'tutorial'
          ? TUTORIAL_STATIONS.map((id) => (state.tutorial.stations[id] ? '1' : '0')).join('')
          : '';
      const contract = room;
      const cellsSig = cells.map((c) => cellKey(c.x, c.z)).join(';');
      const masksSig = [...cellMasks.values()].join(',');
      // locked is derived live: including it rebuilds trim/label the
      // moment adventurers make the room uneditable (or clear out).
      const signature =
        `${room.kind}|${room.level}|f${floor}|b${this.baseFloor}|${cellsSig}|${masksSig}` +
        `|${room.locked ? 1 : 0}|${room.status}|${room.discovery ?? ''}|${room.traps}` +
        `|${room.contested ? 1 : 0}|${tutorialSig}` +
        `|${contract.isBossRoom ? 1 : 0}|${contract.bossTheme ?? ''}` +
        `|${contract.stairToFloor ?? ''}|${contract.shapeId ?? ''}`;
      const existing = this.rooms.get(room.id);
      if (existing && existing.signature === signature) continue;
      if (existing) this.removeRoom(room.id, existing);
      this.rooms.set(room.id, this.roomBuilder.buildRoom(room, cellMasks, signature));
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
    void id; // Core assembly is separate from rooms; it migrates, never dies with a room.
    this.destroyVisual(visual.entity, visual.group);
  }

  private syncCreatures(state: GameState): void {
    const seen = new Set<string>();

    const place = (
      key: string,
      signature: string,
      kind: 'monster' | 'intruder',
      speciesOrRole: string,
      emotionalState: string,
      hpFrac: number,
      pos: { x: number; z: number },
      heading: number,
      rival: boolean,
      build: () => Group,
      extra: {
        formation?: readonly [number, number];
        partyId?: string;
        inspector?: boolean;
        enforcement?: boolean;
        floorY?: number;
        leaderLabel?: string;
        bossLabel?: string;
        /** Distinct badge label (nemesis / guest / you) + ring colour. */
        badgeLabel?: string;
        badgeColor?: string;
        /** Walk in from the village path on first appearance. */
        walkIn?: boolean;
      } = {},
    ): void => {
      seen.add(key);
      const offset = lateralOffset(key);
      // Party cohesion: members hold a loose formation slot around their
      // shared sim position instead of stacking on one point.
      const fx = extra.formation?.[0] ?? 0;
      const fz = extra.formation?.[1] ?? 0;
      const targetX = pos.x * CELL_SIZE + offset[0] * 0.5 + fx;
      const targetZ = pos.z * CELL_SIZE + offset[1] * 0.5 + fz;

      let visual = this.creatures.get(key);
      if (!visual || visual.signature !== signature) {
        if (visual) this.destroyVisual(visual.entity, visual.group);
        const group = build();
        const parts = (group.userData.parts ?? {}) as CreatureParts;
        const authoredTopY = (group.userData.topY as number) ?? 1.6;
        // People smaller: authored ~1.7m models at PEOPLE_SCALE (boss
        // stage-2 already multiplied its group by 1.45 in the builder).
        const baseScale = group.scale.x * PEOPLE_SCALE * (extra.inspector ? INSPECTOR_SCALE : 1);
        group.scale.setScalar(baseScale);
        const topY = authoredTopY * baseScale;
        // HP bar above the head, counter-scaled so it stays readable.
        const bar = new Group();
        bar.position.set(0, authoredTopY + 0.3, 0);
        bar.scale.setScalar(1.7);
        bar.add(voxelBox(colorMaterial('#14161c'), 0.64, 0.09, 0.04, 0, 0, 0));
        const fg = voxelBox(
          colorMaterial(kind === 'monster' && !rival ? '#57d977' : '#ff5566', {
            basic: true,
          }),
          0.6,
          0.06,
          0.05,
          0,
          0,
          0.01,
        );
        bar.add(fg);
        group.add(bar);
        if (rival) {
          // Rival-dungeon monster: red ring at the feet + RIVAL label.
          const ring = voxelBox(
            colorMaterial('#ff2233', { basic: true, transparent: true, opacity: 0.55 }),
            0.95,
            0.04,
            0.95,
            0,
            0.03,
            0,
            Math.PI / 4,
          );
          group.add(ring);
          const label = makeTextSprite('⚔ RIVAL', {
            lineHeight: 0.15,
            maxWorldWidth: 1.1,
            color: '#ffb3ba',
            borderColor: 'rgba(255, 60, 80, 0.7)',
          });
          label.sprite.position.set(0, authoredTopY + 0.72, 0);
          label.sprite.scale.multiplyScalar(1.7);
          group.add(label.sprite);
        }
        if (extra.partyId) {
          // Shared party colour disc at the feet: who walks together.
          const partyColors = ['#ffd94d', '#7fe7ff', '#ff7ad9', '#59ffc0', '#ff9a3d'];
          const disc = voxelBox(
            colorMaterial(partyColors[hashString(extra.partyId) % partyColors.length], {
              basic: true,
              transparent: true,
              opacity: 0.4,
            }),
            1.15,
            0.04,
            1.15,
            0,
            0.03,
            0,
            Math.PI / 4,
          );
          group.add(disc);
        }
        if (extra.leaderLabel || extra.bossLabel) {
          const label = makeTextSprite((extra.bossLabel ?? extra.leaderLabel) as string, {
            lineHeight: 0.15,
            maxWorldWidth: 2.4,
            color: extra.bossLabel ? '#ffe9a8' : '#ffd9c8',
            borderColor: extra.bossLabel ? 'rgba(255, 184, 77, 0.85)' : 'rgba(255, 85, 34, 0.75)',
            depthTest: false,
          });
          label.sprite.position.set(0, authoredTopY + 0.95, 0);
          label.sprite.scale.multiplyScalar(1.7);
          group.add(label.sprite);
        }
        if (extra.badgeLabel) {
          const ring = voxelBox(
            colorMaterial(extra.badgeColor ?? '#ffd76b', {
              basic: true,
              transparent: true,
              opacity: 0.6,
            }),
            1.15,
            0.05,
            1.15,
            0,
            0.03,
            0,
            Math.PI / 4,
          );
          group.add(ring);
          const label = makeTextSprite(extra.badgeLabel, {
            lineHeight: 0.16,
            maxWorldWidth: 2.6,
            color: '#ffffff',
            borderColor: extra.badgeColor ?? '#ffd76b',
            depthTest: false,
          });
          label.sprite.position.set(0, authoredTopY + 1.15, 0);
          label.sprite.scale.multiplyScalar(1.7);
          group.add(label.sprite);
        }
        if (extra.inspector || extra.enforcement) {
          const label = makeTextSprite(
            extra.inspector ? '⚖ GUILD INSPECTOR' : '⚔ GUILD ENFORCEMENT',
            {
              lineHeight: 0.17,
              maxWorldWidth: 2.2,
              color: extra.inspector ? '#ffe9a8' : '#ffb3ba',
              borderColor: extra.inspector ? 'rgba(255, 217, 77, 0.8)' : 'rgba(255, 60, 80, 0.8)',
              depthTest: false,
            },
          );
          label.sprite.position.set(0, authoredTopY + 0.95, 0);
          label.sprite.scale.multiplyScalar(1.7);
          group.add(label.sprite);
        }
        // Spawn exactly at the sim position (no lerp in from origin),
        // on the creature's floor plane.
        const floorY = extra.floorY ?? 0;
        const spawnY = floorY + (floorY === 0 ? groundHeightAt(targetX, targetZ) : 0);
        group.position.set(targetX, spawnY, targetZ);
        if (extra.walkIn && floorY === 0 && targetZ < -9) {
          // Parties come from the village: start at the square and
          // walk the lantern path down the stairs (update() drives).
          this.walkIns.set(key, { t: 0, fx: fx * 1.6, fz: fz * 1.6 });
          group.position.set(VILLAGE_PATH[0].x + fx * 1.6, VILLAGE_Y, VILLAGE_PATH[0].z + fz * 1.6);
        }
        group.rotation.y = heading + Math.PI;
        const entity = this.world.createTransformEntity(group);
        visual = {
          entity,
          group,
          signature,
          baseY: spawnY,
          phase: phaseFor(key),
          kind,
          speciesOrRole,
          emotionalState,
          parts,
          jawBase: parts.jaw ? parts.jaw.rotation.x : 0,
          hpBarFg: fg,
          hpFrac: -1,
          topY,
          targetX,
          targetZ,
          targetHeading: heading,
          heading,
          baseScale,
          floorY,
        };
        this.creatures.set(key, visual);
      }
      visual.emotionalState = emotionalState;
      visual.floorY = extra.floorY ?? visual.floorY;
      visual.targetX = targetX;
      visual.targetZ = targetZ;
      visual.targetHeading = heading;
      if (Math.abs(visual.hpFrac - hpFrac) > 0.001) {
        visual.hpFrac = hpFrac;
        const w = Math.max(0.02, 0.6 * hpFrac);
        visual.hpBarFg.scale.x = w;
        visual.hpBarFg.position.x = -(0.6 - w) / 2;
      }
    };

    for (const m of state.monsters) {
      if (!m.alive) continue;
      const ext = m as typeof m & {
        floor?: number;
        isFloorBoss?: boolean;
        bossTheme?: string;
      };
      const floorY = floorYOffset(creatureFloor(ext), this.baseFloor);
      place(
        `m:${m.id}`,
        `${m.species}|${m.stage}|${m.faction}|${ext.isFloorBoss ? 'floorboss' : ''}|${ext.bossTheme ?? ''}`,
        'monster',
        m.species,
        m.fear > 60 ? 'terrified' : 'wary',
        m.maxHp > 0 ? m.hp / m.maxHp : 1,
        m.pos,
        m.heading,
        m.faction === 'rival',
        () =>
          buildMonsterMesh(m.species, m.stage, {
            floorBoss: ext.isFloorBoss === true,
            bossTheme: ext.bossTheme,
          }),
        {
          floorY,
          bossLabel: ext.isFloorBoss
            ? `👑 ${m.name}${ext.bossTheme ? ` · ${ext.bossTheme}` : ''}`
            : undefined,
        },
      );
    }
    const partySlots = new Map<string, number>();
    const guild = state.guild;
    for (const intruder of state.intruders) {
      if (!intruder.alive) continue;
      const ext = intruder;
      const inspector = ext.isInspector === true;
      const enforcement =
        !inspector &&
        (ext.isEnforcement === true ||
          (guild.enforcementActive &&
            /enforc|guild|inquisitor|blade|executioner/i.test(
              `${intruder.role} ${intruder.name} ${ext.partyId ?? ''}`,
            )));
      let formation: readonly [number, number] | undefined;
      if (ext.partyId) {
        const slot = partySlots.get(ext.partyId) ?? 0;
        partySlots.set(ext.partyId, slot + 1);
        formation = [((slot % 3) - 1) * 0.68, Math.floor(slot / 3) * 0.68 - 0.34];
      }
      const leader = ext.isPartyLeader === true;
      const threat = threatAppearance(ext.threatLevel, { leader });
      const origin = intruder.origin;
      const fromVillage =
        origin === 'village' || origin === 'surface' || origin === 'guild' || origin === 'nemesis';
      const originSuffix =
        origin === 'village'
          ? ' · from the village'
          : origin === 'guild'
            ? ' · guild-sent'
            : origin === 'surface'
              ? ' · from the surface'
              : origin === 'dark'
                ? ' · dark party'
                : '';
      const floorY = floorYOffset(creatureFloor(ext), this.baseFloor);
      place(
        `i:${intruder.id}`,
        `${intruder.role}|${intruder.name}|${inspector ? 'inspector' : ''}|${enforcement ? 'enforcement' : ''}|t${threat.band}|${leader ? 'leader' : ''}|${intruder.isNemesis ? 'nemesis' : ''}|${intruder.isGuest ? 'guest' : ''}|${origin ?? ''}|${intruder.mercySpared ? 'spared' : ''}`,
        'intruder',
        intruder.role,
        intruder.emotionalState,
        intruder.maxHp > 0 ? intruder.hp / intruder.maxHp : 1,
        intruder.pos,
        intruder.heading,
        false,
        () =>
          buildIntruderMesh(
            inspector ? `${intruder.role} inspector` : intruder.role,
            intruder.name,
            {
              inspector,
              enforcement,
              threatLevel: ext.threatLevel,
              leader,
            },
          ),
        {
          formation,
          partyId: ext.partyId,
          inspector,
          enforcement,
          floorY,
          // Threat pips over the party leader: danger at a glance.
          leaderLabel:
            leader && !inspector
              ? `⚔ ${ext.partyName ?? intruder.name} ${threatPips(ext.threatLevel)} ${threat.label}${originSuffix}`
              : undefined,
          badgeLabel: intruder.mercySpared
            ? `🕊 SPARED ${intruder.name}`
            : intruder.isNemesis
              ? `⚔ NEMESIS ${intruder.name}`
              : intruder.isGuest
                ? `🎮 ${intruder.name} (guest)`
                : intruder.isDarkParty
                  ? `🌑 ${intruder.name}`
                  : undefined,
          badgeColor: intruder.mercySpared
            ? '#7dffb0'
            : intruder.isNemesis
              ? '#ff2233'
              : intruder.isGuest
                ? '#59ffc0'
                : '#8a6bff',
          walkIn: fromVillage && !intruder.isGuest,
        },
      );
    }
    // The player's own adventurer body (solo raid / shared raid).
    const adv = state.playerAdventurer;
    if (adv?.alive && state.mode === 'adventurer') {
      const classDef = CLASSES[adv.classId];
      place(
        `p:${adv.id}`,
        `player|${adv.classId}|${adv.name}`,
        'intruder',
        adv.classId,
        'wary',
        adv.maxHp > 0 ? adv.hp / adv.maxHp : 1,
        { x: adv.x, z: adv.z },
        0,
        false,
        () => buildIntruderMesh(adv.classId, adv.name, { leader: true, threatLevel: 3 }),
        {
          floorY: floorYOffset(adv.floor, this.baseFloor),
          badgeLabel: `⭐ YOU · ${adv.name} the ${classDef?.label ?? adv.classId}`,
          badgeColor: '#ffd76b',
        },
      );
    }
    for (const [key, visual] of [...this.creatures]) {
      if (!seen.has(key)) {
        this.destroyVisual(visual.entity, visual.group);
        this.creatures.delete(key);
        this.walkIns.delete(key);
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
        group.scale.setScalar(1.25);
        // Generous invisible hit volume: small props, big room, easy click.
        const hit = voxelBox(
          new MeshBasicMaterial({
            transparent: true,
            opacity: 0,
            depthWrite: false,
          }),
          HIT_VOLUMES.item.w,
          HIT_VOLUMES.item.h,
          HIT_VOLUMES.item.d,
          0,
          0,
          0,
        );
        (hit.material as MeshBasicMaterial).userData.owned = true;
        group.add(hit);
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
      const radius = 1.85;
      visual.home.set(
        this.corePos.x + Math.cos(angle) * radius,
        this.coreAnchor.y + 1.05,
        this.corePos.z + Math.sin(angle) * radius * 0.72,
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

  /**
   * Plot drops: glowing letter/badge props where adventurers fell.
   * Clicking one (proxy in inWorldControls) reads/collects it via
   * manipulate kind 'drop'; collected drops disappear from state and
   * from here.
   */
  private syncDrops(state: GameState): void {
    const seen = new Set<string>();
    for (const drop of droppedItemsOf(state)) {
      seen.add(drop.id);
      const signature = `${drop.name}|${drop.plotTitle}|${drop.partyThreat}|${drop.letterSubject ?? ''}`;
      let visual = this.drops.get(drop.id);
      if (!visual || visual.signature !== signature) {
        if (visual) this.destroyVisual(visual.entity, visual.group);
        const group = buildDropProp(drop);
        const entity = this.world.createTransformEntity(group);
        visual = {
          entity,
          group,
          signature,
          homeY: 0,
          phase: phaseFor(drop.id),
        };
        this.drops.set(drop.id, visual);
      }
      visual.homeY = floorYOffset(drop.floor, this.baseFloor) + 0.62;
      visual.group.position.set(drop.pos.x * CELL_SIZE, visual.homeY, drop.pos.z * CELL_SIZE);
    }
    for (const [id, visual] of [...this.drops]) {
      if (!seen.has(id)) {
        this.destroyVisual(visual.entity, visual.group);
        this.drops.delete(id);
      }
    }
  }

  /**
   * Overview beacons: through-wall beams + diamonds (depthTest false,
   * high render order). Attackers red/orange by threat, defenders
   * teal, floor boss and Core gold, entrance cyan, drops violet.
   * Positions follow in update(); rebuilt only when membership/kind
   * changes.
   */
  private syncMarkers(state: GameState): void {
    const seen = new Set<string>();
    const ensure = (
      key: string,
      kind: MarkerKind,
      follow: string,
      color: string,
      label?: string,
    ): void => {
      seen.add(key);
      const signature = `${kind}|${color}|${label ?? ''}`;
      const existing = this.markers.get(key);
      if (existing && existing.signature === signature) return;
      if (existing) this.destroyVisual(existing.entity, existing.group);
      const style = markerStyleFor(kind);
      const group = new Group();
      const beamMat = new MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.4,
        depthTest: false,
        depthWrite: false,
      });
      beamMat.userData.owned = true;
      const beam = voxelBox(beamMat, 0.16, style.beamHeight, 0.16, 0, style.beamHeight / 2, 0);
      beam.renderOrder = 90;
      group.add(beam);
      const diamondMat = new MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.95,
        depthTest: false,
        depthWrite: false,
      });
      diamondMat.userData.owned = true;
      const diamond = voxelBox(
        diamondMat,
        style.size,
        style.size,
        style.size,
        0,
        style.beamHeight + 0.45,
        0,
        Math.PI / 4,
      );
      diamond.rotation.x = Math.PI / 4;
      diamond.renderOrder = 91;
      group.add(diamond);
      const ring = voxelBox(beamMat, 1.25, 0.07, 1.25, 0, 0.06, 0, Math.PI / 4);
      ring.renderOrder = 90;
      group.add(ring);
      if (label) {
        const sprite = makeTextSprite(label, {
          lineHeight: 0.3,
          maxWorldWidth: 3.4,
          color: '#ffffff',
          borderColor: color,
          depthTest: false,
        });
        sprite.sprite.position.set(0, style.beamHeight + 1.25, 0);
        sprite.sprite.renderOrder = 92;
        group.add(sprite.sprite);
      }
      group.visible = this.overviewOn;
      const entity = this.world.createTransformEntity(group);
      this.markers.set(key, { entity, group, kind, follow, signature });
    };

    ensure('core', 'core', 'core', markerStyleFor('core').color, '◆ CORE');
    ensure('village', 'entrance', 'village', '#ffd76b', `🏘 ${state.village.name}`);
    if (state.rooms.some((r) => r.kind === 'entrance')) {
      ensure('entrance', 'entrance', 'entrance', markerStyleFor('entrance').color, '☀ ENTRANCE');
    }
    for (const intruder of state.intruders) {
      if (!intruder.alive) continue;
      const ext = intruder as typeof intruder & { threatLevel?: number };
      ensure(
        `i:${intruder.id}`,
        markerKindForCreature({ side: 'intruder' }),
        `i:${intruder.id}`,
        attackerColor(ext.threatLevel),
      );
    }
    for (const monster of state.monsters) {
      if (!monster.alive) continue;
      const ext = monster as typeof monster & { isFloorBoss?: boolean };
      const kind = markerKindForCreature({
        side: 'monster',
        faction: monster.faction,
        isFloorBoss: ext.isFloorBoss === true,
      });
      ensure(
        `m:${monster.id}`,
        kind,
        `m:${monster.id}`,
        kind === 'attacker' ? attackerColor(undefined) : markerStyleFor(kind).color,
        kind === 'boss' ? `👑 ${monster.name}` : undefined,
      );
    }
    for (const drop of droppedItemsOf(state)) {
      ensure(`drop:${drop.id}`, 'drop', `drop:${drop.id}`, markerStyleFor('drop').color, '✉');
    }
    for (const [key, marker] of [...this.markers]) {
      if (!seen.has(key)) {
        this.destroyVisual(marker.entity, marker.group);
        this.markers.delete(key);
      }
    }
  }

  private tryAbsorb(item: ItemVisual): void {
    if (this.elapsed - item.lastAbsorbAt < 0.9) return;
    item.lastAbsorbAt = this.elapsed;
    this.audio.resume();
    // Click-manipulate contract first; plain absorb as the fallback.
    const engine = this.engine as GameEngine & {
      manipulate?: (target: { kind: string; id?: string; action?: string }) => {
        ok: boolean;
        message: string;
      };
    };
    let result: { ok: boolean; message: string } | undefined;
    try {
      result = engine.manipulate?.({ kind: 'item', id: item.itemId, action: 'absorb' });
    } catch {
      result = undefined;
    }
    if (!result) result = this.engine.absorbItem(item.itemId);
    if (result?.message) this.showToast(result.message);
  }

  private destroyVisual(entity: Entity, group: Group): void {
    disposeObject(group);
    const ownedMaterials: Material[] = [];
    group.traverse((obj) => {
      const mesh = obj as Mesh;
      const material = mesh.isMesh ? (mesh.material as Material) : null;
      if (material?.userData.owned) ownedMaterials.push(material);
    });
    disposeLabelsIn(group);
    for (const material of ownedMaterials) material.dispose();
    entity.dispose({ disposeResources: false });
  }

  /* ---------------------------------------------------------------- */
  /* Core assembly (migrates to state.coreRoomId)                      */
  /* ---------------------------------------------------------------- */

  /**
   * Wall bracket + glow + crystal + light + rune ring, built once and
   * moved as one group whenever the Core re-attaches to a new
   * furthest wall. Local +Z faces into the room (toward the entrance
   * path); the bracket roots into the wall behind (local -Z), crystal
   * stands CORE_WALL_STANDOFF off the wall face at CORE_CRYSTAL_HEIGHT.
   */
  /** Pooled burst particles (one Points draw) + party indicator. */
  private buildJuice(): void {
    const capacity = this.burstPool.particles.length;
    this.burstPos = new Float32Array(capacity * 3);
    this.burstCol = new Float32Array(capacity * 3);
    for (let i = 0; i < capacity; i++) this.burstPos[i * 3 + 1] = -100;
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(this.burstPos, 3));
    geometry.setAttribute('color', new BufferAttribute(this.burstCol, 3));
    const material = new PointsMaterial({
      size: 0.16,
      vertexColors: true,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
    });
    this.burstPoints = new Points(geometry, material);
    this.burstPoints.frustumCulled = false;
    this.burstPoints.renderOrder = 8;
    const group = new Group();
    group.add(this.burstPoints);
    this.staticEntities.push(this.world.createTransformEntity(group));

    // Party-entry direction indicator: bobbing chevron + label above
    // the entrance arch, shown for ~8s after an arrival.
    this.partyIndicatorMat = new MeshBasicMaterial({
      color: '#ffd94d',
      transparent: true,
      opacity: 0,
      depthTest: false,
    });
    const chevronMesh = voxelCone(this.partyIndicatorMat, 0.55, 1.1, 0, 0, 0);
    chevronMesh.rotation.x = Math.PI; // point down at the arch
    chevronMesh.renderOrder = 20;
    this.partyIndicator = new Group();
    this.partyIndicator.add(chevronMesh);
    this.partyIndicatorLabel = makeTextSprite('⚔ PARTY ENTERING', {
      lineHeight: 0.22,
      maxWorldWidth: 2.6,
      depthTest: false,
      background: 'rgba(40, 24, 4, 0.85)',
      borderColor: 'rgba(255, 217, 77, 0.8)',
    });
    this.partyIndicatorLabel.sprite.position.set(0, 0.85, 0);
    this.partyIndicator.add(this.partyIndicatorLabel.sprite);
    this.partyIndicator.visible = false;
    this.staticEntities.push(this.world.createTransformEntity(this.partyIndicator));
  }

  /** Fire a pooled burst; count/color from the juice spec + settings. */
  burstAt(action: Parameters<typeof feedbackFor>[0], x: number, y: number, z: number): void {
    const spec = feedbackFor(action, this.settings);
    if (spec.particles <= 0) return;
    this.tmpColor.set(spec.particleColor);
    if (this.burstCol) {
      for (let i = 0; i < this.burstCol.length; i += 3) {
        this.burstCol[i] = this.tmpColor.r;
        this.burstCol[i + 1] = this.tmpColor.g;
        this.burstCol[i + 2] = this.tmpColor.b;
      }
    }
    this.burstPool.burst(
      { x, y, z },
      spec.particles,
      Math.floor(this.elapsed * 60) + spec.particles,
      action === 'dig' ? 1.9 : 1.5,
    );
  }

  /** Objective-complete sparkle at the Core (controls callback). */
  burstObjective(): void {
    this.burstAt('objective', this.corePos.x, this.corePos.y, this.corePos.z);
  }

  private buildCoreAssembly(): void {
    const mats = getVoxelMaterials();
    const group = new Group();
    const z = CORE_WALL_STANDOFF;
    // Root slab against the wall + tapering rock bracket + sill.
    group.add(voxelBox(mats.rockDark, 1.7, 3.4, 0.35, 0, 1.9, -0.12));
    group.add(voxelBox(mats.rock, 1.15, 2.5, 0.4, 0, 1.75, 0.08));
    group.add(voxelBox(mats.runes, 0.8, 0.5, 0.85, 0, CORE_CRYSTAL_HEIGHT - 0.62, z - 0.1));
    group.add(voxelBox(mats.rockDark, 1.5, 0.3, 1.1, 0, 0.15, 0.25));
    // Claw prongs gripping the crystal from the bracket.
    for (const side of [-1, 1]) {
      group.add(
        voxelBox(mats.rock, 0.18, 1.1, 0.18, side * 0.42, CORE_CRYSTAL_HEIGHT - 0.25, z - 0.05),
      );
      group.add(
        voxelBox(mats.runes, 0.14, 0.5, 0.14, side * 0.34, CORE_CRYSTAL_HEIGHT + 0.42, z - 0.02),
      );
    }
    const glowMat = new MeshBasicMaterial({
      color: '#7fe7ff',
      transparent: true,
      opacity: 0.5,
      depthWrite: false,
    });
    glowMat.userData.owned = true;
    const glowMesh = voxelSphere(glowMat, 0.42, 0, CORE_CRYSTAL_HEIGHT, z);
    group.add(glowMesh);
    const crystal = new Mesh(
      new IcosahedronGeometry(0.27, 0),
      colorMaterial('#d8fbff', { basic: true }),
    );
    crystal.position.set(0, CORE_CRYSTAL_HEIGHT, z);
    group.add(crystal);
    this.coreGlow = glowMesh;
    this.coreGlowMat = glowMat;
    this.coreCrystal = crystal;
    this.coreLight = new PointLight('#59d8ff', 16, 16, 1.7);
    this.coreLight.castShadow = false;
    this.coreLight.position.set(0, CORE_CRYSTAL_HEIGHT, z);
    group.add(this.coreLight);
    // Rune ring in the wall plane around the crystal (halo), slow spin
    // around local Z via a wrapper the update loop rotates.
    const ring = new Group();
    ring.position.set(0, CORE_CRYSTAL_HEIGHT, z - 0.18);
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      ring.add(voxelBox(mats.runes, 0.34, 0.12, 0.1, Math.cos(a) * 0.95, Math.sin(a) * 0.95, 0, a));
    }
    group.add(ring);
    this.coreRing = ring;
    this.coreGroup = group;
    this.staticEntities.push(this.world.createTransformEntity(group));

    // Migration trail motes (positions rewritten during a move).
    const trailCount = 42;
    this.coreTrailPos = new Float32Array(trailCount * 3);
    const trailGeo = new BufferGeometry();
    trailGeo.setAttribute('position', new BufferAttribute(this.coreTrailPos, 3));
    this.coreTrailMat = new PointsMaterial({
      color: '#7fe7ff',
      size: 0.14,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: AdditiveBlending,
      sizeAttenuation: true,
    });
    this.coreTrailMat.userData.owned = true;
    this.coreTrail = new Points(trailGeo, this.coreTrailMat);
    this.coreTrail.frustumCulled = false;
    this.coreTrail.visible = false;
    this.staticEntities.push(this.world.createTransformEntity(this.coreTrail));
  }

  /* ---------------------------------------------------------------- */
  /* Resonance diegetic visuals                                        */
  /* ---------------------------------------------------------------- */

  private buildResonanceVisuals(): void {
    const group = new Group();
    const rng = mulberry32(4242);
    const owned = <T extends Material>(m: T): T => {
      m.userData.owned = true;
      return m;
    };

    // Motes orbiting the Core, coloured by the strongest habits.
    const moteCount = 24;
    this.resMotePos = new Float32Array(moteCount * 3);
    const moteColors = new Float32Array(moteCount * 3);
    const moteGeo = new BufferGeometry();
    moteGeo.setAttribute('position', new BufferAttribute(this.resMotePos, 3));
    moteGeo.setAttribute('color', new BufferAttribute(moteColors, 3));
    moteGeo.setDrawRange(0, 0);
    this.resMotes = new Points(
      moteGeo,
      owned(
        new PointsMaterial({
          size: 0.085,
          vertexColors: true,
          transparent: true,
          opacity: 0.95,
          depthWrite: false,
          blending: AdditiveBlending,
          sizeAttenuation: true,
        }),
      ),
    );
    this.resMotes.frustumCulled = false;
    this.resMotes.position.copy(this.corePos);
    group.add(this.resMotes);

    // Glowing ceiling cracks over the Core chamber + tunnel.
    this.resCrackMat = owned(
      new MeshBasicMaterial({
        color: '#7fe7ff',
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: AdditiveBlending,
      }),
    );
    this.resCrackGroup = new Group();
    for (let i = 0; i < 16; i++) {
      const crack = voxelBox(
        this.resCrackMat,
        (0.5 + rng() * 1.3) * ROOM_SCALE,
        0.04,
        0.07,
        (rng() - 0.5) * 4.8,
        AUTHORED_WALL_HEIGHT * ROOM_SCALE - 0.09,
        (rng() - 0.5) * 4.8,
        rng() * Math.PI,
      );
      crack.visible = true;
      this.resCrackGroup.add(crack);
    }
    group.add(this.resCrackGroup);

    // Spore motes (anchored to a fungal room when one exists, else Core).
    const sporeCount = 70;
    const sporePos = new Float32Array(sporeCount * 3);
    for (let i = 0; i < sporeCount; i++) {
      sporePos[i * 3] = (rng() - 0.5) * 5.1;
      sporePos[i * 3 + 1] = 0.3 + rng() * 3.3;
      sporePos[i * 3 + 2] = (rng() - 0.5) * 5.1;
    }
    const sporeGeo = new BufferGeometry();
    sporeGeo.setAttribute('position', new BufferAttribute(sporePos, 3));
    this.resSporeMat = owned(
      new PointsMaterial({
        color: '#59ffc0',
        size: 0.055,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: AdditiveBlending,
        sizeAttenuation: true,
      }),
    );
    this.resSpores = new Points(sporeGeo, this.resSporeMat);
    this.resSpores.frustumCulled = false;
    this.resSporeGroup = new Group();
    this.resSporeGroup.position.set(this.coreAnchor.x, 0, this.coreAnchor.z);
    this.resSporeGroup.add(this.resSpores);
    group.add(this.resSporeGroup);

    // Pebbles around the pedestal that twitch/roll toward the Core.
    const pebbleMat = colorMaterial('#8a7f6a');
    for (let i = 0; i < 10; i++) {
      const angle = (i / 10) * Math.PI * 2 + rng() * 0.4;
      const radius = 1.35 + rng() * 0.85;
      const size = 0.14 + rng() * 0.12;
      const mesh = voxelBox(pebbleMat, size, size * 0.8, size, 0, size * 0.4, 0, rng() * 3);
      group.add(mesh);
      this.resPebbles.push({ mesh, angle, radius, phase: rng() * 6.28 });
    }

    // Entrance runes + gatekeeper toll bowl / barred arch.
    // Entrance centre world (0,-12); arch mouth at z ~ -14.7.
    this.resRuneMat = owned(
      new MeshBasicMaterial({
        color: '#ffd94d',
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: AdditiveBlending,
      }),
    );
    for (let i = 0; i < 8; i++) {
      const side = i % 2 === 0 ? -1.68 : 1.68;
      group.add(
        voxelBox(this.resRuneMat, 0.24, 0.45, 0.09, side, 0.68 + Math.floor(i / 2) * 0.93, -14.35),
      );
    }
    this.resTollBowl = new Group();
    this.resTollBowl.position.set(1.73, 0, -13.05);
    this.resTollBowl.scale.setScalar(ROOM_SCALE);
    this.resTollBowl.add(voxelBox(colorMaterial('#5a4a3a'), 0.16, 0.55, 0.16, 0, 0.27, 0));
    const bowl = voxelCone(colorMaterial('#8a6a2a'), 0.34, 0.24, 0, 0.66, 0);
    bowl.rotation.x = Math.PI;
    this.resTollBowl.add(bowl);
    for (let i = 0; i < 5; i++)
      this.resTollBowl.add(
        voxelSphere(
          colorMaterial('#ffd94d', { basic: true }),
          0.07,
          (rng() - 0.5) * 0.3,
          0.78,
          (rng() - 0.5) * 0.3,
        ),
      );
    this.resTollBowl.visible = false;
    group.add(this.resTollBowl);
    this.resBars = new Group();
    for (let i = 0; i < 5; i++)
      this.resBars.add(
        voxelBox(colorMaterial('#3d3a47'), 0.14, 4.05, 0.14, -1.5 + i * 0.75, 2.02, -14.55),
      );
    this.resBars.add(voxelBox(colorMaterial('#3d3a47'), 3.45, 0.18, 0.15, 0, 3.3, -14.55));
    this.resBars.visible = false;
    group.add(this.resBars);

    // Falling dust (shockwave / jumping resonance).
    const dustCount = 90;
    this.resDustPos = new Float32Array(dustCount * 3);
    for (let i = 0; i < dustCount; i++) {
      this.resDustPos[i * 3] = (rng() - 0.5) * 6.8;
      this.resDustPos[i * 3 + 1] = rng() * 4.5;
      this.resDustPos[i * 3 + 2] = (rng() - 0.5) * 7.5;
    }
    const dustGeo = new BufferGeometry();
    dustGeo.setAttribute('position', new BufferAttribute(this.resDustPos, 3));
    this.resDustMat = owned(
      new PointsMaterial({
        color: '#c9b896',
        size: 0.045,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        sizeAttenuation: true,
      }),
    );
    this.resDust = new Points(dustGeo, this.resDustMat);
    this.resDust.frustumCulled = false;
    group.add(this.resDust);

    // Mycelial-sight footprints: subtle, through-wall (depthTest off).
    this.resPrintMat = owned(
      new MeshBasicMaterial({
        color: '#59ffc0',
        transparent: true,
        opacity: 0.55,
        depthTest: false,
        depthWrite: false,
        blending: AdditiveBlending,
      }),
    );
    for (let i = 0; i < 20; i++) {
      const print = voxelBox(this.resPrintMat, 0.15, 0.03, 0.26, 0, 0.05, 0);
      print.renderOrder = 999;
      print.visible = false;
      group.add(print);
      this.resPrints.push(print);
    }

    this.staticEntities.push(this.world.createTransformEntity(group));
  }

  private syncResonance(state: GameState): void {
    const r = state.resonance;
    this.resCeiling = vectorFactor(r, ['looking_up_ceiling', 'ceiling', 'look_up', 'gaze_up']);
    this.resFungal = vectorFactor(r, ['fungal_room', 'fungal', 'mushrooms', 'spores']);
    this.resRocks = vectorFactor(r, ['loose_rocks', 'rocks', 'pebbles']);
    this.resThreshold = vectorFactor(r, ['threshold_entrance', 'threshold', 'entrance']);
    this.resJumping = vectorFactor(r, [
      'jumping_repeatedly',
      'jumping',
      'jump',
      'bouncing',
      'kinetic',
    ]);
    this.resTorch = vectorFactor(r, ['torch_flame', 'torch', 'flame']);
    this.mycelialActive = r.mycelialSightUntil > state.time;
    if (this.resTollBowl) this.resTollBowl.visible = r.gatekeeper.mode === 'tolled';
    if (this.resBars) this.resBars.visible = r.gatekeeper.mode === 'locked';
    // Spore anchor: first fungal room, else the Core.
    if (this.resSporeGroup) {
      const fungal = state.rooms.find((room) => room.kind === 'fungal_cavern');
      if (fungal) {
        this.resSporeBaseY = floorYOffset(roomFloor(fungal), this.baseFloor);
        this.resSporeGroup.position.set(
          fungal.x * CELL_SIZE,
          this.resSporeBaseY,
          fungal.z * CELL_SIZE,
        );
      } else {
        this.resSporeBaseY = this.coreAnchor.y;
        this.resSporeGroup.position.set(this.coreAnchor.x, this.coreAnchor.y, this.coreAnchor.z);
      }
    }
    // Motes: count + colours from the top habits' bands.
    if (this.resMotes) {
      const top = r.topIds.length > 0 ? r.topIds : Object.keys(r.vectors);
      let strength = 0;
      for (const id of top.slice(0, 4)) strength += bandFactor(r.vectors[id]);
      this.resMoteCount = strength <= 0 ? 0 : Math.min(24, 5 + Math.round(strength * 7));
      const colorAttr = this.resMotes.geometry.getAttribute('color') as BufferAttribute;
      for (let i = 0; i < 24; i++) {
        const id = top.length > 0 ? top[i % top.length] : '';
        this.tmpColor.set(vectorColor(id));
        colorAttr.setXYZ(i, this.tmpColor.r, this.tmpColor.g, this.tmpColor.b);
      }
      colorAttr.needsUpdate = true;
      this.resMotes.geometry.setDrawRange(0, this.resMoteCount);
    } else {
      this.resMoteCount = 0;
    }
  }

  private updateResonance(dt: number, time: number): void {
    if (this.resCrackGroup) {
      this.resCrackGroup.position.set(this.coreAnchor.x, this.coreAnchor.y, this.coreAnchor.z);
    }
    if (this.resDust) {
      this.resDust.position.set(this.coreAnchor.x, this.coreAnchor.y, this.coreAnchor.z);
    }
    // Orbiting motes (positions rewritten in place; no allocation).
    if (this.resMotes && this.resMotePos && this.resMoteCount > 0) {
      for (let i = 0; i < this.resMoteCount; i++) {
        const a = time * (0.55 + (i % 5) * 0.09) + i * 2.399;
        const radius = 1.1 + (i % 4) * 0.24;
        this.resMotePos[i * 3] = Math.cos(a) * radius;
        this.resMotePos[i * 3 + 1] = Math.sin(time * 1.3 + i * 1.7) * 0.5;
        this.resMotePos[i * 3 + 2] = Math.sin(a) * radius;
      }
      (this.resMotes.geometry.getAttribute('position') as BufferAttribute).needsUpdate = true;
    }
    if (this.resCrackMat) {
      this.resCrackMat.opacity =
        this.resCeiling >= 0.2 ? this.resCeiling * (0.4 + 0.25 * Math.sin(time * 2.1)) : 0;
    }
    if (this.resSporeMat && this.resSporeGroup) {
      this.resSporeMat.opacity = this.resFungal * 0.85;
      this.resSporeGroup.rotation.y = time * 0.07;
      this.resSporeGroup.position.y = this.resSporeBaseY + Math.sin(time * 0.5) * 0.08;
    }
    for (const pebble of this.resPebbles) {
      const pull = this.resRocks * (0.16 + 0.14 * Math.sin(time * 3.1 + pebble.phase));
      const radius = pebble.radius - Math.max(0, pull);
      pebble.mesh.position.x = this.corePos.x + Math.cos(pebble.angle) * radius;
      pebble.mesh.position.z = this.corePos.z + Math.sin(pebble.angle) * radius;
      pebble.mesh.position.y =
        this.coreAnchor.y +
        0.06 +
        this.resRocks * Math.abs(Math.sin(time * 5 + pebble.phase)) * 0.05;
      pebble.mesh.rotation.y += dt * this.resRocks * 1.6;
    }
    if (this.resRuneMat) {
      const gateGlow = this.resBars?.visible || this.resTollBowl?.visible ? 0.45 : 0;
      this.resRuneMat.opacity = Math.max(
        this.resThreshold * (0.55 + 0.3 * Math.sin(time * 2.4)),
        gateGlow,
        this.emission * (0.42 + 0.14 * Math.sin(time * 2.1)),
      );
    }
    if (this.resDust && this.resDustPos && this.resDustMat) {
      const active = time < this.dustUntil || this.resJumping >= 0.74;
      this.resDustMat.opacity +=
        ((active ? 0.75 : 0) - this.resDustMat.opacity) * Math.min(1, dt * 3);
      if (this.resDustMat.opacity > 0.02) {
        for (let i = 0; i < this.resDustPos.length; i += 3) {
          this.resDustPos[i + 1] -= dt * (0.35 + (i % 7) * 0.05);
          if (this.resDustPos[i + 1] < 0.05) this.resDustPos[i + 1] = 4.4;
        }
        (this.resDust.geometry.getAttribute('position') as BufferAttribute).needsUpdate = true;
      }
    }
    // Mycelial footprints under living intruders, through walls.
    const state = this.latestState;
    let printIdx = 0;
    if (this.mycelialActive && state && this.resPrintMat) {
      this.resPrintMat.opacity = 0.4 + 0.25 * Math.sin(time * 3.4);
      for (const intruder of state.intruders) {
        if (!intruder.alive) continue;
        for (let foot = 0; foot < 2 && printIdx < this.resPrints.length; foot++) {
          const print = this.resPrints[printIdx++];
          const side = foot === 0 ? -0.1 : 0.1;
          print.visible = true;
          print.position.set(
            intruder.pos.x * CELL_SIZE + Math.cos(intruder.heading) * side,
            floorYOffset(creatureFloor(intruder), this.baseFloor) + 0.06,
            intruder.pos.z * CELL_SIZE -
              Math.sin(intruder.heading) * side +
              (foot === 0 ? 0.12 : -0.12),
          );
          print.rotation.y = intruder.heading;
        }
      }
    }
    for (; printIdx < this.resPrints.length; printIdx++) this.resPrints[printIdx].visible = false;
  }

  /* ---------------------------------------------------------------- */
  /* Mana emission visuals                                             */
  /* ---------------------------------------------------------------- */

  /**
   * Entrance light spill, built once at the fixed entrance arch (room
   * centre world (0,-8), arch mouth z ~ -9.8): a soft glow filling the
   * arch and a floor spill running back through the entrance room toward
   * the tunnel. Opacity is driven by emission in update(); a dim dungeon
   * leaks almost nothing, a radiant one advertises itself.
   */
  private buildEmissionVisuals(): void {
    const group = new Group();
    const owned = (m: MeshBasicMaterial): MeshBasicMaterial => {
      m.userData.owned = true;
      return m;
    };
    this.entranceGlowMat = owned(
      new MeshBasicMaterial({
        color: '#9fe8ff',
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: AdditiveBlending,
      }),
    );
    const archGlow = new Mesh(new PlaneGeometry(3.45, 4.35), this.entranceGlowMat);
    archGlow.position.set(0, 2.18, -14.67);
    group.add(archGlow);
    this.entranceSpillMat = owned(
      new MeshBasicMaterial({
        color: '#59d8ff',
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: AdditiveBlending,
      }),
    );
    const floorSpill = new Mesh(new PlaneGeometry(3.15, 6.9), this.entranceSpillMat);
    floorSpill.rotation.x = -Math.PI / 2;
    floorSpill.position.set(0, 0.06, -11.4);
    group.add(floorSpill);
    const tunnelSpill = new Mesh(new PlaneGeometry(2.25, 5.4), this.entranceSpillMat);
    tunnelSpill.rotation.x = -Math.PI / 2;
    tunnelSpill.position.set(0, 0.05, -5.85);
    group.add(tunnelSpill);
    this.staticEntities.push(this.world.createTransformEntity(group));
  }

  /* ---------------------------------------------------------------- */
  /* Particles                                                         */
  /* ---------------------------------------------------------------- */

  private buildParticles(): void {
    const count = 320;
    const positions = new Float32Array(count * 3);
    const rng = mulberry32(1337);
    for (let i = 0; i < count; i++) {
      positions[i * 3] = (rng() - 0.5) * 13.5;
      positions[i * 3 + 1] = 0.2 + rng() * 4.6;
      positions[i * 3 + 2] = 3.75 - rng() * 24;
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
    material.userData.owned = true;
    this.particleMat = material;
    this.particles = new Points(geometry, material);
    this.particles.frustumCulled = false;
    this.particleGroup = new Group();
    this.particleGroup.add(this.particles);
    this.staticEntities.push(this.world.createTransformEntity(this.particleGroup));
  }

  /* ---------------------------------------------------------------- */
  /* Room construction                                                 */
  /* ---------------------------------------------------------------- */
}
