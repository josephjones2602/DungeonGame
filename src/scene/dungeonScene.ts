/**
 * DungeonScene: the low-poly 3D dungeon, driven entirely by GameState.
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
 * Performance (Quest 2): instanced room shells, shared faceted geometry
 * and flat-shaded standard materials, fake glow sprites instead of extra
 * lights, no shadow maps, <= 6 point lights; update()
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
  type Object3D,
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
import { type ComfortSettings, DEFAULT_SETTINGS, normalizeSettings } from '../game/settings.js';
import { DISCOVERY_MANA_GATE } from '../game/story.js';
import type {
  DiscoveryKind,
  GameEngine,
  GameState,
  InventoryItem,
  Room,
  RoomKind,
} from '../game/types.js';
import { ambienceParams, DungeonAmbience, type StingerKind } from './ambience.js';
import { DungeonAudio } from './audio.js';
import {
  baseFloorOf,
  bossGateOf,
  cellKey,
  creatureFloor,
  type DroppedItemLike,
  droppedItemsOf,
  dungeonLevelOf,
  floorYOffset,
  isPermanentLock,
  lockLabelFor,
  loreCountOf,
  roomCells,
  roomContract,
  roomFloor,
} from './contract.js';
import {
  bossThemeColor,
  buildIntruderMesh,
  buildMonsterMesh,
  type CreatureParts,
  threatAppearance,
} from './creatures.js';
import { emissionFactor } from './keymap.js';
import { makeTextSprite, type TextSprite, truncateText } from './labels.js';
import {
  colorMaterial,
  disposeObject,
  getLowPolyMaterials,
  hashString,
  InstanceBatch,
  type LowPolyMaterialKey,
  makeGlowSprite,
  mulberry32,
  PALETTE,
  phaseFor,
  polyBox,
  polyCone,
  polyCrystal,
  polyPrism,
  polyRock,
  polySphere,
} from './lowpoly.js';
import { TUTORIAL_STATION_LABELS, TUTORIAL_STATIONS } from './manipulation.js';
import {
  attackerColor,
  type MarkerKind,
  markerKindForCreature,
  markerStyleFor,
  threatPips,
} from './overview.js';
import {
  CELL_SIZE,
  CORE_OFFSET,
  coreRoomOf,
  HIT_VOLUMES,
  INSPECTOR_SCALE,
  PEOPLE_SCALE,
  ROOM_SCALE,
} from './scale.js';

const AUTHORED_WALL_HEIGHT = 3; // authored metres; effective 4.5 after ROOM_SCALE (= scale AUTHORED_WALL_HEIGHT)
const MAX_POINT_LIGHTS = 5; // room lights; the Core light is the 6th
const MAX_ITEM_PROPS = 8;

/** Defensive view of the parallel engine contract fields. */
interface ContractState {
  coreRoomId?: string;
  manaSpentTotal?: number;
  dungeonDiscovered?: boolean;
  killCount?: number;
  guild?: {
    inspectorVisited?: boolean;
    inspectorPresent?: boolean;
    rulesKnown?: boolean;
    enforcementActive?: boolean;
    enforcementRepelled?: boolean;
    standing?: unknown;
  };
  story?: { chapter?: unknown; beatsFired?: unknown[] };
  tutorial?: { active?: boolean; completed?: boolean; stations?: Record<string, boolean> };
}
const contractOf = (state: GameState): ContractState => state as GameState & ContractState;

/* Total Behavioral Resonance: structural mirror of the engine contract
 * (src/game/resonance.ts) so the scene compiles in either landing order. */
interface ResonanceVectorLike {
  value: number;
  band: string;
}
interface ResonanceLike {
  vectors: Record<string, ResonanceVectorLike>;
  topIds: string[];
  unlockedVerbs: string[];
  gatekeeper: { mode: 'open' | 'tolled' | 'locked'; until: number };
  mycelialSightUntil: number;
}
function resonanceLike(state: GameState): ResonanceLike | null {
  const r = (state as GameState & { resonance?: ResonanceLike }).resonance;
  return r && typeof r === 'object' && r.vectors ? r : null;
}
/** Band -> 0..1 diegetic intensity (latent 0 … obsessed 1). */
function bandFactor(v: ResonanceVectorLike | undefined): number {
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
function vectorFactor(r: ResonanceLike | null, aliases: string[]): number {
  if (!r) return 0;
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

interface RoomVisual {
  entity: Entity;
  group: Group;
  signature: string;
  lightCount: number;
  /** Ceiling beams subgroup: clipped away in overview cutaway. */
  ceiling: Group | null;
  /** Excavating only: earth mound group, scaled down as digging progresses. */
  earthGroup: Group | null;
  earthLabel: TextSprite | null;
  /** Dedicated (unshared) material pulsed in update: locked/contested trim. */
  pulseMat: MeshBasicMaterial | null;
  pulseBase: number;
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
  private coreLight: PointLight | null = null;
  private coreRoomId: string | null = null;
  private coreGlowBaseScale = 0.85;
  /* Core assembly: follows state.coreRoomId with a migration animation. */
  private coreGroup: Group | null = null;
  private readonly coreAnchor = new Vector3(0, 0, 0); // room centre (animated)
  private readonly coreTarget = new Vector3(0, 0, 0); // room centre (state)
  private readonly coreFrom = new Vector3(0, 0, 0);
  private readonly corePos = new Vector3(CORE_OFFSET.x, CORE_OFFSET.y, CORE_OFFSET.z);
  private coreMigrationT = 1; // 1 = settled
  private coreTrail: Points | null = null;
  private coreTrailPos: Float32Array | null = null;
  private coreTrailMat: PointsMaterial | null = null;
  private entranceFlashUntil = -1;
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

    world.scene.background = new Color(PALETTE.fog);
    // Matches the scene document fog colour; density lowered for 6m cells
    // so the grander dungeon does not fog out at two rooms.
    world.scene.fog = new FogExp2(PALETTE.fog, 0.02);

    // Low-poly lighting: cool hemisphere fill against warm key light so
    // facets read; torches/Core add the warm/cool point-light accents.
    const ambient = new Group();
    ambient.add(new AmbientLight('#8a93c8', 0.42));
    ambient.add(new HemisphereLight('#7a86c8', '#3a2a1c', 0.95));
    const dir = new DirectionalLight('#ffe2b0', 1.25);
    dir.position.set(3, 8, 2);
    dir.castShadow = false;
    ambient.add(dir);
    this.staticEntities.push(world.createTransformEntity(ambient));

    this.settings = normalizeSettings(settings ?? DEFAULT_SETTINGS);
    this.buildParticles();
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

  /**
   * Show a fading toast label near the Core. InWorldControls routes action
   * results here via its onToast option; engine events toast on their own.
   */
  showToast(message: string): void {
    if (!this.toastLabel || !message) return;
    this.toastLabel.setText(truncateText(message, 240));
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
      const worldAny = this.world as unknown as {
        player: {
          position: Vector3;
          head?: {
            getWorldPosition(v: Vector3): Vector3;
            getWorldQuaternion(q: Quaternion): Quaternion;
          };
        };
        camera?: {
          getWorldPosition(v: Vector3): Vector3;
          getWorldQuaternion(q: Quaternion): Quaternion;
        };
      };
      const head = worldAny.player.head ?? worldAny.camera;
      const pos = this.world.player.position;
      const speed = this.lastPlayerPos && dt > 0 ? pos.distanceTo(this.lastPlayerPos) / dt : 0;
      if (!this.lastPlayerPos) this.lastPlayerPos = pos.clone();
      else this.lastPlayerPos.copy(pos);
      const target = this.settings.vignette ? (speed > 0.25 ? 0.72 : 0.18) : 0;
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

  /** Animated Core room centre (world). Controls anchor tablet/stat UI here. */
  get coreRoomAnchor(): { x: number; y: number; z: number } {
    return this.coreAnchor;
  }
  /**
   * Whole-dungeon overview cutaway: ceiling beams clipped, fog thinned,
   * through-wall beacons lit (attackers red/orange, defenders teal,
   * floor boss + Core gold, entrance cyan, drops violet). The camera
   * move itself lives in InWorldControls (M / VR B-Y / thumbstick).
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
    // Core status: always readable, renders through walls.
    this.statusLabel = makeTextSprite('MANA – · DP –', {
      lineHeight: 0.3,
      maxWorldWidth: 3.8,
      depthTest: false,
      borderColor: 'rgba(127, 231, 255, 0.65)',
    });
    this.statusLabel.sprite.position.set(0, 3.5, CORE_OFFSET.z);
    this.staticEntities.push(this.world.createTransformEntity(this.statusLabel.sprite));

    // Narrative speech: floats above the active intruder, else the Core.
    this.narrativeLabel = makeTextSprite('', {
      lineHeight: 0.27,
      maxWorldWidth: 4.4,
      wrapWidthPx: 760,
      depthTest: false,
      background: 'rgba(24, 14, 38, 0.82)',
      borderColor: 'rgba(255, 217, 77, 0.55)',
    });
    this.narrativeLabel.sprite.position.set(0, 4.7, CORE_OFFSET.z);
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
    const flashDamp = this.settings.reducedFlashing ? 0.25 : 1;

    // Core migration: arc from the old room to the new back room over
    // ~2.2s with a fading mote trail. The player never moves with it.
    if (this.coreMigrationT < 1) {
      this.coreMigrationT = Math.min(1, this.coreMigrationT + dt / 2.2);
      const t = this.coreMigrationT;
      const ease = t * t * (3 - 2 * t);
      this.coreAnchor.lerpVectors(this.coreFrom, this.coreTarget, ease);
      if (this.coreGroup) {
        this.coreGroup.position.copy(this.coreAnchor);
        this.coreGroup.position.y = this.coreAnchor.y + Math.sin(t * Math.PI) * 1.5;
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
            CORE_OFFSET.y +
            Math.sin(k * Math.PI) * 1.5 +
            Math.sin(i * 1.7) * 0.12;
          this.coreTrailPos[i * 3 + 2] =
            this.coreFrom.z + CORE_OFFSET.z + (this.coreTarget.z - this.coreFrom.z) * e;
        }
        (this.coreTrail.geometry.getAttribute('position') as BufferAttribute).needsUpdate = true;
        this.coreTrailMat.opacity = 0.85 * (1 - t * 0.55);
        this.coreTrail.visible = true;
      }
    } else if (this.coreTrail) {
      this.coreTrail.visible = false;
      if (this.coreGroup) this.coreGroup.position.copy(this.coreAnchor);
    }
    this.corePos.set(
      this.coreAnchor.x + CORE_OFFSET.x,
      (this.coreGroup?.position.y ?? 0) + CORE_OFFSET.y,
      this.coreAnchor.z + CORE_OFFSET.z,
    );
    // Status/toast labels ride with the Core room.
    if (this.statusLabel) {
      this.statusLabel.sprite.position.set(
        this.coreAnchor.x,
        this.coreAnchor.y + 3.5,
        this.coreAnchor.z + CORE_OFFSET.z,
      );
    }
    if (this.toastLabel) {
      this.toastLabel.sprite.position.set(
        this.coreAnchor.x,
        this.coreAnchor.y + 0.85,
        this.coreAnchor.z + 1.1,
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
      this.entranceSpillMat.opacity = glow * (0.34 + 0.06 * Math.sin(time * 1.7 + 1.3));
    }
    if (this.coreCrystal) {
      this.coreCrystal.rotation.y = time * 0.9;
      this.coreCrystal.rotation.x = Math.sin(time * 0.7) * 0.35;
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
    for (const c of this.creatures.values()) {
      const t = time + c.phase;
      const terrified = c.emotionalState === 'terrified';
      const shake = terrified ? Math.sin(time * 34 + c.phase) * 0.02 : 0;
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
      if (c.parts.legL) c.parts.legL.rotation.x = -Math.sin(t * 2.6) * 0.42;
      if (c.parts.legR) c.parts.legR.rotation.x = Math.sin(t * 2.6) * 0.42;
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
        const contract = contractOf(state);
        const discoveryLine = contract.dungeonDiscovered
          ? '⚠ DISCOVERED — they know where you are'
          : `Undiscovered · mana spent ${Math.floor(contract.manaSpentTotal ?? 0)}/${DISCOVERY_MANA_GATE}`;
        const guildLine = contract.guild?.inspectorPresent
          ? '\n⚖ GUILD INSPECTOR INSIDE'
          : contract.guild?.enforcementActive
            ? '\n⚔ GUILD ENFORCEMENT COMING'
            : '';
        const level = dungeonLevelOf(state);
        const gate = bossGateOf(state);
        const lore = loreCountOf(state);
        const levelLine =
          level !== undefined
            ? `\n⬆ DUNGEON LV ${level}` +
              (gate?.required
                ? ` · 👑 designate a boss room (B) for floor ${gate.nextFloor ?? ''}`
                : gate?.bossRoomId
                  ? ` · 👑 ${gate.bossName ?? 'boss'} guards the stair (N)`
                  : '') +
              (lore > 0 ? ` · ✉ lore ${lore}` : '')
            : '';
        this.statusLabel.setText(
          `MANA ${Math.floor(state.mana)} · DP ${Math.floor(state.dp)} · THREAT ${Math.round(state.threat)}\nCORE ${Math.ceil(state.coreHp)}/${state.coreMaxHp}${paused}${ending}\n${discoveryLine}${guildLine}${levelLine}`,
        );
      }
    }

    // Narrative speech follows the active intruder, else hovers at Core.
    if (this.narrativeLabel && this.narrativeLabel.opacity > 0) {
      const anchor = this.narrativeAnchorKey
        ? this.creatures.get(this.narrativeAnchorKey)
        : undefined;
      const tx = anchor ? anchor.group.position.x : this.corePos.x;
      const ty = anchor ? anchor.baseY + anchor.topY + 0.85 : this.coreAnchor.y + 4.7;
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
        // Collect first: label disposal removes sprites from their
        // parents, and mutating children mid-traverse corrupts the walk.
        const labelDisposers: Array<() => void> = [];
        entity.object3D.traverse((obj) => {
          const disposeLabel = obj.userData.disposeLabel as (() => void) | undefined;
          if (disposeLabel) labelDisposers.push(disposeLabel);
        });
        for (const disposeLabel of labelDisposers) disposeLabel();
      }
      entity.dispose({ disposeResources: false });
    }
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
    this.baseFloor = baseFloorOf(state.rooms);
    // Core follows state.coreRoomId (authoritative; kind fallback),
    // across floors: the anchor Y is the core room's floor plane.
    const coreRoom = coreRoomOf(state.rooms, contractOf(state).coreRoomId);
    if (coreRoom) {
      const tx = coreRoom.x * CELL_SIZE;
      const tz = coreRoom.z * CELL_SIZE;
      const ty = floorYOffset(roomFloor(coreRoom), this.baseFloor);
      if (!this.seenCoreRoom) {
        this.seenCoreRoom = true;
        this.coreRoomId = coreRoom.id;
        this.coreAnchor.set(tx, ty, tz);
        this.coreTarget.set(tx, ty, tz);
        this.coreFrom.set(tx, ty, tz);
        this.coreGroup?.position.set(tx, ty, tz);
      } else if (coreRoom.id !== this.coreRoomId) {
        this.coreRoomId = coreRoom.id;
        this.coreFrom.copy(this.coreAnchor);
        this.coreTarget.set(tx, ty, tz);
        this.coreMigrationT = 0;
        this.audio.playCue('rumble', { x: tx, y: ty + 1.5, z: tz });
        this.dustUntil = this.elapsed + 2.4;
        this.corePulseUntil = this.elapsed + 1.4;
        this.showToast('The dungeon rumbles — the Core withdraws to the very back…');
      }
    }
    if (cue && this.prevState) this.cueDiffs(this.prevState, state);
    else this.lastEvent = state.recentEvents[state.recentEvents.length - 1] ?? null;
    this.latestState = state;
    // Dungeon level feedback: flash + whisper when the level rises
    // (party threat rises with it; their gear shows it on arrival).
    const level = dungeonLevelOf(state);
    if (
      cue &&
      level !== undefined &&
      this.lastDungeonLevel !== undefined &&
      level > this.lastDungeonLevel
    ) {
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
    this.syncItems(state);
    this.syncDrops(state);
    if (this.overviewOn) this.syncMarkers(state);
    this.syncNarrativeLabel(state);
    this.syncResonance(state);
    this.emissionTarget = emissionFactor(state.manaEmission, state.mana);
    this.coreGlowBaseScale = 0.85 + Math.min(0.4, (state.coreLevel - 1) * 0.1);
    this.prevState = state;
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
      this.narrativeLabel.setText(`${entry.title}\n${truncateText(line, 170)}`);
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
      this.audio.playCue('build', {
        x: added.x * CELL_SIZE,
        y: floorYOffset(roomFloor(added), this.baseFloor) + 1,
        z: added.z * CELL_SIZE,
      });
    }
    if (next.monsters.length > prev.monsters.length) {
      const added = next.monsters[next.monsters.length - 1];
      this.audio.playCue('spawn', {
        x: added.pos.x * CELL_SIZE,
        y: 1,
        z: added.pos.z * CELL_SIZE,
      });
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
    const prevC = contractOf(prev);
    const nextC = contractOf(next);
    if (nextC.dungeonDiscovered && !prevC.dungeonDiscovered) {
      this.entranceFlashUntil = this.elapsed + 2.5;
      this.audio.playCue('horn', { x: 0, y: 3, z: -2 * CELL_SIZE });
      this.ambience.stinger('horn');
      this.showToast('A distant horn. Light spills from your entrance — you have been discovered.');
    }
    if (nextC.guild?.inspectorPresent && !prevC.guild?.inspectorPresent) {
      this.audio.playCue('horn', { x: 0, y: 3, z: -2 * CELL_SIZE });
      this.ambience.stinger('inspector');
      this.showToast('⚖ The Guild Inspector has come to lay out the rules.');
    }
    if (nextC.guild?.enforcementActive && !prevC.guild?.enforcementActive) {
      this.audio.playCue('horn', { x: 0, y: 3, z: -2 * CELL_SIZE });
      this.ambience.stinger('boss');
      this.showToast('⚔ Guild enforcement: an elite party comes to destroy the dungeon.');
    }
    if (
      nextC.story?.chapter !== undefined &&
      prevC.story?.chapter !== undefined &&
      nextC.story.chapter !== prevC.story.chapter
    ) {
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
        /emission|discover|inspector|guild|core_moved|story|tutorial|dungeon_level|level_up|floor|boss|stair|drop|plot/.test(
          event.type,
        ) &&
        event.message
      ) {
        priorityMessages.push(event.message);
      }
      const cueForType: Record<
        string,
        'build' | 'hit' | 'death' | 'combo' | 'resonance_band' | undefined
      > = {
        discovery: 'build', // excavation complete + delving discovery
        element_discovered: 'combo',
        emission: 'resonance_band', // soft hum as the glow changes
        room_locked: 'hit',
        arrival: 'death', // ominous descending cue at the entrance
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
      if (/arrival|party_arrived/.test(event.type)) this.ambience.stinger('horn');
      else if (/boss/.test(event.type)) this.ambience.stinger('boss');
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
          ? TUTORIAL_STATIONS.map((id) =>
              contractOf(state).tutorial?.stations?.[id] ? '1' : '0',
            ).join('')
          : '';
      const contract = roomContract(room);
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
      this.rooms.set(room.id, this.buildRoom(room, cellMasks, signature));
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
        bar.add(polyBox(colorMaterial('#14161c'), 0.64, 0.09, 0.04, 0, 0, 0));
        const fg = polyBox(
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
          const ring = polyBox(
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
          const disc = polyBox(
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
      const floorY = floorYOffset(creatureFloor(ext, state.rooms, this.baseFloor), this.baseFloor);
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
    const guild = contractOf(state).guild;
    for (const intruder of state.intruders) {
      if (!intruder.alive) continue;
      const ext = intruder as typeof intruder & {
        partyId?: string;
        isInspector?: boolean;
        isEnforcement?: boolean;
        isPartyLeader?: boolean;
        threatLevel?: number;
        partyStrength?: number;
        partyName?: string;
        floor?: number;
      };
      const inspector = ext.isInspector === true;
      const enforcement =
        !inspector &&
        (ext.isEnforcement === true ||
          (guild?.enforcementActive === true &&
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
      const floorY = floorYOffset(creatureFloor(ext, state.rooms, this.baseFloor), this.baseFloor);
      place(
        `i:${intruder.id}`,
        `${intruder.role}|${intruder.name}|${inspector ? 'inspector' : ''}|${enforcement ? 'enforcement' : ''}|t${threat.band}|${leader ? 'leader' : ''}`,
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
              ? `⚔ ${ext.partyName ?? intruder.name} ${threatPips(ext.threatLevel)} ${threat.label}`
              : undefined,
        },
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
        group.scale.setScalar(1.25);
        // Generous invisible hit volume: small props, big room, easy click.
        const hit = polyBox(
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
      const signature = `${drop.name}|${drop.plotTitle}|${drop.partyThreat}`;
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
      const beam = polyBox(beamMat, 0.16, style.beamHeight, 0.16, 0, style.beamHeight / 2, 0);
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
      const diamond = polyCrystal(
        diamondMat,
        style.size * 0.62,
        style.size * 1.7,
        0,
        style.beamHeight + 0.45,
        0,
      );
      diamond.renderOrder = 91;
      group.add(diamond);
      const ring = polyBox(beamMat, 1.25, 0.07, 1.25, 0, 0.06, 0, Math.PI / 4);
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
    // Collect first: label disposal removes sprites from their parents,
    // and mutating children mid-traverse makes Three walk an undefined
    // child (this crashed Continue-load when room signatures changed).
    const labelDisposers: Array<() => void> = [];
    const ownedMaterials: Material[] = [];
    group.traverse((obj) => {
      const disposeLabel = obj.userData.disposeLabel as (() => void) | undefined;
      if (disposeLabel) labelDisposers.push(disposeLabel);
      const mesh = obj as Mesh;
      const material = mesh.isMesh ? (mesh.material as Material) : null;
      if (material?.userData.owned) ownedMaterials.push(material);
    });
    for (const disposeLabel of labelDisposers) disposeLabel();
    for (const material of ownedMaterials) material.dispose();
    entity.dispose({ disposeResources: false });
  }

  /* ---------------------------------------------------------------- */
  /* Core assembly (migrates to state.coreRoomId)                      */
  /* ---------------------------------------------------------------- */

  /**
   * Pedestal + glow + crystal + light + rune ring, built once and moved
   * as one group whenever the engine relocates the Core to the back
   * room. Dimensions are at the new scale but the pedestal is kept low
   * (glow at 1.55m) so the small viewpoint looks slightly up at it.
   */
  private buildCoreAssembly(): void {
    const mats = getLowPolyMaterials();
    const group = new Group();
    const z = CORE_OFFSET.z;
    // Tiered faceted dais: rock plinth, tapered drum, rune collar.
    group.add(polyPrism(mats.rockDark, 1.45, 0.32, 0, 0.16, z));
    group.add(polyPrism(mats.rock, 1.05, 0.55, 0, 0.58, z));
    group.add(polyPrism(mats.runes, 0.72, 0.45, 0, 1.07, z));
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + 0.4;
      group.add(
        polyCrystal(
          mats.crystal,
          0.11,
          0.62,
          Math.cos(a) * 1.28,
          0.42,
          z + Math.sin(a) * 1.28,
          0.35,
          -a,
        ),
      );
    }
    const glowMat = new MeshBasicMaterial({
      color: '#7fe7ff',
      transparent: true,
      opacity: 0.5,
      depthWrite: false,
    });
    glowMat.userData.owned = true;
    const glowMesh = polySphere(glowMat, 0.42, 0, CORE_OFFSET.y, z);
    group.add(glowMesh);
    // The Core itself: a tall faceted crystal with an inner-bright heart,
    // orbiting shards, and a soft halo sprite (no extra light needed).
    const crystal = polyCrystal(mats.crystal, 0.3, 1.05, 0, CORE_OFFSET.y, z);
    group.add(crystal);
    const heart = polyCrystal(
      colorMaterial('#eaffff', { basic: true }),
      0.13,
      0.55,
      0,
      CORE_OFFSET.y,
      z,
    );
    group.add(heart);
    const halo = makeGlowSprite(PALETTE.manaCyan, 2.6, 0.5);
    halo.position.set(0, CORE_OFFSET.y, z);
    group.add(halo);
    const shardRing = new Group();
    shardRing.position.set(0, CORE_OFFSET.y, z);
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2;
      shardRing.add(
        polyCrystal(
          i % 2 ? mats.crystal : mats.runes,
          0.07,
          0.34,
          Math.cos(a) * 0.72,
          Math.sin(i * 2.3) * 0.22,
          Math.sin(a) * 0.72,
          0.5,
          -a,
        ),
      );
    }
    group.add(shardRing);
    this.spinners.push({ roomId: '__core__', obj: shardRing, speed: -0.55 });
    this.coreGlow = glowMesh;
    this.coreGlowMat = glowMat;
    this.coreCrystal = crystal;
    this.coreLight = new PointLight('#59d8ff', 16, 16, 1.7);
    this.coreLight.castShadow = false;
    this.coreLight.position.set(0, CORE_OFFSET.y, z);
    group.add(this.coreLight);
    const ring = new Group();
    ring.position.set(0, 0.08, z);
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      ring.add(
        polyBox(mats.runes, 0.45, 0.07, 0.27, Math.cos(a) * 1.65, 0, Math.sin(a) * 1.65, -a),
      );
    }
    group.add(ring);
    this.spinners.push({ roomId: '__core__', obj: ring, speed: 0.25 });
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
      const crack = polyBox(
        this.resCrackMat,
        (0.5 + rng() * 1.3) * ROOM_SCALE,
        0.04,
        0.07,
        (rng() - 0.5) * 4.8,
        AUTHORED_WALL_HEIGHT * ROOM_SCALE - 0.09,
        (rng() - 0.5) * 4.8 + CORE_OFFSET.z,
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
      const mesh = polyBox(pebbleMat, size, size * 0.8, size, 0, size * 0.4, 0, rng() * 3);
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
        polyBox(this.resRuneMat, 0.24, 0.45, 0.09, side, 0.68 + Math.floor(i / 2) * 0.93, -14.35),
      );
    }
    this.resTollBowl = new Group();
    this.resTollBowl.position.set(1.73, 0, -13.05);
    this.resTollBowl.scale.setScalar(ROOM_SCALE);
    this.resTollBowl.add(polyBox(colorMaterial('#5a4a3a'), 0.16, 0.55, 0.16, 0, 0.27, 0));
    const bowl = polyCone(colorMaterial('#8a6a2a'), 0.34, 0.24, 0, 0.66, 0);
    bowl.rotation.x = Math.PI;
    this.resTollBowl.add(bowl);
    for (let i = 0; i < 5; i++)
      this.resTollBowl.add(
        polySphere(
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
        polyBox(colorMaterial('#3d3a47'), 0.14, 4.05, 0.14, -1.5 + i * 0.75, 2.02, -14.55),
      );
    this.resBars.add(polyBox(colorMaterial('#3d3a47'), 3.45, 0.18, 0.15, 0, 3.3, -14.55));
    this.resBars.visible = false;
    group.add(this.resBars);

    // Falling dust (shockwave / jumping resonance).
    const dustCount = 90;
    this.resDustPos = new Float32Array(dustCount * 3);
    for (let i = 0; i < dustCount; i++) {
      this.resDustPos[i * 3] = (rng() - 0.5) * 6.8;
      this.resDustPos[i * 3 + 1] = rng() * 4.5;
      this.resDustPos[i * 3 + 2] = CORE_OFFSET.z + (rng() - 0.5) * 7.5;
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
      const print = polyBox(this.resPrintMat, 0.15, 0.03, 0.26, 0, 0.05, 0);
      print.renderOrder = 999;
      print.visible = false;
      group.add(print);
      this.resPrints.push(print);
    }

    this.staticEntities.push(this.world.createTransformEntity(group));
  }

  private syncResonance(state: GameState): void {
    const r = resonanceLike(state);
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
    this.mycelialActive = !!r && r.mycelialSightUntil > state.time;
    if (this.resTollBowl) this.resTollBowl.visible = r?.gatekeeper.mode === 'tolled';
    if (this.resBars) this.resBars.visible = r?.gatekeeper.mode === 'locked';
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
    if (this.resMotes && r) {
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
      this.resMotes?.geometry.setDrawRange(0, 0);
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
            floorYOffset(
              creatureFloor(
                intruder as typeof intruder & { floor?: number },
                state.rooms,
                this.baseFloor,
              ),
              this.baseFloor,
            ) + 0.06,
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

  private lightBudgetLeft(): number {
    let used = 0;
    for (const room of this.rooms.values()) used += room.lightCount;
    return MAX_POINT_LIGHTS - used;
  }

  /**
   * Build one room: union shell over its footprint cells on its floor.
   * Authored at 4m per cell / 3m walls, scaled 1.5x to 6m / 4.5m;
   * extra footprint cells offset by 4 authored metres each. Group Y is
   * the floor plane (deeper floors render below). Kind props dress the
   * anchor cell; boss/stair dressing spans the footprint.
   */
  private buildRoom(room: Room, cellMasks: Map<string, number>, signature: string): RoomVisual {
    const mats = getLowPolyMaterials();
    const cells = roomCells(room);
    const contract = roomContract(room);
    const group = new Group();
    group.position.set(
      room.x * CELL_SIZE,
      floorYOffset(roomFloor(room), this.baseFloor),
      room.z * CELL_SIZE,
    );
    group.scale.setScalar(ROOM_SCALE);
    const rng = mulberry32(
      (room.x * 73856093) ^
        (room.z * 19349663) ^
        (room.kind.length * 83492791) ^
        (roomFloor(room) * 2654435761),
    );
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
    const isEntrance = room.kind === 'entrance';

    for (const cell of cells) {
      const ox = (cell.x - room.x) * 4;
      const oz = (cell.z - room.z) * 4;
      const packed = cellMasks.get(cellKey(cell.x, cell.z)) ?? 0;
      const doorMask = packed & 15;
      const openMask = (packed >> 4) & 15;
      const isAnchor = cell.x === room.x && cell.z === room.z;

      // Floor: 4x4 flagstones per cell, top surface at y~0. Each stone
      // sits at a slightly different height/angle with seeded tint, so
      // the floor reads as laid low-poly slabs, not a checkerboard.
      for (let ix = 0; ix < 4; ix++) {
        for (let iz = 0; iz < 4; iz++) {
          const checker = (ix + iz + cell.x + cell.z) % 2 === 0;
          const lift = (rng() - 0.5) * 0.05;
          batch.add(
            checker ? floorMat : mats.rockDark,
            ox - 1.5 + ix + (rng() - 0.5) * 0.03,
            -0.25 + lift,
            oz - 1.5 + iz + (rng() - 0.5) * 0.03,
            0.97,
            0.5,
            0.97,
            (rng() - 0.5) * 0.05,
            { jitter: 0.075, tint: rng() < 0.08 ? '#9db98a' : undefined },
          );
        }
      }

      // Walls per cell edge: open (same room) = no wall, door (other
      // room) = 2-wide gap + lintel + posts, solid = full wall. The
      // entrance anchor always opens north through its arch.
      const sides: Array<{ dx: number; dz: number; bit: number }> = [
        { dx: 0, dz: -1, bit: 1 },
        { dx: 0, dz: 1, bit: 2 },
        { dx: -1, dz: 0, bit: 4 },
        { dx: 1, dz: 0, bit: 8 },
      ];
      for (const side of sides) {
        if ((openMask & side.bit) !== 0) continue;
        const isArchSide = isEntrance && isAnchor && side.dz === -1;
        const door = (doorMask & side.bit) !== 0 || isArchSide;
        for (let i = 0; i < 4; i++) {
          const along = -1.5 + i;
          const isDoorCell = door && (i === 1 || i === 2);
          for (let level = 0; level < AUTHORED_WALL_HEIGHT; level++) {
            if (isDoorCell && (level < 2 || isArchSide)) continue;
            const mat = rng() < 0.14 ? mats.rockDark : wallMat;
            const x = ox + (side.dx !== 0 ? side.dx * 1.82 : along);
            const z = oz + (side.dz !== 0 ? side.dz * 1.82 : along);
            // Rock slabs lean and protrude a touch, seeded per block, so
            // walls feel quarried rather than extruded.
            const protrude = (rng() - 0.5) * 0.07;
            batch.add(
              mat,
              x + side.dx * protrude,
              0.5 + level + (rng() - 0.5) * 0.03,
              z + side.dz * protrude,
              side.dx !== 0 ? 0.38 : 0.98,
              0.98,
              side.dz !== 0 ? 0.38 : 0.98,
              (rng() - 0.5) * 0.045,
              { jitter: 0.08 },
            );
            // Irregular rock outcrops shouldering the wall base.
            if (level === 0 && rng() < 0.3) {
              const rs = 0.32 + rng() * 0.4;
              batch.add(
                rng() < 0.5 ? mats.rock : mats.rockDark,
                x - side.dx * 0.34,
                rs * 0.3,
                z - side.dz * 0.34,
                rs,
                rs * 0.85,
                rs,
                rng() * Math.PI,
                { geometry: 'rock', jitter: 0.09 },
              );
            }
          }
        }
        if (door && !isArchSide) {
          // Arched doorway: tapered stone posts, voussoir arch stones
          // fanning over the gap, and a glowing keystone.
          for (const post of [-1.05, 1.05]) {
            const x = ox + (side.dx !== 0 ? side.dx * 1.82 : post);
            const z = oz + (side.dz !== 0 ? side.dz * 1.82 : post);
            batch.add(mats.rockDark, x, 1, z, 0.42, 2.05, 0.42, 0, { geometry: 'prism' });
            batch.add(mats.woodDark, x, 0.16, z, 0.5, 0.32, 0.5, 0, { geometry: 'prism' });
          }
          for (let k = 0; k < 5; k++) {
            const t = k / 4; // 0..1 across the arch
            const alongArch = -1.05 + t * 2.1;
            const archY = 2.05 + Math.sin(t * Math.PI) * 0.42;
            const x = ox + (side.dx !== 0 ? side.dx * 1.82 : alongArch);
            const z = oz + (side.dz !== 0 ? side.dz * 1.82 : alongArch);
            const tilt = (0.5 - t) * 0.85;
            batch.add(k === 2 ? mats.runes : mats.rock, x, archY, z, 0.46, 0.34, 0.44, 0, {
              rx: side.dz !== 0 ? tilt : 0,
              rz: side.dx !== 0 ? -tilt : 0,
              jitter: 0.06,
            });
          }
        }
      }
    }
    batch.buildInto(group);

    // Ceiling beams per cell (open top otherwise). Grouped so the
    // overview cutaway can clip them; entrance stays open to sky.
    let ceiling: Group | null = null;
    if (!isEntrance) {
      ceiling = new Group();
      const ceilBatch = new InstanceBatch();
      for (const cell of cells) {
        const ox = (cell.x - room.x) * 4;
        const oz = (cell.z - room.z) * 4;
        for (const bx of [-1.2, 0, 1.2]) {
          ceilBatch.add(
            mats.woodDark,
            ox + bx,
            AUTHORED_WALL_HEIGHT + 0.12,
            oz,
            0.26,
            0.26,
            3.9,
            0,
            {
              jitter: 0.05,
            },
          );
        }
        // Stalactites hanging between the beams (inverted cones).
        const spikes = 3 + Math.floor(rng() * 3);
        for (let i = 0; i < spikes; i++) {
          const len = 0.45 + rng() * 0.85;
          ceilBatch.add(
            rng() < 0.4 ? mats.rockDark : mats.rock,
            ox + (rng() - 0.5) * 3.2,
            AUTHORED_WALL_HEIGHT + 0.1 - len / 2,
            oz + (rng() - 0.5) * 3.2,
            0.3 + rng() * 0.22,
            len,
            0.3 + rng() * 0.22,
            rng() * Math.PI,
            { geometry: 'cone', rx: Math.PI, jitter: 0.08 },
          );
        }
      }
      ceilBatch.buildInto(ceiling);
      ceiling.visible = !this.overviewOn;
      group.add(ceiling);
    }

    let earthGroup: Group | null = null;
    let earthLabel: TextSprite | null = null;
    if (room.status === 'excavating') {
      ({ earthGroup, earthLabel } = this.addExcavation(room, group, rng));
    } else {
      this.addRoomProps(room, group, rng, wantLight);
      // Extra footprint cells get corner pillars + rubble so big rooms
      // do not read as one dressed cell with empty wings.
      for (const cell of cells) {
        if (cell.x === room.x && cell.z === room.z) continue;
        const ox = (cell.x - room.x) * 4;
        const oz = (cell.z - room.z) * 4;
        for (const [px, pz] of [
          [ox - 1.5, oz - 1.5],
          [ox + 1.5, oz + 1.5],
        ] as const) {
          group.add(
            polyPrism(mats.rockDark, 0.3, AUTHORED_WALL_HEIGHT, px, AUTHORED_WALL_HEIGHT / 2, pz),
          );
          group.add(polyPrism(mats.rock, 0.42, 0.3, px, 0.15, pz));
          group.add(polyPrism(mats.rock, 0.4, 0.26, px, AUTHORED_WALL_HEIGHT - 0.13, pz));
        }
        for (let i = 0; i < 4; i++) {
          const size = 0.16 + rng() * 0.34;
          group.add(
            polyRock(
              rng() < 0.5 ? mats.rock : mats.rockDark,
              size,
              ox + (rng() - 0.5) * 3,
              size * 0.5,
              oz + (rng() - 0.5) * 3,
            ),
          );
        }
      }
      if (room.discovery) this.addDiscovery(room, group, rng);
      if (room.traps > 0) this.addTraps(room, group);
      if (contract.isBossRoom) this.addBossDressing(room, group, wantLight);
      if (contract.stairToFloor !== undefined) {
        this.addStairDown(room, group, contract.stairToFloor);
      }
      if (room.kind === 'stairwell') this.addStairwellProps(room, group);
    }

    // Derived edit-lock / contested trim (pulsed in update). The label
    // never says sealed-forever except for entrance/tutorial.
    let pulseMat: MeshBasicMaterial | null = null;
    let pulseBase = 0.85;
    if (room.locked) {
      pulseMat = this.addSealedTrim(group, room);
      pulseBase = 0.8;
    }
    if (room.contested) {
      pulseMat = this.addPerimeterTrim(group, '#ff2233', 1.5, 0.95);
      pulseBase = 0.95;
    }

    const entity = this.world.createTransformEntity(group);
    return {
      entity,
      group,
      signature,
      lightCount,
      ceiling,
      earthGroup,
      earthLabel,
      pulseMat,
      pulseBase,
    };
  }

  /** Footprint bounds in authored metres, relative to the anchor cell. */
  private footprintBounds(room: Room): {
    minX: number;
    maxX: number;
    minZ: number;
    maxZ: number;
    cx: number;
    cz: number;
  } {
    const cells = roomCells(room);
    let minX = Infinity,
      maxX = -Infinity,
      minZ = Infinity,
      maxZ = -Infinity;
    for (const cell of cells) {
      const ox = (cell.x - room.x) * 4;
      const oz = (cell.z - room.z) * 4;
      minX = Math.min(minX, ox - 2);
      maxX = Math.max(maxX, ox + 2);
      minZ = Math.min(minZ, oz - 2);
      maxZ = Math.max(maxZ, oz + 2);
    }
    return {
      minX,
      maxX,
      minZ,
      maxZ,
      cx: (minX + maxX) / 2,
      cz: (minZ + maxZ) / 2,
    };
  }

  /**
   * Boss room dressing: imposing themed banners, braziers, pillars,
   * and a glowing ring sized to the footprint. Theme colour comes
   * from bossTheme (fire/frost/fungal/gold/blood/void/...).
   */
  private addBossDressing(room: Room, group: Group, wantLight: () => boolean): void {
    const mats = getLowPolyMaterials();
    const contract = roomContract(room);
    const theme = bossThemeColor(contract.bossTheme);
    const b = this.footprintBounds(room);
    // Glowing ring at the footprint centre.
    const ringSize = Math.max(2.2, Math.min(b.maxX - b.minX, b.maxZ - b.minZ) * 0.62);
    group.add(
      polyBox(
        colorMaterial(theme, { basic: true, transparent: true, opacity: 0.5 }),
        ringSize,
        0.05,
        ringSize,
        b.cx,
        0.04,
        b.cz,
        Math.PI / 4,
      ),
    );
    // Corner pillars with theme caps + banners on the north wall line.
    for (const [x, z] of [
      [b.minX + 0.45, b.minZ + 0.45],
      [b.maxX - 0.45, b.minZ + 0.45],
      [b.minX + 0.45, b.maxZ - 0.45],
      [b.maxX - 0.45, b.maxZ - 0.45],
    ] as const) {
      group.add(
        polyPrism(mats.rockDark, 0.34, AUTHORED_WALL_HEIGHT, x, AUTHORED_WALL_HEIGHT / 2, z),
      );
      group.add(polyPrism(mats.rock, 0.46, 0.3, x, 0.15, z));
      group.add(
        polyCrystal(
          colorMaterial(theme, { basic: true }),
          0.2,
          0.55,
          x,
          AUTHORED_WALL_HEIGHT - 0.05,
          z,
        ),
      );
    }
    const bannerCount = Math.max(2, Math.min(5, roomCells(room).length));
    for (let i = 0; i < bannerCount; i++) {
      const x = b.minX + ((i + 0.5) / bannerCount) * (b.maxX - b.minX);
      group.add(polyBox(colorMaterial(theme), 0.62, 1.7, 0.06, x, 1.95, b.minZ + 0.24));
      group.add(polyBox(mats.gold, 0.24, 0.24, 0.07, x, 2.25, b.minZ + 0.24, Math.PI / 4));
    }
    // Throne dais against the north wall: tiered steps, high-backed
    // throne with theme crystal, so the room reads imposing at a glance.
    const throneZ = b.minZ + 0.85;
    group.add(polyPrism(mats.rockDark, 1.05, 0.22, b.cx, 0.11, throneZ));
    group.add(polyPrism(mats.rock, 0.78, 0.22, b.cx, 0.33, throneZ));
    group.add(polyBox(mats.rockDark, 0.85, 0.5, 0.7, b.cx, 0.68, throneZ));
    const throneBack = polyBox(mats.rockDark, 0.95, 2.1, 0.24, b.cx, 1.75, throneZ - 0.32);
    throneBack.rotation.x = -0.08;
    group.add(throneBack);
    group.add(
      polyCrystal(colorMaterial(theme, { basic: true }), 0.24, 0.85, b.cx, 2.95, throneZ - 0.36),
    );
    for (const side of [-1, 1]) {
      group.add(polyPrism(mats.rock, 0.14, 0.85, b.cx + side * 0.58, 0.85, throneZ + 0.1));
      group.add(polySphere(mats.gold, 0.13, b.cx + side * 0.58, 1.34, throneZ + 0.1));
    }
    // Braziers flanking the centre (flames via the torch system).
    this.addTorch(room, group, b.cx - ringSize * 0.62, 0.55, b.cz, wantLight, theme);
    this.addTorch(room, group, b.cx + ringSize * 0.62, 0.55, b.cz, wantLight, theme);
    const gate = this.latestState ? bossGateOf(this.latestState) : null;
    const bossName = gate?.bossRoomId === room.id && gate.bossName ? gate.bossName : null;
    const label = makeTextSprite(
      bossName
        ? `👑 BOSS — ${bossName}`
        : `👑 BOSS ROOM${contract.bossTheme ? ` · ${contract.bossTheme}` : ''}`,
      {
        lineHeight: 0.2,
        maxWorldWidth: 2.6,
        color: '#ffe9a8',
        borderColor: 'rgba(255, 184, 77, 0.8)',
        depthTest: false,
      },
    );
    label.sprite.position.set(b.cx, 3.35, b.cz);
    group.add(label.sprite);
  }

  /** Stair visual: descending steps into a dark, glowing-edged pit. */
  private addStairDown(room: Room, group: Group, toFloor: number): void {
    const mats = getLowPolyMaterials();
    const b = this.footprintBounds(room);
    const sx = b.maxX - 1.15;
    const sz = b.maxZ - 1.15;
    // Pit mouth + steps sinking below the floor plane.
    group.add(polyBox(colorMaterial('#06040c', { basic: true }), 1.7, 0.08, 1.7, sx, 0.03, sz));
    for (let i = 0; i < 6; i++) {
      group.add(
        polyBox(
          i % 2 ? mats.rock : mats.rockDark,
          1.5 - i * 0.12,
          0.16,
          0.3,
          sx,
          -0.12 - i * 0.24,
          sz - 0.62 + i * 0.24,
        ),
      );
    }
    group.add(
      polyBox(
        colorMaterial('#ffb84d', { basic: true, transparent: true, opacity: 0.65 }),
        1.85,
        0.06,
        1.85,
        sx,
        0.06,
        sz,
        Math.PI / 4,
      ),
    );
    for (const dx of [-0.95, 0.95]) {
      group.add(polyBox(mats.woodDark, 0.16, 1.15, 0.16, sx + dx, 0.57, sz - 0.85));
      group.add(
        polyBox(
          colorMaterial('#ffc46b', { basic: true }),
          0.2,
          0.26,
          0.2,
          sx + dx,
          1.25,
          sz - 0.85,
        ),
      );
    }
    const label = makeTextSprite(`⬇ STAIR TO FLOOR ${toFloor}`, {
      lineHeight: 0.17,
      maxWorldWidth: 2.0,
      color: '#ffe9b8',
      borderColor: 'rgba(255, 184, 77, 0.7)',
      depthTest: false,
    });
    label.sprite.position.set(sx, 2.15, sz);
    group.add(label.sprite);
  }

  /** Stairwell landing dressing on the lower floor. */
  private addStairwellProps(_room: Room, group: Group): void {
    const mats = getLowPolyMaterials();
    // Steps rising toward the ceiling hole + lantern posts.
    for (let i = 0; i < 6; i++) {
      group.add(
        polyBox(
          i % 2 ? mats.rock : mats.rockDark,
          1.5 - i * 0.1,
          0.2,
          0.32,
          0,
          0.14 + i * 0.3,
          0.85 - i * 0.3,
        ),
      );
    }
    group.add(
      polyBox(
        colorMaterial('#7fe7ff', { basic: true, transparent: true, opacity: 0.35 }),
        1.8,
        0.06,
        1.8,
        0,
        AUTHORED_WALL_HEIGHT - 0.05,
        -0.6,
        Math.PI / 4,
      ),
    );
    const label = makeTextSprite('⬆ STAIRWELL', {
      lineHeight: 0.17,
      maxWorldWidth: 1.7,
      color: '#c8f4ff',
      borderColor: 'rgba(127, 231, 255, 0.65)',
      depthTest: false,
    });
    label.sprite.position.set(0, 2.6, 0);
    group.add(label.sprite);
  }

  /** Glowing floor-perimeter strips; returns the dedicated pulse material. */
  private addPerimeterTrim(
    group: Group,
    color: string,
    inset: number,
    opacity: number,
  ): MeshBasicMaterial {
    const mat = new MeshBasicMaterial({
      color,
      transparent: true,
      opacity,
      depthWrite: false,
    });
    mat.userData.owned = true;
    const len = inset * 2 + 0.14;
    group.add(polyBox(mat, len, 0.07, 0.14, 0, 0.045, -inset));
    group.add(polyBox(mat, len, 0.07, 0.14, 0, 0.045, inset));
    group.add(polyBox(mat, 0.14, 0.07, len, -inset, 0.045, 0));
    group.add(polyBox(mat, 0.14, 0.07, len, inset, 0.045, 0));
    return mat;
  }

  /**
   * Derived-lock trim: red glowing perimeter over the footprint bounds,
   * corner lock blocks, and a live label — "🔒 adventurers near" while
   * adventurers make the room uneditable (it clears when they leave or
   * go deeper), "🔒 sealed" only for entrance/tutorial. Rebuilt via
   * the room signature whenever room.locked flips.
   */
  private addSealedTrim(group: Group, room: Room): MeshBasicMaterial {
    const mats = getLowPolyMaterials();
    const b = this.footprintBounds(room);
    const permanent = isPermanentLock(room);
    const mat = new MeshBasicMaterial({
      color: '#ff4455',
      transparent: true,
      opacity: 0.8,
      depthWrite: false,
    });
    mat.userData.owned = true;
    const inset = 0.28;
    const w = b.maxX - b.minX - inset * 2;
    const d = b.maxZ - b.minZ - inset * 2;
    group.add(polyBox(mat, w, 0.07, 0.14, b.cx, 0.045, b.minZ + inset));
    group.add(polyBox(mat, w, 0.07, 0.14, b.cx, 0.045, b.maxZ - inset));
    group.add(polyBox(mat, 0.14, 0.07, d, b.minX + inset, 0.045, b.cz));
    group.add(polyBox(mat, 0.14, 0.07, d, b.maxX - inset, 0.045, b.cz));
    for (const [x, z] of [
      [b.minX + 0.45, b.minZ + 0.45],
      [b.maxX - 0.45, b.minZ + 0.45],
      [b.minX + 0.45, b.maxZ - 0.45],
      [b.maxX - 0.45, b.maxZ - 0.45],
    ] as const) {
      group.add(polyBox(mats.rockDark, 0.34, 0.72, 0.34, x, 0.36, z));
      group.add(polyBox(mats.iron, 0.4, 0.16, 0.4, x, 0.8, z));
      group.add(
        polyBox(
          colorMaterial('#ff4455', { basic: true }),
          0.16,
          0.22,
          0.1,
          x,
          0.52,
          z,
          Math.PI / 4,
        ),
      );
    }
    const label = makeTextSprite(lockLabelFor(room), {
      lineHeight: 0.17,
      maxWorldWidth: permanent ? 1.4 : 2.1,
      color: '#ffb3ba',
      borderColor: 'rgba(255, 68, 85, 0.65)',
      depthTest: false,
    });
    label.sprite.position.set(b.cx, 2.78, b.cz);
    group.add(label.sprite);
    return mat;
  }

  /** Player-placed traps: pressure plates + sprung spikes, count = traps. */
  private addTraps(room: Room, group: Group): void {
    const mats = getLowPolyMaterials();
    const spots: ReadonlyArray<readonly [number, number]> = [
      [0, 0],
      [-0.95, -0.7],
      [0.95, 0.7],
      [0.95, -0.7],
      [-0.95, 0.7],
      [0, -1.25],
    ];
    const count = Math.min(room.traps, spots.length);
    for (let i = 0; i < count; i++) {
      const [x, z] = spots[i];
      group.add(polyBox(mats.rockDark, 0.8, 0.09, 0.8, x, 0.05, z));
      group.add(
        polyBox(
          colorMaterial('#d93b4d', { basic: true }),
          0.28,
          0.11,
          0.28,
          x,
          0.06,
          z,
          Math.PI / 4,
        ),
      );
      for (const [dx, dz] of [
        [-0.24, -0.24],
        [0.24, -0.24],
        [-0.24, 0.24],
        [0.24, 0.24],
      ] as const) {
        group.add(polyCone(colorMaterial('#b9bec9'), 0.07, 0.34, x + dx, 0.17, z + dz));
      }
    }
    if (room.traps > 1) {
      const label = makeTextSprite(`⚠ ${room.traps} TRAPS`, {
        lineHeight: 0.14,
        maxWorldWidth: 1.2,
        color: '#ffd9a8',
        borderColor: 'rgba(217, 59, 77, 0.6)',
      });
      label.sprite.position.set(0, 2.45, 0);
      group.add(label.sprite);
    }
  }

  /**
   * Excavating room: an earth/rubble mound filling the cell (scaled down
   * in update as buildRemaining falls), scaffold timbers, progress label.
   */
  private addExcavation(
    room: Room,
    group: Group,
    rng: () => number,
  ): { earthGroup: Group; earthLabel: TextSprite } {
    const mats = getLowPolyMaterials();
    const earthGroup = new Group();
    earthGroup.add(polyBox(mats.dirt, 3.55, 2.4, 3.55, 0, 1.2, 0));
    earthGroup.add(polyBox(mats.rockDark, 3.2, 0.5, 3.2, 0, 2.55, 0));
    for (let i = 0; i < 16; i++) {
      const s = 0.18 + rng() * 0.34;
      earthGroup.add(
        polyBox(
          rng() < 0.5 ? mats.dirt : mats.rock,
          s,
          s * 0.75,
          s,
          (rng() - 0.5) * 3.1,
          2.75 + rng() * 0.25,
          (rng() - 0.5) * 3.1,
          rng() * Math.PI,
        ),
      );
    }
    const frac =
      room.buildTotal > 0 ? Math.min(1, Math.max(0, room.buildRemaining / room.buildTotal)) : 1;
    earthGroup.scale.y = 0.12 + 0.88 * frac;
    // Mound spans the whole footprint being excavated.
    const bounds = this.footprintBounds(room);
    earthGroup.scale.x = Math.max(1, (bounds.maxX - bounds.minX) / 4);
    earthGroup.scale.z = Math.max(1, (bounds.maxZ - bounds.minZ) / 4);
    earthGroup.position.set(bounds.cx, 0, bounds.cz);
    group.add(earthGroup);

    // Scaffold timbers around the dig face.
    for (const [x, z] of [
      [-1.6, -1.6],
      [1.6, -1.6],
      [-1.6, 1.6],
      [1.6, 1.6],
    ] as const) {
      group.add(polyBox(mats.woodDark, 0.2, 3.1, 0.2, x, 1.55, z));
    }
    group.add(polyBox(mats.woodDark, 3.5, 0.2, 0.2, 0, 3.05, -1.6));
    group.add(polyBox(mats.woodDark, 3.5, 0.2, 0.2, 0, 3.05, 1.6));
    group.add(polyBox(mats.wood, 1.4, 0.1, 0.5, -0.9, 1.9, 1.62));
    group.add(polyBox(mats.wood, 1.4, 0.1, 0.5, 0.9, 1.25, 1.62));
    // A pick + lantern-ish glow cube on the scaffold.
    group.add(polyBox(mats.wood, 0.08, 0.7, 0.08, 1.35, 2.2, 1.55, 0.5));
    group.add(
      polyBox(colorMaterial('#ffc46b', { basic: true }), 0.18, 0.24, 0.18, -1.6, 2.7, 1.45),
    );

    const earthLabel = makeTextSprite('⛏ EXCAVATING 0%', {
      lineHeight: 0.19,
      maxWorldWidth: 2.2,
      color: '#ffe9b8',
      borderColor: 'rgba(201, 162, 39, 0.65)',
    });
    const labelBounds = this.footprintBounds(room);
    earthLabel.sprite.position.set(labelBounds.cx, 3.55, labelBounds.cz);
    group.add(earthLabel.sprite);
    return { earthGroup, earthLabel };
  }

  /**
   * The dungeon mouth: gate arch on the -z side, stairs rising out to a
   * grassy daylight backdrop. Intruders spawn at the top (pos z=-2.8 grid)
   * and walk down through here. Local -z is out of the dungeon.
   */
  private addEntranceProps(
    room: Room,
    group: Group,
    rng: () => number,
    torch: (x: number, y: number, z: number, color?: string) => void,
    wantLight: () => boolean,
    countLight: () => void,
  ): void {
    const mats = getLowPolyMaterials();

    // Gate arch: tapered rock pillars + voussoir arch over the mouth.
    for (const x of [-1.12, 1.12]) {
      group.add(polyPrism(mats.rock, 0.34, 3.1, x, 1.55, -1.82));
      group.add(polyBox(mats.rockDark, 0.58, 0.3, 0.62, x, 0.15, -1.82));
      group.add(polyBox(mats.rockDark, 0.58, 0.28, 0.62, x, 3.0, -1.82));
      group.add(polyBox(mats.runes, 0.2, 0.5, 0.06, x, 2.2, -1.55));
    }
    for (let k = 0; k < 7; k++) {
      const t = k / 6;
      const stone = polyBox(
        k === 3 ? mats.runes : mats.rock,
        0.52,
        0.42,
        0.58,
        -1.35 + t * 2.7,
        3.05 + Math.sin(t * Math.PI) * 0.5,
        -1.82,
      );
      stone.rotation.z = (0.5 - t) * 0.9;
      group.add(stone);
    }
    group.add(polyBox(mats.rockDark, 0.5, 0.72, 0.6, 0, 3.62, -1.82));
    group.add(
      polyBox(colorMaterial('#7fe7ff', { basic: true }), 0.2, 0.2, 0.1, 0, 3.28, -1.5, Math.PI / 4),
    );
    // God-ray cone: daylight shaft slanting through the arch.
    const shaft = polyCone(
      colorMaterial('#fff3c4', { basic: true, transparent: true, opacity: 0.13 }),
      1.15,
      4.6,
      0,
      2.2,
      -3.1,
    );
    shaft.rotation.x = -0.62;
    shaft.renderOrder = 5;
    group.add(shaft);
    // Weathered warning sign beside the arch.
    group.add(polyBox(mats.woodDark, 0.1, 1.1, 0.1, 1.55, 0.55, -1.5));
    group.add(polyBox(mats.wood, 0.85, 0.42, 0.07, 1.55, 1.15, -1.5, -0.18));

    // Stairs rising out of the mouth (-z), 8 steps to daylight.
    const steps = 8;
    for (let i = 0; i < steps; i++) {
      const topY = 0.22 * (i + 1);
      const z = -2.2 - i * 0.42;
      group.add(polyBox(i % 2 ? mats.rock : mats.rockDark, 2.1, topY, 0.46, 0, topY / 2, z));
      // Dirt/grass retaining banks flanking the stair cut.
      for (const x of [-1.55, 1.55]) {
        group.add(polyBox(mats.dirt, 1.0, topY + 0.5, 0.46, x, (topY + 0.5) / 2, z));
        group.add(polyBox(mats.leaf, 1.05, 0.16, 0.5, x, topY + 0.58, z));
      }
    }
    const topY = 0.22 * steps; // 1.76 at the surface

    // Grassy surface outside the mouth.
    for (let ix = -3; ix <= 3; ix++) {
      for (let iz = 0; iz < 4; iz++) {
        const z = -5.9 - iz * 1.0;
        group.add(polyBox(mats.dirt, 1, 0.5, 1, ix, topY - 0.33, z));
        group.add(polyBox(mats.leaf, 1, 0.18, 1, ix, topY - 0.01, z));
      }
    }
    // Low-poly pines, bushes, flowers, rocks on the surface.
    const tree = (x: number, z: number, s: number): void => {
      group.add(polyPrism(mats.woodDark, 0.17 * s, 1.15 * s, x, topY + 0.57 * s, z));
      group.add(polyCone(mats.leaf, 0.78 * s, 1.25 * s, x, topY + 1.55 * s, z));
      group.add(polyCone(colorMaterial('#5d9c4a'), 0.56 * s, 1.0 * s, x, topY + 2.2 * s, z));
      group.add(polyCone(colorMaterial('#7fae5f'), 0.34 * s, 0.75 * s, x, topY + 2.8 * s, z));
    };
    tree(-2.6, -6.6, 1.15);
    tree(2.7, -7.3, 1.35);
    tree(-1.9, -8.4, 0.95);
    tree(2.1, -6.1, 0.8);
    for (const [x, z, s] of [
      [-3.4, -6.2, 0.5],
      [3.5, -6.8, 0.62],
      [-2.2, -9.2, 0.7],
      [2.9, -9.4, 0.55],
    ] as const) {
      group.add(polySphere(mats.leaf, s, x, topY + s * 0.62, z, 0.78));
      group.add(
        polySphere(colorMaterial('#5d9c4a'), s * 0.66, x + s * 0.7, topY + s * 0.5, z + 0.2, 0.8),
      );
    }
    for (let i = 0; i < 14; i++) {
      const x = (rng() - 0.5) * 6.4;
      const z = -5.7 - rng() * 3.4;
      if (Math.abs(x) < 1.3) continue; // keep the path clear
      const flower = ['#ff8fb3', '#ffd94d', '#ffffff', '#c44dff'][i % 4];
      group.add(polyCone(mats.leaf, 0.09, 0.3, x, topY + 0.15, z));
      group.add(polySphere(colorMaterial(flower, { basic: true }), 0.085, x, topY + 0.34, z, 0.8));
    }
    for (const [x, z, s] of [
      [-1.7, -5.6, 0.5],
      [1.8, -5.9, 0.65],
      [-3.1, -7.6, 0.8],
    ] as const) {
      group.add(polyRock(mats.rock, s * 0.62, x, topY + s * 0.34, z));
    }

    // Daylight backdrop: painted sky plane (fog-exempt so it stays bright).
    const sky = new Mesh(
      new PlaneGeometry(19, 9.5),
      new MeshBasicMaterial({ map: makeSkyTexture(), fog: false }),
    );
    sky.material.userData.owned = true;
    sky.position.set(0, 3.6, -10.6);
    group.add(sky);

    // Sunlight spill through the mouth + torches flanking the arch inside.
    if (wantLight()) {
      countLight();
      const sun = new PointLight('#fff0c8', 16, 13, 1.6);
      sun.position.set(0, 3.1, -3.4);
      sun.castShadow = false;
      group.add(sun);
    }
    torch(-1.5, 1.5, -1.45);
    torch(1.5, 1.5, -1.45);
    // Rubble + old bones of previous visitors.
    group.add(polyBox(mats.bone, 0.42, 0.12, 0.16, -1.25, 0.08, 0.9, 0.6));
    group.add(polyBox(mats.bone, 0.3, 0.26, 0.28, 1.3, 0.15, 1.15, -0.4));
    void room;

    const label = makeTextSprite('☀ ENTRANCE', {
      lineHeight: 0.24,
      maxWorldWidth: 2.2,
      color: '#fff3c8',
      borderColor: 'rgba(255, 217, 77, 0.7)',
    });
    label.sprite.position.set(0, 3.95, -1.7);
    group.add(label.sprite);
  }

  /**
   * Delving discovery dressing, revealed when excavation completes.
   * Placed at corners/edges so the room centre stays walkable/readable.
   */
  private addDiscovery(room: Room, group: Group, rng: () => number): void {
    const mats = getLowPolyMaterials();
    const discovery = room.discovery as DiscoveryKind;
    const rubble = (n: number): void => {
      for (let i = 0; i < n; i++) {
        const s = 0.14 + rng() * 0.3;
        group.add(
          polyRock(
            rng() < 0.5 ? mats.rock : mats.rockDark,
            s * 0.72,
            (rng() - 0.5) * 3.1,
            s * 0.42,
            (rng() - 0.5) * 3.1,
          ),
        );
      }
    };
    const banner = (x: number, z: number, color: string): void => {
      group.add(polyBox(colorMaterial(color), 0.55, 1.5, 0.06, x, 2, z));
      group.add(polyBox(mats.gold, 0.2, 0.2, 0.07, x, 2.25, z, Math.PI / 4));
    };

    switch (discovery) {
      case 'minerals': {
        const cluster = (x: number, z: number, color: string, s: number): void => {
          group.add(polyBox(mats.rockDark, 0.7 * s, 0.3 * s, 0.7 * s, x, 0.15 * s, z));
          for (const [dx, dz, h] of [
            [0, 0, 1.05],
            [0.24, 0.14, 0.7],
            [-0.22, 0.18, 0.55],
            [0.05, -0.26, 0.42],
          ] as const) {
            const shard = polyCone(
              colorMaterial(color, { basic: true, transparent: true, opacity: 0.92 }),
              0.15 * s,
              h * s,
              x + dx * s,
              (0.25 + h / 2) * s,
              z + dz * s,
            );
            shard.rotation.z = dx * 0.7;
            group.add(shard);
          }
          const sparkle = polySphere(
            colorMaterial('#ffffff', { basic: true }),
            0.05,
            x,
            1.35 * s,
            z,
          );
          group.add(sparkle);
          this.bubbles.push({
            roomId: room.id,
            mesh: sparkle,
            phase: phaseFor(`${room.id}:mineral:${x}`),
            baseScale: 0.1,
          });
        };
        cluster(-1.25, -1.25, '#7fe7ff', 1.15);
        cluster(1.3, -1.15, '#c44dff', 0.9);
        cluster(1.25, 1.3, '#ffd94d', 0.75);
        rubble(5);
        break;
      }
      case 'ancient_ruins': {
        const column = (x: number, z: number, h: number): void => {
          group.add(polyBox(mats.rock, 0.56, 0.24, 0.56, x, 0.12, z));
          group.add(polyBox(mats.mossy, 0.44, h, 0.44, x, 0.24 + h / 2, z));
          group.add(polyBox(mats.rock, 0.56, 0.2, 0.56, x, 0.34 + h, z));
        };
        column(-1.35, -1.35, 1.7);
        column(1.35, -1.35, 0.75);
        column(-1.35, 1.35, 0.4);
        // Fallen column drums.
        for (let i = 0; i < 3; i++) {
          group.add(polyBox(mats.mossy, 0.44, 0.42, 0.44, 0.7 + i * 0.5, 0.22, 1.35, rng() * 0.8));
        }
        // Rune tablet leaning on the east wall.
        const tablet = polyBox(mats.runes, 0.8, 1.25, 0.14, 1.5, 0.62, 0.3);
        tablet.rotation.z = -0.16;
        group.add(tablet);
        group.add(polyBox(mats.rockDark, 0.95, 0.18, 0.4, 1.45, 0.09, 0.3));
        rubble(8);
        break;
      }
      case 'rival_dungeon': {
        banner(-1.05, -1.58, '#8a1622');
        banner(1.05, -1.58, '#8a1622');
        // Rival core shard hovering over a cracked pedestal.
        group.add(polyBox(mats.rockDark, 0.85, 0.55, 0.85, 0, 0.28, -1.15));
        group.add(
          polyBox(
            colorMaterial('#ff2233', { basic: true, transparent: true, opacity: 0.5 }),
            1.05,
            0.05,
            1.05,
            0,
            0.58,
            -1.15,
            Math.PI / 4,
          ),
        );
        const shardGroup = new Group();
        shardGroup.position.set(0, 1.35, -1.15);
        const shard = new Mesh(
          new IcosahedronGeometry(0.3, 0),
          colorMaterial('#ff3348', { basic: true, transparent: true, opacity: 0.9 }),
        );
        shard.scale.y = 1.5;
        shardGroup.add(shard);
        group.add(shardGroup);
        this.spinners.push({ roomId: room.id, obj: shardGroup, speed: 1.1 });
        rubble(6);
        break;
      }
      case 'fungal_grotto': {
        const mushroom = (x: number, z: number, s: number): void => {
          group.add(polyBox(colorMaterial('#d8cfb8'), 0.16 * s, 0.5 * s, 0.16 * s, x, 0.25 * s, z));
          group.add(polyCone(mats.fungus, 0.42 * s, 0.4 * s, x, 0.68 * s, z));
          const glow = polySphere(
            mats.fungusGlow,
            0.09 * s,
            x + 0.18 * s,
            0.78 * s,
            z + 0.1 * s,
            0.6,
          );
          group.add(glow);
          this.bubbles.push({
            roomId: room.id,
            mesh: glow,
            phase: phaseFor(`${room.id}:grotto:${x}:${z}`),
            baseScale: 0.18 * s,
          });
        };
        mushroom(-1.35, -1.3, 1.35);
        mushroom(1.4, -1.2, 1.0);
        mushroom(-1.45, 1.1, 0.85);
        mushroom(1.3, 1.35, 1.2);
        mushroom(0.5, -1.55, 0.6);
        for (let i = 0; i < 12; i++) {
          group.add(
            polySphere(
              mats.fungusGlow,
              0.05 + rng() * 0.05,
              (rng() - 0.5) * 3.3,
              0.06,
              (rng() - 0.5) * 3.3,
              0.55,
            ),
          );
        }
        break;
      }
      case 'treasure_cache': {
        group.add(polyCone(mats.gold, 0.72, 0.62, -1.05, 0.31, -1.1));
        group.add(polySphere(mats.gold, 0.42, -0.55, 0.14, -0.75, 0.45));
        group.add(polyCone(mats.gold, 0.5, 0.45, 1.25, 0.23, 1.2));
        // The cache chest, lid ajar with light spilling out.
        group.add(polyBox(mats.woodDark, 0.85, 0.48, 0.58, 0.95, 0.24, -1.15, -0.3));
        const lid = polyBox(mats.wood, 0.89, 0.16, 0.62, 0.95, 0.6, -1.3, -0.3);
        lid.rotation.x = -0.5;
        group.add(lid);
        group.add(
          polyBox(
            colorMaterial('#ffe98a', { basic: true }),
            0.7,
            0.12,
            0.44,
            0.95,
            0.5,
            -1.12,
            -0.3,
          ),
        );
        const gemColors = ['#ff4d6d', '#4dd2ff', '#7dff8a'];
        gemColors.forEach((color, i) => {
          group.add(
            polySphere(colorMaterial(color, { basic: true }), 0.09, -1.3 + i * 0.4, 0.12, 1.4),
          );
        });
        break;
      }
      case 'hazard': {
        // Vent grate with green gas bubbles + warning stripes.
        group.add(polyBox(mats.iron, 1.15, 0.14, 1.15, -0.85, 0.07, -0.85));
        for (let i = 0; i < 4; i++) {
          group.add(
            polyBox(colorMaterial('#0d0e13'), 0.95, 0.16, 0.13, -0.85, 0.08, -1.22 + i * 0.25),
          );
        }
        for (let i = 0; i < 5; i++) {
          const bubble = polySphere(
            colorMaterial('#7dff57', { basic: true, transparent: true, opacity: 0.65 }),
            0.13,
            -0.85 + (rng() - 0.5) * 0.7,
            0.45 + i * 0.34,
            -0.85 + (rng() - 0.5) * 0.7,
          );
          group.add(bubble);
          this.bubbles.push({
            roomId: room.id,
            mesh: bubble,
            phase: i * 1.3,
            baseScale: 0.26,
          });
        }
        for (let i = 0; i < 5; i++) {
          group.add(
            polyBox(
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
        const label = makeTextSprite('☠ HAZARD', {
          lineHeight: 0.15,
          maxWorldWidth: 1.2,
          color: '#c8ffb0',
          borderColor: 'rgba(125, 255, 87, 0.6)',
        });
        label.sprite.position.set(-0.85, 2.35, -0.85);
        group.add(label.sprite);
        rubble(4);
        break;
      }
      case 'buried_relic': {
        group.add(polyBox(mats.rockDark, 0.9, 0.24, 0.9, 0, 0.12, -1.2));
        group.add(polyBox(mats.rock, 0.58, 0.72, 0.58, 0, 0.6, -1.2));
        group.add(
          polyBox(
            colorMaterial('#ffe98a', { basic: true, transparent: true, opacity: 0.45 }),
            0.95,
            0.05,
            0.95,
            0,
            0.99,
            -1.2,
            Math.PI / 4,
          ),
        );
        // The relic: a golden reliquary cross with a gem heart.
        const relic = new Group();
        relic.position.set(0, 1.45, -1.2);
        relic.add(polyBox(mats.gold, 0.16, 0.85, 0.16, 0, 0, 0));
        relic.add(polyBox(mats.gold, 0.55, 0.16, 0.16, 0, 0.16, 0));
        relic.add(polySphere(colorMaterial('#ff4d6d', { basic: true }), 0.13, 0, 0.16, 0.08));
        group.add(relic);
        this.spinners.push({ roomId: room.id, obj: relic, speed: 0.7 });
        rubble(6);
        break;
      }
      case 'empty': {
        rubble(11);
        break;
      }
    }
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
    const mats = getLowPolyMaterials();
    // Iron sconce cup on a tapered wooden haft; teardrop low-poly flames
    // (outer amber, inner pale core) plus a fake-glow halo sprite.
    group.add(polyPrism(mats.woodDark, 0.055, 0.42, x, y, z));
    group.add(polyPrism(mats.iron, 0.13, 0.14, x, y + 0.24, z));
    const flame = polyCone(
      colorMaterial('#ff8c2e', { basic: true, transparent: true, opacity: 0.92 }),
      0.13,
      0.42,
      x,
      y + 0.42,
      z,
    );
    group.add(flame);
    const inner = polyCone(
      colorMaterial(PALETTE.flameCore, { basic: true }),
      0.065,
      0.27,
      x,
      y + 0.4,
      z,
    );
    group.add(inner);
    const halo = makeGlowSprite(lightColor, 1.15, 0.42);
    halo.position.set(x, y + 0.45, z);
    group.add(halo);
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

  /**
   * Tutorial practice alcove (kind 'tutorial', engine-owned placement):
   * warm light, banners, and six labelled stations with check-off marks
   * from state.tutorial.stations. Station clicks are wired in
   * inWorldControls (proxies at these same authored spots, scaled).
   * Authored coordinates; the room group scales them 1.5x.
   */
  private addTutorialProps(
    room: Room,
    group: Group,
    torch: (x: number, y: number, z: number, color?: string) => void,
    wantLight: () => boolean,
    countLight: () => void,
  ): void {
    const mats = getLowPolyMaterials();
    const stations = this.latestState ? contractOf(this.latestState).tutorial?.stations : undefined;
    // Welcoming banners + carpet + warm light.
    for (const x of [-1.1, 1.1]) {
      group.add(polyBox(colorMaterial('#2e7d5b'), 0.6, 1.7, 0.06, x, 2.05, -1.58));
      group.add(polyBox(mats.gold, 0.22, 0.22, 0.07, x, 2.35, -1.58, Math.PI / 4));
    }
    for (let i = 0; i < 4; i++) {
      group.add(polyBox(colorMaterial('#2e7d5b'), 1.1, 0.05, 0.96, 0, 0.03, -1.5 + i));
    }
    if (wantLight()) {
      countLight();
      const light = new PointLight('#ffe0b8', 11, 12, 1.7);
      light.position.set(0, 2.4, 0);
      light.castShadow = false;
      group.add(light);
    }
    torch(-1.55, 1.5, -1.55, '#ffc46b');
    torch(1.55, 1.5, -1.55, '#ffc46b');
    const welcome = makeTextSprite('✦ TUTORIAL — practice here, leave anytime ✦', {
      lineHeight: 0.2,
      maxWorldWidth: 3.2,
      color: '#d8ffe9',
      borderColor: 'rgba(89, 255, 192, 0.7)',
    });
    welcome.sprite.position.set(0, 2.85, -1.2);
    group.add(welcome.sprite);

    const spots: ReadonlyArray<readonly [number, number]> = [
      [-1.2, -1.15],
      [0, -1.3],
      [1.2, -1.15],
      [-1.2, 1.15],
      [0, 1.3],
      [1.2, 1.15],
    ];
    const colors = ['#57d977', '#7fe7ff', '#d93b4d', '#ff7ad9', '#ffd94d', '#c44dff'];
    TUTORIAL_STATIONS.forEach((stationId, i) => {
      const [x, z] = spots[i];
      const done = stations?.[stationId] === true;
      group.add(polyBox(mats.rockDark, 0.62, 0.5, 0.62, x, 0.25, z));
      group.add(polyBox(mats.wood, 0.72, 0.12, 0.72, x, 0.56, z));
      const icon = polySphere(
        colorMaterial(colors[i], { basic: true, transparent: true, opacity: done ? 0.35 : 0.95 }),
        0.2,
        x,
        0.95,
        z,
      );
      group.add(icon);
      this.bubbles.push({
        roomId: room.id,
        mesh: icon,
        phase: i * 1.1,
        baseScale: 0.4,
      });
      if (done) {
        group.add(
          polyBox(
            colorMaterial('#59ffc0', { basic: true }),
            0.5,
            0.08,
            0.5,
            x,
            0.66,
            z,
            Math.PI / 4,
          ),
        );
      }
      const label = makeTextSprite(`${done ? '✓' : '○'} ${TUTORIAL_STATION_LABELS[stationId]}`, {
        lineHeight: 0.15,
        maxWorldWidth: 1.9,
        color: done ? '#a8ffc9' : '#f4ecd8',
        borderColor: done ? 'rgba(89,255,192,0.7)' : 'rgba(255,217,77,0.55)',
      });
      label.sprite.position.set(x, 1.55, z);
      group.add(label.sprite);
    });
    void room;
  }

  /** Kind-specific dressing. Returns extra point lights used. */
  private addRoomProps(
    room: Room,
    group: Group,
    rng: () => number,
    wantLight: () => boolean,
  ): number {
    const mats = getLowPolyMaterials();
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
          polyRock(
            rng() < 0.5 ? mats.rock : mats.rockDark,
            s * 0.72,
            (rng() - 0.5) * 3.1,
            s * 0.42,
            (rng() - 0.5) * 3.1,
          ),
        );
      }
    };
    const pillars = (matKey: LowPolyMaterialKey = 'rock'): void => {
      for (const [x, z] of [
        [-1.45, -1.45],
        [1.45, -1.45],
        [-1.45, 1.45],
        [1.45, 1.45],
      ] as const) {
        group.add(
          polyPrism(mats[matKey], 0.3, AUTHORED_WALL_HEIGHT, x, AUTHORED_WALL_HEIGHT / 2, z),
        );
        group.add(polyPrism(mats.rockDark, 0.44, 0.26, x, AUTHORED_WALL_HEIGHT - 0.13, z));
        group.add(polyPrism(mats.rockDark, 0.46, 0.3, x, 0.15, z));
      }
    };

    if (room.kind === 'tutorial') {
      this.addTutorialProps(room, group, torch, wantLight, () => lights++);
      return lights;
    }
    switch (room.kind) {
      case 'entrance': {
        this.addEntranceProps(room, group, rng, torch, wantLight, () => lights++);
        break;
      }
      case 'core_chamber': {
        // The Core assembly itself is separate (it migrates to the back
        // room); this dressing stays with the chamber kind.
        pillars('runes');
        torch(-1.55, 1.15, -1.55);
        torch(1.55, 1.15, -1.55);
        for (const x of [-1.1, 1.1]) {
          group.add(polyBox(colorMaterial('#5e2b6e'), 0.55, 1.5, 0.06, x, 2, -1.58));
          group.add(polyBox(mats.gold, 0.2, 0.2, 0.07, x, 2.25, -1.58, Math.PI / 4));
        }
        break;
      }
      case 'starter_tunnel':
      case 'corridor': {
        // Timber support frames + crates + rubble.
        for (const z of [-1.2, 0.6]) {
          group.add(polyBox(mats.woodDark, 0.22, 2.6, 0.22, -1.35, 1.3, z));
          group.add(polyBox(mats.woodDark, 0.22, 2.6, 0.22, 1.35, 1.3, z));
          group.add(polyBox(mats.woodDark, 3, 0.24, 0.24, 0, 2.65, z));
        }
        group.add(polyBox(mats.wood, 0.62, 0.62, 0.62, -1.25, 0.31, 1.2, 0.3));
        group.add(polyBox(mats.wood, 0.48, 0.48, 0.48, -1.2, 0.86, 1.25, -0.2));
        group.add(polyBox(mats.woodDark, 0.55, 0.55, 0.55, 1.3, 0.28, -1.3, 0.5));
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
          group.add(polyPrism(mats.mossy, 0.3, h, x, h / 2, z));
          group.add(polyRock(mats.mossy, 0.34, x + 0.45, 0.2, z + 0.3));
        }
        // Vines: hanging leaf boxes on two walls.
        for (let i = 0; i < 26; i++) {
          const onNorth = rng() < 0.5;
          const along = (rng() - 0.5) * 3.2;
          const len = 0.3 + rng() * 1.3;
          const vx = onNorth ? along : -1.58;
          const vz = onNorth ? -1.58 : along;
          const vine = polyCone(mats.leaf, 0.11, len, vx, AUTHORED_WALL_HEIGHT - len / 2, vz);
          vine.rotation.x = Math.PI;
          group.add(vine);
          group.add(polySphere(mats.leaf, 0.13, vx, AUTHORED_WALL_HEIGHT - len, vz, 0.8));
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
          group.add(polyBox(mats.woodDark, 1.1, 2.5, 0.34, x, 1.25, z, ry));
          // Rows of individual low-poly books, seeded colours/heights,
          // the odd one leaning or missing.
          const shelf = new Group();
          shelf.position.set(x, 0, z);
          shelf.rotation.y = ry;
          const bookPalette = [
            '#a63d40',
            '#3d6ea6',
            '#4d9c57',
            '#c9a227',
            '#7a4da6',
            '#c46a2b',
            '#3fa6a0',
          ];
          for (let row = 0; row < 4; row++) {
            const shelfY = 0.32 + row * 0.58;
            shelf.add(polyBox(mats.wood, 1.02, 0.06, 0.3, 0, shelfY, 0.04));
            let bx = -0.46;
            while (bx < 0.42) {
              const bw = 0.07 + rng() * 0.06;
              if (rng() > 0.12) {
                const bh = 0.34 + rng() * 0.16;
                const book = polyBox(
                  colorMaterial(bookPalette[Math.floor(rng() * bookPalette.length)]),
                  bw,
                  bh,
                  0.22,
                  bx + bw / 2,
                  shelfY + 0.03 + bh / 2,
                  0.05,
                );
                if (rng() < 0.14) book.rotation.z = 0.16;
                shelf.add(book);
              }
              bx += bw + 0.012;
            }
          }
          group.add(shelf);
        }
        // Reading table + stacked books + candle.
        group.add(polyBox(mats.wood, 1.3, 0.12, 0.8, 0, 0.78, 0.5));
        for (const [x, z] of [
          [-0.55, 0.2],
          [0.55, 0.2],
          [-0.55, 0.8],
          [0.55, 0.8],
        ] as const) {
          group.add(polyBox(mats.woodDark, 0.12, 0.78, 0.12, x, 0.39, z));
        }
        const bookColors = ['#a63d40', '#3d6ea6', '#4d9c57'];
        bookColors.forEach((color, i) => {
          group.add(
            polyBox(
              colorMaterial(color),
              0.4 - i * 0.05,
              0.09,
              0.3,
              -0.3,
              0.89 + i * 0.1,
              0.5,
              i * 0.25,
            ),
          );
        });
        torch(0.42, 0.86, 0.5, '#ffc46b');
        break;
      }
      case 'prison': {
        // Two barred cells along the west wall.
        for (const z of [-0.85, 0.85]) {
          for (let i = 0; i < 7; i++) {
            group.add(polyPrism(mats.iron, 0.035, 2.4, -0.85, 1.2, z - 0.72 + i * 0.24));
          }
          for (const zz of [z - 0.8, z + 0.8]) {
            for (let i = 0; i < 4; i++) {
              group.add(polyPrism(mats.iron, 0.035, 2.4, -1.58 + i * 0.24, 1.2, zz));
            }
          }
          group.add(polyBox(mats.iron, 0.07, 0.09, 1.6, -0.85, 2.32, z));
          group.add(polyBox(mats.iron, 0.07, 0.09, 1.6, -0.85, 0.5, z));
          group.add(polyBox(mats.dirt, 0.8, 0.1, 1.4, -1.25, 0.05, z)); // straw-ish floor
          group.add(polyBox(mats.bone, 0.3, 0.12, 0.16, -1.35, 0.14, z + 0.4, 0.6)); // old bones
        }
        // Chains from the ceiling.
        for (const [x, z] of [
          [0.8, -1.2],
          [1.2, 0.9],
        ] as const) {
          for (let i = 0; i < 5; i++) {
            group.add(
              polyBox(colorMaterial('#33383f'), 0.09, 0.16, 0.09, x, 2.85 - i * 0.18, z, i * 0.6),
            );
          }
        }
        torch(1.55, 1.6, -0.4);
        rubble(4);
        break;
      }
      case 'fungal_cavern': {
        const mushroom = (x: number, z: number, s: number): void => {
          group.add(polyPrism(colorMaterial('#d8cfb8'), 0.11 * s, 0.52 * s, x, 0.26 * s, z));
          const cap = polySphere(mats.fungus, 0.44 * s, x, 0.6 * s, z, 0.52);
          group.add(cap);
          for (let i = 0; i < 4; i++) {
            const a = rng() * Math.PI * 2;
            group.add(
              polySphere(
                mats.fungusGlow,
                0.055 * s,
                x + Math.cos(a) * 0.26 * s,
                0.78 * s,
                z + Math.sin(a) * 0.26 * s,
                0.5,
              ),
            );
          }
          const glow = polySphere(
            mats.fungusGlow,
            0.09 * s,
            x + 0.18 * s,
            0.78 * s,
            z + 0.1 * s,
            0.6,
          );
          group.add(glow);
          this.bubbles.push({
            roomId: room.id,
            mesh: glow,
            phase: phaseFor(`${room.id}:${x}:${z}`),
            baseScale: 0.18 * s,
          });
        };
        mushroom(-1.3, -1.25, 1.5);
        mushroom(1.35, -1.1, 1.15);
        mushroom(-1.45, 0.9, 0.9);
        mushroom(1.2, 1.3, 1.3);
        mushroom(0.4, -1.5, 0.7);
        mushroom(-0.7, 1.5, 0.65);
        for (let i = 0; i < 14; i++) {
          group.add(
            polySphere(
              mats.fungusGlow,
              0.05 + rng() * 0.05,
              (rng() - 0.5) * 3.3,
              0.06,
              (rng() - 0.5) * 3.3,
              0.55,
            ),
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
        pillars('torchRock');
        // Red carpet down the middle.
        for (let i = 0; i < 4; i++) {
          group.add(polyBox(colorMaterial('#7a2436'), 1.1, 0.05, 0.96, 0, 0.03, -1.5 + i));
          group.add(polyBox(mats.gold, 1.16, 0.03, 0.08, 0, 0.02, -1.02 + i));
        }
        torch(-1.58, 1.7, -0.8);
        torch(1.58, 1.7, -0.8);
        torch(-1.58, 1.7, 0.8);
        torch(1.58, 1.7, 0.8);
        for (const x of [-0.9, 0.9]) {
          group.add(polyBox(colorMaterial('#7a2436'), 0.6, 1.6, 0.06, x, 1.95, -1.58));
        }
        break;
      }
      case 'treasure_vault': {
        const pile = (x: number, z: number, s: number): void => {
          group.add(polyCone(mats.gold, 0.55 * s, 0.5 * s, x, 0.25 * s, z));
          group.add(polySphere(mats.gold, 0.34 * s, x + 0.3 * s, 0.1, z + 0.2 * s, 0.45));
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
          group.add(polyBox(mats.woodDark, 0.72, 0.42, 0.5, x, 0.21, z, ry));
          group.add(polyBox(mats.gold, 0.76, 0.12, 0.54, x, 0.48, z, ry));
        }
        const gemColors = ['#ff4d6d', '#4dd2ff', '#7dff8a', '#c44dff'];
        gemColors.forEach((color, i) => {
          group.add(
            polyCrystal(
              colorMaterial(color, { basic: true }),
              0.09,
              0.34,
              -0.9 + i * 0.55,
              0.18,
              1.45 - (i % 2) * 0.3,
              (i % 2 ? 1 : -1) * 0.3,
            ),
          );
        });
        for (let i = 0; i < 16; i++) {
          const coin = polyPrism(
            mats.gold,
            0.07,
            0.025,
            (rng() - 0.5) * 2.8,
            0.04,
            (rng() - 0.5) * 2.8,
          );
          coin.rotation.set(rng() * 0.5, rng() * 3, rng() * 0.5);
          group.add(coin);
        }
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
          group.add(polyBox(mats.rockDark, 0.85, 0.09, 0.85, x, 0.05, z));
          group.add(
            polyBox(
              colorMaterial('#d93b4d', { basic: true }),
              0.3,
              0.11,
              0.3,
              x,
              0.06,
              z,
              Math.PI / 4,
            ),
          );
        }
        // Spike strips (some sprung).
        for (let row = 0; row < 2; row++) {
          for (let i = 0; i < 6; i++) {
            const sprung = rng() < 0.55;
            const spike = polyCone(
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
          group.add(polyBox(colorMaterial('#0d0e13'), 0.16, 0.16, 0.06, -1.2 + i * 0.6, 1.5, -1.6));
          group.add(
            polyBox(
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
            polyRock(
              i % 2 ? mats.dirt : mats.woodDark,
              0.3,
              Math.cos(a) * 0.95,
              0.2,
              Math.sin(a) * 0.95,
            ),
          );
        }
        for (const [x, z, s] of [
          [-0.3, -0.2, 0.3],
          [0.28, 0.12, 0.36],
          [0, 0.42, 0.26],
          [-0.05, -0.45, 0.24],
        ] as const) {
          group.add(polySphere(mats.bone, s, x, s * 0.8, z, 1.25));
          group.add(polySphere(mats.fungusGlow, s * 0.35, x + s * 0.4, s * 1.5, z, 0.6));
        }
        group.add(polyBox(mats.bone, 0.5, 0.1, 0.14, -1.3, 0.08, 1.2, 0.7));
        group.add(polyBox(mats.bone, 0.4, 0.1, 0.14, 1.35, 0.08, -1.1, -0.4));
        rubble(5);
        break;
      }
      case 'locked_gate': {
        // Heavy barred gate across the north side + padlock.
        for (let i = 0; i < 11; i++) {
          group.add(polyPrism(mats.iron, 0.045, 2.6, -1.1 + i * 0.22, 1.3, -1.55));
        }
        group.add(polyBox(mats.iron, 2.3, 0.12, 0.1, 0, 2.45, -1.55));
        group.add(polyBox(mats.iron, 2.3, 0.12, 0.1, 0, 0.45, -1.55));
        group.add(polyBox(mats.woodDark, 2.5, 0.3, 0.2, 0, 2.72, -1.55));
        group.add(polyBox(mats.woodDark, 0.3, 2.9, 0.24, -1.3, 1.45, -1.55));
        group.add(polyBox(mats.woodDark, 0.3, 2.9, 0.24, 1.3, 1.45, -1.55));
        group.add(polyBox(mats.gold, 0.34, 0.42, 0.18, 0, 1.25, -1.42));
        group.add(polyBox(colorMaterial('#24222e'), 0.12, 0.18, 0.2, 0, 1.28, -1.42));
        for (const x of [-0.8, 0.8]) {
          group.add(polyBox(mats.runes, 0.4, 0.4, 0.06, x, 2.1, -1.46));
        }
        torch(-1.58, 1.7, 0.6);
        torch(1.58, 1.7, 0.6);
        rubble(4);
        break;
      }
      case 'alchemy_lab': {
        // Workbench with bubbling flasks.
        group.add(polyBox(mats.wood, 2.2, 0.12, 0.85, 0, 0.85, -1.15));
        for (const x of [-1, 1]) group.add(polyBox(mats.woodDark, 0.14, 0.85, 0.7, x, 0.42, -1.15));
        const flaskColors = ['#59ffc0', '#c44dff', '#4dd2ff', '#ffb84d'];
        flaskColors.forEach((color, i) => {
          const x = -0.8 + i * 0.52;
          const flask = polySphere(
            colorMaterial(color, {
              transparent: true,
              opacity: 0.75,
              emissive: color,
              emissiveIntensity: 0.55,
            }),
            0.17,
            x,
            1.08,
            -1.15,
            1.1,
          );
          group.add(flask);
          group.add(
            polyBox(
              colorMaterial('#cfd8e3', { transparent: true, opacity: 0.6 }),
              0.09,
              0.22,
              0.09,
              x,
              1.32,
              -1.15,
            ),
          );
          const bubble = polySphere(colorMaterial(color, { basic: true }), 0.06, x, 1.5, -1.15);
          group.add(bubble);
          this.bubbles.push({ roomId: room.id, mesh: bubble, phase: i * 1.7, baseScale: 0.12 });
        });
        // Cauldron.
        const cauldron = polySphere(colorMaterial('#24222e'), 0.48, 1.15, 0.42, 0.9, 0.85);
        group.add(cauldron);
        const brew = polySphere(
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
        group.add(polyBox(mats.woodDark, 1.6, 0.1, 0.32, -1.5, 1.7, 0.3, Math.PI / 2));
        for (let i = 0; i < 5; i++) {
          group.add(
            polyBox(
              colorMaterial(flaskColors[i % flaskColors.length], {
                transparent: true,
                opacity: 0.8,
              }),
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
        // Floor rune ring (flat trim only — no floating rune blocks).
        const ring = new Group();
        ring.position.set(0, 0.05, 0);
        for (let i = 0; i < 16; i++) {
          const a = (i / 16) * Math.PI * 2;
          ring.add(
            polyBox(mats.runes, 0.36, 0.06, 0.22, Math.cos(a) * 1.25, 0, Math.sin(a) * 1.25, -a),
          );
        }
        group.add(ring);
        this.spinners.push({ roomId: room.id, obj: ring, speed: -0.18 });
        // Obelisks.
        for (const [x, z] of [
          [-1.35, 0],
          [1.35, 0],
        ] as const) {
          group.add(polyBox(mats.rockDark, 0.4, 1.5, 0.4, x, 0.75, z));
          const tip = polyCone(mats.runes, 0.3, 0.5, x, 1.75, z);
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

let skyTexture: CanvasTexture | null = null;

/** Painted daylight backdrop for the entrance mouth (cached singleton). */
function makeSkyTexture(): CanvasTexture {
  if (skyTexture) return skyTexture;
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2d canvas context unavailable for sky backdrop');
  const gradient = ctx.createLinearGradient(0, 0, 0, 256);
  gradient.addColorStop(0, '#3d7ac8');
  gradient.addColorStop(0.45, '#7db8e8');
  gradient.addColorStop(0.78, '#cfe8f5');
  gradient.addColorStop(1, '#fdf3d0');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 512, 256);
  // Sun with a soft halo, upper right.
  const sun = ctx.createRadialGradient(392, 62, 6, 392, 62, 90);
  sun.addColorStop(0, 'rgba(255, 252, 220, 1)');
  sun.addColorStop(0.25, 'rgba(255, 240, 180, 0.85)');
  sun.addColorStop(1, 'rgba(255, 240, 180, 0)');
  ctx.fillStyle = sun;
  ctx.fillRect(280, 0, 232, 190);
  ctx.fillStyle = '#fffbe8';
  ctx.beginPath();
  ctx.arc(392, 62, 24, 0, Math.PI * 2);
  ctx.fill();
  // Faceted low-poly clouds: overlapping angular puffs.
  const cloud = (x: number, y: number, s: number): void => {
    const puff = (cx: number, cy: number, r: number, fill: string): void => {
      ctx.fillStyle = fill;
      ctx.beginPath();
      for (let k = 0; k < 7; k++) {
        const a = (k / 7) * Math.PI * 2;
        const rr = r * (k % 2 === 0 ? 1 : 0.78);
        const px = cx + Math.cos(a) * rr * 1.5;
        const py = cy + Math.sin(a) * rr * 0.55;
        if (k === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fill();
    };
    puff(x + 36 * s, y + 8 * s, 20 * s, 'rgba(226, 238, 250, 0.95)');
    puff(x + 22 * s, y, 16 * s, 'rgba(255, 255, 255, 0.97)');
    puff(x + 52 * s, y + 2 * s, 14 * s, 'rgba(255, 255, 255, 0.97)');
  };
  cloud(48, 52, 1);
  cloud(196, 96, 0.75);
  cloud(330, 140, 0.6);
  cloud(96, 150, 0.55);
  // Faceted low-poly hills: angular ridges in layered greens.
  const ridge = (pts: Array<[number, number]>, fill: string): void => {
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.moveTo(0, 256);
    for (const [x, y] of pts) ctx.lineTo(x, y);
    ctx.lineTo(512, 256);
    ctx.closePath();
    ctx.fill();
  };
  ridge(
    [
      [0, 228],
      [70, 204],
      [150, 224],
      [230, 198],
      [320, 226],
      [410, 206],
      [512, 222],
    ],
    '#6fae57',
  );
  ridge(
    [
      [0, 244],
      [90, 224],
      [180, 240],
      [270, 220],
      [370, 242],
      [450, 228],
      [512, 238],
    ],
    '#4a843c',
  );
  ridge(
    [
      [0, 256],
      [120, 240],
      [260, 252],
      [390, 238],
      [512, 250],
    ],
    '#38652e',
  );
  skyTexture = new CanvasTexture(canvas);
  skyTexture.colorSpace = SRGBColorSpace;
  return skyTexture;
}

function floorMaterialFor(kind: RoomKind, mats: Record<LowPolyMaterialKey, Material>) {
  switch (kind) {
    case 'entrance':
    case 'starter_tunnel':
    case 'spawner_den':
      return mats.dirt;
    case 'mossy_ruins':
      return mats.mossy;
    case 'fungal_cavern':
      return mats.fungus;
    case 'torchlit_hall':
    case 'treasure_vault':
      return mats.torchRock;
    case 'runic_chamber':
    case 'core_chamber':
      return mats.rockDark;
    case 'tutorial':
      return mats.leaf;
    default:
      return mats.floor;
  }
}

function wallMaterialFor(kind: RoomKind, mats: Record<LowPolyMaterialKey, Material>) {
  switch (kind) {
    case 'mossy_ruins':
      return mats.mossy;
    case 'fungal_cavern':
      return mats.fungus;
    case 'torchlit_hall':
    case 'treasure_vault':
      return mats.torchRock;
    case 'starter_tunnel':
    case 'corridor':
    case 'spawner_den':
      return mats.rockDark;
    case 'runic_chamber':
      return mats.runes;
    case 'tutorial':
      return mats.mossy;
    default:
      return mats.rock;
  }
}

/* ------------------------------------------------------------------ */
/* Plot drop props                                                     */
/* ------------------------------------------------------------------ */

/** Glowing letter with wax seal + floating plot badge. */
function buildDropProp(drop: DroppedItemLike): Group {
  const g = new Group();
  const parchment = colorMaterial('#f0e6cc', {
    emissive: '#8a6a2b',
    emissiveIntensity: 0.55,
  });
  const letter = polyBox(parchment, 0.62, 0.08, 0.46, 0, 0, 0, 0.35);
  letter.rotation.z = 0.18;
  g.add(letter);
  // Rolled scroll edge + wax-seal badge crystal + violet halo.
  const scroll = polyPrism(parchment, 0.09, 0.58, -0.3, 0.03, 0.1);
  scroll.rotation.z = Math.PI / 2;
  scroll.rotation.y = 0.35;
  g.add(scroll);
  g.add(polyCrystal(colorMaterial('#c44dff', { basic: true }), 0.11, 0.3, 0, 0.16, 0));
  const halo = makeGlowSprite('#c44dff', 1.5, 0.5);
  halo.position.set(0, 0.1, 0);
  g.add(halo);
  g.add(polyBox(colorMaterial('#7a2b3a'), 0.5, 0.05, 0.08, 0, 0.05, 0.12, 0.35));
  const ring = polyBox(
    colorMaterial('#c44dff', { basic: true, transparent: true, opacity: 0.55 }),
    0.95,
    0.04,
    0.95,
    0,
    -0.5,
    0,
    Math.PI / 4,
  );
  g.add(ring);
  const title = drop.plotTitle || drop.name;
  const label = makeTextSprite(`✉ ${truncateText(title, 34)}`, {
    lineHeight: 0.16,
    maxWorldWidth: 2.2,
    color: '#f3d8ff',
    borderColor: 'rgba(196, 77, 255, 0.75)',
    depthTest: false,
  });
  label.sprite.position.set(0, 0.62, 0);
  g.add(label.sprite);
  return g;
}

/* ------------------------------------------------------------------ */
/* Inventory item props                                                */
/* ------------------------------------------------------------------ */

function buildItemProp(item: InventoryItem): Group {
  const mats = getLowPolyMaterials();
  const g = new Group();
  const s = `${item.name} ${item.tags.join(' ')}`.toLowerCase();
  const has = (...words: string[]) => words.some((w) => s.includes(w));

  if (has('sword', 'blade', 'dagger', 'weapon', 'axe', 'spear')) {
    g.add(polyBox(colorMaterial('#cfd8e3'), 0.07, 0.62, 0.03, 0, 0.12, 0));
    const tip = polyCone(colorMaterial('#cfd8e3'), 0.05, 0.16, 0, 0.5, 0);
    g.add(tip);
    g.add(polyBox(mats.gold, 0.26, 0.06, 0.07, 0, -0.2, 0));
    g.add(polyBox(mats.woodDark, 0.08, 0.2, 0.08, 0, -0.32, 0));
  } else if (has('potion', 'flask', 'elixir', 'vial', 'alchemy', 'brew')) {
    const color = has('health', 'red', 'blood')
      ? '#ff4d6d'
      : has('mana', 'blue')
        ? '#4dd2ff'
        : '#59ffc0';
    g.add(
      polySphere(
        colorMaterial(color, {
          transparent: true,
          opacity: 0.85,
          emissive: color,
          emissiveIntensity: 0.6,
        }),
        0.19,
        0,
        -0.05,
        0,
        1.1,
      ),
    );
    g.add(
      polyBox(
        colorMaterial('#cfd8e3', { transparent: true, opacity: 0.6 }),
        0.1,
        0.2,
        0.1,
        0,
        0.24,
        0,
      ),
    );
    g.add(polyBox(mats.wood, 0.12, 0.09, 0.12, 0, 0.37, 0));
  } else if (has('book', 'tome', 'scroll', 'letter', 'map', 'paper', 'knowledge')) {
    g.add(polyBox(colorMaterial('#7a2b3a'), 0.42, 0.12, 0.32, 0, 0, 0, 0.3));
    g.add(polyBox(colorMaterial('#f0e6cc'), 0.38, 0.09, 0.28, 0.02, 0.01, 0, 0.3));
    g.add(polyBox(mats.gold, 0.14, 0.13, 0.14, 0, 0.02, 0, Math.PI / 4));
  } else if (has('gold', 'coin', 'treasure', 'money', 'gem', 'jewel', 'crystal')) {
    g.add(polyCone(mats.gold, 0.3, 0.3, 0, -0.08, 0));
    g.add(polyCrystal(colorMaterial('#ff4d6d', { basic: true }), 0.1, 0.34, 0.12, 0.14, 0.08, 0.3));
    g.add(
      polyCrystal(colorMaterial('#4dd2ff', { basic: true }), 0.08, 0.28, -0.14, 0.12, -0.05, -0.35),
    );
    g.add(polyCrystal(mats.crystal, 0.07, 0.24, 0, 0.16, -0.12, 0.15));
  } else if (has('mushroom', 'spore', 'fung', 'herb', 'plant')) {
    g.add(polyBox(colorMaterial('#d8cfb8'), 0.16, 0.34, 0.16, 0, -0.08, 0));
    g.add(polyCone(colorMaterial('#b84d4d'), 0.34, 0.3, 0, 0.22, 0));
    g.add(polySphere(colorMaterial('#f4efdd'), 0.06, 0.14, 0.34, 0.08, 0.6));
  } else if (has('key', 'lock')) {
    g.add(polyBox(mats.gold, 0.07, 0.44, 0.05, 0, -0.05, 0));
    g.add(polyBox(mats.gold, 0.2, 0.07, 0.05, 0.1, -0.22, 0));
    g.add(polyBox(mats.gold, 0.14, 0.07, 0.05, 0.07, -0.1, 0));
    const bow = polySphere(mats.gold, 0.13, 0, 0.28, 0, 1);
    bow.scale.z = 0.35;
    g.add(bow);
  } else if (has('food', 'bread', 'meat', 'ration', 'cheese', 'apple')) {
    g.add(polySphere(colorMaterial('#c98f4d'), 0.24, 0, 0, 0, 0.75));
    g.add(polyBox(colorMaterial('#8a6238'), 0.3, 0.06, 0.08, 0, 0.14, 0, 0.5));
  } else if (has('bone', 'skull', 'corpse', 'remains')) {
    g.add(polyBox(mats.bone, 0.34, 0.3, 0.32, 0, 0.05, 0));
    g.add(polyBox(colorMaterial('#14161c'), 0.08, 0.1, 0.04, -0.09, 0.08, 0.17));
    g.add(polyBox(colorMaterial('#14161c'), 0.08, 0.1, 0.04, 0.09, 0.08, 0.17));
    g.add(polyBox(mats.bone, 0.24, 0.1, 0.24, 0, -0.16, 0.02));
  } else if (has('armor', 'shield', 'helmet', 'gear', 'equipment')) {
    g.add(polyBox(colorMaterial('#8a8f99'), 0.44, 0.52, 0.08, 0, 0, 0));
    g.add(polyBox(mats.gold, 0.18, 0.3, 0.1, 0, 0, 0.01));
  } else {
    // Generic loot crate with a glowing seam.
    g.add(polyBox(mats.wood, 0.44, 0.4, 0.44, 0, 0, 0, 0.4));
    g.add(polyBox(mats.woodDark, 0.48, 0.1, 0.48, 0, 0.22, 0, 0.4));
    g.add(
      polyBox(
        colorMaterial('#7fe7ff', { basic: true }),
        0.12,
        0.12,
        0.12,
        0,
        0.02,
        0.2,
        Math.PI / 4,
      ),
    );
  }
  // Soft glow ring so props read as interactive.
  const ring = polyBox(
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
  const halo = makeGlowSprite(PALETTE.manaCyan, 1.05, 0.35);
  g.add(halo);
  return g;
}
