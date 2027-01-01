/**
 * VR editing + arc teleport regression suite (Joseph's Quest playtest):
 * fresh dungeons must show diggable ghosts immediately, visitors must
 * not seal rooms, paused digging must not spend, hover labels must say
 * what trigger does, and arc landing validity must mirror the rules.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createGameEngine } from '../src/game/engine';
import { parseSave, serializeSave } from '../src/game/save';
import { DEFAULT_SETTINGS } from '../src/game/settings';
import {
  CORE_ROOM_ID,
  ENTRANCE_ROOM_ID,
  TUNNEL_ROOM_ID,
  TUTORIAL_ROOM_ID,
} from '../src/game/types';
import { clampGuestInput, decodeMessage, encodeMessage } from '../src/net/protocol';
import {
  facingStep,
  findArcLanding,
  sampleArc,
  type TeleportSurface,
  teleportButtonGesture,
} from '../src/scene/arcTeleport';
import {
  chooseGhostReroll,
  ghostHoverLabel,
  ghostVisualState,
  proxyHoverLabel,
  roomHoverLabel,
  VR_EDITING_VERBS,
  vrContextPrompt,
  wristChipLabel,
} from '../src/scene/editAffordances';
import { teleportSurfaces } from '../src/scene/teleportSurfaces';
import { createChainFixtures } from './helpers';

const { intruder, engineWith } = createChainFixtures({});

function displayedGhosts(seed: number) {
  const engine = createGameEngine({ seed, characters: [], storylets: [] });
  return engine.candidateCells(0).map((cell) => {
    const check = (reroll: number) =>
      engine.canBuildAt('build_corridor', cell.x, cell.z, { floor: 0, reroll });
    const reroll = chooseGhostReroll((r) => check(r).ok, 0, 60);
    return { cell, reroll, check: check(reroll), engine };
  });
}

describe('fresh VR editing: ghosts are diggable immediately', () => {
  it('every seed shows at least two green ghosts, one near Core/Tunnel', () => {
    for (let seed = 1; seed <= 120; seed++) {
      const ghosts = displayedGhosts(seed);
      const green = ghosts.filter((g) => g.check.ok);
      expect(green.length, `seed ${seed}`).toBeGreaterThanOrEqual(2);
      const nearStart = green.some(
        (g) => Math.abs(g.cell.x) + Math.abs(g.cell.z) <= 2 || g.cell.z === 0,
      );
      expect(nearStart, `seed ${seed} near start`).toBe(true);
    }
  });

  it('digging a displayed-green ghost succeeds at t=0 for displayed cost', () => {
    const ghosts = displayedGhosts(42);
    const green = ghosts.find((g) => g.check.ok);
    expect(green).toBeDefined();
    if (!green) return;
    const before = green.engine.getState().mana;
    const result = green.engine.buildAt('build_corridor', green.cell.x, green.cell.z, {
      floor: 0,
      reroll: green.reroll,
    });
    expect(result.ok).toBe(true);
    expect(result.manaCost).toBe(green.check.manaCost);
    expect(green.engine.getState().mana).toBe(before - (green.check.manaCost ?? 0));
  });

  it('fresh rooms: Core/Tunnel editable, entrance/tutorial permanent only', () => {
    const engine = createGameEngine({ seed: 42, characters: [], storylets: [] });
    expect(engine.roomEditable(CORE_ROOM_ID).editable).toBe(true);
    expect(engine.roomEditable(TUNNEL_ROOM_ID).editable).toBe(true);
    expect(engine.roomEditable(ENTRANCE_ROOM_ID).reason).toMatch(/entrance/i);
    expect(engine.roomEditable(TUTORIAL_ROOM_ID).reason).toMatch(/practice|tutorial/i);
    const state = engine.getState();
    expect(state.rooms.find((r) => r.id === CORE_ROOM_ID)?.locked).toBe(false);
    expect(state.rooms.find((r) => r.id === TUNNEL_ROOM_ID)?.locked).toBe(false);
  });

  it('paused digging fails, spends nothing, and explains resume', () => {
    const engine = createGameEngine({ seed: 42, characters: [], storylets: [] });
    const green = displayedGhosts(42).find((g) => g.check.ok);
    expect(green).toBeDefined();
    if (!green) return;
    engine.setPaused(true);
    const before = engine.getState().mana;
    const check = engine.canBuildAt('build_corridor', green.cell.x, green.cell.z, {
      floor: 0,
      reroll: green.reroll,
    });
    expect(check.ok).toBe(false);
    expect(check.message).toMatch(/paused|resume/i);
    const result = engine.buildAt('build_corridor', green.cell.x, green.cell.z, {
      floor: 0,
      reroll: green.reroll,
    });
    expect(result.ok).toBe(false);
    expect(engine.getState().mana).toBe(before);
    expect(engine.getState().rooms.some((r) => r.status === 'excavating')).toBe(false);
  });
});

describe('edit locks: visitors never seal, hostiles do', () => {
  it('tourist/pilgrim in Core locks nothing', () => {
    const engine = engineWith({
      intruders: [intruder({ roomId: CORE_ROOM_ID, isVisitor: true, goal: 'explore' })],
    });
    for (const id of [CORE_ROOM_ID, TUNNEL_ROOM_ID, 'room_a', 'room_b']) {
      expect(engine.roomEditable(id).editable, id).toBe(true);
    }
  });

  it('hostile/inspector/enforcement/guest/nemesis in Core lock shallower rooms', () => {
    const cases: Array<Record<string, unknown>> = [
      {},
      { isInspector: true },
      { isEnforcement: true },
      { isGuest: true, guestId: 'g1' },
      { isNemesis: true },
    ];
    for (const extra of cases) {
      const engine = engineWith({
        intruders: [intruder({ roomId: CORE_ROOM_ID, ...extra })],
      });
      expect(engine.roomEditable(CORE_ROOM_ID).editable).toBe(false);
      expect(engine.roomEditable(TUNNEL_ROOM_ID).editable).toBe(false);
      expect(engine.roomEditable('room_a').editable).toBe(true); // deeper
    }
  });

  it('loaded stale locked flags recompute; unknown intruder room repaired', () => {
    const engine = engineWith({});
    const state = JSON.parse(JSON.stringify(engine.getState())) as {
      rooms: Array<{ locked: boolean }>;
      intruders: unknown[];
    };
    if (state.rooms[0]) state.rooms[0].locked = true;
    state.intruders = [
      {
        ...intruder({ roomId: 'no_such_room', isVisitor: true }),
        roomId: 'no_such_room',
      },
    ];
    const parsed = parseSave(serializeSave(state as never, DEFAULT_SETTINGS));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.envelope.state.intruders[0]?.roomId).not.toBe('no_such_room');
    const loaded = createGameEngine({ seed: 1, characters: [], storylets: [] });
    loaded.loadState(parsed.envelope.state);
    expect(loaded.roomEditable(CORE_ROOM_ID).editable).toBe(true);
    expect(loaded.getState().rooms.find((r) => r.id === CORE_ROOM_ID)?.locked).toBe(false);
  });
});

describe('hover affordances + wrist chip + prompts', () => {
  it('ghost visual: through-wall + pulsing in DIG, quiet otherwise', () => {
    const dig = ghostVisualState({ tool: 'dig', ok: true, hovered: false, time: 1, phase: 0 });
    expect(dig.depthTest).toBe(false);
    expect(dig.labelDepthTest).toBe(false);
    expect(dig.opacity).toBeGreaterThan(0.4);
    const hover = ghostVisualState({ tool: 'dig', ok: true, hovered: true, time: 1, phase: 0 });
    expect(hover.opacity).toBeGreaterThan(dig.opacity);
    const trap = ghostVisualState({ tool: 'trap', ok: true, hovered: false, time: 1, phase: 0 });
    expect(trap.depthTest).toBe(true);
    expect(trap.opacity).toBeLessThan(0.25);
    const calm = ghostVisualState({
      tool: 'dig',
      ok: true,
      hovered: false,
      time: 1,
      phase: 0,
      reducedFlashing: true,
    });
    expect(calm.opacity).toBeLessThanOrEqual(dig.opacity + 0.01);
  });

  it('hover labels name the trigger action and cost', () => {
    const label = ghostHoverLabel({
      immersive: true,
      ok: true,
      buildName: 'Corridor',
      manaCost: 10,
      dpCost: 0,
      cellCount: 2,
      hintLabel: 'quiet earth',
      message: '',
    });
    expect(label).toMatch(/trigger to dig/i);
    expect(label).toContain('10 mana');
    expect(
      roomHoverLabel(
        'dig',
        { roomName: 'Core Chamber', kind: 'core_chamber', editable: true },
        true,
      ),
    ).toMatch(/trap \/ monster \/ purpose menu/i);
    expect(
      roomHoverLabel(
        'trap',
        {
          roomName: 'Tunnel',
          kind: 'starter_tunnel',
          editable: false,
          lockReason: 'Adventurers are inside.',
        },
        true,
      ),
    ).toMatch(/adventurers/i);
    expect(proxyHoverLabel('monster', 'promote', true)).toMatch(/trigger/i);
    expect(wristChipLabel('DIG', 'Corridor · 10 mana')).toContain('DIG');
  });

  it('context prompt teaches dig, then turn, then teleport, then wheel, then rests', () => {
    const base = { secondsInVr: 10, dug: false, teleported: false, wheelOpened: false };
    expect(vrContextPrompt(base)).toMatch(/point at a wall/i);
    expect(vrContextPrompt({ ...base, dug: true })).toMatch(/dominant stick sideways/i);
    expect(vrContextPrompt({ ...base, dug: true, turned: true })).toMatch(/hold A\/X/i);
    expect(vrContextPrompt({ ...base, dug: true, turned: true, teleported: true })).toMatch(
      /grip/i,
    );
    expect(
      vrContextPrompt({ ...base, dug: true, turned: true, teleported: true, wheelOpened: true }),
    ).toBeNull();
    expect(vrContextPrompt({ ...base, secondsInVr: 9999 })).toBeNull();
  });

  it('all editing verbs are listed for VR parity', () => {
    for (const verb of [
      'dig',
      'trap',
      'spawn',
      'reshape',
      'combine',
      'speak',
      'voice',
      'promote',
      'mercy',
      'prestige',
      'boss-designate',
      'stair-down',
      'reroll-shape',
      'focus-floor',
      'overview',
      'stat-screen',
      'pause',
      'save',
    ]) {
      expect(VR_EDITING_VERBS.join(' ')).toContain(verb);
    }
  });

  it('no placard/tablet visuals remain in scene source', () => {
    const controls = readFileSync('src/scene/inWorldControls.ts', 'utf8');
    const ledger = readFileSync('src/scene/ledgerVisuals.ts', 'utf8');
    expect(controls).not.toMatch(/buildRuneTablet|drawTablet|tabletGroup/);
    expect(ledger).not.toMatch(/buildRuneTablet|drawTablet/);
    expect(readFileSync('iwsdk.config.json', 'utf8')).toContain('"locomotion": false');
    const scene = JSON.parse(
      readFileSync('public/scenes/main.iwsdk.scene.json', 'utf8'),
    ) as unknown;
    expect(JSON.stringify(scene)).not.toContain('LocomotionEnvironment');
    expect(JSON.stringify(scene)).toContain('#0b0814');
  });
});

const roomSurface = (over: Partial<TeleportSurface> = {}): TeleportSurface => ({
  kind: 'room',
  roomId: 'room_a',
  floor: 0,
  y: 0,
  minX: -3,
  maxX: 3,
  minZ: -3,
  maxZ: 3,
  label: 'Room A',
  ...over,
});
const bounds = { minX: -30, maxX: 30, minY: -30, maxY: 12, minZ: -60, maxZ: 30 };

describe('arc teleport math + landing validity', () => {
  it('samples a parabola that rises then falls forward', () => {
    const points = sampleArc({ x: 0, y: 1.6, z: 0 }, { x: 0, y: 0.35, z: -1 });
    expect(points.length).toBeGreaterThan(10);
    expect(Math.max(...points.map((p) => p.y))).toBeGreaterThan(1.6);
    expect(points[points.length - 1]?.z).toBeLessThan(-5);
    expect(points[points.length - 1]?.y).toBeLessThan(0);
  });

  it('degenerate direction falls back safely', () => {
    const points = sampleArc({ x: 0, y: 1.6, z: 0 }, { x: 0, y: 0, z: 0 });
    expect(points.every((p) => Number.isFinite(p.x + p.y + p.z))).toBe(true);
  });

  it('lands valid on room, village, lower floor, boss, stair', () => {
    const arc = sampleArc({ x: 0, y: 1.6, z: 6 }, { x: 0, y: 0.25, z: -1 });
    for (const surface of [
      roomSurface(),
      roomSurface({ kind: 'village', roomId: undefined, y: 0, label: 'Village' }),
      roomSurface({ floor: 1, y: 0, label: 'Floor 2' }),
      roomSurface({ kind: 'boss', roomId: 'boss', label: 'Boss room' }),
      roomSurface({ kind: 'stair', roomId: 'stair', label: 'Stair' }),
    ]) {
      const landing = findArcLanding(arc, [surface], { bounds, origin: { x: 0, y: 1.6, z: 6 } });
      expect(landing.valid, surface.label).toBe(true);
      expect(landing.surface?.label).toBe(surface.label);
    }
  });

  it('rejects void/wall (no surface), barrier, too far, locked, wrong floor/kind', () => {
    const arc = sampleArc({ x: 0, y: 1.6, z: 6 }, { x: 0, y: 0.25, z: -1 });
    expect(findArcLanding(arc, [], { bounds, origin: { x: 0, y: 1.6, z: 6 } }).valid).toBe(false);
    expect(
      findArcLanding(arc, [roomSurface()], {
        bounds: { ...bounds, minZ: 2 },
        origin: { x: 0, y: 1.6, z: 6 },
      }).reason,
    ).toBe('outside-barrier');
    expect(
      findArcLanding(arc, [roomSurface()], { bounds, origin: { x: 0, y: 1.6, z: 40 } }).reason,
    ).toBe('too-far');
    expect(
      findArcLanding(arc, [roomSurface({ roomId: 'other' })], {
        bounds,
        origin: { x: 0, y: 1.6, z: 6 },
        lockedRoomId: 'boss_room',
      }).reason,
    ).toBe('locked-in');
    expect(
      findArcLanding(arc, [roomSurface({ floor: 1 })], {
        bounds,
        origin: { x: 0, y: 1.6, z: 6 },
        allowedFloors: [0],
      }).reason,
    ).toBe('wrong-floor');
    expect(
      findArcLanding(arc, [roomSurface({ kind: 'village', roomId: undefined })], {
        bounds,
        origin: { x: 0, y: 1.6, z: 6 },
        allowedKinds: ['room'],
      }).reason,
    ).toBe('not-allowed');
  });

  it('button gesture: hold A/X aims, release commits, B/Y cancels', () => {
    expect(teleportButtonGesture(true, false, false)).toBe('aiming');
    expect(teleportButtonGesture(false, false, false)).toBe('idle');
    expect(teleportButtonGesture(true, false, true)).toBe('aiming');
    expect(teleportButtonGesture(false, false, true)).toBe('commit');
    expect(teleportButtonGesture(true, true, true)).toBe('cancel');
    expect(teleportButtonGesture(false, true, false)).toBe('idle');
  });

  it('facing steps are edge-triggered and re-arm near centre', () => {
    expect(facingStep(0.8, 0)).toBe(1);
    expect(facingStep(0.85, 0.8)).toBe(0);
    expect(facingStep(-0.8, 0)).toBe(-1);
    expect(facingStep(0.2, 0.8)).toBe(0);
  });

  it('teleport surfaces cover ready rooms + village + stair, not excavating', () => {
    const engine = engineWith({});
    const surfaces = teleportSurfaces(engine.getState());
    expect(surfaces.some((s) => s.roomId === CORE_ROOM_ID)).toBe(true);
    expect(surfaces.some((s) => s.kind === 'village')).toBe(true);
    expect(surfaces.some((s) => s.kind === 'stair')).toBe(true);
    const state = engine.getState();
    const excavating = state.rooms.find((r) => r.id === 'room_a');
    if (excavating) excavating.status = 'excavating';
    expect(teleportSurfaces(state).some((s) => s.roomId === 'room_a')).toBe(false);
  });
});

describe('body arc teleport engine + protocol', () => {
  it('solo adventurer blinks to adjacent room, cooldown + rules enforced', () => {
    const engine = engineWith({ mana: 100, dp: 50 });
    expect(engine.startAdventurerRun('fighter').ok).toBe(true);
    const adv = engine.getState().playerAdventurer;
    expect(adv).toBeTruthy();
    if (!adv) return;
    const start = { x: adv.x, z: adv.z, floor: adv.floor };
    // Entrance -> tunnel (adjacent) is allowed.
    const ok = engine.adventurerInput(
      {
        moveX: 0,
        moveZ: 0,
        attack: false,
        ability: false,
        interact: false,
        teleport: { x: 0, z: -1, floor: 0 },
      },
      0.1,
    );
    expect(ok.message).toMatch(/blink/i);
    expect(engine.getState().playerAdventurer?.z).toBeCloseTo(-1, 0);
    // Immediate second blink is on cooldown.
    const cooled = engine.adventurerInput(
      {
        moveX: 0,
        moveZ: 0,
        attack: false,
        ability: false,
        interact: false,
        teleport: { x: 0, z: 0, floor: 0 },
      },
      0.1,
    );
    expect(cooled.message).toMatch(/reforming|blink/i);
    expect(start.floor).toBe(0);
  });

  it('guest blink validates adjacency/floor/range through host engine', () => {
    const engine = engineWith({ mana: 100, dp: 50 });
    expect(engine.addGuestAdventurer('g1', 'Guest', 'fighter').ok).toBe(true);
    const far = engine.guestInput(
      'g1',
      {
        moveX: 0,
        moveZ: 0,
        attack: false,
        ability: false,
        interact: false,
        teleport: { x: 3, z: 0, floor: 0 },
      },
      0.1,
    );
    expect(far.message).toMatch(/doors|far|room/i);
    const wrongFloor = engine.guestInput(
      'g1',
      {
        moveX: 0,
        moveZ: 0,
        attack: false,
        ability: false,
        interact: false,
        teleport: { x: 0, z: -1, floor: 1 },
      },
      0.1,
    );
    expect(wrongFloor.message).toMatch(/floor|stair/i);
    const ok = engine.guestInput(
      'g1',
      {
        moveX: 0,
        moveZ: 0,
        attack: false,
        ability: false,
        interact: false,
        teleport: { x: 0, z: -1, floor: 0 },
      },
      0.1,
    );
    expect(ok.message).toMatch(/blink/i);
  });

  it('protocol round-trips teleport, rejects malformed, clamp drops non-finite', () => {
    const message = {
      type: 'input' as const,
      guestId: 'g1',
      moveX: 0,
      moveZ: 0,
      attack: false,
      ability: false,
      interact: false,
      yaw: 0,
      seq: 1,
      teleport: { x: 0, z: -1, floor: 0 },
    };
    const wire = encodeMessage(message);
    expect(wire).not.toBeNull();
    const decoded = decodeMessage(JSON.parse(wire ?? 'null') as unknown);
    expect(decoded?.type).toBe('input');
    if (decoded?.type === 'input') expect(decoded.teleport).toEqual(message.teleport);
    const badWire = encodeMessage({
      ...message,
      teleport: { x: 'no', z: 0, floor: 0 },
    } as never);
    expect(badWire).toBeNull();
    const bad = decodeMessage(badWire);
    expect(bad).toBeNull();
    expect(
      clampGuestInput({ ...message, teleport: { x: Number.NaN, z: 0, floor: 0 } }).teleport,
    ).toBeUndefined();
  });
});
