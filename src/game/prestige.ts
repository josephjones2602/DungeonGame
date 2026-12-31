/**
 * Late-game mana sink: level-scaled action costs + repeatable prestige.
 *
 * Level scaling (Joseph's early game is untouched):
 *   mana = ceil(base * (1 + 0.08 * (dungeonLevel - 1)))
 *   DP   = ceil(base * (1 + 0.04 * (dungeonLevel - 1)))
 * Level 1 is exactly catalog price (first corridor 10 mana); level 5
 * mana is 1.32x, level 10 is 1.72x. Zero stays zero. The same helpers
 * price the ghost preview, tablet/tool labels, stat screen, balance
 * bots, and the actual charge, so displayed cost == charged cost.
 *
 * Prestige purchases are repeatable, escalating mana sinks. Their
 * spend deliberately does NOT count toward manaSpentTotal/dungeon
 * level: sim evidence showed counting it creates a feedback loop
 * (spend -> level -> threat + scaled costs -> spend) that inflated
 * bot dungeons to level ~26-29 by 40 min. Prestige is a pure sink:
 * banked mana becomes sanctums and monuments, not a louder grade.
 * Each tier costs 1.65x the last and every effect is small, capped
 * in impact, or cosmetic — desirable, never mandatory.
 */
export function levelScaledManaCost(baseCost: number, dungeonLevel: number): number {
  if (baseCost <= 0) return 0;
  const level = Math.max(1, Math.floor(dungeonLevel) || 1);
  return Math.ceil(baseCost * (1 + 0.08 * (level - 1)));
}

export function levelScaledDpCost(baseCost: number, dungeonLevel: number): number {
  if (baseCost <= 0) return 0;
  const level = Math.max(1, Math.floor(dungeonLevel) || 1);
  return Math.ceil(baseCost * (1 + 0.04 * (level - 1)));
}

export function levelScaledCosts(
  base: { manaCost: number; dpCost: number },
  dungeonLevel: number,
): { manaCost: number; dpCost: number } {
  return {
    manaCost: levelScaledManaCost(base.manaCost, dungeonLevel),
    dpCost: levelScaledDpCost(base.dpCost, dungeonLevel),
  };
}

export type PrestigeId =
  | 'core_sanctum'
  | 'village_monument'
  | 'lair_masterwork'
  | 'trap_masterwork'
  | 'wisp_regalia'
  | 'emission_lens';

export interface PrestigeDef {
  id: PrestigeId;
  name: string;
  baseManaCost: number;
  blurb: string;
  effect: string;
}

export const PRESTIGE_CATALOG: PrestigeDef[] = [
  {
    id: 'core_sanctum',
    name: 'Core Sanctum',
    baseManaCost: 180,
    blurb: 'Gilded rings and quiet stone around the Core.',
    effect: '+0.03 mana/s regen and +5 Core max HP (healed) per tier.',
  },
  {
    id: 'village_monument',
    name: 'Village Monument & Festival Endowment',
    baseManaCost: 150,
    blurb: 'A monument above, a festival fund below the notice board.',
    effect: '+2 reputation on purchase; tourists arrive in larger groups.',
  },
  {
    id: 'lair_masterwork',
    name: 'Monster Lair Masterwork',
    baseManaCost: 160,
    blurb: 'Carved dens, warm nests, names over every sleeping hollow.',
    effect: 'Newly spawned dungeon monsters gain +3 max HP per tier.',
  },
  {
    id: 'trap_masterwork',
    name: 'Trap Masterwork',
    baseManaCost: 140,
    blurb: 'Counterweights, oiled hinges, spite polished to a shine.',
    effect: 'Placed traps deal +1 damage per tier.',
  },
  {
    id: 'wisp_regalia',
    name: 'Wisp Regalia',
    baseManaCost: 100,
    blurb: 'A crown of sparks and a longer, prouder trail for your wisp.',
    effect: 'Cosmetic: brighter wisp, larger halo, longer trail per tier.',
  },
  {
    id: 'emission_lens',
    name: 'Emission Lens',
    baseManaCost: 120,
    blurb: 'A lens over the hill that bends how loudly the dungeon glows.',
    effect: 'Unlocks emission bias control (amplify/dampen arrivals).',
  },
];

export interface PrestigeState {
  tiers: Record<PrestigeId, number>;
  totalSpent: number;
  /** -1 dampen, 0 neutral, +1 amplify (needs emission_lens tier >= 1). */
  emissionBias: -1 | 0 | 1;
}

export function emptyPrestige(): PrestigeState {
  return {
    tiers: {
      core_sanctum: 0,
      village_monument: 0,
      lair_masterwork: 0,
      trap_masterwork: 0,
      wisp_regalia: 0,
      emission_lens: 0,
    },
    totalSpent: 0,
    emissionBias: 0,
  };
}

export function prestigeDef(id: string): PrestigeDef | undefined {
  return PRESTIGE_CATALOG.find((d) => d.id === id);
}

/** Escalating next-tier cost: base * 1.65^tier, rounded to nearest 5. */
export function prestigeNextCost(id: PrestigeId, currentTier: number): number {
  const def = prestigeDef(id);
  if (!def) return Number.POSITIVE_INFINITY;
  const tier = Math.max(0, Math.floor(currentTier) || 0);
  return Math.round((def.baseManaCost * 1.65 ** tier) / 5) * 5;
}

export function prestigeTier(state: { prestige?: PrestigeState }, id: PrestigeId): number {
  return state.prestige?.tiers?.[id] ?? 0;
}

/** Emission multiplier from lens bias; strength grows gently with tier. */
export function emissionBiasFactor(state: { prestige?: PrestigeState }): number {
  const tier = prestigeTier(state, 'emission_lens');
  const bias = state.prestige?.emissionBias ?? 0;
  if (tier <= 0 || bias === 0) return 1;
  return 1 + bias * Math.min(0.45, 0.15 * tier);
}

/** Tourist group-size multiplier from monument tiers (capped). */
export function monumentTouristFactor(state: { prestige?: PrestigeState }): number {
  return 1 + Math.min(0.5, 0.1 * prestigeTier(state, 'village_monument'));
}

/** Repair/hydrate prestige from a save of any vintage. */
export function hydratePrestige(raw: unknown): PrestigeState {
  const out = emptyPrestige();
  if (!raw || typeof raw !== 'object') return out;
  const src = raw as Partial<PrestigeState>;
  if (src.tiers && typeof src.tiers === 'object') {
    for (const def of PRESTIGE_CATALOG) {
      const v = (src.tiers as Record<string, unknown>)[def.id];
      if (typeof v === 'number' && Number.isFinite(v)) {
        out.tiers[def.id] = Math.max(0, Math.min(99, Math.floor(v)));
      }
    }
  }
  if (typeof src.totalSpent === 'number' && Number.isFinite(src.totalSpent)) {
    out.totalSpent = Math.max(0, src.totalSpent);
  }
  if (src.emissionBias === -1 || src.emissionBias === 1) out.emissionBias = src.emissionBias;
  if (out.tiers.emission_lens <= 0) out.emissionBias = 0;
  return out;
}
