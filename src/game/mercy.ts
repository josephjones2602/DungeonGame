/**
 * "Spare the fleeing" — the mercy command and standing Mercy stance.
 *
 * Semantics (documented in README/BALANCE.md):
 * - One press (Z, VR wheel, or clicking a fleeing adventurer) orders
 *   every dungeon defense to spare currently-fleeing adventurers for
 *   MERCY_ORDER_SECONDS; the standing stance spares automatically.
 * - Dungeon monsters (including the floor boss AI) break off and
 *   retarget non-fleeing intruders; a possessed boss's attacks and
 *   abilities refuse fleeing-only targets and the lock-in releases.
 * - Placed traps do not trigger on spared fleeing adventurers (they
 *   stay armed and silent; no cooldown is consumed), including
 *   manually sprung traps and guest/player bodies under host mercy.
 * - Terrain already burning/flooding is exempt: fire does not take
 *   orders. Resonance verbs are the player's own hand and also exempt.
 * - The entrance gate opens for spared fleeing adventurers: no lock,
 *   no toll. They leave, grant spared_party reputation once per party,
 *   and still report to the guild (countermeasures/nemesis learn).
 * - Fleeing enforcement is spared too: they withdraw, count as
 *   repelled, and cost no reputation. The inspector is never a target.
 * - Rival-faction monsters serve another core and ignore the order.
 * Default stance is OFF; the first fleeing party triggers a guidance
 * whisper teaching the command.
 */
import type { Intruder } from './types';

export const MERCY_ORDER_SECONDS = 120;

export interface MercyState {
  /** Standing auto-spare stance (persisted). Default off. */
  stance: boolean;
  /** Sim time until which a manual spare order holds. */
  orderUntil: number;
  /** First fleeing party already taught the command. */
  guidanceShown: boolean;
  /** Party ids already granted spared_party reputation (capped). */
  reputationPartyIds: string[];
  /** Lifetime manual orders issued. */
  ordersIssued: number;
}

export function emptyMercy(): MercyState {
  return {
    stance: false,
    orderUntil: 0,
    guidanceShown: false,
    reputationPartyIds: [],
    ordersIssued: 0,
  };
}

export function hydrateMercy(raw: unknown): MercyState {
  const out = emptyMercy();
  if (!raw || typeof raw !== 'object') return out;
  const src = raw as Partial<MercyState>;
  out.stance = src.stance === true;
  if (typeof src.orderUntil === 'number' && Number.isFinite(src.orderUntil)) {
    out.orderUntil = Math.max(0, src.orderUntil);
  }
  out.guidanceShown = src.guidanceShown === true;
  if (Array.isArray(src.reputationPartyIds)) {
    out.reputationPartyIds = src.reputationPartyIds
      .filter((v): v is string => typeof v === 'string')
      .slice(-100);
  }
  if (typeof src.ordersIssued === 'number' && Number.isFinite(src.ordersIssued)) {
    out.ordersIssued = Math.max(0, Math.floor(src.ordersIssued));
  }
  return out;
}

/** Is this intruder fleeing under the dungeon's mercy right now? */
export function isMercySpared(
  state: { mercy?: MercyState; time: number },
  intruder: Pick<Intruder, 'alive' | 'goal' | 'isInspector' | 'mercySpared'>,
): boolean {
  if (!intruder.alive || intruder.goal !== 'flee' || intruder.isInspector) return false;
  const mercy = state.mercy;
  if (!mercy) return false;
  return mercy.stance || intruder.mercySpared === true || state.time < mercy.orderUntil;
}
