import { describe, expect, it } from 'vitest';
import { COMBINE_ELEMENTS } from '../src/game/catalog';
import { resolveCombination, validateCombination } from '../src/game/combinations';

describe('validateCombination', () => {
  it('accepts a compatible pair and triple', () => {
    expect(validateCombination(['explosive_spore', 'gold_coin_pile']).ok).toBe(true);
    expect(validateCombination(['explosive_spore', 'gold_coin_pile', 'greed_trigger']).ok).toBe(
      true,
    );
    expect(validateCombination(['iron', 'gravity_rune']).ok).toBe(true); // shared: structure
  });

  it('rejects wrong counts, duplicates, and unknown ids', () => {
    expect(validateCombination([]).ok).toBe(false);
    expect(validateCombination(['iron']).ok).toBe(false);
    expect(validateCombination(['iron', 'bone', 'mirror', 'water']).ok).toBe(false);
    expect(validateCombination(['iron', 'iron']).ok).toBe(false);
    const unknown = validateCombination(['iron', 'unobtainium']);
    expect(unknown.ok).toBe(false);
    expect(unknown.reason).toMatch(/unknown/i);
  });

  it('rejects truly incompatible holy + undead', () => {
    const result = validateCombination(['holy_water', 'undead_ichor']);
    expect(result.ok).toBe(false);
    expect(result.reason).toBeTruthy();
  });

  it('rejects elements with no shared or bridging tag', () => {
    // iron (mineral/structure) + bone (death/organic): nothing in common.
    expect(validateCombination(['iron', 'bone']).ok).toBe(false);
  });

  it('catalyst and chaos elements bridge incompatibilities', () => {
    expect(validateCombination(['iron', 'slime_core']).ok).toBe(true); // catalyst
    expect(validateCombination(['iron', 'pun_essence']).ok).toBe(true); // chaos
    expect(validateCombination(['bone', 'portal_shard']).ok).toBe(true); // chaos
  });

  it('water + flame is allowed but unstable', () => {
    expect(validateCombination(['water', 'torch_flame']).ok).toBe(true);
    const steamy = resolveCombination(['water', 'torch_flame']);
    const calm = resolveCombination(['iron', 'gravity_rune']);
    expect(steamy.stability).toBeLessThan(calm.stability);
  });
});

describe('resolveCombination', () => {
  it('is deterministic for the same element set, any order', () => {
    const a = resolveCombination(['explosive_spore', 'gold_coin_pile', 'greed_trigger']);
    const b = resolveCombination(['greed_trigger', 'explosive_spore', 'gold_coin_pile']);
    expect(a.name).toBe(b.name);
    expect(a.manaCost).toBe(b.manaCost);
    expect(a.stability).toBe(b.stability);
    expect(resolveCombination(['mirror', 'gravity_rune'])).toEqual(
      resolveCombination(['mirror', 'gravity_rune']),
    );
  });

  it('names the handcrafted special case', () => {
    const result = resolveCombination(['explosive_spore', 'gold_coin_pile', 'greed_trigger']);
    expect(result.name).toBe("Fool's Gold Spore-Mimic");
    expect(result.affinity).toBe('Chaos_Synthesis');
    expect(result.effect).toMatch(/greedy/i);
  });

  it('procedural fallback produces a witty name, costs, and effect', () => {
    const result = resolveCombination(['shadow_silk', 'mirror']);
    expect(result.name.length).toBeGreaterThan(3);
    expect(result.manaCost).toBeGreaterThan(0);
    expect(result.dpCost).toBe(0); // one-resource design
    expect(result.description.length).toBeGreaterThan(0);
    expect(result.tags).toContain('trick');
  });

  it('more elements and clashing tags lower stability', () => {
    const pair = resolveCombination(['mirror', 'gravity_rune']);
    const triple = resolveCombination(['mirror', 'gravity_rune', 'portal_shard']);
    expect(triple.stability).toBeLessThan(pair.stability);
    expect(triple.stability).toBeGreaterThanOrEqual(5);
    expect(pair.stability).toBeLessThanOrEqual(95);
  });

  it('chaos elements drag affinity toward Chaos_Synthesis', () => {
    expect(resolveCombination(['iron', 'pun_essence']).affinity).toBe('Chaos_Synthesis');
    expect(resolveCombination(['bone', 'undead_ichor']).affinity).toBe('Blood_Slaughter');
  });

  it('throws on invalid combinations', () => {
    expect(() => resolveCombination(['iron'])).toThrow();
    expect(() => resolveCombination(['holy_water', 'undead_ichor'])).toThrow();
  });

  it('catalog has at least 12 combine elements with unique ids', () => {
    expect(COMBINE_ELEMENTS.length).toBeGreaterThanOrEqual(12);
    expect(new Set(COMBINE_ELEMENTS.map((e) => e.id)).size).toBe(COMBINE_ELEMENTS.length);
  });
});
