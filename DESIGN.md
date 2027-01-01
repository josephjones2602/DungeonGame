# The Diorama Dungeon — design

Joseph dropped all previous DungeonGame preferences on 2027-01-01
("some things aren't working well together") and directed a free
redesign. This is that redesign. Nothing from the old design was a
constraint; what survived did so because it earns its place here.

## The idea

You are the ancient Core spirit looking down at your dungeon as a
living cutaway diorama on a stone table. You never walk inside it.
There is no locomotion, no HUD, no menu in your face. The friction
that kept recurring — editing legibility, comfort, movement, UI
placement — becomes a tabletop problem with tabletop solutions:
cards in your hand, a bell to ring, a village around the table.

## One loop

1. **BUILD** — play cards from your hand onto the 5×4 grid. Rooms
   must touch the dungeon you have. The party's route (least
   expected pain, then shortest) is previewed as glowing dots, so
   placement is a readable puzzle: make the cheap path hurt, or make
   the vault bait them off it. Delve (5 mana) draws a card.
2. **RING THE BELL** — a party of 3–5 walks the previewed path, one
   room per turn. Rooms act: dens bite, traps spring once, fungal
   lungs poison, gates stall, vaults toll, shrines quiet, libraries
   draw. You intervene with three powers on cooldown: **Slam Door**
   (stall), **Whisper** (morale), **Surge** (next room doubles).
   Parties flee when morale or health breaks; bosses (every 5th
   raid) mostly don't.
3. **CHOICE** — a storylet card drawn from the original 100, spoken
   by one of the original 10 characters, framed by the outcome.
   Answer **Feed** (mana, reputation falls), **Spare** (reputation
   rises, Core mends), or **Bargain** (tolls and tribute). Then
   build again with new mana and two fresh cards.

Escalation: raids strengthen, boss every 5th (Inspector Maud in
person if your reputation is foul), surviving a boss lights a new
depth layer under the table, raises Core capacity, and feeds
stronger cards into the deck. The village grows around the table
with reputation and time; the graveyard keeps the names of the dead.

## Systems (minimal, interlocking)

- **Mana** — one resource. Earned from raids, tolls, mercy, bargains,
  tourist tolls at high reputation; spent on cards and delving.
  Guild fines bite at very low reputation.
- **Cards** — rooms (corridor/den/trap/vault/fungal/shrine/library/
  gate), upgrades (guardian/teeth/fortify), mutations
  (fire/frost/spore/storm — the old terrain sim, folded into cards),
  delve. Deck/hand/discard, reshuffled when empty.
- **Reputation** — one number, village and guild both read it:
  vault tolls, tourist income, guild fines, Maud.
- **Personality** — cruel/merciful/greedy/strange, counted from what
  you actually choose and play. Shown, not spreadsheeted.

## Controls

- **VR**: point + trigger selects cards, cells, bell, powers, choices.
  Grip held + thumbstick rotates/scales the diorama. Seated,
  stationary, comfort by construction.
- **Desktop/mobile**: click/tap the same things (3D table or DOM
  mirror), Shift-drag rotates, wheel zooms. Enter VR button on page.

## Cut, and why

In-dungeon locomotion and everything it dragged with it: modes,
tools, wheel, wrist watch, edge HUD, arc teleport, turning schemes,
comfort settings. Resonance vectors, affinities, prestige shop,
emission, discovery gates, floors-as-maps, terrain simulation as a
separate system, multiplayer/adventurer mode, boss possession,
voice input, share-raid links, endings/NG+. Each was a system the
player had to learn before the loop could speak; together they were
the thing not working. ~46k lines became ~3k.

## Kept, because it earns it

The 100 storylets and 10 characters verbatim as Choice cards (the
gritty voice fits a table where names go in a graveyard), voxel
cutaway look at table scale, village + graveyard + Maud as
raid/choice actors, procedural audio cues, the copyable test
report, deterministic seeds (`#seed=1234` replays decks/parties).

## Save

Save v5, autosaved. A legacy in-dungeon save is detected, left
untouched, announced plainly, and exportable from the page; the
diorama starts fresh. A mid-raid save reloads as build phase.
