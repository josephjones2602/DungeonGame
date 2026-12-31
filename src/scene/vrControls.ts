/**
 * Full VR controls (no keyboard): a pure input state machine.
 *
 * The scene feeds this module one snapshot per controller per frame
 * (standard XR gamepad layout, pads = [left, right]) and executes the
 * VrActions it returns. No DOM, no Three, no IWSDK here, so every rule
 * below is unit-testable in Node (tests/vr-ambience.test.ts).
 *
 * Button / axis indices (WebXR "xr-standard" gamepad mapping):
 *   buttons[0] trigger        buttons[1] grip (squeeze)
 *   buttons[3] thumbstick click
 *   buttons[4] A (right) / X (left)    buttons[5] B (right) / Y (left)
 *   axes[2] thumbstick X      axes[3] thumbstick Y (negative = pushed up)
 *
 * Hands: the DOMINANT hand (right unless ctx.leftHanded) points, pulls
 * the trigger, and flicks its thumbstick; its grip is left alone so
 * squeeze-grabbing items keeps working. The NON-DOMINANT grip is the
 * modifier / wheel hand. If only one controller is tracked, that one
 * takes both roles. The non-dominant thumbstick is unused here
 * (reserved for locomotion turning).
 *
 * Mapping (everything the keyboard could do, without a keyboard):
 *   Dominant thumbstick flick left/right ......... cycle_tool -1 / +1
 *     (edge-triggered at |x| > 0.7, must re-centre below 0.4 to
 *     re-arm, 250 ms cooldown; while the wheel is open the scene may
 *     read this as "move the wheel highlight" instead)
 *   Non-dominant thumbstick flick up/down, stat open
 *     ........................................... stat_page -1 / +1
 *   Non-dominant thumbstick push forward + hold . arc teleport aim
 *     (scene-owned, arcTeleport.ts; release blinks. While aiming this
 *     machine emits nothing, so tool/stat/wheel inputs cannot
 *     double-fire mid-aim.)
 *   Dominant thumbstick flick up/down ........... cycle_selection
 *     (wheel closed, ledger closed, no grip: room/species/phrase/
 *     element/trap-mode selection, the Q/E equivalent)
 *   Hold non-dominant grip >= 250 ms ............. open_wheel
 *   Release that grip ............................ close_wheel
 *     (point with the dominant hand while it is open; the scene turns
 *     the pointed sector into wheel_select / speak_phrase via
 *     wheelIndexFromAngle + actionForWheelItem below, or applies the
 *     highlighted sector on confirm. close_wheel is idempotent: if
 *     the scene already closed the wheel, ignore it.)
 *   Tap non-dominant grip (< 250 ms, no combo) ... cancel
 *     (Esc equivalent: clear combo / stop voice. The scene should
 *     ignore it while that hand is holding a grabbed item.)
 *   Dominant trigger press, wheel open ........... (scene clickable)
 *     The pointed wheel item's own RayInteractable Pressed edge
 *     selects it. This machine deliberately emits no confirm: doing
 *     both double-fired (select DIG, then immediately dig).
 *   Grip held + B/Y press ........................ boss_designate (B)
 *   Grip held + A/X press ........................ stair_down (N)
 *   Grip held + thumbstick click ................. reroll_shape (R)
 *   Grip held + thumbstick flick up/down ......... focus_floor +1 / -1
 *     ([ / ] equivalent; up = one floor higher, down = one deeper.
 *     Takes precedence over stat_page while the grip is held.)
 *   Double-click thumbstick (same pad, <= 350 ms)  toggle_pause
 *   Speak phrase / wheel choice .................. phrase + tool /
 *     verb / element wheels below; selecting a phrase item yields
 *     speak_phrase, any other item yields wheel_select.
 *
 * Conflicts avoided with the existing VR bindings in
 * inWorldControls.pollVrButtons (A/X = stat screen, B/Y or thumbstick
 * click = whole-dungeon overview): those stay scene-owned and this
 * machine emits NOTHING for a plain A/X, B/Y, or single thumbstick
 * click, so there is no double-handling. The grip combos reuse those
 * buttons only while the modifier grip is down, so the scene MUST
 * gate its legacy A/X, B/Y, and thumbstick-click handling on "modifier
 * grip not held" (gripHeldSince === null and grip currently up),
 * otherwise grip+B would also toggle the overview. Press the grip
 * first: a face button pressed before the grip is a plain press, not
 * a combo. Double-click pause composes with the legacy overview
 * toggle: the two clicks flip the overview twice (net: unchanged)
 * while this machine toggles pause once. A combo used during a grip
 * hold suppresses the wheel for the rest of that hold, so
 * grip+B-then-keep-holding never pops the wheel open afterwards; a
 * combo pressed while the wheel is already open still fires and the
 * wheel stays open until the grip is released.
 *
 * Stick flicks are edge + cooldown, but locomotion may still read the
 * same thumbstick: a flick can nudge movement. The scene may gate
 * locomotion while the wheel/stat screen is open if that feels bad on
 * hardware; this module cannot (and does not) touch locomotion.
 */

/** One controller, one frame. buttons/axes follow xr-standard indices. */
export interface VrPadSnapshot {
  buttons: boolean[];
  axes: number[];
}

export type VrAction =
  | { type: 'cycle_tool'; dir: 1 | -1 }
  | { type: 'cycle_selection'; dir: 1 | -1 }
  | { type: 'open_wheel' }
  | { type: 'close_wheel' }
  | { type: 'wheel_select'; index: number }
  | { type: 'stat_page'; dir: 1 | -1 }
  | { type: 'toggle_pause' }
  | { type: 'boss_designate' }
  | { type: 'stair_down' }
  | { type: 'reroll_shape' }
  | { type: 'focus_floor'; dir: 1 | -1 }
  | { type: 'speak_phrase'; index: number }
  | { type: 'cancel' };

/**
 * Machine state. Create with initialVrInputState() and thread the
 * returned state into the next frame; vrInputStep never mutates its
 * input. Fields past gripHeldSince are bookkeeping (double-click
 * timing, stick re-arm, combo suppression) — treat them as opaque.
 */
export interface VrInputState {
  prevButtons: boolean[][];
  wheelOpen: boolean;
  stickCooldownUntil: number;
  gripHeldSince: number | null;
  prevAxes: number[][];
  stickArmed: boolean[];
  lastThumbClickAt: number | null;
  lastThumbClickPad: number | null;
  comboUsedDuringGrip: boolean;
}

export function initialVrInputState(): VrInputState {
  return {
    prevButtons: [[], []],
    wheelOpen: false,
    stickCooldownUntil: 0,
    gripHeldSince: null,
    prevAxes: [[], []],
    stickArmed: [true, true],
    lastThumbClickAt: null,
    lastThumbClickPad: null,
    comboUsedDuringGrip: false,
  };
}

export interface VrContext {
  statScreenOpen: boolean;
  /** Arc teleport aim is up: emit nothing (modal locomotion). */
  teleportAiming?: boolean;
  /** Scene truth for a wheel the scene opened itself. */
  wheelOpen: boolean;
  leftHanded: boolean;
  /** Monotonic milliseconds (performance.now()-style). */
  now: number;
}

export const VR_BUTTON = {
  trigger: 0,
  grip: 1,
  thumbstick: 3,
  /** A on the right pad, X on the left. */
  facePrimary: 4,
  /** B on the right pad, Y on the left. */
  faceSecondary: 5,
} as const;

export const VR_AXIS = { thumbstickX: 2, thumbstickY: 3 } as const;

export const GRIP_HOLD_MS = 250;
export const STICK_FLICK_THRESHOLD = 0.7;
export const STICK_REARM_THRESHOLD = 0.4;
export const STICK_COOLDOWN_MS = 250;
export const DOUBLE_CLICK_MS = 350;

function buttonDown(pad: VrPadSnapshot | null, index: number): boolean {
  return pad?.buttons[index] === true;
}

function axisValue(pad: VrPadSnapshot | null, index: number): number {
  const value = pad?.axes[index];
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

/**
 * Advance the machine one frame. pads is [left, right]; a null pad is
 * an untracked controller. Actions are emitted in a fixed order:
 * grip combos, pause, stick flick, then wheel open/close / cancel.
 * There is deliberately no trigger-confirm action (see header).
 */
export function vrInputStep(
  state: VrInputState,
  pads: [VrPadSnapshot | null, VrPadSnapshot | null],
  ctx: VrContext,
): { state: VrInputState; actions: VrAction[] } {
  const now = Number.isFinite(ctx.now) ? ctx.now : 0;
  const primary = ctx.leftHanded ? 0 : 1;
  const modifier = pads[1 - primary] ? 1 - primary : primary;
  const actions: VrAction[] = [];

  const prevButtons = [0, 1].map((i) => [...(state.prevButtons[i] ?? [])]);
  const curButtons = pads.map((pad) => (pad ? [...pad.buttons] : []));
  const edge = (padIndex: number, button: number): boolean =>
    curButtons[padIndex][button] === true && prevButtons[padIndex][button] !== true;
  const anyEdge = (button: number): boolean => edge(0, button) || edge(1, button);

  const gripDown = buttonDown(pads[modifier], VR_BUTTON.grip);
  let gripHeldSince = state.gripHeldSince;
  let comboUsed = state.comboUsedDuringGrip;
  if (gripDown && gripHeldSince === null) {
    gripHeldSince = now;
    comboUsed = false;
  }

  if (ctx.teleportAiming) {
    return {
      state: {
        prevButtons: curButtons,
        wheelOpen: false,
        stickCooldownUntil: state.stickCooldownUntil,
        gripHeldSince,
        prevAxes: pads.map((pad) => (pad ? [...pad.axes] : [])),
        stickArmed: [false, false],
        lastThumbClickAt: state.lastThumbClickAt,
        lastThumbClickPad: state.lastThumbClickPad,
        comboUsedDuringGrip: comboUsed,
      },
      actions: [],
    };
  }

  // Grip combos: face buttons / thumbstick click on either pad while
  // the modifier grip is down. Plain presses emit nothing (legacy
  // stat-screen / overview handling stays with the scene).
  if (gripDown) {
    if (anyEdge(VR_BUTTON.faceSecondary)) {
      actions.push({ type: 'boss_designate' });
      comboUsed = true;
    }
    if (anyEdge(VR_BUTTON.facePrimary)) {
      actions.push({ type: 'stair_down' });
      comboUsed = true;
    }
    if (anyEdge(VR_BUTTON.thumbstick)) {
      actions.push({ type: 'reroll_shape' });
      comboUsed = true;
    }
  }

  // Pause: double-click the thumbstick on one pad. Grip-held clicks
  // are reroll_shape and never count toward the double-click.
  let lastThumbClickAt = state.lastThumbClickAt;
  let lastThumbClickPad = state.lastThumbClickPad;
  if (!gripDown && anyEdge(VR_BUTTON.thumbstick)) {
    const padIndex = edge(primary, VR_BUTTON.thumbstick) ? primary : 1 - primary;
    if (
      lastThumbClickAt !== null &&
      lastThumbClickPad === padIndex &&
      now - lastThumbClickAt <= DOUBLE_CLICK_MS
    ) {
      actions.push({ type: 'toggle_pause' });
      lastThumbClickAt = null;
      lastThumbClickPad = null;
    } else {
      lastThumbClickAt = now;
      lastThumbClickPad = padIndex;
    }
  }

  // Dominant thumbstick flick (fallback: the tracked pad). Edge-only:
  // crossing the threshold consumes the flick even if it maps to no
  // action or lands inside the cooldown, and the stick must re-centre
  // below the re-arm threshold before it can flick again.
  const stickPad = pads[primary] ? primary : 1 - primary;
  const stickArmed = [state.stickArmed[0] !== false, state.stickArmed[1] !== false];
  const stickX = axisValue(pads[stickPad], VR_AXIS.thumbstickX);
  const stickY = axisValue(pads[stickPad], VR_AXIS.thumbstickY);
  let stickCooldownUntil = state.stickCooldownUntil;
  if (Math.max(Math.abs(stickX), Math.abs(stickY)) < STICK_REARM_THRESHOLD) {
    stickArmed[stickPad] = true;
  } else if (
    stickArmed[stickPad] &&
    Math.max(Math.abs(stickX), Math.abs(stickY)) > STICK_FLICK_THRESHOLD
  ) {
    stickArmed[stickPad] = false;
    if (now >= stickCooldownUntil) {
      let action: VrAction | null = null;
      if (Math.abs(stickX) >= Math.abs(stickY)) {
        action = { type: 'cycle_tool', dir: stickX > 0 ? 1 : -1 };
      } else if (gripDown) {
        // Pushed up (negative Y) = focus one floor higher.
        action = { type: 'focus_floor', dir: stickY < 0 ? 1 : -1 };
        comboUsed = true;
      } else if (!ctx.wheelOpen && !ctx.statScreenOpen) {
        // Dominant stick up/down cycles the current tool's selection
        // (Q/E equivalent). Arc aim lives on the OFF-hand stick, so
        // this cannot fight locomotion.
        action = { type: 'cycle_selection', dir: stickY < 0 ? -1 : 1 };
      }
      if (action) {
        actions.push(action);
        stickCooldownUntil = now + STICK_COOLDOWN_MS;
      }
    }
  }

  // Stat paging: non-dominant stick vertical flick while the ledger
  // is open (dominant forward is teleport aim; grip+vertical is
  // focus-floor, handled above).
  if (ctx.statScreenOpen && !gripDown && now >= stickCooldownUntil) {
    const pagePad = pads[1 - primary] ? 1 - primary : primary;
    const pageY = axisValue(pads[pagePad], VR_AXIS.thumbstickY);
    const prevY = state.prevAxes[pagePad]?.[VR_AXIS.thumbstickY] ?? 0;
    if (Math.abs(pageY) > STICK_FLICK_THRESHOLD && Math.abs(prevY) <= STICK_REARM_THRESHOLD) {
      actions.push({ type: 'stat_page', dir: pageY < 0 ? -1 : 1 });
      stickCooldownUntil = now + STICK_COOLDOWN_MS;
    }
  }

  // Wheel open / close / cancel-tap, from the modifier grip's hold.
  let wheelOpen = state.wheelOpen;
  if (gripDown && gripHeldSince !== null) {
    if (!wheelOpen && !ctx.wheelOpen && !comboUsed && now - gripHeldSince >= GRIP_HOLD_MS) {
      actions.push({ type: 'open_wheel' });
      wheelOpen = true;
    }
  } else if (!gripDown && gripHeldSince !== null) {
    const heldMs = now - gripHeldSince;
    if (wheelOpen) {
      actions.push({ type: 'close_wheel' });
      wheelOpen = false;
    } else if (heldMs < GRIP_HOLD_MS && !comboUsed && (pads[0] !== null || pads[1] !== null)) {
      // A short tap is cancel; a vanished controller (both pads null)
      // is a disconnect, not a deliberate tap, so it cancels nothing.
      actions.push({ type: 'cancel' });
    }
    gripHeldSince = null;
    comboUsed = false;
  }

  return {
    state: {
      prevButtons: curButtons,
      wheelOpen,
      stickCooldownUntil,
      gripHeldSince,
      prevAxes: pads.map((pad) => (pad ? [...pad.axes] : [])),
      stickArmed,
      lastThumbClickAt,
      lastThumbClickPad,
      comboUsedDuringGrip: comboUsed,
    },
    actions,
  };
}

/* ------------------------------------------------------------------ */
/* Radial wheel model                                                  */
/* ------------------------------------------------------------------ */

export interface WheelItem {
  /** Namespaced id: 'tool:dig', 'verb:gatekeeper', 'element:spore', 'phrase:2'. */
  id: string;
  label: string;
  kind: 'tool' | 'verb' | 'element' | 'phrase' | 'action';
}

/** Tools then resonant verbs on one wheel (keys 1-9 + Shift+1..5). */
export function toolWheelItems(
  tools: { id: string; label: string }[],
  verbs: { id: string; label: string }[],
): WheelItem[] {
  return [
    ...tools.map((tool): WheelItem => ({ id: `tool:${tool.id}`, label: tool.label, kind: 'tool' })),
    ...verbs.map((verb): WheelItem => ({ id: `verb:${verb.id}`, label: verb.label, kind: 'verb' })),
  ];
}

/** Discovered combine elements only — the caller passes discovered ones. */
export function elementWheelItems(discovered: { id: string; label: string }[]): WheelItem[] {
  return discovered.map(
    (element): WheelItem => ({
      id: `element:${element.id}`,
      label: element.label,
      kind: 'element',
    }),
  );
}

/** Speak phrases; the index in the id is the phrase's list index. */
export function phraseWheelItems(phrases: string[]): WheelItem[] {
  return phrases.map(
    (phrase, index): WheelItem => ({ id: `phrase:${index}`, label: phrase, kind: 'phrase' }),
  );
}

/** The action for choosing a wheel item: phrases speak, the rest select. */
export function actionForWheelItem(item: WheelItem, index: number): VrAction {
  return item.kind === 'phrase' ? { type: 'speak_phrase', index } : { type: 'wheel_select', index };
}

/**
 * Sector geometry, shared by wheelIndexFromAngle and
 * wheelItemPositions so pointing and drawing can never disagree:
 * item 0 sits at the top (angle +PI/2, x right / y up in the wheel's
 * local plane), later items run clockwise as the player sees them
 * (decreasing mathematical angle), each sector centred on its item.
 */
export function wheelItemPositions(
  count: number,
  radius: number,
): { x: number; y: number; angle: number }[] {
  if (!Number.isFinite(count) || count <= 0) return [];
  const r = Number.isFinite(radius) ? radius : 0;
  const step = (Math.PI * 2) / Math.floor(count);
  return Array.from({ length: Math.floor(count) }, (_, i) => {
    const angle = Math.PI / 2 - i * step;
    return { x: Math.cos(angle) * r, y: Math.sin(angle) * r, angle };
  });
}

/**
 * Which sector a pointing angle (radians, atan2(y, x) in the wheel's
 * local plane) falls in. Returns -1 for an empty wheel or a
 * non-finite angle; the scene treats -1 as "pointing at nothing".
 */
export function wheelIndexFromAngle(angleRad: number, count: number): number {
  if (!Number.isFinite(angleRad) || !Number.isFinite(count) || count <= 0) return -1;
  const n = Math.floor(count);
  const step = (Math.PI * 2) / n;
  const fromTopClockwise = Math.PI / 2 - angleRad;
  const index = Math.round(fromTopClockwise / step) % n;
  return (index + n) % n;
}
