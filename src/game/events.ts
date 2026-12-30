/**
 * World events: the surface (and the stone) occasionally happens to
 * the dungeon, instead of the other way around.
 *
 * Pure scheduler logic. The engine owns applying an event's effects;
 * this module owns WHEN things happen and HOW BIG they are:
 *
 *   const s0 = initialEventState(now);
 *   const s1 = scheduleNextEvent(s0, now, level, rng); // pick + time it
 *   dueOmen(s1, t)   // whisper the omen ~45s before it lands
 *   dueEvent(s1, t)  // it lands; engine applies eventScale(kind, level)
 *   const s2 = scheduleNextEvent(s1, t, level, rng);   // record + next
 *
 * The pending event's kind lives in `omenKind` (there is deliberately
 * no separate nextKind field): it is set when scheduled, whispered at
 * `omenAt`, and due at `nextEventAt`. Calling scheduleNextEvent at or
 * after `nextEventAt` treats the pending event as fired — it becomes
 * the active event, starts its per-kind cooldown, and is remembered
 * as `lastKind` so the scheduler avoids immediate repeats.
 */

export type WorldEventKind =
  'rival_raid' | 'earthquake' | 'festival' | 'merchant' | 'pilgrims' | 'mana_storm';

export interface WorldEventDef {
  kind: WorldEventKind;
  title: string;
  /** Whisper text shown ~45s before the event lands. */
  omen: string;
  /** Dungeon level required before this event can be scheduled. */
  minLevel: number;
  /** Relative selection weight among eligible kinds. */
  weight: number;
  /** Seconds after firing before this kind can be scheduled again. */
  cooldownSeconds: number;
  /** Seconds the event stays "active" once it lands. */
  durationSeconds: number;
}

export const WORLD_EVENTS: WorldEventDef[] = [
  {
    kind: 'rival_raid',
    title: 'Rival Raid',
    omen:
      'Something is digging toward you with intent. The rock carries a rhythm ' +
      'that is not yours, and it is getting closer.',
    minLevel: 2,
    weight: 3,
    cooldownSeconds: 900,
    durationSeconds: 120,
  },
  {
    kind: 'earthquake',
    title: 'Earthquake',
    omen:
      'Dust sifts from ceilings that have never shed dust. Deep below, the ' +
      'stone is clearing its throat.',
    minLevel: 1,
    weight: 2,
    cooldownSeconds: 1200,
    durationSeconds: 30,
  },
  {
    kind: 'festival',
    title: 'Threshold Festival',
    omen:
      'Bunting. Somewhere above, someone is stringing bunting over your ' +
      'entrance and arguing about the price of commemorative torches.',
    minLevel: 2,
    weight: 2,
    cooldownSeconds: 1500,
    durationSeconds: 300,
  },
  {
    kind: 'merchant',
    title: 'The Merchant Calls',
    omen:
      'A bell, very small and very smug, rings somewhere up the path. ' +
      'Commerce is coming down to see you.',
    minLevel: 1,
    weight: 3,
    cooldownSeconds: 600,
    durationSeconds: 240,
  },
  {
    kind: 'pilgrims',
    title: 'Pilgrims',
    omen:
      'Candles on the path, in a line, carried by people singing quietly. ' +
      'They have decided the dungeon means something.',
    minLevel: 3,
    weight: 2,
    cooldownSeconds: 1200,
    durationSeconds: 240,
  },
  {
    kind: 'mana_storm',
    title: 'Mana Storm',
    omen:
      'The mana in the stone is standing on end. Above the hill, compasses ' +
      'are about to have a very interesting evening.',
    minLevel: 2,
    weight: 2,
    cooldownSeconds: 900,
    durationSeconds: 180,
  },
];

export function worldEventDef(kind: WorldEventKind): WorldEventDef {
  // WORLD_EVENTS covers every WorldEventKind by construction.
  return WORLD_EVENTS.find((d) => d.kind === kind) as WorldEventDef;
}

export interface EventSchedulerState {
  /** Sim time the pending event lands (finite sentinel when none scheduled). */
  nextEventAt: number;
  /** Most recently fired kind; the scheduler avoids repeating it. */
  lastKind: WorldEventKind | null;
  /** Per-kind sim time before which that kind cannot fire again. */
  cooldownUntil: Record<string, number>;
  /** Currently active event kind, if any. */
  activeKind: WorldEventKind | null;
  /** Sim time the active event ends. */
  activeUntil: number;
  /** Sim time to whisper the omen (nextEventAt - OMEN_LEAD_SECONDS). */
  omenAt: number;
  /** Pending event kind (set at schedule time, whispered, then due). */
  omenKind: WorldEventKind | null;
  /** Omen already whispered for the pending event (engine sets this;
   * omenKind must survive until the event lands). Optional for old saves. */
  omenAnnounced?: boolean;
}

/** Seconds between the omen whisper and the event landing. */
export const OMEN_LEAD_SECONDS = 45;
/** Shortest gap between scheduling and the next event landing. */
export const MIN_EVENT_INTERVAL = 240;
/** Longest gap at dungeon level 1; the ceiling shrinks as level rises. */
export const MAX_EVENT_INTERVAL = 600;

/**
 * Fresh scheduler: nothing pending, nothing active, no cooldowns.
 * `now` is accepted for symmetry with the other entry points; the
 * first event is only timed once scheduleNextEvent is called.
 */
export function initialEventState(now: number): EventSchedulerState {
  // Finite sentinel times (JSON-save-safe): the engine calls
  // scheduleNextEvent once sim time reaches nextEventAt with no
  // pending kind, which picks the first event 240-600s out.
  return {
    nextEventAt: now + 300,
    lastKind: null,
    cooldownUntil: {},
    activeKind: null,
    activeUntil: 0,
    omenAt: now + 255,
    omenKind: null,
    omenAnnounced: false,
  };
}

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(1 - Number.EPSILON, v));
}

/**
 * Schedule the next event. Pure: returns a new state.
 *
 * Interval: uniform in [240, ceiling] seconds, where the ceiling
 * shrinks with dungeon level — 600s at level 1, -20s per extra level,
 * floored at 360s (level 13+) — so a grander dungeon is happened to
 * more often, but never more often than every 240s nor (at low level)
 * left quiet longer than 600s. The omen is set exactly 45s before.
 *
 * Selection: weighted by WorldEventDef.weight among kinds whose
 * minLevel is met and whose cooldown has expired by the fire time.
 * The previously fired kind is excluded when any alternative exists.
 * If NOTHING is eligible (every kind gated or cooling down), the
 * returned state has no pending event (omenKind null, nextEventAt =
 * now + interval): the engine should call again after that time
 * rather than the scheduler breaking a cooldown or the interval bound.
 *
 * If the incoming state has a pending event that is already due
 * (now >= nextEventAt), it is recorded as fired first: it becomes
 * active for its duration, its cooldown starts at `now`, and it
 * becomes lastKind. An expired active event is cleared.
 *
 * `rng` is called exactly twice (interval, then selection) so seeded
 * runs stay reproducible.
 */
export function scheduleNextEvent(
  state: EventSchedulerState,
  now: number,
  dungeonLevel: number,
  rng: () => number,
): EventSchedulerState {
  const level = Math.max(1, Math.floor(dungeonLevel) || 1);
  const cooldownUntil = { ...state.cooldownUntil };
  let { lastKind, activeKind, activeUntil } = state;

  // Record a due pending event as fired.
  if (state.omenKind !== null && now >= state.nextEventAt) {
    const def = worldEventDef(state.omenKind);
    lastKind = def.kind;
    activeKind = def.kind;
    activeUntil = now + def.durationSeconds;
    cooldownUntil[def.kind] = now + def.cooldownSeconds;
  } else if (activeKind !== null && now >= activeUntil) {
    activeKind = null;
    activeUntil = 0;
  }

  const ceiling = Math.max(360, MAX_EVENT_INTERVAL - (level - 1) * 20);
  const interval = MIN_EVENT_INTERVAL + clamp01(rng()) * (ceiling - MIN_EVENT_INTERVAL);
  const nextEventAt = now + interval;

  const eligible = WORLD_EVENTS.filter(
    (d) => level >= d.minLevel && (cooldownUntil[d.kind] ?? 0) <= nextEventAt,
  );
  const pool = eligible.length > 1 ? eligible.filter((d) => d.kind !== lastKind) : eligible;

  const pickRoll = clamp01(rng());
  if (pool.length === 0) {
    return {
      nextEventAt,
      lastKind,
      cooldownUntil,
      activeKind,
      activeUntil,
      omenAt: nextEventAt,
      omenKind: null,
      omenAnnounced: false,
    };
  }
  const totalWeight = pool.reduce((sum, d) => sum + d.weight, 0);
  let cursor = pickRoll * totalWeight;
  let chosen = pool[pool.length - 1];
  for (const def of pool) {
    cursor -= def.weight;
    if (cursor < 0) {
      chosen = def;
      break;
    }
  }

  return {
    nextEventAt,
    lastKind,
    cooldownUntil,
    activeKind,
    activeUntil,
    omenAt: nextEventAt - OMEN_LEAD_SECONDS,
    omenKind: chosen.kind,
    omenAnnounced: false,
  };
}

/** The pending kind once its omen should be whispered, else null. */
export function dueOmen(state: EventSchedulerState, now: number): WorldEventKind | null {
  if (state.omenKind === null || state.omenAnnounced) return null;
  return now >= state.omenAt && now < state.nextEventAt ? state.omenKind : null;
}

/** The pending kind once it lands, else null. */
export function dueEvent(state: EventSchedulerState, now: number): WorldEventKind | null {
  if (state.omenKind === null) return null;
  return now >= state.nextEventAt ? state.omenKind : null;
}

/**
 * How big an event is at this dungeon level. Every magnitude is
 * non-decreasing in level (a grander dungeon draws grander trouble
 * and grander crowds):
 *
 *   rival_raid   raiders 3 + floor(level/2); threatBonus floor(level/3)
 *   earthquake   roomsAffected 1 + floor(level/3);
 *                mineralChance 0.25 + 0.03*level, capped at 0.6
 *   festival     tourists 6 + 2*level; toll (per tourist) 3 + floor(level/2)
 *   merchant     stockTier 1 + floor((level-1)/3), capped at 5
 *   pilgrims     count 3 + level; repGain 4 (matches pilgrim_hosted)
 *   mana_storm   emissionMultiplier 1.5 + 0.1*level, capped at 2.5;
 *                duration = the def's durationSeconds
 */
export function eventScale(kind: WorldEventKind, dungeonLevel: number): Record<string, number> {
  const level = Math.max(1, Math.floor(dungeonLevel) || 1);
  switch (kind) {
    case 'rival_raid':
      return { raiders: 3 + Math.floor(level / 2), threatBonus: Math.floor(level / 3) };
    case 'earthquake':
      return {
        roomsAffected: 1 + Math.floor(level / 3),
        mineralChance: Math.min(0.6, 0.25 + 0.03 * level),
      };
    case 'festival':
      return { tourists: 6 + level * 2, toll: 3 + Math.floor(level / 2) };
    case 'merchant':
      return { stockTier: Math.min(5, 1 + Math.floor((level - 1) / 3)) };
    case 'pilgrims':
      return { count: 3 + level, repGain: 4 };
    case 'mana_storm':
      return {
        emissionMultiplier: Math.min(2.5, 1.5 + 0.1 * level),
        duration: worldEventDef(kind).durationSeconds,
      };
  }
}

/* ------------------------------------------------------------------ */
/* Merchant stock                                                      */
/* ------------------------------------------------------------------ */

export interface MerchantOffer {
  id: string;
  label: string;
  costDp: number;
  costMana: number;
  /**
   * Machine-readable gain for the engine to apply, e.g.
   * 'random_undiscovered_element', 'blueprint:random', 'core_heal:25',
   * 'mana:40', 'dp:30', 'trap_kit:3', 'lore_fragment:random'.
   */
  gain: string;
}

/** Deterministic [0, 1) hash of (seed, salt); splitmix-style finalizer. */
function hash01(seed: number, salt: number): number {
  let h = (seed | 0) ^ 0x9e3779b9;
  h = Math.imul(h ^ (salt | 0), 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

interface OfferTemplate {
  key: string;
  label: string;
  /** Base costs at stock tier 1; scaled by tier when stocked. */
  baseCostDp: number;
  baseCostMana: number;
  gain: (tier: number) => string;
}

const OFFER_TEMPLATES: OfferTemplate[] = [
  {
    key: 'element',
    label: 'A sealed vial of something the dungeon has never tasted',
    baseCostDp: 45,
    baseCostMana: 0,
    gain: () => 'random_undiscovered_element',
  },
  {
    key: 'blueprint',
    label: "A rolled blueprint, still warm from somebody else's dungeon",
    baseCostDp: 60,
    baseCostMana: 0,
    gain: () => 'blueprint:random',
  },
  {
    key: 'healing',
    label: 'Core-suture resin, guaranteed to hold a heart of stone together',
    baseCostDp: 35,
    baseCostMana: 0,
    gain: (tier) => `core_heal:${15 + tier * 10}`,
  },
  {
    key: 'mana_trade',
    label: 'Bottled mana, vintage unspecified, glow guaranteed',
    baseCostDp: 30,
    baseCostMana: 0,
    gain: (tier) => `mana:${25 + tier * 15}`,
  },
  {
    key: 'dp_trade',
    label: 'The merchant buys raw mana and pays in honest DP',
    baseCostDp: 0,
    baseCostMana: 40,
    gain: (tier) => `dp:${20 + tier * 10}`,
  },
  {
    key: 'trap_kit',
    label: 'A trap kit: springs, spite, and an instruction leaflet',
    baseCostDp: 25,
    baseCostMana: 10,
    gain: (tier) => `trap_kit:${2 + tier}`,
  },
  {
    key: 'lore',
    label: "A dead adventurer's journal, sold without questions either way",
    baseCostDp: 20,
    baseCostMana: 0,
    gain: () => 'lore_fragment:random',
  },
];

/**
 * The merchant's stock for this visit: 3 distinct offers, 4 once the
 * dungeon is level 5+ (a grander dungeon rates a fuller pack).
 * Deterministic in (dungeonLevel, seed). Costs scale with the stock
 * tier from eventScale('merchant', level) — +25% per tier above 1 —
 * with a seeded ±15% haggle wobble per offer. Exactly one side of
 * each trade is the price: DP or mana, never both, except the trap
 * kit, which honestly costs both.
 */
export function merchantStock(dungeonLevel: number, seed: number): MerchantOffer[] {
  const level = Math.max(1, Math.floor(dungeonLevel) || 1);
  const tier = eventScale('merchant', level).stockTier;
  const tierScale = 1 + (tier - 1) * 0.25;
  const count = level >= 5 ? 4 : 3;

  const shuffled = OFFER_TEMPLATES.map((t, i) => ({ t, key: hash01(seed, 211 + i * 19) }))
    .sort((a, b) => a.key - b.key)
    .map((entry) => entry.t);

  return shuffled.slice(0, count).map((t, i) => {
    const wobble = 0.85 + hash01(seed, 401 + i * 23) * 0.3;
    const scale = (base: number) =>
      base === 0 ? 0 : Math.max(1, Math.round(base * tierScale * wobble));
    return {
      id: `offer_${seed | 0}_${i}_${t.key}`,
      label: t.label,
      costDp: scale(t.baseCostDp),
      costMana: scale(t.baseCostMana),
      gain: t.gain(tier),
    };
  });
}
