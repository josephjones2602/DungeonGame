/**
 * Guest rendering: draws the host's snapshot dungeon (rooms, monsters,
 * intruders, host wisp, terrain, village) for a joined adventurer.
 * Room footprints arrive as bounding boxes, so polyomino rooms render
 * as their rectangle — a documented approximation; positions, HP, and
 * identities are exact. Rebuilt only when the room set changes;
 * creatures lerp between ~10Hz snapshots.
 */
import { Group } from '@iwsdk/core';
import { DEFAULT_SETTINGS } from '../game/settings.js';
import type { Room } from '../game/types.js';
import type { DayPhase, Season } from '../game/village.js';
import type { SnapshotMessage } from '../net/protocol.js';
import { BarrierVisual } from './barrier.js';
import { FLOOR_DROP } from './contract.js';
import { CORE_CRYSTAL_HEIGHT, CORE_WALL_STANDOFF, computeCoreMount } from './coreMount.js';
import { buildIntruderMesh, buildMonsterMesh } from './creatures.js';
import { addExperimentalDressing } from './experimental.js';
import { disposeLabelsIn, makeTextSprite } from './labels.js';
import { computeWorldBounds, type WorldBounds } from './modes.js';
import { CELL_SIZE, PEOPLE_SCALE, ROOM_SCALE } from './scale.js';
import { TerrainVisuals } from './terrainVisuals.js';
import { VillageVisuals } from './villageScene.js';
import {
  colorMaterial,
  disposeObject,
  getVoxelMaterials,
  InstanceBatch,
  voxelBox,
} from './voxel.js';
import { WispVisual } from './wisp.js';

interface GuestCreature {
  group: Group;
  signature: string;
  targetX: number;
  targetY: number;
  targetZ: number;
  phase: number;
}

export class GuestView {
  readonly group = new Group();
  private roomsGroup = new Group();
  private creatures = new Map<string, GuestCreature>();
  private village = new VillageVisuals();
  private terrain = new TerrainVisuals();
  private barrier = new BarrierVisual();
  private wisp = new WispVisual();
  private roomSignature = '';
  bounds: WorldBounds = computeWorldBounds([]);
  private labelScale = 1;

  constructor() {
    this.group.add(this.roomsGroup);
    this.group.add(this.village.group);
    this.group.add(this.terrain.group);
    this.group.add(this.barrier.group);
    this.group.add(this.wisp.group);
    this.group.visible = false;
  }

  setLabelScale(scale: number): void {
    this.labelScale = scale;
  }

  applySnapshot(snapshot: SnapshotMessage): void {
    const cells = snapshot.rooms.flatMap((room) => {
      const out: Array<{ x: number; z: number; floor: number }> = [];
      for (let x = room.x; x < room.x + room.w; x++) {
        for (let z = room.z; z < room.z + room.d; z++) {
          out.push({ x, z, floor: room.floor });
        }
      }
      return out;
    });
    this.bounds = computeWorldBounds(cells);
    this.barrier.sync(this.bounds, this.labelScale);

    const signature = snapshot.rooms
      .map((r) => `${r.id}:${r.kind}:${r.x},${r.z},${r.w}x${r.d}f${r.floor}`)
      .join(';');
    if (signature !== this.roomSignature) {
      this.roomSignature = signature;
      this.rebuildRooms(snapshot);
    }

    const seen = new Set<string>();
    for (const monster of snapshot.monsters) {
      const key = `m:${monster.id}`;
      seen.add(key);
      this.placeCreature(
        key,
        `monster:${monster.kind}:${monster.state}`,
        () => buildMonsterMesh(monster.kind as never, 1, {}),
        monster.x,
        -monster.floor * FLOOR_DROP,
        monster.z,
        monster.hp / Math.max(1, monster.maxHp),
        monster.state === 'boss' ? `👑 ${monster.kind}` : undefined,
      );
    }
    for (const intruder of snapshot.intruders) {
      const key = `i:${intruder.id}`;
      seen.add(key);
      this.placeCreature(
        key,
        `intruder:${intruder.classId}:${intruder.guest ? 'guest' : ''}`,
        () =>
          buildIntruderMesh(intruder.classId, intruder.name, {
            leader: intruder.guest,
            threatLevel: 3,
          }),
        intruder.x,
        -intruder.floor * FLOOR_DROP,
        intruder.z,
        intruder.hp / Math.max(1, intruder.maxHp),
        intruder.guest ? `🎮 ${intruder.name}` : intruder.name,
      );
    }
    for (const [key, creature] of [...this.creatures]) {
      if (!seen.has(key)) {
        this.group.remove(creature.group);
        disposeObject(creature.group);
        this.creatures.delete(key);
      }
    }

    this.wisp.setForm(snapshot.wisp.form, 1, this.labelScale);
    this.wisp.setTarget(snapshot.wisp.x, snapshot.wisp.y, snapshot.wisp.z);
    this.terrain.sync(
      snapshot.terrain.map((cell, i) => ({
        roomId: `guest-${i}`,
        x: cell.x,
        z: cell.z,
        floor: cell.floor,
        kind: cell.kind as never,
        intensity: 2 as const,
        ttl: -1,
      })),
    );
    const stage = Number.parseInt(snapshot.village.stage, 10);
    this.village.syncGuest(Number.isFinite(stage) ? stage : 1, this.labelScale);
    this.guestSky = {
      season: snapshot.village.season as Season,
      phase: snapshot.village.phase as DayPhase,
    };
    this.snapshotTime = snapshot.time;
  }

  private guestSky: { season: Season; phase: DayPhase } | undefined;
  private snapshotTime = 0;

  private rebuildRooms(snapshot: SnapshotMessage): void {
    disposeLabelsIn(this.roomsGroup);
    disposeObject(this.roomsGroup);
    this.roomsGroup.clear();
    const mats = getVoxelMaterials();
    const occupied = new Set<string>();
    for (const room of snapshot.rooms) {
      for (let x = room.x; x < room.x + room.w; x++) {
        for (let z = room.z; z < room.z + room.d; z++) {
          occupied.add(`${x},${z},${room.floor}`);
        }
      }
    }
    for (const room of snapshot.rooms) {
      const g = new Group();
      g.position.set(room.x * CELL_SIZE, -room.floor * FLOOR_DROP, room.z * CELL_SIZE);
      g.scale.setScalar(ROOM_SCALE);
      const batch = new InstanceBatch();
      const floorMat = room.kind === 'entrance' ? mats.dirt : mats.rock;
      for (let cx = 0; cx < room.w; cx++) {
        for (let cz = 0; cz < room.d; cz++) {
          const ox = cx * 4;
          const oz = cz * 4;
          for (let ix = 0; ix < 4; ix++) {
            for (let iz = 0; iz < 4; iz++) {
              batch.add(
                (ix + iz) % 2 === 0 ? floorMat : mats.rockDark,
                ox - 1.5 + ix,
                -0.25,
                oz - 1.5 + iz,
                1,
                0.5,
                1,
              );
            }
          }
          const sides: Array<[number, number]> = [
            [0, -1],
            [0, 1],
            [-1, 0],
            [1, 0],
          ];
          for (const [dx, dz] of sides) {
            const gx = room.x + cx + dx;
            const gz = room.z + cz + dz;
            if (occupied.has(`${gx},${gz},${room.floor}`)) continue;
            for (let i = 0; i < 4; i++) {
              const along = -1.5 + i;
              for (let level = 0; level < 3; level++) {
                batch.add(
                  mats.rock,
                  ox + (dx !== 0 ? dx * 1.82 : along),
                  0.5 + level,
                  oz + (dz !== 0 ? dz * 1.82 : along),
                  dx !== 0 ? 0.36 : 1,
                  1,
                  dz !== 0 ? 0.36 : 1,
                );
              }
            }
          }
        }
      }
      batch.buildInto(g);
      const fakeRoom = {
        id: room.id,
        kind: room.kind,
        floor: room.floor,
      } as Room;
      const cells: Array<{ ox: number; oz: number }> = [];
      for (let cx = 0; cx < room.w; cx++) {
        for (let cz = 0; cz < room.d; cz++) cells.push({ ox: cx * 4, oz: cz * 4 });
      }
      addExperimentalDressing(fakeRoom, g, cells);
      const label = makeTextSprite(room.kind.replace(/_/g, ' '), {
        lineHeight: 0.18,
        maxWorldWidth: 3,
        scaleFactor: this.labelScale,
      });
      label.sprite.position.set(((room.w - 1) * 4) / 2, 3.6, ((room.d - 1) * 4) / 2);
      g.add(label.sprite);
      this.roomsGroup.add(g);
      if (room.kind === 'core') {
        // Same rule as host: crystal on the wall furthest from the
        // entrance (snapshot rooms are bounding rectangles).
        const mount = computeCoreMount(
          snapshot.rooms.map((r) => ({
            id: r.id,
            kind: (r.kind === 'core' ? 'core_chamber' : r.kind) as Room['kind'],
            x: r.x,
            z: r.z,
            floor: r.floor,
            status: 'ready' as const,
            cells: Array.from({ length: r.w * r.d }, (_, i) => ({
              x: r.x + (i % r.w),
              z: r.z + Math.floor(i / r.w),
            })),
          })),
          room.id,
          -room.floor * FLOOR_DROP,
        );
        const core = new Group();
        core.position.set(
          mount?.world.x ?? room.x * CELL_SIZE,
          -room.floor * FLOOR_DROP,
          mount?.world.z ?? room.z * CELL_SIZE,
        );
        core.rotation.y = mount?.yaw ?? 0;
        core.add(voxelBox(mats.rockDark, 1.7, 3.4, 0.35, 0, 1.9, -0.12));
        core.add(voxelBox(mats.rock, 1.15, 2.5, 0.4, 0, 1.75, 0.08));
        core.add(
          voxelBox(
            colorMaterial('#7fe7ff', { basic: true }),
            0.8,
            0.8,
            0.8,
            0,
            CORE_CRYSTAL_HEIGHT,
            CORE_WALL_STANDOFF,
            Math.PI / 4,
          ),
        );
        const coreLabel = makeTextSprite('◆ CORE', {
          lineHeight: 0.24,
          maxWorldWidth: 2.6,
          scaleFactor: this.labelScale,
          depthTest: false,
        });
        coreLabel.sprite.position.set(0, 3.4, CORE_WALL_STANDOFF);
        core.add(coreLabel.sprite);
        this.roomsGroup.add(core);
      }
    }
  }

  private placeCreature(
    key: string,
    signature: string,
    build: () => Group,
    x: number,
    y: number,
    z: number,
    hpFrac: number,
    label?: string,
  ): void {
    let creature = this.creatures.get(key);
    if (!creature || creature.signature !== signature) {
      if (creature) {
        this.group.remove(creature.group);
        disposeObject(creature.group);
      }
      const group = build();
      group.scale.setScalar(group.scale.x * PEOPLE_SCALE);
      const topY = ((group.userData.topY as number) ?? 1.6) + 0.55;
      if (label) {
        const sprite = makeTextSprite(label, {
          lineHeight: 0.16,
          maxWorldWidth: 2.4,
          scaleFactor: this.labelScale,
          depthTest: false,
        });
        sprite.sprite.position.set(0, topY, 0);
        sprite.sprite.scale.multiplyScalar(1.6);
        group.add(sprite.sprite);
      }
      // HP chip: width encodes fraction (rebuilt via scale in update).
      const bar = voxelBox(
        colorMaterial('#57d977', { basic: true }),
        0.7,
        0.09,
        0.05,
        0,
        topY - 0.32,
        0,
      );
      bar.name = 'hp';
      bar.scale.setScalar(1.6);
      group.add(bar);
      group.position.set(x, y, z);
      this.group.add(group);
      creature = {
        group,
        signature,
        targetX: x,
        targetY: y,
        targetZ: z,
        phase: Math.random() * 6,
      };
      this.creatures.set(key, creature);
    }
    creature.targetX = x;
    creature.targetY = y;
    creature.targetZ = z;
    const bar = creature.group.getObjectByName('hp');
    if (bar) bar.scale.x = Math.max(0.05, hpFrac) * 1.6;
  }

  /** Own body position (for the guest camera), if present. */
  bodyPosition(guestId: string): { x: number; y: number; z: number } | null {
    const creature = this.creatures.get(`i:${guestId}`);
    if (!creature) return null;
    const p = creature.group.position;
    return { x: p.x, y: p.y, z: p.z };
  }

  update(dt: number, time: number, reducedFlashing: boolean): void {
    const k = 1 - Math.exp(-dt * 6);
    for (const creature of this.creatures.values()) {
      const p = creature.group.position;
      const dx = creature.targetX - p.x;
      const dz = creature.targetZ - p.z;
      p.x += dx * k;
      p.z += dz * k;
      p.y += (creature.targetY - p.y) * k;
      if (Math.hypot(dx, dz) > 0.05) {
        creature.group.rotation.y = Math.atan2(dx, dz);
      }
      p.y += Math.abs(Math.sin(time * 3 + creature.phase)) * 0.002;
    }
    this.wisp.update(dt, time, reducedFlashing);
    this.terrain.update(time, reducedFlashing);
    this.barrier.update(time, reducedFlashing);
    this.village.update(
      dt,
      time,
      { time: this.snapshotTime },
      { ...DEFAULT_SETTINGS, reducedFlashing },
      this.guestSky,
    );
  }

  dispose(): void {
    disposeObject(this.group);
    this.village.dispose();
    this.terrain.dispose();
    this.barrier.dispose();
    this.wisp.dispose();
  }
}
