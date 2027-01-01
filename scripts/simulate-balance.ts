/**
 * Raid-outcome balance sim for the diorama. Three bot temperaments
 * play full runs (build greedily along the previewed path, ring,
 * choose by temperament) and report outcome rates. Run:
 *   npm run simulate
 */
import { choiceForRaid } from '../src/game/content.js';
import {
  attachChoice,
  CARD_DEFS,
  type ChoiceId,
  createDiorama,
  type DioramaState,
  delve,
  legalTargets,
  playCard,
  previewPath,
  raidStep,
  resolveChoice,
  ringBell,
  usePower,
} from '../src/game/diorama.js';

type Temperament = 'cruel' | 'merciful' | 'greedy';
const CHOICE: Record<Temperament, ChoiceId> = {
  cruel: 'feed',
  merciful: 'spare',
  greedy: 'bargain',
};

function botBuild(state: DioramaState): void {
  let guard = 0;
  while (guard++ < 24) {
    const path = previewPath(state);
    const pathKeys = new Set(path.map((c) => `${c.x},${c.y}`));
    let best: { index: number; target: { x: number; y: number }; score: number } | null = null;
    state.hand.forEach((cardId, index) => {
      const def = CARD_DEFS[cardId];
      if (!def || def.cost > state.mana) return;
      if (path.length === 0 && def.kind !== 'room' && def.kind !== 'delve') return;
      if (def.kind === 'delve') {
        const score = path.length === 0 ? 5 : 1;
        if (state.hand.length < 6 && (!best || best.score < score)) {
          best = { index, target: { x: -1, y: -1 }, score };
        }
        return;
      }
      for (const target of legalTargets(state, cardId)) {
        if (path.length === 0 && def.kind === 'room') {
          // Only extend the entrance-connected component toward the Core.
          const seen = new Set(['0,1']);
          const queue = [{ x: 0, y: 1 }];
          while (queue.length > 0) {
            const cur = queue.pop() as { x: number; y: number };
            for (const [dx, dy] of [
              [1, 0],
              [-1, 0],
              [0, 1],
              [0, -1],
            ] as const) {
              const nx = cur.x + dx;
              const ny = cur.y + dy;
              const key = `${nx},${ny}`;
              if (!seen.has(key) && state.rooms.some((r) => r.x === nx && r.y === ny)) {
                seen.add(key);
                queue.push({ x: nx, y: ny });
              }
            }
          }
          const touches = [
            [1, 0],
            [-1, 0],
            [0, 1],
            [0, -1],
          ].some(([dx, dy]) =>
            seen.has(`${target.x + (dx as number)},${target.y + (dy as number)}`),
          );
          if (!touches) continue;
        }
        const onPath = pathKeys.has(`${target.x},${target.y}`);
        // While disconnected, build toward the Core (4,2); once
        // connected, strengthen rooms the party will actually walk.
        const towardCore = 20 - (Math.abs(4 - target.x) + Math.abs(2 - target.y)) * 4;
        const score =
          path.length === 0
            ? towardCore + def.cost
            : def.cost + (onPath ? 20 : 0) + (def.kind === 'room' ? -6 : 0);
        if (!best || score > best.score) best = { index, target, score };
      }
    });
    if (!best) break;
    const chosen = best as { index: number; target: { x: number; y: number } };
    const result =
      chosen.target.x < 0
        ? playCard(state, chosen.index)
        : playCard(state, chosen.index, chosen.target);
    if (!result.ok) break;
    if (previewPath(state).length > 0 && state.mana < 14) break;
  }
  if (state.hand.length < 4 && state.mana >= 10) delve(state);
}

interface RunResult {
  raidsSurvived: number;
  outcomes: Record<string, number>;
  finalMana: number;
  reputation: number;
  kills: number;
  depth: number;
}

function botRun(seed: number, temperament: Temperament, maxRaids: number): RunResult {
  const state = createDiorama(seed);
  const outcomes: Record<string, number> = {};
  let raids = 0;
  while ((state.phase as string) !== 'gameover' && raids < maxRaids) {
    botBuild(state);
    if (!ringBell(state).ok) break;
    let guard = 0;
    while (state.phase === 'raid' && guard++ < 80) {
      if (guard === 3) usePower(state, temperament === 'merciful' ? 'whisper' : 'surge');
      raidStep(state);
    }
    if (state.phase === 'choice' && state.lastOutcome) {
      outcomes[state.lastOutcome] = (outcomes[state.lastOutcome] ?? 0) + 1;
      attachChoice(state, choiceForRaid(state, state.lastOutcome));
      resolveChoice(state, CHOICE[temperament]);
      raids += 1;
    } else if ((state.phase as string) === 'gameover') {
      outcomes.core = (outcomes.core ?? 0) + 1;
      break;
    } else break;
  }
  return {
    raidsSurvived: raids,
    outcomes,
    finalMana: state.mana,
    reputation: state.reputation,
    kills: state.kills,
    depth: state.depth,
  };
}

const temperaments: Temperament[] = ['cruel', 'merciful', 'greedy'];
const runsPer = 40;
const maxRaids = 20;
console.log(
  `Diorama balance sim: ${runsPer} runs × ${temperaments.length} temperaments, up to ${maxRaids} raids`,
);
for (const temperament of temperaments) {
  const results: RunResult[] = [];
  for (let i = 0; i < runsPer; i++) results.push(botRun(1000 + i * 37, temperament, maxRaids));
  const avg = (pick: (r: RunResult) => number) =>
    (results.reduce((s, r) => s + pick(r), 0) / results.length).toFixed(1);
  const outcomes: Record<string, number> = {};
  for (const r of results) {
    for (const [k, v] of Object.entries(r.outcomes)) outcomes[k] = (outcomes[k] ?? 0) + v;
  }
  const deaths = results.filter((r) => r.raidsSurvived < maxRaids).length;
  console.log(
    `${temperament}: raids survived avg ${avg((r) => r.raidsSurvived)}/${maxRaids}, ` +
      `core deaths ${deaths}/${runsPer}, outcomes ${JSON.stringify(outcomes)}, ` +
      `mana avg ${avg((r) => r.finalMana)}, rep avg ${avg((r) => r.reputation)}, ` +
      `kills avg ${avg((r) => r.kills)}, depth avg ${avg((r) => r.depth)}`,
  );
}
