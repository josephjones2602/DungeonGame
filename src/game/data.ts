/**
 * Loads the authored content (owned by the data agent) into typed arrays.
 * tsconfig has resolveJsonModule: true, so plain default JSON imports work;
 * the casts bridge JSON's widened string types to the contract types.
 */
import charactersJson from '../data/characters.json';
import chaoticCombinations from '../data/storylets/chaotic_combinations.json';
import climaxEndings from '../data/storylets/climax_endings.json';
import fourthWallSuspicion from '../data/storylets/fourth_wall_suspicion.json';
import guildRumorsEscalation from '../data/storylets/guild_rumors_escalation.json';
import intrusionExploration from '../data/storylets/intrusion_exploration.json';
import monsterLifeBoss from '../data/storylets/monster_life_boss.json';
import negotiationBluffing from '../data/storylets/negotiation_bluffing.json';
import playstyleMutation from '../data/storylets/playstyle_mutation.json';
import trapsPuzzlesAmbush from '../data/storylets/traps_puzzles_ambush.json';
import type { CharacterDef, Storylet } from './types';

export const CHARACTERS: CharacterDef[] = charactersJson as unknown as CharacterDef[];

export const STORYLETS: Storylet[] = [
  ...(intrusionExploration as unknown as Storylet[]),
  ...(trapsPuzzlesAmbush as unknown as Storylet[]),
  ...(negotiationBluffing as unknown as Storylet[]),
  ...(monsterLifeBoss as unknown as Storylet[]),
  ...(chaoticCombinations as unknown as Storylet[]),
  ...(playstyleMutation as unknown as Storylet[]),
  ...(guildRumorsEscalation as unknown as Storylet[]),
  ...(fourthWallSuspicion as unknown as Storylet[]),
  ...(climaxEndings as unknown as Storylet[]),
];
