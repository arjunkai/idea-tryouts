/**
 * The Grader lab's building from the inside (brief 05, research 26): the
 * grading room in front, the lab behind it, and a closed booth for the
 * held-out judges in a back corner. One plan, from which the building is
 * drawn (`build-lab.ts`). In the building's own frame: the door faces +z.
 *
 * It has no roof and its walls stand a little over head height, so the
 * rooms are seen from above as a cutaway.
 *
 * Nothing here is a courtroom: the judges are desks in their tower's
 * colour, with no one sitting at them.
 */

export interface Rect {
  x: number;
  z: number;
  w: number;
  d: number;
}

export interface LabPlan {
  /** The outside of the walls. */
  outer: Rect;
  /** The inside faces: left and right, back and front. */
  x0: number;
  x1: number;
  z0: number;
  z1: number;
  wallHigh: number;
  wallThick: number;
  /** The wall between the two rooms, and the width of the way through it and of the front door. */
  partitionZ: number;
  gap: number;
  /** The judges' desks, against the side walls of the grading room. Six at most are drawn. */
  desks: Rect[];
  /** The analysts' benches in the lab, each with someone behind it. */
  benches: Rect[];
  /** The held-out judges' booth: closed, frosted, nothing of theirs to read but that they scored. */
  booth: Rect;
}

/** How many judges' desks the room has. */
export const LAB_DESKS = 6;

/** The plan for a plot `w` by `d` cells, as the landmark is drawn (3 by 3 in the town). */
export function labPlan(w: number, d: number): LabPlan {
  const outer = { x: 0, z: -0.1, w: w - 0.6, d: d - 0.9 };
  const thick = 0.05;
  const x0 = -outer.w / 2 + thick;
  const x1 = outer.w / 2 - thick;
  const z0 = outer.z - outer.d / 2 + thick;
  const z1 = outer.z + outer.d / 2 - thick;
  const partitionZ = z0 + (z1 - z0) * 0.45;
  // Desks down both side walls of the front room, nearest the door first.
  const frontDeep = z1 - partitionZ;
  const desks: Rect[] = [];
  for (let i = 0; i < LAB_DESKS / 2; i++) {
    const z = z1 - frontDeep * (0.24 + i * 0.27);
    desks.push({ x: x0 + 0.1, z, w: 0.16, d: 0.22 });
    desks.push({ x: x1 - 0.1, z, w: 0.16, d: 0.22 });
  }
  const booth = { x: x1 - 0.31, z: z0 + 0.26, w: 0.62, d: 0.52 };
  return {
    outer,
    x0,
    x1,
    z0,
    z1,
    wallHigh: 0.6,
    wallThick: thick,
    partitionZ,
    gap: 0.5,
    desks,
    // Each is a table with its analyst behind it, backs to the wall the scoreboard hangs on.
    benches: [
      { x: x0 + 0.42, z: z0 + 0.17, w: 0.32, d: 0.34 },
      { x: x0 + 0.95, z: z0 + 0.17, w: 0.32, d: 0.34 },
    ],
    booth,
  };
}
