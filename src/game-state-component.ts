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
  /** Continual simulation clock, in seconds (there are no turns). */
  time: { type: Types.Float32, default: 0 },
  paused: { type: Types.Boolean, default: false },
  infamy: { type: Types.Float32, default: 0 },
  rooms: { type: Types.Int32, default: 3 },
  /** Rooms currently locked against editing (occupied, or between a party and the entrance). */
  lockedRooms: { type: Types.Int32, default: 1 },
});
