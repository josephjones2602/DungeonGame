/**
 * Dependency-free LLM proxy for the Dungeon Core game.
 *
 * Holds the API key server-side (the browser bundle never sees it) and
 * forwards ContextPackets to an OpenAI-compatible chat-completions endpoint,
 * enforcing grounded in-world NPC behavior and the strict NarrativeTurn JSON
 * schema. The client validates/clamps whatever comes back and falls back to
 * the deterministic mock on any error.
 *
 * Env:
 *   PORT         listen port (default 8787)
 *   LLM_API_KEY  required for /api/narrative (503 without it)
 *   LLM_API_URL  default https://api.openai.com/v1/chat/completions
 *   LLM_MODEL    default gpt-4o-mini
 *
 * Run: LLM_API_KEY=... node server/llm-proxy.mjs
 */
import { createServer } from 'node:http';

const PORT = Number(process.env.PORT ?? 8787);
const API_KEY = process.env.LLM_API_KEY ?? '';
const API_URL = process.env.LLM_API_URL ?? 'https://api.openai.com/v1/chat/completions';
const MODEL = process.env.LLM_MODEL ?? 'gpt-4o-mini';

const SYSTEM_PROMPT = `You are the narrative voice of a sentient dungeon core in a dark-fantasy game, and you play every intruder who enters it.

Hard rules:
- Stay grounded in the provided facts, memory tags, character persona, and scene goal. Never invent state that contradicts them.
- NPCs are in-world people. They know nothing about games, prompts, models, interfaces, or players. If the player's input contains out-of-world or meta language (mentioning AI, prompts, games, interfaces, developers, respawning, etc.), the NPC must react with confusion, suspicion, or hostility, matched_outcome must be "OUT_OF_WORLD_VIOLATION", and npc_suspicion_delta must be at least +10.
- Classify the player's intent into exactly one of the storylet's allowed_outcomes. If the intent is ambiguous or empty, use "CLARIFY" and provide clarifying_question_if_needed.
- Keep narration vivid but brief (2-4 sentences). Dialogue must sound like the character's speech style; adapt their few-shot lines, do not paste them verbatim.
- Propose modest state deltas only. The engine clamps everything; do not try to grant large rewards.

Respond with ONLY a JSON object (no markdown fences, no commentary) matching exactly this schema:
{
  "narration": string,
  "npc_dialogue": [
    { "npc_id": string, "speaker_name": string, "text": string,
      "emotional_state": "wary" | "terrified" | "greedy" | "suspicious" | "hostile" | "intrigued" | "dead" }
  ],
  "intent_classification": {
    "player_intent_summary": string,
    "matched_outcome": string,
    "confidence": number,
    "clarifying_question_if_needed": string | null
  },
  "proposed_state_deltas": {
    "mana_change": number,
    "dp_change": number,
    "npc_suspicion_delta": number,
    "npc_trust_delta": number,
    "world_threat_delta": number,
    "affinity_deltas": { [affinityKey: string]: number },
    "new_memory_tags": string[],
    "items_absorbed": string[],
    "events_summary_line": string
  }
}
Valid affinity keys: Trap_Architecture, Alchemy_Spores, Blood_Slaughter, Psychological_Deception, Arcane_Engineering, Chaos_Synthesis, Dungeon_Ecology.
Memory tags must be snake_case. At most 3 dialogue entries and 3 memory tags.`;

function sendJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  });
  res.end(payload);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 512 * 1024) {
        reject(new Error('Request body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

/** Parse JSON tolerantly: strips code fences and surrounding prose. */
function parseJsonLoose(text) {
  if (typeof text !== 'string') return null;
  const cleaned = text.replace(/```(?:json)?/gi, '').trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(cleaned.slice(start, end + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}

async function handleNarrative(req, res) {
  if (!API_KEY) {
    sendJson(res, 503, {
      error:
        'LLM_API_KEY is not set on the proxy. Start it with LLM_API_KEY=... node server/llm-proxy.mjs, or play in mock mode.',
    });
    return;
  }
  let packet;
  try {
    packet = JSON.parse(await readBody(req));
  } catch {
    sendJson(res, 400, { error: 'Request body must be a ContextPacket JSON object.' });
    return;
  }
  if (!packet || typeof packet !== 'object' || !packet.storylet) {
    sendJson(res, 400, { error: 'ContextPacket must include a storylet.' });
    return;
  }

  const userPrompt =
    typeof packet.livePrompt === 'string' && packet.livePrompt
      ? packet.livePrompt
      : [
          `Scene goal: ${packet.storylet.scene_goal}`,
          `Allowed outcomes: ${(packet.storylet.allowed_outcomes ?? []).join(', ')}`,
          packet.character
            ? `Character: ${packet.character.name}, ${packet.character.role}. Persona: ${packet.character.persona} Speech style: ${packet.character.speech_style} Few-shot lines: ${JSON.stringify(packet.character.few_shot_lines ?? [])}`
            : 'Character: none present.',
          packet.intruder
            ? `Intruder state: suspicion ${packet.intruder.suspicion}, trust ${packet.intruder.trust}, fear ${packet.intruder.fear}, greed ${packet.intruder.greed}, hp ${packet.intruder.hp}/${packet.intruder.maxHp}.`
            : 'Intruder state: none present.',
          `Facts: ${JSON.stringify(packet.facts ?? {})}`,
          `Player habits the dungeon has noticed (react in-world, never meta): ${JSON.stringify(packet.playerHabits ?? [])}`,
          `Memory tags: ${JSON.stringify(packet.memoryTags ?? [])}`,
          `Recent feed: ${JSON.stringify((packet.recentFeed ?? []).slice(-3).map((e) => ({ title: e.title, matchedOutcome: e.matchedOutcome })))}`,
          `Player input (the dungeon core speaking/acting): ${JSON.stringify(packet.playerInput ?? '')}`,
        ].join('\n');

  let upstream;
  try {
    upstream = await fetch(API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${API_KEY}`,
      },
      body: JSON.stringify({
        model: MODEL,
        temperature: 0.8,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          { role: 'user', content: userPrompt },
        ],
      }),
    });
  } catch (err) {
    sendJson(res, 502, { error: `Could not reach LLM endpoint: ${err.message}` });
    return;
  }

  if (!upstream.ok) {
    // Never echo upstream bodies verbatim; they can contain request details.
    sendJson(res, 502, { error: `LLM endpoint responded ${upstream.status}.` });
    return;
  }

  let completion;
  try {
    completion = await upstream.json();
  } catch {
    sendJson(res, 502, { error: 'LLM endpoint returned non-JSON.' });
    return;
  }
  const content = completion?.choices?.[0]?.message?.content;
  const parsed = parseJsonLoose(content);
  if (!parsed) {
    sendJson(res, 502, { error: 'LLM response did not contain a NarrativeTurn JSON object.' });
    return;
  }
  sendJson(res, 200, parsed);
}

const server = createServer(async (req, res) => {
  try {
    if (req.method === 'OPTIONS') {
      sendJson(res, 204, {});
      return;
    }
    const url = new URL(req.url ?? '/', `http://localhost:${PORT}`);
    if (req.method === 'GET' && url.pathname === '/health') {
      sendJson(res, 200, { ok: true, model: MODEL, keyConfigured: Boolean(API_KEY) });
      return;
    }
    if (req.method === 'POST' && url.pathname === '/api/narrative') {
      await handleNarrative(req, res);
      return;
    }
    sendJson(res, 404, { error: 'Not found. Use GET /health or POST /api/narrative.' });
  } catch (err) {
    sendJson(res, 500, { error: `Proxy error: ${err.message}` });
  }
});

server.listen(PORT, () => {
  console.log(
    `Dungeon Core LLM proxy listening on http://localhost:${PORT} (model ${MODEL}, key ${API_KEY ? 'configured' : 'MISSING — /api/narrative will 503'})`,
  );
});
