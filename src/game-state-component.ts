/**
 * ECS mirror of headline diorama state for IWSDK tooling.
 * The deterministic engine in src/game/diorama.ts is authoritative;
 * src/index.ts syncs this component from state snapshots.
 */
import { createComponent, Types } from '@iwsdk/core';

export const DungeonCoreState = createComponent('DungeonCoreState', {
  mana: { type: Types.Float32, default: 26 },
  coreHp: { type: Types.Float32, default: 30 },
  raidNumber: { type: Types.Int32, default: 1 },
  depth: { type: Types.Int32, default: 0 },
  reputation: { type: Types.Float32, default: 0 },
  rooms: { type: Types.Int32, default: 4 },
  phase: { type: Types.String, default: 'build' },
});
