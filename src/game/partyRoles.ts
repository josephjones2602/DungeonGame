/**
 * Smarter parties + guild memory (pure logic, no engine state).
 *
 * Party composition is a deterministic function of size, threat level
 * (== dungeon level for normal parties, see threatScaling in engine.ts)
 * and the countermeasures the guild issued after reading survivor
 * reports. Guild memory records what has been killing adventurers;
 * countermeasuresFor turns that memory into gear the next party carries,
 * and countermeasureDamageMultiplier prices that gear against a damage
 * source. Nothing here mutates its inputs or uses Math.random.
 */

export type PartyRole = 'leader' | 'tank' | 'rogue' | 'healer' | 'mage' | 'fighter';

const PARTY_ROLES: PartyRole[] = ['leader', 'tank', 'rogue', 'healer', 'mage', 'fighter'];

/**
 * Map an existing character role / archetype string (characters.json roles
 * like 'Armored Knight', engine ARCHETYPES like 'Trap-Runner', or a raw
 * PartyRole) onto a tactical PartyRole. Unknown strings are fighters.
 */
export function roleForArchetype(archetypeOrRole: string): PartyRole {
  const s = archetypeOrRole.toLowerCase().trim();
  if ((PARTY_ROLES as string[]).includes(s)) return s as PartyRole;
  if (/leader|captain|bard|emissary|diplomat|inspector|rumormonger|negotiator/.test(s)) {
    return 'leader';
  }
  if (/shield|knight|paladin|guardian|armored|armoured|bulwark|inquisitor/.test(s)) {
    return 'tank';
  }
  if (/thief|rogue|scout|trap|lock|treasure hunter|cartographer|cutpurse|vault-robber/.test(s)) {
    return 'rogue';
  }
  if (/medic|healer|cleric|priest|chirurgeon|apothecary/.test(s)) return 'healer';
  if (/mage|wizard|arcane|scholar|mycologist|alchemist|cultist|spore|warlock/.test(s)) {
    return 'mage';
  }
  if (/delver/.test(s)) return 'rogue';
  return 'fighter';
}

export type CountermeasureKind =
  'trap_kit' | 'fire_oil' | 'holy_water' | 'iron_shod' | 'antidote' | 'boss_bane' | 'spore_mask';

export interface Countermeasure {
  kind: CountermeasureKind;
  label: string;
  /** Tier 1..3; higher tiers blunt matching damage further. */
  strength: number;
  /** In-world explanation, suitable for a log line or stat screen. */
  reason: string;
}

/** Role a countermeasure forces into the party (the specialist carrying it). */
const COUNTERMEASURE_ROLE: Record<CountermeasureKind, PartyRole> = {
  trap_kit: 'rogue',
  fire_oil: 'mage',
  holy_water: 'healer',
  iron_shod: 'tank',
  antidote: 'healer',
  boss_bane: 'fighter',
  spore_mask: 'healer',
};

/**
 * Deterministic party composition, leader first.
 *
 * Threat 1 parties are a leader and fighters — the surface has not yet
 * learned to send specialists. From threat 2 a tank, rogue and healer
 * join (in that priority order as slots allow); from threat 3 a mage
 * joins too. Remaining slots fill fighter/tank/fighter/mage by index.
 * A countermeasure whose specialist role is missing replaces the last
 * fighter (or, failing that, the last non-leader who is not already a
 * forced specialist), so guild gear can pull a role in below its usual
 * threat threshold. Size <= 0 yields []; size 1 is just the leader.
 */
export function composePartyRoles(
  size: number,
  threatLevel: number,
  countermeasures: Countermeasure[],
): PartyRole[] {
  const n = Math.floor(size);
  if (n <= 0) return [];
  const threat = Math.max(1, Math.floor(threatLevel));
  const roles: PartyRole[] = ['leader'];
  const specialists: PartyRole[] = [];
  if (threat >= 2) specialists.push('tank', 'rogue', 'healer');
  if (threat >= 3) specialists.push('mage');
  for (const role of specialists) {
    if (roles.length >= n) break;
    roles.push(role);
  }
  const fill: PartyRole[] = ['fighter', 'tank', 'fighter', 'mage', 'fighter', 'healer'];
  let fillIndex = 0;
  while (roles.length < n) {
    // Below threat 2 nobody but fighters follows the leader.
    roles.push(threat >= 2 ? fill[fillIndex % fill.length] : 'fighter');
    fillIndex += 1;
  }
  const forced = new Set<PartyRole>();
  for (const cm of countermeasures) {
    const role = COUNTERMEASURE_ROLE[cm.kind];
    if (roles.includes(role) || roles.length < 2) continue;
    let slot = roles.lastIndexOf('fighter');
    if (slot < 1) {
      slot = roles.length - 1;
      while (slot > 1 && forced.has(roles[slot])) slot -= 1;
    }
    roles[slot] = role;
    forced.add(role);
  }
  return roles;
}

export interface RoleAbilities {
  /** Flat damage shaved off each hit taken. */
  armor: number;
  /** Grid units; monsters prefer targets inside a tank's taunt radius. */
  tauntRadius: number;
  /** 0..1 chance to spot a placed trap before it triggers. */
  trapDetectChance: number;
  /** 0..1 chance to disarm a spotted trap instead of triggering it. */
  trapDisarmChance: number;
  /** HP restored to the most wounded ally per sim tick (1s). */
  healPerTick: number;
  /** Damage per ranged attack from an adjacent room (0 = melee only). */
  rangedDamage: number;
  /** 0..1 fraction of fungal/spore damage shrugged off. */
  antiFungal: number;
  /** 0..1 fraction of undead damage shrugged off. */
  antiUndead: number;
  /** 0..1 morale/fear resistance radiated to the party. */
  moraleAura: number;
}

const BASE_ABILITIES: Record<PartyRole, RoleAbilities> = {
  leader: {
    armor: 1,
    tauntRadius: 0,
    trapDetectChance: 0.15,
    trapDisarmChance: 0.05,
    healPerTick: 0,
    rangedDamage: 2,
    antiFungal: 0.1,
    antiUndead: 0.1,
    moraleAura: 0.2,
  },
  tank: {
    armor: 3,
    tauntRadius: 2.5,
    trapDetectChance: 0.1,
    trapDisarmChance: 0,
    healPerTick: 0,
    rangedDamage: 0,
    antiFungal: 0.15,
    antiUndead: 0.1,
    moraleAura: 0.05,
  },
  rogue: {
    armor: 1,
    tauntRadius: 0,
    trapDetectChance: 0.55,
    trapDisarmChance: 0.45,
    healPerTick: 0,
    rangedDamage: 3,
    antiFungal: 0.1,
    antiUndead: 0,
    moraleAura: 0,
  },
  healer: {
    armor: 1,
    tauntRadius: 0,
    trapDetectChance: 0.15,
    trapDisarmChance: 0,
    healPerTick: 0.6,
    rangedDamage: 1,
    antiFungal: 0.25,
    antiUndead: 0.35,
    moraleAura: 0.1,
  },
  mage: {
    armor: 0,
    tauntRadius: 0,
    trapDetectChance: 0.2,
    trapDisarmChance: 0.1,
    healPerTick: 0,
    rangedDamage: 5,
    antiFungal: 0.3,
    antiUndead: 0.15,
    moraleAura: 0,
  },
  fighter: {
    armor: 2,
    tauntRadius: 0.5,
    trapDetectChance: 0.1,
    trapDisarmChance: 0,
    healPerTick: 0,
    rangedDamage: 1,
    antiFungal: 0.05,
    antiUndead: 0.05,
    moraleAura: 0.02,
  },
};

/**
 * Abilities for a role at a threat level. Threat sharpens the role's
 * specialty (rogue trap chances +0.03/threat capped 0.9, healer
 * +0.15 HP/tick, mage +0.5 ranged, leader aura +0.02 capped 0.45)
 * and adds +1 armor every 3 threat levels to armored roles.
 */
export function roleAbilities(role: PartyRole, threatLevel: number): RoleAbilities {
  const base = BASE_ABILITIES[role];
  const extra = Math.max(0, Math.floor(threatLevel) - 1);
  const cap = (v: number, max: number) => Math.min(max, v);
  return {
    armor: base.armor + (base.armor > 0 ? Math.floor(extra / 3) : 0),
    tauntRadius: base.tauntRadius + (role === 'tank' ? Math.min(1, extra * 0.1) : 0),
    trapDetectChance: cap(base.trapDetectChance + extra * 0.03, 0.9),
    trapDisarmChance: cap(base.trapDisarmChance + extra * 0.03, 0.9),
    healPerTick: base.healPerTick > 0 ? base.healPerTick + extra * 0.15 : 0,
    rangedDamage: base.rangedDamage + (role === 'mage' ? extra * 0.5 : extra * 0.1),
    antiFungal: cap(base.antiFungal + extra * 0.02, 0.75),
    antiUndead: cap(base.antiUndead + extra * 0.02, 0.75),
    moraleAura: cap(base.moraleAura + (role === 'leader' ? extra * 0.02 : 0), 0.45),
  };
}

/* ------------------------------------------------------------------ */
/* Guild memory                                                        */
/* ------------------------------------------------------------------ */

/**
 * What survivor reports have taught the guild. Counts are floats so
 * decay can fade them smoothly; thresholds compare against them as-is.
 */
export interface GuildMemory {
  trapKills: Record<string, number>;
  monsterKills: Record<string, number>;
  elementKills: Record<string, number>;
  bossKills: number;
  reports: number;
  /** Sim time of the most recent report (0 = none yet). */
  lastReportAt: number;
}

export function emptyGuildMemory(): GuildMemory {
  return {
    trapKills: {},
    monsterKills: {},
    elementKills: {},
    bossKills: 0,
    reports: 0,
    lastReportAt: 0,
  };
}

function bumped(record: Record<string, number>, keys: string[] | undefined) {
  const next = { ...record };
  for (const key of keys ?? []) next[key] = (next[key] ?? 0) + 1;
  return next;
}

/**
 * Fold one survivor report into guild memory (pure; returns a new
 * object). Each listed trap kind / monster species / element is one
 * death attributed to that source; duplicates count repeatedly.
 */
export function recordPartyReport(
  mem: GuildMemory,
  report: { trapKinds?: string[]; monsterSpecies?: string[]; elements?: string[]; boss?: boolean },
  now: number,
): GuildMemory {
  return {
    trapKills: bumped(mem.trapKills, report.trapKinds),
    monsterKills: bumped(mem.monsterKills, report.monsterSpecies),
    elementKills: bumped(mem.elementKills, report.elements),
    bossKills: mem.bossKills + (report.boss ? 1 : 0),
    reports: mem.reports + 1,
    lastReportAt: now,
  };
}

/** Sum counts whose key contains any of the given fragments. */
function sumMatching(record: Record<string, number>, fragments: string[] | null): number {
  let total = 0;
  for (const [key, count] of Object.entries(record)) {
    if (!fragments || fragments.some((f) => key.toLowerCase().includes(f))) total += count;
  }
  return total;
}

/** Tier 1 at `first`, 2 at double, 3 at triple-plus; 0 below `first`. */
function tierFor(count: number, first: number): number {
  if (count < first) return 0;
  if (count >= first * 3 + 1) return 3;
  if (count >= first * 2) return 2;
  return 1;
}

/**
 * Gear the guild issues against what has actually been killing people.
 * Thresholds: any traps >= 3 -> trap kit; spike/pit/blade traps >= 3 ->
 * iron-shod boots; slime/spider/spore-priest kills >= 3 -> fire oil;
 * skeleton/wraith kills >= 3 -> holy water; spore/fungal/poison element
 * kills >= 3 (or spore priests >= 2) -> spore masks; poison/venom/acid
 * element kills >= 3 (or spiders >= 3) -> antidote; any boss kill ->
 * boss-bane. Sorted strongest first, then capped by threat:
 * 1 at threat 1, 2 at threat 2, 3 at threat 3-4, 5 at threat 5+.
 */
export function countermeasuresFor(mem: GuildMemory, threatLevel: number): Countermeasure[] {
  const threat = Math.max(1, Math.floor(threatLevel));
  const candidates: Countermeasure[] = [];
  const add = (kind: CountermeasureKind, label: string, strength: number, reason: string) => {
    if (strength > 0) candidates.push({ kind, label, strength, reason });
  };
  add(
    'trap_kit',
    'Trap Kits',
    tierFor(sumMatching(mem.trapKills, null), 3),
    'Trap kits, guild-issue. Survivors described your spike rooms in detail. Twice.',
  );
  add(
    'iron_shod',
    'Iron-Shod Boots',
    tierFor(sumMatching(mem.trapKills, ['spike', 'pit', 'blade', 'floor']), 3),
    'Iron-shod boots all round. Your floors have a reputation, and it limps.',
  );
  add(
    'fire_oil',
    'Fire Oil',
    tierFor(sumMatching(mem.monsterKills, ['slime', 'spider', 'spore_priest']), 3),
    'Fire oil clinks at their belts. Soft things burn. Crawling things burn faster.',
  );
  add(
    'holy_water',
    'Holy Water',
    tierFor(sumMatching(mem.monsterKills, ['skeleton', 'wraith']), 3),
    'Holy water, stoppered tight. The dead down here have a habit of standing back up.',
  );
  add(
    'spore_mask',
    'Spore Masks',
    Math.max(
      tierFor(sumMatching(mem.elementKills, ['spore', 'fungal', 'fungus']), 3),
      tierFor(sumMatching(mem.monsterKills, ['spore_priest']), 2),
    ),
    'Waxed spore masks. They have heard the air down here fights back.',
  );
  add(
    'antidote',
    'Antidote',
    Math.max(
      tierFor(sumMatching(mem.elementKills, ['poison', 'venom', 'acid']), 3),
      tierFor(sumMatching(mem.monsterKills, ['spider']), 3),
    ),
    'Antidote vials. Too many came back swelling, green, and asking for their mothers.',
  );
  add(
    'boss_bane',
    'Boss-Bane',
    tierFor(mem.bossKills, 1),
    'Boss-bane on every blade. They know something big lives here. They brought a will, too.',
  );
  candidates.sort((a, b) => b.strength - a.strength || a.kind.localeCompare(b.kind));
  const cap = threat >= 5 ? 5 : Math.min(threat, 3);
  return candidates.slice(0, cap);
}

/** Half-life of guild memory: reports fade over ~30 sim minutes. */
export const GUILD_MEMORY_HALF_LIFE_SECONDS = 1800;

/**
 * Fade guild memory toward zero (pure). Counts halve every
 * GUILD_MEMORY_HALF_LIFE_SECONDS; traces under 0.01 are forgotten
 * entirely, so countermeasures eventually lapse if the dungeon
 * stops killing that way. lastReportAt is preserved.
 */
export function decayGuildMemory(mem: GuildMemory, dtSeconds: number): GuildMemory {
  const factor = 0.5 ** (Math.max(0, dtSeconds) / GUILD_MEMORY_HALF_LIFE_SECONDS);
  const decayed = (record: Record<string, number>) => {
    const next: Record<string, number> = {};
    for (const [key, count] of Object.entries(record)) {
      const value = count * factor;
      if (value >= 0.01) next[key] = value;
    }
    return next;
  };
  const fade = (v: number) => (v * factor >= 0.01 ? v * factor : 0);
  return {
    trapKills: decayed(mem.trapKills),
    monsterKills: decayed(mem.monsterKills),
    elementKills: decayed(mem.elementKills),
    bossKills: fade(mem.bossKills),
    reports: fade(mem.reports),
    lastReportAt: mem.lastReportAt,
  };
}

const FLAMMABLE = ['slime', 'spider', 'spore_priest', 'spore', 'fungal', 'fungus', 'plant'];
const UNDEAD = ['skeleton', 'wraith', 'undead', 'ghost'];
const SPORY = ['spore_priest', 'spore', 'fungal', 'fungus', 'poison'];
const VENOMOUS = ['spider', 'poison', 'venom', 'acid'];

function matches(source: { monsterSpecies?: string; elements?: string[] }, fragments: string[]) {
  const haystacks = [source.monsterSpecies ?? '', ...(source.elements ?? [])].map((s) =>
    s.toLowerCase(),
  );
  return fragments.some((f) => haystacks.some((h) => h.includes(f)));
}

/**
 * Damage multiplier (0.5..1) after guild countermeasures blunt a hit.
 * Each matching countermeasure shaves ~0.12-0.15 per strength tier;
 * stacking matches floor at 0.5, so preparation halves damage at best.
 * Non-matching sources pass through at 1.
 */
export function countermeasureDamageMultiplier(
  cms: Countermeasure[],
  source: { trapKind?: string; monsterSpecies?: string; elements?: string[]; boss?: boolean },
): number {
  let reduction = 0;
  for (const cm of cms) {
    const trap = source.trapKind?.toLowerCase() ?? '';
    switch (cm.kind) {
      case 'trap_kit':
        if (trap) reduction += 0.12 * cm.strength;
        break;
      case 'iron_shod':
        if (/spike|pit|blade|floor/.test(trap)) reduction += 0.12 * cm.strength;
        break;
      case 'fire_oil':
        if (matches(source, FLAMMABLE)) reduction += 0.12 * cm.strength;
        break;
      case 'holy_water':
        if (matches(source, UNDEAD)) reduction += 0.15 * cm.strength;
        break;
      case 'spore_mask':
        if (matches(source, SPORY)) reduction += 0.13 * cm.strength;
        break;
      case 'antidote':
        if (matches(source, VENOMOUS)) reduction += 0.13 * cm.strength;
        break;
      case 'boss_bane':
        if (source.boss) reduction += 0.13 * cm.strength;
        break;
    }
  }
  return Math.min(1, Math.max(0.5, 1 - reduction));
}
