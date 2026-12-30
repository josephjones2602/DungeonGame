/**
 * InWorldControls: edit the dungeon from inside the dungeon, keyboard-first.
 *
 * Joseph's directive: no clickable tool widgets around the Core — the only
 * carving left is one rune tablet beside the pedestal listing the keyboard
 * controls (generated from KEYMAP in keymap.ts, the single source of truth
 * for bindings, tablet text, and tests). Tools are chosen with keys 1-9,
 * selections cycle with Q/E, F fires/toggles, Enter confirms, resonant
 * verbs live on Shift+1..5, Space pauses, WASD/arrows pan, wheel zooms,
 * hold C crouches and V jumps (resonance). Pointing — desktop mouse ray or
 * VR controller ray/poke — only confirms targets: ghost cells dig, room
 * floors apply the current tool, items absorb (grabbing stays in
 * dungeonScene.ts).
 *
 * Combine is discovery-gated: Q/E cycles only state.discoveredElements,
 * Enter adds the highlighted element to the pending combo (up to 3,
 * Enter-on-full fires), F fires at the last pointed room or the Core
 * chamber. Undiscovered elements are never selectable or named — the
 * in-world label shows only an 'undiscovered: N' count.
 *
 * VR honesty: Quest has no keyboard. Pointing/clicking still works with
 * the last-selected tool (and items can be grabbed), but tool switching,
 * selection cycling, combine picking, phrase choice, and resonant verbs
 * need a keyboard. No VR menus are added back.
 *
 * Total Behavioral Resonance (scene/controls half): this module also runs
 * the behavior sampler — it reads the player pose every frame, aggregates
 * it, and calls engine.observeBehavior() ~4x/sec (plus immediately for
 * discrete actions). Feedback is diegetic (see dungeonScene.ts) plus the
 * small tool label near the Core; no numeric resonance/emission readout.
 */
import {
  CanvasTexture,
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
  type Entity,
  type World,
} from '@iwsdk/core';
import { BUILD_OPTIONS, COMBINE_ELEMENTS, MONSTER_OPTIONS } from '../game/catalog.js';
import { STORYLETS } from '../game/data.js';
import { TRAP_DP_COST, TRAP_MANA_COST } from '../game/engine.js';
import {
  CORE_ROOM_ID,
  type DigHint,
  type GameEngine,
  type GameState,
  type ResonanceState,
  type Room,
} from '../game/types.js';
import type { DungeonAudio } from './audio.js';
import { CELL_SIZE } from './dungeonScene.js';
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
  togglePendingElement,
  toolBinding,
  VERB_BINDINGS,
  type ToolId,
  type VerbId,
} from './keymap.js';
import { makeTextSprite, truncateText, type TextSprite } from './labels.js';
import {
  colorMaterial,
  disposeObject,
  getVoxelMaterials,
  phaseFor,
  voxelBox,
  voxelCone,
} from './voxel.js';

export type { ToolId, VerbId } from './keymap.js';
export { KEYMAP } from './keymap.js';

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
  vertical_awareness: 'The ceiling remembers. (Targets the last room you pointed at, else the Core chamber.)',
  kinetic_shockwave: 'All that bouncing, released at once. (Targets the last room you pointed at, else the Core chamber.)',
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
  private recognition: SpeechRecognitionLike | null = null;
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

    this.buildRuneTablet();
    this.buildToolLabel();
    if (!opts.onToast) this.buildToastLabel();

    const state = engine.getState();
    this.latestState = state;
    this.syncGhosts(state);
    this.syncPlates(state);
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
      this.refreshToolLabel(next);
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
   * south-east of the Core chamber, angled toward the spawn/Core, listing
   * every keyboard control from KEYMAP. Procedural canvas texture, no
   * binary assets, not clickable (no interactable components — rays pass
   * it by). Face is 2.4m x 2.0m; centre at world (1.08, 1.42, 0.68),
   * rotated -0.82 rad so it faces the player start and the Core. The
   * active tool's row is highlighted; the texture redraws on tool change
   * (throttled in update()).
   */
  private buildRuneTablet(): void {
    const mats = getVoxelMaterials();
    const group = new Group();
    group.position.set(1.08, 0, 0.68);
    group.rotation.y = -0.82;
    // Plinth + supports + carved slab.
    group.add(voxelBox(mats.rockDark, 2.2, 0.18, 0.52, 0, 0.09, 0));
    group.add(voxelBox(mats.rockDark, 0.2, 0.62, 0.34, -0.88, 0.4, -0.04));
    group.add(voxelBox(mats.rockDark, 0.2, 0.62, 0.34, 0.88, 0.4, -0.04));
    group.add(voxelBox(mats.rock, 2.52, 2.12, 0.14, 0, 1.42, 0));
    group.add(voxelBox(mats.runes, 2.56, 0.09, 0.16, 0, 2.5, 0));
    group.add(voxelBox(mats.runes, 2.56, 0.09, 0.16, 0, 0.34, 0));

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
    const face = new Mesh(new PlaneGeometry(2.4, 2.0), material);
    face.position.set(0, 1.42, 0.085);
    face.userData.disposeLabel = (): void => {
      texture.dispose();
      material.dispose();
    };
    group.add(face);
    this.staticEntities.push(this.world.createTransformEntity(group));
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

    const drawColumn = (
      lines: typeof illo.left,
      x: number,
      width: number,
    ): void => {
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
          y += 58;
          continue;
        }
        if (line.active) {
          ctx.fillStyle = 'rgba(89,255,192,0.16)';
          ctx.beginPath();
          ctx.roundRect(x - 14, y - 27, width + 28, 54, 10);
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
        while (
          size > 22 &&
          keyWidth + ctx.measureText(line.text).width > width
        ) {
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
        y += 56;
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

  /** Small diegetic tool/selection label floating west of the Core. */
  private buildToolLabel(): void {
    this.toolLabel = makeTextSprite('', {
      lineHeight: 0.145,
      maxWorldWidth: 2.05,
      wrapWidthPx: 860,
      align: 'left',
      background: 'rgba(10, 8, 20, 0.62)',
      borderColor: 'rgba(255, 217, 77, 0.45)',
    });
    this.toolLabel.sprite.position.set(-0.92, 2.22, -0.35);
    this.staticEntities.push(this.world.createTransformEntity(this.toolLabel.sprite));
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
    this.toast(
      state.paused ? 'The dungeon stirs again.' : 'Time holds its breath. (Paused)',
    );
    this.refreshToolLabel(this.engine.getState());
  }

  private toolHint(tool: ToolId): string {
    const key = toolBinding(tool).display;
    switch (tool) {
      case 'dig':
        return `[${key}] DIG ${this.selectedBuild.name}: click a ghost cell to excavate. Q/E chooses the room.`;
      case 'trap':
        return `[${key}] TRAP: click a room floor to ${this.trapMode === 'add' ? 'place' : 'remove'} a trap. Q/E toggles place/remove.`;
      case 'spawn':
        return `[${key}] SPAWN ${this.selectedMonster.name}: click a room to spawn it there. Q/E chooses the species.`;
      case 'reshape':
        return `[${key}] RESHAPE into ${this.selectedBuild.name}: click an unsealed room. Q/E chooses the room.`;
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
    return state.rooms.find((r) => r.kind === 'core_chamber')?.id ?? CORE_ROOM_ID;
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
      result.ok && result.result
        ? `${result.result.name}! ${result.message}`
        : result.message,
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
        const ghost = this.hoveredGhostKey
          ? this.ghosts.get(this.hoveredGhostKey)
          : undefined;
        if (ghost) this.digAt(ghost.x, ghost.z);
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
    const targeted =
      verbId === 'vertical_awareness' || verbId === 'kinetic_shockwave';
    const result = this.engine.useResonanceVerb(
      verbId,
      targeted ? this.targetRoomId(state) : undefined,
    );
    if (result.ok) this.noteAction(`verb_${verbId}`, [verbId, 'resonance_verb'], []);
    this.toast(result.message || (def ? `${def.name}: ${def.hint}` : 'It stirs.'));
    this.refreshToolLabel(this.engine.getState());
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

  private promoteBest(state: GameState, roomId?: string): void {
    const candidates = state.monsters
      .filter(
        (m) =>
          m.alive &&
          m.faction === 'dungeon' &&
          !m.boss &&
          (!roomId || m.roomId === roomId),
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
    if (this.recognition) {
      this.recognition.stop();
      this.recognition = null;
      this.toast('Voice rests. The dungeon listens to the walls instead.');
      this.refreshToolLabel(this.engine.getState());
      return;
    }
    const w = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    const Ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
    if (!Ctor) {
      this.toast('Voice is not supported in this browser — use the whisper box or SPEAK phrases (6).');
      return;
    }
    const recognition = new Ctor();
    this.recognition = recognition;
    recognition.lang = 'en-US';
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;
    this.toast('Listening… speak, Core. (F stops)');
    const done = (): void => {
      if (this.recognition === recognition) this.recognition = null;
      this.refreshToolLabel(this.engine.getState());
    };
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
    this.refreshToolLabel(this.engine.getState());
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
        this.speakPhrase(this.phraseIndex);
        break;
      case 'voice':
        this.toggleVoice();
        break;
      case 'promote':
        this.promoteBest(this.engine.getState(), room.id);
        break;
      case 'pause':
        this.togglePause();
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
        ((this.elementCursor % discovered.length) + discovered.length) %
        discovered.length;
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
        hint = 'Click a ghost cell · Q/E room';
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
        hint = 'Click an unsealed room · Q/E room';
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
        selection = this.recognition ? 'Listening…' : 'Silent';
        hint = 'F start/stop listening';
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
    const awake = VERB_DEFS.filter((d) =>
      resonance?.unlockedVerbs.includes(d.id),
    ).map((d) => `${d.display} ${d.name.toLowerCase()}`);
    const glow = emissionWord(
      emissionFactor(state.manaEmission, state.mana),
    );
    const paused = state.paused ? ' · ⏸ PAUSED' : '';
    this.toolLabel.setText(
      `[${key}] ${toolName} · ${selection}${paused}\n${hint}\nCore ${glow}` +
        (awake.length > 0 ? ` · verbs awake: ${awake.join(', ')}` : ''),
    );
  }

  /* ---------------------------------------------------------------- */
  /* Desktop keys / wheel (bindings from KEYMAP)                       */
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
    // Held keys first: crouch (C), pan (WASD/arrows), Shift pan-fast.
    if (event.code === 'KeyC') {
      this.crouchHeld = down;
      if (down && !event.repeat) this.noteAction('crouch', ['crouch'], []);
      return;
    }
    const panKeys = [
      'KeyW', 'KeyA', 'KeyS', 'KeyD',
      'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
    ];
    if (
      panKeys.includes(event.code) ||
      event.code === 'ShiftLeft' ||
      event.code === 'ShiftRight'
    ) {
      const held =
        event.code === 'ShiftLeft' || event.code === 'ShiftRight'
          ? 'Shift'
          : event.code;
      if (down) this.heldKeys.add(held);
      else this.heldKeys.delete(held);
      if (event.code.startsWith('Arrow')) event.preventDefault();
      // Shift keydown alone is not an action; Shift+digit arrives as the
      // digit's own keydown with shiftKey set, handled below.
      if (panKeys.includes(event.code)) return;
      if (!down) return;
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
    switch (binding.id) {
      case 'cycle-prev':
        this.cue();
        this.cycleSelection(-1);
        break;
      case 'cycle-next':
        this.cue();
        this.cycleSelection(1);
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
        if (this.recognition) this.toggleVoice();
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
    pos.y = Math.min(7, Math.max(0, pos.y + dir * 0.45));
    pos.z = Math.min(9, Math.max(-16, pos.z + dir * 0.55));
  }
}
