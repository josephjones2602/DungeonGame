import { describe, expect, it } from 'vitest';
import {
  evolutionFor,
  feedValue,
  hungerEffects,
  levelForXp,
  memorialLine,
  monsterName,
  nestBonus,
  tickHunger,
  XP_PER_LEVEL,
  xpForKill,
  xpForSurvival,
} from '../src/game/ecology';
import {
  composePartyRoles,
  countermeasureDamageMultiplier,
  countermeasuresFor,
  decayGuildMemory,
  emptyGuildMemory,
  recordPartyReport,
  roleAbilities,
  roleForArchetype,
} from '../src/game/partyRoles';

describe('roleForArchetype', () => {
  it('maps engine archetypes and character roles', () => {
    expect(roleForArchetype('Guild Scout')).toBe('rogue');
    expect(roleForArchetype('Shieldbearer')).toBe('tank');
    expect(roleForArchetype('Trap-Runner')).toBe('rogue');
    expect(roleForArchetype('Battle-Mage')).toBe('mage');
    expect(roleForArchetype('Field Medic')).toBe('healer');
    expect(roleForArchetype('Sellsword')).toBe('fighter');
    expect(roleForArchetype('Armored Knight')).toBe('tank');
    expect(roleForArchetype('Hooded Thief')).toBe('rogue');
    expect(roleForArchetype('Cloaked Mage')).toBe('mage');
    expect(roleForArchetype('Bard and Rumormonger')).toBe('leader');
    expect(roleForArchetype('Mycologist and Spore Scholar')).toBe('mage');
    expect(roleForArchetype('rogue')).toBe('rogue');
    expect(roleForArchetype('Torchbearer')).toBe('fighter');
    expect(roleForArchetype('')).toBe('fighter');
  });
});

describe('composePartyRoles', () => {
  it('threat 1 is leader plus fighters', () => {
    expect(composePartyRoles(4, 1, [])).toEqual(['leader', 'fighter', 'fighter', 'fighter']);
    expect(composePartyRoles(1, 5, [])).toEqual(['leader']);
    expect(composePartyRoles(0, 5, [])).toEqual([]);
  });

  it('specialists arrive with threat', () => {
    expect(composePartyRoles(5, 2, [])).toEqual(['leader', 'tank', 'rogue', 'healer', 'fighter']);
    expect(composePartyRoles(5, 3, [])).toEqual(['leader', 'tank', 'rogue', 'healer', 'mage']);
    expect(composePartyRoles(3, 2, [])).toEqual(['leader', 'tank', 'rogue']);
    expect(composePartyRoles(3, 1, [])).not.toContain('rogue');
    expect(composePartyRoles(4, 2, [])).not.toContain('mage');
  });

  it('is deterministic and countermeasures force a specialist', () => {
    const trapKit = [{ kind: 'trap_kit' as const, label: 'Trap Kits', strength: 1, reason: 'x' }];
    expect(composePartyRoles(4, 1, trapKit)).toEqual(composePartyRoles(4, 1, trapKit));
    expect(composePartyRoles(4, 1, trapKit)).toContain('rogue');
    const holy = [{ kind: 'holy_water' as const, label: 'Holy Water', strength: 2, reason: 'x' }];
    expect(composePartyRoles(3, 1, holy)).toContain('healer');
    // Already-present roles are not duplicated by forcing.
    expect(composePartyRoles(5, 3, trapKit).filter((r) => r === 'rogue')).toHaveLength(1);
  });
});

describe('roleAbilities', () => {
  it('specialties are distinct and scale with threat', () => {
    expect(roleAbilities('tank', 1).armor).toBeGreaterThan(roleAbilities('mage', 1).armor);
    expect(roleAbilities('tank', 1).tauntRadius).toBeGreaterThan(0);
    expect(roleAbilities('rogue', 1).trapDetectChance).toBeGreaterThan(0.5);
    expect(roleAbilities('healer', 3).healPerTick).toBeGreaterThan(
      roleAbilities('healer', 1).healPerTick,
    );
    expect(roleAbilities('mage', 4).rangedDamage).toBeGreaterThan(
      roleAbilities('mage', 1).rangedDamage,
    );
    expect(roleAbilities('leader', 1).moraleAura).toBeGreaterThan(0);
    expect(roleAbilities('rogue', 20).trapDetectChance).toBeLessThanOrEqual(0.9);
  });
});

describe('guild memory and countermeasures', () => {
  it('records reports purely', () => {
    const empty = emptyGuildMemory();
    const mem = recordPartyReport(empty, { trapKinds: ['spike', 'spike'], boss: true }, 100);
    expect(empty.reports).toBe(0);
    expect(mem.trapKills.spike).toBe(2);
    expect(mem.bossKills).toBe(1);
    expect(mem.reports).toBe(1);
    expect(mem.lastReportAt).toBe(100);
  });

  it('thresholds gate countermeasures and threat caps the count', () => {
    let mem = emptyGuildMemory();
    mem = recordPartyReport(mem, { trapKinds: ['spike', 'spike'] }, 1);
    expect(countermeasuresFor(mem, 5)).toEqual([]);
    mem = recordPartyReport(
      mem,
      {
        trapKinds: ['spike'],
        monsterSpecies: ['skeleton', 'wraith', 'skeleton'],
        elements: ['poison', 'poison', 'poison'],
        boss: true,
      },
      2,
    );
    const kinds = countermeasuresFor(mem, 5).map((c) => c.kind);
    expect(kinds).toContain('trap_kit');
    expect(kinds).toContain('holy_water');
    expect(kinds).toContain('boss_bane');
    expect(countermeasuresFor(mem, 1)).toHaveLength(1);
    expect(countermeasuresFor(mem, 2)).toHaveLength(2);
    for (const cm of countermeasuresFor(mem, 5)) {
      expect(cm.strength).toBeGreaterThanOrEqual(1);
      expect(cm.reason.length).toBeGreaterThan(10);
    }
  });

  it('strength tiers rise with repeated deaths', () => {
    const mem = recordPartyReport(emptyGuildMemory(), { trapKinds: Array(10).fill('spike') }, 1);
    const kit = countermeasuresFor(mem, 5).find((c) => c.kind === 'trap_kit');
    expect(kit?.strength).toBe(3);
  });

  it('decays toward zero and eventually lapses', () => {
    const mem = recordPartyReport(
      emptyGuildMemory(),
      { trapKinds: ['spike', 'spike', 'spike'] },
      7,
    );
    const halved = decayGuildMemory(mem, 1800);
    expect(halved.trapKills.spike).toBeCloseTo(1.5);
    expect(halved.lastReportAt).toBe(7);
    expect(countermeasuresFor(halved, 5)).toEqual([]);
    const forgotten = decayGuildMemory(mem, 1800 * 20);
    expect(forgotten.trapKills).toEqual({});
    expect(decayGuildMemory(mem, 0).trapKills.spike).toBe(3);
  });

  it('damage multiplier only blunts matching sources, floored at 0.5', () => {
    const cms = countermeasuresFor(
      recordPartyReport(
        emptyGuildMemory(),
        { trapKinds: Array(10).fill('spike'), monsterSpecies: ['skeleton', 'wraith', 'skeleton'] },
        1,
      ),
      5,
    );
    expect(countermeasureDamageMultiplier(cms, { trapKind: 'spike' })).toBeLessThan(1);
    expect(countermeasureDamageMultiplier(cms, { monsterSpecies: 'skeleton' })).toBeLessThan(1);
    expect(countermeasureDamageMultiplier(cms, { monsterSpecies: 'goblin' })).toBe(1);
    expect(countermeasureDamageMultiplier([], { trapKind: 'spike' })).toBe(1);
    const stacked = [
      { kind: 'trap_kit' as const, label: 'x', strength: 3, reason: 'x' },
      { kind: 'iron_shod' as const, label: 'x', strength: 3, reason: 'x' },
    ];
    expect(countermeasureDamageMultiplier(stacked, { trapKind: 'spike' })).toBe(0.5);
    expect(countermeasureDamageMultiplier(stacked, { boss: true })).toBe(1);
  });
});

describe('monsterName', () => {
  it('is deterministic, species-flavored and unique vs taken', () => {
    expect(monsterName('slime', 42, [])).toBe(monsterName('slime', 42, new Set()));
    const taken: string[] = [];
    for (let seed = 0; seed < 40; seed++) {
      const name = monsterName('goblin', seed, taken);
      expect(taken).not.toContain(name);
      taken.push(name);
    }
    // Exhausting the pool falls back to epithets, then numbers.
    const all = [...taken];
    expect(monsterName('goblin', 0, all)).not.toBe(monsterName('goblin', 0, []));
    expect(monsterName('unknown_species', 1, [])).toBeTruthy();
  });
});

describe('xp, levels and evolution', () => {
  it('level thresholds follow XP_PER_LEVEL', () => {
    expect(levelForXp(0)).toBe(1);
    expect(levelForXp(XP_PER_LEVEL - 1)).toBe(1);
    expect(levelForXp(XP_PER_LEVEL)).toBe(2);
    expect(levelForXp(XP_PER_LEVEL * 5)).toBe(6);
    expect(xpForKill(1, false)).toBe(25);
    expect(xpForKill(3, false)).toBe(45);
    expect(xpForKill(3, true)).toBe(90);
    expect(xpForSurvival(60)).toBeCloseTo(3);
    expect(xpForSurvival(-5)).toBe(0);
  });

  it('evolution stages at levels 3 and 6, flavored by affinity/resonance', () => {
    expect(evolutionFor('slime', 2, null, null).stage).toBe(1);
    const stage2 = evolutionFor('slime', 3, 'Alchemy_Spores', null);
    expect(stage2.stage).toBe(2);
    expect(stage2.hpMultiplier).toBe(1.6);
    expect(stage2.title).toContain('Sporebound');
    expect(stage2.visualTag).toBe('spore_crowned');
    const stage3 = evolutionFor('wraith', 6, null, 'slaughtering_intruders');
    expect(stage3.stage).toBe(3);
    expect(stage3.damageMultiplier).toBe(2);
    expect(stage3.title).toContain('Man-Eater');
    // Affinity wins over resonance; unflavored stays species-plain.
    expect(evolutionFor('goblin', 6, 'Blood_Slaughter', 'gold_coins').title).toContain('Bloodied');
    expect(evolutionFor('goblin', 6, null, null).title).toBe('Goblin Kingpin');
  });
});

describe('hunger and nests', () => {
  it('hunger rises roaming, falls in a nest, clamps 0..100', () => {
    expect(tickHunger(0, 100, false)).toBeCloseTo(20);
    expect(tickHunger(50, 10, true)).toBe(35);
    expect(tickHunger(99, 1000, false)).toBe(100);
    expect(tickHunger(1, 1000, true)).toBe(0);
  });

  it('effects worsen through the bands and feeding helps', () => {
    expect(hungerEffects(0).label).toBe('fed');
    expect(hungerEffects(0).damageMultiplier).toBeGreaterThan(1);
    expect(hungerEffects(45).label).toBe('peckish');
    expect(hungerEffects(70).wanders).toBe(true);
    expect(hungerEffects(90).label).toBe('starving');
    expect(hungerEffects(90).loyaltyDeltaPerMinute).toBeLessThan(0);
    expect(feedValue('kill')).toBeGreaterThan(feedValue('absorb'));
    expect(feedValue('absorb')).toBeGreaterThan(feedValue('mana'));
  });

  it('spawner dens are the best nest and crowding dilutes healing', () => {
    expect(nestBonus('spawner_den', 1).healPerTick).toBeGreaterThan(
      nestBonus('fungal_cavern', 1).healPerTick,
    );
    expect(nestBonus('spawner_den', 4).healPerTick).toBeCloseTo(
      nestBonus('spawner_den', 1).healPerTick / 2,
    );
    expect(nestBonus('corridor', 1).healPerTick).toBe(0);
  });

  it('memorial lines scale with a life lived', () => {
    expect(memorialLine('Gloob', 'slime', 1, 0)).toContain('Gloob');
    expect(memorialLine('Father Damp', 'spore_priest', 7, 12)).toContain('legend');
    expect(memorialLine('Nib', 'goblin', 2, 1)).toContain('1 deed');
  });
});
