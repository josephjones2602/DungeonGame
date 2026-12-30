/**
 * Low-poly creature builders: monsters (by species + boss stage) and
 * intruders (by role/name keywords, since GameState carries no visual
 * preset).
 *
 * Stylized proportions, tapered limbs, faceted heads, readable
 * silhouettes, shared unit geometry and cached flat-shaded materials
 * throughout. Models are authored ~1.7m tall; the scene scales
 * them by PEOPLE_SCALE (0.65) against the 6m/4.5m rooms, so people read
 * small in a grand dungeon. The Guild Inspector and enforcement elite
 * stand out by colour, hat, seal glow, and banners — not bulk.
 * Adventurer gear follows threatLevel (see threatAppearance): ragged
 * browns at threat 1 up to radiant/ominous aura + banner at 6+, so a
 * party's danger reads at a glance and in the whole-dungeon overview.
 * Each group exposes animatable parts on userData:
 *   { jaw?, armL?, armR?, head?, body? }
 * The scene animates the whole group (bob/hop/wiggle) plus the jaw/arms.
 * Origin is at the feet, facing +Z.
 */
import { Group, type Material, type Mesh, type Object3D } from '@iwsdk/core';
import type { MonsterSpecies } from '../game/types.js';
import {
  colorMaterial,
  getLowPolyMaterials,
  makeGlowSprite,
  polyBox,
  polyCone,
  polyCrystal,
  polyPrism,
  polySphere,
} from './lowpoly.js';

export interface CreatureParts {
  jaw?: Object3D;
  armL?: Object3D;
  armR?: Object3D;
  legL?: Object3D;
  legR?: Object3D;
  head?: Object3D;
  body?: Object3D;
}

function box(
  parent: Group,
  material: Material,
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  ry = 0,
): Mesh {
  const mesh = polyBox(material, w, h, d, x, y, z, ry);
  parent.add(mesh);
  return mesh;
}

function cbox(
  parent: Group,
  color: string,
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  ry = 0,
): Mesh {
  return box(parent, colorMaterial(color), w, h, d, x, y, z, ry);
}

/** Tapered low-poly limb (prism narrowing toward the hand/foot). */
function limb(
  parent: Group,
  material: Material,
  radius: number,
  height: number,
  x: number,
  y: number,
  z: number,
): Mesh {
  const mesh = polyPrism(material, radius, height, x, y, z);
  mesh.rotation.x = Math.PI; // narrow end down
  parent.add(mesh);
  return mesh;
}
/** Two glowing eyes on the +Z face. */
function eyes(
  parent: Group,
  color: string,
  y: number,
  z: number,
  spread = 0.11,
  size = 0.07,
): void {
  const mat = colorMaterial(color, { basic: true });
  parent.add(polySphere(mat, size * 0.62, -spread, y, z, 1));
  parent.add(polySphere(mat, size * 0.62, spread, y, z, 1));
}

function crown(parent: Group, y: number, scale = 1): void {
  const gold = getLowPolyMaterials().gold;
  box(parent, gold, 0.44 * scale, 0.12 * scale, 0.44 * scale, 0, y, 0);
  for (const [x, z] of [
    [-0.17, -0.17],
    [0.17, -0.17],
    [-0.17, 0.17],
    [0.17, 0.17],
    [0, 0],
  ] as const) {
    const spike = polyCone(
      gold,
      0.07 * scale,
      0.22 * scale,
      x * scale,
      y + 0.16 * scale,
      z * scale,
    );
    parent.add(spike);
  }
  const gem = polyCrystal(
    colorMaterial('#ff4d6d', { basic: true }),
    0.06 * scale,
    0.16 * scale,
    0,
    y,
    0.24 * scale,
  );
  parent.add(gem);
}

function horns(parent: Group, y: number, spread: number, color = '#e8e0cc'): void {
  for (const side of [-1, 1]) {
    const horn = polyCone(colorMaterial(color), 0.08, 0.34, side * spread, y, 0);
    horn.rotation.z = -side * 0.5;
    parent.add(horn);
  }
}

/** Boss treatment: bigger, crown or horns, glowing ring at the feet. */
function bossify(group: Group, topY: number, style: 'crown' | 'horns' | 'both'): void {
  group.scale.multiplyScalar(1.45);
  if (style === 'crown' || style === 'both') crown(group, topY);
  if (style === 'horns' || style === 'both') horns(group, topY - 0.05, 0.3);
  const ring = polyBox(
    colorMaterial('#ffb84d', { basic: true, transparent: true, opacity: 0.55 }),
    1.15,
    0.04,
    1.15,
    0,
    0.03,
    0,
    Math.PI / 4,
  );
  ring.name = 'boss-ring';
  group.add(ring);
}

/* ------------------------------------------------------------------ */
/* Threat appearance (pure; pinned by tests/controls.test.ts)          */
/* ------------------------------------------------------------------ */

export interface ThreatAppearance {
  /** Normalised band: 1..6 (6 means 6+). */
  band: number;
  /** Armour / torso colour. */
  armor: string;
  /** Plume, tabard, banner, and weapon-glow colour. */
  accent: string;
  /** Weapon length multiplier. */
  weaponScale: number;
  /** Weapon/staff glow strength 0..1. */
  glow: number;
  /** Helmet plume (leaders earn one a band early). */
  plume: boolean;
  /** Back banner (radiant bands, and high-threat leaders). */
  banner: boolean;
  /** Aura ring/mote intensity 0..~1.4. */
  aura: number;
  /** Whole-model scale multiplier on top of PEOPLE_SCALE. */
  scale: number;
  /** Diegetic band name: ragged/leather/iron/steel/gilded/radiant. */
  label: string;
}

const THREAT_BANDS: ReadonlyArray<Omit<ThreatAppearance, 'band'>> = [
  // 1: ragged browns, no plume, short dull weapon.
  {
    armor: '#6b4a2f',
    accent: '#8a6a44',
    weaponScale: 0.8,
    glow: 0,
    plume: false,
    banner: false,
    aura: 0,
    scale: 0.96,
    label: 'ragged',
  },
  // 2: boiled leather.
  {
    armor: '#7a4a2b',
    accent: '#a63d40',
    weaponScale: 0.95,
    glow: 0,
    plume: false,
    banner: false,
    aura: 0,
    scale: 1,
    label: 'leather',
  },
  // 3: iron, faint weapon sheen.
  {
    armor: '#8a8f99',
    accent: '#5c6068',
    weaponScale: 1.05,
    glow: 0.15,
    plume: false,
    banner: false,
    aura: 0,
    scale: 1.02,
    label: 'iron',
  },
  // 4: bright steel + plume.
  {
    armor: '#b9bec9',
    accent: '#3d6ea6',
    weaponScale: 1.2,
    glow: 0.35,
    plume: true,
    banner: false,
    aura: 0.15,
    scale: 1.05,
    label: 'steel',
  },
  // 5: gilded plate, glowing weapon.
  {
    armor: '#c9a227',
    accent: '#fff3c8',
    weaponScale: 1.35,
    glow: 0.7,
    plume: true,
    banner: false,
    aura: 0.45,
    scale: 1.09,
    label: 'gilded',
  },
  // 6+: radiant/ominous — pale plate, red accent, aura + banner.
  {
    armor: '#d8d2e8',
    accent: '#ff4455',
    weaponScale: 1.55,
    glow: 1,
    plume: true,
    banner: true,
    aura: 1,
    scale: 1.14,
    label: 'radiant',
  },
];

/**
 * Pure threat -> look preset. Missing/invalid threat reads as band 1
 * (the pre-threat engine's parties). Above 6 the aura, weapon, and
 * scale keep growing a little, capped, so an extreme party still
 * out-reads a merely radiant one in overview. Leaders stand out:
 * plume from band 2, banner from band 5, slightly larger.
 */
export function threatAppearance(
  threatLevel: number | undefined | null,
  opts: { leader?: boolean } = {},
): ThreatAppearance {
  const raw = typeof threatLevel === 'number' && Number.isFinite(threatLevel) ? threatLevel : 1;
  const band = Math.max(1, Math.min(6, Math.round(raw)));
  const base = THREAT_BANDS[band - 1];
  const over = Math.max(0, raw - 6);
  const leader = opts.leader === true;
  return {
    band,
    armor: base.armor,
    accent: base.accent,
    weaponScale: Math.min(1.85, base.weaponScale + over * 0.06),
    glow: base.glow,
    plume: base.plume || (leader && band >= 2),
    banner: base.banner || (leader && band >= 5),
    aura: Math.min(1.4, base.aura + over * 0.1),
    scale: Math.min(1.24, base.scale + over * 0.02) * (leader ? 1.06 : 1),
    label: base.label,
  };
}

/** Boss-room / floor-boss theme colour (keyword-matched, stable). */
export function bossThemeColor(theme: string | undefined | null): string {
  const t = (theme ?? '').toLowerCase();
  if (/fire|flame|ember|ash|magma|forge/.test(t)) return '#ff7a1a';
  if (/frost|ice|winter|grave|bone|death|tomb/.test(t)) return '#7fe7ff';
  if (/fung|spore|moss|rot|swamp/.test(t)) return '#59ffc0';
  if (/gold|treasure|greed|vault/.test(t)) return '#ffd94d';
  if (/blood|war|rage|iron|blade/.test(t)) return '#ff4455';
  if (/void|shadow|dark|night|dream/.test(t)) return '#9a6bff';
  if (/water|drown|deep|tide/.test(t)) return '#2fd8c8';
  if (/rune|arcane|star|moon/.test(t)) return '#c44dff';
  return '#ffb84d';
}

/** Aura ring + orbiting motes; intensity scales size/opacity/count. */
function addAura(group: Group, color: string, intensity: number): void {
  if (intensity <= 0) return;
  const ring = polyBox(
    colorMaterial(color, {
      basic: true,
      transparent: true,
      opacity: Math.min(0.75, 0.25 + intensity * 0.4),
    }),
    1.05 + intensity * 0.35,
    0.04,
    1.05 + intensity * 0.35,
    0,
    0.03,
    0,
    Math.PI / 4,
  );
  ring.name = 'threat-aura';
  group.add(ring);
  const halo = makeGlowSprite(color, 1.5 + intensity * 0.7, 0.32);
  halo.position.set(0, 0.85, 0);
  halo.name = 'threat-aura';
  group.add(halo);
  const motes = Math.round(3 + intensity * 5);
  for (let i = 0; i < motes; i++) {
    const a = (i / motes) * Math.PI * 2;
    const mote = polyCrystal(
      colorMaterial(color, { basic: true, transparent: true, opacity: 0.85 }),
      0.045 + intensity * 0.03,
      0.16 + intensity * 0.08,
      Math.cos(a) * (0.5 + intensity * 0.18),
      0.55 + (i % 3) * 0.42,
      Math.sin(a) * (0.5 + intensity * 0.18),
    );
    mote.name = 'threat-aura';
    group.add(mote);
  }
}

/* ------------------------------------------------------------------ */
/* Monsters                                                            */
/* ------------------------------------------------------------------ */

export interface MonsterMeshOptions {
  /** Floor boss: imposing, theme-coloured, banner + aura. */
  floorBoss?: boolean;
  bossTheme?: string;
}

export function buildMonsterMesh(
  species: MonsterSpecies,
  stage: 1 | 2,
  opts: MonsterMeshOptions = {},
): Group {
  const g = new Group();
  const parts: CreatureParts = {};
  let topY = 1;

  switch (species) {
    case 'slime': {
      const body = polySphere(
        colorMaterial('#57d977', {
          transparent: true,
          opacity: 0.78,
          emissive: '#1d5c2e',
          emissiveIntensity: 0.7,
        }),
        0.44,
        0,
        0.36,
        0,
        0.82,
      );
      g.add(body);
      parts.body = body;
      g.add(
        polySphere(
          colorMaterial('#8ff0a8', { transparent: true, opacity: 0.85 }),
          0.28,
          0,
          0.72,
          0,
          0.55,
        ),
      );
      // Inner crystal core, visible through the jelly.
      g.add(polyCrystal(colorMaterial('#2e8f4e', { basic: true }), 0.13, 0.36, 0, 0.36, 0));
      eyes(g, '#12351d', 0.42, 0.4, 0.16, 0.09);
      topY = 0.86;
      break;
    }
    case 'skeleton': {
      const bone = getLowPolyMaterials().bone;
      limb(g, colorMaterial('#cfc7ae'), 0.09, 0.5, -0.14, 0.25, 0);
      limb(g, colorMaterial('#cfc7ae'), 0.09, 0.5, 0.14, 0.25, 0);
      // Ribcage: stacked slats with gaps.
      for (let i = 0; i < 3; i++) {
        box(g, bone, 0.52 - i * 0.05, 0.1, 0.34, 0, 0.62 + i * 0.17, 0);
      }
      box(g, bone, 0.14, 0.5, 0.14, 0, 0.78, -0.05);
      const armL = new Group();
      armL.position.set(-0.34, 1.02, 0);
      limb(armL, bone, 0.07, 0.55, 0, -0.26, 0);
      g.add(armL);
      const armR = new Group();
      armR.position.set(0.34, 1.02, 0);
      limb(armR, bone, 0.07, 0.55, 0, -0.26, 0);
      // Rusty sword in the right hand.
      cbox(armR, '#8a8f99', 0.07, 0.55, 0.03, 0, -0.78, 0.05);
      cbox(armR, '#6b4a26', 0.2, 0.06, 0.06, 0, -0.52, 0.05);
      g.add(armR);
      parts.armL = armL;
      parts.armR = armR;
      const head = new Group();
      head.position.set(0, 1.32, 0);
      head.add(polySphere(bone, 0.26, 0, 0.02, 0, 0.95));
      eyes(head, '#7fe7ff', 0.04, 0.23, 0.12, 0.09);
      cbox(head, '#2b2836', 0.08, 0.1, 0.03, 0, -0.08, 0.23); // nose hole
      const jaw = new Group();
      jaw.position.set(0, -0.2, -0.16);
      box(jaw, bone, 0.38, 0.12, 0.4, 0, -0.04, 0.16);
      for (let i = -1; i <= 1; i++) cbox(jaw, '#f4efdd', 0.07, 0.09, 0.03, i * 0.12, 0.05, 0.34);
      head.add(jaw);
      parts.jaw = jaw;
      parts.head = head;
      g.add(head);
      topY = 1.58;
      break;
    }
    case 'spider': {
      const dark = colorMaterial('#2e2438');
      const abdomen = polySphere(dark, 0.42, 0, 0.52, -0.28, 0.85);
      g.add(abdomen);
      parts.body = abdomen;
      const headMesh = polySphere(colorMaterial('#3d2f4d'), 0.3, 0, 0.48, 0.3, 0.9);
      g.add(headMesh);
      // Red hourglass-ish marking + many eyes.
      box(
        g,
        colorMaterial('#d93b4d', { basic: true }),
        0.16,
        0.05,
        0.16,
        0,
        0.88,
        -0.28,
        Math.PI / 4,
      );
      eyes(g, '#ff5566', 0.56, 0.57, 0.12, 0.07);
      eyes(g, '#ff5566', 0.44, 0.58, 0.2, 0.05);
      // Fangs.
      for (const side of [-1, 1]) {
        const fang = polyCone(colorMaterial('#e8e0cc'), 0.045, 0.2, side * 0.12, 0.3, 0.52);
        fang.rotation.x = Math.PI;
        g.add(fang);
      }
      // 8 legs: two segments each, splayed.
      for (const side of [-1, 1]) {
        for (let i = 0; i < 4; i++) {
          const z = 0.38 - i * 0.24;
          const upper = polyPrism(dark, 0.055, 0.55, side * 0.48, 0.62, z);
          upper.rotation.z = side * (Math.PI / 2 - 0.55);
          upper.rotation.y = -side * (i - 1.5) * 0.28;
          g.add(upper);
          const lower = limb(g, dark, 0.045, 0.62, side * 0.78, 0.3, z + (i - 1.5) * 0.14);
          lower.rotation.z = side * 0.25;
        }
      }
      topY = 0.95;
      break;
    }
    case 'goblin': {
      const skin = '#5da24a';
      limb(g, colorMaterial('#4a3520'), 0.1, 0.42, -0.14, 0.21, 0);
      limb(g, colorMaterial('#4a3520'), 0.1, 0.42, 0.14, 0.21, 0);
      const vest = polyPrism(colorMaterial('#7a4a2b'), 0.34, 0.52, 0, 0.68, 0);
      vest.scale.z = 0.48;
      vest.rotation.x = Math.PI;
      g.add(vest); // leather vest
      cbox(g, '#c9a227', 0.54, 0.1, 0.38, 0, 0.46, 0); // belt
      const armL = new Group();
      armL.position.set(-0.34, 0.88, 0);
      limb(armL, colorMaterial(skin), 0.085, 0.52, 0, -0.24, 0);
      g.add(armL);
      const armR = new Group();
      armR.position.set(0.34, 0.88, 0);
      limb(armR, colorMaterial(skin), 0.085, 0.52, 0, -0.24, 0);
      cbox(armR, '#b9bec9', 0.05, 0.34, 0.02, 0, -0.62, 0.04); // dagger
      g.add(armR);
      parts.armL = armL;
      parts.armR = armR;
      const head = new Group();
      head.position.set(0, 1.18, 0);
      head.add(polySphere(colorMaterial(skin), 0.27, 0, 0, 0, 0.92));
      // Huge pointy ears.
      for (const side of [-1, 1]) {
        const ear = polyCone(colorMaterial(skin), 0.11, 0.5, side * 0.42, 0.12, 0);
        ear.rotation.z = -side * 1.25;
        head.add(ear);
      }
      eyes(head, '#ffd94d', 0.05, 0.23, 0.13, 0.08);
      cbox(head, '#4c8a3d', 0.12, 0.18, 0.16, 0, -0.05, 0.28); // long nose
      // Toothy grin.
      cbox(head, '#20301c', 0.3, 0.09, 0.03, 0, -0.17, 0.23);
      for (const x of [-0.1, 0.02, 0.12]) cbox(head, '#f4efdd', 0.06, 0.1, 0.03, x, -0.13, 0.24);
      parts.head = head;
      g.add(head);
      topY = 1.46;
      break;
    }
    case 'mimic': {
      const wood = getLowPolyMaterials().woodDark;
      const gold = getLowPolyMaterials().gold;
      box(g, wood, 0.85, 0.5, 0.62, 0, 0.28, 0); // chest base
      box(g, gold, 0.88, 0.1, 0.65, 0, 0.55, 0); // rim
      // Lid hinged at the back, propped open — the jaw.
      const jaw = new Group();
      jaw.position.set(0, 0.6, -0.31);
      box(jaw, wood, 0.85, 0.34, 0.62, 0, 0.17, 0.31);
      box(jaw, gold, 0.88, 0.09, 0.65, 0, 0.02, 0.31);
      for (let i = -2; i <= 2; i++) {
        const tooth = polyCone(colorMaterial('#f4efdd'), 0.055, 0.18, i * 0.16, -0.06, 0.56);
        tooth.rotation.x = Math.PI;
        jaw.add(tooth);
      }
      jaw.rotation.x = -0.55;
      g.add(jaw);
      parts.jaw = jaw;
      // Tongue + lower teeth + gold inside.
      cbox(g, '#c94d6d', 0.4, 0.08, 0.45, 0, 0.58, 0.08);
      for (let i = -2; i <= 2; i++) {
        const tooth = polyCone(colorMaterial('#f4efdd'), 0.055, 0.18, i * 0.16, 0.66, 0.28);
        g.add(tooth);
      }
      box(g, gold, 0.6, 0.12, 0.4, 0, 0.6, -0.08);
      eyes(g, '#ffd94d', 0.38, 0.32, 0.2, 0.09);
      // Stubby legs.
      cbox(g, '#4a3220', 0.16, 0.14, 0.16, -0.28, 0.04, 0.18);
      cbox(g, '#4a3220', 0.16, 0.14, 0.16, 0.28, 0.04, 0.18);
      topY = 1.15;
      break;
    }
    case 'spore_priest': {
      const robe = '#4a5d3a';
      const bodyMesh = polyCone(colorMaterial(robe), 0.42, 1.05, 0, 0.52, 0);
      g.add(bodyMesh);
      parts.body = bodyMesh;
      g.add(polySphere(colorMaterial('#c9b896'), 0.23, 0, 1.22, 0, 0.95)); // pale head
      eyes(g, '#59ffc0', 1.26, 0.2, 0.11, 0.08);
      // Mushroom cap hat with glowing spots.
      const cap = polySphere(colorMaterial('#7a4da6'), 0.46, 0, 1.48, 0, 0.55);
      g.add(cap);
      for (const [x, z] of [
        [-0.22, 0.14],
        [0.18, -0.2],
        [0.26, 0.18],
        [-0.05, -0.3],
      ] as const) {
        const spot = polySphere(getLowPolyMaterials().fungusGlow, 0.07, x, 1.66, z, 0.5);
        g.add(spot);
      }
      const armL = new Group();
      armL.position.set(-0.3, 0.95, 0);
      limb(armL, colorMaterial(robe), 0.085, 0.5, 0, -0.22, 0);
      g.add(armL);
      const armR = new Group();
      armR.position.set(0.3, 0.95, 0);
      limb(armR, colorMaterial(robe), 0.085, 0.5, 0, -0.22, 0);
      // Spore staff.
      cbox(armR, '#5c4023', 0.06, 1.0, 0.06, 0.08, -0.1, 0.05);
      const sporeGlow = polyCrystal(getLowPolyMaterials().fungusGlow, 0.11, 0.34, 0.08, 0.52, 0.05);
      armR.add(sporeGlow);
      g.add(armR);
      parts.armL = armL;
      parts.armR = armR;
      topY = 1.78;
      break;
    }
    case 'gargoyle': {
      const rockMat = getLowPolyMaterials().rockDark;
      limb(g, colorMaterial('#3d3a47'), 0.12, 0.4, -0.17, 0.2, 0.05);
      limb(g, colorMaterial('#3d3a47'), 0.12, 0.4, 0.17, 0.2, 0.05);
      const torso = polyPrism(rockMat, 0.4, 0.64, 0, 0.72, 0);
      torso.scale.z = 0.58;
      torso.rotation.x = Math.PI;
      g.add(torso);
      parts.body = torso;
      const armL = new Group();
      armL.position.set(-0.42, 0.95, 0);
      limb(armL, rockMat, 0.115, 0.68, 0, -0.3, 0);
      for (let i = -1; i <= 1; i++) {
        const claw = polyCone(colorMaterial('#cfc7ae'), 0.04, 0.16, i * 0.07, -0.7, 0.08);
        claw.rotation.x = Math.PI / 2.4;
        armL.add(claw);
      }
      g.add(armL);
      const armR = new Group();
      armR.position.set(0.42, 0.95, 0);
      limb(armR, rockMat, 0.115, 0.68, 0, -0.3, 0);
      g.add(armR);
      parts.armL = armL;
      parts.armR = armR;
      // Bat wings.
      for (const side of [-1, 1]) {
        const wing = polyCone(colorMaterial('#4c4358'), 0.42, 0.95, side * 0.66, 1.08, -0.28);
        wing.scale.z = 0.14;
        wing.rotation.z = side * 1.15;
        wing.rotation.y = -side * 0.3;
        g.add(wing);
        const wingTip = polyCone(colorMaterial('#5a4f6e'), 0.28, 0.7, side * 0.98, 1.34, -0.34);
        wingTip.scale.z = 0.14;
        wingTip.rotation.z = side * 1.5;
        g.add(wingTip);
      }
      const head = new Group();
      head.position.set(0, 1.28, 0.04);
      head.add(polySphere(rockMat, 0.27, 0, 0, 0, 0.92));
      cbox(head, '#3d3a47', 0.34, 0.16, 0.2, 0, -0.16, 0.26); // snout
      eyes(head, '#ff9a3d', 0.08, 0.24, 0.13, 0.08);
      horns(head, 0.3, 0.24, '#8f8a9c');
      for (const x of [-0.1, 0.1]) {
        const fang = polyCone(colorMaterial('#f4efdd'), 0.04, 0.14, x, -0.28, 0.32);
        fang.rotation.x = Math.PI;
        head.add(fang);
      }
      parts.head = head;
      g.add(head);
      topY = 1.6;
      break;
    }
    case 'wraith': {
      const ghost = colorMaterial('#9ad8e8', {
        transparent: true,
        opacity: 0.55,
        emissive: '#2b6b7d',
        emissiveIntensity: 0.9,
      });
      const bodyMesh = polyCone(ghost, 0.44, 1.25, 0, 0.78, 0);
      bodyMesh.rotation.x = Math.PI; // tapers to a point at the bottom
      g.add(bodyMesh);
      parts.body = bodyMesh;
      const headMesh = polySphere(ghost, 0.3, 0, 1.42, 0, 1.1);
      g.add(headMesh);
      // Hood peak.
      const hood = polyCone(
        colorMaterial('#3d5a6b', { transparent: true, opacity: 0.8 }),
        0.34,
        0.55,
        0,
        1.72,
        -0.04,
      );
      g.add(hood);
      eyes(g, '#d8fbff', 1.46, 0.27, 0.11, 0.09);
      cbox(g, '#0e2a33', 0.12, 0.18, 0.03, 0, 1.24, 0.28); // wailing mouth
      const armL = new Group();
      armL.position.set(-0.34, 1.2, 0);
      limb(armL, ghost, 0.08, 0.6, 0, -0.26, 0);
      g.add(armL);
      const armR = new Group();
      armR.position.set(0.34, 1.2, 0);
      limb(armR, ghost, 0.08, 0.6, 0, -0.26, 0);
      g.add(armR);
      parts.armL = armL;
      parts.armR = armR;
      topY = 2.0;
      break;
    }
  }

  if (stage === 2) {
    bossify(g, topY, species === 'gargoyle' || species === 'spider' ? 'horns' : 'crown');
  }
  if (opts.floorBoss) {
    // Floor boss: distinct from a promoted boss — theme banner, aura,
    // extra bulk, crown AND horns whatever the species.
    const theme = bossThemeColor(opts.bossTheme);
    g.scale.multiplyScalar(1.3);
    crown(g, topY + 0.08, 1.25);
    horns(g, topY, 0.36, theme);
    cbox(g, '#3a2c1c', 0.08, 1.9, 0.08, 0, topY + 0.35, -0.42);
    cbox(g, theme, 0.72, 0.95, 0.05, 0, topY + 0.55, -0.45);
    const seal = polySphere(colorMaterial('#ffffff', { basic: true }), 0.13, 0, topY + 0.62, -0.45);
    g.add(seal);
    addAura(g, theme, 1.15);
  }
  g.userData.parts = parts;
  // Local (pre-boss-scale) height: the HP bar is a child of the scaled group.
  g.userData.topY = topY;
  return g;
}

/* ------------------------------------------------------------------ */
/* Intruders                                                           */
/* ------------------------------------------------------------------ */

interface IntruderLook {
  torso: string;
  legs: string;
  skin: string;
  hat: 'helmet' | 'hood' | 'wizard' | 'mushroom' | 'cap' | 'none';
  hatColor: string;
  gear: 'sword-shield' | 'dagger' | 'staff' | 'lute' | 'pack' | 'bow' | 'none';
  accent?: string;
}

function lookFor(role: string, name: string): IntruderLook {
  const s = `${role} ${name}`.toLowerCase();
  const has = (...words: string[]) => words.some((w) => s.includes(w));
  if (has('paladin', 'cleric', 'priest of', 'holy'))
    return {
      torso: '#e8e4d8',
      legs: '#c9c2ae',
      skin: '#e0b48f',
      hat: 'helmet',
      hatColor: '#c9a227',
      gear: 'sword-shield',
      accent: '#c9a227',
    };
  if (has('knight', 'fighter', 'warrior', 'guard', 'soldier', 'barbarian'))
    return {
      torso: '#8a8f99',
      legs: '#5c6068',
      skin: '#e0b48f',
      hat: 'helmet',
      hatColor: '#aab0bc',
      gear: 'sword-shield',
      accent: '#a63d40',
    };
  if (has('thief', 'rogue', 'assassin', 'burglar', 'pickpocket'))
    return {
      torso: '#3a3f4a',
      legs: '#2b2e36',
      skin: '#d9a878',
      hat: 'hood',
      hatColor: '#2e4a3a',
      gear: 'dagger',
    };
  if (has('mage', 'wizard', 'sorcer', 'warlock', 'witch', 'arcanist'))
    return {
      torso: '#4a3a7a',
      legs: '#382c5e',
      skin: '#e8c39a',
      hat: 'wizard',
      hatColor: '#4a3a7a',
      gear: 'staff',
      accent: '#ffd94d',
    };
  if (has('mycologist', 'fung', 'spore', 'mushroom', 'druid', 'herbalist'))
    return {
      torso: '#5d6b45',
      legs: '#4a5238',
      skin: '#e0b48f',
      hat: 'mushroom',
      hatColor: '#b84d4d',
      gear: 'pack',
    };
  if (has('hunter', 'ranger', 'archer', 'tracker'))
    return {
      torso: '#5c4a2e',
      legs: '#453722',
      skin: '#c98f5f',
      hat: 'hood',
      hatColor: '#4a5d3a',
      gear: 'bow',
    };
  if (has('scout', 'explorer', 'cartographer', 'delver', 'adventurer'))
    return {
      torso: '#7a5a38',
      legs: '#5c452a',
      skin: '#e0b48f',
      hat: 'cap',
      hatColor: '#a63d40',
      gear: 'pack',
    };
  if (has('bard', 'minstrel', 'singer', 'poet', 'performer'))
    return {
      torso: '#a63d6e',
      legs: '#6e2b4a',
      skin: '#e8c39a',
      hat: 'cap',
      hatColor: '#c9a227',
      gear: 'lute',
      accent: '#ffd94d',
    };
  if (has('cultist', 'acolyte', 'zealot', 'occult'))
    return {
      torso: '#33272e',
      legs: '#241b20',
      skin: '#d9c9b8',
      hat: 'hood',
      hatColor: '#4a2438',
      gear: 'dagger',
      accent: '#9a6bff',
    };
  if (has('merchant', 'trader', 'peddler', 'shopkeeper'))
    return {
      torso: '#8a6a2b',
      legs: '#5c4a2e',
      skin: '#d9a878',
      hat: 'cap',
      hatColor: '#3d6ea6',
      gear: 'pack',
    };
  if (has('scholar', 'scribe', 'librarian', 'sage', 'researcher'))
    return {
      torso: '#3d5a6b',
      legs: '#2e4450',
      skin: '#e8c39a',
      hat: 'none',
      hatColor: '#3d5a6b',
      gear: 'staff',
    };
  if (has('child', 'kid', 'orphan', 'urchin'))
    return {
      torso: '#b8863b',
      legs: '#7a5a38',
      skin: '#e8c39a',
      hat: 'cap',
      hatColor: '#4d9c57',
      gear: 'none',
    };
  if (has('inspector', 'guild inspector', 'auditor of the guild'))
    return {
      torso: '#f0e6cc',
      legs: '#3a2c5e',
      skin: '#e8c39a',
      hat: 'wizard',
      hatColor: '#3a2c5e',
      gear: 'staff',
      accent: '#ffd94d',
    };
  if (has('enforcer', 'enforcement', 'guild blade', 'guild executioner', 'inquisitor'))
    return {
      torso: '#1c1a26',
      legs: '#14121c',
      skin: '#d9c9b8',
      hat: 'helmet',
      hatColor: '#24222e',
      gear: 'sword-shield',
      accent: '#8a1622',
    };
  // Generic adventurer.
  return {
    torso: '#6b5a44',
    legs: '#4d4030',
    skin: '#e0b48f',
    hat: 'none',
    hatColor: '#6b5a44',
    gear: 'sword-shield',
  };
}

export interface IntruderMeshOptions {
  /** Guild Inspector: tall guild hat, cream/gold robe, glowing seal staff. */
  inspector?: boolean;
  /** Guild enforcement elite: dark armour, red plume, back banner. */
  enforcement?: boolean;
  /** Party threat level: drives armour/plume/aura via threatAppearance. */
  threatLevel?: number;
  /** Party leader: plume/banner a band early, slightly larger. */
  leader?: boolean;
}

export function buildIntruderMesh(
  role: string,
  name: string,
  opts: IntruderMeshOptions = {},
): Group {
  const look = lookFor(role, name);
  // Threat gear overrides role colours (inspector/enforcement keep
  // their guild look). Role still decides hat/gear silhouette.
  const threat =
    opts.threatLevel !== undefined && !opts.inspector && !opts.enforcement
      ? threatAppearance(opts.threatLevel, { leader: opts.leader })
      : null;
  if (threat) {
    look.torso = threat.armor;
    look.accent = threat.accent;
    if (look.hat === 'helmet' || look.hat === 'cap') look.hatColor = threat.armor;
    if (threat.band === 1) look.legs = '#4d4030'; // ragged browns
  }
  const weaponScale = threat?.weaponScale ?? 1;
  const weaponMat =
    threat && threat.glow >= 0.5 ? colorMaterial(threat.accent, { basic: true }) : null;
  const g = new Group();
  const parts: CreatureParts = {};

  // Tapered legs on hip pivots (scene swings them opposite the arms),
  // faceted boots, tapered torso, shoulder pauldrons.
  for (const side of [-1, 1] as const) {
    const leg = new Group();
    leg.position.set(side * 0.14, 0.54, 0);
    limb(leg, colorMaterial(look.legs), 0.105, 0.5, 0, -0.25, 0);
    const boot = polyCone(colorMaterial('#3a2c1c'), 0.11, 0.3, 0, -0.5, 0.06);
    boot.rotation.x = Math.PI / 2.3;
    boot.scale.y = 0.55;
    leg.add(boot);
    g.add(leg);
    if (side < 0) parts.legL = leg;
    else parts.legR = leg;
  }
  const torso = polyPrism(
    colorMaterial(look.torso, {
      metalness: threat && threat.band >= 3 ? 0.55 : 0.05,
      roughness: threat && threat.band >= 3 ? 0.42 : 0.85,
    }),
    0.36,
    0.64,
    0,
    0.85,
    0,
  );
  torso.scale.z = 0.52;
  torso.rotation.x = Math.PI; // broad shoulders, narrower waist
  g.add(torso);
  parts.body = torso;
  const belt = polyPrism(colorMaterial('#4a3520'), 0.3, 0.11, 0, 0.57, 0);
  belt.scale.z = 0.55;
  g.add(belt);
  if (look.accent) cbox(g, look.accent, 0.2, 0.36, 0.03, 0, 0.9, 0.17); // tabard/emblem
  for (const side of [-1, 1] as const) {
    const pauldron = polySphere(colorMaterial(look.torso), 0.15, side * 0.37, 1.12, 0, 0.75);
    g.add(pauldron);
  }

  const armL = new Group();
  armL.position.set(-0.37, 1.08, 0);
  limb(armL, colorMaterial(look.torso), 0.095, 0.56, 0, -0.25, 0);
  armL.add(polySphere(colorMaterial(look.skin), 0.085, 0, -0.58, 0, 0.95));
  g.add(armL);
  const armR = new Group();
  armR.position.set(0.37, 1.08, 0);
  limb(armR, colorMaterial(look.torso), 0.095, 0.56, 0, -0.25, 0);
  armR.add(polySphere(colorMaterial(look.skin), 0.085, 0, -0.58, 0, 0.95));
  g.add(armR);
  parts.armL = armL;
  parts.armR = armR;

  const head = new Group();
  head.position.set(0, 1.42, 0);
  head.add(polySphere(colorMaterial(look.skin), 0.245, 0, 0, 0, 1.02));
  eyes(head, '#241d16', 0.03, 0.225, 0.1, 0.065);
  cbox(head, '#8a5a3b', 0.16, 0.045, 0.03, 0, -0.14, 0.21); // mouth
  parts.head = head;
  g.add(head);

  switch (look.hat) {
    case 'helmet': {
      const helmMat = colorMaterial(look.hatColor, { metalness: 0.55, roughness: 0.42 });
      head.add(polySphere(helmMat, 0.29, 0, 0.1, 0, 0.85));
      const brim = polyPrism(helmMat, 0.32, 0.07, 0, 0.02, 0);
      head.add(brim);
      cbox(head, look.hatColor, 0.07, 0.22, 0.05, 0, -0.08, 0.26); // nasal guard
      // Plume only when threat/leader earns it (or pre-threat guild look).
      if (threat ? threat.plume : look.accent)
        cbox(head, look.accent ?? '#a63d40', 0.1, 0.34, 0.48, 0, 0.48, 0);
      break;
    }
    case 'hood': {
      const hoodMesh = polySphere(colorMaterial(look.hatColor), 0.32, 0, 0.06, -0.07, 1.05);
      head.add(hoodMesh);
      // Re-show the face by pushing a skin panel forward.
      head.add(polySphere(colorMaterial(look.skin), 0.22, 0, -0.02, 0.09, 1.0));
      eyes(head, '#241d16', 0.03, 0.29, 0.1, 0.065);
      const peak = polyCone(colorMaterial(look.hatColor), 0.3, 0.4, 0, 0.48, -0.08);
      head.add(peak);
      break;
    }
    case 'wizard': {
      head.add(polyPrism(colorMaterial(look.hatColor), 0.42, 0.06, 0, 0.24, 0)); // brim
      const cone = polyCone(colorMaterial(look.hatColor), 0.34, 0.85, 0.05, 0.68, 0);
      cone.rotation.z = 0.14;
      head.add(cone);
      const star = polyCrystal(
        colorMaterial('#ffd94d', { basic: true }),
        0.07,
        0.22,
        0.18,
        1.08,
        0,
      );
      head.add(star);
      cbox(head, '#ddd6c2', 0.3, 0.42, 0.1, 0, -0.34, 0.18); // beard
      break;
    }
    case 'mushroom': {
      const cap = polySphere(colorMaterial(look.hatColor), 0.44, 0, 0.3, 0, 0.55);
      head.add(cap);
      for (const [x, z] of [
        [-0.2, 0.16],
        [0.22, -0.1],
        [0.05, 0.3],
      ] as const) {
        const spot = polySphere(colorMaterial('#f4efdd'), 0.08, x, 0.5, z, 0.5);
        head.add(spot);
      }
      break;
    }
    case 'cap': {
      head.add(polySphere(colorMaterial(look.hatColor), 0.27, 0, 0.16, 0, 0.62));
      const peak = polyCone(colorMaterial(look.hatColor), 0.2, 0.34, 0, 0.18, 0.34);
      peak.rotation.x = Math.PI / 2.2;
      peak.scale.y = 0.4;
      head.add(peak);
      break;
    }
    case 'none': {
      head.add(polySphere(colorMaterial('#4a3520'), 0.26, 0, 0.1, -0.03, 0.72)); // hair
      break;
    }
  }

  switch (look.gear) {
    case 'sword-shield': {
      const bladeLen = 0.62 * weaponScale;
      const blade = polyCrystal(
        weaponMat ?? colorMaterial('#cfd8e3', { metalness: 0.8, roughness: 0.3 }),
        0.055,
        bladeLen,
        0,
        -0.62 - bladeLen / 2,
        0.06,
      );
      blade.scale.z = 0.4;
      armR.add(blade);
      cbox(armR, '#c9a227', 0.22, 0.06, 0.06, 0, -0.62, 0.06);
      // Kite shield: flattened inverted cone with a boss gem.
      const shield = polyCone(
        colorMaterial(look.accent ?? '#7a4a2b', { metalness: 0.35, roughness: 0.5 }),
        0.3,
        0.68,
        -0.08,
        -0.42,
        0.16,
      );
      shield.rotation.x = Math.PI;
      shield.rotation.y = 0.25;
      shield.scale.z = 0.32;
      armL.add(shield);
      armL.add(polyCrystal(getLowPolyMaterials().gold, 0.06, 0.18, -0.08, -0.3, 0.26));
      break;
    }
    case 'dagger': {
      const bladeLen = 0.34 * weaponScale;
      const dagger = polyCrystal(
        weaponMat ?? colorMaterial('#cfd8e3', { metalness: 0.8, roughness: 0.3 }),
        0.045,
        bladeLen,
        0,
        -0.62 - bladeLen / 2,
        0.05,
      );
      dagger.scale.z = 0.4;
      armR.add(dagger);
      // Second dagger in the off hand — rogue silhouette.
      const offhand = polyCrystal(
        weaponMat ?? colorMaterial('#cfd8e3', { metalness: 0.8, roughness: 0.3 }),
        0.04,
        bladeLen * 0.85,
        0,
        -0.62 - bladeLen * 0.42,
        0.05,
      );
      offhand.scale.z = 0.4;
      armL.add(offhand);
      break;
    }
    case 'staff': {
      limb(armR, colorMaterial('#5c4023'), 0.04, 1.5, 0.06, -0.35, 0.06);
      const staffGlow = polyCrystal(
        colorMaterial(look.accent ?? '#7fe7ff', { basic: true }),
        0.11 * (0.8 + weaponScale * 0.35),
        0.4,
        0.06,
        0.52,
        0.06,
      );
      armR.add(staffGlow);
      break;
    }
    case 'lute': {
      const luteBody = polySphere(getLowPolyMaterials().wood, 0.26, 0.1, -0.55, 0.22, 1.15);
      armR.add(luteBody);
      const neck = cbox(armR, '#5c4023', 0.07, 0.5, 0.05, -0.12, -0.3, 0.22);
      neck.rotation.z = 0.7;
      break;
    }
    case 'pack': {
      cbox(g, '#6b4a26', 0.46, 0.56, 0.24, 0, 0.9, -0.31); // backpack
      const bedroll = polySphere(colorMaterial('#a63d40'), 0.14, 0, 1.26, -0.31, 0.8);
      bedroll.scale.x = 0.85;
      g.add(bedroll);
      break;
    }
    case 'bow': {
      const bow = cbox(armL, '#5c4023', 0.05, 0.95 * weaponScale, 0.05, -0.05, -0.45, 0.16);
      bow.rotation.z = 0.12;
      cbox(g, '#4a3520', 0.16, 0.5, 0.16, 0.18, 0.98, -0.26); // quiver
      break;
    }
    case 'none':
      break;
  }

  if (threat) {
    // Plume for non-helmet silhouettes, banner + aura at high bands,
    // and the band's slight scale (scene reads group.scale.x).
    if (threat.plume && look.hat !== 'helmet') {
      cbox(head, threat.accent, 0.1, 0.36, 0.46, 0, 0.52, -0.04);
    }
    if (threat.banner) {
      cbox(g, '#3a2c1c', 0.07, 1.6, 0.07, 0, 1.45, -0.32);
      cbox(g, threat.accent, 0.56, 0.78, 0.05, 0, 1.82, -0.34);
      cbox(g, threat.armor, 0.2, 0.2, 0.06, 0, 1.9, -0.34);
      g.userData.topY = 2.25;
    }
    addAura(g, threat.accent, threat.aura);
    g.scale.multiplyScalar(threat.scale);
  }

  if (opts.inspector) {
    // Cream robe skirt + gold sash + tall guild hat with a glowing seal,
    // so he reads at a glance even at PEOPLE_SCALE. Staff seal glows.
    const robe = polyCone(colorMaterial('#f0e6cc'), 0.46, 0.85, 0, 0.42, 0);
    g.add(robe);
    cbox(g, '#ffd94d', 0.6, 0.12, 0.4, 0, 0.98, 0); // sash
    head.add(polyPrism(colorMaterial('#3a2c5e'), 0.38, 0.09, 0, 0.3, 0)); // hat brim
    head.add(polyPrism(colorMaterial('#3a2c5e'), 0.27, 0.62, 0, 0.64, 0)); // tall crown
    const seal = polyCrystal(colorMaterial('#ffd94d', { basic: true }), 0.11, 0.34, 0, 0.64, 0.26);
    head.add(seal);
    const halo = polyBox(
      colorMaterial('#ffd94d', { basic: true, transparent: true, opacity: 0.5 }),
      0.85,
      0.05,
      0.85,
      0,
      0.04,
      0,
      Math.PI / 4,
    );
    g.add(halo);
    g.userData.topY = 2.45;
  } else if (opts.enforcement) {
    // Dark plate, red plume already via accent, guild banner on the back.
    const breastplate = polyPrism(
      colorMaterial('#24222e', { metalness: 0.6, roughness: 0.4 }),
      0.4,
      0.52,
      0,
      0.92,
      0,
    );
    breastplate.scale.z = 0.55;
    breastplate.rotation.x = Math.PI;
    g.add(breastplate);
    cbox(g, '#8a1622', 0.2, 0.3, 0.03, 0, 0.95, 0.22); // guild mark
    cbox(g, '#3a2c1c', 0.07, 1.5, 0.07, 0, 1.35, -0.3); // banner pole
    cbox(g, '#8a1622', 0.52, 0.72, 0.05, 0, 1.72, -0.32); // banner
    cbox(g, '#ffd94d', 0.18, 0.18, 0.06, 0, 1.78, -0.32); // seal diamond
    g.userData.topY = 2.1;
  }

  g.userData.parts = parts;
  if (!opts.inspector && !opts.enforcement && g.userData.topY === undefined) g.userData.topY = 1.7;
  return g;
}
