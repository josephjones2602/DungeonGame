/**
 * Boss possession logic (pure logic, no engine state).
 *
 * When intruders blunder into the boss room, the Core may stop
 * watching and start wearing the boss: the player takes direct
 * control, the doors lock behind the intruders who were inside
 * (lockedIntruderIds), and the fight is theirs to win or fumble.
 * Possession ends when the boss dies, the locked party dies, the
 * player releases it, or they go AFK mid-possession — a boss left
 * standing still is just a statue with good PR. Declining the offer
 * (or releasing / timing out) sets declinedUntil so the prompt does
 * not nag every tick. Boss abilities are themed by the floor boss's
 * theme string (engine deriveBossTheme) or a bare theme id; control
 * input resolves into movement/attack/ability descriptors the
 * scene applies. Nothing here mutates its inputs or uses
 * Math.random; all times are caller-supplied sim seconds.
 */

import { type AdventurerInput, stepAdventurerMovement } from './adventurer';

/* ------------------------------------------------------------------ */
/* State                                                               */
/* ------------------------------------------------------------------ */

/** Seconds without any control input before possession times out. */
export const POSSESSION_AFK_TIMEOUT_SECONDS = 45;
/** Seconds the offer stays quiet after a decline/release/timeout. */
export const POSSESSION_DECLINE_COOLDOWN_SECONDS = 30;
/** Default possessed-boss ground speed, world units per second. */
export const POSSESSION_BOSS_SPEED = 2.6;

export type PossessionEndReason = 'boss_dead' | 'party_dead' | 'timeout' | 'released';

export interface PossessionState {
  active: boolean;
  bossMonsterId: string | null;
  roomId: string | null;
  /** Sim time possession began; null while inactive. */
  startedAt: number | null;
  /** Sim time of the last control input (AFK clock); null inactive. */
  lastInputAt: number | null;
  /** Intruders locked in the boss room when possession began. */
  lockedIntruderIds: string[];
  /** Sim time before which the offer must not be made again. */
  declinedUntil: number;
  /** Why the last possession ended; null if none has / one is active. */
  endReason: PossessionEndReason | null;
  /** Next arc-teleport blink allowed (sim time); absent in old saves. */
  teleportReadyAt?: number;
}

export function emptyPossessionState(): PossessionState {
  return {
    active: false,
    bossMonsterId: null,
    roomId: null,
    startedAt: null,
    lastInputAt: null,
    lockedIntruderIds: [],
    declinedUntil: 0,
    endReason: null,
  };
}

/* ------------------------------------------------------------------ */
/* Can we possess?                                                     */
/* ------------------------------------------------------------------ */

export interface PossessionContext {
  bossAlive: boolean;
  /** Count of intruders in the boss room, or their ids. */
  intrudersInBossRoom: number | readonly string[];
  /** The player is present/attending (not away, not in a menu). */
  playerPresent: boolean;
  /** Current sim time; with declinedUntil, gates re-offers. */
  now?: number;
  /** From PossessionState; the offer is quiet until this time. */
  declinedUntil?: number;
  /** A possession is already running (one boss at a time). */
  alreadyActive?: boolean;
}

function intruderCount(ctx: PossessionContext): number {
  return typeof ctx.intrudersInBossRoom === 'number'
    ? ctx.intrudersInBossRoom
    : ctx.intrudersInBossRoom.length;
}

/**
 * Why possession cannot start right now, in player-facing words, or
 * null when it can. The boss must be alive, at least one intruder
 * must be in its room to lock in, the player must be present to take
 * the reins, no possession may already be running, and a recent
 * decline/release must have cooled down.
 */
export function possessionBlockReason(ctx: PossessionContext): string | null {
  if (ctx.alreadyActive) return 'You are already wearing a boss.';
  if (!ctx.bossAlive) return 'There is no living boss to possess.';
  if (intruderCount(ctx) <= 0) return 'No intruders in the boss room to lock in.';
  if (!ctx.playerPresent) return 'The Core is not attending; the boss fights alone.';
  if (ctx.now !== undefined && ctx.declinedUntil !== undefined && ctx.now < ctx.declinedUntil) {
    return 'You waved this fight off; the boss has it for now.';
  }
  return null;
}

export function canPossess(ctx: PossessionContext): boolean {
  return possessionBlockReason(ctx) === null;
}

/* ------------------------------------------------------------------ */
/* Start / decline / end                                               */
/* ------------------------------------------------------------------ */

/**
 * Begin possession: lock the intruders currently in the boss room in
 * (deduplicated, order preserved), stamp start and AFK clocks, clear
 * any decline cooldown. Pure — returns a new state. Callers gate on
 * canPossess first; starting anyway is their deliberate override.
 */
export function startPossession(
  state: PossessionState,
  opts: { bossMonsterId: string; roomId: string; intruderIds: readonly string[]; now: number },
): PossessionState {
  return {
    ...state,
    active: true,
    bossMonsterId: opts.bossMonsterId,
    roomId: opts.roomId,
    startedAt: opts.now,
    lastInputAt: opts.now,
    lockedIntruderIds: [...new Set(opts.intruderIds)],
    declinedUntil: 0,
    endReason: null,
  };
}

/**
 * Wave the offer off: no possession starts, and the prompt stays
 * quiet for the decline cooldown. A running possession is untouched
 * (release it with endPossession instead).
 */
export function declinePossession(
  state: PossessionState,
  now: number,
  cooldownSeconds = POSSESSION_DECLINE_COOLDOWN_SECONDS,
): PossessionState {
  if (state.active) return { ...state, lockedIntruderIds: [...state.lockedIntruderIds] };
  return {
    ...state,
    declinedUntil: now + Math.max(0, cooldownSeconds),
    lockedIntruderIds: [...state.lockedIntruderIds],
  };
}

/**
 * End possession and unlock the room. 'released' and 'timeout' set
 * the decline cooldown from `now` (when given) so the offer does not
 * instantly reappear; 'boss_dead' and 'party_dead' end the matter
 * outright with no cooldown. Ending an inactive state is a no-op
 * copy, endReason preserved.
 */
export function endPossession(
  state: PossessionState,
  reason: PossessionEndReason,
  now?: number,
): PossessionState {
  if (!state.active) return { ...state, lockedIntruderIds: [...state.lockedIntruderIds] };
  const cooled = reason === 'released' || reason === 'timeout';
  return {
    active: false,
    bossMonsterId: null,
    roomId: null,
    startedAt: null,
    lastInputAt: null,
    lockedIntruderIds: [],
    declinedUntil: cooled && now !== undefined ? now + POSSESSION_DECLINE_COOLDOWN_SECONDS : 0,
    endReason: reason,
  };
}

/* ------------------------------------------------------------------ */
/* Lock-in and AFK                                                     */
/* ------------------------------------------------------------------ */

/** An intruder as lockInCheck needs to see them; bare ids also work. */
export interface LockableIntruder {
  id: string;
  alive?: boolean;
  roomId?: string | null;
}

/**
 * Who is still locked in: the locked ids that are still present,
 * alive, and (when room info is supplied) still in the boss room.
 * Bare id strings count as present and alive. Order follows the
 * original lock-in order, not the intruders array.
 */
export function lockInCheck(
  state: PossessionState,
  intruders: readonly (string | LockableIntruder)[],
): string[] {
  if (!state.active) return [];
  const byId = new Map<string, LockableIntruder>();
  for (const intruder of intruders) {
    const entry = typeof intruder === 'string' ? { id: intruder } : intruder;
    byId.set(entry.id, entry);
  }
  return state.lockedIntruderIds.filter((id) => {
    const entry = byId.get(id);
    if (!entry) return false;
    if (entry.alive === false) return false;
    if (entry.roomId !== undefined && state.roomId !== null && entry.roomId !== state.roomId) {
      return false;
    }
    return true;
  });
}

/** Prune the lock list to who lockInCheck still counts as locked. */
export function updatePossessionLocks(
  state: PossessionState,
  intruders: readonly (string | LockableIntruder)[],
): PossessionState {
  return { ...state, lockedIntruderIds: lockInCheck(state, intruders) };
}

/** True when an active possession has had no input for the AFK span. */
export function isPossessionAfk(
  state: PossessionState,
  now: number,
  timeoutSeconds = POSSESSION_AFK_TIMEOUT_SECONDS,
): boolean {
  if (!state.active) return false;
  const last = state.lastInputAt ?? state.startedAt;
  if (last === null) return false;
  return now - last >= timeoutSeconds;
}

/**
 * Why possession should end right now, or null to keep fighting:
 * boss dead first, then locked party wiped/escaped, then AFK.
 * Pass the current intruders so the party check uses live lock-in.
 */
export function possessionEndReason(
  state: PossessionState,
  ctx: {
    bossAlive: boolean;
    intruders: readonly (string | LockableIntruder)[];
    now: number;
    timeoutSeconds?: number;
  },
): PossessionEndReason | null {
  if (!state.active) return null;
  if (!ctx.bossAlive) return 'boss_dead';
  if (lockInCheck(state, ctx.intruders).length === 0) return 'party_dead';
  if (isPossessionAfk(state, ctx.now, ctx.timeoutSeconds)) return 'timeout';
  return null;
}

/** Boss control intent; same shape as adventurer input on purpose. */
export type BossInput = AdventurerInput;

function hasInput(input: BossInput): boolean {
  return (
    Math.hypot(input.moveX, input.moveZ) > 0.08 ||
    input.attack ||
    input.ability ||
    input.interact ||
    input.jump === true
  );
}

/**
 * Feed the AFK clock: any real control input stamps lastInputAt.
 * With no input argument, counts as activity unconditionally (e.g.
 * the player clicked the boss portrait). Inactive state is a copy.
 */
export function touchPossession(
  state: PossessionState,
  now: number,
  input?: BossInput,
): PossessionState {
  if (!state.active || (input !== undefined && !hasInput(input))) {
    return { ...state, lockedIntruderIds: [...state.lockedIntruderIds] };
  }
  return { ...state, lastInputAt: now, lockedIntruderIds: [...state.lockedIntruderIds] };
}

/* ------------------------------------------------------------------ */
/* Boss themes and abilities                                           */
/* ------------------------------------------------------------------ */

export type BossThemeId =
  | 'fungal'
  | 'ember'
  | 'frost'
  | 'stone'
  | 'shadow'
  | 'radiant'
  | 'arcane'
  | 'blood'
  | 'chaos'
  | 'nature'
  | 'generic';

/**
 * One boss ability, as a descriptor the engine/scene applies. Every
 * numeric field is always present (0 = not applicable); terrainHint
 * and movementHint name scene side effects (ignite the floor, blink
 * the boss) without this module knowing how they render.
 */
export interface BossThemeAbility {
  id: string;
  theme: BossThemeId;
  label: string;
  cooldown: number;
  target: 'enemies' | 'self' | 'area';
  damage: number;
  heal: number;
  shield: number;
  radius: number;
  range: number;
  duration: number;
  terrainHint: 'ignite' | 'freeze' | 'web' | 'spores' | null;
  movementHint: 'blink' | 'charge' | null;
  blurb: string;
}

function ability(
  theme: BossThemeId,
  partial: Omit<
    BossThemeAbility,
    | 'theme'
    | 'damage'
    | 'heal'
    | 'shield'
    | 'radius'
    | 'range'
    | 'duration'
    | 'terrainHint'
    | 'movementHint'
  > &
    Partial<BossThemeAbility>,
): BossThemeAbility {
  return {
    damage: 0,
    heal: 0,
    shield: 0,
    radius: 0,
    range: 0,
    duration: 0,
    terrainHint: null,
    movementHint: null,
    ...partial,
    theme,
  };
}

/** Two abilities per theme: the signature first, the trick second. */
export const BOSS_THEME_ABILITIES: Record<BossThemeId, BossThemeAbility[]> = {
  fungal: [
    ability('fungal', {
      id: 'spore_burst',
      label: 'Spore Burst',
      cooldown: 8,
      target: 'area',
      damage: 14,
      radius: 4,
      duration: 5,
      terrainHint: 'spores',
      blurb: 'A cough the size of a room; the air itself joins the fight.',
    }),
    ability('fungal', {
      id: 'regenerating_cap',
      label: 'Regenerating Cap',
      cooldown: 14,
      target: 'self',
      heal: 30,
      blurb: 'The cap knits shut, smug and damp.',
    }),
  ],
  ember: [
    ability('ember', {
      id: 'flame_breath',
      label: 'Flame Breath',
      cooldown: 7,
      target: 'enemies',
      damage: 20,
      radius: 3,
      range: 6,
      terrainHint: 'ignite',
      blurb: 'A cone of opinionated fire. Terrain may catch.',
    }),
    ability('ember', {
      id: 'ember_trail',
      label: 'Ember Trail',
      cooldown: 10,
      target: 'area',
      damage: 8,
      radius: 2.5,
      duration: 6,
      terrainHint: 'ignite',
      blurb: 'Where the boss walks, the floor remembers burning.',
    }),
  ],
  frost: [
    ability('frost', {
      id: 'frost_nova',
      label: 'Frost Nova',
      cooldown: 9,
      target: 'area',
      damage: 15,
      radius: 4.5,
      duration: 3,
      terrainHint: 'freeze',
      blurb: 'Winter, all at once, in every direction. Legs slow.',
    }),
    ability('frost', {
      id: 'ice_shard',
      label: 'Ice Shard',
      cooldown: 4,
      target: 'enemies',
      damage: 12,
      range: 9,
      blurb: 'One sharp argument, thrown.',
    }),
  ],
  stone: [
    ability('stone', {
      id: 'stone_slam',
      label: 'Stone Slam',
      cooldown: 8,
      target: 'area',
      damage: 22,
      radius: 3.5,
      blurb: 'The floor objects, loudly, to everyone standing on it.',
    }),
    ability('stone', {
      id: 'iron_hide',
      label: 'Iron Hide',
      cooldown: 14,
      target: 'self',
      shield: 35,
      duration: 8,
      blurb: 'Stone remembers being a mountain.',
    }),
  ],
  shadow: [
    ability('shadow', {
      id: 'shadow_blink',
      label: 'Shadow Blink',
      cooldown: 6,
      target: 'self',
      range: 7,
      movementHint: 'blink',
      blurb: 'Here, then behind you, then the screaming starts.',
    }),
    ability('shadow', {
      id: 'fear_whisper',
      label: 'Fear Whisper',
      cooldown: 11,
      target: 'enemies',
      damage: 6,
      radius: 5,
      duration: 4,
      blurb: 'It says their names in their mothers\u2019 voices.',
    }),
  ],
  radiant: [
    ability('radiant', {
      id: 'radiant_smite',
      label: 'Radiant Smite',
      cooldown: 7,
      target: 'enemies',
      damage: 21,
      range: 8,
      radius: 2,
      blurb: 'Judgement, with a delivery radius.',
    }),
    ability('radiant', {
      id: 'blinding_halo',
      label: 'Blinding Halo',
      cooldown: 12,
      target: 'area',
      radius: 5,
      duration: 3,
      blurb: 'Too holy to look at. Accuracy suffers accordingly.',
    }),
  ],
  arcane: [
    ability('arcane', {
      id: 'rune_discharge',
      label: 'Rune Discharge',
      cooldown: 7,
      target: 'area',
      damage: 18,
      radius: 4,
      blurb: 'Every carved line on the boss goes off at once.',
    }),
    ability('arcane', {
      id: 'gravity_slam',
      label: 'Gravity Slam',
      cooldown: 11,
      target: 'area',
      damage: 12,
      radius: 5,
      duration: 2,
      blurb: 'Down becomes a suggestion the boss enforces.',
    }),
  ],
  blood: [
    ability('blood', {
      id: 'ledger_of_wounds',
      label: 'Ledger of Wounds',
      cooldown: 8,
      target: 'enemies',
      damage: 16,
      heal: 10,
      range: 6,
      blurb: 'Every cut is entered twice: once in them, once in the boss.',
    }),
    ability('blood', {
      id: 'cold_grasp',
      label: 'Cold Grasp',
      cooldown: 6,
      target: 'enemies',
      damage: 10,
      range: 3,
      duration: 3,
      blurb: 'A hand like a winter grave. Legs stop agreeing.',
    }),
  ],
  chaos: [
    ability('chaos', {
      id: 'mutation_surge',
      label: 'Mutation Surge',
      cooldown: 10,
      target: 'self',
      heal: 15,
      shield: 15,
      duration: 6,
      blurb: 'New limbs, new opinions. The boss improvises itself.',
    }),
    ability('chaos', {
      id: 'punchline_bite',
      label: 'Punchline Bite',
      cooldown: 5,
      target: 'enemies',
      damage: 17,
      range: 2.5,
      movementHint: 'charge',
      blurb: 'The joke was the teeth all along.',
    }),
  ],
  nature: [
    ability('nature', {
      id: 'web_snare',
      label: 'Web Snare',
      cooldown: 8,
      target: 'area',
      damage: 6,
      radius: 4,
      duration: 4,
      terrainHint: 'web',
      blurb: 'The floor grows opinions about where feet may go.',
    }),
    ability('nature', {
      id: 'brood_call',
      label: 'Brood Call',
      cooldown: 15,
      target: 'self',
      heal: 12,
      radius: 6,
      blurb: 'Children answer. All of them. At once.',
    }),
  ],
  generic: [
    ability('generic', {
      id: 'boss_slam',
      label: 'Boss Slam',
      cooldown: 6,
      target: 'area',
      damage: 16,
      radius: 3,
      blurb: 'Big, direct, and difficult to argue with.',
    }),
    ability('generic', {
      id: 'dread_roar',
      label: 'Dread Roar',
      cooldown: 12,
      target: 'enemies',
      radius: 6,
      duration: 3,
      blurb: 'The room learns its place in the food chain.',
    }),
  ],
};

for (const list of Object.values(BOSS_THEME_ABILITIES)) {
  for (const entry of list) Object.freeze(entry);
  Object.freeze(list);
}
Object.freeze(BOSS_THEME_ABILITIES);

/**
 * Map a theme string onto a BossThemeId. Accepts bare ids ('ember'),
 * flavor words ('flame', 'spore', 'holy'), affinity keys from the
 * engine ('Alchemy_Spores', 'Trap_Architecture') and full derived
 * theme sentences ('Alchemy Spores guardian, the Pale Pontiff; ...').
 * Unknown themes are 'generic' — every boss can at least slam.
 */
export function normalizeBossTheme(theme: string): BossThemeId {
  const s = theme.toLowerCase();
  // A derived theme sentence names the dominant affinity first and may
  // mention other flavors later (resonance epithets); affinity wins.
  const affinities: [string, BossThemeId][] = [
    ['alchemy', 'fungal'],
    ['trap', 'stone'],
    ['blood', 'blood'],
    ['deception', 'shadow'],
    ['arcane', 'arcane'],
    ['chaos', 'chaos'],
    ['ecology', 'nature'],
  ];
  let affinity: BossThemeId | null = null;
  let affinityAt = Number.POSITIVE_INFINITY;
  for (const [word, id] of affinities) {
    const at = s.indexOf(word);
    if (at >= 0 && at < affinityAt) {
      affinity = id;
      affinityAt = at;
    }
  }
  if (affinity && affinityAt <= 24) return affinity;
  if (/fung|spore|mycel|mold|mould/.test(s)) return 'fungal';
  if (/ember|flame|fire|inferno|magma/.test(s)) return 'ember';
  if (/frost|ice|winter|glacial|frozen/.test(s)) return 'frost';
  if (/radiant|holy|smite|halo|divine|solar/.test(s)) return 'radiant';
  if (/shadow|dark|deception|whisper|mirror|illusion/.test(s)) return 'shadow';
  if (/blood|slaughter|wound|crimson/.test(s)) return 'blood';
  if (/arcane|rune|magic|gravity|engineering/.test(s)) return 'arcane';
  if (/chaos|chimer|mutation|unfinished joke/.test(s)) return 'chaos';
  if (/nature|ecology|brood|web|spider|nest|deep-rooted/.test(s)) return 'nature';
  if (/stone|iron|trap|architecture|gargoyle|tolling|mountain/.test(s)) return 'stone';
  return 'generic';
}

/**
 * Abilities for a boss theme, signature first. Returns fresh copies
 * so callers may scale damage/cooldowns without poisoning the
 * catalog. Unknown themes get the generic pair.
 */
export function themeAbilities(theme: string): BossThemeAbility[] {
  return BOSS_THEME_ABILITIES[normalizeBossTheme(theme)].map((entry) => ({ ...entry }));
}

/** The signature ability for a theme (what the ability button fires). */
export function bossAbilityForTheme(theme: string): BossThemeAbility {
  return themeAbilities(theme)[0];
}

/* ------------------------------------------------------------------ */
/* Boss control                                                        */
/* ------------------------------------------------------------------ */

export interface BossAttackDescriptor {
  kind: 'boss_attack';
  label: string;
  damage: number;
  range: number;
  radius: number;
  cooldown: number;
}

export interface BossControlDescriptor {
  /** Velocity to apply, units/second (already speed-scaled). */
  vx: number;
  vz: number;
  /** Displacement this step: velocity * dt. */
  dx: number;
  dz: number;
  moving: boolean;
  facing: number | null;
  attack: BossAttackDescriptor | null;
  /** Signature theme ability, when the ability button was pressed. */
  ability: BossThemeAbility | null;
  interact: boolean;
  jump: boolean;
}

/**
 * Resolve one tick of boss control input into descriptors: movement
 * reuses the adventurer stick math (normalized, deadzoned) at boss
 * speed, attack is a heavy short-range swing, ability is the theme
 * signature. Cooldowns, collision and hit application stay with the
 * engine/scene; pair with touchPossession to feed the AFK clock.
 */
export function resolveBossControl(
  input: BossInput,
  theme: string,
  opts: { dt?: number; speed?: number; facing?: number | null } = {},
): BossControlDescriptor {
  const dt = Math.max(0, opts.dt ?? 0);
  const speed = Math.max(0, opts.speed ?? POSSESSION_BOSS_SPEED);
  const step = stepAdventurerMovement(
    { x: 0, z: 0, facing: opts.facing ?? null },
    input,
    dt,
    speed,
  );
  return {
    vx: step.vx,
    vz: step.vz,
    dx: step.x,
    dz: step.z,
    moving: step.moving,
    facing: step.facing,
    attack: input.attack
      ? {
          kind: 'boss_attack',
          label: 'Boss Strike',
          damage: 18,
          range: 2.8,
          radius: 1.6,
          cooldown: 1.2,
        }
      : null,
    ability: input.ability ? bossAbilityForTheme(theme) : null,
    interact: input.interact,
    jump: input.jump === true,
  };
}
