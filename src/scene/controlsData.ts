/**
 * Static data + visual record types for InWorldControls: tool names,
 * speak phrases, dig-hint colours, verb hints, resonance near-tags,
 * and the clickable/ghost/plate/proxy visual shapes. Extracted
 * mechanically from inWorldControls.ts during cleanup.
 */
import type { Entity, Group, Mesh, MeshBasicMaterial } from '@iwsdk/core';
import { COMBINE_ELEMENTS } from '../game/catalog.js';
import type { DigHint, GameState, Room } from '../game/types.js';
import { discoveredOnly, type ToolId, VERB_BINDINGS, type VerbId } from './keymap.js';
import type { TextSprite } from './labels.js';

export const TOOL_NAMES: Record<ToolId, string> = {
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

export const PHRASES: Array<{ id: string; label: string; text: string }> = [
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

export const HINT_COLORS: Record<DigHint['kind'], string> = {
  glint: '#ffd94d',
  echo: '#c44dff',
  damp: '#2fd8c8',
  danger: '#ff4455',
  quiet: '#9aa3b2',
};

/** Discovered combine element ids that exist, in discovery order. */
export function discoveredElementsOf(state: GameState): string[] {
  return discoveredOnly(
    COMBINE_ELEMENTS.map((e) => e.id),
    state.discoveredElements,
  );
}

export const VERB_HINTS: Record<VerbId, string> = {
  mycelial_sight: 'See intruder footsteps through the walls.',
  gatekeeper: 'Toll or bar the entrance threshold.',
  vertical_awareness:
    'The ceiling remembers. (Targets the last room you pointed at, else the Core chamber.)',
  kinetic_shockwave:
    'All that bouncing, released at once. (Targets the last room you pointed at, else the Core chamber.)',
  rock_kinship: 'The loose rocks answer their kin.',
};

export const VERB_DEFS: Array<{ id: VerbId; name: string; display: string; hint: string }> =
  VERB_BINDINGS.map((b) => ({
    id: b.verb as VerbId,
    name: b.label.toUpperCase(),
    display: b.display,
    hint: VERB_HINTS[b.verb as VerbId],
  }));

/** Room kind / discovery -> resonance nearTags sensed while lingering there. */
export const ROOM_NEAR_TAGS: Record<string, string[]> = {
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

export interface Clickable {
  entity: Entity;
  group: Group;
  wasPressed: boolean;
  wasHovered: boolean;
  onClick: () => void;
  onHover?: (hovered: boolean) => void;
  /** One-line "what trigger will do" label while hovered. */
  hoverLabel?: () => string | null;
  /** World position for the hover label. */
  hoverPos?: () => { x: number; y: number; z: number };
}

export interface GhostVisual {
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
  /** Winning reroll seed for this ghost (searched until diggable). */
  reroll: number;
}

export interface WallVisual {
  entity: Entity;
  group: Group;
  material: MeshBasicMaterial;
  target: import('./wallTargets.js').WallTarget;
}

export interface PlateVisual {
  entity: Entity;
  group: Group;
  material: MeshBasicMaterial;
  room: Room;
  flashUntil: number;
  /** Footprint/floor signature; plate boxes rebuild when it changes. */
  signature: string;
}

export interface ProxyVisual {
  entity: Entity;
  group: Group;
  material: MeshBasicMaterial;
  flashUntil: number;
}
