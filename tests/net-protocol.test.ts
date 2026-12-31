/**
 * Multiplayer protocol (src/net/protocol.ts): wire round-trips,
 * garbage rejection, guest-input clamping/rate gate, snapshot diff.
 * peer.ts / voice.ts are browser wrappers; here they only prove that
 * importing and constructing them in Node (no window, no RTC, no
 * SpeechRecognition) is safe and fails as typed errors, not throws.
 */
import { describe, expect, it } from 'vitest';
import { GuestPeer, HostPeer, isWebRtcSupported } from '../src/net/peer';
import {
  applyGuestInput,
  clampGuestInput,
  createInputGate,
  decodeMessage,
  diffSnapshot,
  encodeMessage,
  INPUT_BURST,
  MAX_CHAT_CHARS,
  MAX_MESSAGE_CHARS,
  type NetMessage,
  PROTOCOL_VERSION,
  type SnapshotMessage,
  wrapYaw,
} from '../src/net/protocol';
import { isVoiceSupported, VoiceInput } from '../src/scene/voice';

function makeSnapshot(overrides: Partial<SnapshotMessage> = {}): SnapshotMessage {
  return {
    type: 'snapshot',
    tick: 120,
    time: 42.5,
    rooms: [
      { id: 'room-core', kind: 'core', floor: 0, x: 4, z: 4, w: 3, d: 3 },
      { id: 'room-lair', kind: 'lair', floor: 0, x: 9, z: 4, w: 2, d: 4 },
    ],
    monsters: [
      {
        id: 'mon-1',
        kind: 'goblin',
        x: 10.5,
        y: 0,
        z: 5.25,
        floor: 0,
        hp: 18,
        maxHp: 24,
        state: 'hunting',
      },
    ],
    intruders: [
      {
        id: 'npc-1',
        name: 'Bryn',
        classId: 'fighter',
        x: 1,
        y: 0,
        z: 2,
        floor: 0,
        hp: 30,
        maxHp: 30,
        guest: false,
      },
      {
        id: 'guest-1',
        name: 'Jo',
        classId: 'rogue',
        x: 2,
        y: 0,
        z: 2,
        floor: 0,
        hp: 22,
        maxHp: 26,
        guest: true,
      },
    ],
    coreHp: 480,
    coreMaxHp: 500,
    wisp: { x: 5, y: 2.2, z: 5, floor: 0, form: 'wisp' },
    terrain: [
      { x: 4, z: 4, floor: 0, kind: 'floor' },
      { x: 5, z: 4, floor: 0, kind: 'water' },
    ],
    village: { stage: 'village', season: 'autumn', phase: 'dusk' },
    ...overrides,
  };
}

const ALL_MESSAGES: NetMessage[] = [
  { type: 'hello', name: 'Jo', role: 'guest-adventurer', classId: 'rogue' },
  { type: 'welcome', guestId: 'guest-1', dungeonName: 'The Hollow Deep', seed: 0xdeadbeef },
  makeSnapshot(),
  makeSnapshot({ coreMaxHp: undefined }),
  {
    type: 'input',
    guestId: 'guest-1',
    moveX: 0.5,
    moveZ: -0.25,
    attack: true,
    ability: false,
    interact: false,
    yaw: 1.25,
    seq: 77,
  },
  {
    type: 'input',
    guestId: 'guest-1',
    moveX: 0,
    moveZ: 0,
    attack: false,
    ability: false,
    interact: true,
    yaw: 0,
  },
  { type: 'event', kind: 'kill', text: 'A goblin falls.' },
  { type: 'chat', from: 'Jo', text: 'nice dungeon, shame if someone looted it' },
  { type: 'ping', t: 123456 },
  { type: 'pong', t: 123456 },
  { type: 'bye', reason: 'dinner' },
  { type: 'bye' },
];

describe('encode/decode round-trips', () => {
  it('round-trips every message type exactly', () => {
    for (const msg of ALL_MESSAGES) {
      const wire = encodeMessage(msg);
      expect(wire, msg.type).not.toBeNull();
      expect(decodeMessage(wire as string), msg.type).toEqual(msg);
    }
  });

  it('stamps the protocol version on the wire only', () => {
    const wire = encodeMessage({ type: 'ping', t: 1 }) as string;
    expect(JSON.parse(wire)).toEqual({ v: PROTOCOL_VERSION, type: 'ping', t: 1 });
    expect(decodeMessage(wire)).toEqual({ type: 'ping', t: 1 });
  });

  it('drops unknown fields instead of passing them through', () => {
    const wire = JSON.stringify({
      v: PROTOCOL_VERSION,
      type: 'chat',
      from: 'Jo',
      text: 'hi',
      admin: true,
    });
    expect(decodeMessage(wire)).toEqual({ type: 'chat', from: 'Jo', text: 'hi' });
  });
});

describe('decode rejects garbage', () => {
  it('returns null for non-JSON, non-objects, and empty input', () => {
    for (const raw of ['', 'not json', '{', 'null', '42', '"hello"', '[]', 'true']) {
      expect(decodeMessage(raw), raw).toBeNull();
    }
    expect(decodeMessage(null)).toBeNull();
    expect(decodeMessage(undefined)).toBeNull();
    expect(decodeMessage(42)).toBeNull();
  });

  it('returns null on version mismatch or missing version', () => {
    const msg = { type: 'ping', t: 1 };
    expect(decodeMessage(JSON.stringify(msg))).toBeNull();
    expect(decodeMessage(JSON.stringify({ v: PROTOCOL_VERSION + 1, ...msg }))).toBeNull();
    expect(decodeMessage(JSON.stringify({ v: String(PROTOCOL_VERSION), ...msg }))).toBeNull();
  });

  it('returns null on unknown types and shape violations', () => {
    const wire = (value: object): string => JSON.stringify({ v: PROTOCOL_VERSION, ...value });
    expect(decodeMessage(wire({ type: 'teleport', x: 1 }))).toBeNull();
    expect(
      decodeMessage(wire({ type: 'hello', name: 'Jo', role: 'host', classId: 'rogue' })),
    ).toBeNull();
    expect(decodeMessage(wire({ type: 'hello', name: 'Jo', role: 'guest-adventurer' }))).toBeNull();
    expect(
      decodeMessage(
        wire({
          type: 'input',
          guestId: 'g',
          moveX: 'fast',
          moveZ: 0,
          attack: false,
          ability: false,
          interact: false,
          yaw: 0,
        }),
      ),
    ).toBeNull();
    expect(
      decodeMessage(wire({ type: 'chat', from: 'Jo', text: 'x'.repeat(MAX_CHAT_CHARS + 1) })),
    ).toBeNull();
    const snapshot = makeSnapshot() as unknown as Record<string, unknown>;
    delete snapshot.wisp;
    expect(decodeMessage(wire(snapshot))).toBeNull();
    expect(decodeMessage(wire({ ...makeSnapshot(), tick: -1 }))).toBeNull();
    expect(decodeMessage(wire({ ...makeSnapshot(), monsters: [{ id: 'm' }] }))).toBeNull();
  });

  it('enforces the size cap in both directions', () => {
    expect(decodeMessage('x'.repeat(MAX_MESSAGE_CHARS + 1))).toBeNull();
    const huge = makeSnapshot({
      terrain: Array.from({ length: 8192 }, (_, i) => ({
        x: i % 128,
        z: Math.floor(i / 128),
        floor: 0,
        kind: 'x'.repeat(48),
      })),
    });
    expect(encodeMessage(huge)).toBeNull();
  });

  it('encode refuses malformed messages instead of emitting them', () => {
    expect(encodeMessage({ type: 'ping', t: Number.NaN })).toBeNull();
    expect(
      encodeMessage({ type: 'hello', name: 'Jo', role: 'host', classId: 'rogue' } as never),
    ).toBeNull();
  });
});

describe('guest input clamping', () => {
  const base = {
    type: 'input' as const,
    guestId: 'guest-1',
    moveX: 0,
    moveZ: 0,
    attack: false,
    ability: false,
    interact: false,
    yaw: 0,
  };

  it('caps move magnitude at 1, preserving direction', () => {
    const clamped = clampGuestInput({ ...base, moveX: 3, moveZ: 4 });
    expect(clamped.moveX).toBeCloseTo(0.6);
    expect(clamped.moveZ).toBeCloseTo(0.8);
    const diagonal = clampGuestInput({ ...base, moveX: 1, moveZ: 1 });
    expect(Math.hypot(diagonal.moveX, diagonal.moveZ)).toBeCloseTo(1);
    const gentle = clampGuestInput({ ...base, moveX: 0.3, moveZ: -0.4 });
    expect(gentle.moveX).toBe(0.3);
    expect(gentle.moveZ).toBe(-0.4);
  });

  it('zeroes sub-deadzone axes and non-finite values', () => {
    const clamped = clampGuestInput({ ...base, moveX: 0.01, moveZ: -0.02 });
    expect(clamped.moveX).toBe(0);
    expect(clamped.moveZ).toBe(0);
    const nan = clampGuestInput({ ...base, moveX: Number.NaN, moveZ: Infinity, yaw: Number.NaN });
    expect(nan.moveX).toBe(0);
    expect(nan.moveZ).toBe(0);
    expect(nan.yaw).toBe(0);
  });

  it('wraps yaw to [-PI, PI]', () => {
    expect(wrapYaw(0.5)).toBeCloseTo(0.5);
    expect(wrapYaw(Math.PI * 3)).toBeCloseTo(Math.PI);
    expect(wrapYaw(-Math.PI)).toBeCloseTo(Math.PI);
    expect(wrapYaw(Math.PI * 2 + 0.25)).toBeCloseTo(0.25);
    expect(clampGuestInput({ ...base, yaw: -Math.PI * 5 }).yaw).toBeCloseTo(Math.PI);
  });
});

describe('guest input rate gate', () => {
  const input = (seq?: number) => ({
    type: 'input' as const,
    guestId: 'guest-1',
    moveX: 2,
    moveZ: 0,
    attack: false,
    ability: false,
    interact: false,
    yaw: 0,
    ...(seq === undefined ? {} : { seq }),
  });

  it('accepts a burst, then drops over-rate input, then refills', () => {
    let gate = createInputGate();
    for (let i = 0; i < INPUT_BURST; i += 1) {
      const applied = applyGuestInput(gate, input(), 1000);
      expect(applied.accepted).toBe(true);
      expect(applied.input?.moveX).toBe(1); // clamped on the way through
      gate = applied.gate;
    }
    const dropped = applyGuestInput(gate, input(), 1000);
    expect(dropped.accepted).toBe(false);
    expect(dropped.reason).toBe('rate');
    expect(dropped.input).toBeNull();
    gate = dropped.gate;
    // 100 ms later ~3 tokens have refilled (30/s), capped at burst.
    const later = applyGuestInput(gate, input(), 1100);
    expect(later.accepted).toBe(true);
    expect(later.gate.accepted).toBe(INPUT_BURST + 1);
    expect(later.gate.dropped).toBe(1);
  });

  it('drops stale/replayed sequence numbers', () => {
    let gate = createInputGate();
    gate = applyGuestInput(gate, input(10), 0).gate;
    const replay = applyGuestInput(gate, input(10), 1000);
    expect(replay.accepted).toBe(false);
    expect(replay.reason).toBe('stale-seq');
    const older = applyGuestInput(gate, input(9), 1000);
    expect(older.reason).toBe('stale-seq');
    const fresher = applyGuestInput(gate, input(11), 1000);
    expect(fresher.accepted).toBe(true);
  });

  it('drops inputs claiming another guest id', () => {
    const gate = createInputGate();
    const spoofed = applyGuestInput(gate, { ...input(), guestId: 'guest-2' }, 0, 'guest-1');
    expect(spoofed.accepted).toBe(false);
    expect(spoofed.reason).toBe('guest-mismatch');
    const honest = applyGuestInput(gate, input(), 0, 'guest-1');
    expect(honest.accepted).toBe(true);
  });

  it('never mutates the gate it was given', () => {
    const gate = createInputGate();
    applyGuestInput(gate, input(1), 5000);
    expect(gate).toEqual(createInputGate());
  });
});

describe('diffSnapshot', () => {
  it('reports everything changed against a null prev', () => {
    const diff = diffSnapshot(null, makeSnapshot());
    expect(diff.changedRooms).toEqual(['room-core', 'room-lair']);
    expect(diff.changedMonsters).toEqual(['mon-1']);
    expect(diff.changedIntruders).toEqual(['npc-1', 'guest-1']);
    expect(diff.removedMonsters).toEqual([]);
    expect(diff.terrainChanged).toBe(true);
    expect(diff.coreChanged).toBe(true);
    expect(diff.wispChanged).toBe(true);
    expect(diff.villageChanged).toBe(true);
    expect(diff.changedEntityIds).toContain('monster:mon-1');
  });

  it('reports nothing for an identical snapshot (tick/time aside)', () => {
    const diff = diffSnapshot(makeSnapshot(), makeSnapshot({ tick: 121, time: 43 }));
    expect(diff.changedEntityIds).toEqual([]);
    expect(diff.terrainChanged).toBe(false);
    expect(diff.coreChanged).toBe(false);
    expect(diff.wispChanged).toBe(false);
    expect(diff.villageChanged).toBe(false);
  });

  it('spots moved, added, and removed entities', () => {
    const prev = makeSnapshot();
    const next = makeSnapshot({
      monsters: [{ ...prev.monsters[0], x: 11 }],
      intruders: [prev.intruders[1]],
      rooms: [...prev.rooms, { id: 'room-new', kind: 'trap', floor: 0, x: 2, z: 9, w: 2, d: 2 }],
    });
    const diff = diffSnapshot(prev, next);
    expect(diff.changedMonsters).toEqual(['mon-1']);
    expect(diff.removedIntruders).toEqual(['npc-1']);
    expect(diff.changedIntruders).toEqual([]);
    expect(diff.changedRooms).toEqual(['room-new']);
    expect(diff.changedEntityIds).toEqual(
      expect.arrayContaining(['room:room-new', 'monster:mon-1', 'intruder:npc-1']),
    );
  });

  it('spots terrain, core, wisp, and village changes', () => {
    const prev = makeSnapshot();
    const next = makeSnapshot({
      terrain: [prev.terrain[0], { ...prev.terrain[1], kind: 'lava' }],
      coreHp: 479,
      wisp: { ...prev.wisp, form: 'eye' },
      village: { ...prev.village, phase: 'night' },
    });
    const diff = diffSnapshot(prev, next);
    expect(diff.terrainChanged).toBe(true);
    expect(diff.coreChanged).toBe(true);
    expect(diff.wispChanged).toBe(true);
    expect(diff.villageChanged).toBe(true);
    expect(diff.changedEntityIds).toEqual([]);
  });
});

describe('browser wrappers are import-safe in Node', () => {
  it('peer classes construct and fail as typed errors without RTC', async () => {
    const host = new HostPeer();
    const guest = new GuestPeer();
    expect(host.guestIds()).toEqual([]);
    expect(host.broadcast({ type: 'ping', t: 1 })).toBe(0);
    expect(
      guest.sendInput({
        type: 'input',
        guestId: 'g',
        moveX: 0,
        moveZ: 0,
        attack: false,
        ability: false,
        interact: false,
        yaw: 0,
      }),
    ).toBe(false);
    if (!isWebRtcSupported()) {
      const offer = await host.createOfferCode();
      expect(offer.ok).toBe(false);
      if (!offer.ok) expect(typeof offer.error).toBe('string');
      expect((await host.acceptAnswerCode('garbage')).ok).toBe(false);
      expect((await guest.acceptOfferCode('garbage')).ok).toBe(false);
    }
    host.close();
    guest.close();
    expect(guest.state).toBe('closed');
  });

  it('voice input constructs and reports unsupported without a browser', () => {
    const voice = new VoiceInput();
    expect(voice.state).toBe('idle');
    expect(voice.isListening).toBe(false);
    voice.stop();
    voice.abort();
    if (!isVoiceSupported()) {
      expect(VoiceInput.isSupported()).toBe(false);
      const result = voice.start(
        () => {},
        () => {},
        () => {},
      );
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error.kind).toBe('unsupported');
    }
  });
});
