/**
 * Static catalogs: what the core can build, spawn, absorb, and combine.
 * The dungeon starts bare (12 mana / 0 DP, nothing else): a
 * minimum-size corridor footprint costs 10 mana / 0 DP so the first
 * dig is immediate (footprint area scales costs; see shapes.ts), and ambient regen
 * (~0.35 mana/s, ~0.15 DP/s at the bare start, growing with rooms)
 * makes a second room or a slime affordable within roughly half a
 * minute. Later costs are unchanged from the original economy.
 */
import type {
  BuildOption,
  CombineElement,
  InventoryItem,
  MonsterOption,
  MonsterSpecies,
} from './types';

export const BUILD_OPTIONS: BuildOption[] = [
  {
    id: 'build_corridor', kind: 'corridor', name: 'Corridor',
    description: 'A plain stone throat for intruders to get lost in.',
    manaCost: 10, dpCost: 0, affinity: 'Trap_Architecture', affinityGain: 2,
    tags: ['stone', 'passage'],
  },
  {
    id: 'build_mossy_ruins', kind: 'mossy_ruins', name: 'Mossy Ruins',
    description: 'Crumbling arches furred with damp, whispering moss.',
    manaCost: 15, dpCost: 4, affinity: 'Dungeon_Ecology', affinityGain: 3,
    tags: ['moss', 'ruins', 'damp'],
  },
  {
    id: 'build_torchlit_hall', kind: 'torchlit_hall', name: 'Torchlit Hall',
    description: 'Sconces that light themselves when someone is watching.',
    manaCost: 15, dpCost: 5, affinity: 'Psychological_Deception', affinityGain: 3,
    tags: ['flame', 'light', 'theatre'],
  },
  {
    id: 'build_library', kind: 'library', name: 'Library',
    description: 'Shelves of books that rearrange their endings at night.',
    manaCost: 20, dpCost: 6, affinity: 'Arcane_Engineering', affinityGain: 4,
    tags: ['books', 'knowledge', 'quiet'],
  },
  {
    id: 'build_prison', kind: 'prison', name: 'Prison',
    description: 'Cells for guests who overstay their welcome.',
    manaCost: 20, dpCost: 8, affinity: 'Psychological_Deception', affinityGain: 4,
    tags: ['iron', 'cells', 'despair'],
  },
  {
    id: 'build_trap_room', kind: 'trap_room', name: 'Trap Room',
    description: 'Darts, pits, and a floor with strong opinions.',
    manaCost: 20, dpCost: 8, affinity: 'Trap_Architecture', affinityGain: 5,
    tags: ['trap', 'iron', 'danger'],
  },
  {
    id: 'build_locked_gate', kind: 'locked_gate', name: 'Locked Gate',
    description: 'A gate whose keyhole moves when nobody looks.',
    manaCost: 18, dpCost: 10, affinity: 'Trap_Architecture', affinityGain: 4,
    tags: ['iron', 'gate', 'delay'],
  },
  {
    id: 'build_spawner_den', kind: 'spawner_den', name: 'Spawner Den',
    description: 'Warm nests where your monsters are born and bicker.',
    manaCost: 25, dpCost: 10, affinity: 'Dungeon_Ecology', affinityGain: 5,
    tags: ['nest', 'monsters', 'warm'],
  },
  {
    id: 'build_fungal_cavern', kind: 'fungal_cavern', name: 'Fungal Cavern',
    description: 'A breathing grotto of caps, spores, and soft light.',
    manaCost: 25, dpCost: 8, affinity: 'Alchemy_Spores', affinityGain: 6,
    requiresBlueprint: 'fungal_cavern',
    tags: ['fungus', 'spore', 'damp'],
  },
  {
    id: 'build_treasure_vault', kind: 'treasure_vault', name: 'Treasure Vault',
    description: 'Bait, beautifully arranged. Greed does the rest.',
    manaCost: 30, dpCost: 12, affinity: 'Psychological_Deception', affinityGain: 6,
    requiresBlueprint: 'treasure_vault',
    tags: ['gold', 'greed', 'bait'],
  },
  {
    id: 'build_alchemy_lab', kind: 'alchemy_lab', name: 'Alchemy Lab',
    description: 'Bubbling glassware and recipes written in stains.',
    manaCost: 35, dpCost: 14, affinity: 'Alchemy_Spores', affinityGain: 7,
    requiresBlueprint: 'alchemy_lab', requiresAffinity: 'Alchemy_Spores',
    tags: ['alchemy', 'glass', 'volatile'],
  },
  {
    id: 'build_runic_chamber', kind: 'runic_chamber', name: 'Runic Chamber',
    description: 'A circle of runes that hum in a key only you can hear.',
    manaCost: 40, dpCost: 16, affinity: 'Arcane_Engineering', affinityGain: 8,
    requiresBlueprint: 'runic_chamber', requiresAffinity: 'Arcane_Engineering',
    tags: ['rune', 'magic', 'circle'],
  },
];

export const MONSTER_OPTIONS: MonsterOption[] = [
  {
    species: 'slime', name: 'Slime',
    description: 'Cheerful, translucent, and mildly corrosive.',
    manaCost: 10, dpCost: 3, affinity: 'Dungeon_Ecology', affinityGain: 3,
  },
  {
    species: 'skeleton', name: 'Skeleton',
    description: 'Former intruder, now staff. Benefits include eternity.',
    manaCost: 15, dpCost: 6, affinity: 'Blood_Slaughter', affinityGain: 3,
  },
  {
    species: 'spider', name: 'Spider',
    description: 'Eight legs, eight eyes, zero patience for trespassers.',
    manaCost: 15, dpCost: 5, affinity: 'Dungeon_Ecology', affinityGain: 3,
  },
  {
    species: 'goblin', name: 'Goblin',
    description: 'Small, loud, and convinced every plan was its idea.',
    manaCost: 18, dpCost: 7, affinity: 'Psychological_Deception', affinityGain: 3,
  },
  {
    species: 'mimic', name: 'Mimic',
    description: 'A treasure chest with teeth and excellent comic timing.',
    manaCost: 25, dpCost: 12, affinity: 'Chaos_Synthesis', affinityGain: 5,
    requiresBlueprint: 'mimic',
  },
  {
    species: 'spore_priest', name: 'Spore Priest',
    description: 'Preaches the gospel of damp. Congregation: mushrooms.',
    manaCost: 30, dpCost: 14, affinity: 'Alchemy_Spores', affinityGain: 6,
    requiresAffinity: 'Alchemy_Spores',
  },
  {
    species: 'gargoyle', name: 'Gargoyle',
    description: 'Stone until it is very suddenly not stone.',
    manaCost: 35, dpCost: 15, affinity: 'Trap_Architecture', affinityGain: 6,
    requiresAffinity: 'Trap_Architecture',
  },
  {
    species: 'wraith', name: 'Wraith',
    description: 'A grudge with a silhouette. It remembers being killed here.',
    manaCost: 40, dpCost: 18, affinity: 'Blood_Slaughter', affinityGain: 7,
    requiresBlueprint: 'wraith', requiresAffinity: 'Blood_Slaughter',
  },
];

export const ITEM_CATALOG: Omit<InventoryItem, 'count'>[] = [
  { id: 'sticks', name: 'Bundle of Sticks', tags: ['wood', 'mundane'], manaValue: 4, dpValue: 1 },
  { id: 'scrap_iron', name: 'Scrap Iron', tags: ['iron', 'metal'], manaValue: 6, dpValue: 3 },
  { id: 'mushrooms', name: 'Cave Mushrooms', tags: ['mushroom', 'organic'], manaValue: 6, dpValue: 2 },
  { id: 'gold_coins', name: 'Gold Coins', tags: ['gold', 'greed'], manaValue: 8, dpValue: 4 },
  { id: 'torch', name: 'Dropped Torch', tags: ['flame', 'wood'], manaValue: 5, dpValue: 2 },
  { id: 'rat_carcass', name: 'Rat Carcass', tags: ['corpse', 'organic'], manaValue: 5, dpValue: 2 },
  { id: 'bone', name: 'Old Bone', tags: ['bone', 'death'], manaValue: 6, dpValue: 3 },
  { id: 'loot_sack', name: 'Loot Sack', tags: ['loot', 'gold'], manaValue: 10, dpValue: 5 },
  { id: 'spore_cluster', name: 'Spore Cluster', tags: ['spore', 'fungus'], manaValue: 10, dpValue: 4, blueprint: 'fungal_cavern' },
  { id: 'slime_residue', name: 'Slime Residue', tags: ['slime', 'organic'], manaValue: 7, dpValue: 3 },
  { id: 'mirror_shard', name: 'Mirror Shard', tags: ['mirror', 'illusion'], manaValue: 8, dpValue: 4 },
  { id: 'ancient_tome', name: 'Ancient Tome', tags: ['book', 'arcane'], manaValue: 10, dpValue: 5, blueprint: 'runic_chamber' },
  { id: 'potion_vial', name: 'Potion Vial', tags: ['alchemy', 'glass'], manaValue: 9, dpValue: 4, blueprint: 'alchemy_lab' },
  { id: 'gem', name: 'Cut Gem', tags: ['gem', 'gold'], manaValue: 14, dpValue: 7 },
  { id: 'corpse', name: 'Intruder Corpse', tags: ['corpse', 'blood'], manaValue: 16, dpValue: 8 },
  { id: 'relic', name: 'Holy Relic', tags: ['relic', 'holy'], manaValue: 18, dpValue: 9 },
  { id: 'holy_symbol', name: 'Holy Symbol', tags: ['holy', 'silver'], manaValue: 10, dpValue: 5 },
  { id: 'cursed_idol', name: 'Cursed Idol', tags: ['cursed', 'death'], manaValue: 16, dpValue: 9, blueprint: 'wraith' },
  { id: 'gilded_chest', name: 'Gilded Chest', tags: ['gold', 'chest', 'greed'], manaValue: 16, dpValue: 8, blueprint: 'mimic' },
  { id: 'vault_key', name: 'Vault Key', tags: ['iron', 'key'], manaValue: 8, dpValue: 6, blueprint: 'treasure_vault' },
  { id: 'mana_crystal', name: 'Mana Crystal', tags: ['crystal', 'arcane'], manaValue: 20, dpValue: 6, blueprint: 'runic_chamber' },
];

export const COMBINE_ELEMENTS: CombineElement[] = [
  { id: 'explosive_spore', name: 'Explosive Spore', tags: ['spore', 'volatile', 'organic', 'trick'], manaCost: 12, dpCost: 5, affinity: 'Alchemy_Spores' },
  { id: 'gold_coin_pile', name: 'Gold Coin Pile', tags: ['gold', 'greed', 'mineral', 'trick'], manaCost: 10, dpCost: 6, affinity: 'Psychological_Deception' },
  { id: 'greed_trigger', name: 'Greed Trigger', tags: ['greed', 'trick', 'mind'], manaCost: 8, dpCost: 5, affinity: 'Psychological_Deception' },
  { id: 'iron', name: 'Iron', tags: ['iron', 'mineral', 'structure'], manaCost: 8, dpCost: 4, affinity: 'Trap_Architecture' },
  { id: 'bone', name: 'Bone', tags: ['bone', 'death', 'organic'], manaCost: 7, dpCost: 4, affinity: 'Blood_Slaughter' },
  { id: 'mirror', name: 'Mirror', tags: ['mirror', 'illusion', 'magic', 'trick'], manaCost: 12, dpCost: 6, affinity: 'Psychological_Deception' },
  { id: 'gravity_rune', name: 'Gravity Rune', tags: ['gravity', 'magic', 'structure'], manaCost: 16, dpCost: 8, affinity: 'Arcane_Engineering' },
  { id: 'slime_core', name: 'Slime Core', tags: ['slime', 'organic', 'catalyst'], manaCost: 10, dpCost: 5, affinity: 'Dungeon_Ecology' },
  { id: 'torch_flame', name: 'Torch Flame', tags: ['flame', 'volatile', 'light', 'elemental'], manaCost: 6, dpCost: 3, affinity: 'Chaos_Synthesis' },
  { id: 'memory_moss', name: 'Memory Moss', tags: ['moss', 'memory', 'organic', 'mind'], manaCost: 11, dpCost: 5, affinity: 'Dungeon_Ecology' },
  { id: 'portal_shard', name: 'Portal Shard', tags: ['portal', 'magic', 'chaos'], manaCost: 18, dpCost: 9, affinity: 'Chaos_Synthesis' },
  { id: 'pun_essence', name: 'Pun Essence', tags: ['pun', 'chaos', 'catalyst', 'trick'], manaCost: 9, dpCost: 5, affinity: 'Chaos_Synthesis' },
  { id: 'holy_water', name: 'Holy Water', tags: ['holy', 'water', 'light'], manaCost: 9, dpCost: 5, affinity: 'Arcane_Engineering' },
  { id: 'undead_ichor', name: 'Undead Ichor', tags: ['undead', 'death', 'organic', 'cursed'], manaCost: 13, dpCost: 7, affinity: 'Blood_Slaughter' },
  { id: 'water', name: 'Cistern Water', tags: ['water', 'elemental'], manaCost: 5, dpCost: 2, affinity: 'Dungeon_Ecology' },
  { id: 'shadow_silk', name: 'Shadow Silk', tags: ['shadow', 'silk', 'trick'], manaCost: 11, dpCost: 6, affinity: 'Psychological_Deception' },
];

export const MONSTER_QUIRKS: string[] = [
  'collects shiny buttons and pays rent in them',
  'hums lullabies to the traps',
  'is convinced the core is its mother',
  'keeps a diary written in scratches',
  'fears its own reflection, politely',
  'practices a villain laugh in private',
  'hoards left boots only',
  'bows to mushrooms out of respect',
  'whispers spoilers about intruders\' plans',
  'is saving up to buy a tiny hat',
  'counts its kills on an abacus of teeth',
  'believes every corridor is a stage',
];

export const MONSTER_NAMES: Record<MonsterSpecies, string[]> = {
  slime: ['Gloob', 'Pudding', 'Sir Wobbles', 'Mochi', 'Blorp', 'Jellybean'],
  skeleton: ['Rattles', 'Sir Clacks', 'Old Marrow', 'Bonesy', 'The Intern', 'Calcifer'],
  spider: ['Madame Silk', 'Eightfold', 'Widow', 'Skitter', 'Arachne Jr.', 'Longshanks'],
  goblin: ['Nib', 'Grik', 'Boss Jr.', 'Snaggle', 'Pockets', 'Grubnax'],
  mimic: ['Treasure', 'Definitely A Chest', 'Chompy', 'Goldie', 'Sir Lootington', 'Boxanne'],
  spore_priest: ['Father Damp', 'Sister Cap', 'The Mycelium', 'Brother Spore', 'Pontiff Puff', 'Mother Mold'],
  gargoyle: ['Garg', 'Stoneface', 'Perch', 'Old Gutter', 'Basil', 'The Landlord'],
  wraith: ['The Grudge', 'Widow Wail', 'Hollow', 'Last Breath', 'Mourner', 'Cold Spot'],
};
