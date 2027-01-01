/**
 * LedgerVisuals: the pull-up read-only stat panel only (canvas
 * texture + pagination model). Tool/status/objective descriptions
 * live on the player-screen HUD (hud.ts), not as world labels.
 * Desktop keyboard help lives in the flat-page overlay/README.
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
import { STAT_PANEL_SIZE } from './modes.js';
import {
  fallbackStatScreen,
  paginateStatScreen,
  type StatScreenData,
  StatScreenModel,
} from './statScreen.js';
import { getVoxelMaterials, voxelBox } from './voxel.js';

/** Rows per ledger page at the modest panel size. */
export const STAT_ROWS_PER_PAGE = 10;

export interface LedgerVisualsHost {
  world: World;
  engine: GameEngine;
  staticEntities: Entity[];
  elapsed: () => number;
  settings: () => ComfortSettings;
  makeClickable: (group: Group, onClick: () => void) => void;
  toggleStatScreen: () => void;
}

export class LedgerVisuals {
  constructor(private readonly host: LedgerVisualsHost) {}

  readonly statModel = new StatScreenModel();
  statGroup: Group | null = null;
  statCanvas: HTMLCanvasElement | null = null;
  statTexture: CanvasTexture | null = null;
  statData: StatScreenData | null = null;
  statRefreshAt = -1;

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
      this.statModel.setPageCount(paginateStatScreen(this.statData, STAT_ROWS_PER_PAGE).length);
      return;
    } catch {
      // Fall through to the minimal error panel.
    }
    this.statData = fallbackStatScreen(state);
    this.statModel.setPageCount(paginateStatScreen(this.statData, STAT_ROWS_PER_PAGE).length);
  }

  drawStatPanel(): void {
    const canvas = this.statCanvas;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx || !this.statData) return;
    const pages = paginateStatScreen(this.statData, STAT_ROWS_PER_PAGE);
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
    ctx.font = '700 58px Georgia, serif';
    ctx.fillText(this.statData.title, W / 2, 84);
    ctx.fillStyle = 'rgba(244,236,216,0.65)';
    ctx.font = 'italic 30px Georgia, serif';
    ctx.fillText(`read-only ledger · page ${this.statModel.page + 1}/${pages.length}`, W / 2, 128);
    let y = 188;
    for (const section of page) {
      ctx.textAlign = 'left';
      ctx.fillStyle = '#7fe7ff';
      ctx.font = '700 44px Georgia, serif';
      ctx.fillText(section.heading.toUpperCase(), 72, y);
      ctx.fillStyle = 'rgba(127,231,255,0.35)';
      ctx.fillRect(72, y + 24, W - 144, 2);
      y += 62;
      ctx.font = '40px system-ui, sans-serif';
      for (const line of section.lines) {
        ctx.fillStyle = 'rgba(244,236,216,0.94)';
        // Shrink long lines to fit rather than clipping them.
        let size = 40;
        ctx.font = `${size}px system-ui, sans-serif`;
        while (size > 26 && ctx.measureText(line).width > W - 144) {
          size -= 2;
          ctx.font = `${size}px system-ui, sans-serif`;
        }
        ctx.fillText(line, 72, y);
        y += 56;
      }
      y += 26;
    }
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(244,236,216,0.6)';
    ctx.font = 'italic 29px Georgia, serif';
    ctx.fillText('Q/E or stick page · Tab/G / A/X put away', W / 2, H - 64);
    if (this.statTexture) this.statTexture.needsUpdate = true;
  }
}
