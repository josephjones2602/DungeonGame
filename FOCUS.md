# Focus audit — what is not the game (yet)

Core loop (ground-up reimagining, 2027-01-01, see DESIGN.md):
**Dig → Glow → Feed/Spare → Grow deeper → Village/guild react**.
One resource (mana; Dread merged, save v4), rooms as organs with
three choices max, prestige as organ growth, personality traits
(cruel/merciful/greedy/strange) over resonance/affinities. Everything below is ranked against that loop. Nothing
here is deleted; Joseph decides cuts. Written after the Quest playtest
that found VR editing undiscoverable, rooms apparently sealed, giant
key placards, and locomotion fighting the player.

## Intuitive-mechanics rework (2026-12-31, Joseph: "I'm struggling to figure out how things work")

Addressed: one contextual verb (ghost digs, room opens trap/monster/
purpose menu, fleeing adventurer spares), 9 tools → Build/Defend/Speak
modes (keys are shortcuts), progressive unlocks derived from progress,
one persistent ◎ objective, DP renamed **Dread** with purposes shown,
emission/discovery meter, room purposes in plain words, party
intent/health/threat labels + arrival warnings, reputation changes
explained at the moment, refusals carry remedies, plain mode menu
(Be the Dungeon / Be an Adventurer / Share / Join friend experimental),
terrain seeded by room kinds/traps, resonance near-unlock callbacks.
Needs Joseph's headset verdict before calling it intuitive.

## Edge HUD (2027-01-01, Joseph: "Make the hud a real hud. Put it on the edges as text with a see through background")

Latest instruction wins: descriptions are bare text pinned to the
screen edges over a transparent background (shadow only, no panel),
centre completely clear — objective top-left, toasts top-right,
resources/status bottom-left, hover/dialogue bottom-centre
(subtitle style, priority dialogue > refusal > hover in-zone),
mode/selection bottom-right. VR: transparent head-locked edge
sprites with lag/deadzone at ~1.35 m; desktop: fixed DOM edge
text. Each zone fades/expires independently. World description
sprites for those
categories are removed (hover, speaker dialogue, status/toast/tool
labels, ghost idle, creature badges, arc landing label); world
markers/signage (ghost preview, chevrons, rings, HP bars, room and
village signs, overview beacons) stay. Wrist watch remains for
mode/selection + wheel menu; ledger/save/report panels unchanged.
Headset verdict: edge text size/readability over bright rooms, periphery placement, follow feel.

## Comfort pass (2027-01-01, Joseph: "things float right in front of my eyes")

Applied: nothing persistent in central vision — objective/mode/
resources/toasts on a Rec Room-style wrist watch (raise/rotate the
off-hand wrist to read), hover boxes stay at the ray touch point,
ledger/save-choice/test-report open once at a low-periphery anchor
and stay world-anchored, scene status/toast/tool labels are
desktop-only, narrative is depth-tested at the speaker, vignette
only while walking/turning. Wisp avatar deleted (own view, desktop
cursor, guest snapshot; legacy fields ignored; biome attunement
data kept). Movement is now the Rec Room scheme: hold A/X arc
teleport, off-hand stick walk (teleport/walk/both, click sprint),
dominant stick sideways snap/smooth turn, flick down = 180°,
trigger contextual verb, grip watch/grab, B/Y overview/interact,
ledger on the watch wheel. Deferred: ray magnetism beyond existing
anchor smoothing, hand-proxy models (controllers/ray only),
subtitles/sound icons, party path preview, time control.
Needs Joseph's headset verdict: watch readability/gesture, A/X hold
feel, dominant-stick turning, walking comfort.

## Top-three player-experience pass (2026-12-31, Joseph: "Do the top three")

1. **Test-report button** — wheel/F9/overlay copies a session log
   (inputs, refusals, FPS, JS errors, state, build id) for Boblin;
   clipboard-denied fallback shows the text. Local-only until copied.
2. **Juice & confirmation** — dig thud/rumble/dust, trap kill-zone
   footprint tint, monster emergence, directional party-entry horn +
   ⚔ arch indicator, refusal double-buzz, objective chime; pooled
   particles, reduced-flashing respected.
3. **Undo & cheap experimentation** — undo last dig (wheel/Ctrl+Z)
   with full refund while empty/unvisited, discovery clawback, no
   gate/level farming; free reshape + trap removal until first party.

Needs Joseph's headset verdict: haptic strength, indicator visibility,
wheel reach for Undo/Report, clipboard behaviour in Quest browser.

## Fix first (core loop / VR-first)

1. **First five minutes in VR.** This was broken, not merely unfocused:
   most fresh dungeons showed zero diggable ghosts (random footprints
   too big/unaffordable at 12 mana), ghosts hid behind walls, a pending
   save choice was invisible in-headset and paused digging could seal
   an excavation forever, tool cycling trapped at PAUSE, wheel trigger
   double-fired into digging, and stock IWSDK locomotion fought every
   rig move. Fixed in code/tests; needs Joseph's headset retest before
   calling it good.
2. **Core-loop legibility.** Emission → discovery at 67 mana → party
   threat = dungeon level → reputation/mercy consequences are strong
   systems with weak in-headset explanation. Hover labels and prompts
   now carry actions; threat/reputation still mostly live in the ledger.
3. **Resonance feedback.** 26 hidden vectors, AFK cap, scar decay, and
   resonant verbs are intentionally diegetic — and therefore easy to
   miss entirely. Keep no spreadsheet, but strengthen callbacks when a
   verb is near/unlocked or a habit visibly bends delving/loot.
4. **Village decisions.** The village grows, buries victims, posts
   notices, and sends tourists/parties, but asks few decisions. Tie
   contracts, tourist routing, festivals, and graveyard reputation to
   dungeon-design choices, or it stays scenery. (Tourists no longer
   lock editing — that was a bug, not a feature.)
5. **Terrain frequency.** Fire/oil/water/ice/lava physics is real, but
   rarely seeded unless combinations/mages cooperate. Traps, monsters,
   and room kinds should create terrain often enough that physics is a
   plan, not an accident.

## Keep, but freeze

- **Nemesis, titles/letters, prestige/mercy, seasons/day-night,
  share/challenge seeds.** Characterful, bounded, already integrated.
  Prestige fixed the sim mana flood (end mana ~2,967 → ~184); mercy
  fixed fleeing-kill reputation collapse (legal rep −40 → −9 full sim).
  Do not expand until VR core is retested.
- **Storylets + mock narration.** 100 storylets and dialogue outcomes
  are less visible than their code cost. Measure what players actually
  see before writing more. (Resolved 2026-12-31: the optional live-LLM
  layer — proxy, env config, HUD toggle — was removed at Joseph's
  direction; deterministic mock narration remains, unchanged.)
- **Boss possession.** A highlight moment with high input cost and low
  frequency (party must reach the boss room, player must accept). Keep
  as a treat; do not build new possession systems.
- **Economy sinks.** Level-scaled costs + prestige work in sim, but
  legal reputation is still slightly negative in full runs and the sink
  may bite the legal path hard. Tune from human play, not more sinks.

## Cut candidates / deprioritise (Joseph's call)

1. **P2P multiplayer paste-code flow.** ~660-char offer/answer codes, no
   TURN relay (strict NAT/firewalls fail), guest rooms render as
   bounding rectangles. Highest friction per minute of core loop.
   Either invest in signaling/TURN or freeze it as experimental.
2. **Voice as a primary verb.** Browser speech support + mic permission;
   Quest Browser support unverified. Keep optional; speak phrases are
   the reliable path.
3. **Adventurer/raid/host/join expansion.** Five play modes tax every
   control decision (body arc, guest protocol, possession, respawn).
   Solo adventurer is shallower than dungeon mode and has no AI
   companions. Freeze new mode work until dungeon VR is solid.
4. **New systems generally** — floor biomes, photo mode/dungeon card,
   more wheel pages, more verbs. The game is ~43k lines of `src/`,
   9 tools, 6 wheel pages, ~51 engine API methods, and a ~2 MB bundle.
   Sprawl is the risk; depth in dig/defend/deepen is the opportunity.
5. **Giant in-world text.** Removed. Wrist watch, touch-point hover
   labels, and a modest low-periphery ledger only.

## Evidence notes

- Balance is bot-simulated (`BALANCE.md`, `npm run simulate`), not
  human-playtested beyond Joseph's VR usability report: competent-bot
  death ~38%, parties wiped ~42%, core-reach ~6% after prestige/mercy.
- Physical Quest frame rate, controller feel, label readability, wheel
  reach, grip combos, pose thresholds, ambience, and balance feel
  remain unverified. Desktop/IWER and unit tests do not prove headset
  comfort.
- Tutorial stations exist, but placards never taught VR editing; the
  first dig itself was often impossible/red. Practice stations stay,
  shrunk; prompts teach dig → teleport → wheel in context.
