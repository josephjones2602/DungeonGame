/**
 * Biome attunement: what the Core's light learns from the biomes it
 * touches. (The floating wisp avatar body was removed 2027-01-01 at
 * Joseph's direction; this data remains as Core attunement/titles,
 * with legacy form ids kept for save compatibility.)
 *
 * The player is a dungeon core, but the thing that drifts through
 * the halls — poking rooms, watching parties, being the cursor with
 * a soul — is a wisp of core-energy. It starts as plain light, the
 * same colour as the core itself, and it *learns* the dungeon it
 * spends time in: linger in the fungal cavern and it comes back
 * spore-dusted; haunt the torchlit halls and it trails embers.
 *
 * Pure logic, JSON-safe state. The engine feeds interactions in
 * (room entered, affinity gained, element combined — mapped to a
 * biome by the helpers below) and reads the current form out for
 * rendering:
 *
 *   let a = initialAvatar();
 *   ({ state: a } = recordInteraction(a, biomeForRoomKind(room.kind), 1));
 *   const def = wispFormDef(a.form); // colors + trail style to draw
 *
 * Evolution has hysteresis on purpose: a form only changes when a
 * challenger biome has both crossed its own threshold AND beaten the
 * current biome's total by a margin. Without that, a wisp that
 * splits its time between two biomes would flicker forms every time
 * the totals crossed, and nobody — core, village, or player — would
 * know what to call it.
 */

import { clamp } from '../util';
import type { AffinityKey, CombineElement, RoomKind } from './types';

/** The flavours a dungeon can teach its wisp. */
export type BiomeKey =
  | 'fungal'
  | 'ember'
  | 'frost'
  | 'stone'
  | 'shadow'
  | 'radiant'
  | 'arcane'
  | 'blood'
  | 'chaos'
  | 'verdant';

export const BIOME_KEYS: BiomeKey[] = [
  'fungal',
  'ember',
  'frost',
  'stone',
  'shadow',
  'radiant',
  'arcane',
  'blood',
  'chaos',
  'verdant',
];

/** 'wisp' is the unevolved core-light; every biome has its own form. */
export type WispFormId = 'wisp' | `${BiomeKey}_wisp`;

export type TrailStyle =
  | 'motes'
  | 'spores'
  | 'embers'
  | 'snow'
  | 'dust'
  | 'shadows'
  | 'sparks'
  | 'runes'
  | 'droplets'
  | 'static'
  | 'petals';

export interface WispFormDef {
  id: WispFormId;
  /** Biome this form belongs to; null for the unevolved wisp. */
  biome: BiomeKey | null;
  name: string;
  /** Main body colour, hex number for the scene's materials. */
  color: number;
  /** Bright inner glow colour. */
  glowColor: number;
  /** Trail particle colour. */
  trailColor: number;
  trailStyle: TrailStyle;
  blurb: string;
  /** Interactions in the biome needed to take this form (0 = start). */
  threshold: number;
}

/**
 * The form catalog: plain core-light first, then one form per biome.
 * Thresholds are in interaction points (the engine decides what an
 * interaction is worth — a room visit, an affinity gain). The
 * darker, rarer flavours (blood, chaos) ask for more commitment
 * than the everyday ones (fungal, ember, verdant), and stone is
 * slow because stone is slow about everything.
 */
export const WISP_FORMS: WispFormDef[] = [
  {
    id: 'wisp',
    biome: null,
    name: 'Wisp',
    color: 0xa78bfa,
    glowColor: 0xd6c9ff,
    trailColor: 0x8be9fd,
    trailStyle: 'motes',
    blurb: 'A knot of core-light, violet and curious. It has not decided what it is yet.',
    threshold: 0,
  },
  {
    id: 'fungal_wisp',
    biome: 'fungal',
    name: 'Sporecap Attunement',
    color: 0x7ee08a,
    glowColor: 0xc4ffb8,
    trailColor: 0x4caf6d,
    trailStyle: 'spores',
    blurb: 'Dusted green, faintly luminous, smelling of rain that fell underground.',
    threshold: 24,
  },
  {
    id: 'ember_wisp',
    biome: 'ember',
    name: 'Ember Attunement',
    color: 0xff8a3d,
    glowColor: 0xffd23d,
    trailColor: 0xff5a1f,
    trailStyle: 'embers',
    blurb: 'A coal that learned to float. Rooms feel warmer, and slightly warned.',
    threshold: 24,
  },
  {
    id: 'frost_wisp',
    biome: 'frost',
    name: 'Frost Attunement',
    color: 0x9be7ff,
    glowColor: 0xe8fbff,
    trailColor: 0x5fc4e8,
    trailStyle: 'snow',
    blurb: 'Cold light with a rind of rime. Breath fogs near it, even the dungeon\u2019s.',
    threshold: 24,
  },
  {
    id: 'stone_wisp',
    biome: 'stone',
    name: 'Stone Attunement',
    color: 0xb8a88f,
    glowColor: 0xe6dcc4,
    trailColor: 0x8a7a5f,
    trailStyle: 'dust',
    blurb: 'Gravel in orbit around a patient glow. It moves like it has all century.',
    threshold: 28,
  },
  {
    id: 'shadow_wisp',
    biome: 'shadow',
    name: 'Gloam Attunement',
    color: 0x4a3a6b,
    glowColor: 0x9d7bff,
    trailColor: 0x2a1f45,
    trailStyle: 'shadows',
    blurb: 'A dimming in the air with eyes. Torches lean away as it passes.',
    threshold: 28,
  },
  {
    id: 'radiant_wisp',
    biome: 'radiant',
    name: 'Dawn Attunement',
    color: 0xffd76b,
    glowColor: 0xfff3c4,
    trailColor: 0xffb03a,
    trailStyle: 'sparks',
    blurb: 'Sunrise, pocket-sized. Tourists point. Monsters squint.',
    threshold: 28,
  },
  {
    id: 'arcane_wisp',
    biome: 'arcane',
    name: 'Rune Attunement',
    color: 0x6b8cff,
    glowColor: 0xc4d4ff,
    trailColor: 0x3a5aff,
    trailStyle: 'runes',
    blurb: 'Glyphs orbit it like moons, spelling things it will not translate.',
    threshold: 24,
  },
  {
    id: 'blood_wisp',
    biome: 'blood',
    name: 'Crimson Attunement',
    color: 0xd63a4a,
    glowColor: 0xff8a8a,
    trailColor: 0x8f1d2c,
    trailStyle: 'droplets',
    blurb: 'A heartbeat with a halo. The spawner dens go quiet and respectful.',
    threshold: 32,
  },
  {
    id: 'chaos_wisp',
    biome: 'chaos',
    name: 'Unraveling Attunement',
    color: 0xff4ad6,
    glowColor: 0x7bffb2,
    trailColor: 0x4ad6ff,
    trailStyle: 'static',
    blurb: 'Three colours at once, none of them agreeing. It hums in puns.',
    threshold: 32,
  },
  {
    id: 'verdant_wisp',
    biome: 'verdant',
    name: 'Bramble Attunement',
    color: 0x4ade80,
    glowColor: 0xd9ffb0,
    trailColor: 0x2f9e57,
    trailStyle: 'petals',
    blurb: 'Leaf-light and root-sweet. Moss grows a little faster where it hovers.',
    threshold: 24,
  },
];

export function wispFormDef(id: WispFormId): WispFormDef {
  // WISP_FORMS covers every WispFormId by construction.
  return WISP_FORMS.find((f) => f.id === id) as WispFormDef;
}

/** The evolved form for a biome. */
export function formForBiome(biome: BiomeKey): WispFormDef {
  return WISP_FORMS.find((f) => f.biome === biome) as WispFormDef;
}

/* ------------------------------------------------------------------ */
/* Avatar state                                                        */
/* ------------------------------------------------------------------ */

export interface AvatarState {
  /** Lifetime interaction points per biome; only ever grows. */
  interactions: Record<BiomeKey, number>;
  form: WispFormId;
  /** Display name, including Greater/Elder prefixes at deep stages. */
  formName: string;
  /** Biome of the current form; null while still a plain wisp. */
  biome: BiomeKey | null;
  /**
   * 0 = unevolved, 1 = biome form, 2 = Greater (2x threshold),
   * 3 = Elder (4x threshold). Deepening never changes the form id,
   * only the stage and name — the scene can scale glow/trail by it.
   */
  evolutionStage: number;
}

function emptyInteractions(): Record<BiomeKey, number> {
  const out = {} as Record<BiomeKey, number>;
  for (const key of BIOME_KEYS) out[key] = 0;
  return out;
}

/** A fresh wisp: plain core-light, no biome learned yet. */
export function initialAvatar(): AvatarState {
  const def = wispFormDef('wisp');
  return {
    interactions: emptyInteractions(),
    form: 'wisp',
    formName: def.name,
    biome: null,
    evolutionStage: 0,
  };
}

/**
 * Defensive copy of the interaction totals: every biome present,
 * every value a finite non-negative number. Lets old or partial
 * saves feed straight into recordInteraction without crashing.
 */
function normalizeInteractions(
  raw: Partial<Record<BiomeKey, number>> | undefined,
): Record<BiomeKey, number> {
  const out = emptyInteractions();
  if (raw) {
    for (const key of BIOME_KEYS) {
      const v = raw[key];
      out[key] = Number.isFinite(v) ? Math.max(0, v as number) : 0;
    }
  }
  return out;
}

/**
 * The biome with the most interaction points, or null if the wisp
 * has not interacted with anything yet. Ties break by BIOME_KEYS
 * order, deterministically.
 */
export function dominantBiome(state: AvatarState): BiomeKey | null {
  const interactions = normalizeInteractions(state.interactions);
  let best: BiomeKey | null = null;
  let bestAmount = 0;
  for (const key of BIOME_KEYS) {
    if (interactions[key] > bestAmount) {
      best = key;
      bestAmount = interactions[key];
    }
  }
  return best;
}

/** Dominant biome with its total and share of all interactions. */
export function dominantInteraction(
  state: AvatarState,
): { biome: BiomeKey; amount: number; share: number } | null {
  const biome = dominantBiome(state);
  if (biome === null) return null;
  const interactions = normalizeInteractions(state.interactions);
  const total = BIOME_KEYS.reduce((sum, key) => sum + interactions[key], 0);
  return { biome, amount: interactions[biome], share: total > 0 ? interactions[biome] / total : 0 };
}

/**
 * Hysteresis: a challenger biome must beat the current biome's total
 * by at least this many points, or by this fraction of the current
 * total, whichever is larger — so early forms can still change with
 * a decisive shift, but an Elder form is not talked out of itself
 * by one busy afternoon elsewhere.
 */
export const HYSTERESIS_MARGIN = 8;
export const HYSTERESIS_RATIO = 0.25;

function stageForAmount(amount: number, threshold: number): number {
  if (threshold <= 0 || amount < threshold) return 0;
  if (amount >= threshold * 4) return 3;
  if (amount >= threshold * 2) return 2;
  return 1;
}

function formNameFor(def: WispFormDef, evolutionStage: number): string {
  if (evolutionStage >= 3) return `Elder ${def.name}`;
  if (evolutionStage === 2) return `Greater ${def.name}`;
  return def.name;
}

export interface RecordInteractionResult {
  /** New state (pure: the input state is never mutated). */
  state: AvatarState;
  /** True if the form changed or the evolution stage deepened. */
  evolved: boolean;
  /** The form after this interaction (same as state.form). */
  form: WispFormId;
}

/**
 * Feed the wisp an interaction with a biome. Pure.
 *
 * Amounts only add: negative or non-finite amounts are ignored, so
 * totals are a lifetime record of where the core has spent itself.
 * After adding, the dominant biome is checked against the current
 * form:
 *
 *   - Still a plain wisp: evolve as soon as the dominant biome
 *     reaches its threshold.
 *   - Dominant biome IS the current form: deepen the stage at 2x
 *     and 4x the threshold (Greater, then Elder).
 *   - A challenger leads: switch only if it has crossed its own
 *     threshold AND beats the current biome by the hysteresis
 *     margin (see HYSTERESIS_MARGIN / HYSTERESIS_RATIO).
 */
export function recordInteraction(
  state: AvatarState,
  biome: BiomeKey,
  amount: number,
): RecordInteractionResult {
  const interactions = normalizeInteractions(state.interactions);
  const gained = Number.isFinite(amount) ? Math.max(0, amount) : 0;
  if (BIOME_KEYS.includes(biome)) interactions[biome] += gained;

  const currentBiome: BiomeKey | null =
    state.biome ?? (state.form === 'wisp' ? null : wispFormDef(state.form).biome);
  const probe: AvatarState = { ...state, interactions };
  const dominant = dominantBiome(probe);

  let nextBiome = currentBiome;
  if (dominant !== null && dominant !== currentBiome) {
    const challenger = formForBiome(dominant);
    const challengerAmount = interactions[dominant];
    if (currentBiome === null) {
      if (challengerAmount >= challenger.threshold) nextBiome = dominant;
    } else {
      const currentAmount = interactions[currentBiome];
      const margin = Math.max(HYSTERESIS_MARGIN, Math.ceil(currentAmount * HYSTERESIS_RATIO));
      if (challengerAmount >= challenger.threshold && challengerAmount >= currentAmount + margin) {
        nextBiome = dominant;
      }
    }
  }

  const def = nextBiome === null ? wispFormDef('wisp') : formForBiome(nextBiome);
  const evolutionStage =
    nextBiome === null ? 0 : Math.max(1, stageForAmount(interactions[nextBiome], def.threshold));
  const next: AvatarState = {
    interactions,
    form: def.id,
    formName: formNameFor(def, evolutionStage),
    biome: nextBiome,
    evolutionStage,
  };
  const evolved = next.form !== state.form || next.evolutionStage > (state.evolutionStage || 0);
  return { state: next, evolved, form: next.form };
}

/** 0..1 progress of the dominant biome toward its form threshold. */
export function evolutionProgress(state: AvatarState): number {
  const dominant = dominantInteraction(state);
  if (dominant === null) return 0;
  const { threshold } = formForBiome(dominant.biome);
  return threshold <= 0 ? 1 : clamp(dominant.amount / threshold, 0, 1);
}

/* ------------------------------------------------------------------ */
/* Mapping the dungeon onto biomes                                     */
/* ------------------------------------------------------------------ */

/**
 * Which biome a room teaches. Every RoomKind is covered: the wisp
 * learns something everywhere it goes, even the corridor (stone,
 * mostly, and patience).
 */
const ROOM_BIOMES: Record<RoomKind, BiomeKey> = {
  entrance: 'radiant',
  core_chamber: 'arcane',
  chamber: 'stone',
  tutorial: 'radiant',
  starter_tunnel: 'stone',
  corridor: 'stone',
  mossy_ruins: 'verdant',
  library: 'arcane',
  prison: 'shadow',
  fungal_cavern: 'fungal',
  torchlit_hall: 'ember',
  treasure_vault: 'radiant',
  trap_room: 'stone',
  spawner_den: 'blood',
  locked_gate: 'stone',
  alchemy_lab: 'fungal',
  runic_chamber: 'arcane',
  stairwell: 'shadow',
};

export function biomeForRoomKind(kind: RoomKind): BiomeKey {
  return ROOM_BIOMES[kind] ?? 'stone';
}

/**
 * Which biome an affinity path teaches. The seven affinities cover
 * seven biomes; ember, frost, and radiant come from rooms and
 * elements instead — fire, cold, and daylight are places and
 * things more than philosophies.
 */
const AFFINITY_BIOMES: Record<AffinityKey, BiomeKey> = {
  Trap_Architecture: 'stone',
  Alchemy_Spores: 'fungal',
  Blood_Slaughter: 'blood',
  Psychological_Deception: 'shadow',
  Arcane_Engineering: 'arcane',
  Chaos_Synthesis: 'chaos',
  Dungeon_Ecology: 'verdant',
};

export function biomeForAffinity(key: AffinityKey): BiomeKey {
  return AFFINITY_BIOMES[key] ?? 'arcane';
}

/**
 * Keyword rules for elements, checked in order against the element's
 * id, name, and tags. Order matters: holy water is radiant before it
 * is water, shadow silk is shadow before it is silk, and a torch is
 * ember no matter what affinity filed it under chaos.
 */
const ELEMENT_RULES: { keywords: string[]; biome: BiomeKey }[] = [
  { keywords: ['holy', 'light', 'gold', 'dawn', 'sun'], biome: 'radiant' },
  { keywords: ['shadow', 'gloom', 'dark'], biome: 'shadow' },
  { keywords: ['flame', 'fire', 'ember', 'torch', 'cinder'], biome: 'ember' },
  { keywords: ['frost', 'ice', 'snow', 'cold', 'rime'], biome: 'frost' },
  { keywords: ['spore', 'fungal', 'mushroom'], biome: 'fungal' },
  { keywords: ['blood', 'bone', 'ichor', 'gore'], biome: 'blood' },
  { keywords: ['portal', 'chaos', 'pun', 'volatile'], biome: 'chaos' },
  { keywords: ['moss', 'slime', 'vine', 'leaf', 'water', 'root'], biome: 'verdant' },
  { keywords: ['iron', 'stone', 'rock', 'mineral'], biome: 'stone' },
  { keywords: ['rune', 'mirror', 'gravity', 'magic', 'arcane'], biome: 'arcane' },
];

/**
 * Which biome a combine element teaches. Accepts the element object
 * (falls back to its affinity when no keyword matches) or a bare
 * element id string (falls back to arcane — an unknown substance is
 * a magical substance until proven otherwise).
 */
export function biomeForElement(element: string | CombineElement): BiomeKey {
  const haystack =
    typeof element === 'string'
      ? element.toLowerCase()
      : `${element.id} ${element.name} ${element.tags.join(' ')}`.toLowerCase();
  for (const rule of ELEMENT_RULES) {
    if (rule.keywords.some((k) => haystack.includes(k))) return rule.biome;
  }
  return typeof element === 'string' ? 'arcane' : biomeForAffinity(element.affinity);
}
