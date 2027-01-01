/**
 * Dungeon Core — entry point.
 *
 * Creates the IWSDK World (WebXR + IWER desktop emulation; stock
 * locomotion disabled, grabbing kept), the deterministic real-time
 * game engine, the procedural voxel dungeon scene, and the in-dungeon
 * controls. No giant placards: desktop help lives in the overlay /
 * README; descriptions are a real edge HUD — bare text pinned to
 * the screen edges over a see-through background, centre clear
 * (head-locked edge sprites in VR, fixed DOM edge text on desktop).
 * Editing happens inside the dungeon: DIG ghosts glow through
 * walls, HUD hover text says what trigger will do, hold off-hand
 * grip for the watch wheel,
 * and movement is Rec Room style (hold A/X arc teleport, off-hand
 * stick walk, dominant stick turn / flick-down 180°).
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
 *
 * Expansion: the surface village grows north of the entrance, the
 * player has no avatar body (controllers/ray only), and session.ts
 * owns play modes (Dungeon / Adventurer / Raid / Host / Join), boss
 * possession, push-to-talk voice (hold T), share links (#raid= /
 * #result=), P2P multiplayer, Rec Room movement, and barrier
 * clamping. Entering VR spawns you inside the Core chamber, facing
 * the Core. A pending save
 * choice appears as a small in-world Continue / New panel in VR.
 */

import projectOptions from 'virtual:iwsdk-project';
import { createSystem, VisibilityState, World } from '@iwsdk/core';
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
import { Session } from './scene/session.js';
import { captureWindowErrors, SessionLog } from './scene/sessionLog.js';
import { mountMinimalOverlay } from './ui/minimalOverlay.js';
import { ModeOverlay } from './ui/modeOverlay.js';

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

  const saveNow = (manual: boolean, announce = true): string => {
    if (session && session.mode !== 'dungeon' && session.mode !== 'host') {
      const message = 'Saving is for your home dungeon — return to the Core first.';
      if (manual && announce) scene.showToast(message);
      return message;
    }
    if (choicePending) {
      const message = 'Choose Continue or New Dungeon first — the old save waits.';
      if (manual && announce) scene.showToast(message);
      return message;
    }
    const result = writeSave(storage, engine.getState(), settings);
    lastAutosaveAt = Date.now();
    const message = result.ok ? 'The dungeon remembers. (Saved)' : result.message;
    if (manual && announce) scene.showToast(message);
    if (manual && result.ok) scene.playStinger('save');
    return message;
  };

  let session: Session | null = null;
  const continueSave = (): void => {
    if (!saveResult.ok || !choicePending) return;
    choicePending = false;
    engine.loadState(saveResult.envelope.state);
    applySettings(saveResult.envelope.settings);
    engine.setPaused(false);
    capturedEndingId = engine.getState().endingId;
    controls.resetEditingState();
    scene.showToast(`The dungeon remembers. ${saveSummary(saveResult.envelope)}`);
    scene.playStinger('save');
  };
  const newDungeon = (): void => {
    if (!choicePending) return;
    choicePending = false;
    clearSave(storage);
    capturedEndingId = null;
    engine.reset(seed());
    engine.setPaused(false);
    controls.resetEditingState();
    scene.showToast('A bare chamber, a tunnel, a seed of mana. Begin again.');
    saveNow(false);
  };
  // Session test-report log: local only until Joseph copies it.
  const sessionLog = new SessionLog();
  sessionLog.info('session start');
  captureWindowErrors(sessionLog, window);
  const reportFallbackRef: { show?: (text: string) => void } = {};
  const controls = new InWorldControls(world, engine, {
    sessionLog,
    onReportFallback: (text) => reportFallbackRef.show?.(text),
    onObjectiveComplete: () => scene.burstObjective(),
    audio,
    settings,
    getCoreAnchor: () => scene.coreRoomAnchor,
    onOverviewChange: (on) => scene.setOverview(on),
    onSettingsChange: (next) => applySettings(next),
    onSaveRequest: () => saveNow(true, false),
    saveChoice: saveResult.ok
      ? {
          summary: saveSummary(saveResult.envelope),
          isPending: () => choicePending,
          onContinue: continueSave,
          onNew: newDungeon,
        }
      : undefined,
    getBounds: () => scene.worldBounds,
    onVoiceToggle: () => session?.voiceToggle(),
    onSessionKey: (id) => {
      if (!session) return;
      if (id === 'mode-menu') modeOverlay.togglePanel();
      else if (id === 'voice-ptt-down') session.voiceDown();
      else if (id === 'voice-ptt-up') session.voiceUp();
      else if (id === 'possess-accept') session.possessAccept();
      else if (id === 'possess-decline') session.possessDecline();
    },
  });
  // Scene descriptions (dialogue/toasts) go to the player-screen HUD.
  scene.setDescriptionSink((category, text) => controls.showDescription(category, text));

  const modeOverlay = new ModeOverlay({
    onMode: (mode) => session?.setMode(mode),
    onClass: (classId) => session?.setClass(classId),
    onHostCreate: () => void session?.hostCreate(),
    onHostAccept: (code) => void session?.hostAccept(code),
    onJoinOffer: (code) => void session?.joinOffer(code),
    onShareExport: () => session?.exportShare(),
    onChallenge: (seed, level) => session?.raidChallenge(seed, level),
    onPossessAccept: () => session?.possessAccept(),
    onPossessDecline: () => session?.possessDecline(),
    onPossessRelease: () => session?.possessRelease(),
    onVoiceDown: () => session?.voiceDown(),
    onVoiceUp: () => session?.voiceUp(),
    onChat: (text) => session?.sendChat(text),
    onExitBody: () => session?.exitBody(),
    onRespawn: () => session?.respawn(),
  });
  session = new Session({
    world,
    engine,
    scene,
    controls,
    overlay: modeOverlay,
    getSettings: () => settings,
    toast: (message) => scene.showToast(message),
    sessionLog,
  });
  // Share/result links: a raid link takes over from the save choice
  // (the home save is left untouched on disk).
  if (session.applyHashRoute(window.location.hash)) {
    choicePending = false;
    engine.setPaused(false);
    controls.resetEditingState();
  }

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
        'Choose Continue or New Dungeon below — or on the small panel in VR.',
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

  let wasImmersive = false;
  class DungeonSceneSystem extends createSystem({}) {
    update(delta: number, time: number): void {
      engine.tick(Math.min(delta, 0.1));
      scene.update(delta, time);
      controls.update(delta, time);
      session?.update(delta, time);
      const immersive = world.visibilityState.peek() !== VisibilityState.NonImmersive;
      if (immersive && !wasImmersive) session?.onEnterVr();
      wasImmersive = immersive;
    }
  }
  world.registerSystem(DungeonSceneSystem);

  const enterXR = () => {
    scene.startAmbience();
    // onEnterVr fires once on the immersive transition (system update).
    if (world.xrEnabled) {
      world.launchXR();
    }
  };

  const hudRoot = document.getElementById('hud-root');
  if (hudRoot) {
    mountMinimalOverlay(hudRoot, engine, {
      onEnterXR: enterXR,
      onUndoDig: () => controls.undoDig(),
      onTestReport: () => controls.copyTestReport(),
      reportFallbackRef,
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
      onContinueSave: continueSave,
      onNewDungeon: newDungeon,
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
          controls.resetEditingState();
          saveNow(false);
          scene.showToast(
            result.migrated
              ? 'Imported and migrated. The dungeon remembers.'
              : 'Imported. The dungeon remembers.',
          );
        });
      },
      onComfort: () => controls.cycleComfort(),
      onVoiceToggle: () => session?.voiceToggle(),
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
        controls.resetEditingState();
        scene.showToast(`New Game+: ${trait.label}. The deep remembers.`);
        saveNow(false);
      },
    });
  }
});
