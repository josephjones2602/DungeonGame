/**
 * Pull-up stat screen model: a read-only ledger the player can raise
 * in VR (or on desktop) while the dungeon keeps running. Actions stay
 * in the dungeon, by clicking things; this only reports.
 *
 * Sections: Combinations (discovered elements, known recipes,
 * undiscovered count only — never their names), Names (monsters,
 * adventurers present by party with threat/strength, characters
 * met), Abilities (dungeon level, floors, boss gate, affinities,
 * resonance bands + verbs, core powers), Discovered (elements,
 * rooms by floor with footprints, delving finds, blueprints), Lore
 * (collected plot fragments and uncollected drops), and Story &
 * Guild Rules (chapter, rules once known, kill count, mana gate).
 */
import { COMBINE_ELEMENTS } from './catalog';
import { CHARACTERS } from './data';
import { DISCOVERY_LABELS } from './delving';
import { reputationLabel } from './reputation';
import { RESONANCE_BY_ID, RESONANCE_VERBS } from './resonance';
import type { ComfortSettings } from './settings';
import { DISCOVERY_MANA_GATE, GUILD_NAME, GUILD_RULES } from './story';
import type { GameState } from './types';
import { AFFINITIES, AFFINITY_LABELS, AFFINITY_THRESHOLD } from './types';

export interface StatScreenSection {
  heading: string;
  lines: string[];
}

export interface StatScreen {
  title: string;
  sections: StatScreenSection[];
}

const titleCase = (id: string) => id.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

function combinationsSection(state: GameState): StatScreenSection {
  const lines: string[] = [];
  const discovered = state.discoveredElements ?? [];
  if (discovered.length === 0) {
    lines.push(
      'No elements discovered yet. Dig, absorb, and meet things — the dungeon learns what it is made of.',
    );
  } else {
    lines.push(`Discovered elements (${discovered.length}/${COMBINE_ELEMENTS.length}):`);
    for (const id of discovered) {
      const el = COMBINE_ELEMENTS.find((e) => e.id === id);
      lines.push(
        `  ${el?.name ?? titleCase(id)} — ${el ? `${el.manaCost} mana / ${el.dpCost} DP` : ''}`,
      );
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
      `  ${m.name} the ${titleCase(m.species)}${m.boss ? ' (boss)' : ''}` +
        `${m.faction === 'rival' ? ' [rival]' : ''} — ${Math.ceil(m.hp)}/${m.maxHp} HP, ` +
        `lvl ${m.level ?? 1}${m.evolutionTitle ? ` ${m.evolutionTitle}` : ''}, ` +
        `hunger ${Math.round(m.hunger ?? 0)}, ${m.command ?? 'guard'}, ` +
        `in ${room?.name ?? 'the dark'}, ${m.deeds} deed(s)`,
    );
  }

  const present = state.intruders.filter((i) => i.alive);
  lines.push(
    present.length === 0
      ? 'Adventurers present: none.'
      : `Adventurers present (${present.length}):`,
  );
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
    lines.push(
      `  [${tag}] ${leader.partyName ?? 'Unnamed party'} — threat level ${leader.threatLevel ?? '?'}` +
        ` (dungeon level ${state.dungeonLevel ?? 1}), party strength ${leader.partyStrength ?? '?'},` +
        ` led by ${leader.name}, ${leader.role}`,
    );
    for (const m of members) {
      const room = state.rooms.find((r) => r.id === m.roomId);
      lines.push(
        `    ${m.name} (${m.role}${m.partyRole ? `/${m.partyRole}` : ''}) — ${Math.ceil(m.hp)}/${m.maxHp} HP, ${m.goal}, ` +
          `in ${room?.name ?? 'the dark'}${m.marked ? ', MARKED' : ''}`,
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
  const level = state.dungeonLevel ?? 1;
  const spent = Math.floor(state.manaSpentTotal ?? 0);
  lines.push(
    `Dungeon level: ${level} (1 + floor(mana spent / 200); ${spent} mana spent, ` +
      `next level at ${level * 200}). Parties arrive at threat level ${level}.`,
  );
  const floors = (state.floorsUnlocked ?? 0) + 1;
  lines.push(`Floors: ${floors} open (deepest floor ${floors}).`);
  const bossGate = state.bossGate;
  if (bossGate) {
    const needed = 5 * bossGate.nextFloor;
    if (bossGate.bossRoomId) {
      const bossRoom = state.rooms.find((r) => r.id === bossGate.bossRoomId);
      lines.push(
        `Boss gate: satisfied — ${bossGate.bossName ?? 'the guardian'} guards ` +
          `${bossRoom?.name ?? 'the boss room'}${bossGate.bossTheme ? ` (${bossGate.bossTheme})` : ''}. ` +
          (level >= needed
            ? `Build the stair down from there to open floor ${bossGate.nextFloor + 1}.`
            : `The stair to floor ${bossGate.nextFloor + 1} needs dungeon level ${needed} (now ${level}).`),
      );
    } else if (bossGate.required) {
      lines.push(
        `Boss gate: REQUIRED — designate an imposing boss room (footprint 4+ cells) ` +
          `on floor ${floors}, then build the stair down to floor ${bossGate.nextFloor + 1}.`,
      );
    } else {
      lines.push(
        `Boss gate: floor ${bossGate.nextFloor + 1} needs dungeon level ${needed} (now ${level}) ` +
          'and a designated boss room guarding the stair.',
      );
    }
  }
  lines.push(
    'Editing: rooms deeper than every adventurer inside stay editable; occupied rooms ' +
      'and rooms at or above the deepest adventurer are locked until they move or leave.',
  );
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
      lines.push(
        `  ${RESONANCE_BY_ID[id]?.label ?? titleCase(id)}: ${titleCase(v.band)} (${Math.round(v.value)})`,
      );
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
    `Core: level ${state.coreLevel}, ${Math.ceil(state.coreHp)}/${state.coreMaxHp} HP, ` +
      `seated in ${coreRoom?.name ?? 'the deep'} (it moves to the farthest room whenever you dig).`,
  );
  lines.push(
    'Core powers: click anything to manipulate it — command monsters, whisper/mark/frighten/bargain ' +
      'with adventurers, arm traps, cycle the gate, harvest rooms, pulse the core, touch decorations.',
  );
  const gate = state.resonance?.gatekeeper;
  if (gate) lines.push(`Entrance gate: ${gate.mode}.`);
  return { heading: 'Abilities', lines };
}

function discoveredSection(state: GameState): StatScreenSection {
  const lines: string[] = [];
  const discovered = state.discoveredElements ?? [];
  lines.push(
    `Elements: ${discovered.length}/${COMBINE_ELEMENTS.length} discovered` +
      (discovered.length > 0
        ? ` (${discovered.map((id) => COMBINE_ELEMENTS.find((e) => e.id === id)?.name ?? titleCase(id)).join(', ')})`
        : ''),
  );
  lines.push(`Rooms (${state.rooms.length}):`);
  for (const room of state.rooms) {
    const area = room.cells?.length ?? 1;
    const bits = [
      titleCase(room.kind),
      `floor ${(room.floor ?? 0) + 1}`,
      `${area} cell(s), ${area * 36} m²${room.shapeId ? `, ${room.shapeId}` : ''}`,
      room.status === 'excavating' ? 'excavating' : null,
      room.id === state.coreRoomId ? 'CORE' : null,
      room.isBossRoom ? `BOSS ROOM${room.bossTheme ? ` (${room.bossTheme})` : ''}` : null,
      room.stairToFloor !== undefined ? `stair to floor ${room.stairToFloor + 1}` : null,
      room.locked ? 'locked (adventurers at/above its depth)' : 'editable',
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
    lines.push(`Inventory: ${state.inventory.map((i) => `${i.name} x${i.count}`).join(', ')}`);
  }
  return { heading: 'Discovered', lines };
}

function loreSection(state: GameState): StatScreenSection {
  const lines: string[] = [];
  const lore = state.loreCollection ?? [];
  const drops = (state.droppedItems ?? []).filter((d) => !d.collected);
  if (lore.length === 0 && drops.length === 0) {
    lines.push(
      'No plot fragments yet. The dead sometimes drop what they were carrying — click a drop to read it.',
    );
  }
  if (drops.length > 0) {
    lines.push(`Uncollected drops (${drops.length}):`);
    for (const drop of drops) {
      const room = state.rooms.find((r) => r.id === drop.roomId);
      lines.push(
        `  ${drop.name} — "${drop.plotTitle}", in ${room?.name ?? 'the dark'} ` +
          `(floor ${drop.floor + 1}), carried by ${drop.partyName} ` +
          `(threat ${drop.partyThreat}, strength ${drop.partyStrength})`,
      );
    }
  }
  if (lore.length > 0) {
    lines.push(`Collected lore (${lore.length}):`);
    for (const entry of lore) {
      lines.push(
        `  "${entry.title}" — carried by ${entry.partyName} ` +
          `(threat ${entry.partyThreat}, strength ${entry.partyStrength}): ${entry.text}`,
      );
    }
  }
  return { heading: 'Lore', lines };
}

function storySection(state: GameState): StatScreenSection {
  const lines: string[] = [];
  lines.push(`Story: ${state.story?.chapter ?? 'Chapter I — Bare Stone'}`);
  lines.push(
    state.dungeonDiscovered
      ? `The surface has found you. Mana spent: ${Math.floor(state.manaSpentTotal)} (discovery at ${DISCOVERY_MANA_GATE}).`
      : `Undiscovered — for now. Mana spent: ${Math.floor(state.manaSpentTotal)}/${DISCOVERY_MANA_GATE}; ` +
          'spend that much and the surface finds the dungeon, and parties begin.',
  );
  lines.push(
    `Kills: ${state.killCount}  ·  Threat: ${Math.round(state.threat)}  ·  Infamy: ${Math.round(state.infamy)}` +
      `  ·  Mana: ${Math.floor(state.mana)}  ·  DP: ${Math.floor(state.dp)}` +
      `  ·  Emission: ${Math.round(state.manaEmission)}`,
  );
  const tutorial = state.tutorial;
  if (tutorial && !tutorial.completed) {
    const done = Object.entries(tutorial.stations)
      .filter(([, v]) => v)
      .map(([k]) => k);
    lines.push(
      `Tutorial: ${done.length}/${Object.keys(tutorial.stations).length} stations practiced` +
        (done.length > 0 ? ` (${done.join(', ')})` : '') +
        ' — the practice alcove waits off the entrance path.',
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
      `Guild standing: ${guild.standing}  ·  Warnings: ${guild.warnings.length}` +
        `  ·  Breaches: ${guild.breaches.length}` +
        `  ·  Enforcement repelled: ${guild.enforcementRepelled}` +
        (guild.enforcementActive ? '  ·  ENFORCEMENT TEAM IN THE DUNGEON' : ''),
    );
  }
  return { heading: 'Story & Guild Rules', lines };
}

function guildSection(state: GameState, settings?: ComfortSettings): StatScreenSection {
  const lines: string[] = [];
  const rep = state.reputation ?? 0;
  lines.push(`Guild reputation: ${rep} — ${reputationLabel(rep)}`);
  lines.push(
    `Toll income on the books: ${Math.floor(state.tollIncomeTotal ?? 0)} DP · ` +
      `tourists hosted: ${state.touristsHosted ?? 0} · contracts fulfilled: ${state.contractsCompleted ?? 0}`,
  );
  const contracts = (state.contracts ?? []).filter(
    (c) => c.status === 'offered' || c.status === 'active',
  );
  if (contracts.length === 0) {
    lines.push('Contracts: none on the board (standing and discovery bring offers).');
  } else {
    for (const c of contracts) {
      lines.push(`  [${c.status}] ${c.title} — ${c.progress}/${c.target}, reward ${c.rewardDp} DP`);
    }
    lines.push('  Accept/bribe/impress/buy via the flat-page bar or VR wheel (Guild page).');
  }
  const memory = state.guildMemory;
  if (memory && memory.reports > 0) {
    const known = [
      ...Object.entries(memory.trapKills).map(([k, v]) => `${k} x${v.toFixed(1)}`),
      ...Object.entries(memory.monsterKills).map(([k, v]) => `${k} x${v.toFixed(1)}`),
    ];
    lines.push(
      `Guild memory (survivor reports): ${known.length > 0 ? known.join(', ') : 'fading'}` +
        ' — expect countermeasures.',
    );
  }
  if (state.merchantOffers?.length > 0 && state.time <= state.merchantUntil) {
    lines.push('Wandering merchant at the entrance:');
    for (const offer of state.merchantOffers) {
      lines.push(`  ${offer.label} — ${offer.costDp} DP / ${offer.costMana} mana`);
    }
  }
  if (state.worldEvents?.omenKind) {
    lines.push(`Omen: something is coming (${state.worldEvents.omenKind.replace(/_/g, ' ')}).`);
  }
  if ((state.memorials ?? []).length > 0) {
    lines.push('Memorials:');
    for (const line of state.memorials.slice(-5)) lines.push(`  ${line}`);
  }
  if (state.legacy) {
    lines.push(`Legacy: ${state.legacy.label} — ${state.legacy.description}`);
  }
  if (state.ending) {
    lines.push(
      `Ending reached: ${state.ending}. ${state.epilogue ?? ''} ` +
        (state.continueAfterEnding
          ? 'The dungeon digs on past its epilogue.'
          : 'Continue past the epilogue, or start New Game+ with its legacy.'),
    );
  }
  if (settings) {
    lines.push(
      `Comfort: snap turn ${settings.snapTurnDegrees}°, vignette ${settings.vignette ? 'on' : 'off'}, ` +
        `height ${settings.heightOffsetM.toFixed(2)}m, label scale ${settings.labelScale.toFixed(2)}, ` +
        `${settings.leftHanded ? 'left' : 'right'}-handed, reduced flashing ${settings.reducedFlashing ? 'on' : 'off'}, ` +
        `volume ${Math.round(settings.masterVolume * 100)}%${settings.muted ? ' (muted)' : ''}. ` +
        'Adjust with the Comfort button (flat bar) or VR wheel Comfort page.',
    );
  }
  return { heading: 'Guild & Standing', lines };
}

/** Build the read-only pull-up stat screen model from authoritative state. */
export function buildStatScreen(state: GameState, settings?: ComfortSettings): StatScreen {
  return {
    title: 'Dungeon Ledger',
    sections: [
      combinationsSection(state),
      namesSection(state),
      abilitiesSection(state),
      discoveredSection(state),
      loreSection(state),
      storySection(state),
      guildSection(state, settings),
    ],
  };
}
