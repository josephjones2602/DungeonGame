/**
 * Titles, achievements and adventurer letters (pure logic).
 *
 * The dungeon earns names the way taverns hand them out: by deed, in
 * casual adventurer voice. TITLES and ACHIEVEMENTS are catalogs of
 * checks over a DeedStats snapshot; the earned record itself is
 * JSON-safe state ({ earned: [{id, at}], activeTitleId }) so it can
 * ride along in a save. evaluateTitles / evaluateAchievements fold a
 * stats snapshot into that state and report only what is newly
 * earned, so calling them every tick is idempotent.
 *
 * Letters are the other half of a reputation: generateLetter writes
 * the note one adventurer leaves (or sends home) about the dungeon,
 * referencing its current title and whatever just happened.
 * Deterministic given the caller's seeded rng; no Math.random.
 */

/** Everything the surface can know about the dungeon, in numbers. */
export interface DeedStats {
  kills: number;
  /** Gold collected at the door / from tolls and entry fees. */
  tollIncome: number;
  /** Legal contracts signed (guild, Concord, village). */
  contracts: number;
  /** Tourists / paying visitors who came to look, not loot. */
  tourists: number;
  /** Legal reputation; can go negative when the guild is cross. */
  reputation: number;
  /** Floors dug (1 = just the first). */
  floors: number;
  /** Bosses parties have slain on the stairs. */
  bossKills: number;
  /** Parties wiped out to the last adventurer. */
  partyWipes: number;
  /** Adventurers killed while fleeing (the guild notices this one). */
  fleeingKills: number;
  bribes: number;
  /** Times the dungeon deliberately impressed somebody. */
  impresses: number;
  /** Element/room combinations discovered. */
  combinations: number;
  loreCollected: number;
  /** Nemesis storylines resolved, one way or another. */
  nemesisOutcomes: number;
  dungeonLevel: number;
  /** Parties the dungeon let walk away. */
  sparedParties: number;
  /** Kills credited to spores/fungus. */
  sporeKills: number;
  /** Kills credited to fire. */
  fireKills: number;
  /** Times Inspector-General Maud Vellum has audited the dungeon. */
  maudAudits: number;
}

export function emptyDeedStats(overrides: Partial<DeedStats> = {}): DeedStats {
  return {
    kills: 0,
    tollIncome: 0,
    contracts: 0,
    tourists: 0,
    reputation: 0,
    floors: 1,
    bossKills: 0,
    partyWipes: 0,
    fleeingKills: 0,
    bribes: 0,
    impresses: 0,
    combinations: 0,
    loreCollected: 0,
    nemesisOutcomes: 0,
    dungeonLevel: 1,
    sparedParties: 0,
    sporeKills: 0,
    fireKills: 0,
    maudAudits: 0,
    ...overrides,
  };
}

export interface TitleDef {
  id: string;
  /** The epithet itself, as used after a name: "the Toll-Taker". */
  epithet: string;
  /** One line of tavern explanation. */
  blurb: string;
  check: (stats: DeedStats) => boolean;
}

/**
 * The epithet catalog, roughly in the order a dungeon earns them.
 * Voice is deliberate: these are names adventurers actually use,
 * not entries in a Concord register.
 */
export const TITLES: TitleDef[] = [
  {
    id: 'one_under_the_hill',
    epithet: 'the One Under the Hill',
    blurb:
      'First blood. Somebody came down, did not come up, and now the hill has a name and a stone.',
    check: (s) => s.kills >= 1,
  },
  {
    id: 'toll_taker',
    epithet: 'the Toll-Taker',
    blurb:
      'Charges at the door like it owns the place. To be fair, it does. The receipts are stamped.',
    check: (s) => s.tollIncome >= 100,
  },
  {
    id: 'mushroom_room',
    epithet: 'yeah, the mushroom room one',
    blurb: 'You know the one. Bring a mask. Bring two. Your lungs will vote, and lose.',
    check: (s) => s.sporeKills >= 5,
  },
  {
    id: 'landlord',
    epithet: 'the Landlord',
    blurb:
      'Signs contracts, collects rent, enforces clauses. The guild has a file, a tab, and a headache.',
    check: (s) => s.contracts >= 5,
  },
  {
    id: 'tourist_trap',
    epithet: 'the Tourist Trap (affectionate)',
    blurb:
      'People pay to look at it now. There is a queue. There are souvenirs. Nobody is proud of this.',
    check: (s) => s.tourists >= 50,
  },
  {
    id: 'respectable',
    epithet: 'the Respectable One',
    blurb: 'Good standing, clean paperwork, only mildly haunted. Maud checks twice. It holds.',
    check: (s) => s.reputation >= 50 && s.contracts >= 3,
  },
  {
    id: 'licensed_menace',
    epithet: 'the Licensed Menace',
    blurb:
      'Fully permitted to be terrifying. The permit is framed by the entrance, next to the toll bell.',
    check: (s) => s.reputation >= 25 && s.tollIncome >= 50,
  },
  {
    id: 'mauds_headache',
    epithet: "Maud's Headache",
    blurb:
      'Inspector-General Vellum has a drawer with this name on it. The drawer will not shut anymore.',
    check: (s) => s.kills >= 20 || s.maudAudits >= 2,
  },
  {
    id: 'deep_one',
    epithet: 'the Deep One',
    blurb:
      'Three floors down and still digging. The guild map just says "further" and then stops, politely.',
    check: (s) => s.floors >= 3,
  },
  {
    id: 'downstairs_neighbour',
    epithet: 'the Downstairs Neighbour',
    blurb:
      'Five floors of somebody living under the hill. The stomping is getting worse. So is the rent above.',
    check: (s) => s.floors >= 5,
  },
  {
    id: 'party_wiper',
    epithet: 'the Party-Wiper',
    blurb:
      'Whole parties go in. The guild sends form letters out. The innkeeper keeps the unclaimed boots.',
    check: (s) => s.partyWipes >= 5,
  },
  {
    id: 'back_shooter',
    epithet: 'the Back-Shooter',
    blurb:
      'Kills them running. Legal, technically. The bards have opinions and a new verse every week.',
    check: (s) => s.fleeingKills >= 10,
  },
  {
    id: 'reasonable_negotiator',
    epithet: 'the Reasonable Negotiator',
    blurb: 'Everything is negotiable, apparently. Walking away has a price. So does staying.',
    check: (s) => s.bribes >= 5,
  },
  {
    id: 'show_off',
    epithet: 'the Show-Off',
    blurb: 'Could just eat people. Chooses theatre. Honestly? Respect. Terrified respect.',
    check: (s) => s.impresses >= 10,
  },
  {
    id: 'mad_alchemist',
    epithet: 'the Mad Alchemist',
    blurb:
      'Keeps combining things that should not be combined. The scorch marks form a pattern. Nobody likes the pattern.',
    check: (s) => s.combinations >= 20,
  },
  {
    id: 'reads_the_mail',
    epithet: 'the One Who Reads the Mail',
    blurb:
      'Collects every dropped letter and ledger. Knows your debts, your sweetheart, your handwriting.',
    check: (s) => s.loreCollected >= 15,
  },
  {
    id: 'nemesis_maker',
    epithet: 'the Nemesis-Maker',
    blurb: 'People leave swearing oaths. Then they come back with notes. Then it gets personal.',
    check: (s) => s.nemesisOutcomes >= 3,
  },
  {
    id: 'merciful_allegedly',
    epithet: 'the Merciful One (allegedly)',
    blurb: 'Lets parties walk away. Nobody knows why. The walking-away part is somehow worse.',
    check: (s) => s.sparedParties >= 10,
  },
  {
    id: 'five_star',
    epithet: 'the Five-Star Dungeon',
    blurb:
      'Graded, rated, reviewed. The review says: bring exactly this strong a party. Not stronger. It notices.',
    check: (s) => s.dungeonLevel >= 5,
  },
  {
    id: 'account_opener',
    epithet: 'the Account-Opener',
    blurb:
      'A hundred dead, and the roster page still just says: account open. The clerk has stopped adding lines.',
    check: (s) => s.kills >= 100,
  },
];

export interface AchievementDef {
  id: string;
  name: string;
  blurb: string;
  /** How to earn it, phrased for a progress screen. */
  hint: string;
  check: (stats: DeedStats) => boolean;
  /** Current / target for progress bars; current may exceed target. */
  progress: (stats: DeedStats) => { current: number; target: number };
}

function counted(
  id: string,
  name: string,
  blurb: string,
  hint: string,
  pick: (s: DeedStats) => number,
  target: number,
): AchievementDef {
  return {
    id,
    name,
    blurb,
    hint,
    check: (s) => pick(s) >= target,
    progress: (s) => ({ current: pick(s), target }),
  };
}

export const ACHIEVEMENTS: AchievementDef[] = [
  counted(
    'first_blood',
    'First Blood',
    'The hill is awake. It is hungry. First name on the stone.',
    'Kill 1 adventurer',
    (s) => s.kills,
    1,
  ),
  counted(
    'audit_trigger',
    'Twenty Dead',
    'Twenty dead. Somewhere, a brass key turns in a lock.',
    'Reach 20 kills and meet the Inspector-General',
    (s) => s.kills,
    20,
  ),
  counted(
    'century',
    'The Century',
    'A hundred names. The ink ran out. They used red.',
    'Kill 100 adventurers',
    (s) => s.kills,
    100,
  ),
  counted(
    'open_for_business',
    'Open for Business',
    'The toll bell rings. Coin answers. So does the guild.',
    'Collect 100 toll income',
    (s) => s.tollIncome,
    100,
  ),
  counted(
    'paper_trail',
    'Paper Trail',
    'Contracts, clauses, signatures in something like ink.',
    'Sign 5 contracts',
    (s) => s.contracts,
    5,
  ),
  counted(
    'gift_shop',
    'Gift Shop Energy',
    'Tourists. In a dungeon. Voluntarily. With sandwiches.',
    'Host 50 tourists',
    (s) => s.tourists,
    50,
  ),
  counted(
    'good_standing',
    'Good Standing',
    'The Concord files you under "citizen, probably. Watch anyway."',
    'Reach 50 legal reputation',
    (s) => s.reputation,
    50,
  ),
  counted(
    'second_floor',
    'Downstairs',
    'A stair down, a guardian on it, an exam nobody studies for.',
    'Dig a second floor',
    (s) => s.floors,
    2,
  ),
  counted(
    'boss_slayer',
    'Guardian Down',
    'The thing on the stair has been graded. It failed. It reforms anyway.',
    'Have 1 boss slain by a party',
    (s) => s.bossKills,
    1,
  ),
  counted(
    'no_survivors',
    'No Survivors',
    'Five parties. Five form letters. Nobody signs for them.',
    'Wipe 5 parties',
    (s) => s.partyWipes,
    5,
  ),
  counted(
    'no_mercy',
    'No Mercy',
    'Running does not help. Word travels faster than the runners did.',
    'Kill 10 fleeing adventurers',
    (s) => s.fleeingKills,
    10,
  ),
  counted(
    'greased_palms',
    'Greased Palms',
    'Every lock in the Concord has a price. You have paid five.',
    'Pay 5 bribes',
    (s) => s.bribes,
    5,
  ),
  counted(
    'standing_ovation',
    'Standing Ovation',
    'They came to loot. They stayed to applaud, hands shaking.',
    'Impress visitors 10 times',
    (s) => s.impresses,
    10,
  ),
  counted(
    'what_does_this_do',
    'What Does This Do?',
    'Science, but make it dungeon. The scorch marks agree.',
    'Discover 20 combinations',
    (s) => s.combinations,
    20,
  ),
  counted(
    'archivist',
    'Archivist',
    'Every dropped letter kept. Every secret filed under your name.',
    'Collect 15 lore fragments',
    (s) => s.loreCollected,
    15,
  ),
  counted(
    'personal',
    'It Got Personal',
    'Nemeses: made, met, and settled. The inn kept their rooms.',
    'Resolve 3 nemesis storylines',
    (s) => s.nemesisOutcomes,
    3,
  ),
  counted(
    'mercy',
    'Mercy, Of A Sort',
    'They walked away. They will tell everyone. That is the point.',
    'Spare 10 parties',
    (s) => s.sparedParties,
    10,
  ),
  counted(
    'graded',
    'Properly Graded',
    'Level five. The parties arrive exactly this strong now. Exactly.',
    'Reach dungeon level 5',
    (s) => s.dungeonLevel,
    5,
  ),
];

/* ------------------------------------------------------------------ */
/* Earned state                                                        */
/* ------------------------------------------------------------------ */

export interface EarnedTitle {
  id: string;
  /** Sim time when earned. */
  at: number;
}

export interface TitlesState {
  earned: EarnedTitle[];
  activeTitleId: string | null;
  /** Earned achievements, same shape; optional for older saves. */
  achievements?: EarnedTitle[];
}

export function emptyTitles(): TitlesState {
  return { earned: [], activeTitleId: null, achievements: [] };
}

export function titleById(id: string): TitleDef | undefined {
  return TITLES.find((t) => t.id === id);
}

export function achievementById(id: string): AchievementDef | undefined {
  return ACHIEVEMENTS.find((a) => a.id === id);
}

/** The epithet currently in use, or null before the first title. */
export function activeTitle(state: TitlesState): TitleDef | null {
  return state.activeTitleId ? (titleById(state.activeTitleId) ?? null) : null;
}

/** Switch the active title; only earned titles can be worn. */
export function setActiveTitle(state: TitlesState, id: string): boolean {
  if (!state.earned.some((e) => e.id === id)) return false;
  state.activeTitleId = id;
  return true;
}

/**
 * Fold a stats snapshot into an earned list (titles or achievements):
 * stamps newly earned entries with `time` and returns their ids
 * (empty when nothing changed — safe to call every tick).
 */
function evaluateEarned(
  earned: EarnedTitle[],
  catalog: readonly { id: string; check: (stats: DeedStats) => boolean }[],
  stats: Partial<DeedStats>,
  time: number,
): string[] {
  const full = emptyDeedStats(stats);
  const have = new Set(earned.map((e) => e.id));
  const newly: string[] = [];
  for (const entry of catalog) {
    if (have.has(entry.id) || !entry.check(full)) continue;
    earned.push({ id: entry.id, at: time });
    newly.push(entry.id);
  }
  return newly;
}

/**
 * Fold a stats snapshot into the earned titles. Mutates `state`,
 * adopts the first earned title as active when none is set, and
 * returns the newly earned title ids.
 */
export function evaluateTitles(
  state: TitlesState,
  stats: Partial<DeedStats>,
  time: number,
): string[] {
  const newly = evaluateEarned(state.earned, TITLES, stats, time);
  if (state.activeTitleId === null && state.earned.length > 0) {
    state.activeTitleId = state.earned[0].id;
  }
  return newly;
}

/** Achievement twin of evaluateTitles; returns newly earned ids. */
export function evaluateAchievements(
  state: TitlesState,
  stats: Partial<DeedStats>,
  time: number,
): string[] {
  state.achievements ??= [];
  return evaluateEarned(state.achievements, ACHIEVEMENTS, stats, time);
}

/* ------------------------------------------------------------------ */
/* Letters                                                             */
/* ------------------------------------------------------------------ */

export interface LetterContext {
  /** Current epithet, e.g. "the Toll-Taker". Defaults to the hill. */
  title?: string;
  villageName?: string;
  nemesisName?: string;
  /** What just happened, in plain words: "ate a whole party". */
  recentDeed?: string;
  roomName?: string;
}

export interface Letter {
  subject: string;
  body: string;
}

const SIGN_OFFS = ['— Pell', '— Marta', '— Ivo', '— Wren', '— Bex', '— Tam', '— Sella'];

interface LetterTemplate {
  subject: (c: Required<LetterContext>) => string;
  body: (c: Required<LetterContext>) => string;
}

/**
 * Casual letters between adventurers. Every template names the
 * dungeon by its current title — that is the point of a title.
 */
const LETTER_TEMPLATES: LetterTemplate[] = [
  {
    subject: (c) => `do NOT go under the hill near ${c.villageName}`,
    body: (c) =>
      `Listen. I know the pay looks good. It is not good. We went down past ${c.roomName} and the place — ${c.title}, they call it now — ${c.recentDeed}. I am at the inn, boots still on, hands still shaking. The innkeeper charged me for the room anyway. Do not go.`,
  },
  {
    subject: () => 'update: it has a name now',
    body: (c) =>
      `You asked how the delve went. Badly. Interesting, but badly. The dungeon under ${c.villageName} is ${c.title} now, officially, since whenever the guild gave up pretending. It ${c.recentDeed}. I respect it. I hate that I respect it. Send money, I owe the inn.`,
  },
  {
    subject: (c) => `re: ${c.roomName}`,
    body: (c) =>
      `Bring a mask for ${c.roomName}. Bring two, bring a priest, bring low expectations. Whatever ${c.title} is growing down there, it ${c.recentDeed} and my eyes still water when I blink. Tell ${c.nemesisName} the map is wrong and the hill is rude.`,
  },
  {
    subject: () => 'the toll situation',
    body: (c) =>
      `So ${c.title} charges entry now. Actual coin, at an actual door, like a theatre with teeth. We paid. Then it ${c.recentDeed}, which was not covered by the ticket. ${c.villageName} is doing great out of this. New roof on the inn. Suspiciously great.`,
  },
  {
    subject: (c) => `${c.nemesisName} was right about the hill`,
    body: (c) =>
      `I owe ${c.nemesisName} a drink and an apology. Went down to prove a point about ${c.title}; instead it ${c.recentDeed} right in front of us in ${c.roomName}, like it was showing off. Maybe it was. That is the worst part. The showing off works.`,
  },
  {
    subject: () => 'if I do not come back, read this',
    body: (c) =>
      `Standard letter, you know the drill, except this one names ${c.title} because it ${c.recentDeed} last week and the guild still sent us, stamped and everything. If the roster gets a new red line, tell ${c.villageName} the pay was not worth it. Tell my mother I paid the inn first.`,
  },
  {
    subject: () => 'good news / bad news',
    body: (c) =>
      `Good news: we survived ${c.roomName}. Bad news: ${c.title} let us, and nobody leaves a dungeon free, so now I owe a hill a favour. It ${c.recentDeed} on the way out, just so we would talk about it. It worked. I am talking about it. I cannot stop.`,
  },
  {
    subject: (c) => `tourist report from ${c.villageName}`,
    body: (c) =>
      `There is a queue. At the dungeon. Tourists with sandwiches, waiting to see ${c.title} because it ${c.recentDeed} and now that is an attraction. The innkeeper sells the sandwiches. I used to delve for a living. Now I hold a place in line.`,
  },
];

/**
 * Write one letter. Missing context gets plain defaults, so a letter
 * can drop before the dungeon has earned anything interesting.
 * Deterministic given rng.
 */
export function generateLetter(rng: () => number, ctx: LetterContext = {}): Letter {
  const full: Required<LetterContext> = {
    title: ctx.title ?? 'the One Under the Hill',
    villageName: ctx.villageName ?? 'the village',
    nemesisName: ctx.nemesisName ?? 'someone braver than me',
    recentDeed: ctx.recentDeed ?? 'did something I am still not sleeping about',
    roomName: ctx.roomName ?? 'the mushroom room',
  };
  const pick = <T>(items: T[]): T =>
    items[Math.min(items.length - 1, Math.floor(rng() * items.length))];
  const template = pick(LETTER_TEMPLATES);
  const signOff = pick(SIGN_OFFS);
  return {
    subject: template.subject(full),
    body: `${template.body(full)}\n\n${signOff}`,
  };
}
