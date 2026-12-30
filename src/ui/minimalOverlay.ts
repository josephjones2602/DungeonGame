/**
 * Minimal flat-page overlay: ONE tiny translucent bottom bar.
 *
 * Joseph's redesign edits the dungeon from inside the dungeon — tools are
 * keyboard-first (KEYMAP in src/scene/keymap.ts, carved on the one rune
 * tablet by the Core), and stats, narrative, and toasts are in-world 3D
 * (see src/scene/inWorldControls.ts and the labels in dungeonScene.ts). The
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
}

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  start(): void;
  stop(): void;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
}

function speechRecognitionCtor(): (new () => SpeechRecognitionLike) | null {
  const w = window as unknown as {
    SpeechRecognition?: new () => SpeechRecognitionLike;
    webkitSpeechRecognition?: new () => SpeechRecognitionLike;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

const STYLE = `
.dc-min-bar{position:fixed;left:50%;bottom:10px;transform:translateX(-50%);z-index:30;
 display:flex;align-items:center;gap:6px;max-width:min(96vw,880px);flex-wrap:wrap;justify-content:center;
 padding:6px 8px;border-radius:12px;background:rgba(10,8,20,.62);border:1px solid rgba(127,231,255,.28);
 backdrop-filter:blur(6px);font:13px/1.3 system-ui,"Segoe UI",Roboto,sans-serif;color:#f4ecd8}
.dc-min-bar button{cursor:pointer;border:1px solid rgba(127,231,255,.35);background:rgba(38,30,64,.85);
 color:#f4ecd8;border-radius:8px;padding:5px 10px;font:inherit;white-space:nowrap}
.dc-min-bar button:hover{background:rgba(64,48,104,.9)}
.dc-min-bar button.dc-min-primary{background:rgba(94,43,110,.92);border-color:rgba(255,217,77,.55);font-weight:700}
.dc-min-bar input{flex:1 1 180px;min-width:140px;background:rgba(5,6,10,.75);color:#f4ecd8;
 border:1px solid rgba(127,231,255,.3);border-radius:8px;padding:5px 9px;font:inherit;outline:none}
.dc-min-bar input:focus{border-color:rgba(255,217,77,.7)}
.dc-min-keys{flex-basis:100%;text-align:center;font-size:11px;color:rgba(244,236,216,.55)}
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

  const voice = button('Voice', 'Speak aloud (browser speech recognition)');
  let recognition: SpeechRecognitionLike | null = null;
  voice.addEventListener('click', () => {
    const Ctor = speechRecognitionCtor();
    if (!Ctor) {
      voice.textContent = 'No voice';
      window.setTimeout(() => (voice.textContent = 'Voice'), 1600);
      return;
    }
    if (recognition) {
      recognition.stop();
      return;
    }
    recognition = new Ctor();
    recognition.lang = 'en-US';
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;
    voice.textContent = 'Listening…';
    recognition.onresult = (event) => {
      const transcript = event.results[0]?.[0]?.transcript?.trim();
      if (transcript) {
        input.value = transcript;
        speak();
      }
    };
    const done = (): void => {
      recognition = null;
      voice.textContent = 'Voice';
    };
    recognition.onerror = done;
    recognition.onend = done;
    try {
      recognition.start();
    } catch {
      done();
    }
  });

  let muted = options.initialMuted ?? false;
  const mute = button(muted ? 'Unmute' : 'Mute', 'Toggle dungeon audio');
  mute.addEventListener('click', () => {
    muted = !muted;
    mute.textContent = muted ? 'Unmute' : 'Mute';
    options.onCue?.(muted ? 'mute' : 'unmute');
  });

  const pause = button('Pause', 'Pause / resume the continual simulation (Space)');
  pause.addEventListener('click', () => {
    options.onCue?.('ui');
    engine.setPaused(!engine.getState().paused);
  });

  const ai = button('AI: Mock', 'Toggle narrative AI: offline mock vs live LLM');
  ai.addEventListener('click', () => {
    options.onCue?.('ui');
    engine.setAiMode(engine.getState().aiMode === 'mock' ? 'live' : 'mock');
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
  const bribe = guildButton('Bribe 50', 'Bribe the guild 50 DP (J)', 'bribe');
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
    pause,
    ai,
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

  const syncLabels = (): void => {
    const state = engine.getState();
    pause.textContent = state.paused ? 'Resume' : 'Pause';
    ai.textContent = state.aiMode === 'mock' ? 'AI: Mock' : 'AI: Live';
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
    recognition?.stop();
    bar.remove();
    style.remove();
  };
}
