/**
 * Low-poly 3D helpers for the Dungeon Core scene.
 *
 * Art direction: stylized flat-shaded low-poly. Every surface is a faceted
 * MeshStandardMaterial (flatShading) over low-segment geometry whose
 * vertices are deterministically jittered and whose faces carry seeded
 * vertex-colour variation, so stone, wood, and cloth feel hand-crafted
 * rather than uniform. No pixel-art textures anywhere; the only canvas
 * texture is a soft radial gradient for fake glow sprites. Everything is
 * procedural — no binary assets.
 *
 * Palette (see PALETTE): deep blue-violet dungeon stone, warm torch amber,
 * mana cyan/violet, moss and fungal greens, bone, and gold. Threat-band
 * colours for adventurers live in creatures.ts and are preserved for
 * readability.
 *
 * Performance (Quest 2): shared unit geometries + cached materials, an
 * InstancedMesh batcher (per-instance colour jitter) so a room shell is a
 * handful of draw calls, and no per-frame allocation in the factories.
 *
 * Import Three.js ONLY from '@iwsdk/core' (it re-exports Three; importing
 * 'three' directly would create a duplicate instance).
 */
import {
  BoxGeometry,
  BufferAttribute,
  type BufferGeometry,
  CanvasTexture,
  Color,
  ConeGeometry,
  CylinderGeometry,
  Euler,
  type Group,
  IcosahedronGeometry,
  InstancedMesh,
  type Material,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  type Object3D,
  OctahedronGeometry,
  Quaternion,
  Sprite,
  SpriteMaterial,
  SRGBColorSpace,
  type Texture,
  Vector3,
} from '@iwsdk/core';
import { hashString, mulberry32 } from '../util';

export { hashString, mulberry32 };

/** Deterministic phase in [0, 2π) for an entity id (animation offsets). */
export function phaseFor(id: string): number {
  return (hashString(id) % 6283) / 1000;
}

/* ------------------------------------------------------------------ */
/* Palette                                                             */
/* ------------------------------------------------------------------ */

/**
 * The dungeon palette. Stone runs blue-violet (cool) so warm torch amber
 * and mana cyan/violet glow read as light sources against it; moss/fungal
 * greens mark living rooms; bone and gold are accents.
 */
export const PALETTE = {
  stone: '#6f6a86',
  stoneDark: '#4a4560',
  stoneDeep: '#332f47',
  floorStone: '#5b5674',
  dirt: '#5d4a36',
  moss: '#5d7a52',
  mossBright: '#7fae5f',
  fungal: '#2f5c4a',
  fungalGlow: '#59ffc0',
  wood: '#96683c',
  woodDark: '#654325',
  iron: '#7d8593',
  ironDark: '#454b57',
  gold: '#e9b93f',
  goldBright: '#ffe98a',
  bone: '#e6dcc4',
  torchAmber: '#ffb84d',
  flameCore: '#fff3c4',
  manaCyan: '#59d8ff',
  manaViolet: '#9a6bff',
  crystal: '#7fe7ff',
  leaf: '#4d8a3d',
  fog: '#16121f',
  skyTop: '#2c3a6e',
  skyHorizon: '#cfe8ff',
} as const;

/**
 * Deterministic per-face/per-instance colour jitter: same seed, same
 * colour, forever. `amount` is the max lightness swing (HSL L units).
 */
export function jitterColor(hex: string, seed: number, amount = 0.05): Color {
  const rng = mulberry32(seed >>> 0);
  const c = new Color(hex);
  c.offsetHSL((rng() - 0.5) * 0.02, (rng() - 0.5) * 0.04, (rng() - 0.5) * 2 * amount);
  return c;
}

/* ------------------------------------------------------------------ */
/* Faceted geometry                                                    */
/* ------------------------------------------------------------------ */

/**
 * Turn a geometry into flat-shaded low-poly: de-index, jitter vertices by
 * a position hash (coincident vertices move together, so no cracks),
 * paint each face a seeded near-white tint (materials multiply it), and
 * recompute normals — non-indexed triangles give true facets.
 */
export function facetGeometry(
  source: BufferGeometry,
  seed: number,
  jitter = 0.03,
  tintSwing = 0.16,
): BufferGeometry {
  const geo = source.index ? source.toNonIndexed() : source.clone();
  const pos = geo.getAttribute('position');
  const offsets = new Map<string, [number, number, number]>();
  const rng = mulberry32(seed >>> 0);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const key = `${Math.round(x * 512)},${Math.round(y * 512)},${Math.round(z * 512)}`;
    let off = offsets.get(key);
    if (!off) {
      off = [(rng() - 0.5) * 2 * jitter, (rng() - 0.5) * 2 * jitter, (rng() - 0.5) * 2 * jitter];
      offsets.set(key, off);
    }
    pos.setXYZ(i, x + off[0], y + off[1], z + off[2]);
  }
  // Per-face tint: warm/cool-leaning near-white, seeded by face centroid.
  const colors = new Float32Array(pos.count * 3);
  const tint = new Color();
  for (let f = 0; f < pos.count; f += 3) {
    const cx = (pos.getX(f) + pos.getX(f + 1) + pos.getX(f + 2)) / 3;
    const cy = (pos.getY(f) + pos.getY(f + 1) + pos.getY(f + 2)) / 3;
    const cz = (pos.getZ(f) + pos.getZ(f + 1) + pos.getZ(f + 2)) / 3;
    const faceSeed = hashString(
      `${seed}:${Math.round(cx * 256)},${Math.round(cy * 256)},${Math.round(cz * 256)}`,
    );
    const frng = mulberry32(faceSeed);
    const v = 1 - tintSwing / 2 + frng() * tintSwing;
    tint.setRGB(v * (0.97 + frng() * 0.06), v, v * (0.97 + frng() * 0.06));
    for (let k = 0; k < 3; k++) {
      colors[(f + k) * 3] = tint.r;
      colors[(f + k) * 3 + 1] = tint.g;
      colors[(f + k) * 3 + 2] = tint.b;
    }
  }
  geo.setAttribute('color', new BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  return geo;
}

/** Shared faceted unit geometries, scaled per mesh/instance. */
export const UNIT_BOX = facetGeometry(new BoxGeometry(1, 1, 1, 2, 2, 2), 101, 0.022);
export const UNIT_CONE = facetGeometry(new ConeGeometry(0.5, 1, 7, 2), 202, 0.02);
export const UNIT_SPHERE = facetGeometry(new IcosahedronGeometry(0.5, 0), 303, 0.012);
/** Tapered 7-sided pillar/prism (top narrower than base). */
export const UNIT_PRISM = facetGeometry(new CylinderGeometry(0.36, 0.5, 1, 7, 1), 404, 0.015);
/** Elongated octahedron crystal, scaled per mesh. */
export const UNIT_CRYSTAL = facetGeometry(new OctahedronGeometry(0.5, 0), 505, 0.01, 0.1);
/** Irregular rock variants (heavy jitter), picked by position hash. */
export const ROCK_VARIANTS = [
  facetGeometry(new IcosahedronGeometry(0.5, 0), 606, 0.11, 0.22),
  facetGeometry(new IcosahedronGeometry(0.5, 0), 707, 0.13, 0.22),
  facetGeometry(new IcosahedronGeometry(0.5, 0), 808, 0.1, 0.22),
];
for (const geo of [UNIT_BOX, UNIT_CONE, UNIT_SPHERE, UNIT_PRISM, UNIT_CRYSTAL, ...ROCK_VARIANTS]) {
  geo.userData.shared = true;
}

export type PolyGeometryKind = 'box' | 'cone' | 'sphere' | 'prism' | 'crystal' | 'rock';

export function geometryFor(kind: PolyGeometryKind, seed = 0): BufferGeometry {
  switch (kind) {
    case 'cone':
      return UNIT_CONE;
    case 'sphere':
      return UNIT_SPHERE;
    case 'prism':
      return UNIT_PRISM;
    case 'crystal':
      return UNIT_CRYSTAL;
    case 'rock':
      return ROCK_VARIANTS[Math.abs(seed) % ROCK_VARIANTS.length];
    default:
      return UNIT_BOX;
  }
}

/** Triangle count of a (non-indexed) geometry — for perf reporting/tests. */
export function triangleCount(geo: BufferGeometry): number {
  const pos = geo.getAttribute('position');
  return Math.floor((geo.index ? geo.index.count : pos.count) / 3);
}

/* ------------------------------------------------------------------ */
/* Materials                                                           */
/* ------------------------------------------------------------------ */

export type LowPolyMaterialKey =
  | 'rock'
  | 'rockDark'
  | 'mossy'
  | 'floor'
  | 'dirt'
  | 'wood'
  | 'woodDark'
  | 'books'
  | 'iron'
  | 'fungus'
  | 'fungusGlow'
  | 'gold'
  | 'torchRock'
  | 'runes'
  | 'crystal'
  | 'leaf'
  | 'bone';

interface StandardOpts {
  roughness?: number;
  metalness?: number;
  emissive?: string;
  emissiveIntensity?: number;
  transparent?: boolean;
  opacity?: number;
}

function standard(color: string, opts: StandardOpts = {}): MeshStandardMaterial {
  return new MeshStandardMaterial({
    color,
    flatShading: true,
    vertexColors: true,
    roughness: opts.roughness ?? 0.9,
    metalness: opts.metalness ?? 0,
    emissive: opts.emissive ?? '#000000',
    emissiveIntensity: opts.emissiveIntensity ?? 1,
    transparent: opts.transparent ?? (opts.opacity !== undefined && opts.opacity < 1),
    opacity: opts.opacity ?? 1,
  });
}

let materialCache: Record<LowPolyMaterialKey, Material> | null = null;

/** Shared dungeon materials (created lazily, once). */
export function getLowPolyMaterials(): Record<LowPolyMaterialKey, Material> {
  if (materialCache) return materialCache;
  materialCache = {
    rock: standard(PALETTE.stone),
    rockDark: standard(PALETTE.stoneDark),
    mossy: standard(PALETTE.moss),
    floor: standard(PALETTE.floorStone),
    dirt: standard(PALETTE.dirt, { roughness: 1 }),
    wood: standard(PALETTE.wood, { roughness: 0.85 }),
    woodDark: standard(PALETTE.woodDark, { roughness: 0.85 }),
    books: standard('#7a4a3a', { roughness: 0.8 }),
    iron: standard(PALETTE.iron, { roughness: 0.42, metalness: 0.72 }),
    fungus: standard(PALETTE.fungal, { emissive: '#1d5c3f', emissiveIntensity: 0.55 }),
    fungusGlow: standard(PALETTE.fungalGlow, {
      emissive: PALETTE.fungalGlow,
      emissiveIntensity: 1.5,
      roughness: 0.4,
    }),
    gold: standard(PALETTE.gold, { roughness: 0.32, metalness: 0.85 }),
    torchRock: standard('#8a7358'),
    runes: standard('#3a2f5c', {
      emissive: PALETTE.manaViolet,
      emissiveIntensity: 1.15,
      roughness: 0.6,
    }),
    crystal: standard('#2b7d99', {
      emissive: PALETTE.crystal,
      emissiveIntensity: 1.35,
      roughness: 0.25,
      metalness: 0.1,
    }),
    leaf: standard(PALETTE.leaf, { roughness: 0.95 }),
    bone: standard(PALETTE.bone, { roughness: 0.75 }),
  };
  return materialCache;
}

export interface ColorMaterialOptions {
  emissive?: string;
  emissiveIntensity?: number;
  transparent?: boolean;
  opacity?: number;
  basic?: boolean;
  roughness?: number;
  metalness?: number;
}

const colorMaterialCache = new Map<string, Material>();

/** Cached flat-shaded colour material for creatures/props. */
export function colorMaterial(color: string, opts: ColorMaterialOptions = {}): Material {
  const key = [
    color,
    opts.emissive ?? '',
    opts.emissiveIntensity ?? 1,
    opts.opacity ?? 1,
    opts.basic ? 1 : 0,
    opts.roughness ?? 0.85,
    opts.metalness ?? 0,
  ].join('|');
  const cached = colorMaterialCache.get(key);
  if (cached) return cached;
  const mat = opts.basic
    ? new MeshBasicMaterial({
        color,
        vertexColors: true,
        transparent: opts.transparent ?? (opts.opacity !== undefined && opts.opacity < 1),
        opacity: opts.opacity ?? 1,
      })
    : standard(color, {
        roughness: opts.roughness ?? 0.85,
        metalness: opts.metalness ?? 0,
        emissive: opts.emissive,
        emissiveIntensity: opts.emissiveIntensity,
        transparent: opts.transparent,
        opacity: opts.opacity,
      });
  colorMaterialCache.set(key, mat);
  return mat;
}

/* ------------------------------------------------------------------ */
/* Glow sprites (fake point-light halos)                               */
/* ------------------------------------------------------------------ */

let glowTexture: Texture | null = null;

function getGlowTexture(): Texture {
  if (glowTexture) return glowTexture;
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2d canvas context unavailable');
  const grad = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.35, 'rgba(255,255,255,0.45)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  glowTexture = new CanvasTexture(canvas);
  glowTexture.colorSpace = SRGBColorSpace;
  return glowTexture;
}

/** Soft additive halo sprite — cheap torch/Core/item glow. */
export function makeGlowSprite(color: string, scale: number, opacity = 0.55): Sprite {
  const mat = new SpriteMaterial({
    map: getGlowTexture(),
    color,
    transparent: true,
    opacity,
    depthWrite: false,
  });
  mat.userData.owned = true;
  const sprite = new Sprite(mat);
  sprite.scale.set(scale, scale, 1);
  return sprite;
}

/* ------------------------------------------------------------------ */
/* Mesh factories                                                      */
/* ------------------------------------------------------------------ */

function place(mesh: Mesh, x: number, y: number, z: number, ry = 0): Mesh {
  mesh.position.set(x, y, z);
  if (ry !== 0) mesh.rotation.y = ry;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  return mesh;
}

/** A scaled faceted box. Position is the centre. */
export function polyBox(
  material: Material,
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  ry = 0,
): Mesh {
  const mesh = new Mesh(UNIT_BOX, material);
  mesh.scale.set(w, h, d);
  return place(mesh, x, y, z, ry);
}

export function polyCone(
  material: Material,
  radius: number,
  height: number,
  x: number,
  y: number,
  z: number,
): Mesh {
  const mesh = new Mesh(UNIT_CONE, material);
  mesh.scale.set(radius * 2, height, radius * 2);
  return place(mesh, x, y, z);
}

/** Faceted icosahedron "sphere" (heads, caps, piles). */
export function polySphere(
  material: Material,
  radius: number,
  x: number,
  y: number,
  z: number,
  squashY = 1,
): Mesh {
  const mesh = new Mesh(UNIT_SPHERE, material);
  mesh.scale.set(radius * 2, radius * 2 * squashY, radius * 2);
  return place(mesh, x, y, z);
}

/** Irregular rock; variant + facing seeded by position. */
export function polyRock(
  material: Material,
  radius: number,
  x: number,
  y: number,
  z: number,
  squashY = 0.8,
): Mesh {
  const seed = hashString(`rock:${Math.round(x * 16)},${Math.round(y * 16)},${Math.round(z * 16)}`);
  const mesh = new Mesh(geometryFor('rock', seed), material);
  mesh.scale.set(radius * 2, radius * 2 * squashY, radius * 2);
  mesh.rotation.set((seed % 628) / 1000, ((seed >> 4) % 628) / 1000, 0);
  return place(mesh, x, y, z);
}

/** Tapered pillar/prism, base radius `radius`, narrowing upward. */
export function polyPrism(
  material: Material,
  radius: number,
  height: number,
  x: number,
  y: number,
  z: number,
  ry = 0,
): Mesh {
  const mesh = new Mesh(UNIT_PRISM, material);
  mesh.scale.set(radius * 2, height, radius * 2);
  return place(mesh, x, y, z, ry);
}

/** Elongated faceted crystal shard, optionally tilted. */
export function polyCrystal(
  material: Material,
  radius: number,
  height: number,
  x: number,
  y: number,
  z: number,
  tilt = 0,
  ry = 0,
): Mesh {
  const mesh = new Mesh(UNIT_CRYSTAL, material);
  mesh.scale.set(radius * 2, height, radius * 2);
  mesh.rotation.set(tilt, ry, tilt * 0.6);
  return place(mesh, x, y, z);
}

/* ------------------------------------------------------------------ */
/* Instanced batching                                                  */
/* ------------------------------------------------------------------ */

export interface InstanceOptions {
  geometry?: PolyGeometryKind;
  rx?: number;
  rz?: number;
  /** Extra colour multiplied into the per-instance jitter. */
  tint?: string;
  /** Seed for colour jitter / rock variant; defaults to position hash. */
  seed?: number;
  /** Lightness swing for instance jitter (default 0.055). */
  jitter?: number;
}

interface InstanceSpec {
  x: number;
  y: number;
  z: number;
  sx: number;
  sy: number;
  sz: number;
  rx: number;
  ry: number;
  rz: number;
  tint?: string;
  seed: number;
  jitter: number;
}

/**
 * Collects instances per (material, geometry), then emits one
 * InstancedMesh per pair with seeded per-instance colour jitter.
 * Build-time only — allocations here are fine.
 */
export class InstanceBatch {
  private readonly byKey = new Map<
    string,
    { material: Material; kind: PolyGeometryKind; list: InstanceSpec[] }
  >();

  add(
    material: Material,
    x: number,
    y: number,
    z: number,
    sx = 1,
    sy = 1,
    sz = 1,
    ry = 0,
    opts: InstanceOptions = {},
  ): void {
    const kind = opts.geometry ?? 'box';
    const key = `${material.uuid}|${kind}`;
    let entry = this.byKey.get(key);
    if (!entry) {
      entry = { material, kind, list: [] };
      this.byKey.set(key, entry);
    }
    entry.list.push({
      x,
      y,
      z,
      sx,
      sy,
      sz,
      rx: opts.rx ?? 0,
      ry,
      rz: opts.rz ?? 0,
      tint: opts.tint,
      seed:
        opts.seed ??
        hashString(`inst:${Math.round(x * 32)},${Math.round(y * 32)},${Math.round(z * 32)}`),
      jitter: opts.jitter ?? 0.055,
    });
  }

  /** Number of InstancedMeshes buildInto will emit (draw calls). */
  get drawCalls(): number {
    return this.byKey.size;
  }

  buildInto(group: Group): void {
    const matrix = new Matrix4();
    const pos = new Vector3();
    const scale = new Vector3();
    const quat = new Quaternion();
    const euler = new Euler();
    const color = new Color();
    for (const { material, kind, list } of this.byKey.values()) {
      if (list.length === 0) continue;
      // Rocks split across variants by seed for variety.
      const buckets =
        kind === 'rock'
          ? ROCK_VARIANTS.map((geo, v) => ({
              geo,
              items: list.filter((s) => Math.abs(s.seed) % ROCK_VARIANTS.length === v),
            })).filter((b) => b.items.length > 0)
          : [{ geo: geometryFor(kind), items: list }];
      for (const { geo, items } of buckets) {
        const inst = new InstancedMesh(geo, material, items.length);
        for (let i = 0; i < items.length; i++) {
          const s = items[i];
          pos.set(s.x, s.y, s.z);
          scale.set(s.sx, s.sy, s.sz);
          euler.set(s.rx, s.ry, s.rz);
          quat.setFromEuler(euler);
          matrix.compose(pos, quat, scale);
          inst.setMatrixAt(i, matrix);
          color.copy(jitterColor('#ffffff', s.seed, s.jitter));
          if (s.tint) color.multiply(new Color(s.tint));
          inst.setColorAt(i, color);
        }
        inst.instanceMatrix.needsUpdate = true;
        if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
        inst.castShadow = false;
        inst.receiveShadow = false;
        // Instances span the room; skip per-mesh culling surprises.
        inst.frustumCulled = false;
        group.add(inst);
      }
    }
    this.byKey.clear();
  }
}

/* ------------------------------------------------------------------ */
/* Disposal                                                            */
/* ------------------------------------------------------------------ */

/**
 * Dispose geometries/materials owned by a built group. Shared unit
 * geometry and cached materials are left alone — they outlive any single
 * room/creature. Materials flagged userData.owned (glow sprites, pulse
 * trims) are disposed with their mesh.
 */
export function disposeObject(root: Object3D): void {
  root.traverse((obj) => {
    const mesh = obj as Mesh;
    if (mesh.isMesh && mesh.geometry && !mesh.geometry.userData.shared) {
      mesh.geometry.dispose();
    }
    const inst = obj as InstancedMesh;
    if (inst.isInstancedMesh) inst.dispose();
    const sprite = obj as Sprite;
    const mat = (mesh.material ?? sprite.material) as Material | Material[] | undefined;
    if (mat && !Array.isArray(mat) && mat.userData.owned) mat.dispose();
  });
}
