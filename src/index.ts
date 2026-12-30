/**
 * Dungeon Core — entry point.
 *
 * Creates the IWSDK World (WebXR + IWER desktop emulation + locomotion +
 * grabbing), the deterministic real-time game engine, the procedural low-poly
 * dungeon scene, and the in-dungeon controls. Editing happens inside the
 * dungeon: keyboard-first on desktop (KEYMAP, carved on the rune tablet),
 * full controller controls in VR (thumbstick flick cycles tools, hold
 * off-hand grip for the wrist wheel — tools/verbs/elements/phrases/
 * guild/comfort), and pointing manipulates anything it lands on.
 *
 * Persistence (save.ts): settings + legacy load immediately; a saved
 * dungeon waits paused behind a Continue / New Dungeon choice so an
 * autosave can never overwrite it before the player decides. Autosave
 * runs every ~20s and on hide/unload once a choice is made; manual save
 * is P / wheel / overlay. Export/import JSON is desktop-only (file
 * download/upload); in VR the autosave + wheel Save cover persistence.
 * Corrupt saves fall back to a fresh dungeon with a notice, and the raw
 * corrupt payload is backed up under a separate key, never silently lost.
 *
 * The simulation is continual: the ECS system feeds each frame's delta
 * into engine.tick(). Total Behavioral Resonance sampling lives in
 * InWorldControls; procedural ambience (ambience.ts) starts only after a
 * user gesture (pointer down / Enter VR).
 */

import projectOptions from 'virtual:iwsdk-project';
import { createSystem, World } from '@iwsdk/core';
import { ENDINGS, type EndingId, legacyForEnding } from './game/endings.js';
import { createGameEngine, earnedLegacy } from './game/engine.js';
import {
  clearLegacy,
  clearSave,
  exportSaveJson,
  importSaveJson,
  type LegacyRecord,
  readLegacy,
  readSave,
  readSettings,
  SAVE_KEY,
  type StorageLike,
  saveSummary,
  writeLegacy,
  writeSave,
  writeSettings,
} from './game/save.js';
import { type ComfortSettings, normalizeSettings } from './game/settings.js';
import { DungeonCoreState } from './game-state-component.js';
import { DungeonAudio } from './scene/audio.js';
import { DungeonScene } from './scene/dungeonScene.js';
import { InWorldControls } from './scene/inWorldControls.js';
import { mountMinimalOverlay } from './ui/minimalOverlay.js';

/** localStorage behind a guard: private mode / quota must never crash boot. */
const storage: StorageLike = {
  getItem: (k) => {
    try {
      return window.localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  setItem: (k, v) => {
    window.localStorage.setItem(k, v);
  },
  removeItem: (k) => {
    try {
      window.localStorage.removeItem(k);
    } catch {
      // best-effort
    }
  },
};

let settings: ComfortSettings = readSettings(storage);
let legacyRecord: LegacyRecord | null = readLegacy(storage);
const saveResult = readSave(storage);
let choicePending = saveResult.ok;
let corruptNotice: string | null = null;
if (!saveResult.ok && saveResult.reason !== 'empty') {
  corruptNotice = `The saved dungeon could not be read (${saveResult.message}) A fresh dungeon begins; the unreadable save was backed up, not deleted.`;
  try {
    const raw = storage.getItem(SAVE_KEY);
    if (raw) storage.setItem(`${SAVE_KEY}.corrupt-backup`, raw);
  } catch {
    // backup is best-effort
  }
}

function legacyFromRecord(record: LegacyRecord | null) {
  if (!record || !(record.endingId in ENDINGS)) return null;
  return {
    trait: legacyForEnding(record.endingId as EndingId, null),
    scars: record.scars,
  };
}

/** Resonance scars carried to New Game+: stored scar, or half of a deep habit. */
function scarsFromState(): Record<string, number> {
  const scars: Record<string, number> = {};
  for (const [id, vector] of Object.entries(engine.getState().resonance.vectors)) {
    const carried = Math.max(vector.scar, vector.value >= 50 ? Math.floor(vector.value / 2) : 0);
    if (carried > 0) scars[id] = carried;
  }
  return scars;
}

const seed = () => Date.now() & 0xffff || 1337;
const bootLegacy = saveResult.ok ? null : legacyFromRecord(legacyRecord);
const engine = createGameEngine({
  seed: seed(),
  ...(bootLegacy ? { legacy: bootLegacy } : {}),
});
if (bootLegacy) {
  // Consumed: the trait now lives in this dungeon's state (and its save).
  clearLegacy(storage);
  legacyRecord = null;
}
if (choicePending) engine.setPaused(true);
const audio = new DungeonAudio();
audio.setMuted(settings.muted);
audio.setVolume(settings.masterVolume);

const sceneContainer = document.getElementById('scene-container');
if (!sceneContainer) throw new Error('Missing #scene-container element');
World.create(sceneContainer, projectOptions).then((world) => {
  const scene = new DungeonScene(world, engine, audio, settings);
  let lastAutosaveAt = Date.now();
  let capturedEndingId: string | null = engine.getState().endingId;

  const applySettings = (next: ComfortSettings): void => {
    settings = normalizeSettings(next);
    writeSettings(storage, settings);
    audio.setMuted(settings.muted);
    audio.setVolume(settings.masterVolume);
    scene.applySettings(settings);
    controls.setSettings(settings);
  };

  const saveNow = (manual: boolean): void => {
    if (choicePending) {
      if (manual) scene.showToast('Choose Continue or New Dungeon first — the old save waits.');
      return;
    }
    const result = writeSave(storage, engine.getState(), settings);
    lastAutosaveAt = Date.now();
    if (manual) {
      scene.showToast(result.ok ? 'The dungeon remembers. (Saved)' : result.message);
      if (result.ok) scene.playStinger('save');
    }
  };

  const controls = new InWorldControls(world, engine, {
    audio,
    settings,
    onToast: (message) => scene.showToast(message),
    getCoreAnchor: () => scene.coreRoomAnchor,
    onOverviewChange: (on) => scene.setOverview(on),
    onSettingsChange: (next) => applySettings(next),
    onSaveRequest: () => saveNow(true),
  });

  // Ending capture: write the legacy record once per ending reached.
  engine.subscribe((state) => {
    if (state.endingId && state.endingId !== capturedEndingId) {
      capturedEndingId = state.endingId;
      const trait = earnedLegacy(state);
      if (trait) {
        legacyRecord = {
          scars: scarsFromState(),
          trait: trait.id,
          traitLabel: trait.label,
          endingId: state.endingId,
          completedAt: new Date().toISOString(),
        };
        writeLegacy(storage, legacyRecord);
      }
      saveNow(false);
    }
    if (!choicePending && Date.now() - lastAutosaveAt > 20_000 && state.time > 5) {
      saveNow(false);
    }
  });
  window.addEventListener('beforeunload', () => saveNow(false));
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') saveNow(false);
  });

  if (saveResult.ok) {
    scene.showToast(
      `A saved dungeon waits, paused: ${saveSummary(saveResult.envelope)}. ` +
        'Choose Continue or New Dungeon below.',
    );
  } else if (corruptNotice) {
    scene.showToast(corruptNotice);
  } else if (bootLegacy) {
    scene.showToast(`New Game+: ${bootLegacy.trait.label} — the deep remembers.`);
  }

  // ECS mirror of headline state for IWSDK tooling (ecs query / set-component).
  const stateEntity = world.createEntity();
  stateEntity.addComponent(DungeonCoreState);
  const syncState = () => {
    const s = engine.getState();
    stateEntity.setValue(DungeonCoreState, 'mana', s.mana);
    stateEntity.setValue(DungeonCoreState, 'dp', s.dp);
    stateEntity.setValue(DungeonCoreState, 'threat', s.threat);
    stateEntity.setValue(DungeonCoreState, 'coreHp', s.coreHp);
    stateEntity.setValue(DungeonCoreState, 'time', s.time);
    stateEntity.setValue(DungeonCoreState, 'paused', s.paused);
    stateEntity.setValue(DungeonCoreState, 'infamy', s.infamy);
    stateEntity.setValue(DungeonCoreState, 'rooms', s.rooms.length);
    stateEntity.setValue(DungeonCoreState, 'lockedRooms', s.rooms.filter((r) => r.locked).length);
  };
  syncState();
  engine.subscribe(syncState);

  class DungeonSceneSystem extends createSystem({}) {
    update(delta: number, time: number): void {
      engine.tick(Math.min(delta, 0.1));
      scene.update(delta, time);
      controls.update(delta, time);
    }
  }
  world.registerSystem(DungeonSceneSystem);

  const enterXR = () => {
    scene.startAmbience();
    if (world.xrEnabled) {
      world.launchXR();
    }
  };

  const hudRoot = document.getElementById('hud-root');
  if (hudRoot) {
    mountMinimalOverlay(hudRoot, engine, {
      onEnterXR: enterXR,
      hasSave: saveResult.ok,
      saveSummary: saveResult.ok ? saveSummary(saveResult.envelope) : undefined,
      initialMuted: settings.muted,
      isMuted: () => settings.muted,
      onSpeak: () => controls.noteAction('speak', ['speak', 'whisper_box'], ['intruder']),
      onCue: (cue) => {
        scene.startAmbience();
        if (cue === 'mute') applySettings({ ...settings, muted: true });
        else if (cue === 'unmute') applySettings({ ...settings, muted: false });
        else if (cue === 'ui') audio.playCue('ui');
      },
      onContinueSave: () => {
        if (!saveResult.ok) return;
        choicePending = false;
        engine.loadState(saveResult.envelope.state);
        applySettings(saveResult.envelope.settings);
        engine.setPaused(false);
        capturedEndingId = engine.getState().endingId;
        scene.showToast(`The dungeon remembers. ${saveSummary(saveResult.envelope)}`);
        scene.playStinger('save');
      },
      onNewDungeon: () => {
        choicePending = false;
        clearSave(storage);
        capturedEndingId = null;
        engine.reset(seed());
        engine.setPaused(false);
        scene.showToast('A bare chamber, a tunnel, a seed of mana. Begin again.');
        saveNow(false);
      },
      onSave: () => saveNow(true),
      onExport: () => {
        const blob = new Blob([exportSaveJson(engine.getState(), settings)], {
          type: 'application/json',
        });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = 'dungeon-core-save.json';
        link.click();
        URL.revokeObjectURL(url);
        scene.showToast('Save exported as dungeon-core-save.json.');
      },
      onImport: (file) => {
        void file.text().then((text) => {
          const result = importSaveJson(text);
          if (!result.ok) {
            scene.showToast(`Import failed: ${result.message}`);
            return;
          }
          if (
            !window.confirm(
              `Import this dungeon (${saveSummary(result.envelope)})? It replaces the current one.`,
            )
          ) {
            return;
          }
          choicePending = false;
          engine.loadState(result.envelope.state);
          applySettings(result.envelope.settings);
          engine.setPaused(false);
          capturedEndingId = engine.getState().endingId;
          saveNow(false);
          scene.showToast(
            result.migrated
              ? 'Imported and migrated. The dungeon remembers.'
              : 'Imported. The dungeon remembers.',
          );
        });
      },
      onComfort: () => controls.cycleComfort(),
      onGuild: (action) => {
        const state = engine.getState();
        if (action === 'contract') {
          const offered = state.contracts.find((c) => c.status === 'offered');
          scene.showToast(
            offered
              ? engine.acceptContract(offered.id).message
              : 'No contract on the board. Standing and discovery bring offers.',
          );
        } else if (action === 'bribe') {
          scene.showToast(engine.guildAction('bribe', 50).message);
        } else if (action === 'impress') {
          scene.showToast(engine.guildAction('impress').message);
        } else {
          const offer = state.merchantOffers[0];
          scene.showToast(
            offer
              ? engine.merchantBuy(offer.id).message
              : 'No merchant at the entrance. Omens warn of visits.',
          );
        }
      },
      onContinueEnding: () => {
        scene.showToast(engine.continueAfterEnding().message);
        saveNow(false);
      },
      onNewGamePlus: () => {
        const trait = earnedLegacy(engine.getState()) ?? legacyFromRecord(legacyRecord)?.trait;
        if (!trait) {
          scene.showToast('No legacy earned yet. Finish a story first.');
          return;
        }
        const scars = scarsFromState();
        choicePending = false;
        clearSave(storage);
        clearLegacy(storage);
        legacyRecord = null;
        capturedEndingId = null;
        engine.reset(seed(), { trait, scars });
        engine.setPaused(false);
        scene.showToast(`New Game+: ${trait.label}. The deep remembers.`);
        saveNow(false);
      },
    });
  }
});
