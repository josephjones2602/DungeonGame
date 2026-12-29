/**
 * ECS mirror of the headline game state, so the IWSDK CLI/editor tooling
 * (`ecs query`, `ecs set-component`) can read the dungeon's vitals live.
 * The deterministic engine in src/game/engine.ts remains authoritative;
 * src/index.ts syncs this component from engine snapshots.
 */
import { createComponent, Types } from '@iwsdk/core';

export const DungeonCoreState = createComponent('DungeonCoreState', {
  mana: { type: Types.Float32, default: 60 },
  dp: { type: Types.Float32, default: 25 },
  threat: { type: Types.Float32, default: 1 },
  coreHp: { type: Types.Float32, default: 100 },
  turn: { type: Types.Int32, default: 1 },
  infamy: { type: Types.Float32, default: 0 },
});
