import { describe, expect, it } from 'vitest';
import { buildLivePrompt, mockNarrativeTurn } from '../src/game/ai';
import { resolveCombination } from '../src/game/combinations';
import { discoveryForCell, hintForCell } from '../src/game/delving';
import { checkEndings, createGameEngine, initialState } from '../src/game/engine';
import {
  applyResonanceGain,
  bandForValue,
  decayResonance,
  delvingBiasFor,
  detectBehaviors,
  initialResonanceState,
  RESONANCE_VECTORS,
  refreshResonanceDerived,
  storyletResonanceMultiplier,
  topResonance,
} from '../src/game/resonance';
import { buildContextPacket, pickStorylet } from '../src/game/storyletEngine';
import type { BehaviorSample, GameEngine, Storylet } from '../src/game/types';

function sample(overrides: Partial<BehaviorSample> = {}): BehaviorSample {
  return {
    dt: 0.5,
    pos: { x: 0, z: 0 },
    height: 1.6,
    gazePitch: 0,
    gazeYaw: 0,
    yawRate: 0,
    speed: 0,
    roomKind: null,
    nearTags: [],
    nearestIntruderDist: null,
    dialogueActive: false,
    interactedTags: [],
    actionTags: [],
    events: [],
    engagement: 1,
    idle: false,
    ...overrides,
  };
}

/** Feed the same sample for `seconds` of behavior time (no sim tick). */
function feed(engine: GameEngine, overrides: Partial<BehaviorSample>, seconds: number, dt = 0.5) {
  const s = sample({ ...overrides, dt });
  for (let t = 0; t < seconds; t += dt) engine.observeBehavior(s);
}

function fixtureStorylet(overrides: Partial<Storylet> = {}): Storylet {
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
    ...overrides,
  };
}

const ceilingGaze = { gazePitch: 1.0 };

describe('resonance catalog', () => {
  it('has >=20 vectors across all four families, including the required ids', () => {
    expect(RESONANCE_VECTORS.length).toBeGreaterThanOrEqual(20);
    const families = new Set(RESONANCE_VECTORS.map((v) => v.family));
    expect(families).toEqual(new Set(['spatial', 'physical', 'object', 'social']));
    const ids = RESONANCE_VECTORS.map((v) => v.id);
    for (const required of [
      'threshold_entrance',
      'fungal_room',
      'dark_corner',
      'core_chamber',
      'library',
      'prison',
      'treasure_vault',
      'looking_up_ceiling',
      'jumping_repeatedly',
      'crouching_still',
      'spinning_in_circles',
      'looking_down_pits',
      'loose_rocks',
      'dripping_water',
      'torch_flame',
      'rusty_hinges',
      'gold_coins',
      'mushrooms',
      'books',
      'bones',
      'interrupting_dialogue',
      'standing_too_close',
      'walking_away_mid_sentence',
      'watching_adventurers',
      'sparing_intruders',
      'slaughtering_intruders',
    ]) {
      expect(ids).toContain(required);
    }
    for (const v of RESONANCE_VECTORS) {
      expect(v.habit.length).toBeGreaterThan(3);
      expect(v.affinities.length).toBeGreaterThan(0);
      expect(v.whispers.noticed).toBeTruthy();
    }
  });

  it('bands follow 10/30/60/90', () => {
    expect(bandForValue(0)).toBe('latent');
    expect(bandForValue(9.9)).toBe('latent');
    expect(bandForValue(10)).toBe('noticed');
    expect(bandForValue(30)).toBe('attuned');
    expect(bandForValue(60)).toBe('resonant');
    expect(bandForValue(90)).toBe('obsessed');
    expect(bandForValue(100)).toBe('obsessed');
  });
});

describe('detectors (pure)', () => {
  const ids = (prev: BehaviorSample | null, s: BehaviorSample) =>
    detectBehaviors(prev, s).map((d) => d.vectorId);

  it('detects ceiling gaze, looking down, crouch, and spin', () => {
    expect(ids(null, sample({ gazePitch: 0.9 }))).toContain('looking_up_ceiling');
    expect(ids(null, sample({ gazePitch: -0.9 }))).toContain('looking_down_pits');
    expect(ids(null, sample({ height: 0.9, speed: 0.05 }))).toContain('crouching_still');
    expect(ids(null, sample({ height: 0.9, speed: 1 }))).not.toContain('crouching_still');
    expect(ids(null, sample({ yawRate: 2.5 }))).toContain('spinning_in_circles');
    // Yaw delta across samples also counts as spinning.
    expect(ids(sample({ gazeYaw: 0 }), sample({ gazeYaw: 1.2, dt: 0.5 }))).toContain(
      'spinning_in_circles',
    );
  });

  it('detects jumps from events and from height velocity, once', () => {
    const byEvent = detectBehaviors(null, sample({ events: ['jump'] }));
    expect(byEvent.find((d) => d.vectorId === 'jumping_repeatedly')?.points).toBeGreaterThan(0);
    const byHeight = detectBehaviors(sample({ height: 1.6 }), sample({ height: 2.0, dt: 0.25 }));
    expect(byHeight.map((d) => d.vectorId)).toContain('jumping_repeatedly');
    const both = detectBehaviors(
      sample({ height: 1.6 }),
      sample({ height: 2.0, dt: 0.25, events: ['jump'] }),
    );
    const jump = both.find((d) => d.vectorId === 'jumping_repeatedly')!;
    expect(jump.points).toBeLessThan(4); // one jump, not double-counted
  });

  it('detects zone lingering and dark corners', () => {
    expect(ids(null, sample({ roomKind: 'entrance' }))).toContain('threshold_entrance');
    expect(ids(null, sample({ roomKind: 'fungal_cavern' }))).toContain('fungal_room');
    expect(ids(null, sample({ roomKind: 'library' }))).toContain('library');
    expect(ids(null, sample({ roomKind: 'treasure_vault' }))).toContain('treasure_vault');
    // Room edge in a low-light room = dark corner; center is not.
    expect(ids(null, sample({ roomKind: 'mossy_ruins', pos: { x: 2.45, z: 0.4 } }))).toContain(
      'dark_corner',
    );
    expect(ids(null, sample({ roomKind: 'mossy_ruins', pos: { x: 2, z: 0 } }))).not.toContain(
      'dark_corner',
    );
  });

  it('detects objects, social proximity, and discrete events', () => {
    expect(ids(null, sample({ nearTags: ['loose_rocks', 'dripping_water'] }))).toEqual(
      expect.arrayContaining(['loose_rocks', 'dripping_water']),
    );
    const interact = detectBehaviors(null, sample({ interactedTags: ['gold_coins'] }));
    expect(interact.find((d) => d.vectorId === 'gold_coins')?.points).toBeGreaterThan(1);
    expect(ids(null, sample({ nearestIntruderDist: 2 }))).toContain('watching_adventurers');
    expect(ids(null, sample({ nearestIntruderDist: 0.4, dialogueActive: true }))).toContain(
      'standing_too_close',
    );
    expect(ids(null, sample({ events: ['interrupt_dialogue'] }))).toContain(
      'interrupting_dialogue',
    );
    expect(ids(null, sample({ events: ['spare_intruder'] }))).toContain('sparing_intruders');
    expect(ids(null, sample({ events: ['slaughter_intruder'] }))).toContain(
      'slaughtering_intruders',
    );
    // Walking away: dialogue was active, now it is not and you are moving.
    expect(
      ids(sample({ dialogueActive: true }), sample({ dialogueActive: false, speed: 1 })),
    ).toContain('walking_away_mid_sentence');
  });
});

describe('accrual, diminishing returns, passive cap, decay', () => {
  it('accrues from behavior samples and crosses bands with events/tags/affinity', () => {
    const engine = createGameEngine({ seed: 7 });
    feed(engine, ceilingGaze, 15);
    const state = engine.getState();
    const vec = state.resonance.vectors.looking_up_ceiling;
    expect(vec.value).toBeGreaterThanOrEqual(10);
    expect(vec.band).toBe('noticed');
    expect(state.resonance.topIds).toContain('looking_up_ceiling');
    expect(state.resonance.habits).toContain('constantly_staring_at_ceiling');
    expect(state.memoryTags).toContain('resonance_looking_up_ceiling_noticed');
    expect(state.recentEvents.some((e) => e.type === 'resonance_band')).toBe(true);
    expect(state.affinities.Trap_Architecture).toBeGreaterThan(0);
  });

  it('is deterministic for identical sample streams', () => {
    const a = createGameEngine({ seed: 3 });
    const b = createGameEngine({ seed: 3 });
    feed(a, ceilingGaze, 20);
    feed(b, ceilingGaze, 20);
    expect(a.getState().resonance).toEqual(b.getState().resonance);
  });

  it('diminishing returns: same raw points gain less at high value / long streak', () => {
    const fresh = initialResonanceState();
    const early = applyResonanceGain(fresh, 'loose_rocks', 10, {
      passive: false,
      engagement: 1,
      streakSeconds: 0,
    });
    const seasoned = initialResonanceState();
    seasoned.vectors.loose_rocks.value = 80;
    const late = applyResonanceGain(seasoned, 'loose_rocks', 10, {
      passive: false,
      engagement: 1,
      streakSeconds: 0,
    });
    expect(late.gained).toBeLessThan(early.gained * 0.5);
    const streaked = initialResonanceState();
    const tired = applyResonanceGain(streaked, 'loose_rocks', 10, {
      passive: false,
      engagement: 1,
      streakSeconds: 300,
    });
    expect(tired.gained).toBeLessThan(early.gained * 0.5);
  });

  it('AFK/passive accrual caps at Noticed and cannot unlock verbs', () => {
    const engine = createGameEngine({ seed: 7 });
    feed(engine, { ...ceilingGaze, idle: true, engagement: 0 }, 600, 1);
    const vec = engine.getState().resonance.vectors.looking_up_ceiling;
    expect(vec.value).toBeLessThanOrEqual(12);
    expect(vec.passiveEarned).toBeLessThanOrEqual(12);
    expect(vec.band).toBe('noticed');
    expect(engine.getState().resonance.unlockedVerbs).toEqual([]);
    // Active play accrues far faster than passive over the same span.
    const active = createGameEngine({ seed: 7 });
    feed(active, ceilingGaze, 30);
    const passive = createGameEngine({ seed: 7 });
    feed(passive, { ...ceilingGaze, idle: true, engagement: 0 }, 30);
    expect(active.getState().resonance.vectors.looking_up_ceiling.value).toBeGreaterThan(
      passive.getState().resonance.vectors.looking_up_ceiling.value * 4,
    );
  });

  it('decays toward the scar floor and never below it', () => {
    const res = initialResonanceState();
    res.vectors.loose_rocks = { value: 80, peak: 80, scar: 20, band: 'resonant', passiveEarned: 0 };
    decayResonance(res, 300);
    expect(res.vectors.loose_rocks.value).toBeLessThan(80);
    expect(res.vectors.loose_rocks.value).toBeGreaterThan(20);
    decayResonance(res, 100000);
    expect(res.vectors.loose_rocks.value).toBeCloseTo(20, 5);

    // Engine tick decays too, and scar is at least 5 once Noticed.
    const engine = createGameEngine({ seed: 7 });
    feed(engine, ceilingGaze, 60);
    const before = engine.getState().resonance.vectors.looking_up_ceiling;
    expect(before.scar).toBeGreaterThanOrEqual(5);
    for (let i = 0; i < 24; i++) engine.tick(5);
    const after = engine.getState().resonance.vectors.looking_up_ceiling;
    expect(after.value).toBeLessThan(before.value);
    expect(after.value).toBeGreaterThanOrEqual(after.scar);
  });
});

describe('noticed effects: storylets, delving, context, mock AI', () => {
  it('storylet weighting bends toward top habits', () => {
    const state = initialState(1);
    state.resonance.vectors.looking_up_ceiling.value = 90;
    refreshResonanceDerived(state.resonance);
    const trapStorylet = fixtureStorylet({
      storylet_id: 'trap_scene',
      category: 'traps_puzzles_ambush',
      title: 'The Generous Pit',
      scene_goal: 'a pit waits below the ceiling',
    });
    const chatStorylet = fixtureStorylet({ storylet_id: 'chat_scene' });
    expect(storyletResonanceMultiplier(trapStorylet, state.resonance)).toBeGreaterThan(1.5);
    expect(storyletResonanceMultiplier(chatStorylet, state.resonance)).toBe(1);
    // Same rng roll picks differently with resonance than without.
    const plain = initialState(1);
    expect(
      pickStorylet([trapStorylet, chatStorylet], plain, new Map(), () => 0.55)?.storylet_id,
    ).toBe('chat_scene');
    expect(
      pickStorylet([trapStorylet, chatStorylet], state, new Map(), () => 0.55)?.storylet_id,
    ).toBe('trap_scene');
    expect(topResonance(state)[0].habit).toBe('constantly_staring_at_ceiling');
  });

  it('delving bias shifts discoveries and hints stay consistent', () => {
    const res = initialResonanceState();
    res.vectors.loose_rocks.value = 80;
    refreshResonanceDerived(res);
    const bias = delvingBiasFor(res);
    expect(bias.weights?.minerals).toBeGreaterThan(1.5);
    let plainMinerals = 0;
    let biasedMinerals = 0;
    const category: Record<string, string> = {
      empty: 'quiet',
      minerals: 'glint',
      treasure_cache: 'glint',
      buried_relic: 'glint',
      ancient_ruins: 'echo',
      rival_dungeon: 'echo',
      fungal_grotto: 'damp',
      hazard: 'danger',
    };
    for (let x = -12; x <= 12; x++) {
      for (let z = -12; z <= 12; z++) {
        if (discoveryForCell(99, x, z) === 'minerals') plainMinerals += 1;
        const biased = discoveryForCell(99, x, z, bias);
        if (biased === 'minerals') biasedMinerals += 1;
        expect(hintForCell(99, x, z, bias).kind).toBe(category[biased]);
      }
    }
    expect(biasedMinerals).toBeGreaterThan(plainMinerals);
  });

  it('context packet carries habits; mock NPCs callback; live prompt includes them', () => {
    const state = initialState(1);
    state.resonance.vectors.looking_up_ceiling.value = 45;
    state.resonance.vectors.loose_rocks.value = 35;
    refreshResonanceDerived(state.resonance);
    const packet = buildContextPacket(state, fixtureStorylet(), null, null, 'I bluff them.');
    expect(packet.playerHabits).toEqual([
      'constantly_staring_at_ceiling',
      'obsessive_rock_handling',
    ]);
    expect(packet.facts.player_habit_1).toBe('constantly_staring_at_ceiling');
    expect(packet.facts.player_habit_2).toBe('obsessive_rock_handling');

    // Deterministic mock: across storylet variants, callbacks appear.
    let callbacks = 0;
    for (let i = 0; i < 12; i++) {
      const p = buildContextPacket(
        state,
        fixtureStorylet({ storylet_id: `scene_${i}` }),
        null,
        null,
        'I bluff them with a lie.',
      );
      const text = mockNarrativeTurn(p).npc_dialogue[0].text;
      if (/ceiling|rocks/i.test(text)) callbacks += 1;
    }
    expect(callbacks).toBeGreaterThan(0);

    const prompt = buildLivePrompt(packet);
    expect(prompt).toContain('constantly_staring_at_ceiling');
    expect(prompt).toMatch(/in-world/);
  });
});

describe('attuned passives', () => {
  it('attuned ceiling sharpens dig hints', () => {
    const engine = createGameEngine({ seed: 7 });
    const before = engine.digHint(3, 0).strength;
    feed(engine, ceilingGaze, 45);
    expect(engine.getState().resonance.vectors.looking_up_ceiling.value).toBeGreaterThanOrEqual(30);
    expect(engine.digHint(3, 0).strength).toBeGreaterThan(before);
  });

  it('attuned rocks enrich mineral discoveries', () => {
    // Find a seed whose (1,0) cell is minerals with and without rock bias.
    const res = initialResonanceState();
    res.vectors.loose_rocks.value = 40;
    refreshResonanceDerived(res);
    const bias = delvingBiasFor(res);
    let seed = 1;
    while (
      discoveryForCell(seed, 1, 0) !== 'minerals' ||
      discoveryForCell(seed, 1, 0, bias) !== 'minerals'
    )
      seed += 1;

    const control = createGameEngine({ seed });
    expect(control.buildAt('build_corridor', 1, 0).ok).toBe(true);
    control.tick(5);
    control.tick(5);

    const attuned = createGameEngine({ seed });
    feed(attuned, { interactedTags: ['loose_rocks'] }, 40, 0.5);
    expect(attuned.getState().resonance.vectors.loose_rocks.value).toBeGreaterThanOrEqual(30);
    expect(attuned.buildAt('build_corridor', 1, 0).ok).toBe(true);
    attuned.tick(5);
    attuned.tick(5);
    expect(attuned.getState().mana).toBeGreaterThan(control.getState().mana);
  });

  it('combination bias discounts and steadies matching recipes', () => {
    const plain = resolveCombination(['iron', 'gravity_rune']);
    const biased = resolveCombination(['iron', 'gravity_rune'], undefined, undefined, {
      tags: ['mineral', 'iron', 'structure'],
      topIds: ['loose_rocks'],
    });
    expect(biased.manaCost).toBeLessThan(plain.manaCost);
    expect(biased.stability).toBeGreaterThan(plain.stability);
  });
});

describe('resonant verbs', () => {
  it('vertical awareness unlocks at Resonant, works, and cools down', () => {
    const engine = createGameEngine({ seed: 7, initialOverrides: { mana: 200 } });
    expect(engine.useResonanceVerb('vertical_awareness').ok).toBe(false);
    feed(engine, ceilingGaze, 140);
    const state = engine.getState();
    expect(state.resonance.vectors.looking_up_ceiling.value).toBeGreaterThanOrEqual(60);
    expect(state.resonance.unlockedVerbs).toContain('vertical_awareness');
    const manaBefore = state.mana;
    const used = engine.useResonanceVerb('vertical_awareness');
    expect(used.ok).toBe(true);
    expect(engine.getState().mana).toBeLessThan(manaBefore);
    expect(engine.getState().recentEvents.some((e) => e.type === 'resonance_verb')).toBe(true);
    expect(engine.useResonanceVerb('vertical_awareness').ok).toBe(false); // cooldown
    for (let i = 0; i < 5; i++) engine.tick(5);
    expect(engine.useResonanceVerb('vertical_awareness').ok).toBe(true);
  });

  it('gatekeeper cycles open -> tolled -> locked -> open with expiry', () => {
    const engine = createGameEngine({ seed: 7, initialOverrides: { mana: 200 } });
    feed(engine, { roomKind: 'entrance', pos: { x: 0, z: -2 } }, 220);
    expect(engine.getState().resonance.unlockedVerbs).toContain('gatekeeper');
    expect(engine.useResonanceVerb('gatekeeper').ok).toBe(true);
    let gate = engine.getState().resonance.gatekeeper;
    expect(gate.mode).toBe('tolled');
    expect(gate.until).toBeGreaterThan(engine.getState().time);
    engine.tick(3);
    expect(engine.useResonanceVerb('gatekeeper').ok).toBe(true);
    gate = engine.getState().resonance.gatekeeper;
    expect(gate.mode).toBe('locked');
    engine.tick(3);
    expect(engine.useResonanceVerb('gatekeeper').ok).toBe(true);
    expect(engine.getState().resonance.gatekeeper.mode).toBe('open');
    // Tolled expires back to open on its own.
    engine.tick(3);
    engine.useResonanceVerb('gatekeeper');
    expect(engine.getState().resonance.gatekeeper.mode).toBe('tolled');
    for (let i = 0; i < 8; i++) engine.tick(5);
    expect(engine.getState().resonance.gatekeeper.mode).toBe('open');
  });

  it('mycelial sight sets the sight window; rock kinship raises a golem; shockwave thumps', () => {
    const fungal = createGameEngine({ seed: 7, initialOverrides: { mana: 200 } });
    feed(fungal, { interactedTags: ['mushrooms'] }, 45, 0.5);
    expect(fungal.getState().resonance.unlockedVerbs).toContain('mycelial_sight');
    expect(fungal.useResonanceVerb('mycelial_sight').ok).toBe(true);
    expect(fungal.getState().resonance.mycelialSightUntil).toBeGreaterThan(
      fungal.getState().time + 30,
    );

    const rocky = createGameEngine({ seed: 7, initialOverrides: { mana: 200 } });
    feed(rocky, { interactedTags: ['loose_rocks'] }, 45, 0.5);
    expect(rocky.useResonanceVerb('rock_kinship').ok).toBe(true);
    expect(rocky.getState().monsters.some((m) => m.name === 'Gravel Golem' && m.alive)).toBe(true);

    const bouncy = createGameEngine({ seed: 7, initialOverrides: { mana: 200 } });
    feed(bouncy, { events: ['jump'], height: 2 }, 50, 0.5);
    expect(bouncy.getState().resonance.unlockedVerbs).toContain('kinetic_shockwave');
    const thump = bouncy.useResonanceVerb('kinetic_shockwave');
    expect(thump.ok).toBe(true);
    expect(thump.message).toMatch(/THUMP/);
  });
});

describe('obsessed mutations and emergent combo', () => {
  it('obsessed vector renames the ending and can force one', () => {
    const state = initialState(1);
    state.resonance.vectors.looking_up_ceiling.value = 95;
    refreshResonanceDerived(state.resonance);
    expect(state.resonance.mutations).toContain('looking_up_ceiling');
    state.threat = 100;
    expect(checkEndings(state)).toBe(true);
    expect(state.ending).toContain('The Upward-Gazing Deep');
    expect(state.memoryTags).toContain('resonance_mutation_looking_up_ceiling');

    const forced = initialState(1);
    forced.resonance.vectors.loose_rocks.value = 92;
    refreshResonanceDerived(forced.resonance);
    forced.turn = 30;
    expect(checkEndings(forced)).toBe(true);
    expect(forced.ending).toContain('The Rock-Kin Sovereign');
  });

  it('jumping + fungal + rocks surfaces and yields Bouncing Spore-Boulders', () => {
    // Fixture grants the combo's elements as already discovered; the
    // discovery gating itself is covered in tests/redesign.test.ts.
    const engine = createGameEngine({
      seed: 7,
      initialOverrides: {
        mana: 200,
        dp: 100,
        discoveredElements: ['explosive_spore', 'iron', 'slime_core'],
      },
    });
    feed(engine, { events: ['jump'], height: 2 }, 8, 0.5);
    feed(engine, { interactedTags: ['mushrooms'] }, 8, 0.5);
    feed(engine, { interactedTags: ['loose_rocks'] }, 8, 0.5);
    const state = engine.getState();
    expect(state.resonance.vectors.jumping_repeatedly.value).toBeGreaterThanOrEqual(10);
    expect(state.resonance.suggestedCombo).toEqual(['explosive_spore', 'iron', 'slime_core']);
    const combined = engine.combine(state.resonance.suggestedCombo!);
    expect(combined.ok).toBe(true);
    expect(combined.result?.name).toBe('Bouncing Spore-Boulders');
  });
});
