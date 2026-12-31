/**
 * Mana emission: how loudly the dungeon glows to the surface world, and
 * therefore how likely an adventurer party is to come looking.
 *
 * There is no arrival countdown. Every sim substep rolls a seeded
 * Bernoulli trial with p = 1 - exp(-lambda * dt), where lambda is a pure
 * function of state (see {@link arrivalLambda}). A bare core in empty
 * stone emits almost nothing, so the expected wait for a first party is
 * many minutes; digging rooms, raising monsters, hoarding mana/wealth,
 * placing combinations, mutating through resonance, and levelling the
 * core all make the dungeon brighter and arrivals more frequent.
 * Spending stored mana dims the glow again — hoarding is bait.
 *
 * The 67-mana gate sits in front of all of this: until the player has
 * spent 67 mana cumulatively (state.manaSpentTotal), the surface has
 * not found the dungeon and lambda is exactly 0, however bright the
 * glow. Crossing 67 fires 'dungeon_discovered' once; only then do
 * emission-driven parties (3-5 adventurers) begin.
 *
 * Tuning snapshot (instantaneous lambda; expected wait = 1/lambda).
 * Parties are bigger now (3-5, was 1-3), so lambda is retuned rarer:
 * - Bare start, undiscovered: lambda 0. After discovery at bare
 *   emission ~5.6: lambda ~0.00029/s, expected wait ~57 minutes.
 * - Mid dungeon (~8 extra ready rooms incl. vault/fungal/runic, 4
 *   monsters, 80 stored mana, some wealth, 2 combinations, threat 30,
 *   infamy 20): emission ~74, lambda ~0.0096/s, expected wait ~104s
 *   for a party of 3-5.
 * - Glowing dungeon (~16 rooms, 10 monsters, 250 stored mana, rich
 *   inventory, 6 combinations, 2 mutations, core level 2, threat 70,
 *   infamy 80): emission ~180, lambda ~0.021/s, expected wait ~47s,
 *   further bounded by the 45s refractory period and party cap.
 */
import { emissionBiasFactor, prestigeTier } from './prestige';
import { bandAtLeast } from './resonance';
import { DISCOVERY_MANA_GATE } from './story';
import type { GameState, RoomKind } from './types';

export const EMISSION_CONFIG = {
  /** Emission per point of stored (unspent) mana. */
  storedManaWeight: 0.08,
  /** Emission per point of mana regenerated per second. */
  regenWeight: 6,
  /** Emission per ready room, by kind. Excavating rooms emit nothing yet. */
  roomWeights: {
    entrance: 0.5,
    core_chamber: 1.5,
    chamber: 1.5,
    tutorial: 0,
    starter_tunnel: 0.5,
    corridor: 1,
    mossy_ruins: 2,
    library: 3,
    prison: 2,
    fungal_cavern: 4,
    torchlit_hall: 2.5,
    treasure_vault: 6,
    trap_room: 2,
    spawner_den: 3,
    locked_gate: 1.5,
    alchemy_lab: 4.5,
    runic_chamber: 6,
    stairwell: 2,
  } satisfies Record<RoomKind, number>,
  /** Extra emission for a ready room carrying a delving-discovery tag. */
  discoveryTagWeights: {
    mineral: 3,
    ruins: 3,
    treasure: 4,
    fungal: 3,
    relic: 4,
    hazard: 2,
    contested: 2,
  } as Record<string, number>,
  /** Emission per placed trap. */
  trapWeight: 0.5,
  /** Emission per living dungeon monster, plus power/stage terms below. */
  monsterBaseWeight: 1.5,
  /** Emission per point of monster max HP (its power). */
  monsterPowerWeight: 1 / 20,
  /** Extra emission for a boss (stage 2) monster. */
  monsterBossWeight: 2,
  /** Rival monsters glow at this fraction of a dungeon monster. */
  rivalMonsterFactor: 0.5,
  /** Emission per point of inventory value (manaValue + dpValue, per item). */
  inventoryWealthWeight: 0.06,
  /** Emission per placed combination. */
  combinationWeight: 3,
  /** Emission per permanent resonance mutation (Obsessed vector). */
  mutationWeight: 4,
  /** Emission per core level above 1. */
  coreLevelWeight: 10,

  /** Lambda floor: even a bare hole occasionally draws a stray wanderer. */
  lambdaFloorPerSecond: 0.0002,
  /** Saturating lambda ceiling before threat/infamy/resonance scaling. */
  lambdaMaxPerSecond: 0.014,
  /** Emission at which the saturating term reaches half its ceiling. */
  lambdaHalfEmission: 70,
  /** Hard cap on lambda after all scaling. */
  lambdaCapPerSecond: 0.028,
  /** Lambda multiplier per point of threat / infamy (additive). */
  threatLambdaPerPoint: 1 / 150,
  infamyLambdaPerPoint: 1 / 300,
  /** Gatekeeper tolled: arrivals are discouraged but tolls are collected. */
  tolledLambdaFactor: 0.55,
  /** Attuned entrance resonance: early warning quietly delays parties. */
  entranceAttunedLambdaFactor: 0.87,
  /** Jumping resonance thumps through the hill and draws the curious. */
  jumpingAttunedLambdaFactor: 1.08,
  jumpingObsessedLambdaFactor: 1.2,
  /** Minimum sim seconds between arriving parties (anti-flood). */
  refractorySeconds: 45,
  /** Emission thresholds for whispered band-crossing events. */
  bandThresholds: [8, 18, 35, 65, 110] as readonly number[],
  /** A band is only lost below threshold * this factor (hysteresis). */
  bandHysteresisFactor: 0.85,
  /** Minimum sim seconds between emission whispers. */
  whisperCooldownSeconds: 45,
} as const;

/** Room kinds (or fungal-tagged rooms) that feed the eco regen bonus. */
const ECO_ROOM_KINDS: readonly RoomKind[] = [
  'fungal_cavern',
  'alchemy_lab',
  'mossy_ruins',
  'spawner_den',
];

function fungalResonanceValue(state: GameState): number {
  const vectors = state.resonance.vectors;
  return Math.max(vectors.fungal_room?.value ?? 0, vectors.mushrooms?.value ?? 0);
}

/** Footprint area factor: single-cell rooms 1, each extra cell +0.25. */
export function roomAreaFactor(room: GameState['rooms'][number]): number {
  return 0.75 + 0.25 * Math.max(1, room.cells?.length ?? 1);
}

/**
 * Mana regenerated per sim second. This is the single source of truth:
 * the engine's substep adds exactly this rate, and emission counts it.
 */
export function manaRegenRate(state: GameState): number {
  // The tutorial alcove is inert: it feeds no regen and emits nothing.
  // Bigger footprints feed proportionally more (roomAreaFactor).
  const ready = state.rooms.filter((r) => r.status === 'ready' && r.kind !== 'tutorial');
  const ecoRooms = ready.filter(
    (r) => ECO_ROOM_KINDS.includes(r.kind) || r.tags.includes('fungal'),
  ).length;
  // Attuned fungal resonance: eco rooms fruit harder.
  const fungalBonus = bandAtLeast(fungalResonanceValue(state), 'attuned') ? ecoRooms : 0;
  const area = ready.reduce((sum, r) => sum + roomAreaFactor(r), 0);
  return (4 + area + ecoRooms * 2 + fungalBonus) / 40 + 0.03 * prestigeTier(state, 'core_sanctum');
}

/** Dungeon points regenerated per sim second. */
export function dpRegenRate(state: GameState): number {
  const area = state.rooms
    .filter((r) => r.status === 'ready' && r.kind !== 'tutorial')
    .reduce((sum, r) => sum + roomAreaFactor(r), 0);
  return (2 + Math.floor(area / 3)) / 34;
}

/**
 * Total mana emission of the dungeon in its current state. Pure: reads
 * state, mutates nothing. Monotonic in stored mana, regen, ready rooms,
 * monsters, inventory wealth, combinations, mutations, and core level.
 */
export function computeManaEmission(state: GameState): number {
  const cfg = EMISSION_CONFIG;
  let emission = 0;
  emission += Math.max(0, state.mana) * cfg.storedManaWeight;
  emission += manaRegenRate(state) * cfg.regenWeight;
  for (const room of state.rooms) {
    if (room.status !== 'ready' || room.kind === 'tutorial') continue;
    emission += (cfg.roomWeights[room.kind] ?? 1) * roomAreaFactor(room);
    for (const tag of room.tags) {
      emission += cfg.discoveryTagWeights[tag] ?? 0;
    }
    emission += room.traps * cfg.trapWeight;
  }
  for (const monster of state.monsters) {
    if (!monster.alive) continue;
    const power =
      cfg.monsterBaseWeight +
      monster.maxHp * cfg.monsterPowerWeight +
      (monster.stage >= 2 ? cfg.monsterBossWeight : 0);
    emission += power * (monster.faction === 'rival' ? cfg.rivalMonsterFactor : 1);
  }
  for (const item of state.inventory) {
    emission += (item.manaValue + item.dpValue) * item.count * cfg.inventoryWealthWeight;
  }
  emission += state.combinations.length * cfg.combinationWeight;
  emission += state.resonance.mutations.length * cfg.mutationWeight;
  emission += Math.max(0, state.coreLevel - 1) * cfg.coreLevelWeight;
  // Emission Lens prestige: player-chosen amplify/dampen.
  return emission * emissionBiasFactor(state);
}

/**
 * Arrival rate lambda (parties per sim second) for the current state.
 * Pure. Zero while the gatekeeper has the entrance locked; reduced while
 * tolled; scaled up by threat/infamy and jumping resonance, down by
 * attuned entrance resonance. The engine rolls p = 1 - exp(-lambda*dt)
 * per substep, subject to the refractory period and party cap.
 */
export function arrivalLambda(state: GameState, emissionOverride?: number): number {
  const cfg = EMISSION_CONFIG;
  // The 67-mana gate: undiscovered dungeons draw nobody, at any emission.
  if (!state.dungeonDiscovered || (state.manaSpentTotal ?? 0) < DISCOVERY_MANA_GATE) {
    return 0;
  }
  const gate = state.resonance?.gatekeeper;
  if (gate && gate.mode === 'locked' && state.time < gate.until) return 0;

  const emission = emissionOverride ?? computeManaEmission(state);
  const saturating =
    (cfg.lambdaMaxPerSecond * (emission * emission)) /
    (emission * emission + cfg.lambdaHalfEmission * cfg.lambdaHalfEmission);
  let lambda = cfg.lambdaFloorPerSecond + saturating;

  lambda *=
    1 +
    Math.max(0, state.threat) * cfg.threatLambdaPerPoint +
    Math.max(0, state.infamy) * cfg.infamyLambdaPerPoint;

  if (gate && gate.mode === 'tolled' && state.time < gate.until) {
    lambda *= cfg.tolledLambdaFactor;
  }
  const vectors = state.resonance.vectors;
  if (bandAtLeast(vectors.threshold_entrance?.value ?? 0, 'attuned')) {
    lambda *= cfg.entranceAttunedLambdaFactor;
  }
  const jumping = vectors.jumping_repeatedly?.value ?? 0;
  if (bandAtLeast(jumping, 'obsessed')) lambda *= cfg.jumpingObsessedLambdaFactor;
  else if (bandAtLeast(jumping, 'attuned')) lambda *= cfg.jumpingAttunedLambdaFactor;

  return Math.min(lambda, cfg.lambdaCapPerSecond);
}

/** Emission band index 0..bandThresholds.length for a raw emission value. */
export function emissionBand(emission: number): number {
  let band = 0;
  for (const threshold of EMISSION_CONFIG.bandThresholds) {
    if (emission >= threshold) band += 1;
  }
  return band;
}

const BAND_UP_WHISPERS: readonly string[] = [
  'A faint mana-glow seeps up the path. The hill above can almost feel it.',
  'The dungeon glimmers through the stone. Something up there may notice.',
  'Mana-light leaks from the entrance now, steady and inviting.',
  'The dungeon glows like a buried lantern. Adventurers will come for this.',
  'A beacon of mana burns below the hill. They are surely coming now.',
];

const BAND_DOWN_WHISPERS: readonly string[] = [
  'The mana-glow fades to almost nothing. Above, the hill forgets you.',
  'The glimmer dims. Fewer eyes will turn toward the entrance.',
  'The glow through the stone softens; the dungeon seems poorer, quieter.',
  'The buried lantern gutters lower. The surface stirs less often.',
  'The beacon sinks to a mere glow. Perhaps they will stay away a while.',
];

/** Diegetic whisper for crossing into `band` (up) or falling to it (down). */
export function emissionBandWhisper(band: number, rising: boolean): string {
  const lines = rising ? BAND_UP_WHISPERS : BAND_DOWN_WHISPERS;
  const index = rising ? band - 1 : band;
  return lines[Math.max(0, Math.min(lines.length - 1, index))];
}
