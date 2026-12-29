/**
 * Asset manifest shared by the app runtime and the IWSDK editor.
 * Deterministic and side-effect free: the dungeon itself is built
 * procedurally by DungeonScene, so the only registered assets are the
 * locomotion floor and the in-VR UIKitML control panel.
 */
import { AssetType, defineAssets } from '@iwsdk/core';
import { createDungeonFloor } from './scene-assets/dungeon-floor.scene-asset.js';

const publicAssetUrl = (filePath: string): string =>
  `${import.meta.env.BASE_URL}${filePath.replace(/^\/+/u, '')}`;

export default defineAssets({
  'dungeon-floor': createDungeonFloor(),
  'dungeon-panel': {
    url: publicAssetUrl('ui/dungeon.uikitml'),
    type: AssetType.UIKitML,
    name: 'Dungeon Core Panel',
  },
});
