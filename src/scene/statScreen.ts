/**
 * Pull-up stat screen: pure model + defensive fallback builder.
 *
 * The panel itself (canvas texture, follow-the-player transform, keys)
 * lives in inWorldControls.ts. Content comes from the engine contract
 * src/game/statScreen.ts buildStatScreen(state); this module defines
 * the shape, pagination, open/close/page state, and a fallback builder
 * assembled from state fields so the screen still works if the engine
 * builder is absent or throws. READ-ONLY by design: the only
 * interactions are open/close and Q/E paging — actions stay in the
 * dungeon, by clicking things.
 */

import { DISCOVERY_MANA_GATE, INSPECTOR_KILL_THRESHOLD } from '../game/story.js';

export interface StatSection {
  heading: string;
  lines: string[];
}
export interface StatScreenData {
  title: string;
  sections: StatSection[];
}

/** Open/close/page state machine (testable without Three/DOM). */
export class StatScreenModel {
  open = false;
  page = 0;
  pageCount = 1;

  /** Returns true when this toggle OPENED the screen. */
  toggle(): boolean {
    this.open = !this.open;
    if (this.open) this.page = 0;
    return this.open;
  }
  close(): void {
    this.open = false;
  }
  /** Q/E paging while open; wraps. Returns the new page. */
  turnPage(dir: 1 | -1): number {
    if (this.pageCount <= 1) {
      this.page = 0;
      return this.page;
    }
    this.page = (((this.page + dir) % this.pageCount) + this.pageCount) % this.pageCount;
    return this.page;
  }
  setPageCount(count: number): void {
    this.pageCount = Math.max(1, count);
    this.page = Math.min(this.page, this.pageCount - 1);
  }
}

/**
 * Split sections into pages of at most `linesPerPage` rendered rows
 * (a heading counts as a row and is repeated when its section splits).
 */
export function paginateStatScreen(data: StatScreenData, linesPerPage = 30): StatSection[][] {
  const pages: StatSection[][] = [];
  let page: StatSection[] = [];
  let rows = 0;
  const flush = (): void => {
    if (page.length > 0) pages.push(page);
    page = [];
    rows = 0;
  };
  for (const section of data.sections) {
    let index = 0;
    do {
      if (rows + 1 >= linesPerPage) flush();
      const room = Math.max(1, linesPerPage - rows - 1);
      const slice = section.lines.slice(index, index + room);
      page.push({
        heading: index === 0 ? section.heading : `${section.heading} (cont.)`,
        lines: slice,
      });
      rows += 1 + slice.length;
      index += slice.length;
      if (index < section.lines.length) flush();
    } while (index < section.lines.length);
  }
  flush();
  return pages.length > 0 ? pages : [[{ heading: data.title, lines: ['(nothing yet)'] }]];
}

/* ------------------------------------------------------------------ */
/* Defensive fallback builder (structural state, all fields optional)  */
/* ------------------------------------------------------------------ */

interface NamedLike {
  name?: string;
  species?: string;
  role?: string;
}
interface GuildLike {
  inspectorVisited?: boolean;
  inspectorPresent?: boolean;
  rulesKnown?: boolean;
  warnings?: unknown[];
  breaches?: unknown[];
  enforcementActive?: boolean;
  enforcementRepelled?: boolean | number;
  standing?: unknown;
}
export interface StatStateLike {
  mana?: number;
  dp?: number;
  coreHp?: number;
  coreMaxHp?: number;
  coreLevel?: number;
  threat?: number;
  infamy?: number;
  manaSpentTotal?: number;
  dungeonDiscovered?: boolean;
  killCount?: number;
  discoveredElements?: string[];
  combinations?: Array<NamedLike & { elements?: string[] }>;
  monsters?: Array<NamedLike & { alive?: boolean; deeds?: number; boss?: boolean }>;
  intruders?: Array<NamedLike & { alive?: boolean; isInspector?: boolean; partyId?: string }>;
  rooms?: Array<{
    kind?: string;
    name?: string;
    locked?: boolean;
    traps?: number;
    discovery?: string | null;
  }>;
  inventory?: Array<NamedLike & { count?: number }>;
  blueprints?: string[];
  unlockedVerbs?: string[];
  guild?: GuildLike;
  story?: { chapter?: unknown; beatsFired?: unknown[] };
  tutorial?: { active?: boolean; completed?: boolean; stations?: Record<string, boolean> };
  stats?: { kills?: number; absorbed?: number; spared?: number };
  ending?: string | null;
}

const list = (items: string[], empty: string): string[] => (items.length > 0 ? items : [empty]);

/**
 * Fallback content when the engine builder is unavailable. Mirrors the
 * contract sections: combinations, names, abilities, discovered,
 * story/rules. `guildRules` is passed in defensively (GUILD_RULES from
 * the engine module when present).
 */
export function fallbackStatScreen(state: StatStateLike, guildRules?: unknown): StatScreenData {
  const guild = state.guild ?? {};
  const kills = state.killCount ?? state.stats?.kills ?? 0;
  const rulesLines: string[] = [];
  if (Array.isArray(guildRules)) {
    for (const rule of guildRules) {
      if (typeof rule === 'string') rulesLines.push(rule);
      else if (rule && typeof rule === 'object') {
        const r = rule as { title?: string; name?: string; text?: string; description?: string };
        const head = r.title ?? r.name;
        const body = r.text ?? r.description;
        rulesLines.push(head && body ? `${head}: ${body}` : (head ?? body ?? ''));
      }
    }
  }
  const cleanRules = rulesLines.filter((l) => l.length > 0);

  return {
    title: 'THE CORE REMEMBERS',
    sections: [
      {
        heading: 'DUNGEON',
        lines: [
          `Mana ${Math.floor(state.mana ?? 0)} · DP ${Math.floor(state.dp ?? 0)} · Core ${Math.ceil(state.coreHp ?? 0)}/${state.coreMaxHp ?? '?'} (level ${state.coreLevel ?? 1})`,
          `Threat ${Math.round(state.threat ?? 0)} · Infamy ${Math.round(state.infamy ?? 0)} · Kills ${kills} · Absorbed ${state.stats?.absorbed ?? 0} · Spared ${state.stats?.spared ?? 0}`,
          state.dungeonDiscovered
            ? 'The dungeon has been discovered. They know where you are.'
            : `Undiscovered. Spend ${DISCOVERY_MANA_GATE} mana in total and the surface will notice (${Math.floor(state.manaSpentTotal ?? 0)}/${DISCOVERY_MANA_GATE}).`,
          ...(state.ending ? [`Ending: ${state.ending}`] : []),
        ],
      },
      {
        heading: 'COMBINATIONS',
        lines: list(
          (state.combinations ?? []).map(
            (c) =>
              `${c.name ?? 'Unnamed creation'}${c.elements?.length ? ` — ${c.elements.join(' + ')}` : ''}`,
          ),
          'No combinations yet. Discover elements, then Combine (5).',
        ),
      },
      {
        heading: 'DISCOVERED ELEMENTS',
        lines: list([...(state.discoveredElements ?? [])], 'None yet — absorb, delve, and listen.'),
      },
      {
        heading: 'NAMES — YOUR MONSTERS',
        lines: list(
          (state.monsters ?? [])
            .filter((m) => m.alive !== false)
            .map(
              (m) =>
                `${m.name ?? m.species ?? 'monster'} (${m.species ?? '?'})${m.boss ? ' ★ boss' : ''} · ${m.deeds ?? 0} deeds`,
            ),
          'No monsters yet. Spawn (3), click a room.',
        ),
      },
      {
        heading: 'NAMES — INTRUDERS',
        lines: list(
          (state.intruders ?? [])
            .filter((i) => i.alive !== false)
            .map(
              (i) =>
                `${i.name ?? 'intruder'} (${i.role ?? '?'})${i.isInspector ? ' ⚖ GUILD INSPECTOR' : ''}${i.partyId ? ` · party ${i.partyId}` : ''}`,
            ),
          'No intruders inside.',
        ),
      },
      {
        heading: 'ABILITIES',
        lines: list(
          (state.unlockedVerbs ?? []).map((v) => `Resonant verb awake: ${v}`),
          'No resonant verbs awake yet. The dungeon is watching how you watch.',
        ),
      },
      {
        heading: 'ROOMS & LOOT',
        lines: [
          ...(state.rooms ?? []).map(
            (r) =>
              `${r.name ?? r.kind ?? 'room'}${r.locked ? ' 🔒 adventurers near' : ''}${r.traps ? ` · ${r.traps} trap(s)` : ''}${r.discovery ? ` · ${r.discovery}` : ''}`,
          ),
          `Inventory: ${(state.inventory ?? []).map((i) => `${i.name ?? 'item'}${(i.count ?? 1) > 1 ? ` x${i.count}` : ''}`).join(', ') || 'empty'}`,
          `Blueprints: ${(state.blueprints ?? []).join(', ') || 'none'}`,
        ],
      },
      {
        heading: 'STORY',
        lines: [
          `Chapter ${state.story?.chapter ?? 1} · beats fired ${(state.story?.beatsFired ?? []).length}`,
          state.tutorial?.completed
            ? 'Tutorial complete.'
            : state.tutorial?.active
              ? `Tutorial: ${Object.entries(state.tutorial.stations ?? {}).filter(([, v]) => v).length}/6 stations done.`
              : 'Tutorial not started.',
        ],
      },
      {
        heading: 'THE GUILD',
        lines: [
          guild.inspectorPresent
            ? '⚖ The Guild Inspector is inside your dungeon.'
            : guild.inspectorVisited
              ? 'The Guild Inspector has visited and laid out the rules.'
              : `The Guild has not inspected you. Yet. (After ${INSPECTOR_KILL_THRESHOLD} kills, expect a visit.)`,
          ...(guild.standing !== undefined ? [`Guild standing: ${String(guild.standing)}`] : []),
          ...((guild.warnings ?? []).length ? [`Warnings: ${(guild.warnings ?? []).length}`] : []),
          ...((guild.breaches ?? []).length ? [`Breaches: ${(guild.breaches ?? []).length}`] : []),
          ...(guild.enforcementActive
            ? ['⚔ Guild enforcement is active — an elite party is coming to destroy you.']
            : []),
          ...(guild.enforcementRepelled
            ? [
                `Enforcement repelled${typeof guild.enforcementRepelled === 'number' ? ` x${guild.enforcementRepelled}` : ''}. The Guild remembers.`,
              ]
            : []),
          ...(guild.rulesKnown || cleanRules.length > 0
            ? cleanRules.length > 0
              ? cleanRules
              : [
                  'The rules were laid out by the Inspector. (Full text pending from the Guild ledger.)',
                ]
            : ['Rules unknown — the Inspector will explain them when he comes.']),
        ],
      },
    ],
  };
}
