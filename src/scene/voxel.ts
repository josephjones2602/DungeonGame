/**
 * Voxel / pixel-art helpers for the Dungeon Core scene.
 *
 * Everything is procedural: 16x16 canvas textures with NearestFilter (chunky
 * pixels, no mipmaps), a shared unit box/cone/sphere geometry scaled per mesh,
 * and an InstancedMesh batcher so a whole room shell is a handful of draw
 * calls. Materials and textures are module-level singletons — Quest 2 budget
 * means sharing everything that can be shared.
 *
 * Import Three.js ONLY from '@iwsdk/core' (it re-exports Three; importing
 * 'three' directly would create a duplicate instance).
 */
import {
  BoxGeometry,
  CanvasTexture,
  Color,
  ConeGeometry,
  Euler,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  NearestFilter,
  Quaternion,
  SRGBColorSpace,
  SphereGeometry,
  Vector3,
  type Group,
  type Material,
  type Object3D,
  type Texture,
} from '@iwsdk/core';

/* ------------------------------------------------------------------ */
/* Deterministic RNG                                                   */
/* ------------------------------------------------------------------ */

/** Stable string hash (FNV-1a) so patterns/placement never reshuffle. */
export function hashString(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Small seeded PRNG (mulberry32). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Deterministic phase in [0, 2π) for an entity id (animation offsets). */
export function phaseFor(id: string): number {
  return (hashString(id) % 6283) / 1000;
}

/* ------------------------------------------------------------------ */
/* Pixel textures                                                      */
/* ------------------------------------------------------------------ */

export type PixelPainter = (x: number, y: number, rng: () => number) => string;

const textureCache = new Map<string, Texture>();

/**
 * Create (or fetch) a 16x16 pixel texture. The painter is called once per
 * pixel with a seeded RNG, so the same name always yields the same texture.
 */
export function makePixelTexture(
  name: string,
  painter: PixelPainter,
  seed = hashString(name),
): Texture {
  const cached = textureCache.get(name);
  if (cached) return cached;
  const size = 16;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2d canvas context unavailable');
  const rng = mulberry32(seed);
  // Pre-roll per-pixel randomness so painters can consume rng freely.
  const rolls: number[] = [];
  for (let i = 0; i < size * size * 4; i++) rolls.push(rng());
  let cursor = 0;
  const pixelRng = () => rolls[cursor++ % rolls.length];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      ctx.fillStyle = painter(x, y, pixelRng);
      ctx.fillRect(x, y, 1, 1);
    }
  }
  const tex = new CanvasTexture(canvas);
  tex.magFilter = NearestFilter;
  tex.minFilter = NearestFilter;
  tex.generateMipmaps = false;
  tex.colorSpace = SRGBColorSpace;
  textureCache.set(name, tex);
  return tex;
}

function shade(hex: string, amt: number): string {
  const c = new Color(hex);
  c.offsetHSL(0, 0, amt);
  return `#${c.getHexString()}`;
}

/** Running-bond brick painter. */
function bricks(base: string, mortar: string, moss = 0): PixelPainter {
  return (x, y, rng) => {
    const row = Math.floor(y / 4);
    const offset = row % 2 === 0 ? 0 : 4;
    const isMortar = y % 4 === 3 || (x + offset) % 8 === 7;
    if (isMortar) return shade(mortar, (rng() - 0.5) * 0.03);
    if (moss > 0 && rng() < moss) {
      return shade(rng() < 0.5 ? '#3f7a34' : '#579c42', (rng() - 0.5) * 0.08);
    }
    return shade(base, (rng() - 0.5) * 0.09);
  };
}

function planks(base: string): PixelPainter {
  return (x, y, rng) => {
    if (y % 4 === 3) return shade(base, -0.16);
    if ((x + Math.floor(y / 4) * 5) % 16 === 0) return shade(base, -0.1);
    return shade(base, (rng() - 0.5) * 0.07 + (x % 3 === 0 ? -0.02 : 0));
  };
}

const BOOK_COLORS = ['#a63d40', '#3d6ea6', '#4d9c57', '#c9a227', '#7a4da6', '#c46a2b', '#3fa6a0'];

function booksPainter(x: number, y: number, rng: () => number): string {
  const shelf = Math.floor(y / 8);
  if (y % 8 === 7) return '#4a3220'; // shelf board
  if (y % 8 === 0 && rng() < 0.4) return '#2b1d12'; // shadow gap above books
  const bookIndex = Math.floor(x / 2) + shelf * 8;
  const r = mulberry32(bookIndex * 7919 + 13)();
  const color = BOOK_COLORS[Math.floor(r * BOOK_COLORS.length)];
  if (x % 2 === 1) return shade(color, -0.14); // spine edge
  if (y % 8 === 2) return shade(color, 0.18); // gilt band
  return shade(color, (rng() - 0.5) * 0.05);
}

function ironBarsPainter(x: number, y: number, rng: () => number): string {
  if (x % 4 === 1 || x % 4 === 2) {
    return shade(x % 4 === 1 ? '#565d66' : '#33383f', (rng() - 0.5) * 0.05);
  }
  if (y === 3 || y === 12) return shade('#454c55', (rng() - 0.5) * 0.05);
  return '#14161c';
}

function goldPainter(x: number, y: number, rng: () => number): string {
  const coin = (x * 7 + y * 13) % 5;
  if (coin === 0) return '#8a6414';
  if (rng() < 0.12) return '#ffe98a';
  return shade(rng() < 0.5 ? '#e8b93c' : '#d9a527', (rng() - 0.5) * 0.08);
}

function fungusPainter(x: number, y: number, rng: () => number): string {
  const spot = mulberry32((Math.floor(x / 4) * 31 + Math.floor(y / 4) * 17 + 5) >>> 0)();
  if (spot > 0.55 && x % 4 > 0 && y % 4 > 0) {
    return rng() < 0.4 ? '#a8ffd8' : '#4fe3a5';
  }
  return shade('#2c4a3e', (rng() - 0.5) * 0.08);
}

function runesPainter(x: number, y: number, rng: () => number): string {
  // Glyph-ish clusters of glowing pixels on dark stone.
  const cell = mulberry32((Math.floor(x / 4) * 101 + Math.floor(y / 4) * 57 + 3) >>> 0)();
  const lx = x % 4;
  const ly = y % 4;
  const glyph =
    cell > 0.35 &&
    ((lx === 1 && ly > 0) || (ly === 1 && lx > 0 && lx < 3) || (lx === 2 && ly === 2));
  if (glyph) return rng() < 0.3 ? '#d8c9ff' : '#9a6bff';
  return shade('#2e2a3d', (rng() - 0.5) * 0.06);
}

function dirtPainter(x: number, y: number, rng: () => number): string {
  if (rng() < 0.08) return '#6b5a44';
  if (rng() < 0.05) return '#3c3226';
  return shade('#4d3f2e', (rng() - 0.5) * 0.09);
}

/* ------------------------------------------------------------------ */
/* Materials                                                           */
/* ------------------------------------------------------------------ */

export type VoxelMaterialKey =
  | 'stone'
  | 'stoneDark'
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
  | 'torchStone'
  | 'runes'
  | 'crystal'
  | 'leaf'
  | 'bone';

let materialCache: Record<VoxelMaterialKey, Material> | null = null;

function lambert(map: Texture, color = '#ffffff'): MeshLambertMaterial {
  return new MeshLambertMaterial({ map, color });
}

/** Shared dungeon materials (created lazily, once). */
export function getVoxelMaterials(): Record<VoxelMaterialKey, Material> {
  if (materialCache) return materialCache;
  materialCache = {
    stone: lambert(makePixelTexture('stone', bricks('#6d6a78', '#3d3a47'))),
    stoneDark: lambert(makePixelTexture('stoneDark', bricks('#4c4957', '#2b2836'))),
    mossy: lambert(makePixelTexture('mossy', bricks('#5f6b5e', '#39402f', 0.34))),
    floor: lambert(makePixelTexture('floor', bricks('#55525f', '#33303d'))),
    dirt: lambert(makePixelTexture('dirt', dirtPainter)),
    wood: lambert(makePixelTexture('wood', planks('#8a6238'))),
    woodDark: lambert(makePixelTexture('woodDark', planks('#5c4023'))),
    books: lambert(makePixelTexture('books', booksPainter)),
    iron: lambert(makePixelTexture('iron', ironBarsPainter)),
    fungus: lambert(makePixelTexture('fungus', fungusPainter)),
    fungusGlow: new MeshBasicMaterial({ color: '#59ffc0' }),
    gold: lambert(makePixelTexture('gold', goldPainter)),
    torchStone: lambert(makePixelTexture('torchStone', bricks('#7a6a55', '#4a3d2c'))),
    runes: new MeshBasicMaterial({ map: makePixelTexture('runes', runesPainter) }),
    crystal: new MeshBasicMaterial({ color: '#7fe7ff' }),
    leaf: lambert(makePixelTexture('leaf', (x, y, rng) =>
      shade(rng() < 0.5 ? '#3f7a34' : '#2e5c28', (rng() - 0.5) * 0.1 + ((x + y) % 5 === 0 ? 0.05 : 0)),
    )),
    bone: lambert(makePixelTexture('bone', (x, y, rng) =>
      shade('#ddd6c2', (rng() - 0.5) * 0.06 - (y % 8 === 7 ? 0.12 : 0)),
    )),
  };
  return materialCache;
}

export interface ColorMaterialOptions {
  emissive?: string;
  emissiveIntensity?: number;
  transparent?: boolean;
  opacity?: number;
  basic?: boolean;
}

const colorMaterialCache = new Map<string, Material>();

/** Cached flat-color material for creatures/props. */
export function colorMaterial(color: string, opts: ColorMaterialOptions = {}): Material {
  const key = `${color}|${opts.emissive ?? ''}|${opts.emissiveIntensity ?? 1}|${opts.opacity ?? 1}|${opts.basic ? 1 : 0}`;
  const cached = colorMaterialCache.get(key);
  if (cached) return cached;
  const mat = opts.basic
    ? new MeshBasicMaterial({
        color,
        transparent: opts.transparent ?? (opts.opacity !== undefined && opts.opacity < 1),
        opacity: opts.opacity ?? 1,
      })
    : new MeshLambertMaterial({
        color,
        emissive: opts.emissive ?? '#000000',
        emissiveIntensity: opts.emissiveIntensity ?? 1,
        transparent: opts.transparent ?? (opts.opacity !== undefined && opts.opacity < 1),
        opacity: opts.opacity ?? 1,
      });
  colorMaterialCache.set(key, mat);
  return mat;
}

/* ------------------------------------------------------------------ */
/* Shared geometry + voxel mesh factories                              */
/* ------------------------------------------------------------------ */

export const UNIT_BOX = new BoxGeometry(1, 1, 1);
export const UNIT_CONE = new ConeGeometry(0.5, 1, 6);
export const UNIT_SPHERE = new SphereGeometry(0.5, 8, 6);
UNIT_BOX.userData.shared = true;
UNIT_CONE.userData.shared = true;
UNIT_SPHERE.userData.shared = true;

function place(mesh: Mesh, x: number, y: number, z: number, ry = 0): Mesh {
  mesh.position.set(x, y, z);
  if (ry !== 0) mesh.rotation.y = ry;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  return mesh;
}

/** A scaled unit-cube mesh. Position is the cube centre. */
export function voxelBox(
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

export function voxelCone(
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

export function voxelSphere(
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

/* ------------------------------------------------------------------ */
/* Instanced batching                                                  */
/* ------------------------------------------------------------------ */

interface InstanceSpec {
  x: number;
  y: number;
  z: number;
  sx: number;
  sy: number;
  sz: number;
  ry: number;
}

/**
 * Collects unit-cube instances per material, then emits one InstancedMesh
 * per material. Build-time only — allocations here are fine.
 */
export class InstanceBatch {
  private readonly byMaterial = new Map<Material, InstanceSpec[]>();

  add(
    material: Material,
    x: number,
    y: number,
    z: number,
    sx = 1,
    sy = 1,
    sz = 1,
    ry = 0,
  ): void {
    let list = this.byMaterial.get(material);
    if (!list) {
      list = [];
      this.byMaterial.set(material, list);
    }
    list.push({ x, y, z, sx, sy, sz, ry });
  }

  get count(): number {
    let n = 0;
    for (const list of this.byMaterial.values()) n += list.length;
    return n;
  }

  buildInto(group: Group): void {
    const matrix = new Matrix4();
    const pos = new Vector3();
    const scale = new Vector3();
    const quat = new Quaternion();
    const euler = new Euler();
    for (const [material, list] of this.byMaterial) {
      if (list.length === 0) continue;
      const inst = new InstancedMesh(UNIT_BOX, material, list.length);
      for (let i = 0; i < list.length; i++) {
        const s = list[i];
        pos.set(s.x, s.y, s.z);
        scale.set(s.sx, s.sy, s.sz);
        euler.set(0, s.ry, 0);
        quat.setFromEuler(euler);
        matrix.compose(pos, quat, scale);
        inst.setMatrixAt(i, matrix);
      }
      inst.instanceMatrix.needsUpdate = true;
      inst.castShadow = false;
      inst.receiveShadow = false;
      // Instances span the room; skip per-mesh culling surprises.
      inst.frustumCulled = false;
      group.add(inst);
    }
    this.byMaterial.clear();
  }
}

/* ------------------------------------------------------------------ */
/* Disposal                                                            */
/* ------------------------------------------------------------------ */

/**
 * Dispose geometries owned by a built group (instanced meshes get their own
 * instance buffers). Shared unit geometry and cached materials/textures are
 * left alone — they outlive any single room/creature.
 */
export function disposeObject(root: Object3D): void {
  root.traverse((obj) => {
    const mesh = obj as Mesh;
    if (mesh.isMesh && mesh.geometry && !mesh.geometry.userData.shared) {
      mesh.geometry.dispose();
    }
    const inst = obj as InstancedMesh;
    if (inst.isInstancedMesh) inst.dispose();
  });
}
