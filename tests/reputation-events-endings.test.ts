import { describe, expect, it } from 'vitest';
import {
  ENDINGS,
  type EndingId,
  type EndingInputs,
  evaluateEnding,
  legacyForEnding,
  legacySummary,
} from '../src/game/endings';
import {
  dueEvent,
  dueOmen,
  eventScale,
  initialEventState,
  MAX_EVENT_INTERVAL,
  MIN_EVENT_INTERVAL,
  merchantStock,
  OMEN_LEAD_SECONDS,
  scheduleNextEvent,
  WORLD_EVENTS,
  type WorldEventKind,
} from '../src/game/events';
import {
  applyReputation,
  bribeOutcome,
  enforcementSeverity,
  type GuildContract,
  impressOutcome,
  offerContracts,
  progressContract,
  REPUTATION_DELTAS,
  reputationBand,
  reputationChangeText,
  reputationLabel,
  touristVisit,
} from '../src/game/reputation';

/** Deterministic rng for scheduler tests (mulberry32). */
function seededRng(seed: number): () => number {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ------------------------------------------------------------------ */
/* Reputation bands, labels, deltas                                    */
/* ------------------------------------------------------------------ */

describe('reputationBand', () => {
  it('maps the full scale onto six bands at the documented thresholds', () => {
    expect(reputationBand(-100)).toBe('condemned');
    expect(reputationBand(-61)).toBe('condemned');
    expect(reputationBand(-60)).toBe('suspect');
    expect(reputationBand(-21)).toBe('suspect');
    expect(reputationBand(-20)).toBe('tolerated');
    expect(reputationBand(0)).toBe('tolerated');
    expect(reputationBand(19)).toBe('tolerated');
    expect(reputationBand(20)).toBe('licensed');
    expect(reputationBand(49)).toBe('licensed');
    expect(reputationBand(50)).toBe('respectable');
    expect(reputationBand(79)).toBe('respectable');
    expect(reputationBand(80)).toBe('institution');
    expect(reputationBand(100)).toBe('institution');
  });

  it('clamps out-of-range input into the end bands', () => {
    expect(reputationBand(-500)).toBe('condemned');
    expect(reputationBand(500)).toBe('institution');
  });

  it('gives every band a distinct diegetic label', () => {
    const labels = [-100, -40, 0, 30, 60, 90].map((rep) => reputationLabel(rep));
    expect(new Set(labels).size).toBe(6);
    for (const label of labels) expect(label.length).toBeGreaterThan(10);
    expect(reputationLabel(30)).toContain('Licensed Delve');
  });
});

describe('REPUTATION_DELTAS and applyReputation', () => {
  it('has the documented signs for the core events', () => {
    for (const key of [
      'toll_fair',
      'tourist_happy',
      'contract_complete',
      'pilgrim_hosted',
      'inspector_impressed',
      'bribe_refused',
      'enforcement_submitted',
      'merchant_fair',
      'festival_hosted',
    ]) {
      expect(REPUTATION_DELTAS[key], key).toBeGreaterThan(0);
    }
    for (const key of ['bribe_accepted', 'fleeing_killed', 'rule_breach', 'enforcement_repelled']) {
      expect(REPUTATION_DELTAS[key], key).toBeLessThan(0);
    }
    // Atrocities outweigh niceties.
    expect(Math.abs(REPUTATION_DELTAS.fleeing_killed)).toBeGreaterThan(
      REPUTATION_DELTAS.contract_complete,
    );
  });

  it('applies deltas and clamps to [-100, 100]', () => {
    expect(applyReputation(0, 'contract_complete')).toBe(10);
    expect(applyReputation(0, 'fleeing_killed')).toBe(-12);
    expect(applyReputation(98, 'inspector_impressed')).toBe(100);
    expect(applyReputation(-98, 'envoy_harmed')).toBe(-100);
    expect(applyReputation(500, 'toll_fair')).toBe(100);
  });

  it('treats unknown event keys as a no-op', () => {
    expect(applyReputation(10, 'not_a_real_event')).toBe(10);
    expect(applyReputation(-10, '')).toBe(-10);
  });
});

describe('enforcementSeverity', () => {
  it('softens with high reputation and hardens with low', () => {
    const condemned = enforcementSeverity(-90);
    const tolerated = enforcementSeverity(0);
    const institution = enforcementSeverity(90);
    expect(tolerated.threatBonus).toBe(0);
    expect(tolerated.teamSizeBonus).toBe(0);
    expect(condemned.threatBonus).toBeGreaterThan(tolerated.threatBonus);
    expect(condemned.teamSizeBonus).toBeGreaterThan(tolerated.teamSizeBonus);
    expect(institution.threatBonus).toBeLessThan(tolerated.threatBonus);
    expect(institution.teamSizeBonus).toBeLessThan(tolerated.teamSizeBonus);
  });

  it('is monotonic non-increasing across the whole scale', () => {
    let prevThreat = Number.POSITIVE_INFINITY;
    let prevSize = Number.POSITIVE_INFINITY;
    for (let rep = -100; rep <= 100; rep += 5) {
      const sev = enforcementSeverity(rep);
      expect(sev.threatBonus).toBeLessThanOrEqual(prevThreat);
      expect(sev.teamSizeBonus).toBeLessThanOrEqual(prevSize);
      expect(sev.label.length).toBeGreaterThan(0);
      prevThreat = sev.threatBonus;
      prevSize = sev.teamSizeBonus;
    }
  });
});

/* ------------------------------------------------------------------ */
/* Contracts                                                           */
/* ------------------------------------------------------------------ */

describe('offerContracts', () => {
  it('offers nothing below tolerated', () => {
    expect(offerContracts(-21, 5, 0, 1)).toEqual([]);
    expect(offerContracts(-100, 10, 0, 1)).toEqual([]);
  });

  it('offers 2 at tolerated and 3 at licensed or above', () => {
    expect(offerContracts(0, 5, 0, 7)).toHaveLength(2);
    expect(offerContracts(20, 5, 0, 7)).toHaveLength(3);
    expect(offerContracts(90, 5, 0, 7)).toHaveLength(3);
  });

  it('is deterministic in (rep, level, now, seed)', () => {
    const a = offerContracts(40, 4, 1000, 42);
    const b = offerContracts(40, 4, 1000, 42);
    expect(a).toEqual(b);
    const c = offerContracts(40, 4, 1000, 43);
    expect(c.map((x) => x.id)).not.toEqual(a.map((x) => x.id));
  });

  it('offers distinct kinds with sane fields and future expiry', () => {
    const offers = offerContracts(60, 6, 500, 9);
    expect(new Set(offers.map((o) => o.kind)).size).toBe(offers.length);
    for (const o of offers) {
      expect(o.status).toBe('offered');
      expect(o.progress).toBe(0);
      expect(o.target).toBeGreaterThan(0);
      expect(o.rewardDp).toBeGreaterThan(0);
      expect(o.rewardRep).toBeGreaterThan(0);
      expect(o.expiresAt).toBeGreaterThan(500);
      expect(o.title.length).toBeGreaterThan(0);
    }
  });

  it('gates kinds by reputation and level', () => {
    // Level 1, tolerated: only deliver / toll_quota are eligible.
    const low = offerContracts(0, 1, 0, 3);
    for (const o of low) expect(['deliver', 'toll_quota']).toContain(o.kind);
    // cull_rival needs level 3; check across seeds at high level it appears.
    const kinds = new Set<string>();
    for (let seed = 0; seed < 40; seed++) {
      for (const o of offerContracts(60, 6, 0, seed)) kinds.add(o.kind);
    }
    expect(kinds.has('cull_rival')).toBe(true);
    expect(kinds.has('host_inspection')).toBe(true);
    expect(kinds.has('escort_tourists')).toBe(true);
  });

  it('pays better at higher reputation and level', () => {
    const total = (rep: number, level: number) =>
      offerContracts(rep, level, 0, 11).reduce((sum, o) => sum + o.rewardDp, 0);
    expect(total(90, 1)).toBeGreaterThan(total(20, 1));
    expect(total(20, 8)).toBeGreaterThan(total(20, 1));
  });
});

describe('progressContract', () => {
  const base: GuildContract = {
    id: 'c1',
    kind: 'deliver',
    title: 'Deliver',
    description: 'Deliver things.',
    target: 5,
    progress: 0,
    rewardDp: 30,
    rewardRep: 6,
    expiresAt: 1000,
    status: 'offered',
  };

  it('progresses offered -> active -> complete, clamping at target', () => {
    const active = progressContract(base, 2, 100);
    expect(active.status).toBe('active');
    expect(active.progress).toBe(2);
    const done = progressContract(active, 99, 200);
    expect(done.status).toBe('complete');
    expect(done.progress).toBe(5);
    // Pure: the original is untouched.
    expect(base.progress).toBe(0);
    expect(base.status).toBe('offered');
  });

  it('ignores negative amounts', () => {
    const c = progressContract({ ...base, progress: 3, status: 'active' }, -2, 100);
    expect(c.progress).toBe(3);
    expect(c.status).toBe('active');
  });

  it('expires past expiresAt, even if the amount would complete it', () => {
    const late = progressContract(base, 5, 1001);
    expect(late.status).toBe('expired');
    expect(late.progress).toBe(0);
    // Exactly at the deadline still counts.
    expect(progressContract(base, 5, 1000).status).toBe('complete');
  });

  it('leaves terminal contracts unchanged', () => {
    for (const status of ['complete', 'failed', 'expired'] as const) {
      const c = { ...base, status, progress: 5 };
      expect(progressContract(c, 1, 0)).toEqual(c);
      expect(progressContract(c, 1, 99999)).toEqual(c);
    }
  });
});

/* ------------------------------------------------------------------ */
/* Bribes, inspections, tourists                                       */
/* ------------------------------------------------------------------ */

describe('bribeOutcome', () => {
  it('is deterministic in (rep, dpOffered, seed)', () => {
    expect(bribeOutcome(10, 50, 5)).toEqual(bribeOutcome(10, 50, 5));
  });

  it('offends with a too-small bribe', () => {
    const insult = bribeOutcome(0, 1, 5);
    expect(insult.accepted).toBe(false);
    expect(insult.repDelta).toBe(-6);
    expect(bribeOutcome(0, 0, 5).accepted).toBe(false);
  });

  it('accepts a large bribe but still costs reputation', () => {
    const taken = bribeOutcome(0, 500, 5);
    expect(taken.accepted).toBe(true);
    expect(taken.repDelta).toBe(REPUTATION_DELTAS.bribe_accepted);
  });

  it('demands more from a respectable dungeon', () => {
    // 60 DP always clears the neutral rate (~20-30) but never the
    // respectable rate (~85-120).
    for (let seed = 0; seed < 20; seed++) {
      expect(bribeOutcome(0, 60, seed).accepted).toBe(true);
      expect(bribeOutcome(75, 60, seed).accepted).toBe(false);
    }
  });

  it('can never bribe anyone as an institution', () => {
    const outcome = bribeOutcome(90, 100000, 5);
    expect(outcome.accepted).toBe(false);
    expect(outcome.repDelta).toBeLessThan(0);
  });
});

describe('impressOutcome', () => {
  it('penalizes showing the inspector nothing', () => {
    const dull = impressOutcome({
      rep: 0,
      bossRoomImposing: false,
      loreCollected: 0,
      tollIncome: 0,
    });
    expect(dull.repDelta).toBe(-2);
  });

  it('rewards boss room, lore, and toll income, capped at +12', () => {
    const bossOnly = impressOutcome({
      rep: 0,
      bossRoomImposing: true,
      loreCollected: 0,
      tollIncome: 0,
    });
    expect(bossOnly.repDelta).toBe(5);
    const everything = impressOutcome({
      rep: 0,
      bossRoomImposing: true,
      loreCollected: 100,
      tollIncome: 10000,
    });
    expect(everything.repDelta).toBe(12);
    expect(everything.message.length).toBeGreaterThan(0);
  });

  it('halves positive gains for a distrusted dungeon', () => {
    const trusted = impressOutcome({
      rep: 0,
      bossRoomImposing: true,
      loreCollected: 10,
      tollIncome: 80,
    });
    const distrusted = impressOutcome({
      rep: -50,
      bossRoomImposing: true,
      loreCollected: 10,
      tollIncome: 80,
    });
    expect(distrusted.repDelta).toBe(Math.floor(trusted.repDelta / 2));
  });
});

describe('touristVisit', () => {
  it('sends no tourists to condemned or suspect dungeons', () => {
    expect(touristVisit(-90, 5).count).toBe(0);
    expect(touristVisit(-30, 5).count).toBe(0);
    expect(touristVisit(-30, 5).tollPerTourist).toBe(0);
  });

  it('grows count and toll with reputation and level', () => {
    const tolerated = touristVisit(0, 1);
    const licensed = touristVisit(30, 1);
    const institution = touristVisit(90, 1);
    expect(tolerated.count).toBeGreaterThan(0);
    expect(licensed.count).toBeGreaterThan(tolerated.count);
    expect(institution.count).toBeGreaterThan(licensed.count);
    expect(institution.tollPerTourist).toBeGreaterThan(tolerated.tollPerTourist);
    expect(touristVisit(30, 6).count).toBeGreaterThan(touristVisit(30, 1).count);
    expect(touristVisit(100, 50).count).toBeLessThanOrEqual(40);
  });
});

/* ------------------------------------------------------------------ */
/* World events                                                        */
/* ------------------------------------------------------------------ */

describe('WORLD_EVENTS', () => {
  it('defines all six kinds with omens and sane tuning', () => {
    const kinds = WORLD_EVENTS.map((d) => d.kind).sort();
    expect(kinds).toEqual(
      ['earthquake', 'festival', 'mana_storm', 'merchant', 'pilgrims', 'rival_raid'].sort(),
    );
    for (const def of WORLD_EVENTS) {
      expect(def.title.length).toBeGreaterThan(0);
      expect(def.omen.length).toBeGreaterThan(20);
      expect(def.minLevel).toBeGreaterThanOrEqual(1);
      expect(def.weight).toBeGreaterThan(0);
      expect(def.cooldownSeconds).toBeGreaterThan(0);
      expect(def.durationSeconds).toBeGreaterThan(0);
    }
  });
});

describe('event scheduler', () => {
  it('starts empty: nothing due, nothing omened', () => {
    const s = initialEventState(100);
    expect(s.omenKind).toBeNull();
    expect(s.activeKind).toBeNull();
    expect(s.lastKind).toBeNull();
    expect(dueEvent(s, 100000)).toBeNull();
    expect(dueOmen(s, 100000)).toBeNull();
  });

  it('schedules within [240, 600]s with the omen 45s before', () => {
    for (let seed = 0; seed < 50; seed++) {
      const s = scheduleNextEvent(initialEventState(0), 0, 1, seededRng(seed));
      expect(s.omenKind).not.toBeNull();
      expect(s.nextEventAt).toBeGreaterThanOrEqual(MIN_EVENT_INTERVAL);
      expect(s.nextEventAt).toBeLessThanOrEqual(MAX_EVENT_INTERVAL);
      expect(s.nextEventAt - s.omenAt).toBe(OMEN_LEAD_SECONDS);
    }
  });

  it('shrinks the interval ceiling as dungeon level rises', () => {
    const maxInterval = (level: number) => {
      let max = 0;
      for (let seed = 0; seed < 200; seed++) {
        const s = scheduleNextEvent(initialEventState(0), 0, level, seededRng(seed));
        max = Math.max(max, s.nextEventAt);
      }
      return max;
    };
    expect(maxInterval(13)).toBeLessThanOrEqual(360);
    expect(maxInterval(13)).toBeLessThan(maxInterval(1));
    expect(maxInterval(1)).toBeLessThanOrEqual(MAX_EVENT_INTERVAL);
  });

  it('respects minLevel: only earthquake/merchant at level 1', () => {
    const seen = new Set<WorldEventKind>();
    for (let seed = 0; seed < 100; seed++) {
      const s = scheduleNextEvent(initialEventState(0), 0, 1, seededRng(seed));
      if (s.omenKind) seen.add(s.omenKind);
    }
    expect([...seen].sort()).toEqual(['earthquake', 'merchant']);
  });

  it('fires omen then event at the right times', () => {
    const s = scheduleNextEvent(initialEventState(0), 0, 3, seededRng(4));
    expect(s.omenKind).not.toBeNull();
    expect(dueOmen(s, s.omenAt - 1)).toBeNull();
    expect(dueOmen(s, s.omenAt)).toBe(s.omenKind);
    expect(dueEvent(s, s.nextEventAt - 1)).toBeNull();
    expect(dueOmen(s, s.nextEventAt)).toBeNull();
    expect(dueEvent(s, s.nextEventAt)).toBe(s.omenKind);
  });

  it('records a fired event as active, cooled down, and not repeated', () => {
    const rng = seededRng(8);
    let s = scheduleNextEvent(initialEventState(0), 0, 5, rng);
    const fired = s.omenKind as WorldEventKind;
    const fireAt = s.nextEventAt;
    s = scheduleNextEvent(s, fireAt, 5, rng);
    expect(s.lastKind).toBe(fired);
    expect(s.activeKind).toBe(fired);
    expect(s.activeUntil).toBeGreaterThan(fireAt);
    expect(s.cooldownUntil[fired]).toBeGreaterThan(fireAt);
    // The next event is a different kind and lands after its cooldown
    // would allow the fired kind anyway.
    expect(s.omenKind).not.toBe(fired);
    expect(s.nextEventAt - fireAt).toBeGreaterThanOrEqual(MIN_EVENT_INTERVAL);
    expect(s.nextEventAt - fireAt).toBeLessThanOrEqual(MAX_EVENT_INTERVAL);
  });

  it('never schedules a kind still on cooldown at fire time', () => {
    // Everything on cooldown far into the future: no pending event,
    // but the interval bound still holds for the retry time.
    const cooled = initialEventState(0);
    for (const def of WORLD_EVENTS) cooled.cooldownUntil[def.kind] = 100000;
    const s = scheduleNextEvent(cooled, 0, 5, seededRng(2));
    expect(s.omenKind).toBeNull();
    expect(s.nextEventAt).toBeGreaterThanOrEqual(MIN_EVENT_INTERVAL);
    expect(s.nextEventAt).toBeLessThanOrEqual(MAX_EVENT_INTERVAL);
    expect(dueEvent(s, s.nextEventAt + 10)).toBeNull();

    // Only merchant available: it is the one scheduled.
    const oneLeft = initialEventState(0);
    for (const def of WORLD_EVENTS) {
      if (def.kind !== 'merchant') oneLeft.cooldownUntil[def.kind] = 100000;
    }
    const s2 = scheduleNextEvent(oneLeft, 0, 5, seededRng(2));
    expect(s2.omenKind).toBe('merchant');
  });

  it('clears an expired active event on the next schedule', () => {
    const rng = seededRng(3);
    let s = scheduleNextEvent(initialEventState(0), 0, 5, rng);
    s = scheduleNextEvent(s, s.nextEventAt, 5, rng);
    expect(s.activeKind).not.toBeNull();
    // Reschedule (pending not yet due) after the active window ends.
    const later = s.activeUntil + 1;
    const s2 = scheduleNextEvent({ ...s, omenKind: null }, later, 5, rng);
    expect(s2.activeKind).toBeNull();
  });

  it('is deterministic for a seeded rng', () => {
    const run = () => {
      const rng = seededRng(99);
      let s = initialEventState(0);
      const kinds: (WorldEventKind | null)[] = [];
      let now = 0;
      for (let i = 0; i < 10; i++) {
        s = scheduleNextEvent(s, now, 4, rng);
        kinds.push(s.omenKind);
        now = s.nextEventAt;
      }
      return kinds;
    };
    expect(run()).toEqual(run());
  });
});

describe('eventScale', () => {
  it('scales every kind with dungeon level', () => {
    expect(eventScale('rival_raid', 1).raiders).toBe(3);
    expect(eventScale('rival_raid', 6).raiders).toBeGreaterThan(
      eventScale('rival_raid', 1).raiders,
    );
    expect(eventScale('festival', 4).tourists).toBeGreaterThan(eventScale('festival', 1).tourists);
    expect(eventScale('festival', 4).toll).toBeGreaterThanOrEqual(eventScale('festival', 1).toll);
    expect(eventScale('pilgrims', 3).count).toBe(6);
    expect(eventScale('pilgrims', 3).repGain).toBe(REPUTATION_DELTAS.pilgrim_hosted);
    expect(eventScale('merchant', 1).stockTier).toBe(1);
    expect(eventScale('merchant', 13).stockTier).toBe(5);
    expect(eventScale('earthquake', 1).roomsAffected).toBe(1);
    expect(eventScale('earthquake', 30).mineralChance).toBeLessThanOrEqual(0.6);
    expect(eventScale('mana_storm', 1).emissionMultiplier).toBeCloseTo(1.6);
    expect(eventScale('mana_storm', 30).emissionMultiplier).toBeLessThanOrEqual(2.5);
    expect(eventScale('mana_storm', 1).duration).toBe(180);
  });

  it('is monotonic non-decreasing in level for every magnitude', () => {
    const kinds: WorldEventKind[] = [
      'rival_raid',
      'earthquake',
      'festival',
      'merchant',
      'pilgrims',
      'mana_storm',
    ];
    for (const kind of kinds) {
      let prev = eventScale(kind, 1);
      for (let level = 2; level <= 15; level++) {
        const cur = eventScale(kind, level);
        for (const key of Object.keys(cur)) {
          expect(cur[key], `${kind}.${key} at ${level}`).toBeGreaterThanOrEqual(prev[key]);
        }
        prev = cur;
      }
    }
  });
});

describe('merchantStock', () => {
  it('stocks 3 offers, 4 at level 5+, all distinct', () => {
    expect(merchantStock(1, 7)).toHaveLength(3);
    expect(merchantStock(5, 7)).toHaveLength(4);
    const stock = merchantStock(6, 7);
    expect(new Set(stock.map((o) => o.id)).size).toBe(stock.length);
    expect(new Set(stock.map((o) => o.gain)).size).toBe(stock.length);
  });

  it('is deterministic in (level, seed) and varies with seed', () => {
    expect(merchantStock(4, 12)).toEqual(merchantStock(4, 12));
    expect(merchantStock(4, 12)).not.toEqual(merchantStock(4, 13));
  });

  it('prices every offer in DP and/or mana with a labeled gain', () => {
    for (let seed = 0; seed < 30; seed++) {
      for (const offer of merchantStock(3, seed)) {
        expect(offer.costDp + offer.costMana).toBeGreaterThan(0);
        expect(offer.costDp).toBeGreaterThanOrEqual(0);
        expect(offer.costMana).toBeGreaterThanOrEqual(0);
        expect(offer.label.length).toBeGreaterThan(0);
        expect(offer.gain.length).toBeGreaterThan(0);
      }
    }
  });

  it('charges more at higher stock tiers', () => {
    const total = (level: number) =>
      merchantStock(level, 21).reduce((sum, o) => sum + o.costDp + o.costMana, 0);
    // Same seed picks the same templates at tier 1 vs tier 5... except
    // the count grows at level 5, which only widens the gap.
    expect(total(13)).toBeGreaterThan(total(1));
  });
});

/* ------------------------------------------------------------------ */
/* Endings and legacy                                                  */
/* ------------------------------------------------------------------ */

function endingInputs(overrides: Partial<EndingInputs> = {}): EndingInputs {
  return {
    killCount: 0,
    spared: 0,
    reputation: 0,
    dominantAffinity: null,
    dominantAffinityValue: 0,
    obsessedCount: 0,
    floorsUnlocked: 0,
    dungeonLevel: 1,
    enforcementRepelled: 0,
    contractsCompleted: 0,
    coreDead: false,
    condemnedByConcord: false,
    ...overrides,
  };
}

describe('ENDINGS', () => {
  it('defines all six endings with titles and epilogues', () => {
    const ids: EndingId[] = [
      'slaughterhouse',
      'respectable_institution',
      'obsession_mutation',
      'concord_ally',
      'condemned',
      'core_ascension',
    ];
    expect(Object.keys(ENDINGS).sort()).toEqual([...ids].sort());
    for (const id of ids) {
      expect(ENDINGS[id].id).toBe(id);
      expect(ENDINGS[id].title.length).toBeGreaterThan(0);
      // 2-4 sentences: at least two sentence-ending periods.
      const sentences = ENDINGS[id].epilogue.split('. ').length;
      expect(sentences).toBeGreaterThanOrEqual(2);
      expect(sentences).toBeLessThanOrEqual(4);
    }
  });
});

describe('evaluateEnding', () => {
  it('returns null when no trigger holds', () => {
    expect(evaluateEnding(endingInputs())).toBeNull();
    expect(
      evaluateEnding(endingInputs({ killCount: 30, reputation: 30, contractsCompleted: 1 })),
    ).toBeNull();
  });

  it('condemned: core death or formal condemnation', () => {
    expect(evaluateEnding(endingInputs({ coreDead: true }))).toBe('condemned');
    expect(evaluateEnding(endingInputs({ condemnedByConcord: true }))).toBe('condemned');
  });

  it('core_ascension: floors >= 2 and level >= 12', () => {
    expect(evaluateEnding(endingInputs({ floorsUnlocked: 2, dungeonLevel: 12 }))).toBe(
      'core_ascension',
    );
    expect(evaluateEnding(endingInputs({ floorsUnlocked: 2, dungeonLevel: 11 }))).toBeNull();
    expect(evaluateEnding(endingInputs({ floorsUnlocked: 1, dungeonLevel: 20 }))).toBeNull();
  });

  it('respectable_institution: reputation >= 70 and contracts >= 3', () => {
    expect(evaluateEnding(endingInputs({ reputation: 70, contractsCompleted: 3 }))).toBe(
      'respectable_institution',
    );
    expect(evaluateEnding(endingInputs({ reputation: 69, contractsCompleted: 9 }))).not.toBe(
      'respectable_institution',
    );
    expect(evaluateEnding(endingInputs({ reputation: 100, contractsCompleted: 2 }))).not.toBe(
      'respectable_institution',
    );
  });

  it('concord_ally: trusted, merciful, never fought enforcement', () => {
    const ally = endingInputs({ reputation: 40, killCount: 10, spared: 6 });
    expect(evaluateEnding(ally)).toBe('concord_ally');
    // Spared must exceed half the kills, strictly.
    expect(evaluateEnding({ ...ally, spared: 5 })).toBeNull();
    // One repelled enforcement team ends the alliance path.
    expect(evaluateEnding({ ...ally, enforcementRepelled: 1 })).toBeNull();
    expect(evaluateEnding({ ...ally, reputation: 39 })).toBeNull();
  });

  it('obsession_mutation: two or more obsessed vectors', () => {
    expect(evaluateEnding(endingInputs({ obsessedCount: 2 }))).toBe('obsession_mutation');
    expect(evaluateEnding(endingInputs({ obsessedCount: 1 }))).toBeNull();
  });

  it('slaughterhouse: 60 kills with Blood_Slaughter, or 100 regardless', () => {
    expect(
      evaluateEnding(endingInputs({ killCount: 60, dominantAffinity: 'Blood_Slaughter' })),
    ).toBe('slaughterhouse');
    expect(
      evaluateEnding(endingInputs({ killCount: 59, dominantAffinity: 'Blood_Slaughter' })),
    ).toBeNull();
    expect(
      evaluateEnding(endingInputs({ killCount: 99, dominantAffinity: 'Dungeon_Ecology' })),
    ).toBeNull();
    expect(evaluateEnding(endingInputs({ killCount: 100 }))).toBe('slaughterhouse');
  });

  it('applies the documented priority order', () => {
    const everything = endingInputs({
      killCount: 150,
      spared: 200,
      reputation: 90,
      dominantAffinity: 'Blood_Slaughter',
      obsessedCount: 3,
      floorsUnlocked: 3,
      dungeonLevel: 15,
      contractsCompleted: 5,
    });
    // Ascension beats institution/ally/obsession/slaughterhouse.
    expect(evaluateEnding(everything)).toBe('core_ascension');
    // Death beats ascension.
    expect(evaluateEnding({ ...everything, coreDead: true })).toBe('condemned');
    expect(evaluateEnding({ ...everything, condemnedByConcord: true })).toBe('condemned');
    // Institution beats ally, obsession, and slaughterhouse.
    expect(evaluateEnding({ ...everything, floorsUnlocked: 0 })).toBe('respectable_institution');
    // Ally beats obsession and slaughterhouse.
    expect(evaluateEnding({ ...everything, floorsUnlocked: 0, contractsCompleted: 0 })).toBe(
      'concord_ally',
    );
    // Obsession beats slaughterhouse.
    expect(
      evaluateEnding({
        ...everything,
        floorsUnlocked: 0,
        contractsCompleted: 0,
        reputation: 0,
      }),
    ).toBe('obsession_mutation');
  });
});

describe('legacyForEnding', () => {
  const ids: EndingId[] = [
    'slaughterhouse',
    'respectable_institution',
    'obsession_mutation',
    'concord_ally',
    'condemned',
    'core_ascension',
  ];

  it('gives every ending a distinct trait with real bonuses', () => {
    const traits = ids.map((id) => legacyForEnding(id, null));
    expect(new Set(traits.map((t) => t.id)).size).toBe(6);
    for (const trait of traits) {
      expect(trait.label.length).toBeGreaterThan(0);
      expect(trait.description.length).toBeGreaterThan(0);
      expect(trait.startingManaBonus + trait.startingDpBonus).toBeGreaterThan(0);
      expect(trait.scarFloorBonus).toBeGreaterThan(0);
      expect(Object.keys(trait.affinitySeed)).toHaveLength(1);
      expect(Object.values(trait.affinitySeed)[0]).toBeGreaterThan(0);
    }
  });

  it('seeds the dominant affinity when there is one', () => {
    const trait = legacyForEnding('slaughterhouse', 'Trap_Architecture');
    expect(trait.affinitySeed).toEqual({ Trap_Architecture: 15 });
  });

  it('falls back to a thematic affinity when none dominates', () => {
    expect(legacyForEnding('slaughterhouse', null).affinitySeed).toEqual({
      Blood_Slaughter: 15,
    });
    expect(legacyForEnding('core_ascension', null).affinitySeed).toEqual({
      Arcane_Engineering: 15,
    });
  });

  it('makes obsession the deepest scar and ascension the richest start', () => {
    const scars = ids.map((id) => legacyForEnding(id, null).scarFloorBonus);
    expect(legacyForEnding('obsession_mutation', null).scarFloorBonus).toBe(Math.max(...scars));
    const mana = ids.map((id) => legacyForEnding(id, null).startingManaBonus);
    expect(legacyForEnding('core_ascension', null).startingManaBonus).toBe(Math.max(...mana));
  });
});

describe('legacySummary', () => {
  it('summarizes the run in one line with title and stats', () => {
    const summary = legacySummary(
      'respectable_institution',
      endingInputs({
        killCount: 12,
        spared: 30,
        reputation: 85,
        contractsCompleted: 4,
        dungeonLevel: 7,
        floorsUnlocked: 1,
        obsessedCount: 1,
        dominantAffinity: 'Dungeon_Ecology',
        dominantAffinityValue: 55,
      }),
    );
    expect(summary).toContain(ENDINGS.respectable_institution.title);
    expect(summary).toContain('12 slain');
    expect(summary).toContain('30 spared');
    expect(summary).toContain('+85');
    expect(summary).toContain('4 contracts');
    expect(summary).toContain('level 7');
    expect(summary).toContain('2 floors');
    expect(summary).not.toContain('\n');
  });

  it('handles negative reputation and no dominant affinity', () => {
    const summary = legacySummary('condemned', endingInputs({ killCount: 45, reputation: -80 }));
    expect(summary).toContain('-80');
    expect(summary).toContain('1 floor deep');
    expect(summary).not.toContain('dominant');
  });
});

describe('player-facing legibility', () => {
  it('reputation changes read as signed delta plus plain reason', () => {
    expect(reputationChangeText(3, 'spared_party')).toBe('+3 reputation: spared a fleeing party');
    expect(reputationChangeText(10, 'contract_complete')).toBe(
      '+10 reputation: contract fulfilled',
    );
    expect(reputationChangeText(3, 'toll_fair')).toBe('+3 reputation: fair tolls collected');
    expect(reputationChangeText(-12, 'fleeing_killed')).toBe(
      '-12 reputation: killed someone fleeing',
    );
  });

  it('core-death ending carries a plain lesson', () => {
    expect(ENDINGS.condemned.epilogue).toContain('Lesson:');
    expect(ENDINGS.condemned.epilogue).toContain('Dread');
  });
});
