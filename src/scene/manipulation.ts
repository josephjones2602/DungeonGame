/**
 * Click-manipulate-everything: the pure decision matrix.
 *
 * Every visible entity class in the dungeon answers a click (mouse ray,
 * VR controller ray, or poke) with something meaningful. The current
 * keyboard tool modifies the click where that makes sense; a plain
 * click always does the kind's default manipulation. Execution lives in
 * inWorldControls.ts (engine.manipulate when the engine provides it,
 * existing tool actions / diegetic feedback otherwise); this module is
 * the testable contract for WHICH action a click means.
 *
 * Matrix (tool -> action; "any" = default for every other tool):
 *
 * | kind       | default (plain click)     | tool-modified            |
 * |------------|---------------------------|--------------------------|
 * | monster    | command (rally/inspect)   | promote: promote boss    |
 * |            |                           | spawn: inspect           |
 * | adventurer | whisper/mark              | speak: whisper phrase    |
 * |            |                           | voice: start listening   |
 * | trap       | arm/disarm (toggle)       | trap: remove trap        |
 * | gate       | open/close/lock cycle     | trap: place trap in room |
 * | room       | harvest/inspect           | dig/trap/spawn/reshape/  |
 * |            |                           | combine/promote: tool    |
 * | discovery  | harvest                   | combine: fire at room    |
 * | core       | pulse                     | combine: fire at core rm |
 * | entrance   | gatekeeper cycle          | speak: whisper phrase    |
 * | item       | absorb (grab/drag in VR)  | combine: absorb          |
 * | decoration | touch (resonance)         | any: touch               |
 * | ghost      | dig                       | any: dig                 |
 * | tablet     | pull up stat screen       | any: pull up stat screen |
 * | station    | practice the station      | any: practice            |
 * | statPanel  | close stat screen         | any: close               |
 * | drop       | read plot drop            | any: read/collect        |
 */
import type { ToolId } from './keymap.js';

export type ManipulateKind =
  | 'monster'
  | 'adventurer'
  | 'trap'
  | 'gate'
  | 'room'
  | 'discovery'
  | 'core'
  | 'entrance'
  | 'item'
  | 'decoration'
  | 'drop';

export type ClickKind = ManipulateKind | 'ghost' | 'tablet' | 'station' | 'statPanel';

export type ClickAction =
  | 'command'
  | 'promote'
  | 'inspect'
  | 'whisper'
  | 'speak-phrase'
  | 'voice'
  | 'toggle-trap'
  | 'remove-trap'
  | 'place-trap'
  | 'gate-cycle'
  | 'gatekeeper-cycle'
  | 'harvest'
  | 'apply-tool'
  | 'pulse'
  | 'fire-combine'
  | 'absorb'
  | 'touch'
  | 'dig'
  | 'toggle-stat-screen'
  | 'close-stat-screen'
  | 'practice'
  | 'read-drop';

/** The action a click on `kind` means while `tool` is selected. */
export function clickActionFor(kind: ClickKind, tool: ToolId): ClickAction {
  switch (kind) {
    case 'monster':
      if (tool === 'promote') return 'promote';
      if (tool === 'spawn') return 'inspect';
      return 'command';
    case 'adventurer':
      if (tool === 'speak') return 'speak-phrase';
      if (tool === 'voice') return 'voice';
      return 'whisper';
    case 'trap':
      return tool === 'trap' ? 'remove-trap' : 'toggle-trap';
    case 'gate':
      return tool === 'trap' ? 'place-trap' : 'gate-cycle';
    case 'room':
      return tool === 'speak' || tool === 'voice' || tool === 'pause' ? 'harvest' : 'apply-tool';
    case 'discovery':
      return tool === 'combine' ? 'fire-combine' : 'harvest';
    case 'core':
      return tool === 'combine' ? 'fire-combine' : 'pulse';
    case 'entrance':
      return tool === 'speak' ? 'speak-phrase' : 'gatekeeper-cycle';
    case 'item':
      return 'absorb';
    case 'decoration':
      return 'touch';
    case 'ghost':
      return 'dig';
    case 'tablet':
      return 'toggle-stat-screen';
    case 'station':
      return 'practice';
    case 'statPanel':
      return 'close-stat-screen';
    case 'drop':
      return 'read-drop';
  }
}

/** Every click kind the scene/controls must wire (audit list). */
export const CLICK_KINDS: readonly ClickKind[] = [
  'monster',
  'adventurer',
  'trap',
  'gate',
  'room',
  'discovery',
  'core',
  'entrance',
  'item',
  'decoration',
  'ghost',
  'tablet',
  'station',
  'drop',
  'statPanel',
];

/** Tutorial station ids (engine contract). */
export const TUTORIAL_STATIONS = [
  'dig',
  'absorb',
  'trap',
  'speak',
  'stat_screen',
  'manipulate',
] as const;
export type TutorialStationId = (typeof TUTORIAL_STATIONS)[number];

export const TUTORIAL_STATION_LABELS: Record<TutorialStationId, string> = {
  dig: 'DIG — click a ghost cell',
  absorb: 'ABSORB — click an item',
  trap: 'TRAP — arm a trap',
  speak: 'SPEAK — whisper (6)',
  stat_screen: 'STAT SCREEN — Tab / G',
  manipulate: 'MANIPULATE — click anything',
};
