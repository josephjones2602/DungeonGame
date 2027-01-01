/**
 * The Diorama Dungeon — phase engine.
 *
 * Main mechanic: raw mana fills the dungeon and visitors cleanse it
 * into spendable mana simply by being inside. More and stronger
 * visitors cleanse faster; death releases a burst. Exposure also
 * poisons them, so every extra turn is income bought with danger.
 *
 * One loop, no locomotion: BUILD / SCOUT → RING THE BELL (raid:
 * cleanse, poison, build mid-raid, powers) → CHOICE → BUILD again.
 *
 * Pure and deterministic: all randomness flows through a seeded RNG
 * whose state lives in the save, so a seed link replays the same
 * decks and parties. No DOM, no Three.js — the scene renders state
 * and forwards clicks.
 */

export const GRID_W = 5;
export const GRID_H = 4;
export const ENTRANCE = { x: 0, y: 1 } as const;
export const CORE_CELL = { x: 4, y: 2 } as const;

export type Phase = 'build' | 'raid' | 'choice' | 'gameover';
export type RoomKind =
  | 'entrance'
  | 'core'
  | 'corridor'
  | 'den'
  | 'trap'
  | 'vault'
  | 'fungal'
  | 'shrine'
  | 'library'
  | 'gate';
export type Mutation = 'fire' | 'frost' | 'spore' | 'storm';
export type PowerId = 'vent' | 'stir' | 'slam' | 'whisper';
export type LureId = 'none' | 'gold' | 'glory' | 'mercy';
export type RequestKind = 'cleanse' | 'spare' | 'toll' | 'tourists';
export type ChoiceId = 'feed' | 'spare' | 'bargain';
export type RaidOutcome = 'wiped' | 'fled' | 'core' | 'tolled';

export interface Room {
  x: number;
  y: number;
  kind: RoomKind;
  level: number;
  /** Guardian monster strength added by cards (0 = none). */
  guardian: number;
  /** Extra trap teeth added by cards. */
  teeth: number;
  mutation: Mutation | null;
}

export type CardKind = 'room' | 'guardian' | 'teeth' | 'mutation' | 'fortify' | 'delve';
export interface CardDef {
  id: string;
  kind: CardKind;
  name: string;
  cost: number;
  text: string;
  roomKind?: RoomKind;
  mutation?: Mutation;
  /** Depth layer required before this card enters the deck. */
  minDepth?: number;
}

export const CARD_DEFS: Record<string, CardDef> = {
  corridor: {
    id: 'corridor',
    kind: 'room',
    roomKind: 'corridor',
    name: 'Corridor',
    cost: 4,
    text: 'Plain stone. Low exposure; visitors cleanse slowly here.',
  },
  den: {
    id: 'den',
    kind: 'room',
    roomKind: 'den',
    name: 'Monster Den',
    cost: 10,
    text: 'Something lives here. It bites for 7 each visit.',
  },
  trap: {
    id: 'trap',
    kind: 'room',
    roomKind: 'trap',
    name: 'Trap Room',
    cost: 9,
    text: 'Teeth in the floor. 6 damage, then it needs a raid to reset.',
  },
  vault: {
    id: 'vault',
    kind: 'room',
    roomKind: 'vault',
    name: 'Vault',
    cost: 8,
    text: 'Gold smell. Parties detour here, cleanse well, and may toll out.',
  },
  fungal: {
    id: 'fungal',
    kind: 'room',
    roomKind: 'fungal',
    name: 'Fungal Lung',
    cost: 8,
    text: 'Rich raw mana: fast cleansing, heavy mana poisoning.',
  },
  shrine: {
    id: 'shrine',
    kind: 'room',
    roomKind: 'shrine',
    name: 'Shrine',
    cost: 8,
    text: 'Clean air: low exposure, good cleansing, reputation rises.',
  },
  library: {
    id: 'library',
    kind: 'room',
    roomKind: 'library',
    name: 'Library',
    cost: 9,
    text: 'Filtered air: low exposure and a card after raids through it.',
  },
  gate: {
    id: 'gate',
    kind: 'room',
    roomKind: 'gate',
    name: 'Iron Gate',
    cost: 7,
    text: 'Stalls a party: another cleansing turn, another poisoning turn.',
  },
  guardian: {
    id: 'guardian',
    kind: 'guardian',
    name: 'Guardian',
    cost: 8,
    text: 'Give a room a monster: +4 bite, every visit.',
  },
  teeth: {
    id: 'teeth',
    kind: 'teeth',
    name: 'More Teeth',
    cost: 6,
    text: 'A room grows trap teeth: +4 damage once per raid.',
  },
  fortify: {
    id: 'fortify',
    kind: 'fortify',
    name: 'Fortify',
    cost: 7,
    text: 'Raise a room a level: its effect grows half again.',
  },
  delve: {
    id: 'delve',
    kind: 'delve',
    name: 'Delve',
    cost: 3,
    text: 'Dig sideways into the dark. Draw 2 cards.',
  },
  mut_fire: {
    id: 'mut_fire',
    kind: 'mutation',
    mutation: 'fire',
    name: 'Mutation: Fire',
    cost: 8,
    text: 'A room breathes fire: +4 damage, fear spreads.',
  },
  mut_frost: {
    id: 'mut_frost',
    kind: 'mutation',
    mutation: 'frost',
    name: 'Mutation: Frost',
    cost: 8,
    text: 'A room freezes: +2 damage and the party slows.',
  },
  mut_spore: {
    id: 'mut_spore',
    kind: 'mutation',
    mutation: 'spore',
    name: 'Mutation: Spore',
    cost: 8,
    text: 'A room exhales: poison stacks on the party.',
  },
  mut_storm: {
    id: 'mut_storm',
    kind: 'mutation',
    mutation: 'storm',
    name: 'Mutation: Storm',
    cost: 10,
    minDepth: 1,
    text: 'A room crackles: +5 damage, chains to the brave.',
  },
};

const DECK_RECIPE: Array<[string, number]> = [
  ['corridor', 4],
  ['den', 3],
  ['trap', 3],
  ['vault', 2],
  ['fungal', 2],
  ['shrine', 1],
  ['library', 1],
  ['gate', 2],
  ['guardian', 3],
  ['teeth', 3],
  ['fortify', 2],
  ['delve', 2],
  ['mut_fire', 1],
  ['mut_frost', 1],
  ['mut_spore', 1],
  ['mut_storm', 1],
];

export interface Adventurer {
  name: string;
  role: string;
  hp: number;
  maxHp: number;
  alive: boolean;
  color: string;
  /** Cleansing strength: stronger visitors cleanse (and endanger) more. */
  strength: number;
  /** Accumulated mana-poisoning exposure. */
  exposure: number;
}

export interface Party {
  members: Adventurer[];
  /** Index into the raid path the party currently occupies. */
  step: number;
  morale: number;
  poison: number;
  slow: number;
  boss: boolean;
  leaderName: string;
  cleansed: number;
  deathReleased: number;
  steps: number;
  stirTicks: number;
  guildHeat: number;
}

export interface ScoutReport {
  size: number;
  totalStrength: number;
  boss: boolean;
  trait: string;
  roles: string[];
}

export interface VillageRequest {
  kind: RequestKind;
  text: string;
  target: number;
  progress: number;
  rewardMana: number;
  rewardRep: number;
  done: boolean;
}

export interface TouristGroup {
  count: number;
  ticksLeft: number;
  cleansed: number;
}

export interface PressureEvent {
  kind: 'vent' | 'leak';
  x: number;
  y: number;
  amount: number;
  stepsLeft: number;
}

export interface ChoiceCard {
  title: string;
  body: string;
  speaker: string;
  outcome: RaidOutcome;
}

export interface Personality {
  cruel: number;
  merciful: number;
  greedy: number;
  strange: number;
}

export interface DioramaState {
  version: 6;
  seed: number;
  rngState: number;
  phase: Phase;
  /** Cleansed, spendable mana. */
  mana: number;
  /** Raw mana filling the dungeon; visitors cleanse it into `mana`. */
  rawMana: number;
  cleansedTotal: number;
  deathManaTotal: number;
  coreHp: number;
  coreMaxHp: number;
  raidNumber: number;
  depth: number;
  reputation: number;
  rooms: Room[];
  hand: string[];
  deck: string[];
  discard: string[];
  selectedCard: number | null;
  selectedRoom: { x: number; y: number } | null;
  nextParty: ScoutReport;
  lure: LureId;
  request: VillageRequest;
  tourists: TouristGroup | null;
  touristCooldown: boolean;
  pressure: PressureEvent | null;
  party: Party | null;
  raidPath: Array<{ x: number; y: number }>;
  powers: Record<PowerId, number>;
  choice: ChoiceCard | null;
  lastOutcome: RaidOutcome | null;
  personality: Personality;
  graveyard: string[];
  kills: number;
  spared: number;
  log: string[];
  tutorialStep: number;
  libraryDraws: number;
  trapSpent: string[];
  teethSpent: string[];
  vaultTolled: boolean;
}

export interface ActionResult {
  ok: boolean;
  message: string;
}

/** Cleansed-mana storage cap: anti-hoard, grows with depth. */
export function manaCap(state: DioramaState): number {
  return 38 + state.depth * 8;
}
export function rawManaCap(state: DioramaState): number {
  return 100 + state.depth * 25;
}
/** Exposure a visitor tolerates before poisoning starts hurting. */
export function exposureTolerance(member: Adventurer): number {
  return 6 + member.strength;
}
export function poisoningStage(member: Adventurer): 'clear' | 'sick' | 'poisoned' | 'critical' {
  const over = member.exposure - exposureTolerance(member);
  if (over >= 6) return 'critical';
  if (over >= 3) return 'poisoned';
  if (member.exposure >= exposureTolerance(member) * 0.65) return 'sick';
  return 'clear';
}
/** Raw-mana richness / exposure rate of a room, per visitor-turn. */
export function roomExposure(room: Room): number {
  const base: Record<RoomKind, number> = {
    entrance: 0.4,
    core: 1.4,
    corridor: 0.8,
    den: 1,
    trap: 0.9,
    vault: 0.85,
    fungal: 1.8,
    shrine: 0.25,
    library: 0.35,
    gate: 1.2,
  };
  let rate = base[room.kind];
  if (room.mutation === 'spore') rate += 0.8;
  if (room.mutation === 'fire') rate += 0.3;
  if (room.mutation === 'storm') rate += 0.4;
  if (room.mutation === 'frost') rate -= 0.2;
  return Math.max(0.1, rate * (1 + (room.level - 1) * 0.15));
}
/** Cleansing multiplier of a room: rich air cleanses fast and poisons fast. */
export function roomCleanseFactor(room: Room): number {
  const base: Partial<Record<RoomKind, number>> = {
    entrance: 0.7,
    core: 1.3,
    corridor: 0.9,
    vault: 1.1,
    fungal: 1.4,
    shrine: 1.25,
    library: 1.2,
    gate: 1.15,
  };
  let factor = base[room.kind] ?? 1;
  if (room.mutation === 'spore') factor += 0.25;
  return factor;
}
/** Cleansed mana one visitor produces in one turn in this room. */
export function cleansingRate(member: Adventurer, room: Room): number {
  const sick = member.exposure > exposureTolerance(member) ? 0.55 : 1;
  return member.strength * 0.3 * roomCleanseFactor(room) * sick;
}

function gainCleansed(state: DioramaState, amount: number): number {
  const gained = Math.max(0, Math.min(amount, manaCap(state) - state.mana));
  state.mana = Math.round((state.mana + gained) * 10) / 10;
  return gained;
}
function transferCleanse(state: DioramaState, amount: number): number {
  const moved = Math.max(0, Math.min(amount, state.rawMana, manaCap(state) - state.mana));
  state.rawMana = Math.round((state.rawMana - moved) * 10) / 10;
  state.mana = Math.round((state.mana + moved) * 10) / 10;
  state.cleansedTotal = Math.round((state.cleansedTotal + moved) * 10) / 10;
  if (state.request.kind === 'cleanse' && !state.request.done) {
    state.request.progress += moved;
    if (state.request.progress >= state.request.target) {
      state.request.done = true;
      log(state, `Village request complete: ${state.request.text}`);
    }
  }
  return moved;
}

const FIRST_NAMES = [
  'Bram',
  'Wren',
  'Sable',
  'Orin',
  'Lila',
  'Cassian',
  'Mirela',
  'Grub',
  'Vesper',
  'Seraphine',
  'Tomas',
  'Ilsa',
  'Fen',
  'Marta',
  'Colm',
  'Ysolt',
];
const ROLES = ['Knight', 'Scout', 'Thief', 'Mage', 'Bard', 'Cleric', 'Ranger', 'Sellsword'];
const COLORS = [
  '#e8e3d5',
  '#7fb069',
  '#5e548e',
  '#e07a5f',
  '#f2cc8f',
  '#81b29a',
  '#e5989b',
  '#6d8ea0',
];

function nextRandom(state: DioramaState): number {
  // mulberry32, state carried in the save.
  state.rngState = (state.rngState + 0x6d2b79f5) | 0;
  let t = state.rngState;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

function shuffle(state: DioramaState, cards: string[]): string[] {
  const out = [...cards];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(nextRandom(state) * (i + 1));
    [out[i], out[j]] = [out[j] as string, out[i] as string];
  }
  return out;
}

function buildDeck(state: DioramaState): string[] {
  const cards: string[] = [];
  for (const [id, count] of DECK_RECIPE) {
    const def = CARD_DEFS[id];
    if (def && (def.minDepth ?? 0) <= state.depth) {
      for (let i = 0; i < count; i++) cards.push(id);
    }
  }
  return shuffle(state, cards);
}

const SCOUT_TRAITS = [
  'cautious',
  'greedy',
  'devout',
  'desperate',
  'guild-trained',
  'mana-sensitive',
];
function makeScout(state: DioramaState): ScoutReport {
  const boss = state.raidNumber % 5 === 0;
  const size = boss ? 5 : 3 + Math.floor(nextRandom(state) * 3);
  const perHead = 2 + Math.floor((state.raidNumber + state.depth * 3) / 6) + (boss ? 2 : 0);
  return {
    size,
    totalStrength: size * perHead + (boss ? 3 : 0),
    boss,
    trait: boss
      ? 'named and armoured'
      : (SCOUT_TRAITS[Math.floor(nextRandom(state) * SCOUT_TRAITS.length)] as string),
    roles: Array.from(
      { length: size },
      () => ROLES[Math.floor(nextRandom(state) * ROLES.length)] as string,
    ),
  };
}
function makeRequest(state: DioramaState): VillageRequest {
  const kinds: RequestKind[] =
    state.reputation >= 10
      ? ['cleanse', 'spare', 'tourists', 'toll']
      : ['cleanse', 'spare', 'toll', 'cleanse'];
  const kind = kinds[Math.floor(nextRandom(state) * kinds.length)] as RequestKind;
  const base = { kind, progress: 0, done: false, rewardMana: 4, rewardRep: 5 };
  if (kind === 'cleanse') {
    const target = 14 + state.raidNumber;
    return { ...base, text: `Cleanse ${target} mana before the next choice`, target };
  }
  if (kind === 'spare')
    return { ...base, text: 'Let the next party leave with no deaths', target: 1 };
  if (kind === 'tourists') return { ...base, text: 'Host a tourist group', target: 1 };
  return { ...base, text: 'Settle the next raid with a toll or bargain', target: 1 };
}
function maybeSpawnPressure(state: DioramaState, chance: number): void {
  if (state.pressure || nextRandom(state) > chance) return;
  const room = state.rooms[Math.floor(nextRandom(state) * state.rooms.length)];
  if (!room) return;
  const kind = nextRandom(state) < 0.55 ? 'vent' : 'leak';
  state.pressure = { kind, x: room.x, y: room.y, amount: 4 + state.depth * 2, stepsLeft: 4 };
  log(
    state,
    kind === 'vent'
      ? `A raw-mana vent blooms in the ${room.kind}. Click it to collect.`
      : `A raw-mana leak hisses in the ${room.kind}. Click it to seal.`,
  );
}

export function cellKey(x: number, y: number): string {
  return `${x},${y}`;
}

export function roomAt(state: DioramaState, x: number, y: number): Room | undefined {
  return state.rooms.find((r) => r.x === x && r.y === y);
}

function log(state: DioramaState, line: string): void {
  state.log = [...state.log.slice(-39), line];
}

export function createDiorama(seed: number): DioramaState {
  const state: DioramaState = {
    version: 6,
    seed,
    rngState: seed | 0 || 1337,
    phase: 'build',
    mana: 18,
    rawMana: 90,
    cleansedTotal: 0,
    deathManaTotal: 0,
    coreHp: 36,
    coreMaxHp: 36,
    raidNumber: 1,
    depth: 0,
    reputation: 0,
    rooms: [
      {
        x: ENTRANCE.x,
        y: ENTRANCE.y,
        kind: 'entrance',
        level: 1,
        guardian: 0,
        teeth: 0,
        mutation: null,
      },
      { x: 1, y: 1, kind: 'corridor', level: 1, guardian: 0, teeth: 0, mutation: null },
      { x: 3, y: 2, kind: 'corridor', level: 1, guardian: 0, teeth: 0, mutation: null },
      {
        x: CORE_CELL.x,
        y: CORE_CELL.y,
        kind: 'core',
        level: 1,
        guardian: 0,
        teeth: 0,
        mutation: null,
      },
    ],
    hand: ['den', 'corridor', 'trap', 'vault', 'delve'],
    deck: [],
    discard: [],
    selectedCard: null,
    selectedRoom: null,
    nextParty: { size: 4, totalStrength: 8, boss: false, trait: 'unscouted', roles: [] },
    lure: 'none',
    request: {
      kind: 'cleanse',
      text: 'Cleanse 15 mana',
      target: 15,
      progress: 0,
      rewardMana: 4,
      rewardRep: 4,
      done: false,
    },
    tourists: null,
    touristCooldown: false,
    pressure: null,
    party: null,
    raidPath: [],
    powers: { vent: 0, stir: 0, slam: 0, whisper: 0 },
    choice: null,
    lastOutcome: null,
    personality: { cruel: 0, merciful: 0, greedy: 0, strange: 0 },
    graveyard: [],
    kills: 0,
    spared: 0,
    log: ['The table is set. The village pretends not to watch.'],
    tutorialStep: 0,
    libraryDraws: 0,
    trapSpent: [],
    teethSpent: [],
    vaultTolled: false,
  };
  state.deck = buildDeck(state);
  state.nextParty = makeScout(state);
  state.request = makeRequest(state);
  return state;
}

/** Danger a party expects from a room; drives path choice and preview. */
export function roomDanger(room: Room): number {
  const scale = 1 + (room.level - 1) * 0.5;
  let danger = 0;
  if (room.kind === 'den') danger += 7;
  if (room.kind === 'trap') danger += 8;
  if (room.kind === 'fungal') danger += 4;
  if (room.kind === 'gate') danger += 1;
  if (room.kind === 'vault') danger -= 3; // gold smell pulls them in
  if (room.kind === 'shrine') danger -= 1;
  danger += room.guardian + room.teeth;
  if (room.mutation === 'fire') danger += 4;
  if (room.mutation === 'storm') danger += 5;
  if (room.mutation === 'frost' || room.mutation === 'spore') danger += 2;
  return danger * scale;
}

/**
 * The party's route: least expected pain, then shortest. Empty cells
 * are solid rock — only placed rooms are walkable, so the preview is
 * exact. Returns [] when entrance and Core are not connected.
 */
export function previewPath(state: DioramaState): Array<{ x: number; y: number }> {
  const start = cellKey(ENTRANCE.x, ENTRANCE.y);
  const goal = cellKey(CORE_CELL.x, CORE_CELL.y);
  const dist = new Map<string, number>([[start, 0]]);
  const prev = new Map<string, string>();
  const queue: Array<{ x: number; y: number; cost: number }> = [
    { x: ENTRANCE.x, y: ENTRANCE.y, cost: 0 },
  ];
  while (queue.length > 0) {
    queue.sort((a, b) => a.cost - b.cost);
    const cur = queue.shift() as { x: number; y: number; cost: number };
    const curKey = cellKey(cur.x, cur.y);
    if (cur.cost > (dist.get(curKey) ?? Number.POSITIVE_INFINITY)) continue;
    if (curKey === goal) break;
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ] as const) {
      const nx = cur.x + dx;
      const ny = cur.y + dy;
      const room = roomAt(state, nx, ny);
      if (!room) continue;
      const stepCost = 2 + Math.max(0, roomDanger(room));
      const next = cur.cost + stepCost;
      const key = cellKey(nx, ny);
      if (next < (dist.get(key) ?? Number.POSITIVE_INFINITY)) {
        dist.set(key, next);
        prev.set(key, curKey);
        queue.push({ x: nx, y: ny, cost: next });
      }
    }
  }
  if (!dist.has(goal)) return [];
  const path: Array<{ x: number; y: number }> = [];
  let key: string | undefined = goal;
  while (key) {
    const [x, y] = key.split(',').map(Number);
    path.unshift({ x: x as number, y: y as number });
    key = prev.get(key);
  }
  return path;
}

export function pathDanger(state: DioramaState): number {
  return previewPath(state).reduce((sum, cell) => {
    const room = roomAt(state, cell.x, cell.y);
    return sum + (room ? Math.max(0, roomDanger(room)) : 0);
  }, 0);
}

function adjacentToRoom(state: DioramaState, x: number, y: number): boolean {
  return [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ].some(([dx, dy]) => Boolean(roomAt(state, x + (dx as number), y + (dy as number))));
}

export function legalTargets(state: DioramaState, cardId: string): Array<{ x: number; y: number }> {
  const def = CARD_DEFS[cardId];
  if (!def || (state.phase !== 'build' && state.phase !== 'raid')) return [];
  if (def.kind === 'delve') return [];
  const out: Array<{ x: number; y: number }> = [];
  for (let x = 0; x < GRID_W; x++) {
    for (let y = 0; y < GRID_H; y++) {
      const room = roomAt(state, x, y);
      if (def.kind === 'room') {
        if (!room && adjacentToRoom(state, x, y)) out.push({ x, y });
      } else if (room && room.kind !== 'entrance' && room.kind !== 'core') {
        if (def.kind === 'mutation' && room.mutation) continue;
        out.push({ x, y });
      }
    }
  }
  return out;
}

function drawCards(state: DioramaState, count: number): string[] {
  const drawn: string[] = [];
  for (let i = 0; i < count; i++) {
    if (state.deck.length === 0) {
      state.deck = shuffle(state, state.discard.length > 0 ? state.discard : buildDeck(state));
      state.discard = [];
    }
    const card = state.deck.pop();
    if (card) {
      state.hand.push(card);
      drawn.push(card);
    }
  }
  return drawn;
}

export function selectCard(state: DioramaState, index: number | null): ActionResult {
  if (state.phase !== 'build' && state.phase !== 'raid')
    return { ok: false, message: 'Cards wait for build or raid.' };
  if (index !== null && !state.hand[index]) return { ok: false, message: 'No such card.' };
  state.selectedCard = index;
  const def = index === null ? null : CARD_DEFS[state.hand[index] as string];
  return { ok: true, message: def ? `${def.name} — ${def.text}` : 'Card put back.' };
}

/** Play the selected (or given) hand card onto a cell; delve needs no cell. */
export function playCard(
  state: DioramaState,
  handIndex: number,
  target?: { x: number; y: number },
): ActionResult {
  if (state.phase !== 'build' && state.phase !== 'raid')
    return { ok: false, message: 'No building during a choice.' };
  const cardId = state.hand[handIndex];
  const def = cardId ? CARD_DEFS[cardId] : undefined;
  if (!def) return { ok: false, message: 'No such card.' };
  if (state.mana < def.cost) {
    return {
      ok: false,
      message: `Need ${Math.ceil(def.cost - state.mana)} more cleansed mana for ${def.name}. Keep them inside to cleanse more.`,
    };
  }
  if (def.kind !== 'delve') {
    if (!target) return { ok: false, message: `Choose where ${def.name} goes.` };
    const legal = legalTargets(state, def.id).some((t) => t.x === target.x && t.y === target.y);
    if (!legal) {
      return {
        ok: false,
        message:
          def.kind === 'room'
            ? 'Rooms must touch the dungeon you already have.'
            : 'That room cannot take this card.',
      };
    }
  }
  state.mana -= def.cost;
  state.hand.splice(handIndex, 1);
  state.discard.push(def.id);
  state.selectedCard = null;
  if (def.kind === 'delve') {
    const drawn = drawCards(state, 2);
    state.personality.strange += 1;
    log(
      state,
      `You delve. The dark hands back: ${drawn.map((id) => CARD_DEFS[id]?.name).join(', ')}.`,
    );
    return { ok: true, message: `Drew ${drawn.length} cards.` };
  }
  const cell = target as { x: number; y: number };
  if (def.kind === 'room') {
    state.rooms.push({
      x: cell.x,
      y: cell.y,
      kind: def.roomKind as RoomKind,
      level: 1,
      guardian: 0,
      teeth: 0,
      mutation: null,
    });
    log(state, `${def.name} carved at (${cell.x},${cell.y}).`);
    if (state.tutorialStep === 0 && previewPath(state).length > 0) state.tutorialStep = 1;
    else if (state.tutorialStep === 0) state.tutorialStep = 0;
  } else {
    const room = roomAt(state, cell.x, cell.y) as Room;
    if (def.kind === 'guardian') room.guardian += 4;
    if (def.kind === 'teeth') room.teeth += 4;
    if (def.kind === 'fortify') room.level += 1;
    if (def.kind === 'mutation') {
      room.mutation = def.mutation as Mutation;
      state.personality.strange += 2;
    }
    log(state, `${def.name} settles into the ${room.kind}.`);
  }
  return { ok: true, message: `${def.name} placed.` };
}

/** Build-phase delve without a card: pay mana, draw one. */
export function delve(state: DioramaState): ActionResult {
  if (state.phase !== 'build' && state.phase !== 'raid')
    return { ok: false, message: 'Delving waits for build or raid.' };
  if (state.mana < 5) return { ok: false, message: 'Delving costs 5 mana.' };
  if (state.hand.length >= 7)
    return { ok: false, message: 'Your hand is full (7). Play something.' };
  state.mana -= 5;
  const drawn = drawCards(state, 1);
  return { ok: true, message: `Drew ${CARD_DEFS[drawn[0] as string]?.name ?? 'a card'}.` };
}

/** Merge two hand cards into a stronger one for 2 cleansed mana. */
export function craftCards(state: DioramaState, a: number, b: number): ActionResult {
  if (state.phase !== 'build' && state.phase !== 'raid')
    return { ok: false, message: 'Crafting waits for build or raid.' };
  if (a === b || !state.hand[a] || !state.hand[b])
    return { ok: false, message: 'Pick two different cards to merge.' };
  if (state.mana < 2) return { ok: false, message: 'Crafting costs 2 cleansed mana.' };
  const kinds = [
    CARD_DEFS[state.hand[a] as string]?.kind,
    CARD_DEFS[state.hand[b] as string]?.kind,
  ];
  let result = 'fortify';
  if (kinds.includes('mutation'))
    result = ['mut_fire', 'mut_frost', 'mut_spore', 'mut_storm'][
      Math.floor(nextRandom(state) * 4)
    ] as string;
  else if (kinds.includes('delve')) result = 'delve';
  else if (kinds.every((k) => k === 'room')) result = 'guardian';
  else if (kinds.includes('guardian')) result = 'teeth';
  const removed = [state.hand[a] as string, state.hand[b] as string];
  state.mana -= 2;
  state.hand = state.hand.filter((_, i) => i !== a && i !== b);
  state.discard.push(...removed);
  state.hand.push(result);
  state.selectedCard = null;
  state.personality.strange += 1;
  const name = CARD_DEFS[result]?.name ?? result;
  log(state, `Two cards melt together: ${name}.`);
  return { ok: true, message: `Crafted ${name}.` };
}

/** Discard the hand and draw the same number, for 4 cleansed mana. */
export function rerollHand(state: DioramaState): ActionResult {
  if (state.phase !== 'build' && state.phase !== 'raid')
    return { ok: false, message: 'Rerolling waits for build or raid.' };
  if (state.mana < 4) return { ok: false, message: 'Rerolling costs 4 cleansed mana.' };
  const count = state.hand.length;
  state.mana -= 4;
  state.discard.push(...state.hand);
  state.hand = [];
  state.selectedCard = null;
  drawCards(state, count);
  return { ok: true, message: `Rerolled ${count} cards.` };
}

/** Free build-phase rearrangement: select a room, then move/swap it. */
export function rearrangeRoom(
  state: DioramaState,
  from: { x: number; y: number },
  to: { x: number; y: number },
): ActionResult {
  if (state.phase !== 'build')
    return { ok: false, message: 'Rearranging is free between raids, not during one.' };
  const room = roomAt(state, from.x, from.y);
  if (!room || room.kind === 'entrance' || room.kind === 'core')
    return { ok: false, message: 'Entrance and Core stay put.' };
  if (to.x < 0 || to.y < 0 || to.x >= GRID_W || to.y >= GRID_H)
    return { ok: false, message: 'That is off the table.' };
  const other = roomAt(state, to.x, to.y);
  if (other && (other.kind === 'entrance' || other.kind === 'core'))
    return { ok: false, message: 'Entrance and Core stay put.' };
  if (other) {
    other.x = from.x;
    other.y = from.y;
  }
  room.x = to.x;
  room.y = to.y;
  state.selectedRoom = null;
  log(
    state,
    other
      ? `The ${room.kind} and ${other.kind} trade places.`
      : `The ${room.kind} slides across the table.`,
  );
  return { ok: true, message: other ? 'Rooms swapped — free.' : 'Room moved — free.' };
}

export const LURE_DEFS: Record<LureId, { name: string; cost: number; text: string }> = {
  none: { name: 'No lure', cost: 0, text: 'Whoever comes, comes.' },
  gold: {
    name: 'Gold lure',
    cost: 4,
    text: 'One extra visitor, greedier: more cleansing, likelier toll.',
  },
  glory: {
    name: 'Glory lure',
    cost: 3,
    text: 'Stronger party: much more cleansing, much more danger.',
  },
  mercy: {
    name: 'Mercy lure',
    cost: 0,
    text: 'Weaker, devout party; reputation rises if they leave alive.',
  },
};
export function setLure(state: DioramaState, lure: LureId): ActionResult {
  if (state.phase !== 'build') return { ok: false, message: 'Lures are set before the bell.' };
  const def = LURE_DEFS[lure];
  if (state.lure === lure) return { ok: true, message: `${def.name} already set.` };
  if (state.mana < def.cost)
    return { ok: false, message: `${def.name} costs ${def.cost} cleansed mana.` };
  state.mana -= def.cost;
  state.lure = lure;
  log(state, `${def.name} set for raid ${state.raidNumber}. ${def.text}`);
  return { ok: true, message: `${def.name} set.` };
}

/** Tourists: slow, safe cleansers between raids at good reputation. */
export function inviteTourists(state: DioramaState): ActionResult {
  if (state.phase !== 'build') return { ok: false, message: 'Tourists come between raids.' };
  if (state.tourists) return { ok: false, message: 'Tourists are already inside, cleansing.' };
  if (state.touristCooldown)
    return { ok: false, message: 'The village needs a raid between tour groups.' };
  if (state.reputation < 10)
    return {
      ok: false,
      message: `Tourists need reputation +10 (yours: ${state.reputation}). Spare and bargain.`,
    };
  if (previewPath(state).length === 0)
    return { ok: false, message: 'Tourists need a path in and out.' };
  const count = Math.min(6, 3 + Math.floor(state.reputation / 25));
  state.tourists = { count, ticksLeft: 4, cleansed: 0 };
  log(state, `${count} tourists file in, holding their breath. They cleanse as they gawp.`);
  return { ok: true, message: `${count} tourists cleansing.` };
}
export function touristStep(state: DioramaState): ActionResult {
  if (!state.tourists) return { ok: false, message: 'No tourists inside.' };
  const moved = transferCleanse(state, state.tourists.count * 0.45);
  state.tourists.cleansed = Math.round((state.tourists.cleansed + moved) * 10) / 10;
  state.tourists.ticksLeft -= 1;
  tickPressure(state);
  if (state.tourists.ticksLeft <= 0) {
    const done = state.tourists;
    state.tourists = null;
    state.touristCooldown = true;
    state.reputation = Math.min(100, state.reputation + 2);
    if (state.request.kind === 'tourists' && !state.request.done) {
      state.request.progress = 1;
      state.request.done = true;
      log(state, `Village request complete: ${state.request.text}`);
    }
    log(state, `Tourists leave cleansed and thrilled: +${done.cleansed} mana, reputation +2.`);
    return { ok: true, message: 'Tourists left happy.' };
  }
  return { ok: true, message: `Tourists cleansed ${moved.toFixed(1)} mana.` };
}

/** Click a raw-mana vent (collect) or leak (seal). Any phase. */
export function clickPressure(state: DioramaState): ActionResult {
  const pressure = state.pressure;
  if (!pressure) return { ok: false, message: 'No vent or leak on the table.' };
  state.pressure = null;
  if (pressure.kind === 'vent') {
    const moved = transferCleanse(state, pressure.amount);
    log(state, `Vent collected: +${moved.toFixed(1)} cleansed mana.`);
    return { ok: true, message: `Vent collected +${moved.toFixed(1)} mana.` };
  }
  state.rawMana = Math.min(rawManaCap(state), state.rawMana + pressure.amount);
  state.personality.strange += 1;
  log(state, 'Leak sealed. The raw mana stays in the stone.');
  return { ok: true, message: 'Leak sealed.' };
}
function tickPressure(state: DioramaState): void {
  if (!state.pressure) return;
  state.pressure.stepsLeft -= 1;
  if (state.pressure.stepsLeft > 0) return;
  const pressure = state.pressure;
  state.pressure = null;
  if (pressure.kind === 'leak') {
    state.rawMana = Math.max(0, state.rawMana - pressure.amount * 2);
    state.reputation = Math.max(-100, state.reputation - 2);
    log(state, 'The leak bursts: raw mana escapes, the village coughs. Reputation -2.');
  } else {
    log(state, 'The vent sighs shut, uncollected.');
  }
}

function makeParty(state: DioramaState): Party {
  const scout = state.nextParty;
  const boss = state.raidNumber % 5 === 0;
  const size = Math.min(6, (boss ? 5 : scout.size) + (state.lure === 'gold' && !boss ? 1 : 0));
  const lureHp = state.lure === 'glory' ? 1.25 : state.lure === 'mercy' ? 0.8 : 1;
  const hpBase =
    (7 + Math.round(state.raidNumber * 1.6) + state.depth * 7 + (boss ? 14 : 0)) * lureHp;
  const members: Adventurer[] = [];
  const usedNames = new Set<string>();
  for (let i = 0; i < size; i++) {
    let name = FIRST_NAMES[Math.floor(nextRandom(state) * FIRST_NAMES.length)] as string;
    while (usedNames.has(name)) {
      name = FIRST_NAMES[Math.floor(nextRandom(state) * FIRST_NAMES.length)] as string;
    }
    usedNames.add(name);
    const hp = Math.max(4, Math.round(hpBase + Math.floor(nextRandom(state) * 6) - 2));
    const strength =
      Math.max(1, Math.round(hp / 6)) + (i === 0 ? 1 : 0) + (boss && i === 0 ? 2 : 0);
    members.push({
      name,
      role: scout.roles[i] ?? (ROLES[Math.floor(nextRandom(state) * ROLES.length)] as string),
      hp,
      maxHp: hp,
      alive: true,
      color: COLORS[i % COLORS.length] as string,
      strength,
      exposure: 0,
    });
  }
  const leader = members[0] as Adventurer;
  const leaderName =
    boss && state.reputation <= -30
      ? 'Inspector Maud Vellum'
      : boss
        ? `${leader.name}, the Named`
        : leader.name;
  if (boss) leader.name = leaderName;
  return {
    members,
    step: 0,
    morale: 100,
    poison: 0,
    slow: 0,
    boss,
    leaderName,
    cleansed: 0,
    deathReleased: 0,
    steps: 0,
    stirTicks: 0,
    guildHeat: 0,
  };
}

export function ringBell(state: DioramaState): ActionResult {
  if (state.phase !== 'build')
    return { ok: false, message: 'The bell only rings in the build phase.' };
  if (state.tourists)
    return { ok: false, message: 'Tourists are still inside. Let them leave first.' };
  const path = previewPath(state);
  if (path.length === 0) {
    return { ok: false, message: 'No path from entrance to Core. The party would just knock.' };
  }
  state.phase = 'raid';
  state.raidPath = path;
  state.party = makeParty(state);
  state.powers = { vent: 0, stir: 0, slam: 0, whisper: 0 };
  state.trapSpent = [];
  state.teethSpent = [];
  state.vaultTolled = false;
  state.libraryDraws = 0;
  if (state.tutorialStep === 1) state.tutorialStep = 2;
  const totalStrength = state.party.members.reduce((s, m) => s + m.strength, 0);
  log(
    state,
    state.party.boss
      ? `The bell. ${state.party.leaderName} has come in person — strength ${totalStrength} cleansing your raw mana.`
      : `The bell. ${state.party.members.length} boots (strength ${totalStrength}) led by ${state.party.leaderName}. They cleanse as they walk; poisoning ticks.`,
  );
  return { ok: true, message: `Raid ${state.raidNumber} begins.` };
}

function killMember(state: DioramaState, member: Adventurer, source: string): void {
  const party = state.party as Party;
  member.alive = false;
  member.hp = 0;
  state.kills += 1;
  state.graveyard.push(member.name);
  party.morale -= 22;
  // Death releases the mana their body had soaked up, plus their strength.
  const burst = member.strength * 2.4 + member.exposure * 0.9;
  const released = gainCleansed(state, burst);
  state.rawMana = Math.max(0, state.rawMana - burst * 0.5);
  party.deathReleased = Math.round((party.deathReleased + released) * 10) / 10;
  state.deathManaTotal = Math.round((state.deathManaTotal + released) * 10) / 10;
  log(
    state,
    `${member.name} the ${member.role} dies to ${source}. Death releases +${released.toFixed(1)} mana.`,
  );
}

function damageMember(
  state: DioramaState,
  member: Adventurer,
  amount: number,
  source: string,
): void {
  if (!member.alive || amount <= 0) return;
  member.hp -= Math.round(amount);
  if (member.hp <= 0) killMember(state, member, source);
}

function damageParty(state: DioramaState, amount: number, source: string): void {
  const party = state.party;
  if (!party || amount <= 0) return;
  const alive = party.members.filter((m) => m.alive);
  if (alive.length === 0) return;
  // The brave walk first: damage lands front-to-back.
  let remaining = Math.round(amount);
  for (const member of alive) {
    if (remaining <= 0) break;
    const dealt = Math.min(member.hp, remaining);
    remaining -= dealt;
    damageMember(state, member, dealt, source);
  }
  party.morale -= Math.round(amount * 1.6);
}

/**
 * The main mechanic, one visitor-turn: everyone alive inside cleanses
 * raw mana into spendable mana (scaled by count and strength) and
 * accumulates mana poisoning from the room they stand in.
 */
function tickCleansing(state: DioramaState, room: Room): void {
  const party = state.party as Party;
  party.steps += 1;
  const stir = party.stirTicks > 0;
  if (stir) party.stirTicks -= 1;
  // Anti-stall: overstaying draws guild attention and cleansing sours.
  const overstay = party.steps > state.raidPath.length + 5;
  if (overstay) {
    party.guildHeat += 1;
    if (party.guildHeat === 1)
      log(state, 'Guild bells answer yours. Overstaying is being noticed.');
  }
  let total = 0;
  for (const member of party.members) {
    if (!member.alive) continue;
    total += cleansingRate(member, room);
    const resist = 1 - Math.min(0.3, member.strength * 0.03);
    member.exposure =
      Math.round((member.exposure + roomExposure(room) * resist * (stir ? 1.5 : 1)) * 10) / 10;
  }
  if (stir) total *= 2;
  if (overstay) total *= 0.55;
  const moved = transferCleanse(state, total);
  party.cleansed = Math.round((party.cleansed + moved) * 10) / 10;
  if (moved > 0) {
    log(
      state,
      `They cleanse +${moved.toFixed(1)} mana in the ${room.kind} (${state.mana.toFixed(0)} spendable).`,
    );
  }
  // Poisoning thresholds bite individually.
  for (const member of party.members) {
    if (!member.alive) continue;
    const stage = poisoningStage(member);
    if (stage === 'critical') {
      damageMember(state, member, 4, 'mana poisoning');
      party.morale -= 8;
    } else if (stage === 'poisoned') {
      damageMember(state, member, 2, 'mana poisoning');
      party.morale -= 4;
    } else if (stage === 'sick') {
      party.morale -= 1;
    }
  }
  const sick = party.members.filter((m) => m.alive && poisoningStage(m) !== 'clear');
  if (sick.length > 0) {
    log(
      state,
      `Mana poisoning: ${sick.map((m) => `${m.name} ${poisoningStage(m)}`).join(', ')}. Vent them, or let it work.`,
    );
  }
  tickPressure(state);
  maybeSpawnPressure(state, 0.16);
}

function endRaid(state: DioramaState, outcome: RaidOutcome): void {
  const party = state.party as Party;
  state.lastOutcome = outcome;
  const survivors = party.members.filter((m) => m.alive).length;
  const deaths = party.members.length - survivors;
  if (outcome === 'wiped') {
    log(
      state,
      `No one walks out. They cleansed ${party.cleansed.toFixed(1)} and death released ${party.deathReleased.toFixed(1)} mana.`,
    );
    state.reputation = Math.max(-100, state.reputation - 4);
  } else if (outcome === 'fled') {
    state.spared += survivors;
    log(
      state,
      `They run, lungs burning, having cleansed ${party.cleansed.toFixed(1)} mana for you.`,
    );
  } else if (outcome === 'tolled') {
    const toll = 4 + Math.floor(Math.max(0, state.reputation) / 20);
    gainCleansed(state, toll);
    state.spared += survivors;
    log(state, `Coin and cleansed mana change hands at the vault: +${toll} toll.`);
  } else {
    const strength = party.members.filter((m) => m.alive).reduce((s, m) => s + m.strength, 0);
    const coreDamage = 2 + survivors + Math.floor(strength / 4) + (party.boss ? 5 : 0);
    state.coreHp -= coreDamage;
    log(
      state,
      `They reach the Core fast enough and crack it for ${coreDamage}. It holds — barely.`,
    );
  }
  if (party.guildHeat > 0) {
    const penalty = Math.min(10, party.guildHeat * 2);
    state.reputation = Math.max(-100, state.reputation - penalty);
    log(state, `Guild escalation for the overstay: reputation -${penalty}.`);
  }
  if (state.lure === 'mercy' && survivors > 0 && deaths === 0) {
    state.reputation = Math.min(100, state.reputation + 4);
    log(state, 'The mercy lure is remembered kindly. Reputation +4.');
  }
  if (state.request.kind === 'spare' && deaths === 0 && outcome !== 'core' && !state.request.done) {
    state.request.progress = 1;
    state.request.done = true;
    log(state, `Village request complete: ${state.request.text}`);
  }
  if (state.request.kind === 'toll' && outcome === 'tolled' && !state.request.done) {
    state.request.progress = 1;
    state.request.done = true;
    log(state, `Village request complete: ${state.request.text}`);
  }
  if (state.libraryDraws > 0) {
    drawCards(state, Math.min(2, state.libraryDraws));
    log(state, 'The library coughs up a card.');
  }
  state.phase = state.coreHp <= 0 ? 'gameover' : 'choice';
  state.choice = null; // filled by content layer via attachChoice
  if (state.tutorialStep === 2) state.tutorialStep = 3;
}

function partyShouldFlee(state: DioramaState): boolean {
  const party = state.party as Party;
  const alive = party.members.filter((m) => m.alive);
  if (alive.length === 0) return false;
  const hpFraction =
    party.members.reduce((s, m) => s + Math.max(0, m.hp), 0) /
    party.members.reduce((s, m) => s + m.maxHp, 0);
  const avgExposure = alive.reduce((s, m) => s + m.exposure, 0) / alive.length;
  const avgTolerance = alive.reduce((s, m) => s + exposureTolerance(m), 0) / alive.length;
  if (party.boss) return party.morale <= 5 || avgExposure >= avgTolerance + 7;
  return party.morale <= 42 || hpFraction < 0.45 || avgExposure >= avgTolerance + 3.5;
}

/**
 * Advance the raid one room-step. The scene calls this on a timer;
 * tests and the sim call it directly. Cleansing and poisoning tick
 * every step, including stalled steps — keeping them in is income.
 */
export function raidStep(state: DioramaState): ActionResult {
  if (state.phase !== 'raid' || !state.party) {
    return { ok: false, message: 'No raid is walking.' };
  }
  const party = state.party;
  for (const power of Object.keys(state.powers) as PowerId[]) {
    if (state.powers[power] > 0) state.powers[power] -= 1;
  }
  const currentCell = state.raidPath[party.step] ?? state.raidPath[0];
  const currentRoom = currentCell ? roomAt(state, currentCell.x, currentCell.y) : undefined;
  if (party.slow > 0 && currentRoom) {
    party.slow -= 1;
    tickCleansing(state, currentRoom);
    log(state, 'Stuck inside, cleansing and poisoning in equal measure.');
    if (party.members.every((m) => !m.alive)) {
      endRaid(state, 'wiped');
      return { ok: true, message: 'Wiped.' };
    }
    if (partyShouldFlee(state)) {
      endRaid(state, 'fled');
      return { ok: true, message: 'They flee the poisoning.' };
    }
    return { ok: true, message: 'Slowed.' };
  }
  if (party.poison > 0) {
    damageParty(state, party.poison, 'the spores');
    party.poison = Math.max(0, party.poison - 1);
    if (party.members.every((m) => !m.alive)) {
      endRaid(state, 'wiped');
      return { ok: true, message: 'Wiped.' };
    }
  }
  party.step += 1;
  const cell = state.raidPath[party.step];
  if (!cell) {
    endRaid(state, 'core');
    return { ok: true, message: 'Core reached.' };
  }
  const room = roomAt(state, cell.x, cell.y) as Room;
  const scale = 1 + (room.level - 1) * 0.5;
  const key = cellKey(cell.x, cell.y);
  tickCleansing(state, room);
  if (party.members.every((m) => !m.alive)) {
    endRaid(state, 'wiped');
    return { ok: true, message: 'Wiped.' };
  }
  if (room.kind === 'core') {
    if (partyShouldFlee(state)) {
      endRaid(state, 'fled');
      return { ok: true, message: 'Poisoning drives them off the Core.' };
    }
    endRaid(state, 'core');
    return { ok: true, message: 'Core reached.' };
  }
  if (room.kind === 'den') damageParty(state, 7 * scale, 'the den');
  if (room.kind === 'trap' && !state.trapSpent.includes(key)) {
    state.trapSpent.push(key);
    damageParty(state, 8 * scale, 'the trap');
  }
  if (room.kind === 'fungal') {
    damageParty(state, 4 * scale, 'the fungal lung');
    party.poison += 2;
  }
  if (room.kind === 'gate') {
    party.slow += 1;
    log(state, 'The iron gate takes a turn to argue with — cleansing all the while.');
  }
  if (room.kind === 'vault' && !state.vaultTolled) {
    state.vaultTolled = true;
    if (state.reputation >= 10 || party.morale < 65 || state.lure === 'gold') {
      endRaid(state, 'tolled');
      return { ok: true, message: 'Tolled at the vault.' };
    }
    log(state, 'They pocket vault gold and push on, greedier than wise.');
  }
  if (room.kind === 'shrine') {
    state.reputation = Math.min(100, state.reputation + 2);
    for (const m of party.members) {
      if (m.alive) {
        m.hp = Math.min(m.maxHp, m.hp + 2);
        m.exposure = Math.max(0, m.exposure - 1.5);
      }
    }
    log(state, 'The shrine vents their lungs. Reputation rises.');
  }
  if (room.kind === 'library') state.libraryDraws += 1;
  if (room.guardian > 0) damageParty(state, room.guardian * scale, 'the guardian');
  if (room.teeth > 0 && !state.teethSpent.includes(key)) {
    state.teethSpent.push(key);
    damageParty(state, room.teeth * scale, 'the teeth');
  }
  if (room.mutation === 'fire') {
    damageParty(state, 4 * scale, 'the fire');
    party.morale -= 6;
  }
  if (room.mutation === 'frost') {
    damageParty(state, 2 * scale, 'the frost');
    party.slow += 1;
  }
  if (room.mutation === 'spore') party.poison += 3;
  if (room.mutation === 'storm') damageParty(state, 5 * scale, 'the storm');

  if (party.members.every((m) => !m.alive)) {
    endRaid(state, 'wiped');
    return { ok: true, message: 'Wiped.' };
  }
  if (partyShouldFlee(state)) {
    endRaid(state, 'fled');
    return { ok: true, message: 'They flee.' };
  }
  return { ok: true, message: `Party in the ${room.kind}, cleansing.` };
}

export const POWER_DEFS: Record<PowerId, { name: string; cooldown: number; text: string }> = {
  vent: {
    name: 'Vent',
    cooldown: 2,
    text: 'Blow the poison out: exposure -3, keep them cleansing.',
  },
  stir: {
    name: 'Stir',
    cooldown: 2,
    text: 'Churn the raw mana: double cleansing, faster poisoning.',
  },
  slam: {
    name: 'Slam Door',
    cooldown: 3,
    text: 'Stuck a turn inside: more cleansing, more poison.',
  },
  whisper: { name: 'Whisper', cooldown: 3, text: 'Morale cracks. The fearful may run.' },
};

export function usePower(state: DioramaState, power: PowerId): ActionResult {
  if (state.phase !== 'raid' || !state.party)
    return { ok: false, message: 'Powers wake during a raid.' };
  if (state.powers[power] > 0) {
    return {
      ok: false,
      message: `${POWER_DEFS[power].name} needs ${state.powers[power]} more turns.`,
    };
  }
  state.powers[power] = POWER_DEFS[power].cooldown;
  const party = state.party;
  if (power === 'vent') {
    for (const m of party.members) if (m.alive) m.exposure = Math.max(0, m.exposure - 3);
    party.poison = Math.max(0, party.poison - 2);
    party.morale = Math.min(100, party.morale + 6);
    state.personality.merciful += 1;
    log(state, 'VENT. Clean air rushes in; they breathe and keep cleansing.');
  } else if (power === 'stir') {
    party.stirTicks = 2;
    for (const m of party.members) if (m.alive) m.exposure += 1;
    state.personality.strange += 1;
    log(state, 'STIR. The raw mana churns — cleansing doubles, lungs burn.');
    if (partyShouldFlee(state)) endRaid(state, 'fled');
  } else if (power === 'slam') {
    party.slow += 1;
    log(state, 'SLAM. A door that was not there a moment ago.');
  } else {
    party.morale -= 18;
    state.personality.strange += 1;
    log(state, 'The walls whisper their names, correctly.');
    if (partyShouldFlee(state)) endRaid(state, 'fled');
  }
  return { ok: true, message: POWER_DEFS[power].name };
}

export function attachChoice(state: DioramaState, choice: ChoiceCard): void {
  if (state.phase === 'choice') state.choice = choice;
}

export function resolveChoice(state: DioramaState, choiceId: ChoiceId): ActionResult {
  if (state.phase !== 'choice' || !state.lastOutcome) {
    return { ok: false, message: 'No choice is on the table.' };
  }
  const outcome = state.lastOutcome;
  if (choiceId === 'feed') {
    // Feeding stirs raw mana up; it does not mint cleansed mana.
    state.rawMana = Math.min(rawManaCap(state), state.rawMana + 14);
    state.reputation = Math.max(-100, state.reputation - 9);
    state.personality.cruel += 2;
    log(state, 'You feed. Raw mana boils up (+14 raw). The village locks its doors earlier.');
  } else if (choiceId === 'spare') {
    state.reputation = Math.min(100, state.reputation + 8);
    state.personality.merciful += 2;
    state.coreHp = Math.min(state.coreMaxHp, state.coreHp + 1);
    log(state, 'You spare, and mend. Reputation rises; the Core knits +1.');
  } else {
    const gain = 3 + Math.floor(Math.max(0, state.reputation) / 15);
    gainCleansed(state, gain);
    state.reputation = Math.min(100, state.reputation + 3);
    state.personality.greedy += 2;
    if (state.request.kind === 'toll' && !state.request.done) {
      state.request.progress = 1;
      state.request.done = true;
    }
    log(state, `A bargain is struck. +${gain} cleansed mana in tolls and paperwork.`);
  }
  void outcome;
  // Village request reward.
  if (state.request.done) {
    gainCleansed(state, state.request.rewardMana);
    state.reputation = Math.min(100, state.reputation + state.request.rewardRep);
    drawCards(state, 1);
    log(
      state,
      `Village pays for the request: +${state.request.rewardMana} mana, reputation +${state.request.rewardRep}, a card.`,
    );
  }
  const wasBoss = state.raidNumber % 5 === 0;
  state.raidNumber += 1;
  if (wasBoss && state.coreHp > 0) {
    state.depth += 1;
    state.coreMaxHp += 6;
    state.coreHp = Math.min(state.coreMaxHp, state.coreHp + 8);
    log(
      state,
      `Depth ${state.depth}. A new layer lights up; raw mana deepens. Stronger cards enter the deck.`,
    );
    state.deck = [...state.deck, ...buildDeck(state).slice(0, 8)];
  }
  if (state.reputation <= -40) {
    const fine = Math.min(state.mana, 8);
    state.mana = Math.round((state.mana - fine) * 10) / 10;
    log(state, `Guild auditors fine you ${fine} cleansed mana. Maud's handwriting.`);
  }
  // The dungeon exudes raw mana between raids; cleansed mana evaporates if hoarded.
  const refill = 16 + state.depth * 3;
  state.rawMana = Math.min(rawManaCap(state), state.rawMana + refill);
  if (state.mana > 25) {
    const decay = Math.round((state.mana - 25) * 0.15 * 10) / 10;
    state.mana = Math.round((state.mana - decay) * 10) / 10;
    if (decay > 0) log(state, `Hoarded cleansed mana evaporates: -${decay}. Spend it or lose it.`);
  }
  drawCards(state, 2);
  state.party = null;
  state.raidPath = [];
  state.choice = null;
  state.lastOutcome = null;
  state.phase = 'build';
  state.lure = 'none';
  state.touristCooldown = false;
  state.nextParty = makeScout(state);
  state.request = makeRequest(state);
  maybeSpawnPressure(state, 0.55);
  log(
    state,
    `Scouts report raid ${state.raidNumber}: ${state.nextParty.size} visitors, strength ~${state.nextParty.totalStrength}, ${state.nextParty.trait}. Request: ${state.request.text}.`,
  );
  if (state.tutorialStep === 3) state.tutorialStep = 4;
  return { ok: true, message: 'Build again.' };
}

export function personalityLabel(state: DioramaState): string {
  const p = state.personality;
  const entries: Array<[string, number]> = [
    ['cruel', p.cruel],
    ['merciful', p.merciful],
    ['greedy', p.greedy],
    ['strange', p.strange],
  ];
  entries.sort((a, b) => b[1] - a[1]);
  const top = entries[0] as [string, number];
  return top[1] === 0 ? 'unwritten' : top[0];
}

export function villageStage(state: DioramaState): number {
  // 0 tents … 5 guild hall; reputation and raids both grow it.
  const score = state.raidNumber + Math.max(0, state.reputation) / 12;
  return Math.max(0, Math.min(5, Math.floor(score / 3)));
}

export function objective(state: DioramaState): string {
  if (state.phase === 'gameover') return 'The Core is cracked open. Start a new dungeon.';
  if (state.tutorialStep === 0)
    return 'Place rooms until the path glows. Visitors cleanse raw mana into spendable mana.';
  if (state.tutorialStep === 1) return 'Path complete. Scout the party, set a lure, ring the bell.';
  if (state.tutorialStep === 2)
    return 'They cleanse as they walk — and poison. Build mid-raid, Vent or Stir.';
  if (state.tutorialStep === 3) return 'Choose: feed, spare, or bargain.';
  if (state.phase === 'build') {
    if (state.pressure)
      return state.pressure.kind === 'vent'
        ? 'A raw-mana vent is open — click it to collect.'
        : 'A raw-mana leak is hissing — click it to seal.';
    if (state.tourists) return 'Tourists are cleansing. Craft, rearrange, or plan the lure.';
    return previewPath(state).length === 0
      ? 'Reconnect entrance to Core, then ring the bell.'
      : `Scout: ${state.nextParty.size} visitors, strength ~${state.nextParty.totalStrength}${state.nextParty.boss ? ' — BOSS' : ''}. Build, lure, tourists, then ring.`;
  }
  if (state.phase === 'raid')
    return 'Cleansing ticks every step; poisoning too. Spend cleansed mana mid-raid.';
  return 'Choose: feed, spare, or bargain.';
}

// ---- Save v6 (v5 migrates) -------------------------------------------------

export const SAVE_KEY_V6 = 'dungeon-diorama-save-v6';
export const SAVE_KEY_V5 = 'dungeon-diorama-save-v5';
export const LEGACY_SAVE_KEYS = ['dungeon-core-save', 'dungeon-core-save-v4'];

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export function serializeSave(state: DioramaState): string {
  return JSON.stringify(state);
}

export function parseSave(raw: string | null): DioramaState | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Omit<DioramaState, 'version'> & { version: number };
    if (!Array.isArray(parsed.rooms) || !Array.isArray(parsed.hand)) return null;
    if (parsed.version === 5) {
      // Migrate: keep the dungeon, reset mana sensibly into the new economy.
      parsed.version = 6;
      parsed.mana = Math.min(30, Math.max(10, parsed.mana));
      parsed.rawMana = 90;
      parsed.cleansedTotal = 0;
      parsed.deathManaTotal = 0;
      parsed.selectedRoom = null;
      parsed.lure = 'none';
      parsed.tourists = null;
      parsed.touristCooldown = false;
      parsed.pressure = null;
      parsed.powers = { vent: 0, stir: 0, slam: 0, whisper: 0 };
      parsed.phase = 'build';
      parsed.party = null;
      parsed.raidPath = [];
      parsed.choice = null;
      parsed.lastOutcome = null;
      const migrated = parsed as unknown as DioramaState;
      migrated.nextParty = makeScout(migrated);
      migrated.request = makeRequest(migrated);
      log(migrated, 'Save migrated: raw mana fills the dungeon now. Visitors cleanse it.');
      return migrated;
    }
    if (parsed.version !== 6) return null;
    // A raid mid-walk reloads as a build phase: the bell can ring again.
    if (parsed.phase === 'raid') {
      parsed.phase = 'build';
      parsed.party = null;
      parsed.raidPath = [];
    }
    return parsed as DioramaState;
  } catch {
    return null;
  }
}

export function detectLegacySave(storage: StorageLike): string | null {
  for (const key of LEGACY_SAVE_KEYS) {
    const raw = storage.getItem(key);
    if (raw) return raw;
  }
  const probe = storage.getItem('dungeon-core-save-v3');
  return probe ?? null;
}
