/**
 * Keyboard-first controls: the single source of truth.
 *
 * KEYMAP drives the actual key handling in inWorldControls.ts, the text
 * carved on the one rune tablet beside the Core, the flat-page hint line,
 * and tests/controls.test.ts. Change a binding here and every surface
 * follows. This module is pure (no DOM, no Three) so it can be unit
 * tested directly.
 *
 * Modes/voice/possession: U opens the small mode menu (Dungeon /
 * Adventurer / Raid / Host / Join), hold T is push-to-talk voice
 * (V stays jump), I accepts a boss-possession offer, X declines it
 * (or releases a running possession). Adventurer/boss body controls
 * are mode-dependent and documented in the README + mode menu.
 *
 * Whole-dungeon overview is M (VR: B/Y or thumbstick click), R re-rolls
 * the dig shape preview, [ ] / PgUp PgDn shift the focus floor (ghost
 * cells and digging follow it; the desktop rig sinks/rises with it),
 * B designates the pointed room as the boss room, and N builds the
 * stair down from it.
 *
 * There are no clickable tool widgets in the dungeon any more: tools are
 * chosen on the keyboard, and pointing (mouse ray or VR controller ray /
 * poke) manipulates whatever it lands on — ghost cells dig, creatures,
 * traps, gates, rooms, discoveries, the Core, the entrance, items,
 * decorations, tutorial stations, and the tablet itself all answer a
 * click (see manipulation.ts for the matrix). Tab/G pulls up the
 * read-only stat screen (also: click the tablet; in VR, click the
 * tablet/panel or press A/X). VR needs no keyboard: thumbstick flicks
 * cycle tools and the grip-summoned wrist wheel covers tools, verbs,
 * elements, phrases, guild, and comfort (vrControls.ts).
 */

export type ToolId =
  'dig' | 'trap' | 'spawn' | 'reshape' | 'combine' | 'speak' | 'voice' | 'pause' | 'promote';

export type VerbId =
  'mycelial_sight' | 'gatekeeper' | 'vertical_awareness' | 'kinetic_shockwave' | 'rock_kinship';

export type KeyBindingKind = 'tool' | 'verb' | 'action' | 'move';

export interface KeyBinding {
  /** Stable id, e.g. 'tool:dig', 'verb:gatekeeper', 'cycle-next'. */
  id: string;
  /** KeyboardEvent.code values (plus 'Wheel' / 'PointerPrimary' pseudo-codes). */
  codes: readonly string[];
  /** True only for the documented Shift layer (Shift+1..5 verbs). */
  shift?: boolean;
  /** How the key is written on the tablet, e.g. '1', 'Shift+1', 'Q'. */
  display: string;
  /** Short name, e.g. 'Dig', 'Gatekeeper'. */
  label: string;
  /** One-line explanation carved next to the label. */
  detail: string;
  kind: KeyBindingKind;
  tool?: ToolId;
  verb?: VerbId;
}

const tool = (digit: number, id: ToolId, label: string, detail: string): KeyBinding => ({
  id: `tool:${id}`,
  codes: [`Digit${digit}`, `Numpad${digit}`],
  display: String(digit),
  label,
  detail,
  kind: 'tool',
  tool: id,
});

const verb = (digit: number, id: VerbId, label: string, detail: string): KeyBinding => ({
  id: `verb:${id}`,
  codes: [`Digit${digit}`, `Numpad${digit}`],
  shift: true,
  display: `Shift+${digit}`,
  label,
  detail,
  kind: 'verb',
  verb: id,
});

/**
 * Every binding in the game. Tools on 1-9 (8 toggles pause without
 * dropping the current tool), resonant verbs on the Shift+1..5 layer,
 * Q/E cycle the current selection, F fires/toggles, Enter confirms.
 * C (hold to crouch) and V (jump) feed Total Behavioral Resonance and
 * must never move.
 */
export const KEYMAP: readonly KeyBinding[] = [
  tool(1, 'dig', 'Dig', 'click a ghost cell to excavate'),
  tool(2, 'trap', 'Trap', 'click a room · Q/E place/remove'),
  tool(3, 'spawn', 'Spawn', 'click a room to spawn there'),
  tool(4, 'reshape', 'Reshape', 'click an editable room'),
  tool(5, 'combine', 'Combine', 'Q/E + Enter pick · F fire'),
  tool(6, 'speak', 'Speak', 'Q/E phrase · Enter/F whisper it'),
  tool(7, 'voice', 'Voice', 'F start/stop listening'),
  tool(8, 'pause', 'Pause', 'pause / resume time'),
  tool(9, 'promote', 'Promote', 'click a room · F best overall'),
  verb(1, 'mycelial_sight', 'Mycelial Sight', 'see intruder footsteps'),
  verb(2, 'gatekeeper', 'Gatekeeper', 'cycle the entrance threshold'),
  verb(3, 'vertical_awareness', 'Vertical Awareness', 'pointed room, else Core room'),
  verb(4, 'kinetic_shockwave', 'Kinetic Shockwave', 'pointed room, else Core room'),
  verb(5, 'rock_kinship', 'Rock Kinship', 'the loose rocks answer'),
  {
    id: 'cycle-prev',
    codes: ['KeyQ'],
    display: 'Q',
    label: 'Previous selection',
    detail: 'room/species/element/phrase',
    kind: 'action',
  },
  {
    id: 'cycle-next',
    codes: ['KeyE'],
    display: 'E',
    label: 'Next selection',
    detail: 'room/species/element/phrase',
    kind: 'action',
  },
  {
    id: 'fire',
    codes: ['KeyF'],
    display: 'F',
    label: 'Fire / toggle',
    detail: 'combine · speak · voice · promote',
    kind: 'action',
  },
  {
    id: 'confirm',
    codes: ['Enter', 'NumpadEnter'],
    display: 'Enter',
    label: 'Confirm',
    detail: 'add element · full combo fires',
    kind: 'action',
  },
  {
    id: 'pause',
    codes: ['Space'],
    display: 'Space',
    label: 'Pause',
    detail: 'pause / resume time',
    kind: 'action',
  },
  {
    id: 'remove-element',
    codes: ['Backspace'],
    display: 'Backspace',
    label: 'Unpick element',
    detail: 'remove last combo element',
    kind: 'action',
  },
  {
    id: 'cancel',
    codes: ['Escape'],
    display: 'Esc',
    label: 'Cancel',
    detail: 'clear combo · stop voice',
    kind: 'action',
  },
  {
    id: 'point-click',
    codes: ['PointerPrimary'],
    display: 'Click',
    label: 'Point + click',
    detail: 'manipulate anything you point at',
    kind: 'action',
  },
  {
    id: 'stat-screen',
    codes: ['Tab', 'KeyG'],
    display: 'Tab / G',
    label: 'Stat screen',
    detail: 'pull up / put away (read-only · Q/E pages)',
    kind: 'action',
  },
  {
    id: 'zoom-out',
    codes: ['KeyM'],
    display: 'M',
    label: 'Whole-dungeon view',
    detail: 'cutaway · red attackers, teal defenders',
    kind: 'action',
  },
  {
    id: 'reroll-shape',
    codes: ['KeyR'],
    display: 'R',
    label: 'Re-roll shape',
    detail: 'new footprint for the dig ghost',
    kind: 'action',
  },
  {
    id: 'floor-up',
    codes: ['BracketLeft', 'PageUp'],
    display: '[ / PgUp',
    label: 'Focus floor up',
    detail: 'view + dig one floor higher',
    kind: 'action',
  },
  {
    id: 'floor-down',
    codes: ['BracketRight', 'PageDown'],
    display: '] / PgDn',
    label: 'Focus floor down',
    detail: 'view + dig one floor deeper',
    kind: 'action',
  },
  {
    id: 'designate-boss',
    codes: ['KeyB'],
    display: 'B',
    label: 'Boss room',
    detail: 'designate the pointed room',
    kind: 'action',
  },
  {
    id: 'build-stair',
    codes: ['KeyN'],
    display: 'N',
    label: 'Stair down',
    detail: 'build stairs in the pointed boss room',
    kind: 'action',
  },
  {
    id: 'save-game',
    codes: ['KeyP'],
    display: 'P',
    label: 'Save',
    detail: 'the dungeon remembers (autosaves too)',
    kind: 'action',
  },
  {
    id: 'comfort',
    codes: ['KeyO'],
    display: 'O',
    label: 'Comfort',
    detail:
      'cycle snap turn · vignette · height · labels · handedness · flashing · volume · locomotion · seated',
    kind: 'action',
  },
  {
    id: 'guild-accept',
    codes: ['KeyH'],
    display: 'H',
    label: 'Accept contract',
    detail: 'take the first guild contract offered',
    kind: 'action',
  },
  {
    id: 'guild-bribe',
    codes: ['KeyJ'],
    display: 'J',
    label: 'Bribe guild',
    detail: 'offer 50 DP to make a problem vanish',
    kind: 'action',
  },
  {
    id: 'guild-impress',
    codes: ['KeyK'],
    display: 'K',
    label: 'Impress guild',
    detail: 'invite inspection of your standards',
    kind: 'action',
  },
  {
    id: 'merchant-buy',
    codes: ['KeyL'],
    display: 'L',
    label: 'Buy merchant',
    detail: 'buy the first merchant offer',
    kind: 'action',
  },
  {
    id: 'continue-ending',
    codes: ['KeyY'],
    display: 'Y',
    label: 'Dig on',
    detail: 'continue past the epilogue',
    kind: 'action',
  },
  {
    id: 'mode-menu',
    codes: ['KeyU'],
    display: 'U',
    label: 'Modes',
    detail: 'dungeon · adventurer · raid · host · join',
    kind: 'action',
  },
  {
    id: 'voice-ptt',
    codes: ['KeyT'],
    display: 'T (hold)',
    label: 'Push to talk',
    detail: 'hold, speak, release to whisper',
    kind: 'action',
  },
  {
    id: 'possess-accept',
    codes: ['KeyI'],
    display: 'I',
    label: 'Possess boss',
    detail: 'accept the possession offer',
    kind: 'action',
  },
  {
    id: 'possess-decline',
    codes: ['KeyX'],
    display: 'X',
    label: 'Decline / release',
    detail: 'wave off or release the boss',
    kind: 'action',
  },
  {
    id: 'mercy-spare',
    codes: ['KeyZ'],
    display: 'Z',
    label: 'Spare the fleeing',
    detail: 'defenses break off · traps silent · gate opens',
    kind: 'action',
  },
  {
    id: 'mercy-stance',
    codes: ['KeyZ'],
    shift: true,
    display: 'Shift+Z',
    label: 'Mercy stance',
    detail: 'toggle auto-spare fleeing parties',
    kind: 'action',
  },
  {
    id: 'prestige-prev',
    codes: ['Comma'],
    display: ',',
    label: 'Prestige previous',
    detail: 'choose a prestige track to buy',
    kind: 'action',
  },
  {
    id: 'prestige-next',
    codes: ['Period'],
    display: '.',
    label: 'Prestige next',
    detail: 'choose a prestige track to buy',
    kind: 'action',
  },
  {
    id: 'prestige-buy',
    codes: ['Semicolon'],
    display: ';',
    label: 'Buy prestige',
    detail: 'spend banked mana on the chosen track',
    kind: 'action',
  },
  {
    id: 'emission-bias',
    codes: ['Semicolon'],
    shift: true,
    display: 'Shift+;',
    label: 'Emission lens',
    detail: 'cycle dampen · neutral · amplify',
    kind: 'action',
  },
  {
    id: 'pan',
    codes: ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowLeft', 'ArrowDown', 'ArrowRight'],
    display: 'WASD / Arrows',
    label: 'Pan view',
    detail: 'desktop viewpoint',
    kind: 'move',
  },
  {
    id: 'pan-fast',
    codes: ['ShiftLeft', 'ShiftRight'],
    display: 'Shift+WASD',
    label: 'Pan faster',
    detail: 'hold Shift while panning',
    kind: 'move',
  },
  {
    id: 'zoom',
    codes: ['Wheel'],
    display: 'Wheel',
    label: 'Zoom view',
    detail: 'desktop viewpoint',
    kind: 'move',
  },
  {
    id: 'crouch',
    codes: ['KeyC'],
    display: 'C (hold)',
    label: 'Crouch',
    detail: 'the dungeon notices stillness',
    kind: 'move',
  },
  {
    id: 'jump',
    codes: ['KeyV'],
    display: 'V',
    label: 'Jump',
    detail: 'the dungeon notices bouncing',
    kind: 'move',
  },
];

export const TOOL_BINDINGS: readonly KeyBinding[] = KEYMAP.filter((b) => b.kind === 'tool');
export const VERB_BINDINGS: readonly KeyBinding[] = KEYMAP.filter((b) => b.kind === 'verb');
export const TOOL_ORDER: readonly ToolId[] = TOOL_BINDINGS.map((b) => b.tool as ToolId);
export const VERB_ORDER: readonly VerbId[] = VERB_BINDINGS.map((b) => b.verb as VerbId);

export function bindingById(id: string): KeyBinding | undefined {
  return KEYMAP.find((b) => b.id === id);
}

export function toolBinding(toolId: ToolId): KeyBinding {
  const found = TOOL_BINDINGS.find((b) => b.tool === toolId);
  if (!found) throw new Error(`no key binding for tool ${toolId}`);
  return found;
}

/**
 * Resolve a physical key press to a binding. The Shift layer is exact:
 * Shift+1..5 are verbs, and Shift+6..9 deliberately resolve to nothing
 * (never fall through to the tool keys). Shift with any other key still
 * resolves to that key's plain binding (Shift+Q cycles, Shift+C crouches).
 */
export function bindingForKey(code: string, shiftKey: boolean): KeyBinding | undefined {
  if (shiftKey) {
    const layered = KEYMAP.find((b) => b.shift && b.codes.includes(code));
    if (layered) return layered;
    if (/^(Digit|Numpad)[0-9]$/.test(code)) return undefined;
  }
  return KEYMAP.find((b) => !b.shift && b.codes.includes(code));
}

/** One-line hint for the flat-page bar, composed from KEYMAP displays. */
export const KEY_HINT: string = [
  'Keys 1–9 tools',
  `${bindingById('cycle-prev')?.display}/${bindingById('cycle-next')?.display} cycle`,
  `${bindingById('fire')?.display} fire`,
  `${bindingById('confirm')?.display} confirm`,
  `${bindingById('pause')?.display} pause`,
  'Shift+1–5 verbs',
  'WASD pan',
  'wheel zoom',
  'hold C crouch',
  'V jump',
  `${bindingById('stat-screen')?.display} stat screen`,
  `${bindingById('zoom-out')?.display} whole-dungeon view`,
  `${bindingById('reroll-shape')?.display} re-roll shape`,
  '[ ] focus floor',
  `${bindingById('designate-boss')?.display} boss room`,
  `${bindingById('build-stair')?.display} stair down`,
  'P save · O comfort · H/J/K/L guild+merchant · Y dig on past epilogue',
  'U modes · hold T push-to-talk · I possess boss · X decline/release',
  'Z spare the fleeing · Shift+Z mercy stance · ,/. prestige · ; buy prestige · Shift+; emission lens',
  'click anything to manipulate it',
  'the carved tablet by the Core lists them all',
].join(' · ');

/* ------------------------------------------------------------------ */
/* Rune tablet illustration lines (derived from KEYMAP)                */
/* ------------------------------------------------------------------ */

export interface IllustrationLine {
  /** Binding this line describes; absent for headings. */
  bindingId?: string;
  heading?: boolean;
  /** True for the currently selected tool's row. */
  active?: boolean;
  /** Key display, e.g. 'Shift+1'. Empty for headings. */
  key: string;
  /** Label + detail, or the heading text. */
  text: string;
}

export interface Illustration {
  title: string;
  subtitle: string;
  left: IllustrationLine[];
  right: IllustrationLine[];
  footer: string;
}

function lineFor(binding: KeyBinding, activeTool?: ToolId): IllustrationLine {
  return {
    bindingId: binding.id,
    active: binding.kind === 'tool' && binding.tool === activeTool,
    key: binding.display,
    text: `${binding.label} — ${binding.detail}`,
  };
}

/**
 * The full text of the one rune tablet: tools + verbs on the left,
 * actions + movement on the right. Every KEYMAP binding appears exactly
 * once, so the carving can never drift from the real controls.
 */
export function illustrationLines(activeTool?: ToolId): Illustration {
  return {
    title: 'THE CORE REMEMBERS',
    subtitle: 'Keyboard runes · VR: flick stick = tool, hold grip = wheel · Tab/G ledger',
    left: [
      { heading: true, key: '', text: 'TOOLS' },
      ...TOOL_BINDINGS.map((b) => lineFor(b, activeTool)),
      { heading: true, key: '', text: 'RESONANT VERBS' },
      ...VERB_BINDINGS.map((b) => lineFor(b, activeTool)),
    ],
    right: [
      { heading: true, key: '', text: 'ACTIONS' },
      ...KEYMAP.filter((b) => b.kind === 'action').map((b) => lineFor(b, activeTool)),
      { heading: true, key: '', text: 'MOVEMENT' },
      ...KEYMAP.filter((b) => b.kind === 'move').map((b) => lineFor(b, activeTool)),
    ],
    footer:
      'M whole dungeon · [ ] floors · R shape · B boss · N stair · P save · O comfort · brighter Core, sooner they come',
  };
}

/* ------------------------------------------------------------------ */
/* Pure selection helpers (combine discovery gating, cycling)          */
/* ------------------------------------------------------------------ */

/** Wrap-around index cycling; returns 0 for an empty list. */
export function cycleIndex(current: number, dir: 1 | -1, length: number): number {
  if (length <= 0) return 0;
  return (((current + dir) % length) + length) % length;
}

/**
 * The discovered element ids that actually exist, in discovery order,
 * de-duplicated. Undiscovered elements are never selectable or shown.
 */
export function discoveredOnly(
  knownIds: readonly string[],
  discovered: readonly string[] | undefined,
): string[] {
  if (!discovered) return [];
  const known = new Set(knownIds);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const id of discovered) {
    if (known.has(id) && !seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}

/** The element currently highlighted by the Q/E cursor, if any. */
export function highlightedDiscovered(
  discovered: readonly string[],
  cursor: number,
): string | null {
  if (discovered.length === 0) return null;
  const index = ((cursor % discovered.length) + discovered.length) % discovered.length;
  return discovered[index];
}

/** Move the combine cursor within discovered elements only. */
export function cycleDiscoveredCursor(
  discovered: readonly string[],
  cursor: number,
  dir: 1 | -1,
): number {
  return cycleIndex(cursor, dir, discovered.length);
}

export type PendingOutcome = 'added' | 'removed' | 'full' | 'undiscovered' | 'none';

/**
 * Enter-key combine picking: add the highlighted discovered element to
 * the pending combo (max 3), or unpick it if already pending. When the
 * combo is already full the outcome is 'full' and the caller fires it
 * (Enter-on-full). Undiscovered elements can never enter the combo.
 */
export function togglePendingElement(
  pending: readonly string[],
  elementId: string | null,
  discovered: readonly string[],
  max = 3,
): { pending: string[]; outcome: PendingOutcome } {
  if (!elementId) return { pending: [...pending], outcome: 'none' };
  if (!discovered.includes(elementId)) {
    return { pending: [...pending], outcome: 'undiscovered' };
  }
  if (pending.length >= max) return { pending: [...pending], outcome: 'full' };
  if (pending.includes(elementId)) {
    return { pending: pending.filter((id) => id !== elementId), outcome: 'removed' };
  }
  return { pending: [...pending, elementId], outcome: 'added' };
}

/** Drop any pending elements that are not (or no longer) discovered. */
export function prunePending(pending: readonly string[], discovered: readonly string[]): string[] {
  const allowed = new Set(discovered);
  return pending.filter((id) => allowed.has(id)).slice(0, 3);
}

/* ------------------------------------------------------------------ */
/* Mana emission diegetics                                             */
/* ------------------------------------------------------------------ */

/**
 * Normalise the engine's manaEmission signature to a 0..1 glow factor.
 * The engine value is a diegetic signature, not a percentage, so this
 * accepts either scale: values <= 1.5 are already a factor; larger
 * values saturate softly (spending mana visibly dims the Core, hoarding
 * and growing brighten it with diminishing returns). Falls back to a
 * mana-derived factor if the field is absent.
 */
export function emissionFactor(raw: unknown, fallbackMana = 0): number {
  const value = typeof raw === 'number' && Number.isFinite(raw) ? raw : null;
  if (value === null) {
    const mana = Math.max(0, fallbackMana);
    return mana / (mana + 50);
  }
  if (value <= 0) return 0;
  if (value <= 1.5) return Math.min(1, value);
  return 1 - Math.exp(-value / 40);
}

/** Diegetic word for a glow factor — never a number on screen. */
export function emissionWord(factor: number): string {
  if (factor < 0.18) return 'barely glowing';
  if (factor < 0.42) return 'glowing faintly';
  if (factor < 0.68) return 'glowing steadily';
  if (factor < 0.88) return 'glowing brightly';
  return 'radiant';
}
