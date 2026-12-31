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
    text: 'Do not keep the entrance gate locked more than 90 seconds at a stretch. Defend yourself if you must. You may not seal the road and keep whoever is inside.',
  },
  {
    id: 'fleeing_mercy',
    title: 'Mercy for the Fleeing',
    text: 'Whoever breaks and runs goes free. Kill a fleeing adventurer — trap, monster, or your own will — and the Concord calls it murder, not defense.',
  },
  {
    id: 'envoy_sanctity',
    title: 'Envoys Are Sacred',
    text: 'Never harm a Concord inspector or envoy. They walk your halls under the Open Threshold. We count scratches. We bill for them.',
  },
  {
    id: 'toll_limit',
    title: 'Fair Tolls Only',
    text: 'Toll the threshold if you like. Not past 180 seconds at a stretch, and not past 60 Dread in one stretch. Greed is permitted. Extortion is filed.',
  },
  {
    id: 'no_desecration',
    title: 'No Desecration',
    text: 'The dead go back to the surface. Do not absorb corpses. Do not weave undeath into your combinations. Families pay for bodies, and we collect.',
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
    text: 'The practice alcove goes quiet. Dig, absorb, trap, speak, look, touch — learned. The real hill is waiting, and nobody up there knows your name yet.',
    memoryTag: 'tutorial_complete',
  },
  first_dig: {
    id: 'first_dig',
    chapter: CHAPTERS[0],
    text: 'The first wall gives, grit in the teeth of the dark. Above, Wren Halloway bends over a map with no hill marked where yours is.',
    memoryTag: 'first_dig',
  },
  core_moved_first: {
    id: 'core_moved_first',
    chapter: CHAPTERS[0],
    text: 'The core slides deeper, into the farthest room, like a heart pulling back from the ribs. The old chamber is only a room now. It will always move to the back.',
    memoryTag: 'core_moved',
  },
  first_discovery: {
    id: 'first_discovery',
    chapter: CHAPTERS[0],
    text: 'The dungeon learns what it is made of. Down here knowledge is not wisdom. It is ingredients.',
    memoryTag: 'first_element_discovered',
  },
  mana_hint_40: {
    id: 'mana_hint_40',
    chapter: CHAPTERS[0],
    text: 'Spent mana does not vanish. It seeps up through the stone, warm as a floor over a kitchen. Something above is starting to feel it through their boots.',
    memoryTag: 'mana_signal_rising',
  },
  mana_hint_55: {
    id: 'mana_hint_55',
    chapter: CHAPTERS[0],
    text: "Wren Halloway's compass has taken to pointing at your hill. She has started telling people. Surveyors get paid by the telling.",
    memoryTag: 'surveyor_suspicious',
  },
  mana_hint_62: {
    id: 'mana_hint_62',
    chapter: CHAPTERS[0],
    text: 'Nearly there. Every mana spent is a lantern lit under the hill. Spend a little more and the surface looks down — and there is no un-finding you.',
    memoryTag: 'discovery_imminent',
  },
  dungeon_discovered: {
    id: 'dungeon_discovered',
    chapter: CHAPTERS[1],
    text: 'Sixty-seven mana spent, and the hill gives you away. Wren Halloway drives a pin into the map and writes, careful as a debt: "Dungeon. New. Unregistered." Parties come now, three to five at a time, the way the Concord teaches them.',
    memoryTag: 'dungeon_discovered',
  },
  first_party: {
    id: 'first_party',
    chapter: CHAPTERS[1],
    text: 'The first party comes down the path in Concord order. Leader first. Torch high. Names called into the dark, polite as knocking. They have come to see what you are worth.',
    memoryTag: 'first_party_arrived',
  },
  first_kill: {
    id: 'first_kill',
    chapter: CHAPTERS[1],
    text: 'The first death feeds the stone, and the dungeon is richer for it. Above, a name comes off a guild roster in red ink. Somebody still owes that name money. The Concord keeps rosters. The Concord keeps everything.',
    memoryTag: 'first_kill',
  },
  kills_10: {
    id: 'kills_10',
    chapter: CHAPTERS[1],
    text: 'Ten dead. In a sunlit office, Seraphine Voss opens a fresh ledger and writes your description on the first line, hand steady as a locked door. The page is headed: "Account to be settled."',
    memoryTag: 'seraphine_ledger_opened',
  },
  kills_15: {
    id: 'kills_15',
    chapter: CHAPTERS[2],
    text: 'Fifteen dead. A sealed letter waits at your entrance, weighted with a brass key: "The Concord of the Open Threshold has taken an interest. An inspector will call at twenty. Prepare to be understood." The seal is Maud Vellum\'s.',
    memoryTag: 'concord_letter_received',
  },
  inspector_arrives: {
    id: 'inspector_arrives',
    chapter: CHAPTERS[2],
    text: 'Twenty dead, and she comes alone. Unhurried. Ledger chained at her waist, brass key at her throat. Inspector-General Maud Vellum, of the Concord of the Open Threshold. No party. No drawn weapon. Worse.',
    memoryTag: 'inspector_arrived',
  },
  inspector_rules: {
    id: 'inspector_rules',
    chapter: CHAPTERS[2],
    text: 'Maud Vellum reads the rules to the stone, slow, the way you read to a court: the way stays open; the fleeing go free; envoys are sacred; tolls stay fair; the dead are not used. "Break one and we warn you. Break another and Captain Brandt comes to unmake you. I would rather file you than bury you." She leaves. You are registered now.',
    memoryTag: 'guild_rules_known',
  },
  first_warning: {
    id: 'first_warning',
    chapter: CHAPTERS[3],
    text: 'A warning arrives by brass-key courier, in Maud Vellum\'s hand. The breach is recorded. The rule is underlined twice. "Once is an education," the note says. "Twice is a decision. Decisions get answered."',
    memoryTag: 'guild_warning_received',
  },
  enforcement: {
    id: 'enforcement',
    chapter: CHAPTERS[3],
    text: 'Captain Iseult Brandt does not announce herself. Five enforcers come down the path in silence, shields up, one order between them: break the core. The last line in Maud Vellum\'s file reads: "It was warned."',
    memoryTag: 'enforcement_dispatched',
  },
  enforcement_repelled: {
    id: 'enforcement_repelled',
    chapter: CHAPTERS[4],
    text: 'The enforcement team is broken, and the hill goes quiet as a held tongue. Maud Vellum reads the report twice, then writes a new heading in the ledger: "Not a hole. A power. Negotiate accordingly." The Concord will be more careful. So should you.',
    memoryTag: 'enforcement_repelled',
  },
  dungeon_level_up: {
    id: 'dungeon_level_up',
    chapter: CHAPTERS[1],
    text: 'The dungeon deepens a grade. Above, a clerk amends a table in wet ink: parties sent down will now be exactly this strong, in exactly this gear, at exactly this pay. You are being taken seriously. It costs more.',
    memoryTag: 'dungeon_levelled',
  },
  boss_gate: {
    id: 'boss_gate',
    chapter: CHAPTERS[2],
    text: 'The stone below is ready to open. Tradition — and the Concord charter — want an imposing room and a guardian at the stair first. Designate a boss room, deep and wide. Show them what you have become.',
    memoryTag: 'boss_gate_required',
  },
  boss_designated: {
    id: 'boss_designated',
    chapter: CHAPTERS[2],
    text: "The boss room takes its shape from everything you have done: your affinities, your keeper's habits, your kills, your combinations. The guardian stands in it like a signature.",
    memoryTag: 'boss_designated',
  },
  stair_down: {
    id: 'stair_down',
    chapter: CHAPTERS[3],
    text: 'The stair opens past the guardian, down to a landing no sunlight has ever reached. The core slides deeper at once. Parties descend now. The exam has a second page, and the ink is worse.',
    memoryTag: 'stair_down_opened',
  },
  first_lore: {
    id: 'first_lore',
    chapter: CHAPTERS[1],
    text: 'The dead carry paperwork: orders, letters, ledgers, debts. The dungeon reads what fell with them and files it in the stone. Knowing what the surface thinks of you is a kind of armor.',
    memoryTag: 'first_lore_collected',
  },
  ending: {
    id: 'ending',
    chapter: CHAPTERS[5],
    text: 'Whatever the surface writes about this place, the stone keeps its own account: a core that woke in bare rock, hungry and patient, and decided what to become.',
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
