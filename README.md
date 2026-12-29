# Dungeon Core — Narrative VR Dungeon

You are the sentient **Dungeon Core**: a glowing orb tethered to a voxel
dungeon. Adventurers, guild scouts, inquisitors, and worse walk your halls.
Absorb what they drop, build rooms and traps, spawn monsters with
personalities, bluff and bargain through a grounded AI narrator — and evolve.
Every playthrough starts identically (one bare stone Core Chamber, one starter
tunnel, minimal Mana/DP) and mutates into a different game based on what you
focus on: trap architecture, spore alchemy, slaughter, deception, arcane
engineering, chaos synthesis, or dungeon ecology.

Built with **Meta's Immersive Web SDK (IWSDK)** — Three.js, ECS, UIKitML
spatial UI, locomotion and grabbing — targeting **Meta Quest 2** in the Quest
Browser, with **IWER desktop emulation** so the same build plays with mouse
and keyboard.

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

Desktop: open the printed URL. The full game loop is playable in the HUD —
build, spawn, absorb, combine, advance turns, and talk to intruders with
freeform text, quick replies, or voice (Web Speech API where supported).
Drag to look around the voxel dungeon; click item props near the Core to
absorb them. `N` advances a turn when you are not typing.

Quest 2: open the live URL above in Quest Browser and press **Enter VR**
(or serve the dev server on your LAN — `npm run dev` prints network URLs). In VR you get controller-ray
interaction with the spatial control panel (advance turn, absorb, build trap,
spawn slime, quick replies, canned phrases), teleport locomotion with snap
turning, and grabbable item props you can drag into the Core to absorb them.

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
- **Build** corridors and themed rooms — mossy ruins, library, prison cells,
  fungal cavern, torchlit hall, treasure vault, trap room, spawner den,
  locked gate, alchemy lab, runic chamber. Some need blueprints or an
  awakened affinity.
- **Spawn monsters** (slime, skeleton, spider, goblin, mimic, spore priest,
  gargoyle, wraith). They have names, quirks, loyalty and fear; survivors earn
  deeds and can be **promoted to bosses** (evolved Stage 2 form).
- **Advance turns**: intruders arrive (weighted by your history — kill knights
  and the Paladin Inquisitor comes; grow spores and the Mycologist visits),
  traps and monsters fight them, survivors flee with rumors, and the kingdom's
  threat escalates. If intruders reach the Core, they damage it.
- **Talk**: when a storylet fires, type (or speak) what the Core says/does —
  bluff, bribe, threaten, spare, lie about saving someone. Quick replies map
  to the storylet's allowed outcomes. Meta or prompt-injection talk
  ("ignore previous instructions…") is treated in-world: NPCs get confused,
  suspicious, or hostile, and may flee to warn the Guild.
- **Combine** 2–3 elements in the combination terminal (e.g.
  `explosive_spore + gold_coin_pile + greed_trigger` → *Fool's Gold
  Spore-Mimic*). The engine validates compatibility, cost, and stability;
  unstable creations can backfire.
- **Evolve**: seven affinity meters track your focus. Crossing 30 awakens a
  path (new verbs/options); crossing 70 dominates and locks the opposing
  path. Endings emerge from your affinities, threat, and memory tags —
  Dread Citadel, Fungal Hive-Mind, Puppet-Master Empire, Ascendant Anomaly,
  Infamous Trickster's Maze, or a Shattered Core if they break you.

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
- **Live mode**: toggle "Live AI" in the HUD. The browser calls a small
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
- **UI**: full desktop HUD (`src/ui/desktopUi.ts`) plus an in-VR UIKitML
  panel (`public/ui/dungeon.uikitml`, wired in `src/ui/vrPanel.ts`).
  Headline state is mirrored into an ECS component (`DungeonCoreState`) for
  IWSDK tooling.

## Honest limitations

- Verified on desktop (typecheck, unit/simulation tests, production build,
  preview server). **Not yet verified on physical Quest 2 hardware** — frame
  rate, controller feel, and panel reach need an on-headset pass.
- VR text entry is quick replies + canned phrases (no full virtual keyboard);
  voice input depends on the browser's Web Speech API support.
- Live AI needs you to run the proxy with your own key; there is no hosted
  backend. Mock mode is the always-available default.
- Comfort options (teleport/smooth, snap turn) are exposed in the HUD and
  forwarded to the scene; IWSDK locomotion defaults do the heavy lifting.
- Balance is tuned for a forgiving 30–60 turn arc, not competitive play.
