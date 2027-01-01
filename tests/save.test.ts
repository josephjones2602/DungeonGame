import { describe, expect, it } from 'vitest';
import { initialState } from '../src/game/engine';
import {
  clearLegacy,
  clearSave,
  exportSaveJson,
  hydrateState,
  importSaveJson,
  LEGACY_KEY,
  type LegacyRecord,
  parseSave,
  readLegacy,
  readSave,
  readSettings,
  SAVE_KEY,
  SAVE_VERSION,
  type SaveEnvelope,
  type StorageLike,
  saveSummary,
  serializeSave,
  writeLegacy,
  writeSave,
  writeSettings,
} from '../src/game/save';
import {
  adjustHeight,
  adjustLabelScale,
  adjustVolume,
  type ComfortSettings,
  cycleSnapTurn,
  DEFAULT_SETTINGS,
  normalizeSettings,
} from '../src/game/settings';
import type { GameState } from '../src/game/types';

class MemoryStorage implements StorageLike {
  readonly map = new Map<string, string>();
  getItem(k: string): string | null {
    return this.map.get(k) ?? null;
  }
  setItem(k: string, v: string): void {
    this.map.set(k, v);
  }
  removeItem(k: string): void {
    this.map.delete(k);
  }
}

/** A mid-game state: fresh dungeon with progress stamped into it. */
function progressedState(): GameState {
  const state = initialState(4242);
  state.mana = 87.5;
  state.dp = 31;
  state.time = 640;
  state.turn = 33;
  state.manaSpentTotal = 450;
  state.dungeonLevel = 3;
  state.dungeonDiscovered = true;
  state.killCount = 14;
  state.stats.kills = 14;
  state.stats.built = 6;
  state.floorsUnlocked = 1;
  state.affinities.Alchemy_Spores = 42;
  state.discoveredElements = ['iron', 'bone'];
  state.memoryTags = ['awakened_alchemy_spores'];
  state.guild.warnings = ['no_traps_at_entrance'];
  state.tutorial.stations.dig = true;
  state.resonance.vectors.looking_up_ceiling = {
    value: 45,
    peak: 50,
    scar: 12.5,
    band: 'attuned',
    passiveEarned: 3,
  };
  state.resonance.topIds = ['looking_up_ceiling'];
  state.resonance.habits = ['constantly_staring_at_ceiling'];
  state.monsters.push({
    id: 'monster_1',
    species: 'slime',
    name: 'Gloob',
    stage: 1,
    boss: false,
    hp: 8,
    maxHp: 10,
    loyalty: 60,
    fear: 5,
    quirk: 'hums',
    deeds: 2,
    roomId: state.coreRoomId,
    floor: 0,
    alive: true,
    faction: 'dungeon',
    homeRoomId: state.coreRoomId,
    pos: { x: 0, z: 0 },
    heading: 1.5,
    attackCooldown: 0,
    command: 'guard',
  });
  return state;
}

const CUSTOM_SETTINGS: ComfortSettings = {
  snapTurnDegrees: 45,
  vignette: false,
  heightOffsetM: -0.2,
  labelScale: 1.4,
  leftHanded: true,
  reducedFlashing: true,
  masterVolume: 0.35,
  muted: true,
  locomotionMode: 'both',
  seated: true,
};

describe('serializeSave / parseSave round-trip', () => {
  it('preserves state and settings verbatim, unmigrated', () => {
    const state = progressedState();
    const now = new Date('2026-12-30T15:49:38.000Z');
    const result = parseSave(serializeSave(state, CUSTOM_SETTINGS, now));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.migrated).toBe(false);
    expect(result.envelope.version).toBe(SAVE_VERSION);
    expect(result.envelope.savedAt).toBe(now.toISOString());
    expect(result.envelope.settings).toEqual(CUSTOM_SETTINGS);
    expect(result.envelope.state).toEqual({ ...state, mana: 118.5, dp: 0 }); // Dread folded into mana
  });

  it("legacy aiMode 'live' loads as 'mock' (live LLM layer removed)", () => {
    const envelope = JSON.parse(serializeSave(progressedState(), CUSTOM_SETTINGS)) as {
      state: Record<string, unknown>;
    };
    envelope.state.aiMode = 'live';
    const result = parseSave(JSON.stringify(envelope));
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.envelope.state.aiMode).toBe('mock');
  });

  it('exportSaveJson is pretty and importSaveJson reads it back', () => {
    const json = exportSaveJson(progressedState(), DEFAULT_SETTINGS);
    expect(json).toContain('\n  "version"');
    const result = importSaveJson(json);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.envelope.state.killCount).toBe(14);
  });
});

describe('parseSave failures', () => {
  it('empty input is empty, not corrupt', () => {
    for (const json of [null, '', '   ']) {
      const result = parseSave(json);
      expect(result).toMatchObject({ ok: false, reason: 'empty' });
    }
  });

  it('unparseable JSON is corrupt', () => {
    expect(parseSave('{not json')).toMatchObject({ ok: false, reason: 'corrupt' });
    expect(parseSave('{"version":1,')).toMatchObject({ ok: false, reason: 'corrupt' });
  });

  it('future versions are refused with an update message', () => {
    const json = JSON.stringify({
      version: SAVE_VERSION + 1,
      savedAt: new Date().toISOString(),
      state: progressedState(),
      settings: DEFAULT_SETTINGS,
    });
    const result = parseSave(json);
    expect(result).toMatchObject({ ok: false, reason: 'future_version' });
    if (!result.ok) expect(result.message).toMatch(/update/i);
  });

  it('structurally invalid saves are invalid', () => {
    const base = progressedState();
    const cases: unknown[] = [
      42,
      'a string',
      { version: 1, state: null },
      { version: 1, state: { ...base, rooms: 'nope' } },
      { version: 1, state: { ...base, rooms: [] } },
      { version: 1, state: { ...base, mana: 'lots' } },
      { version: 1, state: { ...base, coreRoomId: 7 } },
      { version: 'one', state: base },
    ];
    for (const c of cases) {
      expect(parseSave(JSON.stringify(c))).toMatchObject({ ok: false, reason: 'invalid' });
    }
  });
});

describe('migration / hydration', () => {
  it('fills missing newer fields with fresh-game defaults', () => {
    const state = progressedState() as unknown as Record<string, unknown>;
    delete state.resonance;
    delete state.guild;
    delete state.story;
    delete state.tutorial;
    delete state.bossGate;
    delete state.discoveredElements;
    delete state.droppedItems;
    delete state.loreCollection;
    delete state.floorsUnlocked;
    delete state.dungeonLevel;
    delete state.killCount;
    state.affinities = { Alchemy_Spores: 42 };
    const json = JSON.stringify({ version: 1, state });
    const result = parseSave(json);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.migrated).toBe(true);
    const loaded = result.envelope.state;
    expect(loaded.mana).toBe(118.5); // 87.5 mana + 31 legacy Dread folded in
    expect(loaded.killCount).toBe(14); // mirrored back from stats.kills
    expect(loaded.dungeonLevel).toBe(3); // 1 + floor(450 / 200)
    expect(loaded.floorsUnlocked).toBe(0);
    expect(loaded.affinities.Alchemy_Spores).toBe(42);
    expect(loaded.affinities.Trap_Architecture).toBe(0);
    expect(loaded.guild.inspectorVisited).toBe(false);
    expect(loaded.tutorial.stations.dig).toBe(false);
    expect(loaded.bossGate).toMatchObject({ nextFloor: 1, required: false, bossRoomId: null });
    expect(loaded.discoveredElements).toEqual([]);
    // Resonance comes back whole: every vector present and latent.
    const vectors = Object.values(loaded.resonance.vectors);
    expect(vectors.length).toBeGreaterThan(10);
    expect(vectors.every((v) => v.value === 0 && v.band === 'latent')).toBe(true);
    expect(result.envelope.settings).toEqual(DEFAULT_SETTINGS);
  });

  it('repairs corrupt sub-fields instead of rejecting the save', () => {
    const state = progressedState() as unknown as Record<string, unknown>;
    const rooms = state.rooms as Record<string, unknown>[];
    rooms[0].traps = 99;
    rooms[0].kind = 'lava_moat';
    rooms[0].cells = 'gone';
    state.coreRoomId = 'room_nowhere';
    state.coreHp = 5000;
    state.threat = -3;
    const result = parseSave(JSON.stringify({ version: 1, state, settings: {} }));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.migrated).toBe(true);
    const loaded = result.envelope.state;
    expect(loaded.rooms[0].traps).toBe(3);
    expect(loaded.rooms[0].kind).toBe('chamber');
    expect(loaded.rooms[0].cells).toEqual([{ x: 0, z: 0 }]);
    // Core room repaired to a room that exists.
    expect(loaded.rooms.some((r) => r.id === loaded.coreRoomId)).toBe(true);
    expect(loaded.coreHp).toBe(loaded.coreMaxHp);
    expect(loaded.threat).toBe(0);
  });

  it('accepts a version-0 envelope and a bare pre-envelope state', () => {
    const state = progressedState();
    const v0 = parseSave(JSON.stringify({ version: 0, state }));
    expect(v0.ok).toBe(true);
    if (v0.ok) {
      expect(v0.migrated).toBe(true);
      expect(v0.envelope.version).toBe(SAVE_VERSION);
      expect(v0.envelope.state.killCount).toBe(14);
    }
    const bare = parseSave(JSON.stringify(state));
    expect(bare.ok).toBe(true);
    if (bare.ok) {
      expect(bare.migrated).toBe(true);
      expect(bare.envelope.settings).toEqual(DEFAULT_SETTINGS);
    }
  });

  it('hydrateState is total: {} yields a playable bare dungeon', () => {
    const state = hydrateState({});
    expect(state.mana).toBe(12);
    expect(state.rooms).toHaveLength(1);
    expect(state.coreRoomId).toBe(state.rooms[0].id);
    expect(state.dungeonLevel).toBe(1);
    expect(hydrateState(null).rooms).toHaveLength(1);
    expect(hydrateState('junk').coreHp).toBe(150);
  });
});

describe('settings', () => {
  it('normalizeSettings merges partials and clamps out-of-range values', () => {
    expect(normalizeSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(normalizeSettings('junk')).toEqual(DEFAULT_SETTINGS);
    expect(normalizeSettings({ muted: true })).toEqual({ ...DEFAULT_SETTINGS, muted: true });
    const clamped = normalizeSettings({
      snapTurnDegrees: 23,
      heightOffsetM: 5,
      labelScale: 0.1,
      masterVolume: 2,
      vignette: 'yes',
      leftHanded: 1,
      unknownField: true,
    });
    expect(clamped.snapTurnDegrees).toBe(30); // nearest allowed step
    expect(clamped.heightOffsetM).toBe(0.5);
    expect(clamped.labelScale).toBe(0.5);
    expect(clamped.masterVolume).toBe(1);
    expect(clamped.vignette).toBe(DEFAULT_SETTINGS.vignette);
    expect(clamped.leftHanded).toBe(DEFAULT_SETTINGS.leftHanded);
    expect(clamped).not.toHaveProperty('unknownField');
    expect(normalizeSettings({ snapTurnDegrees: 0 }).snapTurnDegrees).toBe(0);
    expect(normalizeSettings({ heightOffsetM: Number.NaN }).heightOffsetM).toBe(0);
  });

  it('cycleSnapTurn walks 0 -> 15 -> 30 -> 45 -> 0 without mutating', () => {
    let s: ComfortSettings = { ...DEFAULT_SETTINGS, snapTurnDegrees: 0 };
    const seen: number[] = [];
    for (let i = 0; i < 4; i++) {
      s = cycleSnapTurn(s);
      seen.push(s.snapTurnDegrees);
    }
    expect(seen).toEqual([15, 30, 45, 0]);
    const before = { ...DEFAULT_SETTINGS };
    cycleSnapTurn(before);
    expect(before).toEqual(DEFAULT_SETTINGS);
  });

  it('adjust helpers clamp, round, and stay pure', () => {
    expect(adjustHeight(DEFAULT_SETTINGS, 0.1).heightOffsetM).toBe(0.1);
    expect(adjustHeight(DEFAULT_SETTINGS, 10).heightOffsetM).toBe(0.5);
    expect(adjustHeight(DEFAULT_SETTINGS, -10).heightOffsetM).toBe(-0.5);
    expect(adjustLabelScale(DEFAULT_SETTINGS, 0.25).labelScale).toBe(1.25);
    expect(adjustLabelScale(DEFAULT_SETTINGS, 10).labelScale).toBe(2);
    expect(adjustVolume(DEFAULT_SETTINGS, -0.1).masterVolume).toBe(0.7);
    expect(adjustVolume(DEFAULT_SETTINGS, -10).masterVolume).toBe(0);
    expect(adjustVolume({ ...DEFAULT_SETTINGS, muted: true }, 0.1).muted).toBe(true);
    const before = { ...DEFAULT_SETTINGS };
    adjustHeight(before, 0.3);
    expect(before.heightOffsetM).toBe(0);
  });
});

describe('storage', () => {
  it('writeSave / readSave / clearSave round-trip through a fake', () => {
    const storage = new MemoryStorage();
    expect(readSave(storage)).toMatchObject({ ok: false, reason: 'empty' });
    expect(writeSave(storage, progressedState(), CUSTOM_SETTINGS)).toEqual({
      ok: true,
      message: 'Game saved.',
    });
    expect(storage.map.has(SAVE_KEY)).toBe(true);
    const result = readSave(storage);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.envelope.state.killCount).toBe(14);
      expect(result.envelope.settings).toEqual(CUSTOM_SETTINGS);
    }
    clearSave(storage);
    expect(readSave(storage)).toMatchObject({ ok: false, reason: 'empty' });
  });

  it('writeSave reports quota failures instead of throwing', () => {
    const full: StorageLike = {
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
      removeItem: () => {},
    };
    const result = writeSave(full, progressedState(), DEFAULT_SETTINGS);
    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/QuotaExceededError/);
  });

  it('settings persist separately and survive corruption', () => {
    const storage = new MemoryStorage();
    expect(readSettings(storage)).toEqual(DEFAULT_SETTINGS);
    writeSettings(storage, CUSTOM_SETTINGS);
    expect(readSettings(storage)).toEqual(CUSTOM_SETTINGS);
    storage.setItem('dungeongame.settings.v1', '{broken');
    expect(readSettings(storage)).toEqual(DEFAULT_SETTINGS);
  });

  it('legacy record round-trips, sanitizes, and clears', () => {
    const storage = new MemoryStorage();
    expect(readLegacy(storage)).toBeNull();
    const record: LegacyRecord = {
      scars: { looking_up_ceiling: 12.5, spinning_in_circles: 8 },
      trait: 'ceiling_gazer',
      traitLabel: 'Ceiling Gazer',
      endingId: 'ending_obsession',
      completedAt: '2026-12-30T15:49:38.000Z',
    };
    writeLegacy(storage, record);
    expect(storage.map.has(LEGACY_KEY)).toBe(true);
    expect(readLegacy(storage)).toEqual(record);
    clearLegacy(storage);
    expect(readLegacy(storage)).toBeNull();

    storage.setItem(LEGACY_KEY, JSON.stringify({ scars: { a: 250, b: 'lots', c: -1 }, trait: 9 }));
    expect(readLegacy(storage)).toEqual({
      scars: { a: 100, c: 0 },
      trait: '',
      traitLabel: '',
      endingId: '',
      completedAt: '',
    });
    storage.setItem(LEGACY_KEY, 'not json');
    expect(readLegacy(storage)).toBeNull();
  });
});

describe('saveSummary', () => {
  it('describes level, floors, kills, and save date for the Continue prompt', () => {
    const env: SaveEnvelope = {
      version: SAVE_VERSION,
      savedAt: '2026-12-30T15:49:38.000Z',
      state: progressedState(),
      settings: DEFAULT_SETTINGS,
    };
    expect(saveSummary(env)).toMatch(/^Level 3 dungeon · 2 floors · 14 kills · saved .+/);
    const fresh: SaveEnvelope = { ...env, state: initialState() };
    expect(saveSummary(fresh)).toMatch(/^Level 1 dungeon · 1 floor · 0 kills · saved .+/);
  });
});
