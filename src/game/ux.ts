/**
 * Intuitive-mechanics layer: pure presentation/decision logic.
 *
 * Joseph's playtests found the game hard to figure out in-headset:
 * nine tool modes, six wheel pages, unexplained "DP", no persistent
 * objective, and systems (prestige, mercy, combine, boss floors)
 * visible before they meant anything. This module is the single
 * source of truth for the replacement surface:
 *
 * - ONE contextual verb: point + trigger does the obvious thing for
 *   the thing pointed at (see {@link contextualRoomMenu} and
 *   manipulation.ts). Three plain modes (Build / Defend / Speak)
 *   remain as accelerators, never as a gate on clicking.
 * - Progressive unlocks derived from progress ({@link unlocksFor}):
 *   start with dig only; everything else appears when it becomes
 *   relevant. Derived, never stored, so existing saves lose nothing.
 * - One guided objective at a time ({@link objectiveFor}).
 * - Resources in plain words: Mana digs/builds, "Dread" (the old DP;
 *   save field `dp` unchanged) pays for traps/monsters. Emission is
 *   a visible meter: louder glow = more parties.
 * - Every refusal explains itself with a remedy
 *   ({@link explainRefusal}).
 *
 * No engine/rendering imports beyond types + emission rates, so the
 * whole surface is unit-testable, including the scripted
 * new-player flow (tests/ux-rework.test.ts).
 */
import { dpRegenRate, manaRegenRate } from './emission.js';
import { DISCOVERY_MANA_GATE } from './pacing.js';
import type { GameState, Intruder, Room } from './types.js';

/* ------------------------------------------------------------------ */
/* Resources in plain words                                            */
/* ------------------------------------------------------------------ */

/** Player-facing name for the old "DP". Save field stays `dp`. */
export const DREAD_NAME = 'Dread';
export const MANA_PURPOSE = 'Mana — dig & build. Refills over time.';
export const DREAD_PURPOSE = 'Dread — traps & monsters. Earned from parties, tolls, and time.';

/** "12 mana · 3 Dread" (zero parts omitted unless both zero). */
export function costText(manaCost: number, dreadCost: number): string {
  const parts: string[] = [];
  if (manaCost > 0) parts.push(`${Math.ceil(manaCost)} mana`);
  if (dreadCost > 0) parts.push(`${Math.ceil(dreadCost)} ${DREAD_NAME}`);
  return parts.length > 0 ? parts.join(' · ') : 'free';
}

/** Rewrite legacy jargon in any engine message for display. */
export function plainText(message: string): string {
  return message
    .replace(/\bDP\b/g, DREAD_NAME)
    .replace(/(\d+)M\b/g, '$1 mana')
    .replace(/Dungeon Points/g, DREAD_NAME);
}

/**
 * Affordability with a remedy: "Need 4 more mana (~11s at current
 * refill) — or pick a cheaper room." Null when affordable.
 */
export function affordabilityText(
  state: GameState,
  manaCost: number,
  dreadCost: number,
): string | null {
  const missing: string[] = [];
  if (state.mana < manaCost) {
    const need = Math.ceil(manaCost - state.mana);
    const rate = manaRegenRate(state);
    const secs = rate > 0 ? Math.ceil(need / rate) : null;
    missing.push(`need ${need} more mana${secs !== null ? ` (~${secs}s to refill)` : ''}`);
  }
  if (state.dp < dreadCost) {
    const need = Math.ceil(dreadCost - state.dp);
    const rate = dpRegenRate(state);
    const secs = rate > 0 ? Math.ceil(need / rate) : null;
    missing.push(
      `need ${need} more ${DREAD_NAME}${secs !== null ? ` (~${secs}s, faster after parties/tolls)` : ''}`,
    );
  }
  return missing.length > 0 ? `${missing.join('; ')} — or choose something cheaper.` : null;
}

/** Emission as a legible meter + discovery progress. */
export function emissionMeter(state: GameState): {
  /** 0..1 toward the 67-mana discovery gate (1 once discovered). */
  discoveryFrac: number;
  label: string;
} {
  const spent = Math.floor(state.manaSpentTotal);
  if (!state.dungeonDiscovered) {
    return {
      discoveryFrac: Math.min(1, spent / DISCOVERY_MANA_GATE),
      label:
        `Undiscovered ${spent}/${DISCOVERY_MANA_GATE} — spending mana makes your glow ` +
        `louder; at ${DISCOVERY_MANA_GATE} the surface finds you and parties come.`,
    };
  }
  const loud =
    state.manaEmission >= 160
      ? 'deafening'
      : state.manaEmission >= 90
        ? 'loud'
        : state.manaEmission >= 45
          ? 'audible'
          : 'faint';
  return {
    discoveryFrac: 1,
    label: `Discovered · glow ${loud} — louder glow = parties come sooner and oftener.`,
  };
}

/* ------------------------------------------------------------------ */
/* Progressive unlocks (derived from progress; saves lose nothing)     */
/* ------------------------------------------------------------------ */

export type UnlockId =
  'dig' | 'defend' | 'speak' | 'combine' | 'mercy' | 'guild' | 'prestige' | 'boss_floor' | 'verbs';

export interface UnlockInfo {
  id: UnlockId;
  label: string;
  unlocked: boolean;
  /** One-line "unlocks when…" shown while locked. */
  unlockHint: string;
}

/** Rooms the player dug (starting core/tunnel/entrance/tutorial excluded). */
export function dugRoomCount(state: GameState): number {
  return Math.max(
    state.stats.built,
    state.rooms.filter(
      (r) => !['core_chamber', 'starter_tunnel', 'entrance', 'tutorial'].includes(r.kind),
    ).length,
  );
}

export function defenseCount(state: GameState): number {
  return (
    state.rooms.reduce((sum, r) => sum + r.traps, 0) +
    state.monsters.filter((m) => m.alive && m.faction === 'dungeon').length
  );
}

export function unlocksFor(state: GameState): UnlockInfo[] {
  const dug = dugRoomCount(state);
  const partySeen =
    state.pacing.firstPartyArrived || state.intruders.length > 0 || state.stats.kills > 0;
  const list: Array<[UnlockId, string, boolean, string]> = [
    ['dig', 'Build', true, ''],
    ['defend', 'Defend', dug >= 1, 'Unlocks after you dig your first room.'],
    [
      'speak',
      'Speak',
      state.dungeonDiscovered || partySeen,
      `Unlocks when the surface discovers you (${DISCOVERY_MANA_GATE} mana spent).`,
    ],
    [
      'combine',
      'Combine',
      state.discoveredElements.length > 0,
      'Unlocks when digging uncovers your first element.',
    ],
    ['mercy', 'Mercy', partySeen, 'Unlocks after the first party — spare them when they flee.'],
    [
      'guild',
      'Guild',
      state.dungeonDiscovered,
      'Unlocks once discovered — contracts, bribes, inspections.',
    ],
    [
      'prestige',
      'Prestige',
      state.dungeonLevel >= 2 || state.manaSpentTotal >= 200,
      'Unlocks at dungeon level 2 — spend flooded mana on monuments.',
    ],
    [
      'boss_floor',
      'Boss & floors',
      state.bossGate.required || state.bossGate.bossRoomId !== null || state.floorsUnlocked > 0,
      'Unlocks at dungeon level 5 — designate a boss room, dig deeper.',
    ],
    [
      'verbs',
      'Resonant verbs',
      state.resonance.unlockedVerbs.length > 0,
      'Unlocks when a habit resonates — the dungeon notices what you linger on.',
    ],
  ];
  return list.map(([id, label, unlocked, unlockHint]) => ({
    id,
    label,
    unlocked,
    unlockHint: unlocked ? '' : unlockHint,
  }));
}

export function isUnlocked(state: GameState, id: UnlockId): boolean {
  return unlocksFor(state).find((u) => u.id === id)?.unlocked ?? false;
}

/* ------------------------------------------------------------------ */
/* Guided objectives: always one clear next step                       */
/* ------------------------------------------------------------------ */

export interface Objective {
  id: string;
  /** Short imperative, e.g. "Dig a corridor". */
  title: string;
  /** One plain sentence: how + why. */
  detail: string;
  /** Optional progress, e.g. "23/67". */
  progress?: string;
}

/**
 * The one current objective. Contextual states (party inside,
 * fleeing party, boss gate, contract) outrank the build chain, so
 * the objective always answers "what do I do right now?".
 */
export function objectiveFor(state: GameState): Objective {
  const dug = dugRoomCount(state);
  const defenses = defenseCount(state);
  const alive = state.intruders.filter((i) => i.alive && !i.isVisitor);
  const fleeing = alive.filter((i) => i.goal === 'flee' && !i.isInspector);
  const spent = Math.floor(state.manaSpentTotal);

  if (state.gameOver) {
    return {
      id: 'game_over',
      title: 'The Core has fallen',
      detail:
        'Start a New Dungeon — dig deeper, defend the path to the Core, spare or slaughter with intent.',
    };
  }
  if (fleeing.length > 0) {
    return {
      id: 'spare_fleeing',
      title: 'They are fleeing — spare or finish them',
      detail:
        'Point at a fleeing adventurer and pull trigger to spare them (+reputation, they spread word). Or let your defenses decide.',
    };
  }
  if (alive.length > 0) {
    const party = alive[0];
    return {
      id: 'survive_party',
      title: `Survive ${party.partyName}`,
      detail:
        'They are heading for loot and your Core. Watch, whisper, spring traps — rooms behind them are editable again.',
      progress: `${alive.length} inside · threat ${party.threatLevel}`,
    };
  }
  if (state.bossGate.required) {
    return {
      id: 'boss_room',
      title: 'Designate a boss room',
      detail:
        'Point at a big room (4+ cells) on your deepest floor and choose "Make boss room" — then cut the stair down.',
    };
  }
  if (state.bossGate.bossRoomId) {
    return {
      id: 'stair_down',
      title: 'Cut the stair down',
      detail: 'Point at the boss room and choose "Stair down" to open the next floor.',
    };
  }
  const activeContract = state.contracts.find((c) => c.status === 'active');
  if (activeContract && state.dungeonDiscovered && defenses > 0) {
    return {
      id: 'contract',
      title: `Guild contract: ${activeContract.title}`,
      detail: `${activeContract.description} Reward ${activeContract.rewardDp} ${DREAD_NAME} and standing.`,
      progress: `${activeContract.progress}/${activeContract.target}`,
    };
  }
  if (dug === 0) {
    return {
      id: 'dig_first',
      title: 'Dig a corridor',
      detail:
        'Point at a wall of your chamber and pull trigger to dig beyond it. Mana pays for digging and refills over time. Misclicked? Undo the dig from the wheel (Ctrl+Z) for a full refund.',
      progress: `${Math.floor(state.mana)} mana`,
    };
  }
  if (defenses === 0) {
    return {
      id: 'place_defense',
      title: 'Place a trap or monster',
      detail:
        'Point at a room you dug and pull trigger — choose Trap or Monster. Dread pays for defenses; it refills and parties bring more.',
    };
  }
  if (!state.dungeonDiscovered) {
    return {
      id: 'be_discovered',
      title: `Spend ${DISCOVERY_MANA_GATE} mana to be discovered`,
      detail:
        'Keep digging and defending. Until the first party comes, changing room purpose and removing traps are free — experiment. Spent mana makes your glow louder; at 67 the surface finds you and parties of 3–5 come for loot and your Core.',
      progress: `${spent}/${DISCOVERY_MANA_GATE} mana spent`,
    };
  }
  if (!state.pacing.firstPartyArrived) {
    return {
      id: 'first_party',
      title: 'First party is coming',
      detail:
        'You are discovered. Check traps and monsters on the path in; a party arrives within about a minute.',
    };
  }
  const offered = state.contracts.find((c) => c.status === 'offered');
  if (offered) {
    return {
      id: 'contract_offer',
      title: 'A guild contract is on the board',
      detail: `${offered.title} — ${offered.description} Accept it from the wheel's Guild page, or ignore it.`,
    };
  }
  return {
    id: 'grow_deeper',
    title: 'Grow deeper and richer',
    detail:
      'Dig new rooms, strengthen defenses, take contracts, or spare fleeing parties for reputation. Level rises every 200 mana spent; parties match your level.',
    progress: `Level ${state.dungeonLevel} · reputation ${Math.round(state.reputation)}`,
  };
}

/* ------------------------------------------------------------------ */
/* Room purpose in plain words                                         */
/* ------------------------------------------------------------------ */

export interface RoomPurpose {
  plainName: string;
  effect: string;
}

const ROOM_PURPOSES: Record<string, RoomPurpose> = {
  corridor: { plainName: 'Corridor', effect: 'Path — connects rooms, parties walk it.' },
  mossy_ruins: {
    plainName: 'Mossy Ruins',
    effect: 'Damp old stone — steady mana, spores may seep.',
  },
  torchlit_hall: {
    plainName: 'Torchlit Hall',
    effect: 'Firelight — unsettles parties, oil can catch.',
  },
  library: { plainName: 'Library', effect: 'Knowledge — draws the curious deeper.' },
  prison: { plainName: 'Prison', effect: 'Cells — fear and delay for intruders.' },
  trap_room: {
    plainName: 'Trap Room',
    effect: 'Hurts intruders who enter. Add traps for more bite.',
  },
  locked_gate: {
    plainName: 'Locked Gate',
    effect: 'Slows parties; click it to open, toll, or lock.',
  },
  spawner_den: {
    plainName: 'Monster Den',
    effect: 'Monsters live and heal here. Spawn them here.',
  },
  fungal_cavern: {
    plainName: 'Fungal Cavern',
    effect: 'Spores — mana-rich, terrain spreads here.',
  },
  treasure_vault: { plainName: 'Vault', effect: 'Bait — draws parties deeper, richer loot.' },
  alchemy_lab: {
    plainName: 'Alchemy Lab',
    effect: 'Volatile — combinations hit harder, oil pools.',
  },
  runic_chamber: {
    plainName: 'Runic Chamber',
    effect: 'Arcane — strong glow, strong combinations.',
  },
  core_chamber: {
    plainName: 'Core Chamber',
    effect: 'Your heart. If parties reach it, you can die.',
  },
  entrance: { plainName: 'Entrance', effect: 'Parties and tourists come through here.' },
  starter_tunnel: { plainName: 'Tunnel', effect: 'The path in from the surface.' },
  tutorial: {
    plainName: 'Practice Alcove',
    effect: 'Optional practice stations. Nothing here matters.',
  },
};

export function roomPurpose(kind: string): RoomPurpose {
  return (
    ROOM_PURPOSES[kind] ?? {
      plainName: kind.replace(/_/g, ' '),
      effect: 'A room of your dungeon.',
    }
  );
}

/* ------------------------------------------------------------------ */
/* One contextual verb: the room menu                                  */
/* ------------------------------------------------------------------ */

export type RoomMenuActionId =
  | 'place_trap'
  | 'remove_trap'
  | 'spawn_monster'
  | 'change_purpose'
  | 'make_boss'
  | 'stair_down'
  | 'inspect';

export interface RoomMenuItem {
  id: RoomMenuActionId;
  label: string;
  detail: string;
}

/**
 * What point+trigger offers for a room, in plain words, only
 * unlocked actions. The first item is the obvious default.
 */
export function contextualRoomMenu(
  state: GameState,
  room: Room,
  opts: { trapCostText: string; monsterLabel: string; monsterCostText: string },
): RoomMenuItem[] {
  const items: RoomMenuItem[] = [];
  const purpose = roomPurpose(room.kind);
  if (room.status === 'excavating') {
    return [
      {
        id: 'inspect',
        label: 'Still digging…',
        detail: `${Math.ceil(room.buildRemaining)}s left. It opens when the digging finishes.`,
      },
    ];
  }
  if (room.kind === 'entrance' || room.kind === 'tutorial') {
    return [
      {
        id: 'inspect',
        label: purpose.plainName,
        detail: `${purpose.effect} Point at a wall to dig beyond it instead.`,
      },
    ];
  }
  const defend = isUnlocked(state, 'defend');
  const monstersHere = state.monsters.filter(
    (m) => m.alive && m.roomId === room.id && m.faction === 'dungeon',
  ).length;
  if (defend && room.traps < 3) {
    items.push({
      id: 'place_trap',
      label: `Add trap (${opts.trapCostText})`,
      detail: 'Hurts adventurers who enter this room.',
    });
  }
  if (defend) {
    items.push({
      id: 'spawn_monster',
      label: `Spawn ${opts.monsterLabel} (${opts.monsterCostText})`,
      detail:
        monstersHere > 0
          ? `${monstersHere} monster(s) guard here already. Flick stick ↑↓ / Q·E for another species.`
          : 'A monster guards this room and hunts intruders. Flick stick ↑↓ / Q·E for species.',
    });
  }
  if (room.traps > 0) {
    items.push({
      id: 'remove_trap',
      label: `Remove a trap (${room.traps} here)`,
      detail:
        !state.pacing.firstPartyArrived && state.killCount === 0
          ? 'Frees the room; full refund until the first party comes.'
          : 'Frees the room; small mana salvage.',
    });
  }
  if (state.bossGate.required && room.cells.length >= 4) {
    items.push({
      id: 'make_boss',
      label: 'Make boss room',
      detail: 'A themed boss guards the stair to the next floor here.',
    });
  }
  if (state.bossGate.bossRoomId === room.id) {
    items.push({
      id: 'stair_down',
      label: 'Stair down',
      detail: 'Open the next floor below this boss room.',
    });
  }
  items.push({
    id: 'change_purpose',
    label: 'Change room purpose',
    detail: `Now: ${purpose.plainName} — ${purpose.effect} Flick stick ↑↓ / Q·E to choose, then trigger again.`,
  });
  items.push({
    id: 'inspect',
    label: `Inspect ${purpose.plainName}`,
    detail: purpose.effect,
  });
  return items;
}

/* ------------------------------------------------------------------ */
/* Parties readable at a glance                                        */
/* ------------------------------------------------------------------ */

/** Intent/health/threat in one short line for labels and hover. */
export function partyIntentLabel(intruder: Intruder): string {
  if (intruder.isInspector) return '⚖ Inspector — protected envoy, do not harm';
  if (intruder.isEnforcement) return '⚔ Enforcement — here to kill your Core';
  if (intruder.isVisitor) return '☀ Visitor — harmless, pays tolls';
  if (intruder.goal === 'flee') return '🏃 Fleeing — point + trigger to spare (+reputation)';
  const hpFrac = intruder.maxHp > 0 ? intruder.hp / intruder.maxHp : 1;
  const hurt = hpFrac < 0.35 ? ' · badly hurt' : hpFrac < 0.7 ? ' · hurt' : '';
  const intent =
    intruder.goal === 'core'
      ? 'heading for your Core'
      : intruder.goal === 'loot'
        ? 'hunting loot'
        : 'exploring';
  return `⚔ Threat ${intruder.threatLevel} · ${intent}${hurt}`;
}

/** Arrival warning with direction, in plain words. */
export function arrivalWarning(state: GameState): string | null {
  const alive = state.intruders.filter((i) => i.alive && !i.isVisitor);
  if (alive.length === 0) return null;
  const first = alive[0];
  const room = state.rooms.find((r) => r.id === first.roomId);
  const where = room ? `in ${room.name}` : 'inside';
  return `⚔ ${first.partyName} (${alive.length}, threat ${first.threatLevel}) ${where} — ${partyIntentLabel(first).replace(/^⚔ /, '')}.`;
}

/* ------------------------------------------------------------------ */
/* Failure explains itself                                             */
/* ------------------------------------------------------------------ */

/**
 * Turn an engine refusal into one plain sentence + remedy. Already
 * clear messages pass through (with Dread naming applied).
 */
export function explainRefusal(message: string, state?: GameState): string {
  const plain = plainText(message);
  const lower = plain.toLowerCase();
  if (lower.includes('not enough') || lower.includes('cannot afford') || lower.includes('needs')) {
    return `${plain} Mana and Dread refill over time; parties, tolls, and absorbing loot refill them faster.`;
  }
  if (lower.includes('locked') || lower.includes('sealed') || lower.includes('editable')) {
    return `${plain} Rooms free up when adventurers leave or go deeper than them — edit a deeper room meanwhile.`;
  }
  if (
    lower.includes('blueprint') ||
    lower.includes('not discovered') ||
    lower.includes('discover')
  ) {
    return `${plain} Digging uncovers new elements and blueprints; keep excavating outward.`;
  }
  if (lower.includes('paused')) {
    return `${plain} Press Space (desktop) or double-click the stick (VR) to resume time.`;
  }
  if (lower.includes('cooldown') || lower.includes('wait')) {
    return `${plain} It recharges on its own — do something else meanwhile.`;
  }
  if (state && !state.dungeonDiscovered && lower.includes('no party')) {
    return `${plain} Parties only come after discovery at ${DISCOVERY_MANA_GATE} mana spent (${Math.floor(state.manaSpentTotal)}/${DISCOVERY_MANA_GATE}).`;
  }
  return plain;
}

/** Death/ending: cause + one lesson, plainly. */
export function endingLesson(state: GameState): string | null {
  if (state.gameOver) {
    return 'Your Core fell because a party reached it. Lesson: defend the path in — traps and monsters between entrance and Core, and dig the Core deeper.';
  }
  if (state.endingId) {
    return 'An ending is a chapter, not a wall: Dig On to keep this dungeon, or New Game+ to carry its scars into a new one.';
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* Resonance + village legibility                                      */
/* ------------------------------------------------------------------ */

const BAND_THRESHOLDS = [10, 30, 60, 90];

/** Habit near its next band: a callback the player can act on. */
export function resonanceNearUnlock(state: GameState): string | null {
  let best: { id: string; value: number; next: number } | null = null;
  for (const [id, vector] of Object.entries(state.resonance.vectors)) {
    const next = BAND_THRESHOLDS.find((t) => vector.value < t);
    if (next === undefined) continue;
    if (next - vector.value <= 6 && vector.value >= 4) {
      if (!best || next - vector.value < best.next - best.value) {
        best = { id, value: vector.value, next };
      }
    }
  }
  if (!best) return null;
  const habit = best.id.replace(/_/g, ' ');
  return `The dungeon notices: ${habit}. Keep it up and a new power may wake (${Math.floor(best.value)}/${best.next}).`;
}

/** Village decision in plain words, or null when nothing asks. */
export function villageDecision(state: GameState): string | null {
  const offered = state.contracts.find((c) => c.status === 'offered');
  if (offered) {
    return `Village board: "${offered.title}" — ${offered.description} Accept via wheel → Guild, or ignore it.`;
  }
  if (state.touristsHosted > 0 && state.reputation >= 20) {
    return 'Tourists pay to see a respectable dungeon. Keep the entrance safe and reputation high to earn more.';
  }
  if (state.village.stage > 0) {
    return `The village (stage ${state.village.stage}) lives off your dungeon: reputation grows it, corpses fill its graveyard.`;
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* Modes in plain words                                                */
/* ------------------------------------------------------------------ */

export const MODE_LABELS = {
  dungeon: 'Be the Dungeon',
  adventurer: 'Be an Adventurer',
  share: 'Share dungeon',
  join: 'Join friend (experimental)',
} as const;
