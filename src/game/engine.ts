/**
 * Deterministic game engine. Owns all authoritative state; the AI layer only
 * proposes NarrativeTurns, which are validated/clamped before application.
 * DOM-free and testable: inject fixture characters/storylets via options.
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
} from './types';
import type {
  ActionResult,
  AffinityKey,
  CharacterDef,
  CombinationResult,
  GameEngine,
  GameState,
  Intruder,
  Monster,
  MonsterSpecies,
  Room,
  StateDeltas,
  Storylet,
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

const MONSTER_HP: Record<MonsterSpecies, number> = {
  slime: 18, skeleton: 22, spider: 20, goblin: 20,
  mimic: 30, spore_priest: 26, gargoyle: 44, wraith: 34,
};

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

function starterItem(id: string, count: number) {
  const def = ITEM_CATALOG.find((i) => i.id === id)!;
  return { ...def, tags: [...def.tags], count };
}

/** The identical start every run begins from. */
export function initialState(): GameState {
  return {
    mana: 60,
    dp: 25,
    turn: 1,
    threat: 1,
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
      { id: 'room_core', kind: 'core_chamber', name: 'Core Chamber', x: 0, z: 0, level: 1, tags: ['core', 'crystal'] },
      { id: 'room_tunnel', kind: 'starter_tunnel', name: 'Starter Tunnel', x: 0, z: -1, level: 1, tags: ['stone', 'entrance'] },
    ],
    monsters: [],
    intruders: [],
    inventory: [
      starterItem('sticks', 3),
      starterItem('mushrooms', 2),
      starterItem('scrap_iron', 2),
      starterItem('gold_coins', 1),
    ],
    blueprints: [],
    memoryTags: [],
    eventLog: [{ turn: 1, text: 'The core wakes. Somewhere above, boots are already descending.', kind: 'system' }],
    narrativeFeed: [],
    activeStoryletId: null,
    activeCharacterId: null,
    combinations: [],
    stats: { kills: 0, spared: 0, absorbed: 0, built: 0, combos: 0, bossPromotions: 0, intrudersRepelled: 0, liesTold: 0 },
    ending: null,
    gameOver: false,
    aiMode: 'mock',
  };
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
  state.eventLog.push({ turn: state.turn, text, kind });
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
    if (state.threat >= 100) ending = dominanceEnding;
    else if (state.turn >= 60) ending = dominanceEnding;
    else if (dominantValue >= 90 && state.turn >= 30) ending = dominanceEnding;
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

export function createGameEngine(options: EngineOptions = {}): GameEngine {
  const characters = options.characters ?? CHARACTERS;
  const storylets = options.storylets ?? STORYLETS;
  let state = initialState();
  let rng = createRng(options.seed ?? 1337);
  let firedAt = new Map<string, number>();
  let currentStorylet: Storylet | null = null;
  let idCounter = 0;
  const listeners = new Set<(state: GameState) => void>();

  const nextId = (prefix: string) => `${prefix}_${++idCounter}`;
  const notify = () => {
    for (const listener of listeners) listener(clone(state));
  };
  const fail = (message: string): ActionResult => ({ ok: false, message });
  const ok = (message: string): ActionResult => ({ ok: true, message });

  function addToInventory(itemId: string, count = 1): void {
    const existing = state.inventory.find((i) => i.id === itemId);
    if (existing) {
      existing.count += count;
      return;
    }
    const def = ITEM_CATALOG.find((i) => i.id === itemId);
    if (def) state.inventory.push({ ...def, tags: [...def.tags], count });
  }

  function killIntruder(intruder: Intruder, cause: string): void {
    intruder.alive = false;
    intruder.hp = 0;
    intruder.emotionalState = 'dead';
    state.stats.kills += 1;
    state.mana += 8;
    state.dp += 5;
    state.infamy += 4;
    state.threat = clamp(state.threat + 3, 0, 100);
    addToInventory('corpse');
    const lootPool = ['gold_coins', 'loot_sack', 'scrap_iron', 'bone', 'torch', 'potion_vial'];
    addToInventory(lootPool[Math.floor(rng() * lootPool.length)]);
    gainAffinity(state, 'Blood_Slaughter', 4);
    addMemoryTag(state, 'blood_in_the_halls');
    log(state, `${intruder.name} died (${cause}). The dungeon absorbs what remains: +8 mana, +5 DP.`, 'combat');
  }

  function repelIntruder(intruder: Intruder, reason: string, spared: boolean): void {
    intruder.alive = false;
    state.stats.intrudersRepelled += 1;
    if (spared) state.stats.spared += 1;
    state.infamy += 2;
    state.threat = clamp(state.threat + 3, 0, 100);
    if (rng() < 0.6) addMemoryTag(state, 'survivor_told_tales');
    log(state, `${intruder.name} ${reason}. Tales will spread above.`, 'event');
  }

  function activateStorylet(storylet: Storylet): void {
    currentStorylet = storylet;
    state.activeStoryletId = storylet.storylet_id;
    firedAt.set(storylet.storylet_id, state.turn);
    const present = state.intruders.find((i) => i.alive);
    state.activeCharacterId = present?.characterId ?? state.activeCharacterId;
  }

  /** Ambient scene-setting feed entry (no deltas applied). */
  function ambientFeed(storylet: Storylet): void {
    const intruder = state.intruders.find((i) => i.alive) ?? null;
    const character =
      characters.find((c) => c.id === (intruder?.characterId ?? state.activeCharacterId)) ?? null;
    const packet = buildContextPacket(state, storylet, character, intruder, '');
    // Rendered synchronously via mock for the ambient beat, even in live mode:
    // advanceTurn is sync and must not block on the network.
    const turn = mockNarrativeTurn(packet);
    state.narrativeFeed.push({
      turn: state.turn,
      storyletId: storylet.storylet_id,
      title: storylet.title,
      narration: turn.narration,
      dialogue: turn.npc_dialogue.map((d) => ({
        speakerName: d.speaker_name, text: d.text, emotionalState: d.emotional_state,
      })),
      matchedOutcome: 'AMBIENT',
    });
  }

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
      if (item.blueprint && !state.blueprints.includes(item.blueprint)) {
        state.blueprints.push(item.blueprint);
        blueprintNote = ` Blueprint unlocked: ${item.blueprint.replace(/_/g, ' ')}.`;
        addMemoryTag(state, `blueprint_${item.blueprint}`);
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
      log(state, `Absorbed ${item.name}: +${item.manaValue} mana, +${item.dpValue} DP.${blueprintNote}`, 'event');
      notify();
      return ok(`Absorbed ${item.name} (+${item.manaValue} mana, +${item.dpValue} DP).${blueprintNote}`);
    },

    build(optionId) {
      if (state.gameOver) return fail('The game is over.');
      const option = BUILD_OPTIONS.find((o) => o.id === optionId);
      if (!option) return fail(`Unknown build option: ${optionId}.`);
      if (state.lockedPaths.includes(option.affinity)) {
        return fail(`The path of ${AFFINITY_LABELS[option.affinity]} is locked; ${option.name} is refused.`);
      }
      if (option.requiresBlueprint && !state.blueprints.includes(option.requiresBlueprint)) {
        return fail(`${option.name} needs the ${option.requiresBlueprint.replace(/_/g, ' ')} blueprint. Absorb something that teaches it.`);
      }
      if (option.requiresAffinity && state.affinities[option.requiresAffinity] < AFFINITY_THRESHOLD) {
        return fail(`${option.name} needs ${AFFINITY_LABELS[option.requiresAffinity]} awakened (${AFFINITY_THRESHOLD}).`);
      }
      if (state.mana < option.manaCost || state.dp < option.dpCost) {
        return fail(`Not enough resources: ${option.name} costs ${option.manaCost} mana / ${option.dpCost} DP.`);
      }
      const cell = nextFreeCell(state.rooms);
      state.mana -= option.manaCost;
      state.dp -= option.dpCost;
      const sameKind = state.rooms.filter((r) => r.kind === option.kind).length;
      const room: Room = {
        id: nextId('room'),
        kind: option.kind,
        name: sameKind > 0 ? `${option.name} ${sameKind + 1}` : option.name,
        x: cell.x, z: cell.z, level: 1, tags: [...option.tags],
      };
      state.rooms.push(room);
      state.stats.built += 1;
      // Diminishing affinity for duplicate room kinds, so spamming one
      // room type cannot rush a dominance ending.
      gainAffinity(state, option.affinity, sameKind === 0 ? option.affinityGain : 1);
      log(state, `Built ${room.name} at (${cell.x}, ${cell.z}).`, 'build');
      notify();
      return ok(`Built ${room.name}.`);
    },

    spawnMonster(species) {
      if (state.gameOver) return fail('The game is over.');
      const option = MONSTER_OPTIONS.find((o) => o.species === species);
      if (!option) return fail(`Unknown monster species: ${species}.`);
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
      const den = state.rooms.find((r) => r.kind === 'spawner_den');
      const monster: Monster = {
        id: nextId('monster'),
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
        roomId: den?.id ?? 'room_core',
        alive: true,
      };
      state.monsters.push(monster);
      gainAffinity(state, option.affinity, option.affinityGain);
      if (option.affinity !== 'Dungeon_Ecology') gainAffinity(state, 'Dungeon_Ecology', 2);
      log(state, `${name} the ${option.name} is born in the ${den ? 'Spawner Den' : 'Core Chamber'}. It ${monster.quirk}.`, 'event');
      notify();
      return ok(`${name} the ${option.name} joins the dungeon.`);
    },

    advanceTurn() {
      if (state.gameOver) return fail(`The game is over: ${state.ending}.`);
      state.turn += 1;

      // Regeneration: rooms breathe mana; ecosystems breathe more.
      const ecoRooms = state.rooms.filter((r) =>
        ['fungal_cavern', 'alchemy_lab', 'mossy_ruins', 'spawner_den'].includes(r.kind),
      ).length;
      const manaRegen = 4 + state.rooms.length + ecoRooms * 2;
      const dpRegen = 2 + Math.floor(state.rooms.length / 3);
      state.mana += manaRegen;
      state.dp += dpRegen;
      for (const m of state.monsters) {
        if (m.alive) m.hp = Math.min(m.maxHp, m.hp + 2);
      }
      if (!state.intruders.some((i) => i.alive && i.roomId === 'room_core')) {
        state.coreHp = Math.min(state.coreMaxHp, state.coreHp + 1);
      }

      // Intruders arrive.
      const maxIntruders = 1 + Math.floor(state.threat / 40);
      const aliveIntruders = () => state.intruders.filter((i) => i.alive);
      if (aliveIntruders().length < maxIntruders && characters.length > 0) {
        const arrivalChance = Math.min(0.8, 0.55 + state.threat / 200);
        if (rng() < arrivalChance) {
          const presentIds = new Set(aliveIntruders().map((i) => i.characterId));
          const candidates = characters.filter((c) => !presentIds.has(c.id));
          const character = pickCharacter(candidates, state, rng);
          if (character) {
            const entrance = [...state.rooms].sort(
              (a, b) => Math.abs(b.x) + Math.abs(b.z) - (Math.abs(a.x) + Math.abs(a.z)),
            )[0];
            const hp = 24 + Math.floor(state.turn / 2);
            const intruder: Intruder = {
              id: nextId('intruder'),
              characterId: character.id,
              name: character.name,
              role: character.role,
              hp, maxHp: hp,
              roomId: entrance.id,
              fear: clamp(character.fear, 0, 100),
              greed: clamp(character.greed, 0, 100),
              suspicion: clamp(character.suspicion, 0, 100),
              trust: clamp(character.trust, 0, 100),
              loyalty: clamp(character.loyalty, 0, 100),
              alive: true,
              emotionalState: 'wary',
            };
            state.intruders.push(intruder);
            log(state, `${character.name} the ${character.role} enters through the ${entrance.name}.`, 'event');
          }
        }
      }

      // Intruders act: traps, monsters, movement, core damage, fleeing.
      const hasTrapRoom = state.rooms.some((r) => r.kind === 'trap_room');
      const hasLockedGate = state.rooms.some((r) => r.kind === 'locked_gate');
      for (const intruder of aliveIntruders()) {
        if (!intruder.alive) continue;

        if (hasTrapRoom && rng() < 0.5) {
          const dmg = 4 + Math.floor(rng() * 6);
          intruder.hp -= dmg;
          intruder.fear = clamp(intruder.fear + 10, 0, 100);
          log(state, `Traps bite ${intruder.name} for ${dmg}.`, 'combat');
          gainAffinity(state, 'Trap_Architecture', 1);
          if (intruder.hp <= 0) { killIntruder(intruder, 'traps'); continue; }
        }

        for (const monster of state.monsters.filter((m) => m.alive)) {
          if (!intruder.alive) break;
          if (rng() < 0.6) {
            const dmg = 3 + monster.stage * 3 + Math.floor(rng() * 4);
            intruder.hp -= dmg;
            intruder.fear = clamp(intruder.fear + 8, 0, 100);
            log(state, `${monster.name} hits ${intruder.name} for ${dmg}.`, 'combat');
            if (rng() < 0.25) monster.deeds += 1;
            if (intruder.hp <= 0) {
              monster.deeds += 1;
              killIntruder(intruder, `slain by ${monster.name}`);
              if (monster.deeds >= 3 && monster.stage === 1) {
                engine.promoteBoss(monster.id);
              }
              break;
            }
          }
          if (intruder.alive && rng() < 0.35) {
            const dmg = 2 + Math.floor(rng() * 5);
            monster.hp -= dmg;
            if (monster.hp <= 0) {
              monster.alive = false;
              monster.hp = 0;
              log(state, `${monster.name} has fallen to ${intruder.name}. The dungeon mourns, briefly.`, 'combat');
              addMemoryTag(state, 'monster_mourned');
            }
          }
        }
        if (!intruder.alive) continue;

        if ((intruder.hp <= intruder.maxHp * 0.3 || intruder.fear >= 85) && rng() < 0.7) {
          repelIntruder(intruder, 'flees screaming into the daylight', false);
          continue;
        }

        if (hasLockedGate && rng() < 0.3 && intruder.roomId !== 'room_core') {
          log(state, `${intruder.name} rattles a locked gate, delayed.`, 'event');
          continue;
        }
        const current = state.rooms.find((r) => r.id === intruder.roomId);
        if (current && current.id !== 'room_core') {
          const dist = (r: Room) => Math.abs(r.x) + Math.abs(r.z);
          const adjacent = state.rooms.filter(
            (r) => Math.abs(r.x - current.x) + Math.abs(r.z - current.z) === 1,
          );
          const closer = adjacent.filter((r) => dist(r) < dist(current));
          const pool = closer.length > 0 ? closer : adjacent;
          if (pool.length > 0) {
            intruder.roomId = pool[Math.floor(rng() * pool.length)].id;
          }
        }

        if (intruder.roomId === 'room_core') {
          const dmg = 3 + Math.floor(rng() * 5);
          state.coreHp -= dmg;
          state.threat = clamp(state.threat + 2, 0, 100);
          intruder.fear = clamp(intruder.fear + 5, 0, 100);
          log(state, `${intruder.name} strikes the core for ${dmg}! Core HP ${Math.max(0, state.coreHp)}.`, 'combat');
        }
      }

      // Storylet beat for the new turn.
      const storylet = pickStorylet(storylets, state, firedAt, rng);
      if (storylet) {
        activateStorylet(storylet);
        ambientFeed(storylet);
      } else {
        currentStorylet = null;
        state.activeStoryletId = null;
      }

      checkEndings(state);
      notify();
      return ok(
        state.gameOver
          ? `Turn ${state.turn}. Ending: ${state.ending}.`
          : `Turn ${state.turn}. +${manaRegen} mana, +${dpRegen} DP.`,
      );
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
      }

      state.narrativeFeed.push({
        turn: state.turn,
        storyletId: storylet.storylet_id,
        title: storylet.title,
        narration: turn.narration,
        dialogue: turn.npc_dialogue.map((d) => ({
          speakerName: d.speaker_name, text: d.text, emotionalState: d.emotional_state,
        })),
        playerInput: text,
        matchedOutcome: outcome,
      });
      if (turn.proposed_state_deltas.events_summary_line) {
        log(state, turn.proposed_state_deltas.events_summary_line, 'narrative');
      }
      currentStorylet = null;
      state.activeStoryletId = null;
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
          target.hp -= 12;
          target.emotionalState = 'terrified';
          if (target.hp <= 0) killIntruder(target, "the core's will");
        } else if (upper.includes('SPARE') || upper.includes('RELEASE')) {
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

    combine(elementIds) {
      if (state.gameOver) return fail('The game is over.');
      const validation = validateCombination(elementIds);
      if (!validation.ok) return fail(validation.reason ?? 'Invalid combination.');
      const result: CombinationResult = resolveCombination(elementIds, rng);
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
        if (blueprint && !state.blueprints.includes(blueprint)) {
          state.blueprints.push(blueprint);
          log(state, `The combination teaches a blueprint: ${blueprint.replace(/_/g, ' ')}.`, 'system');
        }
      }
      addMemoryTag(state, `combo_${result.name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 32)}`);
      log(state, `Combination created: ${result.name} (stability ${result.stability}%). ${result.effect}`, 'event');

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
      if (monster.stage === 2) return fail(`${monster.name} is already a boss.`);
      if (monster.deeds < 2 && monster.loyalty < 75) {
        return fail(`${monster.name} needs 2 deeds (has ${monster.deeds}) or 75 loyalty (has ${monster.loyalty}) to evolve.`);
      }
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
      notify();
      return ok(`${monster.name} is now a boss.`);
    },

    setAiMode(mode) {
      state.aiMode = mode;
      notify();
    },

    reset(seed) {
      const mode = state.aiMode;
      state = initialState();
      state.aiMode = mode;
      rng = createRng(seed ?? 1337);
      firedAt = new Map();
      currentStorylet = null;
      idCounter = 0;
      notify();
    },
  };

  return engine;
}

/** Ring placement: nearest free cell adjacent to an existing room. */
function nextFreeCell(rooms: Room[]): { x: number; z: number } {
  const occupied = new Set(rooms.map((r) => `${r.x},${r.z}`));
  for (let ring = 1; ring < 40; ring++) {
    const candidates: { x: number; z: number }[] = [];
    for (let x = -ring; x <= ring; x++) {
      for (let z = -ring; z <= ring; z++) {
        if (Math.max(Math.abs(x), Math.abs(z)) !== ring) continue;
        if (occupied.has(`${x},${z}`)) continue;
        const adjacent = rooms.some((r) => Math.abs(r.x - x) + Math.abs(r.z - z) === 1);
        if (adjacent) candidates.push({ x, z });
      }
    }
    if (candidates.length > 0) {
      // Prefer southward growth (negative z), then deterministic order,
      // so layouts are stable run to run.
      candidates.sort((a, b) => a.z - b.z || a.x - b.x);
      return candidates[0];
    }
  }
  return { x: rooms.length, z: 0 };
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
