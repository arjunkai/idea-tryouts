import { KERB } from "./build-ground";
import { peg } from "./build-towers";
import { type Layers, mix } from "./kit";
import { labPlan } from "./lab";
import { C, ROOM_LIGHT } from "./look";

/**
 * The Grader lab, drawn from its plan (`lab.ts`): two rooms with no roof,
 * so they are a cutaway from above. The grading room is
 * in front, the lab behind it, the held-out judges' booth closed in a back
 * corner (brief 05, research 26).
 *
 * What is drawn is what happened: a desk for each judge in its tower's
 * colour with nobody at it, a card for each idea of the last round with a
 * dot from every judge who graded it, the anchors in frames, pegs for what
 * was caught and what was missed, a bar for each judge the lab measured.
 * The numbers themselves are on the plates (`Town3D.tsx`), not painted here.
 */

export interface LabLook {
  /** The judges' desks, nearest the door first. `lit`: it graded in the last round. `dim`: its agreement on the anchors dropped. */
  desks: Array<{ colour: string; dim: boolean; lit: boolean }>;
  /** The cards on the wall: one dot for each judge's grade, in that judge's colour. */
  cards: Array<{ dots: string[]; split: boolean }>;
  anchors: Array<{ graded: boolean; drifted: boolean }>;
  caught: number;
  missed: number;
  /** Each desk's standing as a share (agreement on the anchors, or the lab's measure), for the health chart. */
  health: Array<{ colour: string; share: number | null }>;
  /** How many held-out judges scored the last round. */
  heldout: number;
  /** The lab's scoreboard: a row for each judge it measured. */
  rows: Array<{ value: number | null; low: number | null; high: number | null }>;
  /** An evidence job is running. */
  busy: boolean;
}

export const EMPTY_LAB: LabLook = {
  desks: [],
  cards: [],
  anchors: [],
  caught: 0,
  missed: 0,
  health: [],
  heldout: 0,
  rows: [],
  busy: false,
};

const WALL = "#e6eef5";
const TRIM = "#3d6f9e";
const BOARD = "#1d2f44";
const FROST = "#dbe7ec";
const CAUGHT = "#7fd3a2";
const MISSED = "#f0a030";
const DOOR_HIGH = 0.42;

/** The building's height, for its plate and its halo. */
export const LAB_HIGH = 1.0;

export function drawGraderLab(L: Layers, w: number, d: number, look: LabLook): number {
  const plan = labPlan(w, d);
  const { x0, x1, z0, z1, partitionZ, gap } = plan;
  const high = plan.wallHigh;
  const thick = plan.wallThick;
  const y = KERB + 0.03;
  L.solid.slab(0, KERB, 0, w - 0.1, 0.03, d - 0.1, "#e9edf0", 0.14);

  // The floors: warm in the grading room, cool in the lab.
  L.solid.flat(0, y + 0.002, (partitionZ + z1) / 2, x1 - x0, z1 - partitionZ, "#f3ecdd");
  L.solid.flat(0, y + 0.002, (z0 + partitionZ) / 2, x1 - x0, partitionZ - z0, "#e1eaef");
  // Lit after dark, wall to wall, as every tower's floors are: its windows shone and the rooms
  // behind them were pitch dark.
  for (const [from, to] of [
    [partitionZ, z1],
    [z0, partitionZ],
  ] as const)
    L.night.slab(0, y + 0.014, (from + to) / 2, x1 - x0 - 0.02, 0.003, to - from - 0.02, ROOM_LIGHT, 0.01);

  // The walls, a little over head height, capped in the lab's blue. A wall with a way through is
  // two lengths and a beam over the gap.
  const wall = (x: number, z: number, wide: number, deep: number): void => {
    L.solid.box(x, y, z, wide, high, deep, WALL);
    L.solid.box(x, y + high, z, wide + 0.012, 0.025, deep + 0.012, TRIM);
  };
  const wallWithGap = (z: number, deep: number, from: number, to: number): void => {
    const side = (to - from - gap) / 2;
    wall(from + side / 2, z, side, deep);
    wall(to - side / 2, z, side, deep);
    L.solid.box(0, y + DOOR_HIGH, z, gap, high - DOOR_HIGH, deep, WALL);
    L.solid.box(0, y + DOOR_HIGH - 0.02, z, gap, 0.02, deep + 0.012, TRIM);
    L.solid.box(0, y + high, z, gap, 0.025, deep + 0.012, TRIM);
  };
  wall(0, z0 - thick / 2, plan.outer.w, thick);
  wall(x0 - thick / 2, plan.outer.z, thick, plan.outer.d - 2 * thick);
  wall(x1 + thick / 2, plan.outer.z, thick, plan.outer.d - 2 * thick);
  wallWithGap(z1 + thick / 2, thick, -plan.outer.w / 2, plan.outer.w / 2);
  wallWithGap(partitionZ, 0.04, x0, x1);
  // The outside (decision 467): it was four blank walls, a yard more than a building. A darker
  // course at the foot of the walls, a band of windows in the lab's blue frames down each side,
  // along the back and either side of the door, and a canopy over the door. The glass is on the
  // outer face only: inside, the walls are what hangs on them.
  const ow = plan.outer.w;
  const od = plan.outer.d;
  const oz = plan.outer.z;
  const out = oz + od / 2;
  const foot = mix(TRIM, WALL, 0.55);
  L.solid.box(0, y, oz - od / 2, ow + 0.014, 0.06, 0.014, foot);
  for (const side of [-1, 1]) {
    L.solid.box((side * ow) / 2, y, oz, 0.014, 0.06, od + 0.014, foot);
    L.solid.box(side * (gap / 2 + (ow - gap) / 4), y, out, (ow - gap) / 2 + 0.007, 0.06, 0.014, foot);
  }
  const glazed = (x: number, z: number, length: number, ry: number, lit: boolean): void => {
    const across = Math.abs(Math.cos(ry)) > 0.5;
    L.solid.box(x, y + 0.27, z, across ? length : 0.012, 0.2, across ? 0.012 : length, C.glass);
    L.solid.box(x, y + 0.255, z, across ? length + 0.03 : 0.024, 0.015, across ? 0.024 : length + 0.03, TRIM);
    // A window or two stay lit after dark, as an office's do.
    if (lit) {
      const off = 0.012;
      L.night.pane(
        x + Math.sin(ry) * off,
        y + 0.285,
        z + Math.cos(ry) * off,
        length * 0.86,
        0.17,
        ry,
        "#e0a548",
      );
    }
  };
  for (let i = 0; i < 4; i++) {
    const z = oz - od / 2 + (od * (i + 0.5)) / 4;
    glazed(ow / 2, z, od * 0.155, Math.PI / 2, i % 2 === 0);
    glazed(-ow / 2, z, od * 0.155, -Math.PI / 2, i % 3 === 1);
  }
  for (let i = 0; i < 5; i++)
    glazed(-ow / 2 + (ow * (i + 0.5)) / 5, oz - od / 2, ow * 0.125, Math.PI, i % 2 === 1);
  for (const side of [-1, 1])
    for (const along of [0.3, 0.72])
      glazed(side * (gap / 2 + ((ow - gap) / 2) * along), out, 0.26, 0, side * along > 0.5);
  // The canopy over the door, on two posts.
  L.solid.box(0, y + DOOR_HIGH + 0.005, out + 0.13, gap + 0.14, 0.03, 0.26, TRIM, 0.008);
  for (const side of [-1, 1])
    L.solid.cyl(side * (gap / 2 + 0.05), y, out + 0.24, 0.012, DOOR_HIGH + 0.005, C.steel, 0.012, 6);
  // Over the way through, facing the door: the room's own copy of the sign outside.
  L.solid.box(0, y + DOOR_HIGH + 0.03, partitionZ + 0.024, 0.4, 0.12, 0.008, BOARD);
  L.solid.box(0, y + DOOR_HIGH + 0.04, partitionZ + 0.03, 0.37, 0.1, 0.003, C.cream);
  for (let i = 0; i < 2; i++)
    L.solid.box(
      0,
      y + DOOR_HIGH + 0.105 - i * 0.04,
      partitionZ + 0.033,
      i === 1 ? 0.2 : 0.3,
      0.014,
      0.002,
      C.ink,
    );
  // A mat at the door.
  L.solid.flat(0, y + 0.004, z1 - 0.1, gap - 0.08, 0.16, mix(TRIM, C.card, 0.5));

  // The grading room. The judges are desks, in their tower's colour, with nobody at them: a lamp is
  // lit on a desk that graded the last round, and a desk whose agreement dropped is greyed.
  look.desks.slice(0, plan.desks.length).forEach((desk, i) => {
    const at = plan.desks[i];
    if (!at) return;
    const colour = desk.dim ? mix(desk.colour, "#b9bcc2", 0.72) : desk.colour;
    const inward = at.x < 0 ? 1 : -1;
    L.solid.box(at.x, y, at.z, at.w - 0.02, 0.1, at.d - 0.02, mix(colour, C.card, 0.55), 0.01);
    L.solid.box(at.x, y + 0.1, at.z, at.w, 0.02, at.d, colour, 0.01);
    // A stack of cards, and the lamp at the wall end.
    L.solid.box(at.x + inward * 0.02, y + 0.12, at.z + 0.04, 0.06, 0.012, 0.08, C.card);
    const lampX = at.x - inward * 0.045;
    L.solid.cyl(lampX, y + 0.12, at.z - 0.06, 0.008, 0.07, C.steel, 0.008, 6);
    if (desk.lit && !desk.dim) L.glow.ball(lampX, y + 0.2, at.z - 0.06, 0.022, C.light);
    else L.solid.ball(lampX, y + 0.2, at.z - 0.06, 0.022, C.cardShade);
  });

  // The cards, on the inside of the front wall left of the door: an opaque key on each (the key is
  // on the plate), and one dot from each judge who graded it. A card the families split on has an
  // amber tab; no card has one mark for the idea.
  const face = z1 - 0.005;
  look.cards.slice(0, 6).forEach((card, i) => {
    const cx = -0.42 - (i % 3) * 0.2;
    const cy = y + 0.36 - Math.floor(i / 3) * 0.19;
    L.solid.box(cx, cy, face, 0.14, 0.16, 0.008, C.card);
    L.solid.box(cx, cy + 0.118, face - 0.005, 0.1, 0.012, 0.002, C.cardShade);
    L.solid.box(cx, cy + 0.092, face - 0.005, 0.07, 0.012, 0.002, C.cardShade);
    card.dots.slice(0, 4).forEach((dot, j) => {
      L.solid.box(cx + 0.045 - j * 0.03, cy + 0.022, face - 0.005, 0.022, 0.022, 0.003, dot);
    });
    if (card.split) L.solid.box(cx - 0.052, cy + 0.14, face - 0.006, 0.03, 0.03, 0.004, MISSED);
  });

  // The anchors, framed, right of the door: the same ideas every round, so drift shows.
  look.anchors.slice(0, 10).forEach((anchor, i) => {
    const cx = 0.37 + (i % 5) * 0.17;
    const cy = y + 0.36 - Math.floor(i / 5) * 0.19;
    L.solid.box(cx, cy, face, 0.13, 0.16, 0.008, C.wood);
    L.solid.box(cx, cy + 0.015, face - 0.005, 0.1, 0.13, 0.003, C.cream);
    if (anchor.graded)
      L.solid.box(cx, cy + 0.035, face - 0.008, 0.06, 0.022, 0.003, anchor.drifted ? MISSED : CAUGHT);
  });

  // The wall between the rooms, on the grading room's side. Left: the Caught board, a peg for each
  // planted trick, green for caught and amber for a miss we know of. Right: the health chart, a bar
  // for each desk's standing.
  const mid = partitionZ + 0.025;
  L.solid.box(-0.68, y + 0.2, mid, 0.5, 0.3, 0.01, BOARD);
  const caught = Math.min(look.caught, 16 - Math.min(look.missed, 6));
  const pegs = [
    ...Array.from({ length: caught }, () => CAUGHT),
    ...Array.from({ length: Math.min(look.missed, 6) }, () => MISSED),
  ];
  pegs.forEach((colour, i) => {
    L.solid.box(
      -0.68 - 0.19 + (i % 8) * 0.055,
      y + 0.4 - Math.floor(i / 8) * 0.09,
      mid + 0.008,
      0.035,
      0.05,
      0.006,
      colour,
    );
  });
  L.solid.box(0.68, y + 0.2, mid, 0.5, 0.3, 0.01, C.wood);
  L.solid.box(0.68, y + 0.215, mid + 0.006, 0.46, 0.27, 0.004, C.cream);
  L.solid.box(0.68, y + 0.24, mid + 0.01, 0.42, 0.006, 0.003, C.ink);
  look.health.slice(0, plan.desks.length).forEach((bar, i) => {
    if (bar.share === null) return;
    const tall = 0.03 + 0.19 * Math.max(0, Math.min(1, bar.share));
    L.solid.box(0.68 - 0.17 + i * 0.068, y + 0.246, mid + 0.01, 0.04, tall, 0.004, bar.colour);
  });

  // The lab: analysts at their benches, backs to the scoreboard. A screen is lit while a job runs.
  for (const bench of plan.benches) {
    const table = bench.z + 0.09;
    L.solid.box(bench.x, y, table, bench.w - 0.02, 0.1, 0.14, C.card, 0.01);
    L.solid.box(bench.x, y + 0.1, table, bench.w, 0.015, 0.16, mix(TRIM, C.card, 0.4), 0.01);
    L.solid.box(bench.x - 0.06, y + 0.115, table - 0.02, 0.12, 0.08, 0.012, C.ink);
    if (look.busy) L.glow.box(bench.x - 0.06, y + 0.125, table - 0.012, 0.1, 0.06, 0.004, "#9fd8ff");
    L.solid.box(bench.x + 0.09, y + 0.115, table, 0.06, 0.01, 0.08, C.cream);
    peg(L, bench.x, y, bench.z - 0.09, "#f2f6f8", TRIM);
  }
  // The scoreboard on the back wall: a row for each judge the lab measured, the bar as far along
  // as its measure is above chance, a pale line for the interval. Empty rows until the lab has run.
  const boardX = x0 + 0.68;
  const back = z0 + 0.005;
  L.solid.box(boardX, y + 0.33, back, 1.0, 0.25, 0.01, BOARD);
  const rows = look.rows.slice(0, 4);
  for (let i = 0; i < 4; i++) {
    const ry = y + 0.52 - i * 0.055;
    const row = rows[i];
    L.solid.box(boardX, ry, back + 0.008, 0.86, 0.03, 0.003, mix(BOARD, C.card, 0.18));
    if (!row || row.value === null) continue;
    const along = (v: number): number => 0.86 * Math.max(0, Math.min(1, (v - 0.5) / 0.5));
    const length = Math.max(0.02, along(row.value));
    L.glow.box(boardX - 0.43 + length / 2, ry + 0.004, back + 0.011, length, 0.022, 0.003, C.light);
    if (row.low !== null && row.high !== null) {
      const from = along(row.low);
      const to = Math.max(from + 0.01, along(row.high));
      L.solid.box(boardX - 0.43 + (from + to) / 2, ry + 0.012, back + 0.014, to - from, 0.006, 0.003, C.card);
    }
  }

  // The held-out judges' booth: closed and frosted. A light on its front for each judge that
  // scored; nothing of what they were asked or said.
  const booth = plan.booth;
  const front = booth.z + booth.d / 2;
  L.solid.box(booth.x, y, booth.z, booth.w, 0.5, booth.d, FROST, 0.015);
  L.solid.box(booth.x, y + 0.5, booth.z, booth.w + 0.02, 0.03, booth.d + 0.02, TRIM, 0.01);
  for (const side of [-1, 1])
    L.solid.box(booth.x + side * (booth.w / 2 - 0.012), y, front, 0.03, 0.5, 0.012, mix(FROST, TRIM, 0.45));
  L.solid.box(booth.x - 0.12, y, front + 0.003, 0.18, 0.36, 0.008, mix(FROST, C.card, 0.5));
  L.solid.box(booth.x - 0.05, y + 0.17, front + 0.008, 0.015, 0.04, 0.008, C.steel);
  for (let i = 0; i < 3; i++) {
    const lx = booth.x + 0.08 + i * 0.07;
    if (i < look.heldout) L.glow.box(lx, y + 0.3, front + 0.004, 0.04, 0.04, 0.005, C.light);
    else L.solid.box(lx, y + 0.3, front + 0.004, 0.04, 0.04, 0.005, mix(FROST, C.ink, 0.25));
  }
  // The dish stands on the booth's roof: the lab's own mark on the skyline.
  L.solid.cyl(booth.x, y + 0.53, booth.z, 0.03, 0.2, C.steel, 0.03, 6);
  L.solid.cyl(booth.x, y + 0.72, booth.z, 0.04, 0.07, TRIM, 0.17, 14);

  // Outside, by the door: the sign that says what kind of grades these are.
  L.solid.box(0.52, KERB + 0.03, out + 0.2, 0.03, 0.26, 0.03, C.steel);
  L.solid.box(0.52, KERB + 0.25, out + 0.2, 0.36, 0.22, 0.025, BOARD, 0.01);
  L.solid.box(0.52, KERB + 0.27, out + 0.214, 0.32, 0.18, 0.004, C.cream);
  for (let i = 0; i < 3; i++)
    L.solid.box(
      0.52 - (i === 2 ? 0.05 : 0),
      KERB + 0.4 - i * 0.045,
      out + 0.218,
      i === 2 ? 0.16 : 0.26,
      0.016,
      0.002,
      C.ink,
    );
  return LAB_HIGH;
}
