export const GALAXY_RADIUS = 64;

// Canonical Warhammer 40,000 position: Holy Terra lies galactic-west of the Galactic Core (0, 0, 0).
export const TERRA_POS = {
  x: -15,
  y: 0,
  z: 3,
} as const;

export const POLAR_GRID_Y = -3.2;
export const POLAR_GRID_MAX_RADIUS = 80;

export const DEFAULT_CAMERA_POS: readonly [number, number, number] = [0, 84, 118];
export const DEFAULT_CAMERA_TARGET: readonly [number, number, number] = [-2, -2, 0];

export const PALETTE = {
  obsidian: 0x07090b,
  gold: 0xc5a059,
  goldBright: 0xf0d290,
  phosphor: 0x33ff99,
  crimson: 0xb81d24,
} as const;

/**
 * Shared Great Rift (Cicatrix Maledictum) dividing curve across the XZ galactic plane.
 * Identical formula is embedded in GLSL shaders (GalaxyField, TerritoryField, SegmentumPolarGrid).
 * North of the rift (Imperium Nihilus) corresponds to z < getRiftZ(x).
 */
export function getRiftZ(x: number): number {
  return -14.0 + 4.2 * Math.sin(x * 0.07) + x * 0.14;
}

export function isInImperiumNihilus(x: number, z: number): boolean {
  const rSq = x * x + z * z;
  const maxR = GALAXY_RADIUS + 2;
  return rSq <= maxR * maxR && z < getRiftZ(x);
}
