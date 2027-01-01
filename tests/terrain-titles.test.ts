import { describe, expect, it } from 'vitest';
import {
  conductLightning,
  emptyTerrain,
  getCell,
  getKind,
  pathCost,
  setCell,
  setTerrain,
  type TerrainCoord,
  type TerrainState,
  type TerrainTickContext,
  terrainDamage,
  tickTerrain,
} from '../src/game/terrain';
import {
  ACHIEVEMENTS,
  activeTitle,
  emptyDeedStats,
  emptyTitles,
  evaluateAchievements,
  evaluateTitles,
  generateLetter,
  setActiveTitle,
  TITLES,
  titleById,
} from '../src/game/titles';
import { mulberry32 } from '../src/util';

/** 4-neighbourhood on one floor; rooms from a "x,z" -> kind map. */
function ctx(rooms: Record<string, string>, rng: () => number = () => 0): TerrainTickContext {
  return {
    roomKindAt: (_floor, x, z) => rooms[`${x},${z}`] ?? null,
    neighbors: (floor, x, z): TerrainCoord[] => [
      { floor, x, z: z - 1 },
      { floor, x: x + 1, z },
      { floor, x, z: z + 1 },
      { floor, x: x - 1, z },
    ],
    rng,
  };
}

const stoneRow = { '0,0': 'chamber', '1,0': 'chamber', '2,0': 'chamber', '3,0': 'chamber' };

describe('terrain cells', () => {
  it('get/set/clear keyed by floor,x,z with intensity clamps', () => {
    const state = emptyTerrain();
    setCell(state, { floor: 0, x: 1, z: 2, kind: 'fire', intensity: 9 });
    setCell(state, { floor: 1, x: 1, z: 2, kind: 'water', intensity: 0 });
    expect(getCell(state, 0, 1, 2)?.intensity).toBe(3);
    expect(getCell(state, 1, 1, 2)?.intensity).toBe(1);
    expect(getKind(state, 0, 9, 9)).toBe('none');
    // Returned cells are copies; mutating one cannot reach the state.
    const copy = getCell(state, 0, 1, 2);
    if (copy) copy.intensity = 1;
    expect(getCell(state, 0, 1, 2)?.intensity).toBe(3);
    expect(JSON.parse(JSON.stringify(state))).toEqual(state);
    setCell(state, { floor: 0, x: 1, z: 2, kind: 'none' });
    expect(getKind(state, 0, 1, 2)).toBe('none');
  });

  it('seeding helpers resolve elemental interactions', () => {
    const state = emptyTerrain();
    setTerrain(state, 0, 0, 0, 'oil', { intensity: 2 });
    expect(setTerrain(state, 0, 0, 0, 'fire')?.kind).toBe('fire');
    expect(getCell(state, 0, 0, 0)?.intensity).toBe(3); // oil feeds it
    setTerrain(state, 0, 1, 0, 'water', { intensity: 2 });
    expect(setTerrain(state, 0, 1, 0, 'fire')?.kind).toBe('steam');
    setTerrain(state, 0, 2, 0, 'lava');
    expect(setTerrain(state, 0, 2, 0, 'water')?.kind).toBe('rubble');
    setTerrain(state, 0, 3, 0, 'water');
    expect(setTerrain(state, 0, 3, 0, 'ice')?.kind).toBe('ice');
    setTerrain(state, 0, 4, 0, 'fire');
    expect(setTerrain(state, 0, 4, 0, 'oil')?.kind).toBe('fire'); // oil on fire ignites
  });

  it('path cost and damage tables', () => {
    expect(pathCost('none')).toBe(1);
    expect(pathCost('fire')).toBeGreaterThan(pathCost('rubble'));
    expect(pathCost('lava')).toBeGreaterThan(pathCost('fire'));
    expect(terrainDamage('lava', 3)).toBeGreaterThan(terrainDamage('fire', 3));
    expect(terrainDamage('fire', 2)).toBeGreaterThan(terrainDamage('steam', 2));
    expect(terrainDamage('water', 3)).toBe(0);
    expect(terrainDamage('fire', 0)).toBe(0);
  });
});

describe('tickTerrain', () => {
  it('fire spreads through oil and fungal rooms, then burns out', () => {
    const state = emptyTerrain();
    setTerrain(state, 0, 0, 0, 'fire');
    setTerrain(state, 0, 1, 0, 'oil', { intensity: 2 });
    const rooms = { '0,0': 'chamber', '1,0': 'chamber', '2,0': 'fungal_cavern' };
    const events = tickTerrain(state, 1, ctx(rooms));
    expect(events.some((e) => e.type === 'ignite' && e.x === 1)).toBe(true);
    expect(getKind(state, 0, 1, 0)).toBe('fire'); // oil consumed
    // The new fire creeps into the fungal room next tick.
    const spread = tickTerrain(state, 1, ctx(rooms));
    expect(spread.some((e) => e.type === 'spread' && e.x === 2)).toBe(true);
    expect(getKind(state, 0, 2, 0)).toBe('fire');
    // Left alone on stone, fire burns out and reports it.
    const lone = emptyTerrain();
    setCell(lone, { floor: 0, x: 0, z: 0, kind: 'fire', intensity: 1, ttl: 2 });
    const burnout = tickTerrain(lone, 3, ctx(stoneRow));
    expect(burnout.some((e) => e.type === 'burnout' && e.kind === 'fire')).toBe(true);
    expect(getKind(lone, 0, 0, 0)).toBe('none');
  });

  it('fire ignites spores easily and damaging cells report damage', () => {
    const state = emptyTerrain();
    setTerrain(state, 0, 0, 0, 'fire');
    setTerrain(state, 0, 1, 0, 'spores');
    const events = tickTerrain(state, 1, ctx(stoneRow));
    expect(getKind(state, 0, 1, 0)).toBe('fire');
    expect(events.some((e) => e.type === 'damage' && (e.amount ?? 0) > 0)).toBe(true);
  });

  it('water extinguishes fire into steam and flows, splitting intensity', () => {
    const state = emptyTerrain();
    setTerrain(state, 0, 0, 0, 'fire');
    setTerrain(state, 0, 1, 0, 'water', { intensity: 2 });
    const events = tickTerrain(state, 1, ctx(stoneRow));
    expect(events.some((e) => e.type === 'steam')).toBe(true);
    expect(getKind(state, 0, 0, 0)).toBe('steam');
    expect(getCell(state, 0, 1, 0)?.intensity).toBe(1); // spent dousing

    const flowing = emptyTerrain();
    setTerrain(flowing, 0, 0, 0, 'water', { intensity: 3 });
    tickTerrain(flowing, 1, ctx(stoneRow));
    const water = flowing.cells.filter((c) => c.kind === 'water');
    expect(water.length).toBeGreaterThan(1); // it flowed somewhere
    expect(water.reduce((sum, c) => sum + c.intensity, 0)).toBe(3); // conserved
    expect(getKind(flowing, 0, 3, 0)).toBe('none'); // one cell per tick
  });

  it('lava plus water makes steam and rubble; lava ignites oil', () => {
    const state = emptyTerrain();
    setTerrain(state, 0, 0, 0, 'lava');
    setTerrain(state, 0, 1, 0, 'water', { intensity: 2 });
    const events = tickTerrain(state, 1, ctx(stoneRow));
    expect(events.some((e) => e.type === 'steam')).toBe(true);
    expect(getKind(state, 0, 0, 0)).toBe('rubble'); // cooled stone
    expect(getKind(state, 0, 1, 0)).toBe('steam');

    const oily = emptyTerrain();
    setTerrain(oily, 0, 0, 0, 'lava');
    setTerrain(oily, 0, 1, 0, 'oil');
    tickTerrain(oily, 1, ctx(stoneRow));
    expect(getKind(oily, 0, 1, 0)).toBe('fire');
  });

  it('ice bridges lava, is walkable, and melts near fire', () => {
    const state = emptyTerrain();
    setTerrain(state, 0, 0, 0, 'lava');
    setTerrain(state, 0, 0, 0, 'ice');
    expect(getKind(state, 0, 0, 0)).toBe('ice');
    setTerrain(state, 0, 1, 0, 'fire');
    const events = tickTerrain(state, 1, ctx(stoneRow));
    expect(events.some((e) => e.type === 'melt' && e.x === 0)).toBe(true);
    expect(getKind(state, 0, 0, 0)).toBe('water');
  });

  it('spores drift into damp rooms but not dry stone', () => {
    const state = emptyTerrain();
    setTerrain(state, 0, 0, 0, 'spores');
    const rooms = { '0,0': 'fungal_cavern', '1,0': 'fungal_cavern', '0,1': 'chamber' };
    tickTerrain(state, 1, ctx(rooms));
    expect(getKind(state, 0, 1, 0)).toBe('spores');
    expect(getKind(state, 0, 0, 1)).toBe('none');
  });

  it('is deterministic given a seeded rng', () => {
    const run = (): TerrainState => {
      const state = emptyTerrain();
      setTerrain(state, 0, 0, 0, 'fire');
      setTerrain(state, 0, 1, 0, 'oil', { intensity: 3 });
      setTerrain(state, 0, 3, 0, 'water', { intensity: 3 });
      setTerrain(state, 0, 2, 1, 'spores');
      const rooms = { ...stoneRow, '2,1': 'fungal_cavern', '1,1': 'fungal_cavern' };
      const rng = mulberry32(42);
      for (let i = 0; i < 6; i++) tickTerrain(state, 0.5, ctx(rooms, rng));
      return state;
    };
    expect(run()).toEqual(run());
  });
});

describe('conductLightning', () => {
  it('chains through connected water only', () => {
    const state = emptyTerrain();
    setTerrain(state, 0, 0, 0, 'water');
    setTerrain(state, 0, 1, 0, 'water');
    setTerrain(state, 0, 2, 0, 'water');
    setTerrain(state, 0, 2, 1, 'water');
    setTerrain(state, 0, 5, 5, 'water'); // separate puddle
    setTerrain(state, 0, 3, 0, 'oil'); // oil does not conduct
    const hit = conductLightning(state, 0, 0, 0);
    expect(hit).toHaveLength(4);
    expect(hit).toContainEqual({ floor: 0, x: 2, z: 1 });
    expect(hit).not.toContainEqual({ floor: 0, x: 5, z: 5 });
    expect(conductLightning(state, 0, 3, 0)).toEqual([]); // striking oil
    expect(conductLightning(state, 0, 9, 9)).toEqual([]); // striking stone
  });
});

describe('titles and achievements', () => {
  it('catalogs are big enough and ids unique', () => {
    expect(TITLES.length).toBeGreaterThanOrEqual(14);
    expect(ACHIEVEMENTS.length).toBeGreaterThanOrEqual(12);
    expect(new Set(TITLES.map((t) => t.id)).size).toBe(TITLES.length);
    expect(new Set(ACHIEVEMENTS.map((a) => a.id)).size).toBe(ACHIEVEMENTS.length);
    expect(titleById('toll_taker')?.epithet).toBe('the Toll-Taker');
    expect(titleById('mauds_headache')?.epithet).toBe("Maud's Headache");
  });

  it('titles trigger on deeds and not before', () => {
    const state = emptyTitles();
    expect(evaluateTitles(state, emptyDeedStats(), 0)).toEqual([]);
    expect(activeTitle(state)).toBeNull();
    const newly = evaluateTitles(state, { kills: 1, tollIncome: 150 }, 10);
    expect(newly).toContain('one_under_the_hill');
    expect(newly).toContain('toll_taker');
    expect(newly).not.toContain('account_opener');
    expect(state.earned.find((e) => e.id === 'toll_taker')?.at).toBe(10);
    expect(activeTitle(state)?.id).toBe('one_under_the_hill'); // first worn
    expect(setActiveTitle(state, 'toll_taker')).toBe(true);
    expect(activeTitle(state)?.epithet).toBe('the Toll-Taker');
    expect(setActiveTitle(state, 'account_opener')).toBe(false); // unearned
  });

  it('evaluateTitles is idempotent and state stays JSON-safe', () => {
    const state = emptyTitles();
    const stats = { kills: 25, sporeKills: 6, floors: 3, dungeonLevel: 5 };
    const first = evaluateTitles(state, stats, 100);
    expect(first).toContain('mauds_headache');
    expect(first).toContain('mushroom_room');
    expect(evaluateTitles(state, stats, 200)).toEqual([]);
    expect(JSON.parse(JSON.stringify(state))).toEqual(state);
  });

  it('achievements track progress and earn once', () => {
    const state = emptyTitles();
    const audit = ACHIEVEMENTS.find((a) => a.id === 'audit_trigger');
    expect(audit?.hint).toContain('20');
    expect(audit?.progress(emptyDeedStats({ kills: 7 }))).toEqual({ current: 7, target: 20 });
    expect(audit?.check(emptyDeedStats({ kills: 7 }))).toBe(false);
    const newly = evaluateAchievements(state, { kills: 20 }, 5);
    expect(newly).toContain('first_blood');
    expect(newly).toContain('audit_trigger');
    expect(evaluateAchievements(state, { kills: 20 }, 6)).toEqual([]);
  });
});

describe('generateLetter', () => {
  it('letters reference the title and context, deterministically', () => {
    for (let seed = 0; seed < 20; seed++) {
      const letter = generateLetter(mulberry32(seed), {
        title: 'the Toll-Taker',
        villageName: 'Emberford',
        nemesisName: 'Captain Brandt',
        recentDeed: 'charged us twice',
        roomName: 'the toll hall',
      });
      expect(letter.body).toContain('the Toll-Taker');
      expect(letter.subject.length).toBeGreaterThan(0);
    }
    const a = generateLetter(mulberry32(7), { title: "Maud's Headache" });
    const b = generateLetter(mulberry32(7), { title: "Maud's Headache" });
    expect(a).toEqual(b);
    expect(a.body).toContain("Maud's Headache");
    // Defaults still produce a letter naming the hill.
    expect(generateLetter(mulberry32(1)).body).toContain('the One Under the Hill');
  });
});
