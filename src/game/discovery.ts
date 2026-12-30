/**
 * Element discovery: combinations may only use elements the dungeon has
 * actually encountered in play.
 *
 * `state.discoveredElements` starts empty — there is no bare-earth
 * element, and a brand-new core knows no recipes. Every one of the 16
 * combine elements is reachable through concrete in-play sources wired
 * in the trigger tables below (absorbing items, delving outcomes,
 * building room kinds, spawning/meeting monsters, meeting intruders,
 * kills, storylet/memory tags, resonance bands, resonance verbs).
 * {@link ELEMENT_DISCOVERY_SOURCES} is derived by inverting those same
 * tables, so the documented registry can never drift from what the
 * engine actually triggers.
 *
 * Bootstrap: the first completed excavation always teaches a combinable
 * pair (see DELVING_DISCOVERIES — e.g. a fungal grotto teaches
 * explosive_spore + memory_moss, which share the organic tag), and
 * building the room itself may teach more (a corridor's cut stone
 * reveals iron). So within the first dig or two the player can combine.
 */
import { BUILD_OPTIONS, COMBINE_ELEMENTS, ITEM_CATALOG, MONSTER_OPTIONS } from './catalog';
import { DISCOVERY_LABELS } from './delving';
import { RESONANCE_BY_ID, refreshResonanceDerived } from './resonance';
import type { DiscoveryKind, GameState, MonsterSpecies, RoomKind } from './types';

/* ------------------------------------------------------------------ */
/* Trigger tables: the single source of truth for discovery sources    */
/* ------------------------------------------------------------------ */

/** Absorbing an inventory item teaches these elements. */
export const ABSORB_DISCOVERIES: Record<string, string[]> = {
  sticks: ['torch_flame'], // kindling: the first flame
  scrap_iron: ['iron'],
  mushrooms: ['memory_moss'],
  gold_coins: ['gold_coin_pile'],
  torch: ['torch_flame'],
  rat_carcass: ['bone'],
  bone: ['bone'],
  loot_sack: ['greed_trigger'],
  spore_cluster: ['explosive_spore', 'memory_moss'],
  slime_residue: ['slime_core'],
  mirror_shard: ['mirror'],
  ancient_tome: ['gravity_rune'],
  potion_vial: ['water'],
  gem: ['mirror'],
  corpse: ['bone', 'undead_ichor'],
  relic: ['holy_water'],
  holy_symbol: ['holy_water'],
  cursed_idol: ['undead_ichor'],
  gilded_chest: ['gold_coin_pile', 'greed_trigger'],
  vault_key: ['iron'],
  mana_crystal: ['gravity_rune', 'portal_shard'],
};

/**
 * A completed excavation's delving outcome teaches these elements.
 * Together with the room built and the loot it yields (absorbed), each
 * outcome guarantees a combinable pair — see the bootstrap test.
 */
export const DELVING_DISCOVERIES: Record<DiscoveryKind, string[]> = {
  // Plain rock: iron flecks in the cut stone, seep-water in the cracks.
  // (Absorbing the sticks it also yields teaches torch_flame, which
  // shares the elemental tag with water.)
  empty: ['iron', 'water'],
  // A lodestone vein: iron, and stone that pulls the wrong way.
  minerals: ['iron', 'gravity_rune'],
  ancient_ruins: ['mirror', 'gravity_rune'],
  // The rival's servants are a skeleton and a wraith; meeting them
  // teaches what they are made of.
  rival_dungeon: ['bone', 'undead_ichor'],
  fungal_grotto: ['explosive_spore', 'memory_moss'],
  treasure_cache: ['gold_coin_pile', 'greed_trigger'],
  // A scalding vent: steam, water, and open flame.
  hazard: ['water', 'torch_flame'],
  buried_relic: ['holy_water', 'portal_shard'],
};

/** Shaping (building or repurposing into) a room kind teaches these. */
export const ROOM_DISCOVERIES: Partial<Record<RoomKind, string[]>> = {
  corridor: ['iron'],
  mossy_ruins: ['memory_moss'],
  torchlit_hall: ['torch_flame'],
  library: ['mirror', 'gravity_rune'],
  prison: ['bone'],
  trap_room: ['iron'],
  locked_gate: ['iron'],
  spawner_den: ['slime_core'],
  fungal_cavern: ['explosive_spore', 'memory_moss'],
  treasure_vault: ['gold_coin_pile', 'greed_trigger'],
  alchemy_lab: ['water'],
  runic_chamber: ['gravity_rune', 'portal_shard'],
};

/** Spawning, meeting (rival servants), or losing a monster teaches these. */
export const MONSTER_DISCOVERIES: Record<MonsterSpecies, string[]> = {
  slime: ['slime_core'],
  skeleton: ['bone'],
  spider: ['shadow_silk'],
  goblin: ['pun_essence'],
  mimic: ['gold_coin_pile', 'greed_trigger'],
  spore_priest: ['explosive_spore', 'memory_moss'],
  gargoyle: ['iron'],
  wraith: ['undead_ichor'],
};

/** An arriving intruder whose role matches teaches these elements. */
export const INTRUDER_ROLE_DISCOVERIES: Array<{
  match: string;
  elements: string[];
  label: string;
}> = [
  { match: 'paladin', elements: ['holy_water'], label: 'Meet a paladin intruder' },
  { match: 'inquisitor', elements: ['holy_water'], label: 'Meet an inquisitor intruder' },
  { match: 'bard', elements: ['pun_essence'], label: 'Meet a bard intruder' },
  { match: 'treasure', elements: ['greed_trigger'], label: 'Meet a treasure-hunting intruder' },
  { match: 'thief', elements: ['shadow_silk'], label: 'Meet a thief intruder' },
  { match: 'mage', elements: ['portal_shard'], label: 'Meet a mage intruder' },
  { match: 'mycologist', elements: ['explosive_spore'], label: 'Meet a mycologist intruder' },
  { match: 'spore', elements: ['explosive_spore'], label: 'Meet a spore-scholar intruder' },
  { match: 'knight', elements: ['iron'], label: 'Meet a knight intruder' },
  { match: 'goblin', elements: ['pun_essence'], label: 'Meet a goblin intruder' },
  { match: 'rival', elements: ['undead_ichor'], label: 'Meet an emissary of the rival dungeon' },
  { match: 'scout', elements: ['torch_flame'], label: 'Meet a scout intruder (and their torch)' },
];

/** Killing an intruder teaches what remains. */
export const KILL_INTRUDER_DISCOVERIES: string[] = ['bone'];

/**
 * A memory/storylet tag containing `match` teaches these elements.
 * Engine bookkeeping tags (discovered_*, resonance_*, absorbed_*,
 * blueprint_*, awakened_*, dominance_*) are excluded from the scan.
 */
export const MEMORY_TAG_DISCOVERIES: Array<{
  match: string;
  elements: string[];
  label: string;
}> = [
  { match: 'pun', elements: ['pun_essence'], label: 'Earn a pun/joke/comedy memory tag' },
  { match: 'joke', elements: ['pun_essence'], label: 'Earn a pun/joke/comedy memory tag' },
  { match: 'laugh', elements: ['pun_essence'], label: 'Earn a pun/joke/comedy memory tag' },
  { match: 'comedy', elements: ['pun_essence'], label: 'Earn a pun/joke/comedy memory tag' },
  { match: 'bard', elements: ['pun_essence'], label: 'Earn a bard-song memory tag' },
  { match: 'holy', elements: ['holy_water'], label: 'Earn a holy memory tag' },
  { match: 'portal', elements: ['portal_shard'], label: 'Earn a portal memory tag' },
  { match: 'shadow', elements: ['shadow_silk'], label: 'Earn a shadow memory tag' },
  { match: 'mirror', elements: ['mirror'], label: 'Earn a mirror memory tag' },
  { match: 'gravity', elements: ['gravity_rune'], label: 'Earn a gravity memory tag' },
];

const EXCLUDED_TAG_PREFIXES = [
  'discovered_',
  'resonance_',
  'absorbed_',
  'blueprint_',
  'awakened_',
  'dominance_',
];

/** Element ids taught by the state's current memory tags. */
export function discoveriesForMemoryTags(memoryTags: readonly string[]): string[] {
  const found: string[] = [];
  for (const tag of memoryTags) {
    if (EXCLUDED_TAG_PREFIXES.some((prefix) => tag.startsWith(prefix))) continue;
    for (const entry of MEMORY_TAG_DISCOVERIES) {
      if (tag.includes(entry.match)) {
        for (const id of entry.elements) {
          if (!found.includes(id)) found.push(id);
        }
      }
    }
  }
  return found;
}

/** A storylet of this category firing teaches these elements. */
export const STORYLET_CATEGORY_DISCOVERIES: Record<string, string[]> = {
  chaotic_combinations: ['pun_essence'],
};

/** Reaching Attuned (30) or beyond in a resonance vector teaches these. */
export const RESONANCE_DISCOVERIES: Record<string, string[]> = {
  loose_rocks: ['iron'],
  mushrooms: ['explosive_spore'],
  fungal_room: ['memory_moss'],
  torch_flame: ['torch_flame'],
  dripping_water: ['water'],
  bones: ['bone'],
  gold_coins: ['gold_coin_pile'],
  treasure_vault: ['greed_trigger'],
  books: ['mirror'],
  library: ['gravity_rune'],
  dark_corner: ['shadow_silk'],
  spinning_in_circles: ['pun_essence'],
  jumping_repeatedly: ['gravity_rune'],
  slaughtering_intruders: ['undead_ichor'],
  prison: ['bone'],
};

/** Using a resonance verb teaches these elements. */
export const VERB_DISCOVERIES: Record<string, string[]> = {
  mycelial_sight: ['memory_moss'],
  gatekeeper: ['iron'],
  vertical_awareness: ['gravity_rune'],
  kinetic_shockwave: ['gravity_rune'],
  rock_kinship: ['iron'],
};

/* ------------------------------------------------------------------ */
/* Registry: element id -> every concrete source that can teach it     */
/* ------------------------------------------------------------------ */

export type ElementDiscoverySourceKind =
  | 'absorb'
  | 'delving'
  | 'room'
  | 'monster'
  | 'intruder'
  | 'kill'
  | 'memory_tag'
  | 'storylet'
  | 'resonance'
  | 'verb';

export interface ElementDiscoverySource {
  kind: ElementDiscoverySourceKind;
  /** Item id / discovery kind / room kind / species / role match / etc. */
  id: string;
  /** Human-readable source, for docs and scene display. */
  label: string;
}

function buildRegistry(): Record<string, ElementDiscoverySource[]> {
  const registry: Record<string, ElementDiscoverySource[]> = {};
  for (const element of COMBINE_ELEMENTS) registry[element.id] = [];
  const add = (elementIds: string[], source: ElementDiscoverySource) => {
    for (const id of elementIds) {
      const list = registry[id];
      if (list && !list.some((s) => s.kind === source.kind && s.id === source.id)) {
        list.push(source);
      }
    }
  };

  for (const [itemId, elements] of Object.entries(ABSORB_DISCOVERIES)) {
    const name = ITEM_CATALOG.find((i) => i.id === itemId)?.name ?? itemId;
    add(elements, { kind: 'absorb', id: itemId, label: `Absorb ${name}` });
  }
  for (const [kind, elements] of Object.entries(DELVING_DISCOVERIES)) {
    add(elements, {
      kind: 'delving',
      id: kind,
      label: `Delve into ${DISCOVERY_LABELS[kind as DiscoveryKind]}`,
    });
  }
  for (const [kind, elements] of Object.entries(ROOM_DISCOVERIES)) {
    const name = BUILD_OPTIONS.find((o) => o.kind === kind)?.name ?? kind;
    add(elements ?? [], { kind: 'room', id: kind, label: `Build a ${name}` });
  }
  for (const [species, elements] of Object.entries(MONSTER_DISCOVERIES)) {
    const name = MONSTER_OPTIONS.find((o) => o.species === species)?.name ?? species;
    add(elements, {
      kind: 'monster',
      id: species,
      label: `Spawn or meet a ${name}`,
    });
  }
  for (const entry of INTRUDER_ROLE_DISCOVERIES) {
    add(entry.elements, { kind: 'intruder', id: entry.match, label: entry.label });
  }
  add(KILL_INTRUDER_DISCOVERIES, {
    kind: 'kill',
    id: 'intruder',
    label: 'Kill an intruder',
  });
  for (const entry of MEMORY_TAG_DISCOVERIES) {
    add(entry.elements, { kind: 'memory_tag', id: entry.match, label: entry.label });
  }
  for (const [category, elements] of Object.entries(STORYLET_CATEGORY_DISCOVERIES)) {
    add(elements, {
      kind: 'storylet',
      id: category,
      label: `Hear a ${category.replace(/_/g, ' ')} storylet beat`,
    });
  }
  for (const [vectorId, elements] of Object.entries(RESONANCE_DISCOVERIES)) {
    const label = RESONANCE_BY_ID[vectorId]?.label ?? vectorId;
    add(elements, {
      kind: 'resonance',
      id: vectorId,
      label: `Reach Attuned resonance: ${label}`,
    });
  }
  for (const [verbId, elements] of Object.entries(VERB_DISCOVERIES)) {
    add(elements, {
      kind: 'verb',
      id: verbId,
      label: `Use the ${verbId.replace(/_/g, ' ')} resonance verb`,
    });
  }
  return registry;
}

/**
 * Every combine element and the concrete in-play sources that discover
 * it. Derived from the trigger tables above; every element has at
 * least one source.
 */
export const ELEMENT_DISCOVERY_SOURCES: Record<string, ElementDiscoverySource[]> = buildRegistry();

/* ------------------------------------------------------------------ */
/* Discovering                                                         */
/* ------------------------------------------------------------------ */

/**
 * Discover one element: adds it once (in discovery order), whispers an
 * event + log line, tags memory `discovered_<id>`, and re-derives the
 * resonance suggested combo (which may surface now that its elements
 * are known). Returns true when newly discovered.
 */
export function discoverElement(state: GameState, elementId: string, source: string): boolean {
  const element = COMBINE_ELEMENTS.find((e) => e.id === elementId);
  if (!element) return false;
  if (!Array.isArray(state.discoveredElements)) state.discoveredElements = [];
  if (state.discoveredElements.includes(elementId)) return false;

  const comboBefore = state.resonance?.suggestedCombo ?? null;
  state.discoveredElements.push(elementId);
  state.stats.elementsDiscovered = (state.stats.elementsDiscovered ?? 0) + 1;
  const tag = `discovered_${elementId}`;
  if (!state.memoryTags.includes(tag)) state.memoryTags.push(tag);

  const message = `Discovered: ${element.name} — now combinable (${source}).`;
  state.eventLog.push({ turn: state.turn, time: state.time, text: message, kind: 'system' });
  if (state.eventLog.length > 300) {
    state.eventLog.splice(0, state.eventLog.length - 300);
  }
  state.recentEvents.push({ time: state.time, type: 'element_discovered', message });
  if (state.recentEvents.length > 50) {
    state.recentEvents.splice(0, state.recentEvents.length - 50);
  }

  if (state.resonance) {
    refreshResonanceDerived(state.resonance, state.discoveredElements);
    if (!comboBefore && state.resonance.suggestedCombo) {
      const comboMessage =
        'The dungeon dreams of Bouncing Spore-Boulders: try combining an explosive spore, iron, and a slime core.';
      state.eventLog.push({
        turn: state.turn,
        time: state.time,
        text: comboMessage,
        kind: 'system',
      });
      state.recentEvents.push({
        time: state.time,
        type: 'resonance_combo',
        message: comboMessage,
      });
      if (state.recentEvents.length > 50) {
        state.recentEvents.splice(0, state.recentEvents.length - 50);
      }
    }
  }
  return true;
}

/** Discover several elements from one source; returns the newly found ids. */
export function discoverElements(
  state: GameState,
  elementIds: readonly string[] | undefined,
  source: string,
): string[] {
  const found: string[] = [];
  for (const id of elementIds ?? []) {
    if (discoverElement(state, id, source)) found.push(id);
  }
  return found;
}
