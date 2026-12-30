/**
 * Keyboard-first controls contract (builder B): KEYMAP is the single
 * source of truth for bindings, the rune tablet illustration, and these
 * tests. No clickable tool widgets remain in the dungeon — the grep test
 * below keeps the old widget vocabulary out of scene/ui/index entirely.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  KEYMAP,
  TOOL_BINDINGS,
  TOOL_ORDER,
  VERB_BINDINGS,
  VERB_ORDER,
  bindingById,
  bindingForKey,
  cycleDiscoveredCursor,
  cycleIndex,
  discoveredOnly,
  emissionFactor,
  emissionWord,
  highlightedDiscovered,
  illustrationLines,
  prunePending,
  togglePendingElement,
} from '../src/scene/keymap';
import {
  ADVENTURER_HEIGHT_AFTER,
  ADVENTURER_HEIGHT_BEFORE,
  CAMERA_FOV,
  CELL_SIZE,
  HIT_VOLUMES,
  PEOPLE_SCALE,
  ROOM_SCALE,
  WALL_HEIGHT,
  coreRoomOf,
} from '../src/scene/scale';
import {
  CLICK_KINDS,
  TUTORIAL_STATIONS,
  clickActionFor,
} from '../src/scene/manipulation';
import {
  StatScreenModel,
  fallbackStatScreen,
  paginateStatScreen,
} from '../src/scene/statScreen';

describe('KEYMAP completeness', () => {
  it('binds every tool to 1-9 in order', () => {
    expect(TOOL_ORDER).toEqual([
      'dig', 'trap', 'spawn', 'reshape', 'combine',
      'speak', 'voice', 'pause', 'promote',
    ]);
    TOOL_BINDINGS.forEach((binding, i) => {
      expect(binding.codes).toContain(`Digit${i + 1}`);
      expect(binding.display).toBe(String(i + 1));
      expect(binding.shift).toBeFalsy();
    });
  });

  it('binds every resonant verb to Shift+1..5 in order', () => {
    expect(VERB_ORDER).toEqual([
      'mycelial_sight', 'gatekeeper', 'vertical_awareness',
      'kinetic_shockwave', 'rock_kinship',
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
    for (const code of ['KeyW', 'KeyA', 'KeyS', 'KeyD',
      'ArrowUp', 'ArrowLeft', 'ArrowDown', 'ArrowRight']) {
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
        expect(seen.has(key), `${key} bound by both ${seen.get(key)} and ${binding.id}`)
          .toBe(false);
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
    expect(lines.map((l) => l.bindingId).sort()).toEqual(
      KEYMAP.map((b) => b.id).sort(),
    );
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
    expect(discoveredOnly(known, ['mirror', 'iron', 'mirror', 'nope']))
      .toEqual(['mirror', 'iron']);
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

describe('no clickable tool widgets remain', () => {
  it('src/scene, src/ui, src/index.ts are grep-clean for the old widget words', () => {
    const root = join(__dirname, '..');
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
    const root = join(__dirname, '..');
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
      'dig', 'trap', 'spawn', 'reshape', 'combine',
      'speak', 'voice', 'pause', 'promote',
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
      'dig', 'absorb', 'trap', 'speak', 'stat_screen', 'manipulate',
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
        mana: 40, dp: 5, coreHp: 90, coreMaxHp: 100, manaSpentTotal: 80,
        dungeonDiscovered: true, killCount: 21,
        discoveredElements: ['iron'],
        combinations: [{ name: 'Fool Gold', elements: ['iron', 'gold'] }],
        monsters: [{ name: 'Nib', species: 'goblin', alive: true, deeds: 3 }],
        intruders: [{ name: 'Maud', role: 'Guild Inspector', alive: true, isInspector: true, partyId: 'guild' }],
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
