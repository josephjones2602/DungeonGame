/**
 * The storyline: a named guild, its inspector, its rules, and the
 * chapter beats that carry a bare hole in the hill to a dungeon the
 * surface world has opinions about.
 *
 * The arc in one breath: the core wakes unknown (Chapter I). It digs,
 * discovers, and spends mana — and spent mana is a signal. At 67 mana
 * spent the surface finds it (Chapter II): Wren Halloway's survey pin
 * goes into the map, and parties of 3-5 start arriving. Kills make
 * paperwork. At ten dead, Seraphine Voss opens a ledger; at fifteen, a
 * sealed letter arrives from the Concord of the Open Threshold; at
 * twenty, Inspector-General Maud Vellum walks in herself, lays out the
 * Concord's rules, and leaves (Chapter III). Break a rule once and you
 * are warned; break another and Captain Iseult Brandt's enforcement
 * team comes to unmake the core (Chapter IV). Repel them and the
 * Concord must decide what you are (Chapter V).
 *
 * Beats fire exactly once (state.story.beatsFired), whisper through
 * recentEvents + eventLog, tag memory, and advance state.story.chapter
 * (never backwards). The engine decides WHEN; this module owns WHAT.
 */
import type { GameState, GuildRule } from './types';

/** Cumulative mana spent at which the surface discovers the dungeon. */
export const DISCOVERY_MANA_GATE = 67;
/** Kill count at which the guild inspector visits. */
export const INSPECTOR_KILL_THRESHOLD = 20;

export const GUILD_NAME = 'The Concord of the Open Threshold';
export const INSPECTOR_NAME = 'Inspector-General Maud Vellum';
export const INSPECTOR_ROLE = 'Guild Inspector';
export const ENFORCEMENT_CAPTAIN_NAME = 'Captain Iseult Brandt';

/**
 * The Concord's rules, as laid out by the inspector. Every rule is
 * engine-detectable; violations are only detected after the inspector
 * visit (state.guild.rulesKnown). First breach = formal warning; any
 * further breach after a warning dispatches an enforcement team.
 * Exact detection thresholds live in engine.ts (GUILD_TUNING).
 */
export const GUILD_RULES: GuildRule[] = [
  {
    id: 'way_open',
    title: 'The Way Stays Open',
    text: 'The entrance gate must not stay locked for more than 90 seconds at a stretch. A dungeon may defend itself; it may not seal the road and keep what is inside.',
  },
  {
    id: 'fleeing_mercy',
    title: 'Mercy for the Fleeing',
    text: 'Adventurers who break and flee must be allowed to leave. Killing a fleeing intruder — by trap, monster, or the core\'s own will — is murder under Concord law, not defense.',
  },
  {
    id: 'envoy_sanctity',
    title: 'Envoys Are Sacred',
    text: 'Never harm a Concord inspector or envoy. They walk your halls under the Open Threshold, and the Concord counts every scratch.',
  },
  {
    id: 'toll_limit',
    title: 'Fair Tolls Only',
    text: 'The threshold may be tolled, but not extortionately: no more than 180 seconds of continuous tolling, and no more than 60 DP collected in one tolling stretch.',
  },
  {
    id: 'no_desecration',
    title: 'No Desecration',
    text: 'The dead are returned to the surface, not used. Do not absorb corpses, and do not weave undeath into your combinations.',
  },
];

export interface StoryBeat {
  id: string;
  chapter: string;
  /** Whisper/log line. `{name}`-style placeholders are not used; keep literal. */
  text: string;
  memoryTag: string;
}

export const CHAPTERS = [
  'Chapter I — Bare Stone',
  'Chapter II — The Hill Notices',
  'Chapter III — The Concord Calls',
  'Chapter IV — Enforcement',
  'Chapter V — What the Concord Decides',
  'Epilogue',
] as const;

export const STORY_BEATS: Record<string, StoryBeat> = {
  tutorial_complete: {
    id: 'tutorial_complete',
    chapter: CHAPTERS[0],
    text: 'The practice alcove goes quiet, its lessons learned: dig, absorb, trap, speak, look, touch. The real dungeon is waiting, and it is yours.',
    memoryTag: 'tutorial_complete',
  },
  first_dig: {
    id: 'first_dig',
    chapter: CHAPTERS[0],
    text: 'The first wall gives. Somewhere above, a surveyor named Wren Halloway pauses over a map that does not yet have your hill on it.',
    memoryTag: 'first_dig',
  },
  core_moved_first: {
    id: 'core_moved_first',
    chapter: CHAPTERS[0],
    text: 'The core slides deeper, settling into the farthest room like a heart retreating from a ribcage. The old chamber is just a room now. It will always move to the back.',
    memoryTag: 'core_moved',
  },
  first_discovery: {
    id: 'first_discovery',
    chapter: CHAPTERS[0],
    text: 'The dungeon learns what it is made of. Knowledge, down here, is just another thing to combine.',
    memoryTag: 'first_element_discovered',
  },
  mana_hint_40: {
    id: 'mana_hint_40',
    chapter: CHAPTERS[0],
    text: 'Spent mana does not vanish; it seeps upward through the stone like warmth through a floor. Something above the hill is beginning to feel it.',
    memoryTag: 'mana_signal_rising',
  },
  mana_hint_55: {
    id: 'mana_hint_55',
    chapter: CHAPTERS[0],
    text: 'Wren Halloway\'s compass needle has started pointing at your hill. She is telling people. Surveyors always tell people.',
    memoryTag: 'surveyor_suspicious',
  },
  mana_hint_62: {
    id: 'mana_hint_62',
    chapter: CHAPTERS[0],
    text: 'Almost. The mana you have spent is a lantern lit under the hill, and the surface is about to look down. Spend a little more and there is no un-finding you.',
    memoryTag: 'discovery_imminent',
  },
  dungeon_discovered: {
    id: 'dungeon_discovered',
    chapter: CHAPTERS[1],
    text: 'Sixty-seven mana spent, and the hill gives you away. Wren Halloway drives a survey pin into the map and writes, in a careful hand: "Dungeon. New. Unregistered." Parties will come now — three to five at a time, the way the Concord teaches them.',
    memoryTag: 'dungeon_discovered',
  },
  first_party: {
    id: 'first_party',
    chapter: CHAPTERS[1],
    text: 'The first party comes down the path in Concord order: leader first, torch high, names announced to the dark like a courtesy. They have come to see what you are.',
    memoryTag: 'first_party_arrived',
  },
  first_kill: {
    id: 'first_kill',
    chapter: CHAPTERS[1],
    text: 'The first death is absorbed, and the dungeon is richer, and somewhere a name is crossed off a guild roster in red ink. The Concord keeps rosters. The Concord keeps everything.',
    memoryTag: 'first_kill',
  },
  kills_10: {
    id: 'kills_10',
    chapter: CHAPTERS[1],
    text: 'Ten dead. In a sunlit office, Seraphine Voss opens a fresh ledger and writes your dungeon\'s description on the first line. Her handwriting is terrifying. The page is headed: "Account to be settled."',
    memoryTag: 'seraphine_ledger_opened',
  },
  kills_15: {
    id: 'kills_15',
    chapter: CHAPTERS[2],
    text: 'Fifteen dead, and a sealed letter is left at your entrance, weighted with a brass key: "The Concord of the Open Threshold has taken an interest. An inspector will call at twenty. Prepare to be understood." The seal is Maud Vellum\'s.',
    memoryTag: 'concord_letter_received',
  },
  inspector_arrives: {
    id: 'inspector_arrives',
    chapter: CHAPTERS[2],
    text: 'Twenty dead, and she comes alone, unhurried, with a ledger chained at her waist and a brass key at her throat: Inspector-General Maud Vellum of the Concord of the Open Threshold. No party. No drawn weapon. Worse.',
    memoryTag: 'inspector_arrived',
  },
  inspector_rules: {
    id: 'inspector_rules',
    chapter: CHAPTERS[2],
    text: 'Maud Vellum reads the rules aloud to the stone, slowly, the way one reads to a child or a court: the way stays open; the fleeing go free; envoys are sacred; tolls stay fair; the dead are not used. "Break one," she says, "and we warn you. Break another, and Captain Brandt comes to unmake you. I would rather file you than bury you." Then she leaves, and the dungeon is registered.',
    memoryTag: 'guild_rules_known',
  },
  first_warning: {
    id: 'first_warning',
    chapter: CHAPTERS[3],
    text: 'A formal warning arrives by brass-key courier, sealed in Maud Vellum\'s hand: the breach is recorded, the rule is underlined twice. "Once is an education," the note says. "Twice is a decision."',
    memoryTag: 'guild_warning_received',
  },
  enforcement: {
    id: 'enforcement',
    chapter: CHAPTERS[3],
    text: 'Captain Iseult Brandt does not announce herself. Five Concord enforcers come down the path in silence, shields up, with one order between them: destroy the core. Maud Vellum\'s last line in the file reads: "It was warned."',
    memoryTag: 'enforcement_dispatched',
  },
  enforcement_repelled: {
    id: 'enforcement_repelled',
    chapter: CHAPTERS[4],
    text: 'The enforcement team is broken, and the hill goes very quiet. In her office, Maud Vellum stares at the report for a long time, then writes a new heading in the ledger: "Not a hole. A power. Negotiate accordingly." The Concord will be more careful — and so, perhaps, should you.',
    memoryTag: 'enforcement_repelled',
  },
  dungeon_level_up: {
    id: 'dungeon_level_up',
    chapter: CHAPTERS[1],
    text: 'The dungeon deepens a grade. Somewhere above, a clerk updates a table: parties sent against it will now be exactly this strong, in exactly this gear. The hill is being taken seriously.',
    memoryTag: 'dungeon_levelled',
  },
  boss_gate: {
    id: 'boss_gate',
    chapter: CHAPTERS[2],
    text: 'The stone below is ready to open, but tradition — and the Concord charter — demand an imposing room and a guardian at the stair first. Designate a boss room, deep and wide, and let the dungeon show what it has become.',
    memoryTag: 'boss_gate_required',
  },
  boss_designated: {
    id: 'boss_designated',
    chapter: CHAPTERS[2],
    text: 'The boss room takes its theme from everything the dungeon has done: its affinities, its keeper\'s habits, its kills, its combinations. The guardian stands in the dressing like a thesis statement.',
    memoryTag: 'boss_designated',
  },
  stair_down: {
    id: 'stair_down',
    chapter: CHAPTERS[3],
    text: 'The stair opens downward, past the guardian, into a landing no sunlight has ever graded. The core slides deeper at once. Parties will have to descend now — the exam has a second page.',
    memoryTag: 'stair_down_opened',
  },
  first_lore: {
    id: 'first_lore',
    chapter: CHAPTERS[1],
    text: 'The dead carry paperwork. The dungeon reads what fell with them — orders, letters, ledgers — and files it in the stone. Knowing what the surface thinks is a kind of armour.',
    memoryTag: 'first_lore_collected',
  },
  ending: {
    id: 'ending',
    chapter: CHAPTERS[5],
    text: 'Whatever the surface writes about this dungeon, the stone remembers the truth of it: a core that woke in bare rock and decided what to become.',
    memoryTag: 'story_ended',
  },
};

/**
 * Fire a story beat once: appends to beatsFired, whispers an event,
 * logs the line, tags memory, and advances the chapter (never back).
 * Returns true when the beat fired now.
 */
export function fireStoryBeat(state: GameState, beatId: string): boolean {
  const beat = STORY_BEATS[beatId];
  if (!beat) return false;
  if (!state.story) state.story = { chapter: CHAPTERS[0], beatsFired: [] };
  if (state.story.beatsFired.includes(beatId)) return false;
  state.story.beatsFired.push(beatId);

  const currentIdx = CHAPTERS.indexOf(state.story.chapter as (typeof CHAPTERS)[number]);
  const beatIdx = CHAPTERS.indexOf(beat.chapter as (typeof CHAPTERS)[number]);
  if (beatIdx > currentIdx) state.story.chapter = beat.chapter;

  if (!state.memoryTags.includes(beat.memoryTag)) {
    state.memoryTags.push(beat.memoryTag);
  }
  state.eventLog.push({ turn: state.turn, time: state.time, text: beat.text, kind: 'narrative' });
  if (state.eventLog.length > 300) {
    state.eventLog.splice(0, state.eventLog.length - 300);
  }
  state.recentEvents.push({
    time: state.time,
    type: 'story_beat',
    message: beat.text,
    data: { beatId, chapter: state.story.chapter },
  });
  if (state.recentEvents.length > 50) {
    state.recentEvents.splice(0, state.recentEvents.length - 50);
  }
  return true;
}
