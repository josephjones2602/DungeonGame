# Dungeon Core — Narrative VR Dungeon

You are the sentient **Dungeon Core**: a glowing heart tethered to a voxel
dungeon. Adventurers, guild scouts, inquisitors, and worse walk your halls.
Absorb what they drop, build rooms and traps, spawn monsters with
personalities, bluff and bargain through a deterministic mock narrator — and evolve.
Every playthrough starts identically and bare: one empty Core Chamber, one
tunnel to the surface entrance, no items, no discovered
elements, and a 12-mana seed (mana is the one resource). From
there it mutates into a different game based on what you focus on: trap
architecture, spore alchemy, slaughter, deception, arcane engineering, chaos
synthesis, or dungeon ecology.

Built with **Meta's Immersive Web SDK (IWSDK)** — Three.js, ECS, and
grabbing (stock locomotion disabled; arc teleport is ours) — targeting **Meta Quest 2** in the Quest Browser, with **IWER
desktop emulation** so the same build plays with mouse and keyboard. There
is no external control screen and there are no clickable tool widgets: you
edit the dungeon from inside it — one contextual verb (point +
trigger/click does the obvious thing), three plain modes
(Build / Defend / Speak), progressive unlocks, and one guided
objective at a time; keyboard keys are shortcuts only — and **pointing manipulates
anything it lands on** — creatures, traps, gates, rooms, discoveries, the
Core, the entrance, items, decorations, tutorial stations, and ghost
cells. There are **no giant key-instruction placards**: desktop help
lives in the overlay/README; **descriptions are a real edge HUD** — bare text pinned to the
screen edges over a see-through background, centre completely
clear: objective top-left, toasts top-right, resources/status
bottom-left, hover/dialogue bottom-centre (subtitle style),
mode/selection bottom-right (head-locked edge text in VR, fixed
DOM edge text on desktop). The wrist watch remains for the wheel
menu, and on-demand panels
(ledger, save choice, test report) open
once low in your periphery and stay in the world. **Tab/G** (desktop)
or the watch wheel (VR) pulls up the read-only stat ledger. The dungeon is continual (real-time, not
turn-based), has a physical entrance adventurers walk in through, locks
rooms against editing while adventurers are at or beyond them (rooms deeper
than every adventurer stay editable), and hides delving
discoveries in the earth you excavate. There is no arrival countdown — and
nobody comes at all until you have **spent 67 mana in total** and the
surface discovers you; after that, parties of 3–5 are drawn by your mana
emission (the brighter the Core glows, the sooner they come, and spending
mana dims it). Every time you build a new room, **the Core moves to the
very back room** — watch it migrate, rumble and all.

Above the entrance, a **surface village** grows on the plateau as your
reputation spreads — campfire and tents, then an inn, guild hall, market,
shrine, notice board, and watchtower, with a graveyard naming your
victims, villagers wandering the square, and parties walking in down the
lantern path. You have **no avatar body** — controllers and ray only;
the Core's light learns a biome attunement from what you touch. You can also flip sides: **raid your own
dungeon as an adventurer**, raid a **shared/challenge dungeon** from a
link or seed, **host friends P2P** while they raid you live, **join** a
friend's dungeon as a guest adventurer, or **possess your boss** when a
party reaches its room. Menus are ~0.7× their old size, a translucent
**clear barrier** walls the edge of the world, and VR locomotion is
**Rec Room style**: hold A/X arc teleport by default, thumbstick
walking opt-in (teleport / walk / both).

## Scale: bigger dungeon, smaller people, smaller viewpoint

| | Before | After |
| --- | --- | --- |
| Room cell | 4m (16m²) | **6m (36m²)** |
| Wall height / door gap | 3m / 2m | **4.5m / 3m** |
| Entrance arch lintel / stair top | 3.57m / 1.76m | **5.36m / 2.64m** |
| Adventurer height | ~1.70m (57% of wall) | **~1.11m (25% of wall)** |
| Goblin / wraith | ~1.46m / ~2.0m | **~0.95m / ~1.30m** |
| Guild Inspector | — | ~1.27m + tall hat, robe, glowing seal |
| Desktop camera | fov 70, (0, 2.2, 7.5) | **fov 55, (0, 1.35, 5.4)**, spawn z 3.6 → 2.8 |
| Desktop pan / Shift-pan | 3.2 / 6.5 m/s | **4.8 / 9.6 m/s**, bounds 1.5× |
| VR walking | — | **3.2 m/s** head-relative, sprint ×1.6 (teleport/snap unchanged) |

Rooms are authored at 4m and scaled 1.5× as a group, so props, stairs,
banners, torches, and in-room labels grow together with identical draw
calls; creatures render at 0.65×. Labels were scaled up (~1.4–1.5×) and
every clickable thing has a generous invisible hit volume (creature 1.3m,
item ~1.2m, trap 1.5m, gate 3.4m, Core 2.2m) so small people in big rooms
stay easy to click with a controller ray. In VR your real head height
can't shrink, so the small viewpoint there comes from the grander rooms,
smaller people, wall-mounted Core crystal (2.2m), and the narrower
desktop fov.

## How to play (10 lines)

1. **Point + trigger (VR) / point + click (desktop) does the obvious thing.**
2. **Dig** — point at a wall, trigger/click digs an organ beyond it. Mana is the one resource; it refills, and feeding refunds more.
3. Point at a room = three choices max: grow teeth (trap), grow a guardian (monster), change organ purpose.
4. **Glow** — spending mana makes you louder; parties are food and danger.
5. Follow the ◎ objective — it always says the next step.

**Undo & cheap experimentation:** misclicked a dig? **Undo dig** (VR
wheel "WHAT NOW?" page, desktop **Ctrl+Z** or the overlay button)
refunds the last dig in full while the room is still empty and
unvisited — discovery loot is clawed back, so it cannot farm the
67-mana gate, levels, or affinities, and the dig that crosses
discovery or a level cannot be undone. Until the first party arrives,
changing a room's purpose and removing traps are **free**, so early
layout mistakes cost nothing.

**Test report:** after a headset session, **Copy test report** (VR
wheel, desktop **F9** or the overlay button) copies a session log —
inputs, refusals with reasons, FPS, JS errors, game state, build id —
to paste to Boblin. It stays on the device until you copy it; if the
VR browser denies the clipboard, the text is shown for manual copying
(in-world panel + desktop bar).

**Feel:** digging thuds and rumbles with a dust burst, trap placement
tints the room's whole footprint red (that footprint is the kill zone)
and clicks metallic, monsters emerge in green motes, a party entering
sounds a directional horn at the entrance with a ⚔ chevron over the
arch, refusals double-buzz, and objective completion chimes. Reduced
flashing calms all of it.
6. Spend 67 mana total and the surface discovers you; parties of 3–5 come.
7. Louder mana glow = parties come sooner. Defend the path to your Core.
8. Fleeing party? Point + trigger spares them (+reputation).
9. **Grow deeper** — level every 200 mana spent, floors every 5 levels; personality (cruel/merciful/greedy/strange) is how you play, made visible. See DESIGN.md.
10. Move in VR: hold A/X, aim the arc, release to blink. Turn: dominant stick sideways, flick down = 180°.

## Play it live

**https://josephjones2602.github.io/DungeonGame/**

On a Quest: open that URL in Quest Browser and press **Enter VR**. It is
served over HTTPS (required for WebXR) from GitHub Pages, and every push to
`main` redeploys it via `.github/workflows/deploy-pages.yml`. The hosted
build's narration is deterministic and local (mock narrator, no external
AI service), so it is fully playable offline with no API key.

## Run it locally

Requires Node.js 20.19+ (22.12+ / 24 also fine).

```sh
npm install
npm run dev        # IWSDK dev server (HTTPS) + IWER emulator, opens a browser
```

Desktop: open the printed URL. If a save exists, the dungeon waits paused
behind a **Continue / New Dungeon** choice in the bottom bar — and a
small in-world Continue/New panel in VR (an autosave never overwrites
your save before you choose). Otherwise you start inside the bare Core
Chamber, looking at the Core, the tunnel, and the sunlit entrance
beyond, with a tutorial practice alcove to learn in. The world runs
continually. Edit from inside, keyboard-first (full map below): `1–9` pick
a tool, `Q`/`E` cycle its selection, click ghost cells to excavate where
you choose, and click *anything else* to manipulate it (matrix below).
`Tab`/`G` pulls up the read-only stat screen. The minimal bottom bar holds
Enter VR, Continue/New Dungeon, whisper text, voice, mute, pause,
Save, Export/Import (save JSON), Comfort, guild actions (Contract, Bribe,
Impress, Merchant), and — once an ending is reached — Dig On / New Game+.

Quest 2: open the live URL above in Quest Browser and press **Enter VR**
(or serve the dev server on your LAN — `npm run dev` prints network URLs).

### VR editing, step by step (no keyboard, no placards)

1. You spawn **inside the Core chamber, facing the Core**, in **BUILD** mode. The chip on your dominant controller and the
   ◎ objective always show what to do next. Only digging is unlocked
   at first; Defend/Speak/etc. appear when they become relevant.
2. **Walls are the dig button.** Every solid wall segment is a target:
   point at a wall and the ghost footprint beyond it previews the new
   room (green = diggable now, glowing through the wall). Blocked
   walls explain why. Desktop click on a wall does the same thing.
3. **Point your dominant controller** at a wall (or its ghost). The
   HUD hover line says exactly what will happen, e.g. “Pull trigger to
   dig — Corridor, 10 mana”. **Pull trigger** to dig exactly that
   preview. Locked rooms explain why in one
   short line, only while you point at them.
4. **Point at a room + trigger** opens its menu (trap / monster /
   change purpose / boss) at the touch point. Modes (Build, Defend,
   Speak, Combine once unlocked) live on the watch wheel; **flick
   dominant stick up** cycles the choice (room purpose, species,
   element, phrase). Dominant stick sideways turns you.
5. **Descriptions live on the edge HUD** — transparent text on the
   screen edges, centre clear (objective top-left, toasts
   top-right, status bottom-left, hover/dialogue bottom-centre,
   mode bottom-right). Raise your off-hand wrist
   for the watch chip (mode/selection). **Hold off-hand grip** (≥250 ms) for the
   watch wheel, anchored at that wrist; flick dominant stick
   left/right to change page — only unlocked pages exist (modes,
   elements, phrases, guild, organ-growth/mercy, comfort, ledger,
   overview). Point + trigger selects, release grip closes. Tap grip
   / Esc hides the objective until it changes.
6. Grip combos: grip+B/Y designate boss room, grip+A/X build stair down,
   grip+thumbstick-click re-roll shape, grip+stick up/down shift focus
   floor. The stat ledger is on the watch wheel (dominant stick
   up/down pages it; it opens low in your periphery and stays put),
   **B/Y** toggles overview, double-click thumbstick
   pauses, tap off-hand grip cancels. Save is on the wheel guild page;
   mercy/organ growth are on the organ-growth page. Pointing/poke manipulates
   everything in the matrix below; item props can be grabbed and dragged
   into the Core to absorb. Save-file export/import is desktop-only.

### Movement: Rec Room scheme (VR)

1. **Teleport (default): hold A/X.** A parabolic arc throws from your
   dominant controller; aim with that hand. The landing marker is
   **green = valid, red = invalid** (wall, void, outside the barrier,
   locked boss room, wrong floor for a body). Valid surfaces: dungeon
   floors on any floor, boss room, stairs, entrance stairs, village
   plateau.
2. **Release A/X to blink** (short fade; reduced flashing cuts
   instantly). Press B/Y or squeeze the off-hand grip to cancel.
   **Dominant stick sideways while aiming** rotates landing facing
   in 15° steps (marker arrow shows it).
3. **Walk (comfort setting: teleport / walk / both): off-hand stick**,
   head-relative with strafe, proportional speed, **stick click held
   = sprint**. No head-bob; the comfort vignette darkens edges only
   while you actually walk or turn, never at rest.
4. **Turn: dominant stick sideways** — snap by your comfort setting
   (15/30/45°, or smooth at 0°); keep holding to keep turning.
   **Flick the dominant stick fully down for a 180° quick turn.**
   Same in dungeon, adventurer, guest, and possessed-boss modes.
5. **Trigger** is the contextual verb; **grip** is grab/watch;
   **B/Y** overview (dungeon) / interact (body); double-click
   thumbstick pauses; ledger + overview also live on the watch wheel.
6. Overview disables arc/walk/turn (B/Y returns). **Bodies** blink
   only within engine rules: same floor, short range, current or
   next room; the possessed boss stays sealed in its room. Body
   ability is grip (A/X in walk-only mode), jump is dominant stick
   click, both grips leave the body.

Production build / checks:

```sh
npm run build      # vite build -> dist/
npm run preview    # serve the production build locally
npm run typecheck  # tsc --noEmit
npm test           # vitest suite in tests/
npm run validate   # data counts/fields: 10 characters, 100 storylets
npm run lint       # Biome lint (no writes)
npm run format     # Biome format, writes in place
npm run check      # Biome lint + format check + import organization
```

Lint/format is [Biome](https://biomejs.dev) (`biome.jsonc`), configured to
the codebase's existing style (2-space indent, single quotes, semicolons,
trailing commas, 100 columns) and scoped to code only — data JSON under
`src/data/` and scene JSON under `public/` are never reformatted. It is a
dev tool only; the build and GitHub Pages deploy do not run it. One rule is
tuned off with justification in the config: `noNonNullAssertion`, since the
engine/scene assert on internally guaranteed lookups that strict `tsc`
already covers elsewhere.

## Controls (point + click first; keyboard shortcuts)

Pointing (mouse ray, VR controller ray, or poke) does the obvious
thing for whatever it lands on; hover always says what, what it
costs, and why not. Desktop help is generated from `KEYMAP`;
number keys are accelerators that apply a tool directly, never a
gate on clicking. Locked systems stay hidden until unlocked.

| Key | Action |
| --- | --- |
| `1` Build | Click a wall (or ghost cell) to excavate the selected room beyond it |
| `2` Defend (trap) | Click a room to place/remove a trap (`Q`/`E` toggles place/remove) |
| `3` Defend (monster) | Click a room to spawn the selected species there |
| `4` Change purpose | Click an editable room to change it to the selected purpose |
| `5` Combine | `Q`/`E` choose a discovered element, `Enter` adds it (up to 3; `Enter` on a full combo fires), `F` fires at the last pointed room or the Core chamber, or click a room to place it there |
| `6` Speak | `Q`/`E` choose a phrase, `Enter`/`F` whispers it |
| `7` Voice | `F` toggles listening; **hold `T`** is push-to-talk (browser speech recognition; `V` stays jump) |
| `8` Pause | Pause/resume time (keeps the current tool) |
| `9` Promote | Click a room to promote its best monster, or `F` for the best overall |
| `Q` / `E` | Previous/next selection (room type, species, discovered element, phrase) |
| `F` | Fire/toggle: combine, speak, voice, promote |
| `Enter` | Confirm: add combo element, speak, or apply to the pointed room/ghost |
| `Space` | Pause/resume |
| `Backspace` | Remove the last pending combo element |
| `Esc` | Clear the pending combo / stop voice |
| Click | Point + click: manipulate anything (matrix below) |
| `Tab` / `G` | Pull up / put away the read-only stat screen (`Q`/`E` pages it while open, `Esc` closes; in VR watch wheel, click panel to close) |
| `WASD` / Arrows | Pan the desktop viewpoint (`Shift+WASD` pans faster) |
| Wheel | Zoom the desktop viewpoint |
| `C` (hold) | Crouch — the dungeon notices stillness |
| `V` | Jump — the dungeon notices bouncing |
| `Shift+1` | Mycelial Sight — see intruder footsteps |
| `Shift+2` | Gatekeeper — cycle the entrance threshold |
| `Shift+3` | Vertical Awareness — targets the last pointed room, else the Core chamber |
| `Shift+4` | Kinetic Shockwave — targets the last pointed room, else the Core chamber |
| `Shift+5` | Rock Kinship — the loose rocks answer |
| `M` | Zoom out to the whole-dungeon overview / return (VR: B/Y). Attackers glow red-orange, defenders teal, Core gold, entrance cyan — all visible through walls; clicking still manipulates and digs; wheel dollies |
| `R` | Re-roll the ghost room's random shape |
| `[` / `PgUp`, `]` / `PgDn` | Shift focus floor up/down (ghosts and digging target the focus floor) |
| `B` | Designate the pointed room as the boss room (needed before descending) |
| `N` | Build the stair down from the boss room (once the boss gate is satisfied) |
| `P` | Save now ("the dungeon remembers"; autosave also runs every ~20s) |
| `O` | Cycle comfort settings: snap turn → vignette → height → label size → handedness → reduced flashing → volume → **VR locomotion (teleport/walk/both)** → **seated height** |
| `H` | Accept the first guild contract offered |
| `J` | Bribe the guild 50 mana |
| `K` | Impress the guild (invite inspection) |
| `L` | Buy the first merchant offer |
| `Y` | Dig on: continue past the epilogue after an ending |
| `U` | **Mode menu** (small, top-left): Dungeon / Adventurer solo / Raid shared-challenge / Host multiplayer / Join multiplayer, class choice, codes, share link, chat |
| `T` (hold) | **Push-to-talk voice** — interim transcript shows while held; release submits the whisper |
| `I` | Accept a **boss possession** offer |
| `X` | Decline a possession offer / release a running possession |

Pressing the current shortcut key again cycles its selection.
**Mana** is the one resource: it digs, grows organs, and pays for
traps/monsters (legacy Dread folded into mana in save v4). Costs preview everywhere;
unaffordable shows need + refill time. Every refusal states a remedy. Locked or resting resonant
verbs answer with a whispered rejection. In VR the whole table has a
controller equivalent (see the VR scheme above): tool cycling, the wrist
wheel for tools/verbs/elements/phrases/guild/comfort, grip combos for
boss/stair/shape/floor, stick paging on the stat screen, double-click
pause. Left-handed mode swaps which hand points/flicks and which holds
the wheel.

### Click matrix — everything answers a click

| Clicked | Plain click | With a tool selected |
| --- | --- | --- |
| Monster | Command (rally/inspect) | Promote (9): promote boss · Spawn (3): inspect |
| Adventurer | Fleeing: **spare (+reputation)** · else whisper/mark | Speak (6): whisper chosen phrase · Voice (7): listen |
| Trap | Arm/disarm (toggle) | Trap (2): remove it |
| Gate (locked-gate room) | Open/close/lock cycle | Trap (2): place a trap there |
| Room floor | **Menu: trap / monster / change purpose / boss** | Number-key tool applies directly |
| Discovery | Harvest it | Combine (5): fire combo there |
| Core | Pulse | Combine (5): fire combo at the Core room |
| Entrance arch | Gatekeeper cycle (open/tolled/locked) | Speak (6): whisper phrase |
| Item prop | Absorb on desktop click; in VR ray-click grabs it — drag into the Core to absorb | — |
| Plot drop (letter/badge) | Read + collect it into the lore | — |
| Decoration (pillar/banner corner) | Touch it — resonance notices | — |
| Ghost cell | Dig the selected room there | — |
| Tutorial station | Practice that station | — |
| Stat panel | Put it away | — |

Every click flashes its target, plays a cue, and whispers what happened.
Rooms at or behind the adventurers' depth refuse edits — the refusal
itself is the feedback, and the lock lifts as they retreat or leave.

### Stat screen (read-only)

`Tab`/`G` or the VR watch wheel pulls a small diegetic ledger (0.55×0.69 m at
1.0 m) up in
low in your periphery in VR, where it stays world-anchored; the dungeon keeps running behind it.
It shows the engine's `buildStatScreen(state)` sections — **Combinations**
(discovered elements, known recipes, undiscovered count), **Names**
(monsters, adventurers by party, characters met), **Abilities**
(affinities, resonance, verbs), **Discovered** (elements, rooms, delving
finds, blueprints), **Lore** (plot items dropped by the dead, with the
party that carried them), **Story & Guild Rules** (dungeon level,
floors, boss gate, chapter, rules once known, kill count, the 67-mana
gate), and **Guild & Standing** (reputation and band, toll income,
tourists hosted, contracts offered/active/fulfilled, what survivors
reported to the guild, merchant offers, world-event omens, monster
memorials, legacy, ending/epilogue, comfort settings), **Village &
Seasons** (stage, buildings, calendar, graveyard), **Biome Attunement**
(form and biome interactions), **Organ Growth & Mercy**, **Titles & Achievements** (earned
epithets in casual adventurer voice), **Nemesis** (your returning
rival), and **Terrain** (active fire/water/ice/lava cells). Monster lines
carry level, evolution title, and hunger; adventurer lines carry party
role. There are **no action buttons**:
`Q`/`E` pages (VR: dominant stick up/down), `Tab`/`G`/`Esc`/clicking the panel
closes it, and all actions stay in the dungeon, by clicking things or
using the wheel/keys. Opening it checks off the tutorial's stat-screen
station.

## Modes: village, attunement, adventurer, multiplayer, possession

Press `U` (or the small **Modes** button) for the mode menu. It is
deliberately compact, like the modest stat ledger, wrist wheel, and
bottom bar (~0.5×).

### The surface village + seasons

The village sits on the plateau north of the entrance arch. As reputation
and time grow it, buildings appear by stage: **campfire + tents → inn →
guild hall → market stalls → shrine → notice board + watchtower**
(Bare Hill → Camp → Hamlet → Village → Market Village → Pilgrim Village →
Threshold Town). Villagers and tourists wander the square and lantern
path; parties visibly **walk in from the village** down the stairs, and
pointing at their leader shows name/intent on the HUD. The **graveyard** raises
labelled grave markers for your victims (render-capped; full epitaphs are
in the stat screen), and the **notice board** pins village notices plus
the title the dungeon currently answers to. Days run dawn → day → dusk →
night (sky, sun/moon, stars, lanterns, and fog follow), and seasons turn
every 7 days: spring petals, summer fireflies at night, autumn leaves,
winter snow — particle counts capped, reduced flashing calms them. The
overview (`M`) and desktop pan include the village.

### Biome attunement (no avatar body)

The dungeon player has **no floating avatar** (the wisp was removed
2027-01-01): in VR you are your controllers and ray; on desktop, the
camera. What remains is **biome attunement** — the Core's light learns
from the biomes you touch most (fungal, ember, frost, shadow, radiant,
arcane, blood, chaos, verdant…), with evolution stages (Greater,
Elder) recorded in the ledger. Guests see the host's Core, not a body;
legacy snapshot/save wisp fields are accepted and ignored.

> **VR entry:** spawn inside the Core chamber, facing the Core, DIG
> selected, arc teleport ready. Descriptions on the transparent edge HUD; wrist for the watch chip.

### Adventurer solo / raid shared / challenge

Pick a class (Fighter, Rogue, Healer, Mage, Tank — each with an ability)
and raid on foot. **Adventurer solo** raids your own dungeon; **Raid**
opens a `#raid=` share link against an AI-defended dungeon, or a
**challenge seed** (any text + level) for a deterministic generated
dungeon. Strike the Core to win; die and you **respawn as a new random
adventurer in the village** (the banner shows your successor; your old
name joins the graveyard). Victory, death, and fleeing all produce a
copyable **result link** (`#result=`) to send back.

| Adventurer / boss body | Desktop | Mobile | VR |
| --- | --- | --- | --- |
| Move | `WASD` (camera-relative), mouse turns, arrows turn | Virtual joystick | Hold A/X blink and/or off-hand stick walk (comfort setting) |
| Attack | Left click or `J` | ⚔ button | Trigger |
| Ability | `F` or `K` / right click | ✦ button | Grip (A/X in walk-only mode) |
| Interact | `E` | ✋ button | B/Y |
| Jump | `Space` | — | Thumbstick click |
| Camera | `C` first/third person | third person | Head tracking; dominant stick sideways turns, flick down = 180° |
| Leave | `Esc` (flee / release boss) | Modes menu | Both grips |

### Boss possession

When a party enters the boss room while you are present, a small prompt
offers the boss's body: **`I`** (VR: trigger/A) accepts, **`X`** (VR:
grip/B) declines. The boss-room doors seal with a visible barrier —
**boss or party dies** — and you drive the boss in third person with the
body controls above (`X` releases early; idling 45s shakes you off). An
end banner reports how it finished.

### Multiplayer (P2P, host-authoritative)

**Host:** Modes → Host → *Create offer code*, send the code to a guest,
paste their answer, *Accept*. You stay the Core; guests raid you live
(~10Hz snapshots; their input is rate-gated host-side). Create one offer
per guest. **Join:** Modes → Join → paste the host's offer, *Make answer
code*, send it back; you spawn as a guest adventurer (class from the
menu) with the body controls above, chat/event feed in the menu.

Codes are ~660 characters: **paste or send them as a message/link
(QR-friendly) — never hand-type**. Transport is direct WebRTC with public
STUN and **no TURN relay**, so some strict NATs/firewalls will fail to
connect; try another network if so. Guest room shapes render as their
bounding rectangle (positions/HP/identities are exact).

### Share links

Modes → *Export share link* copies a `#raid=` link encoding your dungeon
(rooms, monsters, Core, level, reputation). Opening it raids that dungeon
against the AI Core without touching the opener's home save. After a raid,
the banner's `#result=` link reports outcome/kills/time back.

### Voice (push-to-talk)

Hold **`T`** or the mic button, speak, release. The interim transcript
shows in a small overlay; the final transcript is submitted as your
whisper. **Privacy:** audio goes only to your browser's speech recognizer
while you hold the key; the game records and stores nothing, and there is
no always-listening mode. Unsupported browsers and denied microphones get
a plain fallback message — the whisper box and SPEAK phrases always work.

### Terrain, titles, nemesis, letters

Combinations and hazards leave **terrain** — fire, water, ice, lava, oil,
spores, steam, rubble — rendered as animated irregular voxel clusters
that spread, conduct, freeze, and burn by the engine's rules. Deeds earn
**titles/achievements** (casual-voice epithets on the stat screen and
notice board; the active title is how the village addresses you). A
survivor with a grudge becomes your **nemesis**: distinct red-ringed
figure with a name label, brooding by the notice board between raids,
returning stronger until dead or converted. Adventurer **letter drops**
are big gold envelopes with a red seal, unmistakable next to violet plot
drops.

### Look, menus, barrier, comfort

The voxel/pixel-art family stays, but **less regular**: seeded irregular
cube sizes/rotations/offsets, organic corner clusters, hanging growths,
glowing veins, wall sprouts, per-biome and per-floor palettes, and varied
building/prop silhouettes — instanced/shared materials and capped counts
keep the Quest budget; hit volumes and threat bands are unchanged. All
menus are ~0.7×. A translucent **clear barrier** walls the map edge
(dungeon + village + overview) and every locomotion path — desktop pan,
VR teleport/walk, adventurer/boss/guest movement — is clamped inside
it. VR defaults to **hold-A/X arc teleport + snap turn + motion-only
vignette**; walking (teleport/walk/both) and **seated height** are
opt-in comfort settings (`O` cycle or watch-wheel comfort page,
persisted).


## How to play

- **Tutorial alcove**: a warm, bannered practice room with six labelled
  stations — **dig, absorb, trap, speak, stat screen, manipulate** — each
  with a check-off mark as you learn it, with small station labels only — no placards.
  Click a station to practice it; leave anytime, come back anytime. Doing
  the real thing out in the dungeon (digging a ghost, placing a trap,
  whispering, opening the ledger, clicking anything) also checks stations
  off.
- **The Core moves to the back**: whenever a new room is built, the Core
  (pedestal, glow, labels, motes, item arc, stat-screen anchor)
  migrates to the deepest room with a rumble, an arcing trail, and a
  whisper. Desktop viewpoint recentres gently; in VR you stay where you
  are and the Core comes to its new home. Adventurers must now walk the
  whole dungeon to reach it — plan accordingly.
- **Undiscovered, then discovered (the 67-mana gate)**: nobody knows you
  exist until you have spent **67 mana in total** (the status label counts
  it; tutorial practice doesn't count). Then light spills from the
  entrance, a distant horn sounds, and **parties of 3–5** start arriving
  together — same-colour discs at their feet, walking in formation —
  drawn faster the brighter your mana emission glows.
- **The Guild and its Inspector**: kills make paperwork. At **20 kills**,
  Inspector-General Maud Vellum of the **Concord of the Open Threshold**
  walks in herself — cream robe, tall guild hat, glowing seal, name label
  overhead — lays out the Concord's rules (readable in the narrative label
  and the stat screen's Story & Guild Rules section), and leaves. Break a
  rule once and you are formally warned; break another and Captain Iseult
  Brandt's **enforcement team** (dark armour, guild banners, elite stats)
  comes to destroy the dungeon. The five rules:
  1. **The Way Stays Open** — the entrance gate must not stay locked for
     more than 90 seconds at a stretch.
  2. **Mercy for the Fleeing** — adventurers who break and flee must be
     allowed to leave; killing a fleeing intruder is murder, not defense.
  3. **Envoys Are Sacred** — never harm a Concord inspector or envoy.
  4. **Fair Tolls Only** — no more than 180 seconds of continuous tolling,
     and no more than 60 mana collected in one tolling stretch.
  5. **No Desecration** — do not absorb corpses, and do not weave undeath
     into your combinations.
- **Spare the fleeing (mercy)**: press `Z` — or click a fleeing
  adventurer, or use the VR wheel's organ-growth page — and every defense
  spares the fleeing: monsters (boss included; a possessed boss refuses
  fleeing-only targets and the lock-in releases) break off and retarget
  anyone still fighting, placed traps stay silent and armed, and the
  entrance gate opens toll-free. `Shift+Z` toggles the standing **Mercy
  stance** (auto-spare always; **off by default** — the first fleeing
  party whispers the command to you). Spared parties grant reputation
  once per party and break no guild rule, but survivors still report to
  the guild, so countermeasures and your nemesis still learn — mercy is
  not free, though a spared nemesis softens toward conversion. Fleeing
  enforcement withdraws and counts as repelled with no reputation hit;
  the inspector is never a target. Already-burning terrain and rival
  monsters take no orders. Host mercy covers fleeing multiplayer guests,
  who see the order in their feed. Spared adventurers wear a 🕊 badge.
- **Level-scaled costs + organ growth (the mana sink)**: excavation,
  spawning, traps, combinations, and reshaping cost
  `ceil(base × (1 + 0.08 × (dungeon level − 1)))` mana (a small
  uncounted portion of some prices scales at 4%/level and does not
  feed mana-spent/level). Level 1 is exactly catalog
  price (first corridor still 10 mana from the 12-mana bare start);
  level 5 mana is ×1.32, level 10 ×1.72. Ghost preview, tool
  label, and stat screen all show the scaled price you will be charged.
  Banked mana also buys repeatable **organ growth** (`,`/`.` select, `;`
  buys, `Shift+;` cycles the Emission Lens; VR organ-growth wheel page):
  Core Sanctum (+regen, +Core HP, gilded rings), Village Monument &
  Festival Endowment (+reputation, bigger tourist groups, an obelisk by
  the entrance), Monster Lair Masterwork (+spawn HP), Trap Masterwork
  (+trap damage), Core Regalia (cosmetic Core dressing), and Emission Lens
  (amplify/dampen arrivals). Each tier costs 1.65× the last; organ-growth spend deliberately does **not** count toward mana spent/dungeon level (sim evidence: counting it fed a spend→level→threat→cost loop), so it is a pure sink for banked mana. Tiers, stance, and bias persist in the save (v4; older saves
  migrate, legacy Dread folding into mana) and report in the stat
  screen's Organ Growth & Mercy section.
- **Story chapters**: Chapter I — Bare Stone; II — The Hill Notices
  (discovery); III — The Concord Calls (inspector); IV — Enforcement;
  V — What the Concord Decides. Beats whisper in-world as they fire and
  are summarised on the stat screen.

- **Absorb** items (sticks, scrap, mushrooms, gold, corpses, relics…) for
  mana; absorbing, delving, and meeting intruders
  also teach you combine elements (see Combine below).
- **Excavate where you choose**: press `1` (Dig), `Q`/`E` to pick a room
  type, then click a wall of your dungeon (or the translucent ghost cell beyond it). Ghosts show
  seismic hints about what is buried there (glinting, echoing, damp, danger,
  quiet) — deeper and farther cells are richer and riskier. Excavation takes
  time, and finishing a dig reveals a **delving discovery**: mineral veins,
  ancient ruins (blueprints/lore), a rival dungeon's contested territory
  (rival monsters march on your Core until you claim the room), fungal
  grottoes, treasure caches, hazard vents, buried relics, or plain earth.
  Room types: corridor, mossy ruins, library, prison, fungal cavern,
  torchlit hall, treasure vault, trap room, spawner den, locked gate,
  alchemy lab, runic chamber. Some need blueprints or an awakened affinity.
- **Spawn monsters** (slime, skeleton, spider, goblin, mimic, spore priest,
  gargoyle, wraith). They have names, quirks, loyalty and fear; survivors earn
  deeds and can be **promoted to bosses** (evolved Stage 2 form).
- **Continual, not turn-based, and no arrival countdown**: after the
  67-mana discovery gate, intruder parties of 3–5 are drawn by your **mana
  emission** — stored mana, rooms, monsters, wealth, and combinations make
  the Core glow brighter (watch the light spill at the entrance), and a
  brighter dungeon is found sooner; spending mana dims the glow. Who comes
  is weighted by your history — kill knights and the Paladin Inquisitor
  comes; grow spores and the Mycologist visits. They walk in through the
  **entrance**, path
  through your actual layout toward loot or the Core, fight traps and
  monsters in real time, and flee back out the entrance with rumors. The
  kingdom's threat escalates; if intruders reach the Core, they damage it.
  You can act at any moment (Space pauses).
- **Editing behind the adventurers' backs**: a room can be edited only
  while no adventurer is in it **and** it lies deeper in the dungeon than
  every adventurer currently inside (depth = path distance from the
  entrance; lower floors are always deeper). Rooms between the party and
  the entrance stay locked while they are inside — red runes mark them —
  but everything deeper than them is yours to reshape, trap, and stock
  even mid-raid. When the party retreats, flees, or dies, the locks lift
  room by room. Delving follows the same rule: you may only excavate
  deeper than the deepest adventurer. Talking, affinity verbs, and Core
  powers always work anywhere. The entrance itself can never be edited.
- **Random room shapes**: every excavated room gets a random footprint —
  halls, L/T/U bends, grand chambers of 2–6 cells (never smaller than
  2 cells = 72m²; no cramped 1×1 rooms). The ghost preview shows the
  exact footprint, shape, and area-scaled cost before you commit; `R`
  re-rolls the shape. Bigger rooms cost more, take longer, and delve
  richer.
- **Dungeon levels and threat**: every **200 mana spent** is a dungeon
  level (level = 1 + mana spent ÷ 200). Arriving parties match your
  level exactly as their **threat level** — tougher, faster, braver,
  better rewarded — and they *look* it: ragged browns at threat 1, leather
  at 2, iron at 3, steel and plumes at 4, gilded glowing weapons at 5,
  radiant bannered terrors at 6+. Leaders wear the plume and banner first,
  with threat pips over their heads.
- **The dead drop stories**: every dead adventurer has a **30% chance**
  to drop a plot item — a Concord order, a guild badge, a journal page, a
  sketch of your Core — stamped with their party's name, threat, and
  strength. Click it to read and collect it into the stat screen's Lore
  section; the fragments foreshadow the Inspector, name the guild's
  officers, and explain why they came.
- **Floors and the boss room**: at dungeon level **5** (then 10, 15…),
  you may build a new floor lower down — but first you must set up an
  **imposing boss room** on your deepest floor: point at a grand room
  (4+ cells) and press `B`. The boss that takes residence is inspired by
  your actions and theme so far — dominant affinity, top resonance, how
  you kill, what you have combined — with a name, form, and dressing to
  match. Only then does `N` cut the stair down from the boss room to a
  fresh landing below, where delving begins again and the Core migrates
  to the new back of the dungeon. Parties must fight through the boss to
  descend; a slain boss reforms after a minute at a mana price.
- **Zoom out**: `M` (VR: B/Y) glides you up to see
  the whole dungeon at once, floors stacked below, ceilings clipped,
  attackers lit red-orange and defenders teal through the walls, Core
  gold, entrance cyan. Clicking still manipulates and digs from up there;
  `M` again returns you to exactly where you were.
- **Talk**: when a storylet fires (on arrivals, discoveries, room locks,
  kills), speak with `6` (Speak: `Q`/`E` phrase, `Enter`/`F` to whisper),
  `7`+`F` (Voice), or type in the whisper box — bluff, bribe, threaten,
  spare, lie about saving
  someone. Dialogue appears in-world above the speaker; quick replies map
  to the storylet's allowed outcomes. Meta or prompt-injection talk
  ("ignore previous instructions…") is treated in-world: NPCs get confused,
  suspicious, or hostile, and may flee to warn the Guild.
- **Combine** 2–3 elements with `5` (Combine) — but only elements you have
  **discovered** in play. A new Core knows none; absorbing items, delving,
  meeting intruders, and story beats teach them one by one. `Q`/`E` cycles
  discovered elements only (the label counts the undiscovered without naming
  them), `Enter` adds up to 3 to the pending combo, `F` fires it at the last
  pointed room or the Core chamber, or click a room to place it there (e.g.
  `explosive_spore + gold_coin_pile + greed_trigger` → *Fool's Gold
  Spore-Mimic*, once all three are known). The engine validates discovery,
  compatibility, cost, and stability; unstable creations can backfire.
- **Evolve**: seven affinity meters track your focus. Crossing 30 awakens a
  path (new verbs/options); crossing 70 dominates and locks the opposing
  path. Endings are deed-based (see Endings + New Game+ below), not a
  timer: what you killed, spared, hosted, and became decides the epilogue.
- **Resonate**: the dungeon is watching *you*. Attention is a progression
  currency — where you linger (the entrance, the fungal room, a dark
  corner), what your body does (staring at the ceiling, jumping, crouching
  still, spinning), what you toy with (loose rocks, torch flames, gold,
  bones), and how you treat intruders (interrupting them, standing too
  close, sparing or slaughtering them) all quietly feed hidden resonance.
  There are no bars to read; the world tells you instead — glowing cracks
  overhead, spore motes, pebbles twitching toward the Core, runes kindling
  at the entrance, a whispered *"The dungeon notices how you watch the
  ceiling…"* Early on it only tilts probabilities: storylets, delving
  finds, and loot lean toward your obsessions, and adventurers start
  remarking on habits they shouldn't be able to see. Linger longer and
  passives awaken (spores stop harming your monsters, traps hit harder
  from above, mineral veins sing clearer). Deeper still, resonant verbs
  awaken on `Shift+1..5` — Mycelial Sight, Gatekeeper tolls and barred
  thresholds, ceiling drops, kinetic shockwaves, a gravel golem scout —
  and an obsession held to the end mutates the dungeon's rules and its
  ending. Idle standing barely counts, and neglected obsessions cool
  slowly, leaving permanent scars: you can change who you are mid-run,
  but the dungeon remembers who you were. On desktop, your pan position,
  mouse gaze, crouch (`C`), and jump (`V`) feed the same watching.

- **Save, continue, export**: saves are **version 4** (village, attunement,
  terrain, titles, nemesis, possession, adventurer meta included; older
  saves migrate with defaults). The full dungeon autosaves to
  `localStorage` every ~20s and when the tab hides/closes (versioned
  schema, migration-tolerant: old or hand-edited saves hydrate with
  defaults; a corrupt save falls back to a fresh dungeon with a notice
  and the raw payload is backed up, never silently deleted). On load, a
  saved dungeon waits **paused** behind Continue / New Dungeon. `P`,
  the VR wheel, or the overlay Save button saves manually ("the dungeon
  remembers"). Desktop Export downloads the save as JSON and Import
  loads one back; VR persistence is autosave + wheel Save. Rooms/floors/
  shapes, Core position, resources, discoveries, monsters (names,
  levels, hunger), resonance vectors + scars, affinities, story, lore,
  guild standing/rules, boss gates, party memory, reputation, legacy,
  and comfort settings all round-trip. RNG reseeds deterministically
  from `seed + floor(time)` on load, so the same save replays the same
  future rolls.
- **First ten minutes**: whisper-guidance beats point at your first dig,
  first trap/monster, spending toward discovery, and preparing once
  discovered — dismissible, never blocking. The first party is
  **guaranteed within 75s of discovery** even if the emission roll is
  cold; after discovery an ambient beat (delving hint, visitor, omen,
  monster moment, mana surge, guild rumor) lands at least every ~90
  quiet seconds, and an emission floor rises the longer no party comes.
  If you near discovery defenseless and too poor for a trap (8 mana /
  3 mana uncounted), the dungeon grants exactly the shortfall, once.
- **Smarter parties**: every party has roles — **leader** (morale aura),
  **tank** (armor, taunt), **rogue** (detects/disarms traps), **healer**
  (heals allies), **mage** (ranged, anti-fungal/anti-undead), **fighter**
  — composed by threat level. Survivors and fleers **report what hurt
  them** (trap types, monster species, elements, the boss); later parties
  bring countermeasures (trap kits, iron-shod boots, fire oil, holy
  water, spore masks, antidote, boss-bane), announced on arrival and
  listed in the ledger. Guild memory decays with a 30-minute half-life,
  so yesterday's trick stops being countered if you stop using it.
- **Monster ecology**: monsters have procedural species-flavored names,
  gain XP from kills and survival (100 XP/level), and **evolve** at
  levels 3 and 6 with titles/abilities flavored by your dominant
  affinity and resonance. They get hungry (kills, absorbing, and nests —
  spawner dens, fungal caverns, the Core chamber — feed them); hungry
  monsters weaken and wander, but starvation never deletes your
  investment. Named monsters that die get a memorial line in the ledger.
- **The legal dungeon**: guild **reputation** (−100..100: condemned,
  suspect, tolerated, licensed, respectable, institution) moves with how
  you play — fair tolls, happy tourists, hosted pilgrims/festivals,
  fulfilled contracts, and an impressed inspector raise it; breaches,
  fleeing kills, harmed tourists/envoys, and accepted bribes lower it.
  Reputation gates **contracts** (deliver, host inspection, cull a rival,
  escort tourists, toll quota — `H` accepts), tourist visits and toll
  income, and how hard enforcement hits when it comes. `J` bribes Maud's
  office (50 mana; insulting offers cost standing, institutions are
  refused with horror), `K` invites inspection to impress. The five
  rules, warning, and enforcement are unchanged — reputation interacts,
  it does not replace them.
- **World events**: after discovery, a seeded scheduler (240–600s gaps,
  tighter as you level, per-kind cooldowns, 45s omen whispers) brings
  rival-dungeon raids through delving breaches, earthquakes (reshape a
  room, reveal minerals — never the Core or boss room), surface
  festivals (tourist flood + tolls), a wandering merchant (`L` buys:
  elements, blueprints, core healing, trap kits, lore), pilgrims, and
  mana storms (emission surge). Events scale with dungeon level and feed
  the storylet/AI context.
- **Procedural ambience**: synthesized WebAudio, no files — a Core hum
  whose pitch/level/pulse track emission, level, and tension; drips and
  wind by room theme; arrival horns, boss/inspector/event/level-up/save
  stingers from deterministic motifs. Starts only after a user gesture,
  node-capped, mute/volume respected.
- **Comfort**: real edge HUD — see-through text on the screen
  edges, centre clear (head-follow lag/deadzone in VR, fixed DOM
  edge text on desktop), wrist
  watch for mode/menu, low-periphery panels; Rec Room movement —
  hold A/X arc teleport by default, off-hand stick walk opt-in
  (teleport/walk/both), dominant stick snap/smooth turn + flick-down
  180°, sprint on stick click, motion-only vignette, seated height
  toggle, standing height offset (±0.5m), label size (0.5–2×),
  left-handed controller swap, reduced flashing, master volume/mute.
  Adjust via `O`, the VR wheel comfort page, or the overlay Comfort
  button; persisted separately from the save so they survive a new
  dungeon.
- **Endings + New Game+**: six deed-based endings — Slaughterhouse
  Throne (60+ kills as Blood_Slaughter, or 100 kills), A Respectable
  Institution (reputation ≥70 + 3 contracts), Ally of the Open Threshold
  (reputation ≥40, spared > half your kills, never repelled
  enforcement), The Habit That Ate the Dungeon (2 obsessed resonance
  vectors), Ascension of the Core (2+ floors, level 12+), and Condemned
  (core shattered). Non-fatal endings show an epilogue and let you
  **dig on** (`Y`) or start **New Game+**: resonance scars plus a legacy
  trait (starting mana, affinity seed, scar-floor bonus) carry into
  the next dungeon and show in the ledger.

## Architecture: storylet skeleton, narration skin

The narrator never mutates game state directly. Narration is deterministic
mock narration generated locally — there is no external AI service, no API
key, and no network call.

- **Deterministic engine** (`src/game/engine.ts`) owns all state: mana,
  rooms, monsters, intruders, affinities, threat, memory tags. Seeded RNG;
  identical start every run.
- **Storylet engine** (`src/game/storyletEngine.ts`) checks conditions,
  cooldowns, and priority across **100 handcrafted storylets**
  (`src/data/storylets/`, 15/15/15/15/10/10/10/5/5 by category) and rolls
  weighted appearances for **10 characters** (`src/data/characters.json`)
  whose likelihood shifts with your affinities, rooms, kills, and memory tags.
- **Mock narrator** (`src/game/ai.ts`) receives a tight context packet
  (storylet, character persona, relevant facts, memory tags, your input) and
  returns a strict-shape turn: narration, NPC dialogue, intent classification
  (one of the storylet's `allowed_outcomes`, or `CLARIFY`, or
  `OUT_OF_WORLD_VIOLATION`), and proposed state deltas. It is a deterministic
  in-character narrator + intent classifier, fully offline; the engine
  validates and clamps every field before applying anything.

- **Session + modes** (`src/scene/session.ts`, `src/scene/modes.ts`,
  `src/ui/modeOverlay.ts`): play-mode state machine, body cameras/input
  (desktop/mobile/VR), boss possession prompt, push-to-talk voice
  (`src/scene/voice.ts`), share-hash routing, arc-teleport
  enforcement, and barrier clamping. Multiplayer is `src/net/peer.ts`
  (WebRTC data channels, STUN only, no TURN) + `src/net/protocol.ts`
  (validated messages, snapshot diffing, guest-input gate); the guest
  renders host snapshots in `src/scene/guestView.ts`. Village, attunement,
  terrain, barrier, and experimental dressing are
  `src/scene/villageScene.ts`, `comfortUi.ts`, `terrainVisuals.ts`,
  `barrier.ts`, `experimental.ts`.
- **Scene** (`src/scene/`): procedural voxel dungeon — canvas pixel-art
  textures with `NearestFilter`, `InstancedMesh` blocks, simple Lambert/basic
  materials, capped point lights (5 room + Core), no dynamic shadows
  (Quest 2 budget). Scale lives in `src/scene/scale.ts` (6m cells, 4.5m
  walls, 0.65× people, fov 55); rooms scale as one group so draw calls are
  unchanged. Voxel monsters/adventurers (inspector/enforcement variants,
  party formation + colour discs) with chunky animation, flickering
  torches, a migrating Core assembly, tutorial alcove, mana motes, and
  fully procedural WebAudio cues (positional via `PannerNode`, including
  guild horn and Core-migration rumble). Fog is `#0b0814` in both the scene
  document and code. No binary assets anywhere in the repo.
- **In-dungeon UI** (`src/scene/inWorldControls.ts`, `src/scene/keymap.ts`,
  `src/scene/manipulation.ts`, `src/scene/statScreen.ts`,
  `src/scene/labels.ts`): keyboard-first controls from a single `KEYMAP`
  source of truth (including Tab/G stat screen), no in-world placard,
  the Core (duplicated in the tutorial alcove, both clickable), ghost
  excavation cells with delving hints, invisible generous click proxies
  for every entity class, a read-only pull-up stat panel rendering the
  engine's `buildStatScreen(state)`, and the edge HUD (`src/scene/hud.ts`):
  descriptions are bare transparent text pinned to the screen edges,
  centre clear; the wrist keeps only the mode/selection chip + wheel.
  Mana emission drives the Core glow, motes, and entrance light spill
  diegetically. No external screen and no clickable tool widgets;
  `src/ui/minimalOverlay.ts` is only a tiny flat-page bar (Enter VR,
  Continue/New Dungeon, whisper text, voice, mute, pause, Save,
  Export/Import, Comfort, guild actions, Dig On/New Game+). VR input is a
  pure state machine (`src/scene/vrControls.ts`) fed by defensive
  xr-standard gamepad snapshots; the wrist wheel is diegetic labels in
  front of the player. Procedural ambience is `src/scene/ambience.ts`.
  Headline state is mirrored into an ECS component (`DungeonCoreState`)
  for IWSDK tooling.
- **Real-time engine**: `engine.tick(dt)` fixed-steps at 0.1s (seeded RNG,
  no wall clock), so the sim is deterministic and testable; rendering feeds
  it frame deltas. Adventurer/monster positions are continuous; rooms lock by depth against adventurers inside; excavation reveals seeded delving discoveries
  (`src/game/delving.ts`).
- **Progression modules** (`src/game/`): `story.ts` (the Concord storyline,
  67-mana discovery gate, Inspector-General Maud Vellum and the guild
  rules), `emission.ts` (mana emission driving party arrivals),
  `discovery.ts` (element/blueprint discovery gating combinations),
  `shapes.ts` (random room footprints), `plotDrops.ts` (the 30% lore
  drops), `statScreen.ts` (the read-only stat-screen model), `save.ts` +
  `settings.ts` (versioned save/settings/legacy persistence, comfort),
  `pacing.ts` (guidance, first-party guarantee, ambient beats, early
  economy), `partyRoles.ts` (roles, guild memory, countermeasures),
  `ecology.ts` (monster names/XP/evolution/hunger/nests/memorials),
  `reputation.ts` (standing, contracts, bribe/impress, tourists),
  `events.ts` (world-event scheduler + merchant), `endings.ts` (six
  endings + legacy traits), `village.ts` (surface village stages,
  seasons, day/night arrivals), `avatar.ts` (biome attunement
  interaction), `terrain.ts` (fire/water/ice/lava/spore simulation),
  `titles.ts` (epithets, achievements, adventurer letters),
  `nemesis.ts` (the returning rival), `possession.ts` (boss
  possession lock-in), `adventurer.ts` (playable adventurer mode),
  and `share.ts` (shareable dungeon links + challenge seeds);
  `src/net/` is the P2P protocol/peer layer. Dungeon levels (200 mana
  spent each), threat-matched parties, floors, and boss rooms live in
  the engine; `src/scene/overview.ts` is the zoom-out view and
  `src/scene/contract.ts` the scene layer's typed helpers over engine
  state (floors, footprints, drops, boss gate, dig calls).
- **Behavioral resonance** (`src/game/resonance.ts`): 26 hidden vectors
  across spatial, physical, object, and social families, fed by a pose
  sampler in the controls layer (head/camera position, gaze, height,
  movement, nearby things, dialogue state; desktop pan/mouse/keys map to
  the same sample). Bands — Latent, Noticed, Attuned, Resonant, Obsessed —
  bend storylet weights, delving and loot tables, passive mechanics,
  unlockable Core-power verbs, and endings. Accrual has soft diminishing
  returns and an AFK ceiling; decay cools toward a permanent scar floor.
  Top habits enter the AI context packet as `player_habit` facts, so NPCs
  react to them in-world. Feedback is diegetic only: motes, cracks,
  pebbles, runes, whispers — never a spreadsheet.

## Honest limitations

- Verified on desktop (typecheck, the vitest suite in `tests/`, production
  build, preview server, scene-document validation). **Not yet verified on physical Quest 2 hardware** — frame
  rate, controller feel, label readability, and head-pose resonance
  sampling (real crouch/jump/gaze) need an on-headset pass. Desktop
  resonance gaze is a mouse-position proxy.
- **VR controls need a fresh physical Quest retest after the editing/
  placard/arc fix**: ghost visibility, hover labels, wrist chip, wheel, grip
  combos, stat-screen stick paging, snap turn, and the comfort vignette
  are unit-tested as a pure input state machine and wired defensively,
  but wheel reach/readability, grip-combo feel, and A/X/B/Y/thumbstick
  behavior need an on-headset pass. Voice input depends on the browser's
  Web Speech API support; freeform typing is the desktop whisper box;
  save-file export/import is desktop-only (VR uses autosave + wheel
  Save).
- Narration is deterministic mock narration, generated locally; there is
  no external AI service or hosted backend.
- **Multiplayer has no TURN relay**: direct P2P only, so strict
  NAT/firewall pairs may fail to connect. Guest room footprints render
  as bounding rectangles. Voice needs a browser with the Web Speech API
  (Chrome/Edge/Quest Browser vary) and microphone permission; it is
  push-to-talk only.
- Desktop pan/zoom moves the player rig directly and may fight IWSDK
  locomotion/IWER on some setups; VR locomotion defaults do the heavy
  lifting in-headset.
- Balance is simulation-tuned, not playtested: role-based parties and
  reputation-scaled enforcement hit harder than the old parties (the
  enforcement-repel test needed a bigger garrison), and pacing, ecology,
  reputation, events, and endings numbers are first-pass. Lower floors
  stack beneath upper ones in the overview, so through-wall beacons and
  the focus-floor view do the readability work. Boss designation/stair
  are free and a boss room can be prepared before level 5 (the stair
  stays gated).
