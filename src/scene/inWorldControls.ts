/**
 * InWorldControls: edit the dungeon from inside the dungeon, keyboard-first.
 *
 * Joseph's directive: no clickable tool widgets around the Core — the only
 * carving left is one rune tablet beside the pedestal listing the keyboard
 * controls (generated from KEYMAP in keymap.ts, the single source of truth
 * for bindings, tablet text, and tests; a duplicate stands in the tutorial
 * alcove). Tools are chosen with keys 1-9, selections cycle with Q/E, F
 * fires/toggles, Enter confirms, resonant verbs live on Shift+1..5, Space
 * pauses, WASD/arrows pan, wheel zooms, hold C crouches and V jumps
 * (resonance). Pointing — desktop mouse ray or VR controller ray/poke —
 * manipulates anything it lands on (manipulation.ts matrix): creatures,
 * traps, gates, rooms, discoveries, the Core, the entrance, items,
 * decorations, tutorial stations, ghost cells, and the tablet. Tab/G (or
 * clicking the tablet; in VR also A/X buttons) pulls up the read-only
 * stat screen — Q/E pages it, actions stay in the dungeon.
 *
 * Combine is discovery-gated: Q/E cycles only state.discoveredElements,
 * Enter adds the highlighted element to the pending combo (up to 3,
 * Enter-on-full fires), F fires at the last pointed room or the Core
 * chamber. Undiscovered elements are never selectable or named — the
 * in-world label shows only an 'undiscovered: N' count.
 *
 * Floors, shapes, overview: [ ] / PgUp PgDn shift the FOCUS floor —
 * ghost candidates, footprint previews, and digging all target that
 * floor, and the desktop rig sinks/rises to its plane (in VR the rig
 * shifts too; unverified on Quest hardware). R re-rolls the dig shape
 * (reroll seed passed to canBuildAt/footprintFor/buildAt; the ghost
 * shows the exact multi-cell footprint and area-scaled costs). B
 * designates the pointed room as boss room, N builds its stair down.
 * M toggles the whole-dungeon overview cutaway (VR: B/Y buttons or
 * thumbstick click): the rig glides to an elevated eye framing every
 * floor, scene beacons light attackers/defenders/Core/entrance, and
 * clicking still manipulates/digs through the same raycast proxies
 * and ghost cells (markers are visual only, never clickable).
 * Toggling M again restores the exact saved rig pose and focus floor.
 *
 * VR honesty: Quest has no keyboard. Pointing/clicking everything still
 * works with the last-selected tool (items can be grabbed, the tablet and
 * A/X buttons pull up the stat screen, clicking the panel puts it away,
 * B/Y or thumbstick click toggles overview), but tool switching,
 * selection cycling, combine picking, phrase choice, floor focus,
 * shape re-roll, boss/stair keys, and resonant verbs need a keyboard.
 * No VR menus are added back.
 *
 * Total Behavioral Resonance (scene/controls half): this module also runs
 * the behavior sampler — it reads the player pose every frame, aggregates
 * it, and calls engine.observeBehavior() ~4x/sec (plus immediately for
 * discrete actions). Feedback is diegetic (see dungeonScene.ts) plus the
 * small tool label near the Core; no numeric resonance/emission readout.
 */
import {
  CanvasTexture,
  type Entity,
  Group,
  Hovered,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  PokeInteractable,
  Pressed,
  Quaternion,
  RayInteractable,
  SRGBColorSpace,
  Vector3,
  VisibilityState,
  type World,
} from '@iwsdk/core';
import { BUILD_OPTIONS, COMBINE_ELEMENTS, MONSTER_OPTIONS } from '../game/catalog.js';
import { STORYLETS } from '../game/data.js';
import { TRAP_DP_COST, TRAP_MANA_COST } from '../game/engine.js';
import {
  adjustHeight,
  adjustLabelScale,
  adjustVolume,
  type ComfortSettings,
  cycleSnapTurn,
  DEFAULT_SETTINGS,
} from '../game/settings.js';
import { buildStatScreen } from '../game/statScreen.js';
import * as storyModule from '../game/story.js';
import {
  CORE_ROOM_ID,
  type DigHint,
  type GameEngine,
  type GameState,
  type ResonanceState,
  type Room,
} from '../game/types.js';
import type { DungeonAudio } from './audio.js';
import {
  baseFloorOf,
  bossGateOf,
  creatureFloor,
  deepestKnownFloor,
  droppedItemsOf,
  dungeonLevelOf,
  engineBuild,
  engineBuildStair,
  engineCanBuild,
  engineCandidates,
  engineDesignateBoss,
  engineFootprint,
  engineReadDrop,
  engineRoomEditable,
  floorYOffset,
  isPermanentLock,
  roomCells,
  roomFloor,
} from './contract.js';
import {
  bindingForKey,
  cycleDiscoveredCursor,
  cycleIndex,
  discoveredOnly,
  emissionFactor,
  emissionWord,
  highlightedDiscovered,
  illustrationLines,
  prunePending,
  type ToolId,
  togglePendingElement,
  toolBinding,
  VERB_BINDINGS,
  type VerbId,
} from './keymap.js';
import { makeTextSprite, type TextSprite, truncateText } from './labels.js';
import {
  type ClickKind,
  clickActionFor,
  type ManipulateKind,
  TUTORIAL_STATIONS,
  type TutorialStationId,
} from './manipulation.js';
import {
  clampToBounds,
  computeWorldBounds,
  MENU_SCALE,
  SEATED_DROP_M,
  STAT_PANEL_DISTANCE,
  STAT_PANEL_SIZE,
  TABLET_SCALE,
  VILLAGE_OVERVIEW_CELLS,
  WHEEL_RADIUS,
  type WorldBounds,
} from './modes.js';
import { type DungeonFrame, frameDungeon } from './overview.js';
import {
  CELL_SIZE,
  CORE_OFFSET,
  coreRoomOf,
  HIT_VOLUMES,
  PAN_SPEED,
  PAN_SPEED_FAST,
  ROOM_SCALE,
} from './scale.js';
import {
  fallbackStatScreen,
  paginateStatScreen,
  type StatScreenData,
  StatScreenModel,
} from './statScreen.js';
import { VoiceInput } from './voice.js';
import {
  colorMaterial,
  disposeObject,
  getVoxelMaterials,
  phaseFor,
  voxelBox,
  voxelCone,
} from './voxel.js';
import {
  elementWheelItems,
  initialVrInputState,
  phraseWheelItems,
  toolWheelItems,
  type VrAction,
  type VrInputState,
  type VrPadSnapshot,
  vrInputStep,
  type WheelItem,
  wheelItemPositions,
} from './vrControls.js';

const TOOL_NAMES: Record<ToolId, string> = {
  dig: 'DIG',
  trap: 'TRAP',
  spawn: 'SPAWN',
  reshape: 'RESHAPE',
  combine: 'COMBINE',
  speak: 'SPEAK',
  voice: 'VOICE',
  pause: 'PAUSE',
  promote: 'PROMOTE',
};

const PHRASES: Array<{ id: string; label: string; text: string }> = [
  {
    id: 'bluff',
    label: 'BLUFF',
    text: 'I am ancient and terrible, older than your guild, older than your gods. Kneel.',
  },
  {
    id: 'threaten',
    label: 'THREATEN',
    text: 'Leave now, or be devoured. The walls are already hungry.',
  },
  {
    id: 'bribe',
    label: 'BRIBE',
    text: 'Gold for the merciful. Riches beyond your little dreams, if you walk away.',
  },
  {
    id: 'spare',
    label: 'SPARE',
    text: 'Go. Live. Tell them what waits in the dark — tell them of me.',
  },
];

const HINT_COLORS: Record<DigHint['kind'], string> = {
  glint: '#ffd94d',
  echo: '#c44dff',
  damp: '#2fd8c8',
  danger: '#ff4455',
  quiet: '#9aa3b2',
};

export function resonanceOf(state: GameState): ResonanceState | null {
  const r = (state as GameState & { resonance?: ResonanceState }).resonance;
  return r && typeof r === 'object' ? r : null;
}

/** Discovered combine element ids that exist, in discovery order. */
export function discoveredElementsOf(state: GameState): string[] {
  return discoveredOnly(
    COMBINE_ELEMENTS.map((e) => e.id),
    state.discoveredElements,
  );
}

const VERB_HINTS: Record<VerbId, string> = {
  mycelial_sight: 'See intruder footsteps through the walls.',
  gatekeeper: 'Toll or bar the entrance threshold.',
  vertical_awareness:
    'The ceiling remembers. (Targets the last room you pointed at, else the Core chamber.)',
  kinetic_shockwave:
    'All that bouncing, released at once. (Targets the last room you pointed at, else the Core chamber.)',
  rock_kinship: 'The loose rocks answer their kin.',
};

const VERB_DEFS: Array<{ id: VerbId; name: string; display: string; hint: string }> =
  VERB_BINDINGS.map((b) => ({
    id: b.verb as VerbId,
    name: b.label.toUpperCase(),
    display: b.display,
    hint: VERB_HINTS[b.verb as VerbId],
  }));

/** Room kind / discovery -> resonance nearTags sensed while lingering there. */
const ROOM_NEAR_TAGS: Record<string, string[]> = {
  fungal_cavern: ['mushrooms', 'fungal', 'spores'],
  torchlit_hall: ['torch_flame', 'torch'],
  library: ['books', 'library'],
  prison: ['rusty_hinges', 'bones', 'prison'],
  treasure_vault: ['gold_coins', 'treasure'],
  entrance: ['threshold', 'entrance'],
  core_chamber: ['core', 'crystal'],
  starter_tunnel: ['tunnel'],
  corridor: ['corridor'],
  mossy_ruins: ['moss', 'ruins'],
  trap_room: ['traps', 'mechanisms'],
  spawner_den: ['monsters', 'den'],
  locked_gate: ['gate', 'threshold', 'iron'],
  alchemy_lab: ['alchemy', 'potions'],
  runic_chamber: ['runes', 'arcane'],
  minerals: ['loose_rocks', 'minerals', 'crystal'],
  ancient_ruins: ['ruins', 'loose_rocks'],
  rival_dungeon: ['rival', 'danger'],
  fungal_grotto: ['mushrooms', 'fungal', 'spores'],
  treasure_cache: ['gold_coins', 'treasure'],
  hazard: ['dripping_water', 'hazard'],
  buried_relic: ['relic', 'loose_rocks'],
  empty: ['loose_rocks'],
};

interface Clickable {
  entity: Entity;
  group: Group;
  wasPressed: boolean;
  wasHovered: boolean;
  onClick: () => void;
  onHover?: (hovered: boolean) => void;
}

interface GhostVisual {
  entity: Entity;
  group: Group;
  material: MeshBasicMaterial;
  crystal: Mesh;
  label: TextSprite;
  x: number;
  z: number;
  floor: number;
  hint: DigHint;
  ok: boolean;
  message: string;
  hovered: boolean;
  phase: number;
  /** Multi-cell footprint preview subgroup + its rebuild signature. */
  cellsGroup: Group;
  footprintKey: string;
  cellCount: number;
  shapeId?: string;
  manaCost?: number;
  dpCost?: number;
}

interface PlateVisual {
  entity: Entity;
  group: Group;
  material: MeshBasicMaterial;
  room: Room;
  flashUntil: number;
  /** Footprint/floor signature; plate boxes rebuild when it changes. */
  signature: string;
}

export interface InWorldControlsOptions {
  onToast?: (message: string) => void;
  audio?: DungeonAudio;
  /** Animated Core room centre from DungeonScene (tablet/stat anchor). */
  getCoreAnchor?: () => { x: number; y: number; z: number };
  /** Overview cutaway toggled (scene clips ceilings, lights beacons). */
  onOverviewChange?: (on: boolean) => void;
  /** Comfort settings (persisted by the host via save.ts). */
  settings?: ComfortSettings;
  onSettingsChange?: (settings: ComfortSettings) => void;
  /** Manual save request (P key / VR wheel). Host writes localStorage. */
  onSaveRequest?: () => void;
  /**
   * Session keys (mode menu U, push-to-talk T hold, possession I/X).
   * The session controller owns modes/voice/possession; controls just
   * route the key edges.
   */
  onSessionKey?: (
    id: 'mode-menu' | 'voice-ptt-down' | 'voice-ptt-up' | 'possess-accept' | 'possess-decline',
  ) => void;
  /** Voice tool/F toggle delegates to the session push-to-talk. */
  onVoiceToggle?: () => void;
  /** World bounds (dungeon + village) for barrier-clamped locomotion. */
  getBounds?: () => WorldBounds;
}

interface ProxyVisual {
  entity: Entity;
  group: Group;
  material: MeshBasicMaterial;
  flashUntil: number;
}

export class InWorldControls {
  private readonly world: World;
  private readonly engine: GameEngine;
  private readonly opts: InWorldControlsOptions;
  private readonly unsubscribe: () => void;
  private disposed = false;
  private elapsed = 0;

  private tool: ToolId = 'dig';
  private settings: ComfortSettings = DEFAULT_SETTINGS;
  private vrInput: VrInputState = initialVrInputState();
  private wheelPage: 'tools' | 'elements' | 'phrases' | 'guild' | 'comfort' = 'tools';
  private wheelGroup: Group | null = null;
  private wheelEntities: Entity[] = [];
  private comfortCycleIndex = 0;
  private lastSnapAt = 0;
  private buildIndex = 0;
  private monsterIndex = 0;
  private trapMode: 'add' | 'remove' = 'add';
  private phraseIndex = 0;
  private selectedElements: string[] = [];
  private elementCursor = 0;

  private readonly clickables: Clickable[] = [];
  private readonly ghosts = new Map<string, GhostVisual>();
  private readonly plates = new Map<string, PlateVisual>();
  private readonly staticEntities: Entity[] = [];
  private toastLabel: TextSprite | null = null;
  private toastUntil = -1;
  private voice: VoiceInput | null = null;
  private bodyMode = false;
  private vrPromptMode = false;
  private readonly heldKeys = new Set<string>();
  /** Last room clicked or pointed at (combine/verb target). */
  private lastRoomId: string | null = null;
  private hoveredGhostKey: string | null = null;
  private toolLabel: TextSprite | null = null;
  /* Rune tablet canvas (redrawn on tool change, throttled in update). */
  private tabletCanvas: HTMLCanvasElement | null = null;
  private tabletTexture: CanvasTexture | null = null;
  private tabletDrawnTool: ToolId | null = null;
  private tabletDrawAt = -1;
  private latestState: GameState | null = null;
  private lastSuggestedKey = '';
  /* Click-manipulate proxies + stat screen + core-follow anchors. */
  private readonly proxies = new Map<string, ProxyVisual>();
  private tabletGroup: Group | null = null;
  private tutorialTabletGroup: Group | null = null;
  private readonly statModel = new StatScreenModel();
  private statGroup: Group | null = null;
  private statCanvas: HTMLCanvasElement | null = null;
  private statTexture: CanvasTexture | null = null;
  private statData: StatScreenData | null = null;
  private statRefreshAt = -1;
  private lastCoreRoomId: string | null = null;
  private panTarget: { x: number; z: number } | null = null;
  /* Floors / shapes / overview. */
  private viewFloor = 0;
  private rerollSeed = 0;
  private overviewOn = false;
  private overviewFrame: DungeonFrame | null = null;
  private overviewScale = 1;
  private overviewAnim: {
    from: Vector3;
    to: Vector3;
    t: number;
    returning: boolean;
  } | null = null;
  private savedRig: {
    pos: Vector3;
    floorRigY: number;
    wheelLift: number;
    viewFloor: number;
  } | null = null;
  /* Rig Y management: base + floor plane + wheel lift + posture. */
  private baseRigY = 0;
  private floorRigY = 0;
  private wheelLift = 0;
  private appliedRigY = 0;
  private readonly tmpFwd2 = new Vector3();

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
  private crouchHeld = false;
  private hopT = -1;
  private appliedPostureOffset = 0;
  private mousePitch = 0;
  private mouseYaw = 0;
  private lastMouseAt = -10;
  private prevStats: { absorbed: number; kills: number; spared: number } | null = null;
  private readonly tmpPos = new Vector3();
  private readonly tmpQuat = new Quaternion();
  private readonly tmpFwd = new Vector3();
  private readonly onPointerMove = (event: PointerEvent): void => {
    if (window.innerWidth > 0 && window.innerHeight > 0) {
      this.mouseYaw = (event.clientX / window.innerWidth - 0.5) * 1.7;
      this.mousePitch = (0.5 - event.clientY / window.innerHeight) * 1.5;
      this.lastMouseAt = this.elapsed;
    }
  };

  private readonly onKeyDown = (event: KeyboardEvent): void => this.handleKey(event, true);
  private readonly onKeyUp = (event: KeyboardEvent): void => this.handleKey(event, false);
  private readonly onWheel = (event: WheelEvent): void => this.handleWheel(event);

  constructor(world: World, engine: GameEngine, opts: InWorldControlsOptions = {}) {
    this.world = world;
    this.engine = engine;
    this.opts = opts;
    this.settings = opts.settings ?? DEFAULT_SETTINGS;

    this.buildRuneTablet();
    this.buildStatPanel();
    this.buildToolLabel();
    if (!opts.onToast) this.buildToastLabel();

    const state = engine.getState();
    this.latestState = state;
    this.baseRigY = world.player.position.y;
    this.appliedRigY = world.player.position.y;
    const startCore = coreRoomOf(state.rooms, state.coreRoomId);
    this.viewFloor = startCore ? roomFloor(startCore) : baseFloorOf(state.rooms);
    this.floorRigY = floorYOffset(this.viewFloor, baseFloorOf(state.rooms));
    this.syncGhosts(state);
    this.syncPlates(state);
    this.syncProxies(state);
    this.refreshToolLabel(state);

    this.prevStats = { ...state.stats };
    this.unsubscribe = engine.subscribe((next) => {
      if (this.disposed) return;
      this.latestState = next;
      // Discrete resonance events visible only as stat diffs. prevStats is
      // advanced BEFORE noteAction: observeBehavior may notify reentrantly.
      const prev = this.prevStats;
      this.prevStats = { ...next.stats };
      if (prev) {
        if (next.stats.absorbed > prev.absorbed)
          this.noteAction('absorb_item', ['absorb'], ['core']);
        if (next.stats.kills > prev.kills)
          this.noteAction('slaughter_intruder', ['slaughter', 'kill'], []);
        if (next.stats.spared > prev.spared)
          this.noteAction('spare_intruder', ['spare', 'mercy'], []);
      }
      this.syncGhosts(next);
      this.syncPlates(next);
      this.syncProxies(next);
      this.refreshToolLabel(next);
      // Core relocated: desktop viewpoint recentres gently (update lerps);
      // in VR the player stays put and only the Core visuals move.
      const coreRoom = coreRoomOf(next.rooms, next.coreRoomId);
      if (coreRoom && this.lastCoreRoomId && coreRoom.id !== this.lastCoreRoomId) {
        if (this.world.visibilityState.peek() === VisibilityState.NonImmersive) {
          this.panTarget = {
            x: coreRoom.x * CELL_SIZE,
            z: coreRoom.z * CELL_SIZE + 2.8,
          };
          // Focus floor follows the Core (even cross-floor) so ghosts
          // and digging target the floor the player is looking at.
          const coreFloor = roomFloor(coreRoom);
          if (coreFloor !== this.viewFloor && !this.overviewOn) {
            this.viewFloor = coreFloor;
            this.syncGhosts(next);
          }
        }
      }
      // Clamp focus floor if the dungeon reset under us.
      const base = baseFloorOf(next.rooms);
      const deepest = deepestKnownFloor(next);
      if (this.viewFloor < base || this.viewFloor > deepest) {
        this.viewFloor = Math.min(deepest, Math.max(base, this.viewFloor));
        this.syncGhosts(next);
      }
      if (coreRoom) this.lastCoreRoomId = coreRoom.id;
    });

    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('wheel', this.onWheel, { passive: false });
    window.addEventListener('pointermove', this.onPointerMove);
  }

  /* ---------------------------------------------------------------- */
  /* Public API                                                        */
  /* ---------------------------------------------------------------- */

  update(delta: number, time: number): void {
    if (this.disposed) return;
    this.elapsed = time;
    const dt = Math.min(Math.max(delta, 0), 0.1);

    // Pressed-edge clicks + hover changes (mouse ray and VR ray alike).
    // In body mode clicks belong to the body (attack), not editing.
    for (const clickable of this.bodyMode ? [] : this.clickables) {
      const pressed = clickable.entity.hasComponent(Pressed);
      if (pressed && !clickable.wasPressed) clickable.onClick();
      clickable.wasPressed = pressed;
      if (clickable.onHover) {
        const hovered = clickable.entity.hasComponent(Hovered);
        if (hovered !== clickable.wasHovered) {
          clickable.wasHovered = hovered;
          clickable.onHover(hovered);
        }
      }
    }

    // Ghost cells: faint always, strong while DIG/RESHAPE is selected.
    const digActive = this.tool === 'dig' || this.tool === 'reshape';
    for (const ghost of this.ghosts.values()) {
      const pulse = 0.05 * Math.sin(time * 2.6 + ghost.phase);
      ghost.material.opacity = (digActive ? 0.3 : 0.13) + pulse + (ghost.hovered ? 0.14 : 0);
      ghost.crystal.position.y = 2.35 + Math.sin(time * 2 + ghost.phase) * 0.13;
      ghost.crystal.rotation.y = time * 1.4 + ghost.phase;
    }

    // Room plates: subtle tint with an edit tool, red flash when locked.
    const editActive =
      this.tool === 'trap' ||
      this.tool === 'spawn' ||
      this.tool === 'reshape' ||
      this.tool === 'combine' ||
      this.tool === 'promote';
    for (const plate of this.plates.values()) {
      const flashing = time < plate.flashUntil;
      plate.material.color.set(flashing ? '#ff2233' : '#7fe7ff');
      plate.material.opacity = flashing ? 0.38 : editActive ? 0.1 : 0.035;
    }

    // Rune tablet: highlight follows the active tool (redraw throttled).
    if (this.tabletDrawnTool !== this.tool && time - this.tabletDrawAt >= 0.12) {
      this.drawTablet();
    }

    // Desktop pan (non-immersive only; VR uses locomotion). Held in
    // overview, where the rig pose is the cutaway eye.
    if (
      !this.bodyMode &&
      this.heldKeys.size > 0 &&
      !this.overviewOn &&
      !this.overviewAnim &&
      this.world.visibilityState.peek() === VisibilityState.NonImmersive
    ) {
      const speed = (this.heldKeys.has('Shift') ? PAN_SPEED_FAST : PAN_SPEED) * dt;
      this.panTarget = null; // manual pan cancels gentle recentring
      const pos = this.world.player.position;
      if (this.heldKeys.has('KeyW') || this.heldKeys.has('ArrowUp')) pos.z -= speed;
      if (this.heldKeys.has('KeyS') || this.heldKeys.has('ArrowDown')) pos.z += speed;
      if (this.heldKeys.has('KeyA') || this.heldKeys.has('ArrowLeft')) pos.x -= speed;
      if (this.heldKeys.has('KeyD') || this.heldKeys.has('ArrowRight')) pos.x += speed;
      const clamped = clampToBounds(pos, this.bounds());
      pos.x = clamped.x;
      pos.z = clamped.z;
    }

    // Overview glide: smooth rig move to/from the cutaway eye.
    if (this.overviewAnim) {
      const anim = this.overviewAnim;
      anim.t = Math.min(1, anim.t + dt / 1.15);
      const ease = anim.t * anim.t * (3 - 2 * anim.t);
      this.world.player.position.lerpVectors(anim.from, anim.to, ease);
      if (anim.t >= 1) {
        this.appliedRigY = this.world.player.position.y;
        this.overviewAnim = null;
      }
    }

    // Rig Y: base + focus-floor plane (smoothed sink/rise) + wheel
    // lift + desktop posture (hold C crouch / V jump hop). Diff-applied
    // so locomotion/wheel keep working. VR posture is real head height;
    // the floor-plane shift still applies so [ ] focus works in VR.
    if (!this.bodyMode && !this.overviewOn && !this.overviewAnim) {
      const state = this.latestState;
      const targetFloorY = state
        ? floorYOffset(this.viewFloor, baseFloorOf(state.rooms))
        : this.floorRigY;
      this.floorRigY += (targetFloorY - this.floorRigY) * Math.min(1, dt * 2.2);
      let posture = 0;
      if (this.world.visibilityState.peek() === VisibilityState.NonImmersive) {
        let hop = 0;
        if (this.hopT >= 0) {
          this.hopT += dt;
          const k = this.hopT / 0.45;
          if (k >= 1) this.hopT = -1;
          else hop = Math.sin(k * Math.PI) * 0.55;
        }
        posture = (this.crouchHeld ? -0.55 : 0) + hop;
      }
      this.appliedPostureOffset = posture;
      const desiredRigY =
        this.baseRigY +
        this.floorRigY +
        this.wheelLift +
        posture +
        this.settings.heightOffsetM -
        (this.settings.seated ? SEATED_DROP_M : 0);
      this.world.player.position.y += desiredRigY - this.appliedRigY;
      this.appliedRigY = desiredRigY;
    }

    // Gentle desktop recentre after a Core migration (never in VR).
    if (
      !this.bodyMode &&
      this.panTarget &&
      this.world.visibilityState.peek() === VisibilityState.NonImmersive
    ) {
      const pos = this.world.player.position;
      const k = Math.min(1, dt * 1.1);
      pos.x += (this.panTarget.x - pos.x) * k;
      pos.z += (this.panTarget.z - pos.z) * k;
      if (Math.hypot(this.panTarget.x - pos.x, this.panTarget.z - pos.z) < 0.05) {
        this.panTarget = null;
      }
    }

    if (!this.bodyMode) this.followCoreAnchors(dt, time);
    if (!this.bodyMode) this.pollVrButtons();
    for (const proxy of this.proxies.values()) {
      if (time < proxy.flashUntil) {
        proxy.material.opacity = 0.32 * Math.max(0, (proxy.flashUntil - time) / 0.45);
      } else if (proxy.material.opacity > 0.1) {
        proxy.material.opacity = 0; // flash done; hover re-raises to 0.1
      }
    }

    this.sampleBehavior(dt, time);

    // Internal toast fade (only when no external onToast was wired).
    if (this.toastLabel && this.toastLabel.opacity > 0 && time > this.toastUntil) {
      this.toastLabel.setOpacity(Math.max(0, this.toastLabel.opacity - dt * 1.4));
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.unsubscribe();
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('wheel', this.onWheel);
    window.removeEventListener('pointermove', this.onPointerMove);
    this.voice?.abort();
    for (const clickable of this.clickables) {
      this.destroyGroup(clickable.entity, clickable.group);
    }
    for (const ghost of this.ghosts.values()) {
      this.destroyGroup(ghost.entity, ghost.group);
    }
    for (const plate of this.plates.values()) {
      this.destroyGroup(plate.entity, plate.group);
    }
    for (const proxy of this.proxies.values()) {
      this.destroyGroup(proxy.entity, proxy.group);
    }
    this.proxies.clear();
    for (const entity of this.staticEntities) {
      if (entity.object3D) {
        disposeObject(entity.object3D);
        entity.object3D.traverse((obj) => {
          const disposeLabel = obj.userData.disposeLabel as (() => void) | undefined;
          disposeLabel?.();
        });
      }
      entity.dispose({ disposeResources: false });
    }
    this.clickables.length = 0;
    this.ghosts.clear();
    this.plates.clear();
    this.toolLabel = null;
    this.tabletCanvas = null;
    this.tabletTexture = null;
  }

  /* ---------------------------------------------------------------- */
  /* Construction                                                      */
  /* ---------------------------------------------------------------- */

  private makeClickable(
    group: Group,
    onClick: () => void,
    onHover?: (hovered: boolean) => void,
  ): Entity {
    const entity = this.world.createTransformEntity(group);
    entity.addComponent(RayInteractable);
    entity.addComponent(PokeInteractable);
    this.clickables.push({
      entity,
      group,
      wasPressed: false,
      wasHovered: false,
      onClick,
      onHover,
    });
    return entity;
  }

  private destroyGroup(entity: Entity, group: Group): void {
    disposeObject(group);
    group.traverse((obj) => {
      const disposeLabel = obj.userData.disposeLabel as (() => void) | undefined;
      disposeLabel?.();
      const mesh = obj as Mesh;
      const material = mesh.isMesh ? (mesh.material as MeshBasicMaterial) : null;
      if (material?.userData.owned) material.dispose();
    });
    entity.dispose({ disposeResources: false });
  }

  /**
   * The one rune illustration: a carved tablet on a plinth in the
   * south-east of the Core pedestal (following it when the Core migrates
   * to the back room), angled toward the spawn/Core, listing every
   * keyboard control from KEYMAP, with a duplicate in the tutorial
   * alcove. Procedural canvas texture, no binary assets. Clicking it
   * pulls up the read-only stat screen. Face is 3.12m x 2.6m at the new
   * scale, rotated -0.82 rad so it faces the player start and the Core. The
   * active tool's row is highlighted; the texture redraws on tool change
   * (throttled in update()).
   */
  private buildRuneTablet(): void {
    const canvas = document.createElement('canvas');
    canvas.width = 1680;
    canvas.height = 1400;
    this.tabletCanvas = canvas;
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    texture.anisotropy = 4;
    this.tabletTexture = texture;
    const material = new MeshBasicMaterial({ map: texture });
    material.userData.owned = true;

    const buildGroup = (): Group => {
      const mats = getVoxelMaterials();
      const group = new Group();
      group.scale.setScalar(TABLET_SCALE); // ~0.7x menu scale
      group.add(voxelBox(mats.rockDark, 2.2, 0.18, 0.52, 0, 0.09, 0));
      group.add(voxelBox(mats.rockDark, 0.2, 0.62, 0.34, -0.88, 0.4, -0.04));
      group.add(voxelBox(mats.rockDark, 0.2, 0.62, 0.34, 0.88, 0.4, -0.04));
      group.add(voxelBox(mats.rock, 2.52, 2.12, 0.14, 0, 1.42, 0));
      group.add(voxelBox(mats.runes, 2.56, 0.09, 0.16, 0, 2.5, 0));
      group.add(voxelBox(mats.runes, 2.56, 0.09, 0.16, 0, 0.34, 0));
      const face = new Mesh(new PlaneGeometry(2.4, 2.0), material);
      face.position.set(0, 1.42, 0.085);
      group.add(face);
      // Generous invisible hit volume over the whole tablet.
      const hitMat = new MeshBasicMaterial({
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      hitMat.userData.owned = true;
      group.add(voxelBox(hitMat, 2.7, 2.7, 0.7, 0, 1.35, 0));
      return group;
    };

    // Main tablet: south-east of the Core pedestal, follows the Core room.
    // Clicking it (ray/poke/mouse) pulls up the stat screen.
    this.tabletGroup = buildGroup();
    this.tabletGroup.position.set(1.62, 0, 1.02);
    this.tabletGroup.rotation.y = -0.82;
    this.makeClickable(this.tabletGroup, () => this.toggleStatScreen());
    // Duplicate in the tutorial alcove (positioned in syncProxies; hidden
    // when the engine has not placed a tutorial room).
    this.tutorialTabletGroup = buildGroup();
    this.tutorialTabletGroup.visible = false;
    this.makeClickable(this.tutorialTabletGroup, () => this.toggleStatScreen());
    this.drawTablet();
  }

  /** Paint the tablet face from KEYMAP (illustrationLines) + active tool. */
  private drawTablet(): void {
    const canvas = this.tabletCanvas;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    this.tabletDrawnTool = this.tool;
    this.tabletDrawAt = this.elapsed;
    const illo = illustrationLines(this.tool);
    const W = canvas.width;
    const H = canvas.height;

    // Carved dark rock with deterministic speckle.
    const grad = ctx.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, '#2c2742');
    grad.addColorStop(0.55, '#241f38');
    grad.addColorStop(1, '#1b172c');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);
    let seed = 424243;
    const rand = (): number => {
      seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
      return seed / 0x7fffffff;
    };
    for (let i = 0; i < 2600; i++) {
      ctx.fillStyle = rand() < 0.5 ? 'rgba(255,244,214,0.05)' : 'rgba(0,0,0,0.16)';
      ctx.fillRect(rand() * W, rand() * H, 3, 3);
    }
    // Double carved border + rune glyphs along the top edge.
    ctx.strokeStyle = 'rgba(255,217,77,0.55)';
    ctx.lineWidth = 5;
    ctx.strokeRect(26, 26, W - 52, H - 52);
    ctx.strokeStyle = 'rgba(127,231,255,0.35)';
    ctx.lineWidth = 2;
    ctx.strokeRect(44, 44, W - 88, H - 88);
    ctx.fillStyle = 'rgba(154,107,255,0.8)';
    ctx.font = '34px serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('ᚠ ᚢ ᚦ ᚨ ᚱ ᚲ ᚷ ᚹ ᚺ ᚾ ᛁ ᛃ ᛇ ᛈ ᛉ ᛋ ᛏ ᛒ ᛖ ᛗ ᛚ ᛜ ᛞ ᛟ', W / 2, 78);

    ctx.fillStyle = '#ffd94d';
    ctx.font = '700 58px Georgia, "Times New Roman", serif';
    ctx.fillText(illo.title, W / 2, 138);
    ctx.fillStyle = 'rgba(244,236,216,0.78)';
    ctx.font = 'italic 33px Georgia, "Times New Roman", serif';
    ctx.fillText(illo.subtitle, W / 2, 190);

    const maxLines = Math.max(illo.left.length, illo.right.length);
    const rowStep = Math.min(56, Math.floor((H - 252 - 120) / Math.max(1, maxLines)));
    const drawColumn = (lines: typeof illo.left, x: number, width: number): void => {
      let y = 252;
      for (const line of lines) {
        if (line.heading) {
          y += 16;
          ctx.fillStyle = '#7fe7ff';
          ctx.font = '700 34px Georgia, serif';
          ctx.textAlign = 'left';
          ctx.fillText(line.text, x, y);
          ctx.fillStyle = 'rgba(127,231,255,0.35)';
          ctx.fillRect(x, y + 24, width, 2);
          y += rowStep + 2;
          continue;
        }
        if (line.active) {
          ctx.fillStyle = 'rgba(89,255,192,0.16)';
          ctx.beginPath();
          ctx.roundRect(x - 14, y - rowStep / 2, width + 28, rowStep - 2, 10);
          ctx.fill();
          ctx.strokeStyle = 'rgba(89,255,192,0.65)';
          ctx.lineWidth = 2;
          ctx.stroke();
        }
        // Key in gold, label/detail in cream; shrink to fit the column.
        let size = 35;
        const setFonts = (): void => {
          ctx.font = `700 ${size}px system-ui, sans-serif`;
        };
        setFonts();
        const keyWidth = ctx.measureText(`${line.key}  `).width;
        ctx.font = `${size}px system-ui, sans-serif`;
        while (size > 22 && keyWidth + ctx.measureText(line.text).width > width) {
          size -= 2;
          setFonts();
          ctx.font = `${size}px system-ui, sans-serif`;
        }
        ctx.textAlign = 'left';
        ctx.fillStyle = line.active ? '#59ffc0' : '#ffd94d';
        ctx.font = `700 ${size}px system-ui, sans-serif`;
        ctx.fillText(line.key, x, y);
        ctx.fillStyle = line.active ? '#ffffff' : 'rgba(244,236,216,0.92)';
        ctx.font = `${size}px system-ui, sans-serif`;
        ctx.fillText(line.text, x + keyWidth, y);
        y += rowStep;
      }
    };
    drawColumn(illo.left, 84, 740);
    drawColumn(illo.right, 888, 708);

    ctx.fillStyle = 'rgba(244,236,216,0.72)';
    ctx.font = 'italic 31px Georgia, serif';
    ctx.textAlign = 'center';
    ctx.fillText(illo.footer, W / 2, H - 76);
    if (this.tabletTexture) this.tabletTexture.needsUpdate = true;
  }

  /** Diegetic tool/selection label floating west of the Core (follows it). */
  private buildToolLabel(): void {
    this.toolLabel = makeTextSprite('', {
      lineHeight: 0.21 * MENU_SCALE,
      maxWorldWidth: 3.0 * MENU_SCALE,
      wrapWidthPx: 860,
      align: 'left',
      background: 'rgba(10, 8, 20, 0.62)',
      borderColor: 'rgba(255, 217, 77, 0.45)',
    });
    this.toolLabel.sprite.position.set(-1.4, 3.15, -0.5);
    this.staticEntities.push(this.world.createTransformEntity(this.toolLabel.sprite));
  }

  /* ---------------------------------------------------------------- */
  /* Core-follow anchors + stat screen + click proxies                 */
  /* ---------------------------------------------------------------- */

  private coreAnchor(): { x: number; y: number; z: number } {
    if (this.opts.getCoreAnchor) return this.opts.getCoreAnchor();
    const state = this.latestState;
    const room = state ? coreRoomOf(state.rooms, state.coreRoomId) : undefined;
    return room && state
      ? {
          x: room.x * CELL_SIZE,
          y: floorYOffset(roomFloor(room), baseFloorOf(state.rooms)),
          z: room.z * CELL_SIZE,
        }
      : { x: 0, y: 0, z: 0 };
  }

  /** Tablet, tool label, Core proxy, and stat panel ride with the Core. */
  private followCoreAnchors(dt: number, time: number): void {
    const anchor = this.coreAnchor();
    if (this.tabletGroup) {
      this.tabletGroup.position.set(anchor.x + 1.62, anchor.y, anchor.z + 1.02);
    }
    if (this.toolLabel) {
      this.toolLabel.sprite.position.set(anchor.x - 1.4, anchor.y + 3.15, anchor.z - 0.5);
    }
    if (this.toastLabel) {
      this.toastLabel.sprite.position.set(anchor.x, anchor.y + 1.1, anchor.z + 1.4);
    }
    const coreProxy = this.proxies.get('core');
    if (coreProxy) {
      coreProxy.group.position.set(
        anchor.x + CORE_OFFSET.x,
        anchor.y + CORE_OFFSET.y,
        anchor.z + CORE_OFFSET.z,
      );
    }
    // Stat panel: pulls up in front of the viewer and follows smoothly
    // (lerped, yaw-facing), readable at the new scale, read-only.
    if (this.statGroup) {
      const target = this.statModel.open ? 1 : 0;
      const current = this.statGroup.scale.x;
      const next = current + (target - current) * Math.min(1, dt * 7);
      this.statGroup.scale.setScalar(Math.max(0.001, next));
      this.statGroup.visible = next > 0.02;
      if (this.statGroup.visible) {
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
        let hx = this.world.player.position.x;
        let hy = 1.35;
        let hz = this.world.player.position.z + 2.8;
        this.tmpFwd2.set(0, 0, -1);
        if (head) {
          head.getWorldPosition(this.tmpPos);
          head.getWorldQuaternion(this.tmpQuat);
          hx = this.tmpPos.x;
          hy = this.tmpPos.y;
          hz = this.tmpPos.z;
          this.tmpFwd2.set(0, 0, -1).applyQuaternion(this.tmpQuat);
          this.tmpFwd2.y = 0;
          if (this.tmpFwd2.lengthSq() < 0.01) this.tmpFwd2.set(0, 0, -1);
          this.tmpFwd2.normalize();
        }
        const dist = STAT_PANEL_DISTANCE;
        const tx = hx + this.tmpFwd2.x * dist;
        const tz = hz + this.tmpFwd2.z * dist;
        const ty = Math.min(2.1, Math.max(0.95, hy - 0.08));
        const k = Math.min(1, dt * 5.5);
        const pos = this.statGroup.position;
        pos.x += (tx - pos.x) * k;
        pos.y += (ty - pos.y) * k;
        pos.z += (tz - pos.z) * k;
        this.statGroup.rotation.y = Math.atan2(hx - pos.x, hz - pos.z);
        // Refresh content at ~2Hz while open (state keeps moving).
        if (this.statModel.open && time - this.statRefreshAt > 0.5) {
          this.refreshStatData();
          this.drawStatPanel();
        }
      }
    }
  }

  private buildStatPanel(): void {
    const canvas = document.createElement('canvas');
    canvas.width = 1024;
    canvas.height = 1280;
    this.statCanvas = canvas;
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    texture.anisotropy = 4;
    this.statTexture = texture;
    const material = new MeshBasicMaterial({ map: texture, transparent: true });
    material.userData.owned = true;
    const group = new Group();
    const face = new Mesh(new PlaneGeometry(STAT_PANEL_SIZE.w, STAT_PANEL_SIZE.h), material);
    group.add(face);
    const mats = getVoxelMaterials();
    const hw = STAT_PANEL_SIZE.w / 2;
    const hh = STAT_PANEL_SIZE.h / 2;
    group.add(voxelBox(mats.runes, STAT_PANEL_SIZE.w + 0.08, 0.05, 0.05, 0, hh + 0.03, -0.02));
    group.add(voxelBox(mats.runes, STAT_PANEL_SIZE.w + 0.08, 0.05, 0.05, 0, -hh - 0.03, -0.02));
    group.add(voxelBox(mats.rockDark, 0.05, STAT_PANEL_SIZE.h + 0.08, 0.05, -hw - 0.03, 0, -0.02));
    group.add(voxelBox(mats.rockDark, 0.05, STAT_PANEL_SIZE.h + 0.08, 0.05, hw + 0.03, 0, -0.02));
    group.position.set(0, 1.4, 0.6);
    group.scale.setScalar(0.001);
    group.visible = false;
    this.statGroup = group;
    // Clicking the panel puts it away (the only panel interaction).
    this.makeClickable(group, () => {
      if (this.statModel.open) this.toggleStatScreen();
    });
  }

  private refreshStatData(): void {
    this.statRefreshAt = this.elapsed;
    const state = this.engine.getState();
    try {
      const data = buildStatScreen(state, this.settings);
      if (data && Array.isArray(data.sections)) {
        this.statData = data;
        this.statModel.setPageCount(paginateStatScreen(data, 19).length);
        return;
      }
    } catch {
      // Fall through to the defensive builder.
    }
    const rules = (storyModule as { GUILD_RULES?: unknown }).GUILD_RULES;
    this.statData = fallbackStatScreen(state, rules);
    this.statModel.setPageCount(paginateStatScreen(this.statData, 19).length);
  }

  private drawStatPanel(): void {
    const canvas = this.statCanvas;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx || !this.statData) return;
    const pages = paginateStatScreen(this.statData, 19);
    this.statModel.setPageCount(pages.length);
    const page = pages[this.statModel.page] ?? pages[0];
    const W = canvas.width;
    const H = canvas.height;
    const grad = ctx.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, '#241f38');
    grad.addColorStop(1, '#17132a');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = 'rgba(255,217,77,0.6)';
    ctx.lineWidth = 5;
    ctx.strokeRect(22, 22, W - 44, H - 44);
    ctx.strokeStyle = 'rgba(127,231,255,0.35)';
    ctx.lineWidth = 2;
    ctx.strokeRect(38, 38, W - 76, H - 76);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#ffd94d';
    ctx.font = '700 46px Georgia, serif';
    ctx.fillText(this.statData.title, W / 2, 84);
    ctx.fillStyle = 'rgba(244,236,216,0.65)';
    ctx.font = 'italic 27px Georgia, serif';
    ctx.fillText(`read-only ledger · page ${this.statModel.page + 1}/${pages.length}`, W / 2, 128);
    let y = 188;
    for (const section of page) {
      ctx.textAlign = 'left';
      ctx.fillStyle = '#7fe7ff';
      ctx.font = '700 33px Georgia, serif';
      ctx.fillText(section.heading.toUpperCase(), 72, y);
      ctx.fillStyle = 'rgba(127,231,255,0.35)';
      ctx.fillRect(72, y + 24, W - 144, 2);
      y += 52;
      ctx.font = '29px system-ui, sans-serif';
      for (const line of section.lines) {
        ctx.fillStyle = 'rgba(244,236,216,0.94)';
        // Shrink long lines to fit rather than clipping them.
        let size = 29;
        ctx.font = `${size}px system-ui, sans-serif`;
        while (size > 19 && ctx.measureText(line).width > W - 144) {
          size -= 2;
          ctx.font = `${size}px system-ui, sans-serif`;
        }
        ctx.fillText(line, 72, y);
        y += 40;
      }
      y += 22;
    }
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(244,236,216,0.6)';
    ctx.font = 'italic 26px Georgia, serif';
    ctx.fillText(
      'Q/E page · Tab/G or click panel to put away · act by clicking the dungeon',
      W / 2,
      H - 64,
    );
    if (this.statTexture) this.statTexture.needsUpdate = true;
  }

  /** Tab/G, tablet click, panel click, VR A/X. Opening marks the station. */
  toggleStatScreen(): void {
    this.cue();
    const opened = this.statModel.toggle();
    if (opened) {
      this.refreshStatData();
      this.drawStatPanel();
      this.markTutorialStation('stat_screen');
      this.noteAction('stat_screen', ['stat_screen'], ['core']);
      this.toast('The ledger rises. Q/E pages it; Tab/G puts it away.');
    } else {
      this.toast('The ledger sinks back into the dark.');
    }
  }

  /**
   * M key / VR B-Y / thumbstick click: whole-dungeon overview.
   * Glides the rig to an elevated eye framing every footprint cell on
   * every floor (frameDungeon), lights scene beacons via
   * onOverviewChange, and restores the exact saved pose on toggle off.
   * Clicking in overview still manipulates/digs: proxies, plates, and
   * ghost cells are ordinary raycast targets; beacons never intercept.
   */
  toggleOverview(): void {
    this.cue();
    const state = this.engine.getState();
    if (!this.overviewOn) {
      const cells = [
        ...state.rooms.flatMap((room) =>
          roomCells(room).map((cell) => ({ ...cell, floor: roomFloor(room) })),
        ),
        // Overview includes the surface village plateau.
        ...VILLAGE_OVERVIEW_CELLS,
      ];
      const aspect =
        typeof window !== 'undefined' && window.innerHeight > 0
          ? window.innerWidth / window.innerHeight
          : 1.6;
      this.overviewFrame = frameDungeon(cells, {
        baseFloor: baseFloorOf(state.rooms),
        aspect,
      });
      this.overviewScale = 1;
      this.savedRig = {
        pos: this.world.player.position.clone(),
        floorRigY: this.floorRigY,
        wheelLift: this.wheelLift,
        viewFloor: this.viewFloor,
      };
      this.overviewOn = true;
      this.panTarget = null;
      this.overviewAnim = {
        from: this.world.player.position.clone(),
        to: new Vector3(
          this.overviewFrame.eye.x,
          this.overviewFrame.eye.y,
          this.overviewFrame.eye.z,
        ),
        t: 0,
        returning: false,
      };
      this.opts.onOverviewChange?.(true);
      this.toast(
        'Whole dungeon: 🔴 attackers · 🩵 defenders · ◆ gold Core · ☀ entrance. Click anything; M returns.',
      );
    } else {
      this.overviewOn = false;
      this.opts.onOverviewChange?.(false);
      const saved = this.savedRig;
      if (saved) {
        this.floorRigY = saved.floorRigY;
        this.wheelLift = saved.wheelLift;
        if (saved.viewFloor !== this.viewFloor) {
          this.viewFloor = saved.viewFloor;
          this.syncGhosts(state);
        }
        this.overviewAnim = {
          from: this.world.player.position.clone(),
          to: saved.pos.clone(),
          t: 0,
          returning: true,
        };
        this.savedRig = null;
      }
      this.toast('Back inside the dungeon.');
    }
    this.refreshToolLabel(state);
  }

  /** [ ] / PgUp PgDn: shift focus floor (ghosts + digging + rig). */
  shiftFloor(dir: 1 | -1): void {
    this.cue();
    const state = this.engine.getState();
    const base = baseFloorOf(state.rooms);
    const deepest = deepestKnownFloor(state);
    const next = Math.min(deepest, Math.max(base, this.viewFloor + dir));
    if (next === this.viewFloor) {
      const gate = bossGateOf(state);
      this.toast(
        dir > 0
          ? gate?.required
            ? `No deeper floor yet — designate a boss room (B) for floor ${gate.nextFloor ?? ''}, then build the stair (N).`
            : 'No deeper floor yet. Grow the dungeon level; every five levels opens a new floor.'
          : 'Already on the top floor, under the daylight.',
      );
      return;
    }
    this.viewFloor = next;
    this.syncGhosts(state);
    const roomsHere = state.rooms.filter((r) => roomFloor(r) === next).length;
    this.toast(
      `Focus floor ${next} — ${roomsHere} room${roomsHere === 1 ? '' : 's'} here. Ghosts and digging target this floor.`,
    );
    this.refreshToolLabel(state);
  }

  /** R: re-roll the dig shape preview (reroll seed for footprintFor). */
  rerollShape(): void {
    this.cue();
    this.rerollSeed += 1;
    const state = this.engine.getState();
    this.syncGhosts(state);
    const hovered = this.hoveredGhostKey ? this.ghosts.get(this.hoveredGhostKey) : undefined;
    this.toast(
      hovered
        ? `Shape re-rolled: ${hovered.cellCount} cells${hovered.shapeId ? ` (${hovered.shapeId})` : ''} · ${hovered.manaCost ?? this.selectedBuild.manaCost}M ${hovered.dpCost ?? this.selectedBuild.dpCost}DP.`
        : 'Shape re-rolled — hover a ghost cell to see its new footprint.',
    );
    this.refreshToolLabel(state);
  }

  /** B: designate the pointed room as the boss room. */
  designateBoss(): void {
    this.cue();
    const state = this.engine.getState();
    const room = state.rooms.find((r) => r.id === this.lastRoomId);
    if (!room) {
      this.toast('Point at (hover/click) a room first, then B designates it the boss room.');
      return;
    }
    const result = engineDesignateBoss(this.engine, room.id);
    if (result?.ok) this.noteAction('designate_boss', ['boss'], [room.kind]);
    this.toast(
      result?.message ?? 'Boss rooms are not ready yet — the dungeon has not learned that rite.',
    );
    this.refreshToolLabel(this.engine.getState());
  }

  /** N: build the stair down from the pointed boss room. */
  buildStair(): void {
    this.cue();
    const state = this.engine.getState();
    const room = state.rooms.find((r) => r.id === this.lastRoomId);
    if (!room) {
      this.toast('Point at the boss room first, then N builds its stair down.');
      return;
    }
    const result = engineBuildStair(this.engine, room.id);
    if (result?.ok) {
      this.noteAction('build_stair', ['stair', 'floor'], [room.kind]);
      // Follow the new floor so digging continues down there.
      const next = this.engine.getState();
      this.viewFloor = deepestKnownFloor(next);
      this.syncGhosts(next);
    }
    this.toast(
      result?.message ?? 'Stairs down are not ready yet — designate a boss room (B) first.',
    );
    this.refreshToolLabel(this.engine.getState());
  }

  /* ---------------------------------------------------------------- */
  /* Full VR controls (vrControls.ts) + wrist wheel + comfort          */
  /* ---------------------------------------------------------------- */

  private applySettings(next: ComfortSettings, announce: string): void {
    this.settings = next;
    this.toolLabel?.setScaleFactor(next.labelScale);
    this.opts.onSettingsChange?.(next);
    this.opts.audio?.setMuted(next.muted);
    this.toast(announce);
    this.refreshToolLabel(this.engine.getState());
  }

  /** Host-driven settings sync (overlay mute, imported save); no callback. */
  setSettings(next: ComfortSettings): void {
    this.settings = next;
    this.toolLabel?.setScaleFactor(next.labelScale);
    this.refreshToolLabel(this.engine.getState());
  }

  /**
   * Body mode (adventurer / possession / guest): dungeon editing,
   * pan, rig-Y, and VR dungeon actions stand down; the session owns
   * camera + body input. Editing furniture hides.
   */
  setBodyMode(on: boolean): void {
    if (on === this.bodyMode) return;
    this.bodyMode = on;
    this.heldKeys.clear();
    this.panTarget = null;
    if (on) this.closeWheel();
    const visible = !on;
    if (this.tabletGroup) this.tabletGroup.visible = visible;
    if (this.tutorialTabletGroup) this.tutorialTabletGroup.visible = visible;
    if (this.toolLabel) this.toolLabel.sprite.visible = visible;
    if (this.statGroup && on) this.statGroup.visible = false;
    for (const ghost of this.ghosts.values()) ghost.group.visible = visible;
    for (const plate of this.plates.values()) plate.group.visible = visible;
    for (const proxy of this.proxies.values()) proxy.group.visible = visible;
  }

  get inBodyMode(): boolean {
    return this.bodyMode;
  }

  /**
   * Boss-possession prompt is up: VR A/X + B/Y belong to accept /
   * decline (session polls them), so legacy stat/overview toggles and
   * snap-turn stand down until the prompt resolves.
   */
  setVrPromptMode(on: boolean): void {
    this.vrPromptMode = on;
  }

  /** Wisp hover point: hovered ghost cell, else pointed room, else Core. */
  focusPoint(): { x: number; y: number; z: number } {
    const ghost = this.hoveredGhostKey ? this.ghosts.get(this.hoveredGhostKey) : undefined;
    if (ghost) {
      const p = ghost.group.position;
      return { x: p.x, y: p.y + 2.2, z: p.z };
    }
    const state = this.latestState;
    const room = state?.rooms.find((r) => r.id === this.lastRoomId);
    if (room && state) {
      return {
        x: room.x * CELL_SIZE,
        y: floorYOffset(roomFloor(room), baseFloorOf(state.rooms)) + 2.4,
        z: room.z * CELL_SIZE,
      };
    }
    const anchor = this.coreAnchor();
    return { x: anchor.x, y: anchor.y + 2.3, z: anchor.z - 2.1 };
  }

  /** Barrier bounds: session/scene supplied, else computed from rooms. */
  private bounds(): WorldBounds {
    if (this.opts.getBounds) return this.opts.getBounds();
    const state = this.latestState;
    const cells = state
      ? state.rooms.flatMap((room) =>
          roomCells(room).map((cell) => ({ x: cell.x, z: cell.z, floor: roomFloor(room) })),
        )
      : [];
    return computeWorldBounds(cells);
  }

  /** O key: cycle through comfort adjustments one press at a time. */
  cycleComfort(): void {
    const steps = [
      () => {
        const next = cycleSnapTurn(this.settings);
        this.applySettings(next, `Comfort: snap turn ${next.snapTurnDegrees}°.`);
      },
      () =>
        this.applySettings(
          { ...this.settings, vignette: !this.settings.vignette },
          `Comfort: movement vignette ${this.settings.vignette ? 'off' : 'on'}.`,
        ),
      () => {
        const next = adjustHeight(this.settings, 0.1);
        this.applySettings(next, `Comfort: height offset ${next.heightOffsetM.toFixed(2)}m.`);
      },
      () => {
        const next = adjustLabelScale(this.settings, 0.25);
        this.applySettings(next, `Comfort: label scale ${next.labelScale.toFixed(2)}.`);
      },
      () =>
        this.applySettings(
          { ...this.settings, leftHanded: !this.settings.leftHanded },
          `Comfort: ${this.settings.leftHanded ? 'right' : 'left'}-handed controls.`,
        ),
      () =>
        this.applySettings(
          { ...this.settings, reducedFlashing: !this.settings.reducedFlashing },
          `Comfort: reduced flashing ${this.settings.reducedFlashing ? 'off' : 'on'}.`,
        ),
      () => {
        const next = adjustVolume(this.settings, 0.2);
        this.applySettings(next, `Comfort: volume ${Math.round(next.masterVolume * 100)}%.`);
      },
      () =>
        this.applySettings(
          {
            ...this.settings,
            locomotionMode: this.settings.locomotionMode === 'teleport' ? 'smooth' : 'teleport',
          },
          `Comfort: VR locomotion ${this.settings.locomotionMode === 'teleport' ? 'smooth sliding' : 'teleport/blink (comfort)'}.`,
        ),
      () =>
        this.applySettings(
          { ...this.settings, seated: !this.settings.seated },
          `Comfort: seated height ${this.settings.seated ? 'off' : 'on'}.`,
        ),
    ];
    steps[this.comfortCycleIndex % steps.length]();
    this.comfortCycleIndex += 1;
  }

  private wheelItems(): WheelItem[] {
    const state = this.engine.getState();
    switch (this.wheelPage) {
      case 'elements':
        return elementWheelItems(
          discoveredElementsOf(state).map((id) => ({
            id,
            label: COMBINE_ELEMENTS.find((e) => e.id === id)?.name ?? id,
          })),
        );
      case 'phrases':
        return phraseWheelItems(PHRASES.map((p) => p.label));
      case 'guild':
        return [
          { id: 'accept_contract', label: 'Accept Contract', kind: 'action' },
          { id: 'bribe', label: 'Bribe 50 DP', kind: 'action' },
          { id: 'impress', label: 'Impress Guild', kind: 'action' },
          { id: 'merchant_buy', label: 'Buy Merchant', kind: 'action' },
          { id: 'save', label: 'Save', kind: 'action' },
          { id: 'continue_ending', label: 'Dig On (past epilogue)', kind: 'action' },
        ];
      case 'comfort':
        return [
          { id: 'snap', label: `Snap ${this.settings.snapTurnDegrees}°`, kind: 'action' },
          {
            id: 'vignette',
            label: `Vignette ${this.settings.vignette ? 'on' : 'off'}`,
            kind: 'action',
          },
          { id: 'height_up', label: 'Height +', kind: 'action' },
          { id: 'height_down', label: 'Height −', kind: 'action' },
          { id: 'labels_up', label: 'Labels +', kind: 'action' },
          { id: 'labels_down', label: 'Labels −', kind: 'action' },
          {
            id: 'handed',
            label: this.settings.leftHanded ? 'Left-handed' : 'Right-handed',
            kind: 'action',
          },
          {
            id: 'flashing',
            label: `Flashing ${this.settings.reducedFlashing ? 'reduced' : 'full'}`,
            kind: 'action',
          },
          {
            id: 'volume',
            label: `Volume ${Math.round(this.settings.masterVolume * 100)}%`,
            kind: 'action',
          },
          { id: 'mute', label: this.settings.muted ? 'Unmute' : 'Mute', kind: 'action' },
          {
            id: 'locomotion',
            label: `Move: ${this.settings.locomotionMode === 'teleport' ? 'teleport' : 'smooth'}`,
            kind: 'action',
          },
          {
            id: 'seated',
            label: `Seated ${this.settings.seated ? 'on' : 'off'}`,
            kind: 'action',
          },
        ];
      default:
        return toolWheelItems(
          (Object.keys(TOOL_NAMES) as ToolId[]).map((id) => ({ id, label: TOOL_NAMES[id] })),
          VERB_DEFS.map((v) => ({ id: v.id, label: v.name })),
        );
    }
  }

  private openWheel(): void {
    this.closeWheel();
    const items = this.wheelItems();
    const group = new Group();
    // Anchor in front of the head (or rig on desktop), facing the player.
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
    const origin = new Vector3(
      this.world.player.position.x,
      this.world.player.position.y + 1.4,
      this.world.player.position.z,
    );
    const forward = new Vector3(0, 0, -1);
    if (head) {
      head.getWorldPosition(origin);
      head.getWorldQuaternion(this.tmpQuat);
      forward.set(0, 0, -1).applyQuaternion(this.tmpQuat);
      forward.y = 0;
      if (forward.lengthSq() < 0.01) forward.set(0, 0, -1);
      forward.normalize();
    }
    group.position.copy(origin).addScaledVector(forward, 0.95);
    group.lookAt(origin.x, group.position.y, origin.z);
    const title = makeTextSprite(
      `✦ ${this.wheelPage.toUpperCase()} — flick stick for page, point + trigger ✦`,
      { lineHeight: 0.09 * this.settings.labelScale, maxWorldWidth: 1.6 },
    );
    title.sprite.position.set(0, 0.52, 0);
    group.add(title.sprite);
    const positions = wheelItemPositions(items.length, WHEEL_RADIUS);
    items.forEach((item, i) => {
      const label = makeTextSprite(item.label, {
        lineHeight: 0.07 * this.settings.labelScale,
        maxWorldWidth: 0.5,
      });
      label.sprite.position.set(positions[i].x, positions[i].y, 0);
      const holder = new Group();
      holder.add(label.sprite);
      const hitMat = new MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false });
      hitMat.userData.owned = true;
      holder.add(voxelBox(hitMat, 0.27, 0.16, 0.05, 0, 0, 0));
      holder.position.set(positions[i].x, positions[i].y, 0);
      label.sprite.position.set(0, 0, 0.03);
      group.add(holder);
      const entity = this.makeClickable(holder, () => this.selectWheelItem(item));
      this.wheelEntities.push(entity);
    });
    this.wheelGroup = group;
    const anchor = this.world.createTransformEntity(group);
    this.wheelEntities.push(anchor);
    this.toast(`Wheel: ${this.wheelPage}. Flick stick to change page; release grip to close.`);
  }

  private closeWheel(): void {
    if (this.wheelGroup) {
      for (const entity of this.wheelEntities) {
        const index = this.clickables.findIndex((c) => c.entity === entity);
        if (index >= 0) this.clickables.splice(index, 1);
        entity.dispose({ disposeResources: false });
      }
      disposeObject(this.wheelGroup);
      this.wheelGroup = null;
      this.wheelEntities = [];
    }
  }

  private selectWheelItem(item: WheelItem): void {
    this.cue();
    const state = this.engine.getState();
    if (item.kind === 'tool') {
      this.pressToolKey(item.id as ToolId);
    } else if (item.kind === 'verb') {
      this.useVerb(item.id as VerbId);
    } else if (item.kind === 'element') {
      this.setTool('combine');
      const discovered = discoveredElementsOf(state);
      const cursor = discovered.indexOf(item.id);
      if (cursor >= 0) this.elementCursor = cursor;
      this.addHighlightedElement();
    } else if (item.kind === 'phrase') {
      const index = PHRASES.findIndex((p) => p.label === item.label);
      if (index >= 0) {
        this.phraseIndex = index;
        this.speakPhrase(index);
      }
    } else if (this.wheelPage === 'guild') {
      if (item.id === 'accept_contract') {
        const offered = state.contracts.find((c) => c.status === 'offered');
        this.toast(
          offered ? this.engine.acceptContract(offered.id).message : 'No contract on the board.',
        );
      } else if (item.id === 'bribe') this.toast(this.engine.guildAction('bribe', 50).message);
      else if (item.id === 'impress') this.toast(this.engine.guildAction('impress').message);
      else if (item.id === 'merchant_buy') {
        const offer = state.merchantOffers[0];
        this.toast(offer ? this.engine.merchantBuy(offer.id).message : 'No merchant here.');
      } else if (item.id === 'save') {
        this.opts.onSaveRequest?.();
        this.toast('The dungeon remembers. (Saved)');
      } else if (item.id === 'continue_ending') {
        this.toast(this.engine.continueAfterEnding().message);
      }
    } else if (this.wheelPage === 'comfort') {
      if (item.id === 'snap') {
        const next = cycleSnapTurn(this.settings);
        this.applySettings(next, `Snap turn ${next.snapTurnDegrees}°.`);
      } else if (item.id === 'vignette') {
        this.applySettings(
          { ...this.settings, vignette: !this.settings.vignette },
          `Vignette ${this.settings.vignette ? 'off' : 'on'}.`,
        );
      } else if (item.id === 'height_up' || item.id === 'height_down') {
        const next = adjustHeight(this.settings, item.id === 'height_up' ? 0.1 : -0.1);
        this.applySettings(next, `Height offset ${next.heightOffsetM.toFixed(2)}m.`);
      } else if (item.id === 'labels_up' || item.id === 'labels_down') {
        const next = adjustLabelScale(this.settings, item.id === 'labels_up' ? 0.25 : -0.25);
        this.applySettings(next, `Label scale ${next.labelScale.toFixed(2)}.`);
      } else if (item.id === 'handed') {
        this.applySettings(
          { ...this.settings, leftHanded: !this.settings.leftHanded },
          `${this.settings.leftHanded ? 'Right' : 'Left'}-handed controls.`,
        );
      } else if (item.id === 'flashing') {
        this.applySettings(
          { ...this.settings, reducedFlashing: !this.settings.reducedFlashing },
          `Reduced flashing ${this.settings.reducedFlashing ? 'off' : 'on'}.`,
        );
      } else if (item.id === 'volume') {
        const next = adjustVolume(this.settings, 0.2);
        this.applySettings(next, `Volume ${Math.round(next.masterVolume * 100)}%.`);
      } else if (item.id === 'mute') {
        this.applySettings(
          { ...this.settings, muted: !this.settings.muted },
          this.settings.muted ? 'Sound on.' : 'Muted.',
        );
      } else if (item.id === 'locomotion') {
        this.applySettings(
          {
            ...this.settings,
            locomotionMode: this.settings.locomotionMode === 'teleport' ? 'smooth' : 'teleport',
          },
          `VR locomotion: ${this.settings.locomotionMode === 'teleport' ? 'smooth' : 'teleport/blink'}.`,
        );
      } else if (item.id === 'seated') {
        this.applySettings(
          { ...this.settings, seated: !this.settings.seated },
          `Seated height ${this.settings.seated ? 'off' : 'on'}.`,
        );
      }
      if (this.wheelGroup) this.openWheel(); // refresh labels
    }
  }

  private dispatchVrAction(action: VrAction): void {
    const pages: Array<typeof this.wheelPage> = [
      'tools',
      'elements',
      'phrases',
      'guild',
      'comfort',
    ];
    switch (action.type) {
      case 'cycle_tool':
        if (this.wheelGroup) {
          const index = pages.indexOf(this.wheelPage);
          this.wheelPage = pages[(index + action.dir + pages.length) % pages.length];
          this.openWheel();
        } else {
          const tools = Object.keys(TOOL_NAMES) as ToolId[];
          const next = tools[(tools.indexOf(this.tool) + action.dir + tools.length) % tools.length];
          this.pressToolKey(next);
        }
        break;
      case 'open_wheel':
        this.cue();
        this.openWheel();
        break;
      case 'close_wheel':
        this.closeWheel();
        break;
      case 'wheel_select': {
        const item = this.wheelItems()[action.index];
        if (item) this.selectWheelItem(item);
        break;
      }
      case 'speak_phrase':
        this.phraseIndex = action.index % PHRASES.length;
        this.speakPhrase(this.phraseIndex);
        break;
      case 'stat_page':
        if (this.statModel.open) {
          this.statModel.turnPage(action.dir);
          this.drawStatPanel();
        }
        break;
      case 'toggle_pause':
        this.cue();
        this.togglePause();
        break;
      case 'boss_designate':
        this.designateBoss();
        break;
      case 'stair_down':
        this.buildStair();
        break;
      case 'reroll_shape':
        this.rerollShape();
        break;
      case 'focus_floor':
        this.shiftFloor(action.dir === 1 ? -1 : 1);
        break;
      case 'confirm':
        this.confirmTool();
        break;
      case 'cancel':
        if (this.statModel.open) this.toggleStatScreen();
        else if (this.selectedElements.length > 0) {
          this.selectedElements = [];
          this.toast('Combo cleared.');
          this.refreshToolLabel(this.engine.getState());
        }
        break;
    }
  }

  private pollVrButtons(): void {
    // Full VR controls: build xr-standard snapshots defensively, run
    // the vrControls state machine, and keep legacy A/X (stat) and
    // B/Y/thumbstick (overview) gated on the modifier grip being up.
    try {
      const input = (
        this.world as unknown as {
          input?: {
            xr?: {
              gamepads?: Record<
                string,
                | {
                    getButtonDown?: (id: string) => boolean;
                    getButtonPressed?: (id: string) => boolean;
                    getAxesValues?: (id: string) => { x: number; y: number } | number[];
                  }
                | undefined
              >;
            };
          };
        }
      ).input;
      const pads = input?.xr?.gamepads;
      if (!pads) return;
      const snapshot = (side: 'left' | 'right'): VrPadSnapshot | null => {
        const pad = pads[side];
        if (!pad) return null;
        const pressed = (ids: string[]): boolean =>
          ids.some((id) => {
            try {
              return pad.getButtonPressed?.(id) === true || pad.getButtonDown?.(id) === true;
            } catch {
              return false;
            }
          });
        let axes = [0, 0, 0, 0];
        try {
          const raw = pad.getAxesValues?.('xr-standard-thumbstick');
          if (Array.isArray(raw)) axes = [0, 0, raw[0] ?? 0, raw[1] ?? 0];
          else if (raw) axes = [0, 0, raw.x ?? 0, raw.y ?? 0];
        } catch {
          axes = [0, 0, 0, 0];
        }
        return {
          buttons: [
            pressed(['xr-standard-trigger']),
            pressed(['xr-standard-squeeze']),
            false,
            pressed(['xr-standard-thumbstick']),
            pressed([side === 'right' ? 'a-button' : 'x-button']),
            pressed([side === 'right' ? 'b-button' : 'y-button']),
          ],
          axes,
        };
      };
      const left = snapshot('left');
      const right = snapshot('right');
      const gripHeld = Boolean(left?.buttons[1] || right?.buttons[1]);
      const step = vrInputStep(this.vrInput, [left, right], {
        statScreenOpen: this.statModel.open,
        wheelOpen: this.wheelGroup !== null,
        leftHanded: this.settings.leftHanded,
        now: performance.now(),
      });
      this.vrInput = step.state;
      for (const action of step.actions) this.dispatchVrAction(action);
      if (gripHeld || this.vrPromptMode) return; // combos/prompt own the buttons
      const down = (pad: string, ids: string[]): boolean =>
        ids.some((id) => {
          try {
            return pads[pad]?.getButtonDown?.(id) === true;
          } catch {
            return false;
          }
        });
      if (down('right', ['a-button']) || down('left', ['x-button'])) {
        this.toggleStatScreen();
      }
      if (
        down('right', ['b-button', 'thumbstick-button', 'thumbstick']) ||
        down('left', ['y-button', 'thumbstick-button', 'thumbstick'])
      ) {
        this.toggleOverview();
      }
      // Snap turn: non-dominant stick flick when snap is enabled and
      // the wheel is closed (dominant stick cycles tools).
      if (this.settings.snapTurnDegrees > 0 && !this.wheelGroup) {
        const nonDominant = this.settings.leftHanded ? right : left;
        const x = nonDominant?.axes[2] ?? 0;
        if (Math.abs(x) > 0.85 && performance.now() - this.lastSnapAt > 350) {
          this.lastSnapAt = performance.now();
          const angle = ((this.settings.snapTurnDegrees * Math.PI) / 180) * (x > 0 ? -1 : 1);
          // Snap-turn the rig about its own origin (comfort), then the
          // session barrier-clamps the result.
          const player = this.world.player as unknown as { rotation?: { y: number } };
          if (player.rotation) player.rotation.y += angle;
          this.toast(`Snap turn ${this.settings.snapTurnDegrees}°.`);
        }
      }
    } catch {
      // No XR input this frame; clicking still works.
    }
  }

  private markTutorialStation(stationId: TutorialStationId): void {
    try {
      this.engine.tutorialAction?.(stationId);
    } catch {
      // Engine without tutorial support: practice still happened.
    }
  }

  /**
   * Invisible generous hit proxies for everything clickable that the
   * scene does not already own (items/ghosts/plates/tablet/panel).
   * Synced from state; positions follow sim positions each notify.
   */
  private syncProxies(state: GameState): void {
    const seen = new Set<string>();
    const ensure = (
      key: string,
      kind: ClickKind,
      vol: { w: number; h: number; d: number },
      x: number,
      y: number,
      z: number,
      onClick: () => void,
    ): void => {
      seen.add(key);
      let proxy = this.proxies.get(key);
      if (!proxy) {
        const group = new Group();
        const material = new MeshBasicMaterial({
          color: '#7fe7ff',
          transparent: true,
          opacity: 0,
          depthWrite: false,
        });
        material.userData.owned = true;
        group.add(voxelBox(material, vol.w, vol.h, vol.d, 0, 0, 0));
        const entity = this.makeClickable(group, onClick, (hovered) => {
          const current = this.proxies.get(key);
          if (current && this.elapsed >= current.flashUntil) {
            current.material.opacity = hovered ? 0.1 : 0;
          }
        });
        proxy = { entity, group, material, flashUntil: -1 };
        this.proxies.set(key, proxy);
        void kind;
      }
      proxy.group.position.set(x, y, z);
    };

    const baseFloor = baseFloorOf(state.rooms);
    const floorYOf = (floor: number): number => floorYOffset(floor, baseFloor);
    for (const m of state.monsters) {
      if (!m.alive) continue;
      const y =
        floorYOf(creatureFloor(m as typeof m & { floor?: number }, state.rooms, baseFloor)) + 0.85;
      ensure(
        `monster:${m.id}`,
        'monster',
        HIT_VOLUMES.creature,
        m.pos.x * CELL_SIZE,
        y,
        m.pos.z * CELL_SIZE,
        () => this.manipulateClick('monster', { id: m.id, roomId: m.roomId }),
      );
    }
    for (const intruder of state.intruders) {
      if (!intruder.alive) continue;
      const y =
        floorYOf(
          creatureFloor(intruder as typeof intruder & { floor?: number }, state.rooms, baseFloor),
        ) + 0.85;
      ensure(
        `adventurer:${intruder.id}`,
        'adventurer',
        HIT_VOLUMES.creature,
        intruder.pos.x * CELL_SIZE,
        y,
        intruder.pos.z * CELL_SIZE,
        () =>
          this.manipulateClick('adventurer', {
            id: intruder.id,
            roomId: intruder.roomId,
          }),
      );
    }
    // Plot drops: click reads/collects (manipulate kind 'drop').
    for (const drop of droppedItemsOf(state)) {
      ensure(
        `drop:${drop.id}`,
        'drop',
        { w: 1.35, h: 1.35, d: 1.35 },
        drop.pos.x * CELL_SIZE,
        floorYOf(drop.floor) + 0.62,
        drop.pos.z * CELL_SIZE,
        () => this.manipulateClick('drop', { id: drop.id, roomId: drop.roomId }),
      );
    }
    const trapSpots: ReadonlyArray<readonly [number, number]> = [
      [0, 0],
      [-0.95, -0.7],
      [0.95, 0.7],
      [0.95, -0.7],
      [-0.95, 0.7],
      [0, -1.25],
    ];
    for (const room of state.rooms) {
      const cx = room.x * CELL_SIZE;
      const cz = room.z * CELL_SIZE;
      const fy = floorYOf(roomFloor(room));
      if (room.traps > 0 && room.status === 'ready') {
        for (let i = 0; i < Math.min(room.traps, trapSpots.length); i++) {
          const [sx, sz] = trapSpots[i];
          ensure(
            `trap:${room.id}:${i}`,
            'trap',
            HIT_VOLUMES.trap,
            cx + sx * ROOM_SCALE,
            fy + 0.5,
            cz + sz * ROOM_SCALE,
            () => this.manipulateClick('trap', { roomId: room.id }),
          );
        }
      }
      if (room.kind === 'locked_gate' && room.status === 'ready') {
        ensure(
          `gate:${room.id}`,
          'gate',
          HIT_VOLUMES.gate,
          cx,
          fy + 1.9,
          cz - 1.55 * ROOM_SCALE,
          () => this.manipulateClick('gate', { roomId: room.id }),
        );
      }
      if (room.discovery && room.status === 'ready') {
        ensure(
          `discovery:${room.id}`,
          'discovery',
          HIT_VOLUMES.discovery,
          cx,
          fy + 1.1,
          cz - 1.1 * ROOM_SCALE,
          () => this.manipulateClick('discovery', { roomId: room.id }),
        );
      }
      if (room.status === 'ready' && room.kind !== 'entrance') {
        // Decoration corner (pillars/banners/torches live there): touch
        // it and the dungeon notices (resonance).
        ensure(
          `decoration:${room.id}`,
          'decoration',
          HIT_VOLUMES.decoration,
          cx + 2.2,
          fy + 1.5,
          cz - 2.2,
          () => this.manipulateClick('decoration', { roomId: room.id }),
        );
      }
      if ((room.kind as string) === 'tutorial') {
        const spots: ReadonlyArray<readonly [number, number]> = [
          [-1.2, -1.15],
          [0, -1.3],
          [1.2, -1.15],
          [-1.2, 1.15],
          [0, 1.3],
          [1.2, 1.15],
        ];
        TUTORIAL_STATIONS.forEach((stationId, i) => {
          const [sx, sz] = spots[i];
          ensure(
            `station:${stationId}`,
            'station',
            HIT_VOLUMES.station,
            cx + sx * ROOM_SCALE,
            fy + 1.1,
            cz + sz * ROOM_SCALE,
            () => this.practiceStation(stationId, room),
          );
        });
        if (this.tutorialTabletGroup) {
          this.tutorialTabletGroup.visible = true;
          this.tutorialTabletGroup.position.set(cx - 2.05, fy, cz + 1.9);
          this.tutorialTabletGroup.rotation.y = 0.65;
        }
      }
    }
    if (!state.rooms.some((r) => (r.kind as string) === 'tutorial')) {
      if (this.tutorialTabletGroup) this.tutorialTabletGroup.visible = false;
    }
    // Core + entrance (fixed arch at room (0,-2), centre z=-12).
    const anchor = this.coreAnchor();
    ensure(
      'core',
      'core',
      HIT_VOLUMES.core,
      anchor.x + CORE_OFFSET.x,
      anchor.y + CORE_OFFSET.y,
      anchor.z + CORE_OFFSET.z,
      () => this.manipulateClick('core', {}),
    );
    const entrance = state.rooms.find((r) => r.kind === 'entrance');
    if (entrance) {
      ensure(
        'entrance',
        'entrance',
        HIT_VOLUMES.entrance,
        entrance.x * CELL_SIZE,
        floorYOf(roomFloor(entrance)) + 2.1,
        entrance.z * CELL_SIZE - 1.82 * ROOM_SCALE,
        () => this.manipulateClick('entrance', { roomId: entrance.id }),
      );
    }
    for (const [key, proxy] of [...this.proxies]) {
      if (!seen.has(key)) {
        this.destroyGroup(proxy.entity, proxy.group);
        this.proxies.delete(key);
        const idx = this.clickables.findIndex((c) => c.entity === proxy.entity);
        if (idx >= 0) this.clickables.splice(idx, 1);
      }
    }
  }

  private flashProxy(key: string): void {
    const proxy = this.proxies.get(key);
    if (proxy) {
      proxy.flashUntil = this.elapsed + 0.45;
      proxy.material.opacity = 0.32;
    }
  }

  /**
   * One click on anything: tool-aware action from the matrix, executed
   * via engine.manipulate when present, else existing actions/feedback.
   * Always does something meaningful and says what happened.
   */
  private manipulateClick(kind: ManipulateKind, target: { id?: string; roomId?: string }): void {
    this.cue();
    const state = this.engine.getState();
    const action = clickActionFor(kind, this.tool);
    const flashKey =
      kind === 'core' || kind === 'entrance'
        ? kind
        : target.id
          ? `${kind}:${target.id}`
          : `${kind}:${target.roomId ?? ''}`;
    this.flashProxy(flashKey);
    if (target.roomId) this.lastRoomId = target.roomId;
    this.markTutorialStation('manipulate');
    this.noteAction(`manipulate_${kind}`, ['manipulate', kind], [kind]);

    // Locally-executed tool modifications.
    if (action === 'promote' && target.id) {
      const result = this.engine.promoteBoss(target.id);
      this.toast(result.message);
      this.refreshToolLabel(this.engine.getState());
      return;
    }
    if (action === 'speak-phrase') {
      this.speakPhrase(this.phraseIndex);
      return;
    }
    if (action === 'voice') {
      this.toggleVoice();
      return;
    }
    if (action === 'remove-trap' && target.roomId) {
      const result = this.engine.removeTrap(target.roomId);
      this.toast(result.message);
      return;
    }
    if (action === 'place-trap' && target.roomId) {
      const result = this.engine.placeTrap(target.roomId);
      this.toast(result.message);
      return;
    }
    if (action === 'fire-combine') {
      this.fireCombine(target.roomId ?? this.targetRoomId(state));
      return;
    }

    // Plot drop: read/collect via manipulate kind 'drop'; the toast
    // carries the plot text + party strength (engine message, or the
    // drop's own fields as fallback).
    if (kind === 'drop' && target.id) {
      const result = engineReadDrop(this.engine, target.id, target.roomId);
      if (result) {
        this.toast(result.message);
      } else {
        const drop = droppedItemsOf(state).find((d) => d.id === target.id);
        this.toast(
          drop
            ? `✉ ${drop.plotTitle || drop.name} — ${drop.plotText} (${drop.partyName}, threat ${drop.partyThreat}, strength ${drop.partyStrength})`
            : 'A dropped letter, already read and kept in the lore.',
        );
      }
      this.noteAction('read_drop', ['drop', 'lore'], ['drop']);
      this.refreshToolLabel(this.engine.getState());
      return;
    }

    // Engine contract.
    let result: { ok: boolean; message: string } | undefined;
    try {
      result = this.engine.manipulate?.({
        kind,
        id: target.id,
        roomId: target.roomId,
        action,
      });
    } catch {
      result = undefined;
    }
    if (result) {
      this.toast(result.message);
      this.refreshToolLabel(this.engine.getState());
      return;
    }

    // Fallbacks (engine without manipulate): still meaningful.
    const room = state.rooms.find((r) => r.id === target.roomId);
    switch (kind) {
      case 'monster': {
        const m = state.monsters.find((x) => x.id === target.id);
        this.toast(
          m
            ? `${m.name} the ${m.species} heeds you — guarding ${room?.name ?? 'its post'} (${m.deeds} deeds).`
            : 'Your monster stirs.',
        );
        break;
      }
      case 'adventurer': {
        const i = state.intruders.find((x) => x.id === target.id);
        this.toast(
          i
            ? `You mark ${i.name} (${i.role}) — ${i.emotionalState}. The walls whisper their name.`
            : 'You whisper into the dark.',
        );
        break;
      }
      case 'trap': {
        if (room && target.roomId) {
          const r =
            room.traps > 0
              ? this.engine.removeTrap(target.roomId)
              : this.engine.placeTrap(target.roomId);
          this.toast(r.message);
        }
        break;
      }
      case 'gate':
      case 'entrance':
        this.useVerb('gatekeeper');
        break;
      case 'room':
      case 'discovery':
        this.toast(
          room
            ? `${room.name}${room.discovery ? ` — ${room.discovery.replace(/_/g, ' ')}` : ''}${
                room.locked
                  ? isPermanentLock(room)
                    ? ' · 🔒 sealed'
                    : ' · 🔒 adventurers near — editable again when they move on'
                  : ''
              }. The dungeon tastes what it holds.`
            : 'The room hums under your attention.',
        );
        break;
      case 'drop':
        this.toast('A dropped letter rustles in the dark.');
        break;
      case 'core':
        this.toast('The Core pulses. Somewhere above, a surveyor looks up.');
        break;
      case 'item':
        if (target.id) this.toast(this.engine.absorbItem(target.id).message);
        break;
      case 'decoration':
        this.noteAction(
          'touch_decoration',
          ['touch', room?.kind ?? 'decoration'],
          [room?.kind ?? 'decoration'],
        );
        this.toast('You touch it. The dungeon notices what you linger on.');
        break;
    }
    this.refreshToolLabel(this.engine.getState());
  }

  /** Tutorial station click: practice the verb, check the station off. */
  private practiceStation(stationId: TutorialStationId, room: Room): void {
    this.cue();
    this.flashProxy(`station:${stationId}`);
    this.lastRoomId = room.id;
    let message: string | undefined;
    try {
      message = this.engine.tutorialAction?.(stationId)?.message;
    } catch {
      message = undefined;
    }
    switch (stationId) {
      case 'dig':
        this.setTool('dig');
        this.toast(message ?? 'DIG practice: click a glowing ghost cell to excavate.');
        break;
      case 'absorb': {
        const item = this.engine.getState().inventory[0];
        if (item) this.manipulateClick('item', { id: item.id });
        else this.toast(message ?? 'ABSORB practice: click an item prop by the Core to absorb it.');
        break;
      }
      case 'trap': {
        const current = this.engine.getState().rooms.find((r) => r.id === room.id);
        const result =
          current && current.traps > 0
            ? this.engine.removeTrap(room.id)
            : this.engine.placeTrap(room.id);
        this.toast(message ?? result.message);
        break;
      }
      case 'speak':
        this.speakPhrase(this.phraseIndex);
        break;
      case 'stat_screen':
        if (!this.statModel.open) this.toggleStatScreen();
        else this.toast(message ?? 'The ledger is already raised. Q/E pages it.');
        break;
      case 'manipulate':
        this.manipulateClick('decoration', { roomId: room.id });
        break;
    }
    this.refreshToolLabel(this.engine.getState());
  }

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

  private dialogueActive(state: GameState): boolean {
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
  private sampleBehavior(dt: number, time: number): void {
    if (dt <= 0) return;
    // Overview rig pose is a cutaway eye, not a body in the dungeon:
    // do not feed it to resonance (discrete actions still noteAction).
    if (this.overviewOn || this.overviewAnim) {
      this.prevGridX = null;
      this.prevGridZ = null;
      return;
    }
    const immersive = this.world.visibilityState.peek() !== VisibilityState.NonImmersive;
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
    let worldX = this.world.player.position.x;
    let worldZ = this.world.player.position.z;
    let height =
      1.6 +
      this.appliedPostureOffset +
      Math.min(0.9, Math.max(0, (this.world.player.position.y - this.appliedPostureOffset) * 0.12));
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
    if (!this.engine.observeBehavior) {
      this.pendingEvents = [];
      this.pendingActionTags = [];
      this.pendingInteractedTags = [];
      this.headMoveWindow = 0;
      this.interactionsWindow = 0;
      this.subSpotWindow = 0;
      return;
    }
    const state = this.engine.getState();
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
    const coreGridX = coreRoom?.x ?? 0;
    const coreGridZ = (coreRoom?.z ?? 0) + CORE_OFFSET.z / CELL_SIZE;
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
      this.elapsed - this.lastWalkAwayAt > 5
    ) {
      events.push('walk_away_mid_sentence');
      this.lastWalkAwayAt = this.elapsed;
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
    this.engine.observeBehavior({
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

  private buildToastLabel(): void {
    this.toastLabel = makeTextSprite('', {
      lineHeight: 0.18,
      maxWorldWidth: 3.0,
      wrapWidthPx: 760,
      depthTest: false,
      background: 'rgba(8, 20, 18, 0.82)',
      borderColor: 'rgba(89, 255, 192, 0.5)',
    });
    this.toastLabel.sprite.position.set(0, 2.35, 0.5);
    this.toastLabel.setOpacity(0);
    this.staticEntities.push(this.world.createTransformEntity(this.toastLabel.sprite));
  }

  /* ---------------------------------------------------------------- */
  /* Toast / audio                                                     */
  /* ---------------------------------------------------------------- */

  private toast(message: string): void {
    if (!message) return;
    if (this.opts.onToast) {
      this.opts.onToast(message);
    } else if (this.toastLabel) {
      this.toastLabel.setText(truncateText(message, 240));
      this.toastLabel.setOpacity(1);
      this.toastUntil = this.elapsed + 4.5;
    }
  }

  private cue(): void {
    this.opts.audio?.resume();
    this.opts.audio?.playCue('ui');
  }

  /* ---------------------------------------------------------------- */
  /* Tool logic                                                        */
  /* ---------------------------------------------------------------- */

  private get selectedBuild() {
    return BUILD_OPTIONS[this.buildIndex % BUILD_OPTIONS.length];
  }

  private get selectedMonster() {
    return MONSTER_OPTIONS[this.monsterIndex % MONSTER_OPTIONS.length];
  }

  private setTool(tool: ToolId): void {
    this.tool = tool;
    this.refreshToolLabel(this.engine.getState());
    this.refreshGhostLabels();
  }

  /**
   * Number-key tool selection (1-9). Pause (8) toggles time without
   * dropping the current tool. Pressing the current tool's key again
   * cycles its selection (dig/reshape room, spawn species, trap
   * place/remove, combine element, speak phrase), toggles voice, or
   * promotes the best monster overall.
   */
  private pressToolKey(tool: ToolId): void {
    this.cue();
    if (tool === 'pause') {
      this.togglePause();
      return;
    }
    if (tool === this.tool) {
      if (tool === 'voice') this.toggleVoice();
      else if (tool === 'promote') this.promoteBest(this.engine.getState());
      else this.cycleSelection(1);
      return;
    }
    this.setTool(tool);
    this.toast(this.toolHint(tool));
  }

  private togglePause(): void {
    const state = this.engine.getState();
    this.engine.setPaused(!state.paused);
    this.toast(state.paused ? 'The dungeon stirs again.' : 'Time holds its breath. (Paused)');
    this.refreshToolLabel(this.engine.getState());
  }

  private toolHint(tool: ToolId): string {
    const key = toolBinding(tool).display;
    switch (tool) {
      case 'dig':
        return `[${key}] DIG ${this.selectedBuild.name}: click a ghost footprint to excavate. Q/E room · R shape · [ ] floor.`;
      case 'trap':
        return `[${key}] TRAP: click a room floor to ${this.trapMode === 'add' ? 'place' : 'remove'} a trap. Q/E toggles place/remove.`;
      case 'spawn':
        return `[${key}] SPAWN ${this.selectedMonster.name}: click a room to spawn it there. Q/E chooses the species.`;
      case 'reshape':
        return `[${key}] RESHAPE into ${this.selectedBuild.name}: click an editable room (not 🔒 adventurers near). Q/E chooses the room.`;
      case 'combine': {
        const discovered = discoveredElementsOf(this.engine.getState());
        return discovered.length === 0
          ? `[${key}] COMBINE: nothing discovered yet — the dungeon has shown you no elements.`
          : `[${key}] COMBINE: Q/E chooses a discovered element, Enter adds it (up to 3), F fires at the pointed room or Core.`;
      }
      case 'speak':
        return `[${key}] SPEAK ${PHRASES[this.phraseIndex].label}: Q/E chooses the phrase, Enter/F whispers it.`;
      case 'voice':
        return `[${key}] VOICE: F starts/stops listening.`;
      case 'promote':
        return `[${key}] PROMOTE: click a room to promote its best monster, or F for the best overall.`;
      default:
        return '';
    }
  }

  private cycleSelection(dir: 1 | -1): void {
    const state = this.engine.getState();
    switch (this.tool) {
      case 'dig':
      case 'reshape':
        this.buildIndex = cycleIndex(this.buildIndex, dir, BUILD_OPTIONS.length);
        this.toast(
          `${this.selectedBuild.name} · ${this.selectedBuild.manaCost} mana · ${this.selectedBuild.dpCost} DP — ${this.selectedBuild.description}`,
        );
        this.refreshGhostLabels();
        this.syncGhosts(state);
        break;
      case 'spawn':
        this.monsterIndex = cycleIndex(this.monsterIndex, dir, MONSTER_OPTIONS.length);
        this.toast(
          `${this.selectedMonster.name} · ${this.selectedMonster.manaCost} mana · ${this.selectedMonster.dpCost} DP — ${this.selectedMonster.description}`,
        );
        break;
      case 'speak':
        this.phraseIndex = cycleIndex(this.phraseIndex, dir, PHRASES.length);
        this.toast(`SPEAK: ${PHRASES[this.phraseIndex].label} — Enter/F to whisper it.`);
        break;
      case 'combine': {
        const discovered = discoveredElementsOf(state);
        if (discovered.length === 0) {
          this.toast('COMBINE: no elements discovered yet. Absorb, delve, and listen.');
          break;
        }
        this.elementCursor = cycleDiscoveredCursor(discovered, this.elementCursor, dir);
        const highlighted = highlightedDiscovered(discovered, this.elementCursor);
        const element = COMBINE_ELEMENTS.find((e) => e.id === highlighted);
        if (element) {
          this.toast(
            `${element.name} · ${element.manaCost} mana · ${element.dpCost} DP — Enter adds it to the combo.`,
          );
        }
        break;
      }
      case 'trap':
        this.trapMode = this.trapMode === 'add' ? 'remove' : 'add';
        this.toast(
          this.trapMode === 'add'
            ? 'TRAP: click a room to place a trap.'
            : 'TRAP: click a room to remove a trap.',
        );
        break;
      case 'voice':
        this.toast('VOICE: F starts/stops listening.');
        break;
      case 'promote':
        this.toast('PROMOTE: click a room, or F for the best monster overall.');
        break;
      default:
        break;
    }
    this.refreshToolLabel(state);
  }

  /** Enter while COMBINE is selected: pick/unpick, or fire when full. */
  private addHighlightedElement(): void {
    const state = this.engine.getState();
    const discovered = discoveredElementsOf(state);
    if (discovered.length === 0) {
      this.toast('COMBINE: the dungeon has shown you no elements yet.');
      return;
    }
    const highlighted = highlightedDiscovered(discovered, this.elementCursor);
    const { pending, outcome } = togglePendingElement(
      this.selectedElements,
      highlighted,
      discovered,
    );
    if (outcome === 'full') {
      this.fireCombine(this.targetRoomId(state));
      return;
    }
    this.selectedElements = pending;
    const names = this.selectedElements
      .map((id) => COMBINE_ELEMENTS.find((e) => e.id === id)?.name ?? id)
      .join(' + ');
    this.toast(
      this.selectedElements.length === 0
        ? 'COMBINE: Q/E chooses a discovered element, Enter adds it.'
        : `Combining: ${names}. Enter adds more (up to 3), F fires, click a room to place it there.`,
    );
    this.refreshToolLabel(state);
  }

  /** Combine/verb target: last pointed room, else the Core chamber. */
  private targetRoomId(state: GameState): string {
    if (this.lastRoomId && state.rooms.some((r) => r.id === this.lastRoomId)) {
      return this.lastRoomId;
    }
    return coreRoomOf(state.rooms, state.coreRoomId)?.id ?? CORE_ROOM_ID;
  }

  private fireCombine(roomId?: string): void {
    const state = this.engine.getState();
    const discovered = discoveredElementsOf(state);
    // Never send undiscovered elements, even from a stale suggestion.
    this.selectedElements = prunePending(this.selectedElements, discovered);
    if (this.selectedElements.length === 0) {
      this.toast(
        discovered.length === 0
          ? 'COMBINE: no elements discovered yet — nothing to combine.'
          : 'COMBINE: Enter adds the highlighted element first (Q/E chooses).',
      );
      this.refreshToolLabel(state);
      return;
    }
    const elements = [...this.selectedElements];
    const result = this.engine.combine(elements, roomId ?? this.targetRoomId(state));
    if (result.ok) {
      const tags: string[] = ['combine'];
      for (const id of elements) {
        const el = COMBINE_ELEMENTS.find((e) => e.id === id);
        tags.push(id);
        if (el) tags.push(...el.tags);
      }
      this.noteAction('combine', tags, elements);
      this.selectedElements = [];
    }
    this.toast(
      result.ok && result.result ? `${result.result.name}! ${result.message}` : result.message,
    );
    this.refreshToolLabel(this.engine.getState());
  }

  /** F key: fire/toggle whatever the current tool does. */
  private fireTool(): void {
    this.cue();
    const state = this.engine.getState();
    switch (this.tool) {
      case 'combine':
        this.fireCombine(this.targetRoomId(state));
        break;
      case 'speak':
        this.speakPhrase(this.phraseIndex);
        break;
      case 'voice':
        this.toggleVoice();
        break;
      case 'promote':
        this.promoteBest(state);
        break;
      case 'pause':
        this.togglePause();
        break;
      default:
        this.toast(this.toolHint(this.tool));
        break;
    }
  }

  /** Enter key: confirm — add element, speak, or apply to pointed target. */
  private confirmTool(): void {
    this.cue();
    const state = this.engine.getState();
    switch (this.tool) {
      case 'combine':
        this.addHighlightedElement();
        break;
      case 'speak':
        this.speakPhrase(this.phraseIndex);
        break;
      case 'voice':
        this.toggleVoice();
        break;
      case 'promote':
        this.promoteBest(state, this.lastRoomId ?? undefined);
        break;
      case 'dig': {
        const ghost = this.hoveredGhostKey ? this.ghosts.get(this.hoveredGhostKey) : undefined;
        if (ghost) this.digAt(ghost.x, ghost.z, ghost.floor);
        else this.toast(this.toolHint('dig'));
        break;
      }
      case 'trap':
      case 'spawn':
      case 'reshape': {
        const room = state.rooms.find((r) => r.id === this.lastRoomId);
        if (room) this.applyToolToRoom(room);
        else this.toast(this.toolHint(this.tool));
        break;
      }
      default:
        this.toast(this.toolHint(this.tool));
        break;
    }
  }

  /**
   * Shift+1..5 resonant verbs. Locked or resting verbs are still sent to
   * the engine so its whispered rejection is what the player hears.
   * Vertical awareness and kinetic shockwave target the last pointed
   * room, else the Core chamber.
   */
  private useVerb(verbId: VerbId): void {
    this.cue();
    const state = this.engine.getState();
    const def = VERB_DEFS.find((d) => d.id === verbId);
    const targeted = verbId === 'vertical_awareness' || verbId === 'kinetic_shockwave';
    const result = this.engine.useResonanceVerb(
      verbId,
      targeted ? this.targetRoomId(state) : undefined,
    );
    if (result.ok) this.noteAction(`verb_${verbId}`, [verbId, 'resonance_verb'], []);
    this.toast(result.message || (def ? `${def.name}: ${def.hint}` : 'It stirs.'));
    this.refreshToolLabel(this.engine.getState());
  }

  private speakPhrase(index: number): void {
    this.markTutorialStation('speak');
    const phrase = PHRASES[index % PHRASES.length];
    const state = this.engine.getState();
    this.noteAction(
      this.dialogueActive(state) ? 'interrupt_dialogue' : 'speak',
      ['speak', phrase.id],
      ['intruder'],
    );
    this.toast(`You whisper: “${phrase.text}”`);
    // Prefer the active storylet's matching outcome; else freeform speech.
    const storylet = STORYLETS.find((s) => s.storylet_id === state.activeStoryletId);
    const outcome = storylet?.allowed_outcomes.find((o) => o.toLowerCase().includes(phrase.id));
    const pending = outcome
      ? this.engine.quickReply(outcome)
      : this.engine.submitPlayerInput(phrase.text);
    void pending.then((result) => {
      if (result.message) this.toast(result.message);
    });
  }

  private promoteBest(state: GameState, roomId?: string): void {
    const candidates = state.monsters
      .filter(
        (m) => m.alive && m.faction === 'dungeon' && !m.boss && (!roomId || m.roomId === roomId),
      )
      .sort((a, b) => b.deeds - a.deeds);
    if (candidates.length === 0) {
      this.toast(
        roomId
          ? 'No monster in that room to promote — spawn one and let it earn deeds.'
          : 'No monster to promote yet — spawn one and let it earn deeds.',
      );
      return;
    }
    const best = candidates[0];
    const result = this.engine.promoteBoss(best.id);
    if (result.ok) this.noteAction('promote', ['promote', best.species], [best.species]);
    this.toast(result.message);
    this.refreshToolLabel(this.engine.getState());
  }

  private toggleVoice(): void {
    // Session owns push-to-talk (hold T / mic button); the VOICE tool
    // delegates there so there is only ever one recognizer.
    if (this.opts.onVoiceToggle) {
      this.opts.onVoiceToggle();
      return;
    }
    if (this.voice?.isListening) {
      this.voice.stop();
      this.toast('Voice rests. The dungeon listens to the walls instead.');
      return;
    }
    if (!this.voice) this.voice = new VoiceInput();
    if (!this.voice.isSupported()) {
      this.toast(
        'Voice is not supported in this browser — use the whisper box or SPEAK phrases (6).',
      );
      return;
    }
    const result = this.voice.start(
      () => undefined,
      (transcript) => {
        this.toast(`You whisper: “${transcript}”`);
        this.noteAction(
          this.dialogueActive(this.engine.getState()) ? 'interrupt_dialogue' : 'speak',
          ['speak', 'voice'],
          ['intruder'],
        );
        void this.engine.submitPlayerInput(transcript).then((res) => {
          if (res.message) this.toast(res.message);
        });
      },
      (error) => {
        this.toast(
          error.kind === 'not-allowed'
            ? 'Microphone denied — voice stays off. The whisper box still works.'
            : 'The dungeon could not hear that.',
        );
      },
    );
    if (result.ok) this.toast('Listening… speak, Core. (7/F stops)');
    else if (result.error.kind === 'unsupported') {
      this.toast('Voice is not supported in this browser — use the whisper box.');
    }
    this.refreshToolLabel(this.engine.getState());
  }

  /* ---------------------------------------------------------------- */
  /* Room plates                                                       */
  /* ---------------------------------------------------------------- */

  private syncPlates(state: GameState): void {
    const baseFloor = baseFloorOf(state.rooms);
    const seen = new Set<string>();
    for (const room of state.rooms) {
      seen.add(room.id);
      const cells = roomCells(room);
      const signature = `${roomFloor(room)}|${cells.map((c) => `${c.x},${c.z}`).join(';')}`;
      let plate = this.plates.get(room.id);
      if (!plate) {
        const group = new Group();
        const material = new MeshBasicMaterial({
          color: '#7fe7ff',
          transparent: true,
          opacity: 0.035,
          depthWrite: false,
        });
        material.userData.owned = true;
        const entity = this.makeClickable(
          group,
          () => {
            const current = this.plates.get(room.id);
            if (current) this.applyToolToRoom(current.room);
          },
          (hovered) => {
            if (hovered) this.lastRoomId = room.id;
          },
        );
        plate = { entity, group, material, room, flashUntil: -1, signature: '' };
        this.plates.set(room.id, plate);
      }
      plate.room = room;
      plate.group.position.set(
        room.x * CELL_SIZE,
        floorYOffset(roomFloor(room), baseFloor),
        room.z * CELL_SIZE,
      );
      if (plate.signature !== signature) {
        plate.signature = signature;
        // Thin floor plates over every footprint cell: item props and
        // ghost cells float above them, so their rays land first; the
        // plates catch room clicks anywhere in the footprint.
        while (plate.group.children.length > 0) {
          plate.group.remove(plate.group.children[0]);
        }
        for (const cell of cells) {
          plate.group.add(
            voxelBox(
              plate.material,
              5.6,
              0.04,
              5.6,
              (cell.x - room.x) * CELL_SIZE,
              0.02,
              (cell.z - room.z) * CELL_SIZE,
            ),
          );
        }
      }
    }
    for (const [id, plate] of [...this.plates]) {
      if (!seen.has(id)) {
        this.destroyGroup(plate.entity, plate.group);
        this.plates.delete(id);
        const idx = this.clickables.findIndex((c) => c.entity === plate.entity);
        if (idx >= 0) this.clickables.splice(idx, 1);
      }
    }
  }

  private applyToolToRoom(room: Room): void {
    this.cue();
    this.lastRoomId = room.id;
    if (room.status === 'excavating') {
      this.toast(
        `Still excavating ${room.name} — ${Math.ceil(room.buildRemaining)}s of digging left.`,
      );
      return;
    }
    const editTools: ToolId[] = ['dig', 'trap', 'spawn', 'reshape', 'combine'];
    if (editTools.includes(this.tool)) {
      // Derived lock: roomEditable is the authority; room.locked is
      // the live mirror. Rooms deeper than every adventurer stay
      // editable, and everything unlocks when they leave.
      const editable = engineRoomEditable(this.engine, room.id);
      const blocked = editable ? !editable.editable : room.locked;
      if (blocked) {
        const plate = this.plates.get(room.id);
        if (plate) plate.flashUntil = this.elapsed + 0.7;
        this.toast(
          editable?.reason ??
            room.lockReason ??
            (isPermanentLock(room)
              ? `🔒 ${room.name} is sealed and can never be edited.`
              : `🔒 Adventurers near ${room.name} — edit it again once they move deeper or leave.`),
        );
        return;
      }
    }
    if (this.tool === 'speak' || this.tool === 'voice' || this.tool === 'pause') {
      // Plain room click with a non-edit tool: harvest/inspect it.
      this.manipulateClick('room', { roomId: room.id });
      return;
    }
    switch (this.tool) {
      case 'dig':
        this.manipulateClick('room', { roomId: room.id });
        break;
      case 'trap': {
        const result =
          this.trapMode === 'add'
            ? this.engine.placeTrap(room.id)
            : this.engine.removeTrap(room.id);
        if (result.ok) {
          this.markTutorialStation('trap');
          this.noteAction(
            this.trapMode === 'add' ? 'place_trap' : 'remove_trap',
            ['trap', room.kind],
            [room.kind],
          );
        }
        this.toast(result.message);
        break;
      }
      case 'spawn': {
        const result = this.engine.spawnMonster(this.selectedMonster.species, room.id);
        if (result.ok)
          this.noteAction('spawn', ['spawn', this.selectedMonster.species], [room.kind]);
        this.toast(result.message);
        break;
      }
      case 'reshape': {
        const result = this.engine.repurposeRoom(room.id, this.selectedBuild.id);
        if (result.ok)
          this.noteAction('reshape', ['reshape', this.selectedBuild.kind], [room.kind]);
        this.toast(result.message);
        break;
      }
      case 'combine':
        this.fireCombine(room.id);
        break;
      case 'promote':
        this.promoteBest(this.engine.getState(), room.id);
        break;
    }
  }

  /* ---------------------------------------------------------------- */
  /* Ghost dig cells                                                   */
  /* ---------------------------------------------------------------- */

  /**
   * Ghost dig cells on the FOCUS floor only ([ ] shifts it). Each
   * ghost previews the exact multi-cell footprint from
   * footprintFor/canBuildAt for the current reroll seed (R re-rolls),
   * with area-scaled costs in the hover label.
   */
  private syncGhosts(state: GameState): void {
    const baseFloor = baseFloorOf(state.rooms);
    const floor = this.viewFloor;
    const opts = { floor, reroll: this.rerollSeed };
    const candidates = engineCandidates(this.engine, floor, baseFloor);
    const seen = new Set<string>();
    for (const candidate of candidates) {
      const key = `${floor}:${candidate.x},${candidate.z}`;
      seen.add(key);
      const check = engineCanBuild(
        this.engine,
        this.selectedBuild.id,
        candidate.x,
        candidate.z,
        opts,
      );
      const footprint = engineFootprint(
        this.engine,
        this.selectedBuild.id,
        candidate.x,
        candidate.z,
        opts,
        check,
      );
      const footprintKey = `${footprint.cells.map((c) => `${c.x},${c.z}`).join(';')}|${check.ok ? 1 : 0}`;
      let ghost = this.ghosts.get(key);
      if (!ghost) {
        const group = new Group();
        group.position.set(
          candidate.x * CELL_SIZE,
          floorYOffset(floor, baseFloor),
          candidate.z * CELL_SIZE,
        );
        const material = new MeshBasicMaterial({
          color: '#57d977',
          transparent: true,
          opacity: 0.15,
          depthWrite: false,
        });
        material.userData.owned = true;
        const cellsGroup = new Group();
        group.add(cellsGroup);
        const crystal = voxelCone(
          colorMaterial(HINT_COLORS[candidate.hint.kind], { basic: true }),
          0.33,
          0.93,
          0,
          2.35,
          0,
        );
        crystal.rotation.x = Math.PI; // point down at the dig site
        group.add(crystal);
        const label = makeTextSprite('', {
          lineHeight: 0.24,
          maxWorldWidth: 3.4,
          borderColor: HINT_COLORS[candidate.hint.kind],
        });
        label.sprite.position.set(0, 3.5, 0);
        group.add(label.sprite);
        const entity = this.makeClickable(
          group,
          () => this.digAt(candidate.x, candidate.z, floor),
          (hovered) => {
            if (hovered) this.hoveredGhostKey = key;
            else if (this.hoveredGhostKey === key) this.hoveredGhostKey = null;
            const current = this.ghosts.get(key);
            if (current) {
              current.hovered = hovered;
              this.refreshGhostLabel(current);
            }
          },
        );
        ghost = {
          entity,
          group,
          material,
          crystal,
          label,
          x: candidate.x,
          z: candidate.z,
          floor,
          hint: candidate.hint,
          ok: check.ok,
          message: check.message,
          hovered: false,
          phase: phaseFor(key),
          cellsGroup,
          footprintKey: '',
          cellCount: 1,
        };
        this.ghosts.set(key, ghost);
      }
      ghost.hint = candidate.hint;
      ghost.ok = check.ok;
      ghost.message = check.message;
      ghost.cellCount = footprint.cells.length;
      ghost.shapeId = footprint.shapeId;
      ghost.manaCost = footprint.manaCost ?? check.manaCost;
      ghost.dpCost = footprint.dpCost ?? check.dpCost;
      ghost.material.color.set(check.ok ? '#57d977' : '#ff4455');
      if (ghost.footprintKey !== footprintKey) {
        ghost.footprintKey = footprintKey;
        while (ghost.cellsGroup.children.length > 0) {
          ghost.cellsGroup.remove(ghost.cellsGroup.children[0]);
        }
        // Exact footprint: one translucent cell + top frame per cell.
        for (const cell of footprint.cells) {
          const ox = (cell.x - candidate.x) * CELL_SIZE;
          const oz = (cell.z - candidate.z) * CELL_SIZE;
          ghost.cellsGroup.add(voxelBox(ghost.material, 5.2, 1.65, 5.2, ox, 0.83, oz));
          ghost.cellsGroup.add(voxelBox(ghost.material, 5.3, 0.13, 0.2, ox, 1.7, oz - 2.55));
          ghost.cellsGroup.add(voxelBox(ghost.material, 5.3, 0.13, 0.2, ox, 1.7, oz + 2.55));
          ghost.cellsGroup.add(voxelBox(ghost.material, 0.2, 0.13, 5.3, ox - 2.55, 1.7, oz));
          ghost.cellsGroup.add(voxelBox(ghost.material, 0.2, 0.13, 5.3, ox + 2.55, 1.7, oz));
        }
      }
      this.refreshGhostLabel(ghost);
    }
    for (const [key, ghost] of [...this.ghosts]) {
      if (!seen.has(key)) {
        this.destroyGroup(ghost.entity, ghost.group);
        this.ghosts.delete(key);
        if (this.hoveredGhostKey === key) this.hoveredGhostKey = null;
        const idx = this.clickables.findIndex((c) => c.entity === ghost.entity);
        if (idx >= 0) this.clickables.splice(idx, 1);
      }
    }
  }

  private refreshGhostLabels(): void {
    for (const ghost of this.ghosts.values()) this.refreshGhostLabel(ghost);
  }

  private refreshGhostLabel(ghost: GhostVisual): void {
    const pips = Math.round(Math.min(1, Math.max(0, ghost.hint.strength)) * 3);
    const pipText = '●'.repeat(pips) + '○'.repeat(3 - pips);
    if (ghost.hovered) {
      const build = this.selectedBuild;
      const mana = ghost.manaCost ?? build.manaCost;
      const dp = ghost.dpCost ?? build.dpCost;
      ghost.label.setText(
        `${build.name} · ${mana}M ${dp}DP · ${ghost.cellCount} cells${ghost.shapeId ? ` · ${ghost.shapeId}` : ''}\n${ghost.hint.label} ${pipText} · floor ${ghost.floor}\n${
          ghost.ok ? 'Click to excavate · R re-rolls shape' : truncateText(ghost.message, 64)
        }`,
      );
    } else {
      ghost.label.setText(`${ghost.hint.label} ${pipText}`);
    }
  }

  private digAt(x: number, z: number, floor: number = this.viewFloor): void {
    this.cue();
    const result = engineBuild(this.engine, this.selectedBuild.id, x, z, {
      floor,
      reroll: this.rerollSeed,
    });
    if (result.ok) {
      if (result.roomId) this.lastRoomId = result.roomId;
      this.markTutorialStation('dig');
      this.noteAction('dig', ['dig', this.selectedBuild.kind, 'loose_rocks'], ['loose_rocks']);
    }
    const hintText = result.hint ? ` ${result.hint.label}.` : '';
    this.toast(`${result.message}${result.ok ? hintText : ''}`);
    if (result.ok && this.tool !== 'dig') this.setTool('dig');
  }

  /* ---------------------------------------------------------------- */
  /* Tool label refresh                                                */
  /* ---------------------------------------------------------------- */

  /**
   * The one in-world feedback label near the Core: current tool +
   * selection + cost + pending combo, awake verbs by name, and the Core
   * glow in words (never numbers for resonance/emission). Also keeps the
   * combine selection honest: pending elements are pruned to discovered
   * ones, the cursor is clamped, and a resonance-suggested combo is
   * preselected once — discovered elements only, never named otherwise.
   */
  private refreshToolLabel(state: GameState): void {
    const discovered = discoveredElementsOf(state);
    this.selectedElements = prunePending(this.selectedElements, discovered);
    if (discovered.length > 0) {
      this.elementCursor =
        ((this.elementCursor % discovered.length) + discovered.length) % discovered.length;
    } else {
      this.elementCursor = 0;
    }

    const suggested = resonanceOf(state)?.suggestedCombo ?? null;
    const suggestedKey = suggested ? suggested.join(',') : '';
    if (suggestedKey !== this.lastSuggestedKey) {
      this.lastSuggestedKey = suggestedKey;
      if (suggested && suggested.length > 0 && this.selectedElements.length === 0) {
        const ids = prunePending(
          suggested
            .map((id) => COMBINE_ELEMENTS.find((e) => e.id === id || e.name === id)?.id)
            .filter((id): id is string => !!id),
          discovered,
        );
        if (ids.length > 0) {
          this.selectedElements = ids;
          const names = ids
            .map((id) => COMBINE_ELEMENTS.find((e) => e.id === id)?.name ?? id)
            .join(' + ');
          this.toast(`The dungeon dreams of ${names}… COMBINE (5, then F), if you agree.`);
        }
      }
    }

    if (!this.toolLabel) return;
    const toolName = TOOL_NAMES[this.tool];
    const key = toolBinding(this.tool).display;
    const build = this.selectedBuild;
    const monster = this.selectedMonster;
    let selection: string;
    let hint: string;
    switch (this.tool) {
      case 'dig':
        selection = `${build.name} · ${build.manaCost}M ${build.dpCost}DP`;
        hint = 'Click a ghost footprint · Q/E room · R shape';
        break;
      case 'trap':
        selection =
          this.trapMode === 'add'
            ? `Place trap · ${TRAP_MANA_COST}M ${TRAP_DP_COST}DP`
            : 'Remove trap · salvages mana';
        hint = 'Click a room · Q/E place/remove';
        break;
      case 'spawn':
        selection = `${monster.name} · ${monster.manaCost}M ${monster.dpCost}DP`;
        hint = 'Click a room · Q/E species';
        break;
      case 'reshape':
        selection = `→ ${build.name} · ${build.manaCost}M ${build.dpCost}DP`;
        hint = 'Click an editable room · Q/E room';
        break;
      case 'combine': {
        const undiscovered = COMBINE_ELEMENTS.length - discovered.length;
        if (discovered.length === 0) {
          selection = 'No elements discovered yet';
          hint = `The dungeon has shown you nothing · undiscovered: ${undiscovered}`;
        } else {
          const highlighted = highlightedDiscovered(discovered, this.elementCursor);
          const element = COMBINE_ELEMENTS.find((e) => e.id === highlighted);
          const pendingNames = this.selectedElements
            .map((id) => COMBINE_ELEMENTS.find((e) => e.id === id)?.name ?? id)
            .join(' + ');
          const pendingCost = this.selectedElements.reduce(
            (sum, id) => {
              const el = COMBINE_ELEMENTS.find((e) => e.id === id);
              return {
                mana: sum.mana + (el?.manaCost ?? 0),
                dp: sum.dp + (el?.dpCost ?? 0),
              };
            },
            { mana: 0, dp: 0 },
          );
          selection = element
            ? `▸ ${element.name} · ${element.manaCost}M ${element.dpCost}DP`
            : '—';
          hint =
            this.selectedElements.length > 0
              ? `Pending: ${pendingNames} · ${pendingCost.mana}M ${pendingCost.dp}DP · F fires · undiscovered: ${undiscovered}`
              : `Q/E element · Enter adds · undiscovered: ${undiscovered}`;
        }
        break;
      }
      case 'speak':
        selection = `${PHRASES[this.phraseIndex].label} phrase`;
        hint = 'Q/E phrase · Enter/F whisper';
        break;
      case 'voice':
        selection = this.voice?.isListening ? 'Listening…' : 'Silent';
        hint = 'hold T push-to-talk · F toggles';
        break;
      case 'pause':
        selection = state.paused ? 'Time held' : 'Time flowing';
        hint = '8 or Space pauses';
        break;
      case 'promote': {
        const best = state.monsters
          .filter((m) => m.alive && m.faction === 'dungeon' && !m.boss)
          .sort((a, b) => b.deeds - a.deeds)[0];
        selection = best ? `${best.name} · ${best.deeds} deeds` : 'No candidate yet';
        hint = 'Click a room · F best overall';
        break;
      }
    }
    const resonance = resonanceOf(state);
    const awake = VERB_DEFS.filter((d) => resonance?.unlockedVerbs.includes(d.id)).map(
      (d) => `${d.display} ${d.name.toLowerCase()}`,
    );
    const glow = emissionWord(emissionFactor(state.manaEmission, state.mana));
    const paused = state.paused ? ' · ⏸ PAUSED' : '';
    const level = dungeonLevelOf(state);
    const gate = bossGateOf(state);
    const floorLine =
      `Floor ${this.viewFloor} ([ ] shift · M ${this.overviewOn ? 'return' : 'whole dungeon'} · R shape)` +
      (level !== undefined ? ` · ⬆ LV ${level}` : '') +
      (gate?.required
        ? ` · 👑 B boss room for floor ${gate.nextFloor ?? ''}`
        : gate?.bossRoomId
          ? ' · 👑 N stair down'
          : '');
    this.toolLabel.setText(
      `[${key}] ${toolName} · ${selection}${paused}\n${hint}\nCore ${glow}` +
        (awake.length > 0 ? ` · verbs awake: ${awake.join(', ')}` : '') +
        `\n${floorLine}` +
        '\nTab/G stat screen · click anything to manipulate it',
    );
  }

  /* ---------------------------------------------------------------- */
  /* Desktop keys / wheel (bindings from KEYMAP)                       */
  /* ---------------------------------------------------------------- */

  private handleKey(event: KeyboardEvent, down: boolean): void {
    if (this.bodyMode) return; // session owns body-mode keys
    const target = event.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
    ) {
      return;
    }
    // Held keys first: crouch (C), pan (WASD/arrows), Shift pan-fast.
    if (event.code === 'KeyC') {
      this.crouchHeld = down;
      if (down && !event.repeat) this.noteAction('crouch', ['crouch'], []);
      return;
    }
    const panKeys = [
      'KeyW',
      'KeyA',
      'KeyS',
      'KeyD',
      'ArrowUp',
      'ArrowDown',
      'ArrowLeft',
      'ArrowRight',
    ];
    if (panKeys.includes(event.code) || event.code === 'ShiftLeft' || event.code === 'ShiftRight') {
      const held = event.code === 'ShiftLeft' || event.code === 'ShiftRight' ? 'Shift' : event.code;
      if (down) this.heldKeys.add(held);
      else this.heldKeys.delete(held);
      if (event.code.startsWith('Arrow')) event.preventDefault();
      // Shift keydown alone is not an action; Shift+digit arrives as the
      // digit's own keydown with shiftKey set, handled below.
      if (panKeys.includes(event.code)) return;
      if (!down) return;
    }
    // Push-to-talk: hold T (V stays jump). Edges only, no repeat.
    if (event.code === 'KeyT') {
      if (!event.repeat) {
        this.opts.onSessionKey?.(down ? 'voice-ptt-down' : 'voice-ptt-up');
      }
      return;
    }
    if (!down || event.repeat) return;
    if (event.code === 'KeyV') {
      if (this.hopT < 0) {
        this.hopT = 0;
        this.noteAction('jump', ['jump'], []);
      }
      return;
    }
    const binding = bindingForKey(event.code, event.shiftKey);
    if (!binding) return;
    if (
      binding.id === 'mode-menu' ||
      binding.id === 'possess-accept' ||
      binding.id === 'possess-decline'
    ) {
      this.cue();
      this.opts.onSessionKey?.(binding.id);
      return;
    }
    switch (binding.id) {
      case 'stat-screen':
        event.preventDefault(); // Tab must not move browser focus
        this.toggleStatScreen();
        break;
      case 'zoom-out':
        this.toggleOverview();
        break;
      case 'reroll-shape':
        this.rerollShape();
        break;
      case 'floor-up':
        event.preventDefault();
        this.shiftFloor(-1);
        break;
      case 'floor-down':
        event.preventDefault();
        this.shiftFloor(1);
        break;
      case 'designate-boss':
        this.designateBoss();
        break;
      case 'save-game':
        this.cue();
        this.opts.onSaveRequest?.();
        this.toast('The dungeon remembers. (Saved)');
        break;
      case 'comfort':
        this.cue();
        this.cycleComfort();
        break;
      case 'guild-accept': {
        this.cue();
        const offered = this.engine.getState().contracts.find((c) => c.status === 'offered');
        this.toast(
          offered
            ? this.engine.acceptContract(offered.id).message
            : 'No contract on the board. Standing and discovery bring offers.',
        );
        break;
      }
      case 'guild-bribe':
        this.cue();
        this.toast(this.engine.guildAction('bribe', 50).message);
        break;
      case 'guild-impress':
        this.cue();
        this.toast(this.engine.guildAction('impress').message);
        break;
      case 'merchant-buy': {
        this.cue();
        const offer = this.engine.getState().merchantOffers[0];
        this.toast(
          offer
            ? this.engine.merchantBuy(offer.id).message
            : 'No merchant at the entrance. Omens warn of visits.',
        );
        break;
      }
      case 'continue-ending':
        this.cue();
        this.toast(this.engine.continueAfterEnding().message);
        break;
      case 'build-stair':
        this.buildStair();
        break;
      case 'cycle-prev':
        this.cue();
        if (this.statModel.open) {
          this.statModel.turnPage(-1);
          this.drawStatPanel();
        } else {
          this.cycleSelection(-1);
        }
        break;
      case 'cycle-next':
        this.cue();
        if (this.statModel.open) {
          this.statModel.turnPage(1);
          this.drawStatPanel();
        } else {
          this.cycleSelection(1);
        }
        break;
      case 'fire':
        this.fireTool();
        break;
      case 'confirm':
        this.confirmTool();
        break;
      case 'pause':
        event.preventDefault();
        this.cue();
        this.togglePause();
        break;
      case 'remove-element': {
        event.preventDefault();
        if (this.tool === 'combine' && this.selectedElements.length > 0) {
          this.cue();
          this.selectedElements = this.selectedElements.slice(0, -1);
          this.refreshToolLabel(this.engine.getState());
        }
        break;
      }
      case 'cancel':
        this.cue();
        if (this.statModel.open) this.toggleStatScreen();
        else if (this.voice?.isListening) this.toggleVoice();
        else if (this.selectedElements.length > 0) {
          this.selectedElements = [];
          this.toast('Combo cleared. The elements settle back into the dark.');
          this.refreshToolLabel(this.engine.getState());
        }
        break;
      default:
        if (binding.kind === 'tool' && binding.tool) {
          this.pressToolKey(binding.tool);
        } else if (binding.kind === 'verb' && binding.verb) {
          this.useVerb(binding.verb);
        }
        break;
    }
  }

  private handleWheel(event: WheelEvent): void {
    if (this.world.visibilityState.peek() !== VisibilityState.NonImmersive) return;
    const target = event.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
    event.preventDefault();
    const pos = this.world.player.position;
    const dir = event.deltaY > 0 ? 1 : -1; // wheel down = pull back / rise
    if (this.overviewOn && this.overviewFrame && !this.overviewAnim) {
      // Overview: wheel dollies the cutaway eye toward/away from centre.
      this.overviewScale = Math.min(
        1.8,
        Math.max(0.45, this.overviewScale * (dir > 0 ? 1.12 : 0.89)),
      );
      const { center, eye } = this.overviewFrame;
      pos.set(
        center.x + (eye.x - center.x) * this.overviewScale,
        center.y + (eye.y - center.y) * this.overviewScale,
        center.z + (eye.z - center.z) * this.overviewScale,
      );
      this.appliedRigY = pos.y;
      return;
    }
    if (this.overviewAnim || this.bodyMode) return;
    this.wheelLift = Math.min(10, Math.max(0, this.wheelLift + dir * 0.6));
    const clamped = clampToBounds({ x: pos.x, y: pos.y, z: pos.z + dir * 0.8 }, this.bounds());
    pos.x = clamped.x;
    pos.z = clamped.z;
  }
}
