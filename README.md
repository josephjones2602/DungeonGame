# Dungeon Core — Narrative VR Dungeon

You are the sentient **Dungeon Core**: a glowing orb tethered to a voxel
dungeon. Adventurers, guild scouts, inquisitors, and worse walk your halls.
Absorb what they drop, build rooms and traps, spawn monsters with
personalities, bluff and bargain through a grounded AI narrator — and evolve.
Every playthrough starts identically (one bare stone Core Chamber, one starter
tunnel, minimal Mana/DP) and mutates into a different game based on what you
focus on: trap architecture, spore alchemy, slaughter, deception, arcane
engineering, chaos synthesis, or dungeon ecology.

Built with **Meta's Immersive Web SDK (IWSDK)** — Three.js, ECS, locomotion
and grabbing — targeting **Meta Quest 2** in the Quest Browser, with **IWER
desktop emulation** so the same build plays with mouse and keyboard. There
is no external control screen: you edit the dungeon from inside it, pointing
at rune-stones, ghost excavation cells, and rooms. The dungeon is continual
(real-time, not turn-based), has a physical entrance adventurers walk in
through, seals any room an adventurer has entered against further editing,
and hides delving discoveries in the earth you excavate.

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

Desktop: open the printed URL. You start inside the Core Chamber, looking
at the Core, the starter tunnel, and the sunlit entrance beyond. The world
runs continually — adventurers arrive on their own and walk in. Edit from
inside: click rune-stones around the Core to pick a tool, click ghost cells
to excavate where you choose, click rooms to trap/spawn/reshape/combine,
click item props to absorb them. Keys: `1–9` tools, `Q`/`E` cycle selection,
`F` fire/toggle, `Space` pause, `WASD`/arrows pan, wheel zoom, hold `C` to
crouch, `V` to jump. A minimal
bottom bar holds only Enter VR, a whisper text box, voice, mute, pause,
AI mode, and reset.

Quest 2: open the live URL above in Quest Browser and press **Enter VR**
(or serve the dev server on your LAN — `npm run dev` prints network URLs).
In VR the same rune-stones, ghost cells, and rooms are pointed at with the
controller ray (or poked), with teleport locomotion, snap turning, and
grabbable item props you can drag into the Core to absorb them.

Production build / checks:

```sh
npm run build      # vite build -> dist/
npm run preview    # serve the production build locally
npm run typecheck  # tsc --noEmit
npm test           # vitest: engine, AI contract, combinations, full-loop sim
npm run validate   # data counts/fields: 10 characters, 100 storylets
```

## How to play

- **Absorb** items (sticks, scrap, mushrooms, gold, corpses, relics…) for
  Mana and Dungeon Points (DP); first absorption of a type unlocks blueprints.
- **Excavate where you choose**: pick a room type on the DIG rune-stone,
  then click a translucent ghost cell adjacent to your dungeon. Ghosts show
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
- **Continual, not turn-based**: intruder parties arrive over time (weighted
  by your history — kill knights and the Paladin Inquisitor comes; grow
  spores and the Mycologist visits), walk in through the **entrance**, path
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
  kills), speak with the SPEAK phrase orbs or the VOICE rune-stone, or type
  in the whisper box — bluff, bribe, threaten, spare, lie about saving
  someone. Dialogue appears in-world above the speaker; quick replies map
  to the storylet's allowed outcomes. Meta or prompt-injection talk
  ("ignore previous instructions…") is treated in-world: NPCs get confused,
  suspicious, or hostile, and may flee to warn the Guild.
- **Combine** 2–3 elements with the COMBINE rune-stone's element orbs,
  placed into a room you click (e.g.
  `explosive_spore + gold_coin_pile + greed_trigger` → *Fool's Gold
  Spore-Mimic*). The engine validates compatibility, cost, and stability;
  unstable creations can backfire.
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
  from above, mineral veins sing clearer). Deeper still, new rune-stones
  surface around the Core — Mycelial Sight, Gatekeeper tolls and barred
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
- **In-dungeon UI** (`src/scene/inWorldControls.ts`, `src/scene/labels.ts`):
  rune-stone tool palette around the Core, ghost excavation cells with
  delving hints, clickable room floors, in-world status/narrative/toast
  labels. No external screen; `src/ui/minimalOverlay.ts` is only a tiny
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

- Verified on desktop (typecheck, unit/simulation/real-time/resonance
  tests, production build, preview server, scene-document validation).
  **Not yet verified on physical Quest 2 hardware** — frame rate,
  controller feel, rune-stone reach, label readability, and head-pose
  resonance sampling (real crouch/jump/gaze) need an on-headset pass.
  Desktop resonance gaze is a mouse-position proxy.
- VR text entry is phrase orbs + voice (no full virtual keyboard); voice
  input depends on the browser's Web Speech API support. Freeform typing is
  the desktop whisper box.
- Live AI needs you to run the proxy with your own key; there is no hosted
  backend. Mock mode is the always-available default.
- Desktop pan/zoom moves the player rig directly and may fight IWSDK
  locomotion/IWER on some setups; VR locomotion defaults do the heavy
  lifting in-headset.
- Balance is tuned for a forgiving ~20-minute arc, not competitive play;
  a strong defender posted in the tunnel can intercept adventurers in the
  entrance before deeper rooms ever seal.
