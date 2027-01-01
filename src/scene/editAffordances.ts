/**
 * Editing affordances: pure label/visibility logic for making dungeon
 * editing obvious in-headset (and on desktop).
 *
 * Root-cause context (Joseph's Quest playtest): the dig ghost cells
 * sat behind solid room walls at 30% opacity with hint-only labels,
 * the tool name floated over the Core instead of riding the
 * controller, locked rooms explained themselves only after a failed
 * click, and the wrist-wheel gesture was taught nowhere small. These
 * helpers pin the replacement behaviour so tests can hold it:
 * ghosts glow through walls while DIG/RESHAPE is selected, every
 * hover says what the trigger will do, locked rooms explain in one
 * short line only while pointed at, and the first VR minutes carry
 * small contextual prompts instead of placards.
 */
import type { ToolId } from './keymap.js';

/* ------------------------------------------------------------------ */
/* Ghost dig cells                                                     */
/* ------------------------------------------------------------------ */

export interface GhostVisualState {
  opacity: number;
  /** Render through walls so dig sites are visible from inside. */
  depthTest: boolean;
  /** Label sprite always faces/reads through walls too. */
  labelDepthTest: boolean;
  renderOrder: number;
}

/**
 * Ghost footprint visibility. While DIG (or RESHAPE, which also digs
 * outward) is selected the footprint glows strongly and renders
 * through walls — in VR the player stands inside a room and the dig
 * site is otherwise hidden behind its wall. Other tools keep a faint
 * reminder. Hover always brightens. Reduced flashing calms the pulse.
 */
export function ghostVisualState(opts: {
  tool: ToolId;
  ok: boolean;
  hovered: boolean;
  time: number;
  phase: number;
  reducedFlashing?: boolean;
}): GhostVisualState {
  const digActive = opts.tool === 'dig' || opts.tool === 'reshape';
  const pulseAmp = opts.reducedFlashing ? 0 : 0.04;
  const pulse = pulseAmp * Math.sin(opts.time * 2.6 + opts.phase);
  const base = digActive ? 0.46 : 0.16;
  const opacity = Math.min(0.85, Math.max(0.08, base + pulse + (opts.hovered ? 0.22 : 0)));
  return {
    opacity: opts.ok ? opacity : Math.min(0.6, opacity),
    depthTest: !digActive,
    labelDepthTest: false,
    renderOrder: digActive ? 8 : 2,
  };
}

/** One-line hover label for a ghost dig cell: what trigger does. */
export function ghostHoverLabel(opts: {
  buildName: string;
  manaCost: number;
  dpCost: number;
  cellCount: number;
  ok: boolean;
  message: string;
  hintLabel: string;
  immersive: boolean;
}): string {
  const action = opts.immersive ? 'Pull trigger to dig here' : 'Click to dig here';
  if (!opts.ok) return `Cannot dig here — ${opts.message}`;
  const dp = opts.dpCost > 0 ? ` · ${opts.dpCost} Dread` : '';
  return `${action} — ${opts.buildName}, ${opts.manaCost} mana${dp} (${opts.cellCount} cells · ${opts.hintLabel})`;
}

/** Short always-on ghost label (not hovered). */
export function ghostIdleLabel(opts: { hintLabel: string; ok: boolean; manaCost: number }): string {
  return opts.ok ? `⛏ dig · ${opts.manaCost} mana · ${opts.hintLabel}` : `✕ ${opts.hintLabel}`;
}

/* ------------------------------------------------------------------ */
/* Room hover: what the trigger will do, or why it will not            */
/* ------------------------------------------------------------------ */

export interface RoomHoverInfo {
  roomName: string;
  kind: string;
  editable: boolean;
  /** Engine's one-line reason when not editable. */
  lockReason?: string;
  excavating?: boolean;
}

/**
 * Hover label for a room plate under the current tool. Locked rooms
 * explain why in one short line, only while pointed at; permanent
 * rooms (entrance/tutorial) say what they are for instead of
 * shouting "sealed". DIG on an existing room points at the ghosts,
 * because digging happens on ghost footprints, not on built rooms.
 */
export function roomHoverLabel(tool: ToolId, info: RoomHoverInfo, immersive: boolean): string {
  const press = immersive ? 'Pull trigger' : 'Click';
  if (info.excavating) return `${info.roomName} — still excavating…`;
  if (info.kind === 'entrance') {
    return tool === 'speak'
      ? `${press} to whisper at the entrance`
      : 'Entrance — adventurers come through here. Point at a wall to dig beyond it.';
  }
  if (info.kind === 'tutorial') {
    return 'Practice alcove — pull trigger on a station to practise.';
  }
  if (!info.editable) {
    return `🔒 ${info.roomName} — ${shortLockReason(info.lockReason)}`;
  }
  switch (tool) {
    case 'dig':
    case 'trap':
      return `${info.roomName} — ${press} for trap / monster / purpose menu. Point at a wall to dig beyond it.`;
    case 'spawn':
      return `${press} to spawn here — ${info.roomName}`;
    case 'reshape':
      return `${press} to reshape ${info.roomName}`;
    case 'combine':
      return `${press} to fire the combo into ${info.roomName}`;
    case 'promote':
      return `${press} to promote the best monster in ${info.roomName}`;
    case 'speak':
      return `${press} to whisper into ${info.roomName}`;
    case 'voice':
      return `${press} to start/stop listening`;
    case 'pause':
      return info.roomName;
  }
}

/** Trim an engine lock reason to one short hover line. */
export function shortLockReason(reason: string | undefined): string {
  if (!reason) return 'adventurers are too close — edit deeper rooms, or wait.';
  const first = reason.split('—')[0]?.trim() ?? reason;
  const cleaned = first.replace(/^.*?is locked:\s*/i, '').trim();
  const sentence = cleaned.split('.')[0]?.trim() ?? cleaned;
  return sentence.length > 72 ? `${sentence.slice(0, 69)}…` : sentence;
}

/** Hover label for click-manipulate proxies (creatures, traps, …). */
export function proxyHoverLabel(kind: string, tool: ToolId, immersive: boolean): string {
  const press = immersive ? 'Pull trigger' : 'Click';
  switch (kind) {
    case 'monster':
      return tool === 'promote' ? `${press} to promote this monster` : `${press} to command`;
    case 'adventurer':
      return tool === 'voice'
        ? `${press} to speak to them`
        : `${press} — fleeing: spare (+reputation) · else whisper/mark`;
    case 'trap':
      return tool === 'trap' ? `${press} to remove this trap` : `${press} to arm/disarm`;
    case 'gate':
      return tool === 'trap' ? `${press} to trap this room` : `${press} to cycle the gate`;
    case 'entrance':
      return `${press} to cycle the entrance gate`;
    case 'core':
      return tool === 'combine'
        ? `${press} to fire the combo at the Core`
        : `${press} — Core pulse`;
    case 'discovery':
      return tool === 'combine' ? `${press} to fire the combo here` : `${press} to harvest`;
    case 'item':
      return `${press} to absorb`;
    case 'drop':
      return `${press} to read this drop`;
    case 'station':
      return `${press} to practise`;
    case 'decoration':
      return `${press} to touch — the dungeon notices`;
    default:
      return press;
  }
}

/* ------------------------------------------------------------------ */
/* Wrist tool chip + first-time contextual prompts                     */
/* ------------------------------------------------------------------ */

/** Small always-on chip riding the dominant controller/wrist. */
export function wristChipLabel(toolName: string, selection: string): string {
  return selection ? `${toolName} · ${selection}` : toolName;
}

export interface VrPromptState {
  /** Player has opened the wrist wheel at least once. */
  wheelOpened: boolean;
  /** Player has dug at least once. */
  dug: boolean;
  /** Player has blink-teleported at least once. */
  teleported: boolean;
  /** Player has joystick-turned at least once. */
  turned?: boolean;
  /** Seconds since entering VR this session. */
  secondsInVr: number;
}

/**
 * Small contextual prompt for the first VR minutes (never a placard).
 * One line at a time, in the order a new player needs them: dig,
 * teleport, wheel. Returns null once all three are learned or after
 * the first minutes (the prompt rests; it never nags forever).
 */
export function vrContextPrompt(state: VrPromptState): string | null {
  if (state.secondsInVr > 240) return null;
  if (!state.dug) return 'BUILD: point at a wall, pull trigger to dig beyond it.';
  if (!state.turned)
    return 'Turn: push the dominant stick sideways. Flick it down for a 180° turn.';
  if (!state.teleported)
    return 'Move: hold A/X, aim the arc, release to blink. Off-hand stick walks (comfort setting).';
  if (!state.wheelOpened)
    return 'Raise your off-hand wrist for the watch. Hold its grip for choices.';
  return null;
}

/** Every editing verb reachable in VR, for docs/tests parity. */
export const VR_EDITING_VERBS = [
  'dig',
  'trap',
  'spawn',
  'reshape',
  'combine',
  'speak',
  'voice',
  'promote',
  'mercy',
  'prestige',
  'boss-designate',
  'stair-down',
  'reroll-shape',
  'focus-floor',
  'overview',
  'stat-screen',
  'pause',
  'save',
] as const;

/**
 * Per-ghost shape search: try reroll seeds from `base` until the
 * placement check passes (cap `tries`), so a fresh dungeon shows
 * green diggable ghosts at first sight instead of all-red footprints
 * that need an undiscoverable reroll gesture. Returns the winning
 * reroll, or `base` when nothing in the window is diggable.
 */
export function chooseGhostReroll(
  check: (reroll: number) => boolean,
  base: number,
  tries = 60,
): number {
  for (let i = 0; i < tries; i++) {
    if (check(base + i)) return base + i;
  }
  return base;
}

/** Hover label for a wall dig target: preview = charge, or refusal. */
export function wallHoverLabel(opts: {
  buildName: string;
  manaCost: number;
  dpCost: number;
  cellCount: number;
  ok: boolean;
  message: string;
  immersive: boolean;
}): string {
  const press = opts.immersive ? 'Pull trigger to dig' : 'Click to dig';
  if (!opts.ok) return `Cannot dig through this wall — ${opts.message}`;
  const dp = opts.dpCost > 0 ? ` · ${opts.dpCost} Dread` : '';
  return `${press} — ${opts.buildName}, ${opts.manaCost} mana${dp} (${opts.cellCount} cells beyond this wall)`;
}
