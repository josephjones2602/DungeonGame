/**
 * Small mode overlay: mode select (Be the Dungeon / Be an
 * Adventurer / Share dungeon / Invite or Join friend), class choice, multiplayer offer/answer codes,
 * share-link + challenge seed, chat/event feed, adventurer HUD,
 * possession prompt, banners, voice interim transcript, and mobile
 * touch controls (virtual joystick + attack/ability/interact).
 * Deliberately compact (~0.7x of the old overlay scale) and mostly
 * presentational — session.ts owns the logic.
 */
import { type AdventurerClassId, CLASSES } from '../game/adventurer.js';
import { PLAY_MODES, type PlayMode } from '../scene/modes.js';

export interface ModeOverlayCallbacks {
  onMode: (mode: PlayMode) => void;
  onClass: (classId: AdventurerClassId) => void;
  onHostCreate: () => void;
  onHostAccept: (code: string) => void;
  onJoinOffer: (code: string) => void;
  onShareExport: () => void;
  onChallenge: (seed: string, level: number) => void;
  onPossessAccept: () => void;
  onPossessDecline: () => void;
  onPossessRelease: () => void;
  onVoiceDown: () => void;
  onVoiceUp: () => void;
  onChat: (text: string) => void;
  onExitBody: () => void;
  onRespawn: () => void;
}

export interface TouchState {
  moveX: number;
  moveZ: number;
  attack: boolean;
  ability: boolean;
  interact: boolean;
}

/**
 * Plain player-facing mode labels. Ids and handlers are unchanged
 * (PLAY_MODES in scene/modes.ts); only the words on the buttons are
 * plainer than the internal mode names.
 */
const MODE_LABELS: Record<PlayMode, { label: string; detail: string }> = {
  dungeon: { label: 'Be the Dungeon', detail: 'Be the Core. Dig rooms, place traps and monsters.' },
  adventurer: { label: 'Be an Adventurer', detail: 'Raid your own dungeon on foot.' },
  raid: {
    label: 'Share dungeon',
    detail: 'Send a friend a link, or raid a shared/challenge dungeon.',
  },
  host: {
    label: 'Invite friend (experimental)',
    detail: 'A friend raids your dungeon live (P2P).',
  },
  join: { label: 'Join friend (experimental)', detail: "Raid a friend's dungeon as a guest." },
};

const CSS = `
.dg-mode { position: fixed; left: 8px; top: 8px; z-index: 40; font: 11px/1.35 system-ui, sans-serif; color: #f4ecd8; }
.dg-mode button { background: rgba(24,18,40,.88); color: #f4ecd8; border: 1px solid rgba(255,217,77,.45); border-radius: 6px; padding: 3px 7px; font-size: 11px; cursor: pointer; }
.dg-mode button:hover { border-color: #ffd94d; }
.dg-mode button.active { background: rgba(89,255,192,.25); border-color: #59ffc0; }
.dg-panel { margin-top: 6px; width: 292px; max-height: 78vh; overflow: auto; background: rgba(12,9,24,.92); border: 1px solid rgba(127,231,255,.4); border-radius: 10px; padding: 8px; display: none; }
.dg-panel.open { display: block; }
.dg-panel h3 { margin: 7px 0 4px; font-size: 11px; color: #7fe7ff; letter-spacing: .04em; }
.dg-row { display: flex; flex-wrap: wrap; gap: 4px; margin: 3px 0; }
.dg-panel textarea, .dg-panel input, .dg-panel select { width: 100%; box-sizing: border-box; background: rgba(255,255,255,.07); color: #f4ecd8; border: 1px solid rgba(255,255,255,.25); border-radius: 6px; font-size: 10px; padding: 4px; }
.dg-panel textarea { height: 44px; resize: vertical; word-break: break-all; }
.dg-note { color: rgba(244,236,216,.72); font-size: 10px; margin: 3px 0; }
.dg-feed { height: 74px; overflow: auto; background: rgba(255,255,255,.05); border-radius: 6px; padding: 4px 6px; font-size: 10px; }
.dg-hud { position: fixed; left: 50%; bottom: 54px; transform: translateX(-50%); z-index: 39; background: rgba(12,9,24,.85); border: 1px solid rgba(255,217,77,.5); border-radius: 8px; padding: 4px 10px; font: 12px system-ui, sans-serif; color: #f4ecd8; display: none; text-align: center; max-width: 92vw; }
.dg-banner { position: fixed; left: 50%; top: 16%; transform: translateX(-50%); z-index: 45; background: rgba(16,10,30,.94); border: 1px solid #ffd94d; border-radius: 12px; padding: 12px 16px; font: 13px/1.45 system-ui, sans-serif; color: #f4ecd8; display: none; text-align: center; max-width: min(520px, 92vw); }
.dg-banner h2 { margin: 0 0 6px; font-size: 17px; color: #ffd94d; }
.dg-banner textarea { width: 100%; box-sizing: border-box; height: 40px; font-size: 10px; background: rgba(255,255,255,.07); color: #f4ecd8; border: 1px solid rgba(255,255,255,.25); border-radius: 6px; }
.dg-voice { position: fixed; left: 50%; bottom: 96px; transform: translateX(-50%); z-index: 39; background: rgba(24,14,38,.88); border: 1px solid rgba(255,122,217,.6); border-radius: 8px; padding: 4px 10px; font: italic 12px system-ui, sans-serif; color: #ffd9f2; display: none; max-width: 92vw; }
.dg-touch { position: fixed; inset: auto 0 0 0; z-index: 38; display: none; justify-content: space-between; padding: 0 14px 74px; pointer-events: none; }
.dg-touch.on { display: flex; }
.dg-stick { width: 104px; height: 104px; border-radius: 50%; border: 2px solid rgba(127,231,255,.55); background: rgba(12,9,24,.45); position: relative; pointer-events: auto; touch-action: none; }
.dg-stick i { position: absolute; left: 50%; top: 50%; width: 42px; height: 42px; margin: -21px; border-radius: 50%; background: rgba(127,231,255,.5); }
.dg-btns { display: flex; flex-direction: column; gap: 8px; pointer-events: auto; }
.dg-btns button { width: 62px; height: 62px; border-radius: 50%; background: rgba(24,18,40,.72); color: #f4ecd8; border: 2px solid rgba(255,217,77,.6); font-size: 11px; touch-action: none; }
`;

export class ModeOverlay {
  readonly touch: TouchState = {
    moveX: 0,
    moveZ: 0,
    attack: false,
    ability: false,
    interact: false,
  };
  private root: HTMLDivElement;
  private panel: HTMLDivElement;
  private hud: HTMLDivElement;
  private banner: HTMLDivElement;
  private voiceEl: HTMLDivElement;
  private feedEl: HTMLDivElement;
  private modeButtons = new Map<PlayMode, HTMLButtonElement>();
  private classSelect: HTMLSelectElement;
  private hostCode: HTMLTextAreaElement;
  private hostAnswer: HTMLTextAreaElement;
  private joinOffer: HTMLTextAreaElement;
  private joinAnswer: HTMLTextAreaElement;
  private shareLink: HTMLTextAreaElement;
  private challengeSeed: HTMLInputElement;
  private challengeLevel: HTMLInputElement;
  private chatInput: HTMLInputElement;
  private possessPrompt: HTMLDivElement;
  private touchEl: HTMLDivElement;
  private disposed = false;

  constructor(private callbacks: ModeOverlayCallbacks) {
    const style = document.createElement('style');
    style.textContent = CSS;
    document.head.appendChild(style);

    this.root = document.createElement('div');
    this.root.className = 'dg-mode';
    const toggle = document.createElement('button');
    toggle.textContent = '☰ Modes (U)';
    toggle.title = 'Be the Dungeon · Be an Adventurer · Share dungeon · Join friend (experimental)';
    toggle.onclick = () => this.togglePanel();
    this.root.appendChild(toggle);
    const mic = document.createElement('button');
    mic.textContent = '🎙 hold to talk (T)';
    mic.title =
      'Push-to-talk: audio goes to your browser speech recognizer only while held; nothing is recorded by the game.';
    mic.style.marginLeft = '4px';
    mic.onpointerdown = (e) => {
      e.preventDefault();
      callbacks.onVoiceDown();
    };
    mic.onpointerup = () => callbacks.onVoiceUp();
    mic.onpointerleave = () => callbacks.onVoiceUp();
    this.root.appendChild(mic);

    this.panel = document.createElement('div');
    this.panel.className = 'dg-panel';
    this.panel.innerHTML = '<h3>HOW DO YOU WANT TO PLAY?</h3>';
    const modeRow = document.createElement('div');
    modeRow.className = 'dg-row';
    for (const mode of PLAY_MODES) {
      const button = document.createElement('button');
      button.textContent = MODE_LABELS[mode.id].label;
      button.title = MODE_LABELS[mode.id].detail;
      button.onclick = () => callbacks.onMode(mode.id);
      this.modeButtons.set(mode.id, button);
      modeRow.appendChild(button);
    }
    this.panel.appendChild(modeRow);
    const modeNote = document.createElement('div');
    modeNote.className = 'dg-note';
    modeNote.textContent =
      'Adventurer: WASD + mouse, click/J attack, F ability, E interact, C camera, Esc flee. Death respawns you as a new random adventurer in the village.';
    this.panel.appendChild(modeNote);

    const classTitle = document.createElement('h3');
    classTitle.textContent = 'ADVENTURER CLASS';
    this.panel.appendChild(classTitle);
    this.classSelect = document.createElement('select');
    for (const def of Object.values(CLASSES)) {
      const option = document.createElement('option');
      option.value = def.id;
      option.textContent = `${def.label} — ${def.ability.label} · ${def.blurb}`;
      this.classSelect.appendChild(option);
    }
    this.classSelect.onchange = () =>
      callbacks.onClass(this.classSelect.value as AdventurerClassId);
    this.panel.appendChild(this.classSelect);

    this.panel.insertAdjacentHTML('beforeend', '<h3>INVITE FRIEND (EXPERIMENTAL)</h3>');
    const hostRow = document.createElement('div');
    hostRow.className = 'dg-row';
    const create = document.createElement('button');
    create.textContent = '1 · Create offer code';
    create.onclick = () => callbacks.onHostCreate();
    hostRow.appendChild(create);
    hostRow.appendChild(this.copyButton(() => this.hostCode.value));
    this.panel.appendChild(hostRow);
    this.hostCode = this.textarea('Offer code appears here — send it to your guest.');
    this.panel.appendChild(this.hostCode);
    this.hostAnswer = this.textarea('2 · Paste the guest answer code here.');
    this.panel.appendChild(this.hostAnswer);
    const accept = document.createElement('button');
    accept.textContent = '3 · Accept answer & connect';
    accept.onclick = () => callbacks.onHostAccept(this.hostAnswer.value.trim());
    this.panel.appendChild(accept);

    this.panel.insertAdjacentHTML('beforeend', '<h3>JOIN FRIEND (EXPERIMENTAL)</h3>');
    this.joinOffer = this.textarea('1 · Paste the host offer code here.');
    this.panel.appendChild(this.joinOffer);
    const join = document.createElement('button');
    join.textContent = '2 · Make answer code';
    join.onclick = () => callbacks.onJoinOffer(this.joinOffer.value.trim());
    this.panel.appendChild(join);
    this.joinAnswer = this.textarea('Answer code appears here — send it back to the host.');
    this.panel.appendChild(this.joinAnswer);
    const joinCopyRow = document.createElement('div');
    joinCopyRow.className = 'dg-row';
    joinCopyRow.appendChild(this.copyButton(() => this.joinAnswer.value));
    this.panel.appendChild(joinCopyRow);
    const netNote = document.createElement('div');
    netNote.className = 'dg-note';
    netNote.textContent =
      'Codes are ~660 chars: paste or send as a link/message (QR-friendly), never hand-type. Direct P2P with no relay (no TURN): some strict NATs/firewalls will fail to connect — try another network if so.';
    this.panel.appendChild(netNote);

    this.panel.insertAdjacentHTML('beforeend', '<h3>SHARE DUNGEON</h3>');
    const shareRow = document.createElement('div');
    shareRow.className = 'dg-row';
    const share = document.createElement('button');
    share.textContent = 'Copy share link for a friend';
    share.onclick = () => callbacks.onShareExport();
    shareRow.appendChild(share);
    shareRow.appendChild(this.copyButton(() => this.shareLink.value));
    this.panel.appendChild(shareRow);
    this.shareLink = this.textarea(
      'Share link appears here. Anyone opening it raids your dungeon vs the AI Core.',
    );
    this.panel.appendChild(this.shareLink);
    this.challengeSeed = document.createElement('input');
    this.challengeSeed.placeholder = 'Challenge seed (any text)';
    this.panel.appendChild(this.challengeSeed);
    this.challengeLevel = document.createElement('input');
    this.challengeLevel.type = 'number';
    this.challengeLevel.min = '1';
    this.challengeLevel.max = '30';
    this.challengeLevel.value = '3';
    this.challengeLevel.title = 'Challenge dungeon level';
    this.panel.appendChild(this.challengeLevel);
    const challenge = document.createElement('button');
    challenge.textContent = 'Raid challenge seed';
    challenge.onclick = () =>
      callbacks.onChallenge(
        this.challengeSeed.value.trim() || 'threshold',
        Number(this.challengeLevel.value) || 3,
      );
    this.panel.appendChild(challenge);

    this.panel.insertAdjacentHTML('beforeend', '<h3>CHAT / EVENTS</h3>');
    this.feedEl = document.createElement('div');
    this.feedEl.className = 'dg-feed';
    this.panel.appendChild(this.feedEl);
    this.chatInput = document.createElement('input');
    this.chatInput.placeholder = 'Chat (multiplayer) — Enter to send';
    this.chatInput.onkeydown = (e) => {
      if (e.key === 'Enter' && this.chatInput.value.trim()) {
        callbacks.onChat(this.chatInput.value.trim());
        this.chatInput.value = '';
      }
      e.stopPropagation();
    };
    this.panel.appendChild(this.chatInput);
    this.root.appendChild(this.panel);
    document.body.appendChild(this.root);

    this.hud = document.createElement('div');
    this.hud.className = 'dg-hud';
    document.body.appendChild(this.hud);
    this.voiceEl = document.createElement('div');
    this.voiceEl.className = 'dg-voice';
    document.body.appendChild(this.voiceEl);
    this.banner = document.createElement('div');
    this.banner.className = 'dg-banner';
    document.body.appendChild(this.banner);

    this.possessPrompt = document.createElement('div');
    this.possessPrompt.className = 'dg-banner';
    this.possessPrompt.style.top = 'auto';
    this.possessPrompt.style.bottom = '110px';
    document.body.appendChild(this.possessPrompt);

    this.touchEl = this.buildTouch();
    document.body.appendChild(this.touchEl);
  }

  private textarea(placeholder: string): HTMLTextAreaElement {
    const area = document.createElement('textarea');
    area.placeholder = placeholder;
    area.spellcheck = false;
    return area;
  }

  private copyButton(get: () => string): HTMLButtonElement {
    const button = document.createElement('button');
    button.textContent = 'Copy';
    button.onclick = () => {
      const value = get();
      if (!value) return;
      void navigator.clipboard?.writeText(value).then(
        () => {
          button.textContent = 'Copied ✓';
          setTimeout(() => (button.textContent = 'Copy'), 1400);
        },
        () => {
          button.textContent = 'Select + copy';
        },
      );
    };
    return button;
  }

  private buildTouch(): HTMLDivElement {
    const wrap = document.createElement('div');
    wrap.className = 'dg-touch';
    const stick = document.createElement('div');
    stick.className = 'dg-stick';
    const knob = document.createElement('i');
    stick.appendChild(knob);
    let stickId: number | null = null;
    const setStick = (e: PointerEvent): void => {
      const rect = stick.getBoundingClientRect();
      const dx = (e.clientX - (rect.left + rect.width / 2)) / (rect.width / 2);
      const dy = (e.clientY - (rect.top + rect.height / 2)) / (rect.height / 2);
      const len = Math.hypot(dx, dy);
      const scale = len > 1 ? 1 / len : 1;
      this.touch.moveX = dx * scale;
      this.touch.moveZ = dy * scale;
      knob.style.transform = `translate(${this.touch.moveX * 30}px, ${this.touch.moveZ * 30}px)`;
    };
    stick.onpointerdown = (e) => {
      stickId = e.pointerId;
      stick.setPointerCapture(e.pointerId);
      setStick(e);
    };
    stick.onpointermove = (e) => {
      if (e.pointerId === stickId) setStick(e);
    };
    const endStick = (): void => {
      stickId = null;
      this.touch.moveX = 0;
      this.touch.moveZ = 0;
      knob.style.transform = '';
    };
    stick.onpointerup = endStick;
    stick.onpointercancel = endStick;
    wrap.appendChild(stick);
    const buttons = document.createElement('div');
    buttons.className = 'dg-btns';
    const make = (label: string, key: 'attack' | 'ability' | 'interact'): void => {
      const button = document.createElement('button');
      button.textContent = label;
      button.onpointerdown = (e) => {
        e.preventDefault();
        this.touch[key] = true;
      };
      button.onpointerup = () => (this.touch[key] = false);
      button.onpointerleave = () => (this.touch[key] = false);
      buttons.appendChild(button);
    };
    make('⚔ Attack', 'attack');
    make('✦ Ability', 'ability');
    make('✋ Use', 'interact');
    wrap.appendChild(buttons);
    return wrap;
  }

  togglePanel(force?: boolean): void {
    this.panel.classList.toggle('open', force ?? !this.panel.classList.contains('open'));
  }

  setMode(mode: PlayMode): void {
    for (const [id, button] of this.modeButtons) {
      button.classList.toggle('active', id === mode);
    }
  }

  setClass(classId: AdventurerClassId): void {
    this.classSelect.value = classId;
  }

  setHostCode(code: string): void {
    this.hostCode.value = code;
    this.togglePanel(true);
  }

  setJoinAnswer(code: string): void {
    this.joinAnswer.value = code;
    this.togglePanel(true);
  }

  setShareLink(link: string): void {
    this.shareLink.value = link;
    this.togglePanel(true);
  }

  feed(line: string): void {
    const div = document.createElement('div');
    div.textContent = line;
    this.feedEl.appendChild(div);
    while (this.feedEl.children.length > 40) this.feedEl.firstChild?.remove();
    this.feedEl.scrollTop = this.feedEl.scrollHeight;
  }

  setHud(text: string | null): void {
    this.hud.style.display = text ? 'block' : 'none';
    if (text) this.hud.textContent = text;
  }

  setVoiceInterim(text: string | null): void {
    this.voiceEl.style.display = text ? 'block' : 'none';
    if (text) this.voiceEl.textContent = `🎙 “${text}”`;
  }

  showBanner(
    title: string,
    body: string,
    opts: {
      resultLink?: string;
      primaryLabel?: string;
      onPrimary?: () => void;
      secondaryLabel?: string;
      onSecondary?: () => void;
    } = {},
  ): void {
    this.banner.innerHTML = '';
    const h = document.createElement('h2');
    h.textContent = title;
    this.banner.appendChild(h);
    const p = document.createElement('div');
    p.textContent = body;
    this.banner.appendChild(p);
    if (opts.resultLink) {
      const area = this.textarea('Result link');
      area.value = opts.resultLink;
      area.style.marginTop = '8px';
      this.banner.appendChild(area);
      const row = document.createElement('div');
      row.className = 'dg-row';
      row.style.justifyContent = 'center';
      row.appendChild(this.copyButton(() => area.value));
      this.banner.appendChild(row);
    }
    const row = document.createElement('div');
    row.className = 'dg-row';
    row.style.justifyContent = 'center';
    row.style.marginTop = '8px';
    if (opts.primaryLabel) {
      const primary = document.createElement('button');
      primary.textContent = opts.primaryLabel;
      primary.onclick = () => {
        this.hideBanner();
        opts.onPrimary?.();
      };
      row.appendChild(primary);
    }
    if (opts.secondaryLabel) {
      const secondary = document.createElement('button');
      secondary.textContent = opts.secondaryLabel;
      secondary.onclick = () => {
        this.hideBanner();
        opts.onSecondary?.();
      };
      row.appendChild(secondary);
    }
    const close = document.createElement('button');
    close.textContent = 'Close';
    close.onclick = () => this.hideBanner();
    row.appendChild(close);
    this.banner.appendChild(row);
    this.banner.style.display = 'block';
  }

  hideBanner(): void {
    this.banner.style.display = 'none';
  }

  setPossessionPrompt(text: string | null): void {
    if (!text) {
      this.possessPrompt.style.display = 'none';
      return;
    }
    this.possessPrompt.innerHTML = '';
    const p = document.createElement('div');
    p.textContent = text;
    this.possessPrompt.appendChild(p);
    const row = document.createElement('div');
    row.className = 'dg-row';
    row.style.justifyContent = 'center';
    const accept = document.createElement('button');
    accept.textContent = '👑 Possess boss (I)';
    accept.onclick = () => this.callbacks.onPossessAccept();
    const decline = document.createElement('button');
    decline.textContent = 'Decline (X)';
    decline.onclick = () => this.callbacks.onPossessDecline();
    row.append(accept, decline);
    this.possessPrompt.appendChild(row);
    this.possessPrompt.style.display = 'block';
  }

  setTouchVisible(on: boolean): void {
    const coarse =
      typeof window !== 'undefined' &&
      (window.matchMedia?.('(pointer: coarse)').matches || 'ontouchstart' in window);
    this.touchEl.classList.toggle('on', on && coarse);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.root.remove();
    this.hud.remove();
    this.banner.remove();
    this.voiceEl.remove();
    this.possessPrompt.remove();
    this.touchEl.remove();
  }
}
