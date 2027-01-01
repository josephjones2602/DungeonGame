import { describe, expect, it } from 'vitest';
import { createGameEngine } from '../src/game/engine';
import type { GameEngine } from '../src/game/types';
import { TUNNEL_ROOM_ID } from '../src/game/types';
import { BurstPool, feedbackFor, indicatorOpacity } from '../src/scene/juice';
import {
  captureWindowErrors,
  copyReportText,
  SESSION_LOG_CAPACITY,
  SessionLog,
} from '../src/scene/sessionLog';
import { tickSeconds } from './helpers';

function fixture(
  overrides: NonNullable<Parameters<typeof createGameEngine>[0]>['initialOverrides'] = {},
): GameEngine {
  return createGameEngine({
    seed: 1337,
    characters: [],
    storylets: [],
    initialOverrides: { mana: 200, dp: 100, ...overrides },
  });
}

describe('session test-report log', () => {
  it('ring-buffers inputs/refusals/errors at capacity, oldest dropped', () => {
    let now = 1000;
    const log = new SessionLog(SESSION_LOG_CAPACITY, () => now);
    log.input('dig', 'wall');
    log.refusal('dig', 'not enough mana');
    log.error('boom');
    for (let i = 0; i < SESSION_LOG_CAPACITY + 10; i++) {
      now += 10;
      log.input(`filler-${i}`);
    }
    expect(log.size).toBe(SESSION_LOG_CAPACITY);
    const messages = log.snapshot().map((e) => e.message);
    expect(messages.some((m) => m.includes('boom'))).toBe(false); // aged out
    expect(messages[messages.length - 1]).toContain('filler-');
  });

  it('report carries state, fps, objective, unlocks, and the trail', () => {
    const log = new SessionLog(200, () => 5000);
    log.input('wheel:tools', 'Build');
    log.refusal('wall_dig', 'Solid rock');
    log.error('TypeError: x');
    for (let i = 0; i < 60; i++) log.sampleFrame(1 / 60);
    log.sampleFrame(0.1); // worst frame -> min fps 10
    log.sampleFrame(5); // tab-switch gap ignored
    const engine = fixture();
    const report = log.formatReport(engine.getState(), {
      immersive: true,
      userAgent: 'QuestBrowser/1.0',
      buildId: 'index-TEST123.js',
      nowIso: '2027-01-01T00:00:00.000Z',
    });
    expect(report).toContain('DungeonGame test report');
    expect(report).toContain('index-TEST123.js');
    expect(report).toContain('VR (immersive)');
    expect(report).toContain('fps: avg');
    expect(report).toContain('min 10');
    expect(report).toContain('level 1');
    expect(report).toContain('objective:');
    expect(report).toContain('unlocks:');
    expect(report).toContain('REFUSAL');
    expect(report).toContain('Solid rock');
    expect(report).toContain('ERROR');
    expect(report).toContain('TypeError: x');
  });

  it('clipboard success skips fallback; denial uses it', async () => {
    let fallbackText = '';
    const okResult = await copyReportText('report', { writeText: async () => undefined }, (t) => {
      fallbackText = t;
    });
    expect(okResult.copied).toBe(true);
    expect(fallbackText).toBe('');

    const denied = await copyReportText(
      'report-2',
      {
        writeText: async () => {
          throw new Error('denied');
        },
      },
      (t) => {
        fallbackText = t;
      },
    );
    expect(denied.copied).toBe(false);
    expect(fallbackText).toBe('report-2');

    const noClipboard = await copyReportText('report-3', undefined, (t) => {
      fallbackText = t;
    });
    expect(noClipboard.copied).toBe(false);
    expect(fallbackText).toBe('report-3');
  });

  it('captures window errors and unhandled rejections, uninstalls cleanly', () => {
    const log = new SessionLog();
    const listeners = new Map<string, (event: never) => void>();
    const target = {
      addEventListener: (type: string, fn: (event: never) => void) => listeners.set(type, fn),
      removeEventListener: (type: string) => listeners.delete(type),
    };
    const uninstall = captureWindowErrors(log, target);
    listeners.get('error')?.({ message: 'kaboom', filename: 'index-x.js', lineno: 7 } as never);
    listeners.get('unhandledrejection')?.({ reason: new Error('nope') } as never);
    const messages = log
      .snapshot()
      .map((e) => e.message)
      .join('\n');
    expect(messages).toContain('kaboom (index-x.js:7)');
    expect(messages).toContain('unhandled rejection: nope');
    uninstall();
    expect(listeners.size).toBe(0);
  });
});

describe('juice feedback specs', () => {
  it('success and refusal feel different; dig rumbles longest', () => {
    const calm = { reducedFlashing: false };
    expect(feedbackFor('refusal', calm).cue).toBe('refuse');
    expect(feedbackFor('refusal', calm).hapticRepeatMs).toBeGreaterThan(0);
    expect(feedbackFor('success', calm).hapticRepeatMs).toBe(0);
    expect(feedbackFor('dig', calm).cue).toBe('dig');
    expect(feedbackFor('dig', calm).hapticMs).toBeGreaterThan(
      feedbackFor('success', calm).hapticMs,
    );
    expect(feedbackFor('party_entry', calm).cue).toBe('party');
    expect(feedbackFor('objective', calm).cue).toBe('objective');
    expect(feedbackFor('trap_place', calm).particles).toBeGreaterThan(0);
    expect(feedbackFor('monster_spawn', calm).particles).toBeGreaterThan(0);
  });

  it('reduced flashing cuts particles and repeat buzz; indicator goes static', () => {
    const full = feedbackFor('dig', { reducedFlashing: false });
    const calmed = feedbackFor('dig', { reducedFlashing: true });
    expect(calmed.particles).toBeLessThan(full.particles);
    expect(feedbackFor('refusal', { reducedFlashing: true }).hapticRepeatMs).toBe(0);
    expect(indicatorOpacity(1, 10, true)).toBe(0.85);
    expect(indicatorOpacity(11, 10, true)).toBe(0);
    expect(indicatorOpacity(1, 10, false)).toBeGreaterThan(0);
  });

  it('burst pool is capped, recycles, and settles', () => {
    const pool = new BurstPool(64);
    expect(pool.burst({ x: 0, y: 1, z: 0 }, 500, 3)).toBe(64);
    expect(pool.aliveCount()).toBe(64);
    pool.burst({ x: 0, y: 1, z: 0 }, 10, 4); // recycles oldest slots
    expect(pool.aliveCount()).toBe(64);
    for (let i = 0; i < 200; i++) pool.update(0.05);
    expect(pool.aliveCount()).toBe(0);
  });
});

describe('undo last dig + cheap experimentation', () => {
  it('undoing an excavating dig refunds everything and rolls back spent', () => {
    const engine = fixture();
    const before = engine.getState();
    const dug = engine.buildAt('build_corridor', 1, 0);
    expect(dug.ok).toBe(true);
    expect(engine.undoInfo().available).toBe(true);
    const undone = engine.undoLastDig();
    expect(undone.ok).toBe(true);
    const after = engine.getState();
    expect(after.mana).toBe(before.mana);
    expect(after.dp).toBe(before.dp);
    expect(after.manaSpentTotal).toBe(before.manaSpentTotal);
    expect(after.rooms).toHaveLength(before.rooms.length);
    expect(after.stats.built).toBe(before.stats.built);
    // Nothing left to undo.
    expect(engine.undoLastDig().ok).toBe(false);
  });

  it('undoing a ready dig claws back discovery loot (no farming)', () => {
    const engine = fixture();
    const dug = engine.buildAt('build_corridor', 1, 0); // ancient ruins, seed 1337
    expect(dug.ok).toBe(true);
    tickSeconds(engine, 10);
    const ready = engine.getState();
    expect(ready.stats.discoveries).toBe(1);
    expect(ready.blueprints).toHaveLength(1);
    const undone = engine.undoLastDig();
    expect(undone.ok).toBe(true);
    const after = engine.getState();
    expect(after.stats.discoveries).toBe(0);
    expect(after.blueprints).toHaveLength(0);
    expect(after.inventory.some((i) => i.id === 'ancient_tome')).toBe(false);
    expect(after.memoryTags).not.toContain('ancient_ruins_found');
    expect(after.manaSpentTotal).toBe(0);
    expect(after.rooms.some((r) => r.id === dug.roomId)).toBe(false);
  });

  it('undo refuses once the room holds traps or a monster', () => {
    const engine = fixture();
    const dug = engine.buildAt('build_corridor', 1, 0);
    tickSeconds(engine, 10);
    expect(engine.placeTrap(dug.roomId!).ok).toBe(true);
    const blocked = engine.undoLastDig();
    expect(blocked.ok).toBe(false);
    expect(blocked.message).toMatch(/traps/);
    expect(engine.removeTrap(dug.roomId!).ok).toBe(true);
    expect(engine.spawnMonster('slime', dug.roomId!).ok).toBe(true);
    const blocked2 = engine.undoLastDig();
    expect(blocked2.ok).toBe(false);
    expect(blocked2.message).toMatch(/monster/i);
  });

  it('undo cannot uncross the 67-mana discovery gate or a level', () => {
    const gate = fixture({ manaSpentTotal: 60 });
    expect(gate.buildAt('build_corridor', 1, 0).ok).toBe(true);
    expect(gate.getState().dungeonDiscovered).toBe(true);
    const refused = gate.undoLastDig();
    expect(refused.ok).toBe(false);
    expect(refused.message).toMatch(/discovered/);

    const level = fixture({ manaSpentTotal: 195, dungeonDiscovered: true });
    expect(level.buildAt('build_corridor', 1, 0).ok).toBe(true);
    expect(level.getState().dungeonLevel).toBe(2);
    const refused2 = level.undoLastDig();
    expect(refused2.ok).toBe(false);
    expect(refused2.message).toMatch(/level/);
  });

  it('reshape + trap removal free before first party, charged after', () => {
    const engine = fixture();
    expect(engine.experimentationFree()).toBe(true);
    const before = engine.getState();
    expect(engine.repurposeRoom(TUNNEL_ROOM_ID, 'build_torchlit_hall').ok).toBe(true);
    expect(engine.getState().mana).toBe(before.mana);
    expect(engine.placeTrap(TUNNEL_ROOM_ID).ok).toBe(true);
    const afterPlace = engine.getState();
    expect(engine.removeTrap(TUNNEL_ROOM_ID).ok).toBe(true);
    expect(engine.getState().mana).toBe(before.mana); // full refund
    expect(engine.getState().dp).toBe(before.dp);
    expect(afterPlace.mana).toBeLessThan(before.mana);

    const seasoned = structuredClone(engine.getState());
    seasoned.pacing.firstPartyArrived = true;
    engine.loadState(seasoned);
    expect(engine.experimentationFree()).toBe(false);
    const manaBefore = engine.getState().mana;
    expect(engine.repurposeRoom(TUNNEL_ROOM_ID, 'build_library').ok).toBe(true);
    expect(engine.getState().mana).toBeLessThan(manaBefore);
  });
});
