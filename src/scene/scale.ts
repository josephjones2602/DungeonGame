/**
 * World scale: the single source of truth for how big the dungeon is,
 * how small its people are, and how small the viewpoint feels.
 *
 * Joseph's directive: dungeon larger, people smaller, viewpoint
 * perspective much smaller. Rooms were authored on a 4m cell with 3m
 * walls; they are now placed on a 6m grid and each room group is scaled
 * by ROOM_SCALE, so every authored prop, banner, torch, stair, and
 * in-room label grows with the room (same draw calls, same instancing)
 * while creatures are scaled DOWN against it.
 *
 * Before -> after (quantified):
 * - Cell:            4.0m  -> 6.0m   (floor area 16m^2 -> 36m^2, 2.25x)
 * - Wall height:     3.0m  -> 4.5m   (door gap 2.0m -> 3.0m)
 * - Entrance arch:   3.57m -> 5.36m lintel top; stairs top 1.76 -> 2.64m
 * - Adventurer:      ~1.70m tall -> ~1.11m (PEOPLE_SCALE 0.65);
 *                    57% of wall height -> 25% of wall height
 * - Monster (goblin ~1.46m -> ~0.95m; wraith ~2.0m -> ~1.30m;
 *   boss stage-2 keeps its extra 1.45x on top of PEOPLE_SCALE)
 * - Inspector:       ~1.70m -> ~1.27m (0.65 * 1.15, still small, stands
 *                    out by robe/hat/seal glow, not bulk)
 * - Desktop camera:  fov 70 -> 55, pos (0,2.2,7.5) -> (0,1.35,5.4),
 *                    lookAt (0,1.1,-2) -> (0,1.0,-2.1); player spawn
 *                    z 3.6 -> 2.8 (closer, lower, inside the big room)
 * - Desktop pan:     3.2 -> 4.8 m/s (Shift 6.5 -> 9.6), bounds x +-10 ->
 *                    +-15, z -16..9 -> -24..13.5 (1.5x, matching cells)
 * - Wheel zoom:      0.45/0.55m steps -> 0.6/0.8m, rise cap 7 -> 10m
 * - VR sliding:      2.4 -> 3.6 m/s (comfort vignette unchanged);
 *                    teleport/snap turn unchanged. Real head height in
 *                    VR cannot shrink, so the small viewpoint there
 *                    comes from the bigger rooms + smaller people +
 *                    lower Core pedestal and labels.
 * - Labels:          in-room labels scale with the room (1.5x); global
 *                    status/narrative/toast/tool/ghost label line
 *                    heights raised ~1.4x.
 * - Hit volumes:     invisible generous boxes (creature 1.3m wide,
 *                    item 0.95m, trap 1.5m, gate 3.4m, Core 2.2m) so
 *                    small people in big rooms stay easy to click.
 *
 * Pure module (no Three, no DOM) so tests can pin the numbers.
 */

/** Grid pitch: one room cell, metres. Was 4. */
export const CELL_SIZE = 6;
/** Room groups are authored at 4m and scaled by this. Was 1. */
export const ROOM_SCALE = CELL_SIZE / 4;
/** Effective wall height in metres (3 authored * ROOM_SCALE). Was 3. */
export const WALL_HEIGHT = 3 * ROOM_SCALE;
/** Creature model scale against the bigger rooms. Was 1. */
export const PEOPLE_SCALE = 0.65;
/** Inspector extra scale on top of PEOPLE_SCALE (hat/robe do the rest). */
export const INSPECTOR_SCALE = 1.15;
/** Typical adventurer height before / after, metres. */
export const ADVENTURER_HEIGHT_BEFORE = 1.7;
export const ADVENTURER_HEIGHT_AFTER = ADVENTURER_HEIGHT_BEFORE * PEOPLE_SCALE;
/** Desktop camera fov (iwsdk.config.json mirrors this). Was 70. */
export const CAMERA_FOV = 55;
/** Desktop pan speeds, m/s. Were 3.2 / 6.5. */
export const PAN_SPEED = 4.8;
export const PAN_SPEED_FAST = 9.6;
/** VR smooth-sliding speed, m/s. Was 2.4. */
export const SLIDING_SPEED = 3.6;
/** Core glow offset from its room centre (pedestal stands north). */
export const CORE_OFFSET = { x: 0, y: 1.55, z: -2.1 } as const;
/** Generous invisible click volumes, metres (width/height/depth). */
export const HIT_VOLUMES = {
  creature: { w: 1.3, h: 1.7, d: 1.3 },
  item: { w: 0.95, h: 0.95, d: 0.95 },
  trap: { w: 1.5, h: 1.0, d: 1.5 },
  gate: { w: 3.4, h: 3.6, d: 1.2 },
  discovery: { w: 2.2, h: 2.2, d: 2.2 },
  core: { w: 2.2, h: 2.6, d: 2.2 },
  entrance: { w: 3.6, h: 4.2, d: 1.4 },
  decoration: { w: 1.1, h: 2.0, d: 1.1 },
  station: { w: 1.5, h: 2.2, d: 1.5 },
} as const;

/** World position of a room centre. */
export function roomWorldPos(room: { x: number; z: number }): { x: number; z: number } {
  return { x: room.x * CELL_SIZE, z: room.z * CELL_SIZE };
}

/**
 * Resolve which room holds the Core: state.coreRoomId is authoritative
 * (the engine moves it to the very back whenever a new room is built);
 * fall back to the core_chamber kind, then the first room, so the game
 * still renders if the field is absent.
 */
export function coreRoomOf<T extends { id: string; kind: string }>(
  rooms: readonly T[],
  coreRoomId: string | undefined | null,
): T | undefined {
  if (coreRoomId) {
    const byId = rooms.find((r) => r.id === coreRoomId);
    if (byId) return byId;
  }
  return rooms.find((r) => r.kind === 'core_chamber') ?? rooms[0];
}
