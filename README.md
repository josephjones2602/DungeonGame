# Dungeon Core — Narrative VR Dungeon

You are the sentient **Dungeon Core**: a glowing heart tethered to a voxel
dungeon. Adventurers, guild scouts, inquisitors, and worse walk your halls.
Absorb what they drop, build rooms and traps, spawn monsters with
personalities, bluff and bargain through a grounded AI narrator — and evolve.
Every playthrough starts identically and bare: one empty Core Chamber, one
tunnel to the surface entrance, no items, 0 DP, and a small mana seed. From
there it mutates into a different game based on what you focus on: trap
architecture, spore alchemy, slaughter, deception, arcane engineering, chaos
synthesis, or dungeon ecology.

Built with **Meta's Immersive Web SDK (IWSDK)** — Three.js, ECS, locomotion
and grabbing — targeting **Meta Quest 2** in the Quest Browser, with **IWER
desktop emulation** so the same build plays with mouse and keyboard. There
is no external control screen and there are no clickable tool widgets: you
edit the dungeon from inside it, keyboard-first, pointing only to confirm
targets (ghost excavation cells, rooms, items). The one carving left beside
the Core is a rune tablet listing the keyboard controls. The dungeon is
continual (real-time, not turn-based), has a physical entrance adventurers
walk in through, seals any room an adventurer has entered against further
editing, and hides delving discoveries in the earth you excavate. There is
no arrival countdown: adventurers are drawn by your mana emission — the
brighter the Core glows, the sooner they come, and spending mana dims it.

## Play it live

**https://josephjones2602.github.io/DungeonGame/**

On a Quest: open that URL in Quest Browser and press **Enter VR**. It is
served over HTTPS (required for WebXR) from GitHub Pages, and every push to
`main` redeploys it via `.github/workflows/deploy-pages.yml`. The hosted
build uses the mock/offline AI by default, so it is fully playable with no
API key; live LLM mode needs the local proxy described below.

## Run it locally

Requires Node.js 20.19+ (22.12+ / 24 also fine).

```sh
npm install
npm run dev        # IWSDK dev server (HTTPS) + IWER emulator, opens a browser
```

Desktop: open the printed URL. You start inside the bare Core Chamber,
looking at the Core, the tunnel, and the sunlit entrance beyond, with the
carved rune tablet beside the pedestal listing every key. The world runs
continually — adventurers are drawn in by your mana glow and walk in
through the entrance. Edit from inside, keyboard-first (full map below):
`1–9` pick a tool, `Q`/`E` cycle its selection, click ghost cells to
excavate where you choose, click rooms to trap/spawn/reshape/combine/
promote, click item props to absorb them. A minimal bottom bar holds only
Enter VR, a whisper text box, voice, mute, pause, AI mode, and reset.

Quest 2: open the live URL above in Quest Browser and press **Enter VR**
(or serve the dev server on your LAN — `npm run dev` prints network URLs).
Quest has no keyboard, so in VR pointing still works with whichever tool
was last selected on desktop — controller ray (or poke) on ghost cells,
rooms, and items, teleport locomotion, snap turning, and grabbable item
props you can drag into the Core to absorb them — but tool switching,
selection cycling, combine picking, phrase choice, and resonant verbs
need a keyboard. There are no VR menus.

Production build / checks:

```sh
npm run build      # vite build -> dist/
npm run preview    # serve the production build locally
npm run typecheck  # tsc --noEmit
npm test           # vitest: engine, AI contract, combinations, full-loop sim
npm run validate   # data counts/fields: 10 characters, 100 storylets
```

## Controls (keyboard-first)

The carved rune tablet beside the Core lists exactly these bindings — both
are generated from `KEYMAP` in `src/scene/keymap.ts`, the single source of
truth. Pointing (mouse ray or VR controller ray) only confirms targets:
click a ghost cell to dig there, click a room to apply the current tool,
click an item to absorb it.

| Key | Action |
| --- | --- |
| `1` Dig | Click a ghost cell to excavate the selected room there |
| `2` Trap | Click a room to place/remove a trap (`Q`/`E` toggles place/remove) |
| `3` Spawn | Click a room to spawn the selected species there |
| `4` Reshape | Click an unsealed room to reshape it into the selected room type |
| `5` Combine | `Q`/`E` choose a discovered element, `Enter` adds it (up to 3; `Enter` on a full combo fires), `F` fires at the last pointed room or the Core chamber, or click a room to place it there |
| `6` Speak | `Q`/`E` choose a phrase, `Enter`/`F` whispers it |
| `7` Voice | `F` starts/stops listening (browser speech recognition) |
| `8` Pause | Pause/resume time (keeps the current tool) |
| `9` Promote | Click a room to promote its best monster, or `F` for the best overall |
| `Q` / `E` | Previous/next selection (room type, species, discovered element, phrase) |
| `F` | Fire/toggle: combine, speak, voice, promote |
| `Enter` | Confirm: add combo element, speak, or apply to the pointed room/ghost |
| `Space` | Pause/resume |
| `Backspace` | Remove the last pending combo element |
| `Esc` | Clear the pending combo / stop voice |
| Click | Point + click: ghost digs, room applies the tool, item absorbs |
| `WASD` / Arrows | Pan the desktop viewpoint (`Shift+WASD` pans faster) |
| Wheel | Zoom the desktop viewpoint |
| `C` (hold) | Crouch — the dungeon notices stillness |
| `V` | Jump — the dungeon notices bouncing |
| `Shift+1` | Mycelial Sight — see intruder footsteps |
| `Shift+2` | Gatekeeper — cycle the entrance threshold |
| `Shift+3` | Vertical Awareness — targets the last pointed room, else the Core chamber |
| `Shift+4` | Kinetic Shockwave — targets the last pointed room, else the Core chamber |
| `Shift+5` | Rock Kinship — the loose rocks answer |

Pressing the current tool's number key again cycles its selection (or
toggles voice / promotes the best monster). Locked or resting resonant
verbs answer with a whispered rejection. In VR, pointing/clicking and
grabbing work with the last-selected tool; everything in the table needs
a keyboard.

## How to play

- **Absorb** items (sticks, scrap, mushrooms, gold, corpses, relics…) for
  Mana and Dungeon Points (DP); absorbing, delving, and meeting intruders
  also teach you combine elements (see Combine below).
- **Excavate where you choose**: press `1` (Dig), `Q`/`E` to pick a room
  type, then click a translucent ghost cell adjacent to your dungeon. Ghosts show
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
- **Continual, not turn-based, and no arrival countdown**: intruder parties
  are drawn by your **mana emission** — stored mana, rooms, monsters, wealth,
  and combinations make the Core glow brighter (watch the light spill at the
  entrance), and a brighter dungeon is found sooner; spending mana dims the
  glow. Who comes is weighted by your history — kill knights and the Paladin
  Inquisitor comes; grow spores and the Mycologist visits. They walk in
  through the **entrance**, path
  through your actual layout toward loot or the Core, fight traps and
  monsters in real time, and flee back out the entrance with rumors. The
  kingdom's threat escalates; if intruders reach the Core, they damage it.
  You can act at any moment (Space pauses).
- **Sealed rooms**: the moment an adventurer enters a room, that room is
  sealed forever — red runes mark it, and you can no longer place/remove
  traps, spawn monsters, reshape it, or place combinations there. Plan your
  defenses before they arrive. Delving *outward* from a sealed room is still
  allowed (the new room is outside it), and talking, affinity verbs, and
  Core powers always work. The entrance itself can never be edited.
- **Talk**: when a storylet fires (on arrivals, discoveries, room seals,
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
  path. Endings emerge from your affinities, threat, and memory tags —
  Dread Citadel, Fungal Hive-Mind, Puppet-Master Empire, Ascendant Anomaly,
  Infamous Trickster's Maze, or a Shattered Core if they break you.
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

## Architecture: storylet skeleton, AI skin

The LLM never mutates game state directly.

- **Deterministic engine** (`src/game/engine.ts`) owns all state: Mana/DP,
  rooms, monsters, intruders, affinities, threat, memory tags. Seeded RNG;
  identical start every run.
- **Storylet engine** (`src/game/storyletEngine.ts`) checks conditions,
  cooldowns, and priority across **100 handcrafted storylets**
  (`src/data/storylets/`, 15/15/15/15/10/10/10/5/5 by category) and rolls
  weighted appearances for **10 characters** (`src/data/characters.json`)
  whose likelihood shifts with your affinities, rooms, kills, and memory tags.
- **Grounded AI** (`src/game/ai.ts`) receives a tight context packet
  (storylet, character persona, relevant facts, memory tags, your input) and
  must return strict JSON: narration, NPC dialogue, intent classification
  (one of the storylet's `allowed_outcomes`, or `CLARIFY`, or
  `OUT_OF_WORLD_VIOLATION`), and proposed state deltas. The engine validates
  and clamps every field before applying anything.
- **Mock/offline mode** (default) is a deterministic in-character narrator +
  intent classifier: the whole game is playable with no API key and no
  network.
- **Live mode**: toggle "Live AI" in the bottom bar. The browser calls a small
  Node proxy (`server/llm-proxy.mjs`) so the key never ships to the client:

  ```sh
  cp .env.example .env   # fill in LLM_API_KEY (never commit .env)
  npm run proxy          # http://localhost:8787, POST /api/narrative
  ```

  Any OpenAI-compatible chat endpoint works via `LLM_API_URL` / `LLM_MODEL`.
  If the proxy or model fails, the game silently falls back to mock mode.

- **Scene** (`src/scene/`): procedural voxel dungeon — canvas pixel-art
  textures with `NearestFilter`, `InstancedMesh` blocks, simple Lambert/basic
  materials, capped point lights, no dynamic shadows (Quest 2 budget).
  Voxel monsters/adventurers with chunky animation, flickering torches,
  glowing Core, mana motes, and fully procedural WebAudio cues (positional
  via `PannerNode`). No binary assets anywhere in the repo.
- **In-dungeon UI** (`src/scene/inWorldControls.ts`, `src/scene/keymap.ts`,
  `src/scene/labels.ts`): keyboard-first controls from a single `KEYMAP`
  source of truth, one carved rune tablet beside the Core listing every
  binding (active tool highlighted), ghost excavation cells with delving
  hints, clickable room floors, a small tool/selection label, and in-world
  status/narrative/toast labels. Mana emission drives the Core glow, motes,
  and entrance light spill diegetically. No external screen and no clickable
  tool widgets; `src/ui/minimalOverlay.ts` is only a tiny
  flat-page bar (Enter VR, whisper text, voice, mute, pause, AI mode,
  reset). Headline state is mirrored into an ECS component
  (`DungeonCoreState`) for IWSDK tooling.
- **Real-time engine**: `engine.tick(dt)` fixed-steps at 0.1s (seeded RNG,
  no wall clock), so the sim is deterministic and testable; rendering feeds
  it frame deltas. Adventurer/monster positions are continuous; rooms lock
  on first adventurer entry; excavation reveals seeded delving discoveries
  (`src/game/delving.ts`).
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

- Verified on desktop (typecheck, unit/simulation/real-time/resonance/
  controls tests, production build, preview server, scene-document
  validation). **Not yet verified on physical Quest 2 hardware** — frame
  rate, controller feel, tablet/label readability, and head-pose resonance
  sampling (real crouch/jump/gaze) need an on-headset pass. Desktop
  resonance gaze is a mouse-position proxy.
- **Quest has no keyboard**: in VR, pointing/clicking ghost cells, rooms,
  and items works with the last-selected tool, and items can be grabbed,
  but tool switching (`1–9`), selection cycling (`Q`/`E`), combine picking,
  phrase choice, pause, and resonant verbs (`Shift+1..5`) need a desktop
  keyboard. There are no VR menus. Voice input depends on the browser's
  Web Speech API support; freeform typing is the desktop whisper box.
- Live AI needs you to run the proxy with your own key; there is no hosted
  backend. Mock mode is the always-available default.
- Desktop pan/zoom moves the player rig directly and may fight IWSDK
  locomotion/IWER on some setups; VR locomotion defaults do the heavy
  lifting in-headset.
- Balance is tuned for a forgiving ~20-minute arc, not competitive play;
  a strong defender posted in the tunnel can intercept adventurers in the
  entrance before deeper rooms ever seal.
