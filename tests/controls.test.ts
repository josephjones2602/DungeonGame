/**
 * Keyboard-first controls contract (builder B): KEYMAP is the single
 * source of truth for bindings, the rune tablet illustration, and these
 * tests. No clickable tool widgets remain in the dungeon — the grep test
 * below keeps the old widget vocabulary out of scene/ui/index entirely.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '../src/game/settings';
import { challengeDungeon, raidResultLink, shareLink } from '../src/game/share';
import {
  baseFloorOf,
  deepestKnownFloor,
  droppedItemsOf,
  engineCandidates,
  engineFootprint,
  FLOOR_DROP,
  floorYOffset,
  lockLabelFor,
  normalizeFootprint,
  roomCells,
} from '../src/scene/contract';
import { bossThemeColor, threatAppearance } from '../src/scene/creatures';
import {
  bindingById,
  bindingForKey,
  cycleDiscoveredCursor,
  cycleIndex,
  discoveredOnly,
  emissionFactor,
  emissionWord,
  highlightedDiscovered,
  illustrationLines,
  KEYMAP,
  prunePending,
  TOOL_BINDINGS,
  TOOL_ORDER,
  togglePendingElement,
  VERB_BINDINGS,
  VERB_ORDER,
} from '../src/scene/keymap';
import { CLICK_KINDS, clickActionFor, TUTORIAL_STATIONS } from '../src/scene/manipulation';
import {
  clampToBounds,
  computeWorldBounds,
  floorPalette,
  GRAVEYARD_RENDER_CAP,
  insideBounds,
  isBlinkDelta,
  isBodyMode,
  locomotionPlan,
  MENU_SCALE,
  PLAY_MODES,
  routeHash,
  SEATED_DROP_M,
  STAT_PANEL_DISTANCE,
  STAT_PANEL_SIZE,
  skyPalette,
  TABLET_SCALE,
  TERRAIN_RENDER_CAP,
  TERRAIN_SPECS,
  VILLAGE_BOUNDS,
  VILLAGE_OVERVIEW_CELLS,
  VILLAGE_PATH,
  VILLAGE_PLOTS,
  VILLAGER_RENDER_CAP,
  voxelJitter,
  WEATHER_PARTICLE_CAP,
  WHEEL_RADIUS,
  weatherFor,
  wispScale,
} from '../src/scene/modes';
import {
  attackerColor,
  frameDungeon,
  markerKindForCreature,
  markerStyleFor,
  threatPips,
} from '../src/scene/overview';
import {
  ADVENTURER_HEIGHT_AFTER,
  ADVENTURER_HEIGHT_BEFORE,
  CAMERA_FOV,
  CELL_SIZE,
  coreRoomOf,
  HIT_VOLUMES,
  PEOPLE_SCALE,
  ROOM_SCALE,
  WALL_HEIGHT,
} from '../src/scene/scale';
import { fallbackStatScreen, paginateStatScreen, StatScreenModel } from '../src/scene/statScreen';

describe('KEYMAP completeness', () => {
  it('binds every tool to 1-9 in order', () => {
    expect(TOOL_ORDER).toEqual([
      'dig',
      'trap',
      'spawn',
      'reshape',
      'combine',
      'speak',
      'voice',
      'pause',
      'promote',
    ]);
    TOOL_BINDINGS.forEach((binding, i) => {
      expect(binding.codes).toContain(`Digit${i + 1}`);
      expect(binding.display).toBe(String(i + 1));
      expect(binding.shift).toBeFalsy();
    });
  });

  it('binds every resonant verb to Shift+1..5 in order', () => {
    expect(VERB_ORDER).toEqual([
      'mycelial_sight',
      'gatekeeper',
      'vertical_awareness',
      'kinetic_shockwave',
      'rock_kinship',
    ]);
    VERB_BINDINGS.forEach((binding, i) => {
      expect(binding.codes).toContain(`Digit${i + 1}`);
      expect(binding.display).toBe(`Shift+${i + 1}`);
      expect(binding.shift).toBe(true);
    });
  });

  it('binds the stat screen to Tab and G', () => {
    const binding = bindingById('stat-screen');
    expect(binding?.codes).toEqual(['Tab', 'KeyG']);
    expect(binding?.display).toBe('Tab / G');
    expect(bindingForKey('Tab', false)?.id).toBe('stat-screen');
    expect(bindingForKey('KeyG', false)?.id).toBe('stat-screen');
    expect(bindingForKey('KeyG', true)?.id).toBe('stat-screen');
  });

  it('binds cycle/fire/confirm/pause/pan/zoom/click', () => {
    expect(bindingById('cycle-prev')?.codes).toContain('KeyQ');
    expect(bindingById('cycle-next')?.codes).toContain('KeyE');
    expect(bindingById('fire')?.codes).toContain('KeyF');
    expect(bindingById('confirm')?.codes).toContain('Enter');
    expect(bindingById('pause')?.codes).toContain('Space');
    expect(bindingById('point-click')?.codes).toContain('PointerPrimary');
    expect(bindingById('zoom')?.codes).toContain('Wheel');
    const pan = bindingById('pan')?.codes ?? [];
    for (const code of [
      'KeyW',
      'KeyA',
      'KeyS',
      'KeyD',
      'ArrowUp',
      'ArrowLeft',
      'ArrowDown',
      'ArrowRight',
    ]) {
      expect(pan).toContain(code);
    }
  });

  it('preserves C crouch (hold) and V jump for resonance', () => {
    expect(bindingById('crouch')?.codes).toEqual(['KeyC']);
    expect(bindingById('jump')?.codes).toEqual(['KeyV']);
    expect(bindingForKey('KeyC', false)?.id).toBe('crouch');
    expect(bindingForKey('KeyV', false)?.id).toBe('jump');
  });

  it('has no key conflicts except the documented Shift layer', () => {
    const seen = new Map<string, string>();
    for (const binding of KEYMAP) {
      for (const code of binding.codes) {
        const key = `${binding.shift ? 'shift+' : ''}${code}`;
        expect(seen.has(key), `${key} bound by both ${seen.get(key)} and ${binding.id}`).toBe(
          false,
        );
        seen.set(key, binding.id);
      }
    }
    // The only codes reused across layers are Digit1..5/Numpad1..5
    // (tools plain, verbs shifted) — nothing else overlaps.
    const plain = new Set(KEYMAP.filter((b) => !b.shift).flatMap((b) => b.codes));
    const shifted = KEYMAP.filter((b) => b.shift).flatMap((b) => b.codes);
    for (const code of shifted) {
      expect(code).toMatch(/^(Digit|Numpad)[1-5]$/);
      expect(plain.has(code)).toBe(true);
    }
  });

  it('resolves keys exactly: Shift+digit is a verb, never a tool', () => {
    expect(bindingForKey('Digit1', false)?.tool).toBe('dig');
    expect(bindingForKey('Digit1', true)?.verb).toBe('mycelial_sight');
    expect(bindingForKey('Digit5', true)?.verb).toBe('rock_kinship');
    expect(bindingForKey('Digit9', false)?.tool).toBe('promote');
    // Shift+6..9 fall through to nothing rather than selecting a tool.
    expect(bindingForKey('Digit6', true)).toBeUndefined();
    expect(bindingForKey('Digit9', true)).toBeUndefined();
    // Shift with ordinary keys still resolves plainly.
    expect(bindingForKey('KeyQ', true)?.id).toBe('cycle-prev');
    expect(bindingForKey('KeyC', true)?.id).toBe('crouch');
    expect(bindingForKey('Space', false)?.id).toBe('pause');
    expect(bindingForKey('Enter', false)?.id).toBe('confirm');
    expect(bindingForKey('KeyF', false)?.id).toBe('fire');
  });
});

describe('rune tablet illustration', () => {
  it('covers every KEYMAP binding exactly once', () => {
    const illo = illustrationLines('dig');
    const lines = [...illo.left, ...illo.right].filter((l) => !l.heading);
    expect(lines.map((l) => l.bindingId).sort()).toEqual(KEYMAP.map((b) => b.id).sort());
    for (const binding of KEYMAP) {
      const line = lines.find((l) => l.bindingId === binding.id);
      expect(line?.key).toBe(binding.display);
      expect(line?.text).toContain(binding.label);
      expect(line?.text).toContain(binding.detail);
    }
  });

  it('highlights only the active tool row', () => {
    const illo = illustrationLines('combine');
    const active = [...illo.left, ...illo.right].filter((l) => l.active);
    expect(active).toHaveLength(1);
    expect(active[0].bindingId).toBe('tool:combine');
    const none = illustrationLines(undefined);
    expect([...none.left, ...none.right].some((l) => l.active)).toBe(false);
  });
});

describe('combine discovery gating (pure helpers)', () => {
  const known = ['iron', 'bone', 'mirror', 'water'];

  it('discoveredOnly keeps known ids in discovery order, de-duplicated', () => {
    expect(discoveredOnly(known, ['mirror', 'iron', 'mirror', 'nope'])).toEqual(['mirror', 'iron']);
    expect(discoveredOnly(known, [])).toEqual([]);
    expect(discoveredOnly(known, undefined)).toEqual([]);
  });

  it('Q/E cycling visits discovered elements only', () => {
    const discovered = discoveredOnly(known, ['bone', 'water']);
    let cursor = 0;
    const visited: Array<string | null> = [highlightedDiscovered(discovered, cursor)];
    for (let i = 0; i < 4; i++) {
      cursor = cycleDiscoveredCursor(discovered, cursor, 1);
      visited.push(highlightedDiscovered(discovered, cursor));
    }
    expect(visited).toEqual(['bone', 'water', 'bone', 'water', 'bone']);
    cursor = cycleDiscoveredCursor(discovered, 0, -1);
    expect(highlightedDiscovered(discovered, cursor)).toBe('water');
    // Nothing discovered: nothing highlighted, cursor stays put.
    expect(highlightedDiscovered([], 0)).toBeNull();
    expect(cycleDiscoveredCursor([], 0, 1)).toBe(0);
  });

  it('Enter adds/unpicks up to 3, then reports full (fire)', () => {
    const discovered = ['iron', 'bone', 'mirror', 'water'];
    let pending: string[] = [];
    let step = togglePendingElement(pending, 'iron', discovered);
    expect(step.outcome).toBe('added');
    pending = step.pending;
    step = togglePendingElement(pending, 'iron', discovered);
    expect(step.outcome).toBe('removed');
    expect(step.pending).toEqual([]);
    pending = ['iron', 'bone', 'mirror'];
    step = togglePendingElement(pending, 'water', discovered);
    expect(step.outcome).toBe('full');
    expect(step.pending).toEqual(['iron', 'bone', 'mirror']);
  });

  it('undiscovered elements can never enter the pending combo', () => {
    const discovered = ['iron'];
    const step = togglePendingElement([], 'mirror', discovered);
    expect(step.outcome).toBe('undiscovered');
    expect(step.pending).toEqual([]);
    expect(togglePendingElement([], null, discovered).outcome).toBe('none');
    expect(prunePending(['iron', 'mirror', 'bone'], discovered)).toEqual(['iron']);
  });

  it('cycleIndex wraps both ways and tolerates empty lists', () => {
    expect(cycleIndex(0, -1, 4)).toBe(3);
    expect(cycleIndex(3, 1, 4)).toBe(0);
    expect(cycleIndex(0, 1, 0)).toBe(0);
  });
});

describe('mana emission diegetics', () => {
  it('normalises the engine signature: bare start faint, glowing radiant', () => {
    // Engine tuning snapshot: bare ~5.6, mid ~66, glowing ~180.
    expect(emissionFactor(0)).toBe(0);
    expect(emissionFactor(5.6)).toBeGreaterThan(0.05);
    expect(emissionFactor(5.6)).toBeLessThan(0.25);
    expect(emissionFactor(66)).toBeGreaterThan(0.7);
    expect(emissionFactor(180)).toBeGreaterThan(0.95);
    // Spending mana dims: monotonic in the signature.
    expect(emissionFactor(30)).toBeLessThan(emissionFactor(60));
    // Already-normalised values pass through; missing field falls back.
    expect(emissionFactor(0.5)).toBe(0.5);
    expect(emissionFactor(undefined, 50)).toBeCloseTo(0.5);
    expect(emissionWord(emissionFactor(5.6))).toMatch(/faint|barely/);
    expect(emissionWord(emissionFactor(180))).toBe('radiant');
  });
});

/** All .ts files under src/scene, src/ui, plus src/index.ts. */
function sceneSourceFiles(): string[] {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const files: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir)) {
      const path = join(dir, entry);
      if (statSync(path).isDirectory()) walk(path);
      else if (path.endsWith('.ts')) files.push(path);
    }
  };
  walk(join(root, 'src', 'scene'));
  walk(join(root, 'src', 'ui'));
  files.push(join(root, 'src', 'index.ts'));
  return files;
}

describe('no clickable tool widgets remain', () => {
  it('src/scene, src/ui, src/index.ts are grep-clean for the old widget words', () => {
    const files = sceneSourceFiles();
    expect(files.length).toBeGreaterThan(5);
    // Word-boundary match: 'absorb'/'orbit'/'keyboard' must not false-positive.
    const banned = /\b(stone|stones|orb|orbs)\b/i;
    const offenders: string[] = [];
    for (const file of files) {
      const text = readFileSync(file, 'utf8');
      text.split('\n').forEach((line, i) => {
        if (banned.test(line)) offenders.push(`${file}:${i + 1}: ${line.trim()}`);
      });
    }
    expect(offenders).toEqual([]);
  });

  it('no nextArrivalIn references remain in controls/scene/ui/index', () => {
    const files = sceneSourceFiles();
    for (const file of files) {
      expect(readFileSync(file, 'utf8')).not.toContain('nextArrivalIn');
    }
  });
});

describe('world scale (larger dungeon, smaller people/viewpoint)', () => {
  it('pins cell/wall/people/fov numbers', () => {
    expect(CELL_SIZE).toBe(6); // was 4
    expect(ROOM_SCALE).toBe(1.5);
    expect(WALL_HEIGHT).toBe(4.5); // was 3
    expect(PEOPLE_SCALE).toBeGreaterThanOrEqual(0.6);
    expect(PEOPLE_SCALE).toBeLessThanOrEqual(0.7);
    expect(ADVENTURER_HEIGHT_BEFORE).toBeCloseTo(1.7);
    expect(ADVENTURER_HEIGHT_AFTER).toBeCloseTo(1.105);
    // People vs wall height: 57% before, ~25% after.
    expect(ADVENTURER_HEIGHT_AFTER / WALL_HEIGHT).toBeLessThan(0.3);
    expect(CAMERA_FOV).toBe(55); // was 70
  });

  it('hit volumes are generous for small people in big rooms', () => {
    expect(HIT_VOLUMES.creature.w).toBeGreaterThan(ADVENTURER_HEIGHT_AFTER);
    expect(HIT_VOLUMES.trap.w).toBeGreaterThanOrEqual(1.5);
    expect(HIT_VOLUMES.core.w).toBeGreaterThanOrEqual(2);
    expect(HIT_VOLUMES.gate.h).toBeGreaterThanOrEqual(3);
  });

  it('coreRoomOf follows coreRoomId, falls back to kind, then first', () => {
    const rooms = [
      { id: 'a', kind: 'core_chamber' },
      { id: 'b', kind: 'library' },
      { id: 'c', kind: 'corridor' },
    ];
    expect(coreRoomOf(rooms, 'c')?.id).toBe('c');
    expect(coreRoomOf(rooms, undefined)?.id).toBe('a');
    expect(coreRoomOf(rooms, 'missing')?.id).toBe('a');
    expect(coreRoomOf([{ id: 'x', kind: 'corridor' }], null)?.id).toBe('x');
    expect(coreRoomOf([], 'a')).toBeUndefined();
  });
});

describe('click-manipulate matrix', () => {
  it('every click kind does something meaningful with every tool', () => {
    const tools = [
      'dig',
      'trap',
      'spawn',
      'reshape',
      'combine',
      'speak',
      'voice',
      'pause',
      'promote',
    ] as const;
    for (const kind of CLICK_KINDS) {
      for (const tool of tools) {
        expect(clickActionFor(kind, tool), `${kind}/${tool}`).toBeTruthy();
      }
    }
  });

  it('plain clicks manipulate; tools modify where sensible', () => {
    expect(clickActionFor('monster', 'dig')).toBe('command');
    expect(clickActionFor('monster', 'promote')).toBe('promote');
    expect(clickActionFor('adventurer', 'dig')).toBe('whisper');
    expect(clickActionFor('adventurer', 'speak')).toBe('speak-phrase');
    expect(clickActionFor('trap', 'dig')).toBe('toggle-trap');
    expect(clickActionFor('trap', 'trap')).toBe('remove-trap');
    expect(clickActionFor('gate', 'dig')).toBe('gate-cycle');
    expect(clickActionFor('gate', 'trap')).toBe('place-trap');
    expect(clickActionFor('room', 'trap')).toBe('apply-tool');
    expect(clickActionFor('room', 'speak')).toBe('harvest');
    expect(clickActionFor('discovery', 'dig')).toBe('harvest');
    expect(clickActionFor('discovery', 'combine')).toBe('fire-combine');
    expect(clickActionFor('core', 'dig')).toBe('pulse');
    expect(clickActionFor('entrance', 'dig')).toBe('gatekeeper-cycle');
    expect(clickActionFor('item', 'dig')).toBe('absorb');
    expect(clickActionFor('decoration', 'dig')).toBe('touch');
    expect(clickActionFor('ghost', 'dig')).toBe('dig');
    expect(clickActionFor('tablet', 'dig')).toBe('toggle-stat-screen');
    expect(clickActionFor('station', 'dig')).toBe('practice');
    expect(clickActionFor('statPanel', 'dig')).toBe('close-stat-screen');
  });

  it('tutorial stations match the engine contract ids', () => {
    expect([...TUTORIAL_STATIONS]).toEqual([
      'dig',
      'absorb',
      'trap',
      'speak',
      'stat_screen',
      'manipulate',
    ]);
  });
});

describe('stat screen model', () => {
  it('toggles, pages with wrap, resets page on open', () => {
    const model = new StatScreenModel();
    expect(model.open).toBe(false);
    expect(model.toggle()).toBe(true);
    model.setPageCount(3);
    expect(model.turnPage(1)).toBe(1);
    expect(model.turnPage(1)).toBe(2);
    expect(model.turnPage(1)).toBe(0); // wraps
    expect(model.turnPage(-1)).toBe(2);
    expect(model.toggle()).toBe(false);
    expect(model.toggle()).toBe(true);
    expect(model.page).toBe(0);
    model.close();
    expect(model.open).toBe(false);
  });

  it('paginates sections, repeating headings on split', () => {
    const data = {
      title: 'T',
      sections: [
        { heading: 'A', lines: Array.from({ length: 25 }, (_, i) => `a${i}`) },
        { heading: 'B', lines: ['b0'] },
      ],
    };
    const pages = paginateStatScreen(data, 10);
    expect(pages.length).toBeGreaterThan(2);
    for (const page of pages) {
      const rows = page.reduce((n, sec) => n + 1 + sec.lines.length, 0);
      expect(rows).toBeLessThanOrEqual(10);
    }
    expect(pages.flatMap((p) => p.flatMap((sec) => sec.lines))).toContain('b0');
    expect(paginateStatScreen({ title: 'T', sections: [] })).toHaveLength(1);
  });

  it('fallback builder covers combinations/names/abilities/rules', () => {
    const data = fallbackStatScreen(
      {
        mana: 40,
        dp: 5,
        coreHp: 90,
        coreMaxHp: 100,
        manaSpentTotal: 80,
        dungeonDiscovered: true,
        killCount: 21,
        discoveredElements: ['iron'],
        combinations: [{ name: 'Fool Gold', elements: ['iron', 'gold'] }],
        monsters: [{ name: 'Nib', species: 'goblin', alive: true, deeds: 3 }],
        intruders: [
          {
            name: 'Maud',
            role: 'Guild Inspector',
            alive: true,
            isInspector: true,
            partyId: 'guild',
          },
        ],
        unlockedVerbs: ['gatekeeper'],
        guild: { inspectorPresent: true, rulesKnown: true, enforcementRepelled: 1 },
        story: { chapter: 'Chapter III', beatsFired: ['a', 'b'] },
        tutorial: { active: true, stations: { dig: true } },
      },
      [{ title: 'The Way Stays Open', text: 'Do not seal the road.' }],
    );
    const headings = data.sections.map((sec) => sec.heading);
    expect(headings).toContain('COMBINATIONS');
    expect(headings).toContain('NAMES — YOUR MONSTERS');
    expect(headings).toContain('ABILITIES');
    expect(headings).toContain('THE GUILD');
    const all = data.sections.flatMap((sec) => sec.lines).join('\n');
    expect(all).toContain('Fool Gold');
    expect(all).toContain('GUILD INSPECTOR');
    expect(all).toContain('The Way Stays Open');
    expect(all).toContain('discovered');
  });
});

describe('floors/shapes/overview keys', () => {
  it('binds M overview, R reroll, [ ] floor focus, B boss, N stair', () => {
    expect(bindingById('zoom-out')?.codes).toEqual(['KeyM']);
    expect(bindingForKey('KeyM', false)?.id).toBe('zoom-out');
    expect(bindingById('reroll-shape')?.codes).toEqual(['KeyR']);
    expect(bindingForKey('KeyR', false)?.id).toBe('reroll-shape');
    expect(bindingById('floor-up')?.codes).toEqual(['BracketLeft', 'PageUp']);
    expect(bindingById('floor-down')?.codes).toEqual(['BracketRight', 'PageDown']);
    expect(bindingForKey('BracketRight', false)?.id).toBe('floor-down');
    expect(bindingForKey('PageUp', false)?.id).toBe('floor-up');
    expect(bindingById('designate-boss')?.codes).toEqual(['KeyB']);
    expect(bindingById('build-stair')?.codes).toEqual(['KeyN']);
    // C/V resonance keys untouched by the new bindings.
    expect(bindingForKey('KeyC', false)?.id).toBe('crouch');
    expect(bindingForKey('KeyV', false)?.id).toBe('jump');
  });
});

describe('threat appearance bands', () => {
  it('ragged -> leather -> iron -> steel+plume -> gilded -> radiant', () => {
    const bands = [1, 2, 3, 4, 5, 6].map((t) => threatAppearance(t));
    expect(bands.map((b) => b.label)).toEqual([
      'ragged',
      'leather',
      'iron',
      'steel',
      'gilded',
      'radiant',
    ]);
    expect(bands[0].plume).toBe(false);
    expect(bands[0].aura).toBe(0);
    expect(bands[0].glow).toBe(0);
    expect(bands[3].plume).toBe(true); // steel earns the plume
    expect(bands[4].glow).toBeGreaterThan(0.5); // gilded glow weapon
    expect(bands[5].banner).toBe(true); // radiant banner + aura
    expect(bands[5].aura).toBeGreaterThanOrEqual(1);
    // Weapon, aura, and scale grow monotonically with threat.
    for (let i = 1; i < bands.length; i++) {
      expect(bands[i].weaponScale).toBeGreaterThan(bands[i - 1].weaponScale);
      expect(bands[i].scale).toBeGreaterThan(bands[i - 1].scale);
      expect(bands[i].aura).toBeGreaterThanOrEqual(bands[i - 1].aura);
    }
    // Armour colour actually changes every band (readable in overview).
    expect(new Set(bands.map((b) => b.armor)).size).toBe(6);
  });

  it('clamps, defaults missing threat to ragged, grows past 6 capped', () => {
    expect(threatAppearance(undefined).band).toBe(1);
    expect(threatAppearance(0).band).toBe(1);
    expect(threatAppearance(9).band).toBe(6);
    expect(threatAppearance(9).aura).toBeGreaterThan(threatAppearance(6).aura);
    expect(threatAppearance(30).aura).toBeLessThanOrEqual(1.4);
    expect(threatAppearance(30).scale).toBeLessThanOrEqual(1.24);
  });

  it('leaders stand out: plume early, banner at gilded, larger', () => {
    expect(threatAppearance(2, { leader: true }).plume).toBe(true);
    expect(threatAppearance(2).plume).toBe(false);
    expect(threatAppearance(5, { leader: true }).banner).toBe(true);
    expect(threatAppearance(3, { leader: true }).scale).toBeGreaterThan(threatAppearance(3).scale);
  });

  it('boss theme colours are stable per keyword', () => {
    expect(bossThemeColor('ember forge')).toBe('#ff7a1a');
    expect(bossThemeColor('frost tomb')).toBe('#7fe7ff');
    expect(bossThemeColor(undefined)).toBe('#ffb84d');
    expect(bossThemeColor('fungal rot')).toBe(bossThemeColor('spore swamp'));
  });
});

describe('overview markers + framing', () => {
  it('assigns attacker/defender/boss/core/entrance/drop markers', () => {
    expect(markerKindForCreature({ side: 'intruder' })).toBe('attacker');
    expect(markerKindForCreature({ side: 'monster', faction: 'rival' })).toBe('attacker');
    expect(markerKindForCreature({ side: 'monster', faction: 'dungeon' })).toBe('defender');
    expect(
      markerKindForCreature({
        side: 'monster',
        faction: 'dungeon',
        isFloorBoss: true,
      }),
    ).toBe('boss');
    // Attackers red/orange, defenders teal, core gold, entrance cyan.
    expect(markerStyleFor('attacker').color).toMatch(/^#ff/);
    expect(attackerColor(7)).toBe('#ff7a1a');
    expect(markerStyleFor('defender').color).toBe('#2fd8c8');
    expect(markerStyleFor('core').color).toBe('#ffd94d');
    expect(markerStyleFor('entrance').color).toBe('#7fe7ff');
    expect(threatPips(3)).toContain('◆◆◆');
    expect(threatPips(undefined)).toBe('');
  });

  it('frames every floor: eye rises/pulls back as dungeon grows', () => {
    const small = frameDungeon([{ x: 0, z: 0, floor: 0 }]);
    const wide = frameDungeon([
      { x: -4, z: -4, floor: 0 },
      { x: 4, z: 4, floor: 0 },
    ]);
    const deep = frameDungeon([
      { x: 0, z: -2, floor: 0 },
      { x: 0, z: 2, floor: 2 },
    ]);
    expect(wide.radius).toBeGreaterThan(small.radius);
    expect(wide.eye.y).toBeGreaterThan(small.eye.y);
    expect(wide.eye.z).toBeGreaterThan(small.eye.z);
    expect(deep.floors).toEqual([0, 2]);
    // Centre sits between stacked floors; eye above and south of it.
    expect(deep.center.y).toBeLessThan(0);
    expect(deep.eye.y).toBeGreaterThan(deep.center.y);
    expect(deep.eye.z).toBeGreaterThan(deep.center.z);
    // Empty dungeon still frames the origin.
    expect(frameDungeon([]).floors).toEqual([0]);
  });
});

describe('floor/shape contract helpers', () => {
  const room = (over: Record<string, unknown>) =>
    ({
      id: 'r',
      kind: 'chamber',
      name: 'R',
      x: 0,
      z: 0,
      floor: 0,
      cells: [{ x: 0, z: 0 }],
      ...over,
    }) as never;

  it('floor Y offsets stack downward from the base floor', () => {
    expect(FLOOR_DROP).toBe(7);
    expect(floorYOffset(0, 0)).toBe(0);
    expect(floorYOffset(1, 0)).toBe(-7);
    expect(floorYOffset(2, 0)).toBe(-14);
    expect(baseFloorOf([room({ floor: 1 }), room({ floor: 0 })])).toBe(0);
    expect(baseFloorOf([])).toBe(0);
  });

  it('roomCells returns footprint, de-duplicated, anchor fallback', () => {
    expect(
      roomCells(
        room({
          cells: [
            { x: 0, z: 0 },
            { x: 1, z: 0 },
            { x: 1, z: 0 },
            { x: 1, z: 1 },
          ],
        }),
      ),
    ).toEqual([
      { x: 0, z: 0 },
      { x: 1, z: 0 },
      { x: 1, z: 1 },
    ]);
    expect(roomCells(room({ x: 3, z: -2, cells: [] }))).toEqual([{ x: 3, z: -2 }]);
  });

  it('lock label is derived wording except entrance/tutorial', () => {
    expect(lockLabelFor(room({ kind: 'chamber' }))).toContain('adventurers near');
    expect(lockLabelFor(room({ kind: 'entrance' }))).toContain('sealed');
    expect(lockLabelFor(room({ kind: 'tutorial' }))).toContain('sealed');
  });

  it('ghost footprint normalisation + engineFootprint precedence', () => {
    expect(
      normalizeFootprint(
        [
          { x: 1, z: 2 },
          { x: 1, z: 2 },
        ],
        { x: 0, z: 0 },
      ),
    ).toEqual([{ x: 1, z: 2 }]);
    expect(normalizeFootprint({ cells: [{ x: 2, z: 0 }] }, { x: 0, z: 0 })).toEqual([
      { x: 2, z: 0 },
    ]);
    expect(normalizeFootprint(undefined, { x: 4, z: 5 })).toEqual([{ x: 4, z: 5 }]);
    const engine = {
      footprintFor: () => ({
        cells: [
          { x: 0, z: 1 },
          { x: 1, z: 1 },
        ],
        shapeId: 'domino',
        manaCost: 22,
        dpCost: 3,
      }),
    } as never;
    const fp = engineFootprint(engine, 'chamber', 0, 1, { floor: 1, reroll: 2 });
    expect(fp.cells).toHaveLength(2);
    expect(fp.shapeId).toBe('domino');
    expect(fp.manaCost).toBe(22);
    // Falls back to canBuildAt footprint, then the anchor cell.
    const bare = {} as never;
    expect(
      engineFootprint(
        bare,
        'chamber',
        0,
        1,
        {},
        {
          ok: true,
          message: '',
          footprint: [
            { x: 0, z: 1 },
            { x: 0, z: 2 },
          ],
        },
      ).cells,
    ).toHaveLength(2);
    expect(engineFootprint(bare, 'chamber', 0, 1, {}).cells).toEqual([{ x: 0, z: 1 }]);
  });

  it('candidates filter to the focus floor', () => {
    const hint = { kind: 'quiet', strength: 0, label: 'quiet' };
    const engine = {
      candidateCells: () => [
        { x: 1, z: 0, floor: 0, hint },
        { x: 1, z: 0, floor: 1, hint },
        { x: 2, z: 0, hint }, // unfloored: base floor only
      ],
    } as never;
    expect(engineCandidates(engine, 0, 0).map((c) => c.x)).toEqual([1, 2]);
    expect(engineCandidates(engine, 1, 0).map((c) => c.x)).toEqual([1]);
  });

  it('drops hide collected; deepest floor follows unlocks', () => {
    const state = {
      rooms: [room({ floor: 0 }), room({ floor: 1 })],
      floorsUnlocked: 1,
      droppedItems: [
        {
          id: 'a',
          name: 'Letter',
          roomId: 'r',
          floor: 1,
          pos: { x: 0, z: 0 },
          plotTitle: 'Orders',
          plotText: '...',
          partyName: 'P',
          partyThreat: 5,
          partyStrength: 40,
          collected: false,
        },
        {
          id: 'b',
          name: 'Note',
          roomId: 'r',
          floor: 0,
          pos: { x: 0, z: 0 },
          plotTitle: '',
          plotText: '',
          partyName: '',
          partyThreat: 1,
          partyStrength: 5,
          collected: true,
        },
      ],
    } as never;
    expect(droppedItemsOf(state).map((d) => d.id)).toEqual(['a']);
    expect(deepestKnownFloor(state)).toBe(1);
  });

  it('drop clicks read the plot drop with any tool', () => {
    expect(clickActionFor('drop', 'dig')).toBe('read-drop');
    expect(clickActionFor('drop', 'speak')).toBe('read-drop');
    expect(CLICK_KINDS).toContain('drop');
  });
});

describe('expansion: modes, menus, barrier, locomotion, share routing', () => {
  it('mode menu / voice / possession keys are bound and conflict-free', () => {
    expect(bindingForKey('KeyU', false)?.id).toBe('mode-menu');
    expect(bindingForKey('KeyT', false)?.id).toBe('voice-ptt');
    expect(bindingForKey('KeyI', false)?.id).toBe('possess-accept');
    expect(bindingForKey('KeyX', false)?.id).toBe('possess-decline');
    // V stays jump; T is push-to-talk.
    expect(bindingForKey('KeyV', false)?.id).toBe('jump');
    const codes = KEYMAP.flatMap((b) => b.codes.map((c) => `${c}:${b.shift ? 's' : ''}`));
    expect(new Set(codes).size).toBe(codes.length);
    for (const id of ['mode-menu', 'voice-ptt', 'possess-accept', 'possess-decline']) {
      expect(bindingById(id)).toBeDefined();
    }
  });

  it('menus are ~0.7x and the stat panel pulls up closer', () => {
    expect(MENU_SCALE).toBeCloseTo(0.7);
    expect(STAT_PANEL_SIZE.w).toBeCloseTo(1.55 * 0.7);
    expect(STAT_PANEL_SIZE.h).toBeCloseTo(1.94 * 0.7);
    expect(WHEEL_RADIUS).toBeCloseTo(0.52 * 0.7);
    expect(TABLET_SCALE).toBeCloseTo(1.3 * 0.7);
    expect(STAT_PANEL_DISTANCE).toBeLessThan(1.75);
  });

  it('play modes cover dungeon/adventurer/raid/host/join; body modes flagged', () => {
    expect(PLAY_MODES.map((m) => m.id)).toEqual(['dungeon', 'adventurer', 'raid', 'host', 'join']);
    expect(isBodyMode('adventurer')).toBe(true);
    expect(isBodyMode('raid')).toBe(true);
    expect(isBodyMode('join')).toBe(true);
    expect(isBodyMode('dungeon')).toBe(false);
    expect(isBodyMode('host')).toBe(false);
  });

  it('barrier bounds include dungeon cells, deeper floors, and the village', () => {
    const bounds = computeWorldBounds([
      { x: 0, z: -2, floor: 0 },
      { x: 2, z: 3, floor: 1 },
    ]);
    expect(bounds.minZ).toBeLessThan(VILLAGE_BOUNDS.minZ);
    expect(bounds.maxX).toBeGreaterThan(VILLAGE_BOUNDS.maxX - 1);
    expect(bounds.minY).toBeLessThanOrEqual(-8);
    expect(bounds.maxY).toBeGreaterThan(9);
    const clamped = clampToBounds({ x: 999, y: 999, z: -999 }, bounds);
    expect(insideBounds(clamped, bounds)).toBe(true);
    expect(clamped.x).toBeLessThan(bounds.maxX);
    expect(clamped.z).toBeGreaterThan(bounds.minZ);
    const inside = clampToBounds({ x: 0, y: 2, z: -35 }, bounds);
    expect(inside).toEqual({ x: 0, y: 2, z: -35 });
  });

  it('village layout: path runs square to arch, plots cover every building', () => {
    expect(VILLAGE_PATH[0].z).toBe(-35);
    expect(VILLAGE_PATH[VILLAGE_PATH.length - 1].z).toBeGreaterThan(-20);
    expect(VILLAGE_PLOTS.map((p) => p.buildingId).sort()).toEqual(
      [
        'campfire',
        'guild_hall',
        'inn',
        'market',
        'notice_board',
        'shrine',
        'tents',
        'watchtower',
      ].sort(),
    );
    expect(VILLAGE_OVERVIEW_CELLS.length).toBeGreaterThan(0);
    expect(GRAVEYARD_RENDER_CAP).toBeLessThanOrEqual(16);
    expect(VILLAGER_RENDER_CAP).toBeLessThanOrEqual(16);
    expect(WEATHER_PARTICLE_CAP).toBeLessThanOrEqual(260);
    expect(TERRAIN_RENDER_CAP).toBeLessThanOrEqual(128);
  });

  it('sky/weather by phase and season', () => {
    expect(skyPalette('night', 'summer').sky).not.toBe(skyPalette('day', 'summer').sky);
    expect(skyPalette('day', 'winter').ground).not.toBe(skyPalette('day', 'spring').ground);
    expect(weatherFor('winter', 'day')).toBe('snow');
    expect(weatherFor('summer', 'night')).toBe('fireflies');
    expect(weatherFor('spring', 'day')).toBe('petals');
    expect(weatherFor('autumn', 'day')).toBe('leaves');
    expect(weatherFor('summer', 'day')).toBe('none');
  });

  it('locomotion plan: teleport+snap+vignette default, smooth/seated opt-in', () => {
    const plan = locomotionPlan(DEFAULT_SETTINGS);
    expect(plan.mode).toBe('teleport');
    expect(plan.teleport).toBe(true);
    expect(plan.smooth).toBe(false);
    expect(plan.snapTurnDegrees).toBe(30);
    expect(plan.vignette).toBe(true);
    const smooth = locomotionPlan({ ...DEFAULT_SETTINGS, locomotionMode: 'smooth' });
    expect(smooth.mode).toBe('smooth');
    expect(smooth.smooth).toBe(true);
    const seated = locomotionPlan({ ...DEFAULT_SETTINGS, seated: true });
    expect(seated.heightOffsetM).toBeCloseTo(DEFAULT_SETTINGS.heightOffsetM - SEATED_DROP_M);
    // Blink threshold: one frame of sliding is not a blink; a teleport is.
    expect(isBlinkDelta(0.06, 0)).toBe(false);
    expect(isBlinkDelta(2.5, 0)).toBe(true);
  });

  it('share-hash routing: raid, result, invalid, none', () => {
    const dungeon = challengeDungeon(1234, 3);
    const raid = routeHash(new URL(shareLink('https://example.test/game/', dungeon)).hash);
    expect(raid.kind).toBe('raid');
    if (raid.kind === 'raid') expect(raid.dungeon.name).toBe(dungeon.name);
    const result = routeHash(
      new URL(
        raidResultLink('https://example.test/game/', {
          dungeonName: 'Test Deep',
          outcome: 'core_destroyed',
          kills: 4,
          timeSec: 95,
          adventurerName: 'Ada',
        }),
      ).hash,
    );
    expect(result.kind).toBe('result');
    if (result.kind === 'result') {
      expect(result.result.outcome).toBe('core_destroyed');
      expect(result.result.adventurerName).toBe('Ada');
    }
    expect(routeHash('#raid=d1.not-a-real-payload').kind).toBe('invalid-raid');
    expect(routeHash('').kind).toBe('none');
    expect(routeHash('#result=r1.garbage').kind).toBe('none');
  });

  it('experimental jitter is seeded, bounded, and varied; wisp grows', () => {
    const a = voxelJitter(42);
    expect(voxelJitter(42)).toEqual(a);
    expect(a.scale).toBeGreaterThan(0.6);
    expect(a.scale).toBeLessThan(1.5);
    expect(Math.abs(a.tilt)).toBeLessThan(0.4);
    expect(voxelJitter(43)).not.toEqual(a);
    expect(wispScale(3)).toBeGreaterThan(wispScale(0));
    expect(floorPalette(0)).not.toEqual(floorPalette(2));
    for (const kind of [
      'fire',
      'water',
      'ice',
      'lava',
      'oil',
      'spores',
      'steam',
      'rubble',
    ] as const) {
      expect(TERRAIN_SPECS[kind].cubes).toBeGreaterThan(0);
    }
  });
});
