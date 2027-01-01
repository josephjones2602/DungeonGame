/**
 * Real edge HUD (Joseph, 2027-01-01: "Make the hud a real hud.
 * Put it on the edges as text with a see through background").
 *
 * Description text is pinned to the screen EDGES as bare text over a
 * transparent background — no solid panel box, only a faint text
 * shadow/outline for readability. The centre of the screen is
 * completely clear.
 *
 * Edge layout (identical zones in VR and on desktop/mobile):
 * - top-left:     objective
 * - top-right:    toasts / alerts
 * - bottom-left:  resources / status (mana, level, emission, guild)
 * - bottom-centre: hover description + dialogue (subtitle style)
 * - bottom-right: mode / selection
 *
 * One model drives both surfaces so content/priority/expiry match:
 * - VR: small transparent text sprites head-locked at angular edge
 *   offsets (~1.35 m out), following the head with lag + deadzone.
 * - Desktop/mobile: fixed DOM text in the corners/edges,
 *   background: transparent, text-shadow only.
 *
 * Each zone fades/expires independently; priority applies within a
 * zone (bottom-centre: dialogue > refusal > hover). World markers
 * that are not description boxes stay in the world; the wrist watch
 * remains for the wheel menu.
 */

export type HudCategory =
  'dialogue' | 'refusal' | 'hover' | 'toast' | 'objective' | 'status' | 'mode';

export type HudZone = 'topLeft' | 'topRight' | 'bottomLeft' | 'bottomCenter' | 'bottomRight';

export const HUD_ZONES: readonly HudZone[] = [
  'topLeft',
  'topRight',
  'bottomLeft',
  'bottomCenter',
  'bottomRight',
];

/** Which screen edge each category lives on. */
export const HUD_CATEGORY_ZONE: Record<HudCategory, HudZone> = {
  objective: 'topLeft',
  toast: 'topRight',
  status: 'bottomLeft',
  dialogue: 'bottomCenter',
  refusal: 'bottomCenter',
  hover: 'bottomCenter',
  mode: 'bottomRight',
};

/** Lower wins within a zone. Dialogue > refusal > hover. */
export const HUD_PRIORITY: Record<HudCategory, number> = {
  dialogue: 0,
  refusal: 1,
  hover: 2,
  toast: 3,
  objective: 4,
  status: 5,
  mode: 6,
};

const HUD_ICON: Record<HudCategory, string> = {
  dialogue: '💬',
  refusal: '⛔',
  hover: '👉',
  toast: '•',
  objective: '◎',
  status: '◆',
  mode: '▸',
};

/** Per-category character caps: plain truncation, never a giant box. */
export const HUD_MAX_CHARS: Record<HudCategory, number> = {
  dialogue: 170,
  refusal: 150,
  hover: 130,
  toast: 150,
  objective: 120,
  status: 175,
  mode: 140,
};

/** Default seconds a transient entry lives (persistent ones: Infinity). */
export const HUD_DEFAULT_TTL: Record<HudCategory, number> = {
  dialogue: 9,
  refusal: 6,
  hover: Number.POSITIVE_INFINITY,
  toast: 6,
  objective: Number.POSITIVE_INFINITY,
  status: Number.POSITIVE_INFINITY,
  mode: Number.POSITIVE_INFINITY,
};

/* VR placement: edge-pinned angular offsets, centre clear. */
export const HUD_DISTANCE_M = 1.35;
export const HUD_LINE_HEIGHT_M = 0.036;
export const HUD_DEADZONE_RAD = 0.06;
/** See-through: no panel fill, no border — shadow/outline only. */
export const HUD_BACKGROUND = 'transparent';

export interface HudZoneLayout {
  /** Radians right of head centre (negative = left edge). */
  yawOffsetRad: number;
  /** Radians above head centre (negative = bottom edge). */
  pitchOffsetRad: number;
  maxWidthM: number;
  align: 'left' | 'center' | 'right';
}

/**
 * Zone centres sit in the periphery of a Quest-class FOV; even at
 * full width a corner zone's inner edge stays >15° from centre, and
 * top/bottom zones stay >18° from centre vertically, so the middle
 * of the screen carries no text at all.
 */
export const HUD_ZONE_LAYOUT: Record<HudZone, HudZoneLayout> = {
  topLeft: { yawOffsetRad: -0.5, pitchOffsetRad: 0.4, maxWidthM: 0.52, align: 'left' },
  topRight: { yawOffsetRad: 0.5, pitchOffsetRad: 0.4, maxWidthM: 0.52, align: 'right' },
  bottomLeft: { yawOffsetRad: -0.5, pitchOffsetRad: -0.4, maxWidthM: 0.52, align: 'left' },
  bottomCenter: { yawOffsetRad: 0, pitchOffsetRad: -0.44, maxWidthM: 0.72, align: 'center' },
  bottomRight: { yawOffsetRad: 0.5, pitchOffsetRad: -0.4, maxWidthM: 0.52, align: 'right' },
};

export interface HudLine {
  category: HudCategory;
  zone: HudZone;
  text: string;
}

export interface HudZoneFrame {
  lines: HudLine[];
  /** 0 = hidden (nothing in this zone). */
  opacity: number;
  text: string;
}

export interface HudFrame {
  zones: Record<HudZone, HudZoneFrame>;
  /** All visible lines, priority order (diagnostics/tests). */
  lines: HudLine[];
  /** Highest zone opacity; 0 = HUD fully hidden. */
  opacity: number;
  /** Zone texts joined (diagnostics/tests; surfaces render per zone). */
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

export function emptyHudFrame(): HudFrame {
  return {
    zones: Object.fromEntries(HUD_ZONES.map((z) => [z, emptyZone()])) as Record<
      HudZone,
      HudZoneFrame
    >,
    lines: [],
    opacity: 0,
    text: '',
  };
}

function emptyZone(): HudZoneFrame {
  return { lines: [], opacity: 0, text: '' };
}

/**
 * The unified description queue: one entry per category (newer text
 * replaces older in the same category, so nothing duplicates),
 * composed per edge zone. A zone shows its highest-priority active
 * entry only (bottom-centre is subtitle-style, wrapping to at most
 * two rendered lines by width); zones fade/expire independently.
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
    const zones = Object.fromEntries(HUD_ZONES.map((z) => [z, emptyZone()])) as Record<
      HudZone,
      HudZoneFrame
    >;
    const active = [...this.entries.entries()]
      .filter(([, e]) => now < e.expiresAt)
      .sort((a, b) => HUD_PRIORITY[a[0]] - HUD_PRIORITY[b[0]]);

    // Highest-priority active entry per zone wins that edge.
    const winners = new Map<HudZone, [HudCategory, HudEntry]>();
    for (const [category, entry] of active) {
      const zone = HUD_CATEGORY_ZONE[category];
      if (!winners.has(zone)) winners.set(zone, [category, entry]);
    }

    const lines: HudLine[] = [];
    for (const zone of HUD_ZONES) {
      const winner = winners.get(zone);
      if (!winner) continue;
      const [category, entry] = winner;
      const line: HudLine = { category, zone, text: `${HUD_ICON[category]} ${entry.text}` };
      // Fade only this zone near its entry's expiry; other edges are
      // unaffected. Reduced flashing: hard step, no fade.
      let opacity = 0.96;
      if (Number.isFinite(entry.expiresAt)) {
        const left = entry.expiresAt - now;
        if (left < 0.8) opacity = opts.reducedFlashing ? 0.96 : Math.max(0.25, left / 0.8);
      }
      zones[zone] = { lines: [line], opacity, text: line.text };
      lines.push(line);
    }
    lines.sort((a, b) => HUD_PRIORITY[a.category] - HUD_PRIORITY[b.category]);

    return {
      zones,
      lines,
      opacity: Math.max(0, ...HUD_ZONES.map((z) => zones[z].opacity)),
      text: lines.map((l) => l.text).join('\n'),
    };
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

/** World position of one edge zone for a head pose + followed angles. */
export function hudZoneWorldPosition(
  head: { x: number; y: number; z: number },
  yaw: number,
  pitch: number,
  zone: HudZone,
): { x: number; y: number; z: number } {
  const layout = HUD_ZONE_LAYOUT[zone];
  // Positive yawOffset = right edge: at yaw 0 that is +x.
  const y = yaw - layout.yawOffsetRad;
  const p = pitch + layout.pitchOffsetRad;
  const cp = Math.cos(p);
  return {
    x: head.x - Math.sin(y) * cp * HUD_DISTANCE_M,
    y: head.y + Math.sin(p) * HUD_DISTANCE_M,
    z: head.z - Math.cos(y) * cp * HUD_DISTANCE_M,
  };
}

/** Label-scale comfort setting, clamped like TextSprite's factor. */
export function hudScaleFactor(labelScale: number): number {
  return Math.min(2, Math.max(0.5, Number.isFinite(labelScale) ? labelScale : 1));
}

/** Desktop/mobile CSS anchor per zone: fixed to the screen edges. */
export const HUD_DOM_ZONE_CSS: Record<HudZone, string> = {
  topLeft: 'top:14px;left:16px;text-align:left;max-width:min(38vw,340px);',
  topRight: 'top:14px;right:16px;text-align:right;max-width:min(38vw,340px);',
  bottomLeft: 'bottom:64px;left:16px;text-align:left;max-width:min(38vw,340px);',
  bottomCenter:
    'bottom:64px;left:50%;transform:translateX(-50%);text-align:center;max-width:min(72vw,560px);',
  bottomRight: 'bottom:64px;right:16px;text-align:right;max-width:min(38vw,340px);',
};

/**
 * Desktop/mobile DOM HUD: same zones/content as VR, bare text pinned
 * to the screen edges over a transparent background (text-shadow
 * only, no panel/border). Pointer-events none — it describes, it
 * never intercepts clicks.
 */
export class DomHud {
  private readonly els = new Map<HudZone, HTMLDivElement>();
  private readonly lastText = new Map<HudZone, string>();

  constructor(root: HTMLElement = document.body) {
    for (const zone of HUD_ZONES) {
      const el = document.createElement('div');
      el.className = `dc-description-hud dc-hud-${zone}`;
      el.dataset.hudZone = zone;
      if (zone === 'bottomCenter') el.setAttribute('aria-live', 'polite');
      el.style.cssText =
        `position:fixed;${HUD_DOM_ZONE_CSS[zone]}z-index:29;pointer-events:none;` +
        'background:transparent;border:none;padding:0;color:#f4ecd8;' +
        'font:12px/1.45 system-ui,"Segoe UI",Roboto,sans-serif;white-space:pre-line;' +
        'text-shadow:0 1px 3px rgba(0,0,0,.95),0 0 8px rgba(0,0,0,.8);' +
        'opacity:0;transition:opacity .25s ease;';
      root.appendChild(el);
      this.els.set(zone, el);
    }
  }

  update(frame: HudFrame, labelScale: number, reducedFlashing: boolean): void {
    for (const zone of HUD_ZONES) {
      const el = this.els.get(zone);
      if (!el) continue;
      const zoneFrame = frame.zones[zone];
      if (zoneFrame.text !== this.lastText.get(zone)) {
        this.lastText.set(zone, zoneFrame.text);
        el.textContent = zoneFrame.text;
      }
      el.style.fontSize = `${Math.round(12 * hudScaleFactor(labelScale))}px`;
      el.style.transition = reducedFlashing ? 'none' : 'opacity .25s ease';
      el.style.opacity = String(zoneFrame.opacity);
      el.style.display = zoneFrame.opacity > 0 ? 'block' : 'none';
    }
  }

  dispose(): void {
    for (const el of this.els.values()) el.remove();
    this.els.clear();
  }
}
