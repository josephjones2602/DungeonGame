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
 * Rooms are player-placed by delving: buildAt excavates a random
 * polyomino footprint (2-6 cells of 6m x 6m, minimum 72 m²; see
 * shapes.ts) anchored at a chosen cell adjacent to a ready room, and
 * completing excavation reveals whatever the rock hid there (see
 * delving.ts). Editing is depth-based: a room is editable iff no
 * adventurer is in it and its depth (BFS from the entrance, stair
 * edges count, lower floors deeper) exceeds every adventurer
 * currently inside — inspector and enforcement count as adventurers.
 * Occupied or shallower/equal rooms are locked (Room.locked is
 * derived from this); once the dungeon empties, everything except
 * the entrance/tutorial unlocks again. Delving is allowed iff the
 * resulting room would be deeper than the deepest adventurer.
 *
 * The dungeon starts with nothing but an empty core chamber, a starter
 * tunnel, the path up to the surface, and an inert practice alcove
 * (tutorial room at (-1,-1)): no inventory, monsters, traps, treasure,
 * blueprints, combinations, or discovered elements, 0 mana and a 12-mana
 * seed (enough to dig the first corridor immediately). Combinations may
 * only use elements discovered in play (see discovery.ts).
 *
 * Story arc (story.ts): spent mana is a signal. Until 67 mana has been
 * spent cumulatively (state.manaSpentTotal, tracked in spendMana) the
 * surface has not found the dungeon and arrival lambda is exactly 0.
 * Crossing 67 fires 'dungeon_discovered' once; then each substep rolls
 * a seeded Bernoulli trial whose rate grows with mana emission (see
 * emission.ts), drawing parties of 3-5 (named leader + archetypes,
 * shared goal, morale breaks). Every completed excavation reseats the
 * core in the ready room farthest from the entrance (state.coreRoomId;
 * 'core_moved' event). At 20 kills the Concord of the Open Threshold
 * sends Inspector-General Maud Vellum to lay out its rules
 * (GUILD_RULES); breaches after that warn once, then dispatch an elite
 * enforcement team to destroy the core. Click-manipulate everything via
 * manipulate(); read the pull-up ledger via buildStatScreen(state).
 *
 * Dungeon level = 1 + floor(manaSpentTotal / 200); arriving parties
 * are threat level = dungeon level exactly, scaling HP, damage,
 * speed, morale, gear, and rewards (threatScaling). Dead adventurers
 * have a 30% chance to drop a plot fragment (plotDrops.ts) read via
 * manipulate kind 'drop' into the lore collection. Every five
 * dungeon levels a new floor can open: floor 1 (the second floor)
 * at level 5, floor 2 at level 10, and so on — but first an
 * imposing boss room (footprint >= 4 cells) on the current deepest
 * floor must be designated, spawning/promoting a themed floor boss
 * (dominant affinity + top resonance + kill style + combinations);
 * buildStairDown from that room then creates the stair and a
 * landing room below. A slain floor boss reforms after 60s at a
 * cost of 20 mana / 8 mana (when affordable), still guarding the
 * stair. Pathing, depth, and core migration all work cross-floor;
 * the core always seats at maximum depth across floors.
 */
import { clamp } from '../util';
import {
  ADVENTURER_CLASS_IDS,
  type AdventurerClassId,
  type AdventurerInput,
  adventurerStats,
  BODY_TELEPORT_COOLDOWN_SECONDS,
  BODY_TELEPORT_MAX_GRID,
  emptyAdventurerMeta,
  recordAdventurerDeath,
  recordAdventurerVictory,
  recordRaidStart,
  resolveAdventurerAbility,
  resolveAdventurerAttack,
  rollAdventurer,
  respawnAdventurer as rollRespawn,
  statsForClass,
  stepAdventurerMovement,
} from './adventurer';
import { mockNarrativeTurn, renderTurn, validateNarrativeTurn } from './ai';
import { biomeForElement, biomeForRoomKind, initialAvatar, recordInteraction } from './avatar';
import {
  BUILD_OPTIONS,
  COMBINE_ELEMENTS,
  ITEM_CATALOG,
  MONSTER_NAMES,
  MONSTER_OPTIONS,
  MONSTER_QUIRKS,
} from './catalog';
import { resolveCombination, validateCombination } from './combinations';
import { CHARACTERS, STORYLETS } from './data';
import { cellDepth, DISCOVERY_LABELS, discoveryForCell, hintForCell } from './delving';
import {
  ABSORB_DISCOVERIES,
  DELVING_DISCOVERIES,
  discoverElements,
  discoveriesForMemoryTags,
  INTRUDER_ROLE_DISCOVERIES,
  KILL_INTRUDER_DISCOVERIES,
  MONSTER_DISCOVERIES,
  RESONANCE_DISCOVERIES,
  ROOM_DISCOVERIES,
  STORYLET_CATEGORY_DISCOVERIES,
  VERB_DISCOVERIES,
} from './discovery';
import {
  evolutionFor,
  feedValue,
  hungerEffects,
  levelForXp,
  memorialLine,
  monsterName,
  nestBonus,
  tickHunger,
  xpForKill,
  xpForSurvival,
} from './ecology';
import {
  arrivalLambda,
  computeManaEmission,
  dpRegenRate,
  EMISSION_CONFIG,
  emissionBand,
  emissionBandWhisper,
  manaRegenRate,
} from './emission';
import {
  dueEvent,
  dueOmen,
  eventScale,
  merchantStock,
  scheduleNextEvent,
  type WorldEventKind,
  worldEventDef,
} from './events';
import { isMercySpared, MERCY_ORDER_SECONDS } from './mercy';
import {
  createNemesis,
  countermeasuresFor as nemesisCountermeasures,
  nemesisDialogue,
  nemesisPower,
  onNemesisRaidOutcome,
  recordGrudge,
  shouldRaid,
} from './nemesis';
import {
  ambientDue,
  earlyEconomyCheck,
  emissionFloor,
  firstPartyDue,
  guidanceFor,
  noteAmbient,
  noteEvent,
  onDiscovered,
  onFirstPartyArrived,
  pickAmbientBeat,
} from './pacing';
import {
  composePartyRoles,
  countermeasureDamageMultiplier,
  countermeasuresFor,
  decayGuildMemory,
  recordPartyReport,
  roleAbilities,
  roleForArchetype,
} from './partyRoles';
import { LETTER_SHARE_OF_DROPS, PLOT_DROP_CHANCE, pickPlotFragment } from './plotDrops';
import {
  canPossess,
  declinePossession,
  emptyPossessionState,
  endPossession,
  possessionBlockReason,
  possessionEndReason,
  resolveBossControl,
  startPossession,
  touchPossession,
  updatePossessionLocks,
} from './possession';
import {
  levelScaledCosts,
  levelScaledDpCost,
  levelScaledManaCost,
  monumentTouristFactor,
  prestigeDef,
  prestigeNextCost,
  prestigeTier,
} from './prestige';
import {
  applyReputation,
  bribeOutcome,
  clampReputation,
  enforcementSeverity,
  impressOutcome,
  offerContracts,
  progressContract,
  reputationChangeText,
  reputationLabel,
  touristVisit,
} from './reputation';
import {
  applyResonanceGain,
  BAND_THRESHOLD,
  bandAtLeast,
  decayResonance,
  delvingBiasFor,
  detectBehaviors,
  emergentComboActive,
  lootBiasItems,
  RESONANCE_BY_ID,
  RESONANCE_CONFIG,
  RESONANCE_VERBS,
  refreshResonanceDerived,
  resonanceValue,
} from './resonance';
import { createRoomGraph } from './roomGraph';
import { footprintForSeed } from './shapes';
import { challengeDungeon, type SharedDungeon, sharedDungeonFromState } from './share';
import {
  DISCOVERY_MANA_GATE,
  ENFORCEMENT_CAPTAIN_NAME,
  fireStoryBeat,
  GUILD_NAME,
  GUILD_RULES,
  INSPECTOR_KILL_THRESHOLD,
  INSPECTOR_NAME,
  INSPECTOR_ROLE,
} from './story';
import {
  buildContextPacket,
  dominantAffinity,
  pickCharacter,
  pickStorylet,
} from './storyletEngine';
import {
  emptyTerrain,
  setTerrain,
  type TerrainKind,
  getKind as terrainKindAt,
  pathCost as terrainPathCost,
  tickTerrain,
} from './terrain';
import {
  achievementById,
  activeTitle,
  emptyDeedStats,
  emptyTitles,
  evaluateAchievements,
  evaluateTitles,
  generateLetter,
  setActiveTitle as setTitleActive,
  titleById,
} from './titles';
import type {
  ActionResult,
  AffinityKey,
  BehaviorSample,
  BuildOption,
  CharacterDef,
  CombinationResult,
  DigHint,
  DroppedItem,
  GameEngine,
  GameState,
  Intruder,
  Monster,
  MonsterCommand,
  MonsterSpecies,
  Room,
  Storylet,
  UndoInfo,
} from './types';
import {
  AFFINITIES,
  AFFINITY_LABELS,
  AFFINITY_THRESHOLD,
  CORE_ROOM_ID,
  ENTRANCE_ROOM_ID,
  TUNNEL_ROOM_ID,
  TUTORIAL_ROOM_ID,
} from './types';
import {
  arrivalProfile,
  calendarAt,
  initialVillage,
  postNotice,
  recordVictim,
  seasonAt,
  timeOfDayAt,
  updateVillage,
  villageStageLabel,
} from './village';

export { PLOT_FRAGMENTS, pickPlotFragment } from './plotDrops';
export { MIN_ROOM_AREA_M2, scaledBuildCost } from './shapes';
// Re-exports kept only where tests import them via the engine; everything
// else is imported from its origin module (types/story/shapes/plotDrops…).
export { GUILD_RULES } from './story';

import {
  ALL_BLUEPRINTS,
  addMemoryTag,
  applyLegacy,
  applyValidatedDeltas,
  BOSS_ROOM_MIN_CELLS,
  BUILD_BOUNDS,
  checkAffinityThresholds,
  checkEndings,
  clone,
  createRng,
  DEPTH_FLOOR_STRIDE,
  dungeonLevelForManaSpent,
  FLOOR_BOSS_RESPAWN_DP,
  FLOOR_BOSS_RESPAWN_MANA,
  FLOOR_BOSS_RESPAWN_SECONDS,
  gainAffinity,
  IMPRESS_COOLDOWN_SECONDS,
  initialState,
  levelRequiredForFloor,
  log,
  MANA_PER_DUNGEON_LEVEL,
  MAX_TRAPS_PER_ROOM,
  MONSTER_HP,
  partyStrengthFor,
  quickReplyPhrase,
  TAG_AFFINITY,
  TAG_BLUEPRINT,
  TRAP_DP_COST,
  TRAP_MANA_COST,
  TRAP_REMOVE_REFUND,
  threatScaling,
} from './engineSetup';

export {
  AFFINITY_VERBS,
  applyValidatedDeltas,
  BOSS_ROOM_MIN_CELLS,
  BUILD_BOUNDS,
  checkEndings,
  createRng,
  dungeonLevelForManaSpent,
  earnedLegacy,
  gainAffinity,
  IMPRESS_COOLDOWN_SECONDS,
  initialState,
  LEVELS_PER_FLOOR,
  levelRequiredForFloor,
  MANA_PER_DUNGEON_LEVEL,
  MAX_TRAPS_PER_ROOM,
  OPENING_MESSAGE,
  OPPOSITION_PAIRS,
  partyStrengthFor,
  quickReplyPhrase,
  STARTING_MANA,
  type ThreatScaling,
  TRAP_DP_COST,
  TRAP_MANA_COST,
  TRAP_REMOVE_REFUND,
  threatScaling,
} from './engineSetup';

export interface EngineOptions {
  seed?: number;
  /** Continue a loaded save instead of a fresh dungeon. */
  initialState?: GameState;
  /** New Game+ legacy: trait + resonance scars from a finished dungeon. */
  legacy?: { trait: import('./endings').LegacyTrait; scars: Record<string, number> };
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
      | 'mana'
      | 'dp'
      | 'threat'
      | 'infamy'
      | 'coreLevel'
      | 'discoveredElements'
      | 'blueprints'
      | 'inventory'
      | 'manaSpentTotal'
      | 'dungeonDiscovered'
      | 'killCount'
      | 'charactersMet'
      | 'rooms'
      | 'monsters'
      | 'intruders'
      | 'affinities'
      | 'coreRoomId'
      | 'droppedItems'
      | 'loreCollection'
      | 'floorsUnlocked'
      | 'bossGate'
      | 'combinations'
      | 'memoryTags'
      | 'coreHp'
      | 'coreMaxHp'
      | 'reputation'
      | 'contracts'
      | 'contractsCompleted'
      | 'guildMemory'
      | 'pacing'
      | 'worldEvents'
      | 'legacy'
      | 'endingId'
      | 'epilogue'
      | 'continueAfterEnding'
      | 'memorials'
      | 'tollIncomeTotal'
      | 'touristsHosted'
      | 'guestAdventurers'
      | 'adventurerMeta'
      | 'adventurerRun'
      | 'playerAdventurer'
      | 'mode'
      | 'playerPresent'
      | 'possession'
      | 'nemesis'
      | 'deedStats'
      | 'titles'
      | 'terrain'
      | 'avatar'
      | 'village'
      | 'time'
      | 'prestige'
      | 'mercy'
    >
  > & {
    /** Partial guild/story/tutorial merges for fixtures. */
    guild?: Partial<GameState['guild']>;
    story?: Partial<GameState['story']>;
    tutorial?: Partial<GameState['tutorial']>;
    stats?: Partial<GameState['stats']>;
    resonance?: Partial<GameState['resonance']>;
  };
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
    mana_change: 0,
    dp_change: 0,
    npc_suspicion_delta: 0,
    npc_trust_delta: 0,
    world_threat_delta: 0,
    affinity_deltas: {},
    new_memory_tags: [],
    items_absorbed: [],
    events_summary_line: '',
  },
};

const SUBSTEP_SECONDS = 0.1;

/** Bookkeeping for undoLastDig (not authoritative state, not saved). */
interface DiscoveryDelta {
  mana: number;
  dp: number;
  threat: number;
  inventory: Array<{ id: string; count: number }>;
  blueprints: string[];
  affinities: Partial<Record<AffinityKey, number>>;
  discoveredElements: string[];
  memoryTags: string[];
  discoveries: number;
  terrainKeys: string[];
  rivalMonsterIds: string[];
}

interface LastDigRecord {
  roomId: string;
  manaCost: number;
  dpCost: number;
  manaSpentBefore: number;
  levelBefore: number;
  discoveredBefore: boolean;
  affinity: AffinityKey;
  affinityBefore: number;
  discoveredElementsBefore: string[];
  statsBuiltBefore: number;
  coreRoomIdBefore: string;
  /** Filled when excavation completes; clawed back on undo. */
  discoveryDelta: DiscoveryDelta | null;
}

export function createGameEngine(options: EngineOptions = {}): GameEngine {
  const characters = options.characters ?? CHARACTERS;
  const storylets = options.storylets ?? STORYLETS;
  let state = options.initialState
    ? clone(options.initialState)
    : initialState(options.seed ?? 1337);
  if (options.legacy && !options.initialState) {
    applyLegacy(state, options.legacy.trait, options.legacy.scars);
  }
  if (options.initialOverrides) {
    const { guild, story, tutorial, stats, resonance, ...rest } = clone(options.initialOverrides);
    Object.assign(state, rest);
    if (stats) Object.assign(state.stats, stats);
    if (resonance) Object.assign(state.resonance, resonance);
    // Normalize fixture entities to the full contract: footprints,
    // floors, threat fields. The real game passes no overrides.
    for (const room of state.rooms) {
      room.floor = room.floor ?? 0;
      if (!room.cells || room.cells.length === 0) room.cells = [{ x: room.x, z: room.z }];
    }
    for (const monster of state.monsters) {
      monster.floor = monster.floor ?? state.rooms.find((r) => r.id === monster.roomId)?.floor ?? 0;
    }
    for (const intruder of state.intruders) {
      intruder.floor =
        intruder.floor ?? state.rooms.find((r) => r.id === intruder.roomId)?.floor ?? 0;
      intruder.threatLevel = intruder.threatLevel ?? dungeonLevelForManaSpent(state.manaSpentTotal);
      intruder.partyName = intruder.partyName ?? `${intruder.name}'s Party`;
      intruder.partyStrength =
        intruder.partyStrength ??
        partyStrengthFor(intruder.threatLevel, 1, intruder.isPartyLeader ? 'named' : 'archetype');
    }
    if (guild) Object.assign(state.guild, guild);
    if (story) Object.assign(state.story, story);
    if (tutorial) {
      Object.assign(state.tutorial, tutorial);
      if (tutorial.stations) {
        state.tutorial.stations = { ...initialState().tutorial.stations, ...tutorial.stations };
      }
    }
    // Fixture shorthand: discovered implies the gate was crossed, and
    // crossing the gate implies discovered. The real game passes no
    // overrides and earns both by spending.
    if (state.dungeonDiscovered && state.manaSpentTotal < DISCOVERY_MANA_GATE) {
      state.manaSpentTotal = DISCOVERY_MANA_GATE;
    }
    if (state.manaSpentTotal >= DISCOVERY_MANA_GATE) state.dungeonDiscovered = true;
    state.dungeonLevel = dungeonLevelForManaSpent(state.manaSpentTotal);
    state.stats.kills = Math.max(state.stats.kills, state.killCount);
    state.stats.elementsDiscovered = state.discoveredElements.length;
    refreshResonanceDerived(state.resonance, state.discoveredElements);
    state.manaEmission = computeManaEmission(state);
    state.bossGate.nextFloor = state.floorsUnlocked + 1;
    state.bossGate.required =
      !state.bossGate.bossRoomId &&
      state.dungeonLevel >= levelRequiredForFloor(state.bossGate.nextFloor);
  }
  // One-resource design: fold any legacy Dread into mana.
  if (state.dp) {
    state.mana += state.dp;
    state.dp = 0;
  }
  ensureIntegrationSlices();
  let rng = createRng(options.seed ?? 1337);
  let firedAt = new Map<string, number>();
  let currentStorylet: Storylet | null = null;
  let idCounter = 0;
  // Fixed-substep bookkeeping. The accumulator is integer microseconds so
  // tick(1) and tick(0.1) x10 run exactly the same substeps.
  let accumulatorUs = 0;
  let stepCount = Math.round((state.time || 0) * 10);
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
  // Story/guild bookkeeping (not authoritative state): excavation
  // completion order, gate-mode episode timers for rule detection,
  // enforcement cooldown, inspector visit phase, manipulate cooldowns.
  let buildOrderCounter = 0;
  let gateLockedSince: number | null = null;
  let gateTolledSince: number | null = null;
  let tollDpThisEpisode = 0;
  let wayOpenBreachThisLock = false;
  let tollBreachThisEpisode = false;
  let enforcementCooldownUntil = 0;
  let inspectorPhase: 'none' | 'arriving' | 'delivering' | 'leaving' | 'done' = 'none';
  let inspectorDeliverAt = 0;
  const manipulateCooldownUntil = new Map<string, number>();
  // Floor-boss reform timers (monsterId -> sim time), not in state.
  const bossRespawnAt = new Map<string, number>();
  // Most recent dig, for undoLastDig. Session-only: loading a save
  // clears it, so undo never reaches across sessions.
  let lastDig: LastDigRecord | null = null;
  // Integration bookkeeping (not authoritative state).
  let festivalPostponements = 0;
  let bossAbilityCooldownUntil = 0;
  let lastCalendarKey = '';
  const listeners = new Set<(state: GameState) => void>();

  const nextId = (prefix: string) => `${prefix}_${++idCounter}`;
  const notify = () => {
    refreshRoomLocks();
    refreshVillage();
    evaluateDeeds();
    refreshPossessionAvailability();
    checkStoryMilestones();
    lastNotifyAt = state.time;
    // Keep the diegetic emission display fresh after every action too
    // (it is also recomputed every tick substep).
    state.manaEmission = computeManaEmission(state);
    for (const listener of listeners) listener(clone(state));
  };
  const fail = (message: string): ActionResult => ({ ok: false, message });
  const ok = (message: string): ActionResult => ({ ok: true, message });

  function pushEvent(
    type: string,
    message: string,
    roomId?: string,
    data?: Record<string, string | number | boolean>,
  ): void {
    state.recentEvents.push({ time: state.time, type, message, roomId, data });
    if (state.recentEvents.length > 50) {
      state.recentEvents.splice(0, state.recentEvents.length - 50);
    }
  }

  /* ------------- village / avatar / terrain / titles / nemesis ------------- */

  /** Fill integration slices on fixture/legacy states that predate them. */
  function ensureIntegrationSlices(): void {
    const s = state as Partial<GameState>;
    s.village ??= initialVillage(state.seed, 0);
    s.avatar ??= initialAvatar();
    s.terrain ??= emptyTerrain();
    s.titles ??= emptyTitles();
    s.titles.achievements ??= [];
    s.deedStats ??= emptyDeedStats();
    s.nemesis ??= null;
    s.possession ??= emptyPossessionState();
    s.possessionAvailable ??= false;
    s.playerPresent ??= true;
    s.mode ??= 'dungeon';
    s.playerAdventurer ??= null;
    s.adventurerRun ??= null;
    s.adventurerMeta ??= emptyAdventurerMeta();
    s.guestAdventurers ??= [];
  }

  /** Current surface arrival profile (season + day phase). */
  function currentArrivalProfile() {
    return arrivalProfile(seasonAt(state.time), timeOfDayAt(state.time).phase);
  }

  /**
   * Village growth: stage is earned from reputation/level/tourists/
   * contracts/age and never regresses (village.ts). Whisper + notice
   * on growth. Called on the 1s systems beat and after big deeds.
   */
  function refreshVillage(): void {
    const before = state.village.stage;
    state.village = updateVillage(state.village, {
      reputation: state.reputation,
      dungeonLevel: state.dungeonLevel,
      touristsHosted: state.touristsHosted,
      contractsCompleted: state.contractsCompleted,
      time: state.time,
    });
    if (state.village.stage > before) {
      const message =
        `${state.village.name} grows: it is a ${villageStageLabel(state.village.stage).toLowerCase()} now ` +
        `(stage ${state.village.stage}, ~${state.village.population} souls, ` +
        `${state.village.buildings.join(', ')}).`;
      pushEvent('village_grew', message, ENTRANCE_ROOM_ID, { stage: state.village.stage });
      log(state, message, 'event');
      storyletDue = true;
    }
  }

  function postVillageNotice(notice: string): void {
    state.village = postNotice(state.village, notice);
  }

  /** Feed biome attunement; whisper + event on evolution. */
  function feedAvatar(biome: Parameters<typeof recordInteraction>[1], amount: number): void {
    const result = recordInteraction(state.avatar, biome, amount);
    state.avatar = result.state;
    if (result.evolved) {
      const message = `The Core changes. Its light is ${state.avatar.formName} now, and it does not blink first anymore.`;
      pushEvent('avatar_evolved', message, state.coreRoomId, { form: state.avatar.form });
      log(state, message, 'narrative');
      storyletDue = true;
    }
  }

  function feedAvatarRoom(room: Room | undefined, amount: number): void {
    if (room) feedAvatar(biomeForRoomKind(room.kind), amount);
  }

  /** Sync derivable deed counters, then evaluate titles/achievements. */
  function evaluateDeeds(): void {
    const d = state.deedStats;
    d.kills = state.killCount;
    d.tollIncome = Math.floor(state.tollIncomeTotal);
    d.contracts = state.contractsCompleted;
    d.tourists = state.touristsHosted;
    d.reputation = state.reputation;
    d.floors = state.floorsUnlocked + 1;
    d.combinations = state.combinations.length;
    d.loreCollected = state.loreCollection.length;
    d.dungeonLevel = state.dungeonLevel;
    for (const id of evaluateTitles(state.titles, d, state.time)) {
      const def = titleById(id);
      if (!def) continue;
      // First earned title is worn automatically; later ones wait for
      // setActiveTitle so the player's chosen epithet is not stolen.
      if (!state.titles.activeTitleId) state.titles.activeTitleId = id;
      const message = `The surface names the dungeon: ${def.epithet}. ${def.blurb}`;
      pushEvent('title_earned', message, ENTRANCE_ROOM_ID, { titleId: id });
      log(state, message, 'narrative');
      postVillageNotice(
        `Notice: the dungeon below is now called ${def.epithet}. Price your rooms accordingly.`,
      );
      storyletDue = true;
    }
    for (const id of evaluateAchievements(state.titles, d, state.time)) {
      const def = achievementById(id);
      if (!def) continue;
      const message = `Achievement: ${def.name}. ${def.blurb}`;
      pushEvent('achievement_earned', message, state.coreRoomId, { achievementId: id });
      log(state, message, 'system');
    }
  }

  /* ------------------------------ terrain ------------------------------ */

  function roomKindAtCell(floor: number, x: number, z: number): string | null {
    const room = state.rooms.find(
      (r) =>
        r.status === 'ready' &&
        r.kind !== 'tutorial' &&
        r.floor === floor &&
        roomCells(r).some((c) => c.x === x && c.z === z),
    );
    return room?.kind ?? null;
  }

  function roomAtCell(floor: number, x: number, z: number): Room | undefined {
    return state.rooms.find(
      (r) =>
        r.status === 'ready' &&
        r.kind !== 'tutorial' &&
        r.floor === floor &&
        roomCells(r).some((c) => c.x === x && c.z === z),
    );
  }

  /** Seed terrain in a room (anchor cell unless a cell is given). */
  function seedTerrainInRoom(
    room: Room,
    kind: TerrainKind,
    intensity = 1,
    cell?: { x: number; z: number },
    ttl?: number,
  ): void {
    const at = cell ?? { x: room.x, z: room.z };
    setTerrain(state.terrain, room.floor, at.x, at.z, kind, {
      intensity,
      roomId: room.id,
      ttl,
    });
  }

  /**
   * Room kinds reliably seed their signature terrain when excavation
   * completes or a room is repurposed, so elemental physics is
   * plannable instead of accidental: fungal caverns breathe spores,
   * mossy ruins seep water (lightning conducts through it), and
   * alchemy labs / torchlit halls / trap rooms slick the floor with
   * oil that fire will catch. Deterministic (no rng), intensity 1,
   * persistent while the room keeps its kind, and only into empty
   * cells — a discovery's hazard fire or grotto spores are never
   * overwritten. Returns a plain note for the log, or null.
   */
  function seedRoomKindTerrain(room: Room): string | null {
    const plan: Record<string, { kind: TerrainKind; cells: number; note: string }> = {
      fungal_cavern: {
        kind: 'spores',
        cells: 2,
        note: `Spores drift over the floor of ${room.name} — they sting intruders and catch fire.`,
      },
      mossy_ruins: {
        kind: 'water',
        cells: 2,
        note: `Water seeps across the floor of ${room.name} — lightning will conduct through it.`,
      },
      alchemy_lab: {
        kind: 'oil',
        cells: 1,
        note: `Oil slicks the floor of ${room.name} — fire will catch and spread here.`,
      },
      torchlit_hall: {
        kind: 'oil',
        cells: 1,
        note: `Lamp oil slicks the floor of ${room.name} — fire will catch and spread here.`,
      },
      trap_room: {
        kind: 'oil',
        cells: 1,
        note: `Oil slicks the floor of ${room.name} — sprung traps may ignite it.`,
      },
    };
    const entry = plan[room.kind];
    if (!entry) return null;
    const ordered = [
      { x: room.x, z: room.z },
      ...roomCells(room).filter((c) => c.x !== room.x || c.z !== room.z),
    ];
    let seeded = 0;
    for (const cell of ordered) {
      if (seeded >= entry.cells) break;
      if (terrainKindAt(state.terrain, room.floor, cell.x, cell.z) !== 'none') continue;
      seedTerrainInRoom(room, entry.kind, 1, cell, -1);
      seeded += 1;
    }
    return seeded > 0 ? entry.note : null;
  }

  /** Worst terrain path cost among a room's cells (1 = clear). */
  function roomTerrainCost(room: Room): number {
    let worst = 1;
    for (const cell of roomCells(room)) {
      worst = Math.max(
        worst,
        terrainPathCost(terrainKindAt(state.terrain, room.floor, cell.x, cell.z)),
      );
    }
    return worst;
  }

  /**
   * Terrain-aware BFS: Dijkstra over rooms where entering a room costs
   * its worst terrain pathCost (lava/fire rooms are avoided when any
   * alternative exists; a lava-only route still paths, at huge cost,
   * rather than stranding the party). Falls back to plain BFS shape.
   */
  function terrainAwarePath(fromId: string, toId: string): string[] {
    if (fromId === toId) return [];
    const dist = new Map<string, number>([[fromId, 0]]);
    const prev = new Map<string, string | null>([[fromId, null]]);
    const queue: Array<{ id: string; cost: number }> = [{ id: fromId, cost: 0 }];
    while (queue.length > 0) {
      queue.sort((a, b) => a.cost - b.cost);
      const current = queue.shift()!;
      if (current.cost > (dist.get(current.id) ?? Infinity)) continue;
      if (current.id === toId) break;
      const room = roomById(current.id);
      if (!room) continue;
      for (const next of adjacentReadyRooms(room)) {
        const cost = current.cost + Math.min(50, roomTerrainCost(next));
        if (cost < (dist.get(next.id) ?? Infinity)) {
          dist.set(next.id, cost);
          prev.set(next.id, current.id);
          queue.push({ id: next.id, cost });
        }
      }
    }
    if (!prev.has(toId)) return [];
    const path: string[] = [];
    let cursor: string | null = toId;
    while (cursor && cursor !== fromId) {
      path.unshift(cursor);
      cursor = prev.get(cursor) ?? null;
    }
    return path;
  }

  /** Cause label for terrain damage, for graveyard/grudges/titles. */
  function terrainCause(kind: TerrainKind): string {
    return kind === 'fire' || kind === 'lava'
      ? 'fire'
      : kind === 'spores'
        ? 'spores'
        : kind === 'steam'
          ? 'steam'
          : kind;
  }

  /**
   * Advance terrain 1s and apply standing damage to whoever is in a
   * damaging cell (intruders incl. guests/nemesis, monsters, and the
   * solo player adventurer). Inspector is immune. Fractional damage
   * accumulates on hp directly; kills route through the normal death
   * paths so graveyard/titles/nemesis grudges all see the cause.
   */
  function terrainBeat(): void {
    if (state.terrain.cells.length === 0) return;
    const events = tickTerrain(state.terrain, 1, {
      roomKindAt: roomKindAtCell,
      neighbors: (floor, x, z) =>
        [
          { floor, x, z: z - 1 },
          { floor, x: x + 1, z },
          { floor, x, z: z + 1 },
          { floor, x: x - 1, z },
        ].filter((c) => roomKindAtCell(c.floor, c.x, c.z) !== null),
      rng,
    });
    for (const event of events) {
      if (event.type !== 'damage' || !event.amount) continue;
      const room = roomAtCell(event.floor, event.x, event.z);
      if (!room) continue;
      const cause = terrainCause(event.kind);
      for (const intruder of [...aliveIntruders()]) {
        if (!intruder.alive || intruder.isInspector || intruder.roomId !== room.id) continue;
        // Only the cell they stand in burns them (pos rounds to a cell).
        if (Math.round(intruder.pos.x) !== event.x || Math.round(intruder.pos.z) !== event.z) {
          continue;
        }
        if (intruder.isGuest) {
          damageGuestIntruder(intruder, event.amount, cause);
        } else {
          intruder.hp -= event.amount;
          if (intruder.hp <= 0) killIntruder(intruder, cause);
        }
      }
      for (const monster of [...aliveMonsters()]) {
        if (!monster.alive || monster.roomId !== room.id) continue;
        if (Math.round(monster.pos.x) !== event.x || Math.round(monster.pos.z) !== event.z) {
          continue;
        }
        // Spore terrain does not hurt the dungeon's own fungal kin.
        if (event.kind === 'spores' && monster.species === 'spore_priest') continue;
        damageMonster(monster, event.amount, cause);
      }
      const adv = state.playerAdventurer;
      if (
        adv?.alive &&
        state.mode === 'adventurer' &&
        adv.roomId === room.id &&
        Math.round(adv.x) === event.x &&
        Math.round(adv.z) === event.z
      ) {
        damagePlayerAdventurer(event.amount, cause);
      }
    }
    // Fungal rooms seep spores; hazard vents scorch their room.
    for (const room of readyRooms()) {
      if (room.kind === 'fungal_cavern' && rng() < 0.25) {
        const cell = roomCells(room)[Math.floor(rng() * roomCells(room).length)];
        seedTerrainInRoom(room, 'spores', 1, cell);
      }
    }
  }

  /* ------------------------------ nemesis ------------------------------ */

  /** Normalize a kill cause into a grudge key. */
  function grudgeCause(cause: string, attacker?: Monster): string {
    if (attacker?.isFloorBoss || attacker?.boss) return 'boss';
    if (attacker) return attacker.species;
    if (cause.includes('trap')) return 'trap';
    if (cause.includes('spore')) return 'spores';
    if (cause.includes('fire') || cause === 'fire') return 'fire';
    if (cause.includes('hazard')) return 'hazard_vent';
    return cause.replace(/^the |^a /, '').replace(/\s+/g, '_');
  }

  /**
   * A fleeing survivor becomes the nemesis (first one only, after
   * discovery). Party-mates' deaths feed grudges via killIntruder.
   */
  function maybeCreateNemesis(survivor: Intruder): void {
    if (state.nemesis || !state.dungeonDiscovered) return;
    if (survivor.isVisitor || survivor.isInspector || survivor.isEnforcement || survivor.isGuest) {
      return;
    }
    state.nemesis = createNemesis(rng, survivor.name);
    state.nemesis.lastSeenAt = state.time;
    state.nemesis.nextRaidAfter = state.time + 600;
    // Whatever killed their party-mates is the first grudge.
    const deadMate = state.intruders.find(
      (i) => i.partyId === survivor.partyId && !i.alive && i.hp <= 0,
    );
    if (deadMate) state.nemesis = recordGrudge(state.nemesis, 'the_dungeon');
    const message =
      `${survivor.name} escapes, bleeding and memorizing. The village starts calling them ` +
      `${state.nemesis.name} ${state.nemesis.title}. The innkeeper keeps their room. They will be back.`;
    pushEvent('nemesis_created', message, ENTRANCE_ROOM_ID, { name: state.nemesis.name });
    log(state, message, 'narrative');
    postVillageNotice(
      `Warning: ${state.nemesis.name} ${state.nemesis.title} survived, and swore an oath at the inn. Oaths here get kept.`,
    );
    storyletDue = true;
  }

  /** Fold a finished nemesis raid outcome into state + deeds + notices. */
  function resolveNemesisOutcome(
    outcome: 'escaped' | 'wounded' | 'killed' | 'converted' | 'champion',
  ): void {
    const nemesis = state.nemesis;
    if (!nemesis) return;
    if (nemesis.status !== 'active') return;
    state.nemesis = onNemesisRaidOutcome(nemesis, outcome, state.time);
    if (outcome === 'killed' || outcome === 'converted' || outcome === 'champion') {
      state.deedStats.nemesisOutcomes += 1;
    }
    const line =
      outcome === 'converted'
        ? nemesisDialogue(state.nemesis, 'converted')
        : outcome === 'escaped' || outcome === 'wounded'
          ? nemesisDialogue(state.nemesis, 'fleeing')
          : outcome === 'champion'
            ? nemesisDialogue(state.nemesis, 'victory')
            : '';
    const message =
      outcome === 'killed'
        ? `${nemesis.name} ${nemesis.title} dies in the dungeon they could not leave alone. The inn finally rents the room.`
        : outcome === 'converted'
          ? `${nemesis.name} ${nemesis.title} stops fighting the dungeon and joins it. The village updates the board, slowly. "${line}"`
          : outcome === 'champion'
            ? `${nemesis.name} ${nemesis.title} takes the Concord's coin and title: champion against the dungeon. Personal, now with a seal. "${line}"`
            : `${nemesis.name} ${nemesis.title} escapes again (raid ${state.nemesis.raids}), carrying names out like loot. "${line}"`;
    pushEvent('nemesis_outcome', message, ENTRANCE_ROOM_ID, { outcome });
    log(state, message, 'narrative');
    postVillageNotice(`Notice: ${nemesis.name} ${nemesis.title} — ${outcome}.`);
    evaluateDeeds();
    storyletDue = true;
  }

  /**
   * Champion escalation: a nemesis who has escaped 5+ times, or who
   * faces a hated high-level dungeon, stops raiding for themselves
   * and leads an enforcement-flavoured raid instead.
   */
  function nemesisChampionDue(): boolean {
    const nemesis = state.nemesis;
    if (!nemesis) return false;
    if (nemesis.status !== 'active') return false;
    return (
      nemesis.escapes >= 5 ||
      (state.reputation <= -60 && state.dungeonLevel >= 5 && nemesis.escapes >= 2)
    );
  }

  /* ---------------------------- possession ----------------------------- */

  function bossRoomContext(): {
    boss: Monster | undefined;
    room: Room | undefined;
    intruders: Intruder[];
  } {
    const boss = aliveMonsters().find((m) => m.isFloorBoss && m.faction === 'dungeon');
    const room = boss ? roomById(boss.homeRoomId) : undefined;
    const intruders = room
      ? aliveIntruders().filter(
          (i) => i.roomId === room.id && !i.isInspector && !i.isVisitor && !i.isGuest,
        )
      : [];
    return { boss, room, intruders };
  }

  /** Refresh the derived possessionAvailable flag for the scene. */
  function refreshPossessionAvailability(): void {
    if (state.possession.active) {
      state.possessionAvailable = false;
      return;
    }
    const { boss, intruders } = bossRoomContext();
    state.possessionAvailable = canPossess({
      bossAlive: Boolean(boss),
      intrudersInBossRoom: intruders.map((i) => i.id),
      playerPresent: state.playerPresent,
      now: state.time,
      declinedUntil: state.possession.declinedUntil,
      alreadyActive: false,
    });
  }

  function endPossessionWith(reason: 'boss_dead' | 'party_dead' | 'timeout' | 'released'): void {
    if (!state.possession.active) return;
    const boss = state.monsters.find((m) => m.id === state.possession.bossMonsterId);
    state.possession = endPossession(state.possession, reason, state.time);
    state.possessionAvailable = false;
    const message =
      reason === 'boss_dead'
        ? `The boss falls. The Core is thrown back into cold stone. Possession ends.`
        : reason === 'party_dead'
          ? `The locked-in party is dead. ${boss?.name ?? 'The boss'} shakes off the Core's grip and settles, pleased and fed.`
          : reason === 'timeout'
            ? `The Core drifts loose. ${boss?.name ?? 'The boss'} fights on alone, and does not miss it.`
            : `The Core lets go. ${boss?.name ?? 'The boss'} returns to its own instincts, which were never gentle.`;
    pushEvent('possession_ended', message, state.coreRoomId, { reason });
    log(state, message, 'event');
    refreshPossessionAvailability();
  }

  /** Per-substep possession upkeep: locks prune, end reasons fire. */
  function possessionBeat(): void {
    if (!state.possession.active) {
      refreshPossessionAvailability();
      return;
    }
    state.possession = updatePossessionLocks(state.possession, aliveIntruders());
    const boss = state.monsters.find((m) => m.id === state.possession.bossMonsterId);
    const reason = possessionEndReason(state.possession, {
      bossAlive: Boolean(boss?.alive),
      intruders: aliveIntruders(),
      now: state.time,
    });
    if (reason) endPossessionWith(reason);
  }

  /* ------------------------- adventurer / guests ------------------------ */

  // Adventurer speeds/ranges are world units (metres); engine positions
  // are grid units and one cell is 6m, so convert by /6 (min melee reach
  // keeps room-scale combat usable).
  const GRID_PER_METRE = 1 / 6;

  function entrancePos(): { x: number; z: number } {
    const entrance = roomById(ENTRANCE_ROOM_ID)!;
    return { x: entrance.x, z: entrance.z - 0.3 }; // inside the entrance cell
  }

  function placeAdventurerAtEntrance(): void {
    const adv = state.playerAdventurer;
    if (!adv) return;
    const pos = entrancePos();
    adv.x = pos.x;
    adv.z = pos.z;
    adv.floor = 0;
    adv.roomId = ENTRANCE_ROOM_ID;
  }

  /** Damage the solo adventurer; death records meta + respawns in village. */
  function damagePlayerAdventurer(amount: number, cause: string): void {
    const adv = state.playerAdventurer;
    if (!adv?.alive || state.mode !== 'adventurer') return;
    const run = state.adventurerRun;
    let remaining = Math.max(0, amount - adventurerStats(adv).armor * 0.5);
    if (run && run.shield > 0 && state.time < run.shieldUntil) {
      const absorbed = Math.min(run.shield, remaining);
      run.shield -= absorbed;
      remaining -= absorbed;
    }
    adv.hp -= remaining;
    if (adv.hp > 0) return;
    adv.hp = 0;
    adv.alive = false;
    state.adventurerMeta = recordAdventurerDeath(state.adventurerMeta, adv);
    state.village = recordVictim(state.village, adv.name, cause, state.time);
    const message = `${adv.name} dies (${cause}). ${state.village.name} raises another stone — and sends another fool.`;
    pushEvent('adventurer_died', message, adv.roomId ?? ENTRANCE_ROOM_ID, { cause });
    log(state, message, 'combat');
    // Death -> a fresh adventurer walks in from the village.
    state.playerAdventurer = rollRespawn(adv, rng, state.village.name);
    state.adventurerMeta = recordRaidStart(state.adventurerMeta);
    if (state.adventurerRun) {
      state.adventurerRun.outcome = 'dead';
      state.adventurerRun.shield = 0;
      state.adventurerRun.attackCooldownUntil = 0;
      state.adventurerRun.abilityCooldownUntil = 0;
    }
    placeAdventurerAtEntrance();
    pushEvent(
      'adventurer_respawned',
      `${state.playerAdventurer.name} the ${state.playerAdventurer.classId} arrives from ${state.village.name}.`,
      ENTRANCE_ROOM_ID,
    );
  }

  /** Guest bodies are intruders; damage bypasses kill rewards/deeds. */
  function damageGuestIntruder(intruder: Intruder, amount: number, cause: string): void {
    if (!intruder.alive) return;
    const guest = state.guestAdventurers.find((g) => g.intruderId === intruder.id);
    let remaining = amount;
    if (guest && guest.shield > 0 && state.time < guest.shieldUntil) {
      const absorbed = Math.min(guest.shield, remaining);
      guest.shield -= absorbed;
      remaining -= absorbed;
    }
    intruder.hp -= remaining;
    if (intruder.hp <= 0) {
      intruder.hp = 0;
      intruder.alive = false;
      intruder.emotionalState = 'dead';
      intruder.path = [];
      const message = `${intruder.name} (guest) falls (${cause}). The host dungeon keeps the body; the guest may rejoin.`;
      pushEvent('guest_died', message, intruder.roomId, { guestId: intruder.guestId ?? '' });
      log(state, message, 'combat');
      refreshRoomLocks();
    }
  }

  /**
   * Validate + apply an arc-teleport landing for a body (solo
   * adventurer, guest, possessed boss). Rules: finite target, same
   * floor (stairs change floors), within blink range, landing inside
   * a ready non-tutorial room that is the current room or graph-
   * adjacent to it (doors matter; walls are not skipped), and inside
   * the boss room while possessed. Returns an error message or null.
   */
  function bodyTeleportError(
    pos: { x: number; z: number },
    floor: number,
    roomId: string | null,
    target: { x: number; z: number; floor: number },
    stayInRoomId?: string | null,
  ): string | null {
    if (
      !Number.isFinite(target.x) ||
      !Number.isFinite(target.z) ||
      !Number.isFinite(target.floor)
    ) {
      return 'The arc fizzles — no landing there.';
    }
    if (Math.round(target.floor) !== floor) return 'Take the stairs to change floors.';
    if (Math.hypot(target.x - pos.x, target.z - pos.z) > BODY_TELEPORT_MAX_GRID) {
      return 'Too far to blink — aim closer.';
    }
    const room = roomAtPos(target, floor);
    if (!room) return 'No floor there — aim into a room.';
    if (stayInRoomId && room.id !== stayInRoomId) {
      return 'Sealed — the boss stays in its room until the fight ends.';
    }
    if (roomId && room.id !== roomId) {
      const current = roomById(roomId);
      const adjacent = current ? adjacentReadyRooms(current).some((r) => r.id === room.id) : false;
      if (!adjacent) return 'Doors still matter — blink into this room or the next.';
      if (state.resonance.gatekeeper.mode === 'locked' && room.kind === 'entrance') {
        return 'The entrance gate is locked shut.';
      }
    }
    return null;
  }

  /**
   * Shared adventurer/guest combat step: move (clamped to dungeon
   * rooms), attack nearest monster in reach (or the core), ability.
   * `body` abstracts playerAdventurer vs guest intruder.
   */
  function adventurerCombatStep(opts: {
    name: string;
    classId: AdventurerClassId;
    level: number;
    gearTier: number;
    pos: { x: number; z: number };
    floor: number;
    roomId: string | null;
    input: AdventurerInput;
    dt: number;
    attackReadyAt: number;
    abilityReadyAt: number;
    onKill: (monster: Monster) => void;
    onHealSelf: (amount: number) => void;
    onShield: (amount: number, duration: number) => void;
    isPlayer: boolean;
  }): { attackReadyAt: number; abilityReadyAt: number; message: string } {
    const stats = statsForClass(opts.classId, opts.level, opts.gearTier);
    const dt = clamp(Number.isFinite(opts.dt) ? opts.dt : 0, 0, 1);
    let message = '';
    // Movement, clamped so feet stay inside a ready room on this floor
    // (stair rooms share anchors: stepping onto a stair anchor crosses).
    if (dt > 0) {
      const step = stepAdventurerMovement(
        { x: opts.pos.x, z: opts.pos.z },
        opts.input,
        dt,
        stats.speed * GRID_PER_METRE,
      );
      const candidate = { x: step.x, z: step.z };
      const room = roomAtPos(candidate, opts.floor);
      if (room) {
        opts.pos.x = candidate.x;
        opts.pos.z = candidate.z;
      } else {
        // Slide along one axis if the diagonal leaves the dungeon.
        const xOnly = roomAtPos({ x: candidate.x, z: opts.pos.z }, opts.floor);
        const zOnly = roomAtPos({ x: opts.pos.x, z: candidate.z }, opts.floor);
        if (xOnly) opts.pos.x = candidate.x;
        else if (zOnly) opts.pos.z = candidate.z;
      }
    }
    const room = roomAtPos(opts.pos, opts.floor);
    const roomId = room?.id ?? opts.roomId;
    const reach = Math.max(0.65, stats.range * GRID_PER_METRE);
    const prey = aliveMonsters()
      .filter((m) => m.roomId === roomId && m.faction === 'dungeon')
      .sort(
        (a, b) =>
          Math.hypot(a.pos.x - opts.pos.x, a.pos.z - opts.pos.z) -
          Math.hypot(b.pos.x - opts.pos.x, b.pos.z - opts.pos.z),
      )[0];
    let attackReadyAt = opts.attackReadyAt;
    let abilityReadyAt = opts.abilityReadyAt;
    if (opts.input.attack && state.time >= attackReadyAt) {
      attackReadyAt = state.time + stats.attackCooldown;
      if (prey && Math.hypot(prey.pos.x - opts.pos.x, prey.pos.z - opts.pos.z) <= reach + 0.6) {
        const result = resolveAdventurerAttack(
          {
            classId: opts.classId,
            level: opts.level,
            gearTier: opts.gearTier,
            alive: true,
            name: opts.name,
          },
          { hp: prey.hp },
          rng,
        );
        message = result.message;
        if (result.damage > 0) {
          const wasAlive = prey.alive;
          damageMonster(prey, result.damage, `slain by ${opts.name}`);
          if (wasAlive && !prey.alive) opts.onKill(prey);
        }
      } else if (roomId === state.coreRoomId) {
        // Striking the core: solo victory / guest core damage.
        const dmg = Math.max(1, Math.round(stats.damage));
        if (opts.isPlayer) {
          state.coreHp = Math.max(1, state.coreHp - dmg);
          message = `${opts.name} strikes the core for ${dmg}! It cracks, singing.`;
          pushEvent('core_attack', message, state.coreRoomId);
          log(state, message, 'combat');
          adventurerVictory();
        } else {
          state.coreHp -= dmg;
          message = `${opts.name} strikes the core for ${dmg}! Core HP ${Math.max(0, Math.round(state.coreHp))}.`;
          pushEvent('core_attack', message, state.coreRoomId);
          log(state, message, 'combat');
        }
      } else {
        message = `${opts.name} swings at the dark. Nothing obliges.`;
      }
    }
    if (opts.input.ability && state.time >= abilityReadyAt && room) {
      const effect = resolveAdventurerAbility({
        id: 'body',
        name: opts.name,
        classId: opts.classId,
        hp: 1,
        maxHp: 1,
        level: opts.level,
        gearTier: opts.gearTier,
        x: opts.pos.x,
        z: opts.pos.z,
        floor: opts.floor,
        roomId,
        alive: true,
        kills: 0,
        gold: 0,
        lookSeed: 0,
        villageName: null,
      });
      abilityReadyAt = state.time + effect.cooldown;
      message = `${opts.name}: ${effect.label}. ${effect.message}`;
      const radius = Math.max(0.8, effect.radius * GRID_PER_METRE);
      if (effect.kind === 'cleave' || effect.kind === 'fireball') {
        const targets = aliveMonsters()
          .filter(
            (m) =>
              m.roomId === roomId &&
              m.faction === 'dungeon' &&
              Math.hypot(m.pos.x - opts.pos.x, m.pos.z - opts.pos.z) <= radius + 0.6,
          )
          .slice(0, effect.maxTargets > 0 ? effect.maxTargets : 99);
        for (const target of targets) {
          const wasAlive = target.alive;
          damageMonster(target, effect.damage, `slain by ${opts.name}`);
          if (wasAlive && !target.alive) opts.onKill(target);
        }
        if (effect.terrainHint === 'ignite') {
          // player/guest fireball always ignites its cell
          seedTerrainInRoom(room, 'fire', 2, {
            x: Math.round(opts.pos.x),
            z: Math.round(opts.pos.z),
          });
          message += ' The floor catches!';
        }
      } else if (effect.kind === 'disarm') {
        if (room.traps > 0 && rng() < effect.chance) {
          room.traps -= 1;
          message += ` A trap in ${room.name} clicks, harmless (${room.traps} left).`;
          pushEvent('trap_disarmed', message, room.id);
        } else {
          message += room.traps > 0 ? ' The wire slips away.' : ' No trap here to disarm.';
        }
      } else if (effect.kind === 'heal') {
        opts.onHealSelf(effect.heal);
        // Nearby allies: guests + solo adventurer in the room.
        for (const guest of state.guestAdventurers) {
          const body = state.intruders.find((i) => i.id === guest.intruderId && i.alive);
          if (body && body.roomId === roomId) {
            body.hp = Math.min(body.maxHp, body.hp + effect.heal);
          }
        }
        const adv = state.playerAdventurer;
        if (adv?.alive && adv.roomId === roomId && !opts.isPlayer) {
          adv.hp = Math.min(adv.maxHp, adv.hp + effect.heal);
        }
      } else if (effect.kind === 'taunt_shield') {
        opts.onShield(effect.shield, effect.duration);
        for (const monster of aliveMonsters().filter((m) => m.roomId === roomId)) {
          monster.command = 'guard';
        }
      }
      log(state, message, 'combat');
    }
    return { attackReadyAt, abilityReadyAt, message };
  }

  /** Solo adventurer reached and struck the core: raid won. */
  function adventurerVictory(): void {
    const adv = state.playerAdventurer;
    if (!adv || state.mode !== 'adventurer') return;
    state.adventurerMeta = recordAdventurerVictory(state.adventurerMeta, adv);
    if (state.adventurerRun) {
      state.adventurerRun.active = false;
      state.adventurerRun.outcome = 'victory';
    }
    state.mode = 'dungeon';
    const message =
      `${adv.name} cracks the core and walks out bleeding, rich in story. ` +
      `Victories: ${state.adventurerMeta.victories}. The dungeon reforms in the dark, and remembers the face.`;
    pushEvent('adventurer_victory', message, state.coreRoomId);
    log(state, message, 'ending');
    postVillageNotice(
      `Notice: ${adv.name} beat the dungeon and lived. Drinks are on the hill. The innkeeper is doing arithmetic.`,
    );
    // The core reforms for dungeon play; the raid was a raid, not an ending.
    state.coreHp = Math.max(state.coreHp, Math.ceil(state.coreMaxHp / 2));
  }

  /**
   * AI-dungeon autopilot while the player raids on foot: periodically
   * arm traps, command monsters toward the adventurer, seed terrain —
   * scaled by dungeon level. Simple, legible, no mana economy.
   */
  function aiDungeonBeat(): void {
    const run = state.adventurerRun;
    const adv = state.playerAdventurer;
    if (!run?.active || !adv?.alive || state.mode !== 'adventurer') return;
    if (state.time < run.aiNextAt) return;
    run.aiNextAt = state.time + Math.max(6, 16 - state.dungeonLevel);
    const roll = rng();
    const advRoom = adv.roomId ? roomById(adv.roomId) : undefined;
    if (roll < 0.4) {
      // Arm traps ahead of the adventurer.
      const candidates = readyRooms().filter(
        (r) => r.traps > 0 && r.kind !== 'entrance' && r.kind !== 'tutorial',
      );
      const room = candidates[Math.floor(rng() * candidates.length)];
      if (room) {
        room.trapArmed = true;
        room.trapCooldownUntil = Math.min(room.trapCooldownUntil, state.time);
        log(
          state,
          `Somewhere in ${room.name}, traps re-arm with small iron clicks. The dungeon is awake.`,
          'event',
        );
      }
    } else if (roll < 0.75) {
      for (const monster of aliveMonsters().filter((m) => m.faction === 'dungeon')) {
        if (!monster.isFloorBoss) monster.command = 'hunt';
      }
      log(
        state,
        'The dungeon whispers. Every monster turns, as one, toward the intruder. The torch notices first.',
        'event',
      );
    } else if (advRoom && advRoom.kind !== 'entrance') {
      const kind: TerrainKind =
        advRoom.kind === 'fungal_cavern' ? 'spores' : state.dungeonLevel >= 3 ? 'fire' : 'oil';
      seedTerrainInRoom(advRoom, kind, 1, { x: Math.round(adv.x), z: Math.round(adv.z) });
      log(
        state,
        `The floor of ${advRoom.name} changes its mind (${kind}). Stone is allowed.`,
        'event',
      );
    }
  }

  /** Trap check when a guest/player body enters a room. */
  function bodyEnterRoomTrap(
    room: Room,
    hurt: (dmg: number, cause: string) => void,
    body?: Intruder,
  ): void {
    if (body && sparedByMercy(body)) return; // host mercy: traps stay silent
    if (
      room.trapArmed === false ||
      !(room.traps > 0 || room.kind === 'trap_room') ||
      state.time < room.trapCooldownUntil
    ) {
      return;
    }
    room.trapCooldownUntil = state.time + 8;
    const dmg =
      6 +
      3 * room.traps +
      (state.dungeonLevel - 1) +
      prestigeTier(state, 'trap_masterwork') +
      Math.floor(rng() * 5);
    pushEvent('trap_triggered', `Traps bite in ${room.name} for ${dmg}.`, room.id);
    log(state, `Traps in ${room.name} bite for ${dmg}.`, 'combat');
    // Traps interact with floor terrain reliably enough to plan
    // around: sparks usually ignite an oil/spore slick, and a sprung
    // trap on bare stone often leaves oil behind for the next spark.
    const anchorTerrain = terrainKindAt(state.terrain, room.floor, room.x, room.z);
    if ((anchorTerrain === 'oil' || anchorTerrain === 'spores') && rng() < 0.65) {
      seedTerrainInRoom(room, 'fire', 1);
      log(state, `Sparks catch the ${anchorTerrain} in ${room.name}; the floor ignites!`, 'combat');
    } else if (anchorTerrain === 'none' && rng() < 0.5) {
      seedTerrainInRoom(room, 'oil', 1);
      log(
        state,
        `The trap in ${room.name} spills oil across the floor — fire will catch here now.`,
        'combat',
      );
    }
    hurt(dmg, 'traps');
  }

  /* ------------- ten-improvements helper systems ------------- */

  /** Apply a reputation event; guild.standing mirrors reputation. */
  function gainReputation(eventKey: string): void {
    const before = state.reputation;
    state.reputation = applyReputation(state.reputation, eventKey);
    state.guild.standing = state.reputation;
    if (state.reputation !== before) {
      const message =
        `${reputationChangeText(state.reputation - before, eventKey)} ` +
        `(now ${state.reputation}). ${reputationLabel(state.reputation)}`;
      pushEvent('reputation', message, ENTRANCE_ROOM_ID, { reputation: state.reputation });
      log(state, message, 'event');
    }
  }

  function setReputation(value: number): void {
    state.reputation = clampReputation(value);
    state.guild.standing = state.reputation;
  }

  /** Progress active contracts of a kind; pay out completions. */
  function progressContracts(kind: string, amount: number): void {
    state.contracts = state.contracts.map((contract) => {
      if (contract.kind !== kind || contract.status !== 'active') return contract;
      const next = progressContract(contract, amount, state.time);
      if (next.status === 'complete') {
        state.mana += next.rewardDp;
        state.contractsCompleted += 1;
        gainReputation('contract_complete');
        const message =
          `Contract fulfilled: ${next.title}. The Concord pays ${next.rewardDp} mana, counted twice, ` +
          'and stamps the ledger. +10 reputation: contract fulfilled.';
        pushEvent('contract_complete', message, ENTRANCE_ROOM_ID, { contractId: next.id });
        log(state, message, 'system');
        postVillageNotice(
          `Contract fulfilled: ${next.title}. The Concord pays. It always pays. That is the threat and the comfort.`,
        );
        refreshVillage();
        storyletDue = true;
      }
      return next;
    });
  }

  /** Refresh contract offers when none are open and standing allows. */
  function refreshContractOffers(): void {
    const open = state.contracts.some((c) => c.status === 'offered' || c.status === 'active');
    // Expire stale offers.
    state.contracts = state.contracts.map((c) =>
      (c.status === 'offered' || c.status === 'active') && state.time > c.expiresAt
        ? { ...c, status: 'expired' as const }
        : c,
    );
    if (open || !state.dungeonDiscovered) return;
    const offers = offerContracts(
      state.reputation,
      state.dungeonLevel,
      state.time,
      state.seed + Math.floor(state.time / 600),
    );
    if (offers.length > 0) {
      state.contracts.push(...offers);
      pushEvent(
        'contract_offered',
        `The Concord posts ${offers.length} contract(s) at the threshold: ` +
          offers.map((o) => o.title).join('; ') +
          '. Accept from the ledger (stat screen lists them; guildAction/acceptContract).',
        ENTRANCE_ROOM_ID,
      );
      log(state, `Guild contracts offered: ${offers.map((o) => o.title).join('; ')}.`, 'system');
      postVillageNotice(`Contracts posted: ${offers.map((o) => o.title).join('; ')}.`);
    }
  }

  /** Spawn harmless visitors (tourists/pilgrims) who tour and leave. */
  function spawnVisitors(count: number, kind: 'tourist' | 'pilgrim', tollEach: number): void {
    const entrance = roomById(ENTRANCE_ROOM_ID)!;
    const partyId = nextId('party');
    const shown = Math.min(count, 8); // bodies shown; tolls count everyone
    for (let i = 0; i < shown; i++) {
      const visitor = makeIntruder({
        name:
          kind === 'tourist'
            ? ['Sightseer', 'Day-Tripper', 'Sketch Artist', 'Honeymooner'][i % 4] +
              ` ${Math.floor(rng() * 90 + 10)}`
            : ['Pilgrim', 'Acolyte', 'Bell-Ringer', 'Penitent'][i % 4] +
              ` ${Math.floor(rng() * 90 + 10)}`,
        role: kind === 'tourist' ? 'Tourist' : 'Pilgrim',
        partyId,
        hp: 18,
        fear: 5,
        greed: 0,
        goal: 'explore',
      });
      visitor.isVisitor = true;
      visitor.origin = 'village';
      visitor.partyRole = 'fighter';
      visitor.partyName = kind === 'tourist' ? 'Threshold Tours' : 'Pilgrims of the Deep';
      visitor.pos = { x: entrance.x + (i - shown / 2) * 0.2, z: entrance.z - 0.8 };
      // Tour: entrance -> core chamber view -> back out (goal explore,
      // path to core room, then intruderGoal sends visitors home).
      visitor.path = bfsPath(ENTRANCE_ROOM_ID, state.coreRoomId);
      state.intruders.push(visitor);
    }
    const toll = count * tollEach;
    if (toll > 0) {
      state.mana += toll;
      state.tollIncomeTotal += toll;
      progressContracts('toll_quota', toll);
    }
    state.touristsHosted += count;
    progressContracts('escort_tourists', count);
    log(
      state,
      `${count} ${kind === 'tourist' ? 'tourists' : 'pilgrims'} walk down from ${state.village.name}.`,
      'event',
    );
    refreshVillage();
  }

  /** Fire a world event's core effect (events.ts scheduler decides when). */
  function fireWorldEvent(kind: WorldEventKind): void {
    const def = worldEventDef(kind);
    const scale = eventScale(kind, state.dungeonLevel);
    state.eventsSeen.push(kind);
    state.pacing = noteEvent(state.pacing, state.time);
    pushEvent('world_event', `${def.title}.`, ENTRANCE_ROOM_ID, { kind });
    storyletDue = true;
    if (kind === 'rival_raid') {
      const rooms = readyRooms().filter(
        (r) => r.kind !== 'entrance' && r.kind !== 'tutorial' && r.id !== state.coreRoomId,
      );
      const breach = rooms[Math.floor(rng() * rooms.length)] ?? roomById(state.coreRoomId)!;
      breach.contested = true;
      const raiders = Math.round(scale.raiders ?? 3);
      const before = state.monsters.length;
      for (let i = 0; i < Math.ceil(raiders / 2); i++) spawnRivalMonsters(breach);
      for (const m of state.monsters.slice(before)) {
        m.hp += (scale.threatBonus ?? 0) * 4;
        m.maxHp += (scale.threatBonus ?? 0) * 4;
      }
      log(
        state,
        `Rival raid. ${raiders} servants of a neighboring core pour through the breach in ${breach.name}, hungry and uninvited.`,
        'combat',
      );
    } else if (kind === 'earthquake') {
      const candidates = readyRooms().filter(
        (r) =>
          r.kind !== 'entrance' &&
          r.kind !== 'tutorial' &&
          r.id !== state.coreRoomId &&
          !r.isBossRoom,
      );
      const affected = Math.min(candidates.length, Math.round(scale.roomsAffected ?? 1));
      for (let i = 0; i < affected; i++) {
        const room = candidates[Math.floor(rng() * candidates.length)];
        if (!room) break;
        if (rng() < (scale.mineralChance ?? 0.3)) {
          if (!room.tags.includes('mineral')) room.tags.push('mineral');
          room.discovery = room.discovery ?? 'minerals';
          log(
            state,
            `The earthquake cracks ${room.name} open. Minerals glint in the wound like teeth.`,
            'event',
          );
        } else {
          room.traps = Math.max(0, room.traps - 1);
          log(
            state,
            `The earthquake shakes ${room.name}: dust, rubble, one trap fewer. The hill clears its throat.`,
            'event',
          );
        }
        pushEvent('earthquake', `Earthquake in ${room.name}.`, room.id);
      }
      if (affected === 0)
        log(state, 'The hill shudders. Cups rattle in the inn. The dungeon holds.', 'event');
    } else if (kind === 'festival') {
      state.festivalUntil = state.time + def.durationSeconds;
      festivalPostponements = 0;
      const profile = currentArrivalProfile();
      const tourists = Math.max(
        2,
        Math.round((scale.tourists ?? 8) * Math.min(1.6, profile.festivalWeight)),
      );
      spawnVisitors(tourists, 'tourist', Math.round(scale.toll ?? 3));
      gainReputation('festival_hosted');
      log(
        state,
        `Surface festival. ${tourists} tourists queue at the threshold, tolls in hand, children on shoulders. The innkeeper smiles with all her teeth.`,
        'event',
      );
    } else if (kind === 'merchant') {
      state.merchantOffers = merchantStock(state.dungeonLevel, state.seed + Math.floor(state.time));
      state.merchantUntil = state.time + def.durationSeconds;
      log(
        state,
        'A wandering merchant unrolls a pack at the entrance: ' +
          state.merchantOffers.map((o) => o.label).join('; ') +
          '. Buy via the ledger/merchantBuy before they move on.',
        'event',
      );
    } else if (kind === 'pilgrims') {
      const count = Math.round(scale.count ?? 4);
      spawnVisitors(count, 'pilgrim', 1);
      gainReputation('pilgrim_hosted');
      log(
        state,
        `${count} pilgrims descend to contemplate the core. They leave offerings, and take nothing. The monsters watch, confused.`,
        'event',
      );
    } else if (kind === 'mana_storm') {
      state.manaStormUntil = state.time + def.durationSeconds;
      state.mana += 15;
      log(
        state,
        'A mana storm breaks over the hill. The dungeon glows twice as bright. Every party for miles will notice, and some will come.',
        'event',
      );
    }
  }

  /** Pacing + events + ecology upkeep, run ~1x/sec of sim time. */
  function systemsBeat(): void {
    refreshVillage();
    evaluateDeeds();
    aiDungeonBeat();
    // Calendar whisper on season/phase change (surface clock).
    const cal = calendarAt(state.time);
    const calKey = `${cal.season}:${cal.phase}`;
    if (lastCalendarKey && calKey !== lastCalendarKey && state.dungeonDiscovered) {
      const profile = currentArrivalProfile();
      const message = `Day ${cal.day}, ${cal.season}, ${cal.phase} over ${state.village.name}. ${profile.note}`;
      pushEvent('calendar', message, ENTRANCE_ROOM_ID, {
        season: cal.season,
        phase: cal.phase,
        day: cal.day,
      });
      log(state, message, 'narrative');
    }
    lastCalendarKey = calKey;
    // Nemesis raid scheduling (shouldRaid gates cooldown + level).
    if (
      state.dungeonDiscovered &&
      state.mode === 'dungeon' &&
      state.nemesis &&
      shouldRaid(state.nemesis, state.time, state.dungeonLevel) &&
      !aliveIntruders().some((i) => i.isNemesis) &&
      state.time - lastArrivalAt >= 20
    ) {
      if (spawnNemesisParty()) lastArrivalAt = state.time;
    }
    // Guidance whispers (first ten minutes).
    const defenseCount =
      state.rooms.reduce((sum, r) => sum + r.traps, 0) +
      state.monsters.filter((m) => m.alive && m.faction === 'dungeon').length;
    const beat = guidanceFor({
      manaSpentTotal: state.manaSpentTotal,
      roomsBuilt: state.stats.built,
      trapsPlaced: state.rooms.reduce((sum, r) => sum + r.traps, 0),
      monstersSpawned: state.monsters.filter((m) => m.faction === 'dungeon').length,
      dungeonDiscovered: state.dungeonDiscovered,
      firstPartyArrived: state.pacing.firstPartyArrived,
      fired: state.pacing.guidanceFired,
    });
    if (beat) {
      state.pacing = {
        ...state.pacing,
        guidanceFired: [...state.pacing.guidanceFired, beat.id],
      };
      pushEvent('guidance', beat.text, state.coreRoomId, { beatId: beat.id });
      log(state, beat.text, 'narrative');
    }
    // Early economy: never discovered-and-defenseless through poverty.
    if (!state.pacing.guidanceFired.includes('economy_grant')) {
      const check = earlyEconomyCheck({
        mana: state.mana,
        dp: state.dp,
        manaSpentTotal: state.manaSpentTotal,
        defenseCount,
      });
      if (check.message && (check.grantMana > 0 || check.grantDp > 0)) {
        state.mana += check.grantMana;
        state.mana += check.grantDp;
        state.pacing = {
          ...state.pacing,
          guidanceFired: [...state.pacing.guidanceFired, 'economy_grant'],
        };
        pushEvent('guidance', check.message, state.coreRoomId, { beatId: 'economy_grant' });
        log(state, check.message, 'narrative');
      }
    }
    // First party guarantee: bounded wait after discovery. Arm the
    // clock here too, so a loaded/pre-discovered dungeon (old save,
    // fixture) still gets its guaranteed first party.
    if (
      state.dungeonDiscovered &&
      !state.pacing.firstPartyArrived &&
      state.pacing.firstPartyDeadline === null
    ) {
      state.pacing = onDiscovered(state.pacing, state.time);
    }
    if (firstPartyDue(state.pacing, state.time) && spawnParty()) {
      lastArrivalAt = state.time;
    }
    // No dead stretch: ambient beat after 90 quiet seconds.
    if (ambientDue(state.pacing, state.time, state.dungeonDiscovered)) {
      const ambient = pickAmbientBeat(state.pacing, state.seed);
      state.pacing = noteAmbient(state.pacing, state.time);
      if (ambient.kind === 'mana_surge') state.mana += 5;
      if (ambient.kind === 'visitor') state.mana += 2;
      pushEvent('ambient', ambient.text, state.coreRoomId, { kind: ambient.kind });
      log(state, ambient.text, 'narrative');
    }
    // World events: omen, then event; scheduler keeps bounds/cooldowns.
    if (state.dungeonDiscovered) {
      const omen = dueOmen(state.worldEvents, state.time);
      if (omen) {
        const def = worldEventDef(omen);
        pushEvent('world_event_omen', def.omen, ENTRANCE_ROOM_ID, { kind: omen });
        log(state, def.omen, 'narrative');
        state.worldEvents = { ...state.worldEvents, omenAnnounced: true };
      }
      if (state.worldEvents.omenKind === null && state.time >= state.worldEvents.nextEventAt) {
        state.worldEvents = scheduleNextEvent(
          state.worldEvents,
          state.time,
          state.dungeonLevel,
          rng,
        );
      }
      let due = dueEvent(state.worldEvents, state.time);
      // Festivals prefer summer/daylight: postpone a few times rather
      // than holding a bunting party in a winter midnight.
      if (
        due === 'festival' &&
        currentArrivalProfile().festivalWeight < 0.55 &&
        festivalPostponements < 3
      ) {
        festivalPostponements += 1;
        state.worldEvents = {
          ...state.worldEvents,
          nextEventAt: state.worldEvents.nextEventAt + 180,
          omenAt: state.worldEvents.omenAt + 180,
        };
        log(
          state,
          `${state.village.name} looks at the sky and postpones the festival. The innkeeper keeps the deposits. Sensible people.`,
          'event',
        );
        due = null;
      }
      if (due) {
        fireWorldEvent(due);
        state.worldEvents = scheduleNextEvent(
          state.worldEvents,
          state.time,
          state.dungeonLevel,
          rng,
        );
      }
    }
    // Guild memory decays; contract offers refresh.
    state.guildMemory = decayGuildMemory(state.guildMemory, 1);
    refreshContractOffers();
    // Tourist trickle for a reputable dungeon (festival aside).
    if (
      state.dungeonDiscovered &&
      state.time >= state.festivalUntil &&
      stepCount % 1200 === 0 &&
      state.reputation >= 10
    ) {
      const visit = touristVisit(state.reputation, state.dungeonLevel);
      const scaled = Math.round(
        visit.count * currentArrivalProfile().touristWeight * monumentTouristFactor(state),
      );
      if (scaled > 0) {
        spawnVisitors(scaled, 'tourist', visit.tollPerTourist);
        gainReputation('tourist_happy');
        log(state, `Tourists descend. ${visit.label}`, 'event');
      }
    }
  }

  /* ----------------- story, gate, guild, tutorial ----------------- */

  /** Guild rule detection thresholds (see GUILD_RULES in story.ts). */
  const GUILD_TUNING = {
    wayOpenLockedSeconds: 90,
    tollContinuousSeconds: 180,
    tollIncomeCapDp: 60,
    enforcementCooldownSeconds: 180,
    gateManipulateSeconds: 45,
  };

  /**
   * Fire milestone beats whose conditions now hold. Called from notify
   * and at substep end, so digs, discoveries, and kills are caught
   * wherever they happen. Beats fire once (story.ts).
   */
  function checkStoryMilestones(): void {
    if (state.stats.built > 0) fireStoryBeat(state, 'first_dig');
    if (state.discoveredElements.length > 0) fireStoryBeat(state, 'first_discovery');
    if (state.killCount >= 1) fireStoryBeat(state, 'first_kill');
    if (state.killCount >= 10) fireStoryBeat(state, 'kills_10');
    if (state.killCount >= 15) fireStoryBeat(state, 'kills_15');
  }

  /** Hint/discovery beats for a mana-spent transition from `before`. */
  function checkManaGateBeats(before: number): void {
    const after = state.manaSpentTotal;
    if (before < 40 && after >= 40) fireStoryBeat(state, 'mana_hint_40');
    if (before < 55 && after >= 55) fireStoryBeat(state, 'mana_hint_55');
    if (before < 62 && after >= 62) fireStoryBeat(state, 'mana_hint_62');
    if (before < DISCOVERY_MANA_GATE && after >= DISCOVERY_MANA_GATE) {
      state.dungeonDiscovered = true;
      state.pacing = onDiscovered(state.pacing, state.time);
      addMemoryTag(state, 'dungeon_discovered');
      const message =
        'The dungeon is discovered: 67 mana spent, and the surface has found the hill. Word travels. Parties will come now, with debts and torches.';
      pushEvent('dungeon_discovered', message, ENTRANCE_ROOM_ID, {
        manaSpentTotal: Math.round(after),
      });
      log(state, message, 'system');
      fireStoryBeat(state, 'dungeon_discovered');
      storyletDue = true;
    }
  }

  /**
   * The single mana-deduction path: every build/trap/spawn/reshape/
   * combine/verb/manipulate cost goes through here so manaSpentTotal
   * (and the 67 gate) can never be bypassed. Tutorial practice never
   * calls this.
   */
  /**
   * Re-derive the boss gate for the next floor. required flips true
   * when the level gate is met with no boss room designated (event +
   * story beat once per floor); designating a boss room satisfies it.
   */
  function updateBossGate(): void {
    const gate = state.bossGate;
    gate.nextFloor = state.floorsUnlocked + 1;
    const wasRequired = gate.required;
    gate.required = !gate.bossRoomId && state.dungeonLevel >= levelRequiredForFloor(gate.nextFloor);
    if (gate.required && !wasRequired) {
      const message =
        `Dungeon level ${state.dungeonLevel}: the way down to floor ${gate.nextFloor + 1} ` +
        'is ready to open, but first an imposing boss room must guard the stair. ' +
        `Designate a room of ${BOSS_ROOM_MIN_CELLS}+ cells on floor ${state.floorsUnlocked + 1} as the boss room.`;
      pushEvent('boss_gate_required', message, state.coreRoomId, {
        nextFloor: gate.nextFloor,
        dungeonLevel: state.dungeonLevel,
      });
      log(state, message, 'system');
      fireStoryBeat(state, 'boss_gate');
      storyletDue = true;
    }
  }

  /** Dungeon level-up: event, whisper, story beat, boss-gate check. */
  function checkDungeonLevel(): void {
    const level = dungeonLevelForManaSpent(state.manaSpentTotal);
    if (level <= state.dungeonLevel) {
      state.dungeonLevel = level;
      return;
    }
    state.dungeonLevel = level;
    const message =
      `The dungeon deepens to level ${level}. Above, a clerk re-grades it in red ink: ` +
      `parties will now arrive at threat level ${level} (${threatScaling(level).gear}).`;
    pushEvent('dungeon_level_up', message, state.coreRoomId, { dungeonLevel: level });
    log(state, message, 'system');
    fireStoryBeat(state, 'dungeon_level_up');
    storyletDue = true;
    updateBossGate();
  }

  function spendMana(amount: number): void {
    if (amount <= 0) return;
    const before = state.manaSpentTotal;
    state.mana -= amount;
    state.manaSpentTotal += amount;
    checkManaGateBeats(before);
    checkDungeonLevel();
  }

  const TUTORIAL_STATIONS = ['dig', 'absorb', 'trap', 'speak', 'stat_screen', 'manipulate'];

  /** Mark a tutorial station; completion pays nothing (no mana/emission impact). */
  function markTutorialStation(stationId: string): boolean {
    if (!TUTORIAL_STATIONS.includes(stationId)) return false;
    if (state.tutorial.stations[stationId]) return false;
    state.tutorial.stations[stationId] = true;
    if (!state.tutorial.completed && TUTORIAL_STATIONS.every((id) => state.tutorial.stations[id])) {
      state.tutorial.completed = true;
      state.tutorial.active = false;
      pushEvent(
        'tutorial_complete',
        'Tutorial complete: the practice alcove approves.',
        TUTORIAL_ROOM_ID,
      );
      log(state, 'Tutorial complete: every station practiced.', 'system');
      fireStoryBeat(state, 'tutorial_complete');
    }
    return true;
  }

  /**
   * Record a guild rule breach. Only detected after the inspector has
   * laid out the rules. First breach ever = formal warning; any
   * further breach (any rule) dispatches enforcement, subject to the
   * post-repel cooldown and one team at a time.
   */
  function registerBreach(ruleId: string, detail: string): void {
    if (!state.guild.rulesKnown || state.gameOver) return;
    const rule = GUILD_RULES.find((r) => r.id === ruleId);
    const title = rule?.title ?? ruleId;
    const hadWarning = state.guild.warnings.length > 0;
    state.guild.breaches.push(ruleId);
    if (!state.guild.warnings.includes(ruleId)) state.guild.warnings.push(ruleId);
    gainReputation(
      ruleId === 'fleeing_mercy'
        ? 'fleeing_killed'
        : ruleId === 'envoy_sanctity'
          ? 'envoy_harmed'
          : 'rule_breach',
    );
    addMemoryTag(state, `guild_breach_${ruleId}`);
    if (!hadWarning) {
      const message =
        `${GUILD_NAME} formally warns the dungeon: "${title}" broken — ${detail} Maud's seal, Maud's hand. ` +
        'Once is an education. Twice is a decision. She does not write that part. She does not have to.';
      pushEvent('guild_warning', message, ENTRANCE_ROOM_ID, { ruleId });
      log(state, message, 'system');
      fireStoryBeat(state, 'first_warning');
      storyletDue = true;
      return;
    }
    const message = `${GUILD_NAME} records another breach: "${title}" — ${detail}`;
    pushEvent('guild_breach', message, ENTRANCE_ROOM_ID, { ruleId });
    log(state, message, 'system');
    storyletDue = true;
    if (!state.guild.enforcementActive && state.time >= enforcementCooldownUntil) {
      spawnEnforcementTeam(ruleId);
    } else if (state.guild.enforcementActive) {
      log(
        state,
        'The enforcement team is already in the dungeon. Above them, the Concord takes notes and sharpens pencils.',
        'system',
      );
    } else {
      log(
        state,
        `The Concord is still regrouping; enforcement cannot return for ${Math.ceil(enforcementCooldownUntil - state.time)}s. This breach is filed. Filed things in Maud's office do not get forgotten. They get scheduled.`,
        'system',
      );
    }
  }

  /** Track gate mode episodes for way_open / toll_limit detection. */
  function noteGateMode(): void {
    const gate = state.resonance.gatekeeper;
    const active = gate.mode !== 'open' && state.time < gate.until;
    if (active && gate.mode === 'locked') {
      if (gateLockedSince === null) {
        gateLockedSince = state.time;
        wayOpenBreachThisLock = false;
      }
    } else {
      gateLockedSince = null;
      wayOpenBreachThisLock = false;
    }
    if (active && gate.mode === 'tolled') {
      if (gateTolledSince === null) {
        gateTolledSince = state.time;
        tollDpThisEpisode = 0;
        tollBreachThisEpisode = false;
      }
    } else {
      gateTolledSince = null;
      tollDpThisEpisode = 0;
      tollBreachThisEpisode = false;
    }
  }

  /** Collect toll mana, tracking the per-episode total for toll_limit. */
  function collectToll(dp: number): void {
    if (dp <= 0) return;
    state.mana += dp;
    state.tollIncomeTotal += dp;
    progressContracts('toll_quota', dp);
    // Fair tolling earns standing repeatedly: +toll_fair per 50 mana of
    // lifetime toll income (was once-ever, which starved the legal path).
    if (Math.floor(state.tollIncomeTotal / 50) > Math.floor((state.tollIncomeTotal - dp) / 50)) {
      gainReputation('toll_fair');
    }
    noteGateMode();
    if (gateTolledSince !== null) {
      tollDpThisEpisode += dp;
      if (tollDpThisEpisode > GUILD_TUNING.tollIncomeCapDp && !tollBreachThisEpisode) {
        tollBreachThisEpisode = true;
        registerBreach(
          'toll_limit',
          `the threshold collected ${tollDpThisEpisode} mana in one tolling stretch (limit ${GUILD_TUNING.tollIncomeCapDp}).`,
        );
      }
    }
  }

  /** Per-substep guild timers: continuous lock/toll rule detection. */
  function guildTimers(): void {
    noteGateMode();
    if (!state.guild.rulesKnown) return;
    if (
      gateLockedSince !== null &&
      !wayOpenBreachThisLock &&
      state.time - gateLockedSince > GUILD_TUNING.wayOpenLockedSeconds
    ) {
      wayOpenBreachThisLock = true;
      registerBreach(
        'way_open',
        `the entrance gate stayed locked for over ${GUILD_TUNING.wayOpenLockedSeconds} seconds.`,
      );
    }
    if (
      gateTolledSince !== null &&
      !tollBreachThisEpisode &&
      state.time - gateTolledSince > GUILD_TUNING.tollContinuousSeconds
    ) {
      tollBreachThisEpisode = true;
      registerBreach(
        'toll_limit',
        `the threshold stayed tolled for over ${GUILD_TUNING.tollContinuousSeconds} seconds.`,
      );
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
  const resAtLeast = (vectorId: string, band: 'attuned' | 'obsessed') =>
    bandAtLeast(resValue(vectorId), band);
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
      const whisper =
        defn.whispers[result.newBand] ?? `The dungeon notices: ${defn.label.toLowerCase()}…`;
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
      const message =
        'The dungeon dreams of Bouncing Spore-Boulders: try combining an explosive spore, iron, and a slime core.';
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

  const {
    roomById,
    readyRooms,
    aliveIntruders,
    aliveMonsters,
    roomCells,
    adjacentReadyRooms,
    roomDepths,
    deepestAdventurer,
    roomEditableInternal,
    graphDistances,
    bfsPath,
    roomAtPos,
    offsetFor,
    headingToward,
    moveToward,
  } = createRoomGraph(() => state);

  /**
   * Refresh derived Room.locked/lockReason from current adventurer
   * positions. Called whenever positions may have changed (notify,
   * getState, room entry, deaths, departures, arrivals, builds).
   * Emits room_locked / room_unlocked on transitions.
   */
  function refreshRoomLocks(): void {
    // Standing in a room marks it visited forever (dig-undo guard).
    for (const intruder of aliveIntruders()) {
      const room = roomById(intruder.roomId);
      if (room) room.visited = true;
    }
    // One BFS for the whole refresh; per-room depth queries made this
    // quadratic in room count and it runs on every notify/getState.
    const depths = roomDepths();
    const precomputed = { depths, deepest: deepestAdventurer(depths) };
    for (const room of state.rooms) {
      const { editable, reason } = roomEditableInternal(room, precomputed);
      // Excavating rooms are uneditable but not adventurer-locked.
      const locked =
        room.kind === 'entrance' || room.kind === 'tutorial'
          ? true
          : room.status !== 'excavating' && !editable;
      if (locked !== room.locked) {
        room.locked = locked;
        if (locked) {
          room.lockReason = reason;
          pushEvent('room_locked', `${room.name} is locked against editing: ${reason}`, room.id);
          log(state, `${room.name} locks against editing. ${reason}`, 'system');
        } else {
          delete room.lockReason;
          pushEvent('room_unlocked', `${room.name} is editable again.`, room.id);
          log(state, `${room.name} is editable again — the adventurers have moved on.`, 'system');
        }
        storyletDue = true;
      } else if (locked) {
        room.lockReason = reason;
      } else {
        delete room.lockReason;
      }
    }
  }

  /* --------------------- undo + cheap experimentation --------------------- */

  /**
   * Cheap-experimentation window: until the first party arrives,
   * repurposing rooms and removing traps are free, so early layout
   * mistakes cost nothing. Once adventurers have seen the dungeon,
   * reshaping costs as usual.
   */
  function experimentationFree(): boolean {
    return !state.pacing.firstPartyArrived && state.killCount === 0;
  }

  interface DiscoverySnapshot {
    mana: number;
    dp: number;
    threat: number;
    inventory: Map<string, number>;
    blueprints: string[];
    affinities: Record<AffinityKey, number>;
    discoveredElements: string[];
    memoryTags: string[];
    discoveries: number;
    terrainKeys: Set<string>;
    monsterIds: Set<string>;
  }

  function snapshotForDiscovery(): DiscoverySnapshot {
    return {
      mana: state.mana,
      dp: state.dp,
      threat: state.threat,
      inventory: new Map(state.inventory.map((i) => [i.id, i.count])),
      blueprints: [...state.blueprints],
      affinities: { ...state.affinities },
      discoveredElements: [...state.discoveredElements],
      memoryTags: [...state.memoryTags],
      discoveries: state.stats.discoveries,
      terrainKeys: new Set(state.terrain.cells.map((c) => `${c.floor},${c.x},${c.z}`)),
      monsterIds: new Set(state.monsters.map((m) => m.id)),
    };
  }

  function discoveryDeltaSince(before: DiscoverySnapshot): DiscoveryDelta {
    const inventory: Array<{ id: string; count: number }> = [];
    for (const item of state.inventory) {
      const gained = item.count - (before.inventory.get(item.id) ?? 0);
      if (gained > 0) inventory.push({ id: item.id, count: gained });
    }
    const affinities: Partial<Record<AffinityKey, number>> = {};
    for (const key of Object.keys(state.affinities) as AffinityKey[]) {
      const gained = state.affinities[key] - before.affinities[key];
      if (gained !== 0) affinities[key] = gained;
    }
    return {
      mana: state.mana - before.mana,
      dp: state.dp - before.dp,
      threat: state.threat - before.threat,
      inventory,
      blueprints: state.blueprints.filter((b) => !before.blueprints.includes(b)),
      affinities,
      discoveredElements: state.discoveredElements.filter(
        (e) => !before.discoveredElements.includes(e),
      ),
      memoryTags: state.memoryTags.filter((t) => !before.memoryTags.includes(t)),
      discoveries: state.stats.discoveries - before.discoveries,
      terrainKeys: state.terrain.cells
        .map((c) => `${c.floor},${c.x},${c.z}`)
        .filter((k) => !before.terrainKeys.has(k)),
      rivalMonsterIds: state.monsters.filter((m) => !before.monsterIds.has(m.id)).map((m) => m.id),
    };
  }

  /** Why undo is unavailable right now, or null when it is available. */
  function undoBlockReason(): string | null {
    if (state.gameOver) return 'The game is over — undo cannot unshatter the Core.';
    if (!lastDig) return 'Nothing to undo — dig a room first, then undo it while it is empty.';
    const room = roomById(lastDig.roomId);
    if (!room) return 'That room is already gone.';
    if (room.visited) {
      return `${room.name} has been visited by adventurers — what they have seen cannot be undug.`;
    }
    if (aliveIntruders().some((i) => i.roomId === room.id)) {
      return `Adventurers are standing in ${room.name} — it cannot be undug under them.`;
    }
    if (state.monsters.some((m) => m.alive && (m.roomId === room.id || m.homeRoomId === room.id))) {
      return `A monster lives in ${room.name} — move or lose it before undoing the dig.`;
    }
    if (room.traps > 0) return `${room.name} holds traps — remove them before undoing the dig.`;
    if (state.droppedItems.some((d) => d.roomId === room.id && !d.collected)) {
      return `Something lies dropped in ${room.name} — collect it before undoing the dig.`;
    }
    if (room.isBossRoom || room.stairToFloor !== undefined) {
      return `${room.name} guards a stair — boss rooms cannot be undug.`;
    }
    if (room.contested) {
      return `${room.name} is contested by the rival dungeon — claim it first.`;
    }
    // Discovery/level crossings are one-way: undoing them would let
    // players farm the gate. The dig that crossed stays dug.
    if (!lastDig.discoveredBefore && state.dungeonDiscovered) {
      return 'That dig got the dungeon discovered — the surface knows the hill now, and cannot unknow it.';
    }
    if (state.dungeonLevel > lastDig.levelBefore) {
      return `That dig deepened the dungeon to level ${state.dungeonLevel} — levels do not roll back.`;
    }
    // Removing the room must not strand other rooms (dug onward from
    // it, or the Core beyond it).
    const reachable = new Set<string>([ENTRANCE_ROOM_ID]);
    const queue = [ENTRANCE_ROOM_ID];
    while (queue.length > 0) {
      const current = roomById(queue.shift()!);
      if (!current) continue;
      for (const next of adjacentReadyRooms(current)) {
        if (next.id === room.id || reachable.has(next.id)) continue;
        reachable.add(next.id);
        queue.push(next.id);
      }
    }
    const stranded = state.rooms.filter(
      (r) =>
        r.id !== room.id && r.kind !== 'tutorial' && r.status === 'ready' && !reachable.has(r.id),
    );
    if (stranded.length > 0) {
      return `${room.name} now connects onward to ${stranded[0].name} — undo the deeper dig first.`;
    }
    // Discovery loot must still be here to claw back.
    const delta = lastDig.discoveryDelta;
    if (delta) {
      for (const gained of delta.inventory) {
        const held = state.inventory.find((i) => i.id === gained.id)?.count ?? 0;
        if (held < gained.count) {
          return `The discovery loot from ${room.name} is already spent or absorbed — the dig stands.`;
        }
      }
    }
    return null;
  }

  function undoInfoInternal(): UndoInfo {
    const room = lastDig ? roomById(lastDig.roomId) : undefined;
    const reason = undoBlockReason();
    return {
      available: reason === null,
      reason:
        reason ??
        `Undo the dig of ${room?.name ?? 'the last room'} — full refund, rock closes over it.`,
      roomId: room?.id,
      roomName: room?.name,
      manaRefund: lastDig?.manaCost ?? 0,
      dpRefund: lastDig?.dpCost ?? 0,
    };
  }

  function undoLastDigInternal(): ActionResult {
    const reason = undoBlockReason();
    if (reason || !lastDig) return fail(reason ?? 'Nothing to undo.');
    const record = lastDig;
    const room = roomById(record.roomId)!;
    const roomName = room.name;
    // Claw back excavation discovery gains first (anti-farming).
    const delta = record.discoveryDelta;
    if (delta) {
      state.mana -= delta.mana;
      state.mana -= delta.dp;
      state.threat = clamp(state.threat - delta.threat, 0, 100);
      for (const gained of delta.inventory) {
        const item = state.inventory.find((i) => i.id === gained.id);
        if (item) item.count -= gained.count;
      }
      state.inventory = state.inventory.filter((i) => i.count > 0);
      state.blueprints = state.blueprints.filter((b) => !delta.blueprints.includes(b));
      for (const [key, gained] of Object.entries(delta.affinities)) {
        state.affinities[key as AffinityKey] -= gained ?? 0;
      }
      state.discoveredElements = state.discoveredElements.filter(
        (e) => !delta.discoveredElements.includes(e),
      );
      state.memoryTags = state.memoryTags.filter((t) => !delta.memoryTags.includes(t));
      state.stats.discoveries -= delta.discoveries;
      const terrainKeys = new Set(delta.terrainKeys);
      state.terrain.cells = state.terrain.cells.filter(
        (c) => !terrainKeys.has(`${c.floor},${c.x},${c.z}`),
      );
      state.monsters = state.monsters.filter((m) => !delta.rivalMonsterIds.includes(m.id));
    }
    // Roll back build-time gains and mana-spent accounting.
    state.affinities[record.affinity] = Math.min(
      state.affinities[record.affinity],
      record.affinityBefore,
    );
    state.discoveredElements = state.discoveredElements.filter((e) =>
      record.discoveredElementsBefore.includes(e),
    );
    state.stats.built = record.statsBuiltBefore;
    state.stats.elementsDiscovered = state.discoveredElements.length;
    state.manaSpentTotal = record.manaSpentBefore;
    state.dungeonLevel = dungeonLevelForManaSpent(state.manaSpentTotal);
    state.mana += record.manaCost;
    state.mana += record.dpCost;
    state.rooms = state.rooms.filter((r) => r.id !== room.id);
    state.terrain.cells = state.terrain.cells.filter((c) => c.roomId !== room.id);
    lastDig = null;
    // Core reseats in the farthest remaining room (usually back where
    // it was before the undone dig).
    if (state.coreRoomId === room.id) {
      state.coreRoomId = record.coreRoomIdBefore;
      const restored = roomById(record.coreRoomIdBefore);
      if (restored && restored.kind !== 'stairwell') {
        restored.baseName = restored.name === 'Core Chamber' ? restored.baseName : restored.name;
        restored.kind = 'core_chamber';
        restored.name = 'Core Chamber';
        if (!restored.tags.includes('core')) restored.tags.push('core');
        if (!restored.tags.includes('crystal')) restored.tags.push('crystal');
      }
    }
    relocateCore();
    const message =
      `Undug: ${roomName} closes back into rock. ` +
      `+${record.manaCost} mana / +${record.dpCost} mana refunded.`;
    log(state, message, 'build');
    pushEvent('dig_undone', message, state.coreRoomId, {
      manaRefund: record.manaCost,
      dpRefund: record.dpCost,
    });
    notify();
    return ok(message);
  }

  /**
   * Core relocation: whenever excavation completes, the core moves to
   * the ready room with the greatest depth from the entrance (across floors)
   * (tie: most recently built). Entrance and tutorial are never
   * targets; unreachable rooms are never targets, so an
   * entrance-to-core path always exists. The vacated room becomes a
   * generic chamber with contents preserved.
   */
  function relocateCore(): void {
    // Maximum depth across floors (floor stride included), so the
    // core always ends up on the deepest floor, farthest from the
    // entrance. Tie: most recently built.
    const depths = roomDepths();
    let target: Room | undefined;
    let bestDist = -1;
    let bestOrder = -1;
    for (const room of readyRooms()) {
      if (room.kind === 'entrance' || room.kind === 'tutorial') continue;
      const dist = depths.get(room.id);
      if (dist === undefined) continue;
      const order = room.builtOrder ?? 0;
      if (dist > bestDist || (dist === bestDist && order > bestOrder)) {
        target = room;
        bestDist = dist;
        bestOrder = order;
      }
    }
    if (!target || target.id === state.coreRoomId) return;
    const from = roomById(state.coreRoomId);
    const fromId = state.coreRoomId;
    if (from) {
      if (from.kind !== 'stairwell') {
        from.kind = 'chamber';
        from.name = from.baseName ?? 'Vacated Chamber';
      }
      from.baseName = undefined;
      from.tags = from.tags.filter((t) => t !== 'core' && t !== 'crystal');
      if (!from.tags.includes('vacated')) from.tags.push('vacated');
    }
    if (target.kind !== 'stairwell') {
      target.baseName = target.name;
      target.kind = 'core_chamber';
      target.name = 'Core Chamber';
    }
    if (!target.tags.includes('core')) target.tags.push('core');
    if (!target.tags.includes('crystal')) target.tags.push('crystal');
    state.coreRoomId = target.id;
    const message =
      `The core moves deeper: from ${from?.name ?? fromId} (${fromId}) to the farthest room, ` +
      `${target.baseName} (${target.id}), now the Core Chamber.`;
    pushEvent('core_moved', message, target.id, {
      fromRoomId: fromId,
      toRoomId: target.id,
      distance: bestDist % DEPTH_FLOOR_STRIDE,
      floor: target.floor,
    });
    log(state, message, 'system');
    fireStoryBeat(state, 'core_moved_first');
    // Adventurers re-path to the new core room (stale-path check also
    // catches this; clearing makes party cohesion regroup at once).
    for (const intruder of aliveIntruders()) {
      if (intruder.goal === 'core') intruder.path = [];
    }
    storyletDue = true;
  }

  function maybeDropPlot(intruder: Intruder): void {
    if (intruder.isInspector) return;
    if (rng() >= PLOT_DROP_CHANCE) return;
    const usedTitles = new Set([
      ...state.droppedItems.map((d) => d.plotTitle),
      ...state.loreCollection.map((l) => l.title),
    ]);
    const fragment = pickPlotFragment(usedTitles, state.dungeonLevel, state.killCount, rng());
    const drop: DroppedItem = {
      id: nextId('drop'),
      name: fragment.name,
      roomId: intruder.roomId,
      floor: intruder.floor,
      pos: { ...intruder.pos },
      plotTitle: fragment.title,
      plotText: fragment.text,
      partyName: intruder.partyName,
      partyThreat: intruder.threatLevel,
      partyStrength: intruder.partyStrength,
      collected: false,
    };
    // Some drops are letters home, addressed to the dungeon's title.
    if (rng() < LETTER_SHARE_OF_DROPS) {
      const letter = generateLetter(rng, {
        title: activeTitle(state.titles)?.epithet,
        villageName: state.village.name,
        nemesisName: state.nemesis?.name,
        recentDeed: `${intruder.name} died (${intruder.partyName})`,
        roomName: roomById(intruder.roomId)?.name,
      });
      drop.name = 'Sealed Letter';
      drop.letterSubject = letter.subject;
      drop.letterBody = letter.body;
      drop.plotTitle = letter.subject;
      drop.plotText = letter.body;
    }
    state.droppedItems.push(drop);
    const room = roomById(intruder.roomId);
    const message =
      `${intruder.name} dropped ${fragment.name} in ${room?.name ?? 'the dark'}: ` +
      `"${fragment.title}" (${intruder.partyName}, threat ${intruder.threatLevel}, ` +
      `strength ${intruder.partyStrength}). Click it to read.`;
    pushEvent('plot_drop', message, intruder.roomId, {
      dropId: drop.id,
      partyThreat: drop.partyThreat,
      partyStrength: drop.partyStrength,
    });
    log(state, message, 'event');
  }

  /* ---------------- spare the fleeing (mercy.ts) ---------------- */
  const sparedByMercy = (i: Intruder): boolean => isMercySpared(state, i);

  /** First fleeing party teaches the command; stance auto-marks. */
  function noteFleeing(intruder: Intruder): void {
    if (intruder.isInspector || intruder.isVisitor) return;
    if (state.mercy.stance) intruder.mercySpared = true;
    if (!state.mercy.guidanceShown) {
      state.mercy.guidanceShown = true;
      const message =
        `${intruder.partyName} is fleeing! Press Z (or click them, or use the VR wheel) ` +
        'to order every defense to spare the fleeing — monsters break off, traps stay ' +
        'silent, the gate opens. Shift+Z toggles the standing Mercy stance. ' +
        'Already-burning ground takes no orders.';
      pushEvent('mercy_guidance', message, intruder.roomId);
      log(state, message, 'system');
    }
  }

  /** Mark fleeing adventurers spared; open gate; release lock-in. */
  function applyMercyOrder(partyId?: string): Intruder[] {
    const fleeing = aliveIntruders().filter(
      (i) =>
        !i.isInspector &&
        !i.isVisitor &&
        (i.goal === 'flee' ||
          (i.isGuest &&
            (i.hp <= i.maxHp / 2 ||
              i.roomId === ENTRANCE_ROOM_ID ||
              i.roomId === TUNNEL_ROOM_ID))) &&
        (!partyId || i.partyId === partyId),
    );
    for (const i of fleeing) {
      i.mercySpared = true;
      i.marked = false;
      if (i.isGuest) i.goal = 'flee';
    }
    state.mercy.orderUntil = state.time + MERCY_ORDER_SECONDS;
    // The gate opens for them: no lock, no toll.
    const gate = state.resonance.gatekeeper;
    if (gate.mode !== 'open') {
      gate.mode = 'open';
      gate.until = 0;
    }
    // Possession lock-in releases spared intruders.
    if (state.possession.active) {
      const sparedIds = new Set(fleeing.map((i) => i.id));
      state.possession.lockedIntruderIds = state.possession.lockedIntruderIds.filter(
        (id) => !sparedIds.has(id),
      );
    }
    return fleeing;
  }

  function killIntruder(intruder: Intruder, cause: string, attacker?: Monster): void {
    if (intruder.isGuest) {
      damageGuestIntruder(intruder, intruder.hp + 999, cause);
      return;
    }
    const wasFleeing = intruder.goal === 'flee';
    if (wasFleeing && !intruder.isEnforcement && !intruder.isInspector) {
      state.deedStats.fleeingKills += 1;
    }
    if (cause === 'fire' || cause.includes('fire') || cause.includes('burn')) {
      state.deedStats.fireKills += 1;
    }
    if (cause.includes('spore') || attacker?.species === 'spore_priest') {
      state.deedStats.sporeKills += 1;
    }
    if (!intruder.isInspector) {
      state.village = recordVictim(
        state.village,
        intruder.name ?? 'Unknown Delver',
        cause,
        state.time,
      );
    }
    // Nemesis bookkeeping: their own death, or a grudge for a mate.
    if (intruder.isNemesis) {
      resolveNemesisOutcome('killed');
    } else if (
      state.nemesis?.status === 'active' &&
      aliveIntruders().some((i) => i.isNemesis && i.partyId === intruder.partyId)
    ) {
      state.nemesis = recordGrudge(state.nemesis, grudgeCause(cause, attacker));
    }
    intruder.alive = false;
    intruder.hp = 0;
    intruder.emotionalState = 'dead';
    intruder.path = [];
    state.stats.kills += 1;
    state.killCount += 1;
    // Rewards scale with the dead party's threat level.
    const scaling = threatScaling(intruder.threatLevel);
    state.mana += scaling.rewardMana;
    state.mana += scaling.rewardDp;
    state.infamy += 4;
    state.threat = clamp(state.threat + 3, 0, 100);
    addToInventory('corpse');
    // Noticed resonance biases what the dead drop toward your obsessions.
    // Higher-threat parties carry better gear into the loot pool.
    const lootPool = [
      'gold_coins',
      'loot_sack',
      'scrap_iron',
      'bone',
      'torch',
      'potion_vial',
      ...(intruder.threatLevel >= 3 ? ['gem', 'vault_key'] : []),
      ...(intruder.threatLevel >= 5 ? ['relic', 'mana_crystal'] : []),
      ...lootBiasItems(state.resonance),
    ];
    addToInventory(lootPool[Math.floor(rng() * lootPool.length)]);
    gainAffinity(state, 'Blood_Slaughter', 4);
    addMemoryTag(state, 'blood_in_the_halls');
    discoverElements(state, KILL_INTRUDER_DISCOVERIES, 'what the dead leave behind');
    log(
      state,
      `${intruder.name} died (${cause}). The dungeon absorbs what remains: +${scaling.rewardMana} mana, +${scaling.rewardDp} mana.`,
      'combat',
    );
    pushEvent('kill', `${intruder.name} died (${cause}).`, intruder.roomId);
    maybeDropPlot(intruder);
    refreshRoomLocks();
    storyletDue = true;
    checkStoryMilestones();
    // Guild law: killing the fleeing is a breach (enforcement
    // combatants sent to destroy the core are exempt).
    if (wasFleeing && !intruder.isEnforcement && !intruder.isInspector) {
      registerBreach('fleeing_mercy', `${intruder.name} was killed while fleeing (${cause}).`);
    }
    // Guild memory: survivors report what killed their party-mate.
    const survivors = state.intruders.some(
      (i) => i.alive && i.partyId === intruder.partyId && !i.isVisitor,
    );
    if (survivors && !intruder.isEnforcement && !intruder.isInspector && !intruder.isVisitor) {
      state.guildMemory = recordPartyReport(
        state.guildMemory,
        {
          trapKinds: cause === 'traps' ? ['spike_trap'] : undefined,
          monsterSpecies: attacker ? [attacker.species] : undefined,
          elements:
            cause.includes('spore') || attacker?.species === 'spore_priest' ? ['spore'] : undefined,
          boss: attacker?.boss || attacker?.isFloorBoss ? true : undefined,
        },
        state.time,
      );
    }
    if (intruder.isVisitor) gainReputation('tourist_harmed');
    // Party wipe: every member dead (not fled) counts as a deed.
    const partyMembers = state.intruders.filter((i) => i.partyId === intruder.partyId);
    if (
      partyMembers.length >= 3 &&
      partyMembers.every((i) => !i.alive && i.hp <= 0) &&
      !intruder.isVisitor &&
      !intruder.isInspector
    ) {
      state.deedStats.partyWipes += 1;
      log(state, `${intruder.partyName} is wiped out to the last adventurer.`, 'combat');
    }
    evaluateDeeds();
    state.pacing = noteEvent(state.pacing, state.time);
    checkPartyMorale(intruder.partyId);
    checkEnforcementRepelled();
    maybeSpawnInspector();
  }

  /**
   * Party morale: a party breaks and flees when more than half its
   * members are dead, or its leader is dead and it has taken losses.
   */
  function checkPartyMorale(partyId: string): void {
    if (!partyId) return;
    const members = state.intruders.filter((i) => i.partyId === partyId);
    if (members.length <= 1) return;
    const dead = members.filter((i) => !i.alive && i.hp <= 0).length;
    const leaderDead = members.some((i) => i.isPartyLeader && !i.alive && i.hp <= 0);
    const leader = members.find((m) => m.isPartyLeader && m.alive);
    const aura = leader
      ? roleAbilities(leader.partyRole ?? 'leader', leader.threatLevel).moraleAura
      : 0;
    const broken = dead > members.length / 2 + aura * 2 || (leaderDead && dead >= 2);
    if (!broken) return;
    for (const member of members) {
      if (!member.alive || member.goal === 'flee' || member.isInspector) continue;
      member.goal = 'flee';
      member.path = [];
      member.fear = clamp(member.fear + 30, 0, 100);
      member.emotionalState = 'terrified';
      log(
        state,
        `${member.name}'s party breaks. Boots, dropped torches, running for the entrance!`,
        'event',
      );
      pushEvent(
        'fleeing',
        `${member.name} flees with the broken party, not looking back. Looking back is how you fall.`,
        member.roomId,
      );
      noteFleeing(member);
    }
  }

  /** Enforcement team fully dead or fled: consequences + cooldown. */
  function checkEnforcementRepelled(): void {
    if (!state.guild.enforcementActive) return;
    const team = state.intruders.filter((i) => i.isEnforcement);
    if (team.length === 0 || team.some((i) => i.alive)) return;
    state.guild.enforcementActive = false;
    state.guild.enforcementRepelled += 1;
    // Mercy withdrawal: a fleeing enforcement team spared by order
    // counts as repelled with NO reputation hit (and no salvage).
    const mercyWithdrawal = team.length > 0 && team.every((i) => i.hp > 0 && i.mercySpared);
    if (!mercyWithdrawal) {
      gainReputation('enforcement_repelled');
      state.threat = clamp(state.threat + 15, 0, 100);
      state.infamy += 10;
      state.mana += 40;
      state.mana += 25;
    }
    enforcementCooldownUntil = state.time + GUILD_TUNING.enforcementCooldownSeconds;
    addMemoryTag(state, 'enforcement_repelled');
    const message = mercyWithdrawal
      ? "The Concord enforcement team withdraws, alive, under the dungeon's mercy. " +
        'Counted as repelled; no reputation hit. Maud will hear of this. Maud hears of everything; this, she will underline.'
      : 'The Concord enforcement team is repelled. The stone keeps their gear. Salvage: +40 mana, +25 mana. ' +
        `Guild reputation falls to ${state.reputation}; threat rises. ` +
        `Enforcement cannot return for ${GUILD_TUNING.enforcementCooldownSeconds}s.`;
    pushEvent('guild_enforcement_repelled', message, ENTRANCE_ROOM_ID, {
      enforcementRepelled: state.guild.enforcementRepelled,
    });
    log(state, message, 'system');
    fireStoryBeat(state, 'enforcement_repelled');
    storyletDue = true;
  }

  /** At 20 kills, exactly once, the inspector comes to call. */
  function maybeSpawnInspector(): void {
    if (state.killCount < INSPECTOR_KILL_THRESHOLD) return;
    if (state.guild.inspectorVisited || state.guild.inspectorPresent) return;
    if (state.gameOver) return;
    spawnInspector();
  }

  function repelIntruder(intruder: Intruder, reason: string, spared: boolean): void {
    intruder.alive = false;
    intruder.path = [];
    if (intruder.isNemesis) {
      const wounded = intruder.hp < intruder.maxHp * 0.5;
      resolveNemesisOutcome(
        nemesisChampionDue() && !wounded ? 'champion' : wounded ? 'wounded' : 'escaped',
      );
    } else if (!spared || intruder.goal === 'flee') {
      maybeCreateNemesis(intruder);
    }
    if (spared && !state.intruders.some((i) => i.alive && i.partyId === intruder.partyId)) {
      state.deedStats.sparedParties += 1;
    }
    if (intruder.isVisitor) {
      log(
        state,
        `${intruder.name} leaves happy, telling everyone. The innkeeper charges for the story's first hearing.`,
        'event',
      );
      pushEvent(
        'intruder_left',
        `${intruder.name} leaves happy, unbitten, already exaggerating.`,
        intruder.roomId,
      );
      refreshRoomLocks();
      return;
    }
    state.stats.intrudersRepelled += 1;
    if (spared) {
      state.stats.spared += 1;
      // Reputation once per spared party, not per head. Fleeing
      // enforcement withdraws without a reputation hit or bonus.
      if (!intruder.isEnforcement && !state.mercy.reputationPartyIds.includes(intruder.partyId)) {
        state.mercy.reputationPartyIds.push(intruder.partyId);
        if (state.mercy.reputationPartyIds.length > 100) {
          state.mercy.reputationPartyIds.splice(0, state.mercy.reputationPartyIds.length - 100);
        }
        gainReputation('spared_party');
      }
      if (intruder.isNemesis && state.nemesis) {
        state.nemesis.mercySpares = (state.nemesis.mercySpares ?? 0) + 1;
      }
      // Mercy is not free: survivors still report what they saw.
      if (!intruder.isEnforcement && !intruder.isInspector) {
        state.guildMemory = recordPartyReport(state.guildMemory, {}, state.time);
      }
    }
    state.infamy += 2;
    state.threat = clamp(state.threat + 3, 0, 100);
    if (rng() < 0.6) addMemoryTag(state, 'survivor_told_tales');
    log(
      state,
      `${intruder.name} ${reason}. By supper, the tale will have grown teeth of its own.`,
      'event',
    );
    pushEvent('intruder_left', `${intruder.name} ${reason}.`, intruder.roomId);
    refreshRoomLocks();
    storyletDue = true;
    checkEnforcementRepelled();
  }

  function killMonster(monster: Monster, cause: string): void {
    monster.alive = false;
    monster.hp = 0;
    if (monster.isFloorBoss) {
      state.deedStats.bossKills += 1;
      evaluateDeeds();
    }
    if (state.possession.active && state.possession.bossMonsterId === monster.id) {
      endPossessionWith('boss_dead');
    }
    if (monster.isFloorBoss) {
      // Floor bosses reform: after 60s, at a cost of 20 mana / 8 mana
      // (deducted when affordable), the guardian stands again in its
      // boss room. The stair is never left unguarded for long.
      bossRespawnAt.set(monster.id, state.time + FLOOR_BOSS_RESPAWN_SECONDS);
      const message =
        `${monster.name}, guardian of the stair, is slain (${cause}). The boss room ` +
        `holds its breath. Stone remembers the shape: the guardian will reform in ${FLOOR_BOSS_RESPAWN_SECONDS}s ` +
        `at a cost of ${FLOOR_BOSS_RESPAWN_MANA} mana / ${FLOOR_BOSS_RESPAWN_DP} mana.`;
      pushEvent('floor_boss_slain', message, monster.roomId, { monsterId: monster.id });
      log(state, message, 'combat');
      storyletDue = true;
    }
    discoverElements(state, MONSTER_DISCOVERIES[monster.species], `the remains of ${monster.name}`);
    if (monster.faction === 'dungeon' && ((monster.level ?? 1) >= 2 || monster.deeds >= 2)) {
      const line = memorialLine(monster.name, monster.species, monster.level ?? 1, monster.deeds);
      state.memorials.push(line);
      pushEvent('monster_memorial', line, monster.roomId, { monsterId: monster.id });
      log(state, line, 'narrative');
    }
    if (monster.faction === 'rival') {
      progressContracts('cull_rival', 1);
      if (!state.monsters.some((m) => m.alive && m.faction === 'rival')) {
        gainReputation('rival_culled');
      }
    }
    if (monster.faction === 'rival') {
      log(
        state,
        `${monster.name} (${cause}) crumbles. Somewhere, a rival core feels the loss like a pulled tooth.`,
        'combat',
      );
      pushEvent('rival_slain', `${monster.name} is destroyed.`, monster.roomId);
    } else {
      log(
        state,
        `${monster.name} has fallen (${cause}). The dungeon mourns the way stone mourns: briefly, and forever.`,
        'combat',
      );
      pushEvent('monster_slain', `${monster.name} has fallen.`, monster.roomId);
      addMemoryTag(state, 'monster_mourned');
    }
  }

  /** Ecology XP: levels, evolution forms, nest-fed growth. */
  function gainMonsterXp(monster: Monster, xp: number): void {
    if (monster.faction !== 'dungeon') return;
    monster.xp = (monster.xp ?? 0) + xp;
    const level = levelForXp(monster.xp);
    if (level > (monster.level ?? 1)) {
      monster.level = level;
      const form = evolutionFor(
        monster.species,
        level,
        dominantAffinity(state) as string,
        state.resonance.topIds[0] ?? null,
      );
      monster.evolutionTitle = form.title;
      monster.evolutionAbility = form.ability;
      if (form.stage > monster.stage) {
        monster.stage = form.stage === 3 ? 2 : form.stage;
        monster.boss = form.stage >= 2;
        monster.maxHp = Math.round(monster.maxHp * form.hpMultiplier);
        monster.hp = Math.min(monster.maxHp, monster.hp + 15);
      }
      const message = `${monster.name} reaches level ${level} — ${form.title}. ${form.ability}`;
      pushEvent('monster_evolved', message, monster.roomId, { monsterId: monster.id, level });
      log(state, message, 'event');
      gainAffinity(state, 'Dungeon_Ecology', 2);
    }
  }

  function damageIntruder(
    intruder: Intruder,
    dmg: number,
    cause: string,
    attacker?: Monster,
  ): void {
    if (!intruder.alive) return;
    if (intruder.isInspector) {
      // Protected envoy: unkillable. Before the rules are laid out she
      // is simply immune; afterwards, harm attempts are a breach.
      if (state.guild.rulesKnown) {
        registerBreach('envoy_sanctity', `harm was attempted against ${intruder.name} (${cause}).`);
      } else {
        log(
          state,
          `${intruder.name} does not flinch. The brass key at her throat glows, briefly. "Noted," the glow says.`,
          'system',
        );
      }
      return;
    }
    // Role armor + guild countermeasures blunt the hit (never below 1).
    const abilities = roleAbilities(intruder.partyRole ?? 'fighter', intruder.threatLevel);
    let effective = dmg;
    effective *= countermeasureDamageMultiplier(intruder.countermeasures ?? [], {
      trapKind: cause === 'traps' ? 'spike_trap' : undefined,
      monsterSpecies: attacker?.species,
      elements: cause.includes('spore') ? ['spore'] : undefined,
      boss: attacker?.boss || attacker?.isFloorBoss,
    });
    if (cause.includes('spore') || attacker?.species === 'spore_priest') {
      effective *= 1 - abilities.antiFungal;
    }
    if (attacker && (attacker.species === 'skeleton' || attacker.species === 'wraith')) {
      effective *= 1 - abilities.antiUndead;
    }
    effective = Math.max(1, Math.round(effective - abilities.armor * 0.35));
    if (intruder.isGuest) {
      damageGuestIntruder(intruder, effective, cause);
      return;
    }
    intruder.hp -= effective;
    if (intruder.isNemesis && intruder.alive && intruder.hp > 0) {
      if (state.nemesis) {
        state.nemesis = recordGrudge(state.nemesis, grudgeCause(cause, attacker));
      }
      if (intruder.hp < intruder.maxHp * 0.5 && rng() < 0.3 && state.nemesis) {
        log(state, `${intruder.name}: "${nemesisDialogue(state.nemesis, 'wounded')}"`, 'narrative');
      }
    }
    intruder.fear = clamp(intruder.fear + 6, 0, 100);
    if (intruder.hp <= 0) {
      if (attacker && attacker.faction === 'dungeon') {
        attacker.deeds += 1;
        gainMonsterXp(attacker, xpForKill(intruder.threatLevel, intruder.isPartyLeader ?? false));
        attacker.hunger = Math.max(0, (attacker.hunger ?? 0) - feedValue('kill'));
        killIntruder(intruder, cause, attacker);
        if (attacker.deeds >= 3 && attacker.stage === 1 && attacker.alive) {
          promoteMonster(attacker);
        }
      } else {
        killIntruder(intruder, cause, attacker);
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
    log(
      state,
      `${monster.name} evolves into a boss. The den goes quiet first. Then the small cheers, like rain on stone.`,
      'event',
    );
    pushEvent('boss_promoted', `${monster.name} evolves into a boss!`, monster.roomId);
    storyletDue = true;
  }

  /* --------------------------- storylets ---------------------------- */

  function activateStorylet(storylet: Storylet): void {
    currentStorylet = storylet;
    state.activeStoryletId = storylet.storylet_id;
    firedAt.set(storylet.storylet_id, state.turn);
    const present = state.intruders.find((i) => i.alive && !i.isInspector);
    state.activeCharacterId = present?.characterId ?? state.activeCharacterId;
    activeStoryletExpiresAt = state.time + 60;
  }

  /** Ambient scene-setting feed entry (no deltas applied). */
  function ambientFeed(storylet: Storylet): void {
    const intruder = state.intruders.find((i) => i.alive && !i.isInspector) ?? null;
    const character =
      characters.find((c) => c.id === (intruder?.characterId ?? state.activeCharacterId)) ?? null;
    const packet = buildContextPacket(state, storylet, character, intruder, '');
    // Rendered synchronously via the deterministic mock narrator.
    const turn = mockNarrativeTurn(packet);
    state.narrativeFeed.push({
      turn: state.turn,
      time: state.time,
      storyletId: storylet.storylet_id,
      title: storylet.title,
      narration: turn.narration,
      dialogue: turn.npc_dialogue.map((d) => ({
        speakerName: d.speaker_name,
        text: d.text,
        emotionalState: d.emotional_state,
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
    if (
      currentStorylet &&
      activeStoryletExpiresAt !== null &&
      state.time >= activeStoryletExpiresAt
    ) {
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

  /**
   * Why a room refuses editing, or null if it is editable. Depth
   * rule: occupied rooms and rooms at/above the deepest adventurer
   * reject every edit verb; dialogue, affinity, and core powers are
   * unaffected.
   */
  function editableError(room: Room | undefined, verb: string): string | null {
    if (!room) return `No such room to ${verb}.`;
    const { editable, reason } = roomEditableInternal(room);
    if (editable) return null;
    if (room.kind === 'entrance') {
      return `The entrance can never be reshaped, so you cannot ${verb} there.`;
    }
    if (room.kind === 'tutorial') {
      return `The practice alcove is for learning, not building; you cannot ${verb} there. Practice its stations instead.`;
    }
    return `${reason} You cannot ${verb} there.`;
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

  interface Placement {
    option?: BuildOption;
    error?: string;
    hint: DigHint;
    footprint?: { x: number; z: number }[];
    shapeId?: string;
    manaCost?: number;
    dpCost?: number;
    floor: number;
  }

  /**
   * Validate digging `optionId` anchored at (x, z) on a floor. The
   * whole footprint (deterministic from seed/x/z/floor/option/
   * reroll) must be in bounds and empty, at least one footprint
   * cell must touch a ready room on the same floor, and the
   * resulting room's depth must exceed the deepest adventurer
   * inside (delving deeper than them is allowed; digging at or
   * above their depth is not). Costs scale with footprint area.
   */
  function validatePlacement(
    optionId: string,
    x: number,
    z: number,
    opts?: { floor?: number; reroll?: number },
  ): Placement {
    const floor = opts?.floor ?? 0;
    const hint = hintForCell(state.seed, x, z, currentDelvingBias(), floor);
    if (state.gameOver) return { error: 'The game is over.', hint, floor };
    if (state.paused) {
      return {
        error:
          'Time is held (paused) — resume first (Space, or double-click the VR thumbstick), then dig. No mana spent.',
        hint,
        floor,
      };
    }
    const option = BUILD_OPTIONS.find((o) => o.id === optionId);
    if (!option) return { error: `Unknown build option: ${optionId}.`, hint, floor };
    if (!Number.isInteger(x) || !Number.isInteger(z)) {
      return { option, error: 'Rooms are dug on whole grid cells.', hint, floor };
    }
    if (!Number.isInteger(floor) || floor < 0 || floor > state.floorsUnlocked) {
      return {
        option,
        hint,
        floor,
        error:
          floor > state.floorsUnlocked
            ? `Floor ${floor + 1} is not open yet — designate a boss room and build the stair down first.`
            : `No such floor: ${floor}.`,
      };
    }
    const footprint = footprintForSeed(state.seed, optionId, x, z, opts);
    // Area-scaled footprint price, then gentle dungeon-level scaling
    // (prestige.ts). Preview, ghost, and charge all read this.
    const scaled = levelScaledCosts(footprint, state.dungeonLevel);
    const base: Placement = {
      option,
      hint,
      floor,
      footprint: footprint.cells,
      shapeId: footprint.shapeId,
      manaCost: scaled.manaCost,
      dpCost: scaled.dpCost,
    };
    if (footprint.cells.some((c) => Math.abs(c.x) > BUILD_BOUNDS || Math.abs(c.z) > BUILD_BOUNDS)) {
      return {
        ...base,
        error: `Too far from the core: dig within ${BUILD_BOUNDS} cells (the whole footprint must fit).`,
      };
    }
    const gate = buildGateError(option);
    if (gate) return { ...base, error: gate };
    for (const cell of footprint.cells) {
      const occupied = state.rooms.find(
        (r) => r.floor === floor && roomCells(r).some((c) => c.x === cell.x && c.z === cell.z),
      );
      if (occupied) {
        return {
          ...base,
          error:
            occupied.status === 'excavating'
              ? `That footprint overlaps ${occupied.name}, already being excavated. Reroll the shape or dig elsewhere.`
              : `That footprint overlaps ${occupied.name}. Reroll the shape or dig elsewhere.`,
        };
      }
    }
    // At least one footprint cell touches a ready room on this floor.
    // Digging outward from a locked room is fine — depth decides.
    const depths = roomDepths();
    let adjacentDepth: number | null = null;
    for (const room of readyRooms()) {
      if (room.kind === 'tutorial' || room.floor !== floor) continue;
      const touches = roomCells(room).some((rc) =>
        footprint.cells.some((c) => Math.abs(rc.x - c.x) + Math.abs(rc.z - c.z) === 1),
      );
      if (!touches) continue;
      const d = depths.get(room.id);
      if (d !== undefined && (adjacentDepth === null || d < adjacentDepth)) {
        adjacentDepth = d;
      }
    }
    if (adjacentDepth === null) {
      return {
        ...base,
        error: 'Dig next to an existing room on this floor — the dungeon grows from its own walls.',
      };
    }
    // Depth rule for delving: the new room (depth = shallowest
    // adjacent ready room + 1) must be deeper than every adventurer.
    const resultingDepth = adjacentDepth + 1;
    const deepest = deepestAdventurer();
    if (deepest && resultingDepth <= deepest.depth) {
      return {
        ...base,
        error:
          'Adventurers are between you and the entrance: you can only delve ' +
          `deeper than the deepest adventurer (${deepest.intruder.name}` +
          `${deepest.intruder.floor > 0 ? ` on floor ${deepest.intruder.floor + 1}` : ''}). ` +
          'Dig deeper, or wait until they move on or leave.',
      };
    }
    if (state.mana < scaled.manaCost + scaled.dpCost) {
      return {
        ...base,
        error:
          `Not enough resources: ${option.name} (${footprint.cells.length} cells, ` +
          `${footprint.cells.length * 36} m²) costs ${footprint.manaCost} mana / ${footprint.dpCost} mana. ` +
          'Reroll for a smaller footprint or wait for regen.',
      };
    }
    return base;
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
        floor: room.floor,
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
    const discovery = discoveryForCell(
      state.seed,
      room.x,
      room.z,
      currentDelvingBias(),
      room.floor,
    );
    room.discovery = discovery;
    const depth = cellDepth(room.x, room.z) + room.floor * 4;
    // Bigger footprints uncover more: yields scale with area.
    const area = roomCells(room).length;
    const areaMult = 1 + 0.25 * Math.max(0, area - 2);
    state.stats.discoveries += 1;
    let summary = '';
    switch (discovery) {
      case 'minerals': {
        // Attuned rock-handling finds richer veins; obsessed, richer still.
        const yieldMult = resAtLeast('loose_rocks', 'obsessed')
          ? 2
          : resAtLeast('loose_rocks', 'attuned')
            ? 1.5
            : 1;
        const mana = Math.round((12 + depth * 3) * yieldMult * areaMult);
        const dp = Math.round((4 + depth) * yieldMult * areaMult);
        state.mana += mana;
        state.mana += dp;
        addToInventory(depth >= 6 ? 'gem' : 'mana_crystal');
        gainAffinity(state, 'Arcane_Engineering', 3);
        gainAffinity(state, 'Trap_Architecture', 2);
        addMemoryTag(state, 'mineral_vein_found');
        if (!room.tags.includes('mineral')) room.tags.push('mineral');
        summary = `a mineral vein glitters in the walls: +${mana} mana, +${dp} mana, and a ${depth >= 6 ? 'cut gem' : 'mana crystal'}.`;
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
          const dp = Math.round(15 * areaMult);
          state.mana += dp;
          summary = `ancient ruins predate the dungeon; nothing new to learn, but the dust is rich: +${dp} mana and an ancient tome.`;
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
        summary =
          'the wall breaks into a rival dungeon! Its servants pour in to claim the room — destroy them to take it.';
        break;
      }
      case 'fungal_grotto': {
        seedTerrainInRoom(room, 'spores', 1);
        addToInventory('spore_cluster');
        if (bandAtLeast(fungalResonance(), 'attuned')) {
          // Attuned fungal resonance: the grotto fruits generously.
          addToInventory('mushrooms', 2);
          state.mana += 8;
        }
        gainAffinity(state, 'Alchemy_Spores', 5);
        addMemoryTag(state, 'fungal_grotto_found');
        if (!room.tags.includes('fungal')) room.tags.push('fungal');
        summary =
          'a fungal grotto breathes in the dark; it will feed the dungeon mana, and a spore cluster is yours.';
        break;
      }
      case 'treasure_cache': {
        const dp = Math.round((10 + depth) * areaMult);
        addToInventory('gold_coins');
        addToInventory('loot_sack');
        state.mana += dp;
        gainAffinity(state, 'Psychological_Deception', 4);
        addMemoryTag(state, 'treasure_cache_found');
        if (!room.tags.includes('treasure')) room.tags.push('treasure');
        summary = `a forgotten treasure cache: gold coins, a loot sack, and +${dp} mana.`;
        break;
      }
      case 'hazard': {
        seedTerrainInRoom(room, 'fire', 1);
        if (!room.tags.includes('hazard')) room.tags.push('hazard');
        room.effectCooldownUntil = state.time + 10;
        gainAffinity(state, 'Chaos_Synthesis', 2);
        addMemoryTag(state, 'hazard_vent_found');
        for (const intruder of aliveIntruders()) {
          intruder.fear = clamp(intruder.fear + 5, 0, 100);
        }
        summary =
          'a hazard vent cracks open, sighing scalding air; it will erupt every 10 seconds, hurting everything in the room.';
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
        state.mana += Math.round(2 * areaMult);
        summary =
          'plain, honest rock — scrap iron, kindling sticks, seep-water in the cracks, and +2 mana for the trouble.';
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
      state.mana += 10;
      addMemoryTag(state, 'rival_room_claimed');
      const message = `${room.name} is claimed from the rival dungeon: +15 mana, +10 mana.`;
      log(state, message, 'event');
      pushEvent('rival_claimed', message, room.id);
      storyletDue = true;
    }
  }

  /* --------------------------- arrivals ----------------------------- */

  function intruderGoal(intruder: Intruder): Intruder['goal'] {
    if (intruder.isInspector) return intruder.goal;
    // Possession lock-in: locked intruders cannot leave the boss room.
    if (state.possession.active && state.possession.lockedIntruderIds.includes(intruder.id)) {
      return 'core';
    }
    if (intruder.isVisitor) {
      // Tourists/pilgrims view the core, then head home happy.
      return intruder.roomId === state.coreRoomId ? 'flee' : intruder.goal;
    }
    if (intruder.isEnforcement && intruder.goal !== 'flee') return 'core';
    if (intruder.goal === 'flee') return 'flee';
    // Higher-threat parties are steadier: they break later.
    const scaling = threatScaling(intruder.threatLevel ?? state.dungeonLevel);
    if (
      intruder.hp <= intruder.maxHp * scaling.fleeHpFraction ||
      intruder.fear >= 85 + Math.min(10, ((intruder.threatLevel ?? 1) - 1) * 2)
    )
      return 'flee';
    if (intruder.goal === 'explore') return 'explore';
    const vault = readyRooms().find((r) => r.kind === 'treasure_vault');
    if (vault && intruder.greed >= 55) return 'loot';
    return 'core';
  }

  function goalRoomId(intruder: Intruder): string {
    if (intruder.goal === 'flee') return ENTRANCE_ROOM_ID;
    if (intruder.goal === 'loot') {
      return readyRooms().find((r) => r.kind === 'treasure_vault')?.id ?? state.coreRoomId;
    }
    return state.coreRoomId;
  }

  /** Archetype party members who follow a named leader. */
  const ARCHETYPES: Array<{ name: string; role: string; fear: number; greed: number }> = [
    { name: 'Pell', role: 'Guild Scout', fear: 20, greed: 25 },
    { name: 'Marta', role: 'Shieldbearer', fear: 15, greed: 20 },
    { name: 'Tommin', role: 'Torchbearer', fear: 35, greed: 15 },
    { name: 'Sella', role: 'Trap-Runner', fear: 25, greed: 45 },
    { name: 'Ivo', role: 'Battle-Mage', fear: 20, greed: 35 },
    { name: 'Anke', role: 'Field Medic', fear: 30, greed: 10 },
    { name: 'Rusk', role: 'Sellsword', fear: 10, greed: 55 },
    { name: 'Odile', role: 'Delver', fear: 25, greed: 40 },
  ];

  function makeIntruder(
    partial: Partial<Intruder> & Pick<Intruder, 'name' | 'role' | 'partyId'>,
  ): Intruder {
    const entrance = roomById(ENTRANCE_ROOM_ID)!;
    const hp = partial.hp ?? 24;
    const threatLevel = partial.threatLevel ?? state.dungeonLevel;
    return {
      id: nextId('intruder'),
      characterId:
        partial.characterId ?? `archetype_${partial.role.toLowerCase().replace(/[^a-z]+/g, '_')}`,
      hp,
      maxHp: partial.maxHp ?? hp,
      roomId: ENTRANCE_ROOM_ID,
      fear: 25,
      greed: 30,
      suspicion: 35,
      trust: 30,
      loyalty: 40,
      alive: true,
      emotionalState: 'wary',
      pos: { x: entrance.x, z: entrance.z - 0.8 },
      heading: Math.PI, // facing +z, into the dungeon
      goal: 'core',
      attackCooldown: 0,
      path: [],
      threatLevel,
      partyStrength: partial.partyStrength ?? partyStrengthFor(threatLevel, 1, 'archetype'),
      partyName: partial.partyName ?? `${partial.name}'s Party`,
      floor: 0,
      ...partial,
    } as Intruder;
  }

  const PARTY_SUFFIXES = [
    'Lanterns',
    'Ledger-Keepers',
    'Threshold Society',
    'Deep Delvers',
    'Brass Keys',
    'Torchbearers',
    'Surveyors',
    'Oathbound',
    'Hill Company',
    'Second Look',
    'Careful Ones',
    'Red Ink Society',
  ];

  /**
   * Spawn one arriving party of 3-5 at the entrance: a named-character
   * leader (weighted pick, when one is available) plus archetype
   * members who share the leader's goal and partyId. Called only when
   * the emission Bernoulli roll succeeds and the 67 gate is crossed.
   */
  function spawnParty(): boolean {
    const gate = state.resonance.gatekeeper;
    if (gate.mode === 'locked' && state.time < gate.until) return false;
    if (!state.dungeonDiscovered) return false;
    const cap = partyCap();
    const alive = aliveIntruders().filter((i) => !i.isInspector).length;
    if (cap - alive < 3) return false;
    const partySize = Math.min(3 + Math.floor(rng() * 3), cap - alive);
    const entrance = roomById(ENTRANCE_ROOM_ID)!;
    const partyId = nextId('party');
    // Season/phase arrival profile. threatBias shapes composition and
    // small stat modifiers ONLY — threatLevel stays exactly the dungeon
    // level (Joseph's rule); dark parties come at night, prepared.
    const profile = currentArrivalProfile();
    const isDark = rng() < profile.darkPartyChance;
    // Threat level = dungeon level exactly; HP/gear/morale scale.
    const threatLevel = state.dungeonLevel;
    const scaling = threatScaling(threatLevel);
    const baseHp = scaling.leaderHp;

    const presentIds = new Set(aliveIntruders().map((x) => x.characterId));
    const leaderCharacter = pickCharacter(
      characters.filter((c) => !presentIds.has(c.id)),
      state,
      rng,
    );
    const members: Intruder[] = [];
    for (let i = 0; i < partySize; i++) {
      let intruder: Intruder;
      if (i === 0 && leaderCharacter) {
        intruder = makeIntruder({
          name: leaderCharacter.name,
          role: leaderCharacter.role,
          partyId,
          characterId: leaderCharacter.id,
          isPartyLeader: true,
          hp: baseHp,
          fear: clamp(leaderCharacter.fear - scaling.fearReduction, 0, 100),
          greed: clamp(leaderCharacter.greed, 0, 100),
          suspicion: clamp(leaderCharacter.suspicion, 0, 100),
          trust: clamp(leaderCharacter.trust, 0, 100),
          loyalty: clamp(leaderCharacter.loyalty, 0, 100),
        });
        if (!state.charactersMet.includes(leaderCharacter.id)) {
          state.charactersMet.push(leaderCharacter.id);
        }
        const role = leaderCharacter.role.toLowerCase();
        for (const entry of INTRUDER_ROLE_DISCOVERIES) {
          if (role.includes(entry.match)) {
            discoverElements(
              state,
              entry.elements,
              `meeting ${leaderCharacter.name} the ${leaderCharacter.role}`,
            );
          }
        }
      } else {
        const archetype = ARCHETYPES[Math.floor(rng() * ARCHETYPES.length)];
        const hp = Math.round(baseHp * (0.75 + rng() * 0.15));
        intruder = makeIntruder({
          name: archetype.name,
          role: archetype.role,
          partyId,
          isPartyLeader: i === 0,
          hp,
          fear: clamp(archetype.fear - scaling.fearReduction, 0, 100),
          greed: archetype.greed,
        });
      }
      intruder.pos = {
        x: entrance.x + (i - (partySize - 1) / 2) * 0.25,
        z: entrance.z - 0.8,
      };
      if (resAtLeast('threshold_entrance', 'attuned'))
        intruder.fear = clamp(intruder.fear + 5, 0, 100);
      if (resAtLeast('jumping_repeatedly', 'obsessed'))
        intruder.fear = clamp(intruder.fear + 8, 0, 100);
      members.push(intruder);
      state.intruders.push(intruder);
      log(state, `${intruder.name} the ${intruder.role} appears at the dungeon entrance.`, 'event');
    }
    // Party cohesion: one goal for the whole party, set by the leader.
    const leader = members[0];
    const surname = leader.name.split(' ').slice(-1)[0];
    const partyName = isDark
      ? `${surname}'s ${['Night Ledger', 'Dark Lanterns', 'Unlit Company', 'Grave Shift'][Math.floor(rng() * 4)]}`
      : `${surname}'s ${PARTY_SUFFIXES[Math.floor(rng() * PARTY_SUFFIXES.length)]}`;
    const partyStrength = partyStrengthFor(
      threatLevel,
      partySize,
      leaderCharacter ? 'named' : 'archetype',
    );
    for (const member of members) {
      member.threatLevel = threatLevel;
      member.partyName = partyName;
      member.partyStrength = partyStrength;
      member.floor = 0;
      member.origin = isDark ? 'dark' : 'village';
      member.isDarkParty = isDark;
      member.arrivalThreatBias = profile.threatBias;
      // Small stat modifier from threatBias (not a threat-level change).
      const hpMult = 1 + profile.threatBias * 0.05 + (isDark ? 0.05 : 0);
      member.maxHp = Math.max(1, Math.round(member.maxHp * hpMult));
      member.hp = member.maxHp;
      member.fear = clamp(member.fear - profile.threatBias * 2 - (isDark ? 5 : 0), 0, 100);
    }
    leader.goal = intruderGoal(leader);
    // Smarter parties: roles by threat + guild countermeasures learned
    // from survivor reports. Leader keeps their named role flavor.
    const countermeasures = countermeasuresFor(state.guildMemory, threatLevel);
    if (isDark && !countermeasures.some((c) => c.kind === 'trap_kit')) {
      countermeasures.push({
        kind: 'trap_kit',
        label: 'Night Trap Kits',
        strength: 1,
        reason: 'Dark parties pack for traps, and for witnesses. Mostly traps.',
      });
    }
    const roles = composePartyRoles(partySize, threatLevel, countermeasures);
    members.forEach((member, i) => {
      member.partyRole =
        i === 0 && leaderCharacter ? 'leader' : (roles[i] ?? roleForArchetype(member.role));
      member.countermeasures = countermeasures;
      const abilities = roleAbilities(member.partyRole, threatLevel);
      if (member.partyRole === 'tank') {
        member.maxHp = Math.round(member.maxHp * 1.2);
        member.hp = member.maxHp;
      }
      if (member.partyRole === 'mage' || member.partyRole === 'healer') {
        member.maxHp = Math.round(member.maxHp * 0.85);
        member.hp = member.maxHp;
      }
      void abilities;
    });
    for (const member of members) {
      member.goal = leader.goal;
      member.path = terrainAwarePath(ENTRANCE_ROOM_ID, goalRoomId(member));
    }
    if (countermeasures.length > 0) {
      log(
        state,
        `They came prepared, and paid guild prices for it: ${countermeasures.map((c) => c.label).join(', ')}. ` +
          countermeasures[0].reason,
        'event',
      );
    }
    state.pacing = noteEvent(onFirstPartyArrived(state.pacing, state.time), state.time);
    state.activeCharacterId = leaderCharacter?.id ?? state.activeCharacterId;

    let tollDp = 0;
    if (gate.mode === 'tolled' && state.time < gate.until) tollDp += 6 * partySize;
    if (resAtLeast('threshold_entrance', 'obsessed')) tollDp += 8;
    if (resAtLeast('threshold_entrance', 'attuned') && rng() < 0.5) tollDp += 5;
    if (tollDp > 0) {
      collectToll(tollDp);
      log(
        state,
        `The threshold collects its due, coin by coin: +${tollDp} mana in tolls.`,
        'event',
      );
      pushEvent(
        'resonance_verb',
        `The gatekeeper collects +${tollDp} mana in tolls and does not say thank you.`,
        ENTRANCE_ROOM_ID,
      );
    }
    pushEvent(
      'arrival',
      `A party of ${partySize} arrives at the entrance: ${partyName}, led by ${leader.name} ` +
        `(threat level ${threatLevel}, strength ${partyStrength}, ${scaling.gear}).`,
      ENTRANCE_ROOM_ID,
      { partyId, partySize, threatLevel, partyStrength },
    );
    log(
      state,
      `${partyName} (threat level ${threatLevel}, strength ${partyStrength}, ${scaling.gear}) ` +
        `descends from ${state.village.name}, led by ${leader.name}.` +
        (isDark
          ? ' They did not knock. Dark party: prepared, quiet, wrong in a way the watchtower will write down.'
          : ''),
      'event',
    );
    refreshRoomLocks();
    fireStoryBeat(state, 'first_party');
    storyletDue = true;
    return true;
  }

  /**
   * The nemesis returns, leading a party of 3-5 (themselves + 2-4
   * archetypes). Power stats from nemesis.ts, countermeasures from
   * their grudges, dialogue on arrival. Champion-due nemeses lead an
   * enforcement-flavoured raid (elite gear/goal, guild origin).
   * Threat level of the party still equals dungeon level.
   */
  function spawnNemesisParty(): boolean {
    const nemesis = state.nemesis;
    if (!nemesis) return false;
    if (nemesis.status !== 'active') return false;
    const gate = state.resonance.gatekeeper;
    if (gate.mode === 'locked' && state.time < gate.until) return false;
    const cap = partyCap();
    const alive = aliveIntruders().filter((i) => !i.isInspector).length;
    if (cap - alive < 3) return false;
    const partySize = Math.min(3 + Math.floor(rng() * 3), cap - alive);
    const entrance = roomById(ENTRANCE_ROOM_ID)!;
    const partyId = nextId('party');
    const threatLevel = state.dungeonLevel;
    const power = nemesisPower(nemesis);
    const champion = nemesisChampionDue();
    const partyName = champion
      ? `${nemesis.name}'s Concord Champions`
      : `${nemesis.name}'s Returning Lanterns`;
    const partyStrength =
      partyStrengthFor(threatLevel, partySize, 'named') + Math.round(power.threat);
    const gear = nemesisCountermeasures(nemesis);
    const countermeasures = countermeasuresFor(state.guildMemory, threatLevel);
    if (gear.some((g) => /trap/.test(g)) && !countermeasures.some((c) => c.kind === 'trap_kit')) {
      countermeasures.push({
        kind: 'trap_kit',
        label: 'Nemesis Trap Kit',
        strength: 2,
        reason: `${nemesis.name} remembers the traps personally. Names them in the dark.`,
      });
    }
    if (
      gear.some((g) => /spore|fire oil/.test(g)) &&
      !countermeasures.some((c) => c.kind === 'spore_mask')
    ) {
      countermeasures.push({
        kind: 'spore_mask',
        label: 'Nemesis Spore Mask',
        strength: 2,
        reason: `${nemesis.name} breathes through waxed cloth now. Lessons, worn on the face.`,
      });
    }
    const roles = composePartyRoles(partySize, Math.max(threatLevel, 3), countermeasures);
    const members: Intruder[] = [];
    for (let i = 0; i < partySize; i++) {
      let member: Intruder;
      if (i === 0) {
        member = makeIntruder({
          name: nemesis.name,
          role: champion ? 'Concord Champion' : `Nemesis ${nemesis.classId}`,
          partyId,
          characterId: `nemesis_${nemesis.name.toLowerCase().replace(/[^a-z]+/g, '_')}`,
          isPartyLeader: true,
          hp: Math.round(power.hp * (champion ? 1.25 : 1)),
          fear: 5,
          greed: 20,
          suspicion: 70,
          trust: 5,
          loyalty: 90,
          goal: 'core',
        });
        member.isNemesis = true;
        member.partyRole = nemesis.classId;
        if (champion) member.isEnforcement = true;
      } else {
        const archetype = ARCHETYPES[Math.floor(rng() * ARCHETYPES.length)];
        const scaling = threatScaling(threatLevel);
        member = makeIntruder({
          name: archetype.name,
          role: archetype.role,
          partyId,
          hp: Math.round(scaling.leaderHp * (0.8 + rng() * 0.15)),
          fear: clamp(archetype.fear - scaling.fearReduction, 0, 100),
          greed: archetype.greed,
          goal: 'core',
        });
        member.partyRole = roles[i] ?? roleForArchetype(member.role);
        if (champion) member.isEnforcement = true;
      }
      member.threatLevel = threatLevel;
      member.partyName = partyName;
      member.partyStrength = partyStrength;
      member.floor = 0;
      member.origin = champion ? 'guild' : 'nemesis';
      member.countermeasures = countermeasures;
      member.pos = {
        x: entrance.x + (i - (partySize - 1) / 2) * 0.25,
        z: entrance.z - 0.8,
      };
      member.path = terrainAwarePath(ENTRANCE_ROOM_ID, state.coreRoomId);
      members.push(member);
      state.intruders.push(member);
    }
    if (champion) state.guild.enforcementActive = true;
    state.nemesis = { ...nemesis, lastSeenAt: state.time };
    const line = nemesisDialogue(state.nemesis, 'arrival');
    const message =
      `${nemesis.name} ${nemesis.title} returns at the head of ${partyName} ` +
      `(threat level ${threatLevel}, strength ${partyStrength}` +
      `${gear.length ? `, carrying ${gear.join(', ')}` : ''}). "${line}"`;
    pushEvent('nemesis_raid', message, ENTRANCE_ROOM_ID, { partyId, champion });
    log(state, message, 'narrative');
    postVillageNotice(
      `Warning: ${nemesis.name} ${nemesis.title} has come back down the hill. Lock the good silver. Open the inn ledger.`,
    );
    refreshRoomLocks();
    storyletDue = true;
    return true;
  }

  /** The inspector walks in alone, delivers the rules, and leaves. */
  function spawnInspector(): void {
    const entrance = roomById(ENTRANCE_ROOM_ID)!;
    const partyId = nextId('party');
    const inspector = makeIntruder({
      name: INSPECTOR_NAME,
      role: INSPECTOR_ROLE,
      partyId,
      characterId: 'guild_inspector',
      isPartyLeader: true,
      isInspector: true,
      threatLevel: state.dungeonLevel,
      partyName: 'Concord Inspection',
      partyStrength: partyStrengthFor(state.dungeonLevel, 1, 'inspector'),
      hp: 999,
      maxHp: 999,
      fear: 0,
      greed: 0,
      suspicion: 60,
      trust: 40,
      loyalty: 100,
      goal: 'explore',
    });
    inspector.origin = 'guild';
    state.deedStats.maudAudits += 1;
    inspector.pos = { x: entrance.x, z: entrance.z - 0.8 };
    // She walks to the first room beyond the entrance and speaks there;
    // the voice of the Concord carries to the core.
    const beyond = bfsPath(ENTRANCE_ROOM_ID, state.coreRoomId)[0] ?? ENTRANCE_ROOM_ID;
    inspector.path = beyond === ENTRANCE_ROOM_ID ? [] : [beyond];
    state.intruders.push(inspector);
    state.guild.inspectorVisited = true;
    state.guild.inspectorPresent = true;
    inspectorPhase = 'arriving';
    inspectorDeliverAt = state.time + 20;
    const message = `${INSPECTOR_NAME} of ${GUILD_NAME} arrives at the entrance alone, ledger chained at her waist. The village goes quiet in the right places.`;
    pushEvent('guild_inspector', message, ENTRANCE_ROOM_ID, { partyId });
    refreshRoomLocks();
    log(state, message, 'system');
    fireStoryBeat(state, 'inspector_arrives');
    storyletDue = true;
  }

  /** Inspector delivery + departure, driven from the substep. */
  function inspectorStep(): void {
    const inspector = state.intruders.find((i) => i.alive && i.isInspector);
    if (!inspector) {
      if (state.guild.inspectorPresent) state.guild.inspectorPresent = false;
      return;
    }
    if (inspectorPhase === 'arriving') {
      const arrived = inspector.path.length === 0 && inspector.roomId !== ENTRANCE_ROOM_ID;
      if (arrived || state.time >= inspectorDeliverAt) {
        inspectorPhase = 'delivering';
        inspectorDeliverAt = state.time + 3;
        inspector.goal = 'explore';
        inspector.path = [];
        const lines = GUILD_RULES.map((r) => `${r.title}: ${r.text}`).join(' ');
        const message = `${INSPECTOR_NAME} reads the rules of ${GUILD_NAME} to the stone, slowly, like a sentence. ${lines}`;
        pushEvent('guild_rules', message, inspector.roomId);
        log(state, message, 'narrative');
        state.narrativeFeed.push({
          turn: state.turn,
          time: state.time,
          storyletId: 'guild_inspection',
          title: 'The Inspector Calls',
          narration: `${INSPECTOR_NAME} reads the Concord's rules aloud to the stone. The stone, wisely, does not interrupt.`,
          dialogue: [
            {
              speakerName: INSPECTOR_NAME,
              text: 'The way stays open. The fleeing go free. Envoys are sacred. Tolls stay fair. The dead are not used. Break one, and I warn you. Break another, and Captain Brandt comes to unmake you. I would rather file you than bury you.',
              emotionalState: 'wary',
            },
          ],
          matchedOutcome: 'GUILD_RULES',
        });
        if (state.narrativeFeed.length > 150) {
          state.narrativeFeed.splice(0, state.narrativeFeed.length - 150);
        }
        state.guild.rulesKnown = true;
        progressContracts('host_inspection', 1);
        const impression = impressOutcome({
          rep: state.reputation,
          bossRoomImposing: state.rooms.some((r) => r.isBossRoom),
          loreCollected: state.loreCollection.length,
          tollIncome: state.tollIncomeTotal,
        });
        setReputation(state.reputation + impression.repDelta);
        log(state, impression.message, 'narrative');
        fireStoryBeat(state, 'inspector_rules');
        storyletDue = true;
      }
    } else if (inspectorPhase === 'delivering' && state.time >= inspectorDeliverAt) {
      inspectorPhase = 'leaving';
      inspector.goal = 'flee';
      inspector.path = bfsPath(inspector.roomId, ENTRANCE_ROOM_ID);
      log(
        state,
        `${INSPECTOR_NAME} closes the ledger. The sound carries. The dungeon is registered now, which is protection and a leash.`,
        'system',
      );
    } else if (inspectorPhase === 'leaving') {
      const entrance = roomById(ENTRANCE_ROOM_ID)!;
      if (
        inspector.roomId === ENTRANCE_ROOM_ID &&
        Math.hypot(inspector.pos.x - entrance.x, inspector.pos.z - entrance.z) < 0.2
      ) {
        inspector.alive = false;
        inspector.path = [];
        state.guild.inspectorPresent = false;
        inspectorPhase = 'done';
        pushEvent(
          'guild_inspector_left',
          `${INSPECTOR_NAME} departs into the daylight, unhurried. Nobody on the path meets her eye.`,
          ENTRANCE_ROOM_ID,
        );
        log(
          state,
          `${INSPECTOR_NAME} departs into the daylight, unhurried. Nobody on the path meets her eye.`,
          'system',
        );
      }
    }
  }

  /** Elite enforcement team of 5, objective: destroy the core. */
  function spawnEnforcementTeam(ruleId: string): void {
    const entrance = roomById(ENTRANCE_ROOM_ID)!;
    const partyId = nextId('party');
    // Enforcement is special-cased: threat = dungeon level + 3.
    const severity = enforcementSeverity(state.reputation);
    const threatLevel = Math.max(1, state.dungeonLevel + 3 + severity.threatBonus);
    const teamSize = Math.max(2, Math.min(8, 5 + severity.teamSizeBonus));
    const partyStrength = partyStrengthFor(threatLevel, teamSize, 'enforcement');
    const roles = [
      'Concord Enforcer',
      'Concord Shieldwall',
      'Concord Sapper',
      'Concord Marksman',
      'Concord Chaplain',
    ];
    const names = [
      ENFORCEMENT_CAPTAIN_NAME,
      'Sergeant Hulda Moss',
      'Piotr Vane',
      'Wrenna Cole',
      'Brother Anselm',
    ];
    for (let i = 0; i < teamSize; i++) {
      const hp = i === 0 ? 100 : 72 + Math.floor(rng() * 16);
      const member = makeIntruder({
        name: names[i],
        role: i === 0 ? 'Enforcement Captain' : roles[i],
        partyId,
        characterId: `enforcement_${i}`,
        isPartyLeader: i === 0,
        isEnforcement: true,
        threatLevel,
        partyName: 'Concord Enforcement Team',
        partyStrength,
        hp: hp + 4 * (state.dungeonLevel - 1),
        fear: 5,
        greed: 0,
        suspicion: 80,
        trust: 0,
        loyalty: 100,
        goal: 'core',
      });
      member.origin = 'guild';
      member.partyRole = (['leader', 'tank', 'rogue', 'fighter', 'fighter'] as const)[i % 5];
      member.pos = { x: entrance.x + (i - (teamSize - 1) / 2) * 0.25, z: entrance.z - 0.8 };
      member.path = bfsPath(ENTRANCE_ROOM_ID, state.coreRoomId);
      state.intruders.push(member);
      log(state, `${member.name} the ${member.role} appears at the dungeon entrance.`, 'event');
    }
    state.guild.enforcementActive = true;
    setReputation(state.reputation - 10);
    state.threat = clamp(state.threat + 10, 0, 100);
    const message =
      `${GUILD_NAME} dispatches an enforcement team of ${teamSize} (${severity.label}), led by ${ENFORCEMENT_CAPTAIN_NAME}, ` +
      `to destroy the core (breach: ${ruleId}).`;
    pushEvent('guild_enforcement', message, ENTRANCE_ROOM_ID, {
      partyId,
      ruleId,
      threatLevel,
      partyStrength,
    });
    refreshRoomLocks();
    log(state, message, 'system');
    fireStoryBeat(state, 'enforcement');
    storyletDue = true;
  }

  /** Concurrent intruder cap, by threat. */
  function partyCap(): number {
    // Parties of 3-5: room for roughly two parties, more as threat grows.
    return 10 + Math.floor(state.threat / 25);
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
    if (!state.dungeonDiscovered) return;
    if (partyCap() - aliveIntruders().filter((i) => !i.isInspector).length < 3) return;
    const secondsSinceParty = lastArrivalAt === -Infinity ? 9999 : state.time - lastArrivalAt;
    let effectiveEmission = emissionFloor(
      computeManaEmission(state),
      state.dungeonDiscovered,
      state.pacing.firstPartyArrived ? secondsSinceParty : 0,
    );
    if (state.time < state.manaStormUntil) effectiveEmission *= 2;
    const lambda = arrivalLambda(state, effectiveEmission) * currentArrivalProfile().partyWeight;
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
    const fromFloor = intruder.floor;
    intruder.roomId = room.id;
    intruder.floor = room.floor;
    if (intruder.path[0] === room.id) intruder.path.shift();
    log(
      state,
      room.floor !== fromFloor
        ? `${intruder.name} ${room.floor > fromFloor ? 'descends' : 'climbs'} the stair into ${room.name} (floor ${room.floor + 1}).`
        : `${intruder.name} enters ${room.name}.`,
      'event',
    );
    // Depth edit-lock is derived from where adventurers stand now.
    refreshRoomLocks();
    refreshPossessionAvailability();
    // Rogue work: a party rogue may spot and disarm the trap first.
    if (
      !intruder.isInspector &&
      !intruder.isVisitor &&
      !sparedByMercy(intruder) &&
      room.traps > 0 &&
      state.time >= room.trapCooldownUntil
    ) {
      const rogue = state.intruders.find(
        (i) => i.alive && i.partyId === intruder.partyId && i.partyRole === 'rogue',
      );
      if (rogue) {
        const abilities = roleAbilities('rogue', rogue.threatLevel);
        if (rng() < abilities.trapDetectChance) {
          if (rng() < abilities.trapDisarmChance) {
            room.traps -= 1;
            room.trapCooldownUntil = state.time + 8;
            log(
              state,
              `${rogue.name} the rogue disarms a trap in ${room.name} (${room.traps} left).`,
              'combat',
            );
            pushEvent('trap_disarmed', `${rogue.name} disarms a trap in ${room.name}.`, room.id);
            return;
          }
          log(
            state,
            `${rogue.name} spots the traps in ${room.name} — too late to stop them all.`,
            'combat',
          );
        }
      }
    }
    if (
      !intruder.isInspector &&
      !sparedByMercy(intruder) &&
      room.trapArmed !== false &&
      (room.traps > 0 || room.kind === 'trap_room') &&
      state.time >= room.trapCooldownUntil
    ) {
      // Attuned ceiling/jumping: falling rocks and thump-timed traps.
      room.trapCooldownUntil = state.time + (resAtLeast('jumping_repeatedly', 'attuned') ? 6 : 8);
      const resonanceTrapBonus =
        (resAtLeast('looking_up_ceiling', 'attuned') ? 4 : 0) +
        (resAtLeast('looking_up_ceiling', 'obsessed') ? 4 : 0) +
        (resAtLeast('jumping_repeatedly', 'attuned') ? 3 : 0);
      const dmg =
        6 +
        3 * room.traps +
        (state.dungeonLevel - 1) +
        prestigeTier(state, 'trap_masterwork') +
        resonanceTrapBonus +
        Math.floor(rng() * 5);
      intruder.fear = clamp(intruder.fear + 12, 0, 100);
      gainAffinity(state, 'Trap_Architecture', 1);
      log(state, `Traps in ${room.name} bite ${intruder.name} for ${dmg}.`, 'combat');
      pushEvent('trap_triggered', `Traps bite ${intruder.name} for ${dmg}.`, room.id);
      // Trap sparks can ignite fungal/oil ground.
      if (
        rng() < 0.3 &&
        (room.kind === 'fungal_cavern' ||
          terrainKindAt(state.terrain, room.floor, room.x, room.z) === 'oil')
      ) {
        seedTerrainInRoom(room, 'fire', 1);
        log(state, `Sparks catch in ${room.name}; the floor ignites!`, 'combat');
      }
      damageIntruder(intruder, dmg, 'traps');
    }
  }

  function intruderStep(intruder: Intruder, dt: number): void {
    if (!intruder.alive || intruder.isGuest) return;
    intruder.attackCooldown = Math.max(0, intruder.attackCooldown - dt);

    const newGoal = intruderGoal(intruder);
    if (newGoal !== intruder.goal) {
      intruder.goal = newGoal;
      intruder.path = [];
      if (newGoal === 'flee') {
        intruder.emotionalState = 'terrified';
        log(
          state,
          `${intruder.name} breaks and runs for the entrance, torch dropped, dignity optional!`,
          'event',
        );
        pushEvent('fleeing', `${intruder.name} flees for the entrance.`, intruder.roomId);
        noteFleeing(intruder);
      }
    }

    const currentRoom = roomById(intruder.roomId);
    if (!currentRoom) return;

    // Role abilities: healers mend, mages burn from the next room.
    if (!intruder.isVisitor && intruder.goal !== 'flee') {
      const abilities = roleAbilities(intruder.partyRole ?? 'fighter', intruder.threatLevel);
      if (abilities.healPerTick > 0) {
        const wounded = state.intruders
          .filter(
            (i) =>
              i.alive &&
              i.partyId === intruder.partyId &&
              i.roomId === intruder.roomId &&
              i.hp < i.maxHp,
          )
          .sort((a, b) => a.hp / a.maxHp - b.hp / b.maxHp)[0];
        if (wounded) {
          wounded.hp = Math.min(wounded.maxHp, wounded.hp + abilities.healPerTick * dt);
          wounded.fear = clamp(wounded.fear - 2 * dt, 0, 100);
        }
      }
      if (intruder.partyRole === 'mage' && intruder.attackCooldown <= 0) {
        const neighbourIds = new Set(adjacentReadyRooms(currentRoom).map((r) => r.id));
        const prey = aliveMonsters().find(
          (m) => neighbourIds.has(m.roomId) && m.faction === 'dungeon',
        );
        if (prey) {
          intruder.attackCooldown = 2.2;
          const burn =
            prey.species === 'spore_priest' || prey.species === 'slime'
              ? Math.round(abilities.rangedDamage * 1.6)
              : Math.round(abilities.rangedDamage);
          log(
            state,
            `${intruder.name} the mage burns ${prey.name} from the doorway for ${burn}.`,
            'combat',
          );
          damageMonster(prey, burn, `burned by ${intruder.name}`);
          // Mage fireballs seed fire terrain in the prey's room.
          const preyRoom = roomById(prey.roomId);
          if (preyRoom && rng() < 0.5) {
            seedTerrainInRoom(preyRoom, 'fire', 1, {
              x: Math.round(prey.pos.x),
              z: Math.round(prey.pos.z),
            });
          }
          return;
        }
      }
    }

    // Reached the vault: pocket the bait and run.
    if (
      intruder.goal === 'loot' &&
      currentRoom.kind === 'treasure_vault' &&
      Math.hypot(intruder.pos.x - currentRoom.x, intruder.pos.z - currentRoom.z) < 0.25
    ) {
      intruder.goal = 'flee';
      intruder.path = [];
      intruder.emotionalState = 'greedy';
      state.infamy += 1;
      addMemoryTag(state, 'vault_looted');
      log(
        state,
        `${intruder.name} stuffs their pockets in ${currentRoom.name} and runs, coins singing against their ribs!`,
        'event',
      );
      pushEvent(
        'loot_stolen',
        `${intruder.name} loots ${currentRoom.name} and flees.`,
        currentRoom.id,
      );
      noteFleeing(intruder);
    }

    // Reached the entrance while fleeing: gone.
    const entrance = roomById(ENTRANCE_ROOM_ID)!;
    if (
      intruder.goal === 'flee' &&
      intruder.roomId === ENTRANCE_ROOM_ID &&
      Math.hypot(intruder.pos.x - entrance.x, intruder.pos.z - entrance.z) < 0.15
    ) {
      const gate = state.resonance.gatekeeper;
      const mercy = sparedByMercy(intruder);
      if (
        !mercy &&
        gate.mode === 'locked' &&
        state.time < gate.until &&
        !intruder.isInspector &&
        !intruder.isEnforcement
      ) {
        // The gatekeeper holds: they claw at a gate that will not open.
        // (Concord envoys and enforcers carry brass keys; locks do not hold them.)
        intruder.emotionalState = 'terrified';
        return;
      }
      if (!mercy && gate.mode === 'tolled' && state.time < gate.until && !intruder.isInspector) {
        collectToll(4);
        log(
          state,
          `${intruder.name} pays the gatekeeper's toll to leave, hands shaking: +4 mana.`,
          'event',
        );
      }
      repelIntruder(
        intruder,
        mercy
          ? "walks out under the dungeon's mercy, alive and talking"
          : 'flees screaming into the daylight',
        mercy,
      );
      return;
    }

    // Fight the nearest hostile monster sharing the room (either faction).
    // The inspector never fights; she observes, and the dungeon knows better.
    const hostiles = aliveMonsters().filter((m) => m.roomId === intruder.roomId);
    if (
      hostiles.length > 0 &&
      intruder.goal !== 'flee' &&
      !intruder.isInspector &&
      !intruder.isVisitor
    ) {
      hostiles.sort(
        (a, b) =>
          Math.hypot(a.pos.x - intruder.pos.x, a.pos.z - intruder.pos.z) -
          Math.hypot(b.pos.x - intruder.pos.x, b.pos.z - intruder.pos.z),
      );
      const target = hostiles[0];
      intruder.heading = headingToward(intruder.pos, target.pos);
      if (intruder.attackCooldown <= 0) {
        intruder.attackCooldown = intruder.isEnforcement ? 1.2 : 1.6;
        const dmg =
          (intruder.isEnforcement ? 5 + Math.floor(rng() * 5) : 2 + Math.floor(rng() * 4)) +
          threatScaling(intruder.isEnforcement ? state.dungeonLevel : intruder.threatLevel)
            .damageBonus;
        log(state, `${intruder.name} hits ${target.name} for ${dmg}.`, 'combat');
        damageMonster(target, dmg, `slain by ${intruder.name}`);
      }
      return; // stand and fight
    }

    // In the core chamber with no defenders: strike the core.
    if (intruder.roomId === state.coreRoomId && intruder.goal === 'core') {
      const core = roomById(state.coreRoomId)!;
      const offset = offsetFor(intruder.id);
      moveToward(intruder, { x: core.x + offset.x, z: core.z + offset.z }, 0.45 * dt);
      if (intruder.attackCooldown <= 0) {
        intruder.attackCooldown = 2;
        const dmg =
          (intruder.isEnforcement ? 5 + Math.floor(rng() * 4) : 2 + Math.floor(rng() * 3)) +
          threatScaling(intruder.isEnforcement ? state.dungeonLevel : intruder.threatLevel)
            .damageBonus;
        state.coreHp -= dmg;
        state.threat = clamp(state.threat + 1, 0, 100);
        intruder.fear = clamp(intruder.fear + 2, 0, 100);
        log(
          state,
          `${intruder.name} strikes the core for ${dmg}! Core HP ${Math.max(0, Math.round(state.coreHp))}.`,
          'combat',
        );
        pushEvent('core_attack', `${intruder.name} strikes the core for ${dmg}!`, state.coreRoomId);
      }
      return;
    }

    // Party cohesion: members who fall more than two rooms behind the
    // leader regroup on the leader instead of pressing on alone.
    let cohesionRoomId: string | null = null;
    if (!intruder.isPartyLeader && intruder.goal !== 'flee' && !intruder.isInspector) {
      const leader = state.intruders.find(
        (i) => i.partyId === intruder.partyId && i.isPartyLeader && i.alive,
      );
      if (leader && leader.goal !== 'flee' && leader.roomId !== intruder.roomId) {
        const dist = graphDistances(intruder.roomId).get(leader.roomId);
        if (dist !== undefined && dist > 2) cohesionRoomId = leader.roomId;
      }
    }

    // Path toward the goal; recompute when it no longer leads there.
    const destination = cohesionRoomId ?? goalRoomId(intruder);
    const pathStale =
      intruder.path.length === 0 ||
      intruder.path[intruder.path.length - 1] !== destination ||
      !adjacentReadyRooms(currentRoom).some((r) => r.id === intruder.path[0]);
    if (pathStale && intruder.roomId !== destination && intruder.goal !== 'explore') {
      intruder.path = terrainAwarePath(intruder.roomId, destination);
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
      intruder.goal === 'explore' &&
      intruder.path.length > 0 &&
      !adjacentReadyRooms(currentRoom).some((r) => r.id === intruder.path[0])
    ) {
      intruder.path = [];
    }
    if (intruder.goal === 'explore' && intruder.path.length === 0 && !intruder.isInspector) {
      // Arrived while exploring; re-evaluate from here.
      intruder.goal = intruderGoal({ ...intruder, goal: 'core' });
      intruder.path = terrainAwarePath(intruder.roomId, goalRoomId(intruder));
    }

    let target: { x: number; z: number };
    if (intruder.path.length > 0) {
      const next = roomById(intruder.path[0])!;
      const offset = offsetFor(intruder.id);
      target = { x: next.x + offset.x, z: next.z + offset.z };
    } else {
      // At the goal room: settle at its center (entrance exit, vault, core).
      const offset = offsetFor(intruder.id);
      target =
        intruder.goal === 'flee'
          ? { x: entrance.x, z: entrance.z }
          : { x: currentRoom.x + offset.x, z: currentRoom.z + offset.z };
    }
    // Possession lock-in clamp: locked intruders stay in the boss room.
    if (
      state.possession.active &&
      state.possession.lockedIntruderIds.includes(intruder.id) &&
      intruder.roomId === state.possession.roomId &&
      intruder.path.length > 0 &&
      intruder.path[0] !== state.possession.roomId
    ) {
      intruder.path = [];
      return;
    }
    const baseSpeed = intruder.isEnforcement ? 0.55 : threatScaling(intruder.threatLevel).speed;
    const speed = currentRoom.kind === 'locked_gate' ? baseSpeed / 2 : baseSpeed;
    moveToward(intruder, target, speed * dt);

    // Stair edge: boss room and landing share anchor coordinates, so
    // crossing floors is a room transition at the anchor, not a walk.
    const nextRoom = intruder.path.length > 0 ? roomById(intruder.path[0]) : undefined;
    if (
      nextRoom &&
      nextRoom.floor !== intruder.floor &&
      Math.hypot(intruder.pos.x - nextRoom.x, intruder.pos.z - nextRoom.z) < 0.4
    ) {
      enterRoom(intruder, nextRoom);
      return;
    }
    const entered = roomAtPos(intruder.pos, intruder.floor);
    if (entered && entered.id !== intruder.roomId) {
      enterRoom(intruder, entered);
    }
  }

  /* ------------------------- monster AI ----------------------------- */

  function monsterAttack(monster: Monster, target: Intruder | Monster): void {
    monster.attackCooldown = 1.4;
    const hungerMult =
      monster.faction === 'dungeon' ? hungerEffects(monster.hunger ?? 0).damageMultiplier : 1;
    const levelMult =
      (1 + ((monster.level ?? 1) - 1) * 0.12) *
      (monster.faction === 'dungeon' ? 1 + 0.05 * (state.dungeonLevel - 1) : 1);
    const dmg = Math.max(
      1,
      Math.round(
        (4 +
          monster.stage * 3 +
          Math.floor(rng() * 4) +
          (monster.isFloorBoss ? 4 + state.floorsUnlocked * 2 : 0)) *
          hungerMult *
          levelMult,
      ),
    );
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
    const path = terrainAwarePath(monster.roomId, roomId);
    if (path.length === 0) return;
    const next = roomById(path[0])!;
    const offset = offsetFor(monster.id);
    moveToward(monster, { x: next.x + offset.x, z: next.z + offset.z }, 0.5 * dt);
    if (
      next.floor !== monster.floor &&
      Math.hypot(monster.pos.x - next.x, monster.pos.z - next.z) < 0.4
    ) {
      monster.roomId = next.id;
      monster.floor = next.floor;
      return;
    }
    const entered = roomAtPos(monster.pos, monster.floor);
    if (entered && entered.id !== monster.roomId) {
      monster.roomId = entered.id;
      monster.floor = entered.floor;
    }
  }

  function monsterStep(monster: Monster, dt: number): void {
    if (!monster.alive) return;
    // The possessed boss is player-driven (bossInput), not AI-driven.
    if (state.possession.active && state.possession.bossMonsterId === monster.id) {
      monster.attackCooldown = Math.max(0, monster.attackCooldown - dt);
      return;
    }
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
      if (monster.roomId === state.coreRoomId) {
        if (monster.attackCooldown <= 0) {
          monster.attackCooldown = 2;
          const dmg = 1 + Math.floor(rng() * 3);
          state.coreHp -= dmg;
          log(
            state,
            `${monster.name} claws at the core for ${dmg}! Core HP ${Math.max(0, Math.round(state.coreHp))}.`,
            'combat',
          );
          pushEvent(
            'core_attack',
            `${monster.name} claws at the core for ${dmg}!`,
            state.coreRoomId,
          );
        }
        return;
      }
      monsterMoveTowardRoom(monster, state.coreRoomId, dt);
      return;
    }

    // Dungeon monster: fight intruders and rivals in the room first.
    // The inspector is never a target; marked intruders come first.
    // Tank taunt draws roughly half the defenders (by id parity);
    // the rest still go for marked/first targets, so a tank cannot
    // single-handedly walk a whole team past every guard.
    const taunted = [...monster.id].reduce((sum, ch) => sum + ch.charCodeAt(0), 0) % 2 === 0;
    const intruderTargets = aliveIntruders()
      .filter(
        (i) => i.roomId === monster.roomId && !i.isInspector && !i.isVisitor && !sparedByMercy(i),
      )
      .sort(
        (a, b) =>
          (taunted ? Number(b.partyRole === 'tank') - Number(a.partyRole === 'tank') : 0) ||
          Number(b.marked ?? false) - Number(a.marked ?? false),
      );
    const rivalTargets = aliveMonsters().filter(
      (m) => m.faction === 'rival' && m.roomId === monster.roomId,
    );
    // Solo adventurer in the room is prey too.
    const adv = state.playerAdventurer;
    if (
      state.mode === 'adventurer' &&
      adv?.alive &&
      adv.roomId === monster.roomId &&
      intruderTargets.length === 0
    ) {
      if (monster.attackCooldown <= 0) {
        monster.attackCooldown = 1.4;
        const dmg = Math.max(1, Math.round(4 + monster.stage * 3 + rng() * 4));
        log(state, `${monster.name} hits ${adv.name} for ${dmg}.`, 'combat');
        damagePlayerAdventurer(dmg, `slain by ${monster.name}`);
      }
      if (adv.alive) {
        const dist = Math.hypot(adv.x - monster.pos.x, adv.z - monster.pos.z);
        if (dist > 0.3) moveToward(monster, { x: adv.x, z: adv.z }, 0.5 * dt);
      }
      return;
    }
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

    // Floor bosses hold their boss room: parties must fight through
    // them (or past their teeth) to reach the stair. They never
    // abandon the room to chase, whatever the command.
    if (monster.isFloorBoss) {
      monsterMoveTowardRoom(monster, monster.homeRoomId, dt);
      return;
    }

    // Commands (click-manipulate): follow the core wherever it seats,
    // hunt the nearest intruder anywhere, guard home.
    const command = monster.command ?? 'guard';
    if (command === 'follow') {
      monsterMoveTowardRoom(monster, state.coreRoomId, dt);
      return;
    }
    if (command === 'hunt') {
      const distances = graphDistances(monster.roomId);
      const prey = aliveIntruders()
        .filter(
          (i) => !i.isInspector && !i.isVisitor && !sparedByMercy(i) && distances.has(i.roomId),
        )
        .sort(
          (a, b) =>
            (distances.get(a.roomId) ?? 99) - (distances.get(b.roomId) ?? 99) ||
            Number(b.marked ?? false) - Number(a.marked ?? false),
        )[0];
      if (prey) {
        monsterMoveTowardRoom(monster, prey.roomId, dt);
        return;
      }
    }

    // Guard instinct: an intruder (or rival) in an adjacent room draws it over.
    const neighbourIds = new Set(adjacentReadyRooms(currentRoom).map((r) => r.id));
    const preyRoom =
      aliveIntruders().find(
        (i) => neighbourIds.has(i.roomId) && !i.isInspector && !i.isVisitor && !sparedByMercy(i),
      )?.roomId ??
      aliveMonsters().find((m) => m.faction === 'rival' && neighbourIds.has(m.roomId))?.roomId;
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
      pushEvent(
        'resonance_verb',
        'The gatekeeper relents. Iron sighs. The entrance stands open again.',
        ENTRANCE_ROOM_ID,
      );
      log(state, 'The gatekeeper relents. Iron sighs. The entrance stands open again.', 'system');
    }
    if (bandAtLeast(fungalResonance(), 'obsessed')) {
      state.resonance.mycelialSightUntil = Math.max(
        state.resonance.mycelialSightUntil,
        state.time + 5,
      );
    }

    // Regeneration (old per-turn rates spread over 20s). The rates live
    // in emission.ts so the emission display counts exactly this regen.
    state.mana += manaRegenRate(state) * dt;
    state.mana += dpRegenRate(state) * dt;
    // Obsessed rocks: the walls sweat mineral income.
    if (resAtLeast('loose_rocks', 'obsessed')) {
      state.mana += 0.05 * dt;
      state.mana += 0.03 * dt;
    }
    for (const monster of aliveMonsters()) {
      // Obsessed fungal: spore-trail regen aura in fungal rooms.
      const room = roomById(monster.roomId);
      const inFungal = room && (room.kind === 'fungal_cavern' || room.tags.includes('fungal'));
      const regen =
        inFungal && bandAtLeast(fungalResonance(), 'obsessed') && monster.faction === 'dungeon'
          ? 1.2
          : 0.1;
      monster.hp = Math.min(monster.maxHp, monster.hp + regen * dt);
    }
    // Obsessed fungal: spore trails sting intruders in fungal rooms.
    if (bandAtLeast(fungalResonance(), 'obsessed')) {
      for (const intruder of [...aliveIntruders()]) {
        if (intruder.isInspector) continue;
        const room = roomById(intruder.roomId);
        if (room && (room.kind === 'fungal_cavern' || room.tags.includes('fungal'))) {
          intruder.hp -= 0.4 * dt;
          intruder.suspicion = clamp(intruder.suspicion + 0.3 * dt, 0, 100);
          if (intruder.hp <= 0) killIntruder(intruder, 'the spore trails');
        }
      }
    }
    // Obsessed ceiling: intruders keep looking up, suspicion creeping.
    if (resAtLeast('looking_up_ceiling', 'obsessed')) {
      for (const intruder of aliveIntruders()) {
        intruder.suspicion = clamp(intruder.suspicion + 0.15 * dt, 0, 100);
        intruder.fear = clamp(intruder.fear + 0.1 * dt, 0, 100);
      }
      if (stepCount % 100 === 0 && aliveIntruders().length > 0) {
        log(
          state,
          'Somewhere, an intruder looks up at the ceiling. They all do, now. Necks remember.',
          'event',
        );
      }
    }
    if (!aliveIntruders().some((i) => i.roomId === state.coreRoomId && !i.isInspector)) {
      state.coreHp = Math.min(state.coreMaxHp, state.coreHp + 0.08 * dt);
    }

    // Excavation progress and delving discoveries. Each completion
    // reseats the core in the farthest room from the entrance.
    for (const room of state.rooms.filter((r) => r.status === 'excavating')) {
      room.buildRemaining -= dt;
      if (room.buildRemaining <= 0) {
        room.buildRemaining = 0;
        room.status = 'ready';
        room.builtOrder = ++buildOrderCounter;
        const discoverySnapshot =
          lastDig && lastDig.roomId === room.id ? snapshotForDiscovery() : null;
        applyDiscovery(room);
        const terrainNote = seedRoomKindTerrain(room);
        if (discoverySnapshot && lastDig && lastDig.roomId === room.id) {
          lastDig.discoveryDelta = discoveryDeltaSince(discoverySnapshot);
        }
        if (terrainNote) log(state, terrainNote, 'build');
        relocateCore();
      }
    }

    // Probabilistic arrivals: the brighter the mana emission, the more
    // likely a party is drawn to the entrance this substep. Paused
    // while the player raids on foot (the AI dungeon has one guest).
    if (state.mode === 'dungeon') arrivalRoll(dt);

    // Creatures.
    for (const intruder of aliveIntruders()) intruderStep(intruder, dt);
    for (const monster of aliveMonsters()) monsterStep(monster, dt);

    // Hazard vents erupt on their own clock.
    for (const room of readyRooms().filter((r) => r.tags.includes('hazard'))) {
      if (state.time < room.effectCooldownUntil) continue;
      room.effectCooldownUntil = state.time + 10;
      const victims: Array<Intruder | Monster> = [
        ...aliveIntruders().filter((i) => i.roomId === room.id && !i.isInspector),
        ...aliveMonsters().filter((m) => m.roomId === room.id),
      ];
      pushEvent('hazard_vent', `The hazard vent in ${room.name} erupts!`, room.id);
      seedTerrainInRoom(room, 'fire', 1);
      if (victims.length === 0) continue;
      const dmg = 4 + Math.floor(rng() * 4);
      log(
        state,
        `The hazard vent in ${room.name} erupts for ${dmg}, scalding everything inside.`,
        'combat',
      );
      for (const victim of victims) {
        if ('characterId' in victim) {
          victim.fear = clamp(victim.fear + 10, 0, 100);
          damageIntruder(victim, dmg, 'a hazard vent');
        } else if (bandAtLeast(fungalResonance(), 'attuned') && victim.faction === 'dungeon') {
          // Attuned fungal resonance: spore/hazard damage spares your own.
          log(
            state,
            `The vent's scald washes over ${victim.name} harmlessly; the spores protect their own.`,
            'combat',
          );
        } else {
          damageMonster(victim, dmg, 'a hazard vent');
        }
      }
    }

    // Floor bosses reform after their delay, at a cost, when the
    // dungeon can afford it; until then the stair stands unguarded.
    for (const [monsterId, at] of [...bossRespawnAt.entries()]) {
      if (state.time < at) continue;
      const boss = state.monsters.find((m) => m.id === monsterId && !m.alive && m.isFloorBoss);
      if (!boss) {
        bossRespawnAt.delete(monsterId);
        continue;
      }
      if (state.mana < FLOOR_BOSS_RESPAWN_MANA + FLOOR_BOSS_RESPAWN_DP) continue;
      spendMana(FLOOR_BOSS_RESPAWN_MANA);
      state.mana -= FLOOR_BOSS_RESPAWN_DP;
      bossRespawnAt.delete(monsterId);
      const home = roomById(boss.homeRoomId) ?? roomById(boss.roomId)!;
      boss.alive = true;
      boss.hp = boss.maxHp;
      boss.roomId = home.id;
      boss.floor = home.floor;
      const offset = offsetFor(boss.id);
      boss.pos = { x: home.x + offset.x, z: home.z + offset.z };
      const message =
        `${boss.name} reforms in ${home.name}, stone knitting to stone, patient as debt ` +
        `(-${FLOOR_BOSS_RESPAWN_MANA} mana, -${FLOOR_BOSS_RESPAWN_DP} mana). The stair is guarded again. It always is, eventually.`;
      pushEvent('floor_boss_reformed', message, home.id, { monsterId: boss.id });
      log(state, message, 'event');
      storyletDue = true;
    }

    // Ecology upkeep: hunger, nests, survival XP (1s cadence).
    if (stepCount % 10 === 0) {
      for (const monster of aliveMonsters()) {
        if (monster.faction !== 'dungeon') continue;
        const room = roomById(monster.roomId);
        const inNest =
          room?.kind === 'spawner_den' ||
          room?.kind === 'core_chamber' ||
          room?.kind === 'fungal_cavern';
        monster.hunger = tickHunger(monster.hunger ?? 20, 1, inNest);
        const effects = hungerEffects(monster.hunger);
        monster.loyalty = clamp(monster.loyalty + effects.loyaltyDeltaPerMinute / 60, 0, 100);
        if (room) {
          const nest = nestBonus(
            room.kind,
            aliveMonsters().filter((m) => m.roomId === room.id).length,
          );
          if (nest.healPerTick > 0) {
            monster.hp = Math.min(monster.maxHp, monster.hp + nest.healPerTick);
            monster.loyalty = clamp(monster.loyalty + nest.loyaltyPerMinute / 60, 0, 100);
          }
        }
        const invadersPresent = aliveIntruders().some((i) => !i.isInspector && !i.isVisitor);
        if (effects.wanders && !invadersPresent && rng() < 0.02) {
          const neighbours = adjacentReadyRooms(room ?? roomById(monster.homeRoomId)!);
          if (neighbours.length > 0) {
            const dest = neighbours[Math.floor(rng() * neighbours.length)];
            monster.homeRoomId = dest.id;
            log(
              state,
              `${monster.name} wanders off hungry toward ${dest.name}, nose first, dignity later.`,
              'event',
            );
          }
        }
        gainMonsterXp(monster, xpForSurvival(1));
      }
      terrainBeat();
      systemsBeat();
    }

    guildTimers();
    possessionBeat();
    inspectorStep();
    claimContestedRooms();
    refreshRoomLocks();
    storyletBeat();
    checkStoryMilestones();
    checkTagDiscoveries();
    // Emission is recomputed every tick; band crossings whisper.
    updateEmission();
    if (checkEndings(state)) {
      pushEvent(
        'ending',
        state.gameOver
          ? `The Core was destroyed: ${state.ending}. Lesson: attackers reached the Core — ` +
              'next time spend mana on traps/monsters between the entrance and the Core, ' +
              'and keep your Mana glow no louder than your defenses.'
          : `Ending reached: ${state.ending}.`,
      );
    }
  }

  /* --------------------- click-manipulate ------------------------- */

  function manipulateCooldown(key: string, seconds: number): string | null {
    const until = manipulateCooldownUntil.get(key) ?? 0;
    if (state.time < until) {
      return `Still resonating (${Math.ceil(until - state.time)}s left).`;
    }
    manipulateCooldownUntil.set(key, state.time + seconds);
    return null;
  }

  /** Harvest a room's delving discovery. Caller checks depth lock/cooldown. */
  function harvestRoom(room: Room): ActionResult {
    if (room.kind === 'tutorial') {
      return fail('The practice alcove yields nothing but lessons. Practice a station instead.');
    }
    if (room.kind === 'entrance') return fail('The entrance has nothing to harvest but daylight.');
    if (room.status === 'excavating') return fail(`${room.name} is still being excavated.`);
    const harvestError = editableError(room, 'harvest');
    if (harvestError) return fail(harvestError);
    if (room.contested)
      return fail(`${room.name} is contested by the rival dungeon; claim it first.`);
    if (state.time < (room.harvestReadyAt ?? 0)) {
      return fail(
        `${room.name} is picked clean for now (${Math.ceil((room.harvestReadyAt ?? 0) - state.time)}s to regrow).`,
      );
    }
    const yields: Record<string, { mana: number; dp: number; what: string }> = {
      minerals: { mana: 12, dp: 0, what: 'glittering mineral flecks' },
      fungal_grotto: { mana: 8, dp: 0, what: 'a flush of pale mushrooms' },
      treasure_cache: { mana: 0, dp: 10, what: 'forgotten coinage' },
      ancient_ruins: { mana: 0, dp: 6, what: 'carved fragments the surface would pay for' },
      buried_relic: { mana: 8, dp: 0, what: 'residual relic-light' },
      hazard: { mana: 0, dp: 4, what: 'bottled vent-heat' },
      empty: { mana: 3, dp: 0, what: 'seep-water and loose stone' },
    };
    const y = yields[room.discovery ?? 'empty'] ?? yields.empty;
    room.harvestReadyAt = state.time + 60;
    state.mana += y.mana;
    state.mana += y.dp;
    feedAvatarRoom(room, 3);
    const message =
      `Harvested ${room.name}: ${y.what}` +
      `${y.mana ? ` +${y.mana} mana` : ''}${y.dp ? ` +${y.dp} mana` : ''}. It will regrow in 60s.`;
    log(state, message, 'event');
    pushEvent('harvest', message, room.id);
    return ok(message);
  }

  function inspectRoom(room: Room): ActionResult {
    const monstersHere = aliveMonsters().filter((m) => m.roomId === room.id);
    const intrudersHere = aliveIntruders().filter((i) => i.roomId === room.id);
    const bits = [
      `${room.name} (${room.kind.replace(/_/g, ' ')}) at (${room.x}, ${room.z})`,
      room.id === state.coreRoomId ? 'the core is seated here' : null,
      room.status === 'excavating' ? `excavating (${Math.ceil(room.buildRemaining)}s left)` : null,
      `floor ${room.floor + 1}, ${roomCells(room).length} cell(s) (${roomCells(room).length * 36} m²)`,
      room.isBossRoom ? `boss room${room.bossTheme ? ` (${room.bossTheme})` : ''}` : null,
      room.stairToFloor !== undefined ? `stair to floor ${room.stairToFloor + 1}` : null,
      roomEditableInternal(room).editable
        ? 'editable'
        : `locked: ${roomEditableInternal(room).reason}`,

      room.traps > 0
        ? `${room.traps} trap(s)${room.trapArmed === false ? ', disarmed' : ', armed'}`
        : 'no traps',
      room.discovery ? `delving find: ${room.discovery.replace(/_/g, ' ')}` : null,
      room.contested ? 'contested by the rival dungeon' : null,
      monstersHere.length ? `monsters: ${monstersHere.map((m) => m.name).join(', ')}` : null,
      intrudersHere.length ? `adventurers: ${intrudersHere.map((i) => i.name).join(', ')}` : null,
      room.kind === 'tutorial'
        ? `stations: ${Object.entries(state.tutorial.stations)
            .map(([k, v]) => `${k}${v ? ' done' : ''}`)
            .join(', ')}`
        : null,
    ].filter(Boolean);
    return ok(`${bits.join('; ')}.`);
  }

  /** Gate/entrance manipulation: cycle or set open/tolled/locked. */
  function manipulateGate(action: string | undefined): ActionResult {
    const gate = state.resonance.gatekeeper;
    const current = gate.mode !== 'open' && state.time >= gate.until ? 'open' : gate.mode;
    let next: 'open' | 'tolled' | 'locked';
    if (
      !action ||
      action === 'cycle' ||
      action === 'gatekeeper' ||
      action === 'toggle' ||
      action === 'gate-cycle' ||
      action === 'gatekeeper-cycle'
    ) {
      next = current === 'open' ? 'tolled' : current === 'tolled' ? 'locked' : 'open';
    } else if (action === 'open') next = 'open';
    else if (action === 'tolled' || action === 'toll') next = 'tolled';
    else if (action === 'locked' || action === 'lock' || action === 'close') next = 'locked';
    else return fail(`Unknown gate action: ${action}. Use cycle, open, tolled, or locked.`);
    if (next === 'open' && current === 'open') {
      return ok('The entrance gate already stands open.');
    }
    const cost = 4;
    if (state.mana < cost) return fail(`Not enough mana: working the gate costs ${cost} mana.`);
    spendMana(cost);
    gate.mode = next;
    gate.until = next === 'open' ? 0 : state.time + GUILD_TUNING.gateManipulateSeconds;
    noteGateMode();
    accrueResonanceAction('rusty_hinges', 0.8);
    const message =
      next === 'tolled'
        ? `The gatekeeper tolls the entrance for ${GUILD_TUNING.gateManipulateSeconds}s: arrivals and the fleeing pay in mana.`
        : next === 'locked'
          ? `The gatekeeper locks the entrance for ${GUILD_TUNING.gateManipulateSeconds}s: nobody arrives, nobody leaves.`
          : 'The gatekeeper stands aside; the entrance is open.';
    pushEvent('gate', message, ENTRANCE_ROOM_ID, { mode: next });
    log(state, message, 'system');
    return ok(message);
  }

  /* --------------------- boss gate, floors ------------------------ */

  interface BossTheme {
    theme: string;
    species: MonsterSpecies;
    title: string;
    dressingTags: string[];
    abilities: string[];
  }

  /**
   * Derive the floor-boss theme from the dungeon's history: dominant
   * affinity picks species/title/dressing, top resonance adds an
   * epithet tag, kill style (slaughter vs sparing vs lies vs traps)
   * and combination count flavour the theme string. Deterministic
   * for a given state.
   */
  function deriveBossTheme(): BossTheme {
    const byAffinity: Record<AffinityKey, Omit<BossTheme, 'theme'>> = {
      Trap_Architecture: {
        species: 'gargoyle',
        title: 'the Tolling Engine',
        dressingTags: ['iron', 'bells', 'trap', 'boss_dressing'],
        abilities: ['bell-toll shockwave', 'iron hide'],
      },
      Alchemy_Spores: {
        species: 'spore_priest',
        title: 'the Pale Pontiff',
        dressingTags: ['fungus', 'spore', 'moss', 'boss_dressing'],
        abilities: ['spore burst', 'regenerating cap'],
      },
      Blood_Slaughter: {
        species: 'wraith',
        title: 'the Red Accountant',
        dressingTags: ['bone', 'blood', 'boss_dressing'],
        abilities: ['ledger of wounds', 'cold grasp'],
      },
      Psychological_Deception: {
        species: 'mimic',
        title: 'the Honest Chest',
        dressingTags: ['gold', 'mirror', 'illusion', 'boss_dressing'],
        abilities: ['false treasure', 'mirrored teeth'],
      },
      Arcane_Engineering: {
        species: 'gargoyle',
        title: 'the Rune That Walks',
        dressingTags: ['rune', 'magic', 'crystal', 'boss_dressing'],
        abilities: ['rune ward', 'gravity slam'],
      },
      Chaos_Synthesis: {
        species: 'mimic',
        title: 'the Unfinished Joke',
        dressingTags: ['chaos', 'relic', 'boss_dressing'],
        abilities: ['mutation surge', 'punchline bite'],
      },
      Dungeon_Ecology: {
        species: 'spider',
        title: 'the Mother of the Deep',
        dressingTags: ['nest', 'silk', 'organic', 'boss_dressing'],
        abilities: ['web snare', 'brood call'],
      },
    };
    let dominant: AffinityKey = AFFINITIES[0];
    for (const key of AFFINITIES) {
      if (state.affinities[key] > state.affinities[dominant]) dominant = key;
    }
    const base = byAffinity[dominant];
    const topResonance = state.resonance.topIds[0];
    const resonanceLabel = topResonance
      ? (RESONANCE_BY_ID[topResonance]?.label.toLowerCase() ?? topResonance)
      : null;
    const killStyle =
      state.stats.liesTold > state.stats.kills
        ? "a liar's dungeon"
        : state.stats.spared > state.stats.kills
          ? 'a merciful dungeon'
          : state.stats.kills >= 20
            ? 'a slaughterhouse'
            : state.stats.kills > 0
              ? 'blooded stone'
              : 'unblooded stone';
    const comboNote =
      state.combinations.length > 0 ? `, ${state.combinations.length} combination(s) woven in` : '';
    const theme =
      `${AFFINITY_LABELS[dominant]} guardian, ${base.title}` +
      `${resonanceLabel ? `, shaped by ${resonanceLabel} resonance` : ''}` +
      `; ${killStyle}${comboNote}`;
    return { theme, ...base };
  }

  /**
   * Designate the boss room for the next floor. The room must be
   * ready, editable, on the current deepest floor, and imposing
   * (footprint >= BOSS_ROOM_MIN_CELLS cells). The strongest dungeon
   * monster already there is promoted, otherwise a themed boss is
   * spawned. Re-designating another room transfers the title (the
   * old boss is demoted) until the stair is built.
   */
  function designateBossRoomInternal(roomId: string): ActionResult {
    if (state.gameOver) return fail('The game is over.');
    const room = roomById(roomId);
    if (!room) return fail('No such room to designate as the boss room.');
    if (state.bossGate.bossRoomId === roomId && room.isBossRoom) {
      return ok(`${room.name} is already the boss room, guarded by ${state.bossGate.bossName}.`);
    }
    if (room.kind === 'entrance' || room.kind === 'tutorial') {
      return fail('The entrance and practice alcove cannot be the boss room.');
    }
    if (room.floor !== state.floorsUnlocked) {
      return fail(
        `The boss room must be on the current deepest floor (floor ${state.floorsUnlocked + 1}); ` +
          `${room.name} is on floor ${room.floor + 1}.`,
      );
    }
    const area = roomCells(room).length;
    if (area < BOSS_ROOM_MIN_CELLS) {
      return fail(
        `${room.name} is not imposing enough: a boss room needs a footprint of at least ` +
          `${BOSS_ROOM_MIN_CELLS} cells (${BOSS_ROOM_MIN_CELLS * 36} m²); it has ${area} cell(s) ` +
          `(${area * 36} m²). Dig a bigger room (reroll footprints) and designate that.`,
      );
    }
    const error = editableError(room, 'designate this room as the boss room');
    if (error) return fail(error);

    // Transfer: demote the previous designation, if any.
    if (state.bossGate.bossRoomId && state.bossGate.bossRoomId !== roomId) {
      const oldRoom = roomById(state.bossGate.bossRoomId);
      if (oldRoom) {
        oldRoom.isBossRoom = false;
        oldRoom.bossTheme = undefined;
        oldRoom.tags = oldRoom.tags.filter((t) => t !== 'boss_room');
      }
      for (const m of state.monsters) {
        if (m.isFloorBoss && m.homeRoomId === state.bossGate.bossRoomId) {
          m.isFloorBoss = false;
          m.bossTheme = undefined;
          bossRespawnAt.delete(m.id);
        }
      }
    }

    refreshDerived();
    const theme = deriveBossTheme();
    const nextFloor = state.floorsUnlocked + 1;
    const bossHp = MONSTER_HP[theme.species] + 60 + 25 * (nextFloor - 1) + state.dungeonLevel * 4;
    // Promote the strongest living dungeon monster in the room, else spawn.
    let boss = aliveMonsters()
      .filter((m) => m.faction === 'dungeon' && m.roomId === room.id)
      .sort((a, b) => b.maxHp - a.maxHp)[0];
    if (boss) {
      if (boss.stage === 1) promoteMonster(boss);
      boss.maxHp = Math.max(boss.maxHp, bossHp);
      boss.hp = boss.maxHp;
      boss.homeRoomId = room.id;
      boss.floor = room.floor;
      if (!boss.name.includes(theme.title)) {
        boss.name = `${boss.name.replace(/^Great /, '')}, ${theme.title}`;
      }
    } else {
      const id = nextId('monster');
      const offset = offsetFor(id);
      const names = MONSTER_NAMES[theme.species];
      const baseName =
        names.find((n) => !state.monsters.some((m) => m.name.startsWith(n))) ?? names[0];
      boss = {
        id,
        species: theme.species,
        name: `${baseName}, ${theme.title}`,
        stage: 2,
        boss: true,
        hp: bossHp,
        maxHp: bossHp,
        loyalty: 100,
        fear: 0,
        quirk: `guards the stair; abilities: ${theme.abilities.join(', ')}`,
        deeds: 0,
        roomId: room.id,
        floor: room.floor,
        alive: true,
        faction: 'dungeon',
        homeRoomId: room.id,
        pos: { x: room.x + offset.x, z: room.z + offset.z },
        heading: 0,
        attackCooldown: 0,
        command: 'guard',
      };
      state.monsters.push(boss);
      state.stats.bossPromotions += 1;
      discoverElements(state, MONSTER_DISCOVERIES[theme.species], `the rising of ${boss.name}`);
    }
    boss.isFloorBoss = true;
    boss.bossTheme = theme.theme;
    boss.boss = true;
    boss.stage = 2;
    boss.command = 'guard';

    room.isBossRoom = true;
    room.bossTheme = theme.theme;
    for (const tag of ['boss_room', ...theme.dressingTags]) {
      if (!room.tags.includes(tag)) room.tags.push(tag);
    }
    state.bossGate.bossRoomId = room.id;
    state.bossGate.bossName = boss.name;
    state.bossGate.bossTheme = theme.theme;
    state.bossGate.required = false;
    addMemoryTag(state, 'boss_room_designated');
    const needed = levelRequiredForFloor(nextFloor);
    const message =
      `${room.name} is designated the boss room (${area} cells, ${area * 36} m²). ` +
      `${boss.name} rises as its guardian — ${theme.theme}. ` +
      (state.dungeonLevel >= needed
        ? `Build the stair down from here to open floor ${nextFloor + 1}.`
        : `The stair to floor ${nextFloor + 1} opens at dungeon level ${needed} (now ${state.dungeonLevel}).`);
    pushEvent('boss_designated', message, room.id, {
      bossName: boss.name,
      bossTheme: theme.theme,
      nextFloor,
    });
    log(state, message, 'system');
    fireStoryBeat(state, 'boss_designated');
    storyletDue = true;
    return ok(message);
  }

  /**
   * Build the stair down from the designated boss room: requires the
   * boss gate satisfied and dungeonLevel >= 5 * nextFloor. Creates
   * the stair edge plus a landing room on the next floor (same
   * anchor coordinates, 2-cell footprint), increments
   * floorsUnlocked, resets the boss gate, and reseats the core at
   * maximum depth (the landing, until deeper rooms are dug).
   */
  function buildStairDownInternal(roomId: string): ActionResult {
    if (state.gameOver) return fail('The game is over.');
    const room = roomById(roomId);
    if (!room) return fail('No such room to build a stair from.');
    const nextFloor = state.floorsUnlocked + 1;
    if (!state.bossGate.bossRoomId) {
      return fail(
        'No boss room guards the way down yet. Designate an imposing room ' +
          `(${BOSS_ROOM_MIN_CELLS}+ cells) on floor ${state.floorsUnlocked + 1} as the boss room first.`,
      );
    }
    if (state.bossGate.bossRoomId !== roomId) {
      const bossRoom = roomById(state.bossGate.bossRoomId);
      return fail(
        `The stair must be built from the boss room (${bossRoom?.name ?? state.bossGate.bossRoomId}), ` +
          `guarded by ${state.bossGate.bossName}. Parties descend past the guardian, or not at all.`,
      );
    }
    const needed = levelRequiredForFloor(nextFloor);
    if (state.dungeonLevel < needed) {
      return fail(
        `Floor ${nextFloor + 1} needs dungeon level ${needed} (now ${state.dungeonLevel}; ` +
          `spend ${needed * MANA_PER_DUNGEON_LEVEL - Math.floor(state.manaSpentTotal)} more mana). ` +
          'The boss room is ready and waiting.',
      );
    }
    const error = editableError(room, 'build the stair down');
    if (error) return fail(error);
    if (room.stairToFloor !== undefined) {
      return fail(`${room.name} already has a stair to floor ${room.stairToFloor + 1}.`);
    }

    const guardianName = state.bossGate.bossName ?? 'the guardian';
    room.stairToFloor = nextFloor;
    const landing: Room = {
      id: nextId('room'),
      kind: 'stairwell',
      name: `Stair Landing — Floor ${nextFloor + 1}`,
      x: room.x,
      z: room.z,
      floor: nextFloor,
      cells: [
        { x: room.x, z: room.z },
        { x: room.x >= BUILD_BOUNDS ? room.x - 1 : room.x + 1, z: room.z },
      ],
      shapeId: 'landing_pair',
      stairToFloor: room.floor,
      level: 1,
      tags: ['stair', 'landing', 'stone'],
      locked: false,
      status: 'ready',
      buildRemaining: 0,
      buildTotal: 0,
      traps: 0,
      trapCooldownUntil: 0,
      effectCooldownUntil: 0,
      discovery: null,
      contested: false,
      builtOrder: ++buildOrderCounter,
    };
    state.rooms.push(landing);
    state.floorsUnlocked = nextFloor;
    state.stats.built += 1;
    state.bossGate = {
      nextFloor: nextFloor + 1,
      required: false,
      bossRoomId: null,
      bossName: null,
      bossTheme: null,
    };
    updateBossGate();
    addMemoryTag(state, `floor_${nextFloor}_opened`);
    const message =
      `The stair opens from ${room.name} down to ${landing.name}. ` +
      `Floor ${nextFloor + 1} is open for delving; ${guardianName} ` +
      'keeps the way. The core slides to the back of the dungeon.';
    pushEvent('stair_down', message, landing.id, {
      fromRoomId: room.id,
      landingRoomId: landing.id,
      floor: nextFloor,
    });
    log(state, message, 'build');
    fireStoryBeat(state, 'stair_down');
    storyletDue = true;
    relocateCore();
    refreshRoomLocks();
    return ok(message);
  }

  /** Read and collect a plot drop into the lore collection. */
  function collectDrop(drop: DroppedItem): ActionResult {
    if (drop.collected) {
      return ok(
        `Already read: "${drop.plotTitle}" (${drop.partyName}, threat ${drop.partyThreat}, ` +
          `strength ${drop.partyStrength}). ${drop.plotText}`,
      );
    }
    drop.collected = true;
    if (!state.loreCollection.some((l) => l.title === drop.plotTitle)) {
      state.loreCollection.push({
        id: drop.id,
        title: drop.plotTitle,
        text: drop.plotText,
        partyName: drop.partyName,
        partyThreat: drop.partyThreat,
        partyStrength: drop.partyStrength,
        letterSubject: drop.letterSubject,
        letterBody: drop.letterBody,
      });
    }
    addMemoryTag(state, 'lore_collected');
    evaluateDeeds();
    const message =
      `Read ${drop.name}: "${drop.plotTitle}" — carried by ${drop.partyName} ` +
      `(threat ${drop.partyThreat}, strength ${drop.partyStrength}). ${drop.plotText}`;
    pushEvent('lore_collected', message, drop.roomId, { dropId: drop.id });
    log(state, message, 'narrative');
    fireStoryBeat(state, 'first_lore');
    storyletDue = true;
    return ok(message);
  }

  /* ------------------------- player actions ------------------------- */

  const engine: GameEngine = {
    getState: () => {
      refreshRoomLocks();
      refreshPossessionAvailability();
      return clone(state);
    },

    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    absorbItem(itemId) {
      if (state.gameOver) return fail('The game is over.');
      // Absorbing a plot drop reads and collects it instead.
      const drop = state.droppedItems.find((d) => d.id === itemId);
      if (drop) {
        const result = collectDrop(drop);
        notify();
        return result;
      }
      const item = state.inventory.find((i) => i.id === itemId && i.count > 0);
      if (!item) return fail(`No ${itemId} in inventory to absorb.`);
      item.count -= 1;
      if (item.count <= 0) state.inventory = state.inventory.filter((i) => i !== item);
      state.mana += item.manaValue;
      state.mana += item.dpValue;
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
      const absorbVector = item.tags.some((t) => ['mushroom', 'spore', 'fungus'].includes(t))
        ? 'mushrooms'
        : item.tags.includes('gold')
          ? 'gold_coins'
          : item.tags.includes('bone')
            ? 'bones'
            : item.tags.includes('book')
              ? 'books'
              : item.tags.includes('flame')
                ? 'torch_flame'
                : null;
      if (absorbVector) accrueResonanceAction(absorbVector, 1.2);
      const discovered = discoverElements(
        state,
        ABSORB_DISCOVERIES[item.id],
        `absorbing ${item.name}`,
      );
      const discoveryNote =
        discovered.length > 0 ? ` Discovered: ${discovered.join(', ')} — now combinable.` : '';
      log(
        state,
        `Absorbed ${item.name}: +${item.manaValue} mana, +${item.dpValue} mana.${blueprintNote}`,
        'event',
      );
      if (item.id === 'corpse') {
        registerBreach('no_desecration', 'an intruder corpse was absorbed instead of returned.');
      }
      const hungry = state.monsters
        .filter((m) => m.alive && m.faction === 'dungeon')
        .sort((a, b) => (b.hunger ?? 0) - (a.hunger ?? 0))[0];
      if (hungry) hungry.hunger = Math.max(0, (hungry.hunger ?? 0) - feedValue('absorb'));
      feedAvatar(biomeForElement(item.id), 3);
      markTutorialStation('absorb');
      notify();
      return ok(
        `Absorbed ${item.name} (+${item.manaValue} mana, +${item.dpValue} mana).${blueprintNote}${discoveryNote}`,
      );
    },

    canBuildAt(optionId, x, z, opts) {
      const placement = validatePlacement(optionId, x, z, opts);
      const { error, hint, footprint, shapeId, manaCost, dpCost } = placement;
      return error
        ? { ok: false, message: error, hint, footprint, shapeId, manaCost, dpCost }
        : {
            ok: true,
            message:
              `You sense ${hint.label} there. Footprint ${footprint?.length ?? 0} cells ` +
              `(${(footprint?.length ?? 0) * 36} m², ${placement.shapeId}) ` +
              `for ${manaCost} mana / ${dpCost} mana on floor ${placement.floor + 1}.`,
            hint,
            footprint,
            shapeId,
            manaCost,
            dpCost,
          };
    },

    buildAt(optionId, x, z, opts) {
      const placement = validatePlacement(optionId, x, z, opts);
      const { option, error, hint, footprint, shapeId, manaCost, dpCost } = placement;
      if (error || !option || !footprint || manaCost === undefined || dpCost === undefined) {
        return {
          ok: false,
          message: error ?? 'Cannot dig there.',
          hint,
          footprint,
          shapeId,
          manaCost,
          dpCost,
        };
      }
      const undoBefore = {
        manaSpentBefore: state.manaSpentTotal,
        levelBefore: state.dungeonLevel,
        discoveredBefore: state.dungeonDiscovered,
        affinityBefore: state.affinities[option.affinity],
        discoveredElementsBefore: [...state.discoveredElements],
        statsBuiltBefore: state.stats.built,
        coreRoomIdBefore: state.coreRoomId,
      };
      spendMana(manaCost);
      state.mana -= dpCost;
      const sameKind = state.rooms.filter((r) => r.kind === option.kind).length;
      const area = footprint.length;
      // Build time scales with footprint area (area 2 = old pace).
      // Build time uses the unscaled area price: level scaling is a
      // mana sink, not a slower shovel.
      const buildTotal =
        (6 + footprintForSeed(state.seed, optionId, x, z, opts).manaCost / 5) * (0.75 + area / 8);
      const room: Room = {
        id: nextId('room'),
        kind: option.kind,
        name: sameKind > 0 ? `${option.name} ${sameKind + 1}` : option.name,
        x,
        z,
        floor: placement.floor,
        cells: footprint.map((c) => ({ ...c })),
        shapeId: placement.shapeId,
        level: 1,
        tags: [...option.tags],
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
      lastDig = {
        roomId: room.id,
        manaCost,
        dpCost,
        affinity: option.affinity,
        discoveryDelta: null,
        ...undoBefore,
      };
      state.stats.built += 1;
      // Diminishing affinity for duplicate room kinds, so spamming one
      // room type cannot rush a dominance ending. Bigger footprints
      // teach a little more.
      gainAffinity(
        state,
        option.affinity,
        (sameKind === 0 ? option.affinityGain : 1) + Math.floor(Math.max(0, area - 2) / 2),
      );
      discoverElements(
        state,
        ROOM_DISCOVERIES[option.kind],
        `shaping the ${option.name.toLowerCase()}`,
      );
      const message =
        `Excavation begun: ${room.name} at (${x}, ${z}) on floor ${placement.floor + 1} — ` +
        `${area} cells (${area * 36} m², ${placement.shapeId}) for ${manaCost} mana / ${dpCost} mana; ` +
        `you sense ${hint.label} in the rock.`;
      log(state, message, 'build');
      pushEvent('excavation_started', message, room.id, {
        floor: placement.floor,
        area,
        shapeId: placement.shapeId ?? '',
      });
      accrueResonanceAction('loose_rocks', 0.7);
      feedAvatarRoom(room, 8);
      markTutorialStation('dig');
      notify();
      return { ok: true, message, roomId: room.id, hint, footprint, shapeId, manaCost, dpCost };
    },

    digHint(x, z, floor = 0) {
      return hintForCell(state.seed, x, z, currentDelvingBias(), floor);
    },

    undoLastDig() {
      return undoLastDigInternal();
    },

    undoInfo() {
      return undoInfoInternal();
    },

    experimentationFree() {
      return experimentationFree();
    },

    candidateCells(floor) {
      const seen = new Set<string>();
      const cells: Array<{ x: number; z: number; floor: number; hint: DigHint }> = [];
      for (const room of readyRooms().filter((r) => r.kind !== 'tutorial')) {
        if (floor !== undefined && room.floor !== floor) continue;
        for (const cell of roomCells(room)) {
          for (const [dx, dz] of [
            [1, 0],
            [-1, 0],
            [0, 1],
            [0, -1],
          ] as const) {
            const x = cell.x + dx;
            const z = cell.z + dz;
            const key = `${room.floor},${x},${z}`;
            if (seen.has(key)) continue;
            seen.add(key);
            if (Math.abs(x) > BUILD_BOUNDS || Math.abs(z) > BUILD_BOUNDS) continue;
            const occupied = state.rooms.some(
              (r) => r.floor === room.floor && roomCells(r).some((c) => c.x === x && c.z === z),
            );
            if (occupied) continue;
            cells.push({
              x,
              z,
              floor: room.floor,
              hint: hintForCell(state.seed, x, z, currentDelvingBias(), room.floor),
            });
          }
        }
      }
      cells.sort(
        (a, b) =>
          a.floor - b.floor || cellDepth(a.x, a.z) - cellDepth(b.x, b.z) || a.z - b.z || a.x - b.x,
      );
      return cells;
    },

    footprintFor(optionId, x, z, opts) {
      const fp = footprintForSeed(state.seed, optionId, x, z, opts);
      return { ...fp, ...levelScaledCosts(fp, state.dungeonLevel) };
    },

    roomEditable(roomId) {
      const room = roomById(roomId);
      if (!room) {
        return { editable: false, reason: `No such room: ${roomId}.`, depth: -1 };
      }
      return roomEditableInternal(room);
    },

    designateBossRoom(roomId) {
      const result = designateBossRoomInternal(roomId);
      if (result.ok) notify();
      return result;
    },

    buildStairDown(roomId) {
      const result = buildStairDownInternal(roomId);
      if (result.ok) notify();
      return result;
    },

    placeTrap(roomId) {
      if (state.gameOver) return fail('The game is over.');
      const room = roomById(roomId);
      const error = editableError(room, 'place a trap');
      if (error || !room) return fail(error ?? 'No such room.');
      if (room.traps >= MAX_TRAPS_PER_ROOM) {
        return fail(`${room.name} already bristles with ${MAX_TRAPS_PER_ROOM} traps.`);
      }
      const trapMana = levelScaledManaCost(TRAP_MANA_COST, state.dungeonLevel);
      const trapDp = levelScaledDpCost(TRAP_DP_COST, state.dungeonLevel);
      if (state.mana < trapMana + trapDp) {
        return fail(`Not enough resources: a trap costs ${trapMana} mana / ${trapDp} mana.`);
      }
      spendMana(trapMana);
      state.mana -= trapDp;
      room.traps += 1;
      room.trapArmed = true;
      gainAffinity(state, 'Trap_Architecture', 1);
      const message = `Trap set in ${room.name} (${room.traps}/${MAX_TRAPS_PER_ROOM}).`;
      log(state, message, 'build');
      pushEvent('trap_placed', message, room.id);
      accrueResonanceAction('rusty_hinges', 0.7);
      feedAvatarRoom(room, 3);
      markTutorialStation('trap');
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
      if (experimentationFree()) {
        const manaRefund = levelScaledManaCost(TRAP_MANA_COST, state.dungeonLevel);
        const dpRefund = levelScaledDpCost(TRAP_DP_COST, state.dungeonLevel);
        state.mana += manaRefund;
        state.mana += dpRefund;
        const message =
          `Trap removed from ${room.name}; full refund +${manaRefund} mana / +${dpRefund} mana ` +
          '(free experimentation until the first party).';
        log(state, message, 'build');
        pushEvent('trap_removed', message, room.id);
        notify();
        return ok(message);
      }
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
      if (room.id === state.coreRoomId || room.kind === 'core_chamber') {
        return fail(
          'The Core Chamber is the heart of the dungeon; it cannot be repurposed. Dig deeper and the core will move on, freeing this room.',
        );
      }
      if (room.stairToFloor !== undefined || room.kind === 'stairwell') {
        return fail(`${room.name} holds the stair; it cannot be repurposed.`);
      }
      const error = editableError(room, 'repurpose this room');
      if (error) return fail(error);
      const option = BUILD_OPTIONS.find((o) => o.id === optionId);
      if (!option) return fail(`Unknown build option: ${optionId}.`);
      if (option.kind === room.kind) return fail(`${room.name} already is a ${option.name}.`);
      const gate = buildGateError(option);
      if (gate) return fail(gate);
      const free = experimentationFree();
      const manaCost = free
        ? 0
        : levelScaledManaCost(Math.ceil(option.manaCost / 2), state.dungeonLevel);
      const dpCost = free ? 0 : levelScaledDpCost(Math.ceil(option.dpCost / 2), state.dungeonLevel);
      if (state.mana < manaCost + dpCost) {
        return fail(
          `Not enough resources: repurposing into ${option.name} costs ${manaCost} mana / ${dpCost} mana.`,
        );
      }
      spendMana(manaCost);
      state.mana -= dpCost;
      const oldName = room.name;
      const sameKind = state.rooms.filter((r) => r.kind === option.kind && r.id !== room.id).length;
      room.kind = option.kind;
      room.name = sameKind > 0 ? `${option.name} ${sameKind + 1}` : option.name;
      room.tags = [...option.tags];
      if (room.isBossRoom && !room.tags.includes('boss_room')) room.tags.push('boss_room');
      discoverElements(
        state,
        ROOM_DISCOVERIES[option.kind],
        `shaping the ${option.name.toLowerCase()}`,
      );
      gainAffinity(state, option.affinity, Math.ceil(option.affinityGain / 2));
      feedAvatarRoom(room, 6);
      const terrainNote = seedRoomKindTerrain(room);
      const message =
        `${oldName} is repurposed into ${room.name}.` +
        (free ? ' Free while no party has come — experiment away.' : '') +
        (terrainNote ? ` ${terrainNote}` : '');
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
          readyRooms().find((r) => r.kind === 'spawner_den' && roomEditableInternal(r).editable) ??
          readyRooms().find((r) => r.id === state.coreRoomId && roomEditableInternal(r).editable);
        if (!room) {
          return fail(
            'Every spawner den and the Core Chamber are locked by adventurer depth. ' +
              'Choose an unlocked room (editable, deeper than every adventurer) to spawn in.',
          );
        }
      }

      if (state.lockedPaths.includes(option.affinity)) {
        return fail(
          `The path of ${AFFINITY_LABELS[option.affinity]} is locked; ${option.name} is refused.`,
        );
      }
      if (option.requiresBlueprint && !state.blueprints.includes(option.requiresBlueprint)) {
        return fail(
          `${option.name} needs the ${option.requiresBlueprint.replace(/_/g, ' ')} blueprint.`,
        );
      }
      if (
        option.requiresAffinity &&
        state.affinities[option.requiresAffinity] < AFFINITY_THRESHOLD
      ) {
        return fail(
          `${option.name} needs ${AFFINITY_LABELS[option.requiresAffinity]} awakened (${AFFINITY_THRESHOLD}).`,
        );
      }
      const spawnCosts = levelScaledCosts(option, state.dungeonLevel);
      if (state.mana < spawnCosts.manaCost + spawnCosts.dpCost) {
        return fail(
          `Not enough resources: ${option.name} costs ${spawnCosts.manaCost} mana / ${spawnCosts.dpCost} mana.`,
        );
      }
      spendMana(spawnCosts.manaCost);
      state.mana -= spawnCosts.dpCost;
      const usedNames = new Set(state.monsters.map((m) => m.name));
      const catalogNames = MONSTER_NAMES[species].filter((n) => !usedNames.has(n));
      const name =
        catalogNames.length > 0 && rng() < 0.5
          ? catalogNames[Math.floor(rng() * catalogNames.length)]
          : monsterName(
              species,
              state.seed + state.monsters.length * 37 + Math.floor(rng() * 1000),
              usedNames,
            );
      const id = nextId('monster');
      const offset = offsetFor(id);
      const monster: Monster = {
        command: 'guard',
        id,
        species,
        name,
        stage: 1,
        boss: false,
        // Spawned monsters toughen with the dungeon (+10% HP per level
        // above 1) so defense keeps pace with threat scaling.
        hp:
          Math.round(MONSTER_HP[species] * (1 + 0.15 * (state.dungeonLevel - 1))) +
          3 * prestigeTier(state, 'lair_masterwork'),
        maxHp:
          Math.round(MONSTER_HP[species] * (1 + 0.15 * (state.dungeonLevel - 1))) +
          3 * prestigeTier(state, 'lair_masterwork'),
        loyalty: Math.round(40 + rng() * 40),
        fear: Math.round(10 + rng() * 40),
        quirk: MONSTER_QUIRKS[Math.floor(rng() * MONSTER_QUIRKS.length)],
        deeds: 0,
        roomId: room.id,
        floor: room.floor,
        alive: true,
        faction: 'dungeon',
        homeRoomId: room.id,
        pos: { x: room.x + offset.x, z: room.z + offset.z },
        heading: 0,
        attackCooldown: 0,
        xp: 0,
        level: 1,
        hunger: 20,
      };
      state.monsters.push(monster);
      discoverElements(
        state,
        MONSTER_DISCOVERIES[species],
        `the birth of ${name} the ${option.name}`,
      );
      gainAffinity(state, option.affinity, option.affinityGain);
      if (option.affinity !== 'Dungeon_Ecology') gainAffinity(state, 'Dungeon_Ecology', 2);
      feedAvatarRoom(room, 4);
      log(
        state,
        `${name} the ${option.name} is born in ${room.name}. It ${monster.quirk}.`,
        'event',
      );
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
      const intruder = state.intruders.find((i) => i.alive && !i.isInspector) ?? null;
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
          // Two independent rolls: flee, else lash out.
          const fleeRoll = rng();
          if (fleeRoll < 0.3) {
            repelIntruder(intruder, 'flees from the impossible voice', false);
          } else if (rng() < 0.3) {
            state.coreHp -= 2;
            log(
              state,
              `${intruder.name} lashes out at the walls, cracking the core for 2.`,
              'combat',
            );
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
          speakerName: d.speaker_name,
          text: d.text,
          emotionalState: d.emotional_state,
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
      markTutorialStation('speak');
      notify();
      return ok(
        outcome === 'CLARIFY'
          ? (turn.intent_classification.clarifying_question_if_needed ?? 'The dungeon hesitates.')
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
          if (target.isInspector) {
            registerBreach('envoy_sanctity', `the core's will was turned on ${target.name}.`);
            log(state, `${target.name} does not so much as blink.`, 'system');
            return;
          }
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
        } else if (
          upper.includes('TRADE') ||
          upper.includes('BARGAIN') ||
          upper.includes('BRIBE')
        ) {
          const gold = state.inventory.find((i) => i.id === 'gold_coins' && i.count > 0);
          if (gold) {
            gold.count -= 1;
            if (gold.count <= 0) state.inventory = state.inventory.filter((i) => i !== gold);
            target.trust = clamp(target.trust + 10, 0, 100);
            log(
              state,
              `Gold changes hands. ${target.name} trusts the walls a little more.`,
              'narrative',
            );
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
      const room = roomById(roomId ?? state.coreRoomId);
      const error = editableError(room, 'create a combination');
      if (error || !room) return fail(error ?? 'No such room.');
      const validation = validateCombination(elementIds, undefined, state.discoveredElements);
      if (!validation.ok) return fail(validation.reason ?? 'Invalid combination.');
      const comboTagAliases: Record<string, string[]> = {
        mushrooms: ['spore', 'organic'],
        fungal_room: ['spore', 'organic', 'moss'],
        loose_rocks: ['mineral', 'iron', 'structure', 'stone'],
        gold_coins: ['gold', 'greed'],
        bones: ['bone', 'death', 'organic'],
        torch_flame: ['flame', 'light'],
        books: ['book', 'memory', 'mind'],
        jumping_repeatedly: ['gravity', 'volatile'],
      };
      const result: CombinationResult = {
        ...resolveCombination(
          elementIds,
          rng,
          undefined,
          {
            tags: state.resonance.topIds.flatMap((id) => [
              ...(RESONANCE_BY_ID[id]?.storyletTags ?? []),
              ...(comboTagAliases[id] ?? []),
            ]),
            topIds: state.resonance.topIds,
            emergent: emergentComboActive(state.resonance),
          },
          state.discoveredElements,
        ),
        roomId: room.id,
      };
      // Level-scaled combine price (displayed element costs scale the
      // same way in stat screen / tool label).
      Object.assign(result, levelScaledCosts(result, state.dungeonLevel));
      if (state.mana < result.manaCost + result.dpCost) {
        return fail(
          `Not enough resources: ${result.name} costs ${result.manaCost} mana / ${result.dpCost} mana.`,
        );
      }
      spendMana(result.manaCost);
      state.mana -= result.dpCost;
      state.combinations.push(result);
      state.stats.combos += 1;
      gainAffinity(state, 'Chaos_Synthesis', 5);
      if (result.affinity !== 'Chaos_Synthesis') gainAffinity(state, result.affinity, 3);
      for (const tag of result.tags) {
        const blueprint = TAG_BLUEPRINT[tag];
        if (blueprint && unlockBlueprint(blueprint)) {
          log(
            state,
            `The combination teaches a blueprint: ${blueprint.replace(/_/g, ' ')}.`,
            'system',
          );
        }
      }
      addMemoryTag(
        state,
        `combo_${result.name
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '_')
          .replace(/^_+|_+$/g, '')
          .slice(0, 32)}`,
      );
      log(
        state,
        `Combination created in ${room.name}: ${result.name} (stability ${result.stability}%). ${result.effect}`,
        'event',
      );
      if (result.tags.includes('undead') || elementIds.includes('undead_ichor')) {
        registerBreach('no_desecration', `undeath was woven into ${result.name}.`);
      }
      pushEvent('combination', `${result.name} is created in ${room.name}.`, room.id);
      for (const elementId of elementIds) feedAvatar(biomeForElement(elementId), 4);
      // Alchemy seeds terrain: fire/water/ice/oil/spore elements leave
      // their substance on the room floor.
      const comboHaystack = `${elementIds.join(' ')} ${result.tags.join(' ')}`.toLowerCase();
      const terrainKind: TerrainKind | null = /torch_flame|flame|fire|ember/.test(comboHaystack)
        ? 'fire'
        : /holy_water|water/.test(comboHaystack)
          ? 'water'
          : /ice|frost/.test(comboHaystack)
            ? 'ice'
            : /oil/.test(comboHaystack)
              ? 'oil'
              : /spore|fungal/.test(comboHaystack)
                ? 'spores'
                : null;
      if (terrainKind) {
        seedTerrainInRoom(room, terrainKind, 1);
        log(state, `The combination leaves ${terrainKind} on the floor of ${room.name}.`, 'event');
      }

      let backfireNote = '';
      if (rng() * 100 > result.stability) {
        const manaLoss = Math.min(state.mana, 5 + Math.floor(rng() * 11));
        spendMana(manaLoss);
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
      if (monster.faction === 'rival')
        return fail(`${monster.name} serves the rival core; it cannot be promoted.`);
      if (monster.stage === 2) return fail(`${monster.name} is already a boss.`);
      const monsterRoom = roomById(monster.roomId);
      const promoteError = monsterRoom ? editableError(monsterRoom, 'promote a monster') : null;
      if (promoteError) return fail(promoteError);
      if (monster.deeds < 2 && monster.loyalty < 75) {
        return fail(
          `${monster.name} needs 2 deeds (has ${monster.deeds}) or 75 loyalty (has ${monster.loyalty}) to evolve.`,
        );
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
        const raw =
          detection.kind === 'linger'
            ? RESONANCE_CONFIG.lingerRatePerSec * detection.strength * dt
            : detection.points;
        if (accrueResonance(detection.vectorId, raw, { passive, engagement })) notable = true;
        // Streak fatigue: linger builds by time, repeated actions by count.
        const streak = resonanceStreaks.get(detection.vectorId) ?? 0;
        resonanceStreaks.set(detection.vectorId, streak + (detection.kind === 'linger' ? dt : 1));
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
        const sources = verb.vectorIds.map((id) => RESONANCE_BY_ID[id]?.label ?? id).join(' or ');
        return fail(
          `${verb.label} is locked: reach Resonant (${BAND_THRESHOLD.resonant}) in ${sources} first.`,
        );
      }
      const cooldownUntil = state.resonance.verbCooldownUntil[verbId] ?? 0;
      if (state.time < cooldownUntil) {
        return fail(
          `${verb.label} is still resonating (${Math.ceil(cooldownUntil - state.time)}s left).`,
        );
      }
      if (state.mana < tuning.manaCost) {
        return fail(`Not enough mana: ${verb.label} costs ${tuning.manaCost} mana.`);
      }

      // Resolve effects first; only charge mana/cooldown on success.
      // Resonance verbs are Core powers: depth-locked rooms do not block them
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
        noteGateMode();
        eventRoomId = ENTRANCE_ROOM_ID;
        message =
          gate.mode === 'tolled'
            ? `The gatekeeper tolls the entrance for ${tuning.duration}s: arrivals and the fleeing pay in mana.`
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
          room = (bestId ? roomById(bestId) : undefined) ?? roomById(state.coreRoomId)!;
        }
        const dmg = Math.round(12 + resValue('looking_up_ceiling') / 8);
        const victims = aliveIntruders().filter((i) => i.roomId === room!.id && !i.isInspector);
        for (const victim of [...victims]) {
          victim.fear = clamp(victim.fear + 20, 0, 100);
          damageIntruder(victim, dmg, 'the falling ceiling');
        }
        eventRoomId = room.id;
        message =
          victims.length > 0
            ? `The ceiling of ${room.name} lets go: ${dmg} damage to ${victims.length} intruder(s) who finally look up.`
            : `A slab crashes down in ${room.name}. Nobody was under it. The ceiling is patient.`;
      } else if (verbId === 'kinetic_shockwave') {
        const dmg = Math.round(8 + resValue('jumping_repeatedly') / 8);
        const core = roomById(state.coreRoomId)!;
        const entrance = roomById(ENTRANCE_ROOM_ID)!;
        const near = (i: Intruder) =>
          Math.hypot(i.pos.x - core.x, i.pos.z - core.z) <= 1.75 ||
          Math.hypot(i.pos.x - entrance.x, i.pos.z - entrance.z) <= 1.75;
        let hit = 0;
        for (const victim of [...aliveIntruders()]) {
          if (!victim.alive || victim.isInspector || !near(victim)) continue;
          hit += 1;
          victim.attackCooldown += 3;
          victim.fear = clamp(victim.fear + 15, 0, 100);
          damageIntruder(victim, dmg, 'the kinetic shockwave');
        }
        // Floor traps under intruders trigger from the thump.
        let trapsSprung = 0;
        for (const room of readyRooms()) {
          if (room.traps <= 0 || state.time < room.trapCooldownUntil) continue;
          const victims = aliveIntruders().filter(
            (i) => i.roomId === room.id && !i.isInspector && !sparedByMercy(i),
          );
          if (victims.length === 0 || room.trapArmed === false) continue;
          room.trapCooldownUntil = state.time + 8;
          trapsSprung += 1;
          const trapDmg =
            5 +
            2 * room.traps +
            (resAtLeast('looking_up_ceiling', 'attuned') ? 4 : 0) +
            (resAtLeast('jumping_repeatedly', 'attuned') ? 3 : 0);
          for (const victim of [...victims]) {
            if (victim.alive) damageIntruder(victim, trapDmg, 'shockwave-sprung traps');
          }
        }
        message =
          `THUMP. The shockwave staggers ${hit} intruder(s) near the core/entrance for ${dmg}` +
          (trapsSprung > 0 ? ` and springs traps in ${trapsSprung} room(s).` : '.');
      } else if (verbId === 'rock_kinship') {
        if (
          state.monsters.some(
            (m) => m.alive && m.faction === 'dungeon' && m.name === 'Gravel Golem',
          )
        ) {
          return fail('Your Gravel Golem still stands; the rocks will not assemble a second.');
        }
        const room = roomId ? roomById(roomId) : roomById(ENTRANCE_ROOM_ID);
        if (!room) return fail('No such room for the Gravel Golem.');
        const id = nextId('monster');
        const offset = offsetFor(id);
        state.monsters.push({
          id,
          species: 'gargoyle',
          name: 'Gravel Golem',
          stage: 1,
          boss: false,
          hp: 34,
          maxHp: 34,
          loyalty: 90,
          fear: 0,
          quirk: 'is made of every rock you ever picked up',
          deeds: 0,
          roomId: room.id,
          floor: room.floor,
          alive: true,
          faction: 'dungeon',
          homeRoomId: room.id,
          pos: { x: room.x + offset.x, z: room.z + offset.z },
          heading: 0,
          attackCooldown: 0,
        });
        eventRoomId = room.id;
        message = `The loose rocks assemble in ${room.name}: your Gravel Golem scout stands up, pebble by pebble.`;
      }

      discoverElements(state, VERB_DISCOVERIES[verbId], `the ${verb.label.toLowerCase()}`);
      spendMana(tuning.manaCost);
      state.resonance.verbCooldownUntil[verbId] = state.time + tuning.cooldown;
      pushEvent('resonance_verb', message, eventRoomId);
      log(state, message, 'event');
      notify();
      return ok(message);
    },

    manipulate(target) {
      if (state.gameOver) return fail('The game is over.');
      if (!target || typeof target.kind !== 'string') {
        return fail('Nothing to manipulate: no target kind given.');
      }
      const finish = (result: ActionResult): ActionResult => {
        if (result.ok) markTutorialStation('manipulate');
        notify();
        return result;
      };
      const action = target.action?.toLowerCase();
      const room = target.roomId
        ? roomById(target.roomId)
        : target.id
          ? roomById(target.id)
          : undefined;

      switch (target.kind) {
        case 'monster': {
          const monster = state.monsters.find((m) => m.id === target.id && m.alive);
          if (!monster) return fail('No living monster with that id to command.');
          if (monster.faction === 'rival') {
            return fail(`${monster.name} serves the rival core; it does not take your commands.`);
          }
          if (action === 'inspect') {
            return finish(
              ok(
                `${monster.name} the ${monster.species}${monster.boss ? ' (boss)' : ''}: ` +
                  `${Math.ceil(monster.hp)}/${monster.maxHp} HP, command ${monster.command ?? 'guard'}, ` +
                  `${monster.deeds} deed(s). It ${monster.quirk}.`,
              ),
            );
          }
          if (action === 'promote') return finish(engine.promoteBoss(monster.id));
          const order: MonsterCommand[] = ['guard', 'follow', 'hunt'];
          let next: MonsterCommand;
          if (!action || action === 'command' || action === 'cycle') {
            next = order[(order.indexOf(monster.command ?? 'guard') + 1) % order.length];
          } else if ((order as string[]).includes(action)) {
            next = action as MonsterCommand;
          } else {
            return fail(
              `Unknown monster action: ${action}. Use command, guard, follow, hunt, inspect, or promote.`,
            );
          }
          monster.command = next;
          feedAvatarRoom(roomById(monster.roomId), 2);
          if (next === 'guard') monster.homeRoomId = monster.roomId;
          const message =
            next === 'guard'
              ? `${monster.name} will guard ${roomById(monster.roomId)?.name ?? 'this room'}.`
              : next === 'follow'
                ? `${monster.name} will follow the core, wherever it seats.`
                : `${monster.name} will hunt the nearest adventurer, wherever they hide.`;
          pushEvent('monster_command', message, monster.roomId, { command: next });
          log(state, message, 'event');
          return finish(ok(message));
        }

        case 'adventurer': {
          const intruder = state.intruders.find((i) => i.id === target.id && i.alive);
          if (!intruder) return fail('No living adventurer with that id.');
          const verb = action ?? 'whisper';
          if (verb === 'spare') {
            const result = engine.spareFleeing(intruder.partyId);
            return finish(result);
          }
          if (verb === 'whisper' || verb === 'speak') {
            const cooling = manipulateCooldown(`whisper_${intruder.id}`, 8);
            if (cooling) return fail(cooling);
            if (intruder.isInspector) {
              const message = `You whisper to ${intruder.name}. She makes a note without looking up. "Noted," she says. "In ink. Yours, eventually."`;
              log(state, message, 'narrative');
              return finish(ok(message));
            }
            intruder.fear = clamp(intruder.fear + 5, 0, 100);
            intruder.suspicion = clamp(intruder.suspicion + 8, 0, 100);
            intruder.trust = clamp(intruder.trust + 3, 0, 100);
            const message = `The walls whisper to ${intruder.name}. They stop. Torch up. Listening the way prey listens, and the way debtors do.`;
            pushEvent('whisper', message, intruder.roomId);
            log(state, message, 'narrative');
            accrueResonanceAction('watching_adventurers', 0.8);
            feedAvatar('shadow', 2);
            return finish(ok(message));
          }
          if (verb === 'mark') {
            if (intruder.isInspector) {
              registerBreach('envoy_sanctity', `${intruder.name} was marked for harm.`);
              return finish(
                fail(`${intruder.name} brushes the mark away like dust. The Concord counts that.`),
              );
            }
            if (intruder.marked) {
              intruder.marked = false;
              return finish(
                ok(`The mark fades from ${intruder.name}. Your monsters lose the scent.`),
              );
            }
            if (state.mana < 2) return fail('Not enough mana: marking costs 2 mana.');
            spendMana(2);
            intruder.marked = true;
            intruder.fear = clamp(intruder.fear + 10, 0, 100);
            const message = `${intruder.name} is marked. Every monster in the dungeon knows that smell now. So does the dark.`;
            pushEvent('marked', message, intruder.roomId);
            log(state, message, 'event');
            return finish(ok(message));
          }
          if (verb === 'frighten' || verb === 'threaten') {
            if (intruder.isInspector) {
              registerBreach('envoy_sanctity', `the dungeon tried to frighten ${intruder.name}.`);
              return finish(
                fail(
                  `${intruder.name} looks at the leaning walls the way one looks at weather. Unmoved.`,
                ),
              );
            }
            if (state.mana < 4) return fail('Not enough mana: frightening costs 4 mana.');
            const cooling = manipulateCooldown(`frighten_${intruder.id}`, 10);
            if (cooling) return fail(cooling);
            spendMana(4);
            const gain = intruder.isEnforcement ? 8 : 25;
            intruder.fear = clamp(intruder.fear + gain, 0, 100);
            intruder.emotionalState = intruder.fear >= 70 ? 'terrified' : 'wary';
            const message = intruder.isEnforcement
              ? `The stone groans at ${intruder.name}. Concord training holds. Their knuckles go white on the shield.`
              : `The dark leans in on ${intruder.name}. Their torch shakes. So does the hand holding it.`;
            pushEvent('frighten', message, intruder.roomId);
            log(state, message, 'event');
            return finish(ok(message));
          }
          if (verb === 'bargain' || verb === 'bribe' || verb === 'trade') {
            // Bargaining with the nemesis can convert them when gated.
            if (intruder.isNemesis) {
              const converted = engine.convertNemesis();
              if (converted.ok) return finish(converted);
            }
            if (intruder.isInspector) {
              return finish(
                ok(
                  `${intruder.name} declines, politely, in writing. "The Concord does not bargain with the audited."`,
                ),
              );
            }
            if (intruder.isEnforcement) {
              return fail(`${intruder.name} is under Concord orders. There is no bargain to make.`);
            }
            if (state.mana < 8)
              return fail('Not enough mana: a bargain costs 8 mana in tribute and theatre.');
            const cooling = manipulateCooldown(`bargain_${intruder.id}`, 15);
            if (cooling) return fail(cooling);
            spendMana(8);
            intruder.trust = clamp(intruder.trust + 15, 0, 100);
            intruder.greed = clamp(intruder.greed - 10, 0, 100);
            let message = `Coins spill from a crack for ${intruder.name}, with a whispered offer: safe passage, fair price. Trust rises, against their better judgment.`;
            if (intruder.trust >= 65 && intruder.goal !== 'flee') {
              intruder.goal = 'flee';
              intruder.path = [];
              noteFleeing(intruder);
              message += ` ${intruder.name} takes the deal and heads for daylight, alive, owing you, and knowing it.`;
              accrueResonanceAction('sparing_intruders', 2);
            }
            pushEvent('bargain', message, intruder.roomId);
            log(state, message, 'narrative');
            return finish(ok(message));
          }
          return fail(
            `Unknown adventurer action: ${verb}. Use whisper, mark, frighten, bargain, or spare.`,
          );
        }

        case 'trap': {
          if (!room) return fail('No such room for that trap.');
          const error = editableError(room, 'work a trap');
          if (error) return fail(error);
          if (room.traps <= 0 && room.kind !== 'trap_room') {
            return fail(`${room.name} has no traps to work. Place one first.`);
          }
          const verb = action === 'toggle-trap' ? 'toggle' : (action ?? 'toggle');
          if (verb === 'remove') return finish(engine.removeTrap(room.id));
          if (verb === 'trigger' || verb === 'spring') {
            if (room.trapArmed === false)
              return fail(`The traps in ${room.name} are disarmed; arm them first.`);
            if (state.time < room.trapCooldownUntil) {
              return fail(
                `The traps in ${room.name} are resetting (${Math.ceil(room.trapCooldownUntil - state.time)}s).`,
              );
            }
            const victims = aliveIntruders().filter((i) => i.roomId === room.id && !i.isInspector);
            room.trapCooldownUntil = state.time + 8;
            if (victims.length === 0) {
              const message = `The traps in ${room.name} snap shut on empty air. Iron rings. Nothing bleeds. The floor keeps its counsel.`;
              pushEvent('trap_triggered', message, room.id);
              return finish(ok(message));
            }
            const dmg =
              6 +
              3 * room.traps +
              (state.dungeonLevel - 1) +
              prestigeTier(state, 'trap_masterwork') +
              Math.floor(rng() * 5);
            for (const victim of [...victims]) {
              if (victim.alive) {
                victim.fear = clamp(victim.fear + 12, 0, 100);
                damageIntruder(victim, dmg, 'sprung traps');
              }
            }
            const message = `You spring the traps in ${room.name}: ${dmg} damage to ${victims.length} adventurer(s).`;
            pushEvent('trap_triggered', message, room.id);
            log(state, message, 'combat');
            return finish(ok(message));
          }
          if (verb === 'arm' || verb === 'disarm' || verb === 'toggle') {
            const armed =
              verb === 'arm' ? true : verb === 'disarm' ? false : room.trapArmed === false;
            room.trapArmed = armed;
            const message = armed
              ? `The traps in ${room.name} are armed and listening. Iron has good ears.`
              : `The traps in ${room.name} are disarmed. Safe passage, for now.`;
            pushEvent(armed ? 'trap_armed' : 'trap_disarmed', message, room.id);
            log(state, message, 'event');
            return finish(ok(message));
          }
          return fail(`Unknown trap action: ${verb}. Use toggle, arm, disarm, trigger, or remove.`);
        }

        case 'gate':
          return finish(manipulateGate(action));

        case 'entrance': {
          if (action === 'inspect') {
            const entrance = roomById(ENTRANCE_ROOM_ID)!;
            const gate = state.resonance.gatekeeper;
            return finish(
              ok(
                `${inspectRoom(entrance).message} Gate: ${gate.mode}. ` +
                  (state.dungeonDiscovered
                    ? 'The surface knows the way down.'
                    : `Undiscovered: ${Math.floor(state.manaSpentTotal)}/${DISCOVERY_MANA_GATE} mana spent.`),
              ),
            );
          }
          return finish(manipulateGate(action));
        }

        case 'room': {
          if (!room) return fail('No such room to manipulate.');
          const verb = action ?? 'inspect';
          if (verb === 'inspect' || verb === 'apply-tool') return finish(inspectRoom(room));
          if (verb === 'harvest') return finish(harvestRoom(room));
          return fail(`Unknown room action: ${verb}. Use inspect or harvest.`);
        }

        case 'discovery': {
          const found = room ?? state.rooms.find((r) => r.discovery === target.id);
          if (!found) return fail('No such discovery to harvest.');
          if (!found.discovery || found.discovery === 'empty') {
            return fail(`${found.name} hides no delving find worth harvesting.`);
          }
          return finish(harvestRoom(found));
        }

        case 'core': {
          const coreRoom = roomById(state.coreRoomId)!;
          if (action === 'inspect') {
            return finish(
              ok(
                `The core: level ${state.coreLevel}, ${Math.ceil(state.coreHp)}/${state.coreMaxHp} HP, ` +
                  `seated in ${coreRoom.name}. It moves to the farthest room whenever you dig.`,
              ),
            );
          }
          if (action && action !== 'pulse') {
            return fail(`Unknown core action: ${action}. Use pulse or inspect.`);
          }
          if (state.mana < 6) return fail('Not enough mana: a core pulse costs 6 mana.');
          const cooling = manipulateCooldown('core_pulse', 20);
          if (cooling) return fail(cooling);
          spendMana(6);
          state.coreHp = Math.min(state.coreMaxHp, state.coreHp + 3);
          let frightened = 0;
          const nearIds = new Set([coreRoom.id, ...adjacentReadyRooms(coreRoom).map((r) => r.id)]);
          for (const intruder of aliveIntruders()) {
            if (intruder.isInspector || !nearIds.has(intruder.roomId)) continue;
            intruder.fear = clamp(intruder.fear + 10, 0, 100);
            frightened += 1;
          }
          const message =
            `The core pulses, light running through stone like a slow heart. +3 core HP` +
            (frightened > 0
              ? `; ${frightened} adventurer(s) nearby feel it in their teeth and stop talking.`
              : '.');
          pushEvent('core_pulse', message, coreRoom.id);
          log(state, message, 'event');
          accrueResonanceAction('core_chamber', 1.2);
          feedAvatar('arcane', 3);
          return finish(ok(message));
        }

        case 'drop': {
          const drop = target.id
            ? state.droppedItems.find((d) => d.id === target.id)
            : state.droppedItems.find(
                (d) => !d.collected && (d.roomId === target.roomId || d.roomId === room?.id),
              );
          if (!drop) {
            return fail(
              'No plot drop there to read. The dead drop fragments only sometimes (30%).',
            );
          }
          if (action && !['read', 'collect', 'absorb', 'inspect'].includes(action)) {
            return fail(`Unknown drop action: ${action}. Use read or collect.`);
          }
          return finish(collectDrop(drop));
        }

        case 'item': {
          if (!target.id) return fail('No item id given to absorb.');
          const result = engine.absorbItem(target.id);
          if (result.ok) markTutorialStation('manipulate');
          return result;
        }

        case 'decoration': {
          const decorRoom = room ?? roomById(state.coreRoomId)!;
          const cooling = manipulateCooldown(`decoration_${decorRoom.id}_${target.id ?? ''}`, 3);
          if (cooling) return fail(cooling);
          const hint = `${target.id ?? ''} ${decorRoom.kind} ${decorRoom.tags.join(' ')}`;
          const vectorId = /torch|flame|fire/.test(hint)
            ? 'torch_flame'
            : /mushroom|fung|spore|moss/.test(hint)
              ? 'mushrooms'
              : /book|library|tome/.test(hint)
                ? 'books'
                : /gold|coin|vault|treasure/.test(hint)
                  ? 'gold_coins'
                  : /bone|prison|corpse/.test(hint)
                    ? 'bones'
                    : /water|drip/.test(hint)
                      ? 'dripping_water'
                      : /gate|hinge|iron/.test(hint)
                        ? 'rusty_hinges'
                        : /entrance|threshold/.test(hint)
                          ? 'threshold_entrance'
                          : /core|crystal/.test(hint)
                            ? 'core_chamber'
                            : 'loose_rocks';
          accrueResonanceAction(vectorId, 1.5);
          const message =
            `You touch the ${target.id ? target.id.replace(/_/g, ' ') : 'decoration'} in ${decorRoom.name}. ` +
            'The dungeon notices the habit. It always notices. That is the whole arrangement.';
          pushEvent('decoration_touched', message, decorRoom.id, { vectorId });
          return finish(ok(message));
        }

        default:
          return fail(`Unknown manipulate kind: ${String(target.kind)}.`);
      }
    },

    tutorialAction(stationId) {
      const lessons: Record<string, string> = {
        dig: 'Practice dig: the alcove wall is soft clay. You carve a practice notch — real digging chooses a cell beside a ready room and excavates a random footprint of 2-6 cells (minimum 72 m²; reroll the shape), and the core reseats itself in the deepest room.',
        absorb:
          'Practice absorb: a practice pebble dissolves into warm mana that was never real. Absorbing real things teaches elements and blueprints.',
        trap: 'Practice trap: a practice snare snaps on a wooden foot. Traps bite the first adventurer through a room — and rooms at or above the deepest adventurer refuse new traps, while deeper rooms stay editable.',
        speak:
          'Practice speak: you whisper to a practice dummy. It is terrified, then intrigued, then — wisely — negotiable.',
        stat_screen:
          'Practice stat screen: the ledger rises — combinations, names, abilities, discoveries, story and guild rules — while the dungeon keeps running.',
        manipulate:
          'Practice manipulate: you poke the practice lever. Everything in the dungeon answers a click: monsters, adventurers, traps, gates, rooms, the core itself.',
      };
      const lesson = lessons[stationId];
      if (!lesson) {
        return fail(
          `Unknown tutorial station: ${stationId}. Stations: ${TUTORIAL_STATIONS.join(', ')}.`,
        );
      }
      const already = state.tutorial.stations[stationId];
      const newly = markTutorialStation(stationId);
      const done = TUTORIAL_STATIONS.filter((id) => state.tutorial.stations[id]).length;
      const message =
        already && !newly
          ? `${lesson} (Already practiced — ${done}/${TUTORIAL_STATIONS.length} stations done.)`
          : `${lesson} Station practiced (${done}/${TUTORIAL_STATIONS.length}).`;
      pushEvent('tutorial_station', message, TUTORIAL_ROOM_ID, { stationId });
      notify();
      return ok(message);
    },

    setPaused(paused) {
      state.paused = paused;
      notify();
    },

    loadState(loaded) {
      lastDig = null;
      state = clone(loaded);
      // One-resource design: fold any legacy Dread into mana.
      if (state.dp) {
        state.mana += state.dp;
        state.dp = 0;
      }
      ensureIntegrationSlices();
      // Reseed deterministically from the save: same seed + sim time
      // reproduces the same future rolls on every load (documented).
      rng = createRng(state.seed + Math.floor(state.time));
      stepCount = Math.round(state.time * 10);
      accumulatorUs = 0;
      idCounter = 0;
      for (const entity of [...state.rooms, ...state.monsters, ...state.intruders]) {
        const suffix = Number(entity.id.split('_').pop());
        if (Number.isFinite(suffix)) idCounter = Math.max(idCounter, suffix);
      }
      firedAt = new Map();
      currentStorylet = null;
      state.activeStoryletId = null;
      lastArrivalAt = state.time;
      inspectorPhase = state.guild.inspectorPresent
        ? 'delivering'
        : state.guild.inspectorVisited
          ? 'done'
          : 'none';
      inspectorDeliverAt = state.time + 5;
      buildOrderCounter = Math.max(0, ...state.rooms.map((r) => r.builtOrder ?? 0));
      festivalPostponements = 0;
      bossAbilityCooldownUntil = 0;
      lastCalendarKey = '';
      refreshPossessionAvailability();
      pushEvent('save_loaded', 'The dungeon remembers. Continue.', state.coreRoomId);
      log(state, 'The dungeon remembers. (Save loaded.)', 'system');
      notify();
      return ok('The dungeon remembers. Continue.');
    },

    continueAfterEnding() {
      if (!state.ending) return fail('No ending has been reached yet.');
      if (state.gameOver) return fail('The core is shattered; only New Game+ remains.');
      state.continueAfterEnding = true;
      const message = `The epilogue is written, but the dungeon digs on past it: ${state.ending}.`;
      pushEvent('continue_after_ending', message, state.coreRoomId);
      log(state, message, 'ending');
      notify();
      return ok(message);
    },

    guildAction(kind, amount) {
      if (kind === 'bribe') {
        const offered = Math.max(0, Math.floor(amount ?? 50));
        if (state.mana < offered) return fail(`A bribe of ${offered} mana needs ${offered} mana.`);
        const outcome = bribeOutcome(
          state.reputation,
          offered,
          state.seed + Math.floor(state.time),
        );
        if (outcome.accepted) {
          state.deedStats.bribes += 1;
          state.mana -= offered;
          // The problem vanishes: warnings cleared, enforcement called off.
          state.guild.warnings = [];
          if (state.guild.enforcementActive) {
            for (const member of state.intruders.filter((i) => i.isEnforcement && i.alive)) {
              member.goal = 'flee';
              member.path = [];
            }
            state.guild.enforcementActive = false;
          }
        }
        setReputation(state.reputation + outcome.repDelta);
        outcome.message += ` ${reputationChangeText(outcome.repDelta, outcome.accepted ? 'bribe_accepted' : 'bribe_rejected')} (now ${state.reputation}).`;
        pushEvent('guild_bribe', outcome.message, ENTRANCE_ROOM_ID);
        log(state, outcome.message, 'system');
        notify();
        return outcome.accepted ? ok(outcome.message) : fail(outcome.message);
      }
      // impress: invite inspection of what you've built. One formal
      // inspection per IMPRESS_COOLDOWN_SECONDS — without this, spamming
      // impress with a boss room designated maxed reputation for free
      // (found by the balance harness).
      if (
        state.guild.lastImpressAt !== undefined &&
        state.time - state.guild.lastImpressAt < IMPRESS_COOLDOWN_SECONDS
      ) {
        return fail(
          `The Concord inspected you recently; the next formal inspection is in ${Math.ceil(
            IMPRESS_COOLDOWN_SECONDS - (state.time - state.guild.lastImpressAt),
          )}s.`,
        );
      }
      state.guild.lastImpressAt = state.time;
      state.deedStats.impresses += 1;
      const outcome = impressOutcome({
        rep: state.reputation,
        bossRoomImposing: state.rooms.some((r) => r.isBossRoom),
        loreCollected: state.loreCollection.length,
        tollIncome: state.tollIncomeTotal,
      });
      setReputation(state.reputation + outcome.repDelta);
      outcome.message += ` ${reputationChangeText(outcome.repDelta, outcome.repDelta >= 0 ? 'inspector_impressed' : 'inspector_unimpressed')} (now ${state.reputation}).`;
      progressContracts('host_inspection', 1);
      pushEvent('guild_impress', outcome.message, ENTRANCE_ROOM_ID);
      log(state, outcome.message, 'system');
      notify();
      return ok(outcome.message);
    },

    acceptContract(contractId) {
      const contract = state.contracts.find((c) => c.id === contractId);
      if (!contract) return fail('No such contract on the threshold board.');
      if (contract.status !== 'offered')
        return fail(`That contract is already ${contract.status}.`);
      if (state.time > contract.expiresAt) {
        contract.status = 'expired';
        notify();
        return fail('That contract offer has expired.');
      }
      contract.status = 'active';
      const message = `Contract accepted: ${contract.title} — ${contract.description} Reward ${contract.rewardDp} mana.`;
      pushEvent('contract_accepted', message, ENTRANCE_ROOM_ID, { contractId });
      postVillageNotice(
        `Contract accepted: ${contract.title}. The dungeon signed. In ink. Maud's clerk filed it without blinking.`,
      );
      log(state, message, 'system');
      notify();
      return ok(message);
    },

    merchantBuy(offerId) {
      if (state.time > state.merchantUntil || state.merchantOffers.length === 0) {
        return fail('The merchant has moved on. Omens will warn of the next visit.');
      }
      const offer = state.merchantOffers.find((o) => o.id === offerId);
      if (!offer) return fail('The merchant does not carry that.');
      if (state.mana < offer.costDp + offer.costMana) {
        return fail(`That costs ${offer.costDp} mana / ${offer.costMana} mana.`);
      }
      state.mana -= offer.costDp;
      if (offer.costMana > 0) spendMana(offer.costMana);
      state.merchantOffers = state.merchantOffers.filter((o) => o.id !== offerId);
      let gained = '';
      const [gainKind, gainArg] = offer.gain.split(':');
      if (gainKind === 'random_undiscovered_element') {
        const undiscovered = COMBINE_ELEMENTS.map((e) => e.id).filter(
          (id) => !state.discoveredElements.includes(id),
        );
        if (undiscovered.length > 0) {
          const id = undiscovered[Math.floor(rng() * undiscovered.length)];
          discoverElements(state, [id], 'the merchant vial');
          gained = `Discovered element: ${id}.`;
        } else {
          state.mana += 30;
          gained = 'You knew it already; the vial is just mana. +30 mana.';
        }
      } else if (gainKind === 'blueprint') {
        const allBlueprints = [
          ...BUILD_OPTIONS.map((o) => o.requiresBlueprint),
          ...MONSTER_OPTIONS.map((o) => o.requiresBlueprint),
          ...ITEM_CATALOG.map((o) => o.blueprint),
        ].filter((id): id is string => Boolean(id));
        const locked = [...new Set(allBlueprints)].filter((id) => !state.blueprints.includes(id));
        if (locked.length > 0) {
          const id = locked[Math.floor(rng() * locked.length)];
          unlockBlueprint(id);
          gained = `Blueprint unlocked: ${id.replace(/_/g, ' ')}.`;
        } else {
          state.mana += 40;
          gained = 'Every blueprint known; the merchant refunds in mana. +40 mana.';
        }
      } else if (gainKind === 'core_heal') {
        const heal = Number(gainArg) || 25;
        state.coreHp = Math.min(state.coreMaxHp, state.coreHp + heal);
        gained = `Core sutured: +${heal} HP.`;
      } else if (gainKind === 'mana') {
        state.mana += Number(gainArg) || 0;
        gained = `+${gainArg} mana.`;
      } else if (gainKind === 'dp') {
        state.mana += Number(gainArg) || 0;
        gained = `+${gainArg} mana.`;
      } else if (gainKind === 'trap_kit') {
        const kits = Number(gainArg) || 1;
        let placed = 0;
        for (const room of readyRooms()) {
          if (placed >= kits) break;
          if (
            room.traps < MAX_TRAPS_PER_ROOM &&
            room.kind !== 'entrance' &&
            room.kind !== 'tutorial'
          ) {
            room.traps += 1;
            placed += 1;
          }
        }
        gained = `Trap kit installed: ${placed} trap(s) placed.`;
      } else if (gainKind === 'lore_fragment') {
        const used = new Set(state.loreCollection.map((l) => l.title));
        const fragment = pickPlotFragment(used, state.dungeonLevel, state.killCount, rng());
        state.loreCollection.push({
          id: nextId('lore'),
          title: fragment.title,
          text: fragment.text,
          partyName: 'The Wandering Merchant',
          partyThreat: state.dungeonLevel,
          partyStrength: 0,
        });
        gained = `Journal read: "${fragment.title}".`;
      }
      gainReputation('merchant_fair');
      const message = `Bought: ${offer.label}. ${gained}`;
      pushEvent('merchant_buy', message, ENTRANCE_ROOM_ID, { offerId });
      log(state, message, 'event');
      notify();
      return ok(message);
    },

    purchasePrestige(id) {
      if (state.gameOver) return fail('The game is over.');
      const def = prestigeDef(id);
      if (!def) return fail(`Unknown prestige track: ${id}.`);
      const tier = prestigeTier(state, id);
      const cost = prestigeNextCost(id, tier);
      if (state.mana < cost) {
        return fail(
          `${def.name} tier ${tier + 1} costs ${cost} mana (you have ${Math.floor(state.mana)}). ${def.effect}`,
        );
      }
      // Prestige spend does NOT count toward manaSpentTotal/level
      // (see prestige.ts: counting it fed a level/threat/cost loop).
      state.mana -= cost;
      state.prestige.tiers[id] = tier + 1;
      state.prestige.totalSpent += cost;
      let extra = '';
      if (id === 'core_sanctum') {
        state.coreMaxHp += 5;
        state.coreHp = Math.min(state.coreMaxHp, state.coreHp + 5);
        extra = ' The Core rings brighter; +5 max HP.';
      } else if (id === 'village_monument') {
        setReputation(state.reputation + 2);
        postVillageNotice(
          `A new monument rises above ${state.village.name}, stone still pale. The festival fund grows. So does the graveyard, slower.`,
        );
        extra = ' The village notices. Reputation +2.';
      } else if (id === 'emission_lens' && tier === 0) {
        extra = ' Shift+; (or the prestige wheel) now bends emission: dampen / neutral / amplify.';
      }
      const message = `Prestige: ${def.name} tier ${tier + 1} for ${cost} mana. ${def.effect}${extra}`;
      pushEvent('prestige_purchased', message, state.coreRoomId, {
        prestigeId: id,
        tier: tier + 1,
        cost,
      });
      log(state, message, 'system');
      feedAvatar('arcane', 3);
      notify();
      return ok(message);
    },

    cycleEmissionBias() {
      if (prestigeTier(state, 'emission_lens') <= 0) {
        return fail(
          'No Emission Lens yet: buy that prestige track to bend how loudly the dungeon glows.',
        );
      }
      const order: Array<-1 | 0 | 1> = [0, 1, -1];
      const next = order[(order.indexOf(state.prestige.emissionBias) + 1) % order.length];
      state.prestige.emissionBias = next;
      const label =
        next === 1
          ? 'AMPLIFY (parties come sooner)'
          : next === -1
            ? 'DAMPEN (parties come slower)'
            : 'NEUTRAL';
      const message = `Emission Lens: ${label}.`;
      pushEvent('emission_bias', message, ENTRANCE_ROOM_ID, { bias: next });
      log(state, message, 'system');
      notify();
      return ok(message);
    },

    spareFleeing(partyId) {
      if (state.gameOver) return fail('The game is over.');
      const fleeing = applyMercyOrder(partyId);
      state.mercy.ordersIssued += 1;
      state.mercy.guidanceShown = true;
      if (fleeing.length === 0) {
        const message =
          'Mercy ordered: no one is fleeing yet, but defenses will spare any who break and run. The monsters settle, disappointed.';
        pushEvent('mercy_ordered', message, ENTRANCE_ROOM_ID, { spared: 0 });
        log(state, message, 'system');
        notify();
        return ok(message);
      }
      const names = [...new Set(fleeing.map((i) => i.partyName))].join(', ');
      const message =
        `Mercy. The dungeon spares the fleeing (${names}): monsters break off mid-lunge, traps stay silent, ` +
        'the gate stands open. "Go," the walls whisper. "Tell them we let you. Tell it right." ' +
        'Already-burning ground takes no orders.';
      pushEvent('mercy_ordered', message, fleeing[0].roomId, { spared: fleeing.length });
      for (const i of fleeing) {
        i.fear = clamp(i.fear - 15, 0, 100);
        i.trust = clamp(i.trust + 10, 0, 100);
        if (i.isGuest) {
          pushEvent(
            'mercy_guest_spared',
            `${i.name}: the dungeon spares you. Run. The gate is open, the traps are silent, and everyone will know.`,
            i.roomId,
            { guestId: i.guestId ?? '' },
          );
        }
      }
      log(state, message, 'narrative');
      accrueResonanceAction('sparing_intruders', 3);
      notify();
      return ok(message);
    },

    setMercyStance(on) {
      state.mercy.stance = Boolean(on);
      state.mercy.guidanceShown = true;
      if (state.mercy.stance) applyMercyOrder();
      const message = state.mercy.stance
        ? 'Mercy stance ON: fleeing adventurers are spared automatically. Monsters break off, traps stay silent, the gate opens. (Burning ground still burns.)'
        : 'Mercy stance OFF: defenses treat fleeing adventurers as prey again. Press Z to spare them by hand.';
      pushEvent('mercy_stance', message, ENTRANCE_ROOM_ID, { stance: state.mercy.stance });
      log(state, message, 'system');
      notify();
      return ok(message);
    },

    setPlayerPresent(present) {
      state.playerPresent = Boolean(present);
      refreshPossessionAvailability();
    },

    startBossPossession() {
      const { boss, room, intruders } = bossRoomContext();
      const reason = possessionBlockReason({
        bossAlive: Boolean(boss),
        intrudersInBossRoom: intruders.map((i) => i.id),
        playerPresent: state.playerPresent,
        now: state.time,
        declinedUntil: state.possession.declinedUntil,
        alreadyActive: state.possession.active,
      });
      if (reason || !boss || !room) return fail(reason ?? 'No boss to possess.');
      state.possession = startPossession(state.possession, {
        bossMonsterId: boss.id,
        roomId: room.id,
        intruderIds: intruders.map((i) => i.id),
        now: state.time,
      });
      bossAbilityCooldownUntil = 0;
      for (const intruder of intruders) {
        intruder.path = [];
        intruder.fear = clamp(intruder.fear + 15, 0, 100);
      }
      const message =
        `The Core wears ${boss.name} like a heavy coat. The doors of ${room.name} lock behind ` +
        `${intruders.length} intruder(s). Nobody leaves until the boss or the party is dead. The room understands.`;
      pushEvent('possession_started', message, room.id, { bossMonsterId: boss.id });
      log(state, message, 'event');
      feedAvatarRoom(room, 4);
      notify();
      return ok(message);
    },

    declineBossPossession() {
      state.possession = declinePossession(state.possession, state.time);
      refreshPossessionAvailability();
      const message =
        'The Core waves the fight off. The boss has it for now, and looks almost disappointed.';
      log(state, message, 'event');
      notify();
      return ok(message);
    },

    releaseBossPossession() {
      if (!state.possession.active) return fail('No possession to release.');
      endPossessionWith('released');
      notify();
      return ok('The Core releases the boss to its own instincts.');
    },

    bossInput(input, dtSeconds) {
      if (!state.possession.active) return fail('No boss is possessed right now.');
      const boss = state.monsters.find((m) => m.id === state.possession.bossMonsterId && m.alive);
      if (!boss) {
        endPossessionWith('boss_dead');
        return fail('The possessed boss is dead.');
      }
      const dt = clamp(Number.isFinite(dtSeconds) ? dtSeconds : 0, 0, 1);
      state.possession = touchPossession(state.possession, state.time, input);
      const theme = boss.bossTheme ?? roomById(boss.homeRoomId)?.bossTheme ?? 'generic';
      const control = resolveBossControl(input, theme, { dt: dt * GRID_PER_METRE * 6 });
      // resolveBossControl speed is world units; scale displacement to grid.
      const dx = control.dx * GRID_PER_METRE;
      const dz = control.dz * GRID_PER_METRE;
      const room = roomById(state.possession.roomId ?? boss.homeRoomId);
      let teleportMessage = '';
      if (input.teleport) {
        if (state.time < (state.possession.teleportReadyAt ?? 0)) {
          teleportMessage = 'The boss is still reforming from the last blink.';
        } else {
          const error = bodyTeleportError(
            boss.pos,
            boss.floor,
            boss.roomId,
            input.teleport,
            room?.id,
          );
          if (error) teleportMessage = error;
          else {
            boss.pos = { x: input.teleport.x, z: input.teleport.z };
            state.possession.teleportReadyAt = state.time + BODY_TELEPORT_COOLDOWN_SECONDS;
            teleportMessage = `${boss.name} blinks across the sealed room.`;
          }
        }
      }
      if (room && (dx !== 0 || dz !== 0)) {
        const candidate = { x: boss.pos.x + dx, z: boss.pos.z + dz };
        const entered = roomAtPos(candidate, boss.floor);
        // The possessed boss stays in its boss room (lock-in is mutual).
        if (entered?.id === room.id) boss.pos = candidate;
        if (control.facing !== null) boss.heading = Math.atan2(-control.vx, -control.vz);
      }
      let message = teleportMessage;
      const locked = aliveIntruders().filter(
        (i) => state.possession.lockedIntruderIds.includes(i.id) && !sparedByMercy(i),
      );
      const nearest = locked.sort(
        (a, b) =>
          Math.hypot(a.pos.x - boss.pos.x, a.pos.z - boss.pos.z) -
          Math.hypot(b.pos.x - boss.pos.x, b.pos.z - boss.pos.z),
      )[0];
      if (control.attack && boss.attackCooldown <= 0) {
        boss.attackCooldown = control.attack.cooldown;
        if (
          nearest &&
          Math.hypot(nearest.pos.x - boss.pos.x, nearest.pos.z - boss.pos.z) <=
            Math.max(0.8, control.attack.range * GRID_PER_METRE + 0.4)
        ) {
          message = `${boss.name} strikes ${nearest.name} for ${control.attack.damage}!`;
          log(state, message, 'combat');
          damageIntruder(nearest, control.attack.damage, `slain by ${boss.name}`, boss);
        } else {
          message = `${boss.name} swings at empty air. Dust falls. The room shakes anyway.`;
        }
      }
      if (control.ability && state.time >= bossAbilityCooldownUntil) {
        const ability = control.ability;
        bossAbilityCooldownUntil = state.time + ability.cooldown;
        message = `${boss.name}: ${ability.label}! ${ability.blurb}`;
        log(state, message, 'combat');
        pushEvent('boss_ability', message, boss.roomId, { abilityId: ability.id });
        const radius = Math.max(0.9, ability.radius * GRID_PER_METRE + 0.4);
        if (ability.damage > 0) {
          for (const target of [...locked]) {
            if (
              target.alive &&
              Math.hypot(target.pos.x - boss.pos.x, target.pos.z - boss.pos.z) <= radius
            ) {
              damageIntruder(target, ability.damage, ability.label.toLowerCase(), boss);
            }
          }
        }
        if (ability.heal > 0) boss.hp = Math.min(boss.maxHp, boss.hp + ability.heal);
        if (ability.terrainHint && room) {
          const kind: TerrainKind =
            ability.terrainHint === 'ignite'
              ? 'fire'
              : ability.terrainHint === 'freeze'
                ? 'ice'
                : ability.terrainHint === 'spores'
                  ? 'spores'
                  : 'rubble';
          seedTerrainInRoom(room, kind, 2, {
            x: Math.round(boss.pos.x),
            z: Math.round(boss.pos.z),
          });
          message += ` The floor becomes ${kind}.`;
        }
        if (ability.movementHint === 'charge' && nearest) {
          moveToward(boss, nearest.pos, 0.8);
        } else if (ability.movementHint === 'blink' && room) {
          boss.pos = { x: room.x, z: room.z };
        }
      }
      possessionBeat();
      notify();
      return ok(message || `${boss.name} looms, waiting for your hand.`);
    },

    convertNemesis() {
      const nemesis = state.nemesis;
      if (!nemesis) return fail('There is no active nemesis to convert.');
      if (nemesis.status !== 'active') {
        return fail('There is no active nemesis to convert.');
      }
      const body = aliveIntruders().find((i) => i.isNemesis);
      const lowHp = body ? body.hp <= body.maxHp * 0.35 : false;
      const respected = state.reputation >= 40 || (nemesis.mercySpares ?? 0) >= 1;
      if (!body) return fail(`${nemesis.name} is not in the dungeon to bargain with.`);
      if (!lowHp && !respected) {
        return fail(
          `${nemesis.name} will not listen yet: wound them below 35% HP, earn reputation 40+, or spare them while fleeing first ` +
            `(now ${state.reputation}).`,
        );
      }
      body.alive = false;
      body.path = [];
      body.goal = 'explore';
      if (body.isEnforcement) {
        state.guild.enforcementActive = aliveIntruders().some((i) => i.isEnforcement);
      }
      resolveNemesisOutcome('converted');
      gainReputation('spared_party');
      feedAvatar('shadow', 4);
      notify();
      return ok(
        `${nemesis.name} ${nemesis.title} lays down their weapon and stays. The dungeon gains a keeper. The village gains a story it will charge for.`,
      );
    },

    setActiveTitle(titleId) {
      if (!setTitleActive(state.titles, titleId)) {
        return fail(`Title not earned yet: ${titleId}.`);
      }
      const def = titleById(titleId);
      const message = `The dungeon wears its name: ${def?.epithet ?? titleId}.`;
      postVillageNotice(
        `Notice: address the dungeon as ${def?.epithet ?? titleId} now. The innkeeper has already repainted the sign.`,
      );
      log(state, message, 'narrative');
      notify();
      return ok(message);
    },

    startAdventurerRun(classId) {
      if (state.gameOver) return fail('The game is over.');
      const adv = rollAdventurer(rng, state.village.name);
      if (classId && ADVENTURER_CLASS_IDS.includes(classId)) {
        adv.classId = classId;
        const stats = statsForClass(classId, adv.level, adv.gearTier);
        adv.hp = stats.maxHp;
        adv.maxHp = stats.maxHp;
      }
      state.playerAdventurer = adv;
      state.mode = 'adventurer';
      state.adventurerRun = {
        active: true,
        startedAt: state.time,
        attackCooldownUntil: 0,
        abilityCooldownUntil: 0,
        shield: 0,
        shieldUntil: 0,
        aiNextAt: state.time + 8,
        outcome: 'active',
        dungeonName: state.adventurerRun?.dungeonName ?? null,
      };
      state.adventurerMeta = recordRaidStart(state.adventurerMeta);
      placeAdventurerAtEntrance();
      const message =
        `${adv.name} the ${adv.classId} walks down from ${state.village.name} to raid the dungeon. ` +
        'The AI core is awake. Reach the core and strike it.';
      pushEvent('adventurer_run_started', message, ENTRANCE_ROOM_ID, { classId: adv.classId });
      log(state, message, 'event');
      notify();
      return ok(message);
    },

    adventurerInput(input, dtSeconds) {
      const adv = state.playerAdventurer;
      const run = state.adventurerRun;
      if (state.mode !== 'adventurer' || !adv || !run?.active) {
        return fail('No adventurer run is active. Start one first.');
      }
      if (!adv.alive) return fail(`${adv.name} is dead; a successor is already walking in.`);
      const beforeRoomId = adv.roomId;
      const pos = { x: adv.x, z: adv.z };
      let teleportMessage = '';
      if (input.teleport) {
        if (state.time < (run.teleportReadyAt ?? 0)) {
          teleportMessage = 'Still reforming from the last blink.';
        } else {
          const error = bodyTeleportError(pos, adv.floor, adv.roomId, input.teleport);
          if (error) teleportMessage = error;
          else {
            pos.x = input.teleport.x;
            pos.z = input.teleport.z;
            run.teleportReadyAt = state.time + BODY_TELEPORT_COOLDOWN_SECONDS;
            teleportMessage = `${adv.name} blinks.`;
          }
        }
      }
      const result = adventurerCombatStep({
        name: adv.name,
        classId: adv.classId,
        level: adv.level,
        gearTier: adv.gearTier,
        pos,
        floor: adv.floor,
        roomId: adv.roomId,
        input,
        dt: dtSeconds,
        attackReadyAt: run.attackCooldownUntil,
        abilityReadyAt: run.abilityCooldownUntil,
        onKill: () => {
          adv.kills += 1;
          adv.gold += 3 + Math.floor(rng() * 6);
        },
        onHealSelf: (amount) => {
          adv.hp = Math.min(adv.maxHp, adv.hp + amount);
        },
        onShield: (amount, duration) => {
          run.shield = amount;
          run.shieldUntil = state.time + duration;
        },
        isPlayer: true,
      });
      run.attackCooldownUntil = result.attackReadyAt;
      run.abilityCooldownUntil = result.abilityReadyAt;
      adv.x = pos.x;
      adv.z = pos.z;
      // Room/floor tracking, stair crossing at shared anchors.
      let room = roomAtPos(pos, adv.floor);
      if (room?.stairToFloor !== undefined && input.interact) {
        const landing = state.rooms.find(
          (r) => r.floor === room!.stairToFloor && r.x === room!.x && r.z === room!.z,
        );
        if (landing) {
          adv.floor = landing.floor;
          room = landing;
          log(state, `${adv.name} takes the stair to floor ${landing.floor + 1}.`, 'event');
        }
      }
      if (room && room.id !== beforeRoomId) {
        adv.roomId = room.id;
        adv.floor = room.floor;
        state.adventurerMeta.bestDepth = Math.max(state.adventurerMeta.bestDepth, adv.floor);
        log(state, `${adv.name} enters ${room.name}.`, 'event');
        bodyEnterRoomTrap(room, (dmg, cause) => damagePlayerAdventurer(dmg, cause));
      } else if (room) {
        adv.roomId = room.id;
      }
      notify();
      return ok(result.message || teleportMessage || `${adv.name} moves through the dark.`);
    },

    respawnAdventurer() {
      const prev = state.playerAdventurer;
      if (!prev) return engine.startAdventurerRun();
      state.playerAdventurer = rollRespawn(prev, rng, state.village.name);
      state.mode = 'adventurer';
      state.adventurerRun = {
        active: true,
        startedAt: state.time,
        attackCooldownUntil: 0,
        abilityCooldownUntil: 0,
        shield: 0,
        shieldUntil: 0,
        aiNextAt: state.time + 8,
        outcome: 'active',
        dungeonName: state.adventurerRun?.dungeonName ?? null,
      };
      state.adventurerMeta = recordRaidStart(state.adventurerMeta);
      placeAdventurerAtEntrance();
      const message = `${state.playerAdventurer.name} the ${state.playerAdventurer.classId} arrives from ${state.village.name}.`;
      pushEvent('adventurer_respawned', message, ENTRANCE_ROOM_ID);
      log(state, message, 'event');
      notify();
      return ok(message);
    },

    returnToDungeon() {
      if (state.mode !== 'adventurer') return ok('Already the Core.');
      const adv = state.playerAdventurer;
      state.mode = 'dungeon';
      if (state.adventurerRun) {
        state.adventurerRun.active = false;
        if (state.adventurerRun.outcome === 'active') state.adventurerRun.outcome = null;
      }
      const message = adv
        ? `${adv.name} slips back to the village. The Core resumes its watch.`
        : 'The Core resumes its watch.';
      log(state, message, 'event');
      notify();
      return ok(message);
    },

    addGuestAdventurer(guestId, name, classId) {
      const cleanId = guestId?.trim();
      if (!cleanId) return fail('Guest needs an id.');
      const chosen: AdventurerClassId =
        classId && ADVENTURER_CLASS_IDS.includes(classId) ? classId : 'fighter';
      const stats = statsForClass(chosen, Math.max(1, state.dungeonLevel), 0);
      const existing = state.guestAdventurers.find((g) => g.guestId === cleanId);
      if (existing) {
        const body = state.intruders.find((i) => i.id === existing.intruderId);
        if (body?.alive) return ok(`${existing.name} is already in the dungeon.`);
        // Rejoin after death: fresh body at the entrance.
        state.intruders = state.intruders.filter((i) => i.id !== existing.intruderId);
        state.guestAdventurers = state.guestAdventurers.filter((g) => g.guestId !== cleanId);
      }
      const body = makeIntruder({
        name: name?.trim() || `Guest ${cleanId}`,
        role: `Guest ${chosen}`,
        partyId: `guest_${cleanId}`,
        characterId: `guest_${cleanId}`,
        hp: stats.maxHp,
        fear: 5,
        greed: 20,
        goal: 'core',
      });
      body.isGuest = true;
      body.guestId = cleanId;
      body.guestClassId = chosen;
      body.origin = 'guest';
      body.partyName = 'Visiting Adventurers';
      body.partyRole =
        chosen === 'tank'
          ? 'tank'
          : chosen === 'mage'
            ? 'mage'
            : chosen === 'healer'
              ? 'healer'
              : chosen === 'rogue'
                ? 'rogue'
                : 'fighter';
      body.pos = entrancePos();
      state.intruders.push(body);
      state.guestAdventurers.push({
        guestId: cleanId,
        name: body.name,
        classId: chosen,
        intruderId: body.id,
        attackCooldownUntil: 0,
        abilityCooldownUntil: 0,
        shield: 0,
        shieldUntil: 0,
      });
      const message = `${body.name} (${chosen}) joins as a guest adventurer from ${state.village.name}.`;
      pushEvent('guest_joined', message, ENTRANCE_ROOM_ID, { guestId: cleanId });
      log(state, message, 'event');
      refreshRoomLocks();
      notify();
      return ok(message);
    },

    guestInput(guestId, input, dtSeconds) {
      const guest = state.guestAdventurers.find((g) => g.guestId === guestId);
      if (!guest) return fail(`No guest adventurer: ${guestId}.`);
      const body = state.intruders.find((i) => i.id === guest.intruderId);
      if (!body?.alive) return fail(`${guest.name} is down; rejoin to respawn.`);
      const beforeRoomId = body.roomId;
      let teleportMessage = '';
      if (input.teleport) {
        if (state.time < (guest.teleportReadyAt ?? 0)) {
          teleportMessage = 'Still reforming from the last blink.';
        } else {
          const error = bodyTeleportError(body.pos, body.floor, body.roomId, input.teleport);
          if (error) teleportMessage = error;
          else {
            body.pos = { x: input.teleport.x, z: input.teleport.z };
            guest.teleportReadyAt = state.time + BODY_TELEPORT_COOLDOWN_SECONDS;
            teleportMessage = `${body.name} blinks.`;
          }
        }
      }
      const result = adventurerCombatStep({
        name: body.name,
        classId: guest.classId,
        level: Math.max(1, state.dungeonLevel),
        gearTier: 0,
        pos: body.pos,
        floor: body.floor,
        roomId: body.roomId,
        input,
        dt: dtSeconds,
        attackReadyAt: guest.attackCooldownUntil,
        abilityReadyAt: guest.abilityCooldownUntil,
        onKill: () => undefined,
        onHealSelf: (amount) => {
          body.hp = Math.min(body.maxHp, body.hp + amount);
        },
        onShield: (amount, duration) => {
          guest.shield = amount;
          guest.shieldUntil = state.time + duration;
        },
        isPlayer: false,
      });
      guest.attackCooldownUntil = result.attackReadyAt;
      guest.abilityCooldownUntil = result.abilityReadyAt;
      let room = roomAtPos(body.pos, body.floor);
      if (room?.stairToFloor !== undefined && input.interact) {
        const landing = state.rooms.find(
          (r) => r.floor === room!.stairToFloor && r.x === room!.x && r.z === room!.z,
        );
        if (landing) {
          body.floor = landing.floor;
          room = landing;
        }
      }
      if (room && room.id !== beforeRoomId) {
        body.roomId = room.id;
        body.floor = room.floor;
        log(state, `${body.name} enters ${room.name}.`, 'event');
        bodyEnterRoomTrap(room, (dmg, cause) => damageGuestIntruder(body, dmg, cause), body);
        refreshRoomLocks();
      } else if (room) {
        body.roomId = room.id;
      }
      notify();
      return ok(result.message || teleportMessage || `${body.name} moves through the dark.`);
    },

    removeGuest(guestId) {
      const guest = state.guestAdventurers.find((g) => g.guestId === guestId);
      if (!guest) return fail(`No guest adventurer: ${guestId}.`);
      state.guestAdventurers = state.guestAdventurers.filter((g) => g.guestId !== guestId);
      state.intruders = state.intruders.filter((i) => i.id !== guest.intruderId);
      const message = `${guest.name} leaves the dungeon (guest removed).`;
      pushEvent('guest_left', message, ENTRANCE_ROOM_ID, { guestId });
      log(state, message, 'event');
      refreshRoomLocks();
      notify();
      return ok(message);
    },

    exportSharedDungeon(name) {
      return sharedDungeonFromState(state, name);
    },

    loadSharedDungeon(shared: SharedDungeon) {
      if (!shared || !Array.isArray(shared.rooms) || shared.rooms.length === 0) {
        return fail('That shared dungeon has no rooms.');
      }
      // Build a raid state: shared rooms/monsters/traps/core, fresh
      // village/avatar/terrain, titles+meta carried (legacy).
      const titles = clone(state.titles);
      const meta = clone(state.adventurerMeta);
      const fresh = initialState(shared.seed || 1337);
      fresh.titles = titles;
      fresh.adventurerMeta = meta;
      fresh.dungeonLevel = Math.max(1, shared.dungeonLevel || 1);
      fresh.manaSpentTotal =
        (fresh.dungeonLevel - 1) * MANA_PER_DUNGEON_LEVEL + DISCOVERY_MANA_GATE;
      fresh.dungeonDiscovered = true;
      fresh.reputation = clamp(shared.reputation || 0, -100, 100);
      fresh.guild.standing = fresh.reputation;
      fresh.discoveredElements = [...(shared.discoveredElements ?? [])];
      fresh.rooms = shared.rooms.map((sharedRoom, index) => {
        const isEntrance = sharedRoom.kind === 'entrance';
        const isCore = index === shared.coreRoomIndex;
        return {
          id: isEntrance ? ENTRANCE_ROOM_ID : isCore ? CORE_ROOM_ID : `room_shared_${index}`,
          kind: sharedRoom.kind,
          name: isCore
            ? 'Core Chamber'
            : isEntrance
              ? 'Dungeon Entrance'
              : sharedRoom.kind.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
          x: sharedRoom.x,
          z: sharedRoom.z,
          floor: sharedRoom.floor,
          cells: sharedRoom.cells.map((c) => ({ ...c })),
          level: 1,
          tags: [sharedRoom.kind],
          locked: isEntrance,
          status: 'ready' as const,
          buildRemaining: 0,
          buildTotal: 0,
          traps: clamp(sharedRoom.traps || 0, 0, 3),
          trapCooldownUntil: 0,
          effectCooldownUntil: 0,
          discovery: null,
          contested: false,
          isBossRoom: sharedRoom.isBossRoom,
          bossTheme: sharedRoom.bossTheme,
          stairToFloor: sharedRoom.stairToFloor,
          builtOrder: index,
        };
      });
      if (!fresh.rooms.some((r) => r.id === ENTRANCE_ROOM_ID)) {
        fresh.rooms.unshift({
          ...fresh.rooms[0],
          id: ENTRANCE_ROOM_ID,
          kind: 'entrance',
          name: 'Dungeon Entrance',
          locked: true,
        });
      }
      const coreRoom = fresh.rooms[shared.coreRoomIndex] ?? fresh.rooms[fresh.rooms.length - 1];
      fresh.coreRoomId = coreRoom.id;
      fresh.coreMaxHp = 100 + fresh.dungeonLevel * 25;
      fresh.coreHp = fresh.coreMaxHp;
      fresh.floorsUnlocked = Math.max(0, ...fresh.rooms.map((r) => r.floor));
      fresh.bossGate = {
        nextFloor: fresh.floorsUnlocked + 1,
        required: false,
        bossRoomId: fresh.rooms.find((r) => r.isBossRoom)?.id ?? null,
        bossName: null,
        bossTheme: fresh.rooms.find((r) => r.isBossRoom)?.bossTheme ?? null,
      };
      fresh.monsters = (shared.monsters ?? [])
        .filter((m) => fresh.rooms[m.roomIndex])
        .map((sharedMonster, index) => {
          const room = fresh.rooms[sharedMonster.roomIndex];
          const level = Math.max(1, sharedMonster.level ?? 1);
          const hp = Math.round(MONSTER_HP[sharedMonster.species] * (1 + 0.15 * (level - 1)));
          return {
            id: `monster_shared_${index}`,
            species: sharedMonster.species,
            name: sharedMonster.name || sharedMonster.species,
            stage: room.isBossRoom ? (2 as const) : (1 as const),
            boss: Boolean(room.isBossRoom),
            hp,
            maxHp: hp,
            loyalty: 80,
            fear: 10,
            quirk: 'guards a borrowed dungeon',
            deeds: 0,
            roomId: room.id,
            floor: room.floor,
            isFloorBoss: Boolean(room.isBossRoom),
            bossTheme: room.bossTheme,
            alive: true,
            faction: 'dungeon' as const,
            homeRoomId: room.id,
            pos: { x: room.x, z: room.z },
            heading: 0,
            attackCooldown: 0,
            command: 'guard' as const,
            xp: 0,
            level,
            hunger: 20,
          };
        });
      if (fresh.bossGate.bossRoomId) {
        fresh.bossGate.bossName =
          fresh.monsters.find((m) => m.homeRoomId === fresh.bossGate.bossRoomId)?.name ?? null;
      }
      state = fresh;
      lastDig = null;
      rng = createRng(state.seed + Math.floor(state.time));
      stepCount = 0;
      accumulatorUs = 0;
      idCounter = 1000;
      firedAt = new Map();
      currentStorylet = null;
      lastArrivalAt = state.time;
      bossRespawnAt.clear();
      manipulateCooldownUntil.clear();
      festivalPostponements = 0;
      bossAbilityCooldownUntil = 0;
      lastCalendarKey = '';
      const message =
        `Loaded shared dungeon "${shared.name}" (level ${shared.dungeonLevel}, ` +
        `${fresh.rooms.length} rooms, ${fresh.monsters.length} monsters). Raid it as an adventurer.`;
      state.adventurerRun = {
        active: false,
        startedAt: state.time,
        attackCooldownUntil: 0,
        abilityCooldownUntil: 0,
        shield: 0,
        shieldUntil: 0,
        aiNextAt: 0,
        outcome: null,
        dungeonName: shared.name,
      };
      pushEvent('shared_dungeon_loaded', message, ENTRANCE_ROOM_ID);
      log(state, message, 'system');
      notify();
      return ok(message);
    },

    loadChallengeDungeon(seed, level) {
      return engine.loadSharedDungeon(challengeDungeon(seed, level));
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

    reset(seed, legacy) {
      // NG+ legacy: titles/achievements + adventurer meta carry over;
      // village/avatar/terrain/nemesis/possession start fresh.
      const carriedTitles = clone(state.titles);
      const carriedMeta = clone(state.adventurerMeta);
      state = initialState(seed ?? 1337);
      lastDig = null;
      state.titles = carriedTitles;
      state.adventurerMeta = carriedMeta;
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
      buildOrderCounter = 0;
      gateLockedSince = null;
      gateTolledSince = null;
      tollDpThisEpisode = 0;
      wayOpenBreachThisLock = false;
      tollBreachThisEpisode = false;
      enforcementCooldownUntil = 0;
      inspectorPhase = 'none';
      inspectorDeliverAt = 0;
      manipulateCooldownUntil.clear();
      bossRespawnAt.clear();
      festivalPostponements = 0;
      bossAbilityCooldownUntil = 0;
      lastCalendarKey = '';
      if (legacy) applyLegacy(state, legacy.trait, legacy.scars);
      notify();
    },
  };

  return engine;
}
