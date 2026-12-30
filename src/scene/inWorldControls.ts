/**
 * InWorldControls: edit the dungeon from inside the dungeon.
 *
 * A ring of rune stones around the Core pedestal is the whole editor —
 * no screen outside the dungeon. Click a stone (desktop mouse ray or VR
 * controller ray / poke) to select its tool; click it again to cycle its
 * selection (dig/reshape room type, spawn species, trap add/remove) or
 * fire it (combine, speak). Ghost cells show where you may excavate,
 * coloured by validity, each with a delving-hint crystal (glint/echo/
 * damp/danger/quiet). Clicking a room's floor plate applies the current
 * tool to that room; sealed rooms flash red and explain themselves.
 *
 * Desktop keys: 1-9 select stones, Q/E cycle selection, F fires
 * combine/speak (or toggles the combine cursor element), Space pauses,
 * WASD/arrows pan the player rig, mouse wheel zooms (non-immersive only),
 * hold C to crouch, V to jump (a visual hop of the viewpoint).
 *
 * Total Behavioral Resonance (scene/controls half): this module also runs
 * the behavior sampler — it reads the player pose every frame, aggregates
 * it, and calls engine.observeBehavior() ~4x/sec (plus immediately for
 * discrete actions), and it grows a second arc of resonant verb stones
 * behind the tool stones as state.resonance.unlockedVerbs fills in. No
 * numeric resonance readout anywhere: stones show ready/resting, the
 * gatekeeper stone shows its mode, and the rest is diegetic (see
 * dungeonScene.ts). The engine half lives in src/game/resonance.ts; the
 * structural types below mirror that contract so this file compiles
 * regardless of landing order.
 */
import {
  Group,
  Hovered,
  Quaternion,
  Vector3,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  PokeInteractable,
  Pressed,
  RayInteractable,
  VisibilityState,
  type Entity,
  type World,
} from '@iwsdk/core';
import { BUILD_OPTIONS, COMBINE_ELEMENTS, MONSTER_OPTIONS } from '../game/catalog.js';
import { STORYLETS } from '../game/data.js';
import type { DigHint, GameEngine, GameState, Room } from '../game/types.js';
import type { DungeonAudio } from './audio.js';
import { CELL_SIZE } from './dungeonScene.js';
import { makeTextSprite, truncateText, type TextSprite } from './labels.js';
import {
  colorMaterial,
  disposeObject,
  getVoxelMaterials,
  phaseFor,
  voxelBox,
  voxelCone,
  voxelSphere,
} from './voxel.js';

export type ToolId =
  | 'dig'
  | 'trap'
  | 'spawn'
  | 'reshape'
  | 'combine'
  | 'speak'
  | 'voice'
  | 'pause'
  | 'promote';

const TOOLS: Array<{ id: ToolId; name: string; color: string }> = [
  { id: 'dig', name: 'DIG', color: '#ffd94d' },
  { id: 'trap', name: 'TRAP', color: '#d93b4d' },
  { id: 'spawn', name: 'SPAWN', color: '#57d977' },
  { id: 'reshape', name: 'RESHAPE', color: '#c44dff' },
  { id: 'combine', name: 'COMBINE', color: '#ff9a3d' },
  { id: 'speak', name: 'SPEAK', color: '#7fe7ff' },
  { id: 'voice', name: 'VOICE', color: '#59ffc0' },
  { id: 'pause', name: 'PAUSE', color: '#b9bec9' },
  { id: 'promote', name: 'PROMOTE', color: '#ffe98a' },
];

const PHRASES: Array<{ id: string; label: string; text: string; color: string }> = [
  {
    id: 'bluff',
    label: 'BLUFF',
    text: 'I am ancient and terrible, older than your guild, older than your gods. Kneel.',
    color: '#c44dff',
  },
  {
    id: 'threaten',
    label: 'THREATEN',
    text: 'Leave now, or be devoured. The walls are already hungry.',
    color: '#d93b4d',
  },
  {
    id: 'bribe',
    label: 'BRIBE',
    text: 'Gold for the merciful. Riches beyond your little dreams, if you walk away.',
    color: '#ffd94d',
  },
  {
    id: 'spare',
    label: 'SPARE',
    text: 'Go. Live. Tell them what waits in the dark — tell them of me.',
    color: '#59ffc0',
  },
];

const HINT_COLORS: Record<DigHint['kind'], string> = {
  glint: '#ffd94d',
  echo: '#c44dff',
  damp: '#2fd8c8',
  danger: '#ff4455',
  quiet: '#9aa3b2',
};

const AFFINITY_COLORS: Record<string, string> = {
  Trap_Architecture: '#d93b4d',
  Alchemy_Spores: '#59ffc0',
  Blood_Slaughter: '#a63d40',
  Psychological_Deception: '#c44dff',
  Arcane_Engineering: '#4dd2ff',
  Chaos_Synthesis: '#ff9a3d',
  Dungeon_Ecology: '#57d977',
};

/* ------------------------------------------------------------------ */
/* Total Behavioral Resonance contract (mirror of src/game/resonance.ts) */
/* ------------------------------------------------------------------ */

export interface BehaviorSample {
  dt: number;
  pos: { x: number; z: number };
  height: number;
  gazePitch: number;
  gazeYaw: number;
  yawRate: number;
  speed: number;
  roomKind?: string | null;
  nearTags: string[];
  nearestIntruderDist: number | null;
  dialogueActive: boolean;
  interactedTags: string[];
  actionTags: string[];
  events: string[];
  engagement: number;
  idle: boolean;
}

export interface ResonanceVectorState {
  value: number;
  peak: number;
  scar: number;
  band: string;
  passiveEarned: number;
}

export interface ResonanceState {
  vectors: Record<string, ResonanceVectorState>;
  topIds: string[];
  habits: string[];
  unlockedVerbs: string[];
  verbCooldownUntil: Record<string, number>;
  gatekeeper: { mode: 'open' | 'tolled' | 'locked'; until: number };
  suggestedCombo: string[] | null;
  mycelialSightUntil: number;
}

type ResonanceEngine = GameEngine & {
  observeBehavior?: (sample: BehaviorSample) => void;
  useResonanceVerb?: (
    verbId: string,
    roomId?: string,
  ) => { ok: boolean; message: string } | void;
};

export function resonanceOf(state: GameState): ResonanceState | null {
  const r = (state as GameState & { resonance?: ResonanceState }).resonance;
  return r && typeof r === 'object' ? r : null;
}

const VERB_DEFS: Array<{ id: string; name: string; color: string; hint: string }> = [
  { id: 'mycelial_sight', name: 'MYCELIAL SIGHT', color: '#59ffc0', hint: 'See intruder footsteps through the walls.' },
  { id: 'gatekeeper', name: 'GATEKEEPER', color: '#ffd94d', hint: 'Toll or bar the entrance threshold.' },
  { id: 'vertical_awareness', name: 'VERTICAL AWARENESS', color: '#7fe7ff', hint: 'The ceiling remembers. (Targets the last room you touched.)' },
  { id: 'kinetic_shockwave', name: 'KINETIC SHOCKWAVE', color: '#ff9a3d', hint: 'All that bouncing, released at once.' },
  { id: 'rock_kinship', name: 'ROCK KINSHIP', color: '#c9b896', hint: 'The loose rocks answer their kin.' },
];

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

const CORE_X = 0;
const CORE_Z = -1.4;

interface Clickable {
  entity: Entity;
  group: Group;
  wasPressed: boolean;
  wasHovered: boolean;
  onClick: () => void;
  onHover?: (hovered: boolean) => void;
}

interface VerbStoneVisual {
  verbId: string;
  group: Group;
  stone: Mesh;
  material: MeshLambertMaterial;
  label: TextSprite;
  entity: Entity;
  phase: number;
}

interface StoneVisual {
  tool: ToolId;
  group: Group;
  stone: Mesh;
  material: MeshLambertMaterial;
  label: TextSprite;
}

interface OrbVisual {
  group: Group;
  orb: Mesh;
  material: MeshLambertMaterial;
  ring: Mesh;
  entity: Entity;
}

interface GhostVisual {
  entity: Entity;
  group: Group;
  material: MeshBasicMaterial;
  crystal: Mesh;
  label: TextSprite;
  x: number;
  z: number;
  hint: DigHint;
  ok: boolean;
  message: string;
  hovered: boolean;
  phase: number;
}

interface PlateVisual {
  entity: Entity;
  group: Group;
  material: MeshBasicMaterial;
  room: Room;
  flashUntil: number;
}

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  start(): void;
  stop(): void;
  onresult:
    | ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void)
    | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
}

export interface InWorldControlsOptions {
  onToast?: (message: string) => void;
  audio?: DungeonAudio;
}

export class InWorldControls {
  private readonly world: World;
  private readonly engine: GameEngine;
  private readonly opts: InWorldControlsOptions;
  private readonly unsubscribe: () => void;
  private disposed = false;
  private elapsed = 0;

  private tool: ToolId = 'dig';
  private hoveredTool: ToolId | null = null;
  private buildIndex = 0;
  private monsterIndex = 0;
  private trapMode: 'add' | 'remove' = 'add';
  private phraseIndex = 0;
  private selectedElements: string[] = [];
  private elementCursor = 0;

  private readonly clickables: Clickable[] = [];
  private readonly stones = new Map<ToolId, StoneVisual>();
  private readonly elementOrbs: OrbVisual[] = [];
  private readonly phraseOrbs: OrbVisual[] = [];
  private readonly ghosts = new Map<string, GhostVisual>();
  private readonly plates = new Map<string, PlateVisual>();
  private readonly staticEntities: Entity[] = [];
  private toastLabel: TextSprite | null = null;
  private toastUntil = -1;
  private recognition: SpeechRecognitionLike | null = null;
  private readonly heldKeys = new Set<string>();
  private readonly verbStones = new Map<string, VerbStoneVisual>();
  private lastRoomId: string | null = null;
  private latestState: GameState | null = null;
  private lastSuggestedKey = '';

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

    this.buildPalette();
    this.buildVerbStones();
    this.buildElementOrbs();
    this.buildPhraseOrbs();
    this.buildHelpLabel();
    if (!opts.onToast) this.buildToastLabel();

    const state = engine.getState();
    this.latestState = state;
    this.syncGhosts(state);
    this.syncPlates(state);
    this.refreshStones(state);
    this.refreshOrbVisibility();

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
      this.refreshStones(next);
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
    for (const clickable of this.clickables) {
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
      ghost.material.opacity =
        (digActive ? 0.3 : 0.13) + pulse + (ghost.hovered ? 0.14 : 0);
      ghost.crystal.position.y = 1.55 + Math.sin(time * 2 + ghost.phase) * 0.09;
      ghost.crystal.rotation.y = time * 1.4 + ghost.phase;
    }

    // Room plates: subtle tint with an edit tool, red flash when sealed.
    const editActive =
      this.tool === 'trap' ||
      this.tool === 'spawn' ||
      this.tool === 'reshape' ||
      this.tool === 'combine';
    for (const plate of this.plates.values()) {
      const flashing = time < plate.flashUntil;
      plate.material.color.set(flashing ? '#ff2233' : '#7fe7ff');
      plate.material.opacity = flashing ? 0.38 : editActive ? 0.1 : 0.035;
    }

    // Orb bobbing (only the visible set matters).
    const bob = (orbs: OrbVisual[]): void => {
      for (let i = 0; i < orbs.length; i++) {
        const orb = orbs[i];
        if (!orb.group.visible) continue;
        orb.orb.position.y = Math.sin(time * 2.2 + i * 0.9) * 0.05;
        orb.orb.rotation.y = time * 0.9 + i;
      }
    };
    bob(this.elementOrbs);
    bob(this.phraseOrbs);

    // Selected stone breathes.
    const selected = this.stones.get(this.tool);
    if (selected) {
      const s = 1.16 + Math.sin(time * 3.2) * 0.035;
      selected.stone.scale.set(s, s, s);
    }

    // Desktop pan (non-immersive only; VR uses locomotion).
    if (
      this.heldKeys.size > 0 &&
      this.world.visibilityState.peek() === VisibilityState.NonImmersive
    ) {
      const speed = (this.heldKeys.has('Shift') ? 6.5 : 3.2) * dt;
      const pos = this.world.player.position;
      if (this.heldKeys.has('KeyW') || this.heldKeys.has('ArrowUp')) pos.z -= speed;
      if (this.heldKeys.has('KeyS') || this.heldKeys.has('ArrowDown')) pos.z += speed;
      if (this.heldKeys.has('KeyA') || this.heldKeys.has('ArrowLeft')) pos.x -= speed;
      if (this.heldKeys.has('KeyD') || this.heldKeys.has('ArrowRight')) pos.x += speed;
      pos.x = Math.min(10, Math.max(-10, pos.x));
      pos.z = Math.min(9, Math.max(-16, pos.z));
    }

    // Resonant verb stones breathe when ready, sit dim while resting.
    const resonance = this.latestState ? resonanceOf(this.latestState) : null;
    if (resonance && this.latestState) {
      const now = this.latestState.time;
      for (const verb of this.verbStones.values()) {
        if (!verb.group.visible) continue;
        const resting = (resonance.verbCooldownUntil[verb.verbId] ?? 0) > now;
        const s = resting ? 0.92 : 1.08 + Math.sin(time * 2.6 + verb.phase) * 0.06;
        verb.stone.scale.set(s, s, s);
        verb.stone.rotation.y = time * (resting ? 0.15 : 0.7) + verb.phase;
      }
    }

    // Desktop posture: hold C crouch / V jump hop, applied as a rig offset
    // (diff-applied so wheel zoom keeps working). VR posture is real head
    // height and needs no offset.
    if (this.world.visibilityState.peek() === VisibilityState.NonImmersive) {
      let hop = 0;
      if (this.hopT >= 0) {
        this.hopT += dt;
        const k = this.hopT / 0.45;
        if (k >= 1) this.hopT = -1;
        else hop = Math.sin(k * Math.PI) * 0.55;
      }
      const target = (this.crouchHeld ? -0.55 : 0) + hop;
      this.world.player.position.y += target - this.appliedPostureOffset;
      this.appliedPostureOffset = target;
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
    this.recognition?.stop();
    for (const clickable of this.clickables) {
      this.destroyGroup(clickable.entity, clickable.group);
    }
    for (const ghost of this.ghosts.values()) {
      this.destroyGroup(ghost.entity, ghost.group);
    }
    for (const plate of this.plates.values()) {
      this.destroyGroup(plate.entity, plate.group);
    }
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
    this.verbStones.clear();
    this.ghosts.clear();
    this.plates.clear();
    this.stones.clear();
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

  private buildPalette(): void {
    const mats = getVoxelMaterials();
    const radius = 1.78;
    TOOLS.forEach((tool, i) => {
      const angle = ((i / (TOOLS.length - 1)) - 0.5) * (Math.PI * 0.83);
      const x = CORE_X + Math.sin(angle) * radius;
      const z = CORE_Z + Math.cos(angle) * radius;
      const group = new Group();
      group.position.set(x, 0, z);
      // Stone post + rune stone + coloured crystal tip + label.
      group.add(voxelBox(mats.woodDark, 0.16, 0.78, 0.16, 0, 0.39, 0));
      group.add(voxelBox(mats.stoneDark, 0.44, 0.14, 0.44, 0, 0.82, 0));
      const material = new MeshLambertMaterial({
        color: '#3a3550',
        emissive: tool.color,
        emissiveIntensity: 0.12,
      });
      material.userData.owned = true;
      const stone = voxelBox(material, 0.36, 0.36, 0.36, 0, 1.08, 0, Math.PI / 4);
      group.add(stone);
      group.add(
        voxelCone(colorMaterial(tool.color, { basic: true }), 0.11, 0.3, 0, 1.42, 0),
      );
      const label = makeTextSprite(tool.name, {
        lineHeight: 0.155,
        maxWorldWidth: 1.05,
        borderColor: tool.color,
      });
      label.sprite.position.set(0, 1.86, 0);
      group.add(label.sprite);
      this.stones.set(tool.id, { tool: tool.id, group, stone, material, label });
      this.makeClickable(
        group,
        () => this.pressStone(tool.id),
        (hovered) => {
          this.hoveredTool = hovered ? tool.id : null;
          this.refreshStones(this.engine.getState());
        },
      );
    });
  }

  /**
   * Second arc of resonant verb stones, behind/above the tool stones.
   * Built once, hidden until the engine unlocks each verb; labels show
   * ready/resting (and the gatekeeper's mode) — never numbers.
   */
  private buildVerbStones(): void {
    const mats = getVoxelMaterials();
    const radius = 2.72;
    VERB_DEFS.forEach((def, i) => {
      const angle = ((i / (VERB_DEFS.length - 1)) - 0.5) * (Math.PI * 0.95);
      const group = new Group();
      group.position.set(
        CORE_X + Math.sin(angle) * radius,
        0.55,
        CORE_Z + Math.cos(angle) * radius,
      );
      group.add(voxelBox(mats.stoneDark, 0.13, 0.62, 0.13, 0, 0.31, 0));
      const material = new MeshLambertMaterial({
        color: '#2c2742',
        emissive: def.color,
        emissiveIntensity: 0.65,
      });
      material.userData.owned = true;
      const stone = voxelBox(material, 0.34, 0.46, 0.2, 0, 0.88, 0, Math.PI / 4);
      group.add(stone);
      group.add(voxelCone(colorMaterial(def.color, { basic: true }), 0.1, 0.3, 0, 1.28, 0));
      const label = makeTextSprite(def.name, {
        lineHeight: 0.14,
        maxWorldWidth: 1.25,
        borderColor: def.color,
      });
      label.sprite.position.set(0, 1.66, 0);
      group.add(label.sprite);
      group.visible = false;
      const entity = this.makeClickable(group, () => this.pressVerbStone(def.id));
      entity.removeComponent(RayInteractable);
      entity.removeComponent(PokeInteractable);
      this.verbStones.set(def.id, {
        verbId: def.id, group, stone, material, label, entity, phase: i * 1.37,
      });
    });
  }

  private pressVerbStone(verbId: string): void {
    this.cue();
    const state = this.engine.getState();
    const resonance = resonanceOf(state);
    if (resonance && (resonance.verbCooldownUntil[verbId] ?? 0) > state.time) {
      this.toast('The stone is still dreaming. Let it rest.');
      return;
    }
    const def = VERB_DEFS.find((d) => d.id === verbId);
    const engine = this.engine as ResonanceEngine;
    if (!engine.useResonanceVerb) {
      this.toast(def ? `${def.name}: ${def.hint}` : 'The stone hums, unanswered.');
      return;
    }
    const result = engine.useResonanceVerb(
      verbId,
      verbId === 'vertical_awareness' ? (this.lastRoomId ?? undefined) : undefined,
    );
    this.noteAction(`verb_${verbId}`, [verbId, 'resonance_verb'], []);
    this.toast(result?.message ?? (def ? `${def.name} stirs the dungeon.` : 'It stirs.'));
    this.refreshStones(this.engine.getState());
  }

  private refreshVerbStones(state: GameState): void {
    const resonance = resonanceOf(state);
    for (const verb of this.verbStones.values()) {
      const unlocked = !!resonance && resonance.unlockedVerbs.includes(verb.verbId);
      verb.group.visible = unlocked;
      const has = verb.entity.hasComponent(RayInteractable);
      if (unlocked && !has) {
        verb.entity.addComponent(RayInteractable);
        verb.entity.addComponent(PokeInteractable);
      } else if (!unlocked && has) {
        verb.entity.removeComponent(RayInteractable);
        verb.entity.removeComponent(PokeInteractable);
      }
      if (!unlocked || !resonance) continue;
      const def = VERB_DEFS.find((d) => d.id === verb.verbId);
      const resting = (resonance.verbCooldownUntil[verb.verbId] ?? 0) > state.time;
      let sub = resting ? '…resting' : '✦ ready';
      if (verb.verbId === 'gatekeeper') {
        sub = resonance.gatekeeper.mode === 'open'
          ? '✦ threshold open'
          : resonance.gatekeeper.mode === 'tolled'
            ? '✦ toll demanded'
            : '✦ threshold barred';
        if (resting) sub += ' · resting';
      }
      verb.label.setText(`${def?.name ?? verb.verbId}\n${sub}`);
      verb.material.emissiveIntensity = resting ? 0.18 : 0.75;
    }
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
    for (const t of actionTags) if (!this.pendingActionTags.includes(t)) this.pendingActionTags.push(t);
    for (const t of interactedTags) if (!this.pendingInteractedTags.includes(t)) this.pendingInteractedTags.push(t);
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
   * world->grid by CELL_SIZE (rooms are 4m cells, core chamber at 0,0);
   * height is real head height, so crouch/jump come from the body.
   * Desktop/IWER: pan target (player rig x/z) is the lingering position,
   * gaze from camera quaternion with mouse-position pitch/yaw as the
   * look proxy when the camera itself is still, wheel zoom lifts the
   * sampled height a little, WASD pan is movement, C/V are crouch/jump.
   */
  private sampleBehavior(dt: number, time: number): void {
    if (dt <= 0) return;
    const immersive = this.world.visibilityState.peek() !== VisibilityState.NonImmersive;
    const worldAny = this.world as unknown as {
      player: { position: Vector3; head?: { getWorldPosition(v: Vector3): Vector3; getWorldQuaternion(q: Quaternion): Quaternion } };
      camera?: { getWorldPosition(v: Vector3): Vector3; getWorldQuaternion(q: Quaternion): Quaternion };
    };
    const head = worldAny.player.head ?? worldAny.camera;
    let worldX = this.world.player.position.x;
    let worldZ = this.world.player.position.z;
    let height = 1.6 + this.appliedPostureOffset +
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
      const active = this.poseSpeed > 0.03 || Math.abs(dyaw) / dt > 0.04 || Math.abs(dpitch) / dt > 0.04;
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
    const engine = this.engine as ResonanceEngine;
    const dt = Math.max(0.001, this.sampleAccum);
    this.sampleAccum = 0;
    if (!engine.observeBehavior) {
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
        if (room.status === 'excavating') { addTag('loose_rocks'); addTag('excavating'); }
        if (room.discovery) for (const t of ROOM_NEAR_TAGS[room.discovery] ?? []) addTag(t);
        if (room.traps > 0) addTag('traps');
        for (const t of room.tags) addTag(t);
      }
    }
    // Inventory hovers at the Core: lingering there means lingering near it.
    if (Math.hypot(this.poseGridX, this.poseGridZ + 0.35) <= 1) {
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
      dialogue && this.poseSpeed > 0.35 && nearestIntruderDist !== null &&
      this.prevIntruderDist !== null && nearestIntruderDist > this.prevIntruderDist + 0.04 &&
      nearestIntruderDist < 3.5 && this.elapsed - this.lastWalkAwayAt > 5
    ) {
      events.push('walk_away_mid_sentence');
      this.lastWalkAwayAt = this.elapsed;
    }
    this.prevIntruderDist = nearestIntruderDist;
    const engagement = Math.min(1, Math.max(0,
      0.12 +
      Math.min(0.4, this.headMoveWindow * 0.55) +
      Math.min(0.3, this.interactionsWindow * 0.16) +
      Math.min(0.25, this.subSpotWindow * 0.07) +
      Math.min(0.2, this.poseSpeed * 0.25),
    ));
    engine.observeBehavior({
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

  private buildElementOrbs(): void {
    COMBINE_ELEMENTS.forEach((element, i) => {
      const row = i < 8 ? 0 : 1;
      const col = i % 8;
      const radius = row === 0 ? 2.02 : 2.34;
      const spread = row === 0 ? 1.08 : 0.9;
      const angle = ((col / 7) - 0.5) * spread;
      const group = new Group();
      group.position.set(
        CORE_X + Math.sin(angle) * radius,
        row === 0 ? 1.35 : 1.78,
        CORE_Z + Math.cos(angle) * radius,
      );
      const color = AFFINITY_COLORS[element.affinity] ?? '#ffffff';
      const material = new MeshLambertMaterial({
        color,
        emissive: color,
        emissiveIntensity: 0.35,
      });
      material.userData.owned = true;
      const orb = voxelSphere(material, 0.13, 0, 0, 0);
      group.add(orb);
      const ring = voxelBox(
        colorMaterial('#ffffff', { basic: true, transparent: true, opacity: 0.8 }),
        0.42,
        0.03,
        0.42,
        0,
        -0.2,
        0,
        Math.PI / 4,
      );
      ring.visible = false;
      group.add(ring);
      const label = makeTextSprite(
        `${element.name}\n${element.manaCost}M ${element.dpCost}DP`,
        { lineHeight: 0.095, maxWorldWidth: 0.8, borderColor: color },
      );
      label.sprite.position.set(0, 0.34, 0);
      group.add(label.sprite);
      group.visible = false;
      const entity = this.makeClickable(group, () => {
        if (this.tool === 'combine') this.toggleElement(element.id);
      });
      this.elementOrbs.push({ group, orb, material, ring, entity });
    });
  }

  private buildPhraseOrbs(): void {
    PHRASES.forEach((phrase, i) => {
      const angle = ((i / (PHRASES.length - 1)) - 0.5) * 1.55;
      const radius = 2.15;
      const group = new Group();
      group.position.set(
        CORE_X + Math.sin(angle) * radius,
        1.5,
        CORE_Z + Math.cos(angle) * radius,
      );
      const material = new MeshLambertMaterial({
        color: phrase.color,
        emissive: phrase.color,
        emissiveIntensity: 0.4,
      });
      material.userData.owned = true;
      const orb = voxelSphere(material, 0.17, 0, 0, 0);
      group.add(orb);
      const ring = voxelBox(
        colorMaterial('#ffffff', { basic: true, transparent: true, opacity: 0.8 }),
        0.5,
        0.03,
        0.5,
        0,
        -0.26,
        0,
        Math.PI / 4,
      );
      ring.visible = false;
      group.add(ring);
      const label = makeTextSprite(phrase.label, {
        lineHeight: 0.14,
        maxWorldWidth: 0.95,
        borderColor: phrase.color,
      });
      label.sprite.position.set(0, 0.42, 0);
      group.add(label.sprite);
      group.visible = false;
      const entity = this.makeClickable(group, () => {
        if (this.tool === 'speak') {
          this.phraseIndex = i;
          this.speakPhrase(i);
          this.refreshStones(this.engine.getState());
        }
      });
      this.phraseOrbs.push({ group, orb, material, ring, entity });
    });
  }

  private buildHelpLabel(): void {
    const label = makeTextSprite(
      'RUNE STONES edit the dungeon\nClick a stone: tool · click again: cycle / fire\nGhost cells: dig here · room floors: apply tool\nKeys 1–9 · Q/E cycle · F fire · Space pause\nWASD pan · wheel zoom · hold C crouch · V jump',
      {
        lineHeight: 0.125,
        maxWorldWidth: 2.3,
        wrapWidthPx: 900,
        background: 'rgba(10, 8, 20, 0.55)',
      },
    );
    label.sprite.position.set(1.55, 1.95, 1.35);
    this.staticEntities.push(this.world.createTransformEntity(label.sprite));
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
      this.toastLabel.setText(truncateText(message, 110));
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
    this.refreshOrbVisibility();
    this.refreshStones(this.engine.getState());
    this.refreshGhostLabels();
  }

  private pressStone(tool: ToolId): void {
    this.cue();
    const state = this.engine.getState();
    switch (tool) {
      case 'voice':
        this.startVoice();
        return;
      case 'pause':
        this.engine.setPaused(!state.paused);
        this.toast(state.paused ? 'The dungeon stirs again.' : 'Time holds its breath. (Paused)');
        this.refreshStones(this.engine.getState());
        return;
      case 'promote':
        this.promoteBest(state);
        return;
      default:
        break;
    }
    if (tool !== this.tool) {
      this.setTool(tool);
      this.toast(this.toolHint(tool));
      return;
    }
    // Clicking the selected stone cycles its selection or fires it.
    switch (tool) {
      case 'dig':
      case 'reshape':
        this.cycleSelection(1);
        break;
      case 'spawn':
        this.cycleSelection(1);
        break;
      case 'trap':
        this.trapMode = this.trapMode === 'add' ? 'remove' : 'add';
        this.toast(
          this.trapMode === 'add'
            ? 'TRAP: click a room to place a trap.'
            : 'TRAP: click a room to remove a trap.',
        );
        this.refreshStones(state);
        break;
      case 'combine':
        this.fireCombine();
        break;
      case 'speak':
        this.speakPhrase(this.phraseIndex);
        break;
      default:
        break;
    }
  }

  private toolHint(tool: ToolId): string {
    switch (tool) {
      case 'dig':
        return `DIG ${this.selectedBuild.name}: click a ghost cell to excavate. Click DIG again to cycle rooms.`;
      case 'trap':
        return 'TRAP: click a room floor to place a trap. Click TRAP again for remove mode.';
      case 'spawn':
        return `SPAWN ${this.selectedMonster.name}: click a room to spawn it there.`;
      case 'reshape':
        return `RESHAPE into ${this.selectedBuild.name}: click an unsealed room.`;
      case 'combine':
        return 'COMBINE: pick up to 3 element orbs, then click a room (or COMBINE for the Core chamber).';
      case 'speak':
        return 'SPEAK: tap a phrase orb to whisper it into the dark.';
      default:
        return '';
    }
  }

  private cycleSelection(dir: 1 | -1): void {
    const state = this.engine.getState();
    switch (this.tool) {
      case 'dig':
      case 'reshape':
        this.buildIndex =
          (this.buildIndex + dir + BUILD_OPTIONS.length) % BUILD_OPTIONS.length;
        this.toast(
          `${this.selectedBuild.name} · ${this.selectedBuild.manaCost} mana · ${this.selectedBuild.dpCost} DP — ${this.selectedBuild.description}`,
        );
        this.refreshGhostLabels();
        this.syncGhosts(state);
        break;
      case 'spawn':
        this.monsterIndex =
          (this.monsterIndex + dir + MONSTER_OPTIONS.length) % MONSTER_OPTIONS.length;
        this.toast(
          `${this.selectedMonster.name} · ${this.selectedMonster.manaCost} mana · ${this.selectedMonster.dpCost} DP — ${this.selectedMonster.description}`,
        );
        break;
      case 'speak':
        this.phraseIndex = (this.phraseIndex + dir + PHRASES.length) % PHRASES.length;
        this.refreshOrbVisibility();
        break;
      case 'combine':
        this.elementCursor =
          (this.elementCursor + dir + COMBINE_ELEMENTS.length) % COMBINE_ELEMENTS.length;
        this.refreshOrbVisibility();
        break;
      case 'trap':
        this.trapMode = this.trapMode === 'add' ? 'remove' : 'add';
        break;
      default:
        break;
    }
    this.refreshStones(state);
  }

  private toggleElement(elementId: string): void {
    this.cue();
    const existing = this.selectedElements.indexOf(elementId);
    if (existing >= 0) {
      this.selectedElements.splice(existing, 1);
    } else if (this.selectedElements.length >= 3) {
      this.toast('Three elements at most — the dungeon can only hold so much chaos.');
      return;
    } else {
      this.selectedElements.push(elementId);
    }
    const names = this.selectedElements
      .map((id) => COMBINE_ELEMENTS.find((e) => e.id === id)?.name ?? id)
      .join(' + ');
    this.toast(
      this.selectedElements.length === 0
        ? 'COMBINE: pick up to 3 element orbs.'
        : `Combining: ${names}. Click a room, or COMBINE / F for the Core chamber.`,
    );
    this.refreshOrbVisibility();
    this.refreshStones(this.engine.getState());
  }

  private fireCombine(roomId?: string): void {
    if (this.selectedElements.length === 0) {
      this.toast('Pick up to 3 element orbs first.');
      return;
    }
    const elements = [...this.selectedElements];
    const result = this.engine.combine(elements, roomId);
    if (result.ok) {
      const tags: string[] = ['combine'];
      for (const id of elements) {
        const el = COMBINE_ELEMENTS.find((e) => e.id === id);
        tags.push(id);
        if (el) tags.push(...el.tags);
      }
      this.noteAction('combine', tags, elements);
    }
    this.toast(
      result.ok && result.result
        ? `${result.result.name}! ${result.message}`
        : result.message,
    );
    if (result.ok) {
      this.selectedElements = [];
      this.refreshOrbVisibility();
      this.refreshStones(this.engine.getState());
    }
  }

  private speakPhrase(index: number): void {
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
    const outcome = storylet?.allowed_outcomes.find((o) =>
      o.toLowerCase().includes(phrase.id),
    );
    const pending = outcome
      ? this.engine.quickReply(outcome)
      : this.engine.submitPlayerInput(phrase.text);
    void pending.then((result) => {
      if (result.message) this.toast(result.message);
    });
  }

  private promoteBest(state: GameState): void {
    const candidates = state.monsters
      .filter((m) => m.alive && m.faction === 'dungeon' && !m.boss)
      .sort((a, b) => b.deeds - a.deeds);
    if (candidates.length === 0) {
      this.toast('No monster to promote yet — spawn one and let it earn deeds.');
      return;
    }
    const best = candidates[0];
    const result = this.engine.promoteBoss(best.id);
    if (result.ok) this.noteAction('promote', ['promote', best.species], [best.species]);
    this.toast(result.message);
    this.refreshStones(this.engine.getState());
  }

  private startVoice(): void {
    const w = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    const Ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
    if (!Ctor) {
      this.toast('Voice is not supported in this browser — use the whisper box or phrase orbs.');
      return;
    }
    if (this.recognition) {
      this.recognition.stop();
      return;
    }
    const recognition = new Ctor();
    this.recognition = recognition;
    recognition.lang = 'en-US';
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;
    this.toast('Listening… speak, Core.');
    recognition.onresult = (event) => {
      const transcript = event.results[0]?.[0]?.transcript?.trim();
      if (transcript) {
        this.toast(`You whisper: “${transcript}”`);
        this.noteAction(
          this.dialogueActive(this.engine.getState()) ? 'interrupt_dialogue' : 'speak',
          ['speak', 'voice'],
          ['intruder'],
        );
        void this.engine.submitPlayerInput(transcript).then((result) => {
          if (result.message) this.toast(result.message);
        });
      }
    };
    const done = (): void => {
      if (this.recognition === recognition) this.recognition = null;
    };
    recognition.onerror = () => {
      done();
      this.toast('The dungeon could not hear that.');
    };
    recognition.onend = done;
    try {
      recognition.start();
    } catch {
      done();
      this.toast('Voice could not start here.');
    }
  }

  /* ---------------------------------------------------------------- */
  /* Room plates                                                       */
  /* ---------------------------------------------------------------- */

  private syncPlates(state: GameState): void {
    const seen = new Set<string>();
    for (const room of state.rooms) {
      seen.add(room.id);
      let plate = this.plates.get(room.id);
      if (!plate) {
        const group = new Group();
        group.position.set(room.x * CELL_SIZE, 0, room.z * CELL_SIZE);
        const material = new MeshBasicMaterial({
          color: '#7fe7ff',
          transparent: true,
          opacity: 0.035,
          depthWrite: false,
        });
        material.userData.owned = true;
        // Thin floor plate: item props and ghost cells float above it, so
        // their rays land first; the plate catches room clicks.
        group.add(voxelBox(material, 3.7, 0.04, 3.7, 0, 0.02, 0));
        const entity = this.makeClickable(group, () => {
          const current = this.plates.get(room.id);
          if (current) this.applyToolToRoom(current.room);
        });
        plate = { entity, group, material, room, flashUntil: -1 };
        this.plates.set(room.id, plate);
      }
      plate.room = room;
      plate.group.position.set(room.x * CELL_SIZE, 0, room.z * CELL_SIZE);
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
    if (room.locked && editTools.includes(this.tool)) {
      const plate = this.plates.get(room.id);
      if (plate) plate.flashUntil = this.elapsed + 0.7;
      this.toast(
        room.lockReason ??
          `Sealed: an adventurer has entered ${room.name}; it can no longer be edited.`,
      );
      return;
    }
    switch (this.tool) {
      case 'dig':
        this.toast(`${room.name} is already excavated — RESHAPE changes a room.`);
        break;
      case 'trap': {
        const result =
          this.trapMode === 'add'
            ? this.engine.placeTrap(room.id)
            : this.engine.removeTrap(room.id);
        if (result.ok)
          this.noteAction(
            this.trapMode === 'add' ? 'place_trap' : 'remove_trap',
            ['trap', room.kind],
            [room.kind],
          );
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
      case 'speak':
        this.toast('Tap a phrase orb to speak.');
        break;
      default:
        this.toast('Select a rune stone first.');
        break;
    }
  }

  /* ---------------------------------------------------------------- */
  /* Ghost dig cells                                                   */
  /* ---------------------------------------------------------------- */

  private syncGhosts(state: GameState): void {
    void state;
    const candidates = this.engine.candidateCells();
    const seen = new Set<string>();
    for (const candidate of candidates) {
      const key = `${candidate.x},${candidate.z}`;
      seen.add(key);
      const check = this.engine.canBuildAt(
        this.selectedBuild.id,
        candidate.x,
        candidate.z,
      );
      let ghost = this.ghosts.get(key);
      if (!ghost) {
        const group = new Group();
        group.position.set(candidate.x * CELL_SIZE, 0, candidate.z * CELL_SIZE);
        const material = new MeshBasicMaterial({
          color: '#57d977',
          transparent: true,
          opacity: 0.15,
          depthWrite: false,
        });
        material.userData.owned = true;
        group.add(voxelBox(material, 3.4, 1.1, 3.4, 0, 0.55, 0));
        // Top edge frame so the cell reads from above / at a distance.
        group.add(voxelBox(material, 3.5, 0.09, 0.14, 0, 1.12, -1.68));
        group.add(voxelBox(material, 3.5, 0.09, 0.14, 0, 1.12, 1.68));
        group.add(voxelBox(material, 0.14, 0.09, 3.5, -1.68, 1.12, 0));
        group.add(voxelBox(material, 0.14, 0.09, 3.5, 1.68, 1.12, 0));
        const crystal = voxelCone(
          colorMaterial(HINT_COLORS[candidate.hint.kind], { basic: true }),
          0.22,
          0.62,
          0,
          1.55,
          0,
        );
        crystal.rotation.x = Math.PI; // point down at the dig site
        group.add(crystal);
        const label = makeTextSprite('', {
          lineHeight: 0.16,
          maxWorldWidth: 2.0,
          borderColor: HINT_COLORS[candidate.hint.kind],
        });
        label.sprite.position.set(0, 2.3, 0);
        group.add(label.sprite);
        const entity = this.makeClickable(
          group,
          () => this.digAt(candidate.x, candidate.z),
          (hovered) => {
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
          hint: candidate.hint,
          ok: check.ok,
          message: check.message,
          hovered: false,
          phase: phaseFor(key),
        };
        this.ghosts.set(key, ghost);
      }
      ghost.hint = candidate.hint;
      ghost.ok = check.ok;
      ghost.message = check.message;
      ghost.material.color.set(check.ok ? '#57d977' : '#ff4455');
      this.refreshGhostLabel(ghost);
    }
    for (const [key, ghost] of [...this.ghosts]) {
      if (!seen.has(key)) {
        this.destroyGroup(ghost.entity, ghost.group);
        this.ghosts.delete(key);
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
      ghost.label.setText(
        `${build.name} · ${build.manaCost}M ${build.dpCost}DP\n${ghost.hint.label} ${pipText}\n${
          ghost.ok ? 'Click to excavate' : truncateText(ghost.message, 64)
        }`,
      );
    } else {
      ghost.label.setText(`${ghost.hint.label} ${pipText}`);
    }
  }

  private digAt(x: number, z: number): void {
    this.cue();
    const result = this.engine.buildAt(this.selectedBuild.id, x, z);
    if (result.ok) {
      if (result.roomId) this.lastRoomId = result.roomId;
      this.noteAction('dig', ['dig', this.selectedBuild.kind, 'loose_rocks'], ['loose_rocks']);
    }
    const hintText = result.hint ? ` ${result.hint.label}.` : '';
    this.toast(`${result.message}${result.ok ? hintText : ''}`);
    if (result.ok && this.tool !== 'dig') this.setTool('dig');
  }

  /* ---------------------------------------------------------------- */
  /* Stone / orb refresh                                               */
  /* ---------------------------------------------------------------- */

  private stoneLabel(tool: ToolId, state: GameState): string {
    const build = this.selectedBuild;
    const monster = this.selectedMonster;
    switch (tool) {
      case 'dig':
        return `DIG\n${build.name} · ${build.manaCost}M ${build.dpCost}DP`;
      case 'trap':
        return `TRAP\n${this.trapMode === 'add' ? 'Place trap' : 'Remove trap'}`;
      case 'spawn':
        return `SPAWN\n${monster.name} · ${monster.manaCost}M ${monster.dpCost}DP`;
      case 'reshape':
        return `RESHAPE\n→ ${build.name} · ${build.manaCost}M ${build.dpCost}DP`;
      case 'combine': {
        const suggested = resonanceOf(state)?.suggestedCombo;
        if (suggested && suggested.length > 0 && this.selectedElements.length === 0) {
          const names = suggested
            .map((id) => COMBINE_ELEMENTS.find((e) => e.id === id || e.name === id)?.name ?? id)
            .join(' + ');
          return `COMBINE ✦\n${names}?`;
        }
        return `COMBINE\n${this.selectedElements.length}/3 elements`;
      }
      case 'speak':
        return `SPEAK\n${PHRASES[this.phraseIndex].label}`;
      case 'voice':
        return 'VOICE\nSpeak aloud';
      case 'pause':
        return state.paused ? 'RESUME\nSim paused' : 'PAUSE\nContinual sim';
      case 'promote': {
        const best = state.monsters
          .filter((m) => m.alive && m.faction === 'dungeon' && !m.boss)
          .sort((a, b) => b.deeds - a.deeds)[0];
        return best
          ? `PROMOTE\n${best.name} · ${best.deeds} deeds`
          : 'PROMOTE\nNo candidate';
      }
    }
  }

  private refreshStones(state: GameState): void {
    this.refreshVerbStones(state);
    // Suggested combo: preselect its elements once, when it first appears
    // (only into an empty selection — never override the player's picks).
    const suggested = resonanceOf(state)?.suggestedCombo ?? null;
    const suggestedKey = suggested ? suggested.join(',') : '';
    if (suggestedKey !== this.lastSuggestedKey) {
      this.lastSuggestedKey = suggestedKey;
      if (suggested && suggested.length > 0 && this.selectedElements.length === 0) {
        const ids = suggested
          .map((id) => COMBINE_ELEMENTS.find((e) => e.id === id || e.name === id)?.id)
          .filter((id): id is string => !!id)
          .slice(0, 3);
        if (ids.length > 0) {
          this.selectedElements = ids;
          this.refreshOrbVisibility();
          const names = ids
            .map((id) => COMBINE_ELEMENTS.find((e) => e.id === id)?.name ?? id)
            .join(' + ');
          this.toast(`The dungeon dreams of ${names}… COMBINE, if you agree.`);
        }
      }
    }
    for (const stone of this.stones.values()) {
      stone.label.setText(this.stoneLabel(stone.tool, state));
      const selected = stone.tool === this.tool;
      const hovered = stone.tool === this.hoveredTool;
      stone.material.emissiveIntensity = selected ? 0.9 : hovered ? 0.5 : 0.12;
      if (!selected) {
        const s = hovered ? 1.08 : 1;
        stone.stone.scale.set(s, s, s);
      }
    }
  }

  private refreshOrbVisibility(): void {
    const combineActive = this.tool === 'combine';
    this.elementOrbs.forEach((orb, i) => {
      orb.group.visible = combineActive;
      this.setOrbInteractable(orb, combineActive);
      const element = COMBINE_ELEMENTS[i];
      const selected = this.selectedElements.includes(element.id);
      orb.material.emissiveIntensity = selected ? 1.25 : 0.35;
      const s = selected ? 1.4 : 1;
      orb.orb.scale.set(0.26 * s, 0.26 * s, 0.26 * s);
      orb.ring.visible = combineActive && i === this.elementCursor;
    });
    const speakActive = this.tool === 'speak';
    this.phraseOrbs.forEach((orb, i) => {
      orb.group.visible = speakActive;
      this.setOrbInteractable(orb, speakActive);
      const selected = i === this.phraseIndex;
      orb.material.emissiveIntensity = selected ? 1.1 : 0.4;
      orb.ring.visible = speakActive && selected;
    });
  }

  private setOrbInteractable(orb: OrbVisual, active: boolean): void {
    const has = orb.entity.hasComponent(RayInteractable);
    if (active && !has) {
      orb.entity.addComponent(RayInteractable);
      orb.entity.addComponent(PokeInteractable);
    } else if (!active && has) {
      orb.entity.removeComponent(RayInteractable);
      orb.entity.removeComponent(PokeInteractable);
    }
  }

  /* ---------------------------------------------------------------- */
  /* Desktop keys / wheel                                              */
  /* ---------------------------------------------------------------- */

  private handleKey(event: KeyboardEvent, down: boolean): void {
    const target = event.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.isContentEditable)
    ) {
      return;
    }
    if (event.code === 'KeyC') {
      this.crouchHeld = down;
      if (down && !event.repeat) this.noteAction('crouch', ['crouch'], []);
      return;
    }
    if (event.code === 'KeyV') {
      if (down && !event.repeat && this.hopT < 0) {
        this.hopT = 0;
        this.noteAction('jump', ['jump'], []);
      }
      return;
    }
    const panKeys = [
      'KeyW', 'KeyA', 'KeyS', 'KeyD',
      'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
    ];
    if (panKeys.includes(event.code) || event.code === 'ShiftLeft' || event.code === 'ShiftRight') {
      if (down) this.heldKeys.add(event.code === 'ShiftLeft' || event.code === 'ShiftRight' ? 'Shift' : event.code);
      else this.heldKeys.delete(event.code === 'ShiftLeft' || event.code === 'ShiftRight' ? 'Shift' : event.code);
      if (event.code.startsWith('Arrow')) event.preventDefault();
      return;
    }
    if (!down || event.repeat) return;
    if (event.code.startsWith('Digit')) {
      const index = Number(event.code.slice(5)) - 1;
      const tool = TOOLS[index];
      if (tool) this.pressStone(tool.id);
      return;
    }
    switch (event.code) {
      case 'KeyQ':
        this.cycleSelection(-1);
        break;
      case 'KeyE':
        this.cycleSelection(1);
        break;
      case 'Space': {
        event.preventDefault();
        const state = this.engine.getState();
        this.engine.setPaused(!state.paused);
        this.toast(state.paused ? 'The dungeon stirs again.' : 'Time holds its breath. (Paused)');
        this.refreshStones(this.engine.getState());
        break;
      }
      case 'KeyF':
        if (this.tool === 'combine') {
          const element = COMBINE_ELEMENTS[this.elementCursor];
          if (element) this.toggleElement(element.id);
        } else if (this.tool === 'speak') {
          this.speakPhrase(this.phraseIndex);
        }
        break;
      case 'Enter':
        if (this.tool === 'combine') this.fireCombine();
        else if (this.tool === 'speak') this.speakPhrase(this.phraseIndex);
        break;
      default:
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
    pos.y = Math.min(7, Math.max(0, pos.y + dir * 0.45));
    pos.z = Math.min(9, Math.max(-16, pos.z + dir * 0.55));
  }
}
