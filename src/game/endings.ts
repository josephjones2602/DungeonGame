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
      "Parties stopped coming in threes and fives. They come in companies now, or the path stays empty and the village eats thin. Maud Vellum's ledger holds a page for this dungeon, and the page is mostly names in red. What sits at the bottom of the hill is fed, and patient, and has never wanted anything but more.",
  },
  respectable_institution: {
    id: 'respectable_institution',
    title: 'A Respectable Institution',
    epilogue:
      'There is a plaque by the entrance now, brass, Concord-issued, polished bright by tourist hands. Contracts renew by post, toll receipts get stamped, and the boss room has a viewing gallery with a small gift stall that does very well. The village has opinions about all of it and takes the money anyway. Below, the core dreams like a landlord: contentedly, and in triplicate.',
  },
  obsession_mutation: {
    id: 'obsession_mutation',
    title: 'The Habit That Ate the Dungeon',
    epilogue:
      'Nobody can say when the keeper\'s habits became the dungeon\'s anatomy. Ceilings learned to watch back, gates learned moods, and the stone arranged itself around rituals nobody chose. The Concord file ends on one underlined line: "It is not haunted. It is habitual." Deep below, something repeats itself, perfect and patient, forever.',
  },
  concord_ally: {
    id: 'concord_ally',
    title: 'Ally of the Open Threshold',
    epilogue:
      "The brass key came by courier, with a letter in Maud Vellum's hand: this dungeon is entered in the Concord rolls not as a hazard but as a colleague. Parties descend with letters of introduction now, and more of them walk back up than the averages allow. Their families write thank-you notes the guild does not know how to file. The threshold stays open, by treaty and by choice, and both sides pretend that was always the plan.",
  },
  condemned: {
    id: 'condemned',
    title: 'Condemned by the Concord',
    epilogue:
      'The order was signed, dated, and carried out in silence, the way Captain Brandt does everything. Grass is doing its slow paperwork over the entrance, and in a sunlit office a ledger closes on a dungeon that was warned. Under the stone, a few embers of mana refuse to go out. ' +
      'Lesson: the Core died because attackers reached it, so next time put traps and monsters (bought with Dread) in rooms between the entrance and the Core, and do not let spending Mana make your glow louder than your defenses are strong.',
  },
  core_ascension: {
    id: 'core_ascension',
    title: 'Ascension of the Core',
    epilogue:
      "Floor below floor, the dungeon outgrew the hill, then the map, then the word for it. Surveyors' compasses point down now, all of them, everywhere, like needles bowing. The Concord sends no parties and no inspectors anymore; it sends questions, written carefully, and waits. Whatever the core became at the bottom of the world, it is no longer entirely a place.",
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
  /** Added to the next run's starting Dread (base is 0). */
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
      'The next core wakes with the smell of the old one still in the stone: iron, smoke, old blood in the seams. Monsters come eager. So, eventually, will the surface.',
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
      'The plaque outlives the dungeon. The next core inherits the charter, the credit line, and a gift stall with excellent margins.',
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
      'The rituals outlive the place that grew them. The next keeper finds the stone already leaning toward old routines, the way a path leans downhill.',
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
      'The Concord remembers a colleague. The next dungeon starts with a letter of introduction, a small official endowment, and expectations.',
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
      'They signed, they sealed, they filled it in. The embers waited anyway. The next core wakes angry, and rich in leftover mana.',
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
      'What ascended left a heart behind in the deep rock. The next dungeon starts in credit with the stone itself, and the compasses twitch.',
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
