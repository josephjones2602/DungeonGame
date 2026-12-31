/**
 * Pull-up stat screen: pure model + pagination.
 *
 * The panel itself (canvas texture, follow-the-player transform, keys)
 * lives in inWorldControls.ts. Content comes from
 * src/game/statScreen.ts buildStatScreen(state); this module defines
 * the shape, pagination, open/close/page state, and a minimal error
 * panel so the screen never crashes the headset if the builder throws.
 * READ-ONLY by design: the only interactions are open/close and Q/E
 * paging — actions stay in the dungeon, by clicking things.
 */
import type { GameState } from '../game/types.js';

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

/**
 * Minimal panel shown only if buildStatScreen throws, so a ledger bug
 * degrades to a readable apology instead of a crash in the headset.
 * (This used to be a full duplicate builder; it went stale against
 * the real sections, so it now says so honestly.)
 */
export function fallbackStatScreen(state: GameState): StatScreenData {
  return {
    title: 'THE CORE REMEMBERS',
    sections: [
      {
        heading: 'LEDGER UNAVAILABLE',
        lines: [
          `Mana ${Math.floor(state.mana)} (dig/build) · Dread ${Math.floor(state.dp)} (traps/monsters) · Core ${Math.ceil(state.coreHp)}/${state.coreMaxHp}`,
          'The full ledger could not be read just now.',
          'Close and reopen the stat screen (Tab/G) to try again.',
        ],
      },
    ],
  };
}
