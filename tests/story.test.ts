import { describe, expect, it } from 'vitest';
import { arrivalLambda, computeManaEmission } from '../src/game/emission';
import { createGameEngine, GUILD_RULES, initialState } from '../src/game/engine';
import { buildStatScreen } from '../src/game/statScreen';
import type { CharacterDef, GameEngine, GameState, Storylet } from '../src/game/types';
import {
  CORE_ROOM_ID,
  ENTRANCE_ROOM_ID,
  TUNNEL_ROOM_ID,
  TUTORIAL_ROOM_ID,
} from '../src/game/types';

/* ------------------------------------------------------------------ */
/* Fixtures                                                            */
/* ------------------------------------------------------------------ */

function fixtureCharacter(overrides: Partial<CharacterDef> = {}): CharacterDef {
  return {
    id: 'wren_fixture',
    name: 'Wren Fixture',
    role: 'Guild Scout',
    archetype: 'Surveyor with a pin and a map',
    faction: 'Concord of the Open Threshold',
    visual_preset: { body: '#fff', accent: '#000', gear: 'compass', silhouette: 'scout' },
    persona: 'Maps dungeons, tells people.',
    speech_style: 'Precise.',
    few_shot_lines: ['Dungeon. New. Unregistered.'],
    base_weight: 10,
    appearance_modifiers: [],
    fear: 10,
    greed: 20,
    suspicion: 30,
    trust: 40,
    loyalty: 10,
    alive: true,
    ...overrides,
  };
}

function fixtureStorylet(): Storylet {
  return {
    storylet_id: 'fixture_scene',
    title: 'Fixture Scene',
    category: 'negotiation_bluffing',
    conditions: {},
    priority: 5,
    cooldown: 0,
    repeatable: true,
    scene_goal: 'the intruder hesitates before a whispering door',
    relevant_facts_keys: ['turn', 'threat'],
    allowed_outcomes: ['BLUFF', 'THREATEN', 'SPARE', 'KILL'],
    default_effects: {
      mana_change: 0,
      dp_change: 0,
      npc_suspicion_delta: 0,
      npc_trust_delta: 0,
      world_threat_delta: 0,
      affinity_deltas: {},
      new_memory_tags: [],
      items_absorbed: [],
      events_summary_line: '',
    },
  };
}

type Overrides = Parameters<typeof createGameEngine>[0]['initialOverrides'];

function fixtureEngine(seed = 42, initialOverrides: Overrides = {}): GameEngine {
  return createGameEngine({
    seed,
    characters: [fixtureCharacter()],
    storylets: [fixtureStorylet()],
    initialOverrides,
  });
}

/** Rich, discovered dungeon that draws a party quickly. */
function glowingEngine(seed = 42, extra: Overrides = {}): GameEngine {
  return fixtureEngine(seed, {
    mana: 2000,
    dp: 500,
    threat: 20,
    dungeonDiscovered: true,
    discoveredElements: ['iron', 'gravity_rune', 'bone', 'undead_ichor'],
    ...extra,
  });
}

function tickSeconds(engine: GameEngine, seconds: number): void {
  for (let t = 0; t < seconds; t += 1) engine.tick(Math.min(1, seconds - t));
}

function tickUntil(
  engine: GameEngine,
  predicate: (state: GameState) => boolean,
  maxSeconds = 900,
): boolean {
  for (let t = 0; t < maxSeconds; t++) {
    engine.tick(1);
    if (predicate(engine.getState())) return true;
  }
  return false;
}

/** BFS path entrance -> room over ready non-tutorial rooms (test oracle). */
function pathExists(state: GameState, toId: string): boolean {
  const seen = new Set([ENTRANCE_ROOM_ID]);
  const queue = [ENTRANCE_ROOM_ID];
  while (queue.length > 0) {
    const currentId = queue.shift()!;
    const current = state.rooms.find((r) => r.id === currentId);
    if (!current) continue;
    for (const next of state.rooms) {
      if (next.status !== 'ready' || next.kind === 'tutorial' || seen.has(next.id)) continue;
      const stair =
        current.floor !== next.floor &&
        current.stairToFloor === next.floor &&
        next.stairToFloor === current.floor &&
        current.x === next.x &&
        current.z === next.z;
      const touching =
        current.floor === next.floor &&
        current.cells.some((a) =>
          next.cells.some((b) => Math.abs(a.x - b.x) + Math.abs(a.z - b.z) === 1),
        );
      if (!stair && !touching) continue;
      if (next.id === toId) return true;
      seen.add(next.id);
      queue.push(next.id);
    }
  }
  return toId === ENTRANCE_ROOM_ID;
}

/** Kill the first living non-inspector intruder via dialogue KILLs. */
async function dialogueKill(engine: GameEngine): Promise<void> {
  const target = engine.getState().intruders.find((i) => i.alive && !i.isInspector);
  if (!target) throw new Error('no dialogue kill target');
  for (let i = 0; i < 30; i++) {
    const now = engine.getState().intruders.find((x) => x.id === target.id);
    if (!now?.alive) return;
    await engine.quickReply('KILL');
  }
  throw new Error(`dialogueKill failed for ${target.name}`);
}

/* ------------------------------------------------------------------ */
/* Core relocation                                                     */
/* ------------------------------------------------------------------ */

describe('core relocation', () => {
  it('moves to the farthest room on excavation, vacating the old chamber', () => {
    const engine = fixtureEngine(1337, { mana: 500, dp: 200 });
    expect(engine.placeTrap(CORE_ROOM_ID).ok).toBe(true);
    expect(engine.spawnMonster('slime', CORE_ROOM_ID).ok).toBe(true);

    const dug = engine.buildAt('build_corridor', 1, 0);
    expect(dug.ok).toBe(true);
    tickSeconds(engine, 15);
    let state = engine.getState();
    expect(state.coreRoomId).toBe(dug.roomId);
    const newCore = state.rooms.find((r) => r.id === dug.roomId)!;
    expect(newCore.kind).toBe('core_chamber');
    expect(newCore.name).toBe('Core Chamber');
    const vacated = state.rooms.find((r) => r.id === CORE_ROOM_ID)!;
    expect(vacated.kind).toBe('chamber');
    expect(vacated.name).toBe('Vacated Chamber');
    expect(vacated.traps).toBe(1); // contents preserved
    expect(state.monsters[0].roomId).toBe(CORE_ROOM_ID); // contents preserved
    const moved = state.recentEvents.find((e) => e.type === 'core_moved');
    expect(moved?.data?.fromRoomId).toBe(CORE_ROOM_ID);
    expect(moved?.data?.toRoomId).toBe(dug.roomId);
    expect(moved?.message).toContain(CORE_ROOM_ID);
    expect(pathExists(state, state.coreRoomId)).toBe(true);

    // Helper: dig a corridor whose resulting depth satisfies `want`.
    const digWhere = (want: (depth: number, coreDepth: number) => boolean) => {
      const coreDepth = engine.roomEditable(engine.getState().coreRoomId).depth;
      for (const cell of engine.candidateCells()) {
        for (let reroll = 0; reroll < 30; reroll++) {
          const preview = engine.footprintFor('build_corridor', cell.x, cell.z, { reroll });
          const adjacentDepths = engine
            .getState()
            .rooms.filter(
              (r) => r.status === 'ready' && r.kind !== 'tutorial' && r.floor === cell.floor,
            )
            .filter((r) =>
              r.cells.some((a) =>
                preview.cells.some((b) => Math.abs(a.x - b.x) + Math.abs(a.z - b.z) === 1),
              ),
            )
            .map((r) => engine.roomEditable(r.id).depth);
          if (adjacentDepths.length === 0) continue;
          const resultingDepth = Math.min(...adjacentDepths) + 1;
          if (!want(resultingDepth, coreDepth)) continue;
          const result = engine.buildAt('build_corridor', cell.x, cell.z, { reroll });
          if (result.ok) return result;
        }
      }
      throw new Error('no diggable cell matched');
    };

    // Digging deeper moves it again.
    const deeper = digWhere((depth, coreDepth) => depth > coreDepth);
    tickSeconds(engine, 15);
    state = engine.getState();
    expect(state.coreRoomId).toBe(deeper.roomId);
    expect(state.rooms.find((r) => r.id === dug.roomId)!.kind).toBe('chamber');
    expect(pathExists(state, state.coreRoomId)).toBe(true);

    // Digging shallower does not pull the core forward.
    const shallow = digWhere((depth, coreDepth) => depth < coreDepth);
    tickSeconds(engine, 15);
    state = engine.getState();
    expect(state.rooms.find((r) => r.id === shallow.roomId)!.status).toBe('ready');
    expect(state.coreRoomId).toBe(deeper.roomId);

    // Tie on depth: most recently built wins.
    const tied = digWhere((depth, coreDepth) => depth === coreDepth);
    tickSeconds(engine, 15);
    state = engine.getState();
    expect(state.coreRoomId).toBe(tied.roomId);
    expect(pathExists(state, state.coreRoomId)).toBe(true);
    // The tutorial is never the target.
    expect(state.coreRoomId).not.toBe(TUTORIAL_ROOM_ID);
  });
});

/* ------------------------------------------------------------------ */
/* 67-mana gate                                                        */
/* ------------------------------------------------------------------ */

describe('67-mana discovery gate', () => {
  it('no arrivals at max emission before 67 spent; discovery once; arrivals after', async () => {
    const engine = fixtureEngine(42, {
      mana: 2000,
      dp: 500,
      threat: 80,
      discoveredElements: ['iron', 'gravity_rune'],
    });
    expect(arrivalLambda(engine.getState())).toBe(0);
    tickSeconds(engine, 120);
    expect(engine.getState().intruders).toEqual([]);
    expect(engine.getState().dungeonDiscovered).toBe(false);

    // Every deduction path counts toward the gate.
    let spent = 0;
    const expectSpent = () => {
      expect(engine.getState().manaSpentTotal).toBeCloseTo(spent, 5);
    };
    const firstDig = engine.buildAt('build_corridor', 1, 0);
    expect(firstDig.ok).toBe(true);
    spent += firstDig.manaCost!;
    expectSpent();
    expect(engine.spawnMonster('slime').ok).toBe(true);
    spent += 10;
    expectSpent();
    expect(engine.placeTrap(TUNNEL_ROOM_ID).ok).toBe(true);
    spent += 8;
    expectSpent();
    const combo = engine.combine(['iron', 'gravity_rune']);
    expect(combo.ok).toBe(true);
    // Combination cost counts; a backfire's vented mana counts too.
    expect(engine.getState().manaSpentTotal).toBeGreaterThanOrEqual(spent + combo.result!.manaCost);
    spent = engine.getState().manaSpentTotal;
    expect(spent).toBeGreaterThan(40); // hint beats crossed on the way
    expect(engine.getState().story.beatsFired).toContain('mana_hint_40');
    // A combo backfire may already have crossed 67; the loop below
    // tops up with gate work only if it has not.

    // Cross 55, 62, and finally 67 (gate work counts too).
    while (engine.getState().manaSpentTotal < 67) {
      const before = engine.getState().manaSpentTotal;
      expect(engine.manipulate({ kind: 'gate' }).ok).toBe(true);
      expect(engine.getState().manaSpentTotal).toBeCloseTo(before + 4, 5);
    }
    // Reopen for the arrival check below.
    if (engine.getState().resonance.gatekeeper.mode !== 'open') {
      engine.manipulate({ kind: 'gate', action: 'open' });
    }
    const state = engine.getState();
    expect(state.dungeonDiscovered).toBe(true);
    expect(state.story.beatsFired).toEqual(
      expect.arrayContaining([
        'mana_hint_40',
        'mana_hint_55',
        'mana_hint_62',
        'dungeon_discovered',
      ]),
    );
    expect(state.story.chapter).toMatch(/Chapter II/);
    expect(state.recentEvents.filter((e) => e.type === 'dungeon_discovered')).toHaveLength(1);

    // Spending more does not re-fire discovery.
    expect(engine.spawnMonster('spider').ok).toBe(true);
    expect(
      engine.getState().recentEvents.filter((e) => e.type === 'dungeon_discovered'),
    ).toHaveLength(1);
    expect(
      engine.getState().story.beatsFired.filter((b) => b === 'dungeon_discovered'),
    ).toHaveLength(1);

    // Now emission arrivals (parties) begin.
    expect(arrivalLambda(engine.getState())).toBeGreaterThan(0);
    expect(tickUntil(engine, (s) => s.intruders.some((i) => i.alive))).toBe(true);
  });
});

/* ------------------------------------------------------------------ */
/* Parties                                                             */
/* ------------------------------------------------------------------ */

describe('parties of 3-5', () => {
  it('arrives as one party with a named leader, locks rooms by depth, breaks on morale', async () => {
    const engine = glowingEngine(42);
    expect(tickUntil(engine, (s) => s.intruders.some((i) => i.alive))).toBe(true);
    let state = engine.getState();
    const party = state.intruders.filter((i) => i.alive);
    expect(party.length).toBeGreaterThanOrEqual(3);
    expect(party.length).toBeLessThanOrEqual(5);
    expect(new Set(party.map((i) => i.partyId)).size).toBe(1);
    const leader = party.find((i) => i.isPartyLeader)!;
    expect(leader.name).toBe('Wren Fixture');
    expect(leader.characterId).toBe('wren_fixture');
    expect(state.charactersMet).toContain('wren_fixture');
    for (const member of party.filter((i) => !i.isPartyLeader)) {
      expect(member.characterId).toMatch(/^archetype_/);
    }
    // Cohesion: shared goal, pathing to the current core room.
    expect(new Set(party.map((i) => i.goal)).size).toBe(1);
    for (const member of party) {
      if (member.path.length > 0) {
        expect(member.path[member.path.length - 1]).toBe(state.coreRoomId);
      }
      expect(member.path).not.toContain(TUTORIAL_ROOM_ID);
    }
    expect(state.story.beatsFired).toContain('first_party');

    // Adventurers at/above the tunnel's depth lock it; the tutorial
    // is permanently locked and never entered.
    expect(
      tickUntil(engine, (s) => s.rooms.find((r) => r.id === TUNNEL_ROOM_ID)!.locked, 120),
    ).toBe(true);
    state = engine.getState();
    expect(state.rooms.find((r) => r.id === TUTORIAL_ROOM_ID)!.locked).toBe(true);

    // Morale: leader dead + another loss breaks the party.
    await dialogueKill(engine); // leader (first alive)
    expect(engine.getState().killCount).toBe(1);
    expect(engine.getState().story.beatsFired).toContain('first_kill');
    await dialogueKill(engine); // second member
    state = engine.getState();
    expect(state.killCount).toBe(2);
    const survivors = state.intruders.filter((i) => i.alive);
    expect(survivors.length).toBeGreaterThan(0);
    expect(survivors.every((i) => i.goal === 'flee')).toBe(true);
  });
});

/* ------------------------------------------------------------------ */
/* Inspector + guild rules                                             */
/* ------------------------------------------------------------------ */

describe('guild inspector', () => {
  it('visits exactly once at 20 kills, lays out rules, then leaves', async () => {
    const engine = glowingEngine(7, { killCount: 19 });
    expect(tickUntil(engine, (s) => s.intruders.some((i) => i.alive && !i.isInspector))).toBe(true);
    await dialogueKill(engine);
    let state = engine.getState();
    expect(state.killCount).toBe(20);
    expect(state.guild.inspectorVisited).toBe(true);
    expect(state.guild.inspectorPresent).toBe(true);
    const inspector = state.intruders.find((i) => i.isInspector)!;
    expect(inspector).toBeDefined();
    expect(inspector.name).toMatch(/Maud Vellum/);
    expect(state.story.beatsFired).toContain('inspector_arrives');
    expect(state.story.beatsFired).toContain('kills_10');
    expect(state.story.beatsFired).toContain('kills_15');

    // Before the rules are laid out, harm attempts are simply immune.
    const hpBefore = inspector.hp;
    const frighten = engine.manipulate({
      kind: 'adventurer',
      id: inspector.id,
      action: 'frighten',
    });
    expect(frighten.ok).toBe(false);
    state = engine.getState();
    expect(state.intruders.find((i) => i.isInspector)!.hp).toBe(hpBefore);
    expect(state.guild.breaches).toEqual([]);
    expect(state.guild.rulesKnown).toBe(false);

    // She walks in and delivers the rules.
    expect(tickUntil(engine, (s) => s.guild.rulesKnown, 120)).toBe(true);
    state = engine.getState();
    expect(state.recentEvents.some((e) => e.type === 'guild_rules')).toBe(true);
    expect(state.story.beatsFired).toContain('inspector_rules');
    expect(state.story.chapter).toMatch(/Chapter III/);
    expect(GUILD_RULES.length).toBeGreaterThanOrEqual(4);
    expect(GUILD_RULES.length).toBeLessThanOrEqual(6);

    // After the rules are known, harming her is a breach: first = warning.
    const breach = engine.manipulate({ kind: 'adventurer', id: inspector.id, action: 'frighten' });
    expect(breach.ok).toBe(false);
    state = engine.getState();
    expect(state.guild.warnings).toEqual(['envoy_sanctity']);
    expect(state.guild.breaches).toEqual(['envoy_sanctity']);
    expect(state.guild.enforcementActive).toBe(false);
    expect(state.recentEvents.some((e) => e.type === 'guild_warning')).toBe(true);

    // A further breach dispatches enforcement.
    engine.manipulate({ kind: 'adventurer', id: inspector.id, action: 'mark' });
    state = engine.getState();
    expect(state.guild.enforcementActive).toBe(true);
    const team = state.intruders.filter((i) => i.isEnforcement && i.alive);
    // Reputation-scaled severity: envoy-harm craters standing, so the
    // team is bigger than the 5-enforcer baseline.
    expect(team.length).toBeGreaterThanOrEqual(5);
    expect(team[0].hp).toBeGreaterThan(80); // boss-tier

    // She leaves; she never comes again.
    expect(tickUntil(engine, (s) => !s.guild.inspectorPresent, 180)).toBe(true);
    tickSeconds(engine, 30);
    expect(engine.getState().intruders.filter((i) => i.isInspector)).toHaveLength(1);
  });
});

describe('guild rule enforcement', () => {
  function rulesEngine(extra: Overrides = {}): GameEngine {
    return glowingEngine(11, {
      guild: { inspectorVisited: true, rulesKnown: true },
      inventory: [
        {
          id: 'corpse',
          name: 'Intruder Corpse',
          tags: ['corpse', 'blood'],
          manaValue: 16,
          dpValue: 8,
          count: 3,
        },
      ],
      ...extra,
    });
  }

  it('no enforcement before the inspector visit', () => {
    const engine = glowingEngine(11, {
      inventory: [
        {
          id: 'corpse',
          name: 'Intruder Corpse',
          tags: ['corpse', 'blood'],
          manaValue: 16,
          dpValue: 8,
          count: 1,
        },
      ],
    });
    expect(engine.absorbItem('corpse').ok).toBe(true);
    expect(engine.combine(['bone', 'undead_ichor']).ok).toBe(true);
    const state = engine.getState();
    expect(state.guild.breaches).toEqual([]);
    expect(state.guild.warnings).toEqual([]);
    expect(state.guild.enforcementActive).toBe(false);
    expect(state.intruders.filter((i) => i.isEnforcement)).toEqual([]);
  });

  it('desecration: warning first, enforcement second, repelled with cooldown', async () => {
    const engine = rulesEngine({ mana: 600, dp: 300, threat: 0 });
    // Defenders ready before the Concord comes: skeletons in the tunnel
    // and core, traps in the tunnel. The gate is locked so no random
    // party joins the fight (enforcement carries brass keys).
    // Enforcement has roles now (tank taunt, rogue disarm, armor), so
    // the old 14-skeleton defense no longer suffices — bring more.
    for (let i = 0; i < 12; i++)
      expect(engine.spawnMonster('skeleton', TUNNEL_ROOM_ID).ok).toBe(true);
    for (let i = 0; i < 10; i++)
      expect(engine.spawnMonster('skeleton', CORE_ROOM_ID).ok).toBe(true);
    for (let i = 0; i < 3; i++) expect(engine.placeTrap(TUNNEL_ROOM_ID).ok).toBe(true);
    expect(engine.manipulate({ kind: 'gate', action: 'locked' }).ok).toBe(true);
    expect(engine.absorbItem('corpse').ok).toBe(true);
    let state = engine.getState();
    expect(state.guild.warnings).toEqual(['no_desecration']);
    expect(state.guild.enforcementActive).toBe(false);
    expect(state.story.beatsFired).toContain('first_warning');

    expect(engine.combine(['bone', 'undead_ichor']).ok).toBe(true);
    state = engine.getState();
    expect(state.guild.breaches).toEqual(['no_desecration', 'no_desecration']);
    expect(state.guild.enforcementActive).toBe(true);
    const team = state.intruders.filter((i) => i.isEnforcement && i.alive);
    expect(team).toHaveLength(5);
    expect(new Set(team.map((i) => i.partyId)).size).toBe(1);
    expect(team.every((i) => i.goal === 'core')).toBe(true);
    expect(state.story.beatsFired).toContain('enforcement');
    const standingBefore = state.guild.standing;
    const threatBefore = state.threat;

    // The defenders break the team: captain and another fall, morale
    // sends the rest fleeing, and the team is repelled.
    expect(tickUntil(engine, (s) => !s.guild.enforcementActive, 300)).toBe(true);
    state = engine.getState();
    expect(
      state.intruders.filter((i) => i.isEnforcement && !i.alive && i.hp <= 0).length,
    ).toBeGreaterThanOrEqual(2);
    state = engine.getState();
    expect(state.guild.enforcementRepelled).toBe(1);
    expect(state.guild.standing).toBeLessThan(standingBefore);
    expect(state.threat).toBeGreaterThan(threatBefore);
    expect(state.story.beatsFired).toContain('enforcement_repelled');

    // Another breach during cooldown is filed, not enforced.
    expect(engine.absorbItem('corpse').ok).toBe(true);
    state = engine.getState();
    expect(state.guild.breaches).toHaveLength(3);
    expect(state.guild.enforcementActive).toBe(false);
  });

  it('killing a fleeing adventurer breaches fleeing_mercy', async () => {
    const engine = rulesEngine();
    expect(tickUntil(engine, (s) => s.intruders.some((i) => i.alive))).toBe(true);
    const leader = engine.getState().intruders.find((i) => i.alive)!;
    for (let i = 0; i < 6; i++) await engine.quickReply('THREATEN');
    tickSeconds(engine, 1);
    const fleeing = engine.getState().intruders.find((i) => i.id === leader.id)!;
    expect(fleeing.goal).toBe('flee');
    await dialogueKill(engine);
    const state = engine.getState();
    expect(state.guild.warnings).toContain('fleeing_mercy');
    expect(state.guild.enforcementActive).toBe(false);
  });

  it('locking the gate over 90s continuous breaches way_open', () => {
    const engine = fixtureEngine(3, {
      mana: 200,
      dp: 50,
      dungeonDiscovered: true,
      guild: { inspectorVisited: true, rulesKnown: true },
    });
    expect(engine.manipulate({ kind: 'gate', action: 'locked' }).ok).toBe(true);
    tickSeconds(engine, 40);
    expect(engine.manipulate({ kind: 'gate', action: 'locked' }).ok).toBe(true);
    tickSeconds(engine, 40);
    expect(engine.manipulate({ kind: 'gate', action: 'locked' }).ok).toBe(true);
    expect(engine.getState().guild.breaches).toEqual([]);
    tickSeconds(engine, 20); // 100s continuous
    const state = engine.getState();
    expect(state.guild.warnings).toEqual(['way_open']);
    expect(state.guild.enforcementActive).toBe(false);
  });

  it('tolling over 180s continuous breaches toll_limit', () => {
    const engine = fixtureEngine(3, {
      mana: 200,
      dp: 50,
      dungeonDiscovered: true,
      // The guaranteed first party now arrives during the 190s toll;
      // keep the core alive so the test stays about the toll rule.
      coreHp: 100000,
      coreMaxHp: 100000,
      guild: { inspectorVisited: true, rulesKnown: true },
    });
    expect(engine.manipulate({ kind: 'entrance', action: 'tolled' }).ok).toBe(true);
    for (let i = 0; i < 4; i++) {
      tickSeconds(engine, 40);
      expect(engine.manipulate({ kind: 'entrance', action: 'tolled' }).ok).toBe(true);
    }
    expect(engine.getState().guild.breaches).toEqual([]);
    tickSeconds(engine, 30); // 190s continuous
    expect(engine.getState().guild.warnings).toEqual(['toll_limit']);
  });
});

/* ------------------------------------------------------------------ */
/* Manipulate matrix                                                   */
/* ------------------------------------------------------------------ */

describe('manipulate matrix', () => {
  it('every kind answers; depth-locked rooms reject edits', async () => {
    const engine = fixtureEngine(1337, {
      mana: 2000,
      dp: 500,
      threat: 20,
      dungeonDiscovered: true,
      discoveredElements: ['iron', 'gravity_rune'],
      inventory: [
        {
          id: 'sticks',
          name: 'Bundle of Sticks',
          tags: ['wood'],
          manaValue: 4,
          dpValue: 1,
          count: 1,
        },
      ],
    });

    // Monster command cycle.
    expect(engine.spawnMonster('slime').ok).toBe(true);
    const slime = engine.getState().monsters[0];
    expect(engine.manipulate({ kind: 'monster', id: slime.id }).message).toMatch(/follow/);
    expect(engine.getState().monsters[0].command).toBe('follow');
    expect(engine.manipulate({ kind: 'monster', id: slime.id }).message).toMatch(/hunt/);
    expect(engine.manipulate({ kind: 'monster', id: slime.id, action: 'guard' }).ok).toBe(true);
    expect(engine.manipulate({ kind: 'monster', id: 'nope' }).ok).toBe(false);
    expect(engine.manipulate({ kind: 'monster', id: slime.id, action: 'dance' }).ok).toBe(false);

    // Room inspect + discovery harvest (seed 1337: ancient ruins at 1,0).
    const dug = engine.buildAt('build_corridor', 1, 0);
    tickSeconds(engine, 15);
    expect(engine.manipulate({ kind: 'room', roomId: dug.roomId }).message).toMatch(/Core Chamber/);
    const harvest = engine.manipulate({ kind: 'discovery', roomId: dug.roomId });
    expect(harvest.ok).toBe(true);
    expect(engine.manipulate({ kind: 'discovery', roomId: dug.roomId }).ok).toBe(false); // cooldown
    expect(engine.manipulate({ kind: 'room', roomId: 'nope' }).ok).toBe(false);

    // Trap arm/disarm/trigger.
    expect(engine.placeTrap(TUNNEL_ROOM_ID).ok).toBe(true);
    expect(engine.manipulate({ kind: 'trap', roomId: TUNNEL_ROOM_ID, action: 'disarm' }).ok).toBe(
      true,
    );
    expect(engine.manipulate({ kind: 'trap', roomId: TUNNEL_ROOM_ID, action: 'trigger' }).ok).toBe(
      false,
    );
    expect(engine.manipulate({ kind: 'trap', roomId: TUNNEL_ROOM_ID }).message).toMatch(/armed/);
    expect(engine.manipulate({ kind: 'trap', roomId: TUNNEL_ROOM_ID, action: 'trigger' }).ok).toBe(
      true,
    );

    // Gate + entrance cycle.
    expect(engine.manipulate({ kind: 'gate' }).message).toMatch(/tolls/);
    expect(engine.manipulate({ kind: 'entrance' }).message).toMatch(/locks/);
    expect(engine.manipulate({ kind: 'gate' }).message).toMatch(/open/);
    expect(engine.manipulate({ kind: 'gate', action: 'sideways' }).ok).toBe(false);

    // Core pulse + cooldown.
    expect(engine.manipulate({ kind: 'core' }).message).toMatch(/pulses/);
    expect(engine.manipulate({ kind: 'core' }).ok).toBe(false);

    // Item absorb + decoration touch.
    expect(engine.manipulate({ kind: 'item', id: 'sticks' }).ok).toBe(true);
    expect(engine.manipulate({ kind: 'item', id: 'sticks' }).ok).toBe(false);
    const decor = engine.manipulate({
      kind: 'decoration',
      id: 'torch_flame',
      roomId: TUNNEL_ROOM_ID,
    });
    expect(decor.ok).toBe(true);
    expect(engine.getState().resonance.vectors.torch_flame.value).toBeGreaterThan(0);

    // Adventurer whisper/mark/frighten/bargain.
    expect(tickUntil(engine, (s) => s.intruders.some((i) => i.alive))).toBe(true);
    const leader = engine.getState().intruders.find((i) => i.alive)!;
    expect(engine.manipulate({ kind: 'adventurer', id: leader.id }).message).toMatch(/whisper/);
    expect(engine.manipulate({ kind: 'adventurer', id: leader.id, action: 'mark' }).ok).toBe(true);
    expect(engine.getState().intruders.find((i) => i.id === leader.id)!.marked).toBe(true);
    expect(engine.manipulate({ kind: 'adventurer', id: leader.id, action: 'frighten' }).ok).toBe(
      true,
    );
    expect(engine.manipulate({ kind: 'adventurer', id: leader.id, action: 'bargain' }).ok).toBe(
      true,
    );
    expect(engine.manipulate({ kind: 'adventurer', id: leader.id, action: 'tickle' }).ok).toBe(
      false,
    );
    expect(engine.manipulate({ kind: 'adventurer', id: 'nope' }).ok).toBe(false);

    // Depth-locked room: edits rejected, inspection allowed.
    expect(
      tickUntil(engine, (s) => s.rooms.find((r) => r.id === TUNNEL_ROOM_ID)!.locked, 120),
    ).toBe(true);
    const sealedTrap = engine.manipulate({ kind: 'trap', roomId: TUNNEL_ROOM_ID, action: 'arm' });
    expect(sealedTrap.ok).toBe(false);
    expect(sealedTrap.message).toMatch(/locked|occupied|between you/i);
    const sealedHarvest = engine.manipulate({
      kind: 'room',
      roomId: TUNNEL_ROOM_ID,
      action: 'harvest',
    });
    expect(sealedHarvest.ok).toBe(false);
    expect(engine.manipulate({ kind: 'room', roomId: TUNNEL_ROOM_ID }).ok).toBe(true);

    // Scene click-action aliases are accepted verbatim.
    const alias = fixtureEngine(42, { mana: 100, dp: 50 });
    expect(alias.placeTrap(TUNNEL_ROOM_ID).ok).toBe(true);
    expect(
      alias.manipulate({ kind: 'trap', roomId: TUNNEL_ROOM_ID, action: 'toggle-trap' }).ok,
    ).toBe(true);
    expect(alias.manipulate({ kind: 'gate', action: 'gate-cycle' }).ok).toBe(true);
    expect(alias.manipulate({ kind: 'entrance', action: 'gatekeeper-cycle' }).ok).toBe(true);
    expect(alias.manipulate({ kind: 'core', action: 'pulse' }).ok).toBe(true);
    expect(
      alias.manipulate({ kind: 'decoration', action: 'touch', roomId: TUNNEL_ROOM_ID }).ok,
    ).toBe(true);
  });
});

/* ------------------------------------------------------------------ */
/* Stat screen                                                         */
/* ------------------------------------------------------------------ */

describe('stat screen model', () => {
  it('covers combinations/names/abilities/discovered/story, discovered-only', async () => {
    const engine = glowingEngine(42);
    expect(engine.spawnMonster('slime').ok).toBe(true);
    expect(engine.combine(['iron', 'gravity_rune']).ok).toBe(true);
    expect(tickUntil(engine, (s) => s.intruders.some((i) => i.alive))).toBe(true);
    const screen = buildStatScreen(engine.getState());
    expect(screen.title.length).toBeGreaterThan(0);
    expect(screen.sections.map((s) => s.heading)).toEqual([
      'Combinations',
      'Names',
      'Abilities',
      'Discovered',
      'Lore',
      'Story & Guild Rules',
      'Guild & Standing',
      'Village & Seasons',
      'Wisp Avatar',
      'Titles & Achievements',
      'Nemesis',
      'Terrain',
    ]);
    const all = screen.sections.flatMap((s) => s.lines).join('\n');
    // Discovered elements + known recipe named; undiscovered count only.
    expect(all).toMatch(/Iron/);
    expect(all).toMatch(/Gravity Rune/);
    expect(all).toMatch(/Undiscovered elements: \d+/);
    expect(all).not.toMatch(/Explosive Spore/);
    expect(all).not.toMatch(/Shadow Silk/);
    // Names: monster, party, character met.
    expect(all).toMatch(/Slime/);
    expect(all).toMatch(/Wren Fixture/);
    expect(all).toMatch(/Characters met/);
    // Abilities + discovered + story.
    expect(all).toMatch(/Trap Architecture/);
    expect(all).toMatch(/Core:/);
    expect(all).toMatch(/Rooms \(/);
    expect(all).toMatch(/Chapter II/);
    expect(all).toMatch(/Kills: 0/);
    expect(all).toMatch(/Mana spent:/);
    expect(all).toMatch(/Dungeon level: 1/);
    expect(all).toMatch(/Floors: 1 open/);
    expect(all).toMatch(/Boss gate:/);
    expect(all).toMatch(/threat level 1/);
    expect(all).toMatch(/party strength \d+/);
    // Rules are not leaked before the inspector lays them out.
    expect(all).not.toMatch(/Mercy for the Fleeing/);

    const ruled = glowingEngine(42, {
      guild: { inspectorVisited: true, rulesKnown: true, warnings: ['way_open'] },
    });
    const ruledAll = buildStatScreen(ruled.getState())
      .sections.flatMap((s) => s.lines)
      .join('\n');
    expect(ruledAll).toMatch(/The Way Stays Open/);
    expect(ruledAll).toMatch(/Mercy for the Fleeing/);
    expect(ruledAll).toMatch(/WARNED/);
    expect(ruledAll).toMatch(/Guild standing:/);
  });
});

/* ------------------------------------------------------------------ */
/* Tutorial                                                            */
/* ------------------------------------------------------------------ */

describe('tutorial alcove', () => {
  it('stations progress with no mana/emission/gate impact', () => {
    const engine = fixtureEngine(42);
    const before = engine.getState();
    const tutorial = before.rooms.find((r) => r.id === TUTORIAL_ROOM_ID)!;
    expect(tutorial).toMatchObject({ kind: 'tutorial', x: -1, z: -1, locked: true });
    expect(before.tutorial.active).toBe(true);
    expect(Object.values(before.tutorial.stations).every((v) => v === false)).toBe(true);
    const emissionBefore = computeManaEmission(before);
    const manaBefore = before.mana;
    const dpBefore = before.dp;

    expect(engine.tutorialAction('dance').ok).toBe(false);
    for (const station of ['dig', 'absorb', 'trap', 'speak', 'stat_screen', 'manipulate']) {
      const result = engine.tutorialAction(station);
      expect(result.ok, station).toBe(true);
      expect(result.message.length).toBeGreaterThan(10);
    }
    const after = engine.getState();
    expect(after.tutorial.completed).toBe(true);
    expect(after.tutorial.active).toBe(false);
    expect(Object.values(after.tutorial.stations).every(Boolean)).toBe(true);
    expect(after.mana).toBe(manaBefore);
    expect(after.manaSpentTotal).toBe(0);
    expect(after.dungeonDiscovered).toBe(false);
    expect(computeManaEmission(after)).toBeCloseTo(emissionBefore, 10);
    expect(after.dp).toBe(dpBefore + 5); // completion reward is DP only
    expect(after.story.beatsFired).toContain('tutorial_complete');
    // Re-practicing is harmless and pays nothing twice.
    expect(engine.tutorialAction('dig').ok).toBe(true);
    expect(engine.getState().dp).toBe(dpBefore + 5);
  });

  it('tutorial stays permanently locked, never attracts, or fronts a dig', () => {
    const engine = glowingEngine(42);
    const cells = engine.candidateCells().map((c) => `${c.x},${c.z}`);
    expect(cells).not.toContain('-1,-1');
    expect(cells).not.toContain('-2,-1');
    expect(engine.buildAt('build_corridor', -2, -1).ok).toBe(false);
    expect(engine.placeTrap(TUTORIAL_ROOM_ID).ok).toBe(false);
    expect(engine.spawnMonster('slime', TUTORIAL_ROOM_ID).ok).toBe(false);
    expect(
      tickUntil(engine, (s) => s.rooms.find((r) => r.id === TUNNEL_ROOM_ID)!.locked, 300),
    ).toBe(true);
    const state = engine.getState();
    expect(state.rooms.find((r) => r.id === TUTORIAL_ROOM_ID)!.locked).toBe(true);
    expect(state.intruders.every((i) => i.roomId !== TUTORIAL_ROOM_ID)).toBe(true);
  });
});

/* ------------------------------------------------------------------ */
/* Story beats                                                         */
/* ------------------------------------------------------------------ */

describe('story beats', () => {
  it('fire once and advance the chapter', () => {
    const engine = fixtureEngine(42, { mana: 500, dp: 200 });
    expect(engine.getState().story.chapter).toMatch(/Chapter I/);
    let firstDig = engine.buildAt('build_corridor', 1, 0);
    for (const cell of engine.candidateCells()) {
      if (firstDig.ok) break;
      for (let reroll = 0; reroll < 20 && !firstDig.ok; reroll++) {
        firstDig = engine.buildAt('build_corridor', cell.x, cell.z, { reroll });
      }
    }
    expect(firstDig.ok).toBe(true);
    tickSeconds(engine, 15);
    let state = engine.getState();
    expect(state.story.beatsFired.filter((b) => b === 'first_dig')).toHaveLength(1);
    expect(state.story.beatsFired).toContain('first_discovery');
    expect(state.story.beatsFired).toContain('core_moved_first');
    let secondDig = engine.buildAt('build_corridor', 2, 0);
    for (const cell of engine.candidateCells()) {
      if (secondDig.ok) break;
      for (let reroll = 0; reroll < 20 && !secondDig.ok; reroll++) {
        secondDig = engine.buildAt('build_corridor', cell.x, cell.z, { reroll });
      }
    }
    expect(secondDig.ok).toBe(true);
    tickSeconds(engine, 15);
    state = engine.getState();
    expect(state.story.beatsFired.filter((b) => b === 'first_dig')).toHaveLength(1);
    expect(state.story.beatsFired.filter((b) => b === 'core_moved_first')).toHaveLength(1);
    expect(state.recentEvents.some((e) => e.type === 'story_beat')).toBe(true);
    expect(state.memoryTags).toContain('first_dig');
  });

  it('initial state carries the full contract shape', () => {
    const state = initialState(1);
    expect(state.manaSpentTotal).toBe(0);
    expect(state.dungeonDiscovered).toBe(false);
    expect(state.killCount).toBe(0);
    expect(state.coreRoomId).toBe(CORE_ROOM_ID);
    expect(state.dungeonLevel).toBe(1);
    expect(state.droppedItems).toEqual([]);
    expect(state.loreCollection).toEqual([]);
    expect(state.floorsUnlocked).toBe(0);
    expect(state.bossGate).toEqual({
      nextFloor: 1,
      required: false,
      bossRoomId: null,
      bossName: null,
      bossTheme: null,
    });
    expect(state.rooms.every((r) => r.floor === 0 && r.cells.length === 1)).toBe(true);
    expect(state.guild).toEqual({
      inspectorVisited: false,
      inspectorPresent: false,
      rulesKnown: false,
      warnings: [],
      breaches: [],
      enforcementActive: false,
      enforcementRepelled: 0,
      standing: 0,
    });
    expect(state.story.chapter).toMatch(/Chapter I/);
    expect(state.story.beatsFired).toEqual([]);
    expect(state.tutorial.stations).toEqual({
      dig: false,
      absorb: false,
      trap: false,
      speak: false,
      stat_screen: false,
      manipulate: false,
    });
    expect(GUILD_RULES.map((r) => r.id)).toEqual([
      'way_open',
      'fleeing_mercy',
      'envoy_sanctity',
      'toll_limit',
      'no_desecration',
    ]);
  });
});
