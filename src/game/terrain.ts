/**
 * Terrain simulation (pure logic, no engine state).
 *
 * A sparse overlay of elemental terrain on room cells: fire, water,
 * ice, lava, oil, spores, steam and rubble, keyed by (floor, x, z).
 * State is JSON-safe ({ cells: [...] } only — persistent cells use
 * ttl -1, never Infinity) and tickTerrain is deterministic given the
 * caller's seeded rng (see mulberry32 in src/util.ts). Nothing here
 * uses Math.random.
 *
 * tickTerrain and the seeding helpers mutate the TerrainState they
 * are handed (the engine owns one live state) and report what
 * happened as TerrainEvents; getCell returns a copy so callers
 * cannot reach into the state by accident.
 */

import { clamp } from '../util';

export type TerrainKind =
  'none' | 'fire' | 'water' | 'ice' | 'lava' | 'oil' | 'spores' | 'steam' | 'rubble';

export interface TerrainCell {
  /** Owning room id, or '' when seeded outside a known room. */
  roomId: string;
  x: number;
  z: number;
  floor: number;
  kind: TerrainKind;
  /** 0..3. Stored cells always have intensity >= 1. */
  intensity: number;
  /** Seconds left before the cell changes/expires; -1 = persistent. */
  ttl: number;
}

export interface TerrainState {
  cells: TerrainCell[];
}

export interface TerrainCoord {
  floor: number;
  x: number;
  z: number;
}

export type TerrainEventType =
  'spread' | 'burnout' | 'steam' | 'melt' | 'freeze' | 'ignite' | 'damage';

export interface TerrainEvent {
  type: TerrainEventType;
  floor: number;
  x: number;
  z: number;
  /** The kind the event is about (the new kind, for changes). */
  kind: TerrainKind;
  /** Damage per second, on 'damage' events only. */
  amount?: number;
}

export interface TerrainTickContext {
  /** Room kind at a cell, or null outside any room (walls/void). */
  roomKindAt: (floor: number, x: number, z: number) => string | null;
  /** Adjacent cells terrain may flow/spread into. */
  neighbors: (floor: number, x: number, z: number) => TerrainCoord[];
  /** Seeded rng returning [0, 1). */
  rng: () => number;
}

/** Default lifetimes in seconds; -1 persists until something changes it. */
const DEFAULT_TTL: Record<TerrainKind, number> = {
  none: 0,
  fire: 8,
  water: 60,
  ice: 45,
  lava: -1,
  oil: -1,
  spores: 40,
  steam: 4,
  rubble: -1,
};

export function emptyTerrain(): TerrainState {
  return { cells: [] };
}

function keyOf(floor: number, x: number, z: number): string {
  return `${floor},${x},${z}`;
}

function clampIntensity(intensity: number): number {
  return clamp(Math.round(intensity) || 1, 1, 3);
}

function sortCells(cells: TerrainCell[]): TerrainCell[] {
  return cells.sort((a, b) => a.floor - b.floor || a.x - b.x || a.z - b.z);
}

/** Copy of the cell at (floor, x, z), or undefined when it is 'none'. */
export function getCell(
  state: TerrainState,
  floor: number,
  x: number,
  z: number,
): TerrainCell | undefined {
  const cell = state.cells.find((c) => c.floor === floor && c.x === x && c.z === z);
  return cell ? { ...cell } : undefined;
}

export function getKind(state: TerrainState, floor: number, x: number, z: number): TerrainKind {
  return getCell(state, floor, x, z)?.kind ?? 'none';
}

/**
 * Raw write: place/replace a cell exactly as given (intensity clamped
 * to 1..3, ttl defaulted by kind). kind 'none' removes the cell.
 * No elemental interactions — seeding helpers layer those on top.
 * Returns the stored cell copy, or null when removed.
 */
export function setCell(
  state: TerrainState,
  cell: Partial<TerrainCell> & TerrainCoord & { kind: TerrainKind },
): TerrainCell | null {
  const rest = state.cells.filter(
    (c) => !(c.floor === cell.floor && c.x === cell.x && c.z === cell.z),
  );
  if (cell.kind === 'none') {
    state.cells = sortCells(rest);
    return null;
  }
  const stored: TerrainCell = {
    roomId: cell.roomId ?? '',
    x: cell.x,
    z: cell.z,
    floor: cell.floor,
    kind: cell.kind,
    intensity: clampIntensity(cell.intensity ?? 1),
    ttl: cell.ttl ?? DEFAULT_TTL[cell.kind],
  };
  state.cells = sortCells([...rest, stored]);
  return { ...stored };
}

/** Remove any terrain at (floor, x, z). True when a cell was removed. */
export function clearCell(state: TerrainState, floor: number, x: number, z: number): boolean {
  const before = state.cells.length;
  state.cells = state.cells.filter((c) => !(c.floor === floor && c.x === x && c.z === z));
  return state.cells.length < before;
}

/* ------------------------------------------------------------------ */
/* Room-kind affinities                                                */
/* ------------------------------------------------------------------ */

/** Room kinds fire can catch and creep through (wood, fungus, bedding). */
const FLAMMABLE_ROOM = /fungal|fungus|mushroom|library|archive|wood|timber|mossy|spawner|nest/;
const DAMP_ROOM = /fungal|fungus|mushroom|mossy|damp|flooded|cistern|sewer|grotto|ruins/;

export function isFlammableRoom(roomKind: string | null): boolean {
  return roomKind !== null && FLAMMABLE_ROOM.test(roomKind.toLowerCase());
}

export function isDampRoom(roomKind: string | null): boolean {
  return roomKind !== null && DAMP_ROOM.test(roomKind.toLowerCase());
}

/* ------------------------------------------------------------------ */
/* Creature-facing numbers                                             */
/* ------------------------------------------------------------------ */

/** Damage per second a creature standing in this terrain takes. */
export function terrainDamage(kind: TerrainKind, intensity: number): number {
  const i = clamp(intensity, 0, 3);
  switch (kind) {
    case 'fire':
      return 3 * i;
    case 'lava':
      return 10 * i;
    case 'steam':
      return 1 * i;
    case 'spores':
      return 0.5 * i;
    default:
      return 0;
  }
}

/**
 * Can a creature path through this cell at all? Ice is a walkable
 * bridge (even frozen over lava), fire is walkable-but-burning, and
 * lava is simply not a floor.
 */
export function isWalkable(kind: TerrainKind): boolean {
  return kind !== 'lava';
}

/** Relative pathing cost; 1 is clear floor. Lava is effectively barred. */
export function pathCost(kind: TerrainKind): number {
  switch (kind) {
    case 'none':
      return 1;
    case 'ice':
      return 1.2;
    case 'steam':
      return 1.5;
    case 'oil':
      return 1.5;
    case 'water':
      return 2;
    case 'spores':
      return 2;
    case 'rubble':
      return 3;
    case 'fire':
      return 8;
    case 'lava':
      return 999;
  }
}

/* ------------------------------------------------------------------ */
/* Seeding helpers (with elemental interactions)                       */
/* ------------------------------------------------------------------ */

export interface SeedOptions {
  intensity?: number;
  roomId?: string;
  ttl?: number;
}

/**
 * Seed terrain of `kind` at a cell, resolving the obvious elemental
 * interactions instead of blindly overwriting:
 * - ignite oil/spores -> stronger fire; ignite water/ice -> steam/melt
 * - flood fire -> steam; flood lava -> rubble (and the water flashes
 *   off — the returned cell is the rubble); flood ice stays ice
 * - freeze water/lava -> an ice bridge; freeze fire -> steam
 * - oil/spores on fire or lava -> ignites immediately
 * Returns the resulting cell, or null when the cell ends up clear.
 */
export function setTerrain(
  state: TerrainState,
  floor: number,
  x: number,
  z: number,
  kind: TerrainKind,
  options: SeedOptions = {},
): TerrainCell | null {
  const intensity = clampIntensity(options.intensity ?? 1);
  const existing = getCell(state, floor, x, z);
  const roomId = options.roomId ?? existing?.roomId ?? '';
  const place = (k: TerrainKind, i: number) =>
    setCell(state, { floor, x, z, kind: k, intensity: i, roomId, ttl: options.ttl });
  if (kind === 'none' || !existing || existing.kind === kind) {
    if (kind !== 'none' && existing?.kind === kind) {
      // Re-seeding the same kind tops it up rather than resetting it.
      return place(kind, Math.max(existing.intensity, intensity));
    }
    return place(kind, intensity);
  }
  const was = existing.kind;
  if (kind === 'fire') {
    if (was === 'oil' || was === 'spores') return place('fire', existing.intensity + 1);
    if (was === 'water') return place('steam', Math.min(existing.intensity, intensity) + 0);
    if (was === 'ice') return place('water', existing.intensity);
    if (was === 'lava' || was === 'steam' || was === 'rubble') return { ...existing };
  }
  if (kind === 'water') {
    if (was === 'fire') return place('steam', Math.min(existing.intensity, intensity));
    if (was === 'lava') return place('rubble', existing.intensity);
    if (was === 'ice') return { ...existing };
    if (was === 'oil') return place('oil', existing.intensity); // oil floats
  }
  if (kind === 'ice') {
    if (was === 'water' || was === 'lava')
      return place('ice', Math.max(existing.intensity, intensity));
    if (was === 'fire') return place('steam', 1);
  }
  if (kind === 'lava') {
    if (was === 'water' || was === 'ice') return place('rubble', intensity);
    if (was === 'oil' || was === 'spores') return place('fire', existing.intensity + 1);
  }
  if ((kind === 'oil' || kind === 'spores') && (was === 'fire' || was === 'lava')) {
    return place('fire', Math.max(existing.intensity, intensity + 1));
  }
  return place(kind, intensity);
}

export function igniteCell(
  state: TerrainState,
  floor: number,
  x: number,
  z: number,
  options: SeedOptions = {},
): TerrainCell | null {
  return setTerrain(state, floor, x, z, 'fire', options);
}

export function floodCell(
  state: TerrainState,
  floor: number,
  x: number,
  z: number,
  options: SeedOptions = {},
): TerrainCell | null {
  return setTerrain(state, floor, x, z, 'water', options);
}

export function freezeCell(
  state: TerrainState,
  floor: number,
  x: number,
  z: number,
  options: SeedOptions = {},
): TerrainCell | null {
  return setTerrain(state, floor, x, z, 'ice', options);
}

export function oilCell(
  state: TerrainState,
  floor: number,
  x: number,
  z: number,
  options: SeedOptions = {},
): TerrainCell | null {
  return setTerrain(state, floor, x, z, 'oil', options);
}

export function sporeCell(
  state: TerrainState,
  floor: number,
  x: number,
  z: number,
  options: SeedOptions = {},
): TerrainCell | null {
  return setTerrain(state, floor, x, z, 'spores', options);
}

export function lavaCell(
  state: TerrainState,
  floor: number,
  x: number,
  z: number,
  options: SeedOptions = {},
): TerrainCell | null {
  return setTerrain(state, floor, x, z, 'lava', options);
}

/* ------------------------------------------------------------------ */
/* Lightning conduction                                                */
/* ------------------------------------------------------------------ */

/**
 * Cells a lightning strike at (floor, x, z) chains through: the
 * connected body of water containing the strike point (4-neighbourhood
 * on the same floor unless `neighbors` says otherwise). Striking
 * anything that is not water affects nothing — dry stone does not
 * conduct, and oil answers lightning by igniting, not conducting.
 * Order is BFS with a fixed neighbour order, so it is deterministic.
 */
export function conductLightning(
  state: TerrainState,
  floor: number,
  x: number,
  z: number,
  neighbors?: (floor: number, x: number, z: number) => TerrainCoord[],
): TerrainCoord[] {
  const around =
    neighbors ??
    ((f: number, cx: number, cz: number): TerrainCoord[] => [
      { floor: f, x: cx, z: cz - 1 },
      { floor: f, x: cx + 1, z: cz },
      { floor: f, x: cx, z: cz + 1 },
      { floor: f, x: cx - 1, z: cz },
    ]);
  if (getKind(state, floor, x, z) !== 'water') return [];
  const seen = new Set<string>([keyOf(floor, x, z)]);
  const queue: TerrainCoord[] = [{ floor, x, z }];
  const affected: TerrainCoord[] = [];
  while (queue.length > 0) {
    const cell = queue.shift() as TerrainCoord;
    affected.push(cell);
    for (const n of around(cell.floor, cell.x, cell.z)) {
      const key = keyOf(n.floor, n.x, n.z);
      if (seen.has(key)) continue;
      seen.add(key);
      if (getKind(state, n.floor, n.x, n.z) === 'water') queue.push(n);
    }
  }
  return affected;
}

/* ------------------------------------------------------------------ */
/* The tick                                                            */
/* ------------------------------------------------------------------ */

/** Probability an event with the given per-second rate fires over dt. */
function chance(ratePerSecond: number, dt: number): number {
  return 1 - Math.exp(-ratePerSecond * dt);
}

/**
 * Advance terrain by dt seconds. Three phases over a snapshot, so a
 * cell created this tick never acts until the next one:
 * 1. Pair interactions — water douses fire into steam, water on lava
 *    flashes to steam and leaves rubble (stone), fire/lava melt
 *    neighbouring ice back to water, deep water freezes against ice.
 * 2. Spread — fire creeps into oil/spore cells (consuming them) and
 *    flammable room kinds (fungal, library, mossy…); lava ignites the
 *    same; water flows into clear room cells, splitting its intensity
 *    so the total is conserved and one tick moves it one cell; thick
 *    oil slicks ooze likewise; spores drift into damp/fungal rooms.
 * 3. Aging — finite ttls count down (fire on flammable ground burns
 *    half as fast); expired fire/steam/water/spores clear with a
 *    'burnout' event, expired ice melts to water.
 * Damaging cells also emit a per-tick 'damage' event (amount =
 * damage per second) for the engine to apply to whoever stands there.
 * Mutates `state`; returns the events in deterministic order.
 */
export function tickTerrain(
  state: TerrainState,
  dt: number,
  ctx: TerrainTickContext,
): TerrainEvent[] {
  const events: TerrainEvent[] = [];
  if (dt <= 0 || state.cells.length === 0) return events;
  const snapshot = sortCells(state.cells.map((c) => ({ ...c })));
  const byKey = new Map(snapshot.map((c) => [keyOf(c.floor, c.x, c.z), c]));
  // Planned replacements: key -> new cell, or null for cleared.
  const planned = new Map<string, TerrainCell | null>();
  const emit = (type: TerrainEventType, cell: TerrainCoord, kind: TerrainKind, amount?: number) =>
    events.push({ type, floor: cell.floor, x: cell.x, z: cell.z, kind, amount });
  const plan = (cell: TerrainCell, kind: TerrainKind, intensity: number) => {
    planned.set(keyOf(cell.floor, cell.x, cell.z), {
      ...cell,
      kind,
      intensity: clampIntensity(intensity),
      ttl: DEFAULT_TTL[kind],
    });
  };
  const sortedNeighbors = (cell: TerrainCoord): TerrainCoord[] =>
    [...ctx.neighbors(cell.floor, cell.x, cell.z)].sort(
      (a, b) => a.floor - b.floor || a.x - b.x || a.z - b.z,
    );

  /* Phase 1: pair interactions, each unordered pair once. */
  const paired = new Set<string>();
  for (const cell of snapshot) {
    for (const n of sortedNeighbors(cell)) {
      const other = byKey.get(keyOf(n.floor, n.x, n.z));
      if (!other) continue;
      const pairKey = [keyOf(cell.floor, cell.x, cell.z), keyOf(n.floor, n.x, n.z)]
        .sort()
        .join('|');
      if (paired.has(pairKey)) continue;
      paired.add(pairKey);
      if (planned.has(keyOf(cell.floor, cell.x, cell.z))) continue;
      if (planned.has(keyOf(other.floor, other.x, other.z))) continue;
      const kinds = [cell.kind, other.kind].sort().join('+');
      const of = (kind: TerrainKind) => (cell.kind === kind ? cell : other);
      if (kinds === 'fire+water') {
        const fire = of('fire');
        const water = of('water');
        plan(fire, 'steam', Math.min(fire.intensity, water.intensity));
        emit('steam', fire, 'steam');
        if (water.intensity > 1) plan(water, 'water', water.intensity - 1);
        else planned.set(keyOf(water.floor, water.x, water.z), null);
      } else if (kinds === 'lava+water') {
        const lava = of('lava');
        const water = of('water');
        plan(lava, 'rubble', lava.intensity);
        plan(water, 'steam', Math.min(lava.intensity, water.intensity));
        emit('steam', water, 'steam');
        emit('burnout', lava, 'rubble');
      } else if (kinds === 'fire+ice' || kinds === 'ice+lava') {
        const ice = of('ice');
        if (ctx.rng() < chance(kinds === 'ice+lava' ? 2 : 0.8, dt)) {
          plan(ice, 'water', ice.intensity);
          emit('melt', ice, 'water');
        }
      } else if (kinds === 'ice+water') {
        const water = of('water');
        if (ctx.rng() < chance(0.15, dt)) {
          plan(water, 'ice', water.intensity);
          emit('freeze', water, 'ice');
        }
      }
    }
  }

  /* Phase 2: spread, ignition and flow. */
  for (const cell of snapshot) {
    if (planned.has(keyOf(cell.floor, cell.x, cell.z))) continue;
    const neighbors = sortedNeighbors(cell);
    if (cell.kind === 'fire' || cell.kind === 'lava') {
      for (const n of neighbors) {
        const nKey = keyOf(n.floor, n.x, n.z);
        if (planned.has(nKey)) continue;
        const target = byKey.get(nKey);
        const heat = cell.kind === 'lava' ? 1.5 : 1;
        if (target && (target.kind === 'oil' || target.kind === 'spores')) {
          const rate = (target.kind === 'oil' ? 2 : 3) * heat;
          if (ctx.rng() < chance(rate, dt)) {
            plan(target, 'fire', target.intensity + 1);
            emit('ignite', target, 'fire');
          }
        } else if (!target && isFlammableRoom(ctx.roomKindAt(n.floor, n.x, n.z))) {
          if (ctx.rng() < chance(0.35 * heat, dt)) {
            planned.set(nKey, {
              roomId: '',
              floor: n.floor,
              x: n.x,
              z: n.z,
              kind: 'fire',
              intensity: 1,
              ttl: DEFAULT_TTL.fire,
            });
            emit('spread', n, 'fire');
          }
        }
      }
    } else if (cell.kind === 'water' || cell.kind === 'oil') {
      // Flow: split intensity into clear room cells, one cell per tick,
      // never more new cells than the source can pay for.
      let budget = cell.intensity - 1;
      if (budget <= 0) continue;
      const rate = cell.kind === 'water' ? 1.2 : 0.3;
      for (const n of neighbors) {
        if (budget <= 0) break;
        const nKey = keyOf(n.floor, n.x, n.z);
        if (planned.has(nKey) || byKey.has(nKey)) continue;
        if (ctx.roomKindAt(n.floor, n.x, n.z) === null) continue;
        if (ctx.rng() >= chance(rate, dt)) continue;
        planned.set(nKey, {
          roomId: '',
          floor: n.floor,
          x: n.x,
          z: n.z,
          kind: cell.kind,
          intensity: 1,
          ttl: DEFAULT_TTL[cell.kind],
        });
        emit('spread', n, cell.kind);
        budget -= 1;
      }
      const spent = cell.intensity - 1 - budget;
      if (spent > 0) plan(cell, cell.kind, cell.intensity - spent);
    } else if (cell.kind === 'spores') {
      for (const n of neighbors) {
        const nKey = keyOf(n.floor, n.x, n.z);
        if (planned.has(nKey) || byKey.has(nKey)) continue;
        if (!isDampRoom(ctx.roomKindAt(n.floor, n.x, n.z))) continue;
        if (ctx.rng() < chance(0.25, dt)) {
          planned.set(nKey, {
            roomId: '',
            floor: n.floor,
            x: n.x,
            z: n.z,
            kind: 'spores',
            intensity: 1,
            ttl: DEFAULT_TTL.spores,
          });
          emit('spread', n, 'spores');
        }
      }
    }
  }

  /* Phase 3: aging for cells nothing else touched this tick. */
  for (const cell of snapshot) {
    const key = keyOf(cell.floor, cell.x, cell.z);
    if (planned.has(key) || cell.ttl < 0) continue;
    const onFuel =
      cell.kind === 'fire' && isFlammableRoom(ctx.roomKindAt(cell.floor, cell.x, cell.z));
    const ttl = cell.ttl - dt * (onFuel ? 0.5 : 1);
    if (ttl > 0) {
      planned.set(key, { ...cell, ttl });
    } else if (cell.kind === 'ice') {
      plan(cell, 'water', cell.intensity);
      emit('melt', cell, 'water');
    } else {
      planned.set(key, null);
      emit('burnout', cell, cell.kind);
    }
  }

  /* Apply the plan, then report standing damage from the result. */
  const next: TerrainCell[] = [];
  for (const cell of snapshot) {
    const key = keyOf(cell.floor, cell.x, cell.z);
    if (!planned.has(key)) next.push(cell);
    else {
      const replacement = planned.get(key);
      if (replacement) next.push(replacement);
    }
  }
  for (const [key, replacement] of planned) {
    if (replacement && !byKey.has(key)) next.push(replacement);
  }
  state.cells = sortCells(next);
  for (const cell of state.cells) {
    const amount = terrainDamage(cell.kind, cell.intensity);
    if (amount > 0) emit('damage', cell, cell.kind, amount);
  }
  return events;
}
