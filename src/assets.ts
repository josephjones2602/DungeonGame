/**
 * Asset manifest shared by the app runtime and the IWSDK editor.
 * Deterministic and side-effect free: the diorama is built
 * procedurally by DioramaScene, so the only registered asset is
 * the bedrock floor beneath the table.
 */
import { defineAssets } from '@iwsdk/core';
import { createDungeonFloor } from './scene-assets/dungeon-floor.scene-asset.js';

export default defineAssets({
  'dungeon-floor': createDungeonFloor(),
});
