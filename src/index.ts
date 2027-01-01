/**
 * The Diorama Dungeon — entry point.
 *
 * You are the ancient Core spirit looking down at your dungeon as a
 * living cutaway diorama on a stone table. No walking inside it, no
 * locomotion, no HUD: BUILD with physical cards, RING THE BELL and
 * watch the party walk the previewed path, then CHOICE — feed,
 * spare, or bargain. Stationary and seated-friendly in VR; identical
 * logic with mouse/touch on desktop and mobile.
 *
 * Main mechanic: visitors cleanse raw mana into spendable mana and
 * accumulate mana poisoning; death releases a burst.
 *
 * Save v6 (localStorage, v5 migrates). A legacy in-dungeon save is detected and
 * left untouched with a plain notice + export button; the diorama
 * starts fresh. Seed links (#seed=1234) replay the same decks.
 */
import projectOptions from 'virtual:iwsdk-project';
import { createSystem, VisibilityState, World } from '@iwsdk/core';
import { choiceForRaid } from './game/content.js';
import {
  attachChoice,
  clickPressure,
  craftCards,
  createDiorama,
  type DioramaState,
  delve,
  detectLegacySave,
  inviteTourists,
  parseSave,
  personalityLabel,
  playCard,
  raidStep,
  rearrangeRoom,
  rerollHand,
  resolveChoice,
  ringBell,
  roomAt,
  SAVE_KEY_V5,
  SAVE_KEY_V6,
  type StorageLike,
  selectCard,
  serializeSave,
  setLure,
  touristStep,
  usePower,
} from './game/diorama.js';
import { DungeonCoreState } from './game-state-component.js';
import { DungeonAudio } from './scene/audio.js';
import { DioramaScene, type SceneAction } from './scene/dioramaScene.js';
import { captureWindowErrors, SessionLog } from './scene/sessionLog.js';
import { DioramaOverlay } from './ui/dioramaOverlay.js';

const storage: StorageLike = {
  getItem: (k) => {
    try {
      return window.localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  setItem: (k, v) => {
    try {
      window.localStorage.setItem(k, v);
    } catch {
      // private mode / quota: play on without persistence
    }
  },
  removeItem: (k) => {
    try {
      window.localStorage.removeItem(k);
    } catch {
      // best-effort
    }
  },
};

function seedFromHash(): number | null {
  const match = window.location.hash.match(/seed=(\d+)/);
  return match ? Number(match[1]) : null;
}

const legacyRaw = detectLegacySave(storage);
const legacyNotice = legacyRaw
  ? 'Your old in-dungeon save was found and left untouched. The diorama starts fresh — export the old save below if you want it.'
  : null;

let state: DioramaState;
const hashSeed = seedFromHash();
const saved =
  hashSeed === null
    ? (parseSave(storage.getItem(SAVE_KEY_V6)) ?? parseSave(storage.getItem(SAVE_KEY_V5)))
    : null;
if (saved) {
  state = saved;
} else {
  state = createDiorama(hashSeed ?? (Date.now() & 0xffff || 1337));
}
if (state.phase === 'choice' && state.lastOutcome && !state.choice) {
  attachChoice(state, choiceForRaid(state, state.lastOutcome));
}

let subtitle = legacyNotice ?? 'Place rooms until the glowing path joins entrance to Core.';
const log = new SessionLog();
captureWindowErrors(log, window);
log.info(`session start seed=${state.seed} phase=${state.phase}`);
const audio = new DungeonAudio();
window.addEventListener('pointerdown', () => audio.resume(), { once: true });

const sceneContainer = document.getElementById('scene-container');
if (!sceneContainer) throw new Error('Missing #scene-container element');

World.create(sceneContainer, projectOptions).then((world) => {
  const overlayRoot = document.getElementById('hud-root');
  let scene: DioramaScene;
  let overlay: DioramaOverlay | null = null;
  let raidTimer = 0;
  let touristTimer = 0;

  const stateEntity = world.createEntity();
  stateEntity.addComponent(DungeonCoreState);

  const save = (): void => storage.setItem(SAVE_KEY_V6, serializeSave(state));
  const refresh = (): void => {
    scene.refresh(state, subtitle);
    overlay?.render(state, subtitle, legacyNotice);
    stateEntity.setValue(DungeonCoreState, 'mana', state.mana);
    stateEntity.setValue(DungeonCoreState, 'coreHp', state.coreHp);
    stateEntity.setValue(DungeonCoreState, 'raidNumber', state.raidNumber);
    stateEntity.setValue(DungeonCoreState, 'depth', state.depth);
    stateEntity.setValue(DungeonCoreState, 'reputation', state.reputation);
    stateEntity.setValue(DungeonCoreState, 'rooms', state.rooms.length);
    stateEntity.setValue(DungeonCoreState, 'phase', state.phase);
  };

  const afterAction = (
    ok: boolean,
    message: string,
    cue?: Parameters<DungeonAudio['playCue']>[0],
  ): void => {
    subtitle = message;
    if (state.phase === 'choice' && state.lastOutcome && !state.choice) {
      attachChoice(state, choiceForRaid(state, state.lastOutcome));
    }
    audio.resume();
    audio.playCue(ok ? (cue ?? 'ui') : 'refuse');
    if (!ok) log.refusal('action', message);
    save();
    refresh();
  };

  const onAction = (action: SceneAction): void => {
    log.input(action.type, JSON.stringify(action).slice(0, 80));
    if (action.type === 'card') {
      if (state.selectedCard === action.index) {
        const result = selectCard(state, null);
        afterAction(result.ok, result.message);
      } else {
        const result = selectCard(state, action.index);
        afterAction(result.ok, `${result.message} Now click a glowing cell.`);
      }
    } else if (action.type === 'cell') {
      if (state.selectedCard !== null) {
        const result = playCard(state, state.selectedCard, { x: action.x, y: action.y });
        afterAction(result.ok, result.message, 'build');
        return;
      }
      if (state.pressure && state.pressure.x === action.x && state.pressure.y === action.y) {
        const result = clickPressure(state);
        afterAction(result.ok, result.message, 'absorb');
        return;
      }
      if (state.phase === 'build') {
        if (state.selectedRoom) {
          const result = rearrangeRoom(state, state.selectedRoom, { x: action.x, y: action.y });
          afterAction(result.ok, result.message, 'build');
          return;
        }
        const room = roomAt(state, action.x, action.y);
        if (room && room.kind !== 'entrance' && room.kind !== 'core') {
          state.selectedRoom = { x: action.x, y: action.y };
          subtitle = `${room.kind} picked up. Click a cell to move/swap — free between raids.`;
          save();
          refresh();
          return;
        }
      }
      subtitle = 'Pick a card from the table edge first.';
      refresh();
    } else if (action.type === 'craft') {
      const a = state.selectedCard ?? 0;
      const b = state.hand.findIndex((_, i) => i !== a);
      const result = craftCards(state, a, b);
      afterAction(result.ok, result.message, 'absorb');
    } else if (action.type === 'reroll') {
      const result = rerollHand(state);
      afterAction(result.ok, result.message, 'ui');
    } else if (action.type === 'lure') {
      const result = setLure(state, action.lure);
      afterAction(result.ok, result.message, 'ui');
    } else if (action.type === 'tourists') {
      const result = inviteTourists(state);
      afterAction(result.ok, result.message, 'party');
    } else if (action.type === 'pressure') {
      const result = clickPressure(state);
      afterAction(result.ok, result.message, 'absorb');
    } else if (action.type === 'bell') {
      const result = ringBell(state);
      raidTimer = 0;
      afterAction(
        result.ok,
        result.ok ? (state.log[state.log.length - 1] ?? result.message) : result.message,
        'horn',
      );
    } else if (action.type === 'delve') {
      const result = delve(state);
      afterAction(result.ok, result.message, 'absorb');
    } else if (action.type === 'power') {
      const result = usePower(state, action.power);
      afterAction(result.ok, state.log[state.log.length - 1] ?? result.message, 'shockwave');
    } else if (action.type === 'choice') {
      const result = resolveChoice(state, action.choice);
      afterAction(result.ok, state.log[state.log.length - 1] ?? result.message, 'objective');
    }
  };

  scene = new DioramaScene(world, onAction);
  if (overlayRoot) {
    overlay = new DioramaOverlay(overlayRoot, {
      onAction,
      onEnterXR: () => {
        audio.resume();
        if (world.xrEnabled) world.launchXR();
        else {
          subtitle = 'XR is not available in this browser — the table still works here.';
          refresh();
        }
      },
      onNewGame: () => {
        state = createDiorama(Date.now() & 0xffff || 1337);
        subtitle = 'A fresh table. Place rooms until the path glows.';
        log.info(`new game seed=${state.seed}`);
        save();
        refresh();
      },
      onShareSeed: () => {
        const url = `${window.location.origin}${window.location.pathname}#seed=${state.seed}`;
        void navigator.clipboard?.writeText(url).catch(() => undefined);
        subtitle = `Seed link copied: ${url}`;
        refresh();
      },
      onTestReport: () => {
        const summary =
          `phase=${state.phase} raid=${state.raidNumber} depth=${state.depth} cleansed=${state.mana.toFixed(1)} raw=${state.rawMana.toFixed(1)} cleansedTotal=${state.cleansedTotal} deathMana=${state.deathManaTotal} ` +
          `core=${state.coreHp}/${state.coreMaxHp} rep=${state.reputation} rooms=${state.rooms.length} ` +
          `personality=${personalityLabel(state)} seed=${state.seed}`;
        const immersive = world.visibilityState.peek() !== VisibilityState.NonImmersive;
        const text = log.formatReport(summary, immersive);
        void navigator.clipboard
          ?.writeText(text)
          .then(() => {
            subtitle = 'Test report copied — paste it to Boblin.';
            refresh();
          })
          .catch(() => {
            subtitle = 'Clipboard blocked. Report is in the console.';
            console.log(text);
            refresh();
          });
      },
      onExportLegacy: legacyRaw
        ? () => {
            const blob = new Blob([legacyRaw], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = url;
            link.download = 'dungeon-core-legacy-save.json';
            link.click();
            URL.revokeObjectURL(url);
          }
        : null,
    });
  }

  class DioramaSystem extends createSystem({}) {
    update(delta: number): void {
      const dt = Math.min(delta, 0.1);
      log.sampleFrame(dt);
      scene.update(dt);
      if (state.tourists) {
        touristTimer += dt;
        if (touristTimer >= 1.15) {
          touristTimer = 0;
          const result = touristStep(state);
          subtitle = state.log[state.log.length - 1] ?? result.message;
          save();
          refresh();
        }
      }
      if (state.phase === 'raid') {
        raidTimer += dt;
        if (raidTimer >= 1.15) {
          raidTimer = 0;
          const before = state.log.length;
          raidStep(state);
          const fresh = state.log.slice(before);
          subtitle = fresh[fresh.length - 1] ?? subtitle;
          if ((state.phase as string) === 'choice' && state.lastOutcome && !state.choice) {
            attachChoice(state, choiceForRaid(state, state.lastOutcome));
            audio.playCue('party');
          }
          if ((state.phase as string) === 'gameover') audio.playCue('ending');
          save();
          refresh();
        }
      }
    }
  }
  world.registerSystem(DioramaSystem);
  refresh();
  save();
});
