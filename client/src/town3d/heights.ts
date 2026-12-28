import type { BuildingState, TowerSpec } from "@agent-city/shared";

/**
 * How tall the town's things stand, in world units, with no three.js in it: the
 * 3D town builds its models from these, and the main chunk's outline of the town
 * (`components/ghost.ts`), shown while the 3D town opens, stands them at the same
 * heights so the town fades in over its own outline.
 */

/** The pavement's kerb: everything on a block stands on it. */
export const KERB = 0.07;
/** A tower's ground floor, its lobby. */
export const LOBBY = 0.95;
/** Each floor above the lobby. */
export const FLOOR = 0.7;
/** A built idea's storey. */
export const STOREY = 0.42;

/** The top of a tower's roof plate. */
export function roofY(floors: number): number {
  return KERB + LOBBY + floors * FLOOR + 0.09;
}

/** How far the tower's highest point is above the ground, for the camera and its label. */
export function towerTop(spec: Pick<TowerSpec, "floors" | "buildingSite">, tall: boolean): number {
  if (spec.buildingSite) return 2.6;
  return roofY(spec.floors) + (tall ? 1.5 : 0.75);
}

/** How tall the finished building stands, roof included. */
export function buildingHeight(b: Pick<BuildingState, "spec">): number {
  const roof =
    { flat: 0.08, pitched: 0.34, sawtooth: 0.22, dome: 0.36, terrace: 0.3 }[b.spec.roofStyle] ?? 0.1;
  return b.spec.floors * STOREY + roof;
}
