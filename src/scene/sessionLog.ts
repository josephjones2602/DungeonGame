/**
 * Session test-report log: a local ring buffer Joseph can copy and
 * paste to Boblin after a headset session. Local only until copied.
 */
export class SessionLog {
  private entries: Array<{ atMs: number; kind: string; message: string }> = [];
  private readonly startedAt = Date.now();
  private frameCount = 0;
  private frameTimeTotal = 0;
  private worstFrameSeconds = 0;

  record(kind: string, message: string): void {
    const clean = String(message).replace(/\s+/g, ' ').trim().slice(0, 240);
    if (!clean) return;
    this.entries.push({ atMs: Date.now() - this.startedAt, kind, message: clean });
    if (this.entries.length > 200) this.entries.splice(0, this.entries.length - 200);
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
  sampleFrame(deltaSeconds: number): void {
    if (deltaSeconds <= 0 || deltaSeconds > 0.5) return;
    this.frameCount += 1;
    this.frameTimeTotal += deltaSeconds;
    this.worstFrameSeconds = Math.max(this.worstFrameSeconds, deltaSeconds);
  }
  formatReport(stateSummary: string, immersive: boolean): string {
    const avgFps =
      this.frameCount > 0 ? Math.round(this.frameCount / Math.max(0.001, this.frameTimeTotal)) : 0;
    const minFps = this.worstFrameSeconds > 0 ? Math.round(1 / this.worstFrameSeconds) : 0;
    return [
      'DungeonGame test report (diorama)',
      `when: ${new Date().toISOString()} · ${immersive ? 'VR' : 'desktop'}`,
      `ua: ${typeof navigator !== 'undefined' ? navigator.userAgent : 'unknown'}`,
      `fps: avg ${avgFps} · worst-frame ${minFps}`,
      `state: ${stateSummary}`,
      '--- trail ---',
      ...this.entries.map((e) => `${(e.atMs / 1000).toFixed(1)}s [${e.kind}] ${e.message}`),
    ].join('\n');
  }
}

export function captureWindowErrors(log: SessionLog, win: Window): void {
  win.addEventListener('error', (event) => log.error(event.message || 'window error'));
  win.addEventListener('unhandledrejection', (event) =>
    log.error(`unhandled rejection: ${String(event.reason).slice(0, 160)}`),
  );
}
