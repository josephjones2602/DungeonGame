# The Diorama Dungeon

You are the ancient Core spirit. Your dungeon is a living cutaway
diorama on a stone table; the village watches from around the edges
and pretends not to.

**Play:** https://josephjones2602.github.io/DungeonGame/

## How to play (30 seconds)

1. **Build.** Click a card at the table edge, then a glowing cell.
   Rooms must touch your dungeon. The green dots preview the exact
   path the next party will walk — make it hurt, or bait them with
   a vault. Two rooms connect entrance to Core at the start.
2. **Ring the bell** (gold dome, right). The party walks the
   previewed path. Rooms bite, spring, poison, stall, and toll.
   Your three powers sit on the table edge: Slam Door, Whisper,
   Surge — each on cooldown.
3. **Choose.** A storylet card appears. Feed, spare, or bargain;
   the village and the guild remember. Then build again.

Boss every 5th raid. Survive one and a new depth layer lights up
under the table. If the Core cracks open, the dungeon ends.

## Controls

- **VR (Quest)**: point + trigger for everything. Hold grip and
  push the thumbstick to rotate/scale the table. Seated-friendly;
  you never move, the diorama does.
- **Desktop/mobile**: click/tap cards and cells (or the buttons
  below the table). Shift-drag rotates, wheel zooms.
- **Seed links**: append `#seed=1234` to replay the same decks and
  parties; "Copy seed link" does it for you.
- **Test report**: the button copies a session log to paste to
  Boblin after a headset run.

## Development

```sh
npm run typecheck   # src + tests + scripts
npm run check       # biome lint/format
npm run validate    # 100 storylets / 10 characters
npm test            # phase loop, path, raid, choice, save
npm run simulate    # bot balance sim (see BALANCE.md)
npm run build       # production build (GitHub Pages)
```

Design rationale: [DESIGN.md](DESIGN.md). Balance: [BALANCE.md](BALANCE.md).
