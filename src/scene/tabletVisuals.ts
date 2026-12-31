/**
 * TabletVisuals: the carved rune tablet (keyboard illustration from
 * KEYMAP, active-tool highlight), the diegetic tool label, and the
 * pull-up read-only stat panel (canvas texture + pagination model).
 * Extracted mechanically from inWorldControls.ts during cleanup;
 * positioning/follow logic stays in the controls.
 */
import {
  CanvasTexture,
  type Entity,
  Group,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  SRGBColorSpace,
  type World,
} from '@iwsdk/core';
import type { ComfortSettings } from '../game/settings.js';
import { buildStatScreen } from '../game/statScreen.js';
import type { GameEngine } from '../game/types.js';
import { illustrationLines, type ToolId } from './keymap.js';
import { makeTextSprite, type TextSprite } from './labels.js';
import { MENU_SCALE, STAT_PANEL_SIZE, TABLET_SCALE } from './modes.js';
import {
  fallbackStatScreen,
  paginateStatScreen,
  type StatScreenData,
  StatScreenModel,
} from './statScreen.js';
import { getVoxelMaterials, voxelBox } from './voxel.js';

export interface TabletVisualsHost {
  world: World;
  engine: GameEngine;
  staticEntities: Entity[];
  tool: () => ToolId;
  elapsed: () => number;
  settings: () => ComfortSettings;
  makeClickable: (group: Group, onClick: () => void) => void;
  toggleStatScreen: () => void;
}

export class TabletVisuals {
  constructor(private readonly host: TabletVisualsHost) {}

  toolLabel: TextSprite | null = null;
  tabletCanvas: HTMLCanvasElement | null = null;
  tabletTexture: CanvasTexture | null = null;
  tabletDrawnTool: ToolId | null = null;
  tabletDrawAt = -1;
  tabletGroup: Group | null = null;
  tutorialTabletGroup: Group | null = null;
  readonly statModel = new StatScreenModel();
  statGroup: Group | null = null;
  statCanvas: HTMLCanvasElement | null = null;
  statTexture: CanvasTexture | null = null;
  statData: StatScreenData | null = null;
  statRefreshAt = -1;

  /**
   * The one rune illustration: a carved tablet on a plinth in the
   * south-east of the Core pedestal (following it when the Core migrates
   * to the back room), angled toward the spawn/Core, listing every
   * keyboard control from KEYMAP, with a duplicate in the tutorial
   * alcove. Procedural canvas texture, no binary assets. Clicking it
   * pulls up the read-only stat screen. Face is 3.12m x 2.6m at the new
   * scale, rotated -0.82 rad so it faces the player start and the Core. The
   * active tool's row is highlighted; the texture redraws on tool change
   * (throttled in update()).
   */
  buildRuneTablet(): void {
    const canvas = document.createElement('canvas');
    canvas.width = 1680;
    canvas.height = 1400;
    this.tabletCanvas = canvas;
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    texture.anisotropy = 4;
    this.tabletTexture = texture;
    const material = new MeshBasicMaterial({ map: texture });
    material.userData.owned = true;

    const buildGroup = (): Group => {
      const mats = getVoxelMaterials();
      const group = new Group();
      group.scale.setScalar(TABLET_SCALE); // ~0.7x menu scale
      group.add(voxelBox(mats.rockDark, 2.2, 0.18, 0.52, 0, 0.09, 0));
      group.add(voxelBox(mats.rockDark, 0.2, 0.62, 0.34, -0.88, 0.4, -0.04));
      group.add(voxelBox(mats.rockDark, 0.2, 0.62, 0.34, 0.88, 0.4, -0.04));
      group.add(voxelBox(mats.rock, 2.52, 2.12, 0.14, 0, 1.42, 0));
      group.add(voxelBox(mats.runes, 2.56, 0.09, 0.16, 0, 2.5, 0));
      group.add(voxelBox(mats.runes, 2.56, 0.09, 0.16, 0, 0.34, 0));
      const face = new Mesh(new PlaneGeometry(2.4, 2.0), material);
      face.position.set(0, 1.42, 0.085);
      group.add(face);
      // Generous invisible hit volume over the whole tablet.
      const hitMat = new MeshBasicMaterial({
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      hitMat.userData.owned = true;
      group.add(voxelBox(hitMat, 2.7, 2.7, 0.7, 0, 1.35, 0));
      return group;
    };

    // Main tablet: south-east of the Core pedestal, follows the Core room.
    // Clicking it (ray/poke/mouse) pulls up the stat screen.
    this.tabletGroup = buildGroup();
    this.tabletGroup.position.set(1.62, 0, 1.02);
    this.tabletGroup.rotation.y = -0.82;
    this.host.makeClickable(this.tabletGroup, () => this.host.toggleStatScreen());
    // Duplicate in the tutorial alcove (positioned in syncProxies; hidden
    // when the engine has not placed a tutorial room).
    this.tutorialTabletGroup = buildGroup();
    this.tutorialTabletGroup.visible = false;
    this.host.makeClickable(this.tutorialTabletGroup, () => this.host.toggleStatScreen());
    this.drawTablet();
  }

  /** Paint the tablet face from KEYMAP (illustrationLines) + active tool. */
  drawTablet(): void {
    const canvas = this.tabletCanvas;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    this.tabletDrawnTool = this.host.tool();
    this.tabletDrawAt = this.host.elapsed();
    const illo = illustrationLines(this.host.tool());
    const W = canvas.width;
    const H = canvas.height;

    // Carved dark rock with deterministic speckle.
    const grad = ctx.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, '#2c2742');
    grad.addColorStop(0.55, '#241f38');
    grad.addColorStop(1, '#1b172c');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);
    let seed = 424243;
    const rand = (): number => {
      seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
      return seed / 0x7fffffff;
    };
    for (let i = 0; i < 2600; i++) {
      ctx.fillStyle = rand() < 0.5 ? 'rgba(255,244,214,0.05)' : 'rgba(0,0,0,0.16)';
      ctx.fillRect(rand() * W, rand() * H, 3, 3);
    }
    // Double carved border + rune glyphs along the top edge.
    ctx.strokeStyle = 'rgba(255,217,77,0.55)';
    ctx.lineWidth = 5;
    ctx.strokeRect(26, 26, W - 52, H - 52);
    ctx.strokeStyle = 'rgba(127,231,255,0.35)';
    ctx.lineWidth = 2;
    ctx.strokeRect(44, 44, W - 88, H - 88);
    ctx.fillStyle = 'rgba(154,107,255,0.8)';
    ctx.font = '34px serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('ᚠ ᚢ ᚦ ᚨ ᚱ ᚲ ᚷ ᚹ ᚺ ᚾ ᛁ ᛃ ᛇ ᛈ ᛉ ᛋ ᛏ ᛒ ᛖ ᛗ ᛚ ᛜ ᛞ ᛟ', W / 2, 78);

    ctx.fillStyle = '#ffd94d';
    ctx.font = '700 58px Georgia, "Times New Roman", serif';
    ctx.fillText(illo.title, W / 2, 138);
    ctx.fillStyle = 'rgba(244,236,216,0.78)';
    ctx.font = 'italic 33px Georgia, "Times New Roman", serif';
    ctx.fillText(illo.subtitle, W / 2, 190);

    const maxLines = Math.max(illo.left.length, illo.right.length);
    const rowStep = Math.min(56, Math.floor((H - 252 - 120) / Math.max(1, maxLines)));
    const drawColumn = (lines: typeof illo.left, x: number, width: number): void => {
      let y = 252;
      for (const line of lines) {
        if (line.heading) {
          y += 16;
          ctx.fillStyle = '#7fe7ff';
          ctx.font = '700 34px Georgia, serif';
          ctx.textAlign = 'left';
          ctx.fillText(line.text, x, y);
          ctx.fillStyle = 'rgba(127,231,255,0.35)';
          ctx.fillRect(x, y + 24, width, 2);
          y += rowStep + 2;
          continue;
        }
        if (line.active) {
          ctx.fillStyle = 'rgba(89,255,192,0.16)';
          ctx.beginPath();
          ctx.roundRect(x - 14, y - rowStep / 2, width + 28, rowStep - 2, 10);
          ctx.fill();
          ctx.strokeStyle = 'rgba(89,255,192,0.65)';
          ctx.lineWidth = 2;
          ctx.stroke();
        }
        // Key in gold, label/detail in cream; shrink to fit the column.
        let size = 35;
        const setFonts = (): void => {
          ctx.font = `700 ${size}px system-ui, sans-serif`;
        };
        setFonts();
        const keyWidth = ctx.measureText(`${line.key}  `).width;
        ctx.font = `${size}px system-ui, sans-serif`;
        while (size > 22 && keyWidth + ctx.measureText(line.text).width > width) {
          size -= 2;
          setFonts();
          ctx.font = `${size}px system-ui, sans-serif`;
        }
        ctx.textAlign = 'left';
        ctx.fillStyle = line.active ? '#59ffc0' : '#ffd94d';
        ctx.font = `700 ${size}px system-ui, sans-serif`;
        ctx.fillText(line.key, x, y);
        ctx.fillStyle = line.active ? '#ffffff' : 'rgba(244,236,216,0.92)';
        ctx.font = `${size}px system-ui, sans-serif`;
        ctx.fillText(line.text, x + keyWidth, y);
        y += rowStep;
      }
    };
    drawColumn(illo.left, 84, 740);
    drawColumn(illo.right, 888, 708);

    ctx.fillStyle = 'rgba(244,236,216,0.72)';
    ctx.font = 'italic 31px Georgia, serif';
    ctx.textAlign = 'center';
    ctx.fillText(illo.footer, W / 2, H - 76);
    if (this.tabletTexture) this.tabletTexture.needsUpdate = true;
  }

  /** Diegetic tool/selection label floating west of the Core (follows it). */
  buildToolLabel(): void {
    this.toolLabel = makeTextSprite('', {
      lineHeight: 0.21 * MENU_SCALE,
      maxWorldWidth: 3.0 * MENU_SCALE,
      wrapWidthPx: 860,
      align: 'left',
      background: 'rgba(10, 8, 20, 0.62)',
      borderColor: 'rgba(255, 217, 77, 0.45)',
    });
    this.toolLabel.sprite.position.set(-1.4, 3.15, -0.5);
    this.host.staticEntities.push(this.host.world.createTransformEntity(this.toolLabel.sprite));
  }

  buildStatPanel(): void {
    const canvas = document.createElement('canvas');
    canvas.width = 1024;
    canvas.height = 1280;
    this.statCanvas = canvas;
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    texture.anisotropy = 4;
    this.statTexture = texture;
    const material = new MeshBasicMaterial({ map: texture, transparent: true });
    material.userData.owned = true;
    const group = new Group();
    const face = new Mesh(new PlaneGeometry(STAT_PANEL_SIZE.w, STAT_PANEL_SIZE.h), material);
    group.add(face);
    const mats = getVoxelMaterials();
    const hw = STAT_PANEL_SIZE.w / 2;
    const hh = STAT_PANEL_SIZE.h / 2;
    group.add(voxelBox(mats.runes, STAT_PANEL_SIZE.w + 0.08, 0.05, 0.05, 0, hh + 0.03, -0.02));
    group.add(voxelBox(mats.runes, STAT_PANEL_SIZE.w + 0.08, 0.05, 0.05, 0, -hh - 0.03, -0.02));
    group.add(voxelBox(mats.rockDark, 0.05, STAT_PANEL_SIZE.h + 0.08, 0.05, -hw - 0.03, 0, -0.02));
    group.add(voxelBox(mats.rockDark, 0.05, STAT_PANEL_SIZE.h + 0.08, 0.05, hw + 0.03, 0, -0.02));
    group.position.set(0, 1.4, 0.6);
    group.scale.setScalar(0.001);
    group.visible = false;
    this.statGroup = group;
    // Clicking the panel puts it away (the only panel interaction).
    this.host.makeClickable(group, () => {
      if (this.statModel.open) this.host.toggleStatScreen();
    });
  }

  refreshStatData(): void {
    this.statRefreshAt = this.host.elapsed();
    const state = this.host.engine.getState();
    try {
      this.statData = buildStatScreen(state, this.host.settings());
      this.statModel.setPageCount(paginateStatScreen(this.statData, 19).length);
      return;
    } catch {
      // Fall through to the minimal error panel.
    }
    this.statData = fallbackStatScreen(state);
    this.statModel.setPageCount(paginateStatScreen(this.statData, 19).length);
  }

  drawStatPanel(): void {
    const canvas = this.statCanvas;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx || !this.statData) return;
    const pages = paginateStatScreen(this.statData, 19);
    this.statModel.setPageCount(pages.length);
    const page = pages[this.statModel.page] ?? pages[0];
    const W = canvas.width;
    const H = canvas.height;
    const grad = ctx.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, '#241f38');
    grad.addColorStop(1, '#17132a');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = 'rgba(255,217,77,0.6)';
    ctx.lineWidth = 5;
    ctx.strokeRect(22, 22, W - 44, H - 44);
    ctx.strokeStyle = 'rgba(127,231,255,0.35)';
    ctx.lineWidth = 2;
    ctx.strokeRect(38, 38, W - 76, H - 76);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#ffd94d';
    ctx.font = '700 46px Georgia, serif';
    ctx.fillText(this.statData.title, W / 2, 84);
    ctx.fillStyle = 'rgba(244,236,216,0.65)';
    ctx.font = 'italic 27px Georgia, serif';
    ctx.fillText(`read-only ledger · page ${this.statModel.page + 1}/${pages.length}`, W / 2, 128);
    let y = 188;
    for (const section of page) {
      ctx.textAlign = 'left';
      ctx.fillStyle = '#7fe7ff';
      ctx.font = '700 33px Georgia, serif';
      ctx.fillText(section.heading.toUpperCase(), 72, y);
      ctx.fillStyle = 'rgba(127,231,255,0.35)';
      ctx.fillRect(72, y + 24, W - 144, 2);
      y += 52;
      ctx.font = '29px system-ui, sans-serif';
      for (const line of section.lines) {
        ctx.fillStyle = 'rgba(244,236,216,0.94)';
        // Shrink long lines to fit rather than clipping them.
        let size = 29;
        ctx.font = `${size}px system-ui, sans-serif`;
        while (size > 19 && ctx.measureText(line).width > W - 144) {
          size -= 2;
          ctx.font = `${size}px system-ui, sans-serif`;
        }
        ctx.fillText(line, 72, y);
        y += 40;
      }
      y += 22;
    }
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(244,236,216,0.6)';
    ctx.font = 'italic 26px Georgia, serif';
    ctx.fillText(
      'Q/E page · Tab/G or click panel to put away · act by clicking the dungeon',
      W / 2,
      H - 64,
    );
    if (this.statTexture) this.statTexture.needsUpdate = true;
  }
}
