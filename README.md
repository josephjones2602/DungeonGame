# The Diorama Dungeon

You are the ancient Core spirit. Your dungeon is a living cutaway
diorama on a stone table; the village watches from around the edges
and pretends not to.

**Play:** https://josephjones2602.github.io/DungeonGame/

## How to play (30 seconds)

**Visitors cleanse your mana.** Raw mana fills the dungeon and
cannot be spent; people inside convert it to spendable mana every
turn — more and stronger visitors cleanse faster, death releases a
burst — but exposure poisons them, so they must leave, toll out, or
reach the Core before it kills them.

1. **Build / scout.** See the next party's size and strength, set a
   lure, host tourists (reputation +10), craft/reroll cards,
   rearrange rooms free, collect vents and seal leaks. Click a card,
   then a glowing cell; green dots preview the party's path.
2. **Ring the bell.** They walk, cleansing and poisoning each step.
   Build **mid-raid** with freshly cleansed mana. Powers: Vent
   (clear poison, keep them cleansing), Stir (double cleansing,
   faster poison), Slam Door, Whisper.
3. **Choose.** Feed, spare, or bargain; village requests pay out
   and the next party is scouted.

Boss every 5th raid. Stronger parties are richer and deadlier.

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
