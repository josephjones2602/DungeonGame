/**
 * Balance simulation CLI. Run via `npm run simulate` (vite-node).
 *
 *   npm run simulate                     full suite (default seeds)
 *   npm run simulate -- --quick          fewer seeds / shorter runs
 *   npm run simulate -- --seeds 20 --duration 2400
 *   npm run simulate -- --only full|gauntlet|enforcement
 *   npm run simulate -- --jobs 4         parallel worker processes
 *   npm run simulate -- --json balance-results.json
 *
 * Raw per-run JSON is written to balance-results.json (gitignored);
 * BALANCE.md carries the committed before/after summary. Work is
 * split into (scenario, strategy, level) units and fanned out over
 * worker processes; each unit is deterministic regardless of jobs.
 */
import { execFile } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import {
  aggregate,
  formatAggregateTable,
  formatMilestoneTable,
  gauntletEngine,
  type RunResult,
  runEnforcementScenario,
  runSimulation,
  STRATEGIES,
  type StrategyId,
} from './balance/harness';

interface Args {
  seeds: number;
  duration: number;
  gauntletSeeds: number;
  gauntletDuration: number;
  only: string;
  json: string;
  seedBase: number;
  jobs: number;
}

interface WorkUnit {
  kind: 'full' | 'gauntlet' | 'enforcement';
  strategy: StrategyId;
  level: number;
  seeds: number[];
  duration: number;
  bare?: boolean;
}

function parseArgs(argv: string[]): Args {
  const args: Args = {
    seeds: 12,
    duration: 2400,
    gauntletSeeds: 6,
    gauntletDuration: 600,
    only: 'all',
    json: 'balance-results.json',
    seedBase: 1000,
    jobs: 4,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = () => Number(argv[++i]);
    if (arg === '--quick') {
      args.seeds = 4;
      args.duration = 1200;
      args.gauntletSeeds = 3;
      args.gauntletDuration = 450;
    } else if (arg === '--seeds') args.seeds = next();
    else if (arg === '--duration') args.duration = next();
    else if (arg === '--gauntlet-seeds') args.gauntletSeeds = next();
    else if (arg === '--gauntlet-duration') args.gauntletDuration = next();
    else if (arg === '--seed-base') args.seedBase = next();
    else if (arg === '--jobs') args.jobs = next();
    else if (arg === '--only') args.only = argv[++i];
    else if (arg === '--json') args.json = argv[++i];
  }
  return args;
}

function runUnit(unit: WorkUnit): RunResult[] {
  return unit.seeds.map((seed) => {
    if (unit.kind === 'full') {
      return runSimulation({
        strategy: unit.strategy,
        seed,
        durationSeconds: unit.duration,
        scenario: 'full-run',
      });
    }
    if (unit.kind === 'gauntlet') {
      return runSimulation({
        strategy: unit.strategy,
        seed,
        durationSeconds: unit.duration,
        scenario: `gauntlet-L${unit.level}`,
        engine: gauntletEngine(unit.strategy, unit.level, seed),
        allowDigging: false,
      });
    }
    return runEnforcementScenario(unit.strategy, unit.level, seed, unit.bare ?? false);
  });
}

// Worker mode: run one unit, print results JSON, exit.
const workerIndex = process.argv.indexOf('--worker');
if (workerIndex >= 0) {
  const unit = JSON.parse(process.argv[workerIndex + 1]) as WorkUnit;
  process.stdout.write(JSON.stringify(runUnit(unit)));
  process.exit(0);
}

const args = parseArgs(process.argv.slice(2));
const competent: StrategyId[] = ['trap', 'monster', 'legal', 'combo'];
const units: WorkUnit[] = [];
const seedList = (base: number, count: number) =>
  Array.from({ length: count }, (_, i) => base + i * 37);

if (args.only === 'all' || args.only === 'full') {
  for (const strategy of STRATEGIES) {
    units.push({
      kind: 'full',
      strategy,
      level: 0,
      seeds: seedList(args.seedBase, args.seeds),
      duration: args.duration,
    });
  }
}
if (args.only === 'all' || args.only === 'gauntlet') {
  for (const level of [1, 2, 3, 5, 7, 10]) {
    for (const strategy of [...competent, 'idle' as StrategyId]) {
      units.push({
        kind: 'gauntlet',
        strategy,
        level,
        seeds: seedList(args.seedBase + 5000 + level * 101, args.gauntletSeeds),
        duration: args.gauntletDuration,
      });
    }
  }
}
if (args.only === 'all' || args.only === 'enforcement') {
  for (const level of [1, 3, 5]) {
    for (const strategy of competent) {
      units.push({
        kind: 'enforcement',
        strategy,
        level,
        seeds: seedList(args.seedBase + 9000 + level * 101, args.gauntletSeeds),
        duration: 600,
      });
    }
    units.push({
      kind: 'enforcement',
      strategy: 'idle',
      level,
      seeds: seedList(args.seedBase + 9500 + level * 101, args.gauntletSeeds),
      duration: 600,
      bare: true,
    });
  }
}

// Split seed lists into small chunks so lanes stay balanced.
const chunked: WorkUnit[] = [];
for (const unit of units) {
  for (let i = 0; i < unit.seeds.length; i += 2) {
    chunked.push({ ...unit, seeds: unit.seeds.slice(i, i + 2) });
  }
}
units.length = 0;
units.push(...chunked);

const started = Date.now();
const results: RunResult[] = [];
let nextUnit = 0;
let finishedUnits = 0;

function runWorker(unit: WorkUnit): Promise<RunResult[]> {
  return new Promise((resolve, reject) => {
    execFile(
      process.execPath,
      [
        'node_modules/vite-node/vite-node.mjs',
        'scripts/simulate-balance.ts',
        '--worker',
        JSON.stringify(unit),
      ],
      { maxBuffer: 64 * 1024 * 1024 },
      (error, stdout) => {
        if (error) reject(error);
        else {
          try {
            resolve(JSON.parse(stdout) as RunResult[]);
          } catch (parseError) {
            reject(parseError);
          }
        }
      },
    );
  });
}

async function lane(): Promise<void> {
  while (nextUnit < units.length) {
    const unit = units[nextUnit++];
    const unitResults = args.jobs <= 1 ? runUnit(unit) : await runWorker(unit);
    results.push(...unitResults);
    finishedUnits += 1;
    console.log(
      `[${finishedUnits}/${units.length}] ${unit.kind} ${unit.strategy}` +
        `${unit.level ? ` L${unit.level}` : ''} (${Math.round((Date.now() - started) / 1000)}s)`,
    );
  }
}

await Promise.all(Array.from({ length: Math.max(1, args.jobs) }, () => lane()));

const aggregates = aggregate(results);
console.log('\n=== Aggregate ===');
console.log(formatAggregateTable(aggregates));
console.log('\n=== Milestones (full runs) ===');
console.log(formatMilestoneTable(aggregates.filter((a) => a.scenario === 'full-run')));
const violations = results.flatMap((r) => r.invariantViolations);
console.log(
  `\n${results.length} runs in ${Math.round((Date.now() - started) / 1000)}s; invariant violations: ${violations.length}`,
);
if (violations.length > 0) console.log(violations.slice(0, 10).join('\n'));
writeFileSync(args.json, JSON.stringify({ args, aggregates, results }, null, 2));
console.log(`raw results -> ${args.json}`);
