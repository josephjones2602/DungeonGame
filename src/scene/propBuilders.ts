/**
 * Free-standing prop builders for DungeonScene: room floor/wall
 * material choice, plot-drop props (letter/badge), and inventory item
 * props. Pure builders — no scene state; extracted mechanically from
 * dungeonScene.ts during cleanup.
 */
import { Group, type Material } from '@iwsdk/core';
import type { InventoryItem, RoomKind } from '../game/types.js';
import type { DroppedItemLike } from './contract.js';
import { makeTextSprite, truncateText } from './labels.js';
import {
  colorMaterial,
  getVoxelMaterials,
  type VoxelMaterialKey,
  voxelBox,
  voxelCone,
  voxelSphere,
} from './voxel.js';

export function floorMaterialFor(kind: RoomKind, mats: Record<VoxelMaterialKey, Material>) {
  switch (kind) {
    case 'entrance':
    case 'starter_tunnel':
    case 'spawner_den':
      return mats.dirt;
    case 'mossy_ruins':
      return mats.mossy;
    case 'fungal_cavern':
      return mats.fungus;
    case 'torchlit_hall':
    case 'treasure_vault':
      return mats.torchRock;
    case 'runic_chamber':
    case 'core_chamber':
      return mats.rockDark;
    case 'tutorial':
      return mats.leaf;
    default:
      return mats.floor;
  }
}

export function wallMaterialFor(kind: RoomKind, mats: Record<VoxelMaterialKey, Material>) {
  switch (kind) {
    case 'mossy_ruins':
      return mats.mossy;
    case 'fungal_cavern':
      return mats.fungus;
    case 'torchlit_hall':
    case 'treasure_vault':
      return mats.torchRock;
    case 'starter_tunnel':
    case 'corridor':
    case 'spawner_den':
      return mats.rockDark;
    case 'runic_chamber':
      return mats.runes;
    case 'tutorial':
      return mats.mossy;
    default:
      return mats.rock;
  }
}

/* ------------------------------------------------------------------ */
/* Plot drop props                                                     */
/* ------------------------------------------------------------------ */

/** Glowing letter with wax seal + floating plot badge. */
export function buildDropProp(drop: DroppedItemLike): Group {
  const g = new Group();
  if (drop.letterSubject) {
    // Adventurer letter: big gold envelope, red wax seal, LETTER label
    // — unmistakable next to violet plot drops.
    const envelope = voxelBox(
      colorMaterial('#ffd76b', { emissive: '#8a6a2b', emissiveIntensity: 0.7 }),
      0.85,
      0.1,
      0.6,
      0,
      0,
      0,
      0.3,
    );
    envelope.rotation.z = 0.14;
    g.add(envelope);
    const flap = voxelBox(colorMaterial('#e8b84d'), 0.7, 0.06, 0.34, 0, 0.07, -0.08, 0.3);
    flap.rotation.x = 0.35;
    g.add(flap);
    g.add(
      voxelBox(
        colorMaterial('#c22b3a', { basic: true }),
        0.2,
        0.12,
        0.2,
        0,
        0.09,
        0.05,
        Math.PI / 4,
      ),
    );
    const ring = voxelBox(
      colorMaterial('#ffd76b', { basic: true, transparent: true, opacity: 0.55 }),
      1.1,
      0.04,
      1.1,
      0,
      -0.5,
      0,
      Math.PI / 4,
    );
    g.add(ring);
    const label = makeTextSprite(`✉ LETTER · ${truncateText(drop.letterSubject, 30)}`, {
      lineHeight: 0.16,
      maxWorldWidth: 2.6,
      color: '#ffe9a8',
      borderColor: 'rgba(255, 215, 107, 0.9)',
      depthTest: false,
    });
    label.sprite.position.set(0, 0.68, 0);
    g.add(label.sprite);
    return g;
  }
  const parchment = colorMaterial('#f0e6cc', {
    emissive: '#8a6a2b',
    emissiveIntensity: 0.55,
  });
  const letter = voxelBox(parchment, 0.62, 0.08, 0.46, 0, 0, 0, 0.35);
  letter.rotation.z = 0.18;
  g.add(letter);
  g.add(
    voxelBox(colorMaterial('#c44dff', { basic: true }), 0.16, 0.1, 0.16, 0, 0.06, 0, Math.PI / 4),
  );
  g.add(voxelBox(colorMaterial('#7a2b3a'), 0.5, 0.05, 0.08, 0, 0.05, 0.12, 0.35));
  const ring = voxelBox(
    colorMaterial('#c44dff', { basic: true, transparent: true, opacity: 0.55 }),
    0.95,
    0.04,
    0.95,
    0,
    -0.5,
    0,
    Math.PI / 4,
  );
  g.add(ring);
  const title = drop.plotTitle || drop.name;
  const label = makeTextSprite(`✉ ${truncateText(title, 34)}`, {
    lineHeight: 0.16,
    maxWorldWidth: 2.2,
    color: '#f3d8ff',
    borderColor: 'rgba(196, 77, 255, 0.75)',
    depthTest: false,
  });
  label.sprite.position.set(0, 0.62, 0);
  g.add(label.sprite);
  return g;
}

/* ------------------------------------------------------------------ */
/* Inventory item props                                                */
/* ------------------------------------------------------------------ */

export function buildItemProp(item: InventoryItem): Group {
  const mats = getVoxelMaterials();
  const g = new Group();
  const s = `${item.name} ${item.tags.join(' ')}`.toLowerCase();
  const has = (...words: string[]) => words.some((w) => s.includes(w));

  if (has('sword', 'blade', 'dagger', 'weapon', 'axe', 'spear')) {
    g.add(voxelBox(colorMaterial('#cfd8e3'), 0.07, 0.62, 0.03, 0, 0.12, 0));
    const tip = voxelCone(colorMaterial('#cfd8e3'), 0.05, 0.16, 0, 0.5, 0);
    g.add(tip);
    g.add(voxelBox(mats.gold, 0.26, 0.06, 0.07, 0, -0.2, 0));
    g.add(voxelBox(mats.woodDark, 0.08, 0.2, 0.08, 0, -0.32, 0));
  } else if (has('potion', 'flask', 'elixir', 'vial', 'alchemy', 'brew')) {
    const color = has('health', 'red', 'blood')
      ? '#ff4d6d'
      : has('mana', 'blue')
        ? '#4dd2ff'
        : '#59ffc0';
    g.add(
      voxelSphere(
        colorMaterial(color, {
          transparent: true,
          opacity: 0.85,
          emissive: color,
          emissiveIntensity: 0.6,
        }),
        0.19,
        0,
        -0.05,
        0,
        1.1,
      ),
    );
    g.add(
      voxelBox(
        colorMaterial('#cfd8e3', { transparent: true, opacity: 0.6 }),
        0.1,
        0.2,
        0.1,
        0,
        0.24,
        0,
      ),
    );
    g.add(voxelBox(mats.wood, 0.12, 0.09, 0.12, 0, 0.37, 0));
  } else if (has('book', 'tome', 'scroll', 'letter', 'map', 'paper', 'knowledge')) {
    g.add(voxelBox(colorMaterial('#7a2b3a'), 0.42, 0.12, 0.32, 0, 0, 0, 0.3));
    g.add(voxelBox(colorMaterial('#f0e6cc'), 0.38, 0.09, 0.28, 0.02, 0.01, 0, 0.3));
    g.add(voxelBox(mats.gold, 0.14, 0.13, 0.14, 0, 0.02, 0, Math.PI / 4));
  } else if (has('gold', 'coin', 'treasure', 'money', 'gem', 'jewel', 'crystal')) {
    g.add(voxelCone(mats.gold, 0.3, 0.3, 0, -0.08, 0));
    g.add(voxelSphere(colorMaterial('#ff4d6d', { basic: true }), 0.1, 0.12, 0.12, 0.08));
    g.add(voxelSphere(colorMaterial('#4dd2ff', { basic: true }), 0.08, -0.14, 0.1, -0.05));
  } else if (has('mushroom', 'spore', 'fung', 'herb', 'plant')) {
    g.add(voxelBox(colorMaterial('#d8cfb8'), 0.16, 0.34, 0.16, 0, -0.08, 0));
    g.add(voxelCone(colorMaterial('#b84d4d'), 0.34, 0.3, 0, 0.22, 0));
    g.add(voxelSphere(colorMaterial('#f4efdd'), 0.06, 0.14, 0.34, 0.08, 0.6));
  } else if (has('key', 'lock')) {
    g.add(voxelBox(mats.gold, 0.07, 0.44, 0.05, 0, -0.05, 0));
    g.add(voxelBox(mats.gold, 0.2, 0.07, 0.05, 0.1, -0.22, 0));
    g.add(voxelBox(mats.gold, 0.14, 0.07, 0.05, 0.07, -0.1, 0));
    const bow = voxelSphere(mats.gold, 0.13, 0, 0.28, 0, 1);
    bow.scale.z = 0.35;
    g.add(bow);
  } else if (has('food', 'bread', 'meat', 'ration', 'cheese', 'apple')) {
    g.add(voxelSphere(colorMaterial('#c98f4d'), 0.24, 0, 0, 0, 0.75));
    g.add(voxelBox(colorMaterial('#8a6238'), 0.3, 0.06, 0.08, 0, 0.14, 0, 0.5));
  } else if (has('bone', 'skull', 'corpse', 'remains')) {
    g.add(voxelBox(mats.bone, 0.34, 0.3, 0.32, 0, 0.05, 0));
    g.add(voxelBox(colorMaterial('#14161c'), 0.08, 0.1, 0.04, -0.09, 0.08, 0.17));
    g.add(voxelBox(colorMaterial('#14161c'), 0.08, 0.1, 0.04, 0.09, 0.08, 0.17));
    g.add(voxelBox(mats.bone, 0.24, 0.1, 0.24, 0, -0.16, 0.02));
  } else if (has('armor', 'shield', 'helmet', 'gear', 'equipment')) {
    g.add(voxelBox(colorMaterial('#8a8f99'), 0.44, 0.52, 0.08, 0, 0, 0));
    g.add(voxelBox(mats.gold, 0.18, 0.3, 0.1, 0, 0, 0.01));
  } else {
    // Generic loot crate with a glowing seam.
    g.add(voxelBox(mats.wood, 0.44, 0.4, 0.44, 0, 0, 0, 0.4));
    g.add(voxelBox(mats.woodDark, 0.48, 0.1, 0.48, 0, 0.22, 0, 0.4));
    g.add(
      voxelBox(
        colorMaterial('#7fe7ff', { basic: true }),
        0.12,
        0.12,
        0.12,
        0,
        0.02,
        0.2,
        Math.PI / 4,
      ),
    );
  }
  // Soft glow ring so props read as interactive.
  const ring = voxelBox(
    colorMaterial('#7fe7ff', { basic: true, transparent: true, opacity: 0.35 }),
    0.62,
    0.03,
    0.62,
    0,
    -0.42,
    0,
    Math.PI / 4,
  );
  g.add(ring);
  return g;
}
