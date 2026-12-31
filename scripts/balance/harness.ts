/**
 * Headless balance simulation harness.
 *
 * Bot players drive the real deterministic engine through its public
 * legal-action API only (buildAt / placeTrap / spawnMonster / combine /
 * manipulate / guildAction / acceptContract / merchantBuy /
 * designateBossRoom / buildStairDown / absorbItem / promoteBoss).
 * No rendering, no state poking except in the gauntlet fixtures, which
 * use the engine's own initialOverrides fixture hook to stand up a
 * dungeon of a given level and then let the bot defend it legally.
 *
 * Determinism: engine seed + bot seed fully determine a run. The sim
 * ticks in 1s steps (engine substeps internally at 0.1s, so tick size
 * does not change outcomes) and bots decide every 5 sim-seconds with
 * at most 2 successful actions per decision — a rough human reaction
 * budget. Bots never feed resonance observations: a human's attention
 * would only help, so bot results are a conservative floor.
 */
import { BUILD_OPTIONS, COMBINE_ELEMENTS, MONSTER_OPTIONS } from '../../src/game/catalog';
import { createGameEngine } from '../../src/game/engine';
import {
  levelScaledCosts,
  PRESTIGE_CATALOG,
  type PrestigeId,
  prestigeNextCost,
  prestigeTier,
} from '../../src/game/prestige';
import type { GameEngine, GameState, Monster, Room } from '../../src/game/types';
import { mulberry32 } from '../../src/util';

export type StrategyId = 'trap' | 'monster' | 'legal' | 'combo' | 'naive' | 'idle';

export const STRATEGIES: StrategyId[] = ['trap', 'monster', 'legal', 'combo', 'naive', 'idle'];

interface StrategyConfig {
  label: string;
  /** Room kinds in preference order. */
  roomPrefs: string[];
  /** Monster species in preference order. */
  monsterPrefs: string[];
  /** Target living monsters as a function of dungeon level. */
  monsterTarget: (level: number) => number;
  /** Target placed traps per eligible room. */
  trapsPerRoom: number;
  /** Target ready+excavating player rooms as a function of level. */
  roomTarget: (level: number) => number;
  /** Keep this much mana unspent when digging (defense reserve). */
  digReserveMana: number;
  /** Seconds between combination attempts (Infinity = never). */
  combineEverySeconds: number;
  /** Cycle the entrance gate through tolled episodes. */
  tollGate: boolean;
  acceptContracts: boolean;
  /** Seconds between guild impress attempts (Infinity = never). */
  impressEverySeconds: number;
  /** Absorb corpses even after the guild rules are known. */
  absorbCorpseAfterRules: boolean;
  /** Standing Mercy stance on (legal path). */
  useMercyStance: boolean;
  /** Prestige tracks in preference order for surplus mana. */
  prestigePrefs: PrestigeId[];
}

const CONFIGS: Record<Exclude<StrategyId, 'naive' | 'idle'>, StrategyConfig> = {
  trap: {
    label: 'Trap-heavy',
    roomPrefs: [
      'build_trap_room',
      'build_locked_gate',
      'build_corridor',
      'build_torchlit_hall',
      'build_spawner_den',
    ],
    monsterPrefs: ['gargoyle', 'spider', 'skeleton', 'slime'],
    monsterTarget: (level) => 2 + level,
    trapsPerRoom: 3,
    roomTarget: (level) => 5 + level,
    digReserveMana: 10,
    combineEverySeconds: 600,
    tollGate: false,
    acceptContracts: false,
    impressEverySeconds: Number.POSITIVE_INFINITY,
    absorbCorpseAfterRules: false,
    useMercyStance: false,
    prestigePrefs: ['trap_masterwork', 'core_sanctum', 'lair_masterwork', 'wisp_regalia'],
  },
  monster: {
    label: 'Monster-heavy',
    roomPrefs: [
      'build_spawner_den',
      'build_fungal_cavern',
      'build_mossy_ruins',
      'build_corridor',
      'build_torchlit_hall',
    ],
    monsterPrefs: [
      'wraith',
      'gargoyle',
      'spore_priest',
      'mimic',
      'goblin',
      'spider',
      'skeleton',
      'slime',
    ],
    monsterTarget: (level) => 3 + level * 2,
    trapsPerRoom: 1,
    roomTarget: (level) => 5 + level,
    digReserveMana: 15,
    combineEverySeconds: 600,
    tollGate: false,
    acceptContracts: false,
    impressEverySeconds: Number.POSITIVE_INFINITY,
    absorbCorpseAfterRules: false,
    useMercyStance: false,
    prestigePrefs: ['lair_masterwork', 'core_sanctum', 'trap_masterwork', 'wisp_regalia'],
  },
  legal: {
    label: 'Economy/legal',
    roomPrefs: [
      'build_treasure_vault',
      'build_torchlit_hall',
      'build_library',
      'build_mossy_ruins',
      'build_corridor',
    ],
    monsterPrefs: ['goblin', 'spider', 'skeleton', 'slime'],
    monsterTarget: (level) => 3 + level,
    trapsPerRoom: 2,
    roomTarget: (level) => 6 + level,
    digReserveMana: 10,
    combineEverySeconds: 900,
    tollGate: true,
    acceptContracts: true,
    impressEverySeconds: 240,
    absorbCorpseAfterRules: false,
    useMercyStance: true,
    prestigePrefs: [
      'village_monument',
      'core_sanctum',
      'emission_lens',
      'wisp_regalia',
      'lair_masterwork',
      'trap_masterwork',
    ],
  },
  combo: {
    label: 'Combination/affinity',
    roomPrefs: [
      'build_alchemy_lab',
      'build_fungal_cavern',
      'build_runic_chamber',
      'build_library',
      'build_mossy_ruins',
      'build_corridor',
    ],
    monsterPrefs: ['spore_priest', 'mimic', 'wraith', 'spider', 'slime'],
    monsterTarget: (level) => 3 + level,
    trapsPerRoom: 2,
    roomTarget: (level) => 5 + level,
    digReserveMana: 20,
    combineEverySeconds: 90,
    tollGate: false,
    acceptContracts: true,
    impressEverySeconds: Number.POSITIVE_INFINITY,
    absorbCorpseAfterRules: false,
    useMercyStance: false,
    prestigePrefs: [
      'core_sanctum',
      'emission_lens',
      'lair_masterwork',
      'trap_masterwork',
      'wisp_regalia',
    ],
  },
};

export interface PartyRecord {
  partyId: string;
  threatLevel: number;
  size: number;
  arrivedAt: number;
  resolvedAt: number | null;
  outcome: 'wiped' | 'fled' | 'mixed' | 'active';
  reachedCore: boolean;
  isEnforcement: boolean;
  isVisitor: boolean;
}

export interface RunResult {
  strategy: StrategyId;
  seed: number;
  scenario: string;
  durationSeconds: number;
  gameOver: boolean;
  ending: string | null;
  coreHpFinal: number;
  coreHpMin: number;
  coreDamageTaken: number;
  dungeonLevelFinal: number;
  manaSpentTotal: number;
  roomsFinal: number;
  floorsUnlocked: number;
  kills: number;
  monstersLost: number;
  parties: PartyRecord[];
  partiesArrived: number;
  partiesWiped: number;
  partiesFled: number;
  partiesReachedCore: number;
  firstPartyOutcome: string | null;
  firstPartyReachedCore: boolean | null;
  enforcementTeams: number;
  enforcementRepelled: number;
  bossDeaths: number;
  reputationFinal: number;
  reputationMin: number;
  reputationMax: number;
  contractsCompleted: number;
  tollIncomeTotal: number;
  touristsHosted: number;
  manaFinal: number;
  prestigeSpent: number;
  prestigeTiers: number;
  fleeingKills: number;
  sparedParties: number;
  dpFinal: number;
  manaStarvedFraction: number;
  dpStarvedFraction: number;
  manaSurplusFraction: number;
  longestQuietSeconds: number;
  actionsOk: number;
  actionsFailed: number;
  milestones: Record<string, number | null>;
  invariantViolations: string[];
}

interface BotMemory {
  lastCombineAt: number;
  lastImpressAt: number;
  gatePhaseUntil: number;
  gateTolled: boolean;
  combinePairIndex: number;
}

function readyRooms(state: GameState): Room[] {
  return state.rooms.filter((r) => r.status === 'ready');
}

function eligibleTrapRooms(state: GameState): Room[] {
  return readyRooms(state).filter(
    (r) => r.kind !== 'entrance' && r.kind !== 'tutorial' && r.kind !== 'starter_tunnel',
  );
}

/** Depth proxy for placement: +z is away from the entrance (z=-2). */
function cellScore(x: number, z: number): number {
  return z * 2 + Math.abs(x) * 0.5;
}

export class Bot {
  private memory: BotMemory = {
    lastCombineAt: -Infinity,
    lastImpressAt: -Infinity,
    gatePhaseUntil: 0,
    gateTolled: false,
    combinePairIndex: 0,
  };
  actionsOk = 0;
  actionsFailed = 0;
  /** Placements canBuildAt rejected recently; don't re-validate them. */
  private digFailures = new Map<string, number>();

  constructor(
    private strategy: StrategyId,
    private rng: () => number,
    private allowDigging = true,
  ) {}

  private act(result: { ok: boolean }): boolean {
    if (result.ok) this.actionsOk += 1;
    else this.actionsFailed += 1;
    return result.ok;
  }

  /** One decision point. Returns number of successful actions. */
  decide(engine: GameEngine): number {
    if (this.strategy === 'idle') return 0;
    if (this.strategy === 'naive') return this.decideNaive(engine);
    const cfg = CONFIGS[this.strategy];
    const state = engine.getState();
    if (state.gameOver) return 0;
    if (cfg.useMercyStance && !state.mercy.stance) engine.setMercyStance(true);
    let done = 0;
    const budget = 2;
    const step = (fn: () => boolean): void => {
      if (done < budget && fn()) done += 1;
    };

    const underAttack = state.intruders.some((i) => i.alive && !i.isVisitor && !i.isInspector);
    if (underAttack) {
      step(() => this.tryCoreGuard(engine, state, cfg));
      step(() => this.tryTraps(engine, state, cfg));
      step(() => this.trySpawn(engine, state, cfg, true));
      if (done > 0) return done;
    }
    // A truly fat bank prestiges first: hoarding is bait (emission).
    if (state.mana > 800) step(() => this.tryPrestige(engine, state, cfg));
    // Boss room + stair progression first (free, gated by level).
    step(() => this.tryBossProgression(engine, state));
    // Contracts and merchant.
    if (cfg.acceptContracts) {
      step(() => {
        const offered = state.contracts.find((c) => c.status === 'offered');
        return offered ? this.act(engine.acceptContract(offered.id)) : false;
      });
    }
    step(() => this.tryMerchant(engine, state));
    // Legal gate tolling cycle: toll ~80s, open ~40s (inside guild limits).
    if (cfg.tollGate) step(() => this.tryGateCycle(engine, state));
    // Impress the guild on a human-plausible cadence.
    if (
      state.time - this.memory.lastImpressAt >= cfg.impressEverySeconds &&
      state.reputation < 80
    ) {
      step(() => {
        this.memory.lastImpressAt = state.time;
        return this.act(engine.guildAction('impress'));
      });
    }
    // Absorb inventory / harvest / collect drops (economy upkeep).
    step(() => this.tryAbsorb(engine, state, cfg));
    step(() => this.tryHarvestOrDrop(engine, state));
    // Defense targets. A core guard first: rival servants and anything
    // that slips the gauntlet march straight for the core, and traps do
    // not bite monsters — an undefended core room is a death sentence
    // a human player would not leave standing.
    step(() => this.tryCoreGuard(engine, state, cfg));
    step(() => this.tryTraps(engine, state, cfg));
    step(() => this.trySpawn(engine, state, cfg));
    step(() => this.tryPromote(engine, state));
    // A fat bank buys prestige before more digging (the mana sink).
    if (state.mana > 500) step(() => this.tryPrestige(engine, state, cfg));
    // Grow (full runs only; gauntlets defend a fixed-level fixture).
    if (this.allowDigging) step(() => this.tryDig(engine, state, cfg));
    // Combinations.
    if (state.time - this.memory.lastCombineAt >= cfg.combineEverySeconds) {
      step(() => this.tryCombine(engine, state));
    }
    // Spend surplus on extra defense so hoarding is not the strategy.
    if (state.mana > 80) {
      step(() => this.trySpawn(engine, state, cfg, true));
      step(() => this.tryTraps(engine, state, cfg, true));
    }
    // Prestige sink: banked mana above a sane buffer buys the next
    // preferred prestige tier (legal/economy leans in hardest).
    step(() => this.tryPrestige(engine, state, cfg));
    return done;
  }

  private tryPrestige(engine: GameEngine, state: GameState, cfg: StrategyConfig): boolean {
    const buffer = this.strategy === 'legal' ? 120 : 180;
    if (state.mana < buffer + 100) return false;
    for (const id of cfg.prestigePrefs) {
      const cost = prestigeNextCost(id, prestigeTier(state, id));
      if (state.mana - cost >= buffer) return this.act(engine.purchasePrestige(id));
    }
    // Cheapest remaining track if preferences are all dear.
    const cheapest = PRESTIGE_CATALOG.map((d) => d.id).sort(
      (a, b) =>
        prestigeNextCost(a, prestigeTier(state, a)) - prestigeNextCost(b, prestigeTier(state, b)),
    )[0];
    const cost = prestigeNextCost(cheapest, prestigeTier(state, cheapest));
    if (state.mana - cost >= buffer) return this.act(engine.purchasePrestige(cheapest));
    return false;
  }

  private tryBossProgression(engine: GameEngine, state: GameState): boolean {
    if (state.bossGate.bossRoomId) {
      if (state.dungeonLevel >= 5 * (state.floorsUnlocked + 1)) {
        return this.act(engine.buildStairDown(state.bossGate.bossRoomId));
      }
      return false;
    }
    // Designate early once a big room exists on the deepest floor; the
    // boss then guards while the dungeon levels toward the stair.
    const candidate = readyRooms(state)
      .filter(
        (r) =>
          r.floor === state.floorsUnlocked &&
          r.cells.length >= 4 &&
          r.kind !== 'entrance' &&
          r.kind !== 'tutorial',
      )
      .sort((a, b) => b.cells.length - a.cells.length)[0];
    if (!candidate) return false;
    return this.act(engine.designateBossRoom(candidate.id));
  }

  private tryMerchant(engine: GameEngine, state: GameState): boolean {
    if (state.merchantOffers.length === 0 || state.time > state.merchantUntil) return false;
    const offer = state.merchantOffers.find(
      (o) =>
        o.costDp <= state.dp &&
        o.costMana <= state.mana &&
        (o.gain.startsWith('random_undiscovered_element') ||
          o.gain.startsWith('blueprint') ||
          (o.gain.startsWith('core_heal') && state.coreHp < 60)),
    );
    return offer ? this.act(engine.merchantBuy(offer.id)) : false;
  }

  private tryGateCycle(engine: GameEngine, state: GameState): boolean {
    if (!state.dungeonDiscovered) return false;
    if (state.time < this.memory.gatePhaseUntil) return false;
    const gate = state.resonance.gatekeeper;
    const current = gate.mode !== 'open' && state.time >= gate.until ? 'open' : gate.mode;
    if (this.memory.gateTolled) {
      this.memory.gateTolled = false;
      this.memory.gatePhaseUntil = state.time + 40;
      if (current === 'open') return false;
      return this.act(engine.manipulate({ kind: 'gate', action: 'open' }));
    }
    this.memory.gateTolled = true;
    this.memory.gatePhaseUntil = state.time + 80;
    if (current === 'tolled') return false;
    return this.act(engine.manipulate({ kind: 'gate', action: 'tolled' }));
  }

  private tryAbsorb(engine: GameEngine, state: GameState, cfg: StrategyConfig): boolean {
    const item = state.inventory.find(
      (i) =>
        i.count > 0 && (cfg.absorbCorpseAfterRules || !state.guild.rulesKnown || i.id !== 'corpse'),
    );
    return item ? this.act(engine.absorbItem(item.id)) : false;
  }

  private tryHarvestOrDrop(engine: GameEngine, state: GameState): boolean {
    const drop = state.droppedItems.find((d) => !d.collected);
    if (drop)
      return this.act(engine.manipulate({ kind: 'drop', id: drop.id, roomId: drop.roomId }));
    const room = readyRooms(state).find(
      (r) =>
        r.discovery &&
        r.discovery !== 'empty' &&
        r.kind !== 'entrance' &&
        r.kind !== 'tutorial' &&
        state.time >= (r.harvestReadyAt ?? 0),
    );
    return room ? this.act(engine.manipulate({ kind: 'discovery', roomId: room.id })) : false;
  }

  private tryTraps(
    engine: GameEngine,
    state: GameState,
    cfg: StrategyConfig,
    surplus = false,
  ): boolean {
    const perRoom = surplus ? 3 : cfg.trapsPerRoom;
    // Shallow rooms first: traps bite before the party is deep.
    const room = eligibleTrapRooms(state)
      .filter((r) => r.traps < perRoom)
      .sort((a, b) => a.floor - b.floor || a.z - b.z)[0];
    if (!room) return false;
    return this.act(engine.placeTrap(room.id));
  }

  private trySpawn(
    engine: GameEngine,
    state: GameState,
    cfg: StrategyConfig,
    surplus = false,
  ): boolean {
    const alive = state.monsters.filter((m) => m.alive && m.faction === 'dungeon').length;
    if (!surplus && alive >= cfg.monsterTarget(state.dungeonLevel)) return false;
    if (surplus && alive >= cfg.monsterTarget(state.dungeonLevel) + 6) return false;
    // Guard a mid-depth room (or the boss room) rather than the entrance.
    const rooms = eligibleTrapRooms(state).sort(
      (a, b) => Number(b.isBossRoom ?? false) - Number(a.isBossRoom ?? false) || b.z - a.z,
    );
    const room = rooms[0];
    for (const species of cfg.monsterPrefs) {
      const option = MONSTER_OPTIONS.find((o) => o.species === species);
      if (!option) continue;
      if (option.requiresBlueprint && !state.blueprints.includes(option.requiresBlueprint))
        continue;
      if (option.requiresAffinity && state.affinities[option.requiresAffinity] < 30) continue;
      const scaled = levelScaledCosts(option, state.dungeonLevel);
      if (state.mana < scaled.manaCost || state.dp < scaled.dpCost) continue;
      return this.act(engine.spawnMonster(option.species, room?.id));
    }
    return false;
  }

  private tryCoreGuard(engine: GameEngine, state: GameState, cfg: StrategyConfig): boolean {
    // The core relocates to the farthest room on every excavation, so a
    // static guard gets left behind: keep one monster on 'follow'.
    const follower = state.monsters.some(
      (m) => m.alive && m.faction === 'dungeon' && m.command === 'follow',
    );
    if (follower) return false;
    const candidate = state.monsters
      .filter((m) => m.alive && m.faction === 'dungeon')
      .sort((a, b) => b.maxHp - a.maxHp)[0];
    if (candidate) {
      return this.act(engine.manipulate({ kind: 'monster', id: candidate.id, action: 'follow' }));
    }
    const rivalAlive = state.monsters.some((m) => m.alive && m.faction === 'rival');
    if (!state.dungeonDiscovered && !rivalAlive && state.rooms.length <= 5) return false;
    // Cheapest affordable preference first for the guard post.
    const prefs = [...cfg.monsterPrefs].reverse();
    for (const species of prefs) {
      const option = MONSTER_OPTIONS.find((o) => o.species === species);
      if (!option) continue;
      if (option.requiresBlueprint && !state.blueprints.includes(option.requiresBlueprint))
        continue;
      if (option.requiresAffinity && state.affinities[option.requiresAffinity] < 30) continue;
      const scaled = levelScaledCosts(option, state.dungeonLevel);
      if (state.mana < scaled.manaCost || state.dp < scaled.dpCost) continue;
      return this.act(engine.spawnMonster(option.species, state.coreRoomId));
    }
    return false;
  }

  private tryPromote(engine: GameEngine, state: GameState): boolean {
    const monster = state.monsters.find(
      (m) => m.alive && m.faction === 'dungeon' && m.stage === 1 && m.deeds >= 2,
    );
    return monster ? this.act(engine.promoteBoss(monster.id)) : false;
  }

  private tryDig(engine: GameEngine, state: GameState, cfg: StrategyConfig): boolean {
    const playerRooms = state.rooms.filter(
      (r) => !['entrance', 'tutorial', 'starter_tunnel'].includes(r.kind),
    ).length;
    const wantBossRoom =
      !state.bossGate.bossRoomId &&
      !readyRooms(state).some((r) => r.floor === state.floorsUnlocked && r.cells.length >= 4);
    if (playerRooms >= cfg.roomTarget(state.dungeonLevel) && !wantBossRoom) return false;
    if (state.rooms.some((r) => r.status === 'excavating')) return false;

    const candidates = engine
      .candidateCells()
      .sort((a, b) => cellScore(b.x, b.z) - cellScore(a.x, a.z))
      .slice(0, 6);
    if (candidates.length === 0) return false;

    // Cheap search: footprintFor is pure arithmetic, canBuildAt/buildAt
    // do graph work, so only validate the chosen placement (buildAt
    // itself), trying at most a few fallbacks. Rerolls are only hunted
    // when a >=4-cell boss room is still missing.
    for (const optionId of cfg.roomPrefs) {
      const option = BUILD_OPTIONS.find((o) => o.id === optionId);
      if (!option) continue;
      if (option.requiresBlueprint && !state.blueprints.includes(option.requiresBlueprint))
        continue;
      if (option.requiresAffinity && state.affinities[option.requiresAffinity] < 30) continue;
      const attempts: { x: number; z: number; floor: number; reroll: number; score: number }[] = [];
      for (const cell of candidates) {
        const rerolls = wantBossRoom ? 4 : 1;
        for (let reroll = 0; reroll < rerolls; reroll++) {
          const fp = engine.footprintFor(optionId, cell.x, cell.z, {
            floor: cell.floor,
            reroll,
          });
          if (state.mana - fp.manaCost < cfg.digReserveMana && state.manaSpentTotal >= 67) {
            continue;
          }
          if (state.mana < fp.manaCost || state.dp < fp.dpCost) continue;
          const score =
            cellScore(cell.x, cell.z) +
            (wantBossRoom && fp.cells.length >= 4 ? 100 : 0) +
            fp.cells.length * 0.5;
          attempts.push({ x: cell.x, z: cell.z, floor: cell.floor, reroll, score });
        }
      }
      attempts.sort((a, b) => b.score - a.score);
      let checked = 0;
      for (const attempt of attempts) {
        if (checked >= 3) break;
        const key = `${optionId}|${attempt.x}|${attempt.z}|${attempt.floor}|${attempt.reroll}`;
        if ((this.digFailures.get(key) ?? 0) > state.time) continue;
        checked += 1;
        const check = engine.canBuildAt(optionId, attempt.x, attempt.z, {
          floor: attempt.floor,
          reroll: attempt.reroll,
        });
        if (!check.ok) {
          this.digFailures.set(key, state.time + 120);
          continue;
        }
        return this.act(
          engine.buildAt(optionId, attempt.x, attempt.z, {
            floor: attempt.floor,
            reroll: attempt.reroll,
          }),
        );
      }
      if (attempts.length > 0) return false;
    }
    return false;
  }

  private tryCombine(engine: GameEngine, state: GameState): boolean {
    const discovered = state.discoveredElements;
    if (discovered.length < 2) return false;
    const pairs: [string, string][] = [];
    for (let i = 0; i < discovered.length; i++) {
      for (let j = i + 1; j < discovered.length; j++) pairs.push([discovered[i], discovered[j]]);
    }
    const pair = pairs[this.memory.combinePairIndex % pairs.length];
    this.memory.combinePairIndex += 1;
    const costs = pair.map((id) => COMBINE_ELEMENTS.find((e) => e.id === id));
    const mana = costs.reduce(
      (s, e) => s + (e ? levelScaledCosts(e, state.dungeonLevel).manaCost : 0),
      0,
    );
    const dp = costs.reduce(
      (s, e) => s + (e ? levelScaledCosts(e, state.dungeonLevel).dpCost : 0),
      0,
    );
    if (state.mana < mana + 20 || state.dp < dp) return false;
    const room = eligibleTrapRooms(state).sort((a, b) => b.z - a.z)[0];
    this.memory.lastCombineAt = state.time;
    return this.act(engine.combine([...pair], room?.id));
  }

  private decideNaive(engine: GameEngine): number {
    const state = engine.getState();
    if (state.gameOver) return 0;
    const roll = this.rng();
    if (roll < 0.3) {
      const cell = engine.candidateCells()[0];
      if (cell) return this.act(engine.buildAt('build_corridor', cell.x, cell.z)) ? 1 : 0;
    } else if (roll < 0.55) {
      const room = eligibleTrapRooms(state)[0];
      if (room) return this.act(engine.placeTrap(room.id)) ? 1 : 0;
    } else if (roll < 0.8) {
      return this.act(engine.spawnMonster('slime')) ? 1 : 0;
    } else {
      const item = state.inventory.find((i) => i.count > 0);
      if (item) return this.act(engine.absorbItem(item.id)) ? 1 : 0;
    }
    return 0;
  }
}

export interface RunOptions {
  strategy: StrategyId;
  seed: number;
  durationSeconds: number;
  scenario?: string;
  /** Pre-built engine (gauntlet fixtures); defaults to a bare start. */
  engine?: GameEngine;
  /** Gauntlet/enforcement bots defend the fixture instead of digging. */
  allowDigging?: boolean;
}

/** Run one bot game and collect balance metrics. */
export function runSimulation(opts: RunOptions): RunResult {
  const engine = opts.engine ?? createGameEngine({ seed: opts.seed });
  const bot = new Bot(opts.strategy, mulberry32(opts.seed * 7919 + 13), opts.allowDigging ?? true);
  const parties = new Map<string, PartyRecord & { memberIds: Set<string> }>();
  const milestones: Record<string, number | null> = {
    discovered: null,
    firstParty: null,
    firstKill: null,
    inspector: null,
    level2: null,
    level3: null,
    level5: null,
    bossDesignated: null,
    floor2: null,
    enforcement: null,
  };
  let coreHpMin = engine.getState().coreHp;
  let coreDamageTaken = 0;
  let lastCoreHp = coreHpMin;
  let monstersLost = 0;
  let bossDeaths = 0;
  const monsterAlive = new Map<string, boolean>();
  let reputationMin = engine.getState().reputation;
  let reputationMax = reputationMin;
  let samples = 0;
  let manaStarved = 0;
  let dpStarved = 0;
  let manaSurplus = 0;
  let quietStreak = 0;
  let longestQuiet = 0;
  const invariantViolations: string[] = [];

  const observe = (state: GameState): void => {
    if (state.coreHp < lastCoreHp) coreDamageTaken += lastCoreHp - Math.max(state.coreHp, 0);
    lastCoreHp = Math.max(state.coreHp, 0);
    coreHpMin = Math.min(coreHpMin, state.coreHp);
    reputationMin = Math.min(reputationMin, state.reputation);
    reputationMax = Math.max(reputationMax, state.reputation);
    if (milestones.discovered === null && state.dungeonDiscovered) {
      milestones.discovered = state.time;
    }
    if (milestones.firstKill === null && state.killCount >= 1) milestones.firstKill = state.time;
    if (milestones.inspector === null && state.guild.inspectorVisited) {
      milestones.inspector = state.time;
    }
    if (milestones.level2 === null && state.dungeonLevel >= 2) milestones.level2 = state.time;
    if (milestones.level3 === null && state.dungeonLevel >= 3) milestones.level3 = state.time;
    if (milestones.level5 === null && state.dungeonLevel >= 5) milestones.level5 = state.time;
    if (milestones.bossDesignated === null && state.bossGate.bossRoomId) {
      milestones.bossDesignated = state.time;
    }
    if (milestones.floor2 === null && state.floorsUnlocked >= 1) milestones.floor2 = state.time;
    if (milestones.enforcement === null && state.guild.enforcementActive) {
      milestones.enforcement = state.time;
    }
    for (const intruder of state.intruders) {
      let party = parties.get(intruder.partyId);
      if (!party) {
        party = {
          partyId: intruder.partyId,
          threatLevel: intruder.threatLevel,
          size: 0,
          arrivedAt: state.time,
          resolvedAt: null,
          outcome: 'active',
          reachedCore: false,
          isEnforcement: Boolean(intruder.isEnforcement),
          isVisitor: Boolean(intruder.isVisitor),
          memberIds: new Set(),
        };
        parties.set(intruder.partyId, party);
        if (milestones.firstParty === null && !intruder.isVisitor && !intruder.isInspector) {
          milestones.firstParty = state.time;
        }
      }
      party.memberIds.add(intruder.id);
      party.size = party.memberIds.size;
      if (intruder.alive && intruder.roomId === state.coreRoomId && !intruder.isVisitor) {
        party.reachedCore = true;
      }
    }
    const byParty = new Map<string, { total: number; alive: number; dead: number }>();
    for (const intruder of state.intruders) {
      const agg = byParty.get(intruder.partyId) ?? { total: 0, alive: 0, dead: 0 };
      agg.total += 1;
      if (intruder.alive) agg.alive += 1;
      else if (intruder.hp <= 0) agg.dead += 1;
      byParty.set(intruder.partyId, agg);
    }
    for (const party of parties.values()) {
      if (party.resolvedAt !== null) continue;
      const agg = byParty.get(party.partyId);
      if (agg && agg.total > 0 && agg.alive === 0) {
        party.outcome = agg.dead === agg.total ? 'wiped' : agg.dead === 0 ? 'fled' : 'mixed';
        party.resolvedAt = state.time;
      }
    }
    for (const monster of state.monsters) {
      const was = monsterAlive.get(monster.id);
      if (was === true && !monster.alive) {
        if (monster.faction === 'dungeon') monstersLost += 1;
        if (monster.isFloorBoss) bossDeaths += 1;
      }
      monsterAlive.set(monster.id, monster.alive);
    }
    if (!Number.isFinite(state.mana) || !Number.isFinite(state.dp) || state.mana < -0.001) {
      invariantViolations.push(`bad resources at t=${state.time}: ${state.mana}/${state.dp}`);
    }
  };

  let current = engine.getState();
  observe(current);
  let elapsed = 0;
  while (elapsed < opts.durationSeconds) {
    if (current.gameOver) break;
    let acted = 0;
    if (elapsed % 5 === 0) acted = bot.decide(engine);
    engine.tick(1);
    elapsed += 1;
    const after = engine.getState();
    current = after;
    observe(after);
    if (elapsed % 10 === 0) {
      samples += 1;
      if (after.mana < 10) manaStarved += 1;
      if (after.dp < 3) dpStarved += 1;
      if (after.mana > 300) manaSurplus += 1;
    }
    const busy =
      acted > 0 ||
      after.intruders.some((i) => i.alive && !i.isVisitor) ||
      after.rooms.some((r) => r.status === 'excavating');
    if (busy) {
      quietStreak = 0;
    } else {
      quietStreak += 1;
      longestQuiet = Math.max(longestQuiet, quietStreak);
    }
  }

  const final = engine.getState();
  const partyList = [...parties.values()]
    .filter((p) => !p.isVisitor)
    .sort((a, b) => a.arrivedAt - b.arrivedAt)
    .map(({ memberIds: _memberIds, ...rest }) => rest);
  const normalParties = partyList.filter((p) => !p.isEnforcement);
  const first = normalParties[0] ?? null;
  return {
    strategy: opts.strategy,
    seed: opts.seed,
    scenario: opts.scenario ?? 'full-run',
    durationSeconds: elapsed,
    gameOver: final.gameOver,
    ending: final.endingId ?? final.ending,
    coreHpFinal: Math.round(final.coreHp),
    coreHpMin: Math.round(coreHpMin),
    coreDamageTaken: Math.round(coreDamageTaken),
    dungeonLevelFinal: final.dungeonLevel,
    manaSpentTotal: Math.round(final.manaSpentTotal),
    roomsFinal: final.rooms.length,
    floorsUnlocked: final.floorsUnlocked,
    kills: final.killCount,
    monstersLost,
    parties: partyList,
    partiesArrived: normalParties.length,
    partiesWiped: normalParties.filter((p) => p.outcome === 'wiped').length,
    partiesFled: normalParties.filter((p) => p.outcome === 'fled' || p.outcome === 'mixed').length,
    partiesReachedCore: normalParties.filter((p) => p.reachedCore).length,
    firstPartyOutcome: first?.outcome ?? null,
    firstPartyReachedCore: first ? first.reachedCore : null,
    enforcementTeams: partyList.filter((p) => p.isEnforcement).length,
    enforcementRepelled: final.guild.enforcementRepelled,
    bossDeaths,
    reputationFinal: final.reputation,
    reputationMin,
    reputationMax,
    contractsCompleted: final.contractsCompleted,
    tollIncomeTotal: Math.round(final.tollIncomeTotal),
    touristsHosted: final.touristsHosted,
    manaFinal: Math.round(final.mana),
    prestigeSpent: Math.round(final.prestige.totalSpent),
    prestigeTiers: Object.values(final.prestige.tiers).reduce((a, b) => a + b, 0),
    fleeingKills: final.deedStats.fleeingKills,
    sparedParties: final.deedStats.sparedParties,
    dpFinal: Math.round(final.dp),
    manaStarvedFraction: samples ? manaStarved / samples : 0,
    dpStarvedFraction: samples ? dpStarved / samples : 0,
    manaSurplusFraction: samples ? manaSurplus / samples : 0,
    longestQuietSeconds: longestQuiet,
    actionsOk: bot.actionsOk,
    actionsFailed: bot.actionsFailed,
    milestones,
    invariantViolations,
  };
}

/* ------------------------------------------------------------------ */
/* Gauntlet fixtures: a dungeon of a given level, defended by a bot    */
/* ------------------------------------------------------------------ */

function fixtureRoom(partial: Partial<Room> & Pick<Room, 'id' | 'kind' | 'x' | 'z'>): Room {
  return {
    name: partial.kind.replace(/_/g, ' '),
    floor: 0,
    cells: [{ x: partial.x, z: partial.z }],
    level: 1,
    tags: [],
    locked: false,
    status: 'ready',
    buildRemaining: 0,
    buildTotal: 0,
    traps: 0,
    trapCooldownUntil: 0,
    effectCooldownUntil: 0,
    discovery: null,
    contested: false,
    ...partial,
  };
}

function fixtureMonster(
  id: string,
  species: Monster['species'],
  room: Room,
  hp: number,
  stage: 1 | 2 = 1,
): Monster {
  return {
    id,
    species,
    name: `${species} ${id}`,
    stage,
    boss: stage === 2,
    hp,
    maxHp: hp,
    loyalty: 80,
    fear: 0,
    quirk: 'simulated',
    deeds: 0,
    roomId: room.id,
    floor: room.floor,
    alive: true,
    faction: 'dungeon',
    homeRoomId: room.id,
    pos: { x: room.x, z: room.z },
    heading: 0,
    attackCooldown: 0,
    command: 'guard',
    xp: 0,
    level: 1,
    hunger: 0,
  };
}

/**
 * Stand up a plausible dungeon for `level`: a chain of rooms south of
 * the entrance (core at the back), defenses bought with a budget that
 * grows with level, allocated by strategy. The bot then defends it
 * legally while parties arrive at threat = level.
 */
export function gauntletEngine(
  strategy: StrategyId,
  level: number,
  seed: number,
  opts: { enforcement?: boolean; bare?: boolean } = {},
): GameEngine {
  const cfg = strategy === 'naive' || strategy === 'idle' ? CONFIGS.monster : CONFIGS[strategy];
  const roomCount = opts.bare ? 0 : 4 + level;
  const rooms: Room[] = [
    fixtureRoom({ id: 'room_entrance', kind: 'entrance', x: 0, z: -2 }),
    fixtureRoom({ id: 'room_tunnel', kind: 'starter_tunnel', x: 0, z: -1 }),
    fixtureRoom({ id: 'room_tutorial', kind: 'tutorial', x: -1, z: -1 }),
  ];
  const kinds: Room['kind'][] = [
    'corridor',
    'trap_room',
    'torchlit_hall',
    'spawner_den',
    'mossy_ruins',
    'library',
    'prison',
    'treasure_vault',
    'fungal_cavern',
    'alchemy_lab',
    'runic_chamber',
    'locked_gate',
    'chamber',
    'corridor',
  ];
  for (let i = 0; i < roomCount; i++) {
    const isCore = i === roomCount - 1;
    rooms.push(
      fixtureRoom({
        id: isCore ? 'room_core' : `room_g${i}`,
        kind: isCore ? 'core_chamber' : kinds[i % kinds.length],
        x: 0,
        z: i,
        cells:
          i === roomCount - 2
            ? [
                { x: 0, z: i },
                { x: 1, z: i },
                { x: 0, z: i + 1 },
                { x: 1, z: i + 1 },
              ]
            : [{ x: 0, z: i }],
        traps: opts.bare ? 0 : Math.min(3, cfg.trapsPerRoom),
      }),
    );
  }
  if (roomCount === 0) {
    rooms.push(fixtureRoom({ id: 'room_core', kind: 'core_chamber', x: 0, z: 0 }));
  }
  const monsters: Monster[] = [];
  if (!opts.bare) {
    const target = cfg.monsterTarget(level);
    const speciesHp: Record<string, number> = {
      slime: 18,
      skeleton: 22,
      spider: 20,
      goblin: 20,
      mimic: 30,
      spore_priest: 26,
      gargoyle: 44,
      wraith: 34,
    };
    const guardRooms = rooms.filter((r) => r.z >= 0);
    for (let i = 0; i < target; i++) {
      const species = cfg.monsterPrefs[i % cfg.monsterPrefs.length] as Monster['species'];
      const room =
        guardRooms[Math.min(guardRooms.length - 1, 1 + (i % Math.max(1, guardRooms.length - 1)))];
      monsters.push(
        fixtureMonster(
          `monster_g${i}`,
          species,
          room,
          speciesHp[species] ?? 20,
          i === 0 && level >= 3 ? 2 : 1,
        ),
      );
    }
  }
  const manaSpentTotal = Math.max(67, (level - 1) * 200 + 67);
  return createGameEngine({
    seed,
    initialOverrides: {
      mana: 80,
      dp: 40,
      manaSpentTotal,
      dungeonDiscovered: true,
      rooms,
      monsters,
      coreRoomId: 'room_core',
      killCount: opts.enforcement ? 20 : 0,
      reputation: opts.enforcement ? -30 : strategy === 'legal' ? 30 : 0,
      discoveredElements: ['iron', 'torch_flame', 'bone', 'explosive_spore'],
      blueprints: [
        'fungal_cavern',
        'treasure_vault',
        'alchemy_lab',
        'runic_chamber',
        'mimic',
        'wraith',
      ],
      affinities: {
        Trap_Architecture: 40,
        Alchemy_Spores: 40,
        Blood_Slaughter: 40,
        Psychological_Deception: 20,
        Arcane_Engineering: 40,
        Chaos_Synthesis: 20,
        Dungeon_Ecology: 40,
      },
      guild: opts.enforcement
        ? {
            inspectorVisited: true,
            rulesKnown: true,
            warnings: ['way_open'],
          }
        : undefined,
      inventory: opts.enforcement
        ? [
            {
              id: 'corpse',
              name: 'Intruder Corpse',
              tags: ['corpse', 'blood'],
              manaValue: 16,
              dpValue: 8,
              count: 1,
            },
          ]
        : [],
    },
  });
}

/**
 * Enforcement scenario: rules known, one warning already issued, then
 * the dungeon absorbs a corpse (second breach) and must survive the
 * team that answers. Bot defends legally from that moment.
 */
export function runEnforcementScenario(
  strategy: StrategyId,
  level: number,
  seed: number,
  bare = false,
): RunResult {
  const engine = gauntletEngine(strategy, level, seed, { enforcement: true, bare });
  engine.absorbItem('corpse');
  return runSimulation({
    strategy,
    seed,
    durationSeconds: 600,
    scenario: bare ? `enforcement-bare-L${level}` : `enforcement-L${level}`,
    engine,
    allowDigging: false,
  });
}

/* ------------------------------------------------------------------ */
/* Aggregation                                                         */
/* ------------------------------------------------------------------ */

export interface Aggregate {
  strategy: StrategyId;
  scenario: string;
  runs: number;
  gameOverRate: number;
  coreHpFinalMean: number;
  coreDamageMean: number;
  levelFinalMean: number;
  killsMean: number;
  monstersLostMean: number;
  partiesMean: number;
  partyWipedRate: number;
  partyFledRate: number;
  partyReachedCoreRate: number;
  firstPartyReachedCoreRate: number | null;
  enforcementRepelledRate: number | null;
  reputationFinalMean: number;
  manaFinalMean: number;
  dpFinalMean: number;
  manaStarvedMean: number;
  manaSurplusMean: number;
  longestQuietMean: number;
  prestigeSpentMean: number;
  fleeingKillsMean: number;
  sparedPartiesMean: number;
  milestoneMeans: Record<string, number | null>;
  milestoneRates: Record<string, number>;
}

function mean(values: number[]): number {
  return values.length ? values.reduce((s, v) => s + v, 0) / values.length : 0;
}

export function aggregate(results: RunResult[]): Aggregate[] {
  const groups = new Map<string, RunResult[]>();
  for (const r of results) {
    const key = `${r.scenario}|${r.strategy}`;
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  const out: Aggregate[] = [];
  for (const runs of groups.values()) {
    const parties = runs.flatMap((r) => r.parties.filter((p) => !p.isEnforcement));
    const resolved = parties.filter((p) => p.outcome !== 'active');
    const firsts = runs.filter((r) => r.firstPartyReachedCore !== null);
    const enforcementRuns = runs.filter((r) => r.enforcementTeams > 0);
    const milestoneMeans: Record<string, number | null> = {};
    const milestoneRates: Record<string, number> = {};
    for (const key of Object.keys(runs[0].milestones)) {
      const hit = runs.map((r) => r.milestones[key]).filter((v): v is number => v !== null);
      milestoneMeans[key] = hit.length ? mean(hit) : null;
      milestoneRates[key] = hit.length / runs.length;
    }
    out.push({
      strategy: runs[0].strategy,
      scenario: runs[0].scenario,
      runs: runs.length,
      gameOverRate: mean(runs.map((r) => (r.gameOver ? 1 : 0))),
      coreHpFinalMean: mean(runs.map((r) => r.coreHpFinal)),
      coreDamageMean: mean(runs.map((r) => r.coreDamageTaken)),
      levelFinalMean: mean(runs.map((r) => r.dungeonLevelFinal)),
      killsMean: mean(runs.map((r) => r.kills)),
      monstersLostMean: mean(runs.map((r) => r.monstersLost)),
      partiesMean: mean(runs.map((r) => r.partiesArrived)),
      partyWipedRate: resolved.length
        ? resolved.filter((p) => p.outcome === 'wiped').length / resolved.length
        : 0,
      partyFledRate: resolved.length
        ? resolved.filter((p) => p.outcome === 'fled' || p.outcome === 'mixed').length /
          resolved.length
        : 0,
      partyReachedCoreRate: parties.length
        ? parties.filter((p) => p.reachedCore).length / parties.length
        : 0,
      firstPartyReachedCoreRate: firsts.length
        ? mean(firsts.map((r) => (r.firstPartyReachedCore ? 1 : 0)))
        : null,
      enforcementRepelledRate: enforcementRuns.length
        ? mean(enforcementRuns.map((r) => (r.enforcementRepelled > 0 ? 1 : 0)))
        : null,
      reputationFinalMean: mean(runs.map((r) => r.reputationFinal)),
      manaFinalMean: mean(runs.map((r) => r.manaFinal)),
      dpFinalMean: mean(runs.map((r) => r.dpFinal)),
      manaStarvedMean: mean(runs.map((r) => r.manaStarvedFraction)),
      manaSurplusMean: mean(runs.map((r) => r.manaSurplusFraction)),
      longestQuietMean: mean(runs.map((r) => r.longestQuietSeconds)),
      prestigeSpentMean: mean(runs.map((r) => r.prestigeSpent)),
      fleeingKillsMean: mean(runs.map((r) => r.fleeingKills)),
      sparedPartiesMean: mean(runs.map((r) => r.sparedParties)),
      milestoneMeans,
      milestoneRates,
    });
  }
  return out.sort(
    (a, b) => a.scenario.localeCompare(b.scenario) || a.strategy.localeCompare(b.strategy),
  );
}

export function formatAggregateTable(aggregates: Aggregate[]): string {
  const pct = (v: number | null) => (v === null ? '  n/a' : `${Math.round(v * 100)}%`.padStart(5));
  const num = (v: number, digits = 0) => v.toFixed(digits).padStart(6);
  const lines = [
    'scenario | strategy | runs | dead% | coreHP | coreDmg | level | kills | monLost | parties | wiped% | fled% | coreReach% | rep | manaEnd | dpEnd | starved% | surplus% | quietMax | prestigeSpent | fleeKills | sparedParties',
  ];
  for (const a of aggregates) {
    lines.push(
      [
        a.scenario,
        a.strategy,
        String(a.runs),
        pct(a.gameOverRate),
        num(a.coreHpFinalMean),
        num(a.coreDamageMean),
        num(a.levelFinalMean, 1),
        num(a.killsMean, 1),
        num(a.monstersLostMean, 1),
        num(a.partiesMean, 1),
        pct(a.partyWipedRate),
        pct(a.partyFledRate),
        pct(a.partyReachedCoreRate),
        num(a.reputationFinalMean),
        num(a.manaFinalMean),
        num(a.dpFinalMean),
        pct(a.manaStarvedMean),
        pct(a.manaSurplusMean),
        num(a.longestQuietMean),
        num(a.prestigeSpentMean),
        num(a.fleeingKillsMean, 1),
        num(a.sparedPartiesMean, 1),
      ].join(' | '),
    );
  }
  return lines.join('\n');
}

export function formatMilestoneTable(aggregates: Aggregate[]): string {
  const keys = [
    'discovered',
    'firstParty',
    'firstKill',
    'inspector',
    'level2',
    'level3',
    'level5',
    'bossDesignated',
    'floor2',
  ];
  const lines = [`scenario | strategy | ${keys.map((k) => `${k} (mean s / hit%)`).join(' | ')}`];
  for (const a of aggregates) {
    const cells = keys.map((k) => {
      const meanValue = a.milestoneMeans[k];
      const rate = Math.round((a.milestoneRates[k] ?? 0) * 100);
      return meanValue === null ? `n/a/${rate}%` : `${Math.round(meanValue)}/${rate}%`;
    });
    lines.push([a.scenario, a.strategy, ...cells].join(' | '));
  }
  return lines.join('\n');
}
