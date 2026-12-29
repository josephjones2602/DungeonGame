/**
 * Dungeon Core — entry point.
 *
 * Creates the IWSDK World (WebXR + IWER desktop emulation + locomotion +
 * grabbing), the deterministic game engine, the procedural voxel dungeon
 * scene, the desktop HUD, and the in-VR UIKitML panel. The engine owns all
 * game state; scene and UI are views over it.
 */
import { createSystem, World } from '@iwsdk/core';
import projectOptions from 'virtual:iwsdk-project';
import { createGameEngine } from './game/engine.js';
import { DungeonCoreState } from './game-state-component.js';
import { DungeonScene } from './scene/dungeonScene.js';
import { DungeonAudio } from './scene/audio.js';
import { mountDesktopUi } from './ui/desktopUi.js';
import { wireVrPanel } from './ui/vrPanel.js';

const engine = createGameEngine({ seed: Date.now() & 0xffff });
const audio = new DungeonAudio();

World.create(
  document.getElementById('scene-container') as HTMLDivElement,
  projectOptions,
).then((world) => {
  // One shared audio instance: the desktop mute toggle and the scene's
  // positional world cues must act on the same DungeonAudio.
  const scene = new DungeonScene(world, engine, audio);

  // ECS mirror of headline state for IWSDK tooling (ecs query / set-component).
  const stateEntity = world.createEntity();
  stateEntity.addComponent(DungeonCoreState);
  const syncState = () => {
    const s = engine.getState();
    stateEntity.setValue(DungeonCoreState, 'mana', s.mana);
    stateEntity.setValue(DungeonCoreState, 'dp', s.dp);
    stateEntity.setValue(DungeonCoreState, 'threat', s.threat);
    stateEntity.setValue(DungeonCoreState, 'coreHp', s.coreHp);
    stateEntity.setValue(DungeonCoreState, 'turn', s.turn);
    stateEntity.setValue(DungeonCoreState, 'infamy', s.infamy);
  };
  syncState();
  engine.subscribe(syncState);

  // Per-frame scene animation through an ECS system (no allocations here;
  // DungeonScene.update is allocation-free by contract).
  class DungeonSceneSystem extends createSystem({}) {
    update(delta: number, time: number): void {
      scene.update(delta, time);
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
    mountDesktopUi(hudRoot, engine, {
      onEnterXR: enterXR,
      onComfortChange: (mode, snapTurn) => scene.setComfort(mode, snapTurn),
      // Desktop UI emits only 'ui' | 'mute' | 'unmute' (see desktopUi.ts).
      onCue: (cue) => {
        audio.resume();
        if (cue === 'mute') audio.setMuted(true);
        else if (cue === 'unmute') audio.setMuted(false);
        else if (cue === 'ui') audio.playCue('ui');
      },
    });
  }

  wireVrPanel(world, engine, { onEnterXR: enterXR });

  // No narrative-cue subscription here: DungeonScene already plays world
  // cues (turn/ending/build/…) by diffing engine state, so a second
  // subscription would double-play them.
});
