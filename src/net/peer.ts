/**
 * WebRTC transport with manual (copy-paste) signaling: no server.
 *
 * Flow: the host calls createOfferCode() and shows the code; the guest
 * pastes it into acceptOfferCode() and gets an answer code back; the
 * host pastes that into acceptAnswerCode(). The two codes travel
 * out-of-band (chat, QR, reading aloud) — there is no signaling server
 * and no account. Each host offer is for exactly one guest; call
 * createOfferCode() again per additional guest.
 *
 * Codes are `DG1.` + one format letter + base64url: 'g' payloads are
 * gzip-compressed (CompressionStream, when the browser has it), 'p'
 * payloads are plain. A data-channel-only SDP is ~600-900 bytes raw;
 * gzipped and base64url'd a code is typically ~450-700 characters,
 * plain ~900-1300. Long, but pasteable; not typeable by hand.
 *
 * Two data channels per guest: 'events' (reliable, ordered — hello,
 * welcome, event, chat, bye) and 'state' (unordered, maxRetransmits 0
 * — snapshot and input, where a fresh message beats a retransmitted
 * stale one). Routing is automatic by message type; if the preferred
 * channel is not open yet the other is used, except that a state
 * message is dropped rather than queued when the state channel's
 * buffer is already backed up.
 *
 * Limitation: STUN only, no TURN relay. Peers behind symmetric NATs or
 * strict firewalls may fail to connect (state 'failed'); same-network
 * and most home-router pairings work. Adding TURN later only means
 * passing iceServers in the constructor options.
 *
 * Browser APIs are touched only inside methods, never at module scope,
 * so importing this file in Node (tests, tooling) is safe; calls there
 * resolve to { ok: false, error } instead of throwing. All failures
 * surface as error strings in PeerResult, never as raw DOMExceptions.
 */
import { decodeMessage, encodeMessage, type InputMessage, type NetMessage } from './protocol';

export const STUN_URL = 'stun:stun.l.google.com:19302';
/** How long to wait for ICE candidates before minting a code anyway. */
export const ICE_GATHER_TIMEOUT_MS = 3000;
/** Drop state messages once this much is queued unsent on the channel. */
export const MAX_STATE_BUFFER_BYTES = 256 * 1024;

const CODE_PREFIX = 'DG1.';
const MAX_CODE_CHARS = 64 * 1024;
const MAX_SDP_CHARS = 64 * 1024;

export type PeerState = 'new' | 'connecting' | 'connected' | 'disconnected' | 'failed' | 'closed';
export type ChannelKind = 'events' | 'state';

export type PeerResult<T> = { ok: true; value: T } | { ok: false; error: string };

export interface PeerOptions {
  /** Defaults to the public Google STUN server; add TURN here later. */
  iceServers?: RTCIceServer[];
  iceTimeoutMs?: number;
}

export function isWebRtcSupported(): boolean {
  return typeof RTCPeerConnection !== 'undefined';
}

function errText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function fail<T>(error: string): PeerResult<T> {
  return { ok: false, error };
}

let idCounter = 0;

/** Short random id for guests/sessions; uniqueness, not secrecy. */
function newId(): string {
  idCounter = (idCounter + 1) % 0xffffff;
  let random = '';
  const cryptoObj = globalThis.crypto;
  if (cryptoObj && typeof cryptoObj.getRandomValues === 'function') {
    const bytes = new Uint8Array(6);
    cryptoObj.getRandomValues(bytes);
    random = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  } else {
    random = Math.floor(Math.random() * 0xffffffffffff).toString(16);
  }
  return `g${random}${idCounter.toString(36)}`;
}

/* ------------------------------------------------------------------ */
/* Offer/answer codes                                                  */
/* ------------------------------------------------------------------ */

interface CodePayload {
  k: 'offer' | 'answer';
  /** Session id minted by the host; echoed in the answer. */
  s: string;
  sdp: string;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
}

function base64UrlToBytes(text: string): Uint8Array | null {
  try {
    const padded = text.replace(/-/g, '+').replace(/_/g, '/');
    const binary = atob(padded + '='.repeat((4 - (padded.length % 4)) % 4));
    return Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
  } catch {
    return null;
  }
}

type CompressionCtor = new (format: string) => TransformStream<Uint8Array, Uint8Array>;

function compressionCtor(
  name: 'CompressionStream' | 'DecompressionStream',
): CompressionCtor | null {
  const ctor = (globalThis as Record<string, unknown>)[name];
  return typeof ctor === 'function' ? (ctor as CompressionCtor) : null;
}

async function gzip(bytes: Uint8Array): Promise<Uint8Array | null> {
  const Ctor = compressionCtor('CompressionStream');
  if (!Ctor) return null;
  try {
    const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new Ctor('gzip'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  } catch {
    return null;
  }
}

async function gunzip(bytes: Uint8Array): Promise<Uint8Array | null> {
  const Ctor = compressionCtor('DecompressionStream');
  if (!Ctor) return null;
  try {
    const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new Ctor('gzip'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  } catch {
    return null;
  }
}

async function encodeCode(payload: CodePayload): Promise<string> {
  const raw = new TextEncoder().encode(JSON.stringify(payload));
  const compressed = await gzip(raw);
  if (compressed && compressed.length < raw.length) {
    return `${CODE_PREFIX}g${bytesToBase64Url(compressed)}`;
  }
  return `${CODE_PREFIX}p${bytesToBase64Url(raw)}`;
}

async function decodeCode(
  code: string,
  expectKind: 'offer' | 'answer',
): Promise<PeerResult<CodePayload>> {
  const trimmed = typeof code === 'string' ? code.trim() : '';
  if (!trimmed.startsWith(CODE_PREFIX) || trimmed.length > MAX_CODE_CHARS) {
    return fail('That code is not a DungeonGame connection code.');
  }
  const format = trimmed[CODE_PREFIX.length];
  const bytes = base64UrlToBytes(trimmed.slice(CODE_PREFIX.length + 1));
  if (bytes === null || (format !== 'g' && format !== 'p')) {
    return fail('That connection code is damaged (bad encoding).');
  }
  const raw = format === 'g' ? await gunzip(bytes) : bytes;
  if (raw === null) return fail('That connection code could not be decompressed here.');
  let payload: unknown;
  try {
    payload = JSON.parse(new TextDecoder().decode(raw));
  } catch {
    return fail('That connection code is damaged (bad payload).');
  }
  if (typeof payload !== 'object' || payload === null) {
    return fail('That connection code is damaged (bad payload).');
  }
  const record = payload as Record<string, unknown>;
  if (record.k !== expectKind) {
    return fail(
      expectKind === 'offer'
        ? 'That is an answer code; the guest needs the host offer code.'
        : 'That is an offer code; the host needs the guest answer code.',
    );
  }
  if (
    typeof record.s !== 'string' ||
    record.s.length === 0 ||
    record.s.length > 64 ||
    typeof record.sdp !== 'string' ||
    record.sdp.length === 0 ||
    record.sdp.length > MAX_SDP_CHARS
  ) {
    return fail('That connection code is damaged (bad session).');
  }
  return { ok: true, value: { k: expectKind, s: record.s, sdp: record.sdp } };
}

/* ------------------------------------------------------------------ */
/* Shared connection plumbing                                          */
/* ------------------------------------------------------------------ */

function channelFor(msg: NetMessage): ChannelKind {
  return msg.type === 'snapshot' || msg.type === 'input' ? 'state' : 'events';
}

function mapState(pc: RTCPeerConnection): PeerState {
  switch (pc.connectionState) {
    case 'connected':
      return 'connected';
    case 'connecting':
      return 'connecting';
    case 'disconnected':
      return 'disconnected';
    case 'failed':
      return 'failed';
    case 'closed':
      return 'closed';
    default:
      return 'new';
  }
}

/** Wait for ICE gathering to finish (manual codes carry candidates). */
function waitForIce(pc: RTCPeerConnection, timeoutMs: number): Promise<void> {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(finish, timeoutMs);
    function finish(): void {
      clearTimeout(timer);
      pc.removeEventListener('icegatheringstatechange', onChange);
      resolve();
    }
    function onChange(): void {
      if (pc.iceGatheringState === 'complete') finish();
    }
    pc.addEventListener('icegatheringstatechange', onChange);
  });
}

interface ChannelPair {
  events: RTCDataChannel | null;
  state: RTCDataChannel | null;
}

function sendOn(pair: ChannelPair, msg: NetMessage): boolean {
  const wire = encodeMessage(msg);
  if (wire === null) return false;
  const preferred = channelFor(msg);
  const first = preferred === 'state' ? pair.state : pair.events;
  const second = preferred === 'state' ? pair.events : pair.state;
  for (const channel of [first, second]) {
    if (channel?.readyState !== 'open') continue;
    // A backed-up state channel means the peer is behind; dropping a
    // stale snapshot/input beats queueing it ahead of fresher ones.
    if (channel === pair.state && channel.bufferedAmount > MAX_STATE_BUFFER_BYTES) return false;
    try {
      channel.send(wire);
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

function wireChannel(
  channel: RTCDataChannel,
  kind: ChannelKind,
  onMessage: (msg: NetMessage, kind: ChannelKind) => void,
  onInvalid: () => void,
  onOpen: () => void,
): void {
  channel.onmessage = (event: MessageEvent) => {
    const msg = typeof event.data === 'string' ? decodeMessage(event.data) : null;
    if (msg === null) onInvalid();
    else onMessage(msg, kind);
  };
  channel.onopen = onOpen;
}

function newPeerConnection(options: PeerOptions): RTCPeerConnection {
  return new RTCPeerConnection({
    iceServers: options.iceServers ?? [{ urls: STUN_URL }],
  });
}

/* ------------------------------------------------------------------ */
/* Host                                                                */
/* ------------------------------------------------------------------ */

interface GuestConnection extends ChannelPair {
  guestId: string;
  pc: RTCPeerConnection;
  peerState: PeerState;
  answered: boolean;
}

export class HostPeer {
  /** A validated message from a guest, and which channel it rode. */
  onGuestMessage: ((guestId: string, msg: NetMessage, channel: ChannelKind) => void) | null = null;
  onGuestStateChange: ((guestId: string, state: PeerState) => void) | null = null;
  /** Reliable channel open: safe to send welcome / expect hello. */
  onGuestReady: ((guestId: string) => void) | null = null;
  /** A guest sent garbage; counted here, never thrown. */
  onInvalidMessage: ((guestId: string) => void) | null = null;

  private readonly options: PeerOptions;
  private readonly guests = new Map<string, GuestConnection>();

  constructor(options: PeerOptions = {}) {
    this.options = options;
  }

  /**
   * Mint an offer code for one new guest. The returned guestId is the
   * id to put in that guest's welcome/input messages.
   */
  async createOfferCode(): Promise<PeerResult<{ guestId: string; code: string }>> {
    if (!isWebRtcSupported()) return fail('WebRTC is not available in this browser.');
    const guestId = newId();
    let pc: RTCPeerConnection;
    try {
      pc = newPeerConnection(this.options);
    } catch (error) {
      return fail(`Could not start a peer connection: ${errText(error)}`);
    }
    const guest: GuestConnection = {
      guestId,
      pc,
      events: pc.createDataChannel('events'),
      state: pc.createDataChannel('state', { ordered: false, maxRetransmits: 0 }),
      peerState: 'new',
      answered: false,
    };
    this.guests.set(guestId, guest);
    this.wireGuest(guest);
    try {
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      await waitForIce(pc, this.options.iceTimeoutMs ?? ICE_GATHER_TIMEOUT_MS);
      const sdp = pc.localDescription?.sdp;
      if (!sdp) throw new Error('no local description');
      const code = await encodeCode({ k: 'offer', s: guestId, sdp });
      return { ok: true, value: { guestId, code } };
    } catch (error) {
      this.closeGuest(guestId);
      return fail(`Could not create an offer code: ${errText(error)}`);
    }
  }

  /** Complete the handshake with a guest's answer code. */
  async acceptAnswerCode(code: string): Promise<PeerResult<{ guestId: string }>> {
    if (!isWebRtcSupported()) return fail('WebRTC is not available in this browser.');
    const decoded = await decodeCode(code, 'answer');
    if (!decoded.ok) return decoded;
    const guest = this.guests.get(decoded.value.s);
    if (!guest) return fail('That answer does not match any pending offer here.');
    if (guest.answered) return fail('That guest has already answered.');
    try {
      await guest.pc.setRemoteDescription({ type: 'answer', sdp: decoded.value.sdp });
      guest.answered = true;
      return { ok: true, value: { guestId: guest.guestId } };
    } catch (error) {
      return fail(`Could not accept that answer code: ${errText(error)}`);
    }
  }

  /** Send to one guest; false if unknown, not open, or dropped stale. */
  sendToGuest(guestId: string, msg: NetMessage): boolean {
    const guest = this.guests.get(guestId);
    return guest ? sendOn(guest, msg) : false;
  }

  /** Send to every guest; returns how many actually took it. */
  broadcast(msg: NetMessage): number {
    let sent = 0;
    for (const guest of this.guests.values()) {
      if (sendOn(guest, msg)) sent += 1;
    }
    return sent;
  }

  guestIds(): string[] {
    return [...this.guests.keys()];
  }

  guestState(guestId: string): PeerState | null {
    return this.guests.get(guestId)?.peerState ?? null;
  }

  closeGuest(guestId: string): void {
    const guest = this.guests.get(guestId);
    if (!guest) return;
    this.guests.delete(guestId);
    try {
      guest.events?.close();
      guest.state?.close();
      guest.pc.close();
    } catch {
      // Already closed; nothing to surface.
    }
    if (guest.peerState !== 'closed') {
      guest.peerState = 'closed';
      this.onGuestStateChange?.(guestId, 'closed');
    }
  }

  close(): void {
    for (const guestId of [...this.guests.keys()]) this.closeGuest(guestId);
  }

  private wireGuest(guest: GuestConnection): void {
    guest.pc.onconnectionstatechange = () => {
      const next = mapState(guest.pc);
      if (next !== guest.peerState) {
        guest.peerState = next;
        this.onGuestStateChange?.(guest.guestId, next);
      }
    };
    const onMessage = (msg: NetMessage, kind: ChannelKind): void => {
      this.onGuestMessage?.(guest.guestId, msg, kind);
    };
    const onInvalid = (): void => this.onInvalidMessage?.(guest.guestId);
    if (guest.events) {
      wireChannel(guest.events, 'events', onMessage, onInvalid, () =>
        this.onGuestReady?.(guest.guestId),
      );
    }
    if (guest.state) {
      wireChannel(guest.state, 'state', onMessage, onInvalid, () => {});
    }
  }
}

/* ------------------------------------------------------------------ */
/* Guest                                                               */
/* ------------------------------------------------------------------ */

export class GuestPeer {
  /** Every validated message from the host, and which channel it rode. */
  onMessage: ((msg: NetMessage, channel: ChannelKind) => void) | null = null;
  /** Convenience: snapshots only (also delivered via onMessage). */
  onSnapshot: ((msg: Extract<NetMessage, { type: 'snapshot' }>) => void) | null = null;
  onStateChange: ((state: PeerState) => void) | null = null;
  /** Reliable channel open: safe to send hello. */
  onReady: (() => void) | null = null;
  onInvalidMessage: (() => void) | null = null;

  private readonly options: PeerOptions;
  private pc: RTCPeerConnection | null = null;
  private readonly channels: ChannelPair = { events: null, state: null };
  private currentState: PeerState = 'new';

  constructor(options: PeerOptions = {}) {
    this.options = options;
  }

  get state(): PeerState {
    return this.currentState;
  }

  /**
   * Accept the host's offer code; resolves with the answer code to
   * send back to the host. One GuestPeer joins one dungeon: calling
   * this twice is an error (close() first to start over).
   */
  async acceptOfferCode(code: string): Promise<PeerResult<{ code: string }>> {
    if (!isWebRtcSupported()) return fail('WebRTC is not available in this browser.');
    if (this.pc) return fail('Already joining a dungeon; close() before joining another.');
    const decoded = await decodeCode(code, 'offer');
    if (!decoded.ok) return decoded;
    let pc: RTCPeerConnection;
    try {
      pc = newPeerConnection(this.options);
    } catch (error) {
      return fail(`Could not start a peer connection: ${errText(error)}`);
    }
    this.pc = pc;
    this.setState('connecting');
    pc.onconnectionstatechange = () => this.setState(mapState(pc));
    pc.ondatachannel = (event: RTCDataChannelEvent) => {
      const channel = event.channel;
      const kind: ChannelKind = channel.label === 'state' ? 'state' : 'events';
      if (kind === 'state') this.channels.state = channel;
      else this.channels.events = channel;
      wireChannel(
        channel,
        kind,
        (msg, rode) => {
          if (msg.type === 'snapshot') this.onSnapshot?.(msg);
          this.onMessage?.(msg, rode);
        },
        () => this.onInvalidMessage?.(),
        () => {
          if (kind === 'events') this.onReady?.();
        },
      );
    };
    try {
      await pc.setRemoteDescription({ type: 'offer', sdp: decoded.value.sdp });
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      await waitForIce(pc, this.options.iceTimeoutMs ?? ICE_GATHER_TIMEOUT_MS);
      const sdp = pc.localDescription?.sdp;
      if (!sdp) throw new Error('no local description');
      const answerCode = await encodeCode({ k: 'answer', s: decoded.value.s, sdp });
      return { ok: true, value: { code: answerCode } };
    } catch (error) {
      this.close();
      return fail(`Could not accept that offer code: ${errText(error)}`);
    }
  }

  /** Send any message to the host; false if not open or dropped stale. */
  sendMessage(msg: NetMessage): boolean {
    return this.pc ? sendOn(this.channels, msg) : false;
  }

  /** Send controller intent on the unreliable state channel. */
  sendInput(input: InputMessage): boolean {
    return this.sendMessage(input);
  }

  close(): void {
    try {
      this.channels.events?.close();
      this.channels.state?.close();
      this.pc?.close();
    } catch {
      // Already closed; nothing to surface.
    }
    this.channels.events = null;
    this.channels.state = null;
    this.pc = null;
    this.setState('closed');
  }

  private setState(next: PeerState): void {
    if (next !== this.currentState) {
      this.currentState = next;
      this.onStateChange?.(next);
    }
  }
}
