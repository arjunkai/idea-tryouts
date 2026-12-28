import { PITCH } from "@agent-city/shared";

/**
 * The one place grid units become world units. The simulation's positions are
 * grid cells (x to the east, y to the south, the origin at the north-west
 * corner). The scene's are world units with the town's middle at the origin:
 * x to the east, z to the south, y up. One cell is one unit.
 */

export const CELL = 1;

export interface Ground {
  x: number;
  z: number;
}

/** A rectangle on the ground, by its middle. */
export interface GroundRect extends Ground {
  w: number;
  d: number;
}

export interface Bounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

/** The world position of a grid point (a cell's north-west corner). */
export function gridToWorld(size: number, gx: number, gy: number): Ground {
  return { x: (gx - size / 2) * CELL, z: (gy - size / 2) * CELL };
}

/** The middle of a grid cell. */
export function cellCentre(size: number, gx: number, gy: number): Ground {
  return gridToWorld(size, gx + 0.5, gy + 0.5);
}

/** A grid rectangle (a lot or a plot) as a ground rectangle. */
export function rectToWorld(size: number, rect: { x: number; y: number; w: number; h: number }): GroundRect {
  const mid = gridToWorld(size, rect.x + rect.w / 2, rect.y + rect.h / 2);
  return { ...mid, w: rect.w * CELL, d: rect.h * CELL };
}

/** Back to grid units, for a point on the ground. */
export function worldToGrid(size: number, x: number, z: number): { x: number; y: number } {
  return { x: x / CELL + size / 2, y: z / CELL + size / 2 };
}

/** How many blocks out from the centre block the open rings reach: the same rule as the 2D map's view. */
export function reachOf(rings: readonly number[]): number {
  return rings.includes(2) || rings.includes(3) ? 3 : rings.includes(1) ? 2 : 1;
}

/**
 * The camera's borders: the open rings and half a block of what lies beyond,
 * never past the grid's own edge by more than that margin. They grow when a
 * ring opens.
 */
export function openBounds(blocks: number, rings: readonly number[]): Bounds {
  const size = blocks * PITCH + 1;
  const centre = Math.floor(blocks / 2);
  const reach = reachOf(rings);
  const first = Math.max(-0.5, centre - reach - 0.5);
  const last = Math.min(blocks + 0.5, centre + reach + 1.5);
  const a = gridToWorld(size, first * PITCH, first * PITCH);
  const b = gridToWorld(size, last * PITCH + 1, last * PITCH + 1);
  return { minX: a.x, maxX: b.x, minZ: a.z, maxZ: b.z };
}

/** The edge of the open town as it is drawn, its outer street: the borders without the half block beyond them. */
export function townEdge(bounds: Bounds): Bounds {
  const beyond = PITCH / 2;
  return {
    minX: bounds.minX + beyond,
    maxX: bounds.maxX - beyond,
    minZ: bounds.minZ + beyond,
    maxZ: bounds.maxZ - beyond,
  };
}

/** Whether a block is in one of the open rings' reach (what the town draws as built land). */
export function blockIsOpen(blocks: number, rings: readonly number[], bx: number, by: number): boolean {
  const centre = Math.floor(blocks / 2);
  return Math.max(Math.abs(bx - centre), Math.abs(by - centre)) <= reachOf(rings);
}
