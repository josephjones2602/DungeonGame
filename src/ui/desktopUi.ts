/**
 * Desktop HUD for the Dungeon Core: a full playable overlay that leaves the
 * 3D canvas visible (and draggable) in the centre.
 *
 * - Left panel: build menu, monster spawning, inventory/absorb.
 * - Right panel: narrative feed, quick replies, freeform speech (+ voice),
 *   combination terminal, affinity meters, monsters/intruders, event log.
 * - Header: resources, Enter VR, AI mode, comfort, mute, reset.
 * - Advance Turn sits prominent at bottom-centre; Space/N also advances.
 *
 * All game text is inserted via textContent (never innerHTML), so LLM
 * narration cannot inject markup. Re-renders on engine.subscribe while
 * preserving the speech input, combine selection, and scroll positions.
 *
 * onCue contract: this UI emits only 'ui' (clicks), 'mute' and 'unmute'.
 * World-event cues (build/spawn/absorb/…) are emitted by DungeonScene by
 * diffing state, so wiring both does not double-play.
 */
import { BUILD_OPTIONS, COMBINE_ELEMENTS, MONSTER_OPTIONS } from '../game/catalog.js';
import { STORYLETS } from '../game/data.js';
import {
  AFFINITIES,
  AFFINITY_LABELS,
  AFFINITY_THRESHOLD,
  AFFINITY_DOMINANCE,
  type ActionResult,
  type BuildOption,
  type GameEngine,
  type GameState,
  type MonsterOption,
} from '../game/types.js';
import './styles.css';

export interface DesktopUiCallbacks {
  onEnterXR: () => void;
  onComfortChange?: (mode: 'teleport' | 'smooth', snap: boolean) => void;
  onCue?: (cue: string) => void;
}

/* Minimal Web Speech API surface (not in TS DOM lib everywhere). */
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

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function humanize(outcome: string): string {
  return outcome
    .replace(/[_-]+/g, ' ')
    .trim()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function costLabel(mana: number, dp: number): string {
  const parts: string[] = [];
  if (mana > 0) parts.push(`${mana} mana`);
  if (dp > 0) parts.push(`${dp} DP`);
  return parts.length ? parts.join(' · ') : 'free';
}

type GatedOption = BuildOption | MonsterOption;

function disabledReason(state: GameState, opt: GatedOption): string | null {
  if (opt.requiresBlueprint && !state.blueprints.includes(opt.requiresBlueprint)) {
    return `Needs blueprint: ${humanize(opt.requiresBlueprint)} (absorb to learn)`;
  }
  if (opt.requiresAffinity && state.affinities[opt.requiresAffinity] < AFFINITY_THRESHOLD) {
    return `Needs awakened ${AFFINITY_LABELS[opt.requiresAffinity]} (${AFFINITY_THRESHOLD}+)`;
  }
  if (state.lockedPaths.includes(opt.affinity)) {
    return `${AFFINITY_LABELS[opt.affinity]} path is locked`;
  }
  if (state.mana < opt.manaCost) return `Not enough mana (${state.mana}/${opt.manaCost})`;
  if (state.dp < opt.dpCost) return `Not enough DP (${state.dp}/${opt.dpCost})`;
  if (state.gameOver) return 'The run has ended';
  return null;
}

export function mountDesktopUi(
  root: HTMLElement,
  engine: GameEngine,
  callbacks: DesktopUiCallbacks,
): () => void {
  let state = engine.getState();
  let muted = false;
  let pending = false;
  let resetArmedUntil = 0;
  const combineSelection = new Set<string>();

  const cue = (name: string): void => callbacks.onCue?.(name);

  /* ---------------- static skeleton ---------------- */
  const container = el('div', 'dc-root');

  const header = el('header', 'dc-header');
  const title = el('div', 'dc-title', '◆ DUNGEON CORE');
  const statsBar = el('div', 'dc-stats');
  const headerControls = el('div', 'dc-header-controls');

  const enterVrBtn = el('button', 'dc-btn dc-btn-vr', 'Enter VR');
  enterVrBtn.type = 'button';
  enterVrBtn.addEventListener('click', () => {
    cue('ui');
    callbacks.onEnterXR();
  });

  const aiToggle = el('div', 'dc-toggle');
  const aiMockBtn = el('button', 'dc-btn dc-btn-small', 'AI: Mock');
  const aiLiveBtn = el('button', 'dc-btn dc-btn-small', 'AI: Live');
  aiMockBtn.type = aiLiveBtn.type = 'button';
  aiMockBtn.title = 'Offline deterministic storyteller';
  aiLiveBtn.title = 'Live LLM storyteller (needs API key configured)';
  aiMockBtn.addEventListener('click', () => {
    cue('ui');
    engine.setAiMode('mock');
  });
  aiLiveBtn.addEventListener('click', () => {
    cue('ui');
    engine.setAiMode('live');
  });
  aiToggle.append(aiMockBtn, aiLiveBtn);

  const comfortSelect = el('select', 'dc-select');
  comfortSelect.title = 'VR locomotion comfort';
  for (const [value, label] of [
    ['teleport', 'Move: Teleport'],
    ['smooth', 'Move: Smooth'],
  ] as const) {
    const option = el('option', undefined, label);
    option.value = value;
    comfortSelect.append(option);
  }
  const snapLabel = el('label', 'dc-check');
  const snapCheckbox = el('input');
  snapCheckbox.type = 'checkbox';
  snapCheckbox.checked = true;
  snapLabel.append(snapCheckbox, document.createTextNode('Snap turn'));
  const emitComfort = (): void => {
    callbacks.onComfortChange?.(
      comfortSelect.value === 'smooth' ? 'smooth' : 'teleport',
      snapCheckbox.checked,
    );
  };
  comfortSelect.addEventListener('change', () => {
    cue('ui');
    emitComfort();
  });
  snapCheckbox.addEventListener('change', () => {
    cue('ui');
    emitComfort();
  });

  const muteBtn = el('button', 'dc-btn dc-btn-small', '🔊 Sound');
  muteBtn.type = 'button';
  muteBtn.addEventListener('click', () => {
    muted = !muted;
    muteBtn.textContent = muted ? '🔇 Muted' : '🔊 Sound';
    cue(muted ? 'mute' : 'unmute');
  });

  const resetBtn = el('button', 'dc-btn dc-btn-small dc-btn-danger', 'Reset');
  resetBtn.type = 'button';
  resetBtn.addEventListener('click', () => {
    cue('ui');
    if (Date.now() < resetArmedUntil) {
      resetArmedUntil = 0;
      resetBtn.textContent = 'Reset';
      combineSelection.clear();
      engine.reset();
      setStatus('A new dungeon stirs…');
    } else {
      resetArmedUntil = Date.now() + 3000;
      resetBtn.textContent = 'Really reset?';
      window.setTimeout(() => {
        if (Date.now() >= resetArmedUntil) resetBtn.textContent = 'Reset';
      }, 3100);
    }
  });

  headerControls.append(enterVrBtn, aiToggle, comfortSelect, snapLabel, muteBtn, resetBtn);
  header.append(title, statsBar, headerControls);

  const main = el('div', 'dc-main');
  const leftPanel = el('aside', 'dc-panel dc-panel-left');
  const centreSpacer = el('div', 'dc-centre');
  const rightPanel = el('aside', 'dc-panel dc-panel-right');

  const buildSection = section('🏗 Build');
  const spawnSection = section('👹 Spawn Monsters');
  const inventorySection = section('🎒 Inventory — absorb into the Core');
  leftPanel.append(buildSection.root, spawnSection.root, inventorySection.root);

  const narrativeSection = section('📜 The Dungeon Speaks');
  const speakSection = section('🗣 Speak to the Intruders');
  const combineSection = section('⚗ Combination Terminal');
  const affinitySection = section('🧬 Affinities');
  const monstersSection = section('👁 Your Monsters');
  const intrudersSection = section('⚔ Intruders');
  const logSection = section('🕯 Event Log');
  rightPanel.append(
    narrativeSection.root,
    speakSection.root,
    combineSection.root,
    affinitySection.root,
    monstersSection.root,
    intrudersSection.root,
    logSection.root,
  );

  // Speak controls are static so typing survives re-renders.
  const quickReplies = el('div', 'dc-quick-replies');
  const speakRow = el('div', 'dc-speak-row');
  const speakInput = el('input', 'dc-input');
  speakInput.type = 'text';
  speakInput.placeholder = 'Bluff, threaten, bargain… (Enter to speak)';
  speakInput.maxLength = 280;
  const speakBtn = el('button', 'dc-btn dc-btn-accent', 'Speak');
  speakBtn.type = 'button';
  const voiceBtn = el('button', 'dc-btn', '🎙');
  voiceBtn.type = 'button';
  voiceBtn.title = 'Voice input';
  speakRow.append(speakInput, speakBtn, voiceBtn);
  const voiceNote = el('div', 'dc-note');
  speakSection.body.append(quickReplies, speakRow, voiceNote);

  const statusBar = el('div', 'dc-status', 'You are the dungeon. Grow. Deceive. Devour.');
  const advanceBtn = el('button', 'dc-btn dc-btn-advance', '▶ Advance Turn  (Space)');
  advanceBtn.type = 'button';
  const bottomBar = el('div', 'dc-bottom');
  bottomBar.append(statusBar, advanceBtn);

  const endingBanner = el('div', 'dc-ending dc-hidden');
  const endingTitle = el('div', 'dc-ending-title');
  const endingText = el('div', 'dc-ending-text');
  const restartBtn = el('button', 'dc-btn dc-btn-accent', '↻ Begin a New Dungeon');
  restartBtn.type = 'button';
  restartBtn.addEventListener('click', () => {
    cue('ui');
    combineSelection.clear();
    engine.reset();
  });
  endingBanner.append(endingTitle, endingText, restartBtn);

  main.append(leftPanel, centreSpacer, rightPanel);
  container.append(header, main, bottomBar, endingBanner);
  root.append(container);

  function section(heading: string): { root: HTMLElement; body: HTMLElement } {
    const rootEl = el('section', 'dc-section');
    rootEl.append(el('h2', 'dc-section-title', heading));
    const body = el('div', 'dc-section-body');
    rootEl.append(body);
    return { root: rootEl, body };
  }

  function setStatus(message: string): void {
    statusBar.textContent = message;
  }

  function report(result: ActionResult): void {
    setStatus(result.message);
  }

  async function runAsync(action: () => Promise<ActionResult>): Promise<void> {
    if (pending) return;
    pending = true;
    render();
    setStatus('The dungeon considers…');
    try {
      report(await action());
    } catch {
      setStatus('The dungeon’s voice faltered. Try again.');
    } finally {
      pending = false;
      render();
    }
  }

  function submitSpeech(): void {
    const text = speakInput.value.trim();
    if (!text || pending) return;
    speakInput.value = '';
    cue('ui');
    void runAsync(() => engine.submitPlayerInput(text));
  }
  speakBtn.addEventListener('click', submitSpeech);
  speakInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      submitSpeech();
    }
    event.stopPropagation();
  });

  // Voice input (Web Speech API; Chrome/Quest Browser dependent).
  const SpeechCtor = (
    window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    }
  ).SpeechRecognition ??
    (window as unknown as { webkitSpeechRecognition?: new () => SpeechRecognitionLike })
      .webkitSpeechRecognition;
  if (SpeechCtor) {
    voiceNote.textContent = 'Voice: tap 🎙 and speak your bluff aloud.';
    let listening = false;
    voiceBtn.addEventListener('click', () => {
      if (listening) return;
      const recognition = new SpeechCtor();
      recognition.lang = 'en-US';
      recognition.interimResults = false;
      recognition.maxAlternatives = 1;
      recognition.onresult = (event) => {
        const transcript = event.results[0]?.[0]?.transcript ?? '';
        if (transcript) {
          speakInput.value = transcript;
          submitSpeech();
        }
      };
      recognition.onerror = () => {
        listening = false;
        voiceBtn.textContent = '🎙';
        setStatus('Voice input failed — type instead.');
      };
      recognition.onend = () => {
        listening = false;
        voiceBtn.textContent = '🎙';
      };
      listening = true;
      voiceBtn.textContent = '🔴';
      try {
        recognition.start();
      } catch {
        listening = false;
        voiceBtn.textContent = '🎙';
      }
    });
  } else {
    voiceBtn.disabled = true;
    voiceNote.textContent = 'Voice input is not available in this browser — type your words.';
  }

  advanceBtn.addEventListener('click', () => {
    if (pending) return;
    cue('ui');
    report(engine.advanceTurn());
  });

  const onKeyDown = (event: KeyboardEvent): void => {
    const target = event.target as HTMLElement | null;
    const typing =
      target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement ||
      target instanceof HTMLSelectElement ||
      target?.isContentEditable === true;
    if (typing || pending || event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === ' ' || event.key.toLowerCase() === 'n') {
      event.preventDefault();
      cue('ui');
      report(engine.advanceTurn());
    }
  };
  document.addEventListener('keydown', onKeyDown);

  /* ---------------- dynamic rendering ---------------- */

  function render(): void {
    renderHeader();
    renderBuild();
    renderSpawn();
    renderInventory();
    renderNarrative();
    renderQuickReplies();
    renderCombine();
    renderAffinities();
    renderMonsters();
    renderIntruders();
    renderLog();
    renderEnding();
    advanceBtn.disabled = pending || state.gameOver;
    speakBtn.disabled = pending || state.gameOver;
    speakInput.disabled = state.gameOver;
  }

  function renderHeader(): void {
    statsBar.replaceChildren();
    const chip = (label: string, value: string, className = ''): void => {
      const node = el('span', `dc-stat ${className}`);
      node.append(el('span', 'dc-stat-label', label), el('span', 'dc-stat-value', value));
      statsBar.append(node);
    };
    chip('✨ Mana', String(state.mana));
    chip('◆ DP', String(state.dp));
    chip('⚠ Threat', String(state.threat), state.threat >= 70 ? 'dc-stat-danger' : '');
    chip('☠ Infamy', String(state.infamy));
    chip('💎 Core', `${state.coreHp}/${state.coreMaxHp} · Lv${state.coreLevel}`,
      state.coreHp <= state.coreMaxHp * 0.3 ? 'dc-stat-danger' : '');
    chip('🕐 Turn', String(state.turn));
    aiMockBtn.classList.toggle('dc-btn-active', state.aiMode === 'mock');
    aiLiveBtn.classList.toggle('dc-btn-active', state.aiMode === 'live');
  }

  function optionCard(
    name: string,
    description: string,
    meta: string,
    reason: string | null,
    onClick: () => void,
  ): HTMLElement {
    const card = el('div', `dc-card${reason ? ' dc-card-disabled' : ''}`);
    const head = el('div', 'dc-card-head');
    head.append(el('span', 'dc-card-name', name), el('span', 'dc-card-meta', meta));
    card.append(head, el('div', 'dc-card-desc', description));
    if (reason) card.append(el('div', 'dc-card-reason', reason));
    const btn = el('button', 'dc-btn dc-btn-small dc-card-btn', reason ? 'Locked' : 'Do it');
    btn.type = 'button';
    btn.disabled = reason !== null;
    btn.addEventListener('click', () => {
      cue('ui');
      onClick();
    });
    card.append(btn);
    return card;
  }

  function renderBuild(): void {
    buildSection.body.replaceChildren();
    for (const opt of BUILD_OPTIONS) {
      buildSection.body.append(
        optionCard(
          opt.name,
          opt.description,
          costLabel(opt.manaCost, opt.dpCost),
          disabledReason(state, opt),
          () => report(engine.build(opt.id)),
        ),
      );
    }
    if (BUILD_OPTIONS.length === 0) {
      buildSection.body.append(el('div', 'dc-note', 'No build options yet.'));
    }
  }

  function renderSpawn(): void {
    spawnSection.body.replaceChildren();
    for (const opt of MONSTER_OPTIONS) {
      spawnSection.body.append(
        optionCard(
          opt.name,
          opt.description,
          costLabel(opt.manaCost, opt.dpCost),
          disabledReason(state, opt),
          () => report(engine.spawnMonster(opt.species)),
        ),
      );
    }
  }

  function renderInventory(): void {
    inventorySection.body.replaceChildren();
    if (state.inventory.length === 0) {
      inventorySection.body.append(
        el('div', 'dc-note', 'Empty. Loot from intruders and events lands here — or click a floating prop by the Core.'),
      );
      return;
    }
    for (const item of state.inventory) {
      const card = el('div', 'dc-card');
      const head = el('div', 'dc-card-head');
      head.append(
        el('span', 'dc-card-name', item.count > 1 ? `${item.name} ×${item.count}` : item.name),
        el('span', 'dc-card-meta', `+${item.manaValue} mana · +${item.dpValue} DP`),
      );
      card.append(head);
      if (item.tags.length) {
        card.append(el('div', 'dc-card-desc', item.tags.map(humanize).join(' · ')));
      }
      if (item.blueprint && !state.blueprints.includes(item.blueprint)) {
        card.append(el('div', 'dc-card-reason dc-card-blueprint',
          `✦ Absorbing teaches blueprint: ${humanize(item.blueprint)}`));
      }
      const btn = el('button', 'dc-btn dc-btn-small dc-card-btn', 'Absorb');
      btn.type = 'button';
      btn.disabled = state.gameOver;
      btn.addEventListener('click', () => {
        cue('ui');
        report(engine.absorbItem(item.id));
      });
      card.append(btn);
      inventorySection.body.append(card);
    }
  }

  function renderNarrative(): void {
    const body = narrativeSection.body;
    const wasAtBottom = body.scrollTop + body.clientHeight >= body.scrollHeight - 24;
    const prevScroll = body.scrollTop;
    body.replaceChildren();
    const entries = state.narrativeFeed.slice(-6);
    if (entries.length === 0) {
      body.append(el('div', 'dc-note',
        'Silence, for now. Advance a turn and someone will come knocking — they always do.'));
    }
    for (const entry of entries) {
      const block = el('article', 'dc-narrative');
      block.append(el('div', 'dc-narrative-title', `Turn ${entry.turn} — ${entry.title}`));
      if (entry.playerInput) {
        block.append(el('div', 'dc-player-line', `You whispered: “${entry.playerInput}”`));
      }
      block.append(el('p', 'dc-narration', entry.narration));
      for (const line of entry.dialogue) {
        const dialogue = el('p', 'dc-dialogue');
        dialogue.append(
          el('span', 'dc-speaker', `${line.speakerName} `),
          el('span', 'dc-emotion', `(${line.emotionalState}) `),
          document.createTextNode(`“${line.text}”`),
        );
        block.append(dialogue);
      }
      if (entry.matchedOutcome) {
        block.append(el('div', 'dc-outcome', `Outcome: ${humanize(entry.matchedOutcome)}`));
      }
      body.append(block);
    }
    body.scrollTop = wasAtBottom ? body.scrollHeight : prevScroll;
  }

  function activeOutcomes(): string[] {
    if (!state.activeStoryletId) return [];
    const storylet = STORYLETS.find((s) => s.storylet_id === state.activeStoryletId);
    return storylet ? storylet.allowed_outcomes : [];
  }

  function renderQuickReplies(): void {
    quickReplies.replaceChildren();
    const outcomes = activeOutcomes();
    if (outcomes.length === 0) {
      quickReplies.append(el('div', 'dc-note', 'No active encounter — freeform speech still works when someone is listening.'));
      return;
    }
    for (const outcome of outcomes) {
      const btn = el('button', 'dc-btn dc-btn-small dc-quick-btn', humanize(outcome));
      btn.type = 'button';
      btn.disabled = pending || state.gameOver;
      btn.addEventListener('click', () => {
        cue('ui');
        void runAsync(() => engine.quickReply(outcome));
      });
      quickReplies.append(btn);
    }
  }

  function renderCombine(): void {
    const body = combineSection.body;
    body.replaceChildren();
    body.append(el('div', 'dc-note', 'Pick 2–3 elements. Chaos is a feature. Stability is not guaranteed.'));
    const chips = el('div', 'dc-chips');
    for (const element of COMBINE_ELEMENTS) {
      const selected = combineSelection.has(element.id);
      const chip = el(
        'button',
        `dc-chip${selected ? ' dc-chip-selected' : ''}`,
        `${element.name} (${costLabel(element.manaCost, element.dpCost)})`,
      );
      chip.type = 'button';
      chip.title = element.tags.map(humanize).join(' · ');
      chip.addEventListener('click', () => {
        cue('ui');
        if (selected) combineSelection.delete(element.id);
        else if (combineSelection.size < 3) combineSelection.add(element.id);
        else setStatus('Three elements maximum — the terminal is already smoking.');
        renderCombine();
      });
      chips.append(chip);
    }
    body.append(chips);

    const chosen = COMBINE_ELEMENTS.filter((e) => combineSelection.has(e.id));
    const manaCost = chosen.reduce((sum, e) => sum + e.manaCost, 0);
    const dpCost = chosen.reduce((sum, e) => sum + e.dpCost, 0);
    const combineBtn = el(
      'button',
      'dc-btn dc-btn-accent dc-combine-btn',
      chosen.length >= 2
        ? `⚗ Combine (${costLabel(manaCost, dpCost)})`
        : '⚗ Combine (pick 2–3)',
    );
    combineBtn.type = 'button';
    combineBtn.disabled =
      chosen.length < 2 || state.mana < manaCost || state.dp < dpCost || state.gameOver;
    combineBtn.addEventListener('click', () => {
      cue('ui');
      const result = engine.combine([...combineSelection]);
      report(result);
      if (result.ok) {
        combineSelection.clear();
        renderCombine();
      }
    });
    body.append(combineBtn);
    if (chosen.length >= 2 && (state.mana < manaCost || state.dp < dpCost)) {
      body.append(el('div', 'dc-card-reason', 'Not enough resources for that combination.'));
    }

    const last = state.combinations[state.combinations.length - 1];
    if (last) {
      const card = el('div', 'dc-card dc-combo-result');
      const head = el('div', 'dc-card-head');
      head.append(
        el('span', 'dc-card-name', `✦ ${last.name}`),
        el('span', 'dc-card-meta', `stability ${last.stability}%`),
      );
      card.append(
        head,
        el('div', 'dc-card-desc', last.description),
        el('div', 'dc-card-desc', last.effect),
        el('div', 'dc-note', `${AFFINITY_LABELS[last.affinity]} · ${last.tags.map(humanize).join(' · ')}`),
      );
      body.append(card);
    }
  }

  function renderAffinities(): void {
    const body = affinitySection.body;
    body.replaceChildren();
    for (const key of AFFINITIES) {
      const value = Math.max(0, Math.min(100, state.affinities[key]));
      const locked = state.lockedPaths.includes(key);
      const row = el('div', `dc-affinity${locked ? ' dc-affinity-locked' : ''}`);
      const head = el('div', 'dc-affinity-head');
      const badge = locked
        ? '🔒 locked'
        : value >= AFFINITY_DOMINANCE
          ? '👑 dominant'
          : value >= AFFINITY_THRESHOLD
            ? '✦ awakened'
            : '';
      head.append(
        el('span', 'dc-affinity-name', AFFINITY_LABELS[key]),
        el('span', 'dc-affinity-value', `${Math.round(value)}${badge ? ` · ${badge}` : ''}`),
      );
      const track = el('div', 'dc-affinity-track');
      const fill = el('div', 'dc-affinity-fill');
      fill.style.width = `${value}%`;
      fill.dataset.affinity = key;
      const marker30 = el('div', 'dc-affinity-marker');
      marker30.style.left = `${AFFINITY_THRESHOLD}%`;
      marker30.title = `Awakens at ${AFFINITY_THRESHOLD}`;
      const marker70 = el('div', 'dc-affinity-marker dc-affinity-marker-dominant');
      marker70.style.left = `${AFFINITY_DOMINANCE}%`;
      marker70.title = `Dominates (locks its opposite) at ${AFFINITY_DOMINANCE}`;
      track.append(fill, marker30, marker70);
      row.append(head, track);
      body.append(row);
    }
    if (state.unlockedVerbs.length) {
      const verbs = el('div', 'dc-chips');
      verbs.append(el('span', 'dc-note', 'Verbs:'));
      for (const verb of state.unlockedVerbs) {
        verbs.append(el('span', 'dc-chip dc-chip-static', humanize(verb)));
      }
      body.append(verbs);
    }
    if (state.lockedPaths.length) {
      body.append(el('div', 'dc-note',
        `Locked paths: ${state.lockedPaths.map((k) => AFFINITY_LABELS[k]).join(', ')}`));
    }
  }

  function roomName(roomId: string): string {
    return state.rooms.find((r) => r.id === roomId)?.name ?? 'somewhere dark';
  }

  function renderMonsters(): void {
    const body = monstersSection.body;
    body.replaceChildren();
    const alive = state.monsters.filter((m) => m.alive);
    if (alive.length === 0) {
      body.append(el('div', 'dc-note', 'No monsters. A dungeon without teeth is just real estate.'));
      return;
    }
    for (const monster of alive) {
      const card = el('div', 'dc-card');
      const head = el('div', 'dc-card-head');
      head.append(
        el('span', 'dc-card-name',
          `${monster.boss ? '👑 ' : ''}${monster.name}`),
        el('span', 'dc-card-meta', `HP ${monster.hp}/${monster.maxHp}`),
      );
      card.append(
        head,
        el('div', 'dc-card-desc',
          `${humanize(monster.species)}${monster.stage === 2 ? ' · evolved' : ''} · ${roomName(monster.roomId)}`),
        el('div', 'dc-card-desc',
          `“${monster.quirk}” — loyalty ${monster.loyalty} · fear ${monster.fear} · deeds ${monster.deeds}`),
      );
      const btn = el('button', 'dc-btn dc-btn-small dc-card-btn',
        monster.boss || monster.stage === 2 ? 'Boss' : '👑 Promote to Boss');
      btn.type = 'button';
      btn.disabled = monster.boss || monster.stage === 2 || state.gameOver;
      btn.addEventListener('click', () => {
        cue('ui');
        report(engine.promoteBoss(monster.id));
      });
      card.append(btn);
      body.append(card);
    }
  }

  function renderIntruders(): void {
    const body = intrudersSection.body;
    body.replaceChildren();
    const alive = state.intruders.filter((i) => i.alive);
    if (alive.length === 0) {
      body.append(el('div', 'dc-note', 'No intruders inside. The silence is almost peaceful. Almost.'));
      return;
    }
    for (const intruder of alive) {
      const card = el('div', 'dc-card');
      const head = el('div', 'dc-card-head');
      head.append(
        el('span', 'dc-card-name', intruder.name),
        el('span', 'dc-card-meta', `HP ${intruder.hp}/${intruder.maxHp}`),
      );
      card.append(
        head,
        el('div', 'dc-card-desc',
          `${intruder.role} · ${roomName(intruder.roomId)} · ${intruder.emotionalState}`),
        el('div', 'dc-card-desc',
          `fear ${intruder.fear} · greed ${intruder.greed} · suspicion ${intruder.suspicion} · trust ${intruder.trust}`),
      );
      body.append(card);
    }
  }

  function renderLog(): void {
    const body = logSection.body;
    body.classList.add('dc-log');
    const wasAtBottom = body.scrollTop + body.clientHeight >= body.scrollHeight - 24;
    body.replaceChildren();
    for (const entry of state.eventLog.slice(-40)) {
      const line = el('div', `dc-log-line dc-log-${entry.kind}`);
      line.append(
        el('span', 'dc-log-turn', `T${entry.turn}`),
        document.createTextNode(entry.text),
      );
      body.append(line);
    }
    if (wasAtBottom) body.scrollTop = body.scrollHeight;
  }

  function renderEnding(): void {
    if (state.ending || state.gameOver) {
      endingBanner.classList.remove('dc-hidden');
      endingTitle.textContent = state.gameOver && state.coreHp <= 0
        ? '💀 THE CORE IS SHATTERED'
        : '✦ AN ENDING';
      endingText.textContent = state.ending ??
        'The dungeon falls silent. Somewhere, a guild clerk files the paperwork.';
      const s = state.stats;
      endingText.textContent +=
        `  ·  Turns ${state.turn} · Kills ${s.kills} · Spared ${s.spared} · Absorbed ${s.absorbed}` +
        ` · Built ${s.built} · Combos ${s.combos} · Bosses ${s.bossPromotions} · Lies ${s.liesTold}`;
    } else {
      endingBanner.classList.add('dc-hidden');
    }
  }

  render();
  emitComfort();
  const unsubscribe = engine.subscribe((next) => {
    state = next;
    render();
  });

  return () => {
    unsubscribe();
    document.removeEventListener('keydown', onKeyDown);
    container.remove();
  };
}
