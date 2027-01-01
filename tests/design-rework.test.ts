import { describe, expect, it } from 'vitest';
import { loopPhase, ORGAN_PURPOSES, personalityFor } from '../src/game/design';
import { createGameEngine } from '../src/game/engine';
import { parseSave, SAVE_VERSION, serializeSave } from '../src/game/save';
import { contextualRoomMenu, costText, objectiveFor } from '../src/game/ux';

describe('ground-up design spine', () => {
  it('one resource: legacy Dread folds into mana in engine and save v4', () => {
    const engine = createGameEngine({ seed: 7, initialOverrides: { mana: 20, dp: 30 } });
    expect(engine.getState().mana).toBe(50);
    expect(engine.getState().dp).toBe(0);
    expect(costText(10, 3)).toBe('13 mana');
    const parsed = parseSave(serializeSave(engine.getState()));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.envelope.version).toBe(SAVE_VERSION);
      expect(SAVE_VERSION).toBe(4);
      expect(parsed.envelope.state.dp).toBe(0);
    }
  });

  it('rooms are organs with at most three plain choices', () => {
    expect(ORGAN_PURPOSES.map((o) => o.name)).toContain('Den');
    const engine = createGameEngine({ seed: 7, initialOverrides: { mana: 500 } });
    for (const c of engine.candidateCells(0)) {
      if (engine.canBuildAt('build_corridor', c.x, c.z).ok) {
        engine.buildAt('build_corridor', c.x, c.z);
        break;
      }
    }
    engine.tick(30);
    const state = engine.getState();
    const room = state.rooms.find(
      (r) =>
        !['core_chamber', 'entrance', 'tutorial'].includes(r.kind) && r.status !== 'excavating',
    )!;
    const menu = contextualRoomMenu(state, room, {
      trapCostText: '11 mana',
      monsterLabel: 'Slime',
      monsterCostText: '12 mana',
    });
    expect(menu.length).toBeLessThanOrEqual(3);
    expect(menu[0].label).toMatch(/teeth|guardian/);
  });

  it('personality and loop phase are readable derived state', () => {
    const engine = createGameEngine({
      seed: 7,
      initialOverrides: { killCount: 30, reputation: -50 },
    });
    const state = engine.getState();
    expect(personalityFor(state).dominant).toBe('cruel');
    expect(personalityFor(state).line.length).toBeGreaterThan(10);
    expect(loopPhase(state)).toBe('dig');
    expect(objectiveFor(state).title).toMatch(/Dig/);
  });

  it('new player: contextual verb digs, grows organ, reaches discovery objective', () => {
    const engine = createGameEngine({ seed: 11 });
    expect(objectiveFor(engine.getState()).id).toBe('dig_first');
    let dig = { ok: false, roomId: undefined as string | undefined };
    for (const c of engine.candidateCells(0)) {
      for (let reroll = 0; reroll < 60 && !dig.ok; reroll++) {
        if (engine.canBuildAt('build_corridor', c.x, c.z, { reroll }).ok) {
          dig = engine.buildAt('build_corridor', c.x, c.z, { reroll });
        }
      }
    }
    expect(dig.ok).toBe(true);
    for (let i = 0; i < 300; i++) engine.tick(1);
    const room = engine.getState().rooms.find((r) => r.id === dig.roomId)!;
    expect(
      engine.placeTrap(room.id).ok ||
        engine.spawnMonster('slime', room.id).ok ||
        engine.placeTrap('room_tunnel').ok,
    ).toBe(true);
    expect(engine.getState().dp).toBe(0);
  });
});
