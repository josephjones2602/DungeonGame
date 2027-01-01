/**
 * VR controls + procedural ambience contract: the pure state machine
 * in src/scene/vrControls.ts (grip-modifier combos that never fight
 * the legacy A/X stat / B/Y overview bindings, dominant-stick flicks,
 * grip-hold wheel, double-click pause) and the pure parameter mapping
 * in src/scene/ambience.ts. No DOM, no WebAudio: DungeonAmbience must
 * be a silent no-op in this environment.
 */
import { describe, expect, it } from 'vitest';
import {
  type AmbienceInput,
  ambienceParams,
  DungeonAmbience,
  motifNotes,
} from '../src/scene/ambience';
import {
  actionForWheelItem,
  elementWheelItems,
  initialVrInputState,
  phraseWheelItems,
  toolWheelItems,
  VR_BUTTON,
  type VrAction,
  type VrContext,
  type VrInputState,
  type VrPadSnapshot,
  vrInputStep,
  wheelIndexFromAngle,
  wheelItemPositions,
} from '../src/scene/vrControls';

function pad(pressed: number[] = [], stickX = 0, stickY = 0): VrPadSnapshot {
  const buttons = [false, false, false, false, false, false];
  for (const index of pressed) buttons[index] = true;
  return { buttons, axes: [0, 0, stickX, stickY] };
}

const { trigger, grip, thumbstick, facePrimary, faceSecondary } = VR_BUTTON;

/** Tiny harness: thread state, collect actions per step. */
function harness(ctx: Partial<VrContext> = {}) {
  let state: VrInputState = initialVrInputState();
  const base: VrContext = {
    statScreenOpen: false,
    wheelOpen: false,
    leftHanded: false,
    now: 0,
    ...ctx,
  };
  return {
    step(
      pads: [VrPadSnapshot | null, VrPadSnapshot | null],
      now: number,
      over: Partial<VrContext> = {},
    ): VrAction[] {
      const result = vrInputStep(state, pads, { ...base, ...over, now });
      state = result.state;
      return result.actions;
    },
    get state(): VrInputState {
      return state;
    },
  };
}

describe('vrInputStep: dominant thumbstick flicks', () => {
  it('flicks left/right to page the open wheel, edge-only, re-arm + cooldown', () => {
    const h = harness({ wheelOpen: true });
    expect(h.step([pad(), pad([], 0.9)], 0)).toEqual([{ type: 'cycle_tool', dir: 1 }]);
    // Held past the threshold: no repeat.
    expect(h.step([pad(), pad([], 0.95)], 100)).toEqual([]);
    // Re-centre, flick again inside the 250 ms cooldown: consumed.
    expect(h.step([pad(), pad()], 150)).toEqual([]);
    expect(h.step([pad(), pad([], 0.9)], 200)).toEqual([]);
    // Still held after the cooldown expires: still consumed (no re-arm).
    expect(h.step([pad(), pad([], 0.9)], 400)).toEqual([]);
    // Re-centre below 0.4, flick left after cooldown: cycles back.
    expect(h.step([pad(), pad([], 0.2)], 450)).toEqual([]);
    expect(h.step([pad(), pad([], -0.9)], 500)).toEqual([{ type: 'cycle_tool', dir: -1 }]);
  });

  it('ignores sub-threshold pushes and the non-dominant stick', () => {
    const h = harness();
    expect(h.step([pad(), pad([], 0.7)], 0)).toEqual([]);
    expect(h.step([pad([], 0.95), pad()], 300)).toEqual([]);
  });

  it('pages the stat screen with dominant up/down; sideways is turn (no action)', () => {
    const h = harness({ statScreenOpen: true });
    expect(h.step([pad(), pad([], 0, -0.9)], 0)).toEqual([{ type: 'stat_page', dir: -1 }]);
    h.step([pad(), pad()], 100);
    expect(h.step([pad(), pad([], 0, 0.9)], 300)).toEqual([{ type: 'stat_page', dir: 1 }]);
    h.step([pad(), pad()], 400);
    // Sideways belongs to turning, never to this machine.
    expect(h.step([pad(), pad([], 0.9)], 600)).toEqual([]);
    // Off-hand stick walks; it never pages.
    const h2 = harness({ statScreenOpen: true });
    expect(h2.step([pad([], 0, -0.9), pad()], 0)).toEqual([]);
  });

  it('cycles selection with dominant flick up; flick down is reserved 180° turn', () => {
    const h = harness();
    expect(h.step([pad(), pad([], 0, -0.9)], 0)).toEqual([{ type: 'cycle_selection', dir: -1 }]);
    h.step([pad(), pad()], 100);
    expect(h.step([pad(), pad([], 0, 0.9)], 300)).toEqual([]);
    // Sideways with wheel closed is turning: no discrete action.
    h.step([pad(), pad()], 400);
    expect(h.step([pad(), pad([], 0.9)], 600)).toEqual([]);
  });

  it('arc aiming suppresses tool/selection/wheel actions entirely', () => {
    const h = harness({ teleportAiming: true });
    expect(h.step([pad([grip]), pad([trigger], 0.9, -0.9)], 0)).toEqual([]);
    expect(h.step([pad([grip]), pad([], 0.9)], 400)).toEqual([]);
    expect(h.state.wheelOpen).toBe(false);
  });
});

describe('vrInputStep: grip wheel and cancel tap (no trigger confirm)', () => {
  it('opens the wheel after a 250 ms non-dominant grip hold, closes on release', () => {
    const h = harness();
    expect(h.step([pad([grip]), pad()], 0)).toEqual([]);
    expect(h.step([pad([grip]), pad()], 249)).toEqual([]);
    expect(h.step([pad([grip]), pad()], 250)).toEqual([{ type: 'open_wheel' }]);
    expect(h.step([pad([grip]), pad()], 400)).toEqual([]);
    expect(h.step([pad(), pad()], 500)).toEqual([{ type: 'close_wheel' }]);
    expect(h.state.wheelOpen).toBe(false);
  });

  it('treats a short grip tap as cancel, and dominant grip as untouched (grab)', () => {
    const h = harness();
    h.step([pad([grip]), pad()], 0);
    expect(h.step([pad(), pad()], 120)).toEqual([{ type: 'cancel' }]);
    // Dominant (right) grip: squeeze-grab territory, never wheel/cancel.
    const h2 = harness();
    h2.step([pad(), pad([grip])], 0);
    expect(h2.step([pad(), pad([grip])], 400)).toEqual([]);
    expect(h2.step([pad(), pad()], 500)).toEqual([]);
  });

  it('never emits confirm: wheel trigger selects the pointed item only', () => {
    const h = harness();
    expect(h.step([pad(), pad([trigger])], 0)).toEqual([]);
    h.step([pad(), pad()], 50);
    h.step([pad([grip]), pad()], 100);
    expect(h.step([pad([grip]), pad()], 350)).toEqual([{ type: 'open_wheel' }]);
    // Trigger while wheel open: clickable selection handles it; the
    // state machine must not also confirm/dig the hovered ghost.
    expect(h.step([pad([grip]), pad([trigger])], 400)).toEqual([]);
    h.step([pad([grip]), pad()], 450);
    expect(h.step([pad(), pad([trigger])], 500)).toEqual([{ type: 'close_wheel' }]);
  });

  it('closes an open wheel if both controllers vanish, without cancelling', () => {
    const h = harness();
    h.step([pad([grip]), pad()], 0);
    h.step([pad([grip]), pad()], 300);
    expect(h.step([null, null], 400)).toEqual([{ type: 'close_wheel' }]);
  });
});

describe('vrInputStep: grip combos and legacy bindings', () => {
  it('maps grip+B/Y, grip+A/X, grip+thumbstick to boss / stair / reroll', () => {
    const h = harness();
    h.step([pad([grip]), pad()], 0);
    expect(h.step([pad([grip]), pad([faceSecondary])], 50)).toEqual([{ type: 'boss_designate' }]);
    h.step([pad([grip]), pad()], 100);
    expect(h.step([pad([grip]), pad([facePrimary])], 150)).toEqual([{ type: 'stair_down' }]);
    h.step([pad([grip]), pad()], 200);
    expect(h.step([pad([grip]), pad([thumbstick])], 250)).toEqual([{ type: 'reroll_shape' }]);
  });

  it('a combo suppresses the wheel for the rest of that grip hold', () => {
    const h = harness();
    h.step([pad([grip]), pad()], 0);
    h.step([pad([grip]), pad([faceSecondary])], 50);
    expect(h.step([pad([grip]), pad()], 600)).toEqual([]);
    expect(h.step([pad(), pad()], 700)).toEqual([]);
  });

  it('combos still fire while the wheel is open; release closes it', () => {
    const h = harness();
    h.step([pad([grip]), pad()], 0);
    h.step([pad([grip]), pad()], 300);
    expect(h.step([pad([grip]), pad([faceSecondary])], 400)).toEqual([{ type: 'boss_designate' }]);
    expect(h.step([pad(), pad()], 500)).toEqual([{ type: 'close_wheel' }]);
  });

  it('grip + stick up/down shifts focus floor, beating stat paging', () => {
    const h = harness({ statScreenOpen: true });
    h.step([pad([grip]), pad()], 0);
    expect(h.step([pad([grip]), pad([], 0, -0.9)], 50)).toEqual([{ type: 'focus_floor', dir: 1 }]);
    h.step([pad([grip]), pad()], 150);
    expect(h.step([pad([grip]), pad([], 0, 0.9)], 400)).toEqual([{ type: 'focus_floor', dir: -1 }]);
  });

  it('emits nothing for plain A/X, B/Y, or a single thumbstick click', () => {
    const h = harness();
    expect(h.step([pad(), pad([facePrimary])], 0)).toEqual([]);
    h.step([pad(), pad()], 50);
    expect(h.step([pad(), pad([faceSecondary])], 100)).toEqual([]);
    h.step([pad(), pad()], 150);
    expect(h.step([pad(), pad([thumbstick])], 200)).toEqual([]);
  });

  it('double-clicking one thumbstick toggles pause; slow or split clicks do not', () => {
    const h = harness();
    h.step([pad(), pad([thumbstick])], 0);
    h.step([pad(), pad()], 80);
    expect(h.step([pad(), pad([thumbstick])], 200)).toEqual([{ type: 'toggle_pause' }]);
    // A third click starts a fresh pair rather than re-firing.
    h.step([pad(), pad()], 280);
    expect(h.step([pad(), pad([thumbstick])], 360)).toEqual([]);
    // Too slow.
    const slow = harness();
    slow.step([pad(), pad([thumbstick])], 0);
    slow.step([pad(), pad()], 100);
    expect(slow.step([pad(), pad([thumbstick])], 500)).toEqual([]);
    // Split across pads.
    const split = harness();
    split.step([pad([thumbstick]), pad()], 0);
    split.step([pad(), pad()], 80);
    expect(split.step([pad(), pad([thumbstick])], 160)).toEqual([]);
  });

  it('grip-held thumbstick clicks never count toward the pause double-click', () => {
    const h = harness();
    h.step([pad([grip]), pad()], 0);
    expect(h.step([pad([grip]), pad([thumbstick])], 50)).toEqual([{ type: 'reroll_shape' }]);
    h.step([pad(), pad()], 100);
    expect(h.step([pad(), pad([thumbstick])], 180)).toEqual([]);
  });
});

describe('vrInputStep: handedness and single controller', () => {
  it('leftHanded swaps the modifier grip and flick stick', () => {
    const h = harness({ leftHanded: true, wheelOpen: true });
    expect(h.step([pad([], 0.9), pad()], 0)).toEqual([{ type: 'cycle_tool', dir: 1 }]);
    h.step([pad(), pad([grip])], 300, { wheelOpen: false });
    expect(h.step([pad(), pad([grip])], 600, { wheelOpen: false })).toEqual([
      { type: 'open_wheel' },
    ]);
    expect(h.step([pad(), pad()], 700, { wheelOpen: false })).toEqual([{ type: 'close_wheel' }]);
  });

  it('one tracked controller takes both roles', () => {
    const h = harness({ wheelOpen: true });
    expect(h.step([null, pad([], 0.9)], 0)).toEqual([{ type: 'cycle_tool', dir: 1 }]);
    h.step([null, pad([grip])], 300, { wheelOpen: false });
    expect(h.step([null, pad([grip])], 600, { wheelOpen: false })).toEqual([
      { type: 'open_wheel' },
    ]);
    expect(h.step([null, pad()], 700, { wheelOpen: false })).toEqual([{ type: 'close_wheel' }]);
  });

  it('never mutates the input state', () => {
    const state = initialVrInputState();
    const snapshot = JSON.stringify(state);
    vrInputStep(state, [pad([grip]), pad([faceSecondary], 0.9)], {
      statScreenOpen: false,
      wheelOpen: false,
      leftHanded: false,
      now: 1000,
    });
    expect(JSON.stringify(state)).toBe(snapshot);
  });
});

describe('wheel model', () => {
  it('builds namespaced tool/verb, element, and phrase items', () => {
    const tools = toolWheelItems(
      [
        { id: 'dig', label: 'Dig' },
        { id: 'speak', label: 'Speak' },
      ],
      [{ id: 'gatekeeper', label: 'Gatekeeper' }],
    );
    expect(tools).toEqual([
      { id: 'tool:dig', label: 'Dig', kind: 'tool' },
      { id: 'tool:speak', label: 'Speak', kind: 'tool' },
      { id: 'verb:gatekeeper', label: 'Gatekeeper', kind: 'verb' },
    ]);
    expect(elementWheelItems([{ id: 'spore', label: 'Spore' }])).toEqual([
      { id: 'element:spore', label: 'Spore', kind: 'element' },
    ]);
    const phrases = phraseWheelItems(['Kneel.', 'Leave now.']);
    expect(phrases[1]).toEqual({ id: 'phrase:1', label: 'Leave now.', kind: 'phrase' });
    expect(actionForWheelItem(phrases[1], 1)).toEqual({ type: 'speak_phrase', index: 1 });
    expect(actionForWheelItem(tools[0], 0)).toEqual({ type: 'wheel_select', index: 0 });
    expect(toolWheelItems([], [])).toEqual([]);
  });

  it('positions items on the circle, item 0 at top, clockwise', () => {
    const positions = wheelItemPositions(4, 2);
    expect(positions).toHaveLength(4);
    expect(positions[0].x).toBeCloseTo(0);
    expect(positions[0].y).toBeCloseTo(2);
    expect(positions[1].x).toBeCloseTo(2);
    expect(positions[1].y).toBeCloseTo(0);
    expect(positions[2].y).toBeCloseTo(-2);
    expect(positions[3].x).toBeCloseTo(-2);
    for (const p of positions) expect(Math.hypot(p.x, p.y)).toBeCloseTo(2);
    expect(wheelItemPositions(0, 1)).toEqual([]);
  });

  it('angle sectors round-trip with positions and wrap', () => {
    for (const count of [1, 3, 5, 9, 14]) {
      for (const [index, pos] of wheelItemPositions(count, 1).entries()) {
        expect(wheelIndexFromAngle(pos.angle, count)).toBe(index);
        expect(wheelIndexFromAngle(Math.atan2(pos.y, pos.x), count)).toBe(index);
      }
    }
    // Just clockwise of top is still sector 0; past the halfway
    // boundary (45 degrees for 4 items) it becomes sector 1.
    expect(wheelIndexFromAngle(Math.PI / 2 - 0.7, 4)).toBe(0);
    expect(wheelIndexFromAngle(Math.PI / 2 - 0.9, 4)).toBe(1);
    // Angles outside [-PI, PI] wrap.
    expect(wheelIndexFromAngle(Math.PI / 2 + Math.PI * 2, 4)).toBe(0);
    expect(wheelIndexFromAngle(0, 0)).toBe(-1);
    expect(wheelIndexFromAngle(Number.NaN, 4)).toBe(-1);
  });
});

const BASE_INPUT: AmbienceInput = {
  emission: 0.2,
  dungeonLevel: 1,
  intrudersInside: 0,
  bossAlive: false,
  eventActive: null,
  roomTheme: null,
};

describe('ambienceParams', () => {
  it('hum rises monotonically with emission and dungeon level', () => {
    const quiet = ambienceParams({ ...BASE_INPUT, emission: 0 });
    const mid = ambienceParams({ ...BASE_INPUT, emission: 0.5 });
    const radiant = ambienceParams({ ...BASE_INPUT, emission: 1 });
    expect(mid.humFreq).toBeGreaterThan(quiet.humFreq);
    expect(radiant.humFreq).toBeGreaterThan(mid.humFreq);
    expect(mid.humGain).toBeGreaterThan(quiet.humGain);
    expect(radiant.humGain).toBeGreaterThan(mid.humGain);
    expect(radiant.pulseRate).toBeGreaterThan(quiet.pulseRate);
    const deep = ambienceParams({ ...BASE_INPUT, dungeonLevel: 10 });
    expect(deep.humFreq).toBeGreaterThan(ambienceParams(BASE_INPUT).humFreq);
  });

  it('tension rises monotonically with intruders; boss and events add more', () => {
    const none = ambienceParams(BASE_INPUT);
    const few = ambienceParams({ ...BASE_INPUT, intrudersInside: 3 });
    const many = ambienceParams({ ...BASE_INPUT, intrudersInside: 10 });
    expect(few.tension).toBeGreaterThan(none.tension);
    expect(many.tension).toBeGreaterThan(few.tension);
    expect(many.pulseRate).toBeGreaterThan(none.pulseRate);
    expect(ambienceParams({ ...BASE_INPUT, bossAlive: true }).tension).toBeGreaterThan(
      none.tension,
    );
    const inspector = ambienceParams({ ...BASE_INPUT, eventActive: 'inspector' });
    const mild = ambienceParams({ ...BASE_INPUT, eventActive: 'event' });
    expect(inspector.tension).toBeGreaterThan(mild.tension);
    expect(mild.tension).toBeGreaterThan(none.tension);
    expect(many.tension).toBeLessThanOrEqual(1);
  });

  it('drips and wind follow the room theme', () => {
    const fungal = ambienceParams({ ...BASE_INPUT, roomTheme: 'fungal_cavern' });
    const library = ambienceParams({ ...BASE_INPUT, roomTheme: 'library' });
    const entrance = ambienceParams({ ...BASE_INPUT, roomTheme: 'entrance' });
    const mossy = ambienceParams({ ...BASE_INPUT, roomTheme: 'mossy_ruins' });
    expect(fungal.dripRate).toBeGreaterThan(library.dripRate);
    expect(mossy.dripRate).toBeGreaterThan(library.dripRate);
    expect(entrance.windGain).toBeGreaterThan(library.windGain);
    expect(entrance.windGain).toBeGreaterThan(fungal.windGain);
  });

  it('clamps and survives nonsense input', () => {
    const wild = ambienceParams({
      emission: 99,
      dungeonLevel: Number.NaN,
      intrudersInside: -5,
      bossAlive: false,
      eventActive: null,
      roomTheme: '???',
    });
    for (const value of Object.values(wild)) expect(Number.isFinite(value)).toBe(true);
    expect(wild.tension).toBeGreaterThanOrEqual(0);
    expect(wild.tension).toBeLessThanOrEqual(1);
    expect(wild.humGain).toBeLessThanOrEqual(0.25);
  });
});

describe('motifNotes', () => {
  it('is deterministic per key and differs across keys', () => {
    expect(motifNotes('fungal_room')).toEqual(motifNotes('fungal_room'));
    expect(motifNotes('fungal_room')).not.toEqual(motifNotes('verticality'));
    expect(motifNotes('')).toEqual(motifNotes(''));
  });

  it('boss / inspector / event families differ from affinity motifs', () => {
    const affinity = motifNotes('fungal');
    expect(motifNotes('boss:fungal')).not.toEqual(affinity);
    expect(motifNotes('inspector')).not.toEqual(affinity);
    expect(motifNotes('event:guild')).not.toEqual(affinity);
    expect(motifNotes('boss:fungal')).toHaveLength(6);
    expect(motifNotes('save')).toHaveLength(3);
    // Boss motif sits lower than the affinity motif family root.
    expect(Math.min(...motifNotes('boss:fungal'))).toBeLessThan(Math.min(...affinity) + 60);
  });

  it('notes stay in a sane audible band', () => {
    for (const key of ['boss:x', 'inspector', 'event:y', 'levelup', 'save', 'horn', 'rocks']) {
      for (const freq of motifNotes(key)) {
        expect(freq).toBeGreaterThan(60);
        expect(freq).toBeLessThan(1600);
      }
    }
  });
});

describe('DungeonAmbience without WebAudio', () => {
  it('every method is a silent no-op in Node', () => {
    const ambience = new DungeonAmbience();
    expect(ambience.running).toBe(false);
    expect(() => {
      ambience.start();
      ambience.update(ambienceParams(BASE_INPUT), 0.016);
      ambience.stinger('boss');
      ambience.stinger('horn');
      ambience.setMuted(true);
      ambience.setVolume(0.5);
      ambience.setVolume(99);
      ambience.stop();
      ambience.stop();
      ambience.start();
    }).not.toThrow();
    expect(ambience.running).toBe(false);
  });
});
