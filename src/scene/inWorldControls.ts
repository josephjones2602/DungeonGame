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
 * WASD/arrows pan the player rig, mouse wheel zooms (non-immersive only).
 */
import {
  Group,
  Hovered,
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

  private readonly onKeyDown = (event: KeyboardEvent): void => this.handleKey(event, true);
  private readonly onKeyUp = (event: KeyboardEvent): void => this.handleKey(event, false);
  private readonly onWheel = (event: WheelEvent): void => this.handleWheel(event);

  constructor(world: World, engine: GameEngine, opts: InWorldControlsOptions = {}) {
    this.world = world;
    this.engine = engine;
    this.opts = opts;

    this.buildPalette();
    this.buildElementOrbs();
    this.buildPhraseOrbs();
    this.buildHelpLabel();
    if (!opts.onToast) this.buildToastLabel();

    const state = engine.getState();
    this.syncGhosts(state);
    this.syncPlates(state);
    this.refreshStones(state);
    this.refreshOrbVisibility();

    this.unsubscribe = engine.subscribe((next) => {
      if (this.disposed) return;
      this.syncGhosts(next);
      this.syncPlates(next);
      this.refreshStones(next);
    });

    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('wheel', this.onWheel, { passive: false });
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
      'RUNE STONES edit the dungeon\nClick a stone: tool · click again: cycle / fire\nGhost cells: dig here · room floors: apply tool\nKeys 1–9 · Q/E cycle · F fire · Space pause\nWASD pan · wheel zoom',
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
    const result = this.engine.combine([...this.selectedElements], roomId);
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
        this.toast(result.message);
        break;
      }
      case 'spawn': {
        const result = this.engine.spawnMonster(this.selectedMonster.species, room.id);
        this.toast(result.message);
        break;
      }
      case 'reshape': {
        const result = this.engine.repurposeRoom(room.id, this.selectedBuild.id);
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
      case 'combine':
        return `COMBINE\n${this.selectedElements.length}/3 elements`;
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
