# Design — the living dungeon

## Fantasy
You are an ancient living dungeon. Rooms are organs, parties are
food and danger, the village is your uneasy symbiont, the guild is
the immune system.

## One loop
**Dig → Glow → Feed/Spare → Grow deeper → Village/guild react → repeat**
with new organs and mutations. Every system serves one step:
digging grows the body; emission (glow) draws parties; killing,
tolls, mercy and contracts feed you; levels, floors and the boss
grow you deeper; reputation, Maud, the nemesis and the village are
the reaction. Storylets fire as consequences of loop events.

## One resource: mana
Dread/DP was merged into mana (save v4 folds legacy Dread into
mana; the `dp` field remains at 0 for compatibility). Everything
costs mana; parties, tolls, contracts and loot refund mana.
Prestige is no longer a separate shop: it is permanent organ/Core
growth bought with the same currency at escalating cost, and its
spend still does not raise dungeon level (sim-proven spiral).

## Rooms as organs
A room has one purpose chosen at dig time from a short plain list
(Corridor/Vein, Den, Trap/Teeth, Vault/Lure, Fungal/Lung,
Shrine/Library/Memory, mapped from the catalog). Pointing at a
room offers **three plain choices max**: grow teeth (trap), grow a
guardian (monster), change organ purpose — boss/stair replace
lower choices when the gate demands. Combinations are mutations
discovered by delving and feeding, applied to rooms; terrain is
mutation physics seeded by organs.

## Progression: depth + personality
Depth: dungeon level every 200 mana spent, party threat matches,
floors every 5 levels behind a boss room, discovery at 67 mana,
inspector at 20 kills, parties of 3–5, 30% plot drops.
Personality: one readable axis set — cruel / merciful / greedy /
strange — derived from kills, sparing, reputation, tolls, vaults,
affinities, resonance habits and discoveries (`src/game/design.ts`).
It is shown in the ledger with a diegetic line and feeds titles
and endings. Resonance vectors remain under the hood as habit
sensing; the player reads traits, not a spreadsheet.

## Parties, village, guild
Parties are people: roles, intent, flee/spare/speak, nemesis,
letters. Reputation is one number with plain consequences —
tourists, contracts, enforcement, village growth, graveyard.
Maud's rules are the guild immune response.

## Modes
Be the Dungeon is primary. Adventurer and share-raid are secondary
and plainly experimental; multiplayer is frozen as-is; voice is
optional. Rec Room movement, wrist watch for mode/menu, no wisp
avatar, wall-click digging, Core on the furthest wall, contextual
point+trigger — all preserved. Descriptions are a real edge HUD
(Joseph, 2027-01-01, superseding wall-touch/wrist/low-panel
placement): bare text on the screen edges over a see-through
background, centre clear — objective top-left, toasts top-right,
status bottom-left, hover/dialogue bottom-centre (priority
dialogue > refusal > hover within that zone), mode bottom-right.

## First ten minutes
Objectives script the loop: dig a corridor → grow teeth or a
guardian → spend 67 mana and glow → first party → feed or spare →
grow deeper. Each system unlocks when the loop needs it.

## Cut / merged
- Dread currency → merged into mana.
- Separate trap/spawn/combine tools → room organ upgrades/mutations.
- Prestige shop → organ/Core growth.
- Resonance spreadsheet surface → personality traits.
- Wheel pages beyond watch essentials → hidden until unlocked.
Kept: voxel experimental look, gritty writing, casual titles,
terrain, village, nemesis, Maud, storylets, endings, share seeds.
