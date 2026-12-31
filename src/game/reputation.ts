/**
 * Reputation: the legal-dungeon path.
 *
 * The Concord of the Open Threshold grades every registered dungeon on a
 * single scale, -100 (condemned) to +100 (a respectable institution),
 * starting at 0. This module is the rich version of that grade: bands,
 * diegetic labels, event deltas, guild contracts, bribes, inspections,
 * and tourist traffic. It is pure logic — no state, no I/O.
 *
 * NOTE: `GuildState.standing` in types.ts is the older, thinner field
 * (0 neutral, negative worse). The engine owns syncing it: whenever
 * reputation changes, `standing = reputation`. Nothing here reads or
 * writes GameState.
 */

import { hash01 } from '../util';

/** Lowest reputation: condemned by the Concord. */
export const REPUTATION_MIN = -100;
/** Highest reputation: a respectable institution. */
export const REPUTATION_MAX = 100;
/** Every dungeon starts ungraded-but-tolerated, at zero. */
export const REPUTATION_START = 0;

export type ReputationBand =
  'condemned' | 'suspect' | 'tolerated' | 'licensed' | 'respectable' | 'institution';

/**
 * Band thresholds (lower bound inclusive):
 *   condemned    -100 .. -61   the Concord has signed something
 *   suspect       -60 .. -21   watched, audited, whispered about
 *   tolerated     -20 ..  19   registered; nobody is happy, nobody acts
 *   licensed       20 ..  49   may toll, host, and sign contracts
 *   respectable    50 ..  79   the guild stamps your toll receipts
 *   institution    80 .. 100   schoolchildren tour the safe floors
 */
export function reputationBand(rep: number): ReputationBand {
  const r = clampReputation(rep);
  if (r < -60) return 'condemned';
  if (r < -20) return 'suspect';
  if (r < 20) return 'tolerated';
  if (r < 50) return 'licensed';
  if (r < 80) return 'respectable';
  return 'institution';
}

/** Diegetic one-liner for the stat screen / whisper feed, per band. */
export function reputationLabel(rep: number): string {
  switch (reputationBand(rep)) {
    case 'condemned':
      return 'Condemned. The order is signed. Only the date is blank.';
    case 'suspect':
      return 'Suspect. Your file sits on top of the pile, and the clerk has stopped dusting it.';
    case 'tolerated':
      return 'Tolerated. Registered, unremarkable, one bad week from a letter with a seal on it.';
    case 'licensed':
      return 'Licensed Delve. The guild stamps your toll receipts and pretends not to read them.';
    case 'respectable':
      return 'Respectable. Parties book ahead now. Some leave reviews. The innkeeper frames the bad ones.';
    case 'institution':
      return 'Institution. Schoolchildren tour the safe floors. Nobody asks what made them safe.';
  }
}

export function clampReputation(rep: number): number {
  if (!Number.isFinite(rep)) return REPUTATION_START;
  return Math.max(REPUTATION_MIN, Math.min(REPUTATION_MAX, rep));
}

/**
 * Reputation change per named event. Signs: lawful, hospitable, and
 * paperwork-friendly acts raise the grade; violence against the
 * protected and contempt for the rules crater it. Magnitudes are tuned
 * so one atrocity (fleeing_killed, -12) undoes roughly a contract and
 * a festival, and climbing from tolerated to licensed takes sustained
 * good behavior, not one nice afternoon.
 */
export const REPUTATION_DELTAS: Record<string, number> = {
  // Lawful income and hospitality.
  toll_fair: 3,
  merchant_fair: 3,
  tourist_happy: 4,
  pilgrim_hosted: 4,
  lore_shared: 3,
  spared_party: 3,
  festival_hosted: 6,
  rival_culled: 5,
  contract_complete: 10,
  inspector_impressed: 10,
  // Refusing corruption, submitting to process.
  bribe_refused: 4,
  enforcement_submitted: 5,
  // Corruption and extortion.
  bribe_accepted: -8,
  toll_extortionate: -6,
  contract_failed: -5,
  tourist_harmed: -10,
  // Rule-breaking and violence against the protected.
  rule_breach: -10,
  fleeing_killed: -12,
  enforcement_repelled: -15,
  envoy_harmed: -25,
};

/** Plain-language reason for each reputation event, for player-facing messages. */
export const REPUTATION_REASONS: Record<string, string> = {
  toll_fair: 'fair tolls collected',
  merchant_fair: 'fair dealing with the merchant',
  tourist_happy: 'tourists left happy',
  pilgrim_hosted: 'pilgrims hosted safely',
  lore_shared: 'lore shared with the guild',
  spared_party: 'spared a fleeing party',
  festival_hosted: 'hosted a festival',
  rival_culled: 'culled a rival dungeon',
  contract_complete: 'contract fulfilled',
  inspector_impressed: 'impressed the inspector',
  bribe_refused: 'refused a bribe',
  enforcement_submitted: 'submitted to enforcement',
  bribe_accepted: 'bribe accepted',
  bribe_rejected: 'the guild rejected the bribe',
  inspector_unimpressed: 'the inspector was unimpressed',
  toll_extortionate: 'extortionate tolls',
  contract_failed: 'contract failed',
  tourist_harmed: 'a tourist was harmed',
  rule_breach: 'broke a guild rule',
  fleeing_killed: 'killed someone fleeing',
  enforcement_repelled: 'repelled guild enforcement',
  envoy_harmed: 'harmed a guild envoy',
};

/** "+3 reputation: spared a fleeing party" — the legible form of a change. */
export function reputationChangeText(delta: number, eventKey: string): string {
  const reason = REPUTATION_REASONS[eventKey] ?? eventKey.replace(/_/g, ' ');
  return `${delta >= 0 ? '+' : ''}${delta} reputation: ${reason}`;
}

/**
 * Apply a named reputation event, clamped to [-100, 100].
 * Unknown event keys are a no-op (the clamped input), so a typo in a
 * caller can never silently invent a delta.
 */
export function applyReputation(rep: number, eventKey: string): number {
  const delta = REPUTATION_DELTAS[eventKey] ?? 0;
  return clampReputation(clampReputation(rep) + delta);
}

/**
 * How hard the next enforcement team comes, relative to the engine's
 * baseline (threat = dungeonLevel + 3, five enforcers). A dungeon in
 * good standing gets an audit escort with swords; a condemned one
 * gets Captain Brandt's best and extras. Bonuses may be negative —
 * the engine floors the resulting threat/team size at sane minimums.
 */
export function enforcementSeverity(rep: number): {
  threatBonus: number;
  teamSizeBonus: number;
  label: string;
} {
  switch (reputationBand(rep)) {
    case 'condemned':
      return {
        threatBonus: 2,
        teamSizeBonus: 2,
        label: 'Extermination detail. Brandt brings extras. No paperwork, no warning bell.',
      };
    case 'suspect':
      return {
        threatBonus: 1,
        teamSizeBonus: 1,
        label: 'Hard enforcement. The Concord expects a fight and has staffed for one.',
      };
    case 'tolerated':
      return {
        threatBonus: 0,
        teamSizeBonus: 0,
        label: 'Standard enforcement. Five enforcers, one order, no conversation.',
      };
    case 'licensed':
      return {
        threatBonus: -1,
        teamSizeBonus: -1,
        label: 'Measured enforcement. A licensed delve gets the benefit of exactly one doubt.',
      };
    case 'respectable':
      return {
        threatBonus: -1,
        teamSizeBonus: -2,
        label: 'Reluctant enforcement. Nobody wants their name on the order that closed you.',
      };
    case 'institution':
      return {
        threatBonus: -2,
        teamSizeBonus: -3,
        label: 'Audit escort. Two enforcers and an inspector who keeps apologizing to the stone.',
      };
  }
}

/* ------------------------------------------------------------------ */
/* Guild contracts                                                     */
/* ------------------------------------------------------------------ */

export interface GuildContract {
  id: string;
  kind: 'deliver' | 'host_inspection' | 'cull_rival' | 'escort_tourists' | 'toll_quota';
  title: string;
  description: string;
  target: number;
  progress: number;
  rewardDp: number;
  rewardRep: number;
  /** Sim time (seconds) after which the offer/contract lapses. */
  expiresAt: number;
  status: 'offered' | 'active' | 'complete' | 'failed' | 'expired';
}

interface ContractTemplate {
  kind: GuildContract['kind'];
  title: string;
  description: string;
  /** Minimum reputation to be offered this kind. */
  minRep: number;
  /** Minimum dungeon level to be offered this kind. */
  minLevel: number;
  baseTarget: number;
  targetPerLevel: number;
  baseRewardDp: number;
  rewardRep: number;
}

const CONTRACT_TEMPLATES: ContractTemplate[] = [
  {
    kind: 'deliver',
    title: 'Deliver the Deep Yield',
    description:
      'The Concord buys what the rock gives up, no questions past the second one. Deliver minerals and relics to the ' +
      'threshold courier. The ledger will say something nice. It will hurt them to write it.',
    minRep: -20,
    minLevel: 1,
    baseTarget: 3,
    targetPerLevel: 1,
    baseRewardDp: 30,
    rewardRep: 6,
  },
  {
    kind: 'toll_quota',
    title: 'Honest Tolls, Counted',
    description:
      'Collect the threshold toll in the open, same price for the rich and the bleeding, until the quota is met. ' +
      'Stamped receipts only. The guild checks the stamps. The guild checks everything.',
    minRep: -20,
    minLevel: 1,
    baseTarget: 40,
    targetPerLevel: 15,
    baseRewardDp: 25,
    rewardRep: 5,
  },
  {
    kind: 'host_inspection',
    title: 'Host the Inspection',
    description:
      'An inspector will walk the halls, count the traps, and write down what she smells. ' +
      'Keep the way open and the fleeing alive. She leaves when she is satisfied, not before.',
    minRep: 20,
    minLevel: 1,
    baseTarget: 1,
    targetPerLevel: 0,
    baseRewardDp: 40,
    rewardRep: 10,
  },
  {
    kind: 'escort_tourists',
    title: 'Escort the Curious',
    description:
      'Paying visitors want a real dungeon and a story they survive telling. ' +
      'Walk them through. Keep the monsters fed and polite. Return them unbitten, or at least unmissed.',
    minRep: 20,
    minLevel: 2,
    baseTarget: 6,
    targetPerLevel: 2,
    baseRewardDp: 35,
    rewardRep: 7,
  },
  {
    kind: 'cull_rival',
    title: 'Cull the Rival Below',
    description:
      'An unregistered rival is eating the neighborhood, starting with the shepherds. The Concord cannot be ' +
      'seen to act, so it hires the registered dungeon instead. You. Try to look surprised.',
    minRep: 0,
    minLevel: 3,
    baseTarget: 5,
    targetPerLevel: 2,
    baseRewardDp: 60,
    rewardRep: 8,
  },
];

/**
 * Contract offers for a dungeon of this standing. Deterministic in
 * (rep, dungeonLevel, now, seed): the same inputs always produce the
 * same offers, so the engine can regenerate rather than persist them.
 *
 * Suspect and condemned dungeons get nothing — the Concord does not
 * sign paperwork with a dungeon it may have to bury. Tolerated
 * dungeons see 2 offers; licensed and above see 3. Targets and Dread
 * rewards scale with dungeon level, and Dread rewards carry a reputation
 * premium (+1% per point of positive reputation), so good standing
 * literally pays better.
 */
export function offerContracts(
  rep: number,
  dungeonLevel: number,
  now: number,
  seed: number,
): GuildContract[] {
  const r = clampReputation(rep);
  if (r < -20) return [];
  const level = Math.max(1, Math.floor(dungeonLevel) || 1);
  const eligible = CONTRACT_TEMPLATES.filter((t) => r >= t.minRep && level >= t.minLevel);
  if (eligible.length === 0) return [];

  // Deterministic shuffle: sort by a per-template hash of the seed.
  const shuffled = eligible
    .map((t, i) => ({ t, key: hash01(seed, 101 + i * 17) }))
    .sort((a, b) => a.key - b.key)
    .map((entry) => entry.t);

  const count = Math.min(eligible.length, r >= 20 ? 3 : 2);
  const repPremium = 1 + Math.max(0, r) / 100;
  return shuffled.slice(0, count).map((t, i) => {
    const jitter = 0.9 + hash01(seed, 307 + i * 31) * 0.2;
    const rewardDp = Math.round(t.baseRewardDp * (1 + (level - 1) * 0.25) * repPremium * jitter);
    return {
      id: `contract_${seed | 0}_${i}_${t.kind}`,
      kind: t.kind,
      title: t.title,
      description: t.description,
      target: t.baseTarget + t.targetPerLevel * (level - 1),
      progress: 0,
      rewardDp,
      rewardRep: t.rewardRep,
      // Offers stay open 10-20 minutes of sim time.
      expiresAt: now + 600 + Math.floor(hash01(seed, 503 + i * 13) * 600),
      status: 'offered' as const,
    };
  });
}

/**
 * Advance a contract by `amount` (deliveries made, toll Dread collected,
 * tourists escorted...). Pure: returns a new object, never mutates.
 *
 * - Terminal contracts (complete/failed/expired) are returned unchanged.
 * - Past `expiresAt` the contract expires instead of progressing, even
 *   if the amount would have completed it; exactly at `expiresAt` it
 *   still counts.
 * - Progress clamps at the target; reaching it completes the contract.
 * - Negative amounts are ignored (progress never goes backwards).
 * - An 'offered' contract that gains progress becomes 'active'.
 *   ('failed' is set by the engine, e.g. tourists harmed mid-escort.)
 */
export function progressContract(c: GuildContract, amount: number, now: number): GuildContract {
  if (c.status === 'complete' || c.status === 'failed' || c.status === 'expired') {
    return { ...c };
  }
  if (now > c.expiresAt) {
    return { ...c, status: 'expired' };
  }
  const gained = Number.isFinite(amount) ? Math.max(0, amount) : 0;
  const progress = Math.min(c.target, c.progress + gained);
  if (progress >= c.target) {
    return { ...c, progress, status: 'complete' };
  }
  return { ...c, progress, status: progress > 0 ? 'active' : c.status };
}

/* ------------------------------------------------------------------ */
/* Bribes and inspections                                              */
/* ------------------------------------------------------------------ */

/**
 * Offer Dread to make a guild problem go away. Deterministic in
 * (rep, dpOffered, seed).
 *
 * The going rate rises with reputation — officials dealing with a
 * respectable dungeon have careers to lose — from ~25 Dread at neutral
 * to ~100 Dread near institution, with a seeded ±20% wobble. An offer
 * under half the rate is an insult and costs reputation; under the
 * rate is a refused embarrassment; at or over it, the bribe is taken
 * and the grade still drops (bribe_accepted, -8) because the Concord
 * writes everything down, including this. Institutions cannot bribe
 * anyone: at rep >= 80 the offer is refused with horror, always.
 */
export function bribeOutcome(
  rep: number,
  dpOffered: number,
  seed: number,
): { accepted: boolean; repDelta: number; message: string } {
  const r = clampReputation(rep);
  const offered = Number.isFinite(dpOffered) ? dpOffered : 0;
  if (r >= 80) {
    return {
      accepted: false,
      repDelta: -4,
      message:
        'The official steps back like the pouch smells. An institution does not bribe. The attempt is ' +
        'recorded in a hand that shakes — scandal, or fear of Maud. Same handwriting.',
    };
  }
  const jitter = 0.8 + hash01(seed, 911) * 0.4;
  const rate = Math.round((25 + Math.max(0, r)) * jitter);
  if (offered < rate / 2) {
    return {
      accepted: false,
      repDelta: -6,
      message:
        `The pouch is weighed once, in the palm, and handed back. ` +
        `"The Concord's dignity costs more than ${Math.max(0, Math.floor(offered))} Dread. So does its silence."`,
    };
  }
  if (offered < rate) {
    return {
      accepted: false,
      repDelta: -1,
      message:
        'A long look at the pouch. "Come back when the offer respects us both." ' +
        'The refusal goes in the file. So does the amount. Especially the amount.',
    };
  }
  return {
    accepted: true,
    repDelta: REPUTATION_DELTAS.bribe_accepted,
    message:
      'The Dread goes into a sleeve without a sound. The problem goes with it. ' +
      'Somewhere, a second ledger records both. Maud keeps the second ledger.',
  };
}

/**
 * How an inspection lands, given what there is to show off. An
 * imposing boss room (+5), a lore collection worth reading
 * (+1 per 2 fragments, cap +5), and honest toll income on the books
 * (+1 per 20 Dread, cap +4) all impress; showing the inspector nothing
 * at all costs -2. A suspect-or-worse dungeon is distrusted, so any
 * positive gain is halved (rounded down). Total is capped at +12,
 * just above the flat inspector_impressed delta.
 */
export function impressOutcome(args: {
  rep: number;
  bossRoomImposing: boolean;
  loreCollected: number;
  tollIncome: number;
}): { repDelta: number; message: string } {
  const lore = Math.max(0, Math.floor(args.loreCollected) || 0);
  const toll = Math.max(0, Math.floor(args.tollIncome) || 0);
  let score = 0;
  if (args.bossRoomImposing) score += 5;
  score += Math.min(5, Math.floor(lore / 2));
  score += Math.min(4, Math.floor(toll / 20));

  if (score === 0) {
    return {
      repDelta: -2,
      message:
        'The inspector walks bare stone, torch low, and writes one word: ' +
        '"Unimpressive." Underlined twice. The second line cuts the page.',
    };
  }
  let repDelta = Math.min(12, score);
  if (clampReputation(args.rep) < -20) repDelta = Math.floor(repDelta / 2);
  const message =
    repDelta >= 9
      ? 'Maud Vellum closes the ledger. "Filed under assets," she says. ' +
        'From her, that is nearly a love letter. She would deny it under oath.'
      : repDelta >= 5
        ? 'The inspector counts the boss room, the archive, the stamped receipts. ' +
          '"Standards," she says, surprised. "Keep them. I will check."'
        : 'The inspection ends without incident. From the Concord, silence is praise.';
  return { repDelta, message };
}

/* ------------------------------------------------------------------ */
/* Tourists                                                            */
/* ------------------------------------------------------------------ */

/**
 * Tourist traffic for a dungeon of this standing and level. Nobody
 * tours a condemned or suspect dungeon — the brochures would be
 * evidence. From tolerated upward, both party size and the toll each
 * tourist happily pays grow with reputation and dungeon level
 * (a deeper, grander delve is a better story). Count caps at 40.
 */
export function touristVisit(
  rep: number,
  dungeonLevel: number,
): { count: number; tollPerTourist: number; label: string } {
  const level = Math.max(1, Math.floor(dungeonLevel) || 1);
  switch (reputationBand(rep)) {
    case 'condemned':
    case 'suspect':
      return {
        count: 0,
        tollPerTourist: 0,
        label: 'No tourists. The travel office has your hill marked in red, and the red is fresh.',
      };
    case 'tolerated':
      return {
        count: Math.min(40, 2 + level),
        tollPerTourist: 2,
        label:
          'A few sightseers in rented helmets. Waivers signed in triplicate. One is already crying.',
      };
    case 'licensed':
      return {
        count: Math.min(40, 4 + level),
        tollPerTourist: 3,
        label:
          'A licensed tour group, guide flag high, monsters fed beforehand and on their best behavior.',
      };
    case 'respectable':
      return {
        count: Math.min(40, 6 + level * 2),
        tollPerTourist: 4,
        label:
          'Booked-out tours. A gift stall at the threshold sells little stone cores. The innkeeper takes a cut.',
      };
    case 'institution':
      return {
        count: Math.min(40, 10 + level * 3),
        tollPerTourist: 5,
        label:
          'School trips, honeymooners, a queue down the path. The core is a landmark. Landmarks get plaques, then thieves.',
      };
  }
}
