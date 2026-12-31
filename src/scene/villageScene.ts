/**
 * Surface village visuals: the settlement that grows on the plateau
 * north of the entrance (entrance cell 0,-2; stair top y 2.64).
 *
 * Buildings appear by village stage (campfire/tents, inn, guild hall,
 * market stalls, shrine, notice board, watchtower) in the same voxel /
 * pixel-art family as the dungeon but deliberately irregular — tilted
 * roofs, uneven stacked cubes, varied silhouettes, never flat-shaded
 * low-poly. The graveyard raises labelled grave markers for victims
 * (render-capped, label-scale comfort honoured), villagers/tourists
 * idle and wander the square and path, the notice board shows the
 * pinned notices plus the dungeon's active title, and day/night +
 * season drive sky colour, sun/moon, ground/leaf palette, and capped
 * weather particles (petals / fireflies / leaves / snow).
 *
 * Rebuilt only when its signature changes (stage, buildings, grave
 * names, notices, title, nemesis presence); per-frame work is villager
 * walking, flame flicker, weather drift, and sky colour lerp.
 */
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  PlaneGeometry,
  Points,
  PointsMaterial,
} from '@iwsdk/core';
import type { ComfortSettings } from '../game/settings.js';
import { titleById } from '../game/titles.js';
import type { GameState } from '../game/types.js';
import {
  calendarAt,
  type DayPhase,
  type Season,
  type VillageState,
  villageStageLabel,
} from '../game/village.js';
import { buildIntruderMesh } from './creatures.js';
import { makeTextSprite, type TextSprite, truncateText } from './labels.js';
import {
  GRAVEYARD_PLOT,
  GRAVEYARD_RENDER_CAP,
  skyPalette,
  VILLAGE_BOUNDS,
  VILLAGE_CENTER,
  VILLAGE_PLOTS,
  VILLAGE_Y,
  VILLAGER_RENDER_CAP,
  voxelJitter,
  WEATHER_PARTICLE_CAP,
  type WeatherKind,
  weatherFor,
} from './modes.js';
import { PEOPLE_SCALE } from './scale.js';
import {
  colorMaterial,
  disposeObject,
  getVoxelMaterials,
  hashString,
  InstanceBatch,
  mulberry32,
  voxelBox,
  voxelCone,
  voxelSphere,
} from './voxel.js';

interface Villager {
  group: Group;
  home: { x: number; z: number };
  target: { x: number; z: number };
  speed: number;
  phase: number;
  waitUntil: number;
}

const VILLAGER_ROLES = ['tourist', 'villager', 'pilgrim', 'merchant', 'bard', 'guard'];
const ROOF_COLORS = ['#a63d40', '#7a4da6', '#3d6ea6', '#c46a2b', '#4d9c57', '#8a6238'];
const WALL_COLORS = ['#d8c9a8', '#c9b896', '#e0d4b8', '#b8a88f', '#d9c2a0'];

export class VillageVisuals {
  readonly group = new Group();
  private signature = '';
  private villagers: Villager[] = [];
  private flames: Mesh[] = [];
  private lanternMats: MeshBasicMaterial[] = [];
  private groundMat = new MeshLambertMaterial({ color: '#6d9448' });
  private leafMat = new MeshLambertMaterial({ color: '#579c42' });
  private skyMat = new MeshBasicMaterial({ color: '#8fd0f2', fog: false });
  private sunMesh: Mesh | null = null;
  private moonMesh: Mesh | null = null;
  private stars: Points | null = null;
  private weather: Points | null = null;
  private weatherPos: Float32Array | null = null;
  private weatherKind: WeatherKind = 'none';
  private readonly tmpColor = new Color();
  private labelScale = 1;
  private skyInit = false;
  private labels: TextSprite[] = [];

  constructor() {
    this.groundMat.userData.owned = true;
    this.leafMat.userData.owned = true;
    this.skyMat.userData.owned = true;
  }

  /** Sync from live game state (host / solo). */
  sync(state: GameState, labelScale: number): void {
    const nemesisHere =
      state.nemesis?.status === 'active' && !state.intruders.some((i) => i.isNemesis && i.alive)
        ? `${state.nemesis.name} ${state.nemesis.title}`
        : '';
    const title = state.titles.activeTitleId
      ? (titleById(state.titles.activeTitleId)?.epithet ?? '')
      : '';
    this.syncVillage(state.village, labelScale, title, nemesisHere);
  }

  /** Sync from a guest snapshot's village summary (stage/season/phase). */
  syncGuest(stage: number, labelScale: number): void {
    const village: VillageState = {
      name: 'The Village',
      stage,
      buildings: [],
      population: stage * 14,
      graveyard: [],
      noticeBoard: [],
      foundedAt: 0,
    };
    // Buildings derive from stage in the builder when the list is empty.
    this.syncVillage(village, labelScale, '', '');
  }

  private syncVillage(
    village: VillageState,
    labelScale: number,
    activeTitle: string,
    nemesisHere: string,
  ): void {
    this.labelScale = labelScale;
    const buildings =
      village.buildings.length > 0
        ? village.buildings
        : VILLAGE_PLOTS.filter((p) => stageOfBuilding(p.buildingId) <= village.stage).map(
            (p) => p.buildingId,
          );
    const graves = village.graveyard.slice(-GRAVEYARD_RENDER_CAP);
    const signature = [
      village.name,
      village.stage,
      buildings.join(','),
      graves.map((g) => g.name).join(','),
      village.noticeBoard.join('|'),
      activeTitle,
      nemesisHere,
      Math.round(labelScale * 20),
    ].join('~');
    if (signature === this.signature) return;
    this.signature = signature;
    this.rebuild(village, buildings, graves, activeTitle, nemesisHere);
  }

  private rebuild(
    village: VillageState,
    buildings: string[],
    graves: VillageState['graveyard'],
    activeTitle: string,
    nemesisHere: string,
  ): void {
    // Clear the previous build (labels dispose via userData hooks).
    const labelDisposers: Array<() => void> = [];
    this.group.traverse((obj) => {
      const dispose = obj.userData.disposeLabel as (() => void) | undefined;
      if (dispose) labelDisposers.push(dispose);
    });
    for (const dispose of labelDisposers) dispose();
    disposeObject(this.group);
    this.group.clear();
    this.villagers = [];
    this.flames = [];
    this.lanternMats = [];
    this.labels = [];
    this.weather = null;
    this.weatherPos = null;
    this.weatherKind = 'none';

    const mats = getVoxelMaterials();
    const rng = mulberry32(hashString(`village:${village.name}`));
    const batch = new InstanceBatch();

    /* Sky backdrop + sun/moon/stars (colour driven in update). */
    const sky = new Mesh(new PlaneGeometry(150, 52), this.skyMat);
    sky.position.set(0, VILLAGE_Y + 15, -58);
    this.group.add(sky);
    this.sunMesh = voxelSphere(
      colorMaterial('#ffd76b', { basic: true }),
      1.6,
      -14,
      VILLAGE_Y + 13,
      -56,
    );
    this.group.add(this.sunMesh);
    this.moonMesh = voxelSphere(
      colorMaterial('#e8eef7', { basic: true }),
      1.1,
      13,
      VILLAGE_Y + 12,
      -56,
    );
    this.group.add(this.moonMesh);
    {
      const starPos = new Float32Array(140 * 3);
      for (let i = 0; i < 140; i++) {
        starPos[i * 3] = (rng() - 0.5) * 110;
        starPos[i * 3 + 1] = VILLAGE_Y + 6 + rng() * 24;
        starPos[i * 3 + 2] = -57;
      }
      const geo = new BufferGeometry();
      geo.setAttribute('position', new BufferAttribute(starPos, 3));
      const mat = new PointsMaterial({
        color: '#ffffff',
        size: 0.16,
        transparent: true,
        opacity: 0,
        fog: false,
        depthWrite: false,
      });
      mat.userData.owned = true;
      this.stars = new Points(geo, mat);
      this.stars.frustumCulled = false;
      this.group.add(this.stars);
    }

    /* Plateau: irregular ground tiles, cliff skirt, path to the arch. */
    const { minX, maxX, minZ, maxZ } = VILLAGE_BOUNDS;
    for (let x = minX; x < maxX; x += 2) {
      for (let z = minZ; z < maxZ; z += 2) {
        const j = voxelJitter(hashString(`g${x},${z}`));
        const onPath = Math.abs(x + 1) < 1.6 && z > -36;
        const mat = onPath ? mats.dirt : (x * 7 + z * 13) % 11 === 0 ? mats.dirt : this.groundMat;
        batch.add(mat, x + 1 + j.dx * 0.4, VILLAGE_Y - 0.26, z + 1 + j.dz * 0.4, 2.04, 0.52, 2.04);
      }
    }
    // Cliff skirt around the plateau (the barrier stands beyond it).
    for (let x = minX; x <= maxX; x += 2) {
      for (const z of [minZ - 0.6, maxZ + 0.6]) {
        const j = voxelJitter(hashString(`c${x},${z}`));
        batch.add(mats.rockDark, x + j.dx, VILLAGE_Y / 2 - 0.4, z, 2.1, VILLAGE_Y + 0.8, 1.4, j.ry);
      }
    }
    for (let z = minZ; z <= maxZ; z += 2) {
      for (const x of [minX - 0.6, maxX + 0.6]) {
        const j = voxelJitter(hashString(`c${x},${z}`));
        batch.add(mats.rock, x, VILLAGE_Y / 2 - 0.4, z + j.dz, 1.4, VILLAGE_Y + 0.8, 2.1, j.ry);
      }
    }
    // Hills + trees framing the plateau (season leaf colour).
    for (let i = 0; i < 26; i++) {
      const edge = rng();
      const x = edge < 0.5 ? minX + rng() * (maxX - minX) : rng() < 0.5 ? minX + 1.5 : maxX - 1.5;
      const z = edge < 0.5 ? minZ + 1.5 + rng() * 3 : minZ + rng() * (maxZ - minZ);
      if (Math.abs(x) < 3 && z > -30) continue;
      const s = 0.8 + rng() * 0.9;
      batch.add(mats.woodDark, x, VILLAGE_Y + 0.7 * s, z, 0.34 * s, 1.4 * s, 0.34 * s);
      const j = voxelJitter(hashString(`t${i}`));
      batch.add(
        this.leafMat,
        x + j.dx,
        VILLAGE_Y + (1.7 + j.scale * 0.3) * s,
        z + j.dz,
        1.5 * s * j.scale,
        1.1 * s,
        1.5 * s,
        j.ry,
      );
      batch.add(
        this.leafMat,
        x - j.dx,
        VILLAGE_Y + 2.45 * s,
        z - j.dz,
        1.0 * s,
        0.8 * s,
        1.0 * s,
        j.ry + 0.5,
      );
    }
    // Path lanterns (glow at dusk/night).
    for (const z of [-22, -26, -30, -34]) {
      for (const x of [-1.9, 1.9]) {
        batch.add(mats.woodDark, x, VILLAGE_Y + 0.75, z, 0.14, 1.5, 0.14);
        const lampMat = new MeshBasicMaterial({
          color: '#ffd76b',
          transparent: true,
          opacity: 0.25,
        });
        lampMat.userData.owned = true;
        this.lanternMats.push(lampMat);
        this.group.add(voxelBox(lampMat, 0.3, 0.34, 0.3, x, VILLAGE_Y + 1.65, z, 0.4));
      }
    }
    batch.buildInto(this.group);

    /* Buildings by stage. */
    for (const plot of VILLAGE_PLOTS) {
      if (!buildings.includes(plot.buildingId)) continue;
      const g = new Group();
      g.position.set(plot.x, VILLAGE_Y, plot.z);
      g.rotation.y = plot.ry;
      this.buildBuilding(plot.buildingId, g, rng);
      this.group.add(g);
    }

    /* Notice board text (notices + active title). */
    if (buildings.includes('notice_board')) {
      const lines = [
        `📌 ${village.name} notices`,
        ...(activeTitle ? [`Address the dungeon as ${activeTitle}.`] : []),
        ...village.noticeBoard.slice(-4).map((n) => truncateText(n, 52)),
      ];
      const label = makeTextSprite(lines.join('\n'), {
        lineHeight: 0.17,
        maxWorldWidth: 3.6,
        align: 'left',
        scaleFactor: this.labelScale,
        borderColor: 'rgba(255, 217, 77, 0.65)',
      });
      label.sprite.position.set(2.6, VILLAGE_Y + 2.5, -27.5);
      this.labels.push(label);
      this.group.add(label.sprite);
    }

    /* Village name + stage over the square. */
    const nameLabel = makeTextSprite(`🏘 ${village.name} · ${villageStageLabel(village.stage)}`, {
      lineHeight: 0.3,
      maxWorldWidth: 6,
      scaleFactor: this.labelScale,
      borderColor: 'rgba(127, 231, 255, 0.6)',
    });
    nameLabel.sprite.position.set(VILLAGE_CENTER.x, VILLAGE_Y + 5.4, VILLAGE_CENTER.z);
    this.labels.push(nameLabel);
    this.group.add(nameLabel.sprite);

    /* Graveyard: fenced plot, capped labelled markers. */
    if (graves.length > 0) {
      const gy = new Group();
      gy.position.set(GRAVEYARD_PLOT.x, VILLAGE_Y, GRAVEYARD_PLOT.z);
      const fence = colorMaterial('#4a3a28');
      for (let i = -3; i <= 3; i++) {
        gy.add(voxelBox(fence, 0.12, 0.7, 0.12, i * 1.1, 0.35, -2.6));
        gy.add(voxelBox(fence, 0.12, 0.7, 0.12, i * 1.1, 0.35, 2.6));
      }
      gy.add(voxelBox(fence, 7.2, 0.1, 0.1, 0, 0.62, -2.6));
      gy.add(voxelBox(fence, 7.2, 0.1, 0.1, 0, 0.62, 2.6));
      graves.forEach((grave, i) => {
        const col = i % 4;
        const row = Math.floor(i / 4);
        const x = -2.4 + col * 1.6;
        const z = -1.5 + row * 1.5;
        const j = voxelJitter(hashString(`grave:${grave.name}:${i}`));
        const marker = voxelBox(
          i % 3 === 0 ? mats.bone : mats.rock,
          0.55 * j.scale,
          0.85,
          0.16,
          x + j.dx * 0.5,
          0.42,
          z,
          j.ry * 0.4,
        );
        marker.rotation.z = j.tilt;
        gy.add(marker);
        gy.add(voxelBox(mats.dirt, 0.8, 0.14, 1.1, x, 0.07, z + 0.35));
        const label = makeTextSprite(`† ${truncateText(grave.name, 22)}`, {
          lineHeight: 0.13,
          maxWorldWidth: 1.7,
          scaleFactor: this.labelScale,
          color: '#e8e0cc',
          borderColor: 'rgba(154, 163, 178, 0.55)',
        });
        label.sprite.position.set(x, 1.15, z);
        this.labels.push(label);
        gy.add(label.sprite);
      });
      const gyLabel = makeTextSprite('† graveyard', {
        lineHeight: 0.18,
        maxWorldWidth: 2.4,
        scaleFactor: this.labelScale,
      });
      gyLabel.sprite.position.set(0, 2.1, -2.6);
      this.labels.push(gyLabel);
      gy.add(gyLabel.sprite);
      this.group.add(gy);
    }

    /* Villagers / tourists (capped figures, population is flavour). */
    const count = Math.min(VILLAGER_RENDER_CAP, village.stage === 0 ? 0 : 3 + village.stage * 2);
    for (let i = 0; i < count; i++) {
      const role = VILLAGER_ROLES[i % VILLAGER_ROLES.length];
      const figure = buildIntruderMesh(role, `villager-${i}`, {});
      figure.scale.setScalar(PEOPLE_SCALE);
      const home = {
        x: VILLAGE_CENTER.x + (rng() - 0.5) * 16,
        z: VILLAGE_CENTER.z + (rng() - 0.5) * 12,
      };
      figure.position.set(home.x, VILLAGE_Y, home.z);
      this.group.add(figure);
      this.villagers.push({
        group: figure,
        home,
        target: { ...home },
        speed: 0.55 + rng() * 0.5,
        phase: rng() * Math.PI * 2,
        waitUntil: 0,
      });
    }

    /* Nemesis between raids: brooding at the notice board. */
    if (nemesisHere) {
      const figure = buildIntruderMesh('fighter', nemesisHere, { leader: true, threatLevel: 5 });
      figure.scale.setScalar(PEOPLE_SCALE * 1.12);
      figure.position.set(4.2, VILLAGE_Y, -28.6);
      figure.rotation.y = Math.PI;
      figure.add(
        voxelBox(
          colorMaterial('#ff2233', { basic: true, transparent: true, opacity: 0.5 }),
          1.3,
          0.05,
          1.3,
          0,
          0.04,
          0,
          Math.PI / 4,
        ),
      );
      const label = makeTextSprite(`⚔ NEMESIS ${truncateText(nemesisHere, 30)}`, {
        lineHeight: 0.17,
        maxWorldWidth: 3,
        scaleFactor: this.labelScale,
        color: '#ffb3ba',
        borderColor: 'rgba(255, 60, 80, 0.8)',
        depthTest: false,
      });
      label.sprite.position.set(0, 2.3, 0);
      this.labels.push(label);
      figure.add(label.sprite);
      this.group.add(figure);
    }
  }

  private buildBuilding(id: string, g: Group, rng: () => number): void {
    const mats = getVoxelMaterials();
    const wall = colorMaterial(WALL_COLORS[Math.floor(rng() * WALL_COLORS.length)]);
    const roof = colorMaterial(ROOF_COLORS[Math.floor(rng() * ROOF_COLORS.length)]);
    const house = (w: number, h: number, d: number, sign: string): void => {
      // Irregular stacked-cube walls + tilted voxel roof: experimental,
      // still unmistakably voxel/pixel-art.
      g.add(voxelBox(mats.rockDark, w + 0.4, 0.35, d + 0.4, 0, 0.17, 0));
      g.add(voxelBox(wall, w, h, d, 0, h / 2 + 0.3, 0));
      const j = voxelJitter(hashString(id));
      g.add(voxelBox(wall, w * 0.42, h * 0.55, d * 0.7, w * 0.62, h * 0.28 + 0.3, j.dz));
      const roofMesh = voxelCone(roof, Math.max(w, d) * 0.72, h * 0.62, 0, h + 0.3 + h * 0.3, 0);
      roofMesh.rotation.y = Math.PI / 4 + j.ry * 0.3;
      roofMesh.rotation.z = j.tilt * 0.5;
      roofMesh.scale.x = w * 1.25;
      roofMesh.scale.z = d * 1.25;
      g.add(roofMesh);
      g.add(voxelBox(mats.woodDark, 0.85, 1.5, 0.12, 0, 1.05, d / 2 + 0.04));
      for (const x of [-w / 3, w / 3]) {
        const winMat = new MeshBasicMaterial({ color: '#ffd76b', transparent: true, opacity: 0.3 });
        winMat.userData.owned = true;
        this.lanternMats.push(winMat);
        g.add(voxelBox(winMat, 0.5, 0.55, 0.08, x, h * 0.62, d / 2 + 0.04));
      }
      const label = makeTextSprite(sign, {
        lineHeight: 0.2,
        maxWorldWidth: 3.4,
        scaleFactor: this.labelScale,
      });
      label.sprite.position.set(0, h + 1.15, d / 2 + 0.4);
      this.labels.push(label);
      g.add(label.sprite);
    };

    switch (id) {
      case 'campfire': {
        for (let i = 0; i < 9; i++) {
          const a = (i / 9) * Math.PI * 2;
          g.add(
            voxelBox(mats.rock, 0.42, 0.34, 0.42, Math.cos(a) * 1.05, 0.17, Math.sin(a) * 1.05, a),
          );
        }
        g.add(voxelBox(mats.woodDark, 1.1, 0.22, 0.3, 0, 0.2, 0, 0.5));
        g.add(voxelBox(mats.woodDark, 1.1, 0.22, 0.3, 0, 0.3, 0, -0.6));
        const flame = voxelCone(colorMaterial('#ff8a3d', { basic: true }), 0.55, 1.25, 0, 0.95, 0);
        g.add(flame);
        this.flames.push(flame);
        const core = voxelCone(colorMaterial('#ffd23d', { basic: true }), 0.3, 0.8, 0, 0.75, 0);
        g.add(core);
        this.flames.push(core);
        for (const [x, z, ry] of [
          [-1.9, 0.6, 0.4],
          [1.8, -0.7, -0.8],
          [0.4, 2, 1.7],
        ] as const) {
          g.add(voxelBox(mats.wood, 1.7, 0.4, 0.45, x, 0.2, z, ry));
        }
        break;
      }
      case 'tents': {
        for (let i = 0; i < 4; i++) {
          const x = (i % 2) * 3.4 - 1.7;
          const z = Math.floor(i / 2) * 3.2 - 1.6;
          const tent = voxelCone(
            colorMaterial(['#c9a86b', '#8a9a5b', '#b87a5b', '#7a8aa8'][i]),
            1.35,
            1.9,
            x,
            0.95,
            z,
          );
          tent.rotation.y = rng() * Math.PI;
          tent.rotation.z = (rng() - 0.5) * 0.08;
          g.add(tent);
          g.add(voxelBox(mats.woodDark, 0.12, 2.3, 0.12, x, 1.15, z));
        }
        break;
      }
      case 'inn':
        house(5.2, 3.1, 4.2, '🍺 The Inn');
        g.add(voxelBox(mats.rock, 0.6, 1.6, 0.6, 1.8, 4.4, -1));
        break;
      case 'guild_hall':
        house(5.6, 3.6, 4.6, '⚖ Guild Hall');
        g.add(voxelBox(mats.gold, 0.5, 0.5, 0.12, 0, 3.1, 2.36, Math.PI / 4));
        break;
      case 'market': {
        for (let i = 0; i < 3; i++) {
          const x = (i - 1) * 3.1;
          g.add(voxelBox(mats.wood, 2.2, 0.16, 1.5, x, 0.95, 0));
          for (const dx of [-0.95, 0.95]) {
            g.add(voxelBox(mats.woodDark, 0.14, 2.1, 0.14, x + dx, 1.05, -0.6));
            g.add(voxelBox(mats.woodDark, 0.14, 1.7, 0.14, x + dx, 0.85, 0.6));
          }
          const awning = voxelBox(
            colorMaterial(ROOF_COLORS[i % ROOF_COLORS.length]),
            2.6,
            0.14,
            1.9,
            x,
            2.15,
            0,
          );
          awning.rotation.x = 0.28;
          awning.rotation.z = (rng() - 0.5) * 0.1;
          g.add(awning);
          g.add(voxelBox(mats.gold, 0.7, 0.35, 0.7, x - 0.5, 1.2, 0, rng()));
          g.add(
            voxelBox(colorMaterial('#ff8fb3', { basic: true }), 0.4, 0.3, 0.4, x + 0.55, 1.18, 0.2),
          );
        }
        const label = makeTextSprite('🧺 Market', {
          lineHeight: 0.2,
          maxWorldWidth: 3,
          scaleFactor: this.labelScale,
        });
        label.sprite.position.set(0, 3, 0);
        this.labels.push(label);
        g.add(label.sprite);
        break;
      }
      case 'shrine': {
        g.add(voxelBox(mats.rock, 3.4, 0.4, 3.4, 0, 0.2, 0, 0.2));
        for (const [x, z] of [
          [-1.3, -1.3],
          [1.3, -1.3],
          [-1.3, 1.3],
          [1.3, 1.3],
        ] as const) {
          g.add(voxelBox(mats.bone, 0.34, 2.6, 0.34, x, 1.6, z));
        }
        const cap = voxelCone(colorMaterial('#7a4da6'), 2.2, 1.3, 0, 3.55, 0);
        cap.rotation.y = Math.PI / 4;
        g.add(cap);
        g.add(voxelSphere(colorMaterial('#ffd76b', { basic: true }), 0.42, 0, 1.5, 0, 1.25));
        for (let i = 0; i < 7; i++) {
          const a = (i / 7) * Math.PI * 2;
          const candle = voxelBox(
            colorMaterial('#ffb84d', { basic: true }),
            0.14,
            0.3,
            0.14,
            Math.cos(a) * 1.05,
            0.55,
            Math.sin(a) * 1.05,
          );
          g.add(candle);
          this.flames.push(candle);
        }
        const label = makeTextSprite('🕯 Shrine', {
          lineHeight: 0.2,
          maxWorldWidth: 3,
          scaleFactor: this.labelScale,
        });
        label.sprite.position.set(0, 4.6, 0);
        this.labels.push(label);
        g.add(label.sprite);
        break;
      }
      case 'notice_board': {
        for (const x of [-1.15, 1.15]) {
          g.add(voxelBox(mats.woodDark, 0.18, 2.5, 0.18, x, 1.25, 0));
        }
        g.add(voxelBox(mats.wood, 2.9, 1.9, 0.16, 0, 1.75, 0));
        const cap = voxelBox(colorMaterial('#a63d40'), 3.3, 0.16, 0.9, 0, 2.85, 0);
        cap.rotation.x = 0.3;
        g.add(cap);
        for (let i = 0; i < 6; i++) {
          g.add(
            voxelBox(
              colorMaterial('#f0e6cc'),
              0.42,
              0.52,
              0.05,
              -1 + (i % 3) * 1,
              2.05 - Math.floor(i / 3) * 0.75,
              0.12,
              (rng() - 0.5) * 0.3,
            ),
          );
        }
        break;
      }
      case 'watchtower': {
        for (const [x, z] of [
          [-0.9, -0.9],
          [0.9, -0.9],
          [-0.9, 0.9],
          [0.9, 0.9],
        ] as const) {
          const leg = voxelBox(mats.woodDark, 0.3, 7.2, 0.3, x * 0.82, 3.6, z * 0.82);
          leg.rotation.z = x * 0.045;
          leg.rotation.x = -z * 0.045;
          g.add(leg);
        }
        g.add(voxelBox(mats.wood, 2.9, 0.3, 2.9, 0, 7.2, 0));
        g.add(voxelBox(wall, 2.3, 1.7, 2.3, 0, 8.2, 0));
        const roofMesh = voxelCone(roof, 2.1, 1.7, 0, 9.9, 0);
        roofMesh.rotation.y = Math.PI / 4;
        g.add(roofMesh);
        const lampMat = new MeshBasicMaterial({
          color: '#ffd76b',
          transparent: true,
          opacity: 0.3,
        });
        lampMat.userData.owned = true;
        this.lanternMats.push(lampMat);
        g.add(voxelBox(lampMat, 0.45, 0.5, 0.45, 0, 8.3, 1.25));
        const label = makeTextSprite('🔭 Watchtower', {
          lineHeight: 0.2,
          maxWorldWidth: 3.4,
          scaleFactor: this.labelScale,
        });
        label.sprite.position.set(0, 11.1, 0);
        this.labels.push(label);
        g.add(label.sprite);
        break;
      }
      default:
        house(4, 2.6, 3.6, id);
    }
  }

  /**
   * Per-frame: sky/sun/moon/stars, ground/leaf palette, lantern glow,
   * flame flicker, villager wandering, weather drift. Reduced flashing
   * damps flicker and firefly blinking; particle count is capped.
   */
  update(
    dt: number,
    time: number,
    state: { time: number },
    settings: ComfortSettings,
    guestSky?: { season: Season; phase: DayPhase },
  ): { sky: string; fog: string } {
    const calendar = calendarAt(state.time);
    const season = guestSky?.season ?? calendar.season;
    const phase = guestSky?.phase ?? calendar.phase;
    const palette = skyPalette(phase, season);
    const damp = settings.reducedFlashing ? 0.25 : 1;
    const lerp = this.skyInit ? Math.min(1, dt * 1.6) : 1;
    this.skyInit = true;
    this.skyMat.color.lerp(this.tmpColor.set(palette.sky), lerp);
    this.groundMat.color.lerp(this.tmpColor.set(palette.ground), lerp);
    this.leafMat.color.lerp(this.tmpColor.set(palette.leaf), lerp);

    const fraction = calendar.fraction;
    if (this.sunMesh) {
      const dayT = Math.min(1, Math.max(0, (fraction - 0.05) / 0.6));
      this.sunMesh.position.set(
        -26 + dayT * 52,
        VILLAGE_Y + 5 + Math.sin(dayT * Math.PI) * 13,
        -56,
      );
      this.sunMesh.visible = phase !== 'night';
    }
    if (this.moonMesh) {
      this.moonMesh.visible = phase === 'night' || phase === 'dusk';
      this.moonMesh.position.x = 20 - Math.max(0, fraction - 0.7) * 40;
    }
    if (this.stars) {
      const mat = this.stars.material as PointsMaterial;
      const target = phase === 'night' ? 0.95 : phase === 'dusk' ? 0.35 : 0;
      mat.opacity += (target - mat.opacity) * lerp;
    }
    const lanternTarget =
      phase === 'night' ? 0.95 : phase === 'dusk' || phase === 'dawn' ? 0.65 : 0.22;
    for (const mat of this.lanternMats) {
      mat.opacity += (lanternTarget - mat.opacity) * lerp;
    }
    this.flames.forEach((flame, i) => {
      const flicker = 1 + Math.sin(time * 9 + i * 1.7) * 0.16 * damp;
      flame.scale.y = flicker;
      flame.rotation.y = time * (0.7 + i * 0.05) * damp;
    });

    // Villagers wander between square, buildings, and path; at night
    // they drift toward the campfire/inn and slow down.
    for (const villager of this.villagers) {
      const pos = villager.group.position;
      const dx = villager.target.x - pos.x;
      const dz = villager.target.z - pos.z;
      const dist = Math.hypot(dx, dz);
      if (dist < 0.35) {
        if (time >= villager.waitUntil) {
          villager.waitUntil = time + 1.5 + ((villager.phase * 7) % 3);
          const night = phase === 'night';
          const cx = night ? VILLAGE_CENTER.x - 3 : villager.home.x;
          const cz = night ? VILLAGE_CENTER.z - 1 : villager.home.z;
          villager.target = {
            x: Math.min(
              VILLAGE_BOUNDS.maxX - 2,
              Math.max(
                VILLAGE_BOUNDS.minX + 2,
                cx + Math.sin(time * 0.11 + villager.phase * 3) * 6,
              ),
            ),
            z: Math.min(
              -21,
              Math.max(
                VILLAGE_BOUNDS.minZ + 2,
                cz + Math.cos(time * 0.09 + villager.phase * 2) * 5,
              ),
            ),
          };
        }
        villager.group.position.y =
          VILLAGE_Y + Math.abs(Math.sin(time * 1.6 + villager.phase)) * 0.03;
      } else {
        const speed = villager.speed * (phase === 'night' ? 0.55 : 1);
        pos.x += (dx / dist) * speed * dt;
        pos.z += (dz / dist) * speed * dt;
        villager.group.rotation.y = Math.atan2(dx, dz);
        villager.group.position.y =
          VILLAGE_Y + Math.abs(Math.sin(time * 5.2 + villager.phase)) * 0.07;
      }
    }

    this.updateWeather(dt, time, weatherFor(season, phase), settings);
    return { sky: palette.sky, fog: palette.fog };
  }

  private updateWeather(
    dt: number,
    time: number,
    kind: WeatherKind,
    settings: ComfortSettings,
  ): void {
    if (kind !== this.weatherKind) {
      this.weatherKind = kind;
      if (this.weather) {
        this.group.remove(this.weather);
        disposeObject(this.weather);
        this.weather = null;
        this.weatherPos = null;
      }
      if (kind !== 'none') {
        const count = WEATHER_PARTICLE_CAP;
        this.weatherPos = new Float32Array(count * 3);
        const rng = mulberry32(hashString(`weather:${kind}`));
        for (let i = 0; i < count; i++) {
          this.weatherPos[i * 3] =
            VILLAGE_BOUNDS.minX + rng() * (VILLAGE_BOUNDS.maxX - VILLAGE_BOUNDS.minX);
          this.weatherPos[i * 3 + 1] = VILLAGE_Y + rng() * 9;
          this.weatherPos[i * 3 + 2] =
            VILLAGE_BOUNDS.minZ + rng() * (VILLAGE_BOUNDS.maxZ - VILLAGE_BOUNDS.minZ);
        }
        const geo = new BufferGeometry();
        geo.setAttribute('position', new BufferAttribute(this.weatherPos, 3));
        const colors: Record<WeatherKind, string> = {
          petals: '#ffb7d5',
          fireflies: '#ffe98a',
          leaves: '#e08a3d',
          snow: '#ffffff',
          none: '#ffffff',
        };
        const mat = new PointsMaterial({
          color: colors[kind],
          size: kind === 'fireflies' ? 0.14 : 0.11,
          transparent: true,
          opacity: 0.85,
          depthWrite: false,
          blending: kind === 'fireflies' ? AdditiveBlending : undefined,
        });
        mat.userData.owned = true;
        this.weather = new Points(geo, mat);
        this.weather.frustumCulled = false;
        this.group.add(this.weather);
      }
    }
    if (!this.weather || !this.weatherPos) return;
    const fall = kind === 'snow' ? 0.85 : kind === 'fireflies' ? 0.08 : 0.5;
    const drift = settings.reducedFlashing ? 0.4 : 1;
    for (let i = 0; i < this.weatherPos.length / 3; i++) {
      const k = i * 3;
      this.weatherPos[k] += Math.sin(time * 0.9 + i) * dt * 0.55 * drift;
      this.weatherPos[k + 1] -= fall * dt * (0.7 + ((i * 37) % 10) / 16);
      this.weatherPos[k + 2] += Math.cos(time * 0.7 + i * 0.6) * dt * 0.35 * drift;
      if (this.weatherPos[k + 1] < VILLAGE_Y + 0.15) {
        this.weatherPos[k + 1] = VILLAGE_Y + 8.5;
      }
      if (this.weatherPos[k] < VILLAGE_BOUNDS.minX) this.weatherPos[k] = VILLAGE_BOUNDS.maxX;
      if (this.weatherPos[k] > VILLAGE_BOUNDS.maxX) this.weatherPos[k] = VILLAGE_BOUNDS.minX;
      if (this.weatherPos[k + 2] < VILLAGE_BOUNDS.minZ)
        this.weatherPos[k + 2] = VILLAGE_BOUNDS.maxZ;
      if (this.weatherPos[k + 2] > VILLAGE_BOUNDS.maxZ)
        this.weatherPos[k + 2] = VILLAGE_BOUNDS.minZ;
    }
    const attr = this.weather.geometry.getAttribute('position') as BufferAttribute;
    attr.needsUpdate = true;
    const mat = this.weather.material as PointsMaterial;
    mat.opacity =
      kind === 'fireflies'
        ? 0.55 + Math.sin(time * 2.2) * 0.3 * (settings.reducedFlashing ? 0.25 : 1)
        : 0.85;
  }

  dispose(): void {
    const labelDisposers: Array<() => void> = [];
    this.group.traverse((obj) => {
      const dispose = obj.userData.disposeLabel as (() => void) | undefined;
      if (dispose) labelDisposers.push(dispose);
    });
    for (const dispose of labelDisposers) dispose();
    disposeObject(this.group);
    this.groundMat.dispose();
    this.leafMat.dispose();
    this.skyMat.dispose();
  }
}

function stageOfBuilding(id: string): number {
  switch (id) {
    case 'campfire':
    case 'tents':
      return 1;
    case 'inn':
      return 2;
    case 'guild_hall':
      return 3;
    case 'market':
      return 4;
    case 'shrine':
      return 5;
    default:
      return 6;
  }
}
