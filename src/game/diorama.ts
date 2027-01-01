/**
 * The Diorama Dungeon — phase engine.
 *
 * One loop, no locomotion: BUILD (play cards onto a tabletop grid,
 * party path preview always visible) → RING THE BELL (raid: the party
 * walks the previewed path, rooms act, three powers intervene) →
 * CHOICE (a storylet card: feed / spare / bargain) → BUILD again.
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
export type PowerId = 'slam' | 'whisper' | 'surge';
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
    text: 'Plain stone. Parties hurry through — and pay a little toll of mana.',
  },
  den: {
    id: 'den',
    kind: 'room',
    roomKind: 'den',
    name: 'Monster Den',
    cost: 10,
    text: 'Something lives here. It bites for 5 each visit.',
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
    text: 'Gold smell. Parties detour here and pay toll — or take the bait.',
  },
  fungal: {
    id: 'fungal',
    kind: 'room',
    roomKind: 'fungal',
    name: 'Fungal Lung',
    cost: 8,
    text: 'Spores: 3 damage and poison that keeps working.',
  },
  shrine: {
    id: 'shrine',
    kind: 'room',
    roomKind: 'shrine',
    name: 'Shrine',
    cost: 8,
    text: 'A quiet room. Reputation rises; the merciful are healed a little.',
  },
  library: {
    id: 'library',
    kind: 'room',
    roomKind: 'library',
    name: 'Library',
    cost: 9,
    text: 'Old paper. Draw a card after each raid that passes through.',
  },
  gate: {
    id: 'gate',
    kind: 'room',
    roomKind: 'gate',
    name: 'Iron Gate',
    cost: 7,
    text: 'Slows a party for a turn under whatever else lives here.',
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
  version: 5;
  seed: number;
  rngState: number;
  phase: Phase;
  mana: number;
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
  surgeArmed: boolean;
  trapSpent: string[];
  teethSpent: string[];
  vaultTolled: boolean;
}

export interface ActionResult {
  ok: boolean;
  message: string;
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
    version: 5,
    seed,
    rngState: seed | 0 || 1337,
    phase: 'build',
    mana: 34,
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
    party: null,
    raidPath: [],
    powers: { slam: 0, whisper: 0, surge: 0 },
    choice: null,
    lastOutcome: null,
    personality: { cruel: 0, merciful: 0, greedy: 0, strange: 0 },
    graveyard: [],
    kills: 0,
    spared: 0,
    log: ['The table is set. The village pretends not to watch.'],
    tutorialStep: 0,
    libraryDraws: 0,
    surgeArmed: false,
    trapSpent: [],
    teethSpent: [],
    vaultTolled: false,
  };
  state.deck = buildDeck(state);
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
  if (!def || state.phase !== 'build') return [];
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
  if (state.phase !== 'build') return { ok: false, message: 'Cards wait for the build phase.' };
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
  if (state.phase !== 'build') return { ok: false, message: 'The bell has rung. Build later.' };
  const cardId = state.hand[handIndex];
  const def = cardId ? CARD_DEFS[cardId] : undefined;
  if (!def) return { ok: false, message: 'No such card.' };
  if (state.mana < def.cost) {
    return { ok: false, message: `Need ${def.cost - state.mana} more mana for ${def.name}.` };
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
  if (state.phase !== 'build') return { ok: false, message: 'Delving waits for quiet.' };
  if (state.mana < 5) return { ok: false, message: 'Delving costs 5 mana.' };
  if (state.hand.length >= 7)
    return { ok: false, message: 'Your hand is full (7). Play something.' };
  state.mana -= 5;
  const drawn = drawCards(state, 1);
  return { ok: true, message: `Drew ${CARD_DEFS[drawn[0] as string]?.name ?? 'a card'}.` };
}

function makeParty(state: DioramaState): Party {
  const boss = state.raidNumber % 5 === 0;
  const size = boss ? 5 : 3 + Math.floor(nextRandom(state) * 3);
  const hpBase = 7 + Math.round(state.raidNumber * 1.6) + state.depth * 7 + (boss ? 14 : 0);
  const members: Adventurer[] = [];
  const usedNames = new Set<string>();
  for (let i = 0; i < size; i++) {
    let name = FIRST_NAMES[Math.floor(nextRandom(state) * FIRST_NAMES.length)] as string;
    while (usedNames.has(name)) {
      name = FIRST_NAMES[Math.floor(nextRandom(state) * FIRST_NAMES.length)] as string;
    }
    usedNames.add(name);
    const hp = hpBase + Math.floor(nextRandom(state) * 6) - 2;
    members.push({
      name,
      role: ROLES[Math.floor(nextRandom(state) * ROLES.length)] as string,
      hp,
      maxHp: hp,
      alive: true,
      color: COLORS[i % COLORS.length] as string,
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
  return { members, step: 0, morale: 100, poison: 0, slow: 0, boss, leaderName };
}

export function ringBell(state: DioramaState): ActionResult {
  if (state.phase !== 'build')
    return { ok: false, message: 'The bell only rings in the build phase.' };
  const path = previewPath(state);
  if (path.length === 0) {
    return { ok: false, message: 'No path from entrance to Core. The party would just knock.' };
  }
  state.phase = 'raid';
  state.raidPath = path;
  state.party = makeParty(state);
  state.powers = { slam: 0, whisper: 0, surge: 0 };
  state.trapSpent = [];
  state.teethSpent = [];
  state.vaultTolled = false;
  state.libraryDraws = 0;
  state.surgeArmed = false;
  if (state.tutorialStep === 1) state.tutorialStep = 2;
  log(
    state,
    state.party.boss
      ? `The bell. ${state.party.leaderName} has come in person.`
      : `The bell. ${state.party.members.length} boots on your stone, led by ${state.party.leaderName}.`,
  );
  return { ok: true, message: `Raid ${state.raidNumber} begins.` };
}

function damageParty(state: DioramaState, amount: number, source: string): void {
  const party = state.party;
  if (!party || amount <= 0) return;
  const alive = party.members.filter((m) => m.alive);
  if (alive.length === 0) return;
  // The brave walk first: damage lands front-to-back.
  let remaining = Math.round(amount * (state.surgeArmed ? 2 : 1));
  if (state.surgeArmed && remaining > 0) {
    state.surgeArmed = false;
    log(state, 'Surge! The room hits twice as hard.');
  }
  for (const member of alive) {
    if (remaining <= 0) break;
    const dealt = Math.min(member.hp, remaining);
    member.hp -= dealt;
    remaining -= dealt;
    if (member.hp <= 0 && member.alive) {
      member.alive = false;
      state.kills += 1;
      state.graveyard.push(member.name);
      party.morale -= 22;
      log(state, `${member.name} the ${member.role} dies to ${source}. The table keeps the name.`);
    }
  }
  party.morale -= Math.round(amount * 1.6);
}

function endRaid(state: DioramaState, outcome: RaidOutcome): void {
  const party = state.party as Party;
  state.lastOutcome = outcome;
  const survivors = party.members.filter((m) => m.alive).length;
  let manaGain = 0;
  if (outcome === 'wiped') {
    manaGain = 12 + state.raidNumber;
    log(state, `No one walks out. The dungeon drinks ${manaGain} mana.`);
  } else if (outcome === 'fled') {
    manaGain = 7 + state.raidNumber;
    state.spared += survivors;
    log(state, `They run, and tell it right. ${manaGain} mana in dropped gear and fear.`);
  } else if (outcome === 'tolled') {
    manaGain = 9 + state.raidNumber;
    state.spared += survivors;
    log(state, `Coin changes hands at the vault. ${manaGain} mana, no blood.`);
  } else {
    const coreDamage = 2 + survivors + (party.boss ? 5 : 0);
    state.coreHp -= coreDamage;
    manaGain = 6;
    log(state, `They reach the Core and crack it for ${coreDamage}. It holds — barely.`);
  }
  state.mana += manaGain;
  if (state.libraryDraws > 0) {
    drawCards(state, Math.min(2, state.libraryDraws));
    log(state, 'The library coughs up a card.');
  }
  state.phase = state.coreHp <= 0 ? 'gameover' : 'choice';
  state.choice = null; // filled by content layer via attachChoice
  if (state.tutorialStep === 2) state.tutorialStep = 3;
}

/**
 * Advance the raid one room-step. The scene calls this on a timer;
 * tests and the sim call it directly. Returns narration lines added.
 */
export function raidStep(state: DioramaState): ActionResult {
  if (state.phase !== 'raid' || !state.party) {
    return { ok: false, message: 'No raid is walking.' };
  }
  const party = state.party;
  for (const power of Object.keys(state.powers) as PowerId[]) {
    if (state.powers[power] > 0) state.powers[power] -= 1;
  }
  if (party.poison > 0) {
    damageParty(state, party.poison, 'the spores');
    party.poison = Math.max(0, party.poison - 1);
  }
  if (party.members.every((m) => !m.alive)) {
    endRaid(state, 'wiped');
    return { ok: true, message: 'Wiped.' };
  }
  if (party.slow > 0) {
    party.slow -= 1;
    log(state, 'The party is stuck, working at the door.');
    return { ok: true, message: 'Slowed.' };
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
  if (room.kind === 'core') {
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
    log(state, 'The iron gate takes a turn to argue with.');
  }
  if (room.kind === 'vault' && !state.vaultTolled) {
    state.vaultTolled = true;
    if (state.reputation >= 10 || party.morale < 55) {
      endRaid(state, 'tolled');
      return { ok: true, message: 'Tolled at the vault.' };
    }
    state.mana += 4;
    log(state, 'They pocket vault gold and push on, greedier than wise.');
  }
  if (room.kind === 'shrine') {
    state.reputation = Math.min(100, state.reputation + 2);
    for (const m of party.members) if (m.alive) m.hp = Math.min(m.maxHp, m.hp + 2);
    log(state, 'The shrine quiets them. Reputation rises.');
  }
  if (room.kind === 'library') state.libraryDraws += 1;
  if (room.kind === 'corridor') state.mana += 1;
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
  const hpFraction =
    party.members.reduce((s, m) => s + Math.max(0, m.hp), 0) /
    party.members.reduce((s, m) => s + m.maxHp, 0);
  if (!party.boss && (party.morale <= 42 || hpFraction < 0.45)) {
    endRaid(state, 'fled');
    return { ok: true, message: 'They flee.' };
  }
  if (party.boss && party.morale <= 5) {
    endRaid(state, 'fled');
    return { ok: true, message: 'Even the Named retreats.' };
  }
  return { ok: true, message: `Party in the ${room.kind}.` };
}

export const POWER_DEFS: Record<PowerId, { name: string; cooldown: number; text: string }> = {
  slam: { name: 'Slam Door', cooldown: 3, text: 'The party is stuck a turn where it stands.' },
  whisper: { name: 'Whisper', cooldown: 4, text: 'Morale cracks. The fearful may run.' },
  surge: { name: 'Surge', cooldown: 4, text: 'The next room hits twice as hard.' },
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
  if (power === 'slam') {
    party.slow += 1;
    log(state, 'SLAM. A door that was not there a moment ago.');
  } else if (power === 'whisper') {
    party.morale -= 18;
    state.personality.strange += 1;
    log(state, 'The walls whisper their names, correctly.');
    if (!party.boss && party.morale <= 42) endRaid(state, 'fled');
  } else {
    state.surgeArmed = true;
    log(state, 'Mana gathers in the stone. The next room will surge.');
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
    const gain = outcome === 'wiped' ? 8 : 4;
    state.mana += gain;
    state.reputation = Math.max(-100, state.reputation - 12);
    state.personality.cruel += 2;
    log(state, `You feed. +${gain} mana. The village locks its doors earlier now.`);
  } else if (choiceId === 'spare') {
    state.reputation = Math.min(100, state.reputation + 8);
    state.personality.merciful += 2;
    state.coreHp = Math.min(state.coreMaxHp, state.coreHp + 1);
    log(state, 'You spare, and mend. Reputation rises; the Core knits +1.');
  } else {
    const gain = 4 + Math.floor(Math.max(0, state.reputation) / 15);
    state.mana += gain;
    state.reputation = Math.min(100, state.reputation + 3);
    state.personality.greedy += 2;
    log(state, `A bargain is struck. +${gain} mana in tolls, tribute, and paperwork.`);
  }
  const wasBoss = state.raidNumber % 5 === 0;
  state.raidNumber += 1;
  if (wasBoss && state.coreHp > 0) {
    state.depth += 1;
    state.coreMaxHp += 6;
    state.coreHp = Math.min(state.coreMaxHp, state.coreHp + 8);
    log(
      state,
      `Depth ${state.depth}. A new layer of the diorama lights up. Stronger cards enter the deck.`,
    );
    state.deck = [...state.deck, ...buildDeck(state).slice(0, 8)];
  }
  // Guild immune response: a hated dungeon pays fines and scrutiny.
  if (state.reputation <= -40) {
    const fine = Math.min(state.mana, 8);
    state.mana -= fine;
    log(state, `Guild auditors fine you ${fine} mana. Maud's handwriting.`);
  }
  // Village symbiosis: a liked dungeon earns tourist tolls between raids.
  if (state.reputation >= 20) {
    const toll = Math.min(3, Math.floor(state.reputation / 20));
    state.mana += toll;
    log(state, `Tourists pay ${toll} mana to peer in from the entrance.`);
  }
  drawCards(state, 2);
  state.party = null;
  state.raidPath = [];
  state.choice = null;
  state.lastOutcome = null;
  state.phase = 'build';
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
  if (state.tutorialStep === 0) return 'Place rooms until the glowing path joins entrance to Core.';
  if (state.tutorialStep === 1) return 'Path complete. Ring the bell when ready.';
  if (state.tutorialStep === 2) return 'Watch them walk. Powers are on the table edge.';
  if (state.tutorialStep === 3) return 'Choose: feed, spare, or bargain.';
  if (state.phase === 'build') {
    return previewPath(state).length === 0
      ? 'Reconnect entrance to Core, then ring the bell.'
      : `Build, then ring the bell for raid ${state.raidNumber}${state.raidNumber % 5 === 0 ? ' — a boss comes' : ''}.`;
  }
  if (state.phase === 'raid')
    return 'They walk the previewed path. Intervene, or let the rooms work.';
  return 'Choose: feed, spare, or bargain.';
}

// ---- Save v5 ---------------------------------------------------------------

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
    const parsed = JSON.parse(raw) as DioramaState;
    if (parsed.version !== 5 || !Array.isArray(parsed.rooms) || !Array.isArray(parsed.hand)) {
      return null;
    }
    // A raid mid-walk reloads as a build phase: the bell can ring again.
    if (parsed.phase === 'raid') {
      parsed.phase = 'build';
      parsed.party = null;
      parsed.raidPath = [];
    }
    return parsed;
  } catch {
    return null;
  }
}

export function detectLegacySave(storage: StorageLike): string | null {
  for (const key of LEGACY_SAVE_KEYS) {
    const raw = storage.getItem(key);
    if (raw) return raw;
  }
  // Any older key shape from the in-dungeon era.
  const probe = storage.getItem('dungeon-core-save-v3');
  return probe ?? null;
}
