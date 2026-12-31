/**
 * Monster ecology (pure logic, no engine state).
 *
 * Monsters already carry name/stage/deeds/loyalty; the engine may store
 * xp/hunger as optional fields it manages and drive them with these
 * helpers: procedural species-flavored names, XP/levels, three-stage
 * evolution flavored by the dungeon's dominant affinity and the player's
 * top resonance habit, a hunger cycle, nest bonuses, and memorial lines
 * for the fallen. Nothing here mutates inputs or uses Math.random.
 */

/* ------------------------------------------------------------------ */
/* Naming                                                              */
/* ------------------------------------------------------------------ */

const NAME_POOLS: Record<string, string[]> = {
  slime: [
    'Gloob',
    'Pudding',
    'Wobble',
    'Mochi',
    'Blorp',
    'Dregs',
    'Sump',
    'Dewdrop',
    'Squelch',
    'Marmalade',
    'Puddle',
    'Gnocchi',
  ],
  skeleton: [
    'Rattles',
    'Sir Clacks',
    'Old Marrow',
    'Marrow',
    'The Intern',
    'Calcifer',
    'Vertebra',
    'Dust',
    'Jawbone',
    'Mortimer',
    'Clavicle',
    'The Archivist',
  ],
  spider: [
    'Madame Silk',
    'Eightfold',
    'Widow',
    'Skitter',
    'Widow Girl',
    'Longshanks',
    'Velvet',
    'Loom',
    'Needlepoint',
    'Gossamer',
    'Matriarch',
    'Tiptoe',
  ],
  goblin: [
    'Nib',
    'Grik',
    'Little Boss',
    'Snaggle',
    'Pockets',
    'Grubnax',
    'Wheeze',
    'Tallow',
    'Brassknuckle',
    'Mudfoot',
    'Sprocket',
    'Knuckle',
  ],
  mimic: [
    'Treasure',
    'Definitely A Chest',
    'Teeth',
    'Goldie',
    'Sir Loot',
    'Boxanne',
    'Keepsake',
    'Dowry',
    'Strongbox',
    'Heirloom',
    'Lockjaw',
    'The Vault',
  ],
  spore_priest: [
    'Father Damp',
    'Sister Cap',
    'The Mycelium',
    'Brother Spore',
    'Pontiff',
    'Mother Mold',
    'Abbot Undercap',
    'Sister Hypha',
    'The Compost Pope',
    'Vicar Velvet',
    'Elder Button',
    'Canon Rot',
  ],
  gargoyle: [
    'Garg',
    'Stoneface',
    'Perch',
    'Old Gutter',
    'Basil',
    'The Landlord',
    'Buttress',
    'Cornice',
    'Weathering',
    'Slate',
    'The Doorman',
    'Keystone',
  ],
  wraith: [
    'The Grudge',
    'Widow Wail',
    'Hollow',
    'Last Breath',
    'Mourner',
    'Cold Spot',
    'The Unfinished',
    'Vesper',
    'Ashen',
    'The Tenant',
    'Draftee',
    'Pale Ledger',
  ],
};

const GENERIC_NAMES = ['Nibbles', 'Old Faithful', 'Biscuit', 'The Help', 'Understudy', 'Pebble'];

const EPITHETS = [
  'the Damp',
  'the Patient',
  'the Second',
  'the Scarred',
  'the Hungry',
  'the Greater',
  'the Younger',
  'the Elder',
  'the Returned',
  'the Quiet',
];

/** Small deterministic string/seed hash (FNV-1a style). */
function hashSeed(text: string, seed: number): number {
  let h = 2166136261 ^ Math.floor(seed);
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Species-flavored procedural name, deterministic in (species, seed)
 * and unique against takenNames (case-insensitive). Collisions walk the
 * species pool, then add epithets ('Gloob the Damp'), then numbers
 * ('Gloob 2'), so a name is always returned. Unknown species draw from
 * a generic pool.
 */
export function monsterName(
  species: string,
  seed: number,
  takenNames: Set<string> | string[],
): string {
  const taken = new Set([...takenNames].map((n) => n.toLowerCase()));
  const pool = NAME_POOLS[species.toLowerCase()] ?? GENERIC_NAMES;
  const start = hashSeed(species.toLowerCase(), seed) % pool.length;
  for (let i = 0; i < pool.length; i++) {
    const candidate = pool[(start + i) % pool.length];
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
  const base = pool[start];
  for (const epithet of EPITHETS) {
    const candidate = `${base} ${epithet}`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
  for (let n = 2; ; n++) {
    const candidate = `${base} ${n}`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
}

/* ------------------------------------------------------------------ */
/* XP and levels                                                       */
/* ------------------------------------------------------------------ */

/** XP per monster level; level = 1 + floor(xp / XP_PER_LEVEL). */
export const XP_PER_LEVEL = 100;

export function levelForXp(xp: number): number {
  return 1 + Math.floor(Math.max(0, xp) / XP_PER_LEVEL);
}

/** XP for a kill: 25 at threat 1, +10 per threat level; leaders double. */
export function xpForKill(threatLevel: number, wasLeader: boolean): number {
  const base = 25 + 10 * Math.max(0, Math.floor(threatLevel) - 1);
  return wasLeader ? base * 2 : base;
}

/** XP for simply enduring: 0.05/second (3 per minute alive). */
export function xpForSurvival(seconds: number): number {
  return Math.max(0, seconds) * 0.05;
}

/* ------------------------------------------------------------------ */
/* Evolution                                                           */
/* ------------------------------------------------------------------ */

export interface EvolutionForm {
  stage: 1 | 2 | 3;
  title: string;
  hpMultiplier: number;
  damageMultiplier: number;
  ability: string;
  /** Scene hint for re-skinning/scaling the model, e.g. 'spore_crowned'. */
  visualTag: string;
}

/** Base form titles per species, stages 1..3. */
const SPECIES_TITLES: Record<string, [string, string, string]> = {
  slime: ['Slime', 'Gelatinous Horror', 'Elder Pudding'],
  skeleton: ['Skeleton', 'Bone Knight', 'Undying Archivist'],
  spider: ['Spider', 'Broodmother', 'Weaver of Thresholds'],
  goblin: ['Goblin', 'Goblin Boss', 'Goblin Kingpin'],
  mimic: ['Mimic', 'Greater Mimic', 'The Vault That Walks'],
  spore_priest: ['Spore Priest', 'Mycelial Bishop', 'Compost Pope'],
  gargoyle: ['Gargoyle', 'Stone Sentinel', 'Living Buttress'],
  wraith: ['Wraith', 'Grudge Revenant', 'The Unfinished Business'],
};

const SPECIES_ABILITIES: Record<string, [string, string, string]> = {
  slime: ['acidic splash', 'engulfing surge', 'dissolving tide'],
  skeleton: ['rattling charge', 'bone shield', 'call the old guard'],
  spider: ['web snare', 'venomous pounce', 'brood ambush'],
  goblin: ['dirty trick', 'mob tactics', 'extortion aura'],
  mimic: ['surprise bite', 'coin spray', 'vault slam'],
  spore_priest: ['spore sermon', 'hallucinogenic bloom', 'mycelial resurrection'],
  gargoyle: ['stone skin', 'perch dive', 'seismic stomp'],
  wraith: ['chilling touch', 'fear wail', 'possession whisper'],
};

/** Flavor keyed by dominant affinity (types.ts AFFINITIES) or resonance id. */
const FLAVOR: Record<string, { prefix: string; ability: string; visualTag: string }> = {
  Trap_Architecture: {
    prefix: 'Trapwright',
    ability: 'snare-lined lair',
    visualTag: 'chain_draped',
  },
  Alchemy_Spores: { prefix: 'Sporebound', ability: 'toxic bloom aura', visualTag: 'spore_crowned' },
  Blood_Slaughter: { prefix: 'Bloodied', ability: 'frenzy on kill', visualTag: 'blood_slicked' },
  Psychological_Deception: {
    prefix: 'Whispering',
    ability: 'false-voice mimicry',
    visualTag: 'many_mouthed',
  },
  Arcane_Engineering: { prefix: 'Runeforged', ability: 'rune discharge', visualTag: 'rune_etched' },
  Chaos_Synthesis: { prefix: 'Chimeric', ability: 'unstable mutation', visualTag: 'chimeric' },
  Dungeon_Ecology: {
    prefix: 'Deep-Rooted',
    ability: 'regenerating nestbond',
    visualTag: 'moss_grown',
  },
  looking_up_ceiling: { prefix: 'Ceiling-Watching', ability: 'drop ambush', visualTag: 'upturned' },
  slaughtering_intruders: {
    prefix: 'Man-Eater',
    ability: 'terror of the party',
    visualTag: 'trophy_hung',
  },
  sparing_intruders: { prefix: 'Merciful', ability: 'disarming mercy', visualTag: 'soft_glow' },
  fungal_room: { prefix: 'Mycelial', ability: 'spore step', visualTag: 'spore_crowned' },
  torch_flame: { prefix: 'Ember-Kissed', ability: 'flame breath', visualTag: 'ember_lit' },
  gold_coins: { prefix: 'Gilded', ability: 'greed lure', visualTag: 'gilded' },
  bones: { prefix: 'Bone-Collector', ability: 'bone armor', visualTag: 'bone_plated' },
  dark_corner: { prefix: 'Corner-Dwelling', ability: 'shadow meld', visualTag: 'shadow_wrapped' },
};

const STAGE_MULTIPLIERS: Record<1 | 2 | 3, { hp: number; damage: number }> = {
  1: { hp: 1, damage: 1 },
  2: { hp: 1.6, damage: 1.4 },
  3: { hp: 2.4, damage: 2 },
};

/**
 * Evolution form for a monster: stage 2 at level >= 3, stage 3 at
 * level >= 6. Title/ability/visualTag take flavor from the dungeon's
 * dominant affinity first, then the player's top resonance habit;
 * unflavored forms use the species title alone. Stage multipliers:
 * 2 = hp x1.6 / damage x1.4, 3 = hp x2.4 / damage x2.
 */
export function evolutionFor(
  species: string,
  level: number,
  dominantAffinity: string | null,
  topResonance: string | null,
): EvolutionForm {
  const stage: 1 | 2 | 3 = level >= 6 ? 3 : level >= 3 ? 2 : 1;
  const key = species.toLowerCase();
  const titles = SPECIES_TITLES[key] ?? ['Monster', 'Greater Monster', 'Apex Monster'];
  const abilities = SPECIES_ABILITIES[key] ?? ['bite', 'savage bite', 'apex bite'];
  const flavor =
    (dominantAffinity ? FLAVOR[dominantAffinity] : undefined) ??
    (topResonance ? FLAVOR[topResonance] : undefined);
  const mult = STAGE_MULTIPLIERS[stage];
  if (stage === 1 || !flavor) {
    return {
      stage,
      title: titles[stage - 1],
      hpMultiplier: mult.hp,
      damageMultiplier: mult.damage,
      ability: abilities[stage - 1],
      visualTag: stage === 1 ? 'base' : `stage${stage}`,
    };
  }
  return {
    stage,
    title: `${flavor.prefix} ${titles[stage - 1]}`,
    hpMultiplier: mult.hp,
    damageMultiplier: mult.damage,
    ability: `${abilities[stage - 1]}; ${flavor.ability}`,
    visualTag: flavor.visualTag,
  };
}

/* ------------------------------------------------------------------ */
/* Hunger                                                              */
/* ------------------------------------------------------------------ */

/** Hunger gained per second out of a nest (100 in ~8.3 minutes). */
export const HUNGER_PER_SECOND = 0.2;
/** Hunger shed per second resting in a nest. */
export const NEST_FEED_PER_SECOND = 1.5;

/**
 * Advance hunger: +0.2/s while roaming, -1.5/s while in a nest,
 * clamped to 0..100.
 */
export function tickHunger(hunger: number, dtSeconds: number, inNest: boolean): number {
  const dt = Math.max(0, dtSeconds);
  const next = hunger + (inNest ? -NEST_FEED_PER_SECOND : HUNGER_PER_SECOND) * dt;
  return Math.min(100, Math.max(0, next));
}

/**
 * Hunger bands: fed (<30, damage x1.1, loyalty +1/min), peckish
 * (30-59, x1), hungry (60-84, x0.85, loyalty -2/min, wanders),
 * starving (85+, x0.65, loyalty -5/min, wanders).
 */
export function hungerEffects(hunger: number): {
  damageMultiplier: number;
  loyaltyDeltaPerMinute: number;
  wanders: boolean;
  label: string;
} {
  if (hunger >= 85) {
    return { damageMultiplier: 0.65, loyaltyDeltaPerMinute: -5, wanders: true, label: 'starving' };
  }
  if (hunger >= 60) {
    return { damageMultiplier: 0.85, loyaltyDeltaPerMinute: -2, wanders: true, label: 'hungry' };
  }
  if (hunger >= 30) {
    return { damageMultiplier: 1, loyaltyDeltaPerMinute: 0, wanders: false, label: 'peckish' };
  }
  return { damageMultiplier: 1.1, loyaltyDeltaPerMinute: 1, wanders: false, label: 'fed' };
}

/** Hunger removed by one feeding: a kill 60, an absorbed item 35, raw mana 20. */
export function feedValue(source: 'kill' | 'absorb' | 'mana'): number {
  return source === 'kill' ? 60 : source === 'absorb' ? 35 : 20;
}

/* ------------------------------------------------------------------ */
/* Nests and memorials                                                 */
/* ------------------------------------------------------------------ */

const NEST_BONUSES: Record<
  string,
  { healPerTick: number; loyaltyPerMinute: number; label: string }
> = {
  spawner_den: {
    healPerTick: 1.2,
    loyaltyPerMinute: 3,
    label: 'warm nest, old blood, familiar smells',
  },
  fungal_cavern: {
    healPerTick: 0.8,
    loyaltyPerMinute: 2,
    label: 'soft spores. It dreams in green.',
  },
  mossy_ruins: {
    healPerTick: 0.5,
    loyaltyPerMinute: 1,
    label: 'moss for a mattress, damp for a blanket',
  },
  core_chamber: {
    healPerTick: 0.6,
    loyaltyPerMinute: 2,
    label: 'sleeping in the glow of the Core, twitching',
  },
  prison: { healPerTick: 0.2, loyaltyPerMinute: -1, label: 'the bars rattle when it dreams' },
  library: {
    healPerTick: 0.3,
    loyaltyPerMinute: 0.5,
    label: 'quiet, dusty, and nobody eats the books. Mostly.',
  },
};

/**
 * Resting bonus for a room kind. Spawner dens are best; fungal caverns
 * and the core chamber are good; unknown rooms give nothing. Crowding
 * dilutes healing: healPerTick is divided by sqrt(monsterCount).
 */
export function nestBonus(
  roomKind: string,
  monsterCount: number,
): { healPerTick: number; loyaltyPerMinute: number; label: string } {
  const base = NEST_BONUSES[roomKind];
  if (!base)
    return { healPerTick: 0, loyaltyPerMinute: 0, label: 'bare stone. It sleeps standing, badly.' };
  const crowd = Math.sqrt(Math.max(1, monsterCount));
  return {
    healPerTick: base.healPerTick / crowd,
    loyaltyPerMinute: base.loyaltyPerMinute,
    label: base.label,
  };
}

/** One-line epitaph for a fallen monster, scaled by level and deeds. */
export function memorialLine(name: string, species: string, level: number, deeds: number): string {
  const kind = species.replace(/_/g, ' ');
  if (level >= 6 || deeds >= 10) {
    return `${name}, ${kind} of legend (level ${level}, ${deeds} deeds). The name is cut into the wall where the party must pass. The dungeon hums lower without it.`;
  }
  if (level >= 3 || deeds >= 3) {
    return `${name} the ${kind} (level ${level}, ${deeds} deeds) is dead. Something small and warm is left at its nest. Nobody admits to leaving it.`;
  }
  if (deeds >= 1) {
    return `${name} the ${kind} died with ${deeds} deed${deeds === 1 ? '' : 's'} to its name. More than most get. The nest is already taken.`;
  }
  return `${name} the ${kind} is gone before its story started. The dungeon keeps the name anyway. It keeps all of them.`;
}
