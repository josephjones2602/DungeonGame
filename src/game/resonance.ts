/**
 * Total Behavioral Resonance: the dungeon watches how you *behave* — where
 * you linger, what you stare at, whether you jump, spin, crouch in corners,
 * fondle loose rocks, interrupt people, spare or slaughter them — and slowly
 * warps itself around those habits.
 *
 * Bands: latent (0-10) -> noticed (10-30) -> attuned (30-60) ->
 * resonant (60-90) -> obsessed (90-100). Noticed bends storylet weights,
 * delving discoveries and loot. Attuned grants concrete passives (wired in
 * engine.ts). Resonant permanently unlocks a Core verb. Obsessed is a
 * permanent mutation that can rename the ending.
 *
 * Everything here is deterministic: no Date.now, no Math.random. Accrual is
 * fed by BehaviorSamples from the scene (VR head pose or desktop camera —
 * same fields either way) via engine.observeBehavior.
 */
import type { DelvingBias } from './delving';
import type {
  AffinityKey,
  BehaviorSample,
  DiscoveryKind,
  GameState,
  ResonanceBand,
  ResonanceState,
  Storylet,
} from './types';

export type { BehaviorSample, ResonanceBand, ResonanceState } from './types';

/* ------------------------------------------------------------------ */
/* Tuning                                                              */
/* ------------------------------------------------------------------ */

export const RESONANCE_CONFIG = {
  /** Value cap for every vector. */
  cap: 100,
  /** Band thresholds: [noticed, attuned, resonant, obsessed]. */
  bandThresholds: [10, 30, 60, 90] as const,
  /** Base linger accrual per second at strength 1, before multipliers. */
  lingerRatePerSec: 1.15,
  /**
   * Soft diminishing returns: gain *= dimK / (dimK + value).
   * At value 0 -> 1, 35 -> 0.5, 90 -> 0.28.
   */
  diminishingK: 35,
  /**
   * Continuous-streak diminishing: gain *= 1 / (1 + streakSec / streakK).
   * Staring at the ceiling for 75s straight halves the rate; taking a
   * break lets the streak cool down (engine decays it at 2x real time).
   */
  streakK: 75,
  /** Engagement below this (or idle) counts as passive/AFK accrual. */
  passiveEngagementThreshold: 0.2,
  /** Passive accrual rate multiplier (active play at engagement 1 = 1). */
  passiveMultiplier: 0.1,
  /**
   * Passive ceiling: passive/AFK accrual can never push a vector past
   * this value (just into Noticed), and total passiveEarned per vector
   * is capped at the same number. You cannot AFK your way to a verb.
   */
  passiveCeiling: 12,
  /** Decay toward the scar floor: exponential rate per second... */
  decayRatePerSec: 0.002,
  /** ...plus this linear bleed per second while above the scar. */
  decayLinearPerSec: 0.002,
  /** Scar floor = this fraction of peak value (min 5 once Noticed). */
  scarFraction: 0.25,
  scarMinOnceNoticed: 5,
  /** Affinity trickle granted on band-up, by new band. */
  affinityTrickle: { noticed: 2, attuned: 3, resonant: 4, obsessed: 5 } as Record<string, number>,
  /** Storylet weight multiplier cap from resonance. */
  storyletMultiplierCap: 3,
  verbs: {
    mycelial_sight: { manaCost: 6, cooldown: 30, duration: 45 },
    gatekeeper: { manaCost: 4, cooldown: 2, duration: 30 },
    vertical_awareness: { manaCost: 12, cooldown: 20, duration: 0 },
    kinetic_shockwave: { manaCost: 10, cooldown: 25, duration: 0 },
    rock_kinship: { manaCost: 14, cooldown: 45, duration: 0 },
  } as Record<string, { manaCost: number; cooldown: number; duration: number }>,
} as const;

export function bandForValue(v: number): ResonanceBand {
  const [noticed, attuned, resonant, obsessed] = RESONANCE_CONFIG.bandThresholds;
  if (v >= obsessed) return 'obsessed';
  if (v >= resonant) return 'resonant';
  if (v >= attuned) return 'attuned';
  if (v >= noticed) return 'noticed';
  return 'latent';
}

const BAND_ORDER: ResonanceBand[] = ['latent', 'noticed', 'attuned', 'resonant', 'obsessed'];

/**
 * Named band thresholds, derived from RESONANCE_CONFIG.bandThresholds.
 * All band comparisons go through bandAtLeast / BAND_THRESHOLD so
 * retuning the config can never desync passives, verbs, or endings.
 */
export const BAND_THRESHOLD: Record<Exclude<ResonanceBand, 'latent'>, number> = {
  noticed: RESONANCE_CONFIG.bandThresholds[0],
  attuned: RESONANCE_CONFIG.bandThresholds[1],
  resonant: RESONANCE_CONFIG.bandThresholds[2],
  obsessed: RESONANCE_CONFIG.bandThresholds[3],
};

/** True when a vector value has reached at least the named band. */
export function bandAtLeast(value: number, band: Exclude<ResonanceBand, 'latent'>): boolean {
  return value >= BAND_THRESHOLD[band];
}
export function bandIndex(band: ResonanceBand): number {
  return BAND_ORDER.indexOf(band);
}

/* ------------------------------------------------------------------ */
/* Catalog                                                             */
/* ------------------------------------------------------------------ */

export type ResonanceFamily = 'spatial' | 'physical' | 'object' | 'social';

export interface ResonanceVectorDef {
  id: string;
  family: ResonanceFamily;
  label: string;
  /** Habit fact string fed to storylets/AI, e.g. constantly_staring_at_ceiling. */
  habit: string;
  affinities: AffinityKey[];
  /** Tags matched against storylet category/keyword tags for weighting. */
  storyletTags: string[];
  /** Whispered toast lines per band (band-up events). */
  whispers: Partial<Record<ResonanceBand, string>>;
  /** Verb unlocked at Resonant, if this vector grants one. */
  verbId?: string;
  /** Obsessed mutation title; appended to / replaces the ending name. */
  mutationTitle: string;
  /** Delving discoveries this obsession makes more likely (multipliers). */
  discoveryBias: Partial<Record<DiscoveryKind, number>>;
  /** Extra loot-pool entries when this vector is in the top 3. */
  lootBias: string[];
}

function def(
  partial: Omit<ResonanceVectorDef, 'whispers'> & { whisper: string },
): ResonanceVectorDef {
  const { whisper, ...rest } = partial;
  const label = rest.label.toLowerCase();
  return {
    ...rest,
    whispers: {
      noticed: whisper,
      attuned: `The dungeon has learned your habit — ${label}. It begins to lean into it.`,
      resonant: `Your ${label} resonates through the stone. The dungeon answers in kind.`,
      obsessed: `Obsessed: ${label}. The dungeon will never unlearn this about you.`,
    },
  };
}

export const RESONANCE_VECTORS: ResonanceVectorDef[] = [
  /* ------------------------------ spatial ------------------------------ */
  def({
    id: 'threshold_entrance',
    family: 'spatial',
    label: 'Threshold of the Entrance',
    habit: 'haunting_the_entrance',
    affinities: ['Psychological_Deception', 'Trap_Architecture'],
    storyletTags: ['entrance', 'gate', 'door', 'toll', 'merchant', 'threshold', 'arrival'],
    whisper:
      'The dungeon notices how you haunt the threshold, watching the daylight like it owes you money…',
    verbId: 'gatekeeper',
    mutationTitle: 'The Toll-Keeper of the Threshold',
    discoveryBias: { treasure_cache: 1.6 },
    lootBias: ['gold_coins', 'loot_sack'],
  }),
  def({
    id: 'fungal_room',
    family: 'spatial',
    label: 'Fungal Rooms',
    habit: 'dwelling_among_the_fungus',
    affinities: ['Alchemy_Spores', 'Dungeon_Ecology'],
    storyletTags: ['fungal', 'spore', 'mushroom', 'moss', 'damp'],
    whisper: 'The dungeon notices how you linger where the caps breathe…',
    verbId: 'mycelial_sight',
    mutationTitle: 'The Mycelial Sovereign',
    discoveryBias: { fungal_grotto: 2.0 },
    lootBias: ['mushrooms', 'spore_cluster'],
  }),
  def({
    id: 'dark_corner',
    family: 'spatial',
    label: 'Dark Corners',
    habit: 'hiding_in_dark_corners',
    affinities: ['Psychological_Deception', 'Dungeon_Ecology'],
    storyletTags: ['dark', 'shadow', 'corner', 'hiding', 'ambush'],
    whisper: 'The dungeon notices how you fold yourself into its darkest corners…',
    mutationTitle: 'The Corner-Dweller in the Dark',
    discoveryBias: { hazard: 1.4, rival_dungeon: 1.4 },
    lootBias: ['bone', 'torch'],
  }),
  def({
    id: 'core_chamber',
    family: 'spatial',
    label: 'Core Chamber',
    habit: 'circling_the_core',
    affinities: ['Arcane_Engineering', 'Dungeon_Ecology'],
    storyletTags: ['core', 'heart', 'crystal'],
    whisper: 'The dungeon notices how you circle your own heart, round and round…',
    mutationTitle: 'The Self-Adoring Heart',
    discoveryBias: { buried_relic: 1.5 },
    lootBias: ['mana_crystal', 'gem'],
  }),
  def({
    id: 'library',
    family: 'spatial',
    label: 'The Library',
    habit: 'haunting_the_library',
    affinities: ['Arcane_Engineering', 'Psychological_Deception'],
    storyletTags: ['library', 'books', 'knowledge', 'tome', 'reading'],
    whisper: 'The dungeon notices how you drift between the shelves, reading over its shoulder…',
    mutationTitle: 'The Librarian of the Deep',
    discoveryBias: { ancient_ruins: 1.7 },
    lootBias: ['ancient_tome'],
  }),
  def({
    id: 'prison',
    family: 'spatial',
    label: 'The Prison',
    habit: 'watching_the_cells',
    affinities: ['Psychological_Deception', 'Blood_Slaughter'],
    storyletTags: ['prison', 'cells', 'chains', 'prisoner', 'captive'],
    whisper: 'The dungeon notices how you watch the cells, even when they are empty…',
    mutationTitle: 'The Warden Below',
    discoveryBias: { rival_dungeon: 1.5 },
    lootBias: ['bone', 'scrap_iron'],
  }),
  def({
    id: 'treasure_vault',
    family: 'spatial',
    label: 'Treasure Vault',
    habit: 'gloating_over_the_vault',
    affinities: ['Psychological_Deception', 'Chaos_Synthesis'],
    storyletTags: ['treasure', 'vault', 'gold', 'greed', 'bait'],
    whisper: 'The dungeon notices how you gloat over the vault, counting what is not yours yet…',
    mutationTitle: 'The Gloating Vault-Keeper',
    discoveryBias: { treasure_cache: 1.9 },
    lootBias: ['gold_coins', 'gem'],
  }),
  /* ----------------------------- physical ------------------------------ */
  def({
    id: 'looking_up_ceiling',
    family: 'physical',
    label: 'Looking Up at the Ceiling',
    habit: 'constantly_staring_at_ceiling',
    affinities: ['Trap_Architecture', 'Arcane_Engineering'],
    storyletTags: ['ceiling', 'above', 'falling', 'trap', 'pit', 'height'],
    whisper: 'The dungeon notices how you watch the ceiling…',
    verbId: 'vertical_awareness',
    mutationTitle: 'The Upward-Gazing Deep',
    discoveryBias: { ancient_ruins: 1.5, hazard: 1.5 },
    lootBias: ['scrap_iron', 'mana_crystal'],
  }),
  def({
    id: 'jumping_repeatedly',
    family: 'physical',
    label: 'Jumping Repeatedly',
    habit: 'bouncing_everywhere',
    affinities: ['Chaos_Synthesis', 'Trap_Architecture'],
    storyletTags: ['jumping', 'bouncing', 'thumping', 'chaos', 'trap'],
    whisper: 'The dungeon notices the thump, thump, thump of you…',
    verbId: 'kinetic_shockwave',
    mutationTitle: 'The Thumping Heart of Stone',
    discoveryBias: { hazard: 1.6 },
    lootBias: ['sticks', 'potion_vial'],
  }),
  def({
    id: 'crouching_still',
    family: 'physical',
    label: 'Crouching Still',
    habit: 'crouching_motionless',
    affinities: ['Psychological_Deception', 'Dungeon_Ecology'],
    storyletTags: ['crouching', 'still', 'hiding', 'ambush', 'dark'],
    whisper: 'The dungeon notices how still you crouch, like furniture with intentions…',
    mutationTitle: 'The Motionless Ambush',
    discoveryBias: { fungal_grotto: 1.3, treasure_cache: 1.3 },
    lootBias: ['mushrooms', 'bone'],
  }),
  def({
    id: 'spinning_in_circles',
    family: 'physical',
    label: 'Spinning in Circles',
    habit: 'spinning_in_circles',
    affinities: ['Chaos_Synthesis', 'Arcane_Engineering'],
    storyletTags: ['spinning', 'dizzy', 'chaos', 'portal', 'mutation'],
    whisper: 'The dungeon notices you spinning, and politely spins a little with you…',
    mutationTitle: 'The Whirling Maze',
    discoveryBias: { rival_dungeon: 1.4, buried_relic: 1.4 },
    lootBias: ['mirror_shard', 'gem'],
  }),
  def({
    id: 'looking_down_pits',
    family: 'physical',
    label: 'Looking Down Pits',
    habit: 'staring_down_pits',
    affinities: ['Trap_Architecture', 'Blood_Slaughter'],
    storyletTags: ['pit', 'below', 'falling', 'trap', 'depth'],
    whisper: 'The dungeon notices how you stare down into its pits, measuring the fall…',
    mutationTitle: 'The Pit-Watcher',
    discoveryBias: { hazard: 1.6, minerals: 1.3 },
    lootBias: ['bone', 'scrap_iron'],
  }),
  /* ------------------------------ object ------------------------------- */
  def({
    id: 'loose_rocks',
    family: 'object',
    label: 'Loose Rocks',
    habit: 'obsessive_rock_handling',
    affinities: ['Trap_Architecture', 'Arcane_Engineering'],
    storyletTags: ['rocks', 'stone', 'mineral', 'digging', 'rubble'],
    whisper: 'The dungeon notices how you handle its loose rocks, one by one…',
    verbId: 'rock_kinship',
    mutationTitle: 'The Rock-Kin Sovereign',
    discoveryBias: { minerals: 2.0 },
    lootBias: ['scrap_iron', 'gem'],
  }),
  def({
    id: 'dripping_water',
    family: 'object',
    label: 'Dripping Water',
    habit: 'listening_to_dripping_water',
    affinities: ['Dungeon_Ecology', 'Alchemy_Spores'],
    storyletTags: ['water', 'drip', 'damp', 'cistern'],
    whisper: 'The dungeon notices how you listen to the dripping, counting each drop…',
    mutationTitle: 'The Drip-Counting Deep',
    discoveryBias: { fungal_grotto: 1.6 },
    lootBias: ['potion_vial', 'mushrooms'],
  }),
  def({
    id: 'torch_flame',
    family: 'object',
    label: 'Torch Flame',
    habit: 'staring_into_torch_flame',
    affinities: ['Chaos_Synthesis', 'Psychological_Deception'],
    storyletTags: ['flame', 'torch', 'fire', 'light'],
    whisper: 'The dungeon notices how you stare into the torch flame…',
    mutationTitle: 'The Flame-Gazing Deep',
    discoveryBias: { hazard: 1.4, treasure_cache: 1.2 },
    lootBias: ['torch', 'gold_coins'],
  }),
  def({
    id: 'rusty_hinges',
    family: 'object',
    label: 'Rusty Hinges',
    habit: 'fiddling_with_rusty_hinges',
    affinities: ['Trap_Architecture', 'Psychological_Deception'],
    storyletTags: ['hinge', 'gate', 'door', 'rust', 'trap', 'locked'],
    whisper: 'The dungeon notices how you fiddle with its rusty hinges, squeak by squeak…',
    mutationTitle: 'The Keeper of Squeaking Gates',
    discoveryBias: { ancient_ruins: 1.4 },
    lootBias: ['scrap_iron', 'vault_key'],
  }),
  def({
    id: 'gold_coins',
    family: 'object',
    label: 'Gold Coins',
    habit: 'fondling_gold_coins',
    affinities: ['Psychological_Deception', 'Chaos_Synthesis'],
    storyletTags: ['gold', 'coins', 'greed', 'treasure', 'bribe'],
    whisper: 'The dungeon notices how you fondle the gold coins…',
    mutationTitle: 'The Coin-Fondling Deep',
    discoveryBias: { treasure_cache: 1.9 },
    lootBias: ['gold_coins', 'loot_sack'],
  }),
  def({
    id: 'mushrooms',
    family: 'object',
    label: 'Mushrooms',
    habit: 'obsessive_mushroom_tending',
    affinities: ['Alchemy_Spores', 'Dungeon_Ecology'],
    storyletTags: ['mushroom', 'fungal', 'spore', 'moss'],
    whisper: 'The dungeon notices how you tend its mushrooms, cap by cap…',
    verbId: 'mycelial_sight',
    mutationTitle: 'The Mushroom Shepherd',
    discoveryBias: { fungal_grotto: 2.0 },
    lootBias: ['mushrooms', 'spore_cluster'],
  }),
  def({
    id: 'books',
    family: 'object',
    label: 'Books',
    habit: 'obsessive_book_handling',
    affinities: ['Arcane_Engineering', 'Psychological_Deception'],
    storyletTags: ['books', 'library', 'tome', 'knowledge', 'reading'],
    whisper: 'The dungeon notices how you handle its books, as if they might bite…',
    mutationTitle: 'The Book-Bound Deep',
    discoveryBias: { ancient_ruins: 1.6 },
    lootBias: ['ancient_tome'],
  }),
  def({
    id: 'bones',
    family: 'object',
    label: 'Bones',
    habit: 'collecting_bones',
    affinities: ['Blood_Slaughter', 'Dungeon_Ecology'],
    storyletTags: ['bones', 'death', 'corpse', 'skeleton'],
    whisper: 'The dungeon notices how you collect its bones…',
    mutationTitle: 'The Bone-Collector Below',
    discoveryBias: { buried_relic: 1.6 },
    lootBias: ['bone', 'corpse'],
  }),
  /* ------------------------------ social ------------------------------- */
  def({
    id: 'interrupting_dialogue',
    family: 'social',
    label: 'Interrupting Dialogue',
    habit: 'always_interrupting',
    affinities: ['Psychological_Deception', 'Chaos_Synthesis'],
    storyletTags: ['dialogue', 'interrupt', 'talking', 'negotiation', 'voice'],
    whisper: 'The dungeon notices how you never let anyone finish a sentence…',
    mutationTitle: 'The Voice That Interrupts',
    discoveryBias: { rival_dungeon: 1.3 },
    lootBias: ['mirror_shard'],
  }),
  def({
    id: 'standing_too_close',
    family: 'social',
    label: 'Standing Too Close',
    habit: 'standing_uncomfortably_close',
    affinities: ['Psychological_Deception', 'Blood_Slaughter'],
    storyletTags: ['close', 'dialogue', 'watching', 'intimidation'],
    whisper: 'The dungeon notices how close you stand. So does everyone else…',
    mutationTitle: 'The Uncomfortably Close Deep',
    discoveryBias: { treasure_cache: 1.2 },
    lootBias: ['loot_sack'],
  }),
  def({
    id: 'walking_away_mid_sentence',
    family: 'social',
    label: 'Walking Away Mid-Sentence',
    habit: 'walking_away_mid_sentence',
    affinities: ['Psychological_Deception', 'Chaos_Synthesis'],
    storyletTags: ['dialogue', 'leaving', 'negotiation', 'voice'],
    whisper: 'The dungeon notices how you walk away mid-sentence, every time…',
    mutationTitle: 'The Sentence-Abandoning Deep',
    discoveryBias: { ancient_ruins: 1.2 },
    lootBias: ['sticks'],
  }),
  def({
    id: 'watching_adventurers',
    family: 'social',
    label: 'Watching Adventurers',
    habit: 'watching_adventurers',
    affinities: ['Psychological_Deception', 'Dungeon_Ecology'],
    storyletTags: ['watching', 'adventurers', 'intruders', 'arrival', 'eyes'],
    whisper: 'The dungeon notices how you watch the adventurers, unblinking…',
    mutationTitle: 'The Unblinking Watcher',
    discoveryBias: { treasure_cache: 1.3 },
    lootBias: ['torch', 'loot_sack'],
  }),
  def({
    id: 'sparing_intruders',
    family: 'social',
    label: 'Sparing Intruders',
    habit: 'sparing_intruders',
    affinities: ['Dungeon_Ecology', 'Psychological_Deception'],
    storyletTags: ['spare', 'mercy', 'negotiation', 'merchant', 'toll'],
    whisper: 'The dungeon notices your mercy. It is… taking notes…',
    mutationTitle: 'The Merciful Deep',
    discoveryBias: { treasure_cache: 1.4, fungal_grotto: 1.2 },
    lootBias: ['potion_vial', 'gold_coins'],
  }),
  def({
    id: 'slaughtering_intruders',
    family: 'social',
    label: 'Slaughtering Intruders',
    habit: 'slaughtering_intruders',
    affinities: ['Blood_Slaughter', 'Trap_Architecture'],
    storyletTags: ['slaughter', 'kill', 'blood', 'death', 'ambush'],
    whisper: 'The dungeon notices the slaughter. It approves, hungrily…',
    mutationTitle: 'The Slaughter-Hearted Deep',
    discoveryBias: { hazard: 1.5, rival_dungeon: 1.3 },
    lootBias: ['corpse', 'bone'],
  }),
];

export const RESONANCE_BY_ID: Record<string, ResonanceVectorDef> = Object.fromEntries(
  RESONANCE_VECTORS.map((v) => [v.id, v]),
);

/** Verbs unlocked at Resonant on any of their source vectors. */
export const RESONANCE_VERBS: Record<
  string,
  { label: string; vectorIds: string[]; description: string }
> = {
  mycelial_sight: {
    label: 'Mycelial Sight',
    vectorIds: ['fungal_room', 'mushrooms'],
    description:
      'For 45s the mycelium shows you every footstep in the dungeon (scene renders footstep markers while state.resonance.mycelialSightUntil is in the future).',
  },
  gatekeeper: {
    label: 'Gatekeeper',
    vectorIds: ['threshold_entrance'],
    description:
      'Each press cycles the entrance open -> tolled (arrivals and fleeing intruders pay DP) -> locked (no arrivals, nobody leaves) -> open. Tolled/locked expire after 30s.',
  },
  vertical_awareness: {
    label: 'Vertical Awareness',
    vectorIds: ['looking_up_ceiling'],
    description:
      'Drop a ceiling hazard on a room (default: the room with the most intruders), damaging and terrifying intruders there. A Core power: works even in depth-locked rooms.',
  },
  kinetic_shockwave: {
    label: 'Kinetic Shockwave',
    vectorIds: ['jumping_repeatedly'],
    description:
      'A thump through the stone: intruders near the core/entrance are damaged and staggered, and floor traps under intruders trigger.',
  },
  rock_kinship: {
    label: 'Rock Kinship',
    vectorIds: ['loose_rocks'],
    description:
      'Your handled rocks assemble into a Gravel Golem scout (gargoyle) in the target room (default entrance). One at a time. A Core power: works even in depth-locked rooms.',
  },
};

/* ------------------------------------------------------------------ */
/* State construction + derived fields                                 */
/* ------------------------------------------------------------------ */

export function initialResonanceState(): ResonanceState {
  const vectors: ResonanceState['vectors'] = {};
  for (const v of RESONANCE_VECTORS) {
    vectors[v.id] = { value: 0, peak: 0, scar: 0, band: 'latent', passiveEarned: 0 };
  }
  return {
    vectors,
    topIds: [],
    habits: [],
    unlockedVerbs: [],
    verbCooldownUntil: {},
    gatekeeper: { mode: 'open', until: 0 },
    suggestedCombo: null,
    mycelialSightUntil: 0,
    mutations: [],
  };
}

type ResonanceLike = GameState | ResonanceState | { resonance: ResonanceState };

function asResonanceState(input: ResonanceLike): ResonanceState {
  if ('vectors' in input) return input as ResonanceState;
  return (input as { resonance: ResonanceState }).resonance;
}

export interface TopResonanceEntry {
  id: string;
  value: number;
  band: ResonanceBand;
  label: string;
  habit: string;
}

/** Top vectors at Noticed or above, highest first (max 3 by default). */
export function topResonance(input: ResonanceLike, limit = 3): TopResonanceEntry[] {
  const res = asResonanceState(input);
  return Object.entries(res.vectors)
    .filter(([, v]) => v.value >= RESONANCE_CONFIG.bandThresholds[0])
    .sort((a, b) => b[1].value - a[1].value || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([id, v]) => ({
      id,
      value: v.value,
      band: bandForValue(v.value),
      label: RESONANCE_BY_ID[id]?.label ?? id,
      habit: RESONANCE_BY_ID[id]?.habit ?? id,
    }));
}

export function resonanceValue(input: ResonanceLike, vectorId: string): number {
  return asResonanceState(input).vectors[vectorId]?.value ?? 0;
}

/** Emergent recipe condition: jumping + fungal + rocks, noticed or combined. */
export function emergentComboActive(res: ResonanceState): boolean {
  const jumping = res.vectors.jumping_repeatedly?.value ?? 0;
  const fungal = Math.max(res.vectors.fungal_room?.value ?? 0, res.vectors.mushrooms?.value ?? 0);
  const rocks = res.vectors.loose_rocks?.value ?? 0;
  return (
    (bandAtLeast(jumping, 'noticed') &&
      bandAtLeast(fungal, 'noticed') &&
      bandAtLeast(rocks, 'noticed')) ||
    (jumping >= 5 && fungal >= 5 && rocks >= 5 && jumping + fungal + rocks >= 75)
  );
}

export const SUGGESTED_EMERGENT_COMBO = ['explosive_spore', 'iron', 'slime_core'];

/**
 * Recompute derived fields (topIds, habits, suggestedCombo, verb unlocks,
 * mutations) from raw vector values. Verb unlocks and mutations are
 * permanent once earned, even if the value later decays.
 */
export function refreshResonanceDerived(
  res: ResonanceState,
  /**
   * Element ids discovered in play (state.discoveredElements). The
   * emergent suggested combo is only surfaced once every element in it
   * has been discovered; with no discoveries known it stays null.
   */
  discoveredElements: readonly string[] = [],
): void {
  const top = topResonance(res, 3);
  res.topIds = top.map((t) => t.id);
  res.habits = top.slice(0, 2).map((t) => t.habit);
  res.suggestedCombo =
    emergentComboActive(res) &&
    SUGGESTED_EMERGENT_COMBO.every((id) => discoveredElements.includes(id))
      ? [...SUGGESTED_EMERGENT_COMBO]
      : null;
  for (const [verbId, verb] of Object.entries(RESONANCE_VERBS)) {
    if (
      !res.unlockedVerbs.includes(verbId) &&
      verb.vectorIds.some((id) => bandAtLeast(res.vectors[id]?.value ?? 0, 'resonant'))
    ) {
      res.unlockedVerbs.push(verbId);
    }
  }
  for (const v of RESONANCE_VECTORS) {
    if (bandAtLeast(res.vectors[v.id]?.value ?? 0, 'obsessed') && !res.mutations.includes(v.id)) {
      res.mutations.push(v.id);
    }
  }
}

/* ------------------------------------------------------------------ */
/* Accrual + decay                                                     */
/* ------------------------------------------------------------------ */

export interface ResonanceGainResult {
  vectorId: string;
  gained: number;
  value: number;
  oldBand: ResonanceBand;
  newBand: ResonanceBand;
  bandUp: boolean;
}

/**
 * Apply raw points (linger: rate*dt*strength; action: flat points) to one
 * vector with diminishing returns, streak fatigue, engagement scaling and
 * the passive ceiling. Mutates `res`; the engine handles events/affinity.
 */
export function applyResonanceGain(
  res: ResonanceState,
  vectorId: string,
  rawPoints: number,
  opts: { passive: boolean; engagement: number; streakSeconds: number },
): ResonanceGainResult {
  const vec = res.vectors[vectorId];
  const oldBand = vec ? bandForValue(vec.value) : 'latent';
  if (!vec || rawPoints <= 0) {
    return {
      vectorId,
      gained: 0,
      value: vec?.value ?? 0,
      oldBand,
      newBand: oldBand,
      bandUp: false,
    };
  }
  const diminishing = RESONANCE_CONFIG.diminishingK / (RESONANCE_CONFIG.diminishingK + vec.value);
  const streakFactor = 1 / (1 + Math.max(0, opts.streakSeconds) / RESONANCE_CONFIG.streakK);
  const engagementFactor = opts.passive
    ? RESONANCE_CONFIG.passiveMultiplier
    : 0.35 + 0.65 * Math.max(0, Math.min(1, opts.engagement));
  let gained = rawPoints * diminishing * streakFactor * engagementFactor;
  if (opts.passive) {
    gained = Math.min(
      gained,
      Math.max(0, RESONANCE_CONFIG.passiveCeiling - vec.value),
      Math.max(0, RESONANCE_CONFIG.passiveCeiling - vec.passiveEarned),
    );
    vec.passiveEarned += gained;
  }
  gained = Math.min(gained, RESONANCE_CONFIG.cap - vec.value);
  if (gained <= 0) {
    return { vectorId, gained: 0, value: vec.value, oldBand, newBand: oldBand, bandUp: false };
  }
  vec.value += gained;
  if (vec.value > vec.peak) {
    vec.peak = vec.value;
    vec.scar =
      vec.peak >= RESONANCE_CONFIG.bandThresholds[0]
        ? Math.max(RESONANCE_CONFIG.scarMinOnceNoticed, vec.peak * RESONANCE_CONFIG.scarFraction)
        : vec.peak * RESONANCE_CONFIG.scarFraction;
  }
  vec.band = bandForValue(vec.value);
  return {
    vectorId,
    gained,
    value: vec.value,
    oldBand,
    newBand: vec.band,
    bandUp: bandIndex(vec.band) > bandIndex(oldBand),
  };
}

/** Decay every vector toward (never below) its scar floor. */
export function decayResonance(res: ResonanceState, dt: number): void {
  if (dt <= 0) return;
  const keep = Math.exp(-RESONANCE_CONFIG.decayRatePerSec * dt);
  for (const vec of Object.values(res.vectors)) {
    if (vec.value > vec.scar) {
      const excess = (vec.value - vec.scar) * keep - RESONANCE_CONFIG.decayLinearPerSec * dt;
      vec.value = vec.scar + Math.max(0, excess);
    }
    vec.passiveEarned = Math.min(vec.passiveEarned, vec.value);
    vec.band = bandForValue(vec.value);
  }
}

/* ------------------------------------------------------------------ */
/* Detectors (pure)                                                    */
/* ------------------------------------------------------------------ */

export interface BehaviorDetection {
  vectorId: string;
  kind: 'linger' | 'action';
  /** Linger strength multiplier (~0..1.5); 0 for pure actions. */
  strength: number;
  /** Flat action points before diminishing returns; 0 for linger. */
  points: number;
}

const ROOM_KIND_VECTOR: Record<string, string> = {
  entrance: 'threshold_entrance',
  fungal_cavern: 'fungal_room',
  core_chamber: 'core_chamber',
  library: 'library',
  prison: 'prison',
  treasure_vault: 'treasure_vault',
};

const LOW_LIGHT_KINDS = new Set([
  'mossy_ruins',
  'starter_tunnel',
  'corridor',
  'prison',
  'fungal_cavern',
]);

/** nearTags / interactedTags / actionTags -> vector id. */
const TAG_VECTOR: Record<string, string> = {
  loose_rocks: 'loose_rocks',
  rocks: 'loose_rocks',
  rock: 'loose_rocks',
  rubble: 'loose_rocks',
  ruins: 'loose_rocks',
  dripping_water: 'dripping_water',
  water: 'dripping_water',
  drip: 'dripping_water',
  torch_flame: 'torch_flame',
  flame: 'torch_flame',
  torch: 'torch_flame',
  fire: 'torch_flame',
  rusty_hinges: 'rusty_hinges',
  hinge: 'rusty_hinges',
  hinges: 'rusty_hinges',
  gate: 'rusty_hinges',
  rust: 'rusty_hinges',
  gold_coins: 'gold_coins',
  gold: 'gold_coins',
  coins: 'gold_coins',
  mushrooms: 'mushrooms',
  mushroom: 'mushrooms',
  fungus: 'mushrooms',
  spore: 'mushrooms',
  spores: 'mushrooms',
  moss: 'mushrooms',
  books: 'books',
  book: 'books',
  tome: 'books',
  bones: 'bones',
  bone: 'bones',
  skeleton: 'bones',
  dark_corner: 'dark_corner',
  dark: 'dark_corner',
  shadow: 'dark_corner',
  entrance: 'threshold_entrance',
  threshold: 'threshold_entrance',
  core: 'core_chamber',
  fungal: 'fungal_room',
  library: 'library',
  prison: 'prison',
  treasure_vault: 'treasure_vault',
  vault: 'treasure_vault',
  treasure: 'treasure_vault',
  ceiling: 'looking_up_ceiling',
  pit: 'looking_down_pits',
  pits: 'looking_down_pits',
};

/** Discrete sample events -> [vectorId, action points]. */
const EVENT_VECTOR: Record<string, [string, number]> = {
  interrupt_dialogue: ['interrupting_dialogue', 3.5],
  walk_away_mid_sentence: ['walking_away_mid_sentence', 3.5],
  spare_intruder: ['sparing_intruders', 5],
  slaughter_intruder: ['slaughtering_intruders', 5],
  kill_intruder: ['slaughtering_intruders', 5],
  jump: ['jumping_repeatedly', 2.4],
  absorb_item: ['loose_rocks', 0.6],
  dig: ['loose_rocks', 0.8],
  place_trap: ['rusty_hinges', 0.8],
};

/**
 * Pure detector: turn one BehaviorSample (plus the previous sample, for
 * jump velocity / walk-away edges) into per-vector detections. Sustained
 * behaviors accrue because the scene keeps sending samples; the engine's
 * streak tracking supplies the "sustained" fatigue.
 */
export function detectBehaviors(
  prev: BehaviorSample | null,
  sample: BehaviorSample,
): BehaviorDetection[] {
  const found = new Map<string, BehaviorDetection>();
  const linger = (vectorId: string, strength: number) => {
    const existing = found.get(vectorId);
    if (!existing) {
      found.set(vectorId, { vectorId, kind: 'linger', strength, points: 0 });
    } else {
      existing.strength = Math.max(existing.strength, strength);
    }
  };
  const action = (vectorId: string, points: number) => {
    const existing = found.get(vectorId);
    if (!existing) {
      found.set(vectorId, { vectorId, kind: 'action', strength: 0, points });
    } else {
      // Max, not sum: a 'jump' event plus detected height velocity is one jump.
      existing.points = Math.max(existing.points, points);
      if (existing.strength > 0) existing.kind = 'linger';
    }
  };

  const dt = Math.max(0.001, sample.dt || 0.001);

  /* Physical */
  if (sample.gazePitch > 0.5) {
    const sustained = prev && prev.gazePitch > 0.5 ? 0.25 : 0;
    linger('looking_up_ceiling', Math.min(1.4, 0.65 + (sample.gazePitch - 0.5) + sustained));
  }
  if (sample.gazePitch < -0.55) {
    linger('looking_down_pits', Math.min(1.3, 0.65 + (-sample.gazePitch - 0.55)));
  }
  const jumpEvent = sample.events.includes('jump');
  const heightVelocity = prev ? (sample.height - prev.height) / dt : 0;
  if (jumpEvent || (sample.height > 1.82 && heightVelocity > 0.5)) {
    action('jumping_repeatedly', 2.4);
  }
  if (sample.height < 1.1 && sample.speed < 0.15) {
    linger('crouching_still', 1.05);
  }
  let yawRate = Math.abs(sample.yawRate || 0);
  if (prev) {
    let dyaw = sample.gazeYaw - prev.gazeYaw;
    while (dyaw > Math.PI) dyaw -= Math.PI * 2;
    while (dyaw < -Math.PI) dyaw += Math.PI * 2;
    yawRate = Math.max(yawRate, Math.abs(dyaw) / dt);
  }
  if (yawRate > 1.0) {
    linger('spinning_in_circles', Math.min(1.3, 0.5 + yawRate / 3));
  }

  /* Spatial zones */
  const zoneVector = sample.roomKind ? ROOM_KIND_VECTOR[sample.roomKind] : undefined;
  if (zoneVector) {
    // Dwelling (slow) counts more than passing through.
    linger(zoneVector, sample.speed < 0.2 ? 1.1 : sample.speed < 0.6 ? 0.8 : 0.5);
  }
  if (sample.roomKind && LOW_LIGHT_KINDS.has(sample.roomKind)) {
    const dx = Math.abs(sample.pos.x - Math.round(sample.pos.x));
    const dz = Math.abs(sample.pos.z - Math.round(sample.pos.z));
    if (Math.max(dx, dz) > 0.35) linger('dark_corner', 0.9);
  }

  /* Objects nearby / interacted / acted on */
  // Attention divides across distinct nearby objects: a room full of
  // tagged clutter feeds each vector less than one beloved rock does.
  const nearVectors = new Set<string>();
  for (const tag of sample.nearTags ?? []) {
    const vectorId = TAG_VECTOR[tag];
    if (vectorId) nearVectors.add(vectorId);
  }
  const nearStrength = 0.75 / Math.sqrt(Math.max(1, nearVectors.size));
  for (const vectorId of nearVectors) linger(vectorId, nearStrength);
  for (const tag of sample.interactedTags ?? []) {
    const vectorId = TAG_VECTOR[tag];
    if (vectorId) action(vectorId, 2.2);
  }
  for (const tag of sample.actionTags ?? []) {
    const vectorId = TAG_VECTOR[tag];
    if (vectorId) action(vectorId, 1.2);
  }

  /* Social */
  const dist = sample.nearestIntruderDist;
  if (dist !== null && dist !== undefined && dist <= 2.5) {
    linger('watching_adventurers', Math.min(1.2, 0.55 + (2.5 - dist) / 3));
    if (dist < 0.6 && sample.dialogueActive) linger('standing_too_close', 1.15);
    else if (dist < 0.45) linger('standing_too_close', 0.7);
  }
  if (prev?.dialogueActive && !sample.dialogueActive && sample.speed > 0.5) {
    action('walking_away_mid_sentence', 2.5);
  }

  /* Discrete events */
  for (const event of sample.events ?? []) {
    const mapped = EVENT_VECTOR[event];
    if (mapped) action(mapped[0], mapped[1]);
  }

  return [...found.values()];
}

/* ------------------------------------------------------------------ */
/* Effects: storylet weighting, delving bias, loot bias                */
/* ------------------------------------------------------------------ */

const CATEGORY_TAGS: Record<string, string[]> = {
  intrusion_exploration: ['entrance', 'watching', 'gate', 'door', 'arrival', 'adventurers'],
  traps_puzzles_ambush: ['trap', 'ceiling', 'pit', 'falling', 'gate', 'hinge', 'ambush'],
  negotiation_bluffing: [
    'dialogue',
    'interrupt',
    'close',
    'spare',
    'merchant',
    'toll',
    'negotiation',
    'voice',
  ],
  monster_life_boss: ['fungal', 'mushroom', 'bones', 'core', 'spore'],
  chaotic_combinations: ['jumping', 'rocks', 'fungal', 'chaos', 'spinning', 'bouncing'],
  playstyle_mutation: ['mutation', 'habit'],
  guild_rumors_escalation: ['entrance', 'merchant', 'toll', 'watching', 'spare', 'slaughter'],
  fourth_wall_suspicion: ['watching', 'ceiling', 'spinning', 'close', 'interrupt', 'eyes'],
  climax_endings: ['core', 'slaughter', 'spare', 'mutation'],
};

const KEYWORD_TAGS: Array<[RegExp, string]> = [
  [/ceiling|above|falling|gargoyle/i, 'ceiling'],
  [/pit|below|depth/i, 'pit'],
  [/spore|fung|mushroom|moss/i, 'fungal'],
  [/gold|coin|treasure|vault|greed|mimic/i, 'gold'],
  [/gate|door|hinge|locked|knock/i, 'gate'],
  [/toll|merchant|trade|bargain/i, 'toll'],
  [/bone|skeleton|corpse|death/i, 'bones'],
  [/book|library|tome|reading/i, 'books'],
  [/prison|cell|chain|captive/i, 'prison'],
  [/torch|flame|fire/i, 'flame'],
  [/water|drip|cistern/i, 'water'],
  [/rock|stone|rubble|dig/i, 'rocks'],
  [/spin|dizzy|portal/i, 'spinning'],
  [/jump|bounc|thump/i, 'jumping'],
  [/dark|shadow|corner/i, 'dark'],
  [/watch|eyes|stare/i, 'watching'],
  [/spare|mercy/i, 'spare'],
  [/slaughter|kill|blood/i, 'slaughter'],
  [/core|heart/i, 'core'],
  [/entrance|threshold|arrival|footsteps/i, 'entrance'],
];

/** Code-side tag mapping for a storylet (no data JSON edits needed). */
export function storyletResonanceTags(storylet: Storylet): Set<string> {
  const tags = new Set(CATEGORY_TAGS[storylet.category] ?? []);
  const text = `${storylet.title} ${storylet.scene_goal} ${(storylet.allowed_outcomes ?? []).join(' ')}`;
  for (const [re, tag] of KEYWORD_TAGS) {
    if (re.test(text)) tags.add(tag);
  }
  return tags;
}

/**
 * Weight multiplier for pickStorylet from the top-3 resonance vectors:
 * each matching vector multiplies by 1 + value/100 * 0.9 (Noticed ~1.1x,
 * Obsessed ~1.8x), capped at RESONANCE_CONFIG.storyletMultiplierCap.
 */
export function storyletResonanceMultiplier(storylet: Storylet, res: ResonanceState): number {
  if (!res?.vectors) return 1;
  const tags = storyletResonanceTags(storylet);
  let mult = 1;
  for (const top of topResonance(res, 3)) {
    const defn = RESONANCE_BY_ID[top.id];
    if (defn?.storyletTags.some((t) => tags.has(t))) {
      mult *= 1 + (top.value / 100) * 0.9;
    }
  }
  if (storylet.category === 'playstyle_mutation' && res.topIds.length > 0) mult *= 1.25;
  // Attuned entrance: merchants and toll-talk find you more often.
  if (
    bandAtLeast(resonanceValue(res, 'threshold_entrance'), 'attuned') &&
    (tags.has('merchant') || tags.has('toll'))
  ) {
    mult *= 1.3;
  }
  return Math.min(RESONANCE_CONFIG.storyletMultiplierCap, mult);
}

/**
 * Delving bias from current top vectors. NOTE: this intentionally warps
 * undug cells as your obsessions change — the dungeon reshapes the rock
 * around your habits. Hints and discoveries both take the same bias object
 * from the engine, so a hint never lies about the cell it describes *now*.
 */
export function delvingBiasFor(res: ResonanceState): DelvingBias {
  const weights: Partial<Record<DiscoveryKind, number>> = {};
  for (const top of topResonance(res, 3)) {
    const defn = RESONANCE_BY_ID[top.id];
    if (!defn) continue;
    for (const [kind, mult] of Object.entries(defn.discoveryBias)) {
      const scaled = 1 + ((mult ?? 1) - 1) * (0.4 + top.value / 100);
      weights[kind as DiscoveryKind] = (weights[kind as DiscoveryKind] ?? 1) * scaled;
    }
  }
  let strengthBonus = 0;
  if (bandAtLeast(resonanceValue(res, 'looking_up_ceiling'), 'attuned')) strengthBonus += 0.25;
  if (bandAtLeast(resonanceValue(res, 'loose_rocks'), 'attuned')) strengthBonus += 0.15;
  return { weights, strengthBonus: Math.min(0.35, strengthBonus) };
}

/** Extra loot-pool entries from top-3 vectors (killIntruder bias). */
export function lootBiasItems(res: ResonanceState): string[] {
  const items: string[] = [];
  for (const top of topResonance(res, 3)) {
    items.push(...(RESONANCE_BY_ID[top.id]?.lootBias ?? []));
  }
  return items;
}

/* ------------------------------------------------------------------ */
/* NPC habit callbacks (mock AI)                                       */
/* ------------------------------------------------------------------ */

/** In-character NPC reactions to the player's habits, keyed by habit fact. */
export const HABIT_CALLBACKS: Record<string, string[]> = {
  constantly_staring_at_ceiling: [
    'Why does it keep looking at the ceiling? What is UP there? Should I be looking up too?',
    'The walls keep tilting their gaze upward. I do not like whatever the ceiling is doing.',
  ],
  obsessive_rock_handling: [
    'It keeps picking up rocks. Small ones. One by one. Like it is counting its children.',
    'Every loose stone down here has been… arranged. Fondled, even. I am leaving the rocks alone.',
  ],
  haunting_the_entrance: [
    'It waits by the entrance. Always. Like a landlord who can smell rent coming down the stairs.',
    'The threshold hums when anyone approaches. It has been practicing its welcome.',
  ],
  dwelling_among_the_fungus: [
    'The mushrooms lean toward the core like sunflowers. That is not a thing mushrooms should do.',
    'It lives in the fungus now. The fungus, I think, lives in it back.',
  ],
  obsessive_mushroom_tending: [
    'Someone has been tending these mushrooms. Watering them. Naming them, maybe.',
  ],
  bouncing_everywhere: [
    'The whole dungeon thumps. Thump. Thump. Like it is bouncing. Dungeons should not bounce.',
    'I can feel it jumping somewhere below. The dust falls in rhythm. I hate the rhythm.',
  ],
  spinning_in_circles: [
    'The corridors feel… rotated. Like the whole place has been spinning and got dizzy.',
  ],
  crouching_motionless: [
    'Something crouches in the dark and does not move. It has been there the whole time, hasn’t it?',
  ],
  hiding_in_dark_corners: ['Every dark corner down here feels occupied. Personally occupied.'],
  watching_adventurers: [
    'It watches. Not the traps, not the monsters — it. I can feel the attention like a hand.',
  ],
  standing_uncomfortably_close: [
    'It stands too close when it talks. There is no face and somehow it is still too close.',
  ],
  always_interrupting: ['—and another thing, it never lets me fin— see? SEE?'],
  walking_away_mid_sentence: [
    'It walked away while I was still talking. Mid-sentence. The audacity of this architecture.',
  ],
  sparing_intruders: [
    'They say it lets people go. Mercy, from a dungeon. That frightens me more than the traps.',
  ],
  slaughtering_intruders: [
    'Nobody who comes down here leaves. The bones are… curated. I am not dying as decor.',
  ],
  fondling_gold_coins: [
    'The coins down here are warm, like something has been holding them. Fondling them.',
  ],
  collecting_bones: [
    'The bones are sorted. By size. Something down here collects them like stamps.',
  ],
  staring_into_torch_flame: [
    'The torch flames lean toward the walls, like the dungeon is staring into them.',
  ],
  staring_down_pits: ['It stares down its own pits. Measuring. I am walking very carefully now.'],
};

export function habitCallbackLine(habit: string, seed: number): string {
  const lines = HABIT_CALLBACKS[habit];
  if (lines && lines.length > 0) return lines[Math.abs(seed) % lines.length];
  const words = habit.replace(/_/g, ' ');
  return `They say the dungeon has a habit now: ${words}. I believe them. I can feel it.`;
}
