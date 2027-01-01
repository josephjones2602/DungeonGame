/**
 * Content layer: the old writing earns its place as Choice cards.
 * The 100 storylets and 10 characters are reused verbatim — a raid
 * outcome draws a storylet from the fitting category and a speaker
 * from the cast; the player answers Feed / Spare / Bargain.
 */
import charactersJson from '../data/characters.json';
import chaotic from '../data/storylets/chaotic_combinations.json';
import climax from '../data/storylets/climax_endings.json';
import fourthWall from '../data/storylets/fourth_wall_suspicion.json';
import guild from '../data/storylets/guild_rumors_escalation.json';
import intrusion from '../data/storylets/intrusion_exploration.json';
import monsterLife from '../data/storylets/monster_life_boss.json';
import negotiation from '../data/storylets/negotiation_bluffing.json';
import mutation from '../data/storylets/playstyle_mutation.json';
import traps from '../data/storylets/traps_puzzles_ambush.json';
import type { ChoiceCard, DioramaState, RaidOutcome } from './diorama.js';

interface StoryletRow {
  storylet_id: string;
  title: string;
  scene_goal: string;
  default_effects: { events_summary_line: string };
}
interface CharacterRow {
  id: string;
  name: string;
  role: string;
  few_shot_lines: string[];
}

const STORYLETS: Record<string, StoryletRow[]> = {
  chaotic_combinations: chaotic as StoryletRow[],
  climax_endings: climax as StoryletRow[],
  fourth_wall_suspicion: fourthWall as StoryletRow[],
  guild_rumors_escalation: guild as StoryletRow[],
  intrusion_exploration: intrusion as StoryletRow[],
  monster_life_boss: monsterLife as StoryletRow[],
  negotiation_bluffing: negotiation as StoryletRow[],
  playstyle_mutation: mutation as StoryletRow[],
  traps_puzzles_ambush: traps as StoryletRow[],
};
const CHARACTERS = charactersJson as CharacterRow[];

export const STORYLET_COUNT = Object.values(STORYLETS).reduce((s, rows) => s + rows.length, 0);
export const CHARACTER_COUNT = CHARACTERS.length;

const OUTCOME_CATEGORIES: Record<RaidOutcome, string[]> = {
  wiped: ['traps_puzzles_ambush', 'monster_life_boss', 'guild_rumors_escalation'],
  fled: ['intrusion_exploration', 'negotiation_bluffing', 'fourth_wall_suspicion'],
  tolled: ['negotiation_bluffing', 'guild_rumors_escalation', 'chaotic_combinations'],
  core: ['climax_endings', 'playstyle_mutation', 'monster_life_boss'],
};

function hashPick(seed: number, salt: number, length: number): number {
  let h = (seed ^ Math.imul(salt + 1, 2654435761)) | 0;
  h = Math.imul(h ^ (h >>> 15), 2246822519);
  return Math.abs(h) % length;
}

export function choiceForRaid(state: DioramaState, outcome: RaidOutcome): ChoiceCard {
  const categories = OUTCOME_CATEGORIES[outcome];
  const category = categories[
    hashPick(state.seed, state.raidNumber * 3, categories.length)
  ] as string;
  const rows = STORYLETS[category] as StoryletRow[];
  const storylet = rows[hashPick(state.seed, state.raidNumber * 7 + 1, rows.length)] as StoryletRow;
  const speaker =
    outcome === 'core' && state.reputation <= -30
      ? (CHARACTERS.find((c) => c.id === 'seraphine_voss') ?? CHARACTERS[0])
      : CHARACTERS[hashPick(state.seed, state.raidNumber * 13 + 2, CHARACTERS.length)];
  const character = speaker as CharacterRow;
  const line =
    character.few_shot_lines[
      hashPick(state.seed, state.raidNumber * 17 + 3, character.few_shot_lines.length)
    ];
  const outcomeLine =
    outcome === 'wiped'
      ? 'No one walked out.'
      : outcome === 'fled'
        ? 'They ran, and they will talk.'
        : outcome === 'tolled'
          ? 'Coin changed hands. No blood.'
          : 'They touched the Core and lived to brag.';
  return {
    title: storylet.title,
    body: `${outcomeLine} ${storylet.scene_goal} ${storylet.default_effects.events_summary_line}`,
    speaker: `${character.name}, ${character.role}: “${line}”`,
    outcome,
  };
}
