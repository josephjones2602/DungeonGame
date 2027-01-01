/**
 * Juice & confirmation: one place deciding how an action *feels* —
 * which sound, how strong a controller pulse, how much dust — so
 * success, refusal, digging, and danger are unmistakable without
 * reading a label. Pure decision logic + a pooled particle burst
 * simulation (no Three.js here; dungeonScene renders the pool).
 *
 * Comfort: reduced-flashing shrinks particle counts and makes
 * indicators static instead of pulsing; mute/volume live in audio.
 */
import type { ComfortSettings } from '../game/settings.js';
import type { AudioCue } from './audio.js';

export type FeedbackAction =
  | 'dig'
  | 'trap_place'
  | 'monster_spawn'
  | 'success'
  | 'refusal'
  | 'objective'
  | 'party_entry'
  | 'undo';

export interface FeedbackSpec {
  cue: AudioCue;
  /** Controller pulse strength 0..1 and duration ms (VR only). */
  hapticStrength: number;
  hapticMs: number;
  /** Second delayed pulse for refusals (distinct double-buzz). */
  hapticRepeatMs: number;
  /** Dust/spark particles to burst at the action site. */
  particles: number;
  particleColor: string;
}

const BASE: Record<FeedbackAction, FeedbackSpec> = {
  dig: {
    cue: 'dig',
    hapticStrength: 0.85,
    hapticMs: 110,
    hapticRepeatMs: 0,
    particles: 42,
    particleColor: '#c9b18c',
  },
  trap_place: {
    cue: 'trap',
    hapticStrength: 0.6,
    hapticMs: 60,
    hapticRepeatMs: 0,
    particles: 18,
    particleColor: '#ffd76b',
  },
  monster_spawn: {
    cue: 'spawn',
    hapticStrength: 0.65,
    hapticMs: 80,
    hapticRepeatMs: 0,
    particles: 30,
    particleColor: '#9fe8b0',
  },
  success: {
    cue: 'ui',
    hapticStrength: 0.45,
    hapticMs: 40,
    hapticRepeatMs: 0,
    particles: 0,
    particleColor: '#ffffff',
  },
  refusal: {
    cue: 'refuse',
    hapticStrength: 0.9,
    hapticMs: 55,
    hapticRepeatMs: 130,
    particles: 0,
    particleColor: '#ff5566',
  },
  objective: {
    cue: 'objective',
    hapticStrength: 0.5,
    hapticMs: 70,
    hapticRepeatMs: 0,
    particles: 24,
    particleColor: '#7fe7ff',
  },
  party_entry: {
    cue: 'party',
    hapticStrength: 0.7,
    hapticMs: 90,
    hapticRepeatMs: 220,
    particles: 26,
    particleColor: '#ff9a5c',
  },
  undo: {
    cue: 'undo',
    hapticStrength: 0.55,
    hapticMs: 70,
    hapticRepeatMs: 0,
    particles: 20,
    particleColor: '#b8c4d8',
  },
};

/** Feedback for an action under the player's comfort settings. */
export function feedbackFor(
  action: FeedbackAction,
  settings: Pick<ComfortSettings, 'reducedFlashing'>,
): FeedbackSpec {
  const base = BASE[action];
  if (!settings.reducedFlashing) return { ...base };
  // Calm mode: a third of the particles, no repeat buzz.
  return {
    ...base,
    particles: Math.ceil(base.particles / 3),
    hapticRepeatMs: 0,
  };
}

/** Party-entry indicator opacity: pulsing, or static when calmed. */
export function indicatorOpacity(elapsed: number, until: number, reducedFlashing: boolean): number {
  if (elapsed >= until) return 0;
  if (reducedFlashing) return 0.85;
  return 0.55 + 0.4 * Math.abs(Math.sin(elapsed * 3.2));
}

/* ------------------------------------------------------------------ */
/* Pooled particle bursts (simulation only; scene renders Points)      */
/* ------------------------------------------------------------------ */

export const BURST_POOL_SIZE = 288;

export interface BurstParticle {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  /** Seconds of life remaining; <= 0 means the slot is free. */
  life: number;
  maxLife: number;
}

/**
 * Fixed-size particle pool: bursts reuse dead slots, never allocate
 * after construction, and cap total particles so juice can never
 * become a frame-rate problem on Quest.
 */
export class BurstPool {
  readonly particles: BurstParticle[];
  private cursor = 0;

  constructor(size: number = BURST_POOL_SIZE) {
    this.particles = Array.from({ length: size }, () => ({
      x: 0,
      y: -100,
      z: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      life: 0,
      maxLife: 1,
    }));
  }

  /**
   * Emit up to `count` particles at a point. Deterministic spread
   * from a seed so tests can assert exact behaviour; returns how
   * many slots were (re)used.
   */
  burst(at: { x: number; y: number; z: number }, count: number, seed = 1, speed = 1.6): number {
    const wanted = Math.max(0, Math.min(count, this.particles.length));
    let emitted = 0;
    let s = (seed * 2654435761) >>> 0 || 1;
    const rand = (): number => {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 4294967296;
    };
    for (let i = 0; i < wanted; i++) {
      // Round-robin cursor: oldest slots recycle first under load.
      const p = this.particles[this.cursor];
      this.cursor = (this.cursor + 1) % this.particles.length;
      const angle = rand() * Math.PI * 2;
      const radial = (0.25 + rand() * 0.75) * speed;
      p.x = at.x + (rand() - 0.5) * 0.8;
      p.y = at.y + rand() * 0.5;
      p.z = at.z + (rand() - 0.5) * 0.8;
      p.vx = Math.cos(angle) * radial;
      p.vy = 0.8 + rand() * 1.7;
      p.vz = Math.sin(angle) * radial;
      p.maxLife = 0.55 + rand() * 0.75;
      p.life = p.maxLife;
      emitted += 1;
    }
    return emitted;
  }

  /** Advance the pool; gravity pulls dust down, drag settles it. */
  update(dt: number): void {
    if (!Number.isFinite(dt) || dt <= 0) return;
    const step = Math.min(dt, 0.05);
    for (const p of this.particles) {
      if (p.life <= 0) continue;
      p.life -= step;
      if (p.life <= 0) {
        p.y = -100;
        continue;
      }
      p.vy -= 3.4 * step;
      const drag = Math.max(0, 1 - 1.6 * step);
      p.vx *= drag;
      p.vz *= drag;
      p.x += p.vx * step;
      p.y += p.vy * step;
      p.z += p.vz * step;
    }
  }

  aliveCount(): number {
    return this.particles.reduce((n, p) => n + (p.life > 0 ? 1 : 0), 0);
  }
}
