/**
 * InWorldControls: edit the dungeon from inside the dungeon.
 *
 * Desktop is keyboard-first (KEYMAP in keymap.ts; help lives in the
 * flat-page overlay/README). VR needs no keyboard and no placards,
 * and NOTHING floats in front of the eyes (Joseph, 2027-01-01):
 * objective, mode/resources and toasts live on a Rec Room-style
 * wrist watch (raise/rotate the off-hand wrist to read), hover
 * boxes sit at the ray touch point, and on-demand panels (ledger,
 * save choice, test report) open once at a low-periphery anchor.
 * Movement is the Rec Room scheme: hold A/X to cast the teleport
 * arc, release to blink; off-hand stick walks (teleport/walk/both
 * comfort setting, click = sprint); dominant stick sideways
 * snap/smooth-turns, flick down = 180°; trigger is the contextual
 * verb; holding the off-hand grip summons the watch wheel
 * (modes/verbs/elements/phrases/guild/prestige/comfort, plus
 * ledger + overview); B/Y toggles overview; double-click stick
 * pauses. See vrControls.ts / comfortUi.ts for the pure logic.
 *
 * Combine is discovery-gated: only state.discoveredElements are
 * selectable, pending combos cap at 3, undiscovered elements are
 * never named. Floors/shapes/overview: [ ] shifts the focus floor
 * (ghosts/digging follow), R re-rolls dig shapes (each ghost also
 * auto-searches a diggable shape), B designates the boss room, N
 * builds its stair, M toggles the whole-dungeon overview cutaway.
 *
 * Total Behavioral Resonance: this module also runs the behavior
 * sampler and calls engine.observeBehavior() ~4x/sec. Feedback is
 * diegetic plus small wrist/hover/contextual prompts; no numeric
 * resonance/emission readout and no giant instruction signs.
 */
import {
  Box3,
  type Entity,
  Group,
  Hovered,
  type Mesh,
  MeshBasicMaterial,
  PokeInteractable,
  Pressed,
  Quaternion,
  RayInteractable,
  Vector3,
  VisibilityState,
  type World,
} from '@iwsdk/core';
import { BUILD_OPTIONS, COMBINE_ELEMENTS, MONSTER_OPTIONS } from '../game/catalog.js';
import { STORYLETS } from '../game/data.js';
import { TRAP_DP_COST, TRAP_MANA_COST } from '../game/engine.js';
import {
  levelScaledCosts,
  levelScaledDpCost,
  levelScaledManaCost,
  PRESTIGE_CATALOG,
  prestigeNextCost,
  prestigeTier,
} from '../game/prestige.js';
import {
  adjustHeight,
  adjustLabelScale,
  adjustVolume,
  type ComfortSettings,
  cycleSnapTurn,
  DEFAULT_SETTINGS,
  locomotionAllowsTeleport,
  locomotionAllowsWalk,
  nextLocomotionMode,
} from '../game/settings.js';
import { CORE_ROOM_ID, type GameEngine, type GameState, type Room } from '../game/types.js';
import {
  affordabilityText,
  arrivalWarning,
  contextualRoomMenu,
  costText,
  emissionMeter,
  explainRefusal,
  isUnlocked,
  objectiveFor,
  partyIntentLabel,
  plainText,
  resonanceNearUnlock,
  roomPurpose,
  unlocksFor,
  villageDecision,
} from '../game/ux.js';
import {
  FACING_STEP_DEGREES,
  facingStep,
  findArcLanding,
  type LandingResult,
  sampleArc,
  teleportButtonGesture,
} from './arcTeleport.js';
import {
  ArcTeleportVisual,
  controllerGripPose,
  controllerRayPose,
  pulseHaptics,
} from './arcTeleportVisual.js';
import type { DungeonAudio } from './audio.js';
import { BehaviorSampler } from './behaviorSampler.js';
import { lowPeripheryAnchor, walkVelocity, watchRaised } from './comfortUi.js';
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
  type Clickable,
  discoveredElementsOf,
  type GhostVisual,
  HINT_COLORS,
  PHRASES,
  type PlateVisual,
  type ProxyVisual,
  TOOL_NAMES,
  VERB_DEFS,
  type WallVisual,
} from './controlsData.js';
import { CORE_CRYSTAL_HEIGHT, CORE_WALL_STANDOFF, computeCoreMount } from './coreMount.js';
import { anchorAtHitPoint, rayBoxHit, smoothAnchor } from './descriptionBox.js';
import {
  chooseGhostReroll,
  ghostHoverLabel,
  ghostIdleLabel,
  ghostVisualState,
  proxyHoverLabel,
  roomHoverLabel,
  vrContextPrompt,
  wallHoverLabel,
  wristChipLabel,
} from './editAffordances.js';
import { headObject } from './headPose.js';
import { type FeedbackAction, feedbackFor } from './juice.js';
import {
  bindingForKey,
  cycleDiscoveredCursor,
  cycleIndex,
  emissionFactor,
  emissionWord,
  highlightedDiscovered,
  prunePending,
  type ToolId,
  togglePendingElement,
  toolBinding,
  type VerbId,
} from './keymap.js';
import { disposeLabelsIn, makeTextSprite, type TextSprite, truncateText } from './labels.js';
import { LedgerVisuals } from './ledgerVisuals.js';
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
  SEATED_DROP_M,
  STAT_PANEL_DISTANCE,
  VILLAGE_OVERVIEW_CELLS,
  WHEEL_RADIUS,
  type WorldBounds,
} from './modes.js';
import { type DungeonFrame, frameDungeon } from './overview.js';
import {
  CELL_SIZE,
  coreRoomOf,
  HIT_VOLUMES,
  PAN_SPEED,
  PAN_SPEED_FAST,
  ROOM_SCALE,
} from './scale.js';
import { copyReportText, currentBuildId, type SessionLog } from './sessionLog.js';
import { teleportSurfaces } from './teleportSurfaces.js';
import {
  initialQuickTurnState,
  initialTurnState,
  type QuickTurnState,
  quickTurnStep,
  rotateRigAroundHead,
  type TurnState,
  turnStep,
} from './turning.js';
import { VoiceInput } from './voice.js';
import { disposeObject, phaseFor, voxelBox, voxelCone } from './voxel.js';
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
import { computeWallTargets, type WallTarget, wallGhostKey } from './wallTargets.js';

export interface InWorldControlsOptions {
  onToast?: (message: string) => void;
  audio?: DungeonAudio;
  /** Animated Core room centre from DungeonScene (stat anchor). */
  getCoreAnchor?: () => { x: number; y: number; z: number };
  /** Overview cutaway toggled (scene clips ceilings, lights beacons). */
  onOverviewChange?: (on: boolean) => void;
  /** Comfort settings (persisted by the host via save.ts). */
  settings?: ComfortSettings;
  onSettingsChange?: (settings: ComfortSettings) => void;
  /** Manual save request (P key / VR wheel). Returns a toast line. */
  onSaveRequest?: () => string | void;
  /** Arc teleport committed (session barrier/locomotion bookkeeping). */
  onTeleport?: () => void;
  /** Saved-dungeon choice, offered in-world in VR (DOM is invisible). */
  saveChoice?: {
    summary: string;
    isPending: () => boolean;
    onContinue: () => void;
    onNew: () => void;
  };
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
  /** Shared session test-report log (index owns it; overlay reads it). */
  sessionLog?: SessionLog;
  /** Clipboard denied: host shows the report text for manual copying. */
  onReportFallback?: (text: string) => void;
  /** Objective completed: host bursts particles at the Core. */
  onObjectiveComplete?: () => void;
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
  private wheelPage: 'tools' | 'room' | 'elements' | 'phrases' | 'guild' | 'prestige' | 'comfort' =
    'tools';
  /** Room whose contextual menu is open (one contextual verb). */
  private roomMenuRoomId: string | null = null;
  /** Tool chosen explicitly via key/wheel accelerator: room clicks apply it directly. */
  private explicitTool = false;
  private objectiveDismissedId: string | null = null;
  private lastObjectiveId = '';
  private prevIntruderCount = 0;
  private prevReputation: number | null = null;
  private resonanceToastKey = '';
  private prestigeIndex = 0;
  private wheelGroup: Group | null = null;
  private wheelEntities: Entity[] = [];
  private comfortCycleIndex = 0;
  private turnState: TurnState = initialTurnState();
  private buildIndex = 0;
  private monsterIndex = 0;
  private trapMode: 'add' | 'remove' = 'add';
  private phraseIndex = 0;
  private selectedElements: string[] = [];
  private elementCursor = 0;

  private readonly clickables: Clickable[] = [];
  private readonly ghosts = new Map<string, GhostVisual>();
  private readonly plates = new Map<string, PlateVisual>();
  private readonly walls = new Map<string, WallVisual>();
  private readonly staticEntities: Entity[] = [];
  private toastLabel: TextSprite | null = null;
  private readonly sessionLog: SessionLog | null;
  private reportLabel: TextSprite | null = null;
  private reportUntil = -1;
  private hoverLabel: TextSprite | null = null;
  /** Desktop mouse NDC for the hover ray (VR uses controller rays). */
  private mouseNdc: { x: number; y: number } | null = null;
  private readonly onHoverPointerMove = (event: PointerEvent): void => {
    if (window.innerWidth > 0 && window.innerHeight > 0) {
      this.mouseNdc = {
        x: (event.clientX / window.innerWidth) * 2 - 1,
        y: -(event.clientY / window.innerHeight) * 2 + 1,
      };
    }
  };
  /** Smoothed description-box anchor + last exact ray touch point. */
  private hoverAnchor: Vector3 | null = null;
  private hoverTarget: Clickable | null = null;
  private lastHoverHit: Vector3 | null = null;
  private readonly tmpBox = new Box3();
  private readonly tmpBox2 = new Box3();
  private wristChip: TextSprite | null = null;
  private watchToast: TextSprite | null = null;
  private wristToastText = '';
  private wristToastUntil = -1;
  private wristSelection = '';
  private contextPrompt: TextSprite | null = null;
  private readonly arcVisual: ArcTeleportVisual;
  private arcAiming = false;
  private arcFacingDeltaDeg = 0;
  private prevDomStickX = 0;
  private quickTurnState: QuickTurnState = initialQuickTurnState();
  private ledgerAnchor: Vector3 | null = null;
  private saveChoiceAnchored = false;
  private vrEnteredAt: number | null = null;
  private promptFlags = { wheelOpened: false, dug: false, teleported: false, turned: false };
  private saveChoiceGroup: Group | null = null;
  private prevPadButtons: { left: boolean[]; right: boolean[] } = { left: [], right: [] };
  private toastUntil = -1;
  private voice: VoiceInput | null = null;
  private bodyMode = false;
  private vrPromptMode = false;
  private readonly heldKeys = new Set<string>();
  /** Last room clicked or pointed at (combine/verb target). */
  private lastRoomId: string | null = null;
  private hoveredGhostKey: string | null = null;
  private latestState: GameState | null = null;
  private lastSuggestedKey = '';
  /* Click-manipulate proxies + stat screen + core-follow anchors. */
  private readonly proxies = new Map<string, ProxyVisual>();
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
    yaw: number;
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

  private readonly sampler: BehaviorSampler;
  private readonly ledger: LedgerVisuals;
  private prevStats: { absorbed: number; kills: number; spared: number } | null = null;
  private readonly tmpPos = new Vector3();
  private readonly tmpQuat = new Quaternion();
  private crouchHeld = false;
  private hopT = -1;
  private appliedPostureOffset = 0;
  private readonly onKeyDown = (event: KeyboardEvent): void => this.handleKey(event, true);
  private readonly onKeyUp = (event: KeyboardEvent): void => this.handleKey(event, false);
  private readonly onWheel = (event: WheelEvent): void => this.handleWheel(event);

  constructor(world: World, engine: GameEngine, opts: InWorldControlsOptions = {}) {
    this.world = world;
    this.sampler = new BehaviorSampler({
      world,
      engine,
      overviewActive: () => this.overviewOn || this.overviewAnim !== null,
      postureOffset: () => this.appliedPostureOffset,
      elapsed: () => this.elapsed,
    });
    this.ledger = new LedgerVisuals({
      world,
      engine,
      staticEntities: this.staticEntities,
      elapsed: () => this.elapsed,
      settings: () => this.settings,
      makeClickable: (group, onClick) =>
        this.makeClickable(group, onClick, undefined, {
          hoverLabel: () => 'Pull trigger / click to put the ledger away',
          hoverPos: () => {
            const pos = this.ledger.statGroup?.position;
            return pos ? { x: pos.x, y: pos.y + 0.65, z: pos.z } : { x: 0, y: 2, z: 0 };
          },
        }),
      toggleStatScreen: () => this.toggleStatScreen(),
    });
    this.arcVisual = new ArcTeleportVisual(world);
    this.engine = engine;
    this.opts = opts;
    this.sessionLog = opts.sessionLog ?? null;
    this.settings = opts.settings ?? DEFAULT_SETTINGS;

    this.ledger.buildStatPanel();
    this.ledger.buildToolLabel();
    this.ledger.toolLabel?.setScaleFactor(this.settings.labelScale);
    this.buildHoverWristPromptLabels();
    this.buildSaveChoicePanel();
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
      this.noteUxFeedback(next);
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
    window.addEventListener('pointermove', this.sampler.onPointerMove);
    window.addEventListener('pointermove', this.onHoverPointerMove);
  }

  /* ---------------------------------------------------------------- */
  /* Public API                                                        */
  /* ---------------------------------------------------------------- */

  update(delta: number, time: number): void {
    if (this.disposed) return;
    this.elapsed = time;
    this.sessionLog?.sampleFrame(delta);
    const dt = Math.min(Math.max(delta, 0), 0.1);

    const immersive = this.world.visibilityState.peek() !== VisibilityState.NonImmersive;
    if (immersive && this.vrEnteredAt === null) this.vrEnteredAt = time;
    if (!immersive) this.vrEnteredAt = null;

    // Pressed-edge clicks + hover changes (mouse ray and VR ray alike).
    // Body mode, possession prompt, and arc aiming own the trigger:
    // editing clicks stand down so nothing double-fires.
    const clicksLive = !this.bodyMode && !this.vrPromptMode && !this.arcAiming;
    let hoverText: string | null = null;
    let hoverAt: { x: number; y: number; z: number } | null = null;
    let hoveredClickable: Clickable | null = null;
    for (const clickable of clicksLive ? this.clickables : []) {
      const pressed = clickable.entity.hasComponent(Pressed);
      if (pressed && !clickable.wasPressed) clickable.onClick();
      clickable.wasPressed = pressed;
      const hovered = clickable.entity.hasComponent(Hovered);
      if (clickable.onHover && hovered !== clickable.wasHovered) {
        clickable.wasHovered = hovered;
        clickable.onHover(hovered);
      }
      if (hovered && clickable.hoverLabel && !hoverText) {
        hoverText = clickable.hoverLabel();
        hoverAt = clickable.hoverPos?.() ?? null;
        hoveredClickable = clickable;
      }
    }
    // Description box sits at the exact point the ray touches the
    // wall/object (hoverPos is only a fallback when no ray resolves).
    const hoverHit = hoveredClickable ? this.rayHitPoint(hoveredClickable) : null;
    if (hoverHit) this.lastHoverHit = hoverHit.clone();
    this.updateHoverLabel(hoverText, hoverHit ?? hoverAt, dt, hoveredClickable);

    // Ghost cells glow through walls while DIG/RESHAPE is selected,
    // so dig sites are visible from inside a room in VR.
    for (const ghost of this.ghosts.values()) {
      const visual = ghostVisualState({
        tool: this.tool,
        ok: ghost.ok,
        hovered: ghost.hovered,
        time,
        phase: ghost.phase,
        reducedFlashing: this.settings.reducedFlashing,
      });
      ghost.material.opacity = visual.opacity;
      if (ghost.material.depthTest !== visual.depthTest) {
        ghost.material.depthTest = visual.depthTest;
      }
      // Stable per-ghost render order: overlapping transparent
      // footprints otherwise re-sort as the head moves and flicker.
      ghost.group.renderOrder = visual.renderOrder + (Math.floor(ghost.phase * 10) % 7) * 0.01;
      // Footprint fill only while hovered (wall or ghost): many
      // overlapping translucent fills were the main flicker source.
      // Frames stay visible through walls as the dig invitation.
      ghost.cellsGroup.children.forEach((child, i) => {
        if (i % 5 === 0) child.visible = ghost.hovered;
      });
      const calm = this.settings.reducedFlashing;
      ghost.crystal.position.y = calm ? 2.35 : 2.35 + Math.sin(time * 2 + ghost.phase) * 0.07;
      ghost.crystal.rotation.y = calm ? ghost.phase : time * 0.7 + ghost.phase;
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
      plate.material.opacity = flashing ? 0.38 : editActive ? 0.08 : 0;
    }

    // Trap kill-zone preview: while a room menu is open, the room's
    // whole footprint tints red — that footprint is the kill zone.
    if (this.roomMenuRoomId && this.wheelGroup) {
      const plate = this.plates.get(this.roomMenuRoomId);
      if (plate) {
        plate.material.color.set('#ff4455');
        plate.material.opacity = this.settings.reducedFlashing
          ? 0.22
          : 0.16 + 0.1 * Math.abs(Math.sin(time * 3));
      }
    }
    if (this.reportLabel && time > this.reportUntil) {
      this.reportLabel.sprite.visible = false;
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
    if (!this.bodyMode) this.pollVrButtons(dt);
    this.updateWristAndPrompt(time, immersive);
    this.updateSaveChoicePanel(immersive);
    const head = headObject(this.world);
    if (head) {
      head.getWorldPosition(this.tmpPos);
      head.getWorldQuaternion(this.tmpQuat);
      this.arcVisual.update(time, this.tmpPos, this.tmpQuat);
    } else {
      this.arcVisual.update(time, null, null);
    }
    for (const proxy of this.proxies.values()) {
      if (time < proxy.flashUntil) {
        proxy.material.opacity = 0.32 * Math.max(0, (proxy.flashUntil - time) / 0.45);
      } else if (proxy.material.opacity > 0.1) {
        proxy.material.opacity = 0; // flash done; hover re-raises to 0.1
      }
    }

    this.sampler.sample(dt, time);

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
    window.removeEventListener('pointermove', this.sampler.onPointerMove);
    window.removeEventListener('pointermove', this.onHoverPointerMove);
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
    for (const wall of this.walls.values()) {
      this.destroyGroup(wall.entity, wall.group);
    }
    this.walls.clear();
    for (const proxy of this.proxies.values()) {
      this.destroyGroup(proxy.entity, proxy.group);
    }
    this.proxies.clear();
    for (const entity of this.staticEntities) {
      if (entity.object3D) {
        disposeObject(entity.object3D);
        disposeLabelsIn(entity.object3D);
      }
      entity.dispose({ disposeResources: false });
    }
    this.clickables.length = 0;
    this.ghosts.clear();
    this.plates.clear();
    this.ledger.toolLabel = null;
    this.arcVisual.dispose();
  }

  /* ---------------------------------------------------------------- */
  /* Construction                                                      */
  /* ---------------------------------------------------------------- */

  /** Plain mode name for the wrist chip: Build / Defend / Speak. */
  private modeName(): string {
    if (this.tool === 'trap' || this.tool === 'spawn' || this.tool === 'promote') return 'DEFEND';
    if (this.tool === 'speak' || this.tool === 'voice') return 'SPEAK';
    if (this.tool === 'combine') return 'COMBINE';
    return 'BUILD';
  }

  /** Arrival warnings, reputation explanations, objective feedback. */
  private noteUxFeedback(state: GameState): void {
    const alive = state.intruders.filter((i) => i.alive && !i.isVisitor).length;
    if (alive > 0 && this.prevIntruderCount === 0) {
      const warning = arrivalWarning(state);
      if (warning) {
        this.sessionLog?.info(`party entry: ${warning}`);
        this.toast(warning);
      }
    }
    this.prevIntruderCount = alive;
    if (
      this.prevReputation !== null &&
      Math.round(state.reputation) !== Math.round(this.prevReputation)
    ) {
      const delta = Math.round(state.reputation - this.prevReputation);
      this.toast(
        `${delta > 0 ? '+' : ''}${delta} reputation (now ${Math.round(state.reputation)}): ` +
          (delta > 0
            ? 'the guild approves — contracts and tourists follow.'
            : 'the guild disapproves — enforcement risk rises.'),
      );
    }
    this.prevReputation = state.reputation;
    const objective = objectiveFor(state);
    if (this.lastObjectiveId && objective.id !== this.lastObjectiveId) {
      this.objectiveDismissedId = null;
      this.sessionLog?.info(`objective complete → ${objective.id}: ${objective.title}`);
      this.resultFeedback(true, 'objective');
      this.opts.onObjectiveComplete?.();
      this.toast(`◎ Objective done. Next: ${objective.title}. ${objective.detail}`);
    }
    this.lastObjectiveId = objective.id;
    const near = resonanceNearUnlock(state);
    if (near && near !== this.resonanceToastKey) {
      this.resonanceToastKey = near;
      this.toast(near);
    }
  }

  /** Wheel pages currently unlocked (progressive disclosure). */
  private availableWheelPages(): Array<typeof this.wheelPage> {
    const state = this.engine.getState();
    const pages: Array<typeof this.wheelPage> = ['tools'];
    if (isUnlocked(state, 'combine')) pages.push('elements');
    if (isUnlocked(state, 'speak')) pages.push('phrases');
    if (isUnlocked(state, 'guild')) pages.push('guild');
    if (isUnlocked(state, 'prestige') || isUnlocked(state, 'mercy')) pages.push('prestige');
    pages.push('comfort');
    return pages;
  }

  private makeClickable(
    group: Group,
    onClick: () => void,
    onHover?: (hovered: boolean) => void,
    opts?: {
      hoverLabel?: () => string | null;
      hoverPos?: () => { x: number; y: number; z: number };
    },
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
      hoverLabel: opts?.hoverLabel,
      hoverPos: opts?.hoverPos,
    });
    return entity;
  }

  private immersive(): boolean {
    return this.world.visibilityState.peek() !== VisibilityState.NonImmersive;
  }

  private dominantSide(): 'left' | 'right' {
    return this.settings.leftHanded ? 'left' : 'right';
  }

  private modifierSide(): 'left' | 'right' {
    return this.settings.leftHanded ? 'right' : 'left';
  }

  /**
   * Success/failure feedback: distinct sound + controller pulse per
   * action (juice.ts). Refusals double-buzz with a flat tone so a
   * failed trigger never feels like a successful one.
   */
  private resultFeedback(
    ok: boolean,
    action: FeedbackAction | 'build' | 'spawn' | 'combo' | 'ui' = 'success',
  ): void {
    const mapped: FeedbackAction =
      action === 'build'
        ? 'dig'
        : action === 'spawn'
          ? 'monster_spawn'
          : action === 'combo' || action === 'ui'
            ? 'success'
            : action;
    const spec = feedbackFor(ok ? mapped : 'refusal', this.settings);
    this.opts.audio?.resume();
    this.opts.audio?.playCue(spec.cue);
    if (this.immersive()) {
      pulseHaptics(this.world, this.dominantSide(), spec.hapticStrength, spec.hapticMs);
      if (spec.hapticRepeatMs > 0) {
        const side = this.dominantSide();
        window.setTimeout(
          () => pulseHaptics(this.world, side, spec.hapticStrength, spec.hapticMs),
          spec.hapticRepeatMs,
        );
      }
    }
  }

  /** Session-log an action result (input + refusal trail). */
  private recordResult(action: string, result: { ok: boolean; message: string }): void {
    if (!this.sessionLog) return;
    this.sessionLog.input(action, this.modeName());
    if (!result.ok) this.sessionLog.refusal(action, result.message);
  }

  /** Undo the last dig (wheel / Ctrl+Z / overlay button). */
  undoDig(): void {
    const result = this.engine.undoLastDig();
    this.recordResult('undo_dig', result);
    this.resultFeedback(result.ok, 'undo');
    this.toast(result.ok ? result.message : explainRefusal(result.message, this.engine.getState()));
    this.refreshToolLabel(this.engine.getState());
  }

  /**
   * Copy the session test report (wheel / F9 / overlay button).
   * Clipboard first; on denial the host shows the text for manual
   * copying and a short in-world panel confirms where it went.
   */
  copyTestReport(): void {
    const log = this.sessionLog;
    if (!log) {
      this.toast('No session log is running.');
      return;
    }
    log.input('test_report', this.immersive() ? 'VR' : 'desktop');
    const text = log.formatReport(this.engine.getState(), {
      immersive: this.immersive(),
      userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : 'unknown',
      buildId: currentBuildId(),
      nowIso: new Date().toISOString(),
    });
    const clipboard =
      typeof navigator !== 'undefined' && navigator.clipboard ? navigator.clipboard : undefined;
    void copyReportText(text, clipboard, (fallbackText) => {
      this.opts.onReportFallback?.(fallbackText);
      this.showReportPanel(fallbackText);
    }).then(({ copied }) => {
      this.resultFeedback(true, 'objective');
      this.toast(
        copied
          ? 'Test report copied — paste it to Boblin.'
          : 'Clipboard denied here — report shown for manual copying (desktop bar / panel).',
      );
    });
  }

  /** In-world fallback panel: report head + where the full text is. */
  private showReportPanel(text: string): void {
    if (!this.reportLabel) {
      this.reportLabel = makeTextSprite('', {
        lineHeight: 0.07,
        maxWorldWidth: 1.5,
        wrapWidthPx: 760,
        depthTest: false,
        background: 'rgba(8, 20, 18, 0.94)',
        borderColor: 'rgba(255, 217, 77, 0.75)',
      });
      this.reportLabel.setScaleFactor(this.settings.labelScale);
      this.staticEntities.push(this.world.createTransformEntity(this.reportLabel.sprite));
    }
    const head = text.split('\n').slice(0, 8).join('\n');
    this.reportLabel.setText(`TEST REPORT (full text in desktop bar — copy there)\n${head}\n…`);
    const headObj = headObject(this.world);
    if (headObj) {
      headObj.getWorldPosition(this.tmpPos);
      headObj.getWorldQuaternion(this.tmpQuat);
      this.tmpFwd2.set(0, 0, -1).applyQuaternion(this.tmpQuat);
      this.tmpFwd2.y = 0;
      if (this.tmpFwd2.lengthSq() < 0.01) this.tmpFwd2.set(0, 0, -1);
      this.tmpFwd2.normalize();
      const anchor = lowPeripheryAnchor(this.tmpPos, this.tmpFwd2, {
        distance: 1.3,
        drop: 0.5,
      });
      this.reportLabel.sprite.position.set(anchor.x, anchor.y, anchor.z);
    }
    this.reportLabel.sprite.visible = true;
    this.reportUntil = this.elapsed + 20;
  }

  private buildHoverWristPromptLabels(): void {
    const make = (lineHeight: number, maxWorldWidth: number): TextSprite => {
      const label = makeTextSprite('', {
        lineHeight,
        maxWorldWidth,
        wrapWidthPx: 760,
        depthTest: false,
        background: 'rgba(8, 20, 18, 0.86)',
        borderColor: 'rgba(89, 255, 192, 0.65)',
      });
      label.sprite.visible = false;
      label.setScaleFactor(this.settings.labelScale);
      this.staticEntities.push(this.world.createTransformEntity(label.sprite));
      return label;
    };
    this.hoverLabel = make(0.12, 2.4);
    this.wristChip = make(0.075, 0.9);
    this.contextPrompt = make(0.09, 1.6);
    this.watchToast = make(0.08, 1.1);
  }

  /**
   * Exact ray touch point on a hovered clickable: VR controller rays
   * (either hand) or the desktop mouse ray, intersected with the
   * clickable's mesh bounds. Hover/press stays IWSDK RayInteractable;
   * this only locates where the ray touches, so the description box
   * can sit there. Null when no ray resolves (caller falls back).
   */
  private rayHitPoint(clickable: Clickable): Vector3 | null {
    // Mesh-only bounds: label sprites in the group must not inflate it.
    this.tmpBox.makeEmpty();
    clickable.group.traverse((obj) => {
      const mesh = obj as Mesh;
      if (mesh.isMesh) this.tmpBox.union(this.tmpBox2.setFromObject(mesh));
    });
    if (this.tmpBox.isEmpty()) return null;
    const rays: Array<{ origin: Vector3; direction: Vector3 }> = [];
    if (this.immersive()) {
      for (const side of ['right', 'left'] as const) {
        const pose = controllerRayPose(this.world, side);
        if (pose) rays.push(pose);
      }
    } else if (this.mouseNdc) {
      const camera = (this.world as unknown as { camera?: unknown }).camera as
        | { getWorldPosition(v: Vector3): Vector3 }
        | undefined;
      if (camera) {
        const origin = new Vector3();
        camera.getWorldPosition(origin);
        const target = new Vector3(this.mouseNdc.x, this.mouseNdc.y, 0.5).unproject(
          camera as never,
        );
        rays.push({ origin, direction: target.sub(origin).normalize() });
      }
    }
    let best: Vector3 | null = null;
    let bestDist = Number.POSITIVE_INFINITY;
    for (const ray of rays) {
      const hit = rayBoxHit(ray.origin, ray.direction, this.tmpBox.min, this.tmpBox.max);
      if (!hit) continue;
      const dist = Math.hypot(hit.x - ray.origin.x, hit.y - ray.origin.y, hit.z - ray.origin.z);
      if (dist < bestDist) {
        bestDist = dist;
        best = new Vector3(hit.x, hit.y, hit.z);
      }
    }
    return best;
  }

  private updateHoverLabel(
    text: string | null,
    at: { x: number; y: number; z: number } | null,
    dt = 0.016,
    target: Clickable | null = null,
  ): void {
    if (!this.hoverLabel) return;
    if (!text || !at || this.bodyMode || this.vrPromptMode || this.arcAiming) {
      this.hoverLabel.sprite.visible = false;
      this.hoverAnchor = null;
      this.hoverTarget = null;
      return;
    }
    this.hoverLabel.setText(truncateText(text, 140));
    // Anchor at the touch point, nudged toward the viewer so the box
    // never clips into the wall; lower edge sits at the touch point.
    const head = headObject(this.world);
    const viewer = new Vector3(this.world.player.position.x, 1.6, this.world.player.position.z);
    if (head) head.getWorldPosition(viewer);
    const lift = this.hoverLabel.sprite.scale.y * 0.55;
    const anchor = anchorAtHitPoint(at, viewer, { towardViewer: 0.07, lift });
    const anchorVec = new Vector3(anchor.x, anchor.y, anchor.z);
    if (!this.hoverAnchor || this.hoverTarget !== target) {
      this.hoverAnchor = anchorVec; // new target: snap, no streak
    } else {
      const next = smoothAnchor(this.hoverAnchor, anchorVec, dt);
      this.hoverAnchor.set(next.x, next.y, next.z);
    }
    this.hoverTarget = target;
    this.hoverLabel.sprite.position.copy(this.hoverAnchor);
    this.hoverLabel.sprite.visible = true;
  }

  /**
   * Wrist watch (Rec Room style): objective, mode/resources and the
   * latest toast live on the OFF-hand wrist and are only visible
   * while the wrist is raised and turned toward the face. Nothing
   * persistent ever floats in central vision.
   */
  private updateWristAndPrompt(time: number, immersive: boolean): void {
    const hideAll = (): void => {
      if (this.wristChip) this.wristChip.sprite.visible = false;
      if (this.contextPrompt) this.contextPrompt.sprite.visible = false;
      if (this.watchToast) this.watchToast.sprite.visible = false;
    };
    if (!immersive || this.overviewOn) {
      hideAll();
      return;
    }
    const head = headObject(this.world);
    const pose = controllerGripPose(this.world, this.modifierSide());
    if (!head || !pose) {
      hideAll();
      return;
    }
    head.getWorldPosition(this.tmpPos);
    const normal = new Vector3(0, 1, 0).applyQuaternion(pose.quaternion);
    const raised = watchRaised(this.tmpPos, pose.origin, normal);
    if (!raised) {
      hideAll();
      return;
    }
    const base = pose.origin.clone().addScaledVector(normal, 0.1);
    if (this.wristChip) {
      const text = this.bodyMode
        ? locomotionAllowsTeleport(this.settings.locomotionMode)
          ? 'BODY · hold A/X blink · trigger attack'
          : 'BODY · stick walk · A/X ability · trigger attack'
        : wristChipLabel(this.modeName(), this.wristSelection);
      this.wristChip.setText(text);
      this.wristChip.sprite.position.set(base.x, base.y + 0.08, base.z);
      this.wristChip.sprite.visible = !this.wheelGroup;
    }
    if (this.contextPrompt) {
      const state = this.latestState;
      const objective = state ? objectiveFor(state) : null;
      const prompt =
        !this.bodyMode &&
        !this.wheelGroup &&
        !this.arcAiming &&
        !(this.opts.saveChoice?.isPending() ?? false)
          ? (vrContextPrompt({
              ...this.promptFlags,
              secondsInVr: this.vrEnteredAt === null ? 999 : time - this.vrEnteredAt,
            }) ??
            (objective && objective.id !== this.objectiveDismissedId
              ? `◎ ${objective.title}${objective.progress ? ` · ${objective.progress}` : ''}\n${objective.detail}`
              : null))
          : null;
      if (prompt) {
        this.contextPrompt.setText(prompt);
        this.contextPrompt.sprite.position.set(base.x, base.y + 0.3, base.z);
        this.contextPrompt.sprite.visible = true;
      } else {
        this.contextPrompt.sprite.visible = false;
      }
    }
    if (this.watchToast) {
      const showToast = this.wristToastText !== '' && time < this.wristToastUntil;
      if (showToast) {
        this.watchToast.setText(truncateText(this.wristToastText, 160));
        this.watchToast.sprite.position.set(base.x, base.y - 0.16, base.z);
      }
      this.watchToast.sprite.visible = showToast;
    }
  }

  private buildSaveChoicePanel(): void {
    const choice = this.opts.saveChoice;
    if (!choice) return;
    const group = new Group();
    group.visible = false;
    const title = makeTextSprite(`Saved dungeon waits\n${choice.summary}`, {
      lineHeight: 0.1,
      maxWorldWidth: 1.35,
      wrapWidthPx: 700,
      depthTest: false,
      background: 'rgba(8, 20, 18, 0.9)',
      borderColor: 'rgba(255, 217, 77, 0.7)',
    });
    title.sprite.position.set(0, 0.24, 0);
    group.add(title.sprite);
    const button = (label: string, x: number, onClick: () => void): void => {
      const holder = new Group();
      holder.position.set(x, -0.08, 0);
      const text = makeTextSprite(label, {
        lineHeight: 0.11,
        maxWorldWidth: 0.62,
        depthTest: false,
        background: 'rgba(18, 42, 38, 0.95)',
        borderColor: 'rgba(89, 255, 192, 0.8)',
      });
      text.sprite.position.set(0, 0, 0.04);
      holder.add(text.sprite);
      const hitMat = new MeshBasicMaterial({ transparent: true, opacity: 0.08, depthWrite: false });
      hitMat.userData.owned = true;
      holder.add(voxelBox(hitMat, 0.44, 0.2, 0.06, 0, 0, 0));
      group.add(holder);
      this.makeClickable(
        holder,
        () => {
          this.resultFeedback(true);
          onClick();
        },
        undefined,
        {
          hoverLabel: () => `Pull trigger: ${label}`,
          hoverPos: () => ({
            x: group.position.x + x,
            y: group.position.y + 0.18,
            z: group.position.z,
          }),
        },
      );
    };
    button('CONTINUE', -0.27, choice.onContinue);
    button('NEW DUNGEON', 0.27, choice.onNew);
    this.saveChoiceGroup = group;
    this.staticEntities.push(this.world.createTransformEntity(group));
  }

  private updateSaveChoicePanel(immersive: boolean): void {
    if (!this.saveChoiceGroup) return;
    const show = immersive && !this.bodyMode && (this.opts.saveChoice?.isPending() ?? false);
    this.saveChoiceGroup.visible = show;
    if (!show) {
      this.saveChoiceAnchored = false;
      return;
    }
    if (this.saveChoiceAnchored) return; // world-anchored; never follows the face
    const head = headObject(this.world);
    if (!head) return;
    head.getWorldPosition(this.tmpPos);
    head.getWorldQuaternion(this.tmpQuat);
    this.tmpFwd2.set(0, 0, -1).applyQuaternion(this.tmpQuat);
    this.tmpFwd2.y = 0;
    if (this.tmpFwd2.lengthSq() < 0.01) this.tmpFwd2.set(0, 0, -1);
    this.tmpFwd2.normalize();
    const anchor = lowPeripheryAnchor(this.tmpPos, this.tmpFwd2, {
      distance: 1.35,
      drop: 0.42,
    });
    this.saveChoiceGroup.position.set(anchor.x, anchor.y, anchor.z);
    this.saveChoiceGroup.rotation.y = Math.atan2(
      this.tmpPos.x - anchor.x,
      this.tmpPos.z - anchor.z,
    );
    this.saveChoiceAnchored = true;
  }

  /**
   * Reset all editing state after Continue/New/import/NG+/reset:
   * DIG + Corridor first, no stale reroll/tool/floor from the old
   * dungeon making a fresh one look sealed.
   */
  resetEditingState(): void {
    this.cancelArc();
    this.closeWheel();
    this.tool = 'dig';
    this.buildIndex = 0;
    this.monsterIndex = 0;
    this.trapMode = 'add';
    this.phraseIndex = 0;
    this.selectedElements = [];
    this.elementCursor = 0;
    this.rerollSeed = 0;
    this.wheelPage = 'tools';
    this.roomMenuRoomId = null;
    this.explicitTool = false;
    this.objectiveDismissedId = null;
    this.lastRoomId = null;
    this.hoveredGhostKey = null;
    this.overviewOn = false;
    this.overviewAnim = null;
    this.savedRig = null;
    this.wheelLift = 0;
    this.baseRigY = 0;
    const state = this.engine.getState();
    this.latestState = state;
    const core = coreRoomOf(state.rooms, state.coreRoomId);
    this.viewFloor = core ? roomFloor(core) : baseFloorOf(state.rooms);
    this.lastCoreRoomId = core?.id ?? null;
    this.floorRigY = floorYOffset(this.viewFloor, baseFloorOf(state.rooms));
    this.syncGhosts(state);
    this.syncPlates(state);
    this.syncProxies(state);
    this.refreshToolLabel(state);
  }

  private cancelArc(feedback = false): void {
    if (!this.arcAiming) return;
    this.arcAiming = false;
    this.arcFacingDeltaDeg = 0;
    this.arcVisual.hide();
    if (feedback) this.resultFeedback(false);
  }

  private destroyGroup(entity: Entity, group: Group): void {
    disposeObject(group);
    disposeLabelsIn(group);
    group.traverse((obj) => {
      const mesh = obj as Mesh;
      const material = mesh.isMesh ? (mesh.material as MeshBasicMaterial) : null;
      if (material?.userData.owned) material.dispose();
    });
    entity.dispose({ disposeResources: false });
  }

  /* ---------------------------------------------------------------- */
  /* Core-follow anchors + stat screen + click proxies                 */
  /* ---------------------------------------------------------------- */

  /**
   * Core mount base (wall furthest from entrance). Scene supplies the
   * animated position during migration; facing comes from the mount
   * computation over current state (deterministic, same rule).
   */
  private coreAnchor(): { x: number; y: number; z: number; facingX: number; facingZ: number } {
    const state = this.latestState;
    const room = state ? coreRoomOf(state.rooms, state.coreRoomId) : undefined;
    const floorY = room && state ? floorYOffset(roomFloor(room), baseFloorOf(state.rooms)) : 0;
    const mount = state ? computeCoreMount(state.rooms, state.coreRoomId, floorY) : null;
    const base = this.opts.getCoreAnchor
      ? this.opts.getCoreAnchor()
      : (mount?.world ?? { x: 0, y: 0, z: 0 });
    return {
      ...base,
      facingX: mount?.facingX ?? 0,
      facingZ: mount?.facingZ ?? 1,
    };
  }

  /** Small tool label, Core proxy, and stat panel ride with the Core. */
  private followCoreAnchors(dt: number, time: number): void {
    const anchor = this.coreAnchor();
    // Tool label is desktop furniture; in VR the wrist watch carries
    // mode/resources, so nothing floats by the Core in your face.
    if (this.ledger.toolLabel) {
      this.ledger.toolLabel.sprite.visible = !this.immersive() && !this.bodyMode;
      this.ledger.toolLabel.sprite.position.set(
        anchor.x + anchor.facingX * 0.8,
        anchor.y + 2.6,
        anchor.z + anchor.facingZ * 0.8,
      );
    }
    if (this.toastLabel) {
      this.toastLabel.sprite.visible = !this.immersive();
      this.toastLabel.sprite.position.set(
        anchor.x + anchor.facingX * 1.5,
        anchor.y + 0.9,
        anchor.z + anchor.facingZ * 1.5,
      );
    }
    const coreProxy = this.proxies.get('core');
    if (coreProxy) {
      coreProxy.group.position.set(
        anchor.x + anchor.facingX * CORE_WALL_STANDOFF,
        anchor.y + CORE_CRYSTAL_HEIGHT,
        anchor.z + anchor.facingZ * CORE_WALL_STANDOFF,
      );
    }
    // Stat panel: on-demand only. In VR it opens once at a captured
    // low-periphery anchor and stays in the world (never follows the
    // face); on desktop it pulls up in front of the camera.
    if (this.ledger.statGroup) {
      const target = this.ledger.statModel.open ? this.settings.labelScale : 0;
      const current = this.ledger.statGroup.scale.x;
      const next = current + (target - current) * Math.min(1, dt * 7);
      this.ledger.statGroup.scale.setScalar(Math.max(0.001, next));
      this.ledger.statGroup.visible = next > 0.02;
      if (this.ledger.statGroup.visible) {
        const head = headObject(this.world);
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
        const captured = this.ledgerAnchor;
        const tx = captured ? captured.x : hx + this.tmpFwd2.x * dist;
        const tz = captured ? captured.z : hz + this.tmpFwd2.z * dist;
        const ty = captured ? captured.y : Math.min(2.1, Math.max(0.95, hy - 0.08));
        const k = Math.min(1, dt * 5.5);
        const pos = this.ledger.statGroup.position;
        pos.x += (tx - pos.x) * k;
        pos.y += (ty - pos.y) * k;
        pos.z += (tz - pos.z) * k;
        this.ledger.statGroup.rotation.y = Math.atan2(hx - pos.x, hz - pos.z);
        // Refresh content at ~2Hz while open (state keeps moving).
        if (this.ledger.statModel.open && time - this.ledger.statRefreshAt > 0.5) {
          this.ledger.refreshStatData();
          this.ledger.drawStatPanel();
        }
      }
    }
  }

  /** Tab/G, panel click, VR watch wheel. Opening marks the station. */
  toggleStatScreen(): void {
    this.cue();
    const opened = this.ledger.statModel.toggle();
    if (opened) {
      // Capture a low-periphery anchor once; the ledger then stays
      // in the world instead of floating in front of the eyes.
      const head = headObject(this.world);
      if (this.immersive() && head) {
        head.getWorldPosition(this.tmpPos);
        head.getWorldQuaternion(this.tmpQuat);
        this.tmpFwd2.set(0, 0, -1).applyQuaternion(this.tmpQuat);
        this.tmpFwd2.y = 0;
        if (this.tmpFwd2.lengthSq() < 0.01) this.tmpFwd2.set(0, 0, -1);
        this.tmpFwd2.normalize();
        const anchor = lowPeripheryAnchor(this.tmpPos, this.tmpFwd2, {
          distance: 1.25,
          drop: 0.45,
        });
        this.ledgerAnchor = new Vector3(anchor.x, anchor.y, anchor.z);
        this.ledger.statGroup?.position.copy(this.ledgerAnchor);
      } else {
        this.ledgerAnchor = null;
      }
      this.ledger.refreshStatData();
      this.ledger.drawStatPanel();
      this.markTutorialStation('stat_screen');
      this.noteAction('stat_screen', ['stat_screen'], ['core']);
      this.toast(
        this.immersive()
          ? 'Ledger up, low in front of you. Dominant stick up/down pages it; watch wheel puts it away.'
          : 'The ledger rises. Q/E pages it; Tab/G puts it away.',
      );
    } else {
      this.ledgerAnchor = null;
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
    this.cancelArc();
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
        yaw: this.world.player.rotation.y,
        floorRigY: this.floorRigY,
        wheelLift: this.wheelLift,
        viewFloor: this.viewFloor,
      };
      this.overviewOn = true;
      this.panTarget = null;
      if (this.immersive()) {
        // Blink-cut in VR: a 1.15s glide to the cutaway eye is a
        // comfort hazard. Arc teleport is disabled while overview is on.
        this.arcVisual.blink(this.elapsed, this.settings.reducedFlashing);
        this.world.player.position.set(
          this.overviewFrame.eye.x,
          this.overviewFrame.eye.y,
          this.overviewFrame.eye.z,
        );
        this.appliedRigY = this.world.player.position.y;
        this.overviewAnim = null;
      } else {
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
      }
      this.opts.onOverviewChange?.(true);
      this.toast(
        this.immersive()
          ? 'Whole dungeon: red attackers · teal defenders · gold Core. Point + trigger edits; B/Y returns.'
          : 'Whole dungeon: 🔴 attackers · 🩵 defenders · ◆ gold Core · ☀ entrance. Click anything; M returns.',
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
        this.world.player.rotation.y = saved.yaw;
        if (this.immersive()) {
          this.arcVisual.blink(this.elapsed, this.settings.reducedFlashing);
          this.world.player.position.copy(saved.pos);
          this.appliedRigY = saved.pos.y;
          this.overviewAnim = null;
        } else {
          this.overviewAnim = {
            from: this.world.player.position.clone(),
            to: saved.pos.clone(),
            t: 0,
            returning: true,
          };
        }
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
          ? gate.required
            ? `No deeper floor yet — designate a boss room (B) for floor ${gate.nextFloor}, then build the stair (N).`
            : 'No deeper floor yet. Grow the dungeon level; every five levels opens a new floor.'
          : 'Already on the top floor, under the daylight.',
      );
      return;
    }
    this.viewFloor = next;
    if (this.immersive()) this.baseRigY = 0;
    this.syncGhosts(state);
    const roomsHere = state.rooms.filter((r) => roomFloor(r) === next).length;
    this.toast(
      `Focus floor ${next + 1} — ${roomsHere} room${roomsHere === 1 ? '' : 's'} here. Ghosts and digging target this floor.`,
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
        ? `Shape re-rolled: ${hovered.cellCount} cells${hovered.shapeId ? ` (${hovered.shapeId})` : ''} · ${hovered.manaCost ?? this.selectedBuild.manaCost} mana · ${hovered.dpCost ?? this.selectedBuild.dpCost} Dread.`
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
    if (result.ok) this.noteAction('designate_boss', ['boss'], [room.kind]);
    this.toast(result.message);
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
    if (result.ok) {
      this.noteAction('build_stair', ['stair', 'floor'], [room.kind]);
      // Follow the new floor so digging continues down there.
      const next = this.engine.getState();
      this.viewFloor = deepestKnownFloor(next);
      this.syncGhosts(next);
    }
    this.toast(result.message);
    this.refreshToolLabel(this.engine.getState());
  }

  /* ---------------------------------------------------------------- */
  /* Full VR controls (vrControls.ts) + wrist wheel + comfort          */
  /* ---------------------------------------------------------------- */

  private applySettings(next: ComfortSettings, announce: string): void {
    this.settings = next;
    this.ledger.toolLabel?.setScaleFactor(next.labelScale);
    this.hoverLabel?.setScaleFactor(next.labelScale);
    this.wristChip?.setScaleFactor(next.labelScale);
    this.contextPrompt?.setScaleFactor(next.labelScale);
    this.watchToast?.setScaleFactor(next.labelScale);
    this.opts.onSettingsChange?.(next);
    this.opts.audio?.setMuted(next.muted);
    this.toast(announce);
    this.refreshToolLabel(this.engine.getState());
  }

  /** Host-driven settings sync (overlay mute, imported save); no callback. */
  setSettings(next: ComfortSettings): void {
    this.settings = next;
    this.ledger.toolLabel?.setScaleFactor(next.labelScale);
    this.hoverLabel?.setScaleFactor(next.labelScale);
    this.wristChip?.setScaleFactor(next.labelScale);
    this.contextPrompt?.setScaleFactor(next.labelScale);
    this.watchToast?.setScaleFactor(next.labelScale);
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
    if (on) {
      this.closeWheel();
      this.cancelArc();
    }
    const visible = !on;
    if (this.ledger.toolLabel) this.ledger.toolLabel.sprite.visible = visible;
    if (this.hoverLabel) this.hoverLabel.sprite.visible = false;
    // Wrist watch stays live in body mode (toast + body controls).
    if (this.saveChoiceGroup && on) this.saveChoiceGroup.visible = false;
    if (this.ledger.statGroup && on) this.ledger.statGroup.visible = false;
    for (const ghost of this.ghosts.values()) ghost.group.visible = visible;
    for (const plate of this.plates.values()) plate.group.visible = visible;
    for (const wall of this.walls.values()) wall.group.visible = visible;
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
    if (on) {
      this.cancelArc();
      if (this.hoverLabel) this.hoverLabel.sprite.visible = false;
    }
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
      () => {
        const mode = nextLocomotionMode(this.settings.locomotionMode);
        this.applySettings(
          { ...this.settings, locomotionMode: mode },
          `Comfort: VR locomotion ${mode} (hold A/X blink, off-hand stick walk).`,
        );
      },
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
      case 'room': {
        const room = state.rooms.find((r) => r.id === this.roomMenuRoomId);
        if (!room) return [{ id: 'inspect', label: 'Room gone', kind: 'action' }];
        const trapMana = levelScaledManaCost(TRAP_MANA_COST, state.dungeonLevel);
        const trapDread = levelScaledDpCost(TRAP_DP_COST, state.dungeonLevel);
        const monsterCosts = levelScaledCosts(this.selectedMonster, state.dungeonLevel);
        return contextualRoomMenu(state, room, {
          trapCostText: costText(trapMana, trapDread),
          monsterLabel: this.selectedMonster.name,
          monsterCostText: costText(monsterCosts.manaCost, monsterCosts.dpCost),
        }).map((item) => ({
          id: `room:${item.id}`,
          label: item.label,
          kind: 'action' as const,
        }));
      }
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
          { id: 'bribe', label: 'Bribe 50 Dread', kind: 'action' },
          { id: 'impress', label: 'Impress Guild', kind: 'action' },
          { id: 'merchant_buy', label: 'Buy Merchant', kind: 'action' },
          { id: 'save', label: 'Save', kind: 'action' },
          { id: 'continue_ending', label: 'Dig On (past epilogue)', kind: 'action' },
        ];
      case 'prestige':
        return [
          ...PRESTIGE_CATALOG.map((def) => ({
            id: `prestige:${def.id}`,
            label: `${def.name} t${prestigeTier(state, def.id)} · ${prestigeNextCost(def.id, prestigeTier(state, def.id))}M`,
            kind: 'action' as const,
          })),
          { id: 'mercy_spare', label: 'Spare the Fleeing', kind: 'action' as const },
          {
            id: 'mercy_stance',
            label: `Mercy stance ${state.mercy?.stance ? 'ON' : 'OFF'}`,
            kind: 'action' as const,
          },
          { id: 'emission_bias', label: 'Emission Lens bias', kind: 'action' as const },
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
            label: `Move: ${this.settings.locomotionMode}`,
            kind: 'action',
          },
          {
            id: 'seated',
            label: `Seated ${this.settings.seated ? 'on' : 'off'}`,
            kind: 'action',
          },
        ];
      default: {
        // Three plain modes + only unlocked extras. Locked systems are
        // hidden until relevant; the objective teaches the unlock.
        const modes: Array<{ id: string; label: string }> = [
          { id: 'dig', label: 'BUILD — point at ghost/room' },
        ];
        if (isUnlocked(state, 'defend'))
          modes.push({ id: 'trap', label: 'DEFEND — point at room' });
        if (isUnlocked(state, 'speak'))
          modes.push({ id: 'speak', label: 'SPEAK — point at party' });
        if (isUnlocked(state, 'combine')) modes.push({ id: 'combine', label: 'COMBINE elements' });
        modes.push({ id: 'pause', label: state.paused ? 'Resume time' : 'Pause time' });
        const undo = this.engine.undoInfo();
        modes.push({
          id: 'undo_dig',
          label: undo.available
            ? `Undo dig (${undo.roomName}, +${undo.manaRefund} mana)`
            : 'Undo dig (nothing to undo)',
        });
        modes.push({ id: 'test_report', label: 'Copy test report for Boblin' });
        modes.push({ id: 'ledger', label: 'Ledger (stat screen)' });
        modes.push({ id: 'overview', label: 'Overview (whole dungeon)' });
        const verbs = VERB_DEFS.filter((v) => state.resonance.unlockedVerbs.includes(v.id)).map(
          (v) => ({ id: v.id, label: v.name }),
        );
        return toolWheelItems(modes, verbs);
      }
    }
  }

  private openWheel(): void {
    this.promptFlags.wheelOpened = true;
    this.closeWheel();
    const items = this.wheelItems();
    const group = new Group();
    // Head pose only orients the wheel; it anchors at the wrist.
    const head = headObject(this.world);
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
    // Watch wheel: anchored at the off-hand wrist in VR (raise the
    // wrist, point with the dominant hand) — never face-centre.
    // Desktop opens it low in front of the camera instead.
    const wrist = this.immersive() ? controllerGripPose(this.world, this.modifierSide()) : null;
    if (wrist) {
      const normal = new Vector3(0, 1, 0).applyQuaternion(wrist.quaternion);
      group.position.copy(wrist.origin).addScaledVector(normal, 0.16).addScaledVector(forward, 0.1);
      group.position.y += 0.12;
    } else {
      const anchor = lowPeripheryAnchor(origin, forward, { distance: 1.1, drop: 0.3 });
      group.position.set(anchor.x, anchor.y, anchor.z);
    }
    // Room menu opens at the point the ray touched the wall/room,
    // pulled toward the viewer so items never clip into the wall.
    if (this.wheelPage === 'room' && this.lastHoverHit) {
      const anchored = anchorAtHitPoint(this.lastHoverHit, origin, {
        towardViewer: 0.55,
        lift: 0.1,
      });
      group.position.set(anchored.x, anchored.y, anchored.z);
    }
    group.lookAt(origin.x, group.position.y, origin.z);
    const title = makeTextSprite(
      `✦ ${this.wheelPage === 'tools' ? 'WHAT NOW?' : this.wheelPage === 'room' ? 'THIS ROOM' : this.wheelPage.toUpperCase()} · flick = page · point + trigger ✦`,
      { lineHeight: 0.09 * this.settings.labelScale, maxWorldWidth: 1.6 },
    );
    title.sprite.position.set(0, 0.38, 0);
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
      holder.add(voxelBox(hitMat, 0.2, 0.12, 0.05, 0, 0, 0));
      holder.position.set(positions[i].x, positions[i].y, 0);
      label.sprite.position.set(0, 0, 0.03);
      group.add(holder);
      const entity = this.makeClickable(holder, () => this.selectWheelItem(item), undefined, {
        hoverLabel: () => `Pull trigger: ${item.label}`,
        hoverPos: () => {
          const wp = new Vector3();
          holder.getWorldPosition(wp);
          return { x: wp.x, y: wp.y + 0.16, z: wp.z };
        },
      });
      this.wheelEntities.push(entity);
    });
    this.wheelGroup = group;
    const anchor = this.world.createTransformEntity(group);
    this.wheelEntities.push(anchor);
    this.toast('Point + trigger to choose. Flick stick for another page; release grip to close.');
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
    if (this.wheelPage === 'room' && item.id.startsWith('room:')) {
      this.executeRoomMenuAction(item.id.slice(5));
      return;
    }
    this.sessionLog?.input(`wheel:${this.wheelPage}`, item.label);
    if (item.kind === 'tool') {
      const toolId = item.id.replace(/^tool:/, '') as ToolId;
      if (toolId === ('undo_dig' as ToolId)) this.undoDig();
      else if (toolId === ('test_report' as ToolId)) this.copyTestReport();
      else if (toolId === ('ledger' as ToolId)) this.toggleStatScreen();
      else if (toolId === ('overview' as ToolId)) this.toggleOverview();
      else if (toolId === 'pause') this.togglePause();
      else {
        // Mode select: contextual clicking stays primary.
        this.explicitTool = false;
        this.setTool(toolId);
        this.toast(this.toolHint(toolId));
      }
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
        const message = this.opts.onSaveRequest?.();
        this.toast(message || 'The dungeon remembers. (Saved)');
      } else if (item.id === 'continue_ending') {
        this.toast(this.engine.continueAfterEnding().message);
      }
    } else if (this.wheelPage === 'prestige') {
      if (item.id.startsWith('prestige:')) {
        this.toast(this.engine.purchasePrestige(item.id.slice(9) as never).message);
      } else if (item.id === 'mercy_spare') this.toast(this.engine.spareFleeing().message);
      else if (item.id === 'mercy_stance') {
        this.toast(this.engine.setMercyStance(!state.mercy?.stance).message);
      } else if (item.id === 'emission_bias') this.toast(this.engine.cycleEmissionBias().message);
      if (this.wheelGroup) this.openWheel();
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
        const mode = nextLocomotionMode(this.settings.locomotionMode);
        this.applySettings(
          { ...this.settings, locomotionMode: mode },
          `VR locomotion: ${mode} (hold A/X blink, off-hand stick walk).`,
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
    const pages = this.availableWheelPages();
    switch (action.type) {
      case 'cycle_tool':
        if (this.wheelGroup) {
          const index = pages.indexOf(this.wheelPage);
          this.wheelPage = pages[(index + action.dir + pages.length) % pages.length];
          this.openWheel();
        } else {
          // Flick cycles the plain modes only (Build/Defend/Speak,
          // plus Combine once unlocked) — never nine tools.
          const state = this.engine.getState();
          const tools: ToolId[] = ['dig'];
          if (isUnlocked(state, 'defend')) tools.push('trap');
          if (isUnlocked(state, 'speak')) tools.push('speak');
          if (isUnlocked(state, 'combine')) tools.push('combine');
          const current = tools.findIndex((id) => id === this.tool);
          const next =
            tools[((current < 0 ? 0 : current) + action.dir + tools.length) % tools.length];
          this.setTool(next);
          this.toast(this.toolHint(next));
        }
        break;
      case 'cycle_selection':
        this.cue();
        this.cycleSelection(action.dir);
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
        if (this.ledger.statModel.open) {
          this.ledger.statModel.turnPage(action.dir);
          this.ledger.drawStatPanel();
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
      case 'cancel':
        if (this.wheelGroup) this.closeWheel();
        else if (this.ledger.statModel.open) this.toggleStatScreen();
        else if (this.selectedElements.length > 0) {
          this.selectedElements = [];
          this.toast('Combo cleared.');
          this.refreshToolLabel(this.engine.getState());
        } else if (this.latestState) {
          this.objectiveDismissedId = objectiveFor(this.latestState).id;
          this.toast('Objective hidden — it returns when things change.');
        }
        break;
    }
  }

  /**
   * VR input owner — Rec Room scheme, one gesture per input:
   * - dominant trigger: contextual verb (edit/manipulate/wheel select)
   * - hold A/X: arc teleport aim; release blinks, B/Y cancels,
   *   dominant stick sideways sets landing facing
   * - off-hand stick: walk (walk/both modes), click held = sprint
   * - dominant stick sideways: snap/smooth turn; flick down: 180°
   * - dominant stick flick up: cycle selection; wheel open: page
   * - off-hand grip hold: watch wheel; grip combos boss/stair/shape/floor
   * - B/Y overview, double-click stick pause, ledger on watch wheel
   */
  private pollVrButtons(dt: number): void {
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
      if (!pads) {
        this.cancelArc();
        return;
      }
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
      const dominant = this.settings.leftHanded ? left : right;
      const modifier = this.settings.leftHanded ? right : left;
      const modifierGrip = modifier?.buttons[1] === true;
      const prev = this.prevPadButtons;
      const edge = (side: 'left' | 'right', pad: VrPadSnapshot | null, button: number): boolean =>
        pad?.buttons[button] === true && prev[side][button] !== true;
      const finish = (): void => {
        this.prevPadButtons = {
          left: left ? [...left.buttons] : [],
          right: right ? [...right.buttons] : [],
        };
      };

      // Arc teleport is modal while aiming: the pure machine emits
      // nothing, legacy buttons/snap/slide stand down, trigger edits
      // are already suppressed in update().
      const arcHandled = this.updateArcTeleport(left, right, dominant, modifier, edge);
      if (arcHandled) {
        const step = vrInputStep(this.vrInput, [left, right], {
          statScreenOpen: this.ledger.statModel.open,
          teleportAiming: true,
          wheelOpen: this.wheelGroup !== null,
          leftHanded: this.settings.leftHanded,
          now: performance.now(),
        });
        this.vrInput = step.state;
        finish();
        return;
      }

      const step = vrInputStep(this.vrInput, [left, right], {
        statScreenOpen: this.ledger.statModel.open,
        teleportAiming: false,
        wheelOpen: this.wheelGroup !== null,
        leftHanded: this.settings.leftHanded,
        now: performance.now(),
      });
      this.vrInput = step.state;
      for (const action of step.actions) this.dispatchVrAction(action);

      // B/Y: overview (A/X is the teleport button now; the ledger
      // lives on the watch wheel).
      if (!modifierGrip && !this.vrPromptMode && !this.wheelGroup) {
        if (edge('right', right, 5) || edge('left', left, 5)) this.toggleOverview();
      }

      // Turning: DOMINANT stick sideways (Rec Room), snap per comfort
      // setting or smooth at 0°; flick it fully down for a 180°
      // quick turn. Modal states (wheel/ledger/overview/prompt/grip
      // combos) own the stick instead.
      const turnLive =
        !this.wheelGroup &&
        !this.vrPromptMode &&
        !modifierGrip &&
        !this.overviewOn &&
        !this.ledger.statModel.open;
      if (turnLive) {
        const stickX = dominant?.axes[2] ?? 0;
        const stickY = dominant?.axes[3] ?? 0;
        const quick = quickTurnStep(this.quickTurnState, stickY);
        this.quickTurnState = quick.state;
        const step =
          quick.deltaRad !== 0
            ? { state: this.turnState, deltaRad: quick.deltaRad, snapped: true }
            : turnStep(
                this.turnState,
                stickX,
                this.settings.snapTurnDegrees,
                performance.now(),
                dt,
              );
        this.turnState = step.state;
        if (step.deltaRad !== 0) {
          const head = headObject(this.world);
          if (head) head.getWorldPosition(this.tmpPos);
          else this.tmpPos.copy(this.world.player.position);
          rotateRigAroundHead(this.world.player, this.tmpPos, step.deltaRad);
          if (step.snapped) {
            this.promptFlags.turned = true;
            pulseHaptics(this.world, this.dominantSide(), 0.3, 25);
            this.sessionLog?.input(
              'turn',
              `${quick.deltaRad !== 0 ? '180° quick' : `${step.deltaRad < 0 ? 'right' : 'left'} ${this.settings.snapTurnDegrees}°`} yaw=${this.world.player.rotation.y.toFixed(2)}`,
            );
          }
        }
      } else {
        this.turnState = initialTurnState();
        this.quickTurnState = initialQuickTurnState();
      }
      if (locomotionAllowsWalk(this.settings.locomotionMode)) {
        this.walkSlide(dt, modifier, modifierGrip);
      }
      finish();
    } catch {
      // No XR input this frame; clicking still works.
    }
  }

  /** Returns true when arc aim/commit/cancel owned this frame. */
  private updateArcTeleport(
    left: VrPadSnapshot | null,
    right: VrPadSnapshot | null,
    dominant: VrPadSnapshot | null,
    modifier: VrPadSnapshot | null,
    edge: (side: 'left' | 'right', pad: VrPadSnapshot | null, button: number) => boolean,
  ): boolean {
    if (
      !locomotionAllowsTeleport(this.settings.locomotionMode) ||
      this.bodyMode ||
      this.vrPromptMode
    ) {
      this.cancelArc();
      return false;
    }
    // Hold A/X (dominant face button) to aim; release to blink.
    const aimHeld = dominant?.buttons[4] === true;
    const stickX = dominant?.axes[2] ?? 0;
    if (!this.arcAiming) {
      const canStart =
        !this.overviewOn &&
        !this.wheelGroup &&
        !this.ledger.statModel.open &&
        modifier?.buttons[1] !== true &&
        dominant?.buttons[0] !== true &&
        teleportButtonGesture(aimHeld, false, false) === 'aiming';
      if (!canStart) {
        this.prevDomStickX = stickX;
        return false;
      }
      this.arcAiming = true;
      this.arcFacingDeltaDeg = 0;
      this.prevDomStickX = stickX;
      this.cue();
    }

    // Cancel: modifier grip (wheel next) or B/Y.
    if (
      modifier?.buttons[1] === true ||
      edge('right', right, 5) ||
      edge('left', left, 5) ||
      this.overviewOn ||
      this.wheelGroup
    ) {
      this.cancelArc(true);
      this.toast('Blink cancelled.');
      this.prevDomStickX = stickX;
      return true;
    }

    const step = facingStep(stickX, this.prevDomStickX);
    if (step !== 0) {
      this.arcFacingDeltaDeg += step * FACING_STEP_DEGREES;
      pulseHaptics(this.world, this.dominantSide(), 0.35, 30);
    }
    this.prevDomStickX = stickX;

    const pose = controllerRayPose(this.world, this.dominantSide());
    if (!pose) {
      this.cancelArc();
      return true;
    }
    const state = this.latestState ?? this.engine.getState();
    const points = sampleArc(pose.origin, pose.direction);
    const landing = findArcLanding(points, teleportSurfaces(state), {
      bounds: this.bounds(),
      origin: pose.origin,
    });
    const player = this.world.player as unknown as { rotation?: { y: number } };
    const rigYaw = player.rotation?.y ?? 0;
    this.arcVisual.show(points, landing, rigYaw + (this.arcFacingDeltaDeg * Math.PI) / 180);

    const gesture = teleportButtonGesture(aimHeld, false, true);
    if (gesture === 'cancel') {
      this.cancelArc(true);
      this.toast('Blink cancelled.');
      return true;
    }
    if (gesture === 'commit') {
      this.commitArcTeleport(landing);
      return true;
    }
    return true;
  }

  private commitArcTeleport(landing: LandingResult): void {
    this.arcAiming = false;
    this.arcVisual.hide();
    if (!landing.valid || !landing.point || !landing.surface) {
      this.resultFeedback(false);
      this.toast(landing.label);
      this.arcFacingDeltaDeg = 0;
      return;
    }
    const state = this.latestState ?? this.engine.getState();
    const baseFloor = baseFloorOf(state.rooms);
    const rig = this.world.player.position;
    // Head-offset compensation: the head/feet land on the marker,
    // not the rig origin (physical offset in the play space).
    let headOffsetX = 0;
    let headOffsetZ = 0;
    const head = headObject(this.world);
    if (head) {
      head.getWorldPosition(this.tmpPos);
      headOffsetX = this.tmpPos.x - rig.x;
      headOffsetZ = this.tmpPos.z - rig.z;
    }
    this.arcVisual.blink(this.elapsed, this.settings.reducedFlashing);
    rig.x = landing.point.x - headOffsetX;
    rig.z = landing.point.z - headOffsetZ;
    const clamped = clampToBounds(rig, this.bounds());
    rig.x = clamped.x;
    rig.z = clamped.z;
    this.viewFloor = landing.surface.floor;
    this.floorRigY = floorYOffset(this.viewFloor, baseFloor);
    this.baseRigY = landing.surface.y - this.floorRigY;
    this.wheelLift = 0;
    const desiredRigY =
      landing.surface.y + this.settings.heightOffsetM - (this.settings.seated ? SEATED_DROP_M : 0);
    rig.y = desiredRigY;
    this.appliedRigY = desiredRigY;
    const player = this.world.player as unknown as { rotation?: { y: number } };
    if (player.rotation && this.arcFacingDeltaDeg !== 0) {
      player.rotation.y += (this.arcFacingDeltaDeg * Math.PI) / 180;
    }
    this.arcFacingDeltaDeg = 0;
    this.promptFlags.teleported = true;
    this.resultFeedback(true);
    this.toast(`Blink — ${landing.surface.label}.`);
    this.syncGhosts(state);
    this.refreshToolLabel(state);
    this.opts.onTeleport?.();
  }

  /**
   * Thumbstick walking (Rec Room): off-hand stick, head-relative,
   * proportional speed with strafe; stick click held = sprint.
   * No head-bob, stable horizon; vignette covers the motion.
   */
  private walkSlide(dt: number, modifier: VrPadSnapshot | null, modifierGrip: boolean): void {
    if (
      !modifier ||
      modifierGrip ||
      this.overviewOn ||
      this.wheelGroup ||
      this.vrPromptMode ||
      this.ledger.statModel.open
    ) {
      return;
    }
    const head = headObject(this.world);
    let headYaw = this.world.player.rotation.y;
    if (head) {
      head.getWorldQuaternion(this.tmpQuat);
      this.tmpFwd2.set(0, 0, -1).applyQuaternion(this.tmpQuat);
      this.tmpFwd2.y = 0;
      if (this.tmpFwd2.lengthSq() > 0.01) {
        this.tmpFwd2.normalize();
        headYaw = Math.atan2(-this.tmpFwd2.x, -this.tmpFwd2.z);
      }
    }
    const velocity = walkVelocity(modifier.axes[2] ?? 0, modifier.axes[3] ?? 0, headYaw, {
      speed: 3.2,
      sprint: modifier.buttons[3] === true,
    });
    if (velocity.magnitude === 0) return;
    const rig = this.world.player.position;
    rig.x += velocity.x * dt;
    rig.z += velocity.z * dt;
    const clamped = clampToBounds(rig, this.bounds());
    rig.x = clamped.x;
    rig.z = clamped.z;
    // Follow ground height (village plateau, stairs, lower floors).
    const state = this.latestState ?? this.engine.getState();
    const currentGround =
      rig.y - this.settings.heightOffsetM + (this.settings.seated ? SEATED_DROP_M : 0);
    let best: { y: number; floor: number } | null = null;
    for (const surface of teleportSurfaces(state)) {
      if (
        rig.x < surface.minX ||
        rig.x > surface.maxX ||
        rig.z < surface.minZ ||
        rig.z > surface.maxZ
      ) {
        continue;
      }
      if (Math.abs(surface.y - currentGround) > 4) continue;
      if (!best || Math.abs(surface.y - currentGround) < Math.abs(best.y - currentGround)) {
        best = { y: surface.y, floor: surface.floor };
      }
    }
    if (best) {
      const baseFloor = baseFloorOf(state.rooms);
      if (best.floor !== this.viewFloor) {
        this.viewFloor = best.floor;
        this.syncGhosts(state);
      }
      this.floorRigY = floorYOffset(this.viewFloor, baseFloor);
      this.baseRigY = best.y - this.floorRigY;
      const desiredRigY =
        best.y + this.settings.heightOffsetM - (this.settings.seated ? SEATED_DROP_M : 0);
      rig.y = desiredRigY;
      this.appliedRigY = desiredRigY;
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
   * scene does not already own (items/ghosts/plates/ledger panel).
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
        group.visible = !this.bodyMode;
        const entity = this.makeClickable(
          group,
          onClick,
          (hovered) => {
            const current = this.proxies.get(key);
            if (current && this.elapsed >= current.flashUntil) {
              current.material.opacity = hovered ? 0.16 : 0;
            }
          },
          {
            hoverLabel: () => {
              if (kind === 'adventurer') {
                const id = key.slice('adventurer:'.length);
                const intruder = this.latestState?.intruders.find((i) => i.id === id);
                if (intruder) return `${intruder.name} · ${partyIntentLabel(intruder)}`;
              }
              if (kind === 'monster') {
                const id = key.slice('monster:'.length);
                const monster = this.latestState?.monsters.find((m) => m.id === id);
                if (monster)
                  return `${monster.name} the ${monster.species} · HP ${Math.ceil(monster.hp)}/${monster.maxHp} — trigger: command (guard/hunt)`;
              }
              return proxyHoverLabel(kind, this.tool, this.immersive());
            },
            hoverPos: () => {
              const current = this.proxies.get(key);
              const pos = current?.group.position;
              return pos ? { x: pos.x, y: pos.y + 0.85, z: pos.z } : { x, y: y + 0.85, z };
            },
          },
        );
        proxy = { entity, group, material, flashUntil: -1 };
        this.proxies.set(key, proxy);
      }
      proxy.group.position.set(x, y, z);
    };

    const baseFloor = baseFloorOf(state.rooms);
    const floorYOf = (floor: number): number => floorYOffset(floor, baseFloor);
    for (const m of state.monsters) {
      if (!m.alive) continue;
      const y = floorYOf(creatureFloor(m)) + 0.85;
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
      const y = floorYOf(creatureFloor(intruder)) + 0.85;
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
      }
    }
    // Core + entrance (fixed arch at room (0,-2), centre z=-12).
    const anchor = this.coreAnchor();
    ensure(
      'core',
      'core',
      HIT_VOLUMES.core,
      anchor.x + anchor.facingX * CORE_WALL_STANDOFF,
      anchor.y + CORE_CRYSTAL_HEIGHT,
      anchor.z + anchor.facingZ * CORE_WALL_STANDOFF,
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
    this.sessionLog?.input(`click:${kind}`, target.id ?? target.roomId ?? this.tool);
    const state = this.engine.getState();
    const clickedIntruder =
      kind === 'adventurer' ? state.intruders.find((i) => i.id === target.id) : undefined;
    const action = clickedIntruder?.goal === 'flee' ? 'spare' : clickActionFor(kind, this.tool);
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
      this.resultFeedback(result.ok, 'combo');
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
      this.resultFeedback(result.ok);
      this.toast(result.message);
      return;
    }
    if (action === 'place-trap' && target.roomId) {
      const result = this.engine.placeTrap(target.roomId);
      this.resultFeedback(result.ok, 'build');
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
      this.resultFeedback(result.ok);
      this.toast(result.message);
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
      if (!result.ok) this.sessionLog?.refusal(`manipulate:${kind}`, result.message);
      this.resultFeedback(result.ok);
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
                    ? ' · entrance/practice — not editable'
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
        if (!this.ledger.statModel.open) this.toggleStatScreen();
        else this.toast(message ?? 'The ledger is already raised. Q/E pages it.');
        break;
      case 'manipulate':
        this.manipulateClick('decoration', { roomId: room.id });
        break;
    }
    this.refreshToolLabel(this.engine.getState());
  }

  /** Record a discrete resonance action (see BehaviorSampler). */
  noteAction(event: string, actionTags: string[] = [], interactedTags: string[] = []): void {
    this.sampler.noteAction(event, actionTags, interactedTags);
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
    message = plainText(message);
    // Always record for the wrist watch; in VR that is the ONLY toast
    // surface (nothing floats in front of the eyes).
    this.wristToastText = message;
    this.wristToastUntil = this.elapsed + 6;
    if (this.immersive()) return;
    if (this.opts.onToast) {
      this.opts.onToast(message);
    } else if (this.toastLabel) {
      this.toastLabel.setText(truncateText(message, 160));
      this.toastLabel.setOpacity(1);
      this.toastUntil = this.elapsed + 4.5;
    }
  }

  /**
   * Scene/session toasts in VR land here (wrist watch) instead of a
   * face-floating label. Desktop toasts keep their existing route.
   */
  showWristToast(message: string): void {
    if (!message) return;
    this.wristToastText = plainText(message);
    this.wristToastUntil = this.elapsed + 6;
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
    const state = this.engine.getState();
    const gate =
      tool === 'trap' || tool === 'spawn' || tool === 'promote'
        ? 'defend'
        : tool === 'speak' || tool === 'voice'
          ? 'speak'
          : tool === 'combine'
            ? 'combine'
            : null;
    if (gate && !isUnlocked(state, gate)) {
      const info = unlocksFor(state).find((u) => u.id === gate);
      this.toast(info?.unlockHint ?? 'Not yet — follow the objective.');
      return;
    }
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
    if (tool === this.tool && this.explicitTool) {
      if (tool === 'voice') this.toggleVoice();
      else if (tool === 'promote') this.promoteBest(this.engine.getState());
      else this.cycleSelection(1);
      return;
    }
    this.explicitTool = true;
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
    if (this.immersive()) {
      switch (tool) {
        case 'dig':
          return `BUILD ${roomPurpose(this.selectedBuild.kind).plainName}: point at a wall, pull trigger to dig beyond it. Point at a room for its menu. Flick stick ↑↓ = room purpose.`;
        case 'trap':
          return 'DEFEND: point at a room, pull trigger, choose trap or monster.';
        case 'spawn':
          return `DEFEND ${this.selectedMonster.name}: point at a room, pull trigger, choose Spawn. Flick ↑↓ = species.`;
        case 'reshape':
          return `Change purpose to ${roomPurpose(this.selectedBuild.kind).plainName}: point at a room, pull trigger.`;
        case 'combine':
          return 'COMBINE: hold off-hand grip, wheel ELEMENTS page picks elements; point at a room + trigger fires.';
        case 'speak':
          return `SPEAK ${PHRASES[this.phraseIndex].label}: point at a party, pull trigger. Fleeing? Trigger spares them.`;
        case 'voice':
          return 'VOICE: point + trigger starts/stops listening (if this browser supports it).';
        case 'promote':
          return 'PROMOTE: point at a monster or its room, pull trigger.';
        default:
          return '';
      }
    }
    const key = toolBinding(tool).display;
    switch (tool) {
      case 'dig':
        return `BUILD ${roomPurpose(this.selectedBuild.kind).plainName}: click a wall to dig beyond it, click a room for its menu. Q/E purpose · R shape. (Key ${key} shortcut)`;
      case 'trap':
        return `DEFEND: click a room and choose trap or monster. (Key ${key} = trap shortcut)`;
      case 'spawn':
        return `DEFEND ${this.selectedMonster.name}: click a room to spawn it there. Q/E species. (Key ${key} shortcut)`;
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
          `${roomPurpose(this.selectedBuild.kind).plainName} — ${roomPurpose(this.selectedBuild.kind).effect} From ${levelScaledManaCost(this.selectedBuild.manaCost, state.dungeonLevel)} mana · ${levelScaledDpCost(this.selectedBuild.dpCost, state.dungeonLevel)} Dread (bigger footprint costs more).`,
        );
        this.refreshGhostLabels();
        this.syncGhosts(state);
        break;
      case 'spawn':
        this.monsterIndex = cycleIndex(this.monsterIndex, dir, MONSTER_OPTIONS.length);
        this.toast(
          `${this.selectedMonster.name} · ${levelScaledCosts(this.selectedMonster, state.dungeonLevel).manaCost} mana · ${levelScaledCosts(this.selectedMonster, state.dungeonLevel).dpCost} Dread — ${this.selectedMonster.description}`,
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
            `${element.name} · ${levelScaledCosts(element, state.dungeonLevel).manaCost} mana · ${levelScaledCosts(element, state.dungeonLevel).dpCost} Dread — Enter adds it to the combo.`,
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

  private fireCombine(roomId?: string): boolean {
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
      this.resultFeedback(false);
      this.refreshToolLabel(state);
      return false;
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
    this.resultFeedback(result.ok, 'combo');
    this.toast(
      result.ok && result.result ? `${result.result.name}! ${result.message}` : result.message,
    );
    this.refreshToolLabel(this.engine.getState());
    return result.ok;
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
        if (ghost) this.digAt(ghost.x, ghost.z, ghost.floor, ghost.reroll);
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
      this.sampler.dialogueActive(state) ? 'interrupt_dialogue' : 'speak',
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
          this.sampler.dialogueActive(this.engine.getState()) ? 'interrupt_dialogue' : 'speak',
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
          opacity: 0,
          depthWrite: false,
          polygonOffset: true,
          polygonOffsetFactor: -2,
          polygonOffsetUnits: -2,
        });
        material.userData.owned = true;
        group.visible = !this.bodyMode;
        const entity = this.makeClickable(
          group,
          () => {
            const current = this.plates.get(room.id);
            if (current) this.applyToolToRoom(current.room);
          },
          (hovered) => {
            if (hovered) this.lastRoomId = room.id;
          },
          {
            hoverLabel: () => {
              const current = this.plates.get(room.id)?.room ?? room;
              const editable = engineRoomEditable(this.engine, current.id);
              return roomHoverLabel(
                this.tool,
                {
                  roomName: current.name,
                  kind: current.kind,
                  editable: editable.editable,
                  lockReason: editable.reason ?? current.lockReason,
                  excavating: current.status === 'excavating',
                },
                this.immersive(),
              );
            },
            hoverPos: () => {
              const current = this.plates.get(room.id);
              const pos = current?.group.position;
              return pos
                ? { x: pos.x, y: pos.y + 2.15, z: pos.z }
                : { x: room.x * CELL_SIZE, y: 2.15, z: room.z * CELL_SIZE };
            },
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
              0.07,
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

  /** Execute a contextual room-menu choice (one contextual verb). */
  private executeRoomMenuAction(actionId: string): void {
    const state = this.engine.getState();
    const room = state.rooms.find((r) => r.id === this.roomMenuRoomId);
    this.closeWheel();
    this.wheelPage = 'tools';
    if (!room) return;
    this.lastRoomId = room.id;
    const finish = (
      result: { ok: boolean; message: string },
      cue: FeedbackAction | 'build' | 'spawn' | 'ui' = 'success',
    ) => {
      this.recordResult(`room_menu:${actionId}@${room.name}`, result);
      this.resultFeedback(result.ok, cue);
      this.toast(
        result.ok ? result.message : explainRefusal(result.message, this.engine.getState()),
      );
      this.refreshToolLabel(this.engine.getState());
    };
    switch (actionId) {
      case 'place_trap': {
        const result = this.engine.placeTrap(room.id);
        if (result.ok) this.markTutorialStation('trap');
        finish(result, 'trap_place');
        break;
      }
      case 'remove_trap':
        finish(this.engine.removeTrap(room.id));
        break;
      case 'spawn_monster': {
        const result = this.engine.spawnMonster(this.selectedMonster.species, room.id);
        if (result.ok)
          this.noteAction('spawn', ['spawn', this.selectedMonster.species], [room.kind]);
        finish(result, 'monster_spawn');
        break;
      }
      case 'change_purpose': {
        if (this.selectedBuild.kind === room.kind) {
          // Preview the next purpose; choosing again applies it.
          this.cycleSelection(1);
          this.roomMenuRoomId = room.id;
          this.wheelPage = 'room';
          this.openWheel();
          this.toast(
            `Change ${room.name} to ${roomPurpose(this.selectedBuild.kind).plainName}? ` +
              `${roomPurpose(this.selectedBuild.kind).effect} Choose "Change room purpose" again to apply.`,
          );
        } else {
          const result = this.engine.repurposeRoom(room.id, this.selectedBuild.id);
          if (result.ok)
            this.noteAction('reshape', ['reshape', this.selectedBuild.kind], [room.kind]);
          finish(result, 'build');
        }
        break;
      }
      case 'make_boss':
        finish(
          (
            this.engine as unknown as {
              designateBossRoom?: (id: string) => { ok: boolean; message: string };
            }
          ).designateBossRoom?.(room.id) ?? {
            ok: false,
            message: 'Boss rooms unlock at dungeon level 5.',
          },
          'build',
        );
        break;
      case 'stair_down':
        finish(
          (
            this.engine as unknown as {
              buildStairDown?: (id: string) => { ok: boolean; message: string };
            }
          ).buildStairDown?.(room.id) ?? { ok: false, message: 'Designate a boss room first.' },
          'build',
        );
        break;
      default: {
        const purpose = roomPurpose(room.kind);
        const village = villageDecision(state);
        this.toast(
          `${purpose.plainName} — ${purpose.effect}` +
            (room.traps > 0 ? ` ${room.traps} trap(s) armed.` : '') +
            (village && room.kind === 'entrance' ? ` ${village}` : ''),
        );
      }
    }
  }

  private applyToolToRoom(room: Room): void {
    this.cue();
    this.lastRoomId = room.id;
    if (room.status === 'excavating') {
      this.resultFeedback(false);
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
      const blocked = !editable.editable;
      if (blocked) {
        const plate = this.plates.get(room.id);
        if (plate) plate.flashUntil = this.elapsed + 0.7;
        this.resultFeedback(false);
        const lockers = this.engine
          .getState()
          .intruders.filter((i) => i.alive && !i.isVisitor)
          .map((i) => i.partyName)[0];
        this.toast(
          explainRefusal(
            editable.reason ||
              room.lockReason ||
              (isPermanentLock(room)
                ? `${room.name} cannot be edited — point at a wall to dig beyond it instead.`
                : `🔒 ${lockers ?? 'Adventurers'} lock ${room.name} by being shallower than it. It frees when they leave or go deeper.`),
            this.engine.getState(),
          ),
        );
        return;
      }
    }
    if (this.tool === 'speak' || this.tool === 'voice' || this.tool === 'pause') {
      // Plain room click with a non-edit tool: harvest/inspect it.
      this.manipulateClick('room', { roomId: room.id });
      return;
    }
    // ONE CONTEXTUAL VERB: in Build/Defend modes, point+trigger on a
    // room opens its plain menu (trap / monster / purpose / boss).
    // Explicit keyboard tools (2/3/4/5/9) remain accelerators that
    // apply directly below.
    if (!this.explicitTool && (this.tool === 'dig' || this.tool === 'trap')) {
      this.roomMenuRoomId = room.id;
      this.wheelPage = 'room';
      this.openWheel();
      return;
    }
    switch (this.tool) {
      case 'dig': {
        const green = [...this.ghosts.values()].find((ghost) => ghost.ok);
        this.resultFeedback(Boolean(green));
        this.toast(
          green
            ? `${room.name} is built — point at a wall and pull trigger to dig beyond it.`
            : `${room.name} is built, but no ghost is diggable yet — wait for mana, or flick the dominant stick up/down for a cheaper room.`,
        );
        break;
      }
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
        this.recordResult(`tool:trap@${room.name}`, result);
        this.resultFeedback(result.ok, 'trap_place');
        this.toast(result.message);
        break;
      }
      case 'spawn': {
        const result = this.engine.spawnMonster(this.selectedMonster.species, room.id);
        if (result.ok)
          this.noteAction('spawn', ['spawn', this.selectedMonster.species], [room.kind]);
        this.recordResult(`tool:spawn@${room.name}`, result);
        this.resultFeedback(result.ok, 'monster_spawn');
        this.toast(result.message);
        break;
      }
      case 'reshape': {
        const result = this.engine.repurposeRoom(room.id, this.selectedBuild.id);
        if (result.ok)
          this.noteAction('reshape', ['reshape', this.selectedBuild.kind], [room.kind]);
        this.resultFeedback(result.ok, 'build');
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
   * ghost auto-searches reroll seeds until its footprint is diggable
   * (chooseGhostReroll), so a fresh dungeon shows green ghosts at
   * first sight instead of all-red footprints behind walls. The
   * displayed footprint/cost is exactly what digging charges.
   */
  private syncGhosts(state: GameState): void {
    const baseFloor = baseFloorOf(state.rooms);
    const floor = this.viewFloor;
    const candidates = engineCandidates(this.engine, floor);
    const seen = new Set<string>();
    for (const candidate of candidates) {
      const key = `${floor}:${candidate.x},${candidate.z}`;
      seen.add(key);
      const reroll = chooseGhostReroll(
        (seed) =>
          engineCanBuild(this.engine, this.selectedBuild.id, candidate.x, candidate.z, {
            floor,
            reroll: seed,
          }).ok,
        this.rerollSeed,
      );
      const opts = { floor, reroll };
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
      const footprintKey = `${this.selectedBuild.id}|${reroll}|${footprint.cells.map((c) => `${c.x},${c.z}`).join(';')}|${check.ok ? 1 : 0}|${footprint.manaCost ?? ''}|${footprint.dpCost ?? ''}`;
      let ghost = this.ghosts.get(key);
      if (!ghost) {
        const group = new Group();
        group.position.set(
          candidate.x * CELL_SIZE,
          floorYOffset(floor, baseFloor),
          candidate.z * CELL_SIZE,
        );
        group.visible = !this.bodyMode;
        const material = new MeshBasicMaterial({
          color: '#57d977',
          transparent: true,
          opacity: 0.46,
          depthWrite: false,
          depthTest: false,
          polygonOffset: true,
          polygonOffsetFactor: -4,
          polygonOffsetUnits: -4,
        });
        material.userData.owned = true;
        const cellsGroup = new Group();
        group.add(cellsGroup);
        const crystalMat = new MeshBasicMaterial({
          color: HINT_COLORS[candidate.hint.kind],
          transparent: true,
          opacity: 0.95,
          depthTest: false,
        });
        crystalMat.userData.owned = true;
        const crystal = voxelCone(crystalMat, 0.33, 0.93, 0, 2.35, 0);
        crystal.rotation.x = Math.PI; // point down at the dig site
        crystal.renderOrder = 9;
        group.add(crystal);
        const label = makeTextSprite('', {
          lineHeight: 0.16,
          maxWorldWidth: 2.4,
          depthTest: false,
          borderColor: HINT_COLORS[candidate.hint.kind],
        });
        label.sprite.position.set(0, 2.55, 0);
        group.add(label.sprite);
        const entity = this.makeClickable(
          group,
          () => {
            const current = this.ghosts.get(key);
            this.digAt(candidate.x, candidate.z, floor, current?.reroll ?? this.rerollSeed);
          },
          (hovered) => {
            if (hovered) this.hoveredGhostKey = key;
            else if (this.hoveredGhostKey === key) this.hoveredGhostKey = null;
            const current = this.ghosts.get(key);
            if (current) {
              current.hovered = hovered;
              this.refreshGhostLabel(current);
            }
          },
          {
            hoverLabel: () => {
              const current = this.ghosts.get(key);
              if (!current) return null;
              const afford = current.ok
                ? ''
                : ` ${affordabilityText(this.engine.getState(), current.manaCost ?? 0, current.dpCost ?? 0) ?? ''}`;
              return (
                ghostHoverLabel({
                  buildName: `${roomPurpose(this.selectedBuild.kind).plainName} — ${roomPurpose(this.selectedBuild.kind).effect}`,

                  manaCost: current.manaCost ?? this.selectedBuild.manaCost,
                  dpCost: current.dpCost ?? this.selectedBuild.dpCost,
                  cellCount: current.cellCount,
                  ok: current.ok,
                  message: current.message,
                  hintLabel: current.hint.label,
                  immersive: this.immersive(),
                }) + afford
              );
            },
            hoverPos: () => {
              const current = this.ghosts.get(key);
              const pos = current?.group.position;
              return pos
                ? { x: pos.x, y: pos.y + 3.45, z: pos.z }
                : { x: candidate.x * CELL_SIZE, y: 3.45, z: candidate.z * CELL_SIZE };
            },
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
          reroll,
        };
        this.ghosts.set(key, ghost);
      }
      ghost.reroll = reroll;
      ghost.group.visible = !this.bodyMode;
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
          ghost.cellsGroup.add(voxelBox(ghost.material, 4.9, 0.13, 0.2, ox, 1.7, oz - 2.45));
          ghost.cellsGroup.add(voxelBox(ghost.material, 4.9, 0.13, 0.2, ox, 1.7, oz + 2.45));
          ghost.cellsGroup.add(voxelBox(ghost.material, 0.2, 0.13, 4.9, ox - 2.45, 1.7, oz));
          ghost.cellsGroup.add(voxelBox(ghost.material, 0.2, 0.13, 4.9, ox + 2.45, 1.7, oz));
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
    this.syncWallTargets(state);
  }

  /**
   * Wall dig targets: full-height invisible proxies on every solid
   * wall segment of the focus floor. Pointing at a wall previews the
   * ghost beyond it (hover brightens that footprint); trigger digs
   * exactly that preview. Blocked walls explain themselves. This is
   * the VR/web parity fix: walls were not clickable at all, and the
   * low ghost footprint behind them was easy to miss in-headset.
   */
  private syncWallTargets(state: GameState): void {
    const floor = this.viewFloor;
    const floorY = floorYOffset(floor, baseFloorOf(state.rooms));
    const targets = computeWallTargets(
      state.rooms,
      engineCandidates(this.engine, floor),
      floor,
      floorY,
    );
    const seen = new Set<string>();
    for (const target of targets) {
      seen.add(target.key);
      let wall = this.walls.get(target.key);
      if (!wall) {
        const group = new Group();
        const material = new MeshBasicMaterial({
          color: '#57d977',
          transparent: true,
          opacity: 0,
          depthWrite: false,
          polygonOffset: true,
          polygonOffsetFactor: -6,
          polygonOffsetUnits: -6,
        });
        material.userData.owned = true;
        group.add(voxelBox(material, target.size.w, target.size.h, target.size.d, 0, 0, 0));
        group.visible = !this.bodyMode;
        const key = target.key;
        const entity = this.makeClickable(
          group,
          () => {
            const current = this.walls.get(key);
            if (current) this.clickWall(current.target);
          },
          (hovered) => {
            const current = this.walls.get(key);
            if (!current) return;
            const ghostKey = wallGhostKey(current.target);
            const ghost = this.ghosts.get(ghostKey);
            if (hovered) {
              this.lastRoomId = current.target.roomId;
              if (ghost) {
                ghost.hovered = true;
                this.hoveredGhostKey = ghostKey;
                this.refreshGhostLabel(ghost);
              }
              current.material.color.set(
                current.target.kind === 'blocked' || (ghost && !ghost.ok) ? '#ff4455' : '#57d977',
              );
              current.material.opacity = 0.16;
            } else {
              current.material.opacity = 0;
              if (ghost && this.hoveredGhostKey === ghostKey) {
                ghost.hovered = false;
                this.hoveredGhostKey = null;
                this.refreshGhostLabel(ghost);
              }
            }
          },
          {
            hoverLabel: () => {
              const current = this.walls.get(key);
              if (!current) return null;
              return this.wallHoverText(current.target);
            },
            hoverPos: () => {
              const current = this.walls.get(key);
              const t = current?.target ?? target;
              return { x: t.world.x, y: t.world.y + 1.6, z: t.world.z };
            },
          },
        );
        wall = { entity, group, material, target };
        this.walls.set(key, wall);
      }
      wall.target = target;
      wall.group.position.set(target.world.x, target.world.y, target.world.z);
      wall.group.visible = !this.bodyMode;
    }
    for (const [key, wall] of [...this.walls]) {
      if (!seen.has(key)) {
        this.destroyGroup(wall.entity, wall.group);
        this.walls.delete(key);
        const idx = this.clickables.findIndex((c) => c.entity === wall.entity);
        if (idx >= 0) this.clickables.splice(idx, 1);
      }
    }
  }

  /** Hover text for a wall: dig preview, refusal, or room action. */
  private wallHoverText(target: WallTarget): string {
    if (this.tool !== 'dig' && this.tool !== 'reshape' && this.explicitTool) {
      const state = this.latestState;
      const room = state?.rooms.find((r) => r.id === target.roomId);
      return room
        ? roomHoverLabel(
            this.tool,
            {
              roomName: room.name,
              kind: room.kind,
              editable: engineRoomEditable(this.engine, room.id).editable,
              lockReason: room.lockReason,
              excavating: room.status === 'excavating',
            },
            this.immersive(),
          )
        : target.roomName;
    }
    if (target.kind === 'blocked') return target.reason ?? 'Solid rock.';
    const ghost = this.ghosts.get(wallGhostKey(target));
    const afford =
      ghost && !ghost.ok
        ? ` ${affordabilityText(this.engine.getState(), ghost.manaCost ?? 0, ghost.dpCost ?? 0) ?? ''}`
        : '';
    return (
      wallHoverLabel({
        buildName: `${roomPurpose(this.selectedBuild.kind).plainName} — ${roomPurpose(this.selectedBuild.kind).effect}`,
        manaCost: ghost?.manaCost ?? this.selectedBuild.manaCost,
        dpCost: ghost?.dpCost ?? this.selectedBuild.dpCost,
        cellCount: ghost?.cellCount ?? 1,
        ok: ghost?.ok ?? false,
        message: ghost?.message ?? 'No dig site beyond this wall.',
        immersive: this.immersive(),
      }) + afford
    );
  }

  /** Trigger/click on a wall: dig beyond it, or explain / room action. */
  private clickWall(target: WallTarget): void {
    this.lastRoomId = target.roomId;
    if (this.tool !== 'dig' && this.tool !== 'reshape' && this.explicitTool) {
      const room = this.latestState?.rooms.find((r) => r.id === target.roomId);
      if (room) this.applyToolToRoom(room);
      return;
    }
    if (target.kind === 'blocked') {
      this.sessionLog?.input('wall_click', target.roomName);
      this.sessionLog?.refusal('wall_dig', target.reason ?? 'solid rock');
      this.resultFeedback(false);
      this.toast(target.reason ?? 'Solid rock — no dig site beyond this wall.');
      return;
    }
    const ghost = this.ghosts.get(wallGhostKey(target));
    // Preview = charge: dig with the exact reroll the ghost previewed.
    this.digAt(target.targetX, target.targetZ, target.floor, ghost?.reroll ?? this.rerollSeed);
  }

  private refreshGhostLabels(): void {
    for (const ghost of this.ghosts.values()) this.refreshGhostLabel(ghost);
  }

  private refreshGhostLabel(ghost: GhostVisual): void {
    const pips = Math.round(Math.min(1, Math.max(0, ghost.hint.strength)) * 3);
    const pipText = '●'.repeat(pips) + '○'.repeat(3 - pips);
    ghost.label.setText(
      `${ghostIdleLabel({
        hintLabel: ghost.hint.label,
        ok: ghost.ok,
        manaCost: ghost.manaCost ?? this.selectedBuild.manaCost,
      })} ${pipText}`,
    );
  }

  private digAt(
    x: number,
    z: number,
    floor: number = this.viewFloor,
    reroll: number = this.rerollSeed,
  ): void {
    const result = engineBuild(this.engine, this.selectedBuild.id, x, z, {
      floor,
      reroll,
    });
    this.recordResult(`dig:${this.selectedBuild.id}@${x},${z}f${floor}`, result);
    this.resultFeedback(result.ok, 'dig');
    if (result.ok) {
      this.promptFlags.dug = true;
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

    const suggested = state.resonance.suggestedCombo;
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
          this.toast(
            this.immersive()
              ? `The dungeon dreams of ${names}… COMBINE tool, point + trigger, if you agree.`
              : `The dungeon dreams of ${names}… COMBINE (5, then F), if you agree.`,
          );
        }
      }
    }

    const toolName = TOOL_NAMES[this.tool];
    const key = toolBinding(this.tool).display;
    const build = this.selectedBuild;
    const monster = this.selectedMonster;
    let selection: string;
    let hint: string;
    switch (this.tool) {
      case 'dig':
        selection = `${roomPurpose(build.kind).plainName} — ${roomPurpose(build.kind).effect} · from ${levelScaledManaCost(build.manaCost, state.dungeonLevel)} mana · ${levelScaledDpCost(build.dpCost, state.dungeonLevel)} Dread`;
        hint = 'Point at green ghost + click to dig · Q/E room purpose · R shape';
        break;
      case 'trap':
        selection =
          this.trapMode === 'add'
            ? `Place trap · ${levelScaledManaCost(TRAP_MANA_COST, state.dungeonLevel)} mana · ${levelScaledDpCost(TRAP_DP_COST, state.dungeonLevel)} Dread`
            : 'Remove trap · salvages mana';
        hint = 'Point at a room + click for its menu · Q/E place/remove';
        break;
      case 'spawn':
        selection = `${monster.name} · ${levelScaledCosts(monster, state.dungeonLevel).manaCost} mana · ${levelScaledCosts(monster, state.dungeonLevel).dpCost} Dread`;
        hint = 'Point at a room + click for its menu · Q/E species';
        break;
      case 'reshape':
        selection = `→ ${build.name} · ${levelScaledManaCost(Math.ceil(build.manaCost / 2), state.dungeonLevel)} mana · ${levelScaledDpCost(Math.ceil(build.dpCost / 2), state.dungeonLevel)} Dread`;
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
              const scaled = el
                ? levelScaledCosts(el, state.dungeonLevel)
                : { manaCost: 0, dpCost: 0 };
              return { mana: sum.mana + scaled.manaCost, dp: sum.dp + scaled.dpCost };
            },
            { mana: 0, dp: 0 },
          );
          selection = element
            ? `▸ ${element.name} · ${levelScaledCosts(element, state.dungeonLevel).manaCost} mana · ${levelScaledCosts(element, state.dungeonLevel).dpCost} Dread`
            : '—';
          hint =
            this.selectedElements.length > 0
              ? `Pending: ${pendingNames} · ${pendingCost.mana} mana · ${pendingCost.dp} Dread · F fires · undiscovered: ${undiscovered}`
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
    this.wristSelection = selection;
    if (!this.ledger.toolLabel) return;
    const resonance = state.resonance;
    const awake = VERB_DEFS.filter((d) => resonance.unlockedVerbs.includes(d.id)).map((d) =>
      d.name.toLowerCase(),
    );
    const glow = emissionWord(emissionFactor(state.manaEmission, state.mana));
    const paused = state.paused ? ' · ⏸ PAUSED' : '';
    const level = dungeonLevelOf(state);
    const gate = bossGateOf(state);
    const gateText = gate.required
      ? ` · 👑 boss room for floor ${gate.nextFloor + 1}`
      : gate.bossRoomId
        ? ' · 👑 stair down ready'
        : '';
    const objective = objectiveFor(state);
    const resources =
      `Mana ${Math.floor(state.mana)} (dig/build) · Dread ${Math.floor(state.dp)} (traps/monsters) · ` +
      `Core HP ${Math.ceil(state.coreHp)}/${state.coreMaxHp}`;
    const objectiveLine =
      objective.id === this.objectiveDismissedId
        ? ''
        : `\n◎ ${objective.title}${objective.progress ? ` · ${objective.progress}` : ''}`;
    if (this.immersive()) {
      const vrHint =
        this.tool === 'dig'
          ? 'Point at green ghost · trigger digs · room = menu'
          : this.tool === 'combine'
            ? 'Hold off-hand grip · ELEMENTS page · trigger fires'
            : 'Point + trigger · stick ↔ Build/Defend/Speak · ↑↓ choice';
      this.ledger.toolLabel.setText(
        `${this.modeName()} · ${selection}${paused}\n${vrHint}\n${resources}${objectiveLine}\n${emissionMeter(state).label} · floor ${this.viewFloor + 1} · LV ${level}${gateText}` +
          (awake.length > 0 ? ` · verbs: ${awake.join(', ')}` : ''),
      );
    } else {
      this.ledger.toolLabel.setText(
        `${this.modeName()} · ${selection}${paused}\n${hint} · keys 1-9 shortcuts\n${resources}${objectiveLine}\n${emissionMeter(state).label} · floor ${this.viewFloor + 1} · LV ${level}${gateText}` +
          (awake.length > 0 ? ` · verbs awake: ${awake.join(', ')}` : ''),
      );
    }
    void toolName;
    void key;
    void glow;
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
    const binding = bindingForKey(event.code, event.shiftKey, event.ctrlKey || event.metaKey);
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
    this.sessionLog?.input(`key:${binding.id}`, binding.display);
    switch (binding.id) {
      case 'undo-dig':
        event.preventDefault();
        this.undoDig();
        break;
      case 'test-report':
        event.preventDefault();
        this.copyTestReport();
        break;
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
      case 'save-game': {
        this.cue();
        const message = this.opts.onSaveRequest?.();
        this.toast(message || 'The dungeon remembers. (Saved)');
        break;
      }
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
      case 'mercy-spare':
        this.cue();
        this.toast(this.engine.spareFleeing().message);
        break;
      case 'mercy-stance':
        this.cue();
        this.toast(this.engine.setMercyStance(!this.engine.getState().mercy.stance).message);
        break;
      case 'prestige-prev':
      case 'prestige-next': {
        this.cue();
        const dir = binding.id === 'prestige-next' ? 1 : -1;
        this.prestigeIndex =
          (this.prestigeIndex + dir + PRESTIGE_CATALOG.length) % PRESTIGE_CATALOG.length;
        const def = PRESTIGE_CATALOG[this.prestigeIndex];
        const st = this.engine.getState();
        this.toast(
          `Prestige: ${def.name} tier ${prestigeTier(st, def.id)} — next ${prestigeNextCost(def.id, prestigeTier(st, def.id))} mana (; buys). ${def.effect}`,
        );
        break;
      }
      case 'prestige-buy':
        this.cue();
        this.toast(this.engine.purchasePrestige(PRESTIGE_CATALOG[this.prestigeIndex].id).message);
        break;
      case 'emission-bias':
        this.cue();
        this.toast(this.engine.cycleEmissionBias().message);
        break;
      case 'continue-ending':
        this.cue();
        this.toast(this.engine.continueAfterEnding().message);
        break;
      case 'build-stair':
        this.buildStair();
        break;
      case 'cycle-prev':
        this.cue();
        if (this.ledger.statModel.open) {
          this.ledger.statModel.turnPage(-1);
          this.ledger.drawStatPanel();
        } else {
          this.cycleSelection(-1);
        }
        break;
      case 'cycle-next':
        this.cue();
        if (this.ledger.statModel.open) {
          this.ledger.statModel.turnPage(1);
          this.ledger.drawStatPanel();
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
        if (this.ledger.statModel.open) this.toggleStatScreen();
        else if (this.voice?.isListening) this.toggleVoice();
        else if (this.selectedElements.length > 0) {
          this.selectedElements = [];
          this.toast('Combo cleared. The elements settle back into the dark.');
          this.refreshToolLabel(this.engine.getState());
        } else if (this.latestState) {
          this.objectiveDismissedId = objectiveFor(this.latestState).id;
          this.toast('Objective hidden — it returns when things change.');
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
