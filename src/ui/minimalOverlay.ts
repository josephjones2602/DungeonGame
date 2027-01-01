/**
 * Minimal flat-page overlay: ONE tiny translucent bottom bar.
 *
 * Joseph's redesign edits the dungeon from inside the dungeon — tools are
 * keyboard-first (KEYMAP in src/scene/keymap.ts; desktop help here and
 * in README, VR help is small contextual prompts; no placard), and stats, narrative, and toasts are a HUD on the player screen
 * (src/scene/hud.ts, driven by inWorldControls; DOM panel here). The
 * only things that must live on the flat page are the Enter VR button
 * (a headset user needs a way in), a freeform whisper input (no VR
 * keyboard), session toggles, and the desktop-only save-file actions
 * (Continue/New, export/import) that have no in-world equivalent.
 * Guild/comfort/ending buttons mirror the VR wheel + keyboard for
 * flat-page players. No panels, menus, or stats.
 *
 * Styles are injected by this module (styles.css is gone with the old
 * desktop HUD). Returns a cleanup function.
 */
import type { GameEngine } from '../game/types.js';
import { KEY_HINT } from '../scene/keymap.js';
import { VoiceInput } from '../scene/voice.js';

export interface MinimalOverlayOptions {
  onEnterXR: () => void;
  /** Same contract as the old desktop UI: emits only 'ui' | 'mute' | 'unmute'. */
  onCue?: (cue: 'ui' | 'mute' | 'unmute') => void;
  /** Behavior-sampler hook: the player spoke (whisper box / voice). */
  onSpeak?: () => void;
  /** A save exists: show Continue / New Dungeon choice. */
  hasSave?: boolean;
  saveSummary?: string;
  initialMuted?: boolean;
  isMuted?: () => boolean;
  onContinueSave?: () => void;
  onNewDungeon?: () => void;
  onSave?: () => void;
  onExport?: () => void;
  onImport?: (file: File) => void;
  onComfort?: () => void;
  onGuild?: (action: 'contract' | 'bribe' | 'impress' | 'merchant') => void;
  onContinueEnding?: () => void;
  onNewGamePlus?: () => void;
  /** Voice button delegates to session push-to-talk (one recognizer). */
  onVoiceToggle?: () => void;
  /** Undo last dig (Ctrl+Z). */
  onUndoDig?: () => void;
  /** Copy session test report (F9). */
  onTestReport?: () => void;
  /** Overlay registers its manual-copy report panel here. */
  reportFallbackRef?: { show?: (text: string) => void };
}

const STYLE = `
.dc-min-bar{position:fixed;left:50%;bottom:10px;transform:translateX(-50%);z-index:30;
 display:flex;align-items:center;gap:4px;max-width:min(96vw,540px);flex-wrap:wrap;justify-content:center;
 padding:3px 5px;border-radius:9px;background:rgba(10,8,20,.62);border:1px solid rgba(127,231,255,.28);
 backdrop-filter:blur(6px);font:9.5px/1.25 system-ui,"Segoe UI",Roboto,sans-serif;color:#f4ecd8}
.dc-min-bar button{cursor:pointer;border:1px solid rgba(127,231,255,.35);background:rgba(38,30,64,.85);
 color:#f4ecd8;border-radius:8px;padding:3px 7px;font:inherit;white-space:nowrap}
.dc-min-bar button:hover{background:rgba(64,48,104,.9)}
.dc-min-bar button.dc-min-primary{background:rgba(94,43,110,.92);border-color:rgba(255,217,77,.55);font-weight:700}
.dc-min-bar input{flex:1 1 105px;min-width:80px;background:rgba(5,6,10,.75);color:#f4ecd8;
 border:1px solid rgba(127,231,255,.3);border-radius:8px;padding:3px 7px;font:inherit;outline:none}
.dc-min-bar input:focus{border-color:rgba(255,217,77,.7)}
.dc-min-keys{flex-basis:100%;text-align:center;font-size:8.5px;color:rgba(244,236,216,.55)}
`;

export function mountMinimalOverlay(
  root: HTMLElement,
  engine: GameEngine,
  options: MinimalOverlayOptions,
): () => void {
  const style = document.createElement('style');
  style.textContent = STYLE;
  document.head.appendChild(style);

  const bar = document.createElement('div');
  bar.className = 'dc-min-bar';

  const button = (label: string, title: string, primary = false): HTMLButtonElement => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.title = title;
    if (primary) b.className = 'dc-min-primary';
    return b;
  };

  const enterVr = button('Enter VR', 'Enter the dungeon in your headset', true);
  enterVr.addEventListener('click', () => {
    options.onCue?.('ui');
    options.onEnterXR();
  });

  const input = document.createElement('input');
  input.type = 'text';
  input.placeholder = 'Whisper to the intruder…';
  input.setAttribute('aria-label', 'Whisper to the intruder');
  input.maxLength = 280;

  const say = button('Say', 'Speak your whisper into the dungeon');
  const speak = (): void => {
    const text = input.value.trim();
    if (!text) return;
    input.value = '';
    options.onCue?.('ui');
    options.onSpeak?.();
    void engine.submitPlayerInput(text);
  };
  say.addEventListener('click', speak);
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') speak();
    event.stopPropagation();
  });

  const voice = button(
    '🎙 Voice (hold T)',
    'Push-to-talk: audio goes to your browser speech recognizer only while listening; the game records nothing.',
  );
  let fallbackVoice: VoiceInput | null = null;
  voice.addEventListener('click', () => {
    if (options.onVoiceToggle) {
      options.onVoiceToggle();
      return;
    }
    if (!fallbackVoice) fallbackVoice = new VoiceInput();
    if (fallbackVoice.isListening) {
      fallbackVoice.stop();
      voice.textContent = '🎙 Voice (hold T)';
      return;
    }
    if (!fallbackVoice.isSupported()) {
      voice.textContent = 'No voice here';
      window.setTimeout(() => (voice.textContent = '🎙 Voice (hold T)'), 1600);
      return;
    }
    voice.textContent = 'Listening…';
    fallbackVoice.start(
      () => undefined,
      (transcript) => {
        voice.textContent = '🎙 Voice (hold T)';
        if (transcript) {
          input.value = transcript;
          speak();
        }
      },
      () => {
        voice.textContent = '🎙 Voice (hold T)';
      },
    );
  });

  let muted = options.initialMuted ?? false;
  const mute = button(muted ? 'Unmute' : 'Mute', 'Toggle dungeon audio');
  mute.addEventListener('click', () => {
    muted = !muted;
    mute.textContent = muted ? 'Unmute' : 'Mute';
    options.onCue?.(muted ? 'mute' : 'unmute');
  });

  const undoDig = button(
    '↩ Undo dig',
    'Undo the last dig with a full refund while it is empty and unvisited (Ctrl+Z)',
  );
  undoDig.addEventListener('click', () => {
    options.onCue?.('ui');
    options.onUndoDig?.();
  });

  const testReport = button(
    '📋 Test report',
    'Copy a session log (inputs, refusals, FPS, errors, state) to paste to Boblin (F9)',
  );
  testReport.addEventListener('click', () => {
    options.onCue?.('ui');
    options.onTestReport?.();
  });

  const pause = button('Pause', 'Pause / resume the continual simulation (Space)');
  pause.addEventListener('click', () => {
    options.onCue?.('ui');
    engine.setPaused(!engine.getState().paused);
  });

  const reset = button('New Dungeon', 'Abandon this dungeon and start over (clears the save)');
  reset.addEventListener('click', () => {
    if (
      window.confirm(
        'Abandon this dungeon and start over? This clears the saved game. Export first if you want to keep it.',
      )
    ) {
      options.onCue?.('ui');
      if (options.onNewDungeon) options.onNewDungeon();
      else engine.reset();
    }
  });

  const continueSave = button(
    'Continue',
    options.saveSummary
      ? `Continue saved dungeon — ${options.saveSummary}`
      : 'Continue saved dungeon',
    true,
  );
  continueSave.style.display = options.hasSave ? '' : 'none';
  continueSave.addEventListener('click', () => {
    options.onCue?.('ui');
    options.onContinueSave?.();
    continueSave.style.display = 'none';
  });

  const save = button('Save', 'Save now (P) — autosave also runs');
  save.addEventListener('click', () => {
    options.onCue?.('ui');
    options.onSave?.();
  });

  const exportSave = button('Export', 'Download the save as a JSON file');
  exportSave.addEventListener('click', () => {
    options.onCue?.('ui');
    options.onExport?.();
  });

  const importSave = button('Import', 'Load a save JSON file (replaces current dungeon)');
  const fileInput = document.createElement('input');
  fileInput.type = 'file';
  fileInput.accept = 'application/json,.json';
  fileInput.style.display = 'none';
  fileInput.setAttribute('aria-label', 'Import save file');
  importSave.addEventListener('click', () => {
    options.onCue?.('ui');
    fileInput.click();
  });
  fileInput.addEventListener('change', () => {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (file) options.onImport?.(file);
  });

  const comfort = button('Comfort', 'Cycle comfort settings (O): snap, vignette, height, labels…');
  comfort.addEventListener('click', () => {
    options.onCue?.('ui');
    options.onComfort?.();
  });

  const guildButton = (
    label: string,
    title: string,
    action: 'contract' | 'bribe' | 'impress' | 'merchant',
  ): HTMLButtonElement => {
    const b = button(label, title);
    b.addEventListener('click', () => {
      options.onCue?.('ui');
      options.onGuild?.(action);
    });
    return b;
  };
  const contract = guildButton('Contract', 'Accept first guild contract (H)', 'contract');
  const bribe = guildButton('Bribe 50 mana', 'Bribe the guild 50 mana (J)', 'bribe');
  const impress = guildButton('Impress', 'Invite guild inspection (K)', 'impress');
  const merchant = guildButton('Merchant', 'Buy first merchant offer (L)', 'merchant');

  const digOn = button('Dig On', 'Continue past the epilogue (Y)', true);
  digOn.style.display = 'none';
  digOn.addEventListener('click', () => {
    options.onCue?.('ui');
    options.onContinueEnding?.();
  });
  const newGamePlus = button('New Game+', 'Start a new dungeon carrying legacy + scars', true);
  newGamePlus.style.display = 'none';
  newGamePlus.addEventListener('click', () => {
    if (window.confirm('Begin New Game+? The legacy trait and resonance scars carry over.')) {
      options.onCue?.('ui');
      options.onNewGamePlus?.();
    }
  });

  const keys = document.createElement('div');
  keys.className = 'dc-min-keys';
  keys.textContent = KEY_HINT;

  bar.append(
    enterVr,
    continueSave,
    digOn,
    newGamePlus,
    input,
    say,
    voice,
    mute,
    undoDig,
    testReport,
    pause,
    save,
    exportSave,
    importSave,
    fileInput,
    comfort,
    contract,
    bribe,
    impress,
    merchant,
    reset,
    keys,
  );
  root.appendChild(bar);

  // Manual-copy fallback when the clipboard API is denied (VR browser).
  const reportPanel = document.createElement('div');
  reportPanel.style.cssText =
    'position:fixed;left:50%;transform:translateX(-50%);bottom:74px;z-index:40;display:none;' +
    'width:min(96vw,500px);background:rgba(8,20,18,.97);border:1px solid #ffd94d;' +
    'border-radius:8px;padding:7px;font:10px system-ui;color:#ffe9b0;';
  const reportTitle = document.createElement('div');
  reportTitle.textContent =
    'Test report — clipboard was denied here, so copy this text and paste it to Boblin:';
  const reportArea = document.createElement('textarea');
  reportArea.readOnly = true;
  reportArea.rows = 8;
  reportArea.setAttribute('aria-label', 'Test report text');
  reportArea.style.cssText =
    'width:100%;box-sizing:border-box;margin:6px 0;background:#0b0814;color:#e8f2ec;' +
    'font:11px monospace;border:1px solid #2c4a44;border-radius:6px;';
  const reportClose = button('Close report', 'Hide the test report panel');
  reportClose.addEventListener('click', () => {
    reportPanel.style.display = 'none';
  });
  reportPanel.append(reportTitle, reportArea, reportClose);
  root.appendChild(reportPanel);
  if (options.reportFallbackRef) {
    options.reportFallbackRef.show = (text: string) => {
      reportArea.value = text;
      reportPanel.style.display = 'block';
      reportArea.focus();
      reportArea.select();
    };
  }

  const syncLabels = (): void => {
    const state = engine.getState();
    pause.textContent = state.paused ? 'Resume' : 'Pause';
    if (options.isMuted) {
      muted = options.isMuted();
      mute.textContent = muted ? 'Unmute' : 'Mute';
    }
    digOn.style.display =
      state.ending && !state.continueAfterEnding && !state.gameOver ? '' : 'none';
    newGamePlus.style.display = state.ending ? '' : 'none';
  };
  syncLabels();
  const unsubscribe = engine.subscribe(syncLabels);

  return () => {
    unsubscribe();
    fallbackVoice?.abort();
    bar.remove();
    reportPanel.remove();
    style.remove();
  };
}
