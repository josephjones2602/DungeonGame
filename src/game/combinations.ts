/**
 * Chaotic combinations: validate 2-3 elements, then resolve them into a
 * named creation. Resolution is fully deterministic for a given element set
 * (the optional rng is accepted for API symmetry but deliberately unused, so
 * the same recipe always yields the same creation).
 */
import { hashString } from '../util';
import { COMBINE_ELEMENTS } from './catalog';
import type { AffinityKey, CombinationResult, CombineElement } from './types';

export interface CombinationValidation {
  ok: boolean;
  reason?: string;
  elements: CombineElement[];
}

/** Element pairs that refuse to coexist, by id. */
const FORBIDDEN_ID_PAIRS: [string, string][] = [
  ['holy_water', 'undead_ichor'],
  ['holy_water', 'bone'], // consecration vs. grave goods: the bone objects
];

/** Tag pairs that cannot be combined at all (holy vs. undead/cursed). */
const FORBIDDEN_TAG_PAIRS: [string, string][] = [
  ['holy', 'undead'],
  ['holy', 'cursed'],
];

/** Tag pairs that combine, but unstably (steam, sputtering, drama). */
const CLASHING_TAG_PAIRS: [string, string][] = [
  ['flame', 'water'],
  ['gravity', 'portal'],
  ['volatile', 'flame'],
  ['shadow', 'light'],
];

function hasTagPair(
  elements: CombineElement[],
  pairs: [string, string][],
): [string, string] | null {
  const tags = new Set(elements.flatMap((e) => e.tags));
  for (const [a, b] of pairs) {
    if (tags.has(a) && tags.has(b)) return [a, b];
  }
  return null;
}

export function validateCombination(
  elementIds: string[],
  elements: CombineElement[] = COMBINE_ELEMENTS,
  /**
   * When provided, every element must have been discovered in play
   * (state.discoveredElements); undiscovered elements are rejected by
   * name, without leaking the full element list. Omit for pure recipe
   * validation.
   */
  discoveredElements?: readonly string[],
): CombinationValidation {
  if (!Array.isArray(elementIds) || elementIds.length < 2 || elementIds.length > 3) {
    return { ok: false, reason: 'A combination needs 2 or 3 elements.', elements: [] };
  }
  if (new Set(elementIds).size !== elementIds.length) {
    return {
      ok: false,
      reason: 'Duplicate elements just make a bigger pile, not a combination.',
      elements: [],
    };
  }
  const byId = new Map(elements.map((e) => [e.id, e]));
  const resolved: CombineElement[] = [];
  for (const id of elementIds) {
    const el = byId.get(id);
    if (!el) return { ok: false, reason: `Unknown element: ${id}.`, elements: [] };
    resolved.push(el);
  }
  if (discoveredElements) {
    const undiscovered = resolved.find((el) => !discoveredElements.includes(el.id));
    if (undiscovered) {
      return {
        ok: false,
        reason: `${undiscovered.name} is undiscovered: the dungeon has not encountered it yet, so it cannot be combined.`,
        elements: resolved,
      };
    }
  }
  for (const [a, b] of FORBIDDEN_ID_PAIRS) {
    if (elementIds.includes(a) && elementIds.includes(b)) {
      return {
        ok: false,
        reason: `${byId.get(a)?.name} and ${byId.get(b)?.name} refuse to coexist.`,
        elements: resolved,
      };
    }
  }
  const forbidden = hasTagPair(resolved, FORBIDDEN_TAG_PAIRS);
  if (forbidden) {
    return {
      ok: false,
      reason: `${forbidden[0]} and ${forbidden[1]} energies annihilate each other.`,
      elements: resolved,
    };
  }
  // Compatibility: elements must share a tag, or one must bridge the gap
  // (a catalyst / chaos element glues anything to anything, at a price).
  const tagCounts = new Map<string, number>();
  for (const el of resolved) for (const t of el.tags) tagCounts.set(t, (tagCounts.get(t) ?? 0) + 1);
  const shared = [...tagCounts.values()].some((n) => n >= 2);
  const bridged = resolved.some((e) => e.tags.includes('catalyst') || e.tags.includes('chaos'));
  if (!shared && !bridged) {
    return {
      ok: false,
      reason:
        'These elements share no affinity and nothing bridges them. Add a catalyst or a chaos element.',
      elements: resolved,
    };
  }
  return { ok: true, elements: resolved };
}

interface SpecialCombo {
  name: string;
  description: string;
  effect: string;
  affinity: AffinityKey;
  stabilityBonus: number;
}

/** Handcrafted recipes, keyed by sorted element ids joined with '+'. */
const SPECIAL_COMBOS: Record<string, SpecialCombo> = {
  'explosive_spore+gold_coin_pile+greed_trigger': {
    name: "Fool's Gold Spore-Mimic",
    description: 'A glittering coin pile that sneezes explosively at the greedy.',
    effect: 'Greedy intruders who grab the pile take spore damage and drop their loot.',
    affinity: 'Chaos_Synthesis',
    stabilityBonus: 5,
  },
  'explosive_spore+gold_coin_pile': {
    name: "Fool's Gold Spore-Mimic",
    description: 'A glittering coin pile that sneezes explosively at the greedy.',
    effect: 'Greedy intruders who grab the pile take spore damage and drop their loot.',
    affinity: 'Chaos_Synthesis',
    stabilityBonus: 5,
  },
  'gravity_rune+mirror': {
    name: 'Funhouse Gravity Mirror',
    description: 'Reflections fall up. Intruders, eventually, fall down.',
    effect: 'Intruders in mirrored rooms move unpredictably and grow suspicious of floors.',
    affinity: 'Arcane_Engineering',
    stabilityBonus: 0,
  },
  'bone+undead_ichor': {
    name: 'Self-Assembling Skeleton',
    description: 'It builds itself, then asks where the intruders are.',
    effect: 'Periodically raises a temporary skeleton defender.',
    affinity: 'Blood_Slaughter',
    stabilityBonus: 10,
  },
  'memory_moss+mirror': {
    name: 'Mirror of Borrowed Memories',
    description: 'Shows intruders a childhood they never had, in your dungeon.',
    effect: 'Intruders gain false memories; trust rises, suspicion warps.',
    affinity: 'Psychological_Deception',
    stabilityBonus: 5,
  },
  'portal_shard+pun_essence': {
    name: 'Pun Portal',
    description: 'Step through and arrive at the punchline. It hurts.',
    effect: 'Teleports intruders to a random room with a groan.',
    affinity: 'Chaos_Synthesis',
    stabilityBonus: -10,
  },
  'slime_core+torch_flame': {
    name: 'Living Lantern Slime',
    description: 'A warm, glowing slime that follows intruders helpfully. Too helpfully.',
    effect: 'Lights dark rooms and melts lockpicks left unattended.',
    affinity: 'Dungeon_Ecology',
    stabilityBonus: 10,
  },
  'iron+shadow_silk': {
    name: 'Whisperwire Snare',
    description: 'Near-invisible iron thread that hums before it tightens.',
    effect: 'Trap rooms gain a snare that delays and frightens intruders.',
    affinity: 'Trap_Architecture',
    stabilityBonus: 10,
  },
  'greed_trigger+mirror+pun_essence': {
    name: 'Mirror, Mirror, On The Wall (Terms Apply)',
    description: 'It tells intruders they are the fairest, for a modest fee.',
    effect: 'Greedy intruders pay gold for compliments and leave poorer.',
    affinity: 'Chaos_Synthesis',
    stabilityBonus: 0,
  },
};

const ADJECTIVES = [
  'Wobbling',
  'Whispering',
  'Gilded',
  'Suspicious',
  'Breathing',
  'Reverse',
  'Polite',
  'Feral',
];
const NOUNS: Record<string, string> = {
  spore: 'Sporebloom',
  gold: 'Coinbeast',
  greed: 'Greedling',
  iron: 'Ironmaw',
  bone: 'Boneling',
  mirror: 'Mirrorling',
  gravity: 'Graviton',
  slime: 'Slimeheart',
  flame: 'Emberkin',
  moss: 'Mossmother',
  portal: 'Doorling',
  pun: 'Punling',
  holy: 'Halo',
  undead: 'Gravekin',
  water: 'Puddle',
  shadow: 'Shadowling',
  memory: 'Rememberer',
  trick: 'Trickster',
  magic: 'Hexling',
  organic: 'Bloom',
};

export interface CombinationResonanceBias {
  /** Storylet/element tags of the player's top resonance vectors. */
  tags?: string[];
  /** Top resonance vector ids (for the loose_rocks cost discount). */
  topIds?: string[];
  /** Jumping+fungal+rocks resonance: spore+rock recipes go emergent. */
  emergent?: boolean;
}

export function resolveCombination(
  elementIds: string[],
  // Accepted for API symmetry; resolution is deterministic without it.
  _rng?: () => number,
  elements: CombineElement[] = COMBINE_ELEMENTS,
  resonance?: CombinationResonanceBias,
  discoveredElements?: readonly string[],
): CombinationResult {
  const validation = validateCombination(elementIds, elements, discoveredElements);
  if (!validation.ok) {
    throw new Error(validation.reason ?? 'Invalid combination.');
  }
  const els = validation.elements;
  const sortedIds = [...elementIds].sort();
  const key = sortedIds.join('+');
  const tags = [...new Set(els.flatMap((e) => e.tags))];
  const special = SPECIAL_COMBOS[key];

  // Resonance bias: elements matching your obsessions are cheaper and
  // steadier; attuned rock-handling discounts rock-ish recipes further.
  const resonanceTags = new Set(resonance?.tags ?? []);
  const matchingTags = tags.filter((t) => resonanceTags.has(t)).length;
  let costFactor = 0.9 * Math.max(0.7, 1 - matchingTags * 0.07);
  const rockish = tags.some((t) => ['mineral', 'iron', 'structure'].includes(t));
  if (rockish && resonance?.topIds?.includes('loose_rocks')) costFactor *= 0.8;
  const manaCost = Math.max(1, Math.round(els.reduce((s, e) => s + e.manaCost, 0) * costFactor));
  const dpCost = Math.max(1, Math.round(els.reduce((s, e) => s + e.dpCost, 0) * costFactor));

  let stability = 92 - 12 * (els.length - 1);
  for (const [a, b] of CLASHING_TAG_PAIRS) {
    if (tags.includes(a) && tags.includes(b)) stability -= 18;
  }
  if (tags.includes('volatile')) stability -= 8;
  if (tags.includes('chaos')) stability -= 10;
  if (special) stability += special.stabilityBonus;
  stability += Math.min(12, matchingTags * 4);
  stability = Math.max(5, Math.min(95, stability));

  // Affinity: special-case wins; chaos elements drag everything toward
  // Chaos_Synthesis; otherwise the first element's affinity leads.
  let affinity: AffinityKey;
  if (special) affinity = special.affinity;
  else if (tags.includes('chaos') || tags.includes('pun')) affinity = 'Chaos_Synthesis';
  else affinity = els[0].affinity;

  let name: string;
  let description: string;
  let effect: string;
  const emergentBoulders =
    resonance?.emergent &&
    tags.includes('spore') &&
    tags.some((t) => ['mineral', 'iron', 'structure'].includes(t));
  if (emergentBoulders) {
    // Jumping + fungal + rocks resonance: the dungeon invents a recipe.
    name = 'Bouncing Spore-Boulders';
    description = 'Rocks wrapped in spore-flesh that bounce. And bounce. And then burst, bouncing.';
    effect =
      'Boulders ricochet through rooms, thumping intruders and puffing spores at every landing.';
    affinity = 'Chaos_Synthesis';
    stability = Math.max(stability, 70);
  } else if (special) {
    ({ name, description, effect } = special);
  } else {
    const h = hashString(key);
    const adjective = ADJECTIVES[h % ADJECTIVES.length];
    const nounTag = els[0].tags.find((t) => NOUNS[t]) ?? 'magic';
    const secondTag = els[1]?.tags.find((t) => NOUNS[t] && t !== nounTag);
    name = secondTag
      ? `${adjective} ${NOUNS[secondTag]}-${NOUNS[nounTag]}`
      : `${adjective} ${NOUNS[nounTag]}`;
    description = `Born of ${els.map((e) => e.name.toLowerCase()).join(' and ')}, it should not work. It does, mostly.`;
    effect = `Channels ${tags.slice(0, 3).join(', ')} energy through the dungeon, unsettling intruders and delighting monsters.`;
  }

  return {
    id: `combo_${key.replace(/[^a-z0-9]+/g, '_')}`,
    name,
    description,
    elementIds: [...elementIds],
    tags,
    manaCost,
    dpCost,
    stability,
    effect,
    affinity,
  };
}
