/**
 * First-ten-minutes pacing: pure logic, no engine or rendering imports.
 *
 * The early game has three failure modes this module exists to prevent:
 * the player does not know what to do next, the first party takes
 * forever to arrive after discovery, and long quiet stretches make a
 * living dungeon feel dead. Each is handled by a small pure function
 * the engine polls; nothing here mutates state, blocks play, or spawns
 * anything itself.
 *
 * - {@link guidanceFor}: one dismissible whisper at a time, in a fixed
 *   sequence, each firing at most once. Guidance never gates an action;
 *   the caller renders it and records the id in `fired`.
 * - {@link onDiscovered} / {@link firstPartyDue}: discovery starts a
 *   hard deadline. Emission (emission.ts) may draw the first party
 *   sooner, but if the roll has not succeeded within
 *   {@link FIRST_PARTY_MAX_WAIT_SECONDS} the caller spawns one anyway.
 *   A bare dungeon's emission lambda is ~0.00029/s (expected wait ~57
 *   minutes), so without this guarantee a new player who digs little
 *   and spends fast could wait most of an hour for the game to start.
 * - {@link ambientDue} / {@link pickAmbientBeat}: after discovery, no
 *   stretch longer than {@link MAX_QUIET_SECONDS} passes without some
 *   small in-world beat. Ambient beats are flavour whispers; any
 *   mechanical effect (a mana surge, a visitor) is the caller's choice.
 * - {@link earlyEconomyCheck}: a player who reaches (or nears) the
 *   67-mana discovery gate with no defence and too little left to buy
 *   one is granted exactly the shortfall for the cheapest defence, so
 *   the first party never meets a dungeon that cannot fight back.
 * - {@link emissionFloor}: a progressive floor under mana emission
 *   once a discovered dungeon has gone a long while without a party,
 *   so the expected wait stays bounded however dim the dungeon is.
 *
 * All times are sim seconds on the caller's clock (state.time).
 */

/** Cumulative mana spent at which the surface discovers the dungeon. */
export const DISCOVERY_MANA_GATE = 67;

/** Seconds after discovery by which the first party must have arrived. */
export const FIRST_PARTY_MAX_WAIT_SECONDS = 75;

/** Longest quiet stretch allowed after discovery before an ambient beat. */
export const MAX_QUIET_SECONDS = 90;

/**
 * Cheapest defence in the game: a trap at 8 mana / 3 DP
 * (TRAP_MANA_COST / TRAP_DP_COST in engine.ts). The cheapest monster,
 * the slime, is 10 mana / 3 DP (MONSTER_OPTIONS in catalog.ts), so the
 * trap is cheaper in mana and equal in DP and dominates both checks.
 */
export const CHEAPEST_DEFENSE_MANA_COST = 8;
export const CHEAPEST_DEFENSE_DP_COST = 3;
export const CHEAPEST_MONSTER_MANA_COST = 10;
export const CHEAPEST_MONSTER_DP_COST = 3;

/**
 * Mana spent at which the early-economy safety net arms. 55 is where
 * story.ts fires its `mana_hint_55` beat (Wren Halloway's compass), so
 * the grant can arrive with that warning instead of after discovery.
 */
export const EARLY_ECONOMY_ARM_MANA_SPENT = 55;

/** Seconds without a party before the emission floor starts rising. */
export const EMISSION_FLOOR_START_SECONDS = 180;
/** Emission floor the moment the start threshold is crossed. */
export const EMISSION_FLOOR_BASE = 35;
/** How fast the floor rises per extra second without a party. */
export const EMISSION_FLOOR_PER_SECOND = 0.5;
/** The floor never rises past this, however long the quiet lasts. */
export const EMISSION_FLOOR_CAP = 160;

export interface PacingState {
  /** Ids of guidance beats already shown; each fires at most once. */
  guidanceFired: string[];
  /** Sim time discovery happened, or null while undiscovered. */
  discoveredAt: number | null;
  /** Sim time by which the first party must arrive, or null. */
  firstPartyDeadline: number | null;
  /** Whether the first party has arrived (guarantee discharged). */
  firstPartyArrived: boolean;
  /** Sim time of the last notable event or ambient beat. */
  lastEventAt: number;
  /** Ambient beats shown so far; drives their deterministic rotation. */
  ambientCount: number;
}

export function initialPacingState(): PacingState {
  return {
    guidanceFired: [],
    discoveredAt: null,
    firstPartyDeadline: null,
    firstPartyArrived: false,
    lastEventAt: 0,
    ambientCount: 0,
  };
}

/** A guidance whisper. Dismissible, never blocking; shown at most once. */
export interface GuidanceBeat {
  id: string;
  text: string;
}

const GUIDANCE_TEXT: Record<string, string> = {
  first_dig:
    'Dig, little core. Excavate a room beside your chamber and make this hole into somewhere. Stone nobody moves is only a grave with good drainage.',
  first_trap_or_monster:
    'An empty room defends nothing. Set a trap in the dark, or spawn a monster to keep it. Something down here should have teeth before the path does.',
  spend_toward_discovery:
    'Spent mana seeps up through the stone like heat through a floor. Keep building and the hill above will notice. Be worth noticing — and be ready when it does.',
  discovered_prepare:
    'The hill has noticed. Wren Halloway has put you on the map, and parties of three to five will come down the path, working people with contracts. Check your traps and monsters.',
  first_party_coming:
    'Boots on the path. Torch-smoke in the trees. The first party is coming to earn its pay. Let them find the entrance. Let them find what waits past it.',
  after_first_party:
    'The first party has seen you now, whatever is left of them. Absorb what they dropped, spend what they taught you, and dig deeper. More will come. The village is already pricing it.',
};

/**
 * The next guidance beat for the player's current progress, or null if
 * the applicable beat has already fired. Beats are checked in sequence
 * order and the first whose condition holds and whose id is not in
 * `fired` wins, so a player who races ahead skips stale advice instead
 * of receiving it late:
 *
 * 1. `first_dig` — nothing built yet.
 * 2. `first_trap_or_monster` — a room exists but no defence does. This
 *    outranks the discovery beats: an undefended discovered dungeon
 *    needs teeth before it needs a warning.
 * 3. `spend_toward_discovery` — a defence is ready, still undiscovered
 *    and under the 67 gate: hint that spending draws the hill's eye.
 * 4. `discovered_prepare` — discovered, no party yet.
 * 5. `first_party_coming` — same condition as 4, so it fires on the
 *    next poll after 4 has been shown; poll on state changes or an
 *    interval, not every frame, to give each whisper room to breathe.
 * 6. `after_first_party` — the first party has arrived: loot/absorb.
 */
export function guidanceFor(args: {
  manaSpentTotal: number;
  roomsBuilt: number;
  trapsPlaced: number;
  monstersSpawned: number;
  dungeonDiscovered: boolean;
  firstPartyArrived: boolean;
  fired: string[];
}): GuidanceBeat | null {
  const defenseCount = args.trapsPlaced + args.monstersSpawned;
  const candidates: Array<[string, boolean]> = [
    ['first_dig', args.roomsBuilt <= 0 && !args.firstPartyArrived],
    [
      'first_trap_or_monster',
      args.roomsBuilt >= 1 && defenseCount === 0 && !args.firstPartyArrived,
    ],
    [
      'spend_toward_discovery',
      defenseCount >= 1 &&
        !args.dungeonDiscovered &&
        args.manaSpentTotal < DISCOVERY_MANA_GATE &&
        !args.firstPartyArrived,
    ],
    ['discovered_prepare', args.dungeonDiscovered && !args.firstPartyArrived],
    ['first_party_coming', args.dungeonDiscovered && !args.firstPartyArrived],
    ['after_first_party', args.firstPartyArrived],
  ];
  for (const [id, applies] of candidates) {
    if (applies && !args.fired.includes(id)) {
      return { id, text: GUIDANCE_TEXT[id] };
    }
  }
  return null;
}

/**
 * Record discovery and start the first-party guarantee clock: the
 * first party is due by `now + FIRST_PARTY_MAX_WAIT_SECONDS` whether
 * or not the emission roll draws one sooner. Idempotent — a second
 * call never extends the deadline. Discovery itself counts as an
 * event, so the ambient quiet clock restarts here.
 */
export function onDiscovered(state: PacingState, now: number): PacingState {
  if (state.discoveredAt !== null) return { ...state, guidanceFired: [...state.guidanceFired] };
  return {
    ...state,
    guidanceFired: [...state.guidanceFired],
    discoveredAt: now,
    firstPartyDeadline: state.firstPartyArrived ? null : now + FIRST_PARTY_MAX_WAIT_SECONDS,
    lastEventAt: Math.max(state.lastEventAt, now),
  };
}

/**
 * True when the guarantee deadline has passed and no first party has
 * arrived yet: the caller should spawn one now, emission roll or not.
 */
export function firstPartyDue(state: PacingState, now: number): boolean {
  return (
    !state.firstPartyArrived && state.firstPartyDeadline !== null && now >= state.firstPartyDeadline
  );
}

/** Discharge the guarantee: the first party is here, however it came. */
export function onFirstPartyArrived(state: PacingState, now: number): PacingState {
  return {
    ...state,
    guidanceFired: [...state.guidanceFired],
    firstPartyArrived: true,
    firstPartyDeadline: null,
    lastEventAt: Math.max(state.lastEventAt, now),
  };
}

/**
 * True when a discovered dungeon has been quiet for at least
 * {@link MAX_QUIET_SECONDS}: time for an ambient beat. Never due
 * before discovery — the undiscovered hill is supposed to be silent,
 * and guidance covers that stretch instead.
 */
export function ambientDue(state: PacingState, now: number, dungeonDiscovered: boolean): boolean {
  return dungeonDiscovered && now - state.lastEventAt >= MAX_QUIET_SECONDS;
}

export type AmbientBeatKind =
  'delving_hint' | 'visitor' | 'omen' | 'monster_moment' | 'mana_surge' | 'guild_rumor';

/** Rotation order for ambient beats; one of each before any repeats. */
const AMBIENT_ROTATION: readonly AmbientBeatKind[] = [
  'delving_hint',
  'visitor',
  'omen',
  'monster_moment',
  'mana_surge',
  'guild_rumor',
];

const AMBIENT_TEXT: Record<AmbientBeatKind, readonly [string, string]> = {
  delving_hint: [
    'The stone past your walls is not all the same stone. Dig outward and rooms come up veined with mineral, choked with ruin, or stranger than either.',
    'Something old sleeps in the deep rock where you have not dug. The hill was more than a hill once. It remembers, even if nobody above does.',
  ],
  visitor: [
    'A pedlar rests at your entrance, eats half a sausage, and leaves a button behind like a toll. The surface is getting used to you. That is how villages start.',
    'A crow lands on the survey pin, looks down your entrance a long while, and caws once. An announcement, or a review. The village will hear either way.',
  ],
  omen: [
    'Every torch in the dungeon leans the same way, though no wind moves down here. Above, somebody has just decided something about you.',
    'Dust sifts from a ceiling nothing touched. The hill is settling around you, the way earth settles around a new grave — patient, and final.',
  ],
  monster_moment: [
    'In a dark corner, small claws sort a pile of bones into a neater pile, skulls by size. Your dungeon is keeping house.',
    'Something you made hums to itself in the dark, off-key and content, the way people hum at work they do not hate. The place sounds lived-in.',
  ],
  mana_surge: [
    'Mana wells up through the floor stones, warm as bathwater left standing. For a moment the whole dungeon glows a shade brighter, and hungrier.',
    'A crystal seam far below sighs and gives up its light. The core drinks deep and says nothing. It rarely has to.',
  ],
  guild_rumor: [
    'Word travels the road above: the Concord has a file with your hill in it now, and a clerk who knows your description. Files become visits.',
    'A traveller at the crossroads is telling strangers about the new dungeon over thin beer. Strangers are asking directions, and what the pay is like.',
  ],
};

/**
 * The next ambient beat, rotating deterministically by `ambientCount`:
 * kinds cycle through {@link AMBIENT_ROTATION} in order, and each full
 * cycle flips to the other text variant (offset by `seed`, so two
 * dungeons with the same count need not whisper in unison). Pure: the
 * caller shows the beat, then records it with {@link noteAmbient}.
 */
export function pickAmbientBeat(
  state: PacingState,
  seed: number,
): { kind: AmbientBeatKind; text: string } {
  const count = Math.max(0, Math.floor(state.ambientCount));
  const kind = AMBIENT_ROTATION[count % AMBIENT_ROTATION.length];
  const cycle = Math.floor(count / AMBIENT_ROTATION.length);
  const variant = (((Math.floor(seed) + cycle) % 2) + 2) % 2;
  return { kind, text: AMBIENT_TEXT[kind][variant] };
}

/** Note a notable event (party, kill, discovery…): restarts the quiet clock. */
export function noteEvent(state: PacingState, now: number): PacingState {
  return {
    ...state,
    guidanceFired: [...state.guidanceFired],
    lastEventAt: Math.max(state.lastEventAt, now),
  };
}

/** Note that an ambient beat was shown: advances rotation, restarts quiet. */
export function noteAmbient(state: PacingState, now: number): PacingState {
  return {
    ...state,
    guidanceFired: [...state.guidanceFired],
    ambientCount: state.ambientCount + 1,
    lastEventAt: Math.max(state.lastEventAt, now),
  };
}

/**
 * Early-economy safety net. Arms once the player is near discovery
 * (`manaSpentTotal >= 55`, the story's compass hint) or past the 67
 * gate itself. If they have no defence at all and cannot afford the
 * cheapest one — a trap at 8 mana / 3 DP; the cheapest monster, the
 * slime, is 10 mana / 3 DP and so never the cheaper rescue — grant
 * exactly the shortfall in each currency, no more. `canAffordDefense`
 * always reports plain affordability, grant or not. Grants are exact
 * shortfalls and may be fractional, matching fractional regen.
 */
export function earlyEconomyCheck(args: {
  mana: number;
  dp: number;
  manaSpentTotal: number;
  defenseCount: number;
}): { canAffordDefense: boolean; grantMana: number; grantDp: number; message: string | null } {
  const canAffordDefense =
    (args.mana >= CHEAPEST_DEFENSE_MANA_COST && args.dp >= CHEAPEST_DEFENSE_DP_COST) ||
    (args.mana >= CHEAPEST_MONSTER_MANA_COST && args.dp >= CHEAPEST_MONSTER_DP_COST);
  const armed = args.manaSpentTotal >= EARLY_ECONOMY_ARM_MANA_SPENT;
  if (!armed || args.defenseCount > 0 || canAffordDefense) {
    return { canAffordDefense, grantMana: 0, grantDp: 0, message: null };
  }
  return {
    canAffordDefense,
    grantMana: Math.max(0, CHEAPEST_DEFENSE_MANA_COST - args.mana),
    grantDp: Math.max(0, CHEAPEST_DEFENSE_DP_COST - args.dp),
    message:
      'The stone provides. Mana seeps from a seam you had not noticed — enough, at least, for one trap between you and the path. Spend it before the path spends you.',
  };
}

/**
 * Progressive floor under mana emission for a discovered dungeon that
 * has gone too long without a party, so the expected wait stays
 * bounded however dim the dungeon has become (spending stored mana
 * dims emission, and a bare dungeon's expected wait is ~57 minutes).
 *
 * Formula: before discovery, or within {@link EMISSION_FLOOR_START_SECONDS}
 * of the last party, emission is returned unchanged — the floor never
 * boosts an undiscovered dungeon. Past that, with
 * `overdue = secondsSinceLastParty - 180`:
 *
 *   floor = min(160, 35 + 0.5 * overdue);  result = max(emission, floor)
 *
 * Against emission.ts's lambda curve (half-saturation at emission 70,
 * ceiling 0.014/s plus a 0.0002/s floor term), the floor alone implies
 * an expected wait of roughly 325s the moment it engages (emission
 * ~35), ~150s at 240s without a party (floor 65), ~110s at 300s
 * (floor 95), and ~85s once capped at emission 160 (430s without a
 * party) — before threat/infamy scaling shortens it further. The
 * result is monotonic non-decreasing in `secondsSinceLastParty`.
 */
export function emissionFloor(
  emission: number,
  dungeonDiscovered: boolean,
  secondsSinceLastParty: number,
): number {
  const base = Math.max(0, emission);
  if (!dungeonDiscovered || secondsSinceLastParty <= EMISSION_FLOOR_START_SECONDS) return base;
  const overdue = secondsSinceLastParty - EMISSION_FLOOR_START_SECONDS;
  const floor = Math.min(
    EMISSION_FLOOR_CAP,
    EMISSION_FLOOR_BASE + EMISSION_FLOOR_PER_SECOND * overdue,
  );
  return Math.max(base, floor);
}
