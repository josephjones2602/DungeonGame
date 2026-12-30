/**
 * Endings and New Game+ legacy.
 *
 * The engine's checkEndings knows the old emergent endings (dominant
 * affinity, threat, turn count, core death). This module is the
 * richer, story-shaped layer on top: six named endings keyed to what
 * the dungeon actually DID — whom it killed, whom it spared, what the
 * Concord thinks of it, and how deep it went. Pure logic; the engine
 * gathers EndingInputs from GameState and decides when to ask.
 *
 * Priority order in evaluateEnding (first match wins):
 *   1. condemned              coreDead, or condemnedByConcord
 *   2. core_ascension         floorsUnlocked >= 2 and dungeonLevel >= 12
 *   3. respectable_institution reputation >= 70 and contractsCompleted >= 3
 *   4. concord_ally           reputation >= 40, spared > killCount / 2,
 *                             and enforcementRepelled === 0
 *   5. obsession_mutation     obsessedCount >= 2
 *   6. slaughterhouse         (killCount >= 60 and dominantAffinity is
 *                             Blood_Slaughter) or killCount >= 100
 *   otherwise null — the story is not over yet.
 *
 * Death outranks everything: a shattered core does not get to be an
 * institution posthumously. Ascension outranks the social endings
 * because a core that has gone that deep has stopped being a neighbor.
 * Institution outranks ally (it is the ally path, completed), and
 * obsession outranks slaughterhouse because two permanent mutations
 * say more about what the dungeon became than a body count does.
 */

export type EndingId =
  | 'slaughterhouse'
  | 'respectable_institution'
  | 'obsession_mutation'
  | 'concord_ally'
  | 'condemned'
  | 'core_ascension';

export interface EndingDef {
  id: EndingId;
  title: string;
  /** 2-4 sentence epilogue, in-world voice. */
  epilogue: string;
}

export const ENDINGS: Record<EndingId, EndingDef> = {
  slaughterhouse: {
    id: 'slaughterhouse',
    title: 'The Slaughterhouse Throne',
    epilogue:
      'The parties stopped coming in threes and fives; they come in companies now, ' +
      "or not at all. Maud Vellum's ledger has a page for this dungeon, and the page " +
      'is mostly names crossed out in red. Whatever sits on the throne at the bottom ' +
      'of the hill, it is fed, it is patient, and it has never once been hungry for ' +
      'anything but more.',
  },
  respectable_institution: {
    id: 'respectable_institution',
    title: 'A Respectable Institution',
    epilogue:
      'There is a plaque by the entrance now, brass, Concord-issued, polished by ' +
      'tourist hands. Contracts are renewed by post; the toll receipts are stamped; ' +
      'the boss room has a viewing gallery and a small, tasteful gift stall. The core ' +
      'still dreams in the dark below, but it dreams like a landlord: contentedly, ' +
      'and in triplicate.',
  },
  obsession_mutation: {
    id: 'obsession_mutation',
    title: 'The Habit That Ate the Dungeon',
    epilogue:
      "Nobody can say when the keeper's habits became the dungeon's anatomy — the " +
      "ceilings watched back, the gates learned their keeper's moods, the stone " +
      "arranged itself around rituals no one chose. The Concord's file ends with a " +
      'single underlined sentence: "It is not haunted. It is habitual." Deep below, ' +
      'something repeats itself, forever, perfectly.',
  },
  concord_ally: {
    id: 'concord_ally',
    title: 'Ally of the Open Threshold',
    epilogue:
      "The brass key arrived by courier, with a letter in Maud Vellum's terrifying " +
      "handwriting: the dungeon is entered in the Concord's rolls not as a hazard " +
      'but as a colleague. Parties descend with letters of introduction now, and ' +
      'more of them walk back up than the averages allow. The threshold stays open, ' +
      'by treaty and by choice, and both sides pretend that was always the plan.',
  },
  condemned: {
    id: 'condemned',
    title: 'Condemned by the Concord',
    epilogue:
      'The order was signed, dated, and carried out in silence, the way Captain ' +
      'Brandt does everything. The hill is quiet now; grass is doing its slow ' +
      'paperwork over the entrance. In a sunlit office, a ledger closes on a dungeon ' +
      'that was warned — and somewhere under the stone, a few embers of mana refuse, ' +
      'stubbornly, to go out.',
  },
  core_ascension: {
    id: 'core_ascension',
    title: 'Ascension of the Core',
    epilogue:
      'Floor below floor, the dungeon outgrew the hill, the map, and finally the ' +
      "category. Surveyors' compasses point down now, all of them, everywhere, like " +
      'a field of needles bowing. The Concord does not send parties or inspectors ' +
      'anymore; it sends questions, written carefully, and waits — because whatever ' +
      'the core became at the bottom of the world, it is no longer entirely a place.',
  },
};

export interface EndingInputs {
  killCount: number;
  spared: number;
  /** -100..100, see reputation.ts. */
  reputation: number;
  /** AffinityKey of the dominant path, or null if none dominates. */
  dominantAffinity: string | null;
  dominantAffinityValue: number;
  /** Resonance vectors that reached Obsessed (permanent mutations). */
  obsessedCount: number;
  /** Highest floor index unlocked (0 = first floor only). */
  floorsUnlocked: number;
  dungeonLevel: number;
  enforcementRepelled: number;
  contractsCompleted: number;
  coreDead: boolean;
  /** The Concord has formally condemned the dungeon. */
  condemnedByConcord: boolean;
}

/**
 * Which ending, if any, these inputs have earned. See the module
 * header for the trigger list and priority order. Returns null when
 * no trigger holds — the dungeon's story continues.
 */
export function evaluateEnding(inp: EndingInputs): EndingId | null {
  // 1. Death and formal condemnation outrank every achievement.
  if (inp.coreDead || inp.condemnedByConcord) return 'condemned';
  // 2. Gone too deep to be a neighbor anymore.
  if (inp.floorsUnlocked >= 2 && inp.dungeonLevel >= 12) return 'core_ascension';
  // 3. The legal path, completed: beloved AND contracted.
  if (inp.reputation >= 70 && inp.contractsCompleted >= 3) {
    return 'respectable_institution';
  }
  // 4. The merciful path: trusted, sparing more than half as many as
  //    killed, and never once at war with enforcement.
  if (inp.reputation >= 40 && inp.spared > inp.killCount / 2 && inp.enforcementRepelled === 0) {
    return 'concord_ally';
  }
  // 5. Two permanent mutations: the habits own the dungeon now.
  if (inp.obsessedCount >= 2) return 'obsession_mutation';
  // 6. The bloody path: a slaughterhouse by affinity, or by sheer count.
  if ((inp.killCount >= 60 && inp.dominantAffinity === 'Blood_Slaughter') || inp.killCount >= 100) {
    return 'slaughterhouse';
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* New Game+ legacy                                                    */
/* ------------------------------------------------------------------ */

export interface LegacyTrait {
  id: string;
  label: string;
  description: string;
  /** Added to the next run's starting mana (base seed is 12). */
  startingManaBonus: number;
  /** Added to the next run's starting DP (base is 0). */
  startingDpBonus: number;
  /** Affinity values seeded into the next run, by AffinityKey. */
  affinitySeed: Record<string, number>;
  /**
   * Added to resonance scar floors next run: habits from the previous
   * dungeon decay to a higher floor, because the stone remembers.
   */
  scarFloorBonus: number;
}

interface LegacyBase {
  id: string;
  label: string;
  description: string;
  startingManaBonus: number;
  startingDpBonus: number;
  scarFloorBonus: number;
  /** Affinity seeded when the finished run had no dominant path. */
  fallbackAffinity: string;
  affinitySeedAmount: number;
}

const LEGACY_BASES: Record<EndingId, LegacyBase> = {
  slaughterhouse: {
    id: 'butchers_inheritance',
    label: "Butcher's Inheritance",
    description:
      'The next core wakes with the smell of the old one still in the stone. ' +
      'Monsters are eager; the surface, eventually, will be too.',
    startingManaBonus: 0,
    startingDpBonus: 30,
    scarFloorBonus: 0.1,
    fallbackAffinity: 'Blood_Slaughter',
    affinitySeedAmount: 15,
  },
  respectable_institution: {
    id: 'chartered_threshold',
    label: 'Chartered Threshold',
    description:
      'The plaque survives, even if the dungeon does not. The next core ' +
      'inherits the charter, the credit line, and the gift stall.',
    startingManaBonus: 20,
    startingDpBonus: 20,
    scarFloorBonus: 0.05,
    fallbackAffinity: 'Dungeon_Ecology',
    affinitySeedAmount: 10,
  },
  obsession_mutation: {
    id: 'the_habit_remains',
    label: 'The Habit Remains',
    description:
      'The rituals outlive the dungeon that grew them. The next keeper ' +
      'will find the stone already leaning toward old routines.',
    startingManaBonus: 10,
    startingDpBonus: 0,
    scarFloorBonus: 0.2,
    fallbackAffinity: 'Chaos_Synthesis',
    affinitySeedAmount: 15,
  },
  concord_ally: {
    id: 'brass_key_of_welcome',
    label: 'Brass Key of Welcome',
    description:
      'The Concord remembers a colleague. The next dungeon starts with ' +
      'a letter of introduction and a small, official endowment.',
    startingManaBonus: 15,
    startingDpBonus: 15,
    scarFloorBonus: 0.05,
    fallbackAffinity: 'Dungeon_Ecology',
    affinitySeedAmount: 10,
  },
  condemned: {
    id: 'ashes_remember',
    label: 'Ashes Remember',
    description:
      'They signed, they sealed, they filled it in — and the embers ' +
      'waited. The next core wakes angry, and rich in leftover mana.',
    startingManaBonus: 25,
    startingDpBonus: 0,
    scarFloorBonus: 0.15,
    fallbackAffinity: 'Blood_Slaughter',
    affinitySeedAmount: 10,
  },
  core_ascension: {
    id: 'heart_of_the_deep',
    label: 'Heart of the Deep',
    description:
      'What ascended left a heart behind. The next dungeon starts deep ' +
      'in credit with the stone itself, and the compasses twitch.',
    startingManaBonus: 40,
    startingDpBonus: 25,
    scarFloorBonus: 0.1,
    fallbackAffinity: 'Arcane_Engineering',
    affinitySeedAmount: 15,
  },
};

/**
 * The New Game+ inheritance for a finished run. The dominant affinity
 * of the old dungeon is seeded into the new one (the path remembers
 * being walked); if there was no dominant path, the ending's thematic
 * affinity is seeded instead, so affinitySeed is never empty.
 */
export function legacyForEnding(ending: EndingId, dominantAffinity: string | null): LegacyTrait {
  const base = LEGACY_BASES[ending];
  const seeded = dominantAffinity ?? base.fallbackAffinity;
  return {
    id: base.id,
    label: base.label,
    description: base.description,
    startingManaBonus: base.startingManaBonus,
    startingDpBonus: base.startingDpBonus,
    affinitySeed: { [seeded]: base.affinitySeedAmount },
    scarFloorBonus: base.scarFloorBonus,
  };
}

/** One-line stat summary for the ending screen / legacy picker. */
export function legacySummary(ending: EndingId, inp: EndingInputs): string {
  const title = ENDINGS[ending].title;
  const rep = inp.reputation >= 0 ? `+${inp.reputation}` : `${inp.reputation}`;
  const dominant =
    inp.dominantAffinity !== null
      ? `, dominant ${inp.dominantAffinity} ${inp.dominantAffinityValue}`
      : '';
  return (
    `${title} — ${inp.killCount} slain, ${inp.spared} spared, reputation ${rep}, ` +
    `${inp.contractsCompleted} contracts fulfilled, dungeon level ${inp.dungeonLevel}, ` +
    `${inp.floorsUnlocked + 1} floor${inp.floorsUnlocked === 0 ? '' : 's'} deep, ` +
    `${inp.obsessedCount} obsession${inp.obsessedCount === 1 ? '' : 's'}${dominant}.`
  );
}
