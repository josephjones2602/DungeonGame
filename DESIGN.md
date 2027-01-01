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

## Main mechanic: visitors cleanse the mana

Raw mana fills the dungeon. It cannot be spent. **People inside
cleanse it** — every visitor, every turn, converts raw mana into
spendable cleansed mana at a rate scaled by their strength
(`strength × 0.3 × room factor`), so more people and stronger
people mean faster creation. Death releases a burst
(`strength × 2.4 + exposure × 0.9`). But exposure accumulates every
turn inside — rich rooms (fungal, spore, gate stalls) cleanse fast
and poison fast; shrines and libraries are clean air. Past a
tolerance of `6 + strength` a visitor sickens, then takes poisoning
damage, then critical damage, and the party flees, tolls out, dies,
or reaches the Core. The whole game is the tension: **keep them in
longer for more mana, or vent/whisper them out before poisoning,
reputation, and guild escalation cost more than they cleansed.**
Stalling is capped three ways: sick visitors cleanse at 55%,
overstaying past the path length draws guild heat (cleansing sours
to 55%, reputation penalty), and cleansed mana is capped
(`38 + 8/depth`) with hoard evaporation above 25.

## One loop

1. **BUILD / SCOUT** — the next party is scouted (size, strength,
   trait, boss). Set a lure (gold = extra visitor, glory = stronger
   party, mercy = weaker/devout), host tourists at reputation +10
   (slow safe cleansers), complete village requests, craft two
   cards into one, reroll the hand, rearrange rooms free, collect
   raw-mana vents / seal leaks, play cards onto the 5×4 grid with
   the path preview glowing.
2. **RING THE BELL** — the party walks the previewed path,
   cleansing and poisoning every step, including stalled steps.
   **Build mid-raid** with freshly cleansed mana. Powers on short
   cooldowns: **Vent** (exposure −3, keep them alive cleansing),
   **Stir** (double cleansing, faster poisoning), **Slam Door**
   (stall inside), **Whisper** (morale). Pressure vents/leaks can
   appear mid-raid to click.
3. **CHOICE** — Feed (raw mana boils up, reputation falls), Spare
   (reputation, Core mends), Bargain (small toll). Requests pay
   out, raw mana refills, hoards evaporate, next party is scouted.

Escalation: stronger parties cleanse more and endanger more; boss
every 5th raid (Maud at foul reputation); surviving a boss lights
a depth layer, raising raw/cleansed caps and deck strength.

## Systems (minimal, interlocking)

- **Raw mana / cleansed mana** — creation is funded by visitors,
  not kills. Tolls/bargains are secondary. Starting cleansed 18.
- **Cards** — rooms/upgrades/mutations/delve; craft and reroll.
- **Reputation** — tourists, tolls, requests, guild fines, Maud.
- **Personality** — cruel/merciful/greedy/strange from choices.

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

Save v6, autosaved; v5 saves migrate (dungeon kept, mana reset into the cleansing economy). A legacy in-dungeon save is detected, left
untouched, announced plainly, and exportable from the page; the
diorama starts fresh. A mid-raid save reloads as build phase.
