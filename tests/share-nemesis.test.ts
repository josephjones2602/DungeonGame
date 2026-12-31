import { describe, expect, it } from 'vitest';
import {
  countermeasuresFor,
  createNemesis,
  nemesisDialogue,
  nemesisPower,
  onNemesisRaidOutcome,
  recordGrudge,
  shouldRaid,
  topGrudge,
} from '../src/game/nemesis';
import {
  challengeDungeon,
  decodeRaidResult,
  decodeSharedDungeon,
  encodeRaidResult,
  encodeSharedDungeon,
  parseRaidResultHash,
  parseShareHash,
  raidResultLink,
  type SharedDungeon,
  shareLink,
} from '../src/game/share';
import { mulberry32 } from '../src/util';

const sample: SharedDungeon = {
  v: 1,
  name: 'The Sunken Maw — épreuve',
  seed: 424242,
  dungeonLevel: 6,
  reputation: -35,
  rooms: [
    { kind: 'entrance', x: 0, z: 0, floor: 0, cells: [{ x: 0, z: 0 }], traps: 0 },
    {
      kind: 'trap_room',
      x: 0,
      z: 1,
      floor: 0,
      cells: [
        { x: 0, z: 1 },
        { x: 1, z: 1 },
        { x: 1, z: 2 },
      ],
      traps: 2,
      isBossRoom: false,
    },
    {
      kind: 'torchlit_hall',
      x: 0,
      z: 3,
      floor: 0,
      cells: [
        { x: 0, z: 3 },
        { x: -1, z: 3 },
        { x: -1, z: 4 },
        { x: 0, z: 4 },
      ],
      traps: 1,
      isBossRoom: true,
      bossTheme: 'ember',
      stairToFloor: 1,
    },
    {
      kind: 'core_chamber',
      x: 0,
      z: 5,
      floor: 1,
      cells: [
        { x: 0, z: 5 },
        { x: 1, z: 5 },
      ],
      traps: 0,
    },
  ],
  monsters: [
    { species: 'spider', roomIndex: 1, level: 5 },
    { species: 'gargoyle', roomIndex: 2, level: 8, name: 'Old Brass' },
    { species: 'slime', roomIndex: 3 },
  ],
  coreRoomIndex: 3,
  discoveredElements: ['iron', 'bone', 'explosive_spore'],
};

describe('share codec', () => {
  it('round-trips a dungeon exactly, optionals and unicode included', () => {
    const encoded = encodeSharedDungeon(sample);
    expect(encoded).toMatch(/^d1\.[A-Za-z0-9_-]+$/);
    expect(decodeSharedDungeon(encoded)).toEqual(sample);
  });

  it('round-trips a dungeon with no optional fields', () => {
    const bare: SharedDungeon = {
      v: 1,
      name: 'Bare',
      seed: -7,
      dungeonLevel: 1,
      reputation: 0,
      rooms: [{ kind: 'core_chamber', x: 0, z: 0, floor: 0, cells: [{ x: 0, z: 0 }], traps: 0 }],
      monsters: [],
      coreRoomIndex: 0,
    };
    expect(decodeSharedDungeon(encodeSharedDungeon(bare))).toEqual(bare);
  });

  it('returns null on garbage instead of throwing', () => {
    const encoded = encodeSharedDungeon(sample);
    for (const garbage of [
      '',
      'not a dungeon!!!',
      'd1.',
      'd1.!!!',
      'd1.a',
      `d2.${encoded.slice(3)}`,
      `r1.${encoded.slice(3)}`,
      encoded.slice(0, -6),
      `${encoded}${'x'.repeat(20000)}`,
      `d1.${'A'.repeat(20000)}`,
    ]) {
      expect(decodeSharedDungeon(garbage)).toBeNull();
    }
  });

  it('builds and parses share links', () => {
    const link = shareLink('https://example.github.io/DungeonGame/#old=1', sample);
    expect(link.startsWith('https://example.github.io/DungeonGame/#raid=d1.')).toBe(true);
    const parsed = parseShareHash(link);
    expect(parsed).not.toBeNull();
    expect(decodeSharedDungeon(parsed as string)).toEqual(sample);
    expect(parseShareHash(`#raid=${encodeSharedDungeon(sample)}`)).toBe(
      encodeSharedDungeon(sample),
    );
    expect(parseShareHash('#other=1')).toBeNull();
    expect(parseShareHash('')).toBeNull();
  });

  it('round-trips raid result links', () => {
    const result = {
      dungeonName: 'The Sunken Maw',
      outcome: 'party_wiped' as const,
      kills: 4,
      timeSec: 312.5,
      adventurerName: 'Mira the Twice-Bitten',
    };
    const link = raidResultLink('https://example.github.io/DungeonGame/', result);
    expect(link).toContain('#result=r1.');
    expect(parseRaidResultHash(link)).toEqual(result);
    expect(decodeRaidResult(encodeRaidResult(result))).toEqual(result);
    expect(parseRaidResultHash('#result=garbage')).toBeNull();
    expect(parseRaidResultHash('#raid=d1.abc')).toBeNull();
  });
});

describe('challengeDungeon', () => {
  it('is deterministic per seed and level', () => {
    expect(challengeDungeon(1337, 5)).toEqual(challengeDungeon(1337, 5));
    expect(challengeDungeon(1337, 5)).not.toEqual(challengeDungeon(1338, 5));
    expect(challengeDungeon(1337, 5)).not.toEqual(challengeDungeon(1337, 6));
  });

  it('has entrance, boss room, deepest core, monsters, and no overlapping cells', () => {
    for (const level of [1, 3, 8, 20]) {
      const dungeon = challengeDungeon(99, level);
      expect(dungeon.rooms[0].kind).toBe('entrance');
      const bossIndex = dungeon.rooms.findIndex((r) => r.isBossRoom);
      expect(bossIndex).toBe(dungeon.rooms.length - 2);
      expect(dungeon.rooms[bossIndex].bossTheme).toBeTruthy();
      expect(dungeon.coreRoomIndex).toBe(dungeon.rooms.length - 1);
      const core = dungeon.rooms[dungeon.coreRoomIndex];
      expect(core.kind).toBe('core_chamber');
      const coreDist = Math.abs(core.x) + Math.abs(core.z);
      for (const room of dungeon.rooms.slice(0, -1)) {
        expect(Math.abs(room.x) + Math.abs(room.z)).toBeLessThanOrEqual(coreDist);
      }
      // Boss monster guards the boss room.
      expect(dungeon.monsters.some((m) => m.roomIndex === bossIndex && m.name)).toBe(true);
      const seen = new Set<string>();
      for (const room of dungeon.rooms) {
        expect(room.cells.length).toBeGreaterThanOrEqual(room.kind === 'entrance' ? 1 : 2);
        for (const cell of room.cells) {
          const key = `${cell.x},${cell.z}`;
          expect(seen.has(key)).toBe(false);
          seen.add(key);
        }
      }
    }
  });

  it('encodes to a sane link size and round-trips', () => {
    for (const level of [1, 10, 20]) {
      const dungeon = challengeDungeon(20261230, level);
      const encoded = encodeSharedDungeon(dungeon);
      expect(encoded.length).toBeLessThan(2000);
      expect(decodeSharedDungeon(encoded)).toEqual(dungeon);
    }
  });
});

describe('nemesis', () => {
  it('creates deterministically, and a survivor starts with one escape', () => {
    const a = createNemesis(mulberry32(7));
    const b = createNemesis(mulberry32(7));
    expect(a).toEqual(b);
    expect(a.status).toBe('active');
    expect(a.raids).toBe(0);
    const survivor = createNemesis(mulberry32(7), 'Mira');
    expect(survivor.name).toBe('Mira');
    expect(survivor.raids).toBe(1);
    expect(survivor.escapes).toBe(1);
  });

  it('remembers grudges, normalized, without mutating the input', () => {
    let state = createNemesis(mulberry32(3), 'Mira');
    const before = structuredClone(state);
    state = recordGrudge(state, 'Trap');
    state = recordGrudge(state, 'trap');
    state = recordGrudge(state, 'Spore Priest');
    state = recordGrudge(state, '   ');
    expect(before.grudges).toEqual([]);
    expect(state.grudges).toEqual([
      { cause: 'trap', count: 2 },
      { cause: 'spore_priest', count: 1 },
    ]);
    expect(topGrudge(state)).toEqual({ cause: 'trap', count: 2 });
    expect(topGrudge(createNemesis(mulberry32(3)))).toBeNull();
  });

  it('levels and gears up on escape, and power grows', () => {
    let state = createNemesis(mulberry32(11), 'Mira');
    const startPower = nemesisPower(state);
    state = recordGrudge(state, 'spider');
    state = onNemesisRaidOutcome(state, 'escaped', 1000);
    expect(state.level).toBe(2);
    expect(state.gearTier).toBe(1);
    expect(state.escapes).toBe(2);
    expect(state.raids).toBe(2);
    expect(state.lastSeenAt).toBe(1000);
    expect(state.nextRaidAfter).toBe(1600);
    const grown = nemesisPower(state);
    expect(grown.threat).toBeGreaterThan(startPower.threat);
    expect(grown.hp).toBeGreaterThan(startPower.hp);
    expect(grown.damage).toBeGreaterThan(startPower.damage);
  });

  it('wounded survivors recover longer without leveling', () => {
    const state = createNemesis(mulberry32(11), 'Mira');
    const wounded = onNemesisRaidOutcome(state, 'wounded', 500);
    expect(wounded.status).toBe('active');
    expect(wounded.level).toBe(state.level);
    expect(wounded.gearTier).toBe(state.gearTier);
    expect(wounded.escapes).toBe(state.escapes + 1);
    expect(wounded.nextRaidAfter).toBe(1700);
  });

  it('terminal outcomes end the lifecycle and further outcomes are no-ops', () => {
    const base = createNemesis(mulberry32(5), 'Mira');
    for (const [outcome, status] of [
      ['killed', 'dead'],
      ['converted', 'converted'],
      ['champion', 'champion'],
    ] as const) {
      const ended = onNemesisRaidOutcome(base, outcome, 900);
      expect(ended.status).toBe(status);
      expect(ended.nextRaidAfter).toBeNull();
      expect(shouldRaid(ended, 999999, 20)).toBe(false);
      expect(onNemesisRaidOutcome(ended, 'escaped', 1000)).toEqual(ended);
    }
    const champion = onNemesisRaidOutcome(base, 'champion', 900);
    expect(champion.level).toBe(base.level + 2);
  });

  it('shouldRaid respects cooldown and dungeon level', () => {
    let state = createNemesis(mulberry32(9), 'Mira');
    expect(shouldRaid(state, 0, 1)).toBe(true);
    state = onNemesisRaidOutcome(state, 'escaped', 0);
    state = onNemesisRaidOutcome(state, 'escaped', 600);
    state = onNemesisRaidOutcome(state, 'escaped', 1200);
    expect(state.level).toBe(4);
    expect(shouldRaid(state, 1799, 5)).toBe(false);
    expect(shouldRaid(state, 1800, 1)).toBe(false);
    expect(shouldRaid(state, 1800, 2)).toBe(true);
  });

  it('dialogue mentions the top grudge and is deterministic', () => {
    let state = createNemesis(mulberry32(13), 'Mira');
    state = recordGrudge(recordGrudge(state, 'spider'), 'spider');
    state = recordGrudge(state, 'trap');
    for (const situation of ['arrival', 'taunt', 'wounded', 'fleeing', 'victory'] as const) {
      const line = nemesisDialogue(state, situation);
      expect(line.toLowerCase()).toContain('spider');
      expect(nemesisDialogue(state, situation)).toBe(line);
    }
    const fresh = createNemesis(mulberry32(13));
    expect(nemesisDialogue(fresh, 'arrival').length).toBeGreaterThan(0);
  });

  it('brings countermeasures against top grudges', () => {
    let state = createNemesis(mulberry32(17), 'Mira');
    expect(countermeasuresFor(state)).toEqual([]);
    state = recordGrudge(recordGrudge(state, 'trap'), 'trap');
    state = recordGrudge(state, 'skeleton');
    state = recordGrudge(state, 'fire');
    const gear = countermeasuresFor(state);
    expect(gear).toContain('trap kit');
    expect(gear).toContain('holy water');
    expect(gear.length).toBeLessThanOrEqual(4);
    const weird = recordGrudge(createNemesis(mulberry32(17)), 'singing mushrooms');
    expect(countermeasuresFor(weird)).toEqual(['singing mushrooms ward']);
  });

  it('state stays JSON-safe through the lifecycle', () => {
    let state = createNemesis(mulberry32(19), 'Mira');
    state = recordGrudge(state, 'boss');
    state = onNemesisRaidOutcome(state, 'killed', 42);
    expect(JSON.parse(JSON.stringify(state))).toEqual(state);
  });
});
