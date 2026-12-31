/**
 * Bedrock floor prototype registered in src/assets.ts. The visible voxel
 * floor tiles are built by DungeonScene on top of this; this plane is
 * only the dark bedrock beneath. Locomotion is custom arc teleport
 * (arcTeleport.ts), so no LocomotionEnvironment is authored.
 */
import { Group, Mesh, MeshBasicMaterial, PlaneGeometry } from '@iwsdk/core';

export function createDungeonFloor(): Group {
  const group = new Group();
  const floor = new Mesh(new PlaneGeometry(60, 60), new MeshBasicMaterial({ color: 0x14101c }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -0.02;
  group.add(floor);
  return group;
}
