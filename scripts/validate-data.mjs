#!/usr/bin/env node
// Validates src/data/characters.json and src/data/storylets/*.json against
// the contracts in src/game/types.ts. Plain Node, no dependencies.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const errors = [];
const fail = (msg) => errors.push(msg);

// Affinities and room kinds are read from src/game/types.ts (the source of
// truth) so this validator cannot drift from the game's contracts.
function stringArrayFromTypes(name) {
  const src = readFileSync(join(root, 'src/game/types.ts'), 'utf8');
  const match = src.match(new RegExp(`export const ${name} = \\[([\\s\\S]*?)\\] as const;`));
  if (!match) throw new Error(`validate-data: could not find ${name} in src/game/types.ts`);
  return [...match[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
}
const AFFINITIES = stringArrayFromTypes('AFFINITIES');
const ROOM_KINDS = stringArrayFromTypes('ROOM_KINDS');
const MODIFIER_TYPES = ['affinity', 'tag', 'room', 'threat', 'kills', 'infamy', 'monsters'];
const EXPECTED = {
  intrusion_exploration: 15,
  traps_puzzles_ambush: 15,
  negotiation_bluffing: 15,
  monster_life_boss: 15,
  chaotic_combinations: 10,
  playstyle_mutation: 10,
  guild_rumors_escalation: 10,
  fourth_wall_suspicion: 5,
  climax_endings: 5,
};
const SNAKE = /^[a-z][a-z0-9_]*$/;
const SCREAMING = /^[A-Z][A-Z0-9_]*$/;
const HEX = /^#[0-9a-fA-F]{6}$/;

function loadJson(rel) {
  const path = join(root, rel);
  if (!existsSync(path)) {
    fail(`Missing file: ${rel}`);
    return null;
  }
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (e) {
    fail(`Invalid JSON in ${rel}: ${e.message}`);
    return null;
  }
}
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isStr = (v) => typeof v === 'string' && v.length > 0;
const isArr = (v) => Array.isArray(v);
function checkAffinityMap(map, where) {
  if (!map || typeof map !== 'object' || Array.isArray(map)) {
    fail(`${where}: must be an object`);
    return;
  }
  for (const [k, v] of Object.entries(map)) {
    if (!AFFINITIES.includes(k)) fail(`${where}: invalid affinity key "${k}"`);
    if (!isNum(v)) fail(`${where}: affinity "${k}" must be a number`);
  }
}

// ---- Characters ----
const characters = loadJson('src/data/characters.json');
const characterIds = new Set();
if (characters !== null) {
  if (!isArr(characters)) fail('characters.json: must be a JSON array');
  else {
    if (characters.length !== 10)
      fail(`characters.json: expected exactly 10 characters, got ${characters.length}`);
    for (const c of characters) {
      const where = `character "${c?.id ?? '?'}"`;
      for (const f of ['id', 'name', 'role', 'archetype', 'faction', 'persona', 'speech_style'])
        if (!isStr(c[f])) fail(`${where}: field "${f}" must be a non-empty string`);
      if (isStr(c.id)) {
        if (!SNAKE.test(c.id)) fail(`${where}: id must be snake_case`);
        if (characterIds.has(c.id)) fail(`${where}: duplicate character id`);
        characterIds.add(c.id);
      }
      const vp = c.visual_preset;
      if (!vp || typeof vp !== 'object') fail(`${where}: visual_preset must be an object`);
      else {
        for (const f of ['body', 'accent'])
          if (!HEX.test(vp[f] ?? '')) fail(`${where}: visual_preset.${f} must be a hex color`);
        for (const f of ['gear', 'silhouette'])
          if (!isStr(vp[f])) fail(`${where}: visual_preset.${f} must be a non-empty string`);
      }
      if (!isArr(c.few_shot_lines) || c.few_shot_lines.length < 3 || c.few_shot_lines.length > 4)
        fail(`${where}: few_shot_lines must have 3-4 lines`);
      else if (!c.few_shot_lines.every(isStr))
        fail(`${where}: few_shot_lines must all be non-empty strings`);
      if (!isNum(c.base_weight)) fail(`${where}: base_weight must be a number`);
      if (!isArr(c.appearance_modifiers) || c.appearance_modifiers.length < 3)
        fail(`${where}: appearance_modifiers must have at least 3 entries`);
      else
        for (const m of c.appearance_modifiers) {
          if (!MODIFIER_TYPES.includes(m.type))
            fail(`${where}: invalid appearance modifier type "${m.type}"`);
          if (!isNum(m.delta)) fail(`${where}: modifier delta must be a number`);
          if (!isStr(m.reason)) fail(`${where}: modifier reason must be a non-empty string`);
          if (m.key !== undefined && !isStr(m.key)) fail(`${where}: modifier key must be a string`);
          if (m.threshold !== undefined && !isNum(m.threshold))
            fail(`${where}: modifier threshold must be a number`);
          if (m.type === 'affinity' && !AFFINITIES.includes(m.key))
            fail(`${where}: affinity modifier key "${m.key}" is not a valid affinity`);
          if (m.type === 'room' && !ROOM_KINDS.includes(m.key))
            fail(`${where}: room modifier key "${m.key}" is not a valid room kind`);
        }
      for (const f of ['fear', 'greed', 'suspicion', 'trust', 'loyalty'])
        if (!isNum(c[f]) || c[f] < 0 || c[f] > 100) fail(`${where}: "${f}" must be a number 0-100`);
      if (c.alive !== true) fail(`${where}: alive must be true`);
    }
  }
}

// ---- Storylets ----
const storyletIds = new Set();
const titles = new Set();
let totalStorylets = 0;
const perCategory = {};
for (const [category, expected] of Object.entries(EXPECTED)) {
  const rel = `src/data/storylets/${category}.json`;
  const rows = loadJson(rel);
  perCategory[category] = 0;
  if (rows === null) continue;
  if (!isArr(rows)) {
    fail(`${rel}: must be a JSON array`);
    continue;
  }
  if (rows.length !== expected)
    fail(`${rel}: expected exactly ${expected} storylets, got ${rows.length}`);
  perCategory[category] = rows.length;
  totalStorylets += rows.length;
  for (const s of rows) {
    const where = `storylet "${s?.storylet_id ?? '?'}" (${category})`;
    if (!isStr(s.storylet_id) || !SNAKE.test(s.storylet_id))
      fail(`${where}: storylet_id must be snake_case`);
    else {
      if (storyletIds.has(s.storylet_id)) fail(`${where}: duplicate storylet_id`);
      storyletIds.add(s.storylet_id);
    }
    if (!isStr(s.title)) fail(`${where}: title must be a non-empty string`);
    else {
      if (titles.has(s.title)) fail(`${where}: duplicate title "${s.title}"`);
      titles.add(s.title);
    }
    if (s.category !== category)
      fail(`${where}: category must be "${category}", got "${s.category}"`);
    if (!s.conditions || typeof s.conditions !== 'object' || Array.isArray(s.conditions))
      fail(`${where}: conditions must be an object`);
    else {
      const c = s.conditions;
      for (const f of [
        'minTurn',
        'maxTurn',
        'minThreat',
        'maxThreat',
        'minInfamy',
        'minMonsters',
        'minRooms',
        'minKills',
      ])
        if (c[f] !== undefined && !isNum(c[f])) fail(`${where}: conditions.${f} must be a number`);
      if (c.affinities !== undefined)
        checkAffinityMap(c.affinities, `${where} conditions.affinities`);
      for (const f of ['requiredTags', 'forbiddenTags'])
        if (c[f] !== undefined && (!isArr(c[f]) || !c[f].every((t) => isStr(t) && SNAKE.test(t))))
          fail(`${where}: conditions.${f} must be an array of snake_case tags`);
      if (c.characterIds !== undefined) {
        if (!isArr(c.characterIds)) fail(`${where}: conditions.characterIds must be an array`);
        else
          for (const id of c.characterIds)
            if (!characterIds.has(id))
              fail(`${where}: conditions.characterIds references unknown character "${id}"`);
      }
      if (c.roomKinds !== undefined) {
        if (!isArr(c.roomKinds)) fail(`${where}: conditions.roomKinds must be an array`);
        else
          for (const r of c.roomKinds)
            if (!ROOM_KINDS.includes(r)) fail(`${where}: invalid room kind "${r}"`);
      }
    }
    if (!isNum(s.priority)) fail(`${where}: priority must be a number`);
    if (!isNum(s.cooldown)) fail(`${where}: cooldown must be a number`);
    if (typeof s.repeatable !== 'boolean') fail(`${where}: repeatable must be a boolean`);
    if (!isStr(s.scene_goal)) fail(`${where}: scene_goal must be a non-empty string`);
    if (
      !isArr(s.relevant_facts_keys) ||
      s.relevant_facts_keys.length === 0 ||
      !s.relevant_facts_keys.every(isStr)
    )
      fail(`${where}: relevant_facts_keys must be a non-empty array of strings`);
    if (!isArr(s.allowed_outcomes) || s.allowed_outcomes.length === 0)
      fail(`${where}: allowed_outcomes must be a non-empty array`);
    else {
      if (new Set(s.allowed_outcomes).size !== s.allowed_outcomes.length)
        fail(`${where}: allowed_outcomes must be unique within the storylet`);
      for (const o of s.allowed_outcomes)
        if (!isStr(o) || !SCREAMING.test(o))
          fail(`${where}: outcome "${o}" must be SCREAMING_SNAKE_CASE`);
    }
    const d = s.default_effects;
    if (!d || typeof d !== 'object') fail(`${where}: default_effects must be an object`);
    else {
      for (const f of [
        'mana_change',
        'dp_change',
        'npc_suspicion_delta',
        'npc_trust_delta',
        'world_threat_delta',
      ])
        if (!isNum(d[f])) fail(`${where}: default_effects.${f} must be a number`);
      if (isNum(d.mana_change) && (d.mana_change < -20 || d.mana_change > 30))
        fail(`${where}: mana_change out of bounds -20..30`);
      if (isNum(d.dp_change) && (d.dp_change < -20 || d.dp_change > 30))
        fail(`${where}: dp_change out of bounds -20..30`);
      for (const f of ['npc_suspicion_delta', 'npc_trust_delta', 'world_threat_delta'])
        if (isNum(d[f]) && (d[f] < -15 || d[f] > 15)) fail(`${where}: ${f} out of bounds -15..15`);
      checkAffinityMap(d.affinity_deltas, `${where} default_effects.affinity_deltas`);
      if (!isArr(d.new_memory_tags) || !d.new_memory_tags.every((t) => isStr(t) && SNAKE.test(t)))
        fail(`${where}: new_memory_tags must be an array of snake_case tags`);
      if (!isArr(d.items_absorbed) || !d.items_absorbed.every(isStr))
        fail(`${where}: items_absorbed must be an array of strings`);
      if (!isStr(d.events_summary_line))
        fail(`${where}: events_summary_line must be a non-empty string`);
    }
  }
}
if (totalStorylets !== 100) fail(`storylets: expected exactly 100 total, got ${totalStorylets}`);

if (errors.length > 0) {
  console.error(`FAIL: ${errors.length} validation error(s):`);
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}
console.log('PASS: dungeon data is valid.');
console.log(`  characters: ${characterIds.size}`);
console.log(`  storylets:  ${totalStorylets} total`);
for (const [category, count] of Object.entries(perCategory))
  console.log(`    ${category}: ${count}`);
console.log(`  unique storylet ids: ${storyletIds.size}, unique titles: ${titles.size}`);
