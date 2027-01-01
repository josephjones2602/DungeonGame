/**
 * Procedural WebAudio cues for the Dungeon Core — no audio files.
 *
 * Oscillators + a cached noise buffer, summed through a master gain. Cues
 * with a position go through a PannerNode (HRTF) with the listener at the
 * origin facing -Z (the player spawn), so a build rumble down the tunnel
 * sounds like it's down the tunnel.
 *
 * The AudioContext is created lazily on resume()/first cue, which callers
 * should trigger from a user gesture (browser autoplay policy). Everything
 * is guarded: no AudioContext (old browser, SSR) means silent no-ops.
 */

export type AudioCue =
  | 'absorb'
  | 'build'
  | 'spawn'
  | 'hit'
  | 'death'
  | 'combo'
  | 'ending'
  | 'ui'
  | 'resonance_band'
  | 'resonance_verb'
  | 'shockwave'
  | 'spore'
  | 'horn'
  | 'rumble'
  | 'dig'
  | 'refuse'
  | 'objective'
  | 'party'
  | 'trap'
  | 'undo';

interface ToneSpec {
  type: OscillatorType;
  from: number;
  to?: number;
  start: number; // seconds offset from cue start
  dur: number;
  gain: number;
}

interface NoiseSpec {
  start: number;
  dur: number;
  gain: number;
  filterFreq: number;
  filterType: BiquadFilterType;
  sweepTo?: number;
}

const CUES: Record<AudioCue, { tones: ToneSpec[]; noise: NoiseSpec[] }> = {
  absorb: {
    tones: [
      { type: 'sine', from: 320, to: 980, start: 0, dur: 0.35, gain: 0.22 },
      { type: 'triangle', from: 1280, to: 1960, start: 0.12, dur: 0.28, gain: 0.1 },
      { type: 'sine', from: 1568, start: 0.3, dur: 0.4, gain: 0.08 },
    ],
    noise: [
      { start: 0, dur: 0.3, gain: 0.05, filterFreq: 900, filterType: 'bandpass', sweepTo: 3200 },
    ],
  },
  build: {
    tones: [
      { type: 'sine', from: 72, to: 44, start: 0, dur: 0.55, gain: 0.5 },
      { type: 'square', from: 196, start: 0.18, dur: 0.12, gain: 0.07 },
      { type: 'square', from: 262, start: 0.32, dur: 0.16, gain: 0.07 },
    ],
    noise: [
      { start: 0, dur: 0.5, gain: 0.16, filterFreq: 240, filterType: 'lowpass', sweepTo: 90 },
    ],
  },
  spawn: {
    tones: [
      { type: 'square', from: 520, to: 780, start: 0, dur: 0.1, gain: 0.08 },
      { type: 'square', from: 780, to: 1040, start: 0.1, dur: 0.1, gain: 0.08 },
      { type: 'triangle', from: 1560, start: 0.2, dur: 0.22, gain: 0.1 },
    ],
    noise: [
      { start: 0, dur: 0.18, gain: 0.04, filterFreq: 1400, filterType: 'bandpass', sweepTo: 2400 },
    ],
  },
  hit: {
    tones: [{ type: 'square', from: 160, to: 70, start: 0, dur: 0.16, gain: 0.2 }],
    noise: [
      { start: 0, dur: 0.14, gain: 0.22, filterFreq: 1800, filterType: 'lowpass', sweepTo: 300 },
    ],
  },
  death: {
    tones: [
      { type: 'sawtooth', from: 392, to: 98, start: 0, dur: 0.7, gain: 0.12 },
      { type: 'triangle', from: 196, to: 65, start: 0.05, dur: 0.75, gain: 0.14 },
    ],
    noise: [
      { start: 0.1, dur: 0.5, gain: 0.05, filterFreq: 600, filterType: 'lowpass', sweepTo: 140 },
    ],
  },
  combo: {
    tones: [
      { type: 'triangle', from: 523, start: 0, dur: 0.18, gain: 0.14 },
      { type: 'triangle', from: 659, start: 0.09, dur: 0.18, gain: 0.14 },
      { type: 'triangle', from: 784, start: 0.18, dur: 0.18, gain: 0.14 },
      { type: 'triangle', from: 1047, start: 0.27, dur: 0.42, gain: 0.16 },
      { type: 'sine', from: 2093, start: 0.36, dur: 0.4, gain: 0.06 },
    ],
    noise: [{ start: 0.2, dur: 0.45, gain: 0.05, filterFreq: 2600, filterType: 'highpass' }],
  },
  ending: {
    tones: [
      { type: 'triangle', from: 262, start: 0, dur: 2.4, gain: 0.14 },
      { type: 'triangle', from: 330, start: 0.15, dur: 2.3, gain: 0.12 },
      { type: 'triangle', from: 392, start: 0.3, dur: 2.2, gain: 0.12 },
      { type: 'sine', from: 523, start: 0.6, dur: 1.9, gain: 0.1 },
      { type: 'sine', from: 131, start: 0, dur: 2.6, gain: 0.16 },
    ],
    noise: [{ start: 0, dur: 2.2, gain: 0.02, filterFreq: 500, filterType: 'lowpass' }],
  },
  ui: {
    tones: [{ type: 'triangle', from: 880, to: 1175, start: 0, dur: 0.07, gain: 0.07 }],
    noise: [],
  },
  // Total Behavioral Resonance: soft hum/pulse when a habit crosses a band —
  // felt more than heard, no fanfare (the dungeon is noticing, not scoring).
  resonance_band: {
    tones: [
      { type: 'sine', from: 98, to: 147, start: 0, dur: 1.1, gain: 0.16 },
      { type: 'sine', from: 294, start: 0.18, dur: 0.9, gain: 0.07 },
      { type: 'triangle', from: 588, to: 587, start: 0.42, dur: 0.7, gain: 0.045 },
    ],
    noise: [
      { start: 0, dur: 0.9, gain: 0.02, filterFreq: 420, filterType: 'bandpass', sweepTo: 900 },
    ],
  },
  resonance_verb: {
    tones: [
      { type: 'triangle', from: 392, to: 784, start: 0, dur: 0.55, gain: 0.11 },
      { type: 'sine', from: 1175, start: 0.22, dur: 0.6, gain: 0.06 },
    ],
    noise: [
      {
        start: 0.05,
        dur: 0.5,
        gain: 0.03,
        filterFreq: 1800,
        filterType: 'bandpass',
        sweepTo: 3400,
      },
    ],
  },
  // Kinetic shockwave: dust thump — sub sine drop + gritty low noise.
  shockwave: {
    tones: [
      { type: 'sine', from: 88, to: 36, start: 0, dur: 0.8, gain: 0.55 },
      { type: 'triangle', from: 176, to: 64, start: 0.02, dur: 0.5, gain: 0.16 },
    ],
    noise: [
      { start: 0, dur: 0.65, gain: 0.22, filterFreq: 320, filterType: 'lowpass', sweepTo: 70 },
      { start: 0.12, dur: 0.7, gain: 0.05, filterFreq: 2600, filterType: 'highpass' },
    ],
  },
  // Distant guild horn: discovery / inspector arrival. Low fifth, slow
  // swell, heard through the entrance more than felt.
  horn: {
    tones: [
      { type: 'sawtooth', from: 98, to: 98, start: 0, dur: 1.6, gain: 0.1 },
      { type: 'sawtooth', from: 147, to: 147, start: 0.08, dur: 1.5, gain: 0.07 },
      { type: 'triangle', from: 196, to: 196, start: 0.16, dur: 1.3, gain: 0.06 },
    ],
    noise: [
      { start: 0, dur: 1.4, gain: 0.03, filterFreq: 700, filterType: 'bandpass', sweepTo: 420 },
    ],
  },
  // Core migration rumble: the dungeon rearranging its heart.
  rumble: {
    tones: [
      { type: 'sine', from: 55, to: 38, start: 0, dur: 1.8, gain: 0.5 },
      { type: 'triangle', from: 82, to: 55, start: 0.2, dur: 1.5, gain: 0.18 },
    ],
    noise: [{ start: 0, dur: 1.7, gain: 0.2, filterFreq: 180, filterType: 'lowpass', sweepTo: 70 }],
  },
  // Spore shimmer: high, airy, slightly detuned partials.
  spore: {
    tones: [
      { type: 'sine', from: 1568, to: 2093, start: 0, dur: 0.8, gain: 0.05 },
      { type: 'sine', from: 2349, to: 2637, start: 0.16, dur: 0.7, gain: 0.035 },
      { type: 'triangle', from: 1047, start: 0.05, dur: 0.9, gain: 0.04 },
    ],
    noise: [
      { start: 0, dur: 0.85, gain: 0.025, filterFreq: 4200, filterType: 'bandpass', sweepTo: 6800 },
    ],
  },
  // Digging: pick thud + crumbling rock, felt in the floor.
  dig: {
    tones: [
      { type: 'sine', from: 96, to: 42, start: 0, dur: 0.6, gain: 0.55 },
      { type: 'triangle', from: 180, to: 90, start: 0.05, dur: 0.35, gain: 0.16 },
    ],
    noise: [
      { start: 0, dur: 0.55, gain: 0.2, filterFreq: 520, filterType: 'lowpass', sweepTo: 120 },
      { start: 0.14, dur: 0.4, gain: 0.07, filterFreq: 2400, filterType: 'bandpass', sweepTo: 900 },
    ],
  },
  // Refusal: flat double-buzz, unmistakably not success.
  refuse: {
    tones: [
      { type: 'square', from: 138, to: 130, start: 0, dur: 0.11, gain: 0.14 },
      { type: 'square', from: 138, to: 122, start: 0.15, dur: 0.14, gain: 0.14 },
    ],
    noise: [],
  },
  // Objective complete: small rising chime, a kept promise.
  objective: {
    tones: [
      { type: 'triangle', from: 659, start: 0, dur: 0.16, gain: 0.13 },
      { type: 'triangle', from: 880, start: 0.11, dur: 0.2, gain: 0.13 },
      { type: 'sine', from: 1319, start: 0.22, dur: 0.34, gain: 0.09 },
    ],
    noise: [],
  },
  // Party entry: boots + low warning horn from the entrance.
  party: {
    tones: [
      { type: 'sawtooth', from: 147, to: 147, start: 0, dur: 0.9, gain: 0.11 },
      { type: 'triangle', from: 220, to: 208, start: 0.08, dur: 0.8, gain: 0.08 },
    ],
    noise: [
      { start: 0, dur: 0.5, gain: 0.06, filterFreq: 900, filterType: 'bandpass', sweepTo: 500 },
    ],
  },
  // Trap set: metallic click-clack of arming teeth.
  trap: {
    tones: [
      { type: 'square', from: 1240, to: 900, start: 0, dur: 0.06, gain: 0.09 },
      { type: 'square', from: 1560, to: 1100, start: 0.09, dur: 0.08, gain: 0.09 },
      { type: 'triangle', from: 392, start: 0.16, dur: 0.18, gain: 0.08 },
    ],
    noise: [{ start: 0, dur: 0.16, gain: 0.05, filterFreq: 3600, filterType: 'highpass' }],
  },
  // Undo: rock settling back, reverse rumble.
  undo: {
    tones: [
      { type: 'sine', from: 64, to: 110, start: 0, dur: 0.45, gain: 0.3 },
      { type: 'triangle', from: 262, to: 196, start: 0.1, dur: 0.3, gain: 0.08 },
    ],
    noise: [
      { start: 0, dur: 0.45, gain: 0.1, filterFreq: 300, filterType: 'lowpass', sweepTo: 700 },
    ],
  },
};

export class DungeonAudio {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private muted = false;
  private volume = 0.8;
  private unavailable = false;

  // Intentionally lazy: creating an AudioContext before a user gesture
  // leaves it suspended and logs warnings. resume() does the real init.

  /** Create/resume the context. Call from a user-gesture handler. */
  resume(): void {
    const ctx = this.ensureContext();
    if (ctx && ctx.state === 'suspended') {
      void ctx.resume().catch(() => undefined);
    }
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    this.applyMasterGain();
  }

  /** Master volume 0..1 (comfort setting), independent of mute. */
  setVolume(volume: number): void {
    this.volume = Math.min(1, Math.max(0, Number.isFinite(volume) ? volume : 0.8));
    this.applyMasterGain();
  }

  private applyMasterGain(): void {
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(
        this.muted ? 0 : 0.55 * (this.volume / 0.8),
        this.ctx.currentTime,
        0.03,
      );
    }
  }

  playCue(cue: AudioCue, position?: { x: number; y: number; z: number }): void {
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.master) return;
    if (ctx.state === 'suspended') {
      // A cue is itself usually downstream of a gesture; try to wake up.
      void ctx.resume().catch(() => undefined);
    }
    const spec = CUES[cue];
    const now = ctx.currentTime + 0.01;

    let destination: AudioNode = this.master;
    if (position) {
      const panner = ctx.createPanner();
      panner.panningModel = 'HRTF';
      panner.distanceModel = 'inverse';
      panner.refDistance = 1.6;
      panner.maxDistance = 40;
      panner.rolloffFactor = 1;
      panner.positionX.value = position.x;
      panner.positionY.value = position.y;
      panner.positionZ.value = position.z;
      panner.connect(this.master);
      destination = panner;
    }

    for (const tone of spec.tones) {
      const osc = ctx.createOscillator();
      osc.type = tone.type;
      const t0 = now + tone.start;
      osc.frequency.setValueAtTime(Math.max(20, tone.from), t0);
      if (tone.to !== undefined) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(20, tone.to), t0 + tone.dur);
      }
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0, t0);
      gain.gain.linearRampToValueAtTime(tone.gain, t0 + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0008, t0 + tone.dur);
      osc.connect(gain).connect(destination);
      osc.start(t0);
      osc.stop(t0 + tone.dur + 0.05);
    }

    for (const noise of spec.noise) {
      const buffer = this.getNoiseBuffer(ctx);
      if (!buffer) continue;
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.loop = true;
      const filter = ctx.createBiquadFilter();
      filter.type = noise.filterType;
      const t0 = now + noise.start;
      filter.frequency.setValueAtTime(noise.filterFreq, t0);
      if (noise.sweepTo !== undefined) {
        filter.frequency.exponentialRampToValueAtTime(Math.max(30, noise.sweepTo), t0 + noise.dur);
      }
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0, t0);
      gain.gain.linearRampToValueAtTime(noise.gain, t0 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0008, t0 + noise.dur);
      source.connect(filter).connect(gain).connect(destination);
      source.start(t0, Math.random() * 0.5);
      source.stop(t0 + noise.dur + 0.05);
    }
  }

  private ensureContext(): AudioContext | null {
    if (this.ctx) return this.ctx;
    if (this.unavailable) return null;
    const Ctor =
      typeof window !== 'undefined'
        ? (window.AudioContext ??
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext)
        : undefined;
    if (!Ctor) {
      this.unavailable = true;
      return null;
    }
    try {
      this.ctx = new Ctor();
    } catch {
      this.unavailable = true;
      return null;
    }
    this.master = this.ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.55 * (this.volume / 0.8);
    // Gentle limiter-ish safety so stacked cues don't clip harshly.
    const compressor = this.ctx.createDynamicsCompressor();
    compressor.threshold.value = -18;
    compressor.ratio.value = 8;
    this.master.connect(compressor).connect(this.ctx.destination);
    // Listener at the player origin, facing -Z (Three.js convention).
    const listener = this.ctx.listener;
    if (listener.positionX) {
      listener.positionX.value = 0;
      listener.positionY.value = 1.6;
      listener.positionZ.value = 0;
      listener.forwardX.value = 0;
      listener.forwardY.value = 0;
      listener.forwardZ.value = -1;
      listener.upX.value = 0;
      listener.upY.value = 1;
      listener.upZ.value = 0;
    }
    return this.ctx;
  }

  private getNoiseBuffer(ctx: AudioContext): AudioBuffer | null {
    if (this.noiseBuffer) return this.noiseBuffer;
    try {
      const length = ctx.sampleRate; // 1s of white noise, looped
      const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
      this.noiseBuffer = buffer;
    } catch {
      return null;
    }
    return this.noiseBuffer;
  }
}
