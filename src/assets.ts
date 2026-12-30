/**
 * Asset manifest shared by the app runtime and the IWSDK editor.
 * Deterministic and side-effect free: the dungeon itself is built
 * procedurally by DungeonScene and edited through keyboard-first
 * in-world controls, so the only registered asset is the locomotion floor.
 * (The old UIKitML control panel is gone — no screen outside the dungeon.)
 */
import { defineAssets } from '@iwsdk/core';
import { createDungeonFloor } from './scene-assets/dungeon-floor.scene-asset.js';

export default defineAssets({
  'dungeon-floor': createDungeonFloor(),
});
