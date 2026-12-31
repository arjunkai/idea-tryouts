import { type FieldOffice, rngFromString } from "@agent-city/shared";
import { KERB, tree } from "./build-ground";
import { drawGraderLab, EMPTY_LAB, type LabLook } from "./build-lab";
import { peg } from "./build-towers";
import type { Layers } from "./kit";
import { mix } from "./kit";
import { C, crownOf, ROOM_LIGHT, snowOn, snowyRoof } from "./look";
import { BAY_FIRST, BAY_GAP, BAY_IN, BAYS, RAMP } from "./rides";

/**
 * The places that are not towers or built ideas: the pizzeria, the
 * noticeboard and the landmarks a level opens. Each is drawn in its plot's
 * own frame (+z is the side its entrance is on, `w` by `d` is the plot) and
 * each has a silhouette nothing else in the town has.
 */

const FIELD_COLOUR: Record<FieldOffice["sign"], string> = {
  testing: "#f0b23e",
  open: "#7dbf9d",
  closed: "#9da3b0",
};

/**
 * `drive` is where the drive leaves the plot's front, across the plot (null when there is none), and
 * `reach` is how many cells of pavement it crosses to the road.
 */
/** The top of the oven's chimney in the pizzeria's own frame, for a plot w by d: where the smoke starts. */
export function chimneyTop(w: number, d: number): { x: number; y: number; z: number } {
  const bw = w - 0.4;
  const bd = d * 0.45;
  const z0 = -d / 2 + bd / 2 + 0.15;
  return { x: bw * 0.3, y: KERB + 0.72 + 0.4, z: z0 - bd * 0.2 };
}

/** The pizzeria's sign: how far it leans to the street, and the slice drawn out of it. */
const SIGN_LEAN = 0.42;
/** Its size against the shapes below, which are drawn for a board 0.84 across. */
const SIGN_SCALE = 0.84;
const SLICE_FROM = 0.5;
const SLICE_SWEEP = 0.78;
/** How far the slice is drawn out along its own middle. */
const SLICE_OUT = 0.11;
const SIGN = {
  board: "#c99b63",
  crust: "#dfa558",
  sauce: "#cf4a2c",
  cheese: "#f6d47a",
  // Not one of the leaves' greens: a season repaints those (`seasons.ts`), and basil stays basil.
  basil: "#5c9c4e",
};

/**
 * One part of the pizza, as a pie or as its slice: crust, a rim of sauce, cheese. `out` moves it
 * along the middle of its own angle, which is how the slice is drawn out.
 */
function pizzaPart(L: Layers, from: number, sweep: number, out: number): void {
  const mid = from + sweep / 2;
  const x = Math.cos(mid) * out;
  const z = Math.sin(mid) * out;
  L.solid.sector(x, 0, z, 0.34, 0.055, from, sweep, SIGN.crust);
  L.solid.sector(x, 0.055, z, 0.292, 0.012, from, sweep, SIGN.sauce);
  L.solid.sector(x, 0.058, z, 0.27, 0.02, from, sweep, SIGN.cheese);
}

/**
 * The sign on the pizzeria's roof (decision 448). It was a flat disc lying on
 * the roof, which from the home view read as a coin. Now a pizza on a round board, leaning to the
 * street on a short stand so its face is seen from the street and from above, with one slice
 * drawn out of it: the cut is what says pizza at a glance. In the kit's own shapes and the town's
 * colours. `y` is the roof's top.
 */
function drawPizzaSign(L: Layers, x: number, y: number, z: number): void {
  const lift = 0.22;
  // The stand: a foot on the roof and a post up to the middle of the board.
  L.solid.cyl(x, y, z, 0.13, 0.03, C.steel, 0.11, 12);
  L.solid.cyl(x, y + 0.03, z, 0.03, lift - 0.02, C.steel, 0.03, 8);
  L.solid.at(
    x,
    y + lift,
    z,
    0,
    () => {
      L.solid.cyl(0, -0.03, 0, 0.1, 0.03, C.steel, 0.14, 12);
      L.solid.cyl(0, 0, 0, 0.42, 0.028, SIGN.board, 0.42, 28);
      // The pie with one slice out of it, and the slice a little way off, still on the board.
      pizzaPart(L, SLICE_FROM + SLICE_SWEEP, Math.PI * 2 - SLICE_SWEEP, 0);
      pizzaPart(L, SLICE_FROM + 0.03, SLICE_SWEEP - 0.06, SLICE_OUT);
      // Toppings, by their angle round the pie and how far out: none where the slice was.
      const toppings: Array<[number, number, boolean]> = [
        [1.75, 0.17, true],
        [2.75, 0.2, true],
        [3.7, 0.12, true],
        [4.55, 0.21, true],
        [5.6, 0.16, true],
        [0.05, 0.19, true],
        [2.2, 0.07, false],
        [3.25, 0.23, false],
        [5.05, 0.09, false],
      ];
      for (const [a, r, pepperoni] of toppings) {
        const px = Math.cos(a) * r;
        const pz = Math.sin(a) * r;
        if (pepperoni) L.solid.cyl(px, 0.078, pz, 0.046, 0.012, SIGN.sauce, 0.042, 10);
        else L.solid.ball(px, 0.076, pz, 0.03, SIGN.basil, 0.4);
      }
      // One on the slice, carried out with it.
      const mid = SLICE_FROM + SLICE_SWEEP / 2;
      const far = 0.17 + SLICE_OUT;
      L.solid.cyl(Math.cos(mid) * far, 0.078, Math.sin(mid) * far, 0.046, 0.012, SIGN.sauce, 0.042, 10);
    },
    SIGN_LEAN,
    SIGN_SCALE,
  );
  // No light of its own after dark (decision 453): the
  // sign takes the night's light as every roof does.
}

export function drawPizzeria(L: Layers, w: number, d: number, drive: number | null, reach: number): void {
  const g = KERB;
  const wall = "#d96f52";
  const dark = "#6a2c1e";
  const bw = w - 0.4;
  const bd = d * 0.45;
  const z0 = -d / 2 + bd / 2 + 0.15;
  L.solid.slab(0, g, 0, w - 0.1, 0.03, d - 0.1, "#f3d9b8", 0.12);
  // A shop (decision 467): walls on a darker course, a roof whose eave reaches down past the
  // walls' soft top edge, so its shadow is one clean line on a flat wall.
  L.solid.box(0, g + 0.03, z0, bw, 0.62, bd, wall, 0.05);
  L.solid.box(0, g + 0.03, z0, bw + 0.012, 0.06, bd + 0.012, dark);
  L.solid.box(0, g + 0.6, z0, bw + 0.06, 0.12, bd + 0.06, C.cream, 0.02);
  const lie = rngFromString("pizzeria-snow");
  L.solid.drift(0, g + 0.72, z0, bw, bd, snowOn(C.cream), 0.04, 0.07, () => lie.next());
  // The oven's chimney: the smoke rises from its top while the ovens are on. A collar where it
  // leaves the roof and a band round its top, as a chimney has.
  const chimney = chimneyTop(w, d);
  L.solid.cyl(chimney.x, g + 0.72, chimney.z, 0.12, 0.03, C.cardShade, 0.105, 10);
  L.solid.cyl(chimney.x, g + 0.72, chimney.z, 0.09, 0.4, dark, 0.07, 10);
  L.solid.cyl(chimney.x, g + 1.07, chimney.z, 0.083, 0.05, mix(dark, wall, 0.4), 0.083, 10);
  // A striped awning over the counter.
  const fz = z0 + bd / 2;
  const stripes = 7;
  for (let i = 0; i < stripes; i++)
    L.solid.wedge(
      -bw / 2 + (bw / stripes) * (i + 0.5),
      g + 0.38,
      fz + 0.16,
      bw / stripes,
      0.1,
      0.32,
      i % 2 ? C.cream : C.pizza,
      Math.PI,
    );
  // The front, under the awning: a serving hatch over a counter, and the door beside it. Each is
  // lit as a tower's door is: a plain lit pane, and no pool of light on the forecourt (decision
  // 453): it looked like fog. It was one wide pane from the ground up,
  // which read as a brown board.
  const hatch = -bw * 0.13;
  L.solid.box(hatch, g + 0.17, fz + 0.01, bw * 0.54, 0.2, 0.03, C.glass, 0.01);
  L.glow.box(hatch, g + 0.185, fz + 0.03, bw * 0.5, 0.17, 0.004, C.light);
  L.solid.box(hatch, g + 0.14, fz + 0.05, bw * 0.58, 0.03, 0.11, C.cream, 0.012);
  const door = bw * 0.34;
  L.solid.box(door, g + 0.03, fz + 0.012, 0.2, 0.31, 0.03, dark, 0.01);
  L.glow.box(door, g + 0.2, fz + 0.03, 0.12, 0.09, 0.004, C.light);
  // The board over the awning where a shop's name goes; the name itself is in its panel. Its top
  // is up against the eave: a top edge in the eave's shadow caught the light in specks.
  L.solid.box(0, g + 0.512, fz + 0.012, bw * 0.9, 0.09, 0.03, C.cream, 0.012);
  // Windows down each side and at the back.
  for (const side of [1, -1]) {
    for (const along of [-0.2, 0.2]) {
      L.solid.box((side * bw) / 2, g + 0.3, z0 + bd * along, 0.03, 0.18, 0.2, C.glass, 0.01);
      L.glow.box(side * (bw / 2 + 0.017), g + 0.315, z0 + bd * along, 0.004, 0.15, 0.17, C.light);
    }
    L.solid.box(side * bw * 0.24, g + 0.3, z0 - bd / 2, 0.2, 0.18, 0.03, C.glass, 0.01);
    L.glow.box(side * bw * 0.24, g + 0.315, z0 - bd / 2 - 0.017, 0.17, 0.15, 0.004, C.light);
  }
  drawPizzaSign(L, -bw * 0.15, g + 0.72, z0 + 0.02);
  if (drive === null) return;
  // The drive: asphalt from under the awning, across the pavement, and down a ramp to the road.
  const from = fz + 0.3;
  const kerb = d / 2 + reach;
  L.solid.slab(drive, g, (from + kerb) / 2, 0.62, 0.034, kerb - from, C.road, 0.02);
  L.solid.wedge(drive, 0, kerb + RAMP / 2, 0.62, g + 0.034, RAMP, C.road);
  // Bays painted on the forecourt, where a scooter stands while its call waits its turn.
  const side = drive > 0 ? -1 : 1;
  for (let i = 0; i <= BAYS; i++) {
    const x = drive + side * (BAY_FIRST + BAY_GAP * (i - 0.5));
    if (Math.abs(x) > w / 2 - 0.1) continue;
    L.solid.flat(x, g + 0.031, d / 2 - BAY_IN, 0.02, 0.38, C.marking);
  }
}

export function drawNoticeboard(L: Layers, w: number, _d: number, offices: readonly FieldOffice[]): void {
  const g = KERB;
  const bw = Math.min(1.3, w - 0.3);
  L.solid.slab(0, g, 0, w - 0.14, 0.03, 0.8, "#f3ead6", 0.1);
  L.solid.box(-bw / 2, g, 0, 0.06, 0.74, 0.06, C.wood, 0.01);
  L.solid.box(bw / 2, g, 0, 0.06, 0.74, 0.06, C.wood, 0.01);
  L.solid.box(0, g + 0.26, 0, bw, 0.44, 0.05, "#b98a55", 0.015);
  // A face on each side, as the town hall's clock has: the board stands with its back to the view the town
  // opens on, and turning the plot would move it in every town there is.
  const faces = [1, -1] as const;
  for (const f of faces) L.solid.box(0, g + 0.29, f * 0.03, bw - 0.1, 0.38, 0.012, C.cream);
  // A lamp's light on its face after dark, and on what is pinned to it: it stood a black square in a lit
  // street, and nobody could read a card by night (every kind in every light, side by side, 2026-12-23). It lies
  // just in front of the cards, not between them and the board (decision 657).
  for (const f of faces)
    L.night.pane(0, g + 0.29, f * 0.0465, bw - 0.1, 0.38, f > 0 ? 0 : Math.PI, ROOM_LIGHT);
  L.solid.prism(0, g + 0.72, 0, bw + 0.2, 0.14, 0.26, "#8d6d4d", false, snowyRoof("#8d6d4d"));
  // Its symbol: a pin. The cards appear only when ideas are being tested.
  L.solid.ball(0, g + 0.86, 0, 0.06, C.pizza);
  offices.slice(0, 8).forEach((office, i) => {
    const col = i % 4;
    const row = Math.floor(i / 4);
    const x = -bw / 2 + 0.2 + col * ((bw - 0.4) / 3);
    const y = g + 0.5 - row * 0.17;
    for (const f of faces) {
      L.solid.box(f * x, y, f * 0.04, 0.16, 0.13, 0.008, FIELD_COLOUR[office.sign]);
      L.night.pane(f * x, y, f * 0.0455, 0.16, 0.13, f > 0 ? 0 : Math.PI, FIELD_COLOUR[office.sign]);
    }
  });
}

export function drawLandmark(
  L: Layers,
  id: string,
  w: number,
  d: number,
  extra: {
    centrepiece: string;
    offices: readonly FieldOffice[];
    seed: string;
    lab?: LabLook;
    /** The town's own grass, which a season repaints: a landmark's lawn is drawn in it. */
    grass?: string;
  },
): number {
  const g = KERB;
  switch (id) {
    case "town-hall": {
      const wall = "#f1e2c6";
      const roofC = "#b5533c";
      L.solid.slab(0, g, 0, w - 0.1, 0.03, d - 0.1, "#efe6d2", 0.12);
      L.solid.box(0, g + 0.03, -0.15, w - 0.6, 0.75, d - 0.7, wall, 0.05);
      L.solid.prism(0, g + 0.78, -0.15, w - 0.5, 0.3, d - 0.6, roofC, false, snowyRoof(roofC));
      // The clock tower, with a face on each side: the hall is seen from every side, and its
      // back is what the town's home view shows (decision 460).
      L.solid.box(0, g + 0.78, -0.15, 0.5, 0.9, 0.5, wall, 0.04);
      L.solid.prism(0, g + 1.68, -0.15, 0.6, 0.35, 0.6, roofC, false, snowyRoof(roofC));
      for (const a of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
        L.solid.at(0, g + 1.32, -0.15, a, () => {
          L.solid.log(0, -0.15, 0.258, 0.15, 0.02, C.card, Math.PI / 2, 14);
          // Ten past ten, as a clock in a shop window stands.
          L.solid.box(0.028, -0.004, 0.277, 0.012, 0.085, 0.004, C.ink, 0, 0);
          L.solid.box(-0.03, 0.012, 0.277, 0.055, 0.012, 0.004, C.ink);
        });
        L.glow.at(0, g + 1.32, -0.15, a, () =>
          L.glow.log(0, -0.125, 0.2705, 0.125, 0.004, C.light, Math.PI / 2, 14),
        );
      }
      // Tall windows down both sides and across the back, and one each side of the porch. After
      // dark a few are lit.
      const hw = (w - 0.6) / 2;
      const hd = (d - 0.7) / 2;
      const pane = "#8a9db4";
      const lit = [1, 3, 4];
      const windows = (
        count: number,
        along: number,
        x: number,
        z: number,
        ry: number,
        skip = false,
      ): void => {
        for (let i = 0; i < count; i++) {
          const t = -along / 2 + (along / count) * (i + 0.5);
          // No window behind the porch's door.
          if (skip && Math.abs(t) < 0.5) continue;
          const wx = x + Math.cos(ry) * t;
          const wz = z - Math.sin(ry) * t;
          L.solid.box(wx, g + 0.24, wz, 0.13, 0.34, 0.016, pane, 0, ry);
          if (lit.includes(i)) {
            const out = 0.012;
            L.night.pane(
              wx + Math.sin(ry) * out,
              g + 0.25,
              wz + Math.cos(ry) * out,
              0.11,
              0.32,
              ry,
              "#e0a548",
            );
          }
        }
      };
      windows(6, w - 1.0, 0, -0.15 - hd - 0.002, Math.PI);
      windows(6, w - 1.0, 0, -0.15 + hd + 0.002, 0, true);
      windows(4, d - 1.1, hw + 0.002, -0.15, Math.PI / 2);
      windows(4, d - 1.1, -hw - 0.002, -0.15, -Math.PI / 2);
      // A porch of columns, and steps.
      const fz = -0.15 + (d - 0.7) / 2;
      L.solid.box(0, g + 0.03, fz + 0.22, w - 1.0, 0.05, 0.44, C.card);
      for (let i = 0; i < 4; i++)
        L.solid.cyl(-0.6 + i * 0.4, g + 0.08, fz + 0.3, 0.04, 0.5, C.card, 0.035, 8);
      L.solid.box(0, g + 0.58, fz + 0.22, 1.5, 0.08, 0.36, roofC, 0.02);
      L.solid.box(0, g + 0.03, fz + 0.012, 0.3, 0.42, 0.03, "#3b3a36", 0.01);
      // The plain notice board where the evidence card hangs. Nothing theatrical.
      L.solid.box(w / 2 - 0.45, g + 0.03, fz + 0.3, 0.03, 0.4, 0.03, C.wood);
      L.solid.box(w / 2 - 0.45, g + 0.25, fz + 0.3, 0.3, 0.24, 0.02, C.cream);
      return 2.1;
    }
    case "grader-lab":
      // Two rooms with no roof, drawn from their own plan: the grading room and the lab.
      return drawGraderLab(L, w, d, extra.lab ?? EMPTY_LAB);
    case "data-centre": {
      // A server hall with its plant in a fenced yard beside it (decision 462): ribs down the hall,
      // fans on its roof, a glazed way in at the front, and chillers and a fuel tank in the yard.
      const wall = "#cfd6de";
      const rib = "#5b6b7a";
      const hallW = w - 1.7;
      const hallD = d - 0.9;
      const hx = -0.5;
      L.solid.slab(0, g, 0, w - 0.1, 0.03, d - 0.1, "#e3e6ea", 0.1);
      L.solid.box(hx, g + 0.03, 0, hallW, 0.7, hallD, wall, 0.05);
      const hallSnow = rngFromString(`${extra.seed}|data-centre-snow`);
      L.solid.drift(hx, g + 0.73, 0, hallW - 0.06, hallD - 0.06, snowOn(wall), 0.05, 0.1, () =>
        hallSnow.next(),
      );
      // Ribs down the long walls, and a row of status lights between them on the front.
      const ribs = 8;
      for (let i = 0; i < ribs; i++) {
        const x = hx - (hallW - 0.2) / 2 + ((hallW - 0.2) * i) / (ribs - 1);
        L.solid.box(x, g + 0.03, 0, 0.05, 0.74, hallD + 0.06, rib);
        if (i < ribs - 1 && i > 0)
          L.glow.box(
            x + (hallW - 0.2) / (ribs - 1) / 2,
            g + 0.4,
            hallD / 2 + 0.006,
            0.05,
            0.03,
            0.004,
            "#9fe0b0",
          );
      }
      // Fans on the roof, each in a low housing.
      for (let i = 0; i < 4; i++) {
        const x = hx - (hallW - 1.2) / 2 + ((hallW - 1.2) * i) / 3;
        L.solid.cyl(x, g + 0.73, 0, 0.22, 0.12, rib, 0.22, 12);
        L.solid.cyl(x, g + 0.85, 0, 0.17, 0.02, C.ink, 0.17, 12);
      }
      // The way in: a glazed lobby under a canopy, at the front's near end.
      const ex = hx - hallW / 2 + 0.55;
      L.solid.box(ex, g + 0.03, hallD / 2 + 0.13, 0.62, 0.4, 0.26, "#8197b3", 0.02);
      L.solid.box(ex, g + 0.43, hallD / 2 + 0.16, 0.74, 0.04, 0.36, rib, 0.01);
      L.night.pane(ex, g + 0.08, hallD / 2 + 0.264, 0.5, 0.3, 0, "#e0a548");
      // The yard: two chillers with a fan each end, and a fuel tank on cradles.
      const yx = hx + hallW / 2 + (w / 2 - 0.1 - (hx + hallW / 2)) / 2;
      for (const z of [-0.55, 0.2]) {
        L.solid.box(yx, g + 0.03, z, 0.56, 0.4, 0.56, "#b9c2cc", 0.03);
        L.solid.cyl(yx, g + 0.43, z, 0.19, 0.03, rib, 0.19, 12);
        L.solid.cyl(yx, g + 0.46, z, 0.15, 0.012, C.ink, 0.15, 12);
      }
      L.solid.log(yx, g + 0.1, hallD / 2 - 0.05, 0.12, 0.5, "#9aa5b1", 0, 12);
      for (const x of [-0.16, 0.16]) L.solid.box(yx + x, g + 0.03, hallD / 2 - 0.05, 0.05, 0.1, 0.2, rib);
      // A fence round the yard, open to the hall.
      const fx0 = hx + hallW / 2 + 0.08;
      const fx1 = w / 2 - 0.14;
      const fz = d / 2 - 0.14;
      for (const z of [-fz, fz]) {
        L.solid.box((fx0 + fx1) / 2, g + 0.2, z, fx1 - fx0, 0.016, 0.016, C.steel);
        for (let i = 0; i <= 3; i++)
          L.solid.box(fx0 + ((fx1 - fx0) * i) / 3, g + 0.03, z, 0.024, 0.2, 0.024, C.steel);
      }
      L.solid.box(fx1, g + 0.2, 0, 0.016, 0.016, fz * 2, C.steel);
      for (let i = 1; i < 5; i++)
        L.solid.box(fx1, g + 0.03, -fz + (fz * 2 * i) / 5, 0.024, 0.2, 0.024, C.steel);
      return 1.1;
    }
    case "town-square": {
      L.solid.slab(0, g, 0, w - 0.14, 0.04, d - 0.14, "#f3ead6", 0.3);
      // Paving in a ring, trees at the corners, benches.
      L.solid.cyl(0, g + 0.04, 0, 1.25, 0.012, "#e3d6ba", 1.25, 24);
      for (const [sx, sz] of [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ] as Array<[number, number]>) {
        tree(L, sx * (w / 2 - 0.45), g + 0.04, sz * (d / 2 - 0.45), 1.3, sx + sz + 2);
        L.solid.box(sx * 0.9, g + 0.04, sz * 1.5, 0.34, 0.07, 0.1, C.wood, 0.02);
      }
      if (extra.centrepiece === "clock") {
        L.solid.cyl(0, g + 0.05, 0, 0.3, 0.1, C.card, 0.34, 10);
        L.solid.box(0, g + 0.15, 0, 0.2, 1.1, 0.2, "#3d6f9e", 0.04);
        L.solid.box(0, g + 1.25, 0, 0.36, 0.36, 0.36, C.card, 0.05);
        for (const a of [0, Math.PI / 2, Math.PI, -Math.PI / 2])
          L.glow.at(0, g + 1.43, 0, a, () => L.glow.cyl(0, -0.11, 0.186, 0.11, 0.008, C.light, 0.11, 10));
        L.solid.prism(0, g + 1.61, 0, 0.44, 0.2, 0.44, "#1d2f44");
      } else if (extra.centrepiece === "statue") {
        L.solid.box(0, g + 0.05, 0, 0.46, 0.5, 0.46, C.card, 0.05);
        L.solid.at(0, g + 0.55, 0, 0, () => {
          L.solid.cyl(0, 0, 0, 0.13, 0.36, "#8a93a3", 0.09, 10);
          L.solid.ball(0, 0.34, 0, 0.11, "#8a93a3");
        });
      } else {
        // A fountain.
        L.solid.cyl(0, g + 0.05, 0, 0.62, 0.14, C.card, 0.66, 20);
        L.solid.cyl(0, g + 0.16, 0, 0.54, 0.04, C.water, 0.54, 20);
        L.solid.cyl(0, g + 0.16, 0, 0.09, 0.34, C.card, 0.12, 10);
        L.solid.cyl(0, g + 0.5, 0, 0.24, 0.05, C.card, 0.1, 12);
        L.solid.ball(0, g + 0.55, 0, 0.07, C.water);
      }
      return 1.6;
    }
    case "test-site": {
      // A fenced field. Each idea tested for real has a cabin here, with its sign's colour on the roof.
      // The town's own grass, with a patch that winter turns to snow, as every lawn has: the field
      // was the one green lawn in a town under snow (decision 462).
      const grass = extra.grass ?? "#c4dba6";
      L.solid.flat(0, g, 0, w - 0.14, d - 0.14, grass);
      const snow = rngFromString(`${extra.seed}|test-site-snow`);
      L.solid.drift(0, g, 0, w - 0.14, d - 0.14, crownOf(grass), 0.08, 0.16, () => snow.next());
      const posts = 12;
      for (let i = 0; i <= posts; i++) {
        const x = -(w - 0.3) / 2 + ((w - 0.3) * i) / posts;
        L.solid.box(x, g, -(d - 0.3) / 2, 0.03, 0.14, 0.03, C.wood);
        L.solid.box(x, g, (d - 0.3) / 2, 0.03, 0.14, 0.03, C.wood);
      }
      L.solid.box(0, g + 0.1, -(d - 0.3) / 2, w - 0.3, 0.02, 0.02, C.wood);
      L.solid.box(-(w - 0.3) / 2 + (w - 1.2) / 2, g + 0.1, (d - 0.3) / 2, w - 1.2, 0.02, 0.02, C.wood);
      // The way in, at the gap in the front fence: two tall posts and a board across them, so the
      // field reads as a site with a gate and not as a lawn (decision 462).
      const gx = (w - 0.3) / 2 - 0.45;
      for (const side of [-1, 1]) L.solid.box(gx + side * 0.42, g, (d - 0.3) / 2, 0.05, 0.46, 0.05, C.wood);
      L.solid.box(gx, g + 0.32, (d - 0.3) / 2, 0.9, 0.14, 0.03, C.cream);
      L.solid.box(gx, g + 0.32, (d - 0.3) / 2 + 0.017, 0.9, 0.035, 0.004, C.pizza);
      const perRow = Math.max(1, Math.floor(w));
      extra.offices.slice(0, perRow * Math.floor(d)).forEach((office, i) => {
        const spot = fieldOfficeSpot(i, w, d);
        L.solid.box(spot.x, g, spot.z, 0.56, 0.3, 0.44, C.card, 0.03);
        L.solid.box(spot.x, g + 0.3, spot.z, 0.62, 0.05, 0.5, FIELD_COLOUR[office.sign], 0.015);
        L.solid.box(spot.x, g, spot.z + 0.225, 0.12, 0.2, 0.01, C.ink);
      });
      if (extra.offices.length === 0) {
        for (const x of [-1.5, 0, 1.5]) {
          L.solid.box(x, g, 0, 0.02, 0.3, 0.02, C.wood);
          L.solid.box(x + 0.07, g + 0.22, 0, 0.14, 0.08, 0.01, C.pizza);
        }
      }
      return 0.6;
    }
    case "stadium": {
      // An oval bowl: stands stepping down to the pitch, and four masts of lights.
      // Each tier of stands is a ring, the outer one the tallest (decision 460): as solid plates
      // set one inside the other, the tall outer one hid every tier and the pitch, and the
      // stadium was a blank block.
      const steps = 4;
      const tier = 0.24;
      for (let i = 0; i < steps; i++) {
        const inset = i * tier;
        L.solid.ring(
          0,
          g,
          0,
          w - 0.2 - inset * 2,
          0.75 - i * 0.16,
          d - 0.2 - inset * 2,
          i % 2 ? "#e9dfc9" : "#f6efdd",
          1.5 - inset,
          // A little under the next tier, so no gap shows between two.
          tier + 0.02,
        );
      }
      const pitch = "#9fca8c";
      const top = g + 0.1;
      L.solid.slab(
        0,
        g,
        0,
        w - 0.2 - steps * tier * 2 + 0.04,
        0.1,
        d - 0.2 - steps * tier * 2 + 0.04,
        pitch,
        0.5,
      );
      // The halfway line and the centre circle, painted on the grass.
      L.solid.flat(0, top + 0.002, 0, 0.03, d - 0.2 - steps * tier * 2 - 0.1, C.card);
      L.solid.cyl(0, top, 0, 0.3, 0.003, C.card, 0.3, 16);
      L.solid.cyl(0, top, 0, 0.27, 0.004, pitch, 0.27, 16);
      // After dark the floodlights are on, so the pitch is lit: flat and edge to edge, as a lit
      // floor is (decision 458), where the masts' lamps alone lit nothing.
      L.night.slab(
        0,
        top,
        0,
        w - 0.2 - steps * tier * 2 - 0.02,
        0.006,
        d - 0.2 - steps * tier * 2 - 0.02,
        "#56634a",
        0.46,
      );
      for (const [sx, sz] of [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ] as Array<[number, number]>) {
        L.solid.cyl(sx * (w / 2 - 0.3), g, sz * (d / 2 - 0.3), 0.04, 1.5, C.steel, 0.03, 6);
        L.solid.box(
          sx * (w / 2 - 0.3),
          g + 1.5,
          sz * (d / 2 - 0.3),
          0.3,
          0.16,
          0.06,
          C.steel,
          0.01,
          Math.atan2(sx, sz),
        );
        L.glow.box(
          sx * (w / 2 - 0.34),
          g + 1.52,
          sz * (d / 2 - 0.34),
          0.22,
          0.1,
          0.02,
          "#fff3cf",
          0,
          Math.atan2(sx, sz),
        );
      }
      return 1.7;
    }
    case "skyline": {
      // The town's tallest building: a stone tower that steps back as it rises, with a spire on its
      // crown (decision 462); it was a bare pole. The outline of the skyscrapers every skyline is known by. Bands of
      // window run up each face, and after dark most of them are lit.
      const stone = "#ebe2ce";
      const pier = "#d3c8ae";
      const glass = "#7f93ab";
      L.solid.slab(0, g, 0, w - 0.2, 0.05, d - 0.2, "#efe6d2", 0.3);
      const tiers: Array<[number, number]> = [
        [1.9, 0.9],
        [1.5, 1.9],
        [1.15, 1.7],
        [0.8, 1.2],
        [0.5, 0.6],
      ];
      const ledge = rngFromString(`${extra.seed}|skyline-snow`);
      let y = g + 0.05;
      tiers.forEach(([side, high], t) => {
        L.solid.box(0, y, 0, side, high, side, stone, 0.03);
        // A cornice where the tower steps back.
        L.solid.box(0, y + high, 0, side + 0.07, 0.04, side + 0.07, pier, 0.01);
        // Snow lies on each step, where the next tier leaves it bare.
        L.solid.drift(0, y + high + 0.04, 0, side + 0.05, side + 0.05, snowOn(pier), 0.015, 0.03, () =>
          ledge.next(),
        );
        const strips = Math.max(2, Math.round(side / 0.3));
        [0, Math.PI / 2, Math.PI, -Math.PI / 2].forEach((turn, f) => {
          L.solid.at(0, 0, 0, turn, () =>
            L.night.at(0, 0, 0, turn, () => {
              for (let i = 0; i < strips; i++) {
                const x = -side / 2 + (side / strips) * (i + 0.5);
                L.solid.box(x, y + 0.1, side / 2 + 0.002, 0.1, high - 0.2, 0.008, glass);
                // Two strips in three are lit, by a rule of their place: the same every night.
                if ((i * 7 + t * 3 + f * 5) % 3 !== 0)
                  L.night.pane(
                    x,
                    y + 0.12,
                    side / 2 + 0.012,
                    0.08,
                    high - 0.24,
                    0,
                    i % 2 ? "#e0a548" : "#f2bc5c",
                  );
              }
            }),
          );
        });
        y += high + 0.04;
      });
      // The crown and the spire, with its light.
      L.solid.cyl(0, y, 0, 0.2, 0.34, pier, 0.13, 8);
      L.solid.cyl(0, y + 0.34, 0, 0.05, 1.1, C.steel, 0.012, 6);
      L.blink.ball(0, y + 1.47, 0, 0.05, "#ff7a5a");
      return y + 1.5;
    }
    default:
      L.solid.box(0, g, 0, w - 0.4, 0.5, d - 0.4, C.card, 0.05);
      return 0.6;
  }
}

/** Where the nth field office stands on the test site, in the plot's frame. */
export function fieldOfficeSpot(index: number, w: number, d: number): { x: number; z: number } {
  const perRow = Math.max(1, Math.floor(w));
  const rows = Math.max(1, Math.floor(d));
  const col = index % perRow;
  const row = Math.floor(index / perRow) % rows;
  return { x: -w / 2 + (w / perRow) * (col + 0.5), z: -d / 2 + (d / rows) * (row + 0.5) };
}

export { peg };
