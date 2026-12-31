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
    text: '"Pin 41: hill, unregistered, warm. Compass behaves badly. If I do not come back, the pin was right." The handwriting gets smaller toward the end, as if the page were listening.',
    minLevel: 1,
    minKills: 0,
  },
  {
    id: 'party_contract',
    name: 'Party Contract',
    title: 'Standard Delving Contract',
    text: 'Clause 9: "The Concord is not liable for dungeons that rearrange themselves, whisper, or learn." Clause 10 is blank except for a space labelled: "What it wanted."',
    minLevel: 1,
    minKills: 0,
  },
  {
    id: 'torch_ledger',
    name: 'Torch Ledger',
    title: 'Accounts of the Torchbearer',
    text: 'Torches in: twelve. Torches out: still being counted. A later hand adds: "It watches the flames. Bring fewer, or bring better ones."',
    minLevel: 1,
    minKills: 0,
  },
  {
    id: 'mothers_letter',
    name: 'Unsent Letter',
    title: 'To Mother, Unsent',
    text: '"The pay is good and the hill is only a hill. Tell Father the sword fits now." It was folded four times, the way people fold things they mean to deliver personally.',
    minLevel: 1,
    minKills: 1,
  },
  {
    id: 'concord_orders_early',
    name: 'Sealed Concord Orders',
    title: 'Orders: Observe and Report',
    text: '"Do not engage the core. Count the rooms. Note what it builds, what it spares, what it cannot resist touching. The Concord files dungeons by their habits."',
    minLevel: 1,
    minKills: 3,
  },
  {
    id: 'roster_red_ink',
    name: 'Guild Roster Page',
    title: 'Roster, Amended in Red',
    text: 'Names crossed out in red ink, each with a date and a depth. The last line is not a name but a description: "The one under the hill. Account open."',
    minLevel: 2,
    minKills: 5,
  },
  {
    id: 'seraphine_ledger',
    name: 'Ledger Extract',
    title: 'Seraphine Voss, First Page',
    text: '"Dungeon, new, unregistered. Behaviour: acquisitive. Temperament: theatrical. Recommendation: do not send poets." Seraphine Voss writes like a locked door.',
    minLevel: 2,
    minKills: 8,
  },
  {
    id: 'brass_key_sketch',
    name: 'Sketch of a Brass Key',
    title: 'The Key at Her Throat',
    text: 'A careful sketch of a brass key, annotated: "Inspector\'s key. Opens any Concord lock. Opens nothing else, she says. She says it the way other people say: try."',
    minLevel: 2,
    minKills: 10,
  },
  {
    id: 'inspector_foreshadow',
    name: "Courier's Warning",
    title: 'She Counts to Twenty',
    text: '"Maud Vellum audits at twenty dead. Not nineteen, not twenty-one. If your dungeon is near the number, stop digging and start deciding what you are."',
    minLevel: 3,
    minKills: 12,
  },
  {
    id: 'concord_rules_draft',
    name: 'Draft of the Rules',
    title: 'The Concord, Drafting',
    text: 'Five rules, crossed out and rewritten eleven times. In the margin: "A dungeon that can read these is a citizen or a catastrophe. The rules are how we find out which."',
    minLevel: 3,
    minKills: 15,
  },
  {
    id: 'brandt_orders',
    name: 'Enforcement Standing Orders',
    title: "Captain Brandt's Standing Orders",
    text: '"On second breach: enter in silence, shields up, core first. Do not bargain with the walls. The walls have read the file." Signed: I. Brandt, Captain.',
    minLevel: 3,
    minKills: 18,
  },
  {
    id: 'named_backstory_pell',
    name: "Scout's Map",
    title: "Pell's Map of Everywhere Else",
    text: 'Pell the scout has mapped forty dungeons. Yours is the only one drawn in pencil, erased and redrawn, with a note: "It moves the heart. Aim where it will be."',
    minLevel: 2,
    minKills: 2,
  },
  {
    id: 'named_backstory_marta',
    name: "Shieldbearer's Vow",
    title: "Marta's Vow",
    text: '"I carry the door so others can run through it." Marta\'s shield is older than the guild. The dents spell nothing; she checked.',
    minLevel: 2,
    minKills: 2,
  },
  {
    id: 'named_backstory_ivo',
    name: "Battle-Mage's Thesis",
    title: "Ivo's Unfinished Thesis",
    text: '"A dungeon core is a spell that learned to want things. Chapter four will prove—" Chapter four is a scorch mark shaped almost like a door.',
    minLevel: 3,
    minKills: 6,
  },
  {
    id: 'deep_survey',
    name: 'Deep Survey Soundings',
    title: 'Soundings Below the Hill',
    text: 'Echo soundings, taken from the surface: "Void below void. Something down there is building downward, and the stone is making room. Recommend: a boss, a stair, a reckoning."',
    minLevel: 4,
    minKills: 10,
  },
  {
    id: 'floor_charter',
    name: 'Concord Floor Charter',
    title: 'On Second Floors',
    text: '"A dungeon may dig a second floor when it is strong enough to be graded on it. It will set a guardian at the stair, as is traditional. The guardian is graded too."',
    minLevel: 4,
    minKills: 10,
  },
  {
    id: 'boss_tradition',
    name: "Delver's Almanac Page",
    title: 'The Guardian Tradition',
    text: '"Every proper dungeon keeps an imposing room and a themed guardian before the stair down. Parties budget for it. Some parties bring gifts. The gifts are also budgeted."',
    minLevel: 5,
    minKills: 15,
  },
  {
    id: 'threat_grading',
    name: 'Threat Grading Table',
    title: 'How Parties Are Graded',
    text: 'A table matching dungeon level to party threat, gear, and pay. Your row is circled. Someone has written beside it: "Send exactly this strong. No stronger. It is learning."',
    minLevel: 3,
    minKills: 5,
  },
  {
    id: 'resonance_warning',
    name: 'Behavioural Annex',
    title: 'Annex: It Notices Habits',
    text: '"Field reports agree: the dungeon responds to what its keeper repeatedly does — staring, jumping, hoarding, sparing. Habits become architecture. Architecture becomes evidence."',
    minLevel: 3,
    minKills: 8,
  },
  {
    id: 'rival_dungeon_note',
    name: 'Rival Dungeon Warning',
    title: 'The Other Core',
    text: '"Soundings suggest a second core in the deep rock, older and ruder. If the walls ever break into somebody else\'s halls, withdraw. Cores hold grudges professionally."',
    minLevel: 4,
    minKills: 12,
  },
  {
    id: 'core_migration_study',
    name: 'Core Migration Study',
    title: 'The Heart Retreats',
    text: '"Each excavation, the core reseats in the farthest room. It is not cowardice; it is anatomy. A dungeon\'s heart is always at the back of whatever it has become."',
    minLevel: 2,
    minKills: 4,
  },
  {
    id: 'depth_editing_note',
    name: "Delver's Field Note",
    title: 'Deeper Than Us',
    text: '"It can only reshape rooms deeper than the deepest of us. So we spread out, and the shallow rooms freeze. Remember: where we stand is what it cannot change."',
    minLevel: 2,
    minKills: 4,
  },
  {
    id: 'vellum_personal',
    name: "Maud Vellum's Calling Card",
    title: "The Inspector's Card",
    text: 'Heavy card, brass-edged: "M. Vellum, Inspector-General. I would rather file you than bury you." On the back, in pencil: "It reads. Interesting."',
    minLevel: 5,
    minKills: 20,
  },
  {
    id: 'second_floor_orders',
    name: 'Sealed Orders, Deep',
    title: 'Orders: The Stair',
    text: '"If it opens a second floor, the grading changes. Parties will descend past the guardian in Concord order. Whoever reads this: the stair is the exam. Study."',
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
