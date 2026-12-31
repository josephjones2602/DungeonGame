/**
 * Nemesis adventurer (pure logic, no engine state).
 *
 * One survivor who keeps coming back: they remember what hurt them
 * (grudges), level and gear up every time they escape, bring
 * countermeasures against their top grudges, and talk about it. The
 * lifecycle is a small state machine — active until a raid ends in
 * death, conversion, or championship, after which the nemesis is done
 * raiding (shouldRaid is false forever). Every function is pure:
 * inputs are never mutated, randomness is injected (createNemesis
 * takes an rng; dialogue derives deterministically from dialogueSeed),
 * and the state is plain JSON data.
 */
import { clamp, hashString, mulberry32 } from '../util';
import type { PartyRole } from './partyRoles';

/** Tactical class, aligned with partyRoles' PartyRole. */
export type NemesisClassId = PartyRole;

export type NemesisStatus = 'active' | 'dead' | 'converted' | 'champion';

export type NemesisRaidOutcome = 'escaped' | 'wounded' | 'killed' | 'converted' | 'champion';

export type NemesisSituation =
  'arrival' | 'taunt' | 'wounded' | 'fleeing' | 'victory' | 'converted' | 'spared';

export interface NemesisGrudge {
  /**
   * What hurt them: 'trap', a monster species ('spider'), an element
   * ('fire'), 'boss', or any cause string the engine reports.
   */
  cause: string;
  count: number;
}

export interface NemesisState {
  name: string;
  title: string;
  classId: NemesisClassId;
  level: number;
  /** 0 = scavenged kit .. 5 = guild-issue best. */
  gearTier: number;
  grudges: NemesisGrudge[];
  raids: number;
  escapes: number;
  status: NemesisStatus;
  /** Sim time last seen in the dungeon (0 = never / not yet). */
  lastSeenAt: number;
  /** Sim time they may raid again; null = never (terminal status). */
  nextRaidAfter: number | null;
  /** Seeds dialogue line selection so a nemesis sounds like themselves. */
  dialogueSeed: number;
  /** Times the dungeon spared them while fleeing (mercy softens them). */
  mercySpares?: number;
}

export interface NemesisPower {
  hp: number;
  damage: number;
  armor: number;
  /** 0..1 chance to spot a placed trap (rogues are better). */
  trapDetectChance: number;
  /** Single comparable rating; grows with level, gear, and grudges. */
  threat: number;
}

const NAMES = [
  'Mira',
  'Tobin',
  'Sable',
  'Garrick',
  'Wren',
  'Osric',
  'Petra',
  'Hollis',
  'Juno',
  'Bram',
  'Tamsin',
  'Corvin',
] as const;

const TITLES = [
  'the Twice-Bitten',
  'the Unfinished',
  'the Ledger-Keeper',
  'the Returning',
  'the Scar-Collector',
  'the Patient',
  'the Door-Knocker',
  'the Last Lantern',
] as const;

const CLASSES: readonly NemesisClassId[] = ['fighter', 'rogue', 'tank', 'mage', 'healer', 'leader'];

/** Sim seconds before a nemesis raids again, by outcome. */
const RAID_COOLDOWN: Record<NemesisRaidOutcome, number> = {
  escaped: 600,
  wounded: 1200,
  killed: 0,
  converted: 0,
  champion: 0,
};

function clone(state: NemesisState): NemesisState {
  return { ...state, grudges: state.grudges.map((g) => ({ ...g })) };
}

/**
 * Mint a nemesis. With `survivorName`, this is the adventurer who just
 * walked out alive: raids/escapes start at 1 and they are eligible to
 * return immediately (nextRaidAfter 0 — the caller gates on dungeon
 * level via shouldRaid). Without it, a fresh level-1 nemesis with no
 * history. Deterministic for a given rng sequence.
 */
export function createNemesis(rng: () => number, survivorName?: string): NemesisState {
  const pick = <T>(items: readonly T[]): T => items[Math.floor(rng() * items.length)];
  const survivor = survivorName?.trim().slice(0, 80);
  return {
    name: survivor || pick(NAMES),
    title: pick(TITLES),
    classId: pick(CLASSES),
    level: 1,
    gearTier: 0,
    grudges: [],
    raids: survivor ? 1 : 0,
    escapes: survivor ? 1 : 0,
    status: 'active',
    lastSeenAt: 0,
    nextRaidAfter: 0,
    dialogueSeed: Math.floor(rng() * 2147483647),
  };
}

/**
 * Remember a hurt. Causes are normalized (trimmed, lowercased, spaces
 * to underscores) so 'Spore Priest' and 'spore_priest' are one grudge.
 * Pure: returns a new state; blank causes are ignored.
 */
export function recordGrudge(state: NemesisState, cause: string): NemesisState {
  const normalized = cause.trim().toLowerCase().replace(/\s+/g, '_').slice(0, 64);
  const next = clone(state);
  if (!normalized) return next;
  const existing = next.grudges.find((g) => g.cause === normalized);
  if (existing) existing.count += 1;
  else next.grudges.push({ cause: normalized, count: 1 });
  return next;
}

/** The grudge they mention most; ties break toward the earliest recorded. */
export function topGrudge(state: NemesisState): NemesisGrudge | null {
  let top: NemesisGrudge | null = null;
  for (const grudge of state.grudges) {
    if (!top || grudge.count > top.count) top = grudge;
  }
  return top;
}

/**
 * Combat scaling. Level and gear are the spine; grudges add a capped
 * bonus (they study what hurt them) and escapes add a little scar
 * tissue. Threat is the comparable headline number.
 */
export function nemesisPower(state: NemesisState): NemesisPower {
  const level = Math.max(1, Math.floor(state.level));
  const gear = clamp(Math.floor(state.gearTier), 0, 5);
  const grudgeTotal = state.grudges.reduce((sum, g) => sum + Math.max(0, g.count), 0);
  const grudgeBonus = Math.min(10, grudgeTotal);
  const classHp = state.classId === 'tank' ? 14 : state.classId === 'mage' ? -6 : 0;
  const classDamage = state.classId === 'mage' ? 3 : state.classId === 'healer' ? -2 : 0;
  const hp = Math.max(10, 30 + level * 12 + gear * 8 + state.escapes * 3 + classHp);
  const damage = Math.max(1, 4 + level * 1.5 + gear * 1.2 + grudgeBonus * 0.2 + classDamage);
  const armor = (state.classId === 'tank' ? 3 : state.classId === 'mage' ? 0 : 1) + gear;
  const trapDetectChance = clamp(
    (state.classId === 'rogue' ? 0.55 : 0.15) + level * 0.02 + grudgeBonus * 0.01,
    0,
    0.9,
  );
  const threat = Math.round((hp / 10 + damage * 2 + armor * 1.5 + grudgeBonus) * 10) / 10;
  return { hp, damage, armor, trapDetectChance, threat };
}

/**
 * Fold a finished raid into the nemesis. Pure; terminal nemeses
 * (dead/converted/champion) are returned unchanged.
 *
 * - escaped:   escapes+1, level+1, gear up (cap 5), back in ~10 min.
 * - wounded:   escapes+1 but no level/gear gain, back in ~20 min.
 * - killed:    status dead, never raids again.
 * - converted: status converted (they serve the dungeon now).
 * - champion:  they beat the core — level+2, gear up, done raiding.
 */
export function onNemesisRaidOutcome(
  state: NemesisState,
  outcome: NemesisRaidOutcome,
  time: number,
): NemesisState {
  const next = clone(state);
  if (next.status !== 'active') return next;
  next.raids += 1;
  next.lastSeenAt = time;
  switch (outcome) {
    case 'escaped':
      next.escapes += 1;
      next.level += 1;
      next.gearTier = Math.min(5, next.gearTier + 1);
      next.nextRaidAfter = time + RAID_COOLDOWN.escaped;
      break;
    case 'wounded':
      next.escapes += 1;
      next.nextRaidAfter = time + RAID_COOLDOWN.wounded;
      break;
    case 'killed':
      next.status = 'dead';
      next.nextRaidAfter = null;
      break;
    case 'converted':
      next.status = 'converted';
      next.nextRaidAfter = null;
      break;
    case 'champion':
      next.status = 'champion';
      next.level += 2;
      next.gearTier = Math.min(5, next.gearTier + 1);
      next.nextRaidAfter = null;
      break;
  }
  return next;
}

/**
 * May they raid now? Only while active, only after their cooldown,
 * and only once the dungeon is worth their while: a high-level
 * nemesis waits for the dungeon to reach roughly their weight class
 * (dungeonLevel >= level - 2, capped at 5) instead of stomping a
 * bare core chamber for pocket change.
 */
export function shouldRaid(state: NemesisState, time: number, dungeonLevel: number): boolean {
  if (state.status !== 'active' || state.nextRaidAfter === null) return false;
  if (time < state.nextRaidAfter) return false;
  const minDungeonLevel = clamp(state.level - 2, 1, 5);
  return dungeonLevel >= minDungeonLevel;
}

/** 'spore_priest' -> 'spore priest'; 'trap' -> 'trap'. */
function humanize(cause: string): string {
  return cause.replace(/_/g, ' ');
}

const DIALOGUE: Record<NemesisSituation, { grudge: string[]; plain: string[] }> = {
  arrival: {
    grudge: [
      'Back again. Your {grudge} took a piece of me. I have come to collect.',
      'I brought notes. Page one is your {grudge}. Page two is names.',
      'Remember me? Your {grudge} does. It left its name in my skin.',
    ],
    plain: [
      'Back again. I told the innkeeper to keep my room. Optimism, or spite.',
      'Knock knock. Yes, me. No, the map is fine. I am the problem.',
      'I told the guild I would be back. Debts and appointments. I keep both.',
    ],
  },
  taunt: {
    grudge: [
      'That is your {grudge}? I practiced on worse. I practiced on the memory of it.',
      'Careful. Your {grudge} got lucky once. I have buried luckier things.',
      'I dream about your {grudge}. Teeth, mostly. That should worry you.',
    ],
    plain: [
      'That all? I sold my winter coat for this gear. Make it worth the cold.',
      'Careful. The one you met last time is dead. I am what climbed out.',
      'The guild has a file on you. I wrote it. The blood on page three is mine.',
    ],
  },
  wounded: {
    grudge: [
      'Your {grudge}. Again. Fine. Fine! Somebody write this down. I am busy bleeding.',
      'Okay. The {grudge} still works. Noted. In red, apparently.',
    ],
    plain: [
      'Okay. That still works. Noted. The blood is just emphasis.',
      'Had worse. Once. I do not talk about that winter.',
    ],
  },
  fleeing: {
    grudge: [
      'Your {grudge} wins. Enjoy it. Next time I bring friends and a longer memory.',
      'Leaving. Tell your {grudge} I will see it soon. Tell it I said its name.',
    ],
    plain: [
      'Leaving! Tactical retreat. The running is just... emphasis. Shut up.',
      'You win this one. I will be back with friends, or with fewer friends and better ones.',
    ],
  },
  victory: {
    grudge: [
      'Even your {grudge} could not stop me. I checked. Twice. With my hands.',
      'Every scar your {grudge} gave me. Count them. Paid.',
    ],
    plain: [
      'Told you I would be back. Told the innkeeper, too. She owes me a drink.',
      'That is for the scars. And the names. Paid in full.',
    ],
  },
  converted: {
    grudge: [
      'Fine. Your {grudge} can keep me. It has been keeping pieces of me for years.',
      'I came to kill your {grudge}. Staying to feed it. Life is a poor joke, well told.',
    ],
    plain: [
      'Fine. Keep me. The surface had a room, a debt, and opinions. You just have teeth.',
      'I came to loot this place. Staying to live in it. Tell the guild the rent is better.',
    ],
  },
  spared: {
    grudge: [
      'You are letting me go? After your {grudge}? After everything? ...Huh.',
      'Mercy. Huh. Tell your {grudge} we are even. I will tell the graves.',
    ],
    plain: [
      'You are letting me go. That is new. I remember everything. This too.',
      'Mercy. Huh. We are even. Do not make me regret owing a hole in the ground.',
    ],
  },
};

/**
 * A casual line for the moment, referencing their top grudge when they
 * have one. Deterministic per (dialogueSeed, situation, raids), so a
 * nemesis repeats themselves within a raid but evolves between raids.
 */
export function nemesisDialogue(state: NemesisState, situation: NemesisSituation): string {
  const top = topGrudge(state);
  const lines = top ? DIALOGUE[situation].grudge : DIALOGUE[situation].plain;
  const rng = mulberry32(
    (state.dialogueSeed ^ hashString(`${situation}:${state.raids}:${state.status}`)) >>> 0,
  );
  const line = lines[Math.floor(rng() * lines.length)];
  return top ? line.replace('{grudge}', humanize(top.cause)) : line;
}

/** Gear they bring against a grudge cause, by keyword. */
const COUNTERMEASURES: { match: RegExp; gear: string[] }[] = [
  { match: /trap|spike|pit|blade/, gear: ['trap kit', 'iron-shod boots'] },
  { match: /spider|poison|venom|acid/, gear: ['antidote vials'] },
  { match: /slime|spore|fungal|fungus/, gear: ['fire oil', 'spore mask'] },
  { match: /skeleton|wraith|undead|ghost|bone/, gear: ['holy water'] },
  { match: /fire|ember|flame/, gear: ['fire-resistant cloak'] },
  { match: /frost|ice|cold/, gear: ['insulated gambeson'] },
  { match: /mimic/, gear: ['ten-foot pole'] },
  { match: /goblin/, gear: ['goblin-bane caltrops'] },
  { match: /gargoyle|stone/, gear: ['adamantine picks'] },
  { match: /boss/, gear: ['boss-bane oil'] },
  { match: /greed|gold|treasure/, gear: ['lead-lined coin purse'] },
];

/**
 * Countermeasure labels the nemesis brings next raid, strongest
 * grudges first, deduplicated, capped at 4. Unknown causes get a
 * generic ward named for the cause, so new hurt types still teach
 * them something. No grudges, no special gear.
 */
export function countermeasuresFor(state: NemesisState): string[] {
  const sorted = [...state.grudges].sort((a, b) => b.count - a.count);
  const gear: string[] = [];
  for (const grudge of sorted) {
    const entry = COUNTERMEASURES.find((c) => c.match.test(grudge.cause));
    const items = entry ? entry.gear : [`${humanize(grudge.cause)} ward`];
    for (const item of items) {
      if (!gear.includes(item) && gear.length < 4) gear.push(item);
    }
  }
  return gear;
}
