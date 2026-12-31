/**
 * Wall-click digging parity, Core furthest-wall mount, flicker guards.
 * Joseph's VR playtest: walls weren't clickable (floor plates + low
 * ghosts only), transparent overlays flickered, Core floated at a
 * fixed north offset instead of attaching to the furthest wall.
 */
import { describe, expect, it } from 'vitest';
import { createGameEngine } from '../src/game/engine';
import type { Room } from '../src/game/types';
import { cellDistancesFromEntrance, computeCoreMount } from '../src/scene/coreMount';
import { ghostVisualState, wallHoverLabel } from '../src/scene/editAffordances';
import { computeWallTargets, wallGhostKey } from '../src/scene/wallTargets';
import { fixtureCharacter, fixtureStorylet } from './helpers';

function room(partial: Partial<Room> & Pick<Room, 'id' | 'kind' | 'x' | 'z'>): Room {
  return {
    name: partial.id,
    floor: 0,
    cells: [{ x: partial.x, z: partial.z }],
    level: 1,
    tags: [],
    locked: false,
    status: 'ready',
    buildRemaining: 0,
    buildTotal: 0,
    traps: 0,
    ...partial,
  } as Room;
}

const entrance = room({ id: 'entrance', kind: 'entrance', x: 0, z: -2 });
const tunnel = room({ id: 'tunnel', kind: 'starter_tunnel', x: 0, z: -1 });
const core = room({ id: 'core', kind: 'core_chamber', x: 0, z: 0 });

describe('wall dig targets', () => {
  it('every exterior wall of the core chamber is a full-height dig target', () => {
    const rooms = [entrance, tunnel, core];
    const candidates = [
      { x: 0, z: 1, floor: 0 },
      { x: 1, z: 0, floor: 0 },
      { x: -1, z: 0, floor: 0 },
      { x: 1, z: -1, floor: 0 },
      { x: -1, z: -1, floor: 0 },
      { x: 1, z: -2, floor: 0 },
      { x: -1, z: -2, floor: 0 },
      { x: 0, z: -3, floor: 0 },
    ];
    const walls = computeWallTargets(rooms, candidates, 0, 0);
    const coreWalls = walls.filter((w) => w.roomId === 'core');
    // North is a door to the tunnel (skipped); S/E/W dig.
    expect(coreWalls.map((w) => [w.dirX, w.dirZ]).sort()).toEqual([
      [-1, 0],
      [0, 1],
      [1, 0],
    ]);
    for (const wall of coreWalls) {
      expect(wall.kind).toBe('dig');
      expect(wall.size.h).toBeCloseTo(4.5);
      expect(Math.max(wall.size.w, wall.size.d)).toBe(6);
      expect(wallGhostKey(wall)).toBe(`0:${wall.targetX},${wall.targetZ}`);
    }
    const south = coreWalls.find((w) => w.dirZ === 1)!;
    expect(south.world).toEqual({ x: 0, y: 2.25, z: 3 });
  });

  it('blocked walls explain themselves (tutorial, excavating, bedrock)', () => {
    const tutorial = room({ id: 'tut', kind: 'tutorial', x: -1, z: -1 });
    const digging = room({
      id: 'digging',
      kind: 'corridor',
      x: 2,
      z: 0,
      status: 'excavating',
    });
    const edge = room({ id: 'edge', kind: 'corridor', x: 12, z: 5 });
    const walls = computeWallTargets([entrance, tunnel, core, tutorial, digging, edge], [], 0, 0);
    expect(walls.find((w) => w.roomId === 'tut')?.reason).toMatch(/practice alcove/i);
    expect(walls.find((w) => w.roomId === 'digging')?.reason).toMatch(/excavated/i);
    expect(walls.find((w) => w.roomId === 'edge' && w.dirX === 1)?.reason).toMatch(/bedrock/i);
    for (const wall of walls) expect(wall.kind).toBe('blocked');
  });

  it('wall dig preview equals charge (engine footprint parity)', () => {
    const engine = createGameEngine({
      characters: [fixtureCharacter()],
      storylets: [fixtureStorylet()],
      seed: 7,
    });
    const state = engine.getState();
    const candidates = engine.candidateCells(0);
    const walls = computeWallTargets(state.rooms, candidates, 0, 0).filter((w) => w.kind === 'dig');
    expect(walls.length).toBeGreaterThan(0);
    const option = 'build_corridor';
    let dug = false;
    for (const wall of walls) {
      // Same reroll search the ghost preview uses: find a diggable seed.
      for (let reroll = 0; reroll < 60 && !dug; reroll++) {
        const check = engine.canBuildAt(option, wall.targetX, wall.targetZ, {
          floor: 0,
          reroll,
        });
        if (!check.ok) continue;
        const preview = engine.footprintFor(option, wall.targetX, wall.targetZ, {
          floor: 0,
          reroll,
        });
        const manaBefore = engine.getState().mana;
        const result = engine.buildAt(option, wall.targetX, wall.targetZ, {
          floor: 0,
          reroll,
        });
        expect(result.ok).toBe(true);
        expect(manaBefore - engine.getState().mana).toBe(preview.manaCost);
        dug = true;
      }
      if (dug) break;
    }
    expect(dug).toBe(true);
  });

  it('wall hover label says trigger, purpose, cost — or refusal', () => {
    expect(
      wallHoverLabel({
        buildName: 'Corridor — connects rooms',
        manaCost: 10,
        dpCost: 0,
        cellCount: 2,
        ok: true,
        message: '',
        immersive: true,
      }),
    ).toMatch(/Pull trigger to dig — Corridor.*10 mana/);
    expect(
      wallHoverLabel({
        buildName: 'Corridor',
        manaCost: 10,
        dpCost: 0,
        cellCount: 2,
        ok: false,
        message: 'Not enough mana.',
        immersive: true,
      }),
    ).toMatch(/Cannot dig through this wall — Not enough mana/);
  });
});

describe('core furthest-wall mount', () => {
  it('attaches to the south wall when the entrance path arrives from the north', () => {
    const mount = computeCoreMount([entrance, tunnel, core], 'core', 0)!;
    expect([mount.dirX, mount.dirZ]).toEqual([0, 1]);
    expect([mount.facingX, mount.facingZ]).toEqual([0, -1]);
    expect(mount.world.z).toBeGreaterThan(2.5);
    expect(mount.crystal.z).toBeLessThan(mount.world.z);
    expect(mount.crystal.y).toBeCloseTo(2.2);
  });

  it('branched layout: deepest cell wins, wall faces back along the path', () => {
    // Entrance north, corridor bends east then south into a 2-cell core.
    const rooms = [
      entrance,
      tunnel,
      room({ id: 'a', kind: 'corridor', x: 0, z: 0 }),
      room({ id: 'b', kind: 'corridor', x: 1, z: 0 }),
      room({
        id: 'core2',
        kind: 'core_chamber',
        x: 1,
        z: 1,
        cells: [
          { x: 1, z: 1 },
          { x: 1, z: 2 },
        ],
      }),
    ];
    const mount = computeCoreMount(rooms, 'core2', 0)!;
    expect(mount.cellZ).toBe(2); // farthest cell by path distance
    expect([mount.dirX, mount.dirZ]).toEqual([0, 1]); // south wall
    expect(mount.distance).toBeGreaterThan(4);
  });

  it('multi-floor: stair edge carries distance to the lower floor', () => {
    const rooms = [
      entrance,
      tunnel,
      room({ id: 'boss', kind: 'corridor', x: 0, z: 0, stairToFloor: 1 }),
      room({
        id: 'landing',
        kind: 'stairwell',
        x: 0,
        z: 0,
        floor: 1,
        stairToFloor: 0,
      }),
      room({ id: 'deep', kind: 'core_chamber', x: 0, z: 1, floor: 1 }),
    ];
    const distances = cellDistancesFromEntrance(rooms);
    expect(distances.get('1:0,1')).toBeGreaterThan(distances.get('0:0,0') ?? 0);
    const mount = computeCoreMount(rooms, 'deep', -7)!;
    expect(mount.floor).toBe(1);
    expect([mount.dirX, mount.dirZ]).toEqual([0, 1]);
    expect(mount.world.y).toBe(-7);
  });

  it('deterministic across save/load-shaped copies', () => {
    const rooms = [entrance, tunnel, core];
    const a = computeCoreMount(rooms, 'core', 0);
    const b = computeCoreMount(JSON.parse(JSON.stringify(rooms)), 'core', 0);
    expect(b).toEqual(a);
  });
});

describe('flicker guards', () => {
  it('reduced flashing fully suppresses the ghost pulse', () => {
    const at = (time: number) =>
      ghostVisualState({
        tool: 'dig',
        ok: true,
        hovered: false,
        time,
        phase: 1.3,
        reducedFlashing: true,
      }).opacity;
    expect(at(0)).toBe(at(1.7));
    expect(at(0)).toBe(at(4.2));
  });

  it('normal pulse is gentle (no strobe amplitude)', () => {
    const values = [0, 0.6, 1.2, 1.8, 2.4].map(
      (time) => ghostVisualState({ tool: 'dig', ok: true, hovered: false, time, phase: 0 }).opacity,
    );
    expect(Math.max(...values) - Math.min(...values)).toBeLessThanOrEqual(0.09);
  });
});
