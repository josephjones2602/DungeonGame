/**
 * RoomBuilder: builds one room's voxel visual (shell, ceiling, props,
 * discovery dressing, boss/stair/entrance/tutorial dressing, torches)
 * for DungeonScene. Extracted mechanically from dungeonScene.ts
 * during cleanup; the host interface exposes exactly the scene state
 * the builder reads/appends (animated flame/spinner/bubble registries
 * are getters because DungeonScene reassigns them on room removal).
 */
import {
  type Entity,
  Group,
  IcosahedronGeometry,
  Mesh,
  MeshBasicMaterial,
  type Object3D,
  PointLight,
  type World,
} from '@iwsdk/core';
import type { DiscoveryKind, GameState, Room } from '../game/types.js';
import {
  bossGateOf,
  cellKey,
  floorYOffset,
  isPermanentLock,
  lockLabelFor,
  roomCells,
  roomFloor,
} from './contract.js';
import { bossThemeColor } from './creatures.js';
import { addExperimentalDressing } from './experimental.js';
import { makeTextSprite, type TextSprite } from './labels.js';
import { TUTORIAL_STATION_LABELS, TUTORIAL_STATIONS } from './manipulation.js';
import { floorMaterialFor, wallMaterialFor } from './propBuilders.js';
import { CELL_SIZE, ROOM_SCALE } from './scale.js';
import {
  colorMaterial,
  getVoxelMaterials,
  InstanceBatch,
  mulberry32,
  phaseFor,
  type VoxelMaterialKey,
  voxelBox,
  voxelCone,
  voxelSphere,
} from './voxel.js';

export const AUTHORED_WALL_HEIGHT = 3; // authored metres; effective 4.5 after ROOM_SCALE
const MAX_POINT_LIGHTS = 5; // room lights; the Core light is the 6th

export interface RoomVisual {
  entity: Entity;
  group: Group;
  signature: string;
  lightCount: number;
  /** Ceiling beams subgroup: clipped away in overview cutaway. */
  ceiling: Group | null;
  /** Excavating only: earth mound group, scaled down as digging progresses. */
  earthGroup: Group | null;
  earthLabel: TextSprite | null;
  /** Dedicated (unshared) material pulsed in update: locked/contested trim. */
  pulseMat: MeshBasicMaterial | null;
  pulseBase: number;
}

export interface FlameVisual {
  roomId: string;
  mesh: Mesh;
  light: PointLight | null;
  phase: number;
  baseScaleY: number;
  baseIntensity: number;
}

export interface SpinnerVisual {
  roomId: string;
  obj: Object3D;
  speed: number;
}

export interface BubbleVisual {
  roomId: string;
  mesh: Mesh;
  phase: number;
  baseScale: number;
}

export interface RoomBuilderHost {
  world: World;
  rooms: Map<string, RoomVisual>;
  flames: () => FlameVisual[];
  spinners: () => SpinnerVisual[];
  bubbles: () => BubbleVisual[];
  latestState: () => GameState | null;
  baseFloor: () => number;
  overviewOn: () => boolean;
}

export class RoomBuilder {
  constructor(private readonly host: RoomBuilderHost) {}

  private lightBudgetLeft(): number {
    let used = 0;
    for (const room of this.host.rooms.values()) used += room.lightCount;
    return MAX_POINT_LIGHTS - used;
  }

  /**
   * Build one room: union shell over its footprint cells on its floor.
   * Authored at 4m per cell / 3m walls, scaled 1.5x to 6m / 4.5m;
   * extra footprint cells offset by 4 authored metres each. Group Y is
   * the floor plane (deeper floors render below). Kind props dress the
   * anchor cell; boss/stair dressing spans the footprint.
   */
  buildRoom(room: Room, cellMasks: Map<string, number>, signature: string): RoomVisual {
    const mats = getVoxelMaterials();
    const cells = roomCells(room);
    const contract = room;
    const group = new Group();
    group.position.set(
      room.x * CELL_SIZE,
      floorYOffset(roomFloor(room), this.host.baseFloor()),
      room.z * CELL_SIZE,
    );
    group.scale.setScalar(ROOM_SCALE);
    const rng = mulberry32(
      (room.x * 73856093) ^
        (room.z * 19349663) ^
        (room.kind.length * 83492791) ^
        (roomFloor(room) * 2654435761),
    );
    let lightCount = 0;
    const usedByOthers = MAX_POINT_LIGHTS - this.lightBudgetLeft();
    const wantLight = (): boolean => {
      if (lightCount + usedByOthers >= MAX_POINT_LIGHTS) return false;
      lightCount++;
      return true;
    };

    const floorMat = floorMaterialFor(room.kind, mats);
    const wallMat = wallMaterialFor(room.kind, mats);
    const batch = new InstanceBatch();
    const isEntrance = room.kind === 'entrance';

    for (const cell of cells) {
      const ox = (cell.x - room.x) * 4;
      const oz = (cell.z - room.z) * 4;
      const packed = cellMasks.get(cellKey(cell.x, cell.z)) ?? 0;
      const doorMask = packed & 15;
      const openMask = (packed >> 4) & 15;
      const isAnchor = cell.x === room.x && cell.z === room.z;

      // Floor: 4x4 one-metre tiles per cell, top surface at y=0.
      for (let ix = 0; ix < 4; ix++) {
        for (let iz = 0; iz < 4; iz++) {
          const checker = (ix + iz + cell.x + cell.z) % 2 === 0;
          batch.add(
            checker ? floorMat : mats.rockDark,
            ox - 1.5 + ix,
            -0.25,
            oz - 1.5 + iz,
            1,
            0.5,
            1,
          );
        }
      }

      // Walls per cell edge: open (same room) = no wall, door (other
      // room) = 2-wide gap + lintel + posts, solid = full wall. The
      // entrance anchor always opens north through its arch.
      const sides: Array<{ dx: number; dz: number; bit: number }> = [
        { dx: 0, dz: -1, bit: 1 },
        { dx: 0, dz: 1, bit: 2 },
        { dx: -1, dz: 0, bit: 4 },
        { dx: 1, dz: 0, bit: 8 },
      ];
      for (const side of sides) {
        if ((openMask & side.bit) !== 0) continue;
        const isArchSide = isEntrance && isAnchor && side.dz === -1;
        const door = (doorMask & side.bit) !== 0 || isArchSide;
        for (let i = 0; i < 4; i++) {
          const along = -1.5 + i;
          const isDoorCell = door && (i === 1 || i === 2);
          for (let level = 0; level < AUTHORED_WALL_HEIGHT; level++) {
            if (isDoorCell && (level < 2 || isArchSide)) continue;
            const mat = rng() < 0.14 ? mats.rockDark : wallMat;
            const x = ox + (side.dx !== 0 ? side.dx * 1.82 : along);
            const z = oz + (side.dz !== 0 ? side.dz * 1.82 : along);
            batch.add(
              mat,
              x,
              0.5 + level,
              z,
              side.dx !== 0 ? 0.36 : 1,
              1,
              side.dz !== 0 ? 0.36 : 1,
            );
          }
        }
        if (door && !isArchSide) {
          for (const post of [-1.05, 1.05]) {
            const x = ox + (side.dx !== 0 ? side.dx * 1.82 : post);
            const z = oz + (side.dz !== 0 ? side.dz * 1.82 : post);
            batch.add(mats.woodDark, x, 1, z, 0.22, 2, 0.22);
          }
        }
      }
    }
    batch.buildInto(group);

    // Ceiling beams per cell (open top otherwise). Grouped so the
    // overview cutaway can clip them; entrance stays open to sky.
    let ceiling: Group | null = null;
    if (!isEntrance) {
      ceiling = new Group();
      for (const cell of cells) {
        const ox = (cell.x - room.x) * 4;
        const oz = (cell.z - room.z) * 4;
        for (const bx of [-1.2, 0, 1.2]) {
          ceiling.add(
            voxelBox(mats.woodDark, 0.24, 0.24, 3.9, ox + bx, AUTHORED_WALL_HEIGHT + 0.12, oz),
          );
        }
      }
      ceiling.visible = !this.host.overviewOn();
      group.add(ceiling);
    }

    let earthGroup: Group | null = null;
    let earthLabel: TextSprite | null = null;
    if (room.status === 'excavating') {
      ({ earthGroup, earthLabel } = this.addExcavation(room, group, rng));
    } else {
      this.addRoomProps(room, group, rng, wantLight);
      // Experimental varied dressing: irregular clusters, hanging
      // growths, glowing veins (seeded, capped, corners/walls only).
      addExperimentalDressing(
        room,
        group,
        cells.map((cell) => ({ ox: (cell.x - room.x) * 4, oz: (cell.z - room.z) * 4 })),
      );
      // Extra footprint cells get corner pillars + rubble so big rooms
      // do not read as one dressed cell with empty wings.
      for (const cell of cells) {
        if (cell.x === room.x && cell.z === room.z) continue;
        const ox = (cell.x - room.x) * 4;
        const oz = (cell.z - room.z) * 4;
        group.add(
          voxelBox(
            mats.rockDark,
            0.4,
            AUTHORED_WALL_HEIGHT,
            0.4,
            ox - 1.5,
            AUTHORED_WALL_HEIGHT / 2,
            oz - 1.5,
          ),
        );
        group.add(
          voxelBox(
            mats.rockDark,
            0.4,
            AUTHORED_WALL_HEIGHT,
            0.4,
            ox + 1.5,
            AUTHORED_WALL_HEIGHT / 2,
            oz + 1.5,
          ),
        );
        for (let i = 0; i < 4; i++) {
          const size = 0.14 + rng() * 0.3;
          group.add(
            voxelBox(
              rng() < 0.5 ? mats.rock : mats.rockDark,
              size,
              size * 0.7,
              size,
              ox + (rng() - 0.5) * 3,
              size * 0.32,
              oz + (rng() - 0.5) * 3,
              rng() * Math.PI,
            ),
          );
        }
      }
      if (room.discovery) this.addDiscovery(room, group, rng);
      if (room.traps > 0) this.addTraps(room, group);
      if (contract.isBossRoom) this.addBossDressing(room, group, wantLight);
      if (contract.stairToFloor !== undefined) {
        this.addStairDown(room, group, contract.stairToFloor);
      }
      if (room.kind === 'stairwell') this.addStairwellProps(room, group);
    }

    // Derived edit-lock / contested trim (pulsed in update). The label
    // never says sealed-forever except for entrance/tutorial.
    let pulseMat: MeshBasicMaterial | null = null;
    let pulseBase = 0.85;
    if (room.locked) {
      pulseMat = this.addSealedTrim(group, room);
      pulseBase = 0.8;
    }
    if (room.contested) {
      pulseMat = this.addPerimeterTrim(group, '#ff2233', 1.5, 0.95);
      pulseBase = 0.95;
    }

    const entity = this.host.world.createTransformEntity(group);
    return {
      entity,
      group,
      signature,
      lightCount,
      ceiling,
      earthGroup,
      earthLabel,
      pulseMat,
      pulseBase,
    };
  }

  /** Footprint bounds in authored metres, relative to the anchor cell. */
  private footprintBounds(room: Room): {
    minX: number;
    maxX: number;
    minZ: number;
    maxZ: number;
    cx: number;
    cz: number;
  } {
    const cells = roomCells(room);
    let minX = Infinity,
      maxX = -Infinity,
      minZ = Infinity,
      maxZ = -Infinity;
    for (const cell of cells) {
      const ox = (cell.x - room.x) * 4;
      const oz = (cell.z - room.z) * 4;
      minX = Math.min(minX, ox - 2);
      maxX = Math.max(maxX, ox + 2);
      minZ = Math.min(minZ, oz - 2);
      maxZ = Math.max(maxZ, oz + 2);
    }
    return {
      minX,
      maxX,
      minZ,
      maxZ,
      cx: (minX + maxX) / 2,
      cz: (minZ + maxZ) / 2,
    };
  }

  /**
   * Boss room dressing: imposing themed banners, braziers, pillars,
   * and a glowing ring sized to the footprint. Theme colour comes
   * from bossTheme (fire/frost/fungal/gold/blood/void/...).
   */
  private addBossDressing(room: Room, group: Group, wantLight: () => boolean): void {
    const mats = getVoxelMaterials();
    const contract = room;
    const theme = bossThemeColor(contract.bossTheme);
    const b = this.footprintBounds(room);
    // Glowing ring at the footprint centre.
    const ringSize = Math.max(2.2, Math.min(b.maxX - b.minX, b.maxZ - b.minZ) * 0.62);
    group.add(
      voxelBox(
        colorMaterial(theme, { basic: true, transparent: true, opacity: 0.5 }),
        ringSize,
        0.05,
        ringSize,
        b.cx,
        0.04,
        b.cz,
        Math.PI / 4,
      ),
    );
    // Corner pillars with theme caps + banners on the north wall line.
    for (const [x, z] of [
      [b.minX + 0.45, b.minZ + 0.45],
      [b.maxX - 0.45, b.minZ + 0.45],
      [b.minX + 0.45, b.maxZ - 0.45],
      [b.maxX - 0.45, b.maxZ - 0.45],
    ] as const) {
      group.add(
        voxelBox(mats.rockDark, 0.5, AUTHORED_WALL_HEIGHT, 0.5, x, AUTHORED_WALL_HEIGHT / 2, z),
      );
      group.add(
        voxelBox(
          colorMaterial(theme, { basic: true }),
          0.56,
          0.22,
          0.56,
          x,
          AUTHORED_WALL_HEIGHT - 0.12,
          z,
        ),
      );
    }
    const bannerCount = Math.max(2, Math.min(5, roomCells(room).length));
    for (let i = 0; i < bannerCount; i++) {
      const x = b.minX + ((i + 0.5) / bannerCount) * (b.maxX - b.minX);
      group.add(voxelBox(colorMaterial(theme), 0.62, 1.7, 0.06, x, 1.95, b.minZ + 0.24));
      group.add(voxelBox(mats.gold, 0.24, 0.24, 0.07, x, 2.25, b.minZ + 0.24, Math.PI / 4));
    }
    // Braziers flanking the centre (flames via the torch system).
    this.addTorch(room, group, b.cx - ringSize * 0.62, 0.55, b.cz, wantLight, theme);
    this.addTorch(room, group, b.cx + ringSize * 0.62, 0.55, b.cz, wantLight, theme);
    const latest = this.host.latestState();
    const gate = latest ? bossGateOf(latest) : null;
    const bossName = gate?.bossRoomId === room.id && gate.bossName ? gate.bossName : null;
    const label = makeTextSprite(
      bossName
        ? `👑 BOSS — ${bossName}`
        : `👑 BOSS ROOM${contract.bossTheme ? ` · ${contract.bossTheme}` : ''}`,
      {
        lineHeight: 0.2,
        maxWorldWidth: 2.6,
        color: '#ffe9a8',
        borderColor: 'rgba(255, 184, 77, 0.8)',
        depthTest: false,
      },
    );
    label.sprite.position.set(b.cx, 3.35, b.cz);
    group.add(label.sprite);
  }

  /** Stair visual: descending steps into a dark, glowing-edged pit. */
  private addStairDown(room: Room, group: Group, toFloor: number): void {
    const mats = getVoxelMaterials();
    const b = this.footprintBounds(room);
    const sx = b.maxX - 1.15;
    const sz = b.maxZ - 1.15;
    // Pit mouth + steps sinking below the floor plane.
    group.add(voxelBox(colorMaterial('#06040c', { basic: true }), 1.7, 0.08, 1.7, sx, 0.03, sz));
    for (let i = 0; i < 6; i++) {
      group.add(
        voxelBox(
          i % 2 ? mats.rock : mats.rockDark,
          1.5 - i * 0.12,
          0.16,
          0.3,
          sx,
          -0.12 - i * 0.24,
          sz - 0.62 + i * 0.24,
        ),
      );
    }
    group.add(
      voxelBox(
        colorMaterial('#ffb84d', { basic: true, transparent: true, opacity: 0.65 }),
        1.85,
        0.06,
        1.85,
        sx,
        0.06,
        sz,
        Math.PI / 4,
      ),
    );
    for (const dx of [-0.95, 0.95]) {
      group.add(voxelBox(mats.woodDark, 0.16, 1.15, 0.16, sx + dx, 0.57, sz - 0.85));
      group.add(
        voxelBox(
          colorMaterial('#ffc46b', { basic: true }),
          0.2,
          0.26,
          0.2,
          sx + dx,
          1.25,
          sz - 0.85,
        ),
      );
    }
    const label = makeTextSprite(`⬇ STAIR TO FLOOR ${toFloor}`, {
      lineHeight: 0.17,
      maxWorldWidth: 2.0,
      color: '#ffe9b8',
      borderColor: 'rgba(255, 184, 77, 0.7)',
      depthTest: false,
    });
    label.sprite.position.set(sx, 2.15, sz);
    group.add(label.sprite);
  }

  /** Stairwell landing dressing on the lower floor. */
  private addStairwellProps(_room: Room, group: Group): void {
    const mats = getVoxelMaterials();
    // Steps rising toward the ceiling hole + lantern posts.
    for (let i = 0; i < 6; i++) {
      group.add(
        voxelBox(
          i % 2 ? mats.rock : mats.rockDark,
          1.5 - i * 0.1,
          0.2,
          0.32,
          0,
          0.14 + i * 0.3,
          0.85 - i * 0.3,
        ),
      );
    }
    group.add(
      voxelBox(
        colorMaterial('#7fe7ff', { basic: true, transparent: true, opacity: 0.35 }),
        1.8,
        0.06,
        1.8,
        0,
        AUTHORED_WALL_HEIGHT - 0.05,
        -0.6,
        Math.PI / 4,
      ),
    );
    const label = makeTextSprite('⬆ STAIRWELL', {
      lineHeight: 0.17,
      maxWorldWidth: 1.7,
      color: '#c8f4ff',
      borderColor: 'rgba(127, 231, 255, 0.65)',
      depthTest: false,
    });
    label.sprite.position.set(0, 2.6, 0);
    group.add(label.sprite);
  }

  /** Glowing floor-perimeter strips; returns the dedicated pulse material. */
  private addPerimeterTrim(
    group: Group,
    color: string,
    inset: number,
    opacity: number,
  ): MeshBasicMaterial {
    const mat = new MeshBasicMaterial({
      color,
      transparent: true,
      opacity,
      depthWrite: false,
    });
    mat.userData.owned = true;
    const len = inset * 2 + 0.14;
    group.add(voxelBox(mat, len, 0.07, 0.14, 0, 0.045, -inset));
    group.add(voxelBox(mat, len, 0.07, 0.14, 0, 0.045, inset));
    group.add(voxelBox(mat, 0.14, 0.07, len, -inset, 0.045, 0));
    group.add(voxelBox(mat, 0.14, 0.07, len, inset, 0.045, 0));
    return mat;
  }

  /**
   * Derived-lock trim: red glowing perimeter over the footprint bounds,
   * corner lock blocks, and a live label — "🔒 adventurers near" while
   * adventurers make the room uneditable (it clears when they leave or
   * go deeper), "🔒 sealed" only for entrance/tutorial. Rebuilt via
   * the room signature whenever room.locked flips.
   */
  private addSealedTrim(group: Group, room: Room): MeshBasicMaterial {
    const mats = getVoxelMaterials();
    const b = this.footprintBounds(room);
    const permanent = isPermanentLock(room);
    const mat = new MeshBasicMaterial({
      color: '#ff4455',
      transparent: true,
      opacity: 0.8,
      depthWrite: false,
    });
    mat.userData.owned = true;
    const inset = 0.28;
    const w = b.maxX - b.minX - inset * 2;
    const d = b.maxZ - b.minZ - inset * 2;
    group.add(voxelBox(mat, w, 0.07, 0.14, b.cx, 0.045, b.minZ + inset));
    group.add(voxelBox(mat, w, 0.07, 0.14, b.cx, 0.045, b.maxZ - inset));
    group.add(voxelBox(mat, 0.14, 0.07, d, b.minX + inset, 0.045, b.cz));
    group.add(voxelBox(mat, 0.14, 0.07, d, b.maxX - inset, 0.045, b.cz));
    for (const [x, z] of [
      [b.minX + 0.45, b.minZ + 0.45],
      [b.maxX - 0.45, b.minZ + 0.45],
      [b.minX + 0.45, b.maxZ - 0.45],
      [b.maxX - 0.45, b.maxZ - 0.45],
    ] as const) {
      group.add(voxelBox(mats.rockDark, 0.34, 0.72, 0.34, x, 0.36, z));
      group.add(voxelBox(mats.iron, 0.4, 0.16, 0.4, x, 0.8, z));
      group.add(
        voxelBox(
          colorMaterial('#ff4455', { basic: true }),
          0.16,
          0.22,
          0.1,
          x,
          0.52,
          z,
          Math.PI / 4,
        ),
      );
    }
    const label = makeTextSprite(lockLabelFor(room), {
      lineHeight: 0.17,
      maxWorldWidth: permanent ? 1.4 : 2.1,
      color: '#ffb3ba',
      borderColor: 'rgba(255, 68, 85, 0.65)',
      depthTest: false,
    });
    label.sprite.position.set(b.cx, 2.78, b.cz);
    group.add(label.sprite);
    return mat;
  }

  /** Player-placed traps: pressure plates + sprung spikes, count = traps. */
  private addTraps(room: Room, group: Group): void {
    const mats = getVoxelMaterials();
    const spots: ReadonlyArray<readonly [number, number]> = [
      [0, 0],
      [-0.95, -0.7],
      [0.95, 0.7],
      [0.95, -0.7],
      [-0.95, 0.7],
      [0, -1.25],
    ];
    const count = Math.min(room.traps, spots.length);
    for (let i = 0; i < count; i++) {
      const [x, z] = spots[i];
      group.add(voxelBox(mats.rockDark, 0.8, 0.09, 0.8, x, 0.05, z));
      group.add(
        voxelBox(
          colorMaterial('#d93b4d', { basic: true }),
          0.28,
          0.11,
          0.28,
          x,
          0.06,
          z,
          Math.PI / 4,
        ),
      );
      for (const [dx, dz] of [
        [-0.24, -0.24],
        [0.24, -0.24],
        [-0.24, 0.24],
        [0.24, 0.24],
      ] as const) {
        group.add(voxelCone(colorMaterial('#b9bec9'), 0.07, 0.34, x + dx, 0.17, z + dz));
      }
    }
    if (room.traps > 1) {
      const label = makeTextSprite(`⚠ ${room.traps} TRAPS`, {
        lineHeight: 0.14,
        maxWorldWidth: 1.2,
        color: '#ffd9a8',
        borderColor: 'rgba(217, 59, 77, 0.6)',
      });
      label.sprite.position.set(0, 2.45, 0);
      group.add(label.sprite);
    }
  }

  /**
   * Excavating room: an earth/rubble mound filling the cell (scaled down
   * in update as buildRemaining falls), scaffold timbers, progress label.
   */
  private addExcavation(
    room: Room,
    group: Group,
    rng: () => number,
  ): { earthGroup: Group; earthLabel: TextSprite } {
    const mats = getVoxelMaterials();
    const earthGroup = new Group();
    earthGroup.add(voxelBox(mats.dirt, 3.55, 2.4, 3.55, 0, 1.2, 0));
    earthGroup.add(voxelBox(mats.rockDark, 3.2, 0.5, 3.2, 0, 2.55, 0));
    for (let i = 0; i < 16; i++) {
      const s = 0.18 + rng() * 0.34;
      earthGroup.add(
        voxelBox(
          rng() < 0.5 ? mats.dirt : mats.rock,
          s,
          s * 0.75,
          s,
          (rng() - 0.5) * 3.1,
          2.75 + rng() * 0.25,
          (rng() - 0.5) * 3.1,
          rng() * Math.PI,
        ),
      );
    }
    const frac =
      room.buildTotal > 0 ? Math.min(1, Math.max(0, room.buildRemaining / room.buildTotal)) : 1;
    earthGroup.scale.y = 0.12 + 0.88 * frac;
    // Mound spans the whole footprint being excavated.
    const bounds = this.footprintBounds(room);
    earthGroup.scale.x = Math.max(1, (bounds.maxX - bounds.minX) / 4);
    earthGroup.scale.z = Math.max(1, (bounds.maxZ - bounds.minZ) / 4);
    earthGroup.position.set(bounds.cx, 0, bounds.cz);
    group.add(earthGroup);

    // Scaffold timbers around the dig face.
    for (const [x, z] of [
      [-1.6, -1.6],
      [1.6, -1.6],
      [-1.6, 1.6],
      [1.6, 1.6],
    ] as const) {
      group.add(voxelBox(mats.woodDark, 0.2, 3.1, 0.2, x, 1.55, z));
    }
    group.add(voxelBox(mats.woodDark, 3.5, 0.2, 0.2, 0, 3.05, -1.6));
    group.add(voxelBox(mats.woodDark, 3.5, 0.2, 0.2, 0, 3.05, 1.6));
    group.add(voxelBox(mats.wood, 1.4, 0.1, 0.5, -0.9, 1.9, 1.62));
    group.add(voxelBox(mats.wood, 1.4, 0.1, 0.5, 0.9, 1.25, 1.62));
    // A pick + lantern-ish glow cube on the scaffold.
    group.add(voxelBox(mats.wood, 0.08, 0.7, 0.08, 1.35, 2.2, 1.55, 0.5));
    group.add(
      voxelBox(colorMaterial('#ffc46b', { basic: true }), 0.18, 0.24, 0.18, -1.6, 2.7, 1.45),
    );

    const earthLabel = makeTextSprite('⛏ EXCAVATING 0%', {
      lineHeight: 0.19,
      maxWorldWidth: 2.2,
      color: '#ffe9b8',
      borderColor: 'rgba(201, 162, 39, 0.65)',
    });
    const labelBounds = this.footprintBounds(room);
    earthLabel.sprite.position.set(labelBounds.cx, 3.55, labelBounds.cz);
    group.add(earthLabel.sprite);
    return { earthGroup, earthLabel };
  }

  /**
   * The dungeon mouth: gate arch on the -z side, stairs rising out to a
   * grassy daylight backdrop. Intruders spawn at the top (pos z=-2.8 grid)
   * and walk down through here. Local -z is out of the dungeon.
   */
  private addEntranceProps(
    room: Room,
    group: Group,
    rng: () => number,
    torch: (x: number, y: number, z: number, color?: string) => void,
    wantLight: () => boolean,
    countLight: () => void,
  ): void {
    const mats = getVoxelMaterials();

    // Gate arch: rock pillars + lintel + key block over the open mouth.
    for (const x of [-1.12, 1.12]) {
      group.add(voxelBox(mats.rock, 0.44, 3.1, 0.5, x, 1.55, -1.82));
      group.add(voxelBox(mats.rockDark, 0.58, 0.3, 0.62, x, 0.15, -1.82));
      group.add(voxelBox(mats.rockDark, 0.58, 0.28, 0.62, x, 3.0, -1.82));
      group.add(voxelBox(mats.runes, 0.2, 0.5, 0.06, x, 2.2, -1.55));
    }
    group.add(voxelBox(mats.rock, 2.9, 0.5, 0.55, 0, 3.32, -1.82));
    group.add(voxelBox(mats.rockDark, 0.5, 0.72, 0.6, 0, 3.28, -1.82));
    group.add(
      voxelBox(
        colorMaterial('#7fe7ff', { basic: true }),
        0.2,
        0.2,
        0.1,
        0,
        3.28,
        -1.5,
        Math.PI / 4,
      ),
    );
    // Weathered warning sign beside the arch.
    group.add(voxelBox(mats.woodDark, 0.1, 1.1, 0.1, 1.55, 0.55, -1.5));
    group.add(voxelBox(mats.wood, 0.85, 0.42, 0.07, 1.55, 1.15, -1.5, -0.18));

    // Stairs rising out of the mouth (-z), 8 steps to daylight.
    const steps = 8;
    for (let i = 0; i < steps; i++) {
      const topY = 0.22 * (i + 1);
      const z = -2.2 - i * 0.42;
      group.add(voxelBox(i % 2 ? mats.rock : mats.rockDark, 2.1, topY, 0.46, 0, topY / 2, z));
      // Dirt/grass retaining banks flanking the stair cut.
      for (const x of [-1.55, 1.55]) {
        group.add(voxelBox(mats.dirt, 1.0, topY + 0.5, 0.46, x, (topY + 0.5) / 2, z));
        group.add(voxelBox(mats.leaf, 1.05, 0.16, 0.5, x, topY + 0.58, z));
      }
    }
    const topY = 0.22 * steps; // 1.76 at the surface

    // Grassy surface outside the mouth.
    for (let ix = -3; ix <= 3; ix++) {
      for (let iz = 0; iz < 4; iz++) {
        const z = -5.9 - iz * 1.0;
        group.add(voxelBox(mats.dirt, 1, 0.5, 1, ix, topY - 0.33, z));
        group.add(voxelBox(mats.leaf, 1, 0.18, 1, ix, topY - 0.01, z));
      }
    }
    // Voxel trees, bushes, flowers, rocks on the surface.
    const tree = (x: number, z: number, s: number): void => {
      group.add(voxelBox(mats.woodDark, 0.3 * s, 1.3 * s, 0.3 * s, x, topY + 0.65 * s, z));
      group.add(voxelBox(mats.leaf, 1.25 * s, 0.9 * s, 1.25 * s, x, topY + 1.7 * s, z));
      group.add(voxelBox(mats.leaf, 0.85 * s, 0.7 * s, 0.85 * s, x, topY + 2.35 * s, z, 0.4));
    };
    tree(-2.6, -6.6, 1.15);
    tree(2.7, -7.3, 1.35);
    tree(-1.9, -8.4, 0.95);
    tree(2.1, -6.1, 0.8);
    for (let i = 0; i < 14; i++) {
      const x = (rng() - 0.5) * 6.4;
      const z = -5.7 - rng() * 3.4;
      if (Math.abs(x) < 1.3) continue; // keep the path clear
      const flower = ['#ff8fb3', '#ffd94d', '#ffffff', '#c44dff'][i % 4];
      group.add(voxelBox(mats.leaf, 0.07, 0.24, 0.07, x, topY + 0.12, z));
      group.add(
        voxelBox(colorMaterial(flower, { basic: true }), 0.14, 0.12, 0.14, x, topY + 0.3, z),
      );
    }
    for (const [x, z, s] of [
      [-1.7, -5.6, 0.5],
      [1.8, -5.9, 0.65],
      [-3.1, -7.6, 0.8],
    ] as const) {
      group.add(voxelBox(mats.rock, s, s * 0.7, s, x, topY + s * 0.3, z, rng()));
    }

    // No painted sky plane here anymore: the surface village plateau
    // and its day/night sky backdrop stand north of the arch.

    // Sunlight spill through the mouth + torches flanking the arch inside.
    if (wantLight()) {
      countLight();
      const sun = new PointLight('#fff0c8', 16, 13, 1.6);
      sun.position.set(0, 3.1, -3.4);
      sun.castShadow = false;
      group.add(sun);
    }
    torch(-1.5, 1.5, -1.45);
    torch(1.5, 1.5, -1.45);
    // Rubble + old bones of previous visitors.
    group.add(voxelBox(mats.bone, 0.42, 0.12, 0.16, -1.25, 0.08, 0.9, 0.6));
    group.add(voxelBox(mats.bone, 0.3, 0.26, 0.28, 1.3, 0.15, 1.15, -0.4));
    void room;

    const label = makeTextSprite('☀ ENTRANCE', {
      lineHeight: 0.24,
      maxWorldWidth: 2.2,
      color: '#fff3c8',
      borderColor: 'rgba(255, 217, 77, 0.7)',
    });
    label.sprite.position.set(0, 3.95, -1.7);
    group.add(label.sprite);
  }

  /**
   * Delving discovery dressing, revealed when excavation completes.
   * Placed at corners/edges so the room centre stays walkable/readable.
   */
  private addDiscovery(room: Room, group: Group, rng: () => number): void {
    const mats = getVoxelMaterials();
    const discovery = room.discovery as DiscoveryKind;
    const rubble = (n: number): void => {
      for (let i = 0; i < n; i++) {
        const s = 0.14 + rng() * 0.3;
        group.add(
          voxelBox(
            rng() < 0.5 ? mats.rock : mats.rockDark,
            s,
            s * 0.7,
            s,
            (rng() - 0.5) * 3.1,
            s * 0.32,
            (rng() - 0.5) * 3.1,
            rng() * Math.PI,
          ),
        );
      }
    };
    const banner = (x: number, z: number, color: string): void => {
      group.add(voxelBox(colorMaterial(color), 0.55, 1.5, 0.06, x, 2, z));
      group.add(voxelBox(mats.gold, 0.2, 0.2, 0.07, x, 2.25, z, Math.PI / 4));
    };

    switch (discovery) {
      case 'minerals': {
        const cluster = (x: number, z: number, color: string, s: number): void => {
          group.add(voxelBox(mats.rockDark, 0.7 * s, 0.3 * s, 0.7 * s, x, 0.15 * s, z));
          for (const [dx, dz, h] of [
            [0, 0, 1.05],
            [0.24, 0.14, 0.7],
            [-0.22, 0.18, 0.55],
            [0.05, -0.26, 0.42],
          ] as const) {
            const shard = voxelCone(
              colorMaterial(color, { basic: true, transparent: true, opacity: 0.92 }),
              0.15 * s,
              h * s,
              x + dx * s,
              (0.25 + h / 2) * s,
              z + dz * s,
            );
            shard.rotation.z = dx * 0.7;
            group.add(shard);
          }
          const sparkle = voxelSphere(
            colorMaterial('#ffffff', { basic: true }),
            0.05,
            x,
            1.35 * s,
            z,
          );
          group.add(sparkle);
          this.host.bubbles().push({
            roomId: room.id,
            mesh: sparkle,
            phase: phaseFor(`${room.id}:mineral:${x}`),
            baseScale: 0.1,
          });
        };
        cluster(-1.25, -1.25, '#7fe7ff', 1.15);
        cluster(1.3, -1.15, '#c44dff', 0.9);
        cluster(1.25, 1.3, '#ffd94d', 0.75);
        rubble(5);
        break;
      }
      case 'ancient_ruins': {
        const column = (x: number, z: number, h: number): void => {
          group.add(voxelBox(mats.rock, 0.56, 0.24, 0.56, x, 0.12, z));
          group.add(voxelBox(mats.mossy, 0.44, h, 0.44, x, 0.24 + h / 2, z));
          group.add(voxelBox(mats.rock, 0.56, 0.2, 0.56, x, 0.34 + h, z));
        };
        column(-1.35, -1.35, 1.7);
        column(1.35, -1.35, 0.75);
        column(-1.35, 1.35, 0.4);
        // Fallen column drums.
        for (let i = 0; i < 3; i++) {
          group.add(voxelBox(mats.mossy, 0.44, 0.42, 0.44, 0.7 + i * 0.5, 0.22, 1.35, rng() * 0.8));
        }
        // Rune tablet leaning on the east wall.
        const tablet = voxelBox(mats.runes, 0.8, 1.25, 0.14, 1.5, 0.62, 0.3);
        tablet.rotation.z = -0.16;
        group.add(tablet);
        group.add(voxelBox(mats.rockDark, 0.95, 0.18, 0.4, 1.45, 0.09, 0.3));
        rubble(8);
        break;
      }
      case 'rival_dungeon': {
        banner(-1.05, -1.58, '#8a1622');
        banner(1.05, -1.58, '#8a1622');
        // Rival core shard hovering over a cracked pedestal.
        group.add(voxelBox(mats.rockDark, 0.85, 0.55, 0.85, 0, 0.28, -1.15));
        group.add(
          voxelBox(
            colorMaterial('#ff2233', { basic: true, transparent: true, opacity: 0.5 }),
            1.05,
            0.05,
            1.05,
            0,
            0.58,
            -1.15,
            Math.PI / 4,
          ),
        );
        const shardGroup = new Group();
        shardGroup.position.set(0, 1.35, -1.15);
        const shard = new Mesh(
          new IcosahedronGeometry(0.3, 0),
          colorMaterial('#ff3348', { basic: true, transparent: true, opacity: 0.9 }),
        );
        shard.scale.y = 1.5;
        shardGroup.add(shard);
        group.add(shardGroup);
        this.host.spinners().push({ roomId: room.id, obj: shardGroup, speed: 1.1 });
        rubble(6);
        break;
      }
      case 'fungal_grotto': {
        const mushroom = (x: number, z: number, s: number): void => {
          group.add(
            voxelBox(colorMaterial('#d8cfb8'), 0.16 * s, 0.5 * s, 0.16 * s, x, 0.25 * s, z),
          );
          group.add(voxelCone(mats.fungus, 0.42 * s, 0.4 * s, x, 0.68 * s, z));
          const glow = voxelSphere(
            mats.fungusGlow,
            0.09 * s,
            x + 0.18 * s,
            0.78 * s,
            z + 0.1 * s,
            0.6,
          );
          group.add(glow);
          this.host.bubbles().push({
            roomId: room.id,
            mesh: glow,
            phase: phaseFor(`${room.id}:grotto:${x}:${z}`),
            baseScale: 0.18 * s,
          });
        };
        mushroom(-1.35, -1.3, 1.35);
        mushroom(1.4, -1.2, 1.0);
        mushroom(-1.45, 1.1, 0.85);
        mushroom(1.3, 1.35, 1.2);
        mushroom(0.5, -1.55, 0.6);
        for (let i = 0; i < 12; i++) {
          group.add(
            voxelSphere(
              mats.fungusGlow,
              0.05 + rng() * 0.05,
              (rng() - 0.5) * 3.3,
              0.06,
              (rng() - 0.5) * 3.3,
              0.55,
            ),
          );
        }
        break;
      }
      case 'treasure_cache': {
        group.add(voxelCone(mats.gold, 0.72, 0.62, -1.05, 0.31, -1.1));
        group.add(voxelSphere(mats.gold, 0.42, -0.55, 0.14, -0.75, 0.45));
        group.add(voxelCone(mats.gold, 0.5, 0.45, 1.25, 0.23, 1.2));
        // The cache chest, lid ajar with light spilling out.
        group.add(voxelBox(mats.woodDark, 0.85, 0.48, 0.58, 0.95, 0.24, -1.15, -0.3));
        const lid = voxelBox(mats.wood, 0.89, 0.16, 0.62, 0.95, 0.6, -1.3, -0.3);
        lid.rotation.x = -0.5;
        group.add(lid);
        group.add(
          voxelBox(
            colorMaterial('#ffe98a', { basic: true }),
            0.7,
            0.12,
            0.44,
            0.95,
            0.5,
            -1.12,
            -0.3,
          ),
        );
        const gemColors = ['#ff4d6d', '#4dd2ff', '#7dff8a'];
        gemColors.forEach((color, i) => {
          group.add(
            voxelSphere(colorMaterial(color, { basic: true }), 0.09, -1.3 + i * 0.4, 0.12, 1.4),
          );
        });
        break;
      }
      case 'hazard': {
        // Vent grate with green gas bubbles + warning stripes.
        group.add(voxelBox(mats.iron, 1.15, 0.14, 1.15, -0.85, 0.07, -0.85));
        for (let i = 0; i < 4; i++) {
          group.add(
            voxelBox(colorMaterial('#0d0e13'), 0.95, 0.16, 0.13, -0.85, 0.08, -1.22 + i * 0.25),
          );
        }
        for (let i = 0; i < 5; i++) {
          const bubble = voxelSphere(
            colorMaterial('#7dff57', { basic: true, transparent: true, opacity: 0.65 }),
            0.13,
            -0.85 + (rng() - 0.5) * 0.7,
            0.45 + i * 0.34,
            -0.85 + (rng() - 0.5) * 0.7,
          );
          group.add(bubble);
          this.host.bubbles().push({
            roomId: room.id,
            mesh: bubble,
            phase: i * 1.3,
            baseScale: 0.26,
          });
        }
        for (let i = 0; i < 5; i++) {
          group.add(
            voxelBox(
              colorMaterial(i % 2 ? '#c9a227' : '#24222e'),
              0.5,
              0.14,
              0.05,
              -1.25 + i * 0.62,
              2.45,
              -1.6,
            ),
          );
        }
        const label = makeTextSprite('☠ HAZARD', {
          lineHeight: 0.15,
          maxWorldWidth: 1.2,
          color: '#c8ffb0',
          borderColor: 'rgba(125, 255, 87, 0.6)',
        });
        label.sprite.position.set(-0.85, 2.35, -0.85);
        group.add(label.sprite);
        rubble(4);
        break;
      }
      case 'buried_relic': {
        group.add(voxelBox(mats.rockDark, 0.9, 0.24, 0.9, 0, 0.12, -1.2));
        group.add(voxelBox(mats.rock, 0.58, 0.72, 0.58, 0, 0.6, -1.2));
        group.add(
          voxelBox(
            colorMaterial('#ffe98a', { basic: true, transparent: true, opacity: 0.45 }),
            0.95,
            0.05,
            0.95,
            0,
            0.99,
            -1.2,
            Math.PI / 4,
          ),
        );
        // The relic: a golden reliquary cross with a gem heart.
        const relic = new Group();
        relic.position.set(0, 1.45, -1.2);
        relic.add(voxelBox(mats.gold, 0.16, 0.85, 0.16, 0, 0, 0));
        relic.add(voxelBox(mats.gold, 0.55, 0.16, 0.16, 0, 0.16, 0));
        relic.add(voxelSphere(colorMaterial('#ff4d6d', { basic: true }), 0.13, 0, 0.16, 0.08));
        group.add(relic);
        this.host.spinners().push({ roomId: room.id, obj: relic, speed: 0.7 });
        rubble(6);
        break;
      }
      case 'empty': {
        rubble(11);
        break;
      }
    }
  }

  private addTorch(
    room: Room,
    group: Group,
    x: number,
    y: number,
    z: number,
    wantLight: () => boolean,
    lightColor = '#ff9a3d',
  ): void {
    const mats = getVoxelMaterials();
    group.add(voxelBox(mats.woodDark, 0.09, 0.42, 0.09, x, y, z));
    const flame = voxelCone(
      colorMaterial('#ff8c2e', { basic: true, transparent: true, opacity: 0.92 }),
      0.13,
      0.42,
      x,
      y + 0.42,
      z,
    );
    group.add(flame);
    const inner = voxelCone(colorMaterial('#ffd94d', { basic: true }), 0.07, 0.26, x, y + 0.4, z);
    group.add(inner);
    let light: PointLight | null = null;
    if (wantLight()) {
      light = new PointLight(lightColor, 7, 8.5, 1.8);
      light.position.set(x, y + 0.55, z);
      light.castShadow = false;
      group.add(light);
    }
    this.host.flames().push({
      roomId: room.id,
      mesh: flame,
      light,
      phase: phaseFor(`${room.id}:${x}:${z}`),
      baseScaleY: 0.42,
      baseIntensity: 7,
    });
  }

  /**
   * Tutorial practice alcove (kind 'tutorial', engine-owned placement):
   * warm light, banners, and six labelled stations with check-off marks
   * from state.tutorial.stations. Station clicks are wired in
   * inWorldControls (proxies at these same authored spots, scaled).
   * Authored coordinates; the room group scales them 1.5x.
   */
  private addTutorialProps(
    room: Room,
    group: Group,
    torch: (x: number, y: number, z: number, color?: string) => void,
    wantLight: () => boolean,
    countLight: () => void,
  ): void {
    const mats = getVoxelMaterials();
    const stations = this.host.latestState()?.tutorial.stations;
    // Welcoming banners + carpet + warm light.
    for (const x of [-1.1, 1.1]) {
      group.add(voxelBox(colorMaterial('#2e7d5b'), 0.6, 1.7, 0.06, x, 2.05, -1.58));
      group.add(voxelBox(mats.gold, 0.22, 0.22, 0.07, x, 2.35, -1.58, Math.PI / 4));
    }
    for (let i = 0; i < 4; i++) {
      group.add(voxelBox(colorMaterial('#2e7d5b'), 1.1, 0.05, 0.96, 0, 0.03, -1.5 + i));
    }
    if (wantLight()) {
      countLight();
      const light = new PointLight('#ffe0b8', 11, 12, 1.7);
      light.position.set(0, 2.4, 0);
      light.castShadow = false;
      group.add(light);
    }
    torch(-1.55, 1.5, -1.55, '#ffc46b');
    torch(1.55, 1.5, -1.55, '#ffc46b');
    const welcome = makeTextSprite('✦ TUTORIAL — practice here, leave anytime ✦', {
      lineHeight: 0.2,
      maxWorldWidth: 3.2,
      color: '#d8ffe9',
      borderColor: 'rgba(89, 255, 192, 0.7)',
    });
    welcome.sprite.position.set(0, 2.85, -1.2);
    group.add(welcome.sprite);

    const spots: ReadonlyArray<readonly [number, number]> = [
      [-1.2, -1.15],
      [0, -1.3],
      [1.2, -1.15],
      [-1.2, 1.15],
      [0, 1.3],
      [1.2, 1.15],
    ];
    const colors = ['#57d977', '#7fe7ff', '#d93b4d', '#ff7ad9', '#ffd94d', '#c44dff'];
    TUTORIAL_STATIONS.forEach((stationId, i) => {
      const [x, z] = spots[i];
      const done = stations?.[stationId] === true;
      group.add(voxelBox(mats.rockDark, 0.62, 0.5, 0.62, x, 0.25, z));
      group.add(voxelBox(mats.wood, 0.72, 0.12, 0.72, x, 0.56, z));
      const icon = voxelSphere(
        colorMaterial(colors[i], { basic: true, transparent: true, opacity: done ? 0.35 : 0.95 }),
        0.2,
        x,
        0.95,
        z,
      );
      group.add(icon);
      this.host.bubbles().push({
        roomId: room.id,
        mesh: icon,
        phase: i * 1.1,
        baseScale: 0.4,
      });
      if (done) {
        group.add(
          voxelBox(
            colorMaterial('#59ffc0', { basic: true }),
            0.5,
            0.08,
            0.5,
            x,
            0.66,
            z,
            Math.PI / 4,
          ),
        );
      }
      const label = makeTextSprite(`${done ? '✓' : '○'} ${TUTORIAL_STATION_LABELS[stationId]}`, {
        lineHeight: 0.15,
        maxWorldWidth: 1.9,
        color: done ? '#a8ffc9' : '#f4ecd8',
        borderColor: done ? 'rgba(89,255,192,0.7)' : 'rgba(255,217,77,0.55)',
      });
      label.sprite.position.set(x, 1.55, z);
      group.add(label.sprite);
    });
    void room;
  }

  /** Kind-specific dressing. Returns extra point lights used. */
  private addRoomProps(
    room: Room,
    group: Group,
    rng: () => number,
    wantLight: () => boolean,
  ): number {
    const mats = getVoxelMaterials();
    let lights = 0;
    const torch = (x: number, y: number, z: number, color?: string): void => {
      const before = this.host.flames().length;
      this.addTorch(room, group, x, y, z, wantLight, color);
      if (
        this.host.flames().length > before &&
        this.host.flames()[this.host.flames().length - 1].light
      )
        lights++;
    };
    const rubble = (n: number): void => {
      for (let i = 0; i < n; i++) {
        const s = 0.14 + rng() * 0.3;
        group.add(
          voxelBox(
            rng() < 0.5 ? mats.rock : mats.rockDark,
            s,
            s * 0.7,
            s,
            (rng() - 0.5) * 3.1,
            s * 0.32,
            (rng() - 0.5) * 3.1,
            rng() * Math.PI,
          ),
        );
      }
    };
    const pillars = (matKey: VoxelMaterialKey = 'rock'): void => {
      for (const [x, z] of [
        [-1.45, -1.45],
        [1.45, -1.45],
        [-1.45, 1.45],
        [1.45, 1.45],
      ] as const) {
        group.add(
          voxelBox(mats[matKey], 0.42, AUTHORED_WALL_HEIGHT, 0.42, x, AUTHORED_WALL_HEIGHT / 2, z),
        );
        group.add(voxelBox(mats.rockDark, 0.56, 0.22, 0.56, x, AUTHORED_WALL_HEIGHT - 0.1, z));
      }
    };

    if (room.kind === 'tutorial') {
      this.addTutorialProps(room, group, torch, wantLight, () => lights++);
      return lights;
    }
    switch (room.kind) {
      case 'entrance': {
        this.addEntranceProps(room, group, rng, torch, wantLight, () => lights++);
        break;
      }
      case 'core_chamber': {
        // The Core assembly itself is separate (it migrates to the back
        // room); this dressing stays with the chamber kind.
        pillars('runes');
        torch(-1.55, 1.15, -1.55);
        torch(1.55, 1.15, -1.55);
        for (const x of [-1.1, 1.1]) {
          group.add(voxelBox(colorMaterial('#5e2b6e'), 0.55, 1.5, 0.06, x, 2, -1.58));
          group.add(voxelBox(mats.gold, 0.2, 0.2, 0.07, x, 2.25, -1.58, Math.PI / 4));
        }
        break;
      }
      case 'starter_tunnel':
      case 'corridor': {
        // Timber support frames + crates + rubble.
        for (const z of [-1.2, 0.6]) {
          group.add(voxelBox(mats.woodDark, 0.22, 2.6, 0.22, -1.35, 1.3, z));
          group.add(voxelBox(mats.woodDark, 0.22, 2.6, 0.22, 1.35, 1.3, z));
          group.add(voxelBox(mats.woodDark, 3, 0.24, 0.24, 0, 2.65, z));
        }
        group.add(voxelBox(mats.wood, 0.62, 0.62, 0.62, -1.25, 0.31, 1.2, 0.3));
        group.add(voxelBox(mats.wood, 0.48, 0.48, 0.48, -1.2, 0.86, 1.25, -0.2));
        group.add(voxelBox(mats.woodDark, 0.55, 0.55, 0.55, 1.3, 0.28, -1.3, 0.5));
        rubble(7);
        torch(1.55, 1.5, 0.2);
        break;
      }
      case 'mossy_ruins': {
        for (const [x, z, h] of [
          [-1.4, -1.4, 2.2],
          [1.4, -1.4, 1.1],
          [-1.4, 1.4, 0.7],
          [1.4, 1.4, 1.8],
        ] as const) {
          group.add(voxelBox(mats.mossy, 0.45, h, 0.45, x, h / 2, z));
          group.add(voxelBox(mats.mossy, 0.5, 0.3, 0.5, x + 0.45, 0.15, z + 0.3, rng()));
        }
        // Vines: hanging leaf boxes on two walls.
        for (let i = 0; i < 26; i++) {
          const onNorth = rng() < 0.5;
          const along = (rng() - 0.5) * 3.2;
          const len = 0.3 + rng() * 1.3;
          group.add(
            voxelBox(
              mats.leaf,
              0.2,
              len,
              0.12,
              onNorth ? along : -1.58,
              AUTHORED_WALL_HEIGHT - len / 2,
              onNorth ? -1.58 : along,
            ),
          );
        }
        rubble(9);
        break;
      }
      case 'library': {
        for (const [x, z, ry] of [
          [-1.05, -1.5, 0],
          [0.15, -1.5, 0],
          [1.35, -1.5, 0],
          [-1.5, 0.4, Math.PI / 2],
          [1.5, 0.4, -Math.PI / 2],
        ] as const) {
          group.add(voxelBox(mats.woodDark, 1.1, 2.5, 0.34, x, 1.25, z, ry));
          group.add(voxelBox(mats.books, 1.0, 2.3, 0.1, x, 1.25, z, ry));
          // Offset the book face toward the room centre.
          const face = group.children[group.children.length - 1];
          if (Math.abs(x) > 1.4) face.position.x += x < 0 ? 0.16 : -0.16;
          else face.position.z += 0.16;
        }
        // Reading table + stacked books + candle.
        group.add(voxelBox(mats.wood, 1.3, 0.12, 0.8, 0, 0.78, 0.5));
        for (const [x, z] of [
          [-0.55, 0.2],
          [0.55, 0.2],
          [-0.55, 0.8],
          [0.55, 0.8],
        ] as const) {
          group.add(voxelBox(mats.woodDark, 0.12, 0.78, 0.12, x, 0.39, z));
        }
        const bookColors = ['#a63d40', '#3d6ea6', '#4d9c57'];
        bookColors.forEach((color, i) => {
          group.add(
            voxelBox(
              colorMaterial(color),
              0.4 - i * 0.05,
              0.09,
              0.3,
              -0.3,
              0.89 + i * 0.1,
              0.5,
              i * 0.25,
            ),
          );
        });
        torch(0.42, 0.86, 0.5, '#ffc46b');
        break;
      }
      case 'prison': {
        // Two barred cells along the west wall.
        for (const z of [-0.85, 0.85]) {
          group.add(voxelBox(mats.iron, 0.08, 2.4, 1.6, -0.85, 1.2, z));
          group.add(voxelBox(mats.iron, 0.85, 2.4, 0.08, -1.25, 1.2, z - 0.8));
          group.add(voxelBox(mats.iron, 0.85, 2.4, 0.08, -1.25, 1.2, z + 0.8));
          group.add(voxelBox(mats.dirt, 0.8, 0.1, 1.4, -1.25, 0.05, z)); // straw-ish floor
          group.add(voxelBox(mats.bone, 0.3, 0.12, 0.16, -1.35, 0.14, z + 0.4, 0.6)); // old bones
        }
        // Chains from the ceiling.
        for (const [x, z] of [
          [0.8, -1.2],
          [1.2, 0.9],
        ] as const) {
          for (let i = 0; i < 5; i++) {
            group.add(
              voxelBox(colorMaterial('#33383f'), 0.09, 0.16, 0.09, x, 2.85 - i * 0.18, z, i * 0.6),
            );
          }
        }
        torch(1.55, 1.6, -0.4);
        rubble(4);
        break;
      }
      case 'fungal_cavern': {
        const mushroom = (x: number, z: number, s: number): void => {
          group.add(
            voxelBox(colorMaterial('#d8cfb8'), 0.16 * s, 0.5 * s, 0.16 * s, x, 0.25 * s, z),
          );
          const cap = voxelCone(mats.fungus, 0.42 * s, 0.4 * s, x, 0.68 * s, z);
          group.add(cap);
          const glow = voxelSphere(
            mats.fungusGlow,
            0.09 * s,
            x + 0.18 * s,
            0.78 * s,
            z + 0.1 * s,
            0.6,
          );
          group.add(glow);
          this.host.bubbles().push({
            roomId: room.id,
            mesh: glow,
            phase: phaseFor(`${room.id}:${x}:${z}`),
            baseScale: 0.18 * s,
          });
        };
        mushroom(-1.3, -1.25, 1.5);
        mushroom(1.35, -1.1, 1.15);
        mushroom(-1.45, 0.9, 0.9);
        mushroom(1.2, 1.3, 1.3);
        mushroom(0.4, -1.5, 0.7);
        mushroom(-0.7, 1.5, 0.65);
        for (let i = 0; i < 14; i++) {
          group.add(
            voxelSphere(
              mats.fungusGlow,
              0.05 + rng() * 0.05,
              (rng() - 0.5) * 3.3,
              0.06,
              (rng() - 0.5) * 3.3,
              0.55,
            ),
          );
        }
        if (wantLight()) {
          lights++;
          const light = new PointLight('#3fe8a8', 8, 9, 1.8);
          light.position.set(0, 1.8, 0);
          light.castShadow = false;
          group.add(light);
        }
        break;
      }
      case 'torchlit_hall': {
        pillars('torchRock');
        // Red carpet down the middle.
        for (let i = 0; i < 4; i++) {
          group.add(voxelBox(colorMaterial('#7a2436'), 1.1, 0.05, 0.96, 0, 0.03, -1.5 + i));
          group.add(voxelBox(mats.gold, 1.16, 0.03, 0.08, 0, 0.02, -1.02 + i));
        }
        torch(-1.58, 1.7, -0.8);
        torch(1.58, 1.7, -0.8);
        torch(-1.58, 1.7, 0.8);
        torch(1.58, 1.7, 0.8);
        for (const x of [-0.9, 0.9]) {
          group.add(voxelBox(colorMaterial('#7a2436'), 0.6, 1.6, 0.06, x, 1.95, -1.58));
        }
        break;
      }
      case 'treasure_vault': {
        const pile = (x: number, z: number, s: number): void => {
          group.add(voxelCone(mats.gold, 0.55 * s, 0.5 * s, x, 0.25 * s, z));
          group.add(voxelSphere(mats.gold, 0.34 * s, x + 0.3 * s, 0.1, z + 0.2 * s, 0.45));
        };
        pile(-1.15, -1.15, 1.25);
        pile(1.2, -1.2, 1);
        pile(-1.25, 1.15, 0.9);
        pile(0.2, -1.45, 0.8);
        // Chests with gems.
        for (const [x, z, ry] of [
          [1.25, 1.1, -0.4],
          [0.9, 0.2, 0.3],
        ] as const) {
          group.add(voxelBox(mats.woodDark, 0.72, 0.42, 0.5, x, 0.21, z, ry));
          group.add(voxelBox(mats.gold, 0.76, 0.12, 0.54, x, 0.48, z, ry));
        }
        const gemColors = ['#ff4d6d', '#4dd2ff', '#7dff8a', '#c44dff'];
        gemColors.forEach((color, i) => {
          group.add(
            voxelSphere(
              colorMaterial(color, { basic: true }),
              0.09,
              -0.9 + i * 0.55,
              0.12,
              1.45 - (i % 2) * 0.3,
            ),
          );
        });
        torch(0, 1.9, -1.58, '#ffc46b');
        break;
      }
      case 'trap_room': {
        // Pressure plates with rune centres.
        for (const [x, z] of [
          [-0.8, -0.6],
          [0.7, 0.1],
          [-0.2, 1.0],
          [1.0, -1.1],
        ] as const) {
          group.add(voxelBox(mats.rockDark, 0.85, 0.09, 0.85, x, 0.05, z));
          group.add(
            voxelBox(
              colorMaterial('#d93b4d', { basic: true }),
              0.3,
              0.11,
              0.3,
              x,
              0.06,
              z,
              Math.PI / 4,
            ),
          );
        }
        // Spike strips (some sprung).
        for (let row = 0; row < 2; row++) {
          for (let i = 0; i < 6; i++) {
            const sprung = rng() < 0.55;
            const spike = voxelCone(
              colorMaterial('#b9bec9'),
              0.09,
              sprung ? 0.55 : 0.16,
              -1.35 + i * 0.54,
              (sprung ? 0.55 : 0.16) / 2,
              row === 0 ? -1.45 : 1.5,
            );
            group.add(spike);
          }
        }
        // Dart holes + warning stripes.
        for (let i = 0; i < 5; i++) {
          group.add(
            voxelBox(colorMaterial('#0d0e13'), 0.16, 0.16, 0.06, -1.2 + i * 0.6, 1.5, -1.6),
          );
          group.add(
            voxelBox(
              colorMaterial(i % 2 ? '#c9a227' : '#24222e'),
              0.5,
              0.14,
              0.05,
              -1.25 + i * 0.62,
              2.45,
              -1.6,
            ),
          );
        }
        torch(1.58, 1.8, 1.2, '#ff7a4d');
        break;
      }
      case 'spawner_den': {
        // Nest ring of dirt/wood with eggs.
        for (let i = 0; i < 10; i++) {
          const a = (i / 10) * Math.PI * 2;
          group.add(
            voxelBox(
              i % 2 ? mats.dirt : mats.woodDark,
              0.42,
              0.34,
              0.3,
              Math.cos(a) * 0.95,
              0.17,
              Math.sin(a) * 0.95,
              -a,
            ),
          );
        }
        for (const [x, z, s] of [
          [-0.3, -0.2, 0.3],
          [0.28, 0.12, 0.36],
          [0, 0.42, 0.26],
          [-0.05, -0.45, 0.24],
        ] as const) {
          group.add(voxelSphere(mats.bone, s, x, s * 0.8, z, 1.25));
          group.add(voxelSphere(mats.fungusGlow, s * 0.35, x + s * 0.4, s * 1.5, z, 0.6));
        }
        group.add(voxelBox(mats.bone, 0.5, 0.1, 0.14, -1.3, 0.08, 1.2, 0.7));
        group.add(voxelBox(mats.bone, 0.4, 0.1, 0.14, 1.35, 0.08, -1.1, -0.4));
        rubble(5);
        break;
      }
      case 'locked_gate': {
        // Heavy barred gate across the north side + padlock.
        group.add(voxelBox(mats.iron, 2.3, 2.6, 0.12, 0, 1.3, -1.55));
        group.add(voxelBox(mats.woodDark, 2.5, 0.3, 0.2, 0, 2.72, -1.55));
        group.add(voxelBox(mats.woodDark, 0.3, 2.9, 0.24, -1.3, 1.45, -1.55));
        group.add(voxelBox(mats.woodDark, 0.3, 2.9, 0.24, 1.3, 1.45, -1.55));
        group.add(voxelBox(mats.gold, 0.34, 0.42, 0.18, 0, 1.25, -1.42));
        group.add(voxelBox(colorMaterial('#24222e'), 0.12, 0.18, 0.2, 0, 1.28, -1.42));
        for (const x of [-0.8, 0.8]) {
          group.add(voxelBox(mats.runes, 0.4, 0.4, 0.06, x, 2.1, -1.46));
        }
        torch(-1.58, 1.7, 0.6);
        torch(1.58, 1.7, 0.6);
        rubble(4);
        break;
      }
      case 'alchemy_lab': {
        // Workbench with bubbling flasks.
        group.add(voxelBox(mats.wood, 2.2, 0.12, 0.85, 0, 0.85, -1.15));
        for (const x of [-1, 1])
          group.add(voxelBox(mats.woodDark, 0.14, 0.85, 0.7, x, 0.42, -1.15));
        const flaskColors = ['#59ffc0', '#c44dff', '#4dd2ff', '#ffb84d'];
        flaskColors.forEach((color, i) => {
          const x = -0.8 + i * 0.52;
          const flask = voxelSphere(
            colorMaterial(color, {
              transparent: true,
              opacity: 0.75,
              emissive: color,
              emissiveIntensity: 0.55,
            }),
            0.17,
            x,
            1.08,
            -1.15,
            1.1,
          );
          group.add(flask);
          group.add(
            voxelBox(
              colorMaterial('#cfd8e3', { transparent: true, opacity: 0.6 }),
              0.09,
              0.22,
              0.09,
              x,
              1.32,
              -1.15,
            ),
          );
          const bubble = voxelSphere(colorMaterial(color, { basic: true }), 0.06, x, 1.5, -1.15);
          group.add(bubble);
          this.host
            .bubbles()
            .push({ roomId: room.id, mesh: bubble, phase: i * 1.7, baseScale: 0.12 });
        });
        // Cauldron.
        const cauldron = voxelSphere(colorMaterial('#24222e'), 0.48, 1.15, 0.42, 0.9, 0.85);
        group.add(cauldron);
        const brew = voxelSphere(
          colorMaterial('#57d977', { basic: true, transparent: true, opacity: 0.9 }),
          0.4,
          1.15,
          0.72,
          0.9,
          0.3,
        );
        group.add(brew);
        this.host.bubbles().push({ roomId: room.id, mesh: brew, phase: 0.6, baseScale: 0.8 });
        // Bottle shelf.
        group.add(voxelBox(mats.woodDark, 1.6, 0.1, 0.32, -1.5, 1.7, 0.3, Math.PI / 2));
        for (let i = 0; i < 5; i++) {
          group.add(
            voxelBox(
              colorMaterial(flaskColors[i % flaskColors.length], {
                transparent: true,
                opacity: 0.8,
              }),
              0.14,
              0.3 + (i % 3) * 0.08,
              0.14,
              -1.5,
              1.92,
              -0.3 + i * 0.3,
            ),
          );
        }
        if (wantLight()) {
          lights++;
          const light = new PointLight('#8affc0', 6, 8, 1.8);
          light.position.set(0, 1.9, -0.6);
          light.castShadow = false;
          group.add(light);
        }
        break;
      }
      case 'runic_chamber': {
        pillars('runes');
        // Floor rune ring (flat trim only — no floating rune blocks).
        const ring = new Group();
        ring.position.set(0, 0.05, 0);
        for (let i = 0; i < 16; i++) {
          const a = (i / 16) * Math.PI * 2;
          ring.add(
            voxelBox(mats.runes, 0.36, 0.06, 0.22, Math.cos(a) * 1.25, 0, Math.sin(a) * 1.25, -a),
          );
        }
        group.add(ring);
        this.host.spinners().push({ roomId: room.id, obj: ring, speed: -0.18 });
        // Obelisks.
        for (const [x, z] of [
          [-1.35, 0],
          [1.35, 0],
        ] as const) {
          group.add(voxelBox(mats.rockDark, 0.4, 1.5, 0.4, x, 0.75, z));
          const tip = voxelCone(mats.runes, 0.3, 0.5, x, 1.75, z);
          group.add(tip);
        }
        if (wantLight()) {
          lights++;
          const light = new PointLight('#9a6bff', 9, 9.5, 1.8);
          light.position.set(0, 2, 0);
          light.castShadow = false;
          group.add(light);
        }
        break;
      }
    }
    return lights;
  }
}
