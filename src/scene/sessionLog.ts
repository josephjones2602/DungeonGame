/**
 * Session test-report log: a local ring buffer Joseph can copy and
 * paste to Boblin after a headset session, turning "sometimes it
 * doesn't work" into reproducible data.
 *
 * Privacy: everything stays in memory on the device until Joseph
 * explicitly copies the report. The report carries game state, the
 * input/refusal/error trail, FPS, build id, VR-vs-desktop, and the
 * browser user-agent string — no names, accounts, or location.
 */
import { SAVE_VERSION } from '../game/save.js';
import type { GameState } from '../game/types.js';
import { objectiveFor, unlocksFor } from '../game/ux.js';

export type SessionLogKind = 'input' | 'refusal' | 'error' | 'info';

export interface SessionLogEntry {
  /** Milliseconds since the log was created (session-relative). */
  atMs: number;
  kind: SessionLogKind;
  message: string;
}

export const SESSION_LOG_CAPACITY = 200;
const MAX_MESSAGE_CHARS = 240;

export interface ReportEnvironment {
  /** True when the report was taken inside an immersive VR session. */
  immersive: boolean;
  userAgent: string;
  /** Bundle/build identifier (script URL tail or 'dev'). */
  buildId: string;
  /** ISO timestamp for the report header. */
  nowIso: string;
}

export class SessionLog {
  private entries: SessionLogEntry[] = [];
  private readonly startedAt: number;
  private frameCount = 0;
  private frameTimeTotal = 0;
  private worstFrameSeconds = 0;

  constructor(
    private readonly capacity: number = SESSION_LOG_CAPACITY,
    now: () => number = () => Date.now(),
  ) {
    this.nowFn = now;
    this.startedAt = now();
  }

  private readonly nowFn: () => number;

  record(kind: SessionLogKind, message: string): void {
    const clean = String(message).replace(/\s+/g, ' ').trim().slice(0, MAX_MESSAGE_CHARS);
    if (!clean) return;
    this.entries.push({ atMs: Math.max(0, this.nowFn() - this.startedAt), kind, message: clean });
    if (this.entries.length > this.capacity) {
      this.entries.splice(0, this.entries.length - this.capacity);
    }
  }

  input(action: string, target?: string): void {
    this.record('input', target ? `${action} → ${target}` : action);
  }

  refusal(action: string, reason: string): void {
    this.record('refusal', `${action}: ${reason}`);
  }

  error(message: string): void {
    this.record('error', message);
  }

  info(message: string): void {
    this.record('info', message);
  }

  /** Feed render-loop deltas; absurd gaps (tab switch) are ignored. */
  sampleFrame(deltaSeconds: number): void {
    if (!Number.isFinite(deltaSeconds) || deltaSeconds <= 0 || deltaSeconds > 0.5) return;
    this.frameCount += 1;
    this.frameTimeTotal += deltaSeconds;
    if (deltaSeconds > this.worstFrameSeconds) this.worstFrameSeconds = deltaSeconds;
  }

  fps(): { avg: number | null; min: number | null; frames: number } {
    if (this.frameCount === 0 || this.frameTimeTotal <= 0) {
      return { avg: null, min: null, frames: 0 };
    }
    return {
      avg: Math.round((this.frameCount / this.frameTimeTotal) * 10) / 10,
      min: this.worstFrameSeconds > 0 ? Math.round((1 / this.worstFrameSeconds) * 10) / 10 : null,
      frames: this.frameCount,
    };
  }

  snapshot(): readonly SessionLogEntry[] {
    return [...this.entries];
  }

  get size(): number {
    return this.entries.length;
  }

  /** The pasteable report. Plain text, capped by the ring buffer. */
  formatReport(state: GameState, env: ReportEnvironment): string {
    const fps = this.fps();
    const alive = state.intruders.filter((i) => i.alive);
    const party = alive.find((i) => !i.isVisitor);
    const objective = objectiveFor(state);
    const unlocks = unlocksFor(state)
      .filter((u) => u.unlocked)
      .map((u) => u.id)
      .join(', ');
    const lines: string[] = [
      '=== DungeonGame test report ===',
      `when: ${env.nowIso}`,
      `build: ${env.buildId} · save v${SAVE_VERSION} · ${env.immersive ? 'VR (immersive)' : 'desktop/flat'}`,
      `ua: ${env.userAgent.slice(0, 180)}`,
      `fps: avg ${fps.avg ?? 'n/a'} · min ${fps.min ?? 'n/a'} · ${fps.frames} frames sampled`,
      `state: level ${state.dungeonLevel} · mana ${Math.floor(state.mana)} · dread ${Math.floor(state.dp)}` +
        ` · spent ${Math.floor(state.manaSpentTotal)} · discovered ${state.dungeonDiscovered}` +
        ` · rooms ${state.rooms.length} · floors ${state.floorsUnlocked + 1}` +
        ` · core ${Math.ceil(state.coreHp)}/${state.coreMaxHp} in ${state.coreRoomId}` +
        ` · reputation ${Math.round(state.reputation)} · kills ${state.killCount}` +
        ` · paused ${state.paused} · sim t=${Math.floor(state.time)}s`,
      party
        ? `party: ${party.partyName} (${alive.length} alive, threat ${party.threatLevel}, goal ${party.goal}, in ${party.roomId})`
        : `party: none inside (${alive.length} visitors/other alive)`,
      `objective: ${objective.id} — ${objective.title}`,
      `unlocks: ${unlocks || 'dig'}`,
      `--- last ${this.entries.length} events (oldest first) ---`,
    ];
    for (const entry of this.entries) {
      const t = (entry.atMs / 1000).toFixed(1).padStart(7, ' ');
      lines.push(`[${t}s] ${entry.kind.toUpperCase().padEnd(7, ' ')} ${entry.message}`);
    }
    lines.push('=== end report ===');
    return lines.join('\n');
  }
}

/** Build id from the running bundle's script URL, else 'dev'. */
export function currentBuildId(doc: Document | undefined = globalThis.document): string {
  try {
    const scripts = doc?.querySelectorAll('script[src]');
    if (scripts) {
      for (const script of scripts) {
        const src = script.getAttribute('src') ?? '';
        const match = src.match(/index-[A-Za-z0-9_-]+\.js/);
        if (match) return match[0];
      }
    }
  } catch {
    // Non-DOM test environment; fall through.
  }
  return 'dev';
}

export interface CopyReportResult {
  copied: boolean;
  text: string;
}

/**
 * Copy the report to the clipboard; when the Clipboard API is denied
 * (common in VR browsers without a focused document), invoke the
 * fallback so the text can be shown for manual copying instead.
 */
export async function copyReportText(
  text: string,
  clipboard: { writeText(text: string): Promise<void> } | undefined,
  fallback: (text: string) => void,
): Promise<CopyReportResult> {
  if (clipboard) {
    try {
      await clipboard.writeText(text);
      return { copied: true, text };
    } catch {
      // Denied: fall through to manual-copy fallback.
    }
  }
  fallback(text);
  return { copied: false, text };
}

/** Install window error capture into the log; returns an uninstaller. */
export function captureWindowErrors(
  log: SessionLog,
  target: {
    // biome-ignore lint/suspicious/noExplicitAny: Window event overloads
    addEventListener(type: string, listener: (event: any) => void): void;
    // biome-ignore lint/suspicious/noExplicitAny: Window event overloads
    removeEventListener(type: string, listener: (event: any) => void): void;
  },
): () => void {
  const onError = (event: { message?: string; filename?: string; lineno?: number }): void => {
    const where = event.filename
      ? ` (${event.filename.split('/').pop()}:${event.lineno ?? '?'})`
      : '';
    log.error(`${event.message ?? 'unknown error'}${where}`);
  };
  const onRejection = (event: { reason?: unknown }): void => {
    const reason = event.reason;
    log.error(`unhandled rejection: ${reason instanceof Error ? reason.message : String(reason)}`);
  };
  target.addEventListener('error', onError);
  target.addEventListener('unhandledrejection', onRejection);
  return () => {
    target.removeEventListener('error', onError);
    target.removeEventListener('unhandledrejection', onRejection);
  };
}
