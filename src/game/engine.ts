/**
 * Deterministic real-time game engine. Owns all authoritative state; the AI
 * layer only proposes NarrativeTurns, which are validated/clamped before
 * application. DOM-free and testable: inject fixture characters/storylets
 * via options.
 *
 * The simulation is continual — there are no turns to advance. Callers drive
 * it with tick(dtSeconds) (e.g. from the render loop); internally it runs
 * fixed 0.1s substeps, so tick(1) once is identical to tick(0.1) ten times.
 * `state.turn` survives only as a derived era counter (floor(time/20)+1)
 * for storylet conditions/cooldowns and endings.
 *
 * Rooms are player-placed by delving: buildAt excavates a chosen cell
 * adjacent to a ready room, and completing excavation reveals whatever the
 * rock hid there (see delving.ts). Once an intruder enters a room it is
 * edit-locked forever; the entrance is locked from the start.
 *
 * The dungeon starts with nothing but an empty core chamber, a starter
 * tunnel, and the path up to the surface: no inventory, monsters, traps,
 * treasure, blueprints, combinations, or discovered elements, 0 DP and a
 * 12-mana seed (enough to dig the first corridor immediately). There is
 * no arrival countdown: each substep rolls a seeded Bernoulli trial
 * whose rate lambda grows with the dungeon's mana emission (see
 * emission.ts), so a bare hole is almost never visited and a glowing,
 * hoarding dungeon draws parties often. Combinations may only use
 * elements discovered in play (see discovery.ts).
 */
import { mockNarrativeTurn, renderTurn, validateNarrativeTurn } from './ai';
import {
  BUILD_OPTIONS,
  ITEM_CATALOG,
  MONSTER_NAMES,
  MONSTER_OPTIONS,
  MONSTER_QUIRKS,
} from './catalog';
import { resolveCombination, validateCombination } from './combinations';
import { CHARACTERS, STORYLETS } from './data';
import {
  DISCOVERY_LABELS,
  cellDepth,
  discoveryForCell,
  hintForCell,
} from './delving';
import {
  ABSORB_DISCOVERIES,
  DELVING_DISCOVERIES,
  INTRUDER_ROLE_DISCOVERIES,
  KILL_INTRUDER_DISCOVERIES,
  MONSTER_DISCOVERIES,
  RESONANCE_DISCOVERIES,
  ROOM_DISCOVERIES,
  STORYLET_CATEGORY_DISCOVERIES,
  VERB_DISCOVERIES,
  discoverElements,
  discoveriesForMemoryTags,
} from './discovery';
import {
  EMISSION_CONFIG,
  arrivalLambda,
  computeManaEmission,
  dpRegenRate,
  emissionBand,
  emissionBandWhisper,
  manaRegenRate,
} from './emission';
import {
  RESONANCE_BY_ID,
  RESONANCE_CONFIG,
  RESONANCE_VERBS,
  applyResonanceGain,
  decayResonance,
  delvingBiasFor,
  detectBehaviors,
  emergentComboActive,
  initialResonanceState,
  lootBiasItems,
  refreshResonanceDerived,
  resonanceValue,
} from './resonance';
import {
  buildContextPacket,
  dominantAffinity,
  pickCharacter,
  pickStorylet,
} from './storyletEngine';
import {
  AFFINITIES,
  AFFINITY_DOMINANCE,
  AFFINITY_LABELS,
  AFFINITY_THRESHOLD,
  CORE_ROOM_ID,
  ENTRANCE_ROOM_ID,
  TUNNEL_ROOM_ID,
} from './types';
import type {
  ActionResult,
  BehaviorSample,
  AffinityKey,
  BuildOption,
  CharacterDef,
  CombinationResult,
  DigHint,
  GameEngine,
  GameState,
  Intruder,
  Monster,
  MonsterSpecies,
  Room,
  StateDeltas,
  Storylet,
} from './types';

export { CORE_ROOM_ID, ENTRANCE_ROOM_ID, TUNNEL_ROOM_ID } from './types';
export { discoveryForCell, hintForCell } from './delving';
export {
  EMISSION_CONFIG,
  arrivalLambda,
  computeManaEmission,
  dpRegenRate,
  emissionBand,
  manaRegenRate,
} from './emission';
export {
  ELEMENT_DISCOVERY_SOURCES,
  discoverElement,
  discoverElements,
} from './discovery';
export type {
  ElementDiscoverySource,
  ElementDiscoverySourceKind,
} from './discovery';
export {
  RESONANCE_CONFIG,
  RESONANCE_VECTORS,
  RESONANCE_VERBS,
  bandForValue,
  detectBehaviors,
  topResonance,
} from './resonance';
export type { BehaviorSample, ResonanceBand, ResonanceState } from './types';
export type {
  DigHint,
  DigHintKind,
  DiscoveryKind,
  GameEvent,
} from './types';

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

/** Emergent ending name per dominant affinity. */
export const AFFINITY_ENDINGS: Record<AffinityKey, string> = {
  Trap_Architecture: 'Dread Citadel',
  Alchemy_Spores: 'Fungal Hive-Mind',
  Blood_Slaughter: 'The Slaughterhouse Throne',
  Psychological_Deception: 'Puppet-Master Empire',
  Arcane_Engineering: 'Ascendant Anomaly',
  Chaos_Synthesis: "Infamous Trickster's Maze",
  Dungeon_Ecology: 'Monster Commonwealth',
};

/** Rooms may be dug within |x|, |z| <= BUILD_BOUNDS. */
export const BUILD_BOUNDS = 12;
export const TRAP_MANA_COST = 8;
export const TRAP_DP_COST = 3;
export const TRAP_REMOVE_REFUND = 2;
export const MAX_TRAPS_PER_ROOM = 3;

const MONSTER_HP: Record<MonsterSpecies, number> = {
  slime: 18, skeleton: 22, spider: 20, goblin: 20,
  mimic: 30, spore_priest: 26, gargoyle: 44, wraith: 34,
};

/** Every blueprint delving or absorption can teach. */
const ALL_BLUEPRINTS = [
  'fungal_cavern', 'treasure_vault', 'alchemy_lab',
  'runic_chamber', 'mimic', 'wraith',
];

/** Item tags -> affinity gained on absorb. */
const TAG_AFFINITY: Record<string, AffinityKey> = {
  spore: 'Alchemy_Spores', fungus: 'Alchemy_Spores', mushroom: 'Alchemy_Spores',
  alchemy: 'Alchemy_Spores',
  corpse: 'Blood_Slaughter', bone: 'Blood_Slaughter', blood: 'Blood_Slaughter',
  death: 'Blood_Slaughter', cursed: 'Blood_Slaughter',
  gold: 'Psychological_Deception', greed: 'Psychological_Deception',
  mirror: 'Psychological_Deception', illusion: 'Psychological_Deception',
  relic: 'Chaos_Synthesis', holy: 'Chaos_Synthesis', gem: 'Chaos_Synthesis',
  iron: 'Trap_Architecture', metal: 'Trap_Architecture', key: 'Trap_Architecture',
  arcane: 'Arcane_Engineering', book: 'Arcane_Engineering', crystal: 'Arcane_Engineering',
  organic: 'Dungeon_Ecology', slime: 'Dungeon_Ecology', wood: 'Dungeon_Ecology',
  flame: 'Chaos_Synthesis', loot: 'Psychological_Deception', chest: 'Chaos_Synthesis',
};

/** Combination tags that teach a blueprint. */
const TAG_BLUEPRINT: Record<string, string> = {
  spore: 'fungal_cavern', gold: 'treasure_vault', magic: 'runic_chamber',
  greed: 'mimic', undead: 'wraith',
};

/* ------------------------------------------------------------------ */
/* RNG + initial state                                                 */
/* ------------------------------------------------------------------ */

/** mulberry32: small deterministic PRNG. Returns [0, 1). */
export function createRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function startingRoom(partial: Partial<Room> & Pick<Room, 'id' | 'kind' | 'name' | 'x' | 'z' | 'tags'>): Room {
  return {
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
 * a starter tunnel, and the entrance path to the surface — nothing else.
 * No inventory, monsters, traps, treasure, blueprints, combinations, or
 * discovered elements; 0 DP, 0 threat/infamy, and a 12-mana seed.
 *
 * Pacing: a corridor costs 10 mana / 0 DP, so the first dig is
 * immediate (leaving 2 mana). Ambient regen at the bare start is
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
    recentEvents: [
      { time: 0, type: 'system', message: OPENING_MESSAGE },
    ],
    threat: 0,
    infamy: 0,
    coreHp: 100,
    coreMaxHp: 100,
    coreLevel: 1,
    affinities: {
      Trap_Architecture: 0, Alchemy_Spores: 0, Blood_Slaughter: 0,
      Psychological_Deception: 0, Arcane_Engineering: 0, Chaos_Synthesis: 0,
      Dungeon_Ecology: 0,
    },
    unlockedVerbs: [],
    lockedPaths: [],
    rooms: [
      startingRoom({
        id: CORE_ROOM_ID, kind: 'core_chamber', name: 'Core Chamber',
        x: 0, z: 0, tags: ['core', 'crystal'],
      }),
      startingRoom({
        id: TUNNEL_ROOM_ID, kind: 'starter_tunnel', name: 'Starter Tunnel',
        x: 0, z: -1, tags: ['stone', 'passage'],
      }),
      startingRoom({
        id: ENTRANCE_ROOM_ID, kind: 'entrance', name: 'Dungeon Entrance',
        x: 0, z: -2, tags: ['entrance', 'stone', 'daylight'],
        locked: true,
        lockReason: 'The entrance can never be reshaped — every intruder comes through it.',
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
      kills: 0, spared: 0, absorbed: 0, built: 0, combos: 0,
      bossPromotions: 0, intrudersRepelled: 0, liesTold: 0, discoveries: 0,
      elementsDiscovered: 0,
    },
    ending: null,
    gameOver: false,
    aiMode: 'mock',
    resonance: initialResonanceState(),
  };
  state.manaEmission = computeManaEmission(state);
  return state;
}

function clone<T>(value: T): T {
  return typeof structuredClone === 'function'
    ? structuredClone(value)
    : (JSON.parse(JSON.stringify(value)) as T);
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function log(state: GameState, text: string, kind: GameState['eventLog'][number]['kind'] = 'event'): void {
  state.eventLog.push({ turn: state.turn, time: state.time, text, kind });
  if (state.eventLog.length > 300) state.eventLog.splice(0, state.eventLog.length - 300);
}

function addMemoryTag(state: GameState, tag: string): void {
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
      log(state, `${AFFINITY_LABELS[key]} awakens. New verb unlocked: ${AFFINITY_VERBS[key].replace(/_/g, ' ')}.`, 'system');
    }
    if (value >= AFFINITY_DOMINANCE && !state.lockedPaths.includes(key)) {
      const opposite = OPPOSITION_PAIRS[key];
      if (opposite && !state.lockedPaths.includes(opposite)) {
        state.lockedPaths.push(opposite);
        addMemoryTag(state, `dominance_${key.toLowerCase()}`);
        log(state, `${AFFINITY_LABELS[key]} dominates. The path of ${AFFINITY_LABELS[opposite]} is locked forever.`, 'system');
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
  state.mana = Math.max(0, state.mana + clamp(deltas.mana_change, -40, 40));
  state.dp = Math.max(0, state.dp + clamp(deltas.dp_change, -40, 40));
  state.threat = clamp(state.threat + clamp(deltas.world_threat_delta, -20, 20), 0, 100);

  const intruder = intruderId
    ? state.intruders.find((i) => i.id === intruderId && i.alive)
    : state.intruders.find((i) => i.alive);
  if (intruder) {
    intruder.suspicion = clamp(intruder.suspicion + clamp(deltas.npc_suspicion_delta, -20, 20), 0, 100);
    intruder.trust = clamp(intruder.trust + clamp(deltas.npc_trust_delta, -20, 20), 0, 100);
  }

  for (const [key, value] of Object.entries(deltas.affinity_deltas ?? {})) {
    if ((AFFINITIES as readonly string[]).includes(key) && typeof value === 'number') {
      gainAffinity(state, key as AffinityKey, clamp(value, -10, 10));
    }
  }

  for (const tag of (deltas.new_memory_tags ?? []).slice(0, 3)) {
    const clean = tag.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);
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
  let ending: string | null = null;
  if (state.coreHp <= 0) {
    state.coreHp = 0;
    ending = 'Shattered Core';
  } else {
    const dominant = dominantAffinity(state) as AffinityKey;
    const dominantValue = state.affinities[dominant];
    const dominanceEnding =
      dominant === 'Psychological_Deception' && state.stats.liesTold > state.stats.kills
        ? "Infamous Trickster's Maze"
        : AFFINITY_ENDINGS[dominant];
    // Obsessed resonance is a permanent mutation: it can force an ending
    // on its own (turn >= 30) and always renames the ending it touches.
    const obsessed = Object.entries(state.resonance?.vectors ?? {})
      .filter(([, v]) => v.value >= 90)
      .sort((a, b) => b[1].value - a[1].value)[0];
    if (state.threat >= 100) ending = dominanceEnding;
    else if (state.turn >= 60) ending = dominanceEnding;
    else if (dominantValue >= 90 && state.turn >= 30) ending = dominanceEnding;
    else if (obsessed && state.turn >= 30) ending = dominanceEnding;
    if (ending && obsessed) {
      const mutation = RESONANCE_BY_ID[obsessed[0]]?.mutationTitle;
      if (mutation && !ending.includes(mutation)) ending = `${ending} — ${mutation}`;
      addMemoryTag(state, `resonance_mutation_${obsessed[0]}`);
    }
  }
  if (ending) {
    state.ending = ending;
    state.gameOver = true;
    log(state, `Ending reached: ${ending}.`, 'ending');
    return true;
  }
  return false;
}

/* ------------------------------------------------------------------ */
/* Engine                                                              */
/* ------------------------------------------------------------------ */

export interface EngineOptions {
  seed?: number;
  characters?: CharacterDef[];
  storylets?: Storylet[];
  /**
   * Test/fixture hook: grant starting resources, inventory, blueprints,
   * or already-discovered elements on top of the bare start. The game
   * itself never passes this; a real run always starts with nothing.
   */
  initialOverrides?: Partial<
    Pick<
      GameState,
      | 'mana' | 'dp' | 'threat' | 'infamy' | 'coreLevel'
      | 'discoveredElements' | 'blueprints' | 'inventory'
    >
  >;
}

const FALLBACK_STORYLET: Storylet = {
  storylet_id: 'negotiation_context',
  title: 'A Voice in the Walls',
  category: 'negotiation_bluffing',
  conditions: {},
  priority: 1,
  cooldown: 0,
  repeatable: true,
  scene_goal: 'an intruder hesitates in the dark, listening to the dungeon decide their fate',
  relevant_facts_keys: ['turn', 'threat', 'intruder_suspicion', 'intruder_trust'],
  allowed_outcomes: ['BLUFF', 'THREATEN', 'BRIBE', 'SPARE', 'TRADE', 'KILL'],
  default_effects: {
    mana_change: 0, dp_change: 0, npc_suspicion_delta: 0, npc_trust_delta: 0,
    world_threat_delta: 0, affinity_deltas: {}, new_memory_tags: [],
    items_absorbed: [], events_summary_line: '',
  },
};

const SUBSTEP_SECONDS = 0.1;

export function createGameEngine(options: EngineOptions = {}): GameEngine {
  const characters = options.characters ?? CHARACTERS;
  const storylets = options.storylets ?? STORYLETS;
  let state = initialState(options.seed ?? 1337);
  if (options.initialOverrides) {
    Object.assign(state, clone(options.initialOverrides));
    state.stats.elementsDiscovered = state.discoveredElements.length;
    refreshResonanceDerived(state.resonance, state.discoveredElements);
    state.manaEmission = computeManaEmission(state);
  }
  let rng = createRng(options.seed ?? 1337);
  let firedAt = new Map<string, number>();
  let currentStorylet: Storylet | null = null;
  let idCounter = 0;
  // Fixed-substep bookkeeping. The accumulator is integer microseconds so
  // tick(1) and tick(0.1) x10 run exactly the same substeps.
  let accumulatorUs = 0;
  let stepCount = 0;
  let lastNotifyAt = -Infinity;
  let storyletDue = false;
  let lastStoryletCheckAt = 0;
  let lastAmbientAt = -Infinity;
  let activeStoryletExpiresAt: number | null = null;
  // Resonance bookkeeping (not authoritative state): previous behavior
  // sample for edge detectors, and per-vector continuous-streak seconds.
  let prevBehaviorSample: BehaviorSample | null = null;
  const resonanceStreaks = new Map<string, number>();
  // Arrival/emission bookkeeping (not authoritative state): the sim time
  // of the last arriving party (refractory), and the last whispered
  // emission band plus when it was whispered (hysteresis + cooldown).
  let lastArrivalAt = -Infinity;
  let lastEmissionBand = emissionBand(state.manaEmission);
  let lastEmissionWhisperAt = -Infinity;
  const listeners = new Set<(state: GameState) => void>();

  const nextId = (prefix: string) => `${prefix}_${++idCounter}`;
  const notify = () => {
    lastNotifyAt = state.time;
    // Keep the diegetic emission display fresh after every action too
    // (it is also recomputed every tick substep).
    state.manaEmission = computeManaEmission(state);
    for (const listener of listeners) listener(clone(state));
  };
  const fail = (message: string): ActionResult => ({ ok: false, message });
  const ok = (message: string): ActionResult => ({ ok: true, message });

  function pushEvent(type: string, message: string, roomId?: string): void {
    state.recentEvents.push({ time: state.time, type, message, roomId });
    if (state.recentEvents.length > 50) {
      state.recentEvents.splice(0, state.recentEvents.length - 50);
    }
  }

  /** Re-derive resonance fields, gating the suggested combo on discovery. */
  function refreshDerived(): void {
    refreshResonanceDerived(state.resonance, state.discoveredElements);
  }

  /** Memory/storylet tags can teach elements (puns, holy light, ...). */
  function checkTagDiscoveries(): void {
    discoverElements(
      state,
      discoveriesForMemoryTags(state.memoryTags),
      'a story the dungeon now remembers',
    );
  }

  /** A firing storylet's category can teach elements (chaos -> pun). */
  function checkStoryletDiscovery(storylet: Storylet): void {
    discoverElements(
      state,
      STORYLET_CATEGORY_DISCOVERIES[storylet.category],
      'the story unfolding in the dark',
    );
  }

  /**
   * Recompute mana emission and whisper when it crosses a band.
   * Hysteresis (a band is only lost well below its threshold) plus a
   * cooldown keep this from spamming while emission hovers on an edge;
   * a crossing during the cooldown is whispered once it elapses, if the
   * emission is still across the band.
   */
  function updateEmission(): void {
    state.manaEmission = computeManaEmission(state);
    const thresholds = EMISSION_CONFIG.bandThresholds;
    let desired = emissionBand(state.manaEmission);
    if (desired < lastEmissionBand) {
      const floor = thresholds[lastEmissionBand - 1] * EMISSION_CONFIG.bandHysteresisFactor;
      if (state.manaEmission >= floor) desired = lastEmissionBand;
    }
    if (desired === lastEmissionBand) return;
    if (state.time - lastEmissionWhisperAt < EMISSION_CONFIG.whisperCooldownSeconds) return;
    const rising = desired > lastEmissionBand;
    lastEmissionBand = desired;
    lastEmissionWhisperAt = state.time;
    const message = emissionBandWhisper(desired, rising);
    pushEvent('emission', message, ENTRANCE_ROOM_ID);
    log(state, message, 'system');
  }


  /* ------------------- behavioral resonance ------------------- */

  const resValue = (vectorId: string) => resonanceValue(state.resonance, vectorId);
  const resAtLeast = (vectorId: string, min: number) => resValue(vectorId) >= min;
  const fungalResonance = () => Math.max(resValue('fungal_room'), resValue('mushrooms'));
  /** Current delving bias; same object feeds hints and discoveries. */
  const currentDelvingBias = () => delvingBiasFor(state.resonance);

  /**
   * Accrue resonance points to one vector; handles band-up whispers,
   * memory tags, affinity trickle, verb unlocks and combo surfacing.
   * Returns true when something toast-worthy happened.
   */
  function accrueResonance(
    vectorId: string,
    rawPoints: number,
    opts: { passive: boolean; engagement: number },
  ): boolean {
    const defn = RESONANCE_BY_ID[vectorId];
    if (!defn || rawPoints <= 0) return false;
    const verbsBefore = new Set(state.resonance.unlockedVerbs);
    const comboBefore = state.resonance.suggestedCombo;
    const result = applyResonanceGain(state.resonance, vectorId, rawPoints, {
      passive: opts.passive,
      engagement: opts.engagement,
      streakSeconds: resonanceStreaks.get(vectorId) ?? 0,
    });
    if (result.gained <= 0) return false;
    let notable = false;
    if (result.bandUp) {
      notable = true;
      addMemoryTag(state, `resonance_${vectorId}_${result.newBand}`);
      if (result.newBand === 'obsessed') {
        addMemoryTag(state, `resonance_mutation_${vectorId}`);
      }
      const whisper = defn.whispers[result.newBand]
        ?? `The dungeon notices: ${defn.label.toLowerCase()}…`;
      pushEvent('resonance_band', whisper);
      log(state, whisper, 'system');
      const trickle = RESONANCE_CONFIG.affinityTrickle[result.newBand] ?? 0;
      if (defn.affinities[0]) gainAffinity(state, defn.affinities[0], trickle);
      if (defn.affinities[1]) gainAffinity(state, defn.affinities[1], 1);
      // Attuned (or deeper) resonance teaches what the habit is made of.
      if (result.newBand !== 'noticed') {
        discoverElements(
          state,
          RESONANCE_DISCOVERIES[vectorId],
          `${defn.label.toLowerCase()} resonance`,
        );
      }
    }
    refreshDerived();
    for (const verbId of state.resonance.unlockedVerbs) {
      if (!verbsBefore.has(verbId)) {
        notable = true;
        if (!state.unlockedVerbs.includes(verbId)) state.unlockedVerbs.push(verbId);
        const label = RESONANCE_VERBS[verbId]?.label ?? verbId;
        const message = `Resonance verb unlocked: ${label}. ${RESONANCE_VERBS[verbId]?.description ?? ''}`;
        pushEvent('resonance_verb', message);
        log(state, message, 'system');
        addMemoryTag(state, `resonance_verb_${verbId}`);
      }
    }
    if (!comboBefore && state.resonance.suggestedCombo) {
      notable = true;
      const message = 'The dungeon dreams of Bouncing Spore-Boulders: try combining an explosive spore, iron, and a slime core.';
      pushEvent('resonance_combo', message);
      log(state, message, 'system');
    }
    return notable;
  }

  /** Engine-internal accrual (dialogue outcomes, absorbing, digging...). */
  function accrueResonanceAction(vectorId: string, points: number): void {
    accrueResonance(vectorId, points, { passive: false, engagement: 1 });
  }

  function addToInventory(itemId: string, count = 1): void {
    const existing = state.inventory.find((i) => i.id === itemId);
    if (existing) {
      existing.count += count;
      return;
    }
    const def = ITEM_CATALOG.find((i) => i.id === itemId);
    if (def) state.inventory.push({ ...def, tags: [...def.tags], count });
  }

  const roomById = (id: string) => state.rooms.find((r) => r.id === id);
  const readyRooms = () => state.rooms.filter((r) => r.status === 'ready');
  const aliveIntruders = () => state.intruders.filter((i) => i.alive);
  const aliveMonsters = () => state.monsters.filter((m) => m.alive);

  function adjacentReadyRooms(room: Room): Room[] {
    return readyRooms().filter(
      (r) => Math.abs(r.x - room.x) + Math.abs(r.z - room.z) === 1,
    );
  }

  /** BFS over ready rooms; returns room ids to walk through, destination last. */
  function bfsPath(fromId: string, toId: string): string[] {
    if (fromId === toId) return [];
    const prev = new Map<string, string | null>([[fromId, null]]);
    const queue = [fromId];
    while (queue.length > 0) {
      const currentId = queue.shift()!;
      const current = roomById(currentId);
      if (!current) continue;
      for (const next of adjacentReadyRooms(current)) {
        if (prev.has(next.id)) continue;
        prev.set(next.id, currentId);
        if (next.id === toId) {
          const path: string[] = [];
          let cursor: string | null = toId;
          while (cursor && cursor !== fromId) {
            path.unshift(cursor);
            cursor = prev.get(cursor) ?? null;
          }
          return path;
        }
        queue.push(next.id);
      }
    }
    return [];
  }

  function roomAtPos(pos: { x: number; z: number }): Room | undefined {
    return readyRooms().find(
      (r) => Math.abs(pos.x - r.x) < 0.5 && Math.abs(pos.z - r.z) < 0.5,
    );
  }

  /** Small deterministic per-entity offset so creatures don't stack exactly. */
  function offsetFor(id: string): { x: number; z: number } {
    let h = 2166136261;
    for (let i = 0; i < id.length; i++) {
      h ^= id.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    const a = ((h >>> 0) % 5) - 2;
    const b = (((h >>> 8) % 5) - 2);
    return { x: a * 0.09, z: b * 0.09 };
  }

  function headingToward(
    from: { x: number; z: number },
    to: { x: number; z: number },
  ): number {
    // Yaw convention: 0 faces -z; rotation.y = heading for -z-forward models.
    return Math.atan2(-(to.x - from.x), -(to.z - from.z));
  }

  /** Move an entity toward a target; returns true when it arrives. */
  function moveToward(
    entity: { pos: { x: number; z: number }; heading: number },
    target: { x: number; z: number },
    step: number,
  ): boolean {
    const dx = target.x - entity.pos.x;
    const dz = target.z - entity.pos.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 1e-9) return true;
    entity.heading = headingToward(entity.pos, target);
    if (dist <= step) {
      entity.pos = { x: target.x, z: target.z };
      return true;
    }
    entity.pos = {
      x: entity.pos.x + (dx / dist) * step,
      z: entity.pos.z + (dz / dist) * step,
    };
    return false;
  }

  /* ------------------------- life and death ------------------------- */

  function killIntruder(intruder: Intruder, cause: string): void {
    intruder.alive = false;
    intruder.hp = 0;
    intruder.emotionalState = 'dead';
    intruder.path = [];
    state.stats.kills += 1;
    state.mana += 8;
    state.dp += 5;
    state.infamy += 4;
    state.threat = clamp(state.threat + 3, 0, 100);
    addToInventory('corpse');
    // Noticed resonance biases what the dead drop toward your obsessions.
    const lootPool = [
      'gold_coins', 'loot_sack', 'scrap_iron', 'bone', 'torch', 'potion_vial',
      ...lootBiasItems(state.resonance),
    ];
    addToInventory(lootPool[Math.floor(rng() * lootPool.length)]);
    gainAffinity(state, 'Blood_Slaughter', 4);
    addMemoryTag(state, 'blood_in_the_halls');
    discoverElements(state, KILL_INTRUDER_DISCOVERIES, 'what the dead leave behind');
    log(state, `${intruder.name} died (${cause}). The dungeon absorbs what remains: +8 mana, +5 DP.`, 'combat');
    pushEvent('kill', `${intruder.name} died (${cause}).`, intruder.roomId);
    storyletDue = true;
  }

  function repelIntruder(intruder: Intruder, reason: string, spared: boolean): void {
    intruder.alive = false;
    intruder.path = [];
    state.stats.intrudersRepelled += 1;
    if (spared) state.stats.spared += 1;
    state.infamy += 2;
    state.threat = clamp(state.threat + 3, 0, 100);
    if (rng() < 0.6) addMemoryTag(state, 'survivor_told_tales');
    log(state, `${intruder.name} ${reason}. Tales will spread above.`, 'event');
    pushEvent('intruder_left', `${intruder.name} ${reason}.`, intruder.roomId);
    storyletDue = true;
  }

  function killMonster(monster: Monster, cause: string): void {
    monster.alive = false;
    monster.hp = 0;
    discoverElements(
      state,
      MONSTER_DISCOVERIES[monster.species],
      `the remains of ${monster.name}`,
    );
    if (monster.faction === 'rival') {
      log(state, `${monster.name} (${cause}) crumbles — the rival core loses a servant.`, 'combat');
      pushEvent('rival_slain', `${monster.name} is destroyed.`, monster.roomId);
    } else {
      log(state, `${monster.name} has fallen (${cause}). The dungeon mourns, briefly.`, 'combat');
      pushEvent('monster_slain', `${monster.name} has fallen.`, monster.roomId);
      addMemoryTag(state, 'monster_mourned');
    }
  }

  function damageIntruder(
    intruder: Intruder,
    dmg: number,
    cause: string,
    attacker?: Monster,
  ): void {
    if (!intruder.alive) return;
    intruder.hp -= dmg;
    intruder.fear = clamp(intruder.fear + 6, 0, 100);
    if (intruder.hp <= 0) {
      if (attacker && attacker.faction === 'dungeon') {
        attacker.deeds += 1;
        killIntruder(intruder, cause);
        if (attacker.deeds >= 3 && attacker.stage === 1 && attacker.alive) {
          promoteMonster(attacker);
        }
      } else {
        killIntruder(intruder, cause);
      }
    }
  }

  function damageMonster(monster: Monster, dmg: number, cause: string): void {
    if (!monster.alive) return;
    monster.hp -= dmg;
    if (monster.hp <= 0) killMonster(monster, cause);
  }

  /** Evolve a monster into a boss. Caller checks eligibility. */
  function promoteMonster(monster: Monster): void {
    monster.stage = 2;
    monster.boss = true;
    monster.maxHp += 20;
    monster.hp = Math.min(monster.maxHp, monster.hp + 20);
    monster.loyalty = clamp(monster.loyalty + 10, 0, 100);
    if (!monster.name.startsWith('Great ')) monster.name = `Great ${monster.name}`;
    state.stats.bossPromotions += 1;
    gainAffinity(state, 'Dungeon_Ecology', 5);
    addMemoryTag(state, 'boss_risen');
    log(state, `${monster.name} evolves into a boss! The den erupts in tiny cheers.`, 'event');
    pushEvent('boss_promoted', `${monster.name} evolves into a boss!`, monster.roomId);
    storyletDue = true;
  }

  /* --------------------------- storylets ---------------------------- */

  function activateStorylet(storylet: Storylet): void {
    currentStorylet = storylet;
    state.activeStoryletId = storylet.storylet_id;
    firedAt.set(storylet.storylet_id, state.turn);
    const present = state.intruders.find((i) => i.alive);
    state.activeCharacterId = present?.characterId ?? state.activeCharacterId;
    activeStoryletExpiresAt = state.time + 60;
  }

  /** Ambient scene-setting feed entry (no deltas applied). */
  function ambientFeed(storylet: Storylet): void {
    const intruder = state.intruders.find((i) => i.alive) ?? null;
    const character =
      characters.find((c) => c.id === (intruder?.characterId ?? state.activeCharacterId)) ?? null;
    const packet = buildContextPacket(state, storylet, character, intruder, '');
    // Rendered synchronously via mock for the ambient beat, even in live
    // mode: the sim loop must not block on the network.
    const turn = mockNarrativeTurn(packet);
    state.narrativeFeed.push({
      turn: state.turn,
      time: state.time,
      storyletId: storylet.storylet_id,
      title: storylet.title,
      narration: turn.narration,
      dialogue: turn.npc_dialogue.map((d) => ({
        speakerName: d.speaker_name, text: d.text, emotionalState: d.emotional_state,
      })),
      matchedOutcome: 'AMBIENT',
    });
    if (state.narrativeFeed.length > 150) {
      state.narrativeFeed.splice(0, state.narrativeFeed.length - 150);
    }
  }

  /**
   * Fire an ambient storylet beat when one is due (arrival / discovery /
   * lock / kill) or every 15s, at most one beat per 8s of sim time. An
   * unanswered active storylet expires after 60s.
   */
  function storyletBeat(): void {
    if (currentStorylet && activeStoryletExpiresAt !== null && state.time >= activeStoryletExpiresAt) {
      currentStorylet = null;
      state.activeStoryletId = null;
      activeStoryletExpiresAt = null;
    }
    const due = storyletDue || state.time - lastStoryletCheckAt >= 15;
    if (!due || state.time - lastAmbientAt < 8) return;
    lastStoryletCheckAt = state.time;
    storyletDue = false;
    const storylet = pickStorylet(storylets, state, firedAt, rng);
    if (storylet) {
      activateStorylet(storylet);
      ambientFeed(storylet);
      checkStoryletDiscovery(storylet);
      lastAmbientAt = state.time;
    }
  }

  /* ------------------------ room edit-lock -------------------------- */

  function lockRoom(room: Room, intruder: Intruder): void {
    if (room.locked) return;
    room.locked = true;
    room.lockReason = `${intruder.name} has entered — this room can no longer be reshaped.`;
    log(state, `${room.name} is sealed by ${intruder.name}'s footsteps; it can no longer be edited.`, 'system');
    pushEvent('room_locked', `${room.name} can no longer be edited.`, room.id);
    storyletDue = true;
  }

  /**
   * Why a room refuses editing, or null if it is editable. Locked,
   * excavating, and entrance rooms reject every edit verb; dialogue,
   * affinity, and core powers are unaffected.
   */
  function editableError(room: Room | undefined, verb: string): string | null {
    if (!room) return `No such room to ${verb}.`;
    if (room.kind === 'entrance') {
      return `The entrance can never be reshaped, so you cannot ${verb} there.`;
    }
    if (room.status === 'excavating') {
      return `${room.name} is still being excavated (${Math.ceil(room.buildRemaining)}s left); you cannot ${verb} there yet.`;
    }
    if (room.locked) {
      return `${room.name} is locked: ${room.lockReason ?? 'an intruder has entered it.'} You cannot ${verb} there.`;
    }
    return null;
  }

  function buildGateError(option: BuildOption): string | null {
    if (state.lockedPaths.includes(option.affinity)) {
      return `The path of ${AFFINITY_LABELS[option.affinity]} is locked; ${option.name} is refused.`;
    }
    if (option.requiresBlueprint && !state.blueprints.includes(option.requiresBlueprint)) {
      return `${option.name} needs the ${option.requiresBlueprint.replace(/_/g, ' ')} blueprint. Absorb something that teaches it.`;
    }
    if (option.requiresAffinity && state.affinities[option.requiresAffinity] < AFFINITY_THRESHOLD) {
      return `${option.name} needs ${AFFINITY_LABELS[option.requiresAffinity]} awakened (${AFFINITY_THRESHOLD}).`;
    }
    return null;
  }

  function validatePlacement(
    optionId: string,
    x: number,
    z: number,
  ): { option?: BuildOption; error?: string; hint: DigHint } {
    const hint = hintForCell(state.seed, x, z, currentDelvingBias());
    if (state.gameOver) return { error: 'The game is over.', hint };
    const option = BUILD_OPTIONS.find((o) => o.id === optionId);
    if (!option) return { error: `Unknown build option: ${optionId}.`, hint };
    if (!Number.isInteger(x) || !Number.isInteger(z)) {
      return { error: 'Rooms are dug on whole grid cells.', hint };
    }
    if (Math.abs(x) > BUILD_BOUNDS || Math.abs(z) > BUILD_BOUNDS) {
      return { error: `Too far from the core: dig within ${BUILD_BOUNDS} cells.`, hint };
    }
    const gate = buildGateError(option);
    if (gate) return { option, error: gate, hint };
    const occupied = state.rooms.find((r) => r.x === x && r.z === z);
    if (occupied) {
      return {
        option,
        error: occupied.status === 'excavating'
          ? `That cell is already being excavated (${occupied.name}).`
          : `That cell already holds ${occupied.name}.`,
        hint,
      };
    }
    // Delving outward from any ready room is allowed — including locked
    // rooms and the entrance. The lock seals a room's own shape, not the
    // rock beyond its walls.
    const adjacent = readyRooms().some(
      (r) => Math.abs(r.x - x) + Math.abs(r.z - z) === 1,
    );
    if (!adjacent) {
      return { option, error: 'Dig next to an existing room — the dungeon grows from its own walls.', hint };
    }
    if (state.mana < option.manaCost || state.dp < option.dpCost) {
      return {
        option,
        error: `Not enough resources: ${option.name} costs ${option.manaCost} mana / ${option.dpCost} DP.`,
        hint,
      };
    }
    return { option, hint };
  }

  /* --------------------------- delving ------------------------------ */

  function unlockBlueprint(blueprint: string): boolean {
    if (state.blueprints.includes(blueprint)) return false;
    state.blueprints.push(blueprint);
    addMemoryTag(state, `blueprint_${blueprint}`);
    return true;
  }

  /** Deterministic pick among not-yet-owned blueprints; null if all owned. */
  function unownedBlueprint(room: Room): string | null {
    const pool = ALL_BLUEPRINTS.filter((b) => !state.blueprints.includes(b));
    if (pool.length === 0) return null;
    const index = Math.abs(state.seed + room.x * 31 + room.z * 17) % pool.length;
    return pool[index];
  }

  function spawnRivalMonsters(room: Room): void {
    const rivals: Array<{ species: MonsterSpecies; name: string }> = [
      { species: 'skeleton', name: 'Rival Thrall' },
      { species: 'wraith', name: 'Rival Revenant' },
    ];
    for (const rival of rivals) {
      const id = nextId('monster');
      const offset = offsetFor(id);
      state.monsters.push({
        id,
        species: rival.species,
        name: rival.name,
        stage: 1,
        boss: false,
        hp: MONSTER_HP[rival.species],
        maxHp: MONSTER_HP[rival.species],
        loyalty: 0,
        fear: 0,
        quirk: 'serves the rival core below',
        deeds: 0,
        roomId: room.id,
        alive: true,
        faction: 'rival',
        homeRoomId: room.id,
        pos: { x: room.x + offset.x, z: room.z + offset.z },
        heading: 0,
        attackCooldown: 0.5,
      });
    }
  }

  /** Apply a completed excavation's discovery; returns a summary line. */
  function applyDiscovery(room: Room): string {
    const discovery = discoveryForCell(state.seed, room.x, room.z, currentDelvingBias());
    room.discovery = discovery;
    const depth = cellDepth(room.x, room.z);
    state.stats.discoveries += 1;
    let summary = '';
    switch (discovery) {
      case 'minerals': {
        // Attuned rock-handling finds richer veins; obsessed, richer still.
        const yieldMult = resAtLeast('loose_rocks', 90) ? 2 : resAtLeast('loose_rocks', 30) ? 1.5 : 1;
        const mana = Math.round((12 + depth * 3) * yieldMult);
        const dp = Math.round((4 + depth) * yieldMult);
        state.mana += mana;
        state.dp += dp;
        addToInventory(depth >= 6 ? 'gem' : 'mana_crystal');
        gainAffinity(state, 'Arcane_Engineering', 3);
        gainAffinity(state, 'Trap_Architecture', 2);
        addMemoryTag(state, 'mineral_vein_found');
        if (!room.tags.includes('mineral')) room.tags.push('mineral');
        summary = `a mineral vein glitters in the walls: +${mana} mana, +${dp} DP, and a ${depth >= 6 ? 'cut gem' : 'mana crystal'}.`;
        break;
      }
      case 'ancient_ruins': {
        const blueprint = unownedBlueprint(room);
        addToInventory('ancient_tome');
        gainAffinity(state, 'Arcane_Engineering', 5);
        addMemoryTag(state, 'ancient_ruins_found');
        if (!room.tags.includes('ruins')) room.tags.push('ruins');
        if (blueprint && unlockBlueprint(blueprint)) {
          summary = `ancient ruins predate the dungeon; their carvings teach the ${blueprint.replace(/_/g, ' ')} blueprint, and an ancient tome rests in the dust.`;
        } else {
          state.dp += 15;
          summary = 'ancient ruins predate the dungeon; nothing new to learn, but the dust is rich: +15 DP and an ancient tome.';
        }
        break;
      }
      case 'rival_dungeon': {
        room.contested = true;
        if (!room.tags.includes('contested')) room.tags.push('contested');
        spawnRivalMonsters(room);
        discoverElements(state, MONSTER_DISCOVERIES.skeleton, 'meeting the rival thrall');
        discoverElements(state, MONSTER_DISCOVERIES.wraith, 'meeting the rival revenant');
        state.threat = clamp(state.threat + 8, 0, 100);
        addMemoryTag(state, 'rival_dungeon_found');
        summary = 'the wall breaks into a rival dungeon! Its servants pour in to claim the room — destroy them to take it.';
        break;
      }
      case 'fungal_grotto': {
        addToInventory('spore_cluster');
        if (fungalResonance() >= 30) {
          // Attuned fungal resonance: the grotto fruits generously.
          addToInventory('mushrooms', 2);
          state.mana += 8;
        }
        gainAffinity(state, 'Alchemy_Spores', 5);
        addMemoryTag(state, 'fungal_grotto_found');
        if (!room.tags.includes('fungal')) room.tags.push('fungal');
        summary = 'a fungal grotto breathes in the dark; it will feed the dungeon mana, and a spore cluster is yours.';
        break;
      }
      case 'treasure_cache': {
        const dp = 10 + depth;
        addToInventory('gold_coins');
        addToInventory('loot_sack');
        state.dp += dp;
        gainAffinity(state, 'Psychological_Deception', 4);
        addMemoryTag(state, 'treasure_cache_found');
        if (!room.tags.includes('treasure')) room.tags.push('treasure');
        summary = `a forgotten treasure cache: gold coins, a loot sack, and +${dp} DP.`;
        break;
      }
      case 'hazard': {
        if (!room.tags.includes('hazard')) room.tags.push('hazard');
        room.effectCooldownUntil = state.time + 10;
        gainAffinity(state, 'Chaos_Synthesis', 2);
        addMemoryTag(state, 'hazard_vent_found');
        for (const intruder of aliveIntruders()) {
          intruder.fear = clamp(intruder.fear + 5, 0, 100);
        }
        summary = 'a hazard vent cracks open, sighing scalding air; it will erupt every 10 seconds, hurting everything in the room.';
        break;
      }
      case 'buried_relic': {
        addToInventory('relic');
        gainAffinity(state, 'Chaos_Synthesis', 5);
        addMemoryTag(state, 'buried_relic_found');
        if (!room.tags.includes('relic')) room.tags.push('relic');
        const blueprint = rng() < 0.5 ? unownedBlueprint(room) : null;
        if (blueprint && unlockBlueprint(blueprint)) {
          summary = `a buried relic hums with old power; it teaches the ${blueprint.replace(/_/g, ' ')} blueprint.`;
        } else {
          summary = 'a buried relic hums with old power, waiting to be absorbed.';
        }
        break;
      }
      case 'empty': {
        // Scrap and kindling both: absorbing them teaches iron and
        // torch_flame, so even plain rock bootstraps a combinable pair
        // (water + torch_flame share the elemental tag).
        addToInventory('scrap_iron');
        addToInventory('sticks');
        state.dp += 2;
        summary = 'plain, honest rock — scrap iron, kindling sticks, seep-water in the cracks, and +2 DP for the trouble.';
        break;
      }
    }
    // What the rock hid also teaches what it is made of: every outcome
    // discovers a combinable pair of elements.
    discoverElements(
      state,
      DELVING_DISCOVERIES[discovery],
      `delving into ${DISCOVERY_LABELS[discovery].toLowerCase()}`,
    );
    const message = `${room.name} excavated: ${DISCOVERY_LABELS[discovery]} — ${summary}`;
    log(state, message, 'build');
    pushEvent('discovery', message, room.id);
    storyletDue = true;
    return message;
  }

  /** Claim contested rooms once every rival servant is destroyed. */
  function claimContestedRooms(): void {
    const contested = state.rooms.filter((r) => r.contested);
    if (contested.length === 0) return;
    if (state.monsters.some((m) => m.alive && m.faction === 'rival')) return;
    for (const room of contested) {
      room.contested = false;
      room.tags = room.tags.filter((t) => t !== 'contested');
      state.mana += 15;
      state.dp += 10;
      addMemoryTag(state, 'rival_room_claimed');
      const message = `${room.name} is claimed from the rival dungeon: +15 mana, +10 DP.`;
      log(state, message, 'event');
      pushEvent('rival_claimed', message, room.id);
      storyletDue = true;
    }
  }

  /* --------------------------- arrivals ----------------------------- */

  function intruderGoal(intruder: Intruder): Intruder['goal'] {
    if (intruder.goal === 'flee') return 'flee';
    if (intruder.hp <= intruder.maxHp * 0.3 || intruder.fear >= 85) return 'flee';
    if (intruder.goal === 'explore') return 'explore';
    const vault = readyRooms().find((r) => r.kind === 'treasure_vault');
    if (vault && intruder.greed >= 55) return 'loot';
    return 'core';
  }

  function goalRoomId(intruder: Intruder): string {
    if (intruder.goal === 'flee') return ENTRANCE_ROOM_ID;
    if (intruder.goal === 'loot') {
      return readyRooms().find((r) => r.kind === 'treasure_vault')?.id ?? CORE_ROOM_ID;
    }
    return CORE_ROOM_ID;
  }

  /**
   * Spawn one arriving party at the entrance. Called only when the
   * emission-driven Bernoulli roll in substep() succeeds; composition,
   * tolls, and fear modifiers are unchanged from the countdown era.
   * Returns true when at least one intruder arrived.
   */
  function spawnParty(): boolean {
    // Gatekeeper (locked): nobody arrives until the gate reopens.
    // (arrivalLambda is already 0 then; this is defense in depth.)
    const gate = state.resonance.gatekeeper;
    if (gate.mode === 'locked' && state.time < gate.until) return false;
    const cap = 2 + Math.floor(state.threat / 30);
    const alive = aliveIntruders().length;
    if (alive >= cap || characters.length === 0) return false;
    const partySize = Math.min(
      1 + (state.threat >= 50 ? 1 : 0) + (state.threat >= 85 ? 1 : 0),
      cap - alive,
    );
    const entrance = roomById(ENTRANCE_ROOM_ID)!;
    let spawned = 0;
    for (let i = 0; i < partySize; i++) {
      const presentIds = new Set(aliveIntruders().map((x) => x.characterId));
      const candidates = characters.filter((c) => !presentIds.has(c.id));
      const character = pickCharacter(candidates, state, rng);
      if (!character) break;
      const hp = 24 + Math.floor(state.time / 30) + Math.floor(state.threat / 8);
      const intruder: Intruder = {
        id: nextId('intruder'),
        characterId: character.id,
        name: character.name,
        role: character.role,
        hp, maxHp: hp,
        roomId: ENTRANCE_ROOM_ID,
        fear: clamp(character.fear, 0, 100),
        greed: clamp(character.greed, 0, 100),
        suspicion: clamp(character.suspicion, 0, 100),
        trust: clamp(character.trust, 0, 100),
        loyalty: clamp(character.loyalty, 0, 100),
        alive: true,
        emotionalState: 'wary',
        // Just outside the entrance, in the daylight; they walk in.
        pos: {
          x: entrance.x + (i - (partySize - 1) / 2) * 0.25,
          z: entrance.z - 0.8,
        },
        heading: Math.PI, // facing +z, into the dungeon
        goal: 'core',
        attackCooldown: 0,
        path: [],
      };
      if (resAtLeast('threshold_entrance', 30)) intruder.fear = clamp(intruder.fear + 5, 0, 100);
      if (resAtLeast('jumping_repeatedly', 90)) intruder.fear = clamp(intruder.fear + 8, 0, 100);
      intruder.goal = intruderGoal(intruder);
      intruder.path = bfsPath(ENTRANCE_ROOM_ID, goalRoomId(intruder));
      state.intruders.push(intruder);
      spawned += 1;
      log(state, `${character.name} the ${character.role} appears at the dungeon entrance.`, 'event');
      // Meeting an intruder teaches what they carry: a paladin's holy
      // water, a bard's pun essence, a thief's shadow silk, ...
      const role = character.role.toLowerCase();
      for (const entry of INTRUDER_ROLE_DISCOVERIES) {
        if (role.includes(entry.match)) {
          discoverElements(state, entry.elements, `meeting ${character.name} the ${character.role}`);
        }
      }
    }
    if (spawned === 0) return false;
    // Gatekeeper tolls and entrance-obsession income; attuned entrance
    // sometimes shakes arrivals down on its own.
    let tollDp = 0;
    if (gate.mode === 'tolled' && state.time < gate.until) tollDp += 6 * spawned;
    if (resAtLeast('threshold_entrance', 90)) tollDp += 8;
    if (resAtLeast('threshold_entrance', 30) && rng() < 0.5) tollDp += 5;
    if (tollDp > 0) {
      state.dp += tollDp;
      log(state, `The threshold collects its due: +${tollDp} DP in tolls.`, 'event');
      pushEvent('resonance_verb', `The gatekeeper collects +${tollDp} DP in tolls.`, ENTRANCE_ROOM_ID);
    }
    pushEvent(
      'arrival',
      spawned === 1 ? 'An intruder arrives at the entrance.' : `A party of ${spawned} arrives at the entrance.`,
      ENTRANCE_ROOM_ID,
    );
    storyletDue = true;
    return true;
  }

  /** Concurrent intruder cap, by threat. */
  function partyCap(): number {
    return 2 + Math.floor(state.threat / 30);
  }

  /**
   * Probabilistic arrivals: a seeded Bernoulli roll per substep with
   * p = 1 - exp(-lambda * dt), lambda from mana emission. No roll while
   * the gate is locked (lambda 0), during the post-arrival refractory
   * period, or while the concurrent party cap is full — so parties can
   * never flood in, however brightly the dungeon glows.
   */
  function arrivalRoll(dt: number): void {
    if (state.time - lastArrivalAt < EMISSION_CONFIG.refractorySeconds) return;
    if (aliveIntruders().length >= partyCap()) return;
    const lambda = arrivalLambda(state);
    if (lambda <= 0) return;
    const p = 1 - Math.exp(-lambda * dt);
    if (rng() >= p) return;
    if (spawnParty()) {
      lastArrivalAt = state.time;
    } else {
      // Nobody could be picked (e.g. every character already present):
      // wait a few seconds before rolling again instead of rerolling
      // every substep.
      lastArrivalAt = state.time - EMISSION_CONFIG.refractorySeconds + 5;
    }
  }

  /* ------------------------- intruder AI ---------------------------- */

  function enterRoom(intruder: Intruder, room: Room): void {
    intruder.roomId = room.id;
    if (intruder.path[0] === room.id) intruder.path.shift();
    log(state, `${intruder.name} enters ${room.name}.`, 'event');
    // First footsteps seal the room against editing forever.
    lockRoom(room, intruder);
    if (
      (room.traps > 0 || room.kind === 'trap_room')
      && state.time >= room.trapCooldownUntil
    ) {
      // Attuned ceiling/jumping: falling rocks and thump-timed traps.
      room.trapCooldownUntil = state.time + (resAtLeast('jumping_repeatedly', 30) ? 6 : 8);
      const resonanceTrapBonus =
        (resAtLeast('looking_up_ceiling', 30) ? 4 : 0)
        + (resAtLeast('looking_up_ceiling', 90) ? 4 : 0)
        + (resAtLeast('jumping_repeatedly', 30) ? 3 : 0);
      const dmg = 6 + 3 * room.traps + resonanceTrapBonus + Math.floor(rng() * 5);
      intruder.fear = clamp(intruder.fear + 12, 0, 100);
      gainAffinity(state, 'Trap_Architecture', 1);
      log(state, `Traps in ${room.name} bite ${intruder.name} for ${dmg}.`, 'combat');
      pushEvent('trap_triggered', `Traps bite ${intruder.name} for ${dmg}.`, room.id);
      damageIntruder(intruder, dmg, 'traps');
    }
  }

  function intruderStep(intruder: Intruder, dt: number): void {
    if (!intruder.alive) return;
    intruder.attackCooldown = Math.max(0, intruder.attackCooldown - dt);

    const newGoal = intruderGoal(intruder);
    if (newGoal !== intruder.goal) {
      intruder.goal = newGoal;
      intruder.path = [];
      if (newGoal === 'flee') {
        intruder.emotionalState = 'terrified';
        log(state, `${intruder.name} breaks and flees for the entrance!`, 'event');
        pushEvent('fleeing', `${intruder.name} flees for the entrance.`, intruder.roomId);
      }
    }

    const currentRoom = roomById(intruder.roomId);
    if (!currentRoom) return;

    // Reached the vault: pocket the bait and run.
    if (
      intruder.goal === 'loot'
      && currentRoom.kind === 'treasure_vault'
      && Math.hypot(intruder.pos.x - currentRoom.x, intruder.pos.z - currentRoom.z) < 0.25
    ) {
      intruder.goal = 'flee';
      intruder.path = [];
      intruder.emotionalState = 'greedy';
      state.infamy += 1;
      addMemoryTag(state, 'vault_looted');
      log(state, `${intruder.name} stuffs their pockets in ${currentRoom.name} and runs!`, 'event');
      pushEvent('loot_stolen', `${intruder.name} loots ${currentRoom.name} and flees.`, currentRoom.id);
    }

    // Reached the entrance while fleeing: gone.
    const entrance = roomById(ENTRANCE_ROOM_ID)!;
    if (
      intruder.goal === 'flee'
      && intruder.roomId === ENTRANCE_ROOM_ID
      && Math.hypot(intruder.pos.x - entrance.x, intruder.pos.z - entrance.z) < 0.15
    ) {
      const gate = state.resonance.gatekeeper;
      if (gate.mode === 'locked' && state.time < gate.until) {
        // The gatekeeper holds: they claw at a gate that will not open.
        intruder.emotionalState = 'terrified';
        return;
      }
      if (gate.mode === 'tolled' && state.time < gate.until) {
        state.dp += 4;
        log(state, `${intruder.name} pays the gatekeeper's toll to leave: +4 DP.`, 'event');
      }
      repelIntruder(intruder, 'flees screaming into the daylight', false);
      return;
    }

    // Fight the nearest hostile monster sharing the room (either faction).
    const hostiles = aliveMonsters().filter((m) => m.roomId === intruder.roomId);
    if (hostiles.length > 0 && intruder.goal !== 'flee') {
      hostiles.sort(
        (a, b) =>
          Math.hypot(a.pos.x - intruder.pos.x, a.pos.z - intruder.pos.z)
          - Math.hypot(b.pos.x - intruder.pos.x, b.pos.z - intruder.pos.z),
      );
      const target = hostiles[0];
      intruder.heading = headingToward(intruder.pos, target.pos);
      if (intruder.attackCooldown <= 0) {
        intruder.attackCooldown = 1.6;
        const dmg = 2 + Math.floor(rng() * 5);
        log(state, `${intruder.name} hits ${target.name} for ${dmg}.`, 'combat');
        damageMonster(target, dmg, `slain by ${intruder.name}`);
      }
      return; // stand and fight
    }

    // In the core chamber with no defenders: strike the core.
    if (intruder.roomId === CORE_ROOM_ID && intruder.goal === 'core') {
      const core = roomById(CORE_ROOM_ID)!;
      const offset = offsetFor(intruder.id);
      moveToward(intruder, { x: core.x + offset.x, z: core.z + offset.z }, 0.45 * dt);
      if (intruder.attackCooldown <= 0) {
        intruder.attackCooldown = 2;
        const dmg = 2 + Math.floor(rng() * 3);
        state.coreHp -= dmg;
        state.threat = clamp(state.threat + 1, 0, 100);
        intruder.fear = clamp(intruder.fear + 2, 0, 100);
        log(state, `${intruder.name} strikes the core for ${dmg}! Core HP ${Math.max(0, Math.round(state.coreHp))}.`, 'combat');
        pushEvent('core_attack', `${intruder.name} strikes the core for ${dmg}!`, CORE_ROOM_ID);
      }
      return;
    }

    // Path toward the goal; recompute when it no longer leads there.
    const destination = goalRoomId(intruder);
    const pathStale =
      intruder.path.length === 0
      || intruder.path[intruder.path.length - 1] !== destination
      || !adjacentReadyRooms(currentRoom).some((r) => r.id === intruder.path[0]);
    if (pathStale && intruder.roomId !== destination && intruder.goal !== 'explore') {
      intruder.path = bfsPath(intruder.roomId, destination);
      if (intruder.path.length === 0 && intruder.goal !== 'flee') {
        // Goal unreachable (should not happen in a connected dungeon):
        // fall back to exploring a random adjacent room.
        const neighbours = adjacentReadyRooms(currentRoom);
        if (neighbours.length > 0) {
          intruder.goal = 'explore';
          intruder.path = [neighbours[Math.floor(rng() * neighbours.length)].id];
        }
      }
    }
    if (
      intruder.goal === 'explore'
      && intruder.path.length > 0
      && !adjacentReadyRooms(currentRoom).some((r) => r.id === intruder.path[0])
    ) {
      intruder.path = [];
    }
    if (intruder.goal === 'explore' && intruder.path.length === 0) {
      // Arrived while exploring; re-evaluate from here.
      intruder.goal = intruderGoal({ ...intruder, goal: 'core' });
      intruder.path = bfsPath(intruder.roomId, goalRoomId(intruder));
    }

    let target: { x: number; z: number };
    if (intruder.path.length > 0) {
      const next = roomById(intruder.path[0])!;
      const offset = offsetFor(intruder.id);
      target = { x: next.x + offset.x, z: next.z + offset.z };
    } else {
      // At the goal room: settle at its center (entrance exit, vault, core).
      const offset = offsetFor(intruder.id);
      target = intruder.goal === 'flee'
        ? { x: entrance.x, z: entrance.z }
        : { x: currentRoom.x + offset.x, z: currentRoom.z + offset.z };
    }
    const speed = currentRoom.kind === 'locked_gate' ? 0.225 : 0.45;
    moveToward(intruder, target, speed * dt);

    const entered = roomAtPos(intruder.pos);
    if (entered && entered.id !== intruder.roomId) {
      enterRoom(intruder, entered);
    }
  }

  /* ------------------------- monster AI ----------------------------- */

  function monsterAttack(monster: Monster, target: Intruder | Monster): void {
    monster.attackCooldown = 1.4;
    const dmg = 3 + monster.stage * 3 + Math.floor(rng() * 4);
    monster.heading = headingToward(monster.pos, target.pos);
    if ('characterId' in target) {
      log(state, `${monster.name} hits ${target.name} for ${dmg}.`, 'combat');
      if (rng() < 0.25) monster.deeds += 1;
      damageIntruder(target, dmg, `slain by ${monster.name}`, monster);
      if (monster.alive && monster.stage === 1 && monster.deeds >= 3) {
        promoteMonster(monster);
      }
    } else {
      log(state, `${monster.name} tears at ${target.name} for ${dmg}.`, 'combat');
      const wasAlive = target.alive;
      damageMonster(target, dmg, `destroyed by ${monster.name}`);
      if (wasAlive && !target.alive && monster.faction === 'dungeon') {
        monster.deeds += 1;
        if (monster.stage === 1 && monster.deeds >= 3) promoteMonster(monster);
      }
    }
  }

  /** Walk a monster toward a room (BFS next step), updating roomId on entry. */
  function monsterMoveTowardRoom(monster: Monster, roomId: string, dt: number): void {
    if (monster.roomId === roomId) {
      const room = roomById(roomId)!;
      const offset = offsetFor(monster.id);
      moveToward(monster, { x: room.x + offset.x, z: room.z + offset.z }, 0.5 * dt);
      return;
    }
    const path = bfsPath(monster.roomId, roomId);
    if (path.length === 0) return;
    const next = roomById(path[0])!;
    const offset = offsetFor(monster.id);
    moveToward(monster, { x: next.x + offset.x, z: next.z + offset.z }, 0.5 * dt);
    const entered = roomAtPos(monster.pos);
    if (entered && entered.id !== monster.roomId) {
      monster.roomId = entered.id;
    }
  }

  function monsterStep(monster: Monster, dt: number): void {
    if (!monster.alive) return;
    monster.attackCooldown = Math.max(0, monster.attackCooldown - dt);
    const currentRoom = roomById(monster.roomId);
    if (!currentRoom) return;

    if (monster.faction === 'rival') {
      const defenders = aliveMonsters().filter(
        (m) => m.faction === 'dungeon' && m.roomId === monster.roomId,
      );
      if (defenders.length > 0) {
        if (monster.attackCooldown <= 0) monsterAttack(monster, defenders[0]);
        moveToward(monster, defenders[0].pos, 0.5 * dt);
        return;
      }
      if (monster.roomId === CORE_ROOM_ID) {
        if (monster.attackCooldown <= 0) {
          monster.attackCooldown = 2;
          const dmg = 2 + Math.floor(rng() * 3);
          state.coreHp -= dmg;
          log(state, `${monster.name} claws at the core for ${dmg}! Core HP ${Math.max(0, Math.round(state.coreHp))}.`, 'combat');
          pushEvent('core_attack', `${monster.name} claws at the core for ${dmg}!`, CORE_ROOM_ID);
        }
        return;
      }
      monsterMoveTowardRoom(monster, CORE_ROOM_ID, dt);
      return;
    }

    // Dungeon monster: fight intruders and rivals in the room first.
    const intruderTargets = aliveIntruders().filter((i) => i.roomId === monster.roomId);
    const rivalTargets = aliveMonsters().filter(
      (m) => m.faction === 'rival' && m.roomId === monster.roomId,
    );
    const target: Intruder | Monster | undefined = intruderTargets[0] ?? rivalTargets[0];
    if (target) {
      if (monster.attackCooldown <= 0) monsterAttack(monster, target);
      if (target.alive) {
        const dist = Math.hypot(target.pos.x - monster.pos.x, target.pos.z - monster.pos.z);
        if (dist > 0.3) moveToward(monster, target.pos, 0.5 * dt);
        else monster.heading = headingToward(monster.pos, target.pos);
      }
      return;
    }

    // Hunt: an intruder (or rival) in an adjacent room draws it over.
    const neighbourIds = new Set(adjacentReadyRooms(currentRoom).map((r) => r.id));
    const preyRoom =
      aliveIntruders().find((i) => neighbourIds.has(i.roomId))?.roomId
      ?? aliveMonsters().find(
        (m) => m.faction === 'rival' && neighbourIds.has(m.roomId),
      )?.roomId;
    if (preyRoom) {
      monsterMoveTowardRoom(monster, preyRoom, dt);
      return;
    }

    // Otherwise drift home.
    monsterMoveTowardRoom(monster, monster.homeRoomId, dt);
  }

  /* --------------------------- substep ------------------------------ */

  function substep(dt: number): void {
    stepCount += 1;
    state.time = stepCount / 10;
    state.turn = Math.floor(state.time / 20) + 1;

    // Resonance decay toward scar floors; gatekeeper expiry; obsessed
    // fungal resonance keeps mycelial sight permanently lit.
    decayResonance(state.resonance, dt);
    refreshDerived();
    const gate = state.resonance.gatekeeper;
    if (gate.mode !== 'open' && state.time >= gate.until) {
      gate.mode = 'open';
      gate.until = 0;
      pushEvent('resonance_verb', 'The gatekeeper relents; the entrance stands open again.', ENTRANCE_ROOM_ID);
      log(state, 'The gatekeeper relents; the entrance stands open again.', 'system');
    }
    if (fungalResonance() >= 90) {
      state.resonance.mycelialSightUntil = Math.max(state.resonance.mycelialSightUntil, state.time + 5);
    }

    // Regeneration (old per-turn rates spread over 20s). The rates live
    // in emission.ts so the emission display counts exactly this regen.
    state.mana += manaRegenRate(state) * dt;
    state.dp += dpRegenRate(state) * dt;
    // Obsessed rocks: the walls sweat mineral income.
    if (resAtLeast('loose_rocks', 90)) {
      state.mana += 0.05 * dt;
      state.dp += 0.03 * dt;
    }
    for (const monster of aliveMonsters()) {
      // Obsessed fungal: spore-trail regen aura in fungal rooms.
      const room = roomById(monster.roomId);
      const inFungal = room && (room.kind === 'fungal_cavern' || room.tags.includes('fungal'));
      const regen = inFungal && fungalResonance() >= 90 && monster.faction === 'dungeon' ? 1.2 : 0.1;
      monster.hp = Math.min(monster.maxHp, monster.hp + regen * dt);
    }
    // Obsessed fungal: spore trails sting intruders in fungal rooms.
    if (fungalResonance() >= 90) {
      for (const intruder of [...aliveIntruders()]) {
        const room = roomById(intruder.roomId);
        if (room && (room.kind === 'fungal_cavern' || room.tags.includes('fungal'))) {
          intruder.hp -= 0.4 * dt;
          intruder.suspicion = clamp(intruder.suspicion + 0.3 * dt, 0, 100);
          if (intruder.hp <= 0) killIntruder(intruder, 'the spore trails');
        }
      }
    }
    // Obsessed ceiling: intruders keep looking up, suspicion creeping.
    if (resAtLeast('looking_up_ceiling', 90)) {
      for (const intruder of aliveIntruders()) {
        intruder.suspicion = clamp(intruder.suspicion + 0.15 * dt, 0, 100);
        intruder.fear = clamp(intruder.fear + 0.1 * dt, 0, 100);
      }
      if (stepCount % 100 === 0 && aliveIntruders().length > 0) {
        log(state, 'Somewhere, an intruder looks up at the ceiling. They all do, now.', 'event');
      }
    }
    if (!aliveIntruders().some((i) => i.roomId === CORE_ROOM_ID)) {
      state.coreHp = Math.min(state.coreMaxHp, state.coreHp + 0.05 * dt);
    }

    // Excavation progress and delving discoveries.
    for (const room of state.rooms.filter((r) => r.status === 'excavating')) {
      room.buildRemaining -= dt;
      if (room.buildRemaining <= 0) {
        room.buildRemaining = 0;
        room.status = 'ready';
        applyDiscovery(room);
      }
    }

    // Probabilistic arrivals: the brighter the mana emission, the more
    // likely a party is drawn to the entrance this substep.
    arrivalRoll(dt);

    // Creatures.
    for (const intruder of aliveIntruders()) intruderStep(intruder, dt);
    for (const monster of aliveMonsters()) monsterStep(monster, dt);

    // Hazard vents erupt on their own clock.
    for (const room of readyRooms().filter((r) => r.tags.includes('hazard'))) {
      if (state.time < room.effectCooldownUntil) continue;
      room.effectCooldownUntil = state.time + 10;
      const victims: Array<Intruder | Monster> = [
        ...aliveIntruders().filter((i) => i.roomId === room.id),
        ...aliveMonsters().filter((m) => m.roomId === room.id),
      ];
      pushEvent('hazard_vent', `The hazard vent in ${room.name} erupts!`, room.id);
      if (victims.length === 0) continue;
      const dmg = 4 + Math.floor(rng() * 4);
      log(state, `The hazard vent in ${room.name} erupts for ${dmg}, scalding everything inside.`, 'combat');
      for (const victim of victims) {
        if ('characterId' in victim) {
          victim.fear = clamp(victim.fear + 10, 0, 100);
          damageIntruder(victim, dmg, 'a hazard vent');
        } else if (fungalResonance() >= 30 && victim.faction === 'dungeon') {
          // Attuned fungal resonance: spore/hazard damage spares your own.
          log(state, `The vent's scald washes over ${victim.name} harmlessly; the spores protect their own.`, 'combat');
        } else {
          damageMonster(victim, dmg, 'a hazard vent');
        }
      }
    }

    claimContestedRooms();
    storyletBeat();
    checkTagDiscoveries();
    // Emission is recomputed every tick; band crossings whisper.
    updateEmission();
    if (checkEndings(state)) {
      pushEvent('ending', `Ending reached: ${state.ending}.`);
    }
  }

  /* ------------------------- player actions ------------------------- */

  const engine: GameEngine = {
    getState: () => clone(state),

    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    absorbItem(itemId) {
      if (state.gameOver) return fail('The game is over.');
      const item = state.inventory.find((i) => i.id === itemId && i.count > 0);
      if (!item) return fail(`No ${itemId} in inventory to absorb.`);
      item.count -= 1;
      if (item.count <= 0) state.inventory = state.inventory.filter((i) => i !== item);
      state.mana += item.manaValue;
      state.dp += item.dpValue;
      state.stats.absorbed += 1;
      let blueprintNote = '';
      if (item.blueprint && unlockBlueprint(item.blueprint)) {
        blueprintNote = ` Blueprint unlocked: ${item.blueprint.replace(/_/g, ' ')}.`;
      }
      const gained = new Set<AffinityKey>();
      for (const tag of item.tags) {
        const affinity = TAG_AFFINITY[tag];
        if (affinity && !gained.has(affinity)) {
          gained.add(affinity);
          gainAffinity(state, affinity, 3);
        }
      }
      if (rng() < 0.3) addMemoryTag(state, `absorbed_${item.id}`);
      // Handling things feeds object resonance (desktop-friendly accrual).
      const absorbVector =
        item.tags.some((t) => ['mushroom', 'spore', 'fungus'].includes(t)) ? 'mushrooms'
        : item.tags.includes('gold') ? 'gold_coins'
        : item.tags.includes('bone') ? 'bones'
        : item.tags.includes('book') ? 'books'
        : item.tags.includes('flame') ? 'torch_flame'
        : null;
      if (absorbVector) accrueResonanceAction(absorbVector, 1.2);
      const discovered = discoverElements(
        state,
        ABSORB_DISCOVERIES[item.id],
        `absorbing ${item.name}`,
      );
      const discoveryNote = discovered.length > 0
        ? ` Discovered: ${discovered.join(', ')} — now combinable.`
        : '';
      log(state, `Absorbed ${item.name}: +${item.manaValue} mana, +${item.dpValue} DP.${blueprintNote}`, 'event');
      notify();
      return ok(`Absorbed ${item.name} (+${item.manaValue} mana, +${item.dpValue} DP).${blueprintNote}${discoveryNote}`);
    },

    canBuildAt(optionId, x, z) {
      const { error, hint } = validatePlacement(optionId, x, z);
      return error ? { ok: false, message: error, hint } : { ok: true, message: `You sense ${hint.label} there.`, hint };
    },

    buildAt(optionId, x, z) {
      const { option, error, hint } = validatePlacement(optionId, x, z);
      if (error || !option) return { ok: false, message: error ?? 'Cannot dig there.', hint };
      state.mana -= option.manaCost;
      state.dp -= option.dpCost;
      const sameKind = state.rooms.filter((r) => r.kind === option.kind).length;
      const buildTotal = 6 + option.manaCost / 5;
      const room: Room = {
        id: nextId('room'),
        kind: option.kind,
        name: sameKind > 0 ? `${option.name} ${sameKind + 1}` : option.name,
        x, z, level: 1, tags: [...option.tags],
        locked: false,
        status: 'excavating',
        buildRemaining: buildTotal,
        buildTotal,
        traps: 0,
        trapCooldownUntil: 0,
        effectCooldownUntil: 0,
        discovery: null,
        contested: false,
      };
      state.rooms.push(room);
      state.stats.built += 1;
      // Diminishing affinity for duplicate room kinds, so spamming one
      // room type cannot rush a dominance ending.
      gainAffinity(state, option.affinity, sameKind === 0 ? option.affinityGain : 1);
      discoverElements(
        state,
        ROOM_DISCOVERIES[option.kind],
        `shaping the ${option.name.toLowerCase()}`,
      );
      const message = `Excavation begun: ${room.name} at (${x}, ${z}) — you sense ${hint.label} in the rock.`;
      log(state, message, 'build');
      pushEvent('excavation_started', message, room.id);
      accrueResonanceAction('loose_rocks', 0.7);
      notify();
      return { ok: true, message, roomId: room.id, hint };
    },

    digHint(x, z) {
      return hintForCell(state.seed, x, z, currentDelvingBias());
    },

    candidateCells() {
      const seen = new Set<string>();
      const cells: Array<{ x: number; z: number; hint: DigHint }> = [];
      for (const room of readyRooms()) {
        for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
          const x = room.x + dx;
          const z = room.z + dz;
          const key = `${x},${z}`;
          if (seen.has(key)) continue;
          seen.add(key);
          if (Math.abs(x) > BUILD_BOUNDS || Math.abs(z) > BUILD_BOUNDS) continue;
          if (state.rooms.some((r) => r.x === x && r.z === z)) continue;
          cells.push({ x, z, hint: hintForCell(state.seed, x, z, currentDelvingBias()) });
        }
      }
      cells.sort((a, b) => cellDepth(a.x, a.z) - cellDepth(b.x, b.z) || a.z - b.z || a.x - b.x);
      return cells;
    },

    placeTrap(roomId) {
      if (state.gameOver) return fail('The game is over.');
      const room = roomById(roomId);
      const error = editableError(room, 'place a trap');
      if (error || !room) return fail(error ?? 'No such room.');
      if (room.traps >= MAX_TRAPS_PER_ROOM) {
        return fail(`${room.name} already bristles with ${MAX_TRAPS_PER_ROOM} traps.`);
      }
      if (state.mana < TRAP_MANA_COST || state.dp < TRAP_DP_COST) {
        return fail(`Not enough resources: a trap costs ${TRAP_MANA_COST} mana / ${TRAP_DP_COST} DP.`);
      }
      state.mana -= TRAP_MANA_COST;
      state.dp -= TRAP_DP_COST;
      room.traps += 1;
      gainAffinity(state, 'Trap_Architecture', 1);
      const message = `Trap set in ${room.name} (${room.traps}/${MAX_TRAPS_PER_ROOM}).`;
      log(state, message, 'build');
      pushEvent('trap_placed', message, room.id);
      accrueResonanceAction('rusty_hinges', 0.7);
      notify();
      return ok(message);
    },

    removeTrap(roomId) {
      if (state.gameOver) return fail('The game is over.');
      const room = roomById(roomId);
      const error = editableError(room, 'remove a trap');
      if (error || !room) return fail(error ?? 'No such room.');
      if (room.traps <= 0) return fail(`${room.name} has no traps to remove.`);
      room.traps -= 1;
      state.mana += TRAP_REMOVE_REFUND;
      const message = `Trap removed from ${room.name}; +${TRAP_REMOVE_REFUND} mana salvaged.`;
      log(state, message, 'build');
      pushEvent('trap_removed', message, room.id);
      notify();
      return ok(message);
    },

    repurposeRoom(roomId, optionId) {
      if (state.gameOver) return fail('The game is over.');
      const room = roomById(roomId);
      if (!room) return fail('No such room to repurpose.');
      if (room.id === CORE_ROOM_ID || room.kind === 'core_chamber') {
        return fail('The Core Chamber is the heart of the dungeon; it cannot be repurposed.');
      }
      const error = editableError(room, 'repurpose this room');
      if (error) return fail(error);
      const option = BUILD_OPTIONS.find((o) => o.id === optionId);
      if (!option) return fail(`Unknown build option: ${optionId}.`);
      if (option.kind === room.kind) return fail(`${room.name} already is a ${option.name}.`);
      const gate = buildGateError(option);
      if (gate) return fail(gate);
      const manaCost = Math.ceil(option.manaCost / 2);
      const dpCost = Math.ceil(option.dpCost / 2);
      if (state.mana < manaCost || state.dp < dpCost) {
        return fail(`Not enough resources: repurposing into ${option.name} costs ${manaCost} mana / ${dpCost} DP.`);
      }
      state.mana -= manaCost;
      state.dp -= dpCost;
      const oldName = room.name;
      const sameKind = state.rooms.filter((r) => r.kind === option.kind && r.id !== room.id).length;
      room.kind = option.kind;
      room.name = sameKind > 0 ? `${option.name} ${sameKind + 1}` : option.name;
      room.tags = [...option.tags];
      discoverElements(
        state,
        ROOM_DISCOVERIES[option.kind],
        `shaping the ${option.name.toLowerCase()}`,
      );
      gainAffinity(state, option.affinity, Math.ceil(option.affinityGain / 2));
      const message = `${oldName} is repurposed into ${room.name}.`;
      log(state, message, 'build');
      pushEvent('room_repurposed', message, room.id);
      notify();
      return ok(message);
    },

    spawnMonster(species, roomId) {
      if (state.gameOver) return fail('The game is over.');
      const option = MONSTER_OPTIONS.find((o) => o.species === species);
      if (!option) return fail(`Unknown monster species: ${species}.`);

      let room: Room | undefined;
      if (roomId !== undefined) {
        room = roomById(roomId);
        const error = editableError(room, 'spawn a monster');
        if (error || !room) return fail(error ?? 'No such room.');
      } else {
        room =
          readyRooms().find((r) => r.kind === 'spawner_den' && !r.locked)
          ?? readyRooms().find((r) => r.id === CORE_ROOM_ID && !r.locked);
        if (!room) {
          return fail('Every spawner den and the Core Chamber are locked. Choose an unlocked room to spawn in.');
        }
      }

      if (state.lockedPaths.includes(option.affinity)) {
        return fail(`The path of ${AFFINITY_LABELS[option.affinity]} is locked; ${option.name} is refused.`);
      }
      if (option.requiresBlueprint && !state.blueprints.includes(option.requiresBlueprint)) {
        return fail(`${option.name} needs the ${option.requiresBlueprint.replace(/_/g, ' ')} blueprint.`);
      }
      if (option.requiresAffinity && state.affinities[option.requiresAffinity] < AFFINITY_THRESHOLD) {
        return fail(`${option.name} needs ${AFFINITY_LABELS[option.requiresAffinity]} awakened (${AFFINITY_THRESHOLD}).`);
      }
      if (state.mana < option.manaCost || state.dp < option.dpCost) {
        return fail(`Not enough resources: ${option.name} costs ${option.manaCost} mana / ${option.dpCost} DP.`);
      }
      state.mana -= option.manaCost;
      state.dp -= option.dpCost;
      const names = MONSTER_NAMES[species];
      const usedNames = new Set(state.monsters.map((m) => m.name));
      const name = names.find((n) => !usedNames.has(n)) ?? `${names[Math.floor(rng() * names.length)]} ${state.monsters.length + 1}`;
      const id = nextId('monster');
      const offset = offsetFor(id);
      const monster: Monster = {
        id,
        species,
        name,
        stage: 1,
        boss: false,
        hp: MONSTER_HP[species],
        maxHp: MONSTER_HP[species],
        loyalty: Math.round(40 + rng() * 40),
        fear: Math.round(10 + rng() * 40),
        quirk: MONSTER_QUIRKS[Math.floor(rng() * MONSTER_QUIRKS.length)],
        deeds: 0,
        roomId: room.id,
        alive: true,
        faction: 'dungeon',
        homeRoomId: room.id,
        pos: { x: room.x + offset.x, z: room.z + offset.z },
        heading: 0,
        attackCooldown: 0,
      };
      state.monsters.push(monster);
      discoverElements(
        state,
        MONSTER_DISCOVERIES[species],
        `the birth of ${name} the ${option.name}`,
      );
      gainAffinity(state, option.affinity, option.affinityGain);
      if (option.affinity !== 'Dungeon_Ecology') gainAffinity(state, 'Dungeon_Ecology', 2);
      log(state, `${name} the ${option.name} is born in ${room.name}. It ${monster.quirk}.`, 'event');
      pushEvent('monster_spawned', `${name} the ${option.name} joins the dungeon.`, room.id);
      notify();
      return ok(`${name} the ${option.name} joins the dungeon.`);
    },

    async submitPlayerInput(text) {
      if (state.gameOver) return fail(`The game is over: ${state.ending}.`);
      if (!currentStorylet) {
        const picked = pickStorylet(storylets, state, firedAt, rng) ?? FALLBACK_STORYLET;
        activateStorylet(picked);
      }
      const storylet = currentStorylet!;
      const intruder = state.intruders.find((i) => i.alive) ?? null;
      const character =
        characters.find((c) => c.id === (intruder?.characterId ?? state.activeCharacterId)) ?? null;
      const packet = buildContextPacket(state, storylet, character, intruder, text);
      const proposed = await renderTurn(packet, state.aiMode);
      const turn = validateNarrativeTurn(proposed, storylet);
      const outcome = turn.intent_classification.matched_outcome;

      if (outcome !== 'CLARIFY') {
        // CLARIFY changes nothing beyond the feed; everything else applies.
        const suspicionBefore = intruder?.suspicion ?? 0;
        applyValidatedDeltas(state, turn.proposed_state_deltas, intruder?.id);
        if (outcome === 'OUT_OF_WORLD_VIOLATION' && intruder?.alive) {
          if (intruder.suspicion - suspicionBefore < 10) {
            intruder.suspicion = clamp(suspicionBefore + 10, 0, 100);
          }
          intruder.emotionalState = intruder.suspicion >= 50 ? 'hostile' : 'suspicious';
          if (rng() < 0.3) {
            repelIntruder(intruder, 'flees from the impossible voice', false);
          } else if (rng() < 0.3) {
            state.coreHp -= 2;
            log(state, `${intruder.name} lashes out at the walls, cracking the core for 2.`, 'combat');
          }
        }
        applyOutcomeEffects(outcome, intruder);
        checkStoryletDiscovery(storylet);
        checkTagDiscoveries();
      }

      state.narrativeFeed.push({
        turn: state.turn,
        time: state.time,
        storyletId: storylet.storylet_id,
        title: storylet.title,
        narration: turn.narration,
        dialogue: turn.npc_dialogue.map((d) => ({
          speakerName: d.speaker_name, text: d.text, emotionalState: d.emotional_state,
        })),
        playerInput: text,
        matchedOutcome: outcome,
      });
      if (state.narrativeFeed.length > 150) {
        state.narrativeFeed.splice(0, state.narrativeFeed.length - 150);
      }
      if (turn.proposed_state_deltas.events_summary_line) {
        log(state, turn.proposed_state_deltas.events_summary_line, 'narrative');
      }
      currentStorylet = null;
      state.activeStoryletId = null;
      activeStoryletExpiresAt = null;
      state.activeCharacterId = intruder?.alive ? intruder.characterId : null;
      checkAffinityThresholds(state);
      checkEndings(state);
      notify();
      return ok(
        outcome === 'CLARIFY'
          ? turn.intent_classification.clarifying_question_if_needed ?? 'The dungeon hesitates.'
          : `Outcome: ${outcome.replace(/_/g, ' ').toLowerCase()}.`,
      );

      function applyOutcomeEffects(outcomeName: string, target: Intruder | null): void {
        const upper = outcomeName.toUpperCase();
        if (upper.includes('BLUFF') || upper.includes('LIE') || upper.includes('DECEIVE')) {
          state.stats.liesTold += 1;
          gainAffinity(state, 'Psychological_Deception', 2);
        }
        if (!target?.alive) return;
        if (upper.includes('KILL') || upper.includes('SLAY')) {
          accrueResonanceAction('slaughtering_intruders', 4);
          target.hp -= 12;
          target.emotionalState = 'terrified';
          if (target.hp <= 0) killIntruder(target, "the core's will");
        } else if (upper.includes('SPARE') || upper.includes('RELEASE')) {
          accrueResonanceAction('sparing_intruders', 4);
          repelIntruder(target, 'is spared and stumbles out, bewildered', true);
          gainAffinity(state, 'Dungeon_Ecology', 2);
        } else if (upper.includes('THREATEN') || upper.includes('INTIMIDATE')) {
          target.fear = clamp(target.fear + 15, 0, 100);
          target.emotionalState = 'terrified';
        } else if (upper.includes('TRADE') || upper.includes('BARGAIN') || upper.includes('BRIBE')) {
          const gold = state.inventory.find((i) => i.id === 'gold_coins' && i.count > 0);
          if (gold) {
            gold.count -= 1;
            if (gold.count <= 0) state.inventory = state.inventory.filter((i) => i !== gold);
            target.trust = clamp(target.trust + 10, 0, 100);
            log(state, `Gold changes hands. ${target.name} trusts the walls a little more.`, 'narrative');
          }
        } else if (upper.includes('RECRUIT')) {
          target.loyalty = clamp(target.loyalty + 20, 0, 100);
          target.trust = clamp(target.trust + 10, 0, 100);
        } else if (upper.includes('FLEE') || upper.includes('ESCAPE')) {
          repelIntruder(target, 'escapes into the daylight', false);
        }
      }
    },

    async quickReply(outcome) {
      return engine.submitPlayerInput(quickReplyPhrase(outcome));
    },

    combine(elementIds, roomId) {
      if (state.gameOver) return fail('The game is over.');
      const room = roomById(roomId ?? CORE_ROOM_ID);
      const error = editableError(room, 'create a combination');
      if (error || !room) return fail(error ?? 'No such room.');
      const validation = validateCombination(elementIds, undefined, state.discoveredElements);
      if (!validation.ok) return fail(validation.reason ?? 'Invalid combination.');
      const comboTagAliases: Record<string, string[]> = {
        mushrooms: ['spore', 'organic'], fungal_room: ['spore', 'organic', 'moss'],
        loose_rocks: ['mineral', 'iron', 'structure', 'stone'],
        gold_coins: ['gold', 'greed'], bones: ['bone', 'death', 'organic'],
        torch_flame: ['flame', 'light'], books: ['book', 'memory', 'mind'],
        jumping_repeatedly: ['gravity', 'volatile'],
      };
      const result: CombinationResult = {
        ...resolveCombination(elementIds, rng, undefined, {
          tags: state.resonance.topIds.flatMap((id) => [
            ...(RESONANCE_BY_ID[id]?.storyletTags ?? []),
            ...(comboTagAliases[id] ?? []),
          ]),
          topIds: state.resonance.topIds,
          emergent: emergentComboActive(state.resonance),
        }, state.discoveredElements),
        roomId: room.id,
      };
      if (state.mana < result.manaCost || state.dp < result.dpCost) {
        return fail(`Not enough resources: ${result.name} costs ${result.manaCost} mana / ${result.dpCost} DP.`);
      }
      state.mana -= result.manaCost;
      state.dp -= result.dpCost;
      state.combinations.push(result);
      state.stats.combos += 1;
      gainAffinity(state, 'Chaos_Synthesis', 5);
      if (result.affinity !== 'Chaos_Synthesis') gainAffinity(state, result.affinity, 3);
      for (const tag of result.tags) {
        const blueprint = TAG_BLUEPRINT[tag];
        if (blueprint && unlockBlueprint(blueprint)) {
          log(state, `The combination teaches a blueprint: ${blueprint.replace(/_/g, ' ')}.`, 'system');
        }
      }
      addMemoryTag(state, `combo_${result.name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 32)}`);
      log(state, `Combination created in ${room.name}: ${result.name} (stability ${result.stability}%). ${result.effect}`, 'event');
      pushEvent('combination', `${result.name} is created in ${room.name}.`, room.id);

      let backfireNote = '';
      if (rng() * 100 > result.stability) {
        const manaLoss = Math.min(state.mana, 5 + Math.floor(rng() * 11));
        state.mana -= manaLoss;
        backfireNote = ` It backfires, venting ${manaLoss} mana!`;
        if (result.stability < 30) {
          state.coreHp -= 3;
          backfireNote += ' The core cracks for 3.';
        }
        log(state, `${result.name} backfires!${backfireNote}`, 'combat');
      }
      checkEndings(state);
      notify();
      return { ok: true, message: `Created ${result.name}.${backfireNote}`, result: clone(result) };
    },

    promoteBoss(monsterId) {
      if (state.gameOver) return fail('The game is over.');
      const monster = state.monsters.find((m) => m.id === monsterId && m.alive);
      if (!monster) return fail('No living monster with that id.');
      if (monster.faction === 'rival') return fail(`${monster.name} serves the rival core; it cannot be promoted.`);
      if (monster.stage === 2) return fail(`${monster.name} is already a boss.`);
      if (monster.deeds < 2 && monster.loyalty < 75) {
        return fail(`${monster.name} needs 2 deeds (has ${monster.deeds}) or 75 loyalty (has ${monster.loyalty}) to evolve.`);
      }
      promoteMonster(monster);
      notify();
      return ok(`${monster.name} is now a boss.`);
    },


    observeBehavior(sample) {
      if (state.paused || state.gameOver || !sample) return;
      const dt = Math.max(0, Math.min(1, Number.isFinite(sample.dt) ? sample.dt : 0));
      const engagement = Math.max(0, Math.min(1, sample.engagement ?? 0));
      const passive = sample.idle || engagement < RESONANCE_CONFIG.passiveEngagementThreshold;
      const detections = detectBehaviors(prevBehaviorSample, sample);
      let notable = false;
      const detectedIds = new Set<string>();
      for (const detection of detections) {
        detectedIds.add(detection.vectorId);
        const raw = detection.kind === 'linger'
          ? RESONANCE_CONFIG.lingerRatePerSec * detection.strength * dt
          : detection.points;
        if (accrueResonance(detection.vectorId, raw, { passive, engagement })) notable = true;
        // Streak fatigue: linger builds by time, repeated actions by count.
        const streak = resonanceStreaks.get(detection.vectorId) ?? 0;
        resonanceStreaks.set(
          detection.vectorId,
          streak + (detection.kind === 'linger' ? dt : 1),
        );
      }
      // Undetected vectors cool down at twice real time.
      for (const [id, streak] of resonanceStreaks) {
        if (!detectedIds.has(id)) {
          resonanceStreaks.set(id, Math.max(0, streak - dt * 2));
        }
      }
      prevBehaviorSample = {
        ...sample,
        pos: { ...sample.pos },
        nearTags: [...(sample.nearTags ?? [])],
        interactedTags: [...(sample.interactedTags ?? [])],
        actionTags: [...(sample.actionTags ?? [])],
        events: [...(sample.events ?? [])],
      };
      // Samples arrive per-frame; only notify on band-ups/unlocks so
      // subscribers are not flooded with clones. Tick notifies at 10Hz.
      if (notable) notify();
    },

    useResonanceVerb(verbId, roomId) {
      if (state.gameOver) return fail('The game is over.');
      const verb = RESONANCE_VERBS[verbId];
      const tuning = RESONANCE_CONFIG.verbs[verbId];
      if (!verb || !tuning) return fail(`Unknown resonance verb: ${verbId}.`);
      if (!state.resonance.unlockedVerbs.includes(verbId)) {
        const sources = verb.vectorIds
          .map((id) => RESONANCE_BY_ID[id]?.label ?? id)
          .join(' or ');
        return fail(`${verb.label} is locked: reach Resonant (60) in ${sources} first.`);
      }
      const cooldownUntil = state.resonance.verbCooldownUntil[verbId] ?? 0;
      if (state.time < cooldownUntil) {
        return fail(`${verb.label} is still resonating (${Math.ceil(cooldownUntil - state.time)}s left).`);
      }
      if (state.mana < tuning.manaCost) {
        return fail(`Not enough mana: ${verb.label} costs ${tuning.manaCost} mana.`);
      }

      // Resolve effects first; only charge mana/cooldown on success.
      // Resonance verbs are Core powers: sealed rooms do not block them
      // (the gatekeeper instead acts on the entrance itself).
      let message = '';
      let eventRoomId: string | undefined;
      if (verbId === 'mycelial_sight') {
        state.resonance.mycelialSightUntil = state.time + tuning.duration;
        message = `Mycelial sight blooms: every footstep in the dungeon glows for ${tuning.duration}s.`;
      } else if (verbId === 'gatekeeper') {
        const gate = state.resonance.gatekeeper;
        gate.mode = gate.mode === 'open' ? 'tolled' : gate.mode === 'tolled' ? 'locked' : 'open';
        gate.until = gate.mode === 'open' ? 0 : state.time + tuning.duration;
        eventRoomId = ENTRANCE_ROOM_ID;
        message = gate.mode === 'tolled'
          ? `The gatekeeper tolls the entrance for ${tuning.duration}s: arrivals and the fleeing pay in DP.`
          : gate.mode === 'locked'
            ? `The gatekeeper locks the entrance for ${tuning.duration}s: nobody arrives, nobody leaves.`
            : 'The gatekeeper stands aside; the entrance is open.';
      } else if (verbId === 'vertical_awareness') {
        let room = roomId ? roomById(roomId) : undefined;
        if (roomId && !room) return fail('No such room to drop the ceiling on.');
        if (!room) {
          const counts = new Map<string, number>();
          for (const intruder of aliveIntruders()) {
            counts.set(intruder.roomId, (counts.get(intruder.roomId) ?? 0) + 1);
          }
          const bestId = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
          room = (bestId ? roomById(bestId) : undefined) ?? roomById(CORE_ROOM_ID)!;
        }
        const dmg = Math.round(12 + resValue('looking_up_ceiling') / 8);
        const victims = aliveIntruders().filter((i) => i.roomId === room!.id);
        for (const victim of [...victims]) {
          victim.fear = clamp(victim.fear + 20, 0, 100);
          damageIntruder(victim, dmg, 'the falling ceiling');
        }
        eventRoomId = room.id;
        message = victims.length > 0
          ? `The ceiling of ${room.name} lets go: ${dmg} damage to ${victims.length} intruder(s) who finally look up.`
          : `A slab crashes down in ${room.name}. Nobody was under it. The ceiling is patient.`;
      } else if (verbId === 'kinetic_shockwave') {
        const dmg = Math.round(8 + resValue('jumping_repeatedly') / 8);
        const core = roomById(CORE_ROOM_ID)!;
        const entrance = roomById(ENTRANCE_ROOM_ID)!;
        const near = (i: Intruder) =>
          Math.hypot(i.pos.x - core.x, i.pos.z - core.z) <= 1.75
          || Math.hypot(i.pos.x - entrance.x, i.pos.z - entrance.z) <= 1.75;
        let hit = 0;
        for (const victim of [...aliveIntruders()]) {
          if (!victim.alive || !near(victim)) continue;
          hit += 1;
          victim.attackCooldown += 3;
          victim.fear = clamp(victim.fear + 15, 0, 100);
          damageIntruder(victim, dmg, 'the kinetic shockwave');
        }
        // Floor traps under intruders trigger from the thump.
        let trapsSprung = 0;
        for (const room of readyRooms()) {
          if (room.traps <= 0 || state.time < room.trapCooldownUntil) continue;
          const victims = aliveIntruders().filter((i) => i.roomId === room.id);
          if (victims.length === 0) continue;
          room.trapCooldownUntil = state.time + 8;
          trapsSprung += 1;
          const trapDmg = 5 + 2 * room.traps
            + (resAtLeast('looking_up_ceiling', 30) ? 4 : 0)
            + (resAtLeast('jumping_repeatedly', 30) ? 3 : 0);
          for (const victim of [...victims]) {
            if (victim.alive) damageIntruder(victim, trapDmg, 'shockwave-sprung traps');
          }
        }
        message = `THUMP. The shockwave staggers ${hit} intruder(s) near the core/entrance for ${dmg}`
          + (trapsSprung > 0 ? ` and springs traps in ${trapsSprung} room(s).` : '.');
      } else if (verbId === 'rock_kinship') {
        if (state.monsters.some((m) => m.alive && m.faction === 'dungeon' && m.name === 'Gravel Golem')) {
          return fail('Your Gravel Golem still stands; the rocks will not assemble a second.');
        }
        const room = roomId ? roomById(roomId) : roomById(ENTRANCE_ROOM_ID);
        if (!room) return fail('No such room for the Gravel Golem.');
        const id = nextId('monster');
        const offset = offsetFor(id);
        state.monsters.push({
          id, species: 'gargoyle', name: 'Gravel Golem', stage: 1, boss: false,
          hp: 34, maxHp: 34, loyalty: 90, fear: 0,
          quirk: 'is made of every rock you ever picked up',
          deeds: 0, roomId: room.id, alive: true, faction: 'dungeon',
          homeRoomId: room.id,
          pos: { x: room.x + offset.x, z: room.z + offset.z },
          heading: 0, attackCooldown: 0,
        });
        eventRoomId = room.id;
        message = `The loose rocks assemble in ${room.name}: your Gravel Golem scout stands up, pebble by pebble.`;
      }

      discoverElements(state, VERB_DISCOVERIES[verbId], `the ${verb.label.toLowerCase()}`);
      state.mana -= tuning.manaCost;
      state.resonance.verbCooldownUntil[verbId] = state.time + tuning.cooldown;
      pushEvent('resonance_verb', message, eventRoomId);
      log(state, message, 'event');
      notify();
      return ok(message);
    },

    setAiMode(mode) {
      state.aiMode = mode;
      notify();
    },

    setPaused(paused) {
      state.paused = paused;
      notify();
    },

    tick(dtSeconds) {
      if (state.paused || state.gameOver) return;
      if (!Number.isFinite(dtSeconds) || dtSeconds <= 0) return;
      accumulatorUs += Math.round(Math.min(dtSeconds, 5) * 1_000_000);
      let stepped = false;
      while (accumulatorUs >= SUBSTEP_SECONDS * 1_000_000) {
        accumulatorUs -= SUBSTEP_SECONDS * 1_000_000;
        substep(SUBSTEP_SECONDS);
        stepped = true;
        if (state.gameOver) {
          accumulatorUs = 0;
          break;
        }
      }
      // Notify at most once per 0.1s of sim time (player actions notify
      // immediately, separately).
      if (stepped && state.time - lastNotifyAt >= SUBSTEP_SECONDS - 1e-9) {
        notify();
      }
    },

    reset(seed) {
      const mode = state.aiMode;
      state = initialState(seed ?? 1337);
      state.aiMode = mode;
      rng = createRng(seed ?? 1337);
      firedAt = new Map();
      currentStorylet = null;
      idCounter = 0;
      accumulatorUs = 0;
      stepCount = 0;
      lastNotifyAt = -Infinity;
      storyletDue = false;
      lastStoryletCheckAt = 0;
      lastAmbientAt = -Infinity;
      activeStoryletExpiresAt = null;
      prevBehaviorSample = null;
      resonanceStreaks.clear();
      lastArrivalAt = -Infinity;
      lastEmissionBand = emissionBand(state.manaEmission);
      lastEmissionWhisperAt = -Infinity;
      notify();
    },
  };

  return engine;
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
