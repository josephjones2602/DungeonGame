/**
 * Player-screen description HUD (Joseph, 2027-01-01: "Make all
 * description boxes a hud on the player screen").
 *
 * This supersedes wall-touch anchoring and wrist placement FOR
 * DESCRIPTION BOXES: hover descriptions, dialogue/storylet lines,
 * refusals, toasts, the objective, and status descriptions all route
 * into ONE small panel low on the player screen. Latest instruction
 * wins over the earlier nothing-in-front-of-eyes rule for these
 * boxes, so the panel stays small, low, and fades to just the
 * objective/status footer when nothing transient is happening.
 *
 * One model drives both surfaces so content/priority are identical:
 * - VR: a head-locked sprite ~1.35 m out, dropped ~24° below centre,
 *   following the head with lag + deadzone (no swim, no jitter).
 * - Desktop/mobile: a DOM panel bottom-centre.
 *
 * World markers that are not description boxes (ghost preview,
 * kill-zone tint, chevrons, Core, room signage, HP bars) stay in the
 * world. The wrist watch remains for mode/selection + the wheel menu.
 */

export type HudCategory = 'dialogue' | 'refusal' | 'hover' | 'toast' | 'objective' | 'status';

/** Lower wins. Dialogue > refusal > hover > toast > objective > status. */
export const HUD_PRIORITY: Record<HudCategory, number> = {
  dialogue: 0,
  refusal: 1,
  hover: 2,
  toast: 3,
  objective: 4,
  status: 5,
};

const HUD_ICON: Record<HudCategory, string> = {
  dialogue: '💬',
  refusal: '⛔',
  hover: '👉',
  toast: '•',
  objective: '◎',
  status: '◆',
};

/** Per-category character caps: plain truncation, never a giant box. */
export const HUD_MAX_CHARS: Record<HudCategory, number> = {
  dialogue: 170,
  refusal: 150,
  hover: 130,
  toast: 150,
  objective: 120,
  status: 175,
};

/** Default seconds a transient entry lives (persistent ones: Infinity). */
export const HUD_DEFAULT_TTL: Record<HudCategory, number> = {
  dialogue: 9,
  refusal: 6,
  hover: Number.POSITIVE_INFINITY,
  toast: 6,
  objective: Number.POSITIVE_INFINITY,
  status: Number.POSITIVE_INFINITY,
};

/* VR placement: small angular size, low in view. */
export const HUD_DISTANCE_M = 1.35;
export const HUD_DROP_RAD = 0.42; // ~24° below head centre
export const HUD_MAX_WIDTH_M = 0.72; // ≈30° wide at HUD_DISTANCE_M
export const HUD_LINE_HEIGHT_M = 0.041;
export const HUD_DEADZONE_RAD = 0.06;

export interface HudLine {
  category: HudCategory;
  text: string;
}

export interface HudFrame {
  lines: HudLine[];
  /** 0 = hidden (nothing to describe). */
  opacity: number;
  /** Single text block for the VR sprite / DOM panel (parity). */
  text: string;
}

interface HudEntry {
  text: string;
  expiresAt: number;
}

function clean(text: string, max: number): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length <= max ? flat : `${flat.slice(0, max - 1)}…`;
}

/**
 * The unified description queue: one entry per category (newer text
 * replaces older in the same category, so nothing duplicates), composed
 * by priority into at most three stacked compact lines: the primary
 * entry, plus the objective and status footers when they are not
 * already primary.
 */
export class HudModel {
  private readonly entries = new Map<HudCategory, HudEntry>();

  set(category: HudCategory, text: string, now: number, ttl?: number): void {
    const cleaned = clean(text, HUD_MAX_CHARS[category]);
    if (!cleaned) {
      this.entries.delete(category);
      return;
    }
    const life = ttl ?? HUD_DEFAULT_TTL[category];
    this.entries.set(category, {
      text: cleaned,
      expiresAt: Number.isFinite(life) ? now + life : Number.POSITIVE_INFINITY,
    });
  }

  clear(category: HudCategory): void {
    this.entries.delete(category);
  }

  has(category: HudCategory, now: number): boolean {
    const entry = this.entries.get(category);
    return !!entry && now < entry.expiresAt;
  }

  compose(now: number, opts: { reducedFlashing?: boolean } = {}): HudFrame {
    const active = [...this.entries.entries()]
      .filter(([, e]) => now < e.expiresAt)
      .sort((a, b) => HUD_PRIORITY[a[0]] - HUD_PRIORITY[b[0]]);
    if (active.length === 0) return { lines: [], opacity: 0, text: '' };

    const picked: Array<[HudCategory, HudEntry]> = [active[0]];
    for (const footer of ['objective', 'status'] as const) {
      const found = active.find(([c]) => c === footer);
      if (found && found !== active[0]) picked.push(found);
    }
    const lines = picked.map(([category, e]) => ({
      category,
      text: `${HUD_ICON[category]} ${e.text}`,
    }));

    // Fade only the transient primary near expiry; the persistent
    // footer keeps the panel present. Reduced flashing: hard step.
    const primary = active[0][1];
    let opacity = 0.96;
    if (Number.isFinite(primary.expiresAt)) {
      const left = primary.expiresAt - now;
      if (left < 0.8) opacity = opts.reducedFlashing ? 0.96 : Math.max(0.25, left / 0.8);
    }
    return { lines, opacity, text: lines.map((l) => l.text).join('\n') };
  }
}

/**
 * Head-follow with lag + deadzone: small head movements inside the
 * deadzone do not move the HUD at all; larger turns ease after the
 * head; a huge jump (teleport/turn snap) re-centres immediately.
 */
export class HudFollower {
  yaw: number | null = null;
  pitch: number | null = null;

  follow(headYaw: number, headPitch: number, dt: number): { yaw: number; pitch: number } {
    if (this.yaw === null || this.pitch === null || dt <= 0) {
      this.yaw = headYaw;
      this.pitch = headPitch;
      return { yaw: this.yaw, pitch: this.pitch };
    }
    let dyaw = headYaw - this.yaw;
    while (dyaw > Math.PI) dyaw -= Math.PI * 2;
    while (dyaw < -Math.PI) dyaw += Math.PI * 2;
    const dpitch = headPitch - this.pitch;
    if (Math.abs(dyaw) > 1.2 || Math.abs(dpitch) > 1.2) {
      this.yaw = headYaw;
      this.pitch = headPitch;
      return { yaw: this.yaw, pitch: this.pitch };
    }
    const k = 1 - Math.exp(-dt * 6);
    if (Math.abs(dyaw) > HUD_DEADZONE_RAD) {
      this.yaw += (dyaw - Math.sign(dyaw) * HUD_DEADZONE_RAD) * k;
    }
    if (Math.abs(dpitch) > HUD_DEADZONE_RAD) {
      this.pitch += (dpitch - Math.sign(dpitch) * HUD_DEADZONE_RAD) * k;
    }
    return { yaw: this.yaw, pitch: this.pitch };
  }

  reset(): void {
    this.yaw = null;
    this.pitch = null;
  }
}

/** World position of the HUD panel for a head pose + followed angles. */
export function hudWorldPosition(
  head: { x: number; y: number; z: number },
  yaw: number,
  pitch: number,
): { x: number; y: number; z: number } {
  const p = pitch - HUD_DROP_RAD;
  const cp = Math.cos(p);
  return {
    x: head.x - Math.sin(yaw) * cp * HUD_DISTANCE_M,
    y: head.y + Math.sin(p) * HUD_DISTANCE_M,
    z: head.z - Math.cos(yaw) * cp * HUD_DISTANCE_M,
  };
}

/** Label-scale comfort setting, clamped like TextSprite's factor. */
export function hudScaleFactor(labelScale: number): number {
  return Math.min(2, Math.max(0.5, Number.isFinite(labelScale) ? labelScale : 1));
}

/**
 * Desktop/mobile DOM HUD: same model text, bottom-centre small panel
 * above the minimal bottom bar. Pointer-events none — it describes,
 * it never intercepts clicks.
 */
export class DomHud {
  private readonly el: HTMLDivElement;
  private lastText = '';

  constructor(root: HTMLElement = document.body) {
    this.el = document.createElement('div');
    this.el.className = 'dc-description-hud';
    this.el.setAttribute('aria-live', 'polite');
    this.el.style.cssText =
      'position:fixed;left:50%;bottom:64px;transform:translateX(-50%);z-index:29;' +
      'max-width:min(92vw,520px);pointer-events:none;text-align:center;' +
      'padding:6px 12px;border-radius:10px;background:rgba(8,20,18,.88);' +
      'border:1px solid rgba(89,255,192,.55);color:#f4ecd8;' +
      'font:12px/1.45 system-ui,"Segoe UI",Roboto,sans-serif;white-space:pre-line;' +
      'opacity:0;transition:opacity .25s ease;';
    root.appendChild(this.el);
  }

  update(frame: HudFrame, labelScale: number, reducedFlashing: boolean): void {
    if (frame.text !== this.lastText) {
      this.lastText = frame.text;
      this.el.textContent = frame.text;
    }
    this.el.style.fontSize = `${Math.round(12 * hudScaleFactor(labelScale))}px`;
    this.el.style.transition = reducedFlashing ? 'none' : 'opacity .25s ease';
    this.el.style.opacity = String(frame.opacity);
    this.el.style.display = frame.opacity > 0 ? 'block' : 'none';
  }

  dispose(): void {
    this.el.remove();
  }
}
