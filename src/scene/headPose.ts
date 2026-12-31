/**
 * Shared head-pose access for the IWSDK world. The typed World surface
 * does not expose player.head / camera pose objects, so scene code
 * used to repeat the same structural cast in five places; this is the
 * one place that cast lives.
 */
import type { Quaternion, Vector3, World } from '@iwsdk/core';

/** Anything that can report a world position + orientation (head/camera). */
export interface PoseObject {
  getWorldPosition(v: Vector3): Vector3;
  getWorldQuaternion(q: Quaternion): Quaternion;
}

interface WorldPoseView {
  player: { head?: PoseObject };
  camera?: PoseObject;
}

/** The player's head pose object, falling back to the camera. */
export function headObject(world: World): PoseObject | undefined {
  const view = world as unknown as WorldPoseView;
  return view.player.head ?? view.camera;
}
