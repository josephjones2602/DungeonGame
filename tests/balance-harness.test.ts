import { describe, expect, it } from 'vitest';
import {
  aggregate,
  gauntletEngine,
  runEnforcementScenario,
  runSimulation,
} from '../scripts/balance/harness';

/**
 * Balance harness smoke tests: small, fast, deterministic. The full
 * simulation suite runs via `npm run simulate` (see BALANCE.md); these
 * guard harness reproducibility and catch gross balance regressions
 * (idle progress, first-party core loss, enforcement never arriving).
 */
describe('balance harness', () => {
  it('is deterministic for the same seed and strategy', { timeout: 30_000 }, () => {
    const a = runSimulation({ strategy: 'trap', seed: 4242, durationSeconds: 300 });
    const b = runSimulation({ strategy: 'trap', seed: 4242, durationSeconds: 300 });
    expect(b).toEqual(a);
    expect(a.invariantViolations).toEqual([]);
    expect(a.actionsOk).toBeGreaterThan(0);
  });

  it('idle/AFK never progresses: no discovery, no parties, no kills', { timeout: 30_000 }, () => {
    const r = runSimulation({ strategy: 'idle', seed: 4242, durationSeconds: 600 });
    expect(r.milestones.discovered).toBeNull();
    expect(r.partiesArrived).toBe(0);
    expect(r.kills).toBe(0);
    expect(r.dungeonLevelFinal).toBe(1);
    expect(r.gameOver).toBe(false);
  });

  it('a competent bot survives the first party', { timeout: 60_000 }, () => {
    for (const strategy of ['trap', 'monster', 'legal', 'combo'] as const) {
      const r = runSimulation({ strategy, seed: 1000, durationSeconds: 420 });
      expect(r.milestones.firstParty, strategy).not.toBeNull();
      expect(r.gameOver, strategy).toBe(false);
      expect(r.coreHpFinal, strategy).toBeGreaterThan(25);
    }
  });

  it('gauntlet fixture stands up a discovered dungeon at the right level', () => {
    const engine = gauntletEngine('monster', 5, 777);
    const state = engine.getState();
    expect(state.dungeonLevel).toBe(5);
    expect(state.dungeonDiscovered).toBe(true);
    expect(state.rooms.length).toBeGreaterThan(6);
    expect(state.monsters.some((m) => m.alive)).toBe(true);
  });

  it('enforcement scenario actually dispatches a team', { timeout: 60_000 }, () => {
    const r = runEnforcementScenario('monster', 3, 777);
    expect(r.enforcementTeams).toBeGreaterThanOrEqual(1);
    expect(r.invariantViolations).toEqual([]);
  });

  it('aggregate groups runs and computes party rates', { timeout: 30_000 }, () => {
    const runs = [1000, 1037].map((seed) =>
      runSimulation({ strategy: 'legal', seed, durationSeconds: 300 }),
    );
    const [agg] = aggregate(runs);
    expect(agg.runs).toBe(2);
    expect(agg.strategy).toBe('legal');
    expect(agg.partyWipedRate + agg.partyFledRate).toBeLessThanOrEqual(1);
  });
});
