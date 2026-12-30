/**
 * Storylet selection + character weighting + ContextPacket construction.
 * Pure functions over GameState; the engine owns mutation.
 */
import { storyletResonanceMultiplier } from './resonance';
import type { CharacterDef, ContextPacket, GameState, Intruder, Storylet } from './types';
import { AFFINITIES } from './types';

export function isStoryletEligible(
  storylet: Storylet,
  state: GameState,
  firedAt: Map<string, number>,
): boolean {
  const lastFired = firedAt.get(storylet.storylet_id);
  if (lastFired !== undefined) {
    if (!storylet.repeatable) return false;
    if (state.turn - lastFired < storylet.cooldown) return false;
  }
  const c = storylet.conditions ?? {};
  if (c.minTurn !== undefined && state.turn < c.minTurn) return false;
  if (c.maxTurn !== undefined && state.turn > c.maxTurn) return false;
  if (c.minThreat !== undefined && state.threat < c.minThreat) return false;
  if (c.maxThreat !== undefined && state.threat > c.maxThreat) return false;
  if (c.minInfamy !== undefined && state.infamy < c.minInfamy) return false;
  if (c.affinities) {
    for (const [key, min] of Object.entries(c.affinities)) {
      const value = state.affinities[key as keyof GameState['affinities']];
      if (value === undefined || value < (min ?? 0)) return false;
    }
  }
  if (c.requiredTags?.some((t) => !state.memoryTags.includes(t))) return false;
  if (c.forbiddenTags?.some((t) => state.memoryTags.includes(t))) return false;
  if (c.characterIds && c.characterIds.length > 0) {
    const present = new Set(state.intruders.filter((i) => i.alive).map((i) => i.characterId));
    if (state.activeCharacterId) present.add(state.activeCharacterId);
    if (!c.characterIds.some((id) => present.has(id))) return false;
  }
  if (c.roomKinds && c.roomKinds.length > 0) {
    if (!c.roomKinds.some((kind) => state.rooms.some((r) => r.kind === kind))) return false;
  }
  if (c.minMonsters !== undefined && state.monsters.filter((m) => m.alive).length < c.minMonsters)
    return false;
  if (c.minRooms !== undefined && state.rooms.length < c.minRooms) return false;
  if (c.minKills !== undefined && state.stats.kills < c.minKills) return false;
  return true;
}

export function eligibleStorylets(
  storylets: Storylet[],
  state: GameState,
  firedAt: Map<string, number>,
): Storylet[] {
  return storylets.filter((s) => isStoryletEligible(s, state, firedAt));
}

/** Priority-weighted pick. rng must return [0, 1). */
export function pickStorylet(
  storylets: Storylet[],
  state: GameState,
  firedAt: Map<string, number>,
  rng: () => number,
): Storylet | null {
  const eligible = eligibleStorylets(storylets, state, firedAt);
  if (eligible.length === 0) return null;
  // Resonance: storylets matching the player's top habits weigh more.
  const weights = eligible.map(
    (s) => Math.max(1, s.priority) * storyletResonanceMultiplier(s, state.resonance),
  );
  const total = weights.reduce((a, b) => a + b, 0);
  let roll = rng() * total;
  for (let i = 0; i < eligible.length; i++) {
    roll -= weights[i];
    if (roll < 0) return eligible[i];
  }
  return eligible[eligible.length - 1];
}

/**
 * Base weight plus every appearance modifier whose condition holds.
 * Floored at 0; dead characters never appear.
 */
export function characterWeight(character: CharacterDef, state: GameState): number {
  if (!character.alive) return 0;
  let weight = character.base_weight;
  for (const mod of character.appearance_modifiers ?? []) {
    let holds = false;
    switch (mod.type) {
      case 'affinity': {
        const value = mod.key
          ? state.affinities[mod.key as keyof GameState['affinities']]
          : undefined;
        holds = value !== undefined && value >= (mod.threshold ?? 1);
        break;
      }
      case 'tag':
        holds = mod.key !== undefined && state.memoryTags.includes(mod.key);
        break;
      case 'room':
        holds = mod.key !== undefined && state.rooms.some((r) => r.kind === mod.key);
        break;
      case 'threat':
        holds = state.threat >= (mod.threshold ?? 1);
        break;
      case 'kills':
        holds = state.stats.kills >= (mod.threshold ?? 1);
        break;
      case 'infamy':
        holds = state.infamy >= (mod.threshold ?? 1);
        break;
      case 'monsters':
        holds = state.monsters.filter((m) => m.alive).length >= (mod.threshold ?? 1);
        break;
    }
    if (holds) weight += mod.delta;
  }
  return Math.max(0, weight);
}

export function pickCharacter(
  characters: CharacterDef[],
  state: GameState,
  rng: () => number,
): CharacterDef | null {
  const weighted = characters
    .map((c) => ({ c, w: characterWeight(c, state) }))
    .filter((x) => x.w > 0);
  if (weighted.length === 0) return null;
  const total = weighted.reduce((s, x) => s + x.w, 0);
  let roll = rng() * total;
  for (const { c, w } of weighted) {
    roll -= w;
    if (roll < 0) return c;
  }
  return weighted[weighted.length - 1].c;
}

export function dominantAffinity(state: GameState): string {
  let best: string = AFFINITIES[0];
  let bestValue = -Infinity;
  for (const key of AFFINITIES) {
    if (state.affinities[key] > bestValue) {
      bestValue = state.affinities[key];
      best = key;
    }
  }
  return best;
}

function factValue(
  key: string,
  state: GameState,
  character: CharacterDef | null,
  intruder: Intruder | null,
): string | number | boolean {
  const aliveMonsters = state.monsters.filter((m) => m.alive);
  const aliveIntruders = state.intruders.filter((i) => i.alive);
  switch (key) {
    case 'turn':
      return state.turn;
    case 'mana':
      return state.mana;
    case 'mana_emission':
      return Math.round((state.manaEmission ?? 0) * 10) / 10;
    case 'discovered_elements':
      return state.discoveredElements?.join(', ') || 'none';
    case 'dp':
    case 'dungeon_points':
      return state.dp;
    case 'threat':
      return state.threat;
    case 'infamy':
      return state.infamy;
    case 'core_hp':
      return state.coreHp;
    case 'core_level':
      return state.coreLevel;
    case 'rooms':
    case 'room_count':
      return state.rooms.length;
    case 'room_kinds':
      return [...new Set(state.rooms.map((r) => r.kind))].join(', ');
    case 'monsters':
    case 'monster_count':
      return aliveMonsters.length;
    case 'monster_species':
      return [...new Set(aliveMonsters.map((m) => m.species))].join(', ') || 'none';
    case 'boss_count':
      return aliveMonsters.filter((m) => m.boss).length;
    case 'intruders':
    case 'intruder_count':
      return aliveIntruders.length;
    case 'kills':
      return state.stats.kills;
    case 'kill_count':
      return state.killCount ?? state.stats.kills;
    case 'mana_spent':
      return Math.floor(state.manaSpentTotal ?? 0);
    case 'dungeon_discovered':
      return state.dungeonDiscovered ?? false;
    case 'guild_standing':
      return state.guild?.standing ?? 0;
    case 'guild_rules_known':
      return state.guild?.rulesKnown ?? false;
    case 'story_chapter':
      return state.story?.chapter ?? 'Chapter I — Bare Stone';
    case 'core_room': {
      const room = state.rooms.find((r) => r.id === state.coreRoomId);
      return room?.name ?? 'Core Chamber';
    }
    case 'spared':
      return state.stats.spared;
    case 'lies_told':
      return state.stats.liesTold;
    case 'combos':
    case 'combinations':
      return state.combinations.length;
    case 'dominant_affinity':
      return dominantAffinity(state);
    case 'unlocked_verbs':
      return state.unlockedVerbs.join(', ') || 'none';
    case 'player_habit_1':
      return state.resonance?.habits[0] ?? 'none';
    case 'player_habit_2':
      return state.resonance?.habits[1] ?? 'none';
    case 'player_habits':
      return state.resonance?.habits.join(', ') || 'none';
    case 'locked_paths':
      return state.lockedPaths.join(', ') || 'none';
    case 'blueprints':
      return state.blueprints.join(', ') || 'none';
    case 'memory_tags':
      return state.memoryTags.join(', ') || 'none';
    case 'inventory':
      return state.inventory.map((i) => `${i.id} x${i.count}`).join(', ') || 'empty';
    case 'character_name':
      return character?.name ?? intruder?.name ?? 'unknown';
    case 'character_role':
      return character?.role ?? intruder?.role ?? 'unknown';
    case 'intruder_hp':
      return intruder?.hp ?? 'unknown';
    case 'intruder_suspicion':
      return intruder?.suspicion ?? 'unknown';
    case 'intruder_trust':
      return intruder?.trust ?? 'unknown';
    case 'intruder_fear':
      return intruder?.fear ?? 'unknown';
    case 'intruder_greed':
      return intruder?.greed ?? 'unknown';
    case 'intruder_room': {
      const room = state.rooms.find((r) => r.id === intruder?.roomId);
      return room?.name ?? 'unknown';
    }
    default: {
      // Affinity keys are valid fact keys too, e.g. "Alchemy_Spores".
      if ((AFFINITIES as readonly string[]).includes(key)) {
        return state.affinities[key as keyof GameState['affinities']];
      }
      return 'unknown';
    }
  }
}

export function buildContextPacket(
  state: GameState,
  storylet: Storylet,
  character: CharacterDef | null,
  intruder: Intruder | null,
  playerInput: string,
): ContextPacket {
  const facts: Record<string, string | number | boolean> = {};
  for (const key of storylet.relevant_facts_keys ?? []) {
    facts[key] = factValue(key, state, character, intruder);
  }
  // Grounded-AI habit facts are always present so NPCs can callback the
  // player's behavior even when the storylet didn't ask for them.
  const playerHabits = [...(state.resonance?.habits ?? [])].slice(0, 2);
  if (playerHabits[0]) facts.player_habit_1 = playerHabits[0];
  if (playerHabits[1]) facts.player_habit_2 = playerHabits[1];
  return {
    storylet,
    character,
    intruder: intruder ? { ...intruder } : null,
    facts,
    memoryTags: [...state.memoryTags],
    recentFeed: state.narrativeFeed.slice(-5),
    playerInput,
    playerHabits,
  };
}
