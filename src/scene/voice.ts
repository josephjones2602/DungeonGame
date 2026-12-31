/**
 * Voice input via the browser's SpeechRecognition (push-to-talk).
 *
 * Privacy: recognition is performed by the browser's own speech
 * service (in Chromium-family browsers, including Quest Browser, that
 * service may send audio to the vendor's servers for transcription).
 * This module only receives transcript text; the game never sees,
 * records, or stores raw audio, and nothing is kept after the
 * callbacks return. Recognition runs only between start() and
 * stop()/abort() — there is no always-listening mode here — so wire
 * start/stop to an explicit hold-to-talk control and tell the player
 * when the mic is live.
 *
 * Support is spotty by design of the web platform: Chromium and
 * Safari expose (webkit)SpeechRecognition, Firefox does not. Every
 * failure is a typed VoiceError — returned synchronously from start()
 * for unsupported/already-listening, delivered to onError for async
 * failures (permission denied, no speech, network) — never a throw.
 * Importing this module outside a browser is safe; isSupported() is
 * simply false there.
 */

export type VoiceErrorKind =
  | 'unsupported'
  | 'not-allowed'
  | 'no-speech'
  | 'audio-capture'
  | 'network'
  | 'aborted'
  | 'already-listening'
  | 'unknown';

export interface VoiceError {
  kind: VoiceErrorKind;
  message: string;
}

export type VoiceResult = { ok: true } | { ok: false; error: VoiceError };

export type VoiceState = 'idle' | 'listening' | 'stopping';

export interface VoiceInputOptions {
  /** BCP-47 language tag; default 'en-US'. */
  lang?: string;
  /**
   * Keep listening across pauses until stop(). Default false, which
   * suits push-to-talk: the browser ends the session after a pause
   * and onEnd fires with the full transcript.
   */
  continuous?: boolean;
}

/* Minimal structural types: SpeechRecognition is not in every TS DOM
 * lib, and the webkit-prefixed constructor never is. */
interface SpeechAlternativeLike {
  transcript: string;
}

interface SpeechResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechAlternativeLike;
}

interface SpeechResultEventLike {
  resultIndex: number;
  results: { length: number; [index: number]: SpeechResultLike };
}

interface SpeechErrorEventLike {
  error: string;
  message?: string;
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: SpeechResultEventLike) => void) | null;
  onerror: ((event: SpeechErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function recognitionCtor(): SpeechRecognitionCtor | null {
  const globals = globalThis as Record<string, unknown>;
  for (const name of ['SpeechRecognition', 'webkitSpeechRecognition']) {
    const ctor = globals[name];
    if (typeof ctor === 'function') return ctor as SpeechRecognitionCtor;
  }
  return null;
}

/** True when this browser exposes a speech recognizer at all. */
export function isVoiceSupported(): boolean {
  return recognitionCtor() !== null;
}

function mapError(event: SpeechErrorEventLike): VoiceError {
  const detail = event.message ? `: ${event.message}` : '';
  switch (event.error) {
    case 'not-allowed':
    case 'service-not-allowed':
      return {
        kind: 'not-allowed',
        message: `Microphone permission was denied${detail}.`,
      };
    case 'no-speech':
      return { kind: 'no-speech', message: 'No speech was heard.' };
    case 'audio-capture':
      return { kind: 'audio-capture', message: `No working microphone was found${detail}.` };
    case 'network':
      return { kind: 'network', message: `The speech service could not be reached${detail}.` };
    case 'aborted':
      return { kind: 'aborted', message: 'Voice input was aborted.' };
    case 'language-not-supported':
      return { kind: 'unsupported', message: `That language is not supported${detail}.` };
    default:
      return { kind: 'unknown', message: `Voice input failed (${event.error})${detail}.` };
  }
}

export class VoiceInput {
  /** Fired once per session with the full final transcript ('' if none/aborted). */
  onEnd: ((transcript: string) => void) | null = null;
  onStateChange: ((state: VoiceState) => void) | null = null;

  private readonly lang: string;
  private readonly continuous: boolean;
  private recognition: SpeechRecognitionLike | null = null;
  private currentState: VoiceState = 'idle';
  private transcript = '';
  private lastInterim = '';
  private cancelled = false;

  constructor(options: VoiceInputOptions = {}) {
    this.lang = options.lang ?? 'en-US';
    this.continuous = options.continuous ?? false;
  }

  static isSupported(): boolean {
    return isVoiceSupported();
  }

  isSupported(): boolean {
    return isVoiceSupported();
  }

  get state(): VoiceState {
    return this.currentState;
  }

  get isListening(): boolean {
    return this.currentState === 'listening';
  }

  /**
   * Start one push-to-talk session. onInterim receives the live,
   * still-changing guess; onFinal receives each finalized segment as
   * it lands; onError receives async failures. Synchronous failures
   * (unsupported, already listening) come back as the return value
   * instead — check it. A session ends via stop(), abort(), a browser
   * auto-end after a pause, or an error; onEnd then fires once.
   */
  start(
    onInterim: (text: string) => void,
    onFinal: (text: string) => void,
    onError: (error: VoiceError) => void,
  ): VoiceResult {
    if (this.currentState !== 'idle') {
      return {
        ok: false,
        error: { kind: 'already-listening', message: 'Voice input is already listening.' },
      };
    }
    const Ctor = recognitionCtor();
    if (!Ctor) {
      return {
        ok: false,
        error: {
          kind: 'unsupported',
          message: 'Speech recognition is not available in this browser.',
        },
      };
    }
    let recognition: SpeechRecognitionLike;
    try {
      recognition = new Ctor();
    } catch (error) {
      return {
        ok: false,
        error: {
          kind: 'unknown',
          message: `Could not start voice input: ${error instanceof Error ? error.message : String(error)}`,
        },
      };
    }
    recognition.lang = this.lang;
    recognition.continuous = this.continuous;
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;
    this.transcript = '';
    this.lastInterim = '';
    this.cancelled = false;
    recognition.onresult = (event) => {
      if (this.cancelled || this.recognition !== recognition) return;
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const result = event.results[i];
        const text = result?.[0]?.transcript ?? '';
        if (result?.isFinal) {
          const segment = text.trim();
          if (segment) {
            this.transcript = this.transcript ? `${this.transcript} ${segment}` : segment;
            onFinal(segment);
          }
        } else {
          interim += text;
        }
      }
      const trimmed = interim.trim();
      if (trimmed !== this.lastInterim) {
        this.lastInterim = trimmed;
        onInterim(trimmed);
      }
    };
    recognition.onerror = (event) => {
      if (this.recognition !== recognition) return;
      // 'aborted' after our own abort() is expected, not a failure.
      if (!(this.cancelled && event.error === 'aborted')) onError(mapError(event));
      this.finish(recognition);
    };
    recognition.onend = () => this.finish(recognition);
    this.recognition = recognition;
    try {
      recognition.start();
    } catch (error) {
      this.recognition = null;
      return {
        ok: false,
        error: {
          kind: 'unknown',
          message: `Could not start voice input: ${error instanceof Error ? error.message : String(error)}`,
        },
      };
    }
    this.setState('listening');
    return { ok: true };
  }

  /**
   * Push-to-talk release: stop capturing but let pending audio finish
   * transcribing; final segments and onEnd still arrive. No-op idle.
   */
  stop(): void {
    if (this.currentState !== 'listening' || !this.recognition) return;
    this.setState('stopping');
    try {
      this.recognition.stop();
    } catch {
      this.finish(this.recognition);
    }
  }

  /** Cancel now: discard pending audio; onEnd fires with ''. No-op idle. */
  abort(): void {
    if (this.currentState === 'idle' || !this.recognition) return;
    this.cancelled = true;
    const recognition = this.recognition;
    try {
      recognition.abort();
    } catch {
      // finish() below still runs.
    }
    this.finish(recognition);
  }

  private finish(recognition: SpeechRecognitionLike): void {
    if (this.recognition !== recognition) return;
    this.recognition = null;
    recognition.onresult = null;
    recognition.onerror = null;
    recognition.onend = null;
    this.setState('idle');
    this.onEnd?.(this.cancelled ? '' : this.transcript);
  }

  private setState(next: VoiceState): void {
    if (next !== this.currentState) {
      this.currentState = next;
      this.onStateChange?.(next);
    }
  }
}
