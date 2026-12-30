/**
 * Pull-up stat screen model: a read-only ledger the player can raise
 * in VR (or on desktop) while the dungeon keeps running. Actions stay
 * in the dungeon, by clicking things; this only reports.
 *
 * Sections: Combinations (discovered elements, known recipes,
 * undiscovered count only — never their names), Names (monsters,
 * adventurers present by party, characters met), Abilities
 * (affinities, resonance bands + verbs, core powers), Discovered
 * (elements, rooms, delving finds, blueprints), and Story & Guild
 * Rules (chapter, rules once known, kill count, mana-spent gate).
 */
import { COMBINE_ELEMENTS } from './catalog';
import { CHARACTERS } from './data';
import { DISCOVERY_LABELS } from './delving';
import { RESONANCE_BY_ID, RESONANCE_VERBS } from './resonance';
import { DISCOVERY_MANA_GATE, GUILD_NAME, GUILD_RULES } from './story';
import { AFFINITIES, AFFINITY_LABELS, AFFINITY_THRESHOLD } from './types';
import type { GameState } from './types';

export interface StatScreenSection {
  heading: string;
  lines: string[];
}

export interface StatScreen {
  title: string;
  sections: StatScreenSection[];
}

const titleCase = (id: string) =>
  id.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

function combinationsSection(state: GameState): StatScreenSection {
  const lines: string[] = [];
  const discovered = state.discoveredElements ?? [];
  if (discovered.length === 0) {
    lines.push('No elements discovered yet. Dig, absorb, and meet things — the dungeon learns what it is made of.');
  } else {
    lines.push(`Discovered elements (${discovered.length}/${COMBINE_ELEMENTS.length}):`);
    for (const id of discovered) {
      const el = COMBINE_ELEMENTS.find((e) => e.id === id);
      lines.push(`  ${el?.name ?? titleCase(id)} — ${el ? `${el.manaCost} mana / ${el.dpCost} DP` : ''}`);
    }
  }
  const undiscovered = COMBINE_ELEMENTS.length - discovered.length;
  if (undiscovered > 0) {
    lines.push(`Undiscovered elements: ${undiscovered} (the dungeon has not encountered them yet)`);
  }
  if (state.combinations.length === 0) {
    lines.push('Known recipes: none yet. Combine 2-3 discovered elements that share an affinity.');
  } else {
    lines.push(`Known recipes (${state.combinations.length}):`);
    for (const combo of state.combinations) {
      const parts = combo.elementIds
        .map((id) => COMBINE_ELEMENTS.find((e) => e.id === id)?.name ?? titleCase(id))
        .join(' + ');
      lines.push(`  ${combo.name} = ${parts} (stability ${combo.stability}%)`);
    }
  }
  if (state.resonance?.suggestedCombo) {
    const parts = state.resonance.suggestedCombo
      .map((id) => COMBINE_ELEMENTS.find((e) => e.id === id)?.name ?? titleCase(id))
      .join(' + ');
    lines.push(`The dungeon dreams of: ${parts}`);
  }
  return { heading: 'Combinations', lines };
}

function namesSection(state: GameState): StatScreenSection {
  const lines: string[] = [];
  const monsters = state.monsters.filter((m) => m.alive);
  lines.push(monsters.length === 0 ? 'Monsters: none yet.' : `Monsters (${monsters.length}):`);
  for (const m of monsters) {
    const room = state.rooms.find((r) => r.id === m.roomId);
    lines.push(
      `  ${m.name} the ${titleCase(m.species)}${m.boss ? ' (boss)' : ''}`
      + `${m.faction === 'rival' ? ' [rival]' : ''} — ${Math.ceil(m.hp)}/${m.maxHp} HP, `
      + `${m.command ?? 'guard'}, in ${room?.name ?? 'the dark'}, ${m.deeds} deed(s)`,
    );
  }

  const present = state.intruders.filter((i) => i.alive);
  lines.push(present.length === 0 ? 'Adventurers present: none.' : `Adventurers present (${present.length}):`);
  const parties = new Map<string, typeof present>();
  for (const i of present) {
    const list = parties.get(i.partyId ?? 'solo') ?? [];
    list.push(i);
    parties.set(i.partyId ?? 'solo', list);
  }
  for (const members of parties.values()) {
    const leader = members.find((m) => m.isPartyLeader) ?? members[0];
    const tag = leader.isInspector
      ? 'guild inspector'
      : leader.isEnforcement
        ? 'ENFORCEMENT TEAM'
        : `party of ${members.length}`;
    lines.push(`  [${tag}] led by ${leader.name}, ${leader.role}`);
    for (const m of members) {
      const room = state.rooms.find((r) => r.id === m.roomId);
      lines.push(
        `    ${m.name} (${m.role}) — ${Math.ceil(m.hp)}/${m.maxHp} HP, ${m.goal}, `
        + `in ${room?.name ?? 'the dark'}${m.marked ? ', MARKED' : ''}`,
      );
    }
  }

  const met = state.charactersMet ?? [];
  if (met.length === 0) {
    lines.push('Characters met: no named adventurers yet.');
  } else {
    lines.push(`Characters met (${met.length}):`);
    for (const id of met) {
      const c = CHARACTERS.find((x) => x.id === id);
      lines.push(`  ${c ? `${c.name}, ${c.role} (${c.faction})` : titleCase(id)}`);
    }
  }
  return { heading: 'Names', lines };
}

function abilitiesSection(state: GameState): StatScreenSection {
  const lines: string[] = [];
  lines.push('Affinities:');
  for (const key of AFFINITIES) {
    const value = Math.round(state.affinities[key]);
    const awakened = value >= AFFINITY_THRESHOLD ? ' — AWAKENED' : '';
    lines.push(`  ${AFFINITY_LABELS[key]}: ${value}/100${awakened}`);
  }
  const verbs = [...new Set(state.unlockedVerbs ?? [])];
  lines.push(
    verbs.length === 0
      ? 'Verbs unlocked: none yet (awaken an affinity at 30, or resonate at 60).'
      : `Verbs unlocked: ${verbs.map((v) => RESONANCE_VERBS[v]?.label ?? titleCase(v)).join(', ')}`,
  );

  const vectors = Object.entries(state.resonance?.vectors ?? {})
    .filter(([, v]) => v.band !== 'latent')
    .sort((a, b) => b[1].value - a[1].value);
  if (vectors.length === 0) {
    lines.push('Resonance: the dungeon has not noticed your habits yet. It will.');
  } else {
    lines.push('Resonance (your habits, noticed):');
    for (const [id, v] of vectors) {
      lines.push(`  ${RESONANCE_BY_ID[id]?.label ?? titleCase(id)}: ${titleCase(v.band)} (${Math.round(v.value)})`);
    }
  }
  if ((state.resonance?.mutations ?? []).length > 0) {
    lines.push(
      `Mutations: ${state.resonance.mutations
        .map((id) => RESONANCE_BY_ID[id]?.mutationTitle ?? titleCase(id))
        .join('; ')}`,
    );
  }

  const coreRoom = state.rooms.find((r) => r.id === state.coreRoomId);
  lines.push(
    `Core: level ${state.coreLevel}, ${Math.ceil(state.coreHp)}/${state.coreMaxHp} HP, `
    + `seated in ${coreRoom?.name ?? 'the deep'} (it moves to the farthest room whenever you dig).`,
  );
  lines.push(
    'Core powers: click anything to manipulate it — command monsters, whisper/mark/frighten/bargain '
    + 'with adventurers, arm traps, cycle the gate, harvest rooms, pulse the core, touch decorations.',
  );
  const gate = state.resonance?.gatekeeper;
  if (gate) lines.push(`Entrance gate: ${gate.mode}.`);
  return { heading: 'Abilities', lines };
}

function discoveredSection(state: GameState): StatScreenSection {
  const lines: string[] = [];
  const discovered = state.discoveredElements ?? [];
  lines.push(
    `Elements: ${discovered.length}/${COMBINE_ELEMENTS.length} discovered`
    + (discovered.length > 0
      ? ` (${discovered.map((id) => COMBINE_ELEMENTS.find((e) => e.id === id)?.name ?? titleCase(id)).join(', ')})`
      : ''),
  );
  lines.push(`Rooms (${state.rooms.length}):`);
  for (const room of state.rooms) {
    const bits = [
      titleCase(room.kind),
      room.status === 'excavating' ? 'excavating' : null,
      room.id === state.coreRoomId ? 'CORE' : null,
      room.locked ? 'sealed' : null,
      room.traps > 0 ? `${room.traps} trap(s)${room.trapArmed === false ? ' disarmed' : ''}` : null,
      room.contested ? 'CONTESTED' : null,
      room.discovery ? DISCOVERY_LABELS[room.discovery] : null,
    ].filter(Boolean);
    lines.push(`  ${room.name} (${room.x}, ${room.z}) — ${bits.join(', ')}`);
  }
  const finds = state.rooms.filter((r) => r.discovery && r.discovery !== 'empty');
  lines.push(
    finds.length === 0
      ? 'Delving finds: nothing but rock so far. Dig deeper.'
      : `Delving finds: ${finds.map((r) => `${DISCOVERY_LABELS[r.discovery!]} in ${r.name}`).join('; ')}`,
  );
  lines.push(
    state.blueprints.length === 0
      ? 'Blueprints: none yet.'
      : `Blueprints: ${state.blueprints.map(titleCase).join(', ')}`,
  );
  if (state.inventory.length > 0) {
    lines.push(
      `Inventory: ${state.inventory.map((i) => `${i.name} x${i.count}`).join(', ')}`,
    );
  }
  return { heading: 'Discovered', lines };
}

function storySection(state: GameState): StatScreenSection {
  const lines: string[] = [];
  lines.push(`Story: ${state.story?.chapter ?? 'Chapter I — Bare Stone'}`);
  lines.push(
    state.dungeonDiscovered
      ? `The surface has found you. Mana spent: ${Math.floor(state.manaSpentTotal)} (discovery at ${DISCOVERY_MANA_GATE}).`
      : `Undiscovered — for now. Mana spent: ${Math.floor(state.manaSpentTotal)}/${DISCOVERY_MANA_GATE}; `
        + 'spend that much and the surface finds the dungeon, and parties begin.',
  );
  lines.push(
    `Kills: ${state.killCount}  ·  Threat: ${Math.round(state.threat)}  ·  Infamy: ${Math.round(state.infamy)}`
    + `  ·  Mana: ${Math.floor(state.mana)}  ·  DP: ${Math.floor(state.dp)}`
    + `  ·  Emission: ${Math.round(state.manaEmission)}`,
  );
  const tutorial = state.tutorial;
  if (tutorial && !tutorial.completed) {
    const done = Object.entries(tutorial.stations).filter(([, v]) => v).map(([k]) => k);
    lines.push(
      `Tutorial: ${done.length}/${Object.keys(tutorial.stations).length} stations practiced`
      + (done.length > 0 ? ` (${done.join(', ')})` : '')
      + ' — the practice alcove waits off the entrance path.',
    );
  } else if (tutorial?.completed) {
    lines.push('Tutorial: complete. The alcove approves.');
  }

  const guild = state.guild;
  if (!guild?.rulesKnown) {
    lines.push(
      guild?.inspectorPresent
        ? 'A guild inspector is in the dungeon. Listen.'
        : state.killCount >= 15
          ? `${GUILD_NAME} has taken an interest. An inspector will call at 20 kills.`
          : 'No guild has taken notice of this dungeon. Yet.',
    );
  } else {
    lines.push(`${GUILD_NAME} — rules as laid out by the inspector:`);
    for (const rule of GUILD_RULES) {
      const warned = guild.warnings.includes(rule.id) ? ' [WARNED]' : '';
      lines.push(`  ${rule.title}: ${rule.text}${warned}`);
    }
    lines.push(
      `Guild standing: ${guild.standing}  ·  Warnings: ${guild.warnings.length}`
      + `  ·  Breaches: ${guild.breaches.length}`
      + `  ·  Enforcement repelled: ${guild.enforcementRepelled}`
      + (guild.enforcementActive ? '  ·  ENFORCEMENT TEAM IN THE DUNGEON' : ''),
    );
  }
  return { heading: 'Story & Guild Rules', lines };
}

/** Build the read-only pull-up stat screen model from authoritative state. */
export function buildStatScreen(state: GameState): StatScreen {
  return {
    title: 'Dungeon Ledger',
    sections: [
      combinationsSection(state),
      namesSection(state),
      abilitiesSection(state),
      discoveredSection(state),
      storySection(state),
    ],
  };
}
