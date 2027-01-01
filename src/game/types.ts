import type {
  AdventurerClassId,
  AdventurerInput,
  AdventurerMeta,
  PlayerAdventurer,
} from './adventurer';
import type { AvatarState } from './avatar';
import type { EndingId, LegacyTrait } from './endings';
import type { EventSchedulerState, MerchantOffer } from './events';
import type { MercyState } from './mercy';
import type { NemesisState } from './nemesis';
import type { PacingState } from './pacing';
import type { Countermeasure, GuildMemory, PartyRole } from './partyRoles';
import type { PossessionState } from './possession';
import type { PrestigeId, PrestigeState } from './prestige';
import type { GuildContract } from './reputation';
import type { SharedDungeon } from './share';
import type { TerrainState } from './terrain';
import type { DeedStats, TitlesState } from './titles';
import type { VillageState } from './village';

/**
 * Shared contracts for the Dungeon Core game.
 *
 * The deterministic engine owns all authoritative state. The narration layer
 * (deterministic mock, offline) only ever *proposes* a {@link NarrativeTurn};
 * the engine validates
 * and clamps every field before anything mutates.
 */

export const AFFINITIES = [
  'Trap_Architecture',
  'Alchemy_Spores',
  'Blood_Slaughter',
  'Psychological_Deception',
  'Arcane_Engineering',
  'Chaos_Synthesis',
  'Dungeon_Ecology',
] as const;
export type AffinityKey = (typeof AFFINITIES)[number];
export type AffinityMap = Record<AffinityKey, number>;

export const AFFINITY_LABELS: Record<AffinityKey, string> = {
  Trap_Architecture: 'Trap Architecture',
  Alchemy_Spores: 'Alchemy & Spores',
  Blood_Slaughter: 'Blood & Slaughter',
  Psychological_Deception: 'Psychological Deception',
  Arcane_Engineering: 'Arcane Engineering',
  Chaos_Synthesis: 'Chaos Synthesis',
  Dungeon_Ecology: 'Dungeon Ecology',
};

/** Affinity value at which a path "awakens" (unlocks verbs, warps endings). */
export const AFFINITY_THRESHOLD = 30;
/** Affinity value at which a path dominates and locks its opposite. */
export const AFFINITY_DOMINANCE = 70;

/**
 * Every room kind. 'chamber' is the generic room a vacated core chamber
 * becomes when the core moves deeper; 'tutorial' is the practice alcove off
 * the entrance path (never emits, locks, or attracts); 'stairwell' is a
 * stair landing on a lower floor, connected via stairToFloor.
 * scripts/validate-data.mjs reads this list, so keep it a plain string array.
 */
export const ROOM_KINDS = [
  'entrance',
  'core_chamber',
  'chamber',
  'tutorial',
  'starter_tunnel',
  'corridor',
  'mossy_ruins',
  'library',
  'prison',
  'fungal_cavern',
  'torchlit_hall',
  'treasure_vault',
  'trap_room',
  'spawner_den',
  'locked_gate',
  'alchemy_lab',
  'runic_chamber',
  'stairwell',
] as const;
export type RoomKind = (typeof ROOM_KINDS)[number];

export const CORE_ROOM_ID = 'room_core';
export const TUTORIAL_ROOM_ID = 'room_tutorial';
export const TUNNEL_ROOM_ID = 'room_tunnel';
export const ENTRANCE_ROOM_ID = 'room_entrance';

/** What delving into a cell can uncover when excavation completes. */
export type DiscoveryKind =
  | 'empty'
  | 'minerals'
  | 'ancient_ruins'
  | 'rival_dungeon'
  | 'fungal_grotto'
  | 'treasure_cache'
  | 'hazard'
  | 'buried_relic';

/** Category-only hint sensed through the rock before digging a cell. */
export type DigHintKind = 'quiet' | 'glint' | 'echo' | 'damp' | 'danger';

export interface DigHint {
  x: number;
  z: number;
  kind: DigHintKind;
  /** 0..1, grows with depth (distance from the origin cell). */
  strength: number;
  label: string;
}

export interface Room {
  id: string;
  kind: RoomKind;
  name: string;
  /** Grid coordinates; the Core starts at (0,0) and migrates to the back room. */
  x: number;
  z: number;
  /** Floor index: 0 = first (top) floor, 1 = the floor below, ... */
  floor: number;
  /**
   * Footprint cells on this floor, including the anchor (x, z).
   * Player-dug rooms are random polyominoes of >= 2 cells (each cell
   * is 6m x 6m, so the minimum footprint is 72 m²); starting rooms,
   * entrance, and tutorial are single-cell.
   */
  cells: { x: number; z: number }[];
  /** Footprint shape id from footprintFor (e.g. 'l_tetromino_r1'). */
  shapeId?: string;
  /** Designated imposing boss room guarding the stair to the next floor. */
  isBossRoom?: boolean;
  /** Boss theme derived at designation (affinity/resonance/kill style). */
  bossTheme?: string;
  /** If set, a stair in this room leads to that floor index. */
  stairToFloor?: number;
  level: number;
  tags: string[];
  /**
   * DERIVED edit-lock, refreshed whenever adventurer positions change:
   * locked iff the room is currently not editable because of
   * adventurers — occupied by one, or at depth <= the deepest
   * adventurer inside (adventurers between it and the entrance) —
   * or it is the entrance/tutorial, which are permanently locked.
   * Rooms deeper than every adventurer stay editable, and once the
   * dungeon empties everything (except entrance/tutorial) unlocks.
   * Scene reads this for trim; roomEditable() is the authority.
   */
  locked: boolean;
  lockReason?: string;
  status: 'ready' | 'excavating';
  /** Sim seconds of excavation left (0 when ready). */
  buildRemaining: number;
  /** Total excavation time the room started with (0 for starting rooms). */
  buildTotal: number;
  /** Player-placed traps in this room (0..3). */
  traps: number;
  /** Sim time at which this room's traps may trigger again. */
  trapCooldownUntil: number;
  /** Sim time at which this room's periodic effect (e.g. hazard vent) fires. */
  effectCooldownUntil: number;
  /** Delving discovery, revealed when excavation completes; null until then. */
  discovery: DiscoveryKind | null;
  /** True while a rival dungeon holds this room. */
  contested: boolean;
  /** Excavation-completion order (starting rooms 0); core-relocation tiebreak. */
  builtOrder?: number;
  /** Name to restore when the core vacates this room. */
  baseName?: string;
  /** Placed traps only bite while armed (undefined = armed). */
  trapArmed?: boolean;
  /** Sim time at which this room's discovery may be harvested again. */
  harvestReadyAt?: number;
  /** An adventurer/guest has stood in this room (blocks dig undo). */
  visited?: boolean;
}

/** Whether the most recent dig can be undone, and what it refunds. */
export interface UndoInfo {
  available: boolean;
  reason: string;
  roomId?: string;
  roomName?: string;
  manaRefund: number;
  dpRefund: number;
}

export type MonsterSpecies =
  'slime' | 'skeleton' | 'spider' | 'goblin' | 'mimic' | 'spore_priest' | 'gargoyle' | 'wraith';

export interface Monster {
  id: string;
  species: MonsterSpecies;
  name: string;
  /** 1 = base form, 2 = boss-promoted evolved form. */
  stage: 1 | 2;
  boss: boolean;
  hp: number;
  maxHp: number;
  loyalty: number;
  fear: number;
  quirk: string;
  deeds: number;
  roomId: string;
  /** Floor index the monster is currently on (matches its room). */
  floor: number;
  /** Floor boss guarding a boss room / stair. */
  isFloorBoss?: boolean;
  /** Boss theme, when isFloorBoss. */
  bossTheme?: string;
  alive: boolean;
  faction: 'dungeon' | 'rival';
  homeRoomId: string;
  /** Continuous position in grid coordinates (room centers are integers). */
  pos: { x: number; z: number };
  /**
   * Facing in radians, three.js yaw convention: 0 faces -z (toward the
   * entrance), so a model whose forward is -z can use rotation.y = heading.
   */
  heading: number;
  /** Sim seconds until this monster may attack again. */
  attackCooldown: number;
  /** Click-manipulate command: guard home, follow the core, or hunt intruders. */
  command?: MonsterCommand;
  /** Ecology (ecology.ts): experience from kills/survival; level derives. */
  xp?: number;
  level?: number;
  /** 0 fed .. 100 starving. Starving weakens/wanders; never deletes. */
  hunger?: number;
  evolutionTitle?: string;
  evolutionAbility?: string;
}

export type MonsterCommand = 'guard' | 'follow' | 'hunt';

export type EmotionalState =
  'wary' | 'terrified' | 'greedy' | 'suspicious' | 'hostile' | 'intrigued' | 'dead';

export interface Intruder {
  /** Instance id, unique per visit. */
  id: string;
  characterId: string;
  name: string;
  role: string;
  hp: number;
  maxHp: number;
  roomId: string;
  fear: number;
  greed: number;
  suspicion: number;
  trust: number;
  loyalty: number;
  alive: boolean;
  emotionalState: EmotionalState;
  /** Continuous position in grid coordinates (room centers are integers). */
  pos: { x: number; z: number };
  /** Facing in radians; 0 faces -z, rotation.y = heading for -z-forward models. */
  heading: number;
  goal: 'core' | 'loot' | 'flee' | 'explore';
  /** Sim seconds until this intruder may attack again. */
  attackCooldown: number;
  /** Remaining room ids to walk through, destination last, current room excluded. */
  path: string[];
  /** Party this adventurer arrived with (parties of 3-5; inspector is solo). */
  partyId: string;
  /**
   * Threat level of the party: exactly the dungeon level at arrival
   * for normal parties (inspector = dungeon level, enforcement =
   * dungeon level + 3). Scales HP/damage/speed/morale/gear/rewards
   * and appearance.
   */
  threatLevel: number;
  /** Party strength rating from threat + size + leader. */
  partyStrength: number;
  /** Party name, e.g. "Halloway's Lanterns". */
  partyName: string;
  /** Floor index the adventurer is currently on (matches its room). */
  floor: number;
  /** Named-character party leader (morale anchor). */
  isPartyLeader?: boolean;
  /** Guild inspector: protected envoy, unkillable. */
  isInspector?: boolean;
  /** Guild enforcement team member: elite, objective is to destroy the core. */
  isEnforcement?: boolean;
  /** Marked by the core: monsters prioritize this intruder. */
  marked?: boolean;
  /** Party role with real mechanics (partyRoles.ts). */
  partyRole?: PartyRole;
  /** Guild countermeasures this party carries (from survivor reports). */
  countermeasures?: Countermeasure[];
  /** Tourist/pilgrim visitor: harmless, pays tolls, leaves happy. */
  isVisitor?: boolean;
  /** Where they conceptually came from; scene/net render the approach. */
  origin?: 'village' | 'surface' | 'guild' | 'guest' | 'nemesis' | 'dark';
  /** Night/dark party: countermeasure-heavy, grimmer flavour (village.ts). */
  isDarkParty?: boolean;
  /**
   * Arrival-profile threatBias at spawn. Composition/stat flavour only:
   * threatLevel itself stays exactly the dungeon level (Joseph's rule).
   */
  arrivalThreatBias?: number;
  /** The returning nemesis (nemesis.ts), leading/joining this party. */
  isNemesis?: boolean;
  /** Multiplayer guest adventurer, host-authoritative (see guestInput). */
  isGuest?: boolean;
  /** Marked by a spare-the-fleeing order; defenses let them leave. */
  mercySpared?: boolean;
  guestId?: string;
  guestClassId?: AdventurerClassId;
}

/** A plot fragment dropped by a dead adventurer (30% chance per death). */
export interface DroppedItem {
  id: string;
  /** Item name, e.g. "Sealed Concord Orders". */
  name: string;
  roomId: string;
  floor: number;
  pos: { x: number; z: number };
  plotTitle: string;
  plotText: string;
  partyName: string;
  partyThreat: number;
  partyStrength: number;
  collected: boolean;
  /** Some drops are letters (titles.ts generateLetter): subject/body. */
  letterSubject?: string;
  letterBody?: string;
}

/** Boss gate for the next floor (see GameState.bossGate). */
export interface BossGate {
  nextFloor: number;
  required: boolean;
  bossRoomId: string | null;
  bossName: string | null;
  bossTheme: string | null;
}

/** A collected plot fragment, kept in the dungeon's lore collection. */
export interface LoreEntry {
  id: string;
  title: string;
  text: string;
  partyName: string;
  partyThreat: number;
  partyStrength: number;
  letterSubject?: string;
  letterBody?: string;
}

export interface InventoryItem {
  id: string;
  name: string;
  tags: string[];
  manaValue: number;
  dpValue: number;
  /** Blueprint unlocked the first time this item type is absorbed. */
  blueprint?: string;
  count: number;
}

export interface LogEntry {
  turn: number;
  /** Sim time (seconds) when this was logged. */
  time: number;
  text: string;
  kind: 'event' | 'combat' | 'build' | 'narrative' | 'system' | 'ending';
}

export interface NarrativeEntry {
  turn: number;
  /** Sim time (seconds) when this beat fired. */
  time: number;
  storyletId: string;
  title: string;
  narration: string;
  dialogue: { speakerName: string; text: string; emotionalState: EmotionalState }[];
  playerInput?: string;
  matchedOutcome: string;
}

export interface CombinationResult {
  id: string;
  name: string;
  description: string;
  elementIds: string[];
  tags: string[];
  manaCost: number;
  dpCost: number;
  /** 0..100, higher is safer. */
  stability: number;
  effect: string;
  affinity: AffinityKey;
  /** Room the combination was created in, when created through the engine. */
  roomId?: string;
}

export interface GameStats {
  kills: number;
  spared: number;
  absorbed: number;
  built: number;
  combos: number;
  bossPromotions: number;
  intrudersRepelled: number;
  liesTold: number;
  /** Delving outcomes revealed by completed excavations. */
  discoveries: number;
  /** Combine elements discovered in play (see discovery.ts). */
  elementsDiscovered: number;
}

/** A discrete sim event for scene/UI reactions (sounds, flashes, toasts). */
export interface GameEvent {
  /** Sim time (seconds) when the event happened. */
  time: number;
  type: string;
  message: string;
  roomId?: string;
  /** Structured payload, e.g. core_moved { fromRoomId, toRoomId }. */
  data?: Record<string, string | number | boolean>;
}

/* ------------------------------------------------------------------ */
/* Total Behavioral Resonance (src/game/resonance.ts)                  */
/* ------------------------------------------------------------------ */

export type ResonanceBand = 'latent' | 'noticed' | 'attuned' | 'resonant' | 'obsessed';

/**
 * One observation of player behavior, sent by the scene (VR head pose or
 * desktop camera — same fields either way) to engine.observeBehavior.
 */
export interface BehaviorSample {
  /** Seconds this sample covers. */
  dt: number;
  /** Grid coords; room centers are integers. */
  pos: { x: number; z: number };
  /** Meters above the floor (~1.6 standing). */
  height: number;
  /** Gaze pitch in radians; + = looking up. */
  gazePitch: number;
  gazeYaw: number;
  /** Yaw turn rate, rad/s. */
  yawRate: number;
  /** Movement speed, grid units/s. */
  speed: number;
  roomKind?: string | null;
  /** Object/material tags nearby: 'loose_rocks', 'torch_flame', ... */
  nearTags: string[];
  /** Grid units to nearest intruder, or null if none. */
  nearestIntruderDist: number | null;
  dialogueActive: boolean;
  interactedTags: string[];
  actionTags: string[];
  /** Discrete events: 'interrupt_dialogue', 'jump', 'spare_intruder', ... */
  events: string[];
  /** 0..1 active vs passive engagement. */
  engagement: number;
  idle: boolean;
}

export interface ResonanceVectorState {
  value: number;
  peak: number;
  /** Decay floor: fraction of peak, never decays below this. */
  scar: number;
  band: ResonanceBand;
  /** Total gained passively (AFK/idle); capped, cannot pass Noticed alone. */
  passiveEarned: number;
}

export interface ResonanceState {
  vectors: Record<string, ResonanceVectorState>;
  /** Top 3 vector ids by value, only those at Noticed or above. */
  topIds: string[];
  /** Top 2 habit fact strings, e.g. 'constantly_staring_at_ceiling'. */
  habits: string[];
  /** Resonance verbs unlocked at Resonant (permanent once earned). */
  unlockedVerbs: string[];
  verbCooldownUntil: Record<string, number>;
  gatekeeper: { mode: 'open' | 'tolled' | 'locked'; until: number };
  /** Emergent recipe element ids when jumping+fungal+rocks resonate. */
  suggestedCombo: string[] | null;
  /** Sim time until which mycelial sight footstep markers should render. */
  mycelialSightUntil: number;
  /** Vector ids that reached Obsessed (permanent mutations). */
  mutations: string[];
}

/* ------------------------------------------------------------------ */
/* Guild, story arc, tutorial (src/game/story.ts)                      */
/* ------------------------------------------------------------------ */

/** One rule of the Concord of the Open Threshold (see GUILD_RULES). */
export interface GuildRule {
  id: string;
  title: string;
  text: string;
}

export interface GuildState {
  /** The inspector has been dispatched / has visited (exactly once, at 20 kills). */
  inspectorVisited: boolean;
  /** The inspector is currently inside the dungeon. */
  inspectorPresent: boolean;
  /** The inspector has laid out the rules; violations are now detected. */
  rulesKnown: boolean;
  /** Rule ids the guild has formally warned about (unique). */
  warnings: string[];
  /** Every detected breach, in order (rule ids, duplicates kept). */
  breaches: string[];
  /** An enforcement team is currently in the dungeon. */
  enforcementActive: boolean;
  /** Enforcement teams repelled so far. */
  enforcementRepelled: number;
  /** Guild standing: 0 neutral, negative is worse. */
  standing: number;
  /** Sim time of the last formal inspection (impress cooldown). */
  lastImpressAt?: number;
}

export interface StoryState {
  chapter: string;
  beatsFired: string[];
}

export type TutorialStationId = 'dig' | 'absorb' | 'trap' | 'speak' | 'stat_screen' | 'manipulate';

export interface TutorialState {
  active: boolean;
  completed: boolean;
  stations: Record<string, boolean>;
}

/** A multiplayer guest: rendered/fought as a flagged Intruder entry. */
export interface GuestAdventurer {
  guestId: string;
  name: string;
  classId: AdventurerClassId;
  /** Intruder entry carrying position/HP for scene + combat. */
  intruderId: string;
  attackCooldownUntil: number;
  abilityCooldownUntil: number;
  shield: number;
  shieldUntil: number;
  /** Next arc-teleport blink allowed (sim time); absent in old saves. */
  teleportReadyAt?: number;
}

/** Solo adventurer-mode run bookkeeping (playerAdventurer is the body). */
export interface AdventurerRunState {
  active: boolean;
  startedAt: number;
  attackCooldownUntil: number;
  abilityCooldownUntil: number;
  shield: number;
  shieldUntil: number;
  /** Next arc-teleport blink allowed (sim time); absent in old saves. */
  teleportReadyAt?: number;
  /** Next AI-dungeon autopilot verb (trap/monster/terrain), sim time. */
  aiNextAt: number;
  outcome: 'active' | 'dead' | 'victory' | null;
  /** Shared/challenge dungeon name when raiding a loaded dungeon. */
  dungeonName: string | null;
}

export interface GameState {
  mana: number;
  dp: number;
  /** Derived era counter: floor(time / 20) + 1. Storylet conditions use it. */
  turn: number;
  /** Sim seconds elapsed. Real-time; there are no turns to advance. */
  time: number;
  paused: boolean;
  /** Delving seed: determines what every cell hides. */
  seed: number;
  /**
   * Combine element ids discovered in play, in discovery order.
   * Starts empty; combine() rejects anything not listed here.
   */
  discoveredElements: string[];
  /**
   * How loudly the dungeon's mana glows to the surface (see emission.ts).
   * Recomputed on init and every tick; drives probabilistic arrivals.
   */
  manaEmission: number;
  /** Most recent discrete events, oldest first, capped at 50. */
  recentEvents: GameEvent[];
  threat: number;
  infamy: number;
  coreHp: number;
  coreMaxHp: number;
  coreLevel: number;
  affinities: AffinityMap;
  unlockedVerbs: string[];
  lockedPaths: AffinityKey[];
  rooms: Room[];
  monsters: Monster[];
  intruders: Intruder[];
  inventory: InventoryItem[];
  blueprints: string[];
  memoryTags: string[];
  eventLog: LogEntry[];
  narrativeFeed: NarrativeEntry[];
  activeStoryletId: string | null;
  activeCharacterId: string | null;
  combinations: CombinationResult[];
  stats: GameStats;
  ending: string | null;
  gameOver: boolean;
  /** Authoritative room holding the core; moves to the deepest room on each dig. */
  coreRoomId: string;
  /** Cumulative mana spent (tutorial practice excluded). Gate: 67. */
  manaSpentTotal: number;
  /** True once manaSpentTotal reached 67 and the surface found the dungeon. */
  dungeonDiscovered: boolean;
  /** Cumulative adventurer kills (mirrors stats.kills). Inspector at 20. */
  killCount: number;
  guild: GuildState;
  story: StoryState;
  tutorial: TutorialState;
  /** Named character ids the dungeon has met (party leaders). */
  charactersMet: string[];
  /**
   * Dungeon level: 1 + floor(manaSpentTotal / 200). Party threat
   * level equals this exactly. Derived; kept in state for display.
   */
  dungeonLevel: number;
  /** Plot fragments lying where adventurers died (collected or not). */
  droppedItems: DroppedItem[];
  /** Plot fragments the dungeon has read and kept. */
  loreCollection: LoreEntry[];
  /** Highest floor index available (0 = only the first floor). */
  floorsUnlocked: number;
  /**
   * Boss gate for the next floor: required=true once the level gate
   * (dungeonLevel >= 5 * nextFloor) is met and no boss room has been
   * designated yet. designateBossRoom satisfies it (required=false,
   * bossRoomId/bossName/bossTheme set); buildStairDown then opens
   * the floor and resets the gate for the floor after.
   */
  bossGate: BossGate;
  /** Always 'mock': narration is local/offline. Kept for save compatibility. */
  aiMode: 'mock';
  resonance: ResonanceState;
  /* --- Ten-improvements systems (all plain JSON, save-safe) --- */
  /** Guild reputation -100..100 (reputation.ts); guild.standing mirrors it. */
  reputation: number;
  contracts: GuildContract[];
  contractsCompleted: number;
  /** What survivors reported; drives party countermeasures (partyRoles.ts). */
  guildMemory: GuildMemory;
  /** First-ten-minutes guidance/first-party/ambient pacing (pacing.ts). */
  pacing: PacingState;
  /** World-event scheduler (events.ts). */
  worldEvents: EventSchedulerState;
  merchantOffers: MerchantOffer[];
  merchantUntil: number;
  festivalUntil: number;
  manaStormUntil: number;
  tollIncomeTotal: number;
  touristsHosted: number;
  eventsSeen: string[];
  /** Named-monster memorial lines (ecology.ts). */
  memorials: string[];
  /** Ending reached (endings.ts); epilogue shown, play may continue. */
  endingId: EndingId | null;
  epilogue: string | null;
  continueAfterEnding: boolean;
  /** New Game+ legacy trait carried into this dungeon, if any. */
  legacy: LegacyTrait | null;
  /* --- Village/avatar/terrain/titles/nemesis/adventurer systems --- */
  /** Surface village, graveyard, notice board (village.ts). */
  village: VillageState;
  /** Wisp avatar form learned from interactions (avatar.ts). */
  avatar: AvatarState;
  /** Elemental terrain cells (terrain.ts). */
  terrain: TerrainState;
  /** Earned titles + achievements (titles.ts); carried across NG+. */
  titles: TitlesState;
  /** Lifetime deed counters feeding titles/achievements (titles.ts). */
  deedStats: DeedStats;
  /** The returning survivor, once one exists (nemesis.ts). */
  nemesis: NemesisState | null;
  /** Boss-possession state (possession.ts). */
  possession: PossessionState;
  /** Derived: a boss-possession offer is available right now. */
  possessionAvailable: boolean;
  /** Scene sets this (setPlayerPresent); gates possession offers. */
  playerPresent: boolean;
  /** 'dungeon' = core play; 'adventurer' = solo raid on foot. */
  mode: 'dungeon' | 'adventurer';
  /** Solo player adventurer body, null outside adventurer mode. */
  playerAdventurer: PlayerAdventurer | null;
  adventurerRun: AdventurerRunState | null;
  /** Adventurer meta record; carried across NG+ (adventurer.ts). */
  adventurerMeta: AdventurerMeta;
  /** Multiplayer guests; bodies live in intruders flagged isGuest. */
  guestAdventurers: GuestAdventurer[];
  /** Repeatable prestige purchases (prestige.ts) — the mana sink. */
  prestige: PrestigeState;
  /** Spare-the-fleeing command + standing Mercy stance (mercy.ts). */
  mercy: MercyState;
}

/* ------------------------------------------------------------------ */
/* Characters (src/data/characters.json)                               */
/* ------------------------------------------------------------------ */

export interface AppearanceModifier {
  /** Machine-checkable condition kind interpreted by the weighting code. */
  type: 'affinity' | 'tag' | 'room' | 'threat' | 'kills' | 'infamy' | 'monsters';
  /** Affinity key, memory tag, or room kind, depending on type. */
  key?: string;
  /** Minimum value for numeric conditions. */
  threshold?: number;
  /** Added to (or subtracted from) base_weight when the condition holds. */
  delta: number;
  reason: string;
}

export interface CharacterDef {
  id: string;
  name: string;
  role: string;
  archetype: string;
  faction: string;
  visual_preset: {
    body: string;
    accent: string;
    gear: string;
    silhouette: string;
  };
  persona: string;
  speech_style: string;
  few_shot_lines: string[];
  base_weight: number;
  appearance_modifiers: AppearanceModifier[];
  fear: number;
  greed: number;
  suspicion: number;
  trust: number;
  loyalty: number;
  alive: boolean;
}

/* ------------------------------------------------------------------ */
/* Storylets (src/data/storylets/*.json)                               */
/* ------------------------------------------------------------------ */

export const STORYLET_CATEGORIES = [
  'intrusion_exploration',
  'traps_puzzles_ambush',
  'negotiation_bluffing',
  'monster_life_boss',
  'chaotic_combinations',
  'playstyle_mutation',
  'guild_rumors_escalation',
  'fourth_wall_suspicion',
  'climax_endings',
] as const;
export type StoryletCategory = (typeof STORYLET_CATEGORIES)[number];

export interface StoryletConditions {
  minTurn?: number;
  maxTurn?: number;
  minThreat?: number;
  maxThreat?: number;
  minInfamy?: number;
  /** Minimum affinity values, e.g. { "Alchemy_Spores": 30 }. */
  affinities?: Partial<Record<AffinityKey, number>>;
  requiredTags?: string[];
  forbiddenTags?: string[];
  /** Storylet only fires when one of these characters is present/active. */
  characterIds?: string[];
  roomKinds?: RoomKind[];
  minMonsters?: number;
  minRooms?: number;
  minKills?: number;
}

export interface StateDeltas {
  mana_change: number;
  dp_change: number;
  npc_suspicion_delta: number;
  npc_trust_delta: number;
  world_threat_delta: number;
  affinity_deltas: Partial<Record<AffinityKey, number>>;
  new_memory_tags: string[];
  items_absorbed: string[];
  events_summary_line: string;
}

export interface Storylet {
  storylet_id: string;
  title: string;
  category: StoryletCategory;
  conditions: StoryletConditions;
  priority: number;
  /** Minimum era-counter units (20 sim-seconds each) before this storylet may fire again. */
  cooldown: number;
  repeatable: boolean;
  scene_goal: string;
  relevant_facts_keys: string[];
  allowed_outcomes: string[];
  default_effects: StateDeltas;
}

/* ------------------------------------------------------------------ */
/* Strict AI JSON contract                                             */
/* ------------------------------------------------------------------ */

export interface NarrativeTurn {
  narration: string;
  npc_dialogue: {
    npc_id: string;
    speaker_name: string;
    text: string;
    emotional_state: EmotionalState;
  }[];
  intent_classification: {
    player_intent_summary: string;
    matched_outcome: string; // one of allowed_outcomes | CLARIFY | OUT_OF_WORLD_VIOLATION
    confidence: number;
    clarifying_question_if_needed: string | null;
  };
  proposed_state_deltas: StateDeltas;
}

export interface ContextPacket {
  storylet: Storylet;
  character: CharacterDef | null;
  intruder: Intruder | null;
  facts: Record<string, string | number | boolean>;
  memoryTags: string[];
  recentFeed: NarrativeEntry[];
  playerInput: string;
  /** Top player habit facts from resonance, e.g. ['constantly_staring_at_ceiling']. */
  playerHabits: string[];
}

/* ------------------------------------------------------------------ */
/* Catalog options exposed to the controls                                   */
/* ------------------------------------------------------------------ */

export interface BuildOption {
  id: string;
  kind: RoomKind;
  name: string;
  description: string;
  manaCost: number;
  dpCost: number;
  affinity: AffinityKey;
  affinityGain: number;
  /** Blueprint that must be unlocked first, if any. */
  requiresBlueprint?: string;
  /** Affinity that must have awakened first, if any. */
  requiresAffinity?: AffinityKey;
  tags: string[];
}

export interface MonsterOption {
  species: MonsterSpecies;
  name: string;
  description: string;
  manaCost: number;
  dpCost: number;
  affinity: AffinityKey;
  affinityGain: number;
  requiresBlueprint?: string;
  requiresAffinity?: AffinityKey;
}

export interface CombineElement {
  id: string;
  name: string;
  tags: string[];
  manaCost: number;
  dpCost: number;
  affinity: AffinityKey;
}

/* ------------------------------------------------------------------ */
/* Engine API used by the in-world controls, minimal overlay, and scene                  */
/* ------------------------------------------------------------------ */

export interface ActionResult {
  ok: boolean;
  message: string;
}

/** Click-manipulate-everything target (engine.manipulate). */
export interface ManipulateTarget {
  kind:
    | 'monster'
    | 'adventurer'
    | 'trap'
    | 'gate'
    | 'room'
    | 'discovery'
    | 'core'
    | 'entrance'
    | 'item'
    | 'decoration'
    | 'drop';
  id?: string;
  roomId?: string;
  action?: string;
}

export interface GameEngine {
  getState(): GameState;
  subscribe(listener: (state: GameState) => void): () => void;
  absorbItem(itemId: string): ActionResult;
  /**
   * Validate a placement without mutating; always reports the dig
   * hint, the deterministic footprint that would be excavated, and
   * its area-scaled costs. opts.floor defaults to 0; opts.reroll
   * (default 0) re-rolls the footprint shape deterministically.
   */
  canBuildAt(
    optionId: string,
    x: number,
    z: number,
    opts?: { floor?: number; reroll?: number },
  ): ActionResult & {
    hint?: DigHint;
    footprint?: { x: number; z: number }[];
    shapeId?: string;
    manaCost?: number;
    dpCost?: number;
  };
  /** Begin excavating a room at a player-chosen cell adjacent to a ready room. */
  buildAt(
    optionId: string,
    x: number,
    z: number,
    opts?: { floor?: number; reroll?: number },
  ): ActionResult & {
    roomId?: string;
    hint?: DigHint;
    footprint?: { x: number; z: number }[];
    shapeId?: string;
    manaCost?: number;
    dpCost?: number;
  };
  digHint(x: number, z: number, floor?: number): DigHint;
  /**
   * Undo the most recent dig with a full refund, while the room is
   * still empty and unvisited. Discovery gains are clawed back and
   * mana-spent accounting rolls back, so undo cannot farm the
   * 67-mana gate, levels, loot, or affinities. Refuses with a plain
   * reason once the room is visited/occupied/connected onward, or
   * the dig crossed discovery/a level threshold.
   */
  undoLastDig(): ActionResult;
  /** Preview undo availability for menus/buttons. */
  undoInfo(): UndoInfo;
  /** True during the cheap-experimentation window (before first party). */
  experimentationFree(): boolean;
  /**
   * Empty cells adjacent to ready rooms, each with its dig hint and
   * floor. With no floor argument, cells on every unlocked floor.
   */
  candidateCells(floor?: number): Array<{ x: number; z: number; floor: number; hint: DigHint }>;
  /**
   * Deterministic footprint preview: exactly what buildAt would
   * excavate for the same (optionId, x, z, opts), with area-scaled
   * costs. Pure; throws on an unknown build option.
   */
  footprintFor(
    optionId: string,
    x: number,
    z: number,
    opts?: { floor?: number; reroll?: number },
  ): {
    cells: { x: number; z: number }[];
    shapeId: string;
    manaCost: number;
    dpCost: number;
  };
  /**
   * Depth-based editability: editable iff no adventurer is in the
   * room and its depth (BFS from the entrance, stair edges count,
   * lower floors deeper) exceeds every adventurer currently inside.
   * Inspector and enforcement count as adventurers. Entrance and
   * tutorial are never editable.
   */
  roomEditable(roomId: string): { editable: boolean; reason: string; depth: number };
  /**
   * Designate an imposing room (footprint >= 4 cells) on the current
   * deepest floor as the boss room: spawns or promotes a themed
   * floor boss there and satisfies the boss gate for the next floor.
   */
  designateBossRoom(roomId: string): ActionResult;
  /**
   * Build the stair down from the designated boss room. Requires the
   * boss gate satisfied and dungeonLevel >= 5 * nextFloor. Creates
   * the stair plus a landing room on the next floor and increments
   * floorsUnlocked.
   */
  buildStairDown(roomId: string): ActionResult;
  placeTrap(roomId: string): ActionResult;
  removeTrap(roomId: string): ActionResult;
  repurposeRoom(roomId: string, optionId: string): ActionResult;
  spawnMonster(species: MonsterSpecies, roomId?: string): ActionResult;
  submitPlayerInput(text: string): Promise<ActionResult>;
  quickReply(outcome: string): Promise<ActionResult>;
  combine(elementIds: string[], roomId?: string): ActionResult & { result?: CombinationResult };
  promoteBoss(monsterId: string): ActionResult;
  /** Feed one behavior observation into Total Behavioral Resonance. */
  observeBehavior(sample: BehaviorSample): void;
  /**
   * Use a resonance verb ('mycelial_sight' | 'gatekeeper' |
   * 'vertical_awareness' | 'kinetic_shockwave' | 'rock_kinship').
   * Core powers: allowed even in rooms adventurers have locked;
   * gatekeeper affects the entrance.
   */
  useResonanceVerb(verbId: string, roomId?: string): ActionResult;
  /**
   * Context manipulation for click-everything controls. Respects the
   * depth-based edit lock, costs, cooldowns, and discovery gating;
   * every result carries a clear message (invalid/locked explains
   * why). Kind 'drop' reads and collects a plot fragment.
   */
  manipulate(target: ManipulateTarget): ActionResult;
  /**
   * Practice a tutorial station ('dig' | 'absorb' | 'trap' | 'speak' |
   * 'stat_screen' | 'manipulate'). No mana, emission, or 67-gate impact.
   */
  tutorialAction(stationId: string): ActionResult;
  setPaused(paused: boolean): void;
  /** Replace state with a loaded save (hydrated by save.ts). */
  loadState(state: GameState): ActionResult;
  /** Acknowledge the epilogue and keep playing this dungeon. */
  continueAfterEnding(): ActionResult;
  /** Legal-dungeon actions: bribe/impress the guild, contracts, merchant. */
  guildAction(kind: 'bribe' | 'impress', amount?: number): ActionResult;
  acceptContract(contractId: string): ActionResult;
  merchantBuy(offerId: string): ActionResult;
  /** Buy the next tier of a prestige track (escalating mana sink). */
  purchasePrestige(id: PrestigeId): ActionResult;
  /** Cycle emission lens bias dampen -> neutral -> amplify. */
  cycleEmissionBias(): ActionResult;
  /** One-press order: all defenses spare fleeing adventurers. */
  spareFleeing(partyId?: string): ActionResult;
  /** Standing Mercy stance: auto-spare fleeing parties when on. */
  setMercyStance(on: boolean): ActionResult;
  /** Scene presence flag; boss possession is only offered while present. */
  setPlayerPresent(present: boolean): void;
  /** Take direct control of the floor boss (intruders locked in). */
  startBossPossession(): ActionResult;
  declineBossPossession(): ActionResult;
  releaseBossPossession(): ActionResult;
  bossInput(input: AdventurerInput, dtSeconds: number): ActionResult;
  /** Convert the nemesis via speak/bargain when gated conditions hold. */
  convertNemesis(): ActionResult;
  /** Wear an earned title (letters/stat screen use it). */
  setActiveTitle(titleId: string): ActionResult;
  /** Solo adventurer mode: raid the current (AI-run) dungeon on foot. */
  startAdventurerRun(classId?: AdventurerClassId): ActionResult;
  adventurerInput(input: AdventurerInput, dtSeconds: number): ActionResult;
  /** Roll a fresh adventurer in the village after death/retirement. */
  respawnAdventurer(): ActionResult;
  /** End a solo raid and return to Core play (fled / mode switch). */
  returnToDungeon(): ActionResult;
  /** Multiplayer guests (host-authoritative intruder entries). */
  addGuestAdventurer(guestId: string, name: string, classId?: AdventurerClassId): ActionResult;
  guestInput(guestId: string, input: AdventurerInput, dtSeconds: number): ActionResult;
  removeGuest(guestId: string): ActionResult;
  /** Share/challenge dungeons (share.ts); URL/hash is scene/index work. */
  exportSharedDungeon(name?: string): SharedDungeon;
  loadSharedDungeon(shared: SharedDungeon): ActionResult;
  loadChallengeDungeon(seed: number, level: number): ActionResult;
  /** Advance the continual simulation by dt sim seconds (clamped to 5). */
  tick(dtSeconds: number): void;
  reset(seed?: number, legacy?: { trait: LegacyTrait; scars: Record<string, number> }): void;
}
