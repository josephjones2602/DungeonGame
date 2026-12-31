/**
 * Player-as-adventurer logic (pure logic, no engine state).
 *
 * The flip side of the dungeon: instead of being the Core, the player
 * rolls a mortal adventurer — a random name, class and look seed from
 * some village — and raids their own dungeon on foot. Death is cheap
 * and expected: respawnAdventurer rolls a brand-new identity, while
 * AdventurerMeta (deaths, raids, victories, kills, best depth) is kept
 * separately by the caller and folded forward with the record*
 * helpers, so a fresh body never inherits the last one's level, gear
 * or gold. Input is an intent struct the scene fills from keyboard /
 * controller / VR thumbstick; movement, attacks and abilities resolve
 * here into plain JSON-safe descriptors the engine/scene can apply.
 * Nothing here mutates its inputs or uses Math.random — every random
 * draw comes from the caller's rng (see mulberry32 in src/util.ts).
 */

import { clamp, pickRandom as pick } from '../util';

/* ------------------------------------------------------------------ */
/* Classes                                                             */
/* ------------------------------------------------------------------ */

export type AdventurerClassId = 'fighter' | 'rogue' | 'healer' | 'mage' | 'tank';

export const ADVENTURER_CLASS_IDS: AdventurerClassId[] = [
  'fighter',
  'rogue',
  'healer',
  'mage',
  'tank',
];

export interface AdventurerAbilityDef {
  /** Stable id, e.g. 'cleave'. Matches AdventurerAbilityEffect.kind. */
  id: string;
  label: string;
  /** Seconds between uses. */
  cooldown: number;
  description: string;
}

export interface AdventurerClassDef {
  id: AdventurerClassId;
  label: string;
  /** Base max HP at level 1, gear tier 0. */
  hp: number;
  /** Base damage per landed basic attack, before armor. */
  damage: number;
  /** Ground speed, world units per second. */
  speed: number;
  /** Flat damage shaved off each hit taken. */
  armor: number;
  /** Basic-attack reach in world units (melee ~2, casters ranged). */
  range: number;
  /** Seconds between basic attacks. */
  attackCooldown: number;
  ability: AdventurerAbilityDef;
  blurb: string;
  /** Hex color for UI / tunic / nameplate. */
  color: string;
}

/**
 * Class catalog. Tank is the wall (most HP/armor, slowest, weakest
 * hit), mage the glass cannon (least HP, no armor, hardest hit,
 * ranged), rogue the fastest feet, healer middling everything with
 * the party-saving button, fighter the honest baseline.
 */
export const CLASSES: Record<AdventurerClassId, AdventurerClassDef> = {
  fighter: {
    id: 'fighter',
    label: 'Fighter',
    hp: 64,
    damage: 11,
    speed: 3.4,
    armor: 2,
    range: 2.2,
    attackCooldown: 0.7,
    ability: {
      id: 'cleave',
      label: 'Cleave',
      cooldown: 6,
      description: 'A wide swing that hits everything in front of you.',
    },
    blurb: 'A sword, a shield, and a village that will miss them. Probably.',
    color: '#c8553d',
  },
  rogue: {
    id: 'rogue',
    label: 'Rogue',
    hp: 46,
    damage: 9,
    speed: 4.2,
    armor: 1,
    range: 2,
    attackCooldown: 0.5,
    ability: {
      id: 'disarm',
      label: 'Disarm Trap',
      cooldown: 4,
      description: 'Fingers first: neutralise a nearby trap before it speaks.',
    },
    blurb: 'Came for the gold, stayed because the traps were interesting.',
    color: '#5b8e7d',
  },
  healer: {
    id: 'healer',
    label: 'Healer',
    hp: 52,
    damage: 7,
    speed: 3.5,
    armor: 1,
    range: 7,
    attackCooldown: 0.9,
    ability: {
      id: 'heal',
      label: 'Mending Light',
      cooldown: 8,
      description: 'Restore health to yourself and nearby allies.',
    },
    blurb: 'The village sent its kindest person into the hole. Rude, really.',
    color: '#e9c46a',
  },
  mage: {
    id: 'mage',
    label: 'Mage',
    hp: 40,
    damage: 14,
    speed: 3.3,
    armor: 0,
    range: 9,
    attackCooldown: 1.1,
    ability: {
      id: 'fireball',
      label: 'Fireball',
      cooldown: 7,
      description: 'Hurl fire that bursts on impact — and may set terrain alight.',
    },
    blurb: 'Read one (1) grimoire. Confidence is not the same as competence.',
    color: '#7b5ea7',
  },
  tank: {
    id: 'tank',
    label: 'Tank',
    hp: 92,
    damage: 8,
    speed: 2.9,
    armor: 4,
    range: 2.2,
    attackCooldown: 0.9,
    ability: {
      id: 'taunt_shield',
      label: 'Taunt & Shield',
      cooldown: 10,
      description: 'Demand every nearby monster look at you, behind a raised shield.',
    },
    blurb: 'Built like a door. Intends to be the door things break on.',
    color: '#4a6fa5',
  },
};

for (const def of Object.values(CLASSES)) {
  Object.freeze(def.ability);
  Object.freeze(def);
}
Object.freeze(CLASSES);

/** Derived combat stats at a level / gear tier (level 1, gear 0 = base). */
export interface AdventurerStats {
  maxHp: number;
  damage: number;
  speed: number;
  armor: number;
  range: number;
  attackCooldown: number;
}

/**
 * Stats for a class at a level and gear tier. Each level past 1 adds
 * ~12% HP and ~10% damage; each gear tier adds flat HP/damage and a
 * point of armor every other tier. Speed, range and swing rate are
 * class identity and never scale.
 */
export function statsForClass(
  classId: AdventurerClassId,
  level: number,
  gearTier: number,
): AdventurerStats {
  const def = CLASSES[classId];
  const lvl = Math.max(1, Math.floor(level));
  const gear = Math.max(0, Math.floor(gearTier));
  return {
    maxHp: Math.round(def.hp * (1 + 0.12 * (lvl - 1)) + gear * 6),
    damage: Math.round((def.damage * (1 + 0.1 * (lvl - 1)) + gear * 2) * 10) / 10,
    speed: def.speed,
    armor: def.armor + Math.floor(gear / 2),
    range: def.range,
    attackCooldown: def.attackCooldown,
  };
}

/* ------------------------------------------------------------------ */
/* The adventurer and their meta                                       */
/* ------------------------------------------------------------------ */

export interface PlayerAdventurer {
  id: string;
  name: string;
  classId: AdventurerClassId;
  hp: number;
  maxHp: number;
  level: number;
  gearTier: number;
  x: number;
  z: number;
  /** 0 = entrance floor; deeper floors count up. */
  floor: number;
  roomId: string | null;
  alive: boolean;
  kills: number;
  gold: number;
  /** Deterministic seed for face/hair/tunic variation in the scene. */
  lookSeed: number;
  /** Village they walked in from, if the caller named one. */
  villageName: string | null;
}

/** Stats for a rolled adventurer (their level/gear applied to class). */
export function adventurerStats(adv: PlayerAdventurer): AdventurerStats {
  return statsForClass(adv.classId, adv.level, adv.gearTier);
}

const FIRST_NAMES = [
  'Bram',
  'Wren',
  'Tilda',
  'Osric',
  'Mabel',
  'Fenwick',
  'Odette',
  'Caspar',
  'Linnea',
  'Hob',
  'Sister Vale',
  'Dunstan',
  'Petra',
  'Alder',
  'Moss',
  'Ivo',
  'Greta',
  'Silas',
  'Noor',
  'Tam',
  'Elowen',
  'Rurik',
  'Fern',
  'Balthazar',
];

const LAST_NAMES = [
  'Thistledown',
  'of the Mill',
  'Underbough',
  'Pond',
  'the Unpaid',
  'Barleycorn',
  'Fenner',
  'Stonebridge',
  'Holloway',
  'Mudlark',
  'the Younger',
  'Copperfield',
  'Ashgrove',
  'Tallow',
  'Rook',
  'the Curious',
  'Woolsey',
  'Gravelpit',
  'Nightingale',
  'the Second',
  'Bramble',
  'Oatcake',
  'Vane',
  'the Optimistic',
];

/**
 * Roll a fresh level-1 adventurer: random class, name and look seed,
 * full HP, no gear, a few coins, standing at the origin of floor 0
 * (the scene places them at the entrance). Deterministic in rng —
 * the same seeded rng always rolls the same person.
 */
export function rollAdventurer(rng: () => number, villageName?: string): PlayerAdventurer {
  const classId = pick(rng, ADVENTURER_CLASS_IDS);
  const name = `${pick(rng, FIRST_NAMES)} ${pick(rng, LAST_NAMES)}`;
  const lookSeed = Math.floor(rng() * 1_000_000);
  const gold = 5 + Math.floor(rng() * 16);
  const stats = statsForClass(classId, 1, 0);
  return {
    id: `adv-${lookSeed.toString(36)}-${classId}`,
    name,
    classId,
    hp: stats.maxHp,
    maxHp: stats.maxHp,
    level: 1,
    gearTier: 0,
    x: 0,
    z: 0,
    floor: 0,
    roomId: null,
    alive: true,
    kills: 0,
    gold,
    lookSeed,
    villageName: villageName?.trim() ? villageName.trim() : null,
  };
}

/**
 * A new body after death (or retirement): re-roll until the identity
 * actually differs from prev — different id and not the same
 * name+class pairing. A degenerate rng that keeps rolling the same
 * person is overridden deterministically ('the Second', lookSeed+1),
 * so the caller can always tell the new adventurer from the corpse.
 * Nothing carries over: level, gear, gold and kills reset; long-term
 * record lives in AdventurerMeta, kept separately by the caller.
 */
export function respawnAdventurer(
  prev: PlayerAdventurer,
  rng: () => number,
  villageName?: string,
): PlayerAdventurer {
  const village = villageName ?? prev.villageName ?? undefined;
  for (let attempt = 0; attempt < 16; attempt++) {
    const next = rollAdventurer(rng, village);
    if (next.id !== prev.id && !(next.name === prev.name && next.classId === prev.classId)) {
      return next;
    }
  }
  const fallback = rollAdventurer(rng, village);
  return {
    ...fallback,
    id: `${prev.id}-2`,
    name: fallback.name.endsWith('the Second')
      ? `${fallback.name} II`
      : `${fallback.name} the Second`,
    lookSeed: fallback.lookSeed + 1,
  };
}

/**
 * The record that outlives any one adventurer. Kept separately from
 * PlayerAdventurer so respawning is a clean slate; fold each finished
 * life in exactly once with the record* helpers (pure, new object).
 */
export interface AdventurerMeta {
  deaths: number;
  raids: number;
  victories: number;
  totalKills: number;
  /** Deepest floor reached (0 = never past the entrance floor). */
  bestDepth: number;
}

export function emptyAdventurerMeta(): AdventurerMeta {
  return { deaths: 0, raids: 0, victories: 0, totalKills: 0, bestDepth: 0 };
}

/** Count a raid beginning (call once per adventurer who goes in). */
export function recordRaidStart(meta: AdventurerMeta): AdventurerMeta {
  return { ...meta, raids: meta.raids + 1 };
}

/** Fold a death in: +1 death, their kills and depth join the record. */
export function recordAdventurerDeath(meta: AdventurerMeta, adv: PlayerAdventurer): AdventurerMeta {
  return {
    ...meta,
    deaths: meta.deaths + 1,
    totalKills: meta.totalKills + Math.max(0, adv.kills),
    bestDepth: Math.max(meta.bestDepth, adv.floor),
  };
}

/** Fold a victory (Core reached / boss felled / escaped rich) in. */
export function recordAdventurerVictory(
  meta: AdventurerMeta,
  adv: PlayerAdventurer,
): AdventurerMeta {
  return {
    ...meta,
    victories: meta.victories + 1,
    totalKills: meta.totalKills + Math.max(0, adv.kills),
    bestDepth: Math.max(meta.bestDepth, adv.floor),
  };
}

/* ------------------------------------------------------------------ */
/* Input and movement                                                  */
/* ------------------------------------------------------------------ */

/**
 * One frame/tick of player intent. moveX/moveZ are analog axes in
 * world space (scene rotates camera-relative input before filling
 * these in); attack/ability/interact are edge-triggered presses.
 */
export interface AdventurerInput {
  moveX: number;
  moveZ: number;
  attack: boolean;
  ability: boolean;
  interact: boolean;
  jump?: boolean;
  /**
   * Arc-teleport landing in GRID coordinates (cell units, x/z of the
   * room graph), edge-triggered: present only on the frame the
   * player releases the stick. The engine validates range, floor,
   * room adjacency, and boss lock-in; the scene never moves a body
   * directly.
   */
  teleport?: { x: number; z: number; floor: number };
}

/** Farthest arc blink for a body, grid units (3 cells = 18 m). */
export const BODY_TELEPORT_MAX_GRID = 3;
/** Seconds between body blinks (anti-spam; aiming takes longer). */
export const BODY_TELEPORT_COOLDOWN_SECONDS = 0.45;

export const NEUTRAL_ADVENTURER_INPUT: AdventurerInput = Object.freeze({
  moveX: 0,
  moveZ: 0,
  attack: false,
  ability: false,
  interact: false,
  jump: false,
});

/** Analog stick magnitude below this is treated as at rest. */
export const ADVENTURER_INPUT_DEADZONE = 0.08;

export interface AdventurerPosition {
  x: number;
  z: number;
  /** Heading in radians (atan2(x, z) convention), if known. */
  facing?: number | null;
}

export interface MovementStep {
  x: number;
  z: number;
  /** Velocity applied this step, units/second. */
  vx: number;
  vz: number;
  moving: boolean;
  /** New heading while moving; the previous facing (or null) at rest. */
  facing: number | null;
}

/**
 * Pure movement math: clamp the stick to magnitude 1 (diagonals are
 * not faster, gentle tilts walk slowly), apply the deadzone, and
 * integrate pos += axis * speed * dt. Negative dt/speed are treated
 * as zero. Collision, room bounds and floor changes are the
 * engine/scene's job — this only says where the feet want to go.
 */
export function stepAdventurerMovement(
  pos: AdventurerPosition,
  input: AdventurerInput,
  dt: number,
  speed: number,
): MovementStep {
  const magnitude = Math.hypot(input.moveX, input.moveZ);
  const scale = magnitude > 1 ? 1 / magnitude : 1;
  const axisX = input.moveX * scale;
  const axisZ = input.moveZ * scale;
  const moving = Math.hypot(axisX, axisZ) >= ADVENTURER_INPUT_DEADZONE;
  const step = Math.max(0, dt) * Math.max(0, speed);
  const vx = moving ? axisX * Math.max(0, speed) : 0;
  const vz = moving ? axisZ * Math.max(0, speed) : 0;
  return {
    x: pos.x + (moving ? axisX * step : 0),
    z: pos.z + (moving ? axisZ * step : 0),
    vx,
    vz,
    moving,
    facing: moving ? Math.atan2(axisX, axisZ) : (pos.facing ?? null),
  };
}

/* ------------------------------------------------------------------ */
/* Attacks                                                             */
/* ------------------------------------------------------------------ */

export interface AttackTarget {
  hp: number;
  armor?: number;
}

export interface AdventurerAttackResult {
  hit: boolean;
  crit: boolean;
  /** Damage after armor (0 on a miss); a landed hit always deals >= 1. */
  damage: number;
  /** Damage before armor, for floating numbers / logs. */
  rawDamage: number;
  /** Target HP after the hit, floored at 0. */
  targetHp: number;
  killed: boolean;
  message: string;
}

const BASE_HIT_CHANCE = 0.85;

/**
 * Resolve one basic attack against a target's hp/armor. Rogues hit
 * more often and crit harder (0.92 / 20% x2); everyone else 0.85 /
 * 10% x1.5. Damage varies 0.85-1.15x around the attacker's stat,
 * armor shaves flat points, a landed hit never deals less than 1.
 * All three rng draws happen every call, hit or miss, so a seeded
 * stream stays in step. A dead attacker (or dead target) whiffs.
 */
export function resolveAdventurerAttack(
  attacker: Pick<PlayerAdventurer, 'classId' | 'level' | 'gearTier' | 'alive' | 'name'>,
  target: AttackTarget,
  rng: () => number,
): AdventurerAttackResult {
  const hitRoll = rng();
  const critRoll = rng();
  const varianceRoll = rng();
  const targetHp = Math.max(0, target.hp);
  const miss = (message: string): AdventurerAttackResult => ({
    hit: false,
    crit: false,
    damage: 0,
    rawDamage: 0,
    targetHp,
    killed: false,
    message,
  });
  if (!attacker.alive) return miss(`${attacker.name} is in no state to swing.`);
  if (targetHp <= 0) return miss('Already down. The dungeon disapproves of excess.');
  const rogue = attacker.classId === 'rogue';
  if (hitRoll >= (rogue ? 0.92 : BASE_HIT_CHANCE)) {
    return miss(`${attacker.name} swings at where it was, not where it is.`);
  }
  const crit = critRoll < (rogue ? 0.2 : 0.1);
  const base = statsForClass(attacker.classId, attacker.level, attacker.gearTier).damage;
  const rawDamage =
    Math.round(base * (0.85 + varianceRoll * 0.3) * (crit ? (rogue ? 2 : 1.5) : 1) * 10) / 10;
  const damage = Math.max(1, Math.round(rawDamage - Math.max(0, target.armor ?? 0)));
  const nextHp = Math.max(0, targetHp - damage);
  return {
    hit: true,
    crit,
    damage,
    rawDamage,
    targetHp: nextHp,
    killed: nextHp <= 0,
    message: crit
      ? `${attacker.name} lands a telling blow for ${damage}!`
      : `${attacker.name} hits for ${damage}.`,
  };
}

/* ------------------------------------------------------------------ */
/* Abilities                                                           */
/* ------------------------------------------------------------------ */

export type AdventurerAbilityKind = 'cleave' | 'disarm' | 'heal' | 'fireball' | 'taunt_shield';

/**
 * What an ability does, as a descriptor the engine/scene applies:
 * every numeric field is always present (0 = not applicable), so
 * consumers never branch on undefined. terrainHint 'ignite' tells
 * the scene a fireball may set flammable terrain alight.
 */
export interface AdventurerAbilityEffect {
  kind: AdventurerAbilityKind;
  classId: AdventurerClassId;
  label: string;
  cooldown: number;
  target: 'enemies' | 'allies' | 'trap' | 'self_and_enemies' | 'area';
  damage: number;
  heal: number;
  /** Temporary HP / damage absorbed (tank). */
  shield: number;
  /** Effect radius in world units around the adventurer/impact. */
  radius: number;
  /** Seconds the effect lingers (taunt/shield); 0 = instant. */
  duration: number;
  /** Cap on affected targets; 0 = everyone in radius. */
  maxTargets: number;
  /** 0..1 success chance where relevant (disarm, ignite); 1 = sure. */
  chance: number;
  terrainHint: 'ignite' | null;
  message: string;
}

/**
 * Ability descriptor for a class at a level/gear tier. Amounts scale
 * with the class damage stat (heal/shield off HP-ish bases), so a
 * levelled adventurer's button stays worth pressing.
 */
export function abilityEffectFor(
  classId: AdventurerClassId,
  level = 1,
  gearTier = 0,
): AdventurerAbilityEffect {
  const def = CLASSES[classId];
  const stats = statsForClass(classId, level, gearTier);
  const base = {
    classId,
    label: def.ability.label,
    cooldown: def.ability.cooldown,
    damage: 0,
    heal: 0,
    shield: 0,
    radius: 0,
    duration: 0,
    maxTargets: 0,
    chance: 1,
    terrainHint: null,
  } satisfies Partial<AdventurerAbilityEffect>;
  switch (classId) {
    case 'fighter':
      return {
        ...base,
        kind: 'cleave',
        target: 'enemies',
        damage: Math.round(stats.damage * 0.9),
        radius: 2.4,
        maxTargets: 3,
        message: 'A wide, honest swing through everything in reach.',
      };
    case 'rogue':
      return {
        ...base,
        kind: 'disarm',
        target: 'trap',
        radius: 2.5,
        maxTargets: 1,
        chance: clamp(0.8 + 0.02 * (Math.max(1, level) - 1), 0, 0.95),
        message: 'Careful fingers find the wire, the pin, the lie.',
      };
    case 'healer':
      return {
        ...base,
        kind: 'heal',
        target: 'allies',
        heal: Math.round(16 + stats.damage + Math.max(0, gearTier) * 2),
        radius: 4.5,
        message: 'Warm light, briefly louder than the dark.',
      };
    case 'mage':
      return {
        ...base,
        kind: 'fireball',
        target: 'area',
        damage: Math.round(stats.damage * 1.6),
        radius: 3,
        chance: 0.7,
        terrainHint: 'ignite',
        message: 'Fire, delivered all at once. Terrain may catch.',
      };
    case 'tank':
      return {
        ...base,
        kind: 'taunt_shield',
        target: 'self_and_enemies',
        shield: Math.round(stats.maxHp * 0.3),
        radius: 5.5,
        duration: 6,
        message: '"Me. Look at me." The shield agrees.',
      };
  }
}

/** Ability descriptor for a specific adventurer (level/gear applied). */
export function resolveAdventurerAbility(adv: PlayerAdventurer): AdventurerAbilityEffect {
  return abilityEffectFor(adv.classId, adv.level, adv.gearTier);
}
