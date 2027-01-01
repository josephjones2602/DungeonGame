# Balance simulation harness + tuning pass (2026-12-30)

Headless bot simulations of the real deterministic engine, used to tune
constants with evidence instead of vibes. Bots are not humans: they decide
every 5 sim-seconds, take at most 2 successful actions per decision, use
only the public legal-action API, and never feed resonance observations
(a human's attention would only help), so bot results are a conservative
floor for competent play and an optimistic ceiling for reaction speed.

## Running it

```sh
npm run simulate              # full suite: 342 runs, ~13 min on 4 jobs
npm run simulate -- --quick   # smaller/faster subset for iteration
npm run simulate -- --only full|gauntlet|enforcement
npm run simulate -- --seeds 12 --duration 2400 --gauntlet-seeds 6 --jobs 4
```

Raw per-run JSON goes to `balance-results.json` (gitignored); this file is
the committed summary. The sim ticks in 1s steps; the engine substeps
internally at 0.1s, so tick size does not change outcomes. Engine seed +
bot seed fully determine a run (smoke-tested in
`tests/balance-harness.test.ts`, which also guards idle-no-progress,
first-party survival, and enforcement dispatch; the full sim stays out of
`npm test`).

## Harness design

Strategies (`scripts/balance/harness.ts`):

- **trap** — trap-heavy: 3 traps/room, trap rooms/gates, few monsters.
- **monster** — monster-heavy: spawner dens, strong species, 1 trap/room.
- **legal** — economy/legal: toll-gate cycles, contracts, merchant,
  impress on a human cadence, no corpse absorption after rules are known.
- **combo** — combination/affinity: labs/fungal/runic rooms, combines
  discovered elements every ~90s.
- **naive** — random baseline: digs corridors, traps, slimes, absorbs.
- **idle** — AFK control: does nothing.

All competent bots designate a boss room, build the stair when gated open,
harvest discoveries, collect plot drops, promote veterans, and keep one
monster on `follow` command as a core guard (the core relocates on every
excavation, so a static guard gets left behind — the first harness version
lacked this and competent bots died to undefended cores; that was a bot
flaw, fixed before tuning, and it is also a real lesson for human players).

Scenarios:

- **full-run** — bare start, 2400s (40 min), 12 seeds per strategy.
  Milestones: discovery (67 mana), first party, first kill, inspector
  (20 kills), levels 2/3/5, boss designated, floor 2, enforcement.
- **gauntlet-L{1,2,3,5,7,10}** — fixture dungeon at a fixed level
  (chain of rooms, core at back, strategy-allocated traps/monsters,
  discovered, elements/blueprints granted), bot defends for 600s without
  digging. Note: defense spending still raises mana-spent, so level
  drifts upward during the gauntlet; the fixture is a prepared dungeon,
  not a typical messy one.
- **enforcement-L{1,3,5}** — rules known, one warning issued, reputation
  −30; the dungeon absorbs a corpse (second breach) and must survive the
  team. **enforcement-bare** is the same trigger with no defenses and an
  idle bot: it must be lethal.

Metrics per run: game over/ending, core HP final/min/damage taken, level,
mana spent, rooms/floors, kills, monsters lost, party outcomes
(wiped/fled-or-mixed/reached core), first-party outcome, enforcement
teams/repelled, boss deaths, reputation final/min/max, contracts, toll
income, tourists, mana/DP final, starved/surplus sample fractions,
longest quiet stretch, action ok/failed counts, milestone times,
invariant violations (0 in all reported suites).

## Tuning targets (stated before tuning)

1. First party survivable by a prepared competent bot (core reach ~0%),
   threatening to idle/naive.
2. Mid-game parties sometimes wiped, often flee; rarely reach the core
   against a competent bot (<15% of parties).
3. Competent full-run death by 40 min should be possible but not near-
   certain (target <50%; baseline was 98%).
4. Enforcement beatable by a dug-in dungeon (survival 40–90% by level),
   lethal to a bare one (~100% death).
5. Economy neither starves (starved samples <40%) nor floods
   (surplus samples <30%, end mana not in the thousands).
6. Legal path viable: reputation can climb positive and contracts/tolls
   pay, without needing kills to progress.
7. Progression pace: discovery ~2–3 min, level 2 ~6–8 min, level 5 /
   floor 2 ~15–30 min for an optimal bot (humans will be slower).
8. No strategy dominates: naive must not out-survive competent bots;
   idle never progresses.
9. Joseph's specified numbers preserved: 67-mana discovery, 200
   mana/level, 30% plot drops, 20-kill inspector, parties of 3–5,
   floors every 5 levels. None were changed.

## Baseline (before tuning, 342 runs)

Full runs, competent bots pooled (48 runs): **98% dead by 40 min**,
level 4.5, 13.3 kills, 5.0 parties, 19% of parties wiped, 7% reached
core, reputation −13, end mana 625, surplus 20%, starved 24%.
Milestones: discovery 108s, first party 177s, level 2 at 243s (94% hit),
level 3 at 384s, level 5 at 650s (42%), inspector 826s (23% hit),
floor 2 at 666s (40%).

Outliers that drove tuning:

- **Naive dominated**: 17% dead, level 5.8, 114 kills, 87% parties wiped,
  end mana 3185. A tiny dungeon with slimes concentrated in the core room
  and a low threat level beat growing. Defense did not scale with dungeon
  level while party HP/damage did, so growth was punished.
- **Enforcement was a death sentence**: 96–100% dead even dug-in at
  L1/L3/L5 (bare also 100%, as intended).
- **Economy flooded late**: end mana 439–788 for competent bots despite
  dying early; naive 3185, gauntlet surplus samples 40–67%.
- **Progression too fast**: level 2 at ~4 min, level 5/floor 2 at ~11 min
  for optimal bots.
- **Legal path starved**: reputation −10 final despite tolls/contracts;
  toll fairness paid reputation once ever, tourists required rep ≥20.
- **Impress exploit**: free, no cooldown, +5 with a boss room designated
  (itself free) — spam to +100 reputation in ~20 clicks.
- **Engine bug**: after a non-death ending (e.g. Core Ascension),
  `checkEndings` returned early forever, so core HP ran to −2821 and the
  game never ended. Fixed: a shattered core ends the game even after
  another ending.
- **Performance**: `refreshRoomLocks` recomputed BFS depths per room;
  adjacency/depth caching (behavior-preserving, identical probe outcomes)
  cut gauntlet runs from ~16–30s to ~2s. This should also help frame
  rate, since the scene reads state frequently. Quest remains untested.

Caveat on comparability: the baseline gauntlet/enforcement bots still dug
(raising level/threat mid-scenario) and full-run bots lacked the core-
follow guard, combat-priority reactions, and concentrated deep-room
monster placement (the single biggest bot improvement: spreading monsters
mid-dungeon got them picked off; concentrating deep, like the naive bot
accidentally did in the core room, roughly halved competent death).
Those harness flaws were fixed before the after-suite, so before/after
deltas mix harness and tuning effects. The direction of every change is
still readable, but do not treat the deltas as pure tuning.

## Constants changed (old → new, why)

Economy / pace (`src/game/emission.ts`):

- Mana regen divisor 20 → 40; DP regen divisor 20 → 34. Late economy
  flooded and levels came too fast; bare-start regen is still enough to
  dig the first corridor from the 12-mana seed. Discovery moved from
  ~108s to ~230s for optimal bots — slower than the 2–3 min target,
  accepted in exchange for the later pace (level 2 ~7 min, level 5
  ~15–20 min).
- Kill rewards: mana 8 + 2·(threat−1) → 6 + (threat−1); DP
  5 + (threat−1) → 4 + floor((threat−1)/2). Established dungeons were
  drowning in kill income.

Threat vs defense scaling (`src/game/engine.ts`):

- Party leader HP 24 + 6·(threat−1) → 24 + 5·(threat−1); damage bonus
  floor((t−1)/2) → floor((t−1)/3). Parties out-scaled defenses.
- Spawned monster HP now scales +15% per dungeon level above 1 (was
  flat), and dungeon-monster damage +5% per level. Growth must pay.
- Monster base damage 3 + 3·stage → 4 + 3·stage; monster base HP
  +~20% across species (slime 18 → 22 … gargoyle 44 → 53); party damage
  vs monsters 2–6 → 2–5 per hit.
- Core HP 100 → 150, core regen 0.05 → 0.08 HP/s. Buys reaction time;
  an undefended core still dies.
- Rival-dungeon delve weight 3 + 0.7·depth → 1.5 + 0.7·depth. Early
  rival delves were a coin-flip core snipe; depth scaling preserves the
  late-game threat.
- Trap damage gains +(dungeonLevel − 1) (was flat 6 + 3·traps).
- Rival servants' core damage 2–4 → 1–3 per hit. A rival delve could
  snipe an undefended core in ~50s; still dangerous, less of a coin flip.

Enforcement (`src/game/engine.ts`, `src/game/reputation.ts`):

- Captain HP 130 → 100; enforcers 95–114 → 72–87; per-level HP +6 → +4.
- Enforcement damage vs monsters 6–11 → 5–9; vs core 6–10 → 5–8.
- Severity: suspect threat/team bonus +2/+2 → +1/+1; condemned
  +3/+3 → +2/+2. Dug-in dungeons should sometimes repel the team;
  bare ones still die (verified 100%).

Legal path (`src/game/reputation.ts`, `src/game/engine.ts`):

- Reputation deltas: toll_fair 2 → 3, tourist_happy 3 → 4,
  contract_complete 8 → 10, spared_party 2 → 3.
- Toll fairness now pays per 50 DP of lifetime toll income (was once
  ever). Tourist trickle gate rep ≥20 → ≥10, interval 180s → 120s.
- Impress cooldown: none → 480s (`IMPRESS_COOLDOWN_SECONDS`, stored as
  `guild.lastImpressAt`, save-hydrated). Closes the spam exploit while
  keeping inspections meaningful.

Bug fix (not tuning): core death after a non-death ending now ends the
game; core HP no longer runs negative past an epilogue.

## After tuning (342 runs, same seeds/durations)

| metric (full runs, 40 min) | before | after |
|---|---|---|
| competent bot death | 98% | **40%** |
| naive bot death | 17% | 25% |
| competent level / kills / parties | 4.5 / 13 / 5.0 | 10.4 / 77 / 17.6 |
| parties wiped / reached core | 19% / 7% | 52% / 1% |
| discovery / first party | 108s / 177s | 224s / 297s |
| level 2 / level 5 / floor 2 | 243s / 650s / 666s | 394s / 936s / 943s |
| inspector hit rate | 23% | 71% |
| competent reputation | −13 | −66 |
| competent end mana / surplus samples | 625 / 20% | 2967 / 44% |
| gauntlet death (L1–L10, competent) | 17–42% | 0% |
| enforcement death dug-in (L1/L3/L5) | 96–100% | 0% |
| enforcement death bare | 100% | 100% |

Per strategy after: trap 25% dead, combo 33%, monster 42%, legal 58%,
naive 25%, idle 0% (and 0 progress: no discovery, level 1).

## Targets: met / missed

1. First party: **mostly met** — competent bots survive it; core reach
   on the first party still happens for the trap bot (6/12 seeds, core
   survives), 0–1/12 for the others.
2. Mid-game parties: **met** — 52% wiped, most of the rest flee, 1%
   reach the core.
3. Competent death by 40 min: **met** — 98% → 40%.
4. Enforcement: **half met** — bare is lethal (100%), but a dug-in
   fixture now always repels the team (0% death at L1/L3/L5). The
   fixture is a prepared, concentrated defense; a messy real dungeon
   at reputation −30 will fare worse. Flagged, not chased further:
   re-hardening enforcement was what made it a death sentence before.
5. Economy: **missed late** — starved samples 22% (fine), but end mana
   ~3000 and surplus samples 44% for established dungeons. Kill/absorb
   income outruns flat costs once a dungeon is established; a late-game
   mana sink (scaling costs) is a design decision for Joseph, not a
   constant tweak, so it is flagged below rather than invented here.
6. Legal path: **missed on reputation** — legal bot survives better
   (100% → 58% dead), completes contracts (0.58/run) and tolls (162 DP),
   but reputation still ends at −40 because its defenses kill fleeing
   adventurers after the rules are known. A human legal player would
   run weaker defenses and spare parties; the bot does not. The impress
   exploit is closed regardless.
7. Pace: **mostly met** — level 2 at ~6.5 min, level 5/floor 2 at
   ~15.5 min; discovery at ~3.7 min is slower than the 2–3 min target.
8. No dominance: **mostly met** — naive (25% dead) no longer laps the
   field (trap also 25%, combo 33%); idle never progresses. Naive
   remains a legitimate concentrated-defense playstyle.
9. Joseph's numbers: **preserved**, all of them.

## Flags for Joseph

- None of your specified numbers (67 / 200 / 30% / 20 / 3–5 / 5) were
  changed; the data did not indict them.
- The naive tiny-dungeon strategy was genuinely strong. Tuning made
  growth pay better, but a concentrated core-room defense remains a
  legitimate playstyle, not an exploit.
- Boss-room designation is free and can be prepared before level 5;
  the stair stays level-gated. Left as designed.
- Late-game mana flood: established dungeons end 40 min with ~3000 mana
  because costs are flat while kill/absorb income scales. A sink
  (level-scaled trap/monster costs, upkeep, or a prestige spend) would
  fix it, but each changes how the game feels, so it needs your call.
- Legal reputation: even a toll/contract bot ends negative because
  automated defenses kill fleeing parties. If the legal path should be
  reputation-positive by default, options include a 'spare fleeing'
  monster command or smaller fleeing-killed penalties after the first
  warning — again a design call, flagged not made.
- Balance is simulation-only: bots ≠ humans, resonance attention is not
  modeled (it only helps the player), and physical Quest 2 is untested.

## Engine integration note (2026-12-30, village/terrain/nemesis phase)

Arrival pressure is now modulated by season/phase (`arrivalProfile`):
party emission lambda scales by `partyWeight`, tourist/festival counts by
`touristWeight`/`festivalWeight` (festivals postpone up to 3x to prefer
summer/daylight), and night/winter parties can be dark parties
(countermeasure-heavy, extra trap kit). `threatBias` applies only as a
small HP/fear modifier and composition flavour — party `threatLevel`
remains exactly the dungeon level, per Joseph's rule. Terrain (fire/
spores/etc.) adds cell-precise damage and path avoidance; nemesis raids
add a recurring named party on a cooldown. Joseph's numbers unchanged
(67 / 200-per-level / 30% drops, of which 35% are letters / 20-kill
inspector / parties 3-5 / floor every 5 levels).

Quick sim after integration (`npm run simulate -- --quick`, 159 runs,
357s): invariant violations 0; full-run competent-bot death 25% on the
quick subset's 4 seeds/strategy (naive/trap rows; small-sample), gauntlet
death 0% except trap-L3 33% (1/3 seeds), idle still never progresses,
discovery ~241-356s, first party ~315-430s. No target broke badly, so
no constants were tuned in this phase; a full 342-run sim should be
re-run before the next tuning pass.

## Mana sink + spare-the-fleeing (2026-12-30, Joseph's directive)

Implemented both flagged fixes:

- **Level-scaled costs**: excavation/spawn/trap/combine/reshape mana =
  `ceil(base × (1 + 0.08 × (dungeonLevel − 1)))`, DP =
  `ceil(base × (1 + 0.04 × (level − 1)))`. Level 1 is exactly catalog
  price (first corridor 10 mana, bare start intact); L5 mana ×1.32,
  L10 ×1.72. Ghost preview / tool label / stat screen / bots
  all price through the same helpers as the charge.
- **Prestige spending**: six repeatable tracks (Core Sanctum, Village
  Monument & Festival Endowment, Monster Lair Masterwork, Trap
  Masterwork, Wisp Regalia, Emission Lens), next tier =
  `round(base × 1.65^tier / 5) × 5` mana, small/capped/cosmetic
  effects, saved (save v3, v1/v2 migrate), stat-screen section,
  in-world visuals, keyboard (`,/.` select, `;` buy, `Shift+;` lens)
  + VR prestige wheel page. **Prestige spend does not count toward
  manaSpentTotal/level** — an earlier iteration that counted it
  inflated bot dungeons to level ~26–29 by 40 min (spend → level →
  threat + scaled costs → spend); as a pure sink it drains the bank
  without raising the grade.
- **Spare the fleeing**: `Z` / click a fleeing adventurer / VR wheel
  orders all defenses to spare fleeing parties for 120s; `Shift+Z`
  toggles the standing Mercy stance (**default off**; first fleeing
  party whispers the command). Monsters/boss AI break off and
  retarget, possessed boss refuses fleeing-only targets and lock-in
  releases, traps (incl. sprung and guest-body) stay silent and armed,
  gate opens toll-free, reputation `spared_party` once per party, no
  fleeing-mercy breach, survivors still report (countermeasures /
  nemesis learn; spared nemesis softens toward conversion). Fleeing
  enforcement withdraws = repelled with no reputation hit; inspector
  never a target; burning terrain and rival monsters take no orders;
  host mercy covers fleeing guests (event relayed to their feed).
  Legal bot enables the stance; competent bots buy prestige from
  surplus (legal leans monument/sanctum/lens).

Evidence: quick suite 159 runs, 0 invariant violations (legal full-run
rep +6 at 20 min, fleeing kills 0, 4.8 spared parties/run; gauntlet
death 0% competent; enforcement bare 100% dead, dug-in legal 0%).
Full-run suite (72 runs, 40 min, 12 seeds/strategy, same seeds as the
tuning pass; 0 invariant violations):

| metric (full runs, 40 min) | before (tuning pass) | after (sink + mercy) |
|---|---|---|
| competent bot death | 40% | **38%** |
| competent level / kills / parties | 10.4 / 77 / 17.6 | 16.1 / 68 / 17.1 |
| parties wiped / reached core | 52% / 1% | 42% / 6% |
| competent end mana / surplus samples | 2967 / 44% | **184 / 16%** |
| competent prestige spent (tiers) | — | 1633 mana (7.1 tiers) |
| legal reputation | −40 | **−9** |
| legal fleeing kills / spared parties | (defenses killed fleeing) | **0.6 / 13.6 per run** |
| legal contracts / toll DP | 0.58 / 162 | 1.08 / 244 |
| naive death / end mana | 25% / — | 25% / 1552 (no prestige, by design) |

Per strategy after: trap 33% dead (prestige 1887), monster 50%
(2231), legal 50% (607, rep −9), combo 17% (1808), naive 25%, idle 0%
(no progress). Honest caveats: level still inflates vs the tuning
pass (16.1 vs 10.4) because scaled costs themselves spend more mana
per action — parties arrive at higher threat, core-reach rose 1% → 6%
and wiped fell 52% → 42%, while death held ~flat. Legal reputation is
much improved but still slightly negative on average: mercy removed
the fleeing-kill tank (−40 → −9, fleeing kills ~0), the remainder is
ordinary kill/enforcement reputation the legal bot still earns.
Starved samples rose (competent 31%); the sink works, arguably a
touch hard for the legal bot (42% starved, end mana 102). Joseph's
numbers preserved (67 / 200 / 30% / 20 / 3–5 / floors per 5).

## Intuitive-mechanics rework (2026-12-31)

UX only, plus terrain seeding by room kind/trap (fungal→spores,
mossy→water, alchemy/torchlit/trap→oil; trap sparks ignite/spill oil)
so terrain physics is plannable. DP renamed **Dread** in all
player-facing text (save field `dp` unchanged). Quick sim
(`npm run simulate -- --quick`, 159 runs, 364s): **0 invariant
violations**; gauntlet death 0% all strategies/levels shown;
full-run quick subset (4 seeds/strategy, 20 min): combo/monster/
naive 25% dead, trap 50%, legal 75% (3/4, small sample; legal
reputation +8.5 mean, end mana 77), idle 0% no progress; discovery
241–356s, first party 315–430s. No constants tuned; legal quick
death is small-sample noise to watch in the next full sim.
Joseph's numbers preserved (67 / 200 / 30% / 20 / 3–5 / floors per 5).

## Ground-up reimagining (2027-01-01)
One-resource economy: Dread merged into mana (catalog dp costs folded
at half rate into mana costs; rewards/tolls/contracts pay mana).
Quick sim after merge: 159 runs, 0 invariant violations; discovery
~170-272s by strategy, first party ~240-346s, gauntlet death 0% in
sampled rows. Bots use the same legal-action API; no bot rewrite was
needed beyond the merged currency. Full suite not re-run for this note.
