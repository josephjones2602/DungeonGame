/**
 * Engine setup: design constants, threat scaling, initial state,
 * affinity/delta application, ending checks, legacy carry-over, and
 * canned quick-reply phrasing. Pure top-level code extracted
 * mechanically from engine.ts during cleanup; the stateful
 * createGameEngine closure stays in engine.ts and re-exports the
 * public names here so existing imports keep working.
 */
import { clamp, mulberry32 } from '../util';
import { emptyAdventurerMeta } from './adventurer';
import { initialAvatar } from './avatar';
import { ABSORB_DISCOVERIES, discoverElements } from './discovery';
import { computeManaEmission } from './emission';
import { ENDINGS, evaluateEnding, legacyForEnding, legacySummary } from './endings';
import { initialEventState } from './events';
import { emptyMercy } from './mercy';
import { initialPacingState } from './pacing';
import { emptyGuildMemory } from './partyRoles';
import { emptyPossessionState } from './possession';
import { emptyPrestige } from './prestige';
import { bandAtLeast, initialResonanceState, refreshResonanceDerived } from './resonance';
import { DISCOVERY_MANA_GATE, fireStoryBeat } from './story';
import { dominantAffinity } from './storyletEngine';
import { emptyTerrain } from './terrain';
import { emptyDeedStats, emptyTitles } from './titles';
import type { AffinityKey, GameState, MonsterSpecies, Room, StateDeltas } from './types';
import {
  AFFINITIES,
  AFFINITY_DOMINANCE,
  AFFINITY_LABELS,
  AFFINITY_THRESHOLD,
  CORE_ROOM_ID,
  ENTRANCE_ROOM_ID,
  TUNNEL_ROOM_ID,
  TUTORIAL_ROOM_ID,
} from './types';
import { initialVillage } from './village';

/* ------------------------------------------------------------------ */
/* Design constants                                                    */
/* ------------------------------------------------------------------ */

/** Verb unlocked when an affinity awakens (reaches AFFINITY_THRESHOLD). */
export const AFFINITY_VERBS: Record<AffinityKey, string> = {
  Trap_Architecture: 'spring_traps',
  Alchemy_Spores: 'release_spores',
  Blood_Slaughter: 'devour',
  Psychological_Deception: 'whisper_lies',
  Arcane_Engineering: 'rewrite_runes',
  Chaos_Synthesis: 'mutate',
  Dungeon_Ecology: 'nurture_brood',
};

/**
 * Opposition pairs: when one side reaches dominance (70), the other locks
 * (its builds/spawns are refused). Rationale:
 * - Blood_Slaughter <-> Dungeon_Ecology: a slaughterhouse cannot be a nursery.
 * - Trap_Architecture <-> Chaos_Synthesis: perfect mechanisms vs. mutation.
 * - Psychological_Deception <-> Arcane_Engineering: lies vs. provable runes.
 * Alchemy_Spores has no opposite — damp growth complements every path.
 */
export const OPPOSITION_PAIRS: Partial<Record<AffinityKey, AffinityKey>> = {
  Blood_Slaughter: 'Dungeon_Ecology',
  Dungeon_Ecology: 'Blood_Slaughter',
  Trap_Architecture: 'Chaos_Synthesis',
  Chaos_Synthesis: 'Trap_Architecture',
  Psychological_Deception: 'Arcane_Engineering',
  Arcane_Engineering: 'Psychological_Deception',
};

/** Rooms may be dug within |x|, |z| <= BUILD_BOUNDS. */
export const BUILD_BOUNDS = 12;
export const TRAP_MANA_COST = 8;
export const TRAP_DP_COST = 3;
export const TRAP_REMOVE_REFUND = 2;
export const MAX_TRAPS_PER_ROOM = 3;

/** Mana spent per dungeon level: level = 1 + floor(spent / 200). */
export const MANA_PER_DUNGEON_LEVEL = 200;
/** Next floor f (1-based index) needs dungeonLevel >= 5 * f. */
export const LEVELS_PER_FLOOR = 5;
/** Imposing boss rooms need at least this footprint area (cells). */
export const BOSS_ROOM_MIN_CELLS = 4;
/** A slain floor boss reforms after this many seconds, at a cost. */
export const FLOOR_BOSS_RESPAWN_SECONDS = 60;
export const FLOOR_BOSS_RESPAWN_MANA = 20;
export const FLOOR_BOSS_RESPAWN_DP = 8;
/** Minimum sim seconds between formal guild inspections (impress). */
export const IMPRESS_COOLDOWN_SECONDS = 480;
/**
 * Depth stride per floor: depth = BFS distance from the entrance +
 * floor * DEPTH_FLOOR_STRIDE, so every room on a lower floor is
 * deeper than every room above it, however long the upper branches.
 */
export const DEPTH_FLOOR_STRIDE = 10000;

/** Dungeon level for a cumulative mana-spent total. */
export function dungeonLevelForManaSpent(manaSpentTotal: number): number {
  return 1 + Math.floor(Math.max(0, manaSpentTotal) / MANA_PER_DUNGEON_LEVEL);
}

/** Dungeon level required to open floor index `floor` (1 = second floor). */
export function levelRequiredForFloor(floor: number): number {
  return LEVELS_PER_FLOOR * floor;
}

export interface ThreatScaling {
  /** Party leader HP at this threat level. */
  leaderHp: number;
  /** Bonus damage per adventurer hit. */
  damageBonus: number;
  /** Movement speed, grid units/s. */
  speed: number;
  /** Starting fear reduction (morale): higher threat, steadier. */
  fearReduction: number;
  /** HP fraction at which adventurers break and flee. */
  fleeHpFraction: number;
  /** Gear tier label (appearance/equipment matching threat). */
  gear: string;
  /** Kill rewards. */
  rewardMana: number;
  rewardDp: number;
}

/**
 * Monotonic threat scaling: every term improves (for the party) as
 * threat level rises. Threat level = dungeon level for normal
 * parties, so the surface always sends exactly what the dungeon's
 * grade demands.
 */
export function threatScaling(threatLevel: number): ThreatScaling {
  const t = Math.max(1, Math.floor(threatLevel));
  const gear =
    t >= 10
      ? 'Concord masterwork gear'
      : t >= 7
        ? 'guild-issue plate and silver'
        : t >= 5
          ? 'iron gear, matched and oiled'
          : t >= 3
            ? 'sturdy leather and good steel'
            : t >= 2
              ? 'patched leather, honest steel'
              : 'cloth, hope, and a borrowed sword';
  return {
    leaderHp: 24 + 5 * (t - 1),
    damageBonus: Math.floor((t - 1) / 3),
    speed: 0.45 + Math.min(0.15, (t - 1) * 0.01),
    fearReduction: Math.min(15, (t - 1) * 2),
    fleeHpFraction: Math.max(0.12, 0.3 - (t - 1) * 0.015),
    gear,
    rewardMana: 6 + (t - 1),
    rewardDp: 4 + Math.floor((t - 1) / 2),
  };
}

/**
 * Party strength rating from threat level, party size, and leader
 * quality (named leader, enforcement, inspector). The number the
 * ledger and plot drops quote.
 */
export function partyStrengthFor(
  threatLevel: number,
  partySize: number,
  leader: 'named' | 'archetype' | 'enforcement' | 'inspector',
): number {
  const leaderBonus =
    leader === 'inspector' ? 60 : leader === 'enforcement' ? 38 : leader === 'named' ? 14 : 8;
  return Math.round(threatLevel * 12 + partySize * 5 + leaderBonus);
}

export const MONSTER_HP: Record<MonsterSpecies, number> = {
  slime: 22,
  skeleton: 26,
  spider: 24,
  goblin: 24,
  mimic: 36,
  spore_priest: 31,
  gargoyle: 53,
  wraith: 41,
};

/** Every blueprint delving or absorption can teach. */
export const ALL_BLUEPRINTS = [
  'fungal_cavern',
  'treasure_vault',
  'alchemy_lab',
  'runic_chamber',
  'mimic',
  'wraith',
];

/** Item tags -> affinity gained on absorb. */
export const TAG_AFFINITY: Record<string, AffinityKey> = {
  spore: 'Alchemy_Spores',
  fungus: 'Alchemy_Spores',
  mushroom: 'Alchemy_Spores',
  alchemy: 'Alchemy_Spores',
  corpse: 'Blood_Slaughter',
  bone: 'Blood_Slaughter',
  blood: 'Blood_Slaughter',
  death: 'Blood_Slaughter',
  cursed: 'Blood_Slaughter',
  gold: 'Psychological_Deception',
  greed: 'Psychological_Deception',
  mirror: 'Psychological_Deception',
  illusion: 'Psychological_Deception',
  relic: 'Chaos_Synthesis',
  holy: 'Chaos_Synthesis',
  gem: 'Chaos_Synthesis',
  iron: 'Trap_Architecture',
  metal: 'Trap_Architecture',
  key: 'Trap_Architecture',
  arcane: 'Arcane_Engineering',
  book: 'Arcane_Engineering',
  crystal: 'Arcane_Engineering',
  organic: 'Dungeon_Ecology',
  slime: 'Dungeon_Ecology',
  wood: 'Dungeon_Ecology',
  flame: 'Chaos_Synthesis',
  loot: 'Psychological_Deception',
  chest: 'Chaos_Synthesis',
};

/** Combination tags that teach a blueprint. */
export const TAG_BLUEPRINT: Record<string, string> = {
  spore: 'fungal_cavern',
  gold: 'treasure_vault',
  magic: 'runic_chamber',
  greed: 'mimic',
  undead: 'wraith',
};

/* ------------------------------------------------------------------ */
/* RNG + initial state                                                 */
/* ------------------------------------------------------------------ */

/** Seeded PRNG for the engine (mulberry32, shared via src/util.ts). */
export const createRng = mulberry32;

function startingRoom(
  partial: Partial<Room> & Pick<Room, 'id' | 'kind' | 'name' | 'x' | 'z' | 'tags'>,
): Room {
  return {
    floor: 0,
    cells: [{ x: partial.x, z: partial.z }],
    level: 1,
    locked: false,
    status: 'ready',
    buildRemaining: 0,
    buildTotal: 0,
    traps: 0,
    trapCooldownUntil: 0,
    effectCooldownUntil: 0,
    discovery: null,
    contested: false,
    ...partial,
  };
}

/**
 * The identical bare start every run begins from: an empty core chamber,
 * a starter tunnel, the entrance path to the surface, and the tutorial
 * alcove — nothing else.
 * No inventory, monsters, traps, treasure, blueprints, combinations, or
 * discovered elements; 0 DP, 0 threat/infamy, and a 12-mana seed.
 *
 * Pacing: a minimum-size corridor footprint costs 10 mana / 0 DP,
 * so the first dig is immediate at some anchor/reroll (leaving
 * 2 mana); bigger footprints cost more. Ambient regen at the bare start is
 * 0.35 mana/s and 0.15 DP/s, growing with ready rooms, so a second
 * room (15 mana / 4-5 DP) or a slime (10 mana / 3 DP) is affordable
 * roughly 25-40 sim seconds in. `seed` is the delving seed — it decides
 * what every cell hides — and defaults so initialState() with no
 * argument is stable; the engine passes its own seed through.
 */
export const STARTING_MANA = 12;
export const OPENING_MESSAGE =
  'The core wakes in bare stone: an empty chamber, a short tunnel, and a path up to daylight. Nothing else. Yet.';

export function initialState(seed = 1337): GameState {
  const state: GameState = {
    mana: STARTING_MANA,
    dp: 0,
    turn: 1,
    time: 0,
    paused: false,
    seed,
    discoveredElements: [],
    manaEmission: 0, // recomputed below, once the state is whole
    recentEvents: [{ time: 0, type: 'system', message: OPENING_MESSAGE }],
    threat: 0,
    infamy: 0,
    coreHp: 150,
    coreMaxHp: 150,
    coreLevel: 1,
    affinities: {
      Trap_Architecture: 0,
      Alchemy_Spores: 0,
      Blood_Slaughter: 0,
      Psychological_Deception: 0,
      Arcane_Engineering: 0,
      Chaos_Synthesis: 0,
      Dungeon_Ecology: 0,
    },
    unlockedVerbs: [],
    lockedPaths: [],
    rooms: [
      startingRoom({
        id: CORE_ROOM_ID,
        kind: 'core_chamber',
        name: 'Core Chamber',
        x: 0,
        z: 0,
        tags: ['core', 'crystal'],
      }),
      startingRoom({
        id: TUNNEL_ROOM_ID,
        kind: 'starter_tunnel',
        name: 'Starter Tunnel',
        x: 0,
        z: -1,
        tags: ['stone', 'passage'],
      }),
      startingRoom({
        id: ENTRANCE_ROOM_ID,
        kind: 'entrance',
        name: 'Dungeon Entrance',
        x: 0,
        z: -2,
        tags: ['entrance', 'stone', 'daylight'],
        locked: true,
        lockReason: 'The entrance can never be reshaped — every intruder comes through it.',
      }),
      // Practice alcove off the entrance path: inert by design. It emits
      // no mana, feeds no regen, is permanently edit-locked, is never a core-relocation
      // target, and adventurers never path into it.
      startingRoom({
        id: TUTORIAL_ROOM_ID,
        kind: 'tutorial',
        name: 'Practice Alcove',
        x: -1,
        z: -1,
        tags: ['tutorial', 'practice'],
        locked: true,
        lockReason:
          'The practice alcove is for learning, not building. Practice its stations instead.',
      }),
    ],
    monsters: [],
    intruders: [],
    inventory: [],
    blueprints: [],
    memoryTags: [],
    eventLog: [{ turn: 1, time: 0, text: OPENING_MESSAGE, kind: 'system' }],
    narrativeFeed: [],
    activeStoryletId: null,
    activeCharacterId: null,
    combinations: [],
    stats: {
      kills: 0,
      spared: 0,
      absorbed: 0,
      built: 0,
      combos: 0,
      bossPromotions: 0,
      intrudersRepelled: 0,
      liesTold: 0,
      discoveries: 0,
      elementsDiscovered: 0,
    },
    ending: null,
    gameOver: false,
    coreRoomId: CORE_ROOM_ID,
    manaSpentTotal: 0,
    dungeonDiscovered: false,
    killCount: 0,
    guild: {
      inspectorVisited: false,
      inspectorPresent: false,
      rulesKnown: false,
      warnings: [],
      breaches: [],
      enforcementActive: false,
      enforcementRepelled: 0,
      standing: 0,
    },
    story: { chapter: 'Chapter I — Bare Stone', beatsFired: [] },
    tutorial: {
      active: true,
      completed: false,
      stations: {
        dig: false,
        absorb: false,
        trap: false,
        speak: false,
        stat_screen: false,
        manipulate: false,
      },
    },
    charactersMet: [],
    dungeonLevel: 1,
    droppedItems: [],
    loreCollection: [],
    floorsUnlocked: 0,
    bossGate: {
      nextFloor: 1,
      required: false,
      bossRoomId: null,
      bossName: null,
      bossTheme: null,
    },
    aiMode: 'mock',
    resonance: initialResonanceState(),
    reputation: 0,
    contracts: [],
    contractsCompleted: 0,
    guildMemory: emptyGuildMemory(),
    pacing: initialPacingState(),
    worldEvents: initialEventState(0),
    merchantOffers: [],
    merchantUntil: 0,
    festivalUntil: 0,
    manaStormUntil: 0,
    tollIncomeTotal: 0,
    touristsHosted: 0,
    eventsSeen: [],
    memorials: [],
    endingId: null,
    epilogue: null,
    continueAfterEnding: false,
    legacy: null,
    village: initialVillage(seed, 0),
    avatar: initialAvatar(),
    terrain: emptyTerrain(),
    titles: emptyTitles(),
    deedStats: emptyDeedStats(),
    nemesis: null,
    possession: emptyPossessionState(),
    possessionAvailable: false,
    playerPresent: true,
    mode: 'dungeon',
    playerAdventurer: null,
    adventurerRun: null,
    adventurerMeta: emptyAdventurerMeta(),
    guestAdventurers: [],
    prestige: emptyPrestige(),
    mercy: emptyMercy(),
  };
  state.manaEmission = computeManaEmission(state);
  return state;
}

export function clone<T>(value: T): T {
  return typeof structuredClone === 'function'
    ? structuredClone(value)
    : (JSON.parse(JSON.stringify(value)) as T);
}

export function log(
  state: GameState,
  text: string,
  kind: GameState['eventLog'][number]['kind'] = 'event',
): void {
  state.eventLog.push({ turn: state.turn, time: state.time, text, kind });
  if (state.eventLog.length > 300) state.eventLog.splice(0, state.eventLog.length - 300);
}

export function addMemoryTag(state: GameState, tag: string): void {
  if (tag && !state.memoryTags.includes(tag)) state.memoryTags.push(tag);
}

/** Apply an affinity gain, then check awakening/dominance thresholds. */
export function gainAffinity(state: GameState, key: AffinityKey, amount: number): void {
  if (amount === 0) return;
  state.affinities[key] = clamp(state.affinities[key] + amount, 0, 100);
  checkAffinityThresholds(state);
}

export function checkAffinityThresholds(state: GameState): void {
  for (const key of AFFINITIES) {
    const value = state.affinities[key];
    if (value >= AFFINITY_THRESHOLD && !state.unlockedVerbs.includes(AFFINITY_VERBS[key])) {
      state.unlockedVerbs.push(AFFINITY_VERBS[key]);
      addMemoryTag(state, `awakened_${key.toLowerCase()}`);
      log(
        state,
        `${AFFINITY_LABELS[key]} awakens. New verb unlocked: ${AFFINITY_VERBS[key].replace(/_/g, ' ')}.`,
        'system',
      );
    }
    if (value >= AFFINITY_DOMINANCE && !state.lockedPaths.includes(key)) {
      const opposite = OPPOSITION_PAIRS[key];
      if (opposite && !state.lockedPaths.includes(opposite)) {
        state.lockedPaths.push(opposite);
        addMemoryTag(state, `dominance_${key.toLowerCase()}`);
        log(
          state,
          `${AFFINITY_LABELS[key]} dominates. The path of ${AFFINITY_LABELS[opposite]} is locked forever.`,
          'system',
        );
      }
    }
  }
}

/**
 * Apply already-validated deltas. Floors/clamps everything again (defense in
 * depth): mana/dp >= 0, threat 0-100, intruder suspicion/trust 0-100,
 * affinity deltas +-10. items_absorbed only consume what is in inventory.
 * Mutates `state`; returns human-readable notes.
 */
export function applyValidatedDeltas(
  state: GameState,
  deltas: StateDeltas,
  intruderId?: string,
): string[] {
  const notes: string[] = [];
  const manaChange = clamp(deltas.mana_change, -40, 40);
  state.mana = Math.max(0, state.mana + manaChange);
  // Narrative mana losses are still mana spent toward the 67 gate.
  if (manaChange < 0) {
    state.manaSpentTotal = (state.manaSpentTotal ?? 0) + -manaChange;
    if (state.manaSpentTotal >= DISCOVERY_MANA_GATE) state.dungeonDiscovered = true;
    const newLevel = dungeonLevelForManaSpent(state.manaSpentTotal);
    if (state.bossGate) {
      state.bossGate.nextFloor = (state.floorsUnlocked ?? 0) + 1;
      state.bossGate.required =
        !state.bossGate.bossRoomId && newLevel >= levelRequiredForFloor(state.bossGate.nextFloor);
    }
    if (newLevel > (state.dungeonLevel ?? 1)) {
      state.dungeonLevel = newLevel;
      log(
        state,
        `The dungeon deepens to level ${newLevel}. Parties will come at threat level ${newLevel}.`,
        'system',
      );
      state.recentEvents.push({
        time: state.time,
        type: 'dungeon_level_up',
        message: `Dungeon level ${newLevel}: parties arrive at threat level ${newLevel}.`,
        data: { dungeonLevel: newLevel },
      });
    }
  }
  state.mana = Math.max(0, state.mana + clamp(deltas.dp_change, -40, 40));
  state.threat = clamp(state.threat + clamp(deltas.world_threat_delta, -20, 20), 0, 100);

  const intruder = intruderId
    ? state.intruders.find((i) => i.id === intruderId && i.alive)
    : state.intruders.find((i) => i.alive);
  if (intruder) {
    intruder.suspicion = clamp(
      intruder.suspicion + clamp(deltas.npc_suspicion_delta, -20, 20),
      0,
      100,
    );
    intruder.trust = clamp(intruder.trust + clamp(deltas.npc_trust_delta, -20, 20), 0, 100);
  }

  for (const [key, value] of Object.entries(deltas.affinity_deltas ?? {})) {
    if ((AFFINITIES as readonly string[]).includes(key) && typeof value === 'number') {
      gainAffinity(state, key as AffinityKey, clamp(value, -10, 10));
    }
  }

  for (const tag of (deltas.new_memory_tags ?? []).slice(0, 3)) {
    const clean = tag
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 40);
    if (clean) addMemoryTag(state, clean);
  }

  for (const itemId of deltas.items_absorbed ?? []) {
    const item = state.inventory.find((i) => i.id === itemId && i.count > 0);
    if (!item) {
      notes.push(`AI proposed absorbing ${itemId}, but it is not in inventory; ignored.`);
      continue;
    }
    item.count -= 1;
    if (item.count <= 0) state.inventory = state.inventory.filter((i) => i !== item);
    state.stats.absorbed += 1;
    discoverElements(state, ABSORB_DISCOVERIES[itemId], `absorbing ${item.name}`);
    notes.push(`Absorbed ${item.name}.`);
  }
  return notes;
}

/** Check end conditions; sets ending/gameOver. Returns true if game ended. */
export function checkEndings(state: GameState): boolean {
  if (state.gameOver) return true;
  if (state.ending && state.coreHp > 0) return false; // epilogue reached; awaiting choice / Dig On
  // A shattered core ends the game even after another ending was reached
  // (balance harness found coreHp running negative past an ascension).
  const dominant = dominantAffinity(state) as AffinityKey;
  const obsessedCount = Object.values(state.resonance.vectors).filter((v) =>
    bandAtLeast(v.value, 'obsessed'),
  ).length;
  const endingId = evaluateEnding({
    killCount: state.killCount,
    spared: state.stats.spared,
    reputation: state.reputation ?? 0,
    dominantAffinity: dominant,
    dominantAffinityValue: state.affinities[dominant],
    obsessedCount,
    floorsUnlocked: state.floorsUnlocked,
    dungeonLevel: state.dungeonLevel,
    enforcementRepelled: state.guild?.enforcementRepelled ?? 0,
    contractsCompleted: state.contractsCompleted ?? 0,
    coreDead: state.coreHp <= 0,
    condemnedByConcord: false,
  });
  if (!endingId) return false;
  if (state.coreHp <= 0) state.coreHp = 0;
  const def = ENDINGS[endingId];
  // Core death keeps its historic names; other endings use the new titles.
  state.ending =
    state.coreHp <= 0
      ? state.guild?.enforcementActive
        ? 'Condemned by the Concord'
        : 'Shattered Core'
      : def.title;
  state.endingId = endingId;
  state.epilogue = def.epilogue;
  // Only core death ends the sim. Other endings are an epilogue the
  // player may acknowledge and play past (continueAfterEnding), or
  // carry into New Game+ as a legacy trait.
  state.gameOver = state.coreHp <= 0;
  log(state, `Ending reached: ${state.ending}. ${def.epilogue}`, 'ending');
  log(
    state,
    legacySummary(endingId, {
      killCount: state.killCount,
      spared: state.stats.spared,
      reputation: state.reputation ?? 0,
      dominantAffinity: dominant,
      dominantAffinityValue: state.affinities[dominant],
      obsessedCount,
      floorsUnlocked: state.floorsUnlocked,
      dungeonLevel: state.dungeonLevel,
      enforcementRepelled: state.guild?.enforcementRepelled ?? 0,
      contractsCompleted: state.contractsCompleted ?? 0,
      coreDead: state.coreHp <= 0,
      condemnedByConcord: false,
    }),
    'ending',
  );
  fireStoryBeat(state, 'ending');
  return true;
}

/** Legacy trait this state has earned, if an ending was reached. */
export function earnedLegacy(state: GameState) {
  if (!state.endingId) return null;
  return legacyForEnding(state.endingId, dominantAffinity(state) as AffinityKey);
}

/* ------------------------------------------------------------------ */
/* Engine                                                              */
/* ------------------------------------------------------------------ */

/** Apply a New Game+ legacy trait + resonance scars to a fresh state. */
export function applyLegacy(
  state: GameState,
  trait: import('./endings').LegacyTrait,
  scars: Record<string, number>,
): void {
  state.legacy = trait;
  state.mana += trait.startingManaBonus;
  state.mana += trait.startingDpBonus;
  for (const [key, value] of Object.entries(trait.affinitySeed)) {
    if (key in state.affinities) {
      state.affinities[key as AffinityKey] = Math.min(
        100,
        state.affinities[key as AffinityKey] + value,
      );
    }
  }
  for (const [id, scar] of Object.entries(scars)) {
    const vector = state.resonance.vectors[id];
    if (vector) {
      vector.scar = Math.max(vector.scar, Math.min(90, scar + trait.scarFloorBonus * 100));
      vector.value = Math.max(vector.value, vector.scar);
      vector.peak = Math.max(vector.peak, vector.value);
    }
  }
  refreshResonanceDerived(state.resonance, state.discoveredElements);
  state.eventLog.push({
    turn: 1,
    time: 0,
    text: `New Game+: the stone remembers. Legacy — ${trait.label}: ${trait.description}`,
    kind: 'system',
  });
}

/**
 * Canned in-world phrasing for an outcome. Contains the outcome's own words
 * so mock classification reliably maps it back to that outcome.
 */
export function quickReplyPhrase(outcome: string): string {
  // Sanitize meta outcome names into in-world paraphrases so the canned
  // phrase itself never trips out-of-world detection.
  const words = outcome
    .toLowerCase()
    .replace(/_/g, ' ')
    .replace(/save point/g, 'safe resting place')
    .replace(/video game/g, 'strange dream')
    .replace(/health bar/g, 'visible wound');
  const upper = outcome.toUpperCase();
  const commit = ` The dungeon commits to ${words}.`;
  if (upper.includes('BLUFF')) {
    return `A hollow voice echoes from the deep: "The dragon below has already scented you." It is a bluff.${commit}`;
  }
  if (upper.includes('THREATEN')) {
    return `The walls lean in and the core chooses to threaten: "Leave, or the dark will keep you."${commit}`;
  }
  if (upper.includes('BRIBE')) {
    return `Coins spill from a crack in the wall — the dungeon will bribe its guest with gold.${commit}`;
  }
  if (upper.includes('SPARE')) {
    return `A passage opens toward daylight. The dungeon will spare this one, out of mercy.${commit}`;
  }
  if (upper.includes('KILL')) {
    return `The dungeon decides to kill: stone teeth close like a mouth.${commit}`;
  }
  if (upper.includes('TRADE') || upper.includes('BARGAIN')) {
    return `A tray of oddments slides from the wall. The dungeon proposes to trade, a fair bargain.${commit}`;
  }
  return `The dungeon moves to ${words}, committing fully to ${words}.`;
}
