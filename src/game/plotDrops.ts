/**
 * Plot drops: every dead adventurer has a 30% chance to drop a plot
 * fragment where they fell — Concord orders, inspector foreshadowing,
 * guild paperwork, named backstory. The dungeon reads it by clicking
 * the drop (manipulate kind 'drop') and keeps it in the lore
 * collection, party name/threat/strength attached, so the ledger
 * remembers exactly who carried each truth down.
 *
 * Selection is progression-aware (fragments unlock by dungeon level
 * and kill count) and never repeats a fragment until the eligible
 * pool is exhausted; only then may fragments recur.
 */

export const PLOT_DROP_CHANCE = 0.3;

/**
 * Share of successful plot drops that arrive as adventurer letters
 * (addressed using the dungeon's active title / village / nemesis)
 * instead of a lore fragment. Overall letter chance per eligible
 * death is PLOT_DROP_CHANCE * LETTER_SHARE_OF_DROPS.
 */
export const LETTER_SHARE_OF_DROPS = 0.35;

export interface PlotFragment {
  id: string;
  /** Physical item name lying in the room. */
  name: string;
  title: string;
  text: string;
  /** Earliest dungeon level this fragment can drop at. */
  minLevel: number;
  /** Earliest kill count this fragment can drop at. */
  minKills: number;
}

export const PLOT_FRAGMENTS: PlotFragment[] = [
  {
    id: 'survey_pin',
    name: "Surveyor's Notebook",
    title: "Wren Halloway's Margin",
    text: '"Pin 41. Hill, unregistered, warm through the glove. Compass swings like it\'s lying. If I don\'t come back, the pin was right and the pay was short." The writing shrinks toward the end, as if the page were listening.',
    minLevel: 1,
    minKills: 0,
  },
  {
    id: 'party_contract',
    name: 'Party Contract',
    title: 'Standard Delving Contract',
    text: 'Clause 9: "The Concord is not liable for dungeons that rearrange themselves, whisper, or learn." Clause 10 is blank but for a ruled space labelled: "What it wanted." Somebody has started to write in it twice.',
    minLevel: 1,
    minKills: 0,
  },
  {
    id: 'torch_ledger',
    name: 'Torch Ledger',
    title: 'Accounts of the Torchbearer',
    text: 'Torches in: twelve. Torches out: still being counted. Pitch, rope, one singed glove, charged to the party. A later hand: "It watches the flames. Bring fewer. Bring better."',
    minLevel: 1,
    minKills: 0,
  },
  {
    id: 'mothers_letter',
    name: 'Unsent Letter',
    title: 'To Mother, Unsent',
    text: "\"Dear Ma — pay is good, hill is only a hill, don't let Father sell the good boots. Sword fits now. Tell June I'll be home for the christening, and don't tell her I said that until I'm through the door.\" Folded four times, the way people fold letters they mean to hand over themselves.",
    minLevel: 1,
    minKills: 1,
  },
  {
    id: 'concord_orders_early',
    name: 'Sealed Concord Orders',
    title: 'Orders: Observe and Report',
    text: '"Do not engage the core. Count rooms. Note what it builds, what it spares, what it cannot leave alone. The Concord files dungeons by their habits, and habits do not lie as well as people."',
    minLevel: 1,
    minKills: 3,
  },
  {
    id: 'roster_red_ink',
    name: 'Guild Roster Page',
    title: 'Roster, Amended in Red',
    text: 'Names crossed out in red, each with a date, a depth, and a sum still owed to somebody. The last line is not a name. It reads: "The one under the hill. Account open."',
    minLevel: 2,
    minKills: 5,
  },
  {
    id: 'seraphine_ledger',
    name: 'Ledger Extract',
    title: 'Seraphine Voss, First Page',
    text: '"Dungeon, new, unregistered. Acquisitive. Theatrical. Kills like it is learning the trade. Recommendation: do not send poets, debtors, or anyone\'s youngest." Seraphine Voss writes like a locked door.',
    minLevel: 2,
    minKills: 8,
  },
  {
    id: 'brass_key_sketch',
    name: 'Sketch of a Brass Key',
    title: 'The Key at Her Throat',
    text: 'A careful sketch of a brass key, annotated in a shaking hand: "Inspector\'s key. Opens any Concord lock. Opens nothing else, she says. She says it the way other people say: try."',
    minLevel: 2,
    minKills: 10,
  },
  {
    id: 'inspector_foreshadow',
    name: "Courier's Warning",
    title: 'She Counts to Twenty',
    text: '"Maud Vellum audits at twenty dead. Not nineteen. Not twenty-one. Twenty, the way rent comes due. If your dungeon is near the number, stop digging and decide what you are."',
    minLevel: 3,
    minKills: 12,
  },
  {
    id: 'concord_rules_draft',
    name: 'Draft of the Rules',
    title: 'The Concord, Drafting',
    text: 'Five rules, crossed out and rewritten eleven times, coffee rings over the fair copy. In the margin: "A dungeon that can read these is a citizen or a catastrophe. The rules are how we find out which, cheaply."',
    minLevel: 3,
    minKills: 15,
  },
  {
    id: 'brandt_orders',
    name: 'Enforcement Standing Orders',
    title: "Captain Brandt's Standing Orders",
    text: '"On second breach: enter in silence, shields up, core first. No bargaining with the walls. The walls have read the file, and the file is not kind." Signed: I. Brandt, Captain. The ink is dry. The hand never shook.',
    minLevel: 3,
    minKills: 18,
  },
  {
    id: 'named_backstory_pell',
    name: "Scout's Map",
    title: "Pell's Map of Everywhere Else",
    text: 'Pell the scout has mapped forty dungeons for pay and two for spite. Yours is the only one in pencil, erased and redrawn, thumb-worn at the heart: "It moves the heart. Aim where it will be."',
    minLevel: 2,
    minKills: 2,
  },
  {
    id: 'named_backstory_marta',
    name: "Shieldbearer's Vow",
    title: "Marta's Vow",
    text: '"I carry the door so the rest can run through it. That is the whole job. That is enough job." Marta\'s shield is older than the guild and patched with somebody else\'s coin. The dents spell nothing. She checked, on a slow night.',
    minLevel: 2,
    minKills: 2,
  },
  {
    id: 'named_backstory_ivo',
    name: "Battle-Mage's Thesis",
    title: "Ivo's Unfinished Thesis",
    text: '"A dungeon core is a spell that learned to want things, and wanting is a kind of hunger with a memory. Chapter four will prove—" Chapter four is a scorch mark, shaped almost like a door. The thesis fees were never refunded.',
    minLevel: 3,
    minKills: 6,
  },
  {
    id: 'deep_survey',
    name: 'Deep Survey Soundings',
    title: 'Soundings Below the Hill',
    text: 'Echo soundings from the surface, taken at dawn when the hill is quietest: "Void below void. Something is building downward and the stone is making room for it. Recommend: a boss, a stair, and better pay."',
    minLevel: 4,
    minKills: 10,
  },
  {
    id: 'floor_charter',
    name: 'Concord Floor Charter',
    title: 'On Second Floors',
    text: '"A dungeon may dig a second floor when it is strong enough to be graded on it. It will set a guardian at the stair, as is traditional. The guardian is graded too. So are the parties. Nobody tells the parties."',
    minLevel: 4,
    minKills: 10,
  },
  {
    id: 'boss_tradition',
    name: "Delver's Almanac Page",
    title: 'The Guardian Tradition',
    text: '"Every proper dungeon keeps an imposing room and a themed guardian before the stair down. Parties budget for it: rope, oil, a spare shield, one good meal the night before. Some bring gifts. The gifts are budgeted too."',
    minLevel: 5,
    minKills: 15,
  },
  {
    id: 'threat_grading',
    name: 'Threat Grading Table',
    title: 'How Parties Are Graded',
    text: 'A table matching dungeon level to party threat, gear, and pay, with a column for expected losses nobody reads aloud. Your row is circled: "Send exactly this strong. No stronger. It is learning from the strong ones."',
    minLevel: 3,
    minKills: 5,
  },
  {
    id: 'resonance_warning',
    name: 'Behavioural Annex',
    title: 'Annex: It Notices Habits',
    text: '"Field reports agree: it answers what its keeper does over and over — staring, jumping, hoarding, sparing. Habits become architecture. Architecture becomes evidence. Mind what you repeat down there."',
    minLevel: 3,
    minKills: 8,
  },
  {
    id: 'rival_dungeon_note',
    name: 'Rival Dungeon Warning',
    title: 'The Other Core',
    text: '"Soundings suggest a second core in the deep rock, older and ruder, with older debts. If the walls break into somebody else\'s halls, withdraw and report. Cores hold grudges the way guilds hold paper: professionally, and forever."',
    minLevel: 4,
    minKills: 12,
  },
  {
    id: 'core_migration_study',
    name: 'Core Migration Study',
    title: 'The Heart Retreats',
    text: '"Every excavation, the core reseats in the farthest room. Not cowardice. Anatomy. A dungeon\'s heart sits at the back of whatever it has become, and the back keeps moving."',
    minLevel: 2,
    minKills: 4,
  },
  {
    id: 'depth_editing_note',
    name: "Delver's Field Note",
    title: 'Deeper Than Us',
    text: '"It can only reshape rooms deeper than the deepest of us. So we spread out, shallow rooms freeze, and where we stand is what it cannot change. Remember that when your legs are tired. Stand anyway."',
    minLevel: 2,
    minKills: 4,
  },
  {
    id: 'vellum_personal',
    name: "Maud Vellum's Calling Card",
    title: "The Inspector's Card",
    text: 'Heavy card, brass-edged, faintly warm: "M. Vellum, Inspector-General. I would rather file you than bury you." On the back, in pencil, small: "It reads. Interesting. Adjust the fee."',
    minLevel: 5,
    minKills: 20,
  },
  {
    id: 'second_floor_orders',
    name: 'Sealed Orders, Deep',
    title: 'Orders: The Stair',
    text: '"If it opens a second floor, the grading changes and the pay changes with it. Parties will descend past the guardian in Concord order. Whoever reads this: the stair is the exam. Eat first. Study."',
    minLevel: 5,
    minKills: 20,
  },
];

/**
 * Pick the next plot fragment: progression-eligible and not yet used
 * (by title) if any remain; then eligible repeats; then any unused;
 * then the whole pool. `roll` is a [0,1) random value.
 */
export function pickPlotFragment(
  usedTitles: ReadonlySet<string>,
  dungeonLevel: number,
  killCount: number,
  roll: number,
): PlotFragment {
  const eligible = PLOT_FRAGMENTS.filter(
    (f) => dungeonLevel >= f.minLevel && killCount >= f.minKills,
  );
  const tiers = [
    eligible.filter((f) => !usedTitles.has(f.title)),
    PLOT_FRAGMENTS.filter((f) => !usedTitles.has(f.title)),
    eligible,
    PLOT_FRAGMENTS,
  ];
  const pool = tiers.find((t) => t.length > 0) ?? PLOT_FRAGMENTS;
  return pool[Math.min(pool.length - 1, Math.floor(roll * pool.length))];
}
