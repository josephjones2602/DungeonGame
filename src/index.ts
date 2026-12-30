/**
 * Dungeon Core — entry point.
 *
 * Creates the IWSDK World (WebXR + IWER desktop emulation + locomotion +
 * grabbing), the deterministic real-time game engine, the procedural voxel
 * dungeon scene, and the in-dungeon controls. There is no external screen:
 * editing is keyboard-first (KEYMAP, carved on the rune tablet beside
 * the Core, duplicated in the tutorial alcove), and pointing manipulates
 * anything it lands on (creatures, traps, gates, rooms, discoveries, the
 * Core, the entrance, items, decorations, stations, tablet, plot drops).
 * M toggles the whole-dungeon overview cutaway (VR B/Y/thumbstick),
 * [ ] shifts the focus floor for viewing/digging, R re-rolls the dig
 * shape, B designates a boss room, N builds its stair down. Tab/G pulls
 * up the read-only stat screen. Rooms are 6m cells with 4.5m walls,
 * people are 0.65x, camera fov 55 — and the Core assembly migrates to
 * the back room (state.coreRoomId) whenever a new room is built. The
 * start is bare (Core chamber, tunnel, entrance, tutorial alcove, no
 * items); adventurer arrivals are driven by mana emission, and combining
 * only uses discovered elements. A minimal DOM bar remains only for the
 * flat-page Enter VR button and a whisper-text fallback.
 *
 * The simulation is continual: the ECS system below feeds each frame's
 * delta into engine.tick(), which fixed-steps the world (adventurers walk
 * in through the entrance, fight, flee; excavation and arrivals run on
 * timers). The engine owns all game state; scene and controls are views.
 *
 * Total Behavioral Resonance: the behavior sampler lives in
 * InWorldControls (it owns the keys, tool actions, and player rig) and
 * runs inside controls.update() each frame, calling
 * engine.observeBehavior() ~4Hz plus immediately on discrete actions.
 * Diegetic feedback lives in DungeonScene; resonant verbs are keyboard
 * Shift+1..5 in InWorldControls. No numeric resonance UI anywhere.
 */
import { createSystem, World } from '@iwsdk/core';
import projectOptions from 'virtual:iwsdk-project';
import { createGameEngine } from './game/engine.js';
import { DungeonCoreState } from './game-state-component.js';
import { DungeonScene } from './scene/dungeonScene.js';
import { InWorldControls } from './scene/inWorldControls.js';
import { DungeonAudio } from './scene/audio.js';
import { mountMinimalOverlay } from './ui/minimalOverlay.js';

const engine = createGameEngine({ seed: Date.now() & 0xffff });
const audio = new DungeonAudio();

const sceneContainer = document.getElementById('scene-container');
if (!sceneContainer) throw new Error('Missing #scene-container element');
World.create(sceneContainer, projectOptions).then((world) => {
  // One shared audio instance: the overlay mute toggle and the scene's
  // positional world cues must act on the same DungeonAudio.
  const scene = new DungeonScene(world, engine, audio);
  const controls = new InWorldControls(world, engine, {
    audio,
    onToast: (message) => scene.showToast(message),
    getCoreAnchor: () => scene.coreRoomAnchor,
    onOverviewChange: (on) => scene.setOverview(on),
  });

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
    stateEntity.setValue(
      DungeonCoreState,
      'lockedRooms',
      s.rooms.filter((r) => r.locked).length,
    );
  };
  syncState();
  engine.subscribe(syncState);

  // Continual simulation + per-frame scene/controls animation through an
  // ECS system. Delta is clamped so a backgrounded tab cannot teleport the
  // dungeon forward; the engine fixed-steps internally for determinism.
  class DungeonSceneSystem extends createSystem({}) {
    update(delta: number, time: number): void {
      // On the flat page the world still runs (it is a living dungeon);
      // only a hidden tab pauses, via the clamped delta.
      engine.tick(Math.min(delta, 0.1));
      scene.update(delta, time);
      controls.update(delta, time);
    }
  }
  world.registerSystem(DungeonSceneSystem);

  const enterXR = () => {
    audio.resume();
    if (world.xrEnabled) {
      world.launchXR();
    }
  };

  const hudRoot = document.getElementById('hud-root');
  if (hudRoot) {
    mountMinimalOverlay(hudRoot, engine, {
      onEnterXR: enterXR,
      onSpeak: () =>
        controls.noteAction('speak', ['speak', 'whisper_box'], ['intruder']),
      onCue: (cue) => {
        audio.resume();
        if (cue === 'mute') audio.setMuted(true);
        else if (cue === 'unmute') audio.setMuted(false);
        else if (cue === 'ui') audio.playCue('ui');
      },
    });
  }

  // No narrative-cue subscription here: DungeonScene already plays world
  // cues by diffing engine state/events, so a second subscription would
  // double-play them.
});
