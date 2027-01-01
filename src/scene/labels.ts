/**
 * Procedural canvas-texture text sprites for in-world labels.
 *
 * Descriptions live on the edge HUD (hud.ts); these sprites serve the
 * HUD zones plus remaining world signage and on-demand panels. Each TextSprite owns one canvas + CanvasTexture + Sprite;
 * setText() redraws only when the text actually changes, so callers may
 * push state at notify rate (~10Hz) without repainting every time.
 *
 * Import Three.js ONLY from '@iwsdk/core' (it re-exports Three).
 */
import {
  CanvasTexture,
  LinearFilter,
  type Object3D,
  Sprite,
  SpriteMaterial,
  SRGBColorSpace,
} from '@iwsdk/core';
/**
 * Every text sprite shrinks by this linear factor (~46% of the
 * pre-2027-01-01 area); comfort label-scale multiplies on top.
 */
export const LABEL_LINEAR_SCALE = 0.68;

export interface TextSpriteOptions {
  /** World height of one text line, in metres. Default 0.22. */
  lineHeight?: number;
  /** Cap on total sprite width in metres; wider text shrinks to fit. */
  maxWorldWidth?: number;
  /** Wrap width in canvas pixels before scaling. Default 720. */
  wrapWidthPx?: number;
  color?: string;
  /** Panel fill behind the text; pass 'transparent' for bare text. */
  background?: string;
  borderColor?: string;
  bold?: boolean;
  align?: 'center' | 'left' | 'right';
  /** Faint shadow/outline behind bare text (edge HUD readability). */
  textShadow?: boolean;
  /**
   * false renders through walls (core status / narrative / toast stay
   * readable from anywhere in the dungeon). Default true.
   */
  depthTest?: boolean;
  opacity?: number;
  /** Explicit render order (stable sorting for through-wall labels). */
  renderOrder?: number;
  /** Comfort label-size multiplier; can be changed live. */
  scaleFactor?: number;
}

const FONT_PX = 46;
const LINE_PX = 58;
const PAD_X = 26;
const PAD_Y = 16;

function fontString(bold: boolean): string {
  return `${bold ? '700' : '500'} ${FONT_PX}px system-ui, "Segoe UI", Roboto, Helvetica, Arial, sans-serif`;
}

/** Greedy word wrap; hard-breaks words longer than the wrap width. */
function wrapLines(ctx: CanvasRenderingContext2D, text: string, maxWidthPx: number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split('\n')) {
    if (paragraph.length === 0) {
      lines.push('');
      continue;
    }
    let current = '';
    for (let word of paragraph.split(/\s+/)) {
      while (ctx.measureText(word).width > maxWidthPx && word.length > 1) {
        let cut = word.length - 1;
        while (cut > 1 && ctx.measureText(word.slice(0, cut)).width > maxWidthPx) {
          cut--;
        }
        if (current) {
          lines.push(current);
          current = '';
        }
        lines.push(word.slice(0, cut));
        word = word.slice(cut);
      }
      const candidate = current ? `${current} ${word}` : word;
      if (current && ctx.measureText(candidate).width > maxWidthPx) {
        lines.push(current);
        current = word;
      } else {
        current = candidate;
      }
    }
    lines.push(current);
  }
  return lines.length > 0 ? lines : [''];
}

export class TextSprite {
  readonly sprite: Sprite;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly texture: CanvasTexture;
  private readonly material: SpriteMaterial;
  private readonly opts: Required<
    Pick<TextSpriteOptions, 'lineHeight' | 'maxWorldWidth' | 'wrapWidthPx'>
  > &
    TextSpriteOptions;
  private currentText: string | null = null;
  private scaleFactor = 1;
  private disposed = false;

  constructor(text: string, options: TextSpriteOptions = {}) {
    // Every description box shrinks by the same linear factor
    // (~46% area); comfort label-scale multiplies on top.
    this.opts = {
      lineHeight: (options.lineHeight ?? 0.22) * LABEL_LINEAR_SCALE,
      maxWorldWidth: (options.maxWorldWidth ?? 3.4) * LABEL_LINEAR_SCALE,
      wrapWidthPx: options.wrapWidthPx ?? 720,
      ...options,
    };
    this.canvas = document.createElement('canvas');
    this.canvas.width = 64;
    this.canvas.height = 64;
    const ctx = this.canvas.getContext('2d');
    if (!ctx) throw new Error('2d canvas context unavailable for TextSprite');
    this.ctx = ctx;
    this.texture = new CanvasTexture(this.canvas);
    this.texture.colorSpace = SRGBColorSpace;
    this.texture.magFilter = LinearFilter;
    this.texture.minFilter = LinearFilter;
    this.texture.generateMipmaps = false;
    this.material = new SpriteMaterial({
      map: this.texture,
      transparent: true,
      opacity: options.opacity ?? 1,
      depthTest: options.depthTest ?? true,
      depthWrite: false,
      alphaTest: 0.02,
    });
    this.scaleFactor = Math.min(2, Math.max(0.5, options.scaleFactor ?? 1));
    this.sprite = new Sprite(this.material);
    this.sprite.renderOrder = options.renderOrder ?? (options.depthTest === false ? 50 : 10);
    // Lets generic scene teardown dispose labels without knowing the class.
    this.sprite.userData.disposeLabel = (): void => this.dispose();
    this.setText(text);
  }

  /** Redraw only when the text changed. Returns true if it repainted. */
  setText(text: string): boolean {
    if (this.disposed || text === this.currentText) return false;
    this.currentText = text;
    const { ctx, canvas } = this;
    ctx.font = fontString(this.opts.bold ?? true);
    const lines = wrapLines(ctx, text, this.opts.wrapWidthPx);
    let widest = 0;
    for (const line of lines) {
      widest = Math.max(widest, ctx.measureText(line).width);
    }
    const width = Math.max(64, Math.ceil(widest) + PAD_X * 2);
    const height = lines.length * LINE_PX + PAD_Y * 2;
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    // Resizing the canvas resets context state; set everything again.
    ctx.clearRect(0, 0, width, height);
    const background = this.opts.background ?? 'rgba(10, 8, 20, 0.72)';
    if (background !== 'transparent') {
      const r = 18;
      ctx.beginPath();
      ctx.roundRect(2, 2, width - 4, height - 4, r);
      ctx.fillStyle = background;
      ctx.fill();
      ctx.strokeStyle = this.opts.borderColor ?? 'rgba(127, 231, 255, 0.45)';
      ctx.lineWidth = 3;
      ctx.stroke();
    }
    ctx.font = fontString(this.opts.bold ?? true);
    ctx.fillStyle = this.opts.color ?? '#f4ecd8';
    ctx.textBaseline = 'middle';
    const align = this.opts.align ?? 'center';
    ctx.textAlign = align;
    const x = align === 'center' ? width / 2 : align === 'right' ? width - PAD_X : PAD_X;
    if (this.opts.textShadow) {
      ctx.shadowColor = 'rgba(0, 0, 0, 0.95)';
      ctx.shadowBlur = 7;
      ctx.shadowOffsetY = 2;
    }
    lines.forEach((line, i) => {
      ctx.fillText(line, x, PAD_Y + LINE_PX * (i + 0.5));
    });
    this.texture.needsUpdate = true;

    // Scale: one canvas line == lineHeight metres, shrink if too wide.
    // Comfort scaleFactor multiplies both line height and width cap.
    let scaleY = (height / LINE_PX) * this.opts.lineHeight * this.scaleFactor;
    let scaleX = scaleY * (width / height);
    const maxWidth = this.opts.maxWorldWidth * this.scaleFactor;
    if (scaleX > maxWidth) {
      const shrink = maxWidth / scaleX;
      scaleX *= shrink;
      scaleY *= shrink;
    }
    this.sprite.scale.set(scaleX, scaleY, 1);
    return true;
  }

  /** Live comfort label-size change; redraws current text at new scale. */
  setScaleFactor(factor: number): void {
    const next = Math.min(2, Math.max(0.5, Number.isFinite(factor) ? factor : 1));
    if (next === this.scaleFactor) return;
    this.scaleFactor = next;
    const text = this.currentText;
    this.currentText = null;
    if (text !== null) this.setText(text);
  }

  setOpacity(opacity: number): void {
    this.material.opacity = opacity;
    this.sprite.visible = opacity > 0.01;
  }

  get opacity(): number {
    return this.material.opacity;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.sprite.removeFromParent();
    this.texture.dispose();
    this.material.dispose();
  }
}

/** Convenience factory mirroring the other procedural builders. */
export function makeTextSprite(text: string, options?: TextSpriteOptions): TextSprite {
  return new TextSprite(text, options);
}

/** Truncate with an ellipsis for speech/toast labels. */
export function truncateText(text: string, maxChars: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length <= maxChars ? clean : `${clean.slice(0, maxChars - 1)}…`;
}

/**
 * Dispose every text label under `root`. Collect first: label disposal
 * removes sprites from their parents, and mutating children
 * mid-traverse makes Three walk an undefined child (this crashed
 * Continue-load when room signatures changed).
 */
export function disposeLabelsIn(root: Object3D): void {
  const disposers: Array<() => void> = [];
  root.traverse((obj) => {
    const dispose = obj.userData.disposeLabel as (() => void) | undefined;
    if (dispose) disposers.push(dispose);
  });
  for (const dispose of disposers) dispose();
}
