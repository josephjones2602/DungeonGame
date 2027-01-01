/**
 * Ground-up design spine (see DESIGN.md).
 *
 * Fantasy: you are an ancient living dungeon. Rooms are organs,
 * parties are food and danger, the village is your uneasy symbiont,
 * the guild is the immune system.
 *
 * ONE LOOP: Dig -> Glow -> Feed/Spare -> Grow deeper ->
 * Village/guild react -> repeat with new organs and mutations.
 * ONE RESOURCE: mana. Dread was merged into mana in save v4;
 * the legacy `dp` field is retained at 0 for compatibility only.
 * PROGRESSION: depth (level/floors/boss) + personality (below).
 */
import type { GameState } from './types.js';

export type LoopPhase = 'dig' | 'glow' | 'feed_spare' | 'grow_deeper' | 'react';

export function loopPhase(state: GameState): LoopPhase {
  const alive = state.intruders.some((i) => i.alive && !i.isVisitor);
  if (alive) return 'feed_spare';
  if (state.bossGate.required || state.bossGate.bossRoomId) return 'grow_deeper';
  if (!state.dungeonDiscovered) {
    return state.rooms.length <= 4 ? 'dig' : 'glow';
  }
  if (state.contracts.some((c) => c.status === 'offered' || c.status === 'active')) return 'react';
  return 'grow_deeper';
}

export const LOOP_LABEL: Record<LoopPhase, string> = {
  dig: 'Dig — grow your body',
  glow: 'Glow — spend mana, draw the surface',
  feed_spare: 'Feed or spare — parties are food and danger',
  grow_deeper: 'Grow deeper — organs, levels, floors',
  react: 'React — village and guild answer',
};

/** Plain organ purposes offered at dig time (mapped from catalog kinds). */
export const ORGAN_PURPOSES = [
  { kind: 'corridor', name: 'Corridor', role: 'Vein — connects organs' },
  { kind: 'spawner_den', name: 'Den', role: 'Womb — monsters live and heal' },
  { kind: 'trap_room', name: 'Trap', role: 'Teeth — hurts intruders' },
  { kind: 'treasure_vault', name: 'Vault', role: 'Lure — draws parties deeper' },
  { kind: 'fungal_cavern', name: 'Fungal', role: 'Lung — spores, mana, terrain' },
  { kind: 'library', name: 'Shrine/Library', role: 'Memory — draws the curious' },
] as const;

export type PersonalityTrait = 'cruel' | 'merciful' | 'greedy' | 'strange';

export interface Personality {
  scores: Record<PersonalityTrait, number>;
  dominant: PersonalityTrait;
  /** Diegetic one-liner for wrist/ledger. */
  line: string;
}

const TRAIT_LINE: Record<PersonalityTrait, string> = {
  cruel: 'The village locks its doors early. The hill smells of old blood.',
  merciful: 'They say the hill lets the fleeing go. Tell it right, they say.',
  greedy: 'Coin goes down the hill. Less of it comes back up.',
  strange: 'Nobody agrees what lives in the hill now. The moss keeps what it hears.',
};

/**
 * One readable personality system merging affinities, resonance
 * habits, reputation and titles. Derived, never stored: how you
 * have played is who the dungeon is.
 */
export function personalityFor(state: GameState): Personality {
  const aff = state.affinities as unknown as Record<string, number>;
  const resonanceTop = Object.values(state.resonance?.vectors ?? {}).reduce(
    (sum, v) => sum + Math.max(0, v.value - 30),
    0,
  );
  const scores: Record<PersonalityTrait, number> = {
    cruel:
      state.killCount * 2 +
      (aff.Blood_Slaughter ?? 0) +
      Math.max(0, -state.reputation) +
      state.stats.intrudersRepelled,
    merciful:
      state.stats.spared * 6 +
      Math.max(0, state.reputation) +
      state.touristsHosted * 2 +
      state.contracts.filter((c) => c.status === 'complete').length * 4,
    greedy:
      state.stats.absorbed +
      state.rooms.filter((r) => r.kind === 'treasure_vault').length * 8 +
      (aff.Psychological_Deception ?? 0),
    strange:
      resonanceTop +
      (aff.Chaos_Synthesis ?? 0) +
      (aff.Alchemy_Spores ?? 0) +
      state.discoveredElements.length * 2,
  };
  const dominant = (Object.entries(scores) as Array<[PersonalityTrait, number]>).sort(
    (a, b) => b[1] - a[1],
  )[0][0];
  return { scores, dominant, line: TRAIT_LINE[dominant] };
}
