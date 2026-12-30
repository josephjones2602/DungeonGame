/**
 * Procedural dungeon ambience (item 8): no audio files, ever.
 *
 * Two halves, mirroring audio.ts's guarded-synth style:
 *  - Pure parameter mapping (ambienceParams, motifNotes): game state
 *    in, numbers out. Unit-testable in Node, no WebAudio touched.
 *  - DungeonAmbience: a node-capped WebAudio synth (2 hum oscillators
 *    + filter + LFO pulse, one looping noise wind, sparse scheduled
 *    drips, short stinger envelopes). The AudioContext is created
 *    lazily in start() — call it from a user gesture — and every
 *    method is a silent no-op when WebAudio is unavailable, so this
 *    module never throws in Node/tests/SSR.
 *
 * This complements DungeonAudio's one-shot cues; it owns only the
 * continuous bed (Core hum, drips, wind) and musical stingers.
 */

export interface AmbienceParams {
  /** Core hum fundamental, Hz (~42 quiet .. ~104 radiant/deep). */
  humFreq: number;
  /** Hum level, linear gain 0..~0.2 (before master volume). */
  humGain: number;
  /** Hum pulse (LFO) rate, Hz (~0.25 calm .. ~2.3 tense). */
  pulseRate: number;
  /** Expected water drips per second, 0..~0.6 (theme-driven). */
  dripRate: number;
  /** Wind level, linear gain 0..~0.18 (theme-driven). */
  windGain: number;
  /** 0..1 dread: intruders, boss, and active events raise it. */
  tension: number;
}

export interface AmbienceInput {
  /** Mana emission as a 0..1 factor (see emissionFactor in keymap.ts). */
  emission: number;
  /** Dungeon level (1 + floor(mana spent / 200)); 1 for a bare start. */
  dungeonLevel: number;
  /** Adventurers currently inside the dungeon. */
  intrudersInside: number;
  bossAlive: boolean;
  /** Active event/storylet kind or id, e.g. 'inspector', 'event'; null if none. */
  eventActive: string | null;
  /** Room kind / theme the player is in, e.g. 'fungal_cavern'; null if unknown. */
  roomTheme: string | null;
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

function finiteOr(value: number, fallback: number): number {
  return Number.isFinite(value) ? value : fallback;
}

/** Theme flavour: substring match so room kinds and boss themes both work. */
function themeFlavour(theme: string | null): { drip: number; wind: number; humShift: number } {
  const t = (theme ?? '').toLowerCase();
  if (/fungal|mossy|damp|grotto|cavern|sewer|swamp/.test(t)) {
    return { drip: 0.55, wind: 0.02, humShift: -4 };
  }
  if (/library|archive|study|tome/.test(t)) {
    return { drip: 0.02, wind: 0.015, humShift: -2 };
  }
  if (/entrance|surface|gate|sky|tunnel|corridor|stair/.test(t)) {
    return { drip: 0.12, wind: 0.16, humShift: 0 };
  }
  if (/lava|forge|fire|ember|alchemy|torch/.test(t)) {
    return { drip: 0, wind: 0.05, humShift: 6 };
  }
  if (/crypt|tomb|bone|prison|vault|treasure/.test(t)) {
    return { drip: 0.3, wind: 0.07, humShift: -6 };
  }
  if (/runic|core|chamber|throne|boss/.test(t)) {
    return { drip: 0.08, wind: 0.03, humShift: 4 };
  }
  return { drip: 0.1, wind: 0.05, humShift: 0 };
}

/**
 * Map game state to ambience parameters. Monotonic where it matters:
 * more emission -> higher/louder/faster-pulsing hum; more intruders
 * (or a live boss / active event) -> more tension and pulse. Drips
 * and wind follow the room theme. All outputs are finite and clamped
 * for any input, including NaN.
 */
export function ambienceParams(args: AmbienceInput): AmbienceParams {
  const emission = clamp01(args.emission);
  const level = Math.max(1, finiteOr(args.dungeonLevel, 1));
  // Soft saturation: level 1 -> 0, 5 -> ~0.55, 10 -> ~0.78, 20+ -> ~1.
  const levelFactor = Math.min(1, Math.log(level) / Math.log(20));
  const intruders = Math.max(0, finiteOr(args.intrudersInside, 0));
  const intruderFactor = 1 - Math.exp(-intruders / 3);

  const event = (args.eventActive ?? '').toLowerCase();
  const eventTension = !event
    ? 0
    : /inspector|enforcement|boss/.test(event)
      ? 0.45
      : /combat|attack|alarm|invasion/.test(event)
        ? 0.35
        : 0.2;

  const tension = clamp01(
    intruderFactor * 0.65 + (args.bossAlive ? 0.3 : 0) + eventTension + levelFactor * 0.1,
  );
  const theme = themeFlavour(args.roomTheme);

  return {
    humFreq: 42 + emission * 30 + levelFactor * 20 + tension * 8 + theme.humShift,
    humGain: 0.035 + emission * 0.1 + levelFactor * 0.035 + tension * 0.02,
    pulseRate: 0.25 + emission * 0.85 + tension * 1.2,
    // Tension dries the drips out a little: the dungeon holds its breath.
    dripRate: theme.drip * (1 - tension * 0.4),
    windGain: theme.wind * (0.7 + emission * 0.3) + tension * 0.02,
    tension,
  };
}

/* ------------------------------------------------------------------ */
/* Deterministic motifs                                                */
/* ------------------------------------------------------------------ */

/** FNV-1a hash: tiny, stable across runs and platforms. */
function hashKey(key: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

interface MotifFamily {
  root: number;
  /** Semitone steps of the scale (pentatonic-ish). */
  scale: readonly number[];
  length: number;
  /** -1 walks down, +1 walks up, 0 wanders. */
  drift: number;
}

function motifFamily(key: string): MotifFamily {
  const k = key.toLowerCase();
  if (k.startsWith('boss')) return { root: 98, scale: [0, 3, 5, 7, 10], length: 6, drift: -1 };
  if (k.startsWith('inspector')) {
    return { root: 146.83, scale: [0, 2, 3, 7, 8], length: 5, drift: 0 };
  }
  if (k.startsWith('horn')) return { root: 98, scale: [0, 7, 12, 19], length: 4, drift: 1 };
  if (k.startsWith('levelup')) {
    return { root: 261.63, scale: [0, 2, 4, 7, 9], length: 5, drift: 1 };
  }
  if (k.startsWith('save')) return { root: 392, scale: [0, 4, 7, 12], length: 3, drift: 1 };
  if (k.startsWith('event')) return { root: 220, scale: [0, 2, 4, 7, 9], length: 5, drift: 0 };
  // Affinity / resonance / anything else: warm major pentatonic.
  return { root: 130.81, scale: [0, 2, 4, 7, 9], length: 5, drift: 0 };
}

/**
 * A short deterministic motif (frequencies in Hz) for a seed key: the
 * dominant affinity / resonance vector name, or a prefixed key like
 * 'boss:fungal', 'inspector', 'event:guild' — the prefix picks the
 * family (root, scale, length, melodic drift), the rest of the key
 * seeds the exact walk. Same key, same notes, every run.
 */
export function motifNotes(seedKey: string): number[] {
  const family = motifFamily(seedKey);
  let state = hashKey(seedKey) || 1;
  const next = (): number => {
    // Mulberry32 step.
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  const degrees = family.scale.length * 2; // two octaves of the scale
  let degree = Math.floor(next() * family.scale.length) + family.scale.length;
  const notes: number[] = [];
  for (let i = 0; i < family.length; i++) {
    const octave = Math.floor(degree / family.scale.length);
    const semitones = family.scale[degree % family.scale.length] + octave * 12;
    const freq = family.root * 2 ** (semitones / 12);
    notes.push(Math.round(freq * 100) / 100);
    const step = Math.floor(next() * 5) - 2 + family.drift; // -2..+2 plus drift
    degree = Math.min(degrees - 1, Math.max(0, degree + step));
  }
  return notes;
}

export type StingerKind = 'horn' | 'boss' | 'inspector' | 'event' | 'levelup' | 'save';

/* ------------------------------------------------------------------ */
/* Guarded WebAudio synth                                              */
/* ------------------------------------------------------------------ */

const DEFAULT_PARAMS: AmbienceParams = {
  humFreq: 48,
  humGain: 0.05,
  pulseRate: 0.4,
  dripRate: 0.1,
  windGain: 0.04,
  tension: 0,
};

interface AmbienceNodes {
  master: GainNode;
  humOscA: OscillatorNode;
  humOscB: OscillatorNode;
  humGain: GainNode;
  humFilter: BiquadFilterNode;
  lfo: OscillatorNode;
  lfoGain: GainNode;
  windSource: AudioBufferSourceNode;
  windFilter: BiquadFilterNode;
  windGain: GainNode;
}

export class DungeonAmbience {
  private ctx: AudioContext | null = null;
  private nodes: AmbienceNodes | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private params: AmbienceParams = { ...DEFAULT_PARAMS };
  private muted = false;
  private volume = 0.8;
  private unavailable = false;
  private dripCountdown = 2;
  private activeDrips = 0;
  private activeStingerNotes = 0;

  /** True while the continuous bed is actually sounding. */
  get running(): boolean {
    return this.nodes !== null;
  }

  /**
   * Start the ambience bed. Call from a user gesture (autoplay
   * policy). Safe to call repeatedly; a no-op without WebAudio.
   */
  start(): void {
    try {
      const ctx = this.ensureContext();
      if (!ctx) return;
      if (ctx.state === 'suspended') void ctx.resume().catch(() => undefined);
      if (!this.nodes) this.buildNodes(ctx);
      this.applyParams(0.1);
    } catch {
      this.unavailable = true;
    }
  }

  /** Stop the bed and release its nodes; start() can rebuild them. */
  stop(): void {
    try {
      const nodes = this.nodes;
      this.nodes = null;
      if (nodes && this.ctx) {
        const now = this.ctx.currentTime;
        nodes.master.gain.setTargetAtTime(0, now, 0.05);
        for (const osc of [nodes.humOscA, nodes.humOscB, nodes.lfo]) {
          try {
            osc.stop(now + 0.3);
          } catch {
            // Already stopped.
          }
        }
        try {
          nodes.windSource.stop(now + 0.3);
        } catch {
          // Already stopped.
        }
        globalThis.setTimeout(() => {
          try {
            nodes.master.disconnect();
          } catch {
            // Already disconnected.
          }
        }, 400);
      }
      if (this.ctx && this.ctx.state === 'running') {
        // Suspend after the fade so a later start() resumes cleanly.
        const ctx = this.ctx;
        globalThis.setTimeout(() => {
          if (!this.nodes) void ctx.suspend().catch(() => undefined);
        }, 450);
      }
    } catch {
      // Stopping must never throw, even half-initialised.
    }
  }

  /**
   * Feed fresh parameters (call per frame or on state change) and
   * advance drip scheduling by dt seconds. Before start() this only
   * stores the parameters, so the bed fades in already in tune.
   */
  update(p: AmbienceParams, dt: number): void {
    this.params = {
      humFreq: Math.min(240, Math.max(20, finiteOr(p.humFreq, DEFAULT_PARAMS.humFreq))),
      humGain: Math.min(0.4, Math.max(0, finiteOr(p.humGain, 0))),
      pulseRate: Math.min(6, Math.max(0.01, finiteOr(p.pulseRate, DEFAULT_PARAMS.pulseRate))),
      dripRate: Math.min(2, Math.max(0, finiteOr(p.dripRate, 0))),
      windGain: Math.min(0.4, Math.max(0, finiteOr(p.windGain, 0))),
      tension: clamp01(p.tension),
    };
    if (!this.ctx || !this.nodes) return;
    try {
      this.applyParams(0.4);
      this.scheduleDrips(Math.min(1, Math.max(0, finiteOr(dt, 0))));
    } catch {
      // A glitching audio graph must not take the frame loop down.
    }
  }

  /**
   * Short musical punctuation from the kind's motif. No-op until
   * start() has run (stingers never create a context outside a
   * gesture) and while muted. Node-capped: overlapping stingers
   * share a small note budget instead of stacking oscillators.
   */
  stinger(kind: StingerKind): void {
    if (this.muted || !this.ctx || !this.nodes) return;
    try {
      const ctx = this.ctx;
      const notes = motifNotes(kind);
      const noteDur = kind === 'horn' ? 0.55 : 0.32;
      const wave: OscillatorType =
        kind === 'boss' || kind === 'inspector' || kind === 'horn' ? 'sawtooth' : 'triangle';
      const peak = kind === 'save' ? 0.06 : 0.1;
      notes.forEach((freq, i) => {
        if (this.activeStingerNotes >= 8 || !this.nodes) return;
        const t0 = ctx.currentTime + 0.02 + i * noteDur * 0.8;
        const osc = ctx.createOscillator();
        osc.type = wave;
        osc.frequency.setValueAtTime(freq, t0);
        const gain = ctx.createGain();
        gain.gain.setValueAtTime(0, t0);
        gain.gain.linearRampToValueAtTime(peak, t0 + 0.03);
        gain.gain.exponentialRampToValueAtTime(0.0008, t0 + noteDur);
        osc.connect(gain).connect(this.nodes.master);
        this.activeStingerNotes += 1;
        osc.onended = () => {
          this.activeStingerNotes = Math.max(0, this.activeStingerNotes - 1);
        };
        osc.start(t0);
        osc.stop(t0 + noteDur + 0.05);
      });
    } catch {
      // Silent failure beats a crashed frame.
    }
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    this.applyMasterGain();
  }

  /** Master volume 0..1 (default 0.8), independent of mute. */
  setVolume(volume: number): void {
    this.volume = clamp01(volume);
    this.applyMasterGain();
  }

  private masterLevel(): number {
    return this.muted ? 0 : this.volume * 0.6;
  }

  private applyMasterGain(): void {
    if (this.ctx && this.nodes) {
      this.nodes.master.gain.setTargetAtTime(this.masterLevel(), this.ctx.currentTime, 0.03);
    }
  }

  private applyParams(timeConstant: number): void {
    if (!this.ctx || !this.nodes) return;
    const now = this.ctx.currentTime;
    const p = this.params;
    const nodes = this.nodes;
    nodes.humOscA.frequency.setTargetAtTime(p.humFreq, now, timeConstant);
    nodes.humOscB.frequency.setTargetAtTime(p.humFreq * 2.02, now, timeConstant);
    nodes.humGain.gain.setTargetAtTime(p.humGain, now, timeConstant);
    nodes.lfo.frequency.setTargetAtTime(p.pulseRate, now, timeConstant);
    // Pulse depth tracks hum level so a quiet hum barely throbs.
    nodes.lfoGain.gain.setTargetAtTime(p.humGain * 0.35, now, timeConstant);
    nodes.humFilter.frequency.setTargetAtTime(240 + p.tension * 700, now, timeConstant);
    nodes.windGain.gain.setTargetAtTime(p.windGain, now, timeConstant);
    nodes.windFilter.frequency.setTargetAtTime(320 + p.tension * 480, now, timeConstant);
  }

  private scheduleDrips(dt: number): void {
    if (!this.ctx || !this.nodes || this.muted) return;
    const rate = this.params.dripRate;
    if (rate <= 0) return;
    this.dripCountdown -= dt;
    if (this.dripCountdown > 0) return;
    // Exponential-ish spacing, floored so drips stay sparse.
    this.dripCountdown = Math.max(0.45, -Math.log(1 - Math.random() * 0.99) / rate);
    if (this.activeDrips >= 3) return;
    const ctx = this.ctx;
    const t0 = ctx.currentTime + 0.01;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    const from = 700 + Math.random() * 500;
    osc.frequency.setValueAtTime(from, t0);
    osc.frequency.exponentialRampToValueAtTime(from * 0.55, t0 + 0.09);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0, t0);
    gain.gain.linearRampToValueAtTime(0.045, t0 + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0008, t0 + 0.16);
    osc.connect(gain).connect(this.nodes.master);
    this.activeDrips += 1;
    osc.onended = () => {
      this.activeDrips = Math.max(0, this.activeDrips - 1);
    };
    osc.start(t0);
    osc.stop(t0 + 0.2);
  }

  private buildNodes(ctx: AudioContext): void {
    const master = ctx.createGain();
    master.gain.value = 0;
    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -18;
    compressor.ratio.value = 8;
    master.connect(compressor).connect(ctx.destination);

    // Hum: fundamental + slightly detuned octave through a lowpass,
    // pulsed by an LFO on the hum gain.
    const humFilter = ctx.createBiquadFilter();
    humFilter.type = 'lowpass';
    humFilter.frequency.value = 300;
    const humGain = ctx.createGain();
    humGain.gain.value = this.params.humGain;
    humFilter.connect(humGain).connect(master);

    const humOscA = ctx.createOscillator();
    humOscA.type = 'sine';
    humOscA.frequency.value = this.params.humFreq;
    const humOscB = ctx.createOscillator();
    humOscB.type = 'triangle';
    humOscB.frequency.value = this.params.humFreq * 2.02;
    const humOscBGain = ctx.createGain();
    humOscBGain.gain.value = 0.35;
    humOscA.connect(humFilter);
    humOscB.connect(humOscBGain).connect(humFilter);

    const lfo = ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.value = this.params.pulseRate;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = this.params.humGain * 0.35;
    lfo.connect(lfoGain).connect(humGain.gain);

    // Wind: one looping noise buffer through a bandpass.
    const windFilter = ctx.createBiquadFilter();
    windFilter.type = 'bandpass';
    windFilter.frequency.value = 380;
    windFilter.Q.value = 0.6;
    const windGain = ctx.createGain();
    windGain.gain.value = this.params.windGain;
    const windSource = ctx.createBufferSource();
    const noise = this.getNoiseBuffer(ctx);
    if (noise) windSource.buffer = noise;
    windSource.loop = true;
    windSource.connect(windFilter).connect(windGain).connect(master);

    humOscA.start();
    humOscB.start();
    lfo.start();
    windSource.start();

    this.nodes = {
      master,
      humOscA,
      humOscB,
      humGain,
      humFilter,
      lfo,
      lfoGain,
      windSource,
      windFilter,
      windGain,
    };
    master.gain.setTargetAtTime(this.masterLevel(), ctx.currentTime, 0.4);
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
