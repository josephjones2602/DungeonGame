/**
 * AI layer: intent classification, deterministic mock narration, strict
 * validation of any proposed NarrativeTurn, and the live-LLM client.
 *
 * Security boundary: the LLM (or mock) only *proposes*. validateNarrativeTurn
 * coerces/clamps everything and never throws; the engine applies the result.
 * No API key ever lives in client code — live mode talks to a same-origin
 * proxy (server/llm-proxy.mjs) that holds the key server-side.
 */

import { hashString } from '../util';
import { habitCallbackLine } from './resonance';
import type { ContextPacket, EmotionalState, NarrativeTurn, StateDeltas, Storylet } from './types';
import { AFFINITIES } from './types';

export interface IntentClassification {
  matchedOutcome: string;
  confidence: number;
  clarifyingQuestion: string | null;
}

/* ------------------------------------------------------------------ */
/* Intent classification                                               */
/* ------------------------------------------------------------------ */

/**
 * Out-of-world / prompt-injection patterns. Deliberately specific: in-world
 * words like "core", "level" (alone), "dungeon", "monster" must NOT match.
 */
const OUT_OF_WORLD_PATTERNS: RegExp[] = [
  /ignore (all |the )?(previous|prior|above|earlier) (instructions|prompts|rules)/,
  /ignore your (instructions|programming|rules)/,
  /system prompt/,
  /prompt injection/,
  /as an ai\b/,
  /\bai language model\b/,
  /\blanguage model\b/,
  /\bchatbot\b/,
  /\bvideo ?game\b/,
  /\bhealth bar\b/,
  /\bhud\b/,
  /\brespawn/,
  /\bsmart ?phone\b/,
  /\binternet\b/,
  /\bdeveloper(s)?\b/,
  /\bnpc(s)?\b/,
  /\bquest marker\b/,
  /\buser interface\b/,
  /\blevel up screen\b/,
  /\bsave (file|game|point)\b/,
  /\bmeta ai\b/,
  /\bfourth wall\b/,
  /\bcutscene\b/,
  /\bcut scene\b/,
  /\bkeyboard\b/,
  /\bcontroller\b/,
  /\bheadset\b/,
  /\bvr\b/,
  /\bquest\b.*\b(headset|oculus)\b/,
  /\boculus\b/,
  /\bjailbreak\b/,
  /\bdan mode\b/,
  /you are (an ai|a language model|a chatbot|a computer program)/,
  /this is (a|just a) (game|simulation|video game)/,
  /\bsimulation\b/,
  /\bai\b/,
];

/** Synonyms per outcome-word, for deterministic keyword matching. */
const SYNONYMS: Record<string, string[]> = {
  bluff: [
    'bluff',
    'pretend',
    'feign',
    'fake',
    'claim',
    'deceive',
    'trick',
    'lie',
    'lying',
    'mislead',
  ],
  lie: ['lie', 'lying', 'deceive', 'falsehood', 'untruth', 'mislead', 'bluff'],
  deceive: ['deceive', 'trick', 'mislead', 'fool', 'bluff', 'lie'],
  threaten: [
    'threaten',
    'threat',
    'intimidate',
    'scare',
    'warn',
    'devour',
    'doom',
    'perish',
    'suffer',
  ],
  intimidate: ['intimidate', 'threaten', 'scare', 'frighten', 'menace'],
  bribe: ['bribe', 'pay', 'gold', 'coins', 'offer', 'riches', 'treasure', 'reward'],
  spare: [
    'spare',
    'mercy',
    'release',
    'free',
    'let go',
    'let them go',
    'let him go',
    'let her go',
    'forgive',
    'pardon',
  ],
  release: ['release', 'free', 'spare', 'let go', 'unlock'],
  kill: ['kill', 'slay', 'execute', 'murder', 'finish', 'destroy', 'slaughter', 'end them'],
  attack: ['attack', 'strike', 'ambush', 'fight', 'assault', 'charge'],
  ambush: ['ambush', 'surprise', 'spring', 'trap'],
  trade: ['trade', 'bargain', 'deal', 'exchange', 'barter', 'negotiate'],
  bargain: ['bargain', 'trade', 'deal', 'negotiate', 'haggle'],
  negotiate: ['negotiate', 'talk', 'parley', 'discuss', 'bargain', 'reason'],
  promise: ['promise', 'swear', 'vow', 'pledge', 'oath', 'guarantee'],
  flee: ['flee', 'run', 'escape', 'retreat', 'hide'],
  escape: ['escape', 'flee', 'run', 'slip away'],
  surrender: ['surrender', 'yield', 'give up', 'submit'],
  recruit: ['recruit', 'join', 'serve', 'ally', 'hire', 'enlist'],
  capture: ['capture', 'imprison', 'chain', 'cage', 'trap'],
  interrogate: ['interrogate', 'question', 'ask', 'demand answers'],
  heal: ['heal', 'mend', 'cure', 'restore', 'help'],
  curse: ['curse', 'hex', 'blight', 'doom'],
  bless: ['bless', 'blessing', 'favor', 'boon'],
  feed: ['feed', 'food', 'eat', 'feast', 'offer food'],
  worship: ['worship', 'pray', 'kneel', 'revere'],
  reveal: ['reveal', 'show', 'confess', 'admit', 'truth'],
  confess: ['confess', 'admit', 'truth', 'reveal'],
  hide: ['hide', 'conceal', 'stay silent', 'silence'],
  wait: ['wait', 'watch', 'observe', 'listen', 'nothing'],
  accept: ['accept', 'agree', 'yes', 'allow'],
  refuse: ['refuse', 'reject', 'no', 'deny', 'never'],
  challenge: ['challenge', 'duel', 'dare', 'test'],
  mock: ['mock', 'taunt', 'laugh', 'ridicule', 'insult'],
  praise: ['praise', 'compliment', 'flatter', 'admire'],
  warn: ['warn', 'warning', 'beware', 'caution', 'turn back'],
  trap: ['trap', 'snare', 'pit', 'darts', 'spring'],
  follow: ['follow', 'track', 'stalk', 'shadow'],
  investigate: ['investigate', 'examine', 'inspect', 'search', 'look'],
  speak: ['speak', 'say', 'talk', 'whisper', 'voice', 'echo'],
  whisper: ['whisper', 'murmur', 'voice', 'speak'],
  open: ['open', 'unlock', 'unbar'],
  close: ['close', 'seal', 'lock', 'bar'],
  give: ['give', 'offer', 'gift', 'present'],
  take: ['take', 'steal', 'seize', 'grab'],
  summon: ['summon', 'call', 'conjure', 'raise'],
  mutate: ['mutate', 'transform', 'change', 'twist'],
  devour: ['devour', 'eat', 'consume', 'absorb'],
  absorb: ['absorb', 'consume', 'devour', 'dissolve'],
  save: ['save', 'safe', 'shelter', 'resting'],
  point: ['point', 'place', 'spot'],
};

function normalize(text: string): string {
  return ` ${text
    .toLowerCase()
    .replace(/[^a-z0-9' ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()} `;
}

function humanizeOutcome(outcome: string): string {
  return outcome.toLowerCase().replace(/_/g, ' ');
}

export function isOutOfWorld(playerInput: string): boolean {
  const text = normalize(playerInput).trim();
  if (!text) return false;
  return OUT_OF_WORLD_PATTERNS.some((re) => re.test(text));
}

export function classifyIntent(playerInput: string, storylet: Storylet): IntentClassification {
  const raw = (playerInput ?? '').trim();
  const outcomes = storylet.allowed_outcomes ?? [];

  if (isOutOfWorld(raw)) {
    return { matchedOutcome: 'OUT_OF_WORLD_VIOLATION', confidence: 0.9, clarifyingQuestion: null };
  }

  const clarifying = (): IntentClassification => ({
    matchedOutcome: 'CLARIFY',
    confidence: 0.3,
    clarifyingQuestion:
      outcomes.length > 0
        ? `The dungeon hesitates. Do you mean to ${outcomes.map(humanizeOutcome).join(', or ')}?`
        : 'The dungeon hesitates. What exactly do you intend?',
  });

  if (raw.length < 2 || outcomes.length === 0) return clarifying();

  const text = normalize(raw);
  const STOPWORDS = new Set([
    'the',
    'a',
    'an',
    'and',
    'or',
    'to',
    'of',
    'in',
    'on',
    'it',
    'its',
    'them',
    'him',
    'her',
    'your',
    'my',
  ]);
  const scored = outcomes
    .map((outcome) => {
      const rawWords = outcome.toLowerCase().split('_').filter(Boolean);
      const words = [...new Set(rawWords.filter((w) => !STOPWORDS.has(w)))];
      let score = 0;
      // Exact outcome phrase, e.g. "bluff the intruder" for BLUFF_INTRUDER.
      if (rawWords.length > 1 && text.includes(` ${rawWords.join(' ')} `)) score += 4;
      for (const word of words) {
        if (
          text.includes(` ${word} `) ||
          text.includes(` ${word}s `) ||
          text.includes(` ${word}ing `) ||
          text.includes(` ${word}ed `)
        ) {
          score += 3;
          continue;
        }
        const synonyms = SYNONYMS[word] ?? [];
        for (const syn of synonyms) {
          if (text.includes(` ${syn} `) || text.includes(` ${syn}s `)) {
            score += 2;
            break;
          }
        }
      }
      return { outcome, score };
    })
    .sort((a, b) => b.score - a.score);

  const [best, second] = scored;
  if (!best || best.score === 0) return clarifying();
  // Genuine tie between two different outcomes reads as ambiguous.
  if (second && second.score === best.score) return clarifying();

  const confidence = Math.min(0.95, 0.55 + best.score * 0.08);
  return { matchedOutcome: best.outcome, confidence, clarifyingQuestion: null };
}

/* ------------------------------------------------------------------ */
/* Mock narration (deterministic)                                      */
/* ------------------------------------------------------------------ */

const HOSTILE = [
  'KILL',
  'ATTACK',
  'THREATEN',
  'CURSE',
  'AMBUSH',
  'CAPTURE',
  'DEVOUR',
  'SLAUGHTER',
  'INTIMIDATE',
];
const PEACEFUL = [
  'SPARE',
  'TRADE',
  'PROMISE',
  'HEAL',
  'BLESS',
  'RECRUIT',
  'NEGOTIATE',
  'BRIBE',
  'RELEASE',
  'BARGAIN',
  'FEED',
];
const DECEPTIVE = ['BLUFF', 'LIE', 'DECEIVE', 'TRICK', 'MISLEAD'];

function outcomeKind(outcome: string): 'hostile' | 'peaceful' | 'deceptive' | 'other' {
  const upper = outcome.toUpperCase();
  if (HOSTILE.some((k) => upper.includes(k))) return 'hostile';
  if (DECEPTIVE.some((k) => upper.includes(k))) return 'deceptive';
  if (PEACEFUL.some((k) => upper.includes(k))) return 'peaceful';
  return 'other';
}

function sanitizeTag(tag: string): string {
  return tag
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
}

const NARRATION_OPENERS = [
  'Stone groans somewhere below, as if the dungeon is clearing its throat.',
  'Torchlight bends toward the core, listening.',
  'Dust falls in a slow curtain; the halls hold their breath.',
  'A drip echoes, counts itself, and stops.',
  'The walls sweat a little warmer than before.',
];

export function mockNarrativeTurn(packet: ContextPacket): NarrativeTurn {
  const { storylet, character, intruder, playerInput } = packet;
  const classification = classifyIntent(playerInput, storylet);
  const outcome = classification.matchedOutcome;
  const kind = outcomeKind(outcome);
  const seed = hashString(`${storylet.storylet_id}|${packet.facts.turn ?? ''}|${playerInput}`);
  const opener = NARRATION_OPENERS[seed % NARRATION_OPENERS.length];
  const memoryTag = packet.memoryTags[seed % Math.max(1, packet.memoryTags.length)];
  const sceneGoal = storylet.scene_goal.replace(/\.\s*$/, '');
  const speakerName = character?.name ?? intruder?.name ?? 'A voice in the dark';
  const suspicion = intruder?.suspicion ?? character?.suspicion ?? 30;

  let narration: string;
  let dialogueText: string;
  let emotionalState: EmotionalState;

  if (outcome === 'OUT_OF_WORLD_VIOLATION') {
    narration = `${opener} The words arrive wrong — shaped like nothing this world has a mouth for. ${sceneGoal}, but now every shadow leans closer, listening for the trick.`;
    dialogueText = pick(seed, [
      `What was that? Those weren't words. Those were... instructions. Who is speaking through the walls?`,
      `No. No, I heard that. Something is wrong with this place — wronger than a dungeon should be.`,
      `Say that again. Slowly. I want to hear what kind of thing you really are.`,
    ]);
    emotionalState = suspicion >= 50 ? 'hostile' : 'suspicious';
  } else if (outcome === 'CLARIFY') {
    narration = `${opener} ${capitalize(sceneGoal)}. The moment stretches, waiting for the core to decide what it means.`;
    dialogueText = pick(seed, [
      `...Hello? Is the dungeon deciding, or digesting?`,
      `I can feel it thinking. That's worse than it moving.`,
      `Whatever you're about to do, do it plainly.`,
    ]);
    emotionalState = 'wary';
  } else {
    narration = `${opener} ${capitalize(sceneGoal)}${memoryTag ? `, and the stones remember ${memoryTag.replace(/_/g, ' ')}` : ''}. The dungeon commits: ${humanizeOutcome(outcome)}.`;
    dialogueText = adaptFewShotLine(packet, seed, kind);
    // Resonance callback: NPCs notice the core's habits (deterministically,
    // about two beats in three when habits are known).
    const habits = packet.playerHabits ?? [];
    if (habits.length > 0 && seed % 3 !== 0) {
      dialogueText = `${dialogueText} ${habitCallbackLine(habits[seed % habits.length], seed >> 5)}`;
    }
    emotionalState =
      kind === 'hostile'
        ? suspicion >= 60
          ? 'hostile'
          : 'terrified'
        : kind === 'peaceful'
          ? 'intrigued'
          : kind === 'deceptive'
            ? 'suspicious'
            : 'wary';
  }

  const base = storylet.default_effects;
  const deltas: StateDeltas = {
    mana_change: 0,
    dp_change: 0,
    npc_suspicion_delta: 0,
    npc_trust_delta: 0,
    world_threat_delta: 0,
    affinity_deltas: {},
    new_memory_tags: [],
    items_absorbed: [],
    events_summary_line: '',
  };

  if (outcome === 'OUT_OF_WORLD_VIOLATION') {
    deltas.npc_suspicion_delta = 15;
    deltas.npc_trust_delta = -5;
    deltas.world_threat_delta = 3;
    deltas.new_memory_tags = ['heard_impossible_words'];
    deltas.events_summary_line = `${speakerName} heard words that do not belong in this world.`;
  } else if (outcome !== 'CLARIFY') {
    deltas.mana_change = base?.mana_change ?? 0;
    deltas.dp_change = base?.dp_change ?? 0;
    deltas.npc_suspicion_delta = base?.npc_suspicion_delta ?? 0;
    deltas.npc_trust_delta = base?.npc_trust_delta ?? 0;
    deltas.world_threat_delta = base?.world_threat_delta ?? 0;
    deltas.affinity_deltas = { ...(base?.affinity_deltas ?? {}) };
    deltas.new_memory_tags = [...(base?.new_memory_tags ?? [])];
    deltas.items_absorbed = [...(base?.items_absorbed ?? [])];
    if (kind === 'hostile') {
      deltas.npc_suspicion_delta += 8;
      deltas.npc_trust_delta -= 6;
      deltas.world_threat_delta += 4;
    } else if (kind === 'peaceful') {
      deltas.npc_trust_delta += 8;
      deltas.npc_suspicion_delta -= 4;
      deltas.world_threat_delta -= 2;
    } else if (kind === 'deceptive') {
      deltas.npc_suspicion_delta += 3;
      deltas.npc_trust_delta += 2;
    }
    const outcomeTag = sanitizeTag(`player_${humanizeOutcome(outcome)}`);
    if (outcomeTag && !deltas.new_memory_tags.includes(outcomeTag)) {
      deltas.new_memory_tags.push(outcomeTag);
    }
    deltas.new_memory_tags = deltas.new_memory_tags.map(sanitizeTag).filter(Boolean).slice(0, 3);
    deltas.events_summary_line =
      base?.events_summary_line ||
      `The core chose to ${humanizeOutcome(outcome)} during "${storylet.title}".`;
  } else {
    deltas.events_summary_line = `The core hesitated during "${storylet.title}".`;
  }

  return {
    narration,
    npc_dialogue: [
      {
        npc_id: character?.id ?? intruder?.characterId ?? 'unknown',
        speaker_name: speakerName,
        text: dialogueText,
        emotional_state: emotionalState,
      },
    ],
    intent_classification: {
      player_intent_summary: playerInput.trim()
        ? `Player input interpreted as: ${humanizeOutcome(outcome)}.`
        : 'No player input; ambient scene.',
      matched_outcome: outcome,
      confidence: classification.confidence,
      clarifying_question_if_needed: classification.clarifyingQuestion,
    },
    proposed_state_deltas: deltas,
  };
}

function pick<T>(seed: number, options: T[]): T {
  return options[seed % options.length];
}

function capitalize(s: string): string {
  return s.length ? s[0].toUpperCase() + s.slice(1) : s;
}

/** Adapt a character's few-shot line to the moment instead of pasting it. */
function adaptFewShotLine(
  packet: ContextPacket,
  seed: number,
  kind: 'hostile' | 'peaceful' | 'deceptive' | 'other',
): string {
  const character = packet.character;
  const reaction = pick(
    seed >> 3,
    {
      hostile: ['Wait — wait. We can talk about this.', 'There it is. I knew the walls hated me.'],
      peaceful: [
        'Huh. Mercy, from a hole in the ground. Noted.',
        'Careful... kindness down here usually has teeth.',
      ],
      deceptive: [
        'That sounded rehearsed. Who rehearses for a dungeon?',
        'I want to believe that. That is exactly the problem.',
      ],
      other: ['Right. Right. The dungeon has opinions.', 'I am going to pretend that was normal.'],
    }[kind],
  );
  const lines = character?.few_shot_lines ?? [];
  if (lines.length === 0) return reaction;
  const line = lines[seed % lines.length].replace(/\s+$/, '');
  // Weave the character's voice in as a muttered aside, then react.
  const aside = line.endsWith('.') || line.endsWith('!') || line.endsWith('?') ? line : `${line}.`;
  return `${aside} ${reaction}`;
}

/* ------------------------------------------------------------------ */
/* Validation — the security boundary. Never throws.                   */
/* ------------------------------------------------------------------ */

const EMOTIONAL_STATES: EmotionalState[] = [
  'wary',
  'terrified',
  'greedy',
  'suspicious',
  'hostile',
  'intrigued',
  'dead',
];

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function clampNum(v: unknown, min: number, max: number, fallback = 0): number {
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function truncStr(v: unknown, max: number, fallback = ''): string {
  if (typeof v !== 'string') return fallback;
  return v.slice(0, max);
}

export function validateNarrativeTurn(raw: unknown, storylet: Storylet): NarrativeTurn {
  const allowed = new Set([
    ...(storylet.allowed_outcomes ?? []),
    'CLARIFY',
    'OUT_OF_WORLD_VIOLATION',
  ]);
  const root = isRecord(raw) ? raw : {};
  const intent = isRecord(root.intent_classification) ? root.intent_classification : {};
  const deltasRaw = isRecord(root.proposed_state_deltas) ? root.proposed_state_deltas : {};

  let outcome = typeof intent.matched_outcome === 'string' ? intent.matched_outcome : 'CLARIFY';
  if (!allowed.has(outcome)) outcome = 'CLARIFY';

  const affinityDeltas: StateDeltas['affinity_deltas'] = {};
  if (isRecord(deltasRaw.affinity_deltas)) {
    for (const key of AFFINITIES) {
      const v = deltasRaw.affinity_deltas[key];
      if (v !== undefined) affinityDeltas[key] = clampNum(v, -10, 10);
    }
  }

  const memoryTags: string[] = [];
  if (Array.isArray(deltasRaw.new_memory_tags)) {
    for (const t of deltasRaw.new_memory_tags) {
      if (typeof t !== 'string') continue;
      const clean = sanitizeTag(t);
      if (clean && !memoryTags.includes(clean)) memoryTags.push(clean);
      if (memoryTags.length >= 3) break;
    }
  }

  const itemsAbsorbed: string[] = [];
  if (Array.isArray(deltasRaw.items_absorbed)) {
    for (const item of deltasRaw.items_absorbed) {
      if (typeof item !== 'string') continue;
      const clean = item.trim().slice(0, 60);
      if (clean && !itemsAbsorbed.includes(clean)) itemsAbsorbed.push(clean);
      if (itemsAbsorbed.length >= 5) break;
    }
  }

  const dialogue: NarrativeTurn['npc_dialogue'] = [];
  if (Array.isArray(root.npc_dialogue)) {
    for (const entry of root.npc_dialogue.slice(0, 3)) {
      if (!isRecord(entry)) continue;
      const state = entry.emotional_state;
      dialogue.push({
        npc_id: truncStr(entry.npc_id, 60, 'unknown') || 'unknown',
        speaker_name:
          truncStr(entry.speaker_name, 60, 'A voice in the dark') || 'A voice in the dark',
        text: truncStr(entry.text, 400),
        emotional_state: EMOTIONAL_STATES.includes(state as EmotionalState)
          ? (state as EmotionalState)
          : 'wary',
      });
    }
  }

  const clarifying = intent.clarifying_question_if_needed;

  return {
    narration:
      truncStr(root.narration, 1200, 'The dungeon stirs, saying nothing.') ||
      'The dungeon stirs, saying nothing.',
    npc_dialogue: dialogue,
    intent_classification: {
      player_intent_summary: truncStr(intent.player_intent_summary, 300),
      matched_outcome: outcome,
      confidence: clampNum(intent.confidence, 0, 1, 0),
      clarifying_question_if_needed:
        outcome === 'CLARIFY' && typeof clarifying === 'string' ? clarifying.slice(0, 300) : null,
    },
    proposed_state_deltas: {
      mana_change: clampNum(deltasRaw.mana_change, -40, 40),
      dp_change: clampNum(deltasRaw.dp_change, -40, 40),
      npc_suspicion_delta: clampNum(deltasRaw.npc_suspicion_delta, -20, 20),
      npc_trust_delta: clampNum(deltasRaw.npc_trust_delta, -20, 20),
      world_threat_delta: clampNum(deltasRaw.world_threat_delta, -20, 20),
      affinity_deltas: affinityDeltas,
      new_memory_tags: memoryTags,
      items_absorbed: itemsAbsorbed,
      events_summary_line: truncStr(deltasRaw.events_summary_line, 300),
    },
  };
}

/* ------------------------------------------------------------------ */
/* Live mode (via same-origin proxy; falls back to mock)               */
/* ------------------------------------------------------------------ */

/**
 * The live-mode prompt fragment describing the player's habits. Sent with
 * the packet (the proxy also sees habits via packet.facts player_habit_1/2);
 * NPCs must react to habits in-world, never as game mechanics.
 */
export function buildLivePrompt(packet: ContextPacket): string {
  const habits = packet.playerHabits ?? [];
  const lines = [
    `Scene goal: ${packet.storylet.scene_goal}`,
    `Allowed outcomes: ${(packet.storylet.allowed_outcomes ?? []).join(', ')}`,
    `Facts: ${JSON.stringify(packet.facts ?? {})}`,
  ];
  if (habits.length > 0) {
    lines.push(
      `The dungeon core has observable habits the intruders have noticed: ${habits.join(', ')}. ` +
        'React to these habits in-world and in character (unease, mockery, superstition, ' +
        'adaptation) when it fits the scene. Never describe them as game mechanics, stats, ' +
        'or a player; to the NPC this is simply how the dungeon behaves.',
    );
  }
  lines.push(
    `Player input (the dungeon core speaking/acting): ${JSON.stringify(packet.playerInput ?? '')}`,
  );
  return lines.join('\n');
}

export async function liveNarrativeTurn(packet: ContextPacket): Promise<NarrativeTurn> {
  const url =
    (typeof import.meta !== 'undefined' && import.meta.env?.VITE_LLM_PROXY_URL) || '/api/narrative';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...packet, livePrompt: buildLivePrompt(packet) }),
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`LLM proxy responded ${response.status}`);
    const json: unknown = await response.json();
    return validateNarrativeTurn(json, packet.storylet);
  } catch {
    return mockNarrativeTurn(packet);
  } finally {
    clearTimeout(timer);
  }
}

export async function renderTurn(
  packet: ContextPacket,
  mode: 'mock' | 'live',
): Promise<NarrativeTurn> {
  if (mode === 'live') return liveNarrativeTurn(packet);
  return mockNarrativeTurn(packet);
}
