/**
 * The surface village, seasons, and day/night.
 *
 * A dungeon that lasts long enough stops being a hole in a hill and
 * starts being an address. People camp by the entrance, then someone
 * builds an inn, then the guild wants a hall with a stamp drawer, and
 * before long there is a watchtower so the village can watch the
 * thing it lives on top of. This module is the pure logic for that
 * growth, plus the clock the surface runs on: seasons, day phases,
 * and who tends to arrive when.
 *
 * Pure logic, JSON-safe state, deterministic in its seeds — the same
 * contract as events.ts and reputation.ts. The engine owns applying
 * effects (spawning tourists, posting notices); this module owns the
 * numbers and the names.
 *
 *   const v0 = initialVillage(seed, now);
 *   const v1 = updateVillage(v0, { reputation, dungeonLevel,
 *     touristsHosted, contractsCompleted, time: now });
 *   const v2 = recordVictim(v1, 'Bram', 'trap_room', now);
 *   seasonAt(now); timeOfDayAt(now);
 *   arrivalProfile(seasonAt(now), timeOfDayAt(now).phase);
 */

import { clamp, hashString, mulberry32 } from '../util';

/* ------------------------------------------------------------------ */
/* Clock: days, seasons, phases                                        */
/* ------------------------------------------------------------------ */

/** Sim seconds in one surface day (8 minutes of play). */
export const DAY_SECONDS = 480;
/** Days in one season; a full year is 28 days, a bit under 4 hours. */
export const SEASON_DAYS = 7;
/** Days in one surface year. */
export const YEAR_DAYS = SEASON_DAYS * 4;

export type Season = 'spring' | 'summer' | 'autumn' | 'winter';
export const SEASONS: Season[] = ['spring', 'summer', 'autumn', 'winter'];

export type DayPhase = 'dawn' | 'day' | 'dusk' | 'night';

function saneTime(time: number): number {
  return Number.isFinite(time) ? Math.max(0, time) : 0;
}

/** 1-based day number at sim time `time` (day 1 starts at t=0). */
export function dayNumberAt(time: number): number {
  return Math.floor(saneTime(time) / DAY_SECONDS) + 1;
}

/** Season at sim time `time`; the year starts in spring at t=0. */
export function seasonAt(time: number): Season {
  const dayIndex = Math.floor(saneTime(time) / DAY_SECONDS);
  return SEASONS[Math.floor(dayIndex / SEASON_DAYS) % SEASONS.length];
}

/**
 * Where the surface clock sits inside its day. `fraction` is the
 * position in the day, [0, 1): dawn is the first stretch (the path
 * fills with people who slept badly), day is the long bright middle,
 * dusk is the short amber slide, and night is the rest — the part
 * where the dungeon's own light is the brightest thing on the hill.
 */
export function timeOfDayAt(time: number): { phase: DayPhase; fraction: number } {
  const fraction = (saneTime(time) % DAY_SECONDS) / DAY_SECONDS;
  const phase: DayPhase =
    fraction < 0.15 ? 'dawn' : fraction < 0.55 ? 'day' : fraction < 0.7 ? 'dusk' : 'night';
  return { phase, fraction };
}

/** One-call calendar snapshot for the stat screen / whisper feed. */
export function calendarAt(time: number): {
  day: number;
  dayOfYear: number;
  season: Season;
  phase: DayPhase;
  fraction: number;
} {
  const day = dayNumberAt(time);
  const { phase, fraction } = timeOfDayAt(time);
  return { day, dayOfYear: ((day - 1) % YEAR_DAYS) + 1, season: seasonAt(time), phase, fraction };
}

/* ------------------------------------------------------------------ */
/* Arrival profile: who shows up, and how brave they are               */
/* ------------------------------------------------------------------ */

export interface ArrivalProfile {
  /** Relative weight for tourist arrivals (1 = an ordinary day). */
  touristWeight: number;
  /** Relative weight for adventuring-party arrivals. */
  partyWeight: number;
  /** Threat adjustment for arriving parties, -1 (soft) .. +3 (grim). */
  threatBias: number;
  /** Chance an arriving party is a "dark" party, 0..0.85. */
  darkPartyChance: number;
  /** Relative weight for festival-flavoured arrivals/events. */
  festivalWeight: number;
  /** Diegetic one-liner for the whisper feed. */
  note: string;
}

interface SeasonBase {
  tourist: number;
  party: number;
  threat: number;
  dark: number;
  festival: number;
  note: string;
}

const SEASON_BASE: Record<Season, SeasonBase> = {
  spring: {
    tourist: 1.2,
    party: 1,
    threat: 0,
    dark: 0.08,
    festival: 0.8,
    note: 'Spring on the hill: mud to the ankle, brochures lying through their teeth.',
  },
  summer: {
    tourist: 1.5,
    party: 1.05,
    threat: 0,
    dark: 0.05,
    festival: 1.4,
    note: 'High summer: long light, short memories. Everyone wants a story; the graveyard provides.',
  },
  autumn: {
    tourist: 0.7,
    party: 1.1,
    threat: 1,
    dark: 0.18,
    festival: 0.6,
    note: 'Autumn: harvest money in pockets, graves dug before the ground freezes. Just in case.',
  },
  winter: {
    tourist: 0.35,
    party: 0.85,
    threat: 1,
    dark: 0.25,
    festival: 0.25,
    note: 'Winter: only the desperate and the well-dressed come up. The desperate are warmer company.',
  },
};

interface PhaseMod {
  tourist: number;
  party: number;
  threat: number;
  dark: number;
  festival: number;
  note: string;
}

const PHASE_MOD: Record<DayPhase, PhaseMod> = {
  dawn: {
    tourist: 0.7,
    party: 0.9,
    threat: 0,
    dark: 0.05,
    festival: 0.5,
    note: 'Dawn arrivals slept in the inn yard. They mean business, or they owe it.',
  },
  day: {
    tourist: 1.4,
    party: 1.1,
    threat: -1,
    dark: 0,
    festival: 1.2,
    note: 'Daylight brings sightseers and queues. The innkeeper does the arithmetic out loud.',
  },
  dusk: {
    tourist: 0.6,
    party: 1,
    threat: 1,
    dark: 0.15,
    festival: 0.7,
    note: 'Dusk arrivals timed it this way. Nobody honest times it this way.',
  },
  night: {
    tourist: 0.15,
    party: 0.8,
    threat: 2,
    dark: 0.35,
    festival: 0.3,
    note: 'Night arrivals do not knock. Braver, or worse. The watchtower writes down both.',
  },
};

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

/**
 * Who tends to arrive in this season and phase. Tourists are a
 * daylight, spring-and-summer phenomenon; parties keep coming in the
 * cold and the dark, but the ones who do are harder (threatBias) and
 * more likely to be the kind the guild pretends not to know about
 * (darkPartyChance). Weights are relative multipliers for the
 * engine's arrival rolls, not probabilities.
 */
export function arrivalProfile(season: Season, phase: DayPhase): ArrivalProfile {
  const s = SEASON_BASE[season] ?? SEASON_BASE.spring;
  const p = PHASE_MOD[phase] ?? PHASE_MOD.day;
  return {
    touristWeight: round3(Math.max(0.02, s.tourist * p.tourist)),
    partyWeight: round3(Math.max(0.02, s.party * p.party)),
    threatBias: clamp(Math.round(s.threat + p.threat), -1, 3),
    darkPartyChance: round3(clamp(s.dark + p.dark, 0, 0.85)),
    festivalWeight: round3(Math.max(0.02, s.festival * p.festival)),
    note: `${s.note} ${p.note}`,
  };
}

/* ------------------------------------------------------------------ */
/* Village growth                                                      */
/* ------------------------------------------------------------------ */

export interface VillageBuildingDef {
  id: string;
  /** Village stage at which this building appears. */
  stage: number;
  label: string;
  blurb: string;
}

/**
 * What the surface builds, in order. Stage 0 is a bare hill; each
 * stage after that adds the next piece of a settlement that has
 * decided the dungeon is a neighbour. The notice board and watchtower
 * arrive last, together: a town that posts warnings about you and
 * keeps someone awake to watch you has fully committed to the bit.
 */
export const VILLAGE_BUILDINGS: VillageBuildingDef[] = [
  {
    id: 'campfire',
    stage: 1,
    label: 'Campfire',
    blurb:
      'One fire, kept lit through the night. Whoever tends it is mayor, gravedigger, and witness.',
  },
  {
    id: 'tents',
    stage: 1,
    label: 'Tents',
    blurb: 'Canvas rows for delvers sleeping near the work. Rent is cheap. So is the sleep.',
  },
  {
    id: 'inn',
    stage: 2,
    label: 'The Inn',
    blurb:
      'Beds, stew, and an innkeeper who can price a party by its boots. Dead men leave deposits.',
  },
  {
    id: 'guild_hall',
    stage: 3,
    label: 'Guild Hall',
    blurb: 'A Concord desk, a stamp drawer, and a clerk who has seen the roster page. All of it.',
  },
  {
    id: 'market',
    stage: 4,
    label: 'Market',
    blurb: 'Stalls selling torches, rope, insurance, and little stone cores for the children.',
  },
  {
    id: 'shrine',
    stage: 5,
    label: 'Shrine',
    blurb:
      'Candles for the ones who did not come up. The ones who did leave coin and do not look back.',
  },
  {
    id: 'notice_board',
    stage: 6,
    label: 'Notice Board',
    blurb:
      'Warnings, bounties, lost goats, and threats written very politely. Pinned daily, read aloud at supper.',
  },
  {
    id: 'watchtower',
    stage: 6,
    label: 'Watchtower',
    blurb:
      'Someone is always awake up there now. The pay is poor. The view is the dungeon, breathing.',
  },
];

/** Highest village stage. */
export const MAX_VILLAGE_STAGE = 6;

const STAGE_LABELS: string[] = [
  'Bare Hill',
  'Camp',
  'Hamlet',
  'Village',
  'Market Village',
  'Pilgrim Village',
  'Threshold Town',
];

const STAGE_POPULATION: number[] = [0, 4, 12, 28, 55, 90, 140];

/** Score needed to reach each stage (index = stage). */
const STAGE_SCORE_THRESHOLDS: number[] = [0, 5, 18, 35, 55, 80, 110];

export function clampVillageStage(stage: number): number {
  if (!Number.isFinite(stage)) return 0;
  return clamp(Math.floor(stage), 0, MAX_VILLAGE_STAGE);
}

/** Diegetic name for a stage, e.g. 3 -> 'Village'. */
export function villageStageLabel(stage: number): string {
  return STAGE_LABELS[clampVillageStage(stage)];
}

/** Building ids present at a stage, in catalog (build) order. */
export function buildingsForStage(stage: number): string[] {
  const s = clampVillageStage(stage);
  return VILLAGE_BUILDINGS.filter((b) => b.stage <= s).map((b) => b.id);
}

/** Rough resident count for a stage (camp followers, then citizens). */
export function populationForStage(stage: number): number {
  return STAGE_POPULATION[clampVillageStage(stage)];
}

export interface VillageStageInput {
  /** Concord reputation, -100..100 (see reputation.ts). */
  reputation: number;
  dungeonLevel: number;
  /** Lifetime tourists hosted. */
  touristsHosted: number;
  /** Lifetime guild contracts completed. */
  contractsCompleted: number;
  /** Sim time, seconds. */
  time: number;
}

/**
 * How much settlement the dungeon has earned, as one score. Every
 * term is non-decreasing in its input, so growing any of reputation,
 * level, tourists, contracts, or age can only grow (or hold) the
 * village — never shrink it:
 *
 *   reputation  +0.6 per point above 0, capped at +60. A condemned
 *               dungeon still draws camp followers; it just does not
 *               draw families, so negative reputation adds nothing
 *               rather than subtracting.
 *   level       +8 per level past the first, capped at +48.
 *   tourists    +2 per sqrt(tourist hosted), capped at +30 — the
 *               first hundred visitors matter more than the next.
 *   contracts   +6 each, capped at +36: paperwork builds guild halls.
 *   age         +0.5 per day, capped at +20: even a quiet dungeon
 *               eventually gets a fire lit beside it.
 */
export function villageScore(input: VillageStageInput): number {
  const rep = Number.isFinite(input.reputation) ? clamp(input.reputation, -100, 100) : 0;
  const level = Math.max(1, Math.floor(input.dungeonLevel) || 1);
  const days = saneTime(input.time) / DAY_SECONDS;
  return (
    Math.max(0, rep) * 0.6 +
    Math.min(48, (level - 1) * 8) +
    Math.min(30, Math.sqrt(saneTime(input.touristsHosted)) * 2) +
    Math.min(36, saneTime(input.contractsCompleted) * 6) +
    Math.min(20, days * 0.5)
  );
}

/** Village stage (0..6) earned by these inputs. See villageScore. */
export function villageStageFor(input: VillageStageInput): number {
  const score = villageScore(input);
  let stage = 0;
  for (let s = 1; s <= MAX_VILLAGE_STAGE; s++) {
    if (score >= STAGE_SCORE_THRESHOLDS[s]) stage = s;
  }
  return stage;
}

/* ------------------------------------------------------------------ */
/* Village state                                                       */
/* ------------------------------------------------------------------ */

export interface GraveyardEntry {
  name: string;
  epitaph: string;
  /** Village day (1-based, from foundedAt) the stone was raised. */
  day: number;
}

export interface VillageState {
  name: string;
  /** 0..6; never decreases once earned (see updateVillage). */
  stage: number;
  /** Building ids, derived from stage; kept in state for the scene. */
  buildings: string[];
  population: number;
  /** Most recent stones, oldest first, capped at GRAVEYARD_CAP. */
  graveyard: GraveyardEntry[];
  /** Pinned notices, oldest first, capped at NOTICE_BOARD_CAP. */
  noticeBoard: string[];
  /** Sim time the village was founded. */
  foundedAt: number;
}

/** Stones kept; older ones weather away (the shrine keeps the names). */
export const GRAVEYARD_CAP = 24;
/** Notices kept on the board; older ones are pinned over. */
export const NOTICE_BOARD_CAP = 8;

const NAME_HEADS = [
  'Thorn',
  'Ember',
  'Gloam',
  'Moss',
  'Stone',
  'Lantern',
  'Rook',
  'Barrow',
  'Cinder',
  'Hollow',
  'Wick',
  'Toll',
  'Grave',
  'Mist',
  'Bell',
  'Root',
];
const NAME_TAILS = [
  'wick',
  'ford',
  'hollow',
  'mere',
  'gate',
  'fell',
  'stead',
  'watch',
  'reach',
  'combe',
  'barrow',
  'light',
];
const NAME_SECONDS = ['Hollow', 'Crossing', 'Landing', 'Rest', 'Gate', 'Watch', 'End', 'Rise'];

/**
 * Procedural village name, deterministic in the seed: the same
 * dungeon always grows the same-named village. Two shapes — a fused
 * compound (Thornwick, Gloamford) or a two-word address (Ember
 * Hollow, Lantern Rest) — chosen by the seeded roll.
 */
export function villageNameForSeed(seed: number): string {
  const rng = mulberry32((seed | 0) ^ hashString('village-name'));
  const head = NAME_HEADS[Math.floor(rng() * NAME_HEADS.length)];
  if (rng() < 0.55) {
    const tail = NAME_TAILS[Math.floor(rng() * NAME_TAILS.length)];
    // Avoid stutters like Barrowbarrow.
    const picked = tail === head.toLowerCase() ? 'wick' : tail;
    return `${head}${picked}`;
  }
  const second = NAME_SECONDS[Math.floor(rng() * NAME_SECONDS.length)];
  return `${head} ${second}`;
}

/** A bare hill with a name it has not earned yet. */
export function initialVillage(seed: number, foundedAt = 0): VillageState {
  const name = villageNameForSeed(seed);
  return {
    name,
    stage: 0,
    buildings: [],
    population: 0,
    graveyard: [],
    noticeBoard: [`${name}: a hill, a hole, and a sign somebody painted before they knew better.`],
    foundedAt: saneTime(foundedAt),
  };
}

/** Pin a notice, keeping only the most recent NOTICE_BOARD_CAP. Pure. */
export function postNotice(state: VillageState, notice: string): VillageState {
  const text = notice.trim();
  if (!text) return { ...state, noticeBoard: [...state.noticeBoard] };
  return {
    ...state,
    noticeBoard: [...state.noticeBoard, text].slice(-NOTICE_BOARD_CAP),
  };
}

/**
 * Refresh the village from current dungeon standing. Pure.
 *
 * Stage is earned, never lost: if reputation craters after the inn
 * is built, the inn stays (the landlord has opinions about this).
 * Buildings and population re-derive from the stage, population
 * never shrinks, and each newly unlocked building pins a notice so
 * the surface visibly reacts to its own growth.
 */
export function updateVillage(state: VillageState, input: VillageStageInput): VillageState {
  const earned = villageStageFor(input);
  const stage = Math.max(clampVillageStage(state.stage), earned);
  const buildings = buildingsForStage(stage);
  const population = Math.max(saneTime(state.population), populationForStage(stage));
  let noticeBoard = [...state.noticeBoard];
  if (stage > clampVillageStage(state.stage)) {
    const fresh = VILLAGE_BUILDINGS.filter(
      (b) => b.stage > clampVillageStage(state.stage) && b.stage <= stage,
    );
    for (const b of fresh) {
      noticeBoard = [
        ...noticeBoard,
        `${state.name} has a ${b.label.toLowerCase()} now. It is a ${villageStageLabel(stage).toLowerCase()}. The dungeon pays for all of it, one way or another.`,
      ].slice(-NOTICE_BOARD_CAP);
    }
  }
  return { ...state, stage, buildings, population, noticeBoard };
}

/* ------------------------------------------------------------------ */
/* The graveyard                                                       */
/* ------------------------------------------------------------------ */

/**
 * Epitaph templates, in the village's casual voice: fond, a little
 * funny, never cruel. `{cause}` is filled with the humanized cause.
 */
const EPITAPHS: string[] = [
  'Went in loud. The hill sent back the quiet part. ({cause})',
  'Said "how hard can it be" where the hill could hear. ({cause})',
  'Good boots. The innkeeper kept them. ({cause})',
  'Owed the innkeeper money. The dungeon collected first. ({cause})',
  'Almost had it. Almost is the whole stone. ({cause})',
  'Told everyone at the inn. Everyone at the inn said no. ({cause})',
  'Walked ahead of the party. Once too often. ({cause})',
  'Sent money home every month. Then stopped. ({cause})',
  'No regrets found on the body. No body, mostly. ({cause})',
  'Wanted a story to tell at home. Home tells it now. ({cause})',
];

function humanizeCause(cause: string): string {
  const text = cause.trim().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ');
  return text ? text.toLowerCase() : 'the dungeon';
}

/**
 * Raise a stone for a victim. Pure: returns a new state, capped at
 * GRAVEYARD_CAP most recent entries. The epitaph is chosen
 * deterministically from (name, cause, day), so replays and reloads
 * carve the same words. Day counts from the village's founding.
 */
export function recordVictim(
  state: VillageState,
  name: string,
  cause: string,
  time: number,
): VillageState {
  const cleanName = name.trim() || 'Unknown Delver';
  const day = Math.max(
    1,
    Math.floor((saneTime(time) - saneTime(state.foundedAt)) / DAY_SECONDS) + 1,
  );
  const epitaph = EPITAPHS[hashString(`${cleanName}|${cause}|${day}`) % EPITAPHS.length].replace(
    '{cause}',
    humanizeCause(cause),
  );
  const graveyard = [...state.graveyard, { name: cleanName, epitaph, day }].slice(-GRAVEYARD_CAP);
  return { ...state, graveyard };
}
