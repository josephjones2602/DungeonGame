/**
 * Shared contracts for the Dungeon Core game.
 *
 * The deterministic engine owns all authoritative state. The AI layer (mock or
 * live LLM) only ever *proposes* a {@link NarrativeTurn}; the engine validates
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

export type RoomKind =
  | 'core_chamber'
  | 'starter_tunnel'
  | 'corridor'
  | 'mossy_ruins'
  | 'library'
  | 'prison'
  | 'fungal_cavern'
  | 'torchlit_hall'
  | 'treasure_vault'
  | 'trap_room'
  | 'spawner_den'
  | 'locked_gate'
  | 'alchemy_lab'
  | 'runic_chamber';

export interface Room {
  id: string;
  kind: RoomKind;
  name: string;
  /** Grid coordinates; the Core Chamber is always (0,0). */
  x: number;
  z: number;
  level: number;
  tags: string[];
}

export type MonsterSpecies =
  | 'slime'
  | 'skeleton'
  | 'spider'
  | 'goblin'
  | 'mimic'
  | 'spore_priest'
  | 'gargoyle'
  | 'wraith';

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
  alive: boolean;
}

export type EmotionalState =
  | 'wary'
  | 'terrified'
  | 'greedy'
  | 'suspicious'
  | 'hostile'
  | 'intrigued'
  | 'dead';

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
  text: string;
  kind: 'event' | 'combat' | 'build' | 'narrative' | 'system' | 'ending';
}

export interface NarrativeEntry {
  turn: number;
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
}

export interface GameState {
  mana: number;
  dp: number;
  turn: number;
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
  aiMode: 'mock' | 'live';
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
  /** Minimum turns before this storylet may fire again. */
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
}

/* ------------------------------------------------------------------ */
/* Catalog options exposed to the UI                                   */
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
/* Engine API used by desktop UI, VR panel, and scene                  */
/* ------------------------------------------------------------------ */

export interface ActionResult {
  ok: boolean;
  message: string;
}

export interface GameEngine {
  getState(): GameState;
  subscribe(listener: (state: GameState) => void): () => void;
  absorbItem(itemId: string): ActionResult;
  build(optionId: string): ActionResult;
  spawnMonster(species: MonsterSpecies): ActionResult;
  advanceTurn(): ActionResult;
  submitPlayerInput(text: string): Promise<ActionResult>;
  quickReply(outcome: string): Promise<ActionResult>;
  combine(elementIds: string[]): ActionResult & { result?: CombinationResult };
  promoteBoss(monsterId: string): ActionResult;
  setAiMode(mode: 'mock' | 'live'): void;
  reset(seed?: number): void;
}
