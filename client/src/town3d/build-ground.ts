import {
  BLOCK_SIZE,
  type Lot,
  PITCH,
  type Rng,
  reservedRects,
  rngFromString,
  type TownLayout,
} from "@agent-city/shared";
import { secondMainLines } from "../components/mapview";
import { gridToWorld, rectToWorld } from "./grid";
import { KERB } from "./heights";
import type { Layers } from "./kit";
import { C, crownOf, SNOW_ANGLE, SNOW_LEAN, type Tones } from "./look";

/**
 * The board, the roads, the lots and what stands on a lot nobody has built
 * on: card-white context buildings, homes, parks and trees. In an
 * architect's model the surroundings are unpainted card and the project is
 * in colour; here colour means "this came from an event".
 */

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

const overlaps = (a: Rect, b: Rect): boolean =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

export { KERB };

export interface GroundInput {
  layout: TownLayout;
  rings: readonly number[];
  features: readonly string[];
  tones: Tones;
  /** Plots and buildings: lots under them get no card building. */
  taken: readonly Rect[];
}

/** The share of a conifer's tier, from its tip down, that snow lies on. */
const SNOW_TIER = 0.42;
/** The sides of a conifer's tier: at seven its outline showed its corners close up. */
const TIER_SIDES = 12;

/** How wide a main road's solid middle line is, in cells: about two pixels from the home view. */
const MAIN_LINE = 0.075;

/** A plain pitched or sawtooth roof's upper slope, where snow lies: the eave shows under it. */
const ROOF_SNOW = { colour: crownOf(C.cardRoof), from: 0.36 };

/** How round a block's pavement is at its corners. */
const BLOCK_CORNER = 0.3;

/** How far a plain building's edges are softened. */
const CARD_SOFT = 0.05;

/**
 * A flat roof on a soft-edged box (decision 467): a field of the roof's colour laid on the top,
 * inside its soft edge, with no side of its own. The roof was a thin plate set in from the
 * walls: its side threw a shadow a twentieth of a cell long onto the walls' soft shoulder, which
 * is a twentieth of a cell wide, and the edge of that shadow broke into a dotted line along the
 * top of every wall. `y` is the top the field lies on. It lies as a lawn does (`flat` lifts
 * itself a hair), so winter's snow (`drift`, a hair higher) lies on it as on a lawn: lifted any
 * more it met the snow at one height, and the two flickered through each other.
 */
function roofField(L: Layers, x: number, y: number, z: number, w: number, d: number, soft: number): void {
  L.solid.flat(x, y, z, w - soft * 2, d - soft * 2, C.cardRoof);
}

/** The leaf colour's place in `C.leaves` that conifers have to themselves. */
export const CONIFER_LEAF = 2;

/** Which of `C.leaves` a tree of a kind wears: the conifers' own for a conifer, any other for a round tree. */
export function treeLeaf(kind: number): number {
  if (kind % 3 === 2) return CONIFER_LEAF;
  const pick = kind % C.leaves.length;
  return pick === CONIFER_LEAF ? 0 : pick;
}

/** One tier of a conifer: a cone whose upper part is the crown, in the colour snow lies on. */
function tier(
  L: Layers,
  x: number,
  y: number,
  z: number,
  r: number,
  h: number,
  top: number,
  leaf: string,
): void {
  const low = h * (1 - SNOW_TIER);
  const waist = r + (top - r) * (1 - SNOW_TIER);
  L.solid.cyl(x, y, z, r, low, leaf, waist, TIER_SIDES);
  L.solid.cyl(x, y + low, z, waist, h - low, crownOf(leaf), top, TIER_SIDES);
}

/**
 * A tree. Its crown (the top of each ball, the upper part of each tier) is drawn in `crownOf` its
 * leaf's colour, which looks the same: winter lays snow there and leaves the rest green. A conifer
 * always has the third leaf colour and a round tree never does, so a season can keep the conifers
 * green while the round trees blossom or turn (`seasons.ts`).
 */
export function tree(L: Layers, x: number, y: number, z: number, scale: number, kind: number): void {
  const conifer = kind % 3 === 2;
  const leaf = C.leaves[treeLeaf(kind)] as string;
  L.solid.cyl(x, y, z, 0.035 * scale, 0.22 * scale, C.trunk, 0.03 * scale, 6);
  if (conifer) {
    // A conifer: two stacked cones.
    tier(L, x, y + 0.16 * scale, z, 0.19 * scale, 0.3 * scale, 0.02, leaf);
    tier(L, x, y + 0.36 * scale, z, 0.13 * scale, 0.26 * scale, 0.01, leaf);
  } else {
    // Snow never lies level: each kind of tree has it tipped its own way.
    const cap = { colour: crownOf(leaf), angle: SNOW_ANGLE, lean: SNOW_LEAN, turn: kind * 1.9 };
    L.solid.ball(x, y + 0.16 * scale, z, 0.2 * scale, leaf, 0.92, cap);
    L.solid.ball(x + 0.07 * scale, y + 0.34 * scale, z - 0.04 * scale, 0.13 * scale, leaf, 1, {
      ...cap,
      turn: cap.turn + 2.4,
    });
  }
}

function lamp(L: Layers, x: number, z: number): void {
  L.solid.cyl(x, KERB, z, 0.022, 0.5, C.steel, 0.016, 6);
  L.solid.box(x, KERB + 0.5, z, 0.09, 0.03, 0.09, C.steel);
  L.glow.ball(x, KERB + 0.44, z, 0.045, C.light);
  L.night.pool(x, KERB + 0.035, z, 0.85, "#8a6630");
}

/**
 * Light from rooms after dark, added to the picture: mostly warm and each a little different, as
 * rooms are, and now and then the cooler light of a screen (decision 156).
 */
const ROOM_LIGHTS = ["#e0a548", "#f2bc5c", "#c98f3c", "#eab06a", "#ffd07a"];
const SCREEN_LIGHT = "#86a2d4";

/**
 * A row of lit windows along one face: each place on the row is lit or not by the stream, so a
 * floor reads as rooms, not as one strip. The face is `length` long, centred on (x, z), facing
 * +z turned by ry.
 */
function windowRow(
  L: Layers,
  rng: Rng,
  x: number,
  y: number,
  z: number,
  length: number,
  ry: number,
  share: number,
): void {
  const n = Math.max(1, Math.floor(length / 0.2));
  const step = length / n;
  for (let i = 0; i < n; i++) {
    if (!rng.chance(share)) continue;
    const t = -length / 2 + step * (i + 0.5);
    const colour = rng.chance(0.12) ? SCREEN_LIGHT : (ROOM_LIGHTS[rng.int(ROOM_LIGHTS.length)] as string);
    L.night.pane(x + Math.cos(ry) * t, y, z - Math.sin(ry) * t, step * 0.6, 0.09, ry, colour);
  }
}

/** The four faces of a box w by d centred on (x, z), each with its length and the turn it faces by. */
function faces(x: number, z: number, w: number, d: number, out: number) {
  return [
    { x, z: z + d / 2 + out, length: w, ry: 0 },
    { x, z: z - d / 2 - out, length: w, ry: Math.PI },
    { x: x + w / 2 + out, z, length: d, ry: Math.PI / 2 },
    { x: x - w / 2 - out, z, length: d, ry: -Math.PI / 2 },
  ];
}

/**
 * A card building for a lot nobody has built on: plain, pale and low, so painted buildings stand out.
 */
function cardBuilding(
  L: Layers,
  lot: Lot,
  at: { x: number; z: number; w: number; d: number },
  seed: string,
): void {
  const rng = rngFromString(`${seed}|card|${lot.id}`);
  // Lit windows draw from a stream of their own, so the town by day is the town it always was.
  const lights = rngFromString(`${seed}|card-night|${lot.id}`);
  const w = at.w - 0.3;
  const d = at.d - 0.3;
  if (lot.ambient === "home" || lot.ring === 2) {
    // A house and a garden: the house takes one end of the lot.
    const along = at.w >= at.d;
    const hw = along ? Math.min(w, 0.95) : w * 0.86;
    const hd = along ? d * 0.86 : Math.min(d, 0.95);
    const off = (along ? w - hw : d - hd) / 2;
    const hx = at.x + (along ? (rng.chance(0.5) ? -off : off) : 0);
    const hz = at.z + (along ? 0 : rng.chance(0.5) ? -off : off);
    const h = 0.36 + rng.next() * 0.1;
    L.solid.box(hx, KERB, hz, hw, h, hd, C.card, 0.04);
    L.solid.prism(hx, KERB + h, hz, hw + 0.08, 0.26, hd + 0.08, C.cardRoof, hw < hd, ROOF_SNOW);
    L.solid.box(hx + hw * 0.22, KERB + h + 0.08, hz, 0.08, 0.22, 0.08, C.cardShade);
    // A front window and a door, and a window down each other side, scored into the card as an
    // office's bands are (decision 467): by day a house had four blank walls. They lie where the
    // lit panes come on at night.
    const sill = KERB + h * 0.38 - 0.005;
    L.solid.box(hx, sill, hz + hd / 2, hw * 0.3, 0.13, 0.012, C.cardShade);
    if (hw >= 0.6) L.solid.box(hx + hw * 0.33, KERB, hz + hd / 2, 0.1, 0.2, 0.012, C.cardShade);
    L.solid.box(hx, sill + 0.01, hz - hd / 2, hw * 0.5, 0.1, 0.012, C.cardShade);
    L.solid.box(hx, sill + 0.01, hz, hw + 0.012, 0.1, hd * 0.5, C.cardShade);
    // Lit windows at home in the evening: the front room often, the others now and then.
    if (rng.chance(0.6))
      L.night.pane(hx, KERB + h * 0.38, hz + (hd / 2 + 0.014), hw * 0.3, 0.12, 0, "#e0a548");
    for (const face of faces(hx, hz, hw, hd, 0.014).slice(1))
      if (lights.chance(0.4))
        windowRow(L, lights, face.x, KERB + h * 0.38, face.z, face.length * 0.5, face.ry, 0.8);
    if (rng.chance(0.7))
      tree(
        L,
        at.x + (along ? -Math.sign(hx - at.x || 1) * w * 0.3 : 0),
        KERB,
        at.z + (along ? 0 : -Math.sign(hz - at.z || 1) * d * 0.3),
        0.8 + rng.next() * 0.4,
        rng.int(4),
      );
    return;
  }
  if (lot.ring === 3) {
    // The industrial edge: a shed with a sawtooth roof.
    const h = 0.4 + rng.next() * 0.15;
    L.solid.box(at.x, KERB, at.z, w, h, d, C.card, 0.03);
    // A loading door, and a strip of high windows down each long side, scored into the card
    // (decision 467): a shed was four blank walls under its roof.
    L.solid.box(
      at.x,
      KERB,
      at.z + d / 2,
      Math.min(0.5, w * 0.4),
      Math.min(0.3, h - 0.08),
      0.012,
      C.cardShade,
    );
    L.solid.box(at.x, KERB + h - 0.13, at.z, w + 0.012, 0.07, d * 0.7, C.cardShade);
    const teeth = Math.max(1, Math.round(d / 0.6));
    for (let i = 0; i < teeth; i++)
      L.solid.wedge(
        at.x,
        KERB + h,
        at.z - d / 2 + (d / teeth) * (i + 0.5),
        w,
        0.16,
        d / teeth,
        C.cardRoof,
        0,
        ROOF_SNOW,
      );
    return;
  }
  const floors = lot.ring === 0 ? 2 + rng.int(2) : 1 + rng.int(3);
  const h = floors * 0.4;
  // The walls rise to the roof's height, where the plate's top was.
  L.solid.box(at.x, KERB, at.z, w, h + CARD_SOFT, d, C.card, CARD_SOFT);
  roofField(L, at.x, KERB + h + CARD_SOFT, at.z, w, d, CARD_SOFT);
  // Where snow lies on the roof, inside its edge. From a stream of its own, as the lit windows are.
  const snow = rngFromString(`${seed}|card-snow|${lot.id}`);
  L.solid.drift(at.x, KERB + h + 0.05, at.z, w - 0.1, d - 0.1, crownOf(C.cardRoof), 0.06, 0.07, () =>
    snow.next(),
  );
  // A set-back top floor or a roof box, so no two neighbours share a skyline.
  const pick = rng.int(3);
  if (pick === 0 && w > 0.9 && d > 0.9)
    L.solid.box(at.x - w * 0.12, KERB + h + 0.05, at.z + d * 0.1, w * 0.55, 0.3, d * 0.6, C.card, 0.04);
  else if (pick === 1)
    L.solid.box(at.x + w * 0.2, KERB + h + 0.05, at.z - d * 0.18, 0.26, 0.14, 0.2, C.cardShade, 0.02);
  // Window bands scored into the card.
  // Downtown keeps later hours than the offices ring.
  const share = lot.ring === 0 ? 0.42 : 0.34;
  for (let f = 0; f < floors; f++) {
    const y = KERB + 0.14 + f * 0.4;
    // Rooms still lit along each floor's band of windows: seen only at night.
    for (const face of faces(at.x, at.z, w, d, 0.014))
      windowRow(L, lights, face.x, y + 0.02, face.z, face.length * 0.7, face.ry, share);
    L.solid.box(at.x, y, at.z, w + 0.012, 0.13, d * 0.74, C.cardShade);
    L.solid.box(at.x, y, at.z, w * 0.74, 0.13, d + 0.012, C.cardShade);
  }
}

/**
 * A lawn the size of its lot, and on it the patch where snow lies in winter, its rim ragged and
 * inside the lawn's edge so the grass shows round it (decision 440). The patch has a stream of its
 * own, so everything else on the lot is where it always was.
 */
function lawn(
  L: Layers,
  lot: Lot,
  at: { x: number; z: number; w: number; d: number },
  seed: string,
  grass: string,
): void {
  const w = at.w - 0.12;
  const d = at.d - 0.12;
  // On a block's corner the lawn turns with the kerb: square, its point stuck out over the road.
  const left = lot.x === lot.bx * PITCH + 1;
  const top = lot.y === lot.by * PITCH + 1;
  const right = lot.x + lot.w === (lot.bx + 1) * PITCH;
  const foot = lot.y + lot.h === (lot.by + 1) * PITCH;
  const r = BLOCK_CORNER - 0.06;
  const corners = [left && top, right && top, right && foot, left && foot].map((c) => (c ? r : 0));
  if (corners.some((c) => c > 0))
    L.solid.patch(at.x, KERB, at.z, w, d, grass, corners as [number, number, number, number]);
  else L.solid.flat(at.x, KERB, at.z, w, d, grass);
  const snow = rngFromString(`${seed}|lawn-snow|${lot.id}`);
  L.solid.drift(at.x, KERB, at.z, w, d, crownOf(grass), 0.05, 0.14, () => snow.next());
}

function park(
  L: Layers,
  lot: Lot,
  at: { x: number; z: number; w: number; d: number },
  seed: string,
  tones: Tones,
): void {
  const rng = rngFromString(`${seed}|park|${lot.id}`);
  lawn(L, lot, at, seed, tones.park);
  const count = 2 + rng.int(2 + Math.round(at.w * at.d));
  for (let i = 0; i < count; i++) {
    tree(
      L,
      at.x + (rng.next() - 0.5) * (at.w - 0.5),
      KERB,
      at.z + (rng.next() - 0.5) * (at.d - 0.5),
      0.9 + rng.next() * 0.6,
      rng.int(4),
    );
  }
  if (at.w * at.d >= 2) {
    // A bench and a path, which is kept clear: it lies over whatever lies on the grass.
    L.solid.flat(
      at.x,
      KERB + 0.008,
      at.z,
      at.w >= at.d ? at.w - 0.3 : 0.16,
      at.w >= at.d ? 0.16 : at.d - 0.3,
      tones.pavement,
    );
    L.solid.box(at.x + 0.2, KERB, at.z + 0.18, 0.24, 0.07, 0.08, C.wood, 0.02);
  }
}

/** How many blocks past the town's own the paper is pegged out, on every side. */
export const SURVEY_RINGS = 2;

/**
 * The blocks beyond a town of `blocks` by `blocks`, `rings` deep on every side, by column and
 * row: where the paper is pegged out for a town that could still be drawn larger. None of them is
 * one of the town's own.
 */
export function surveyBlocks(blocks: number, rings: number): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (let by = -rings; by < blocks + rings; by++)
    for (let bx = -rings; bx < blocks + rings; bx++)
      if (bx < 0 || by < 0 || bx >= blocks || by >= blocks) out.push([bx, by]);
  return out;
}

/** Draws the ground and what stands on unbuilt lots. */
export function buildGround(L: Layers, input: GroundInput): void {
  const { layout, rings, features, tones, taken } = input;
  const { size, blocks, seed } = layout;
  const open = (bx: number, by: number): boolean => {
    const lot = layout.lots.find((l) => l.bx === bx && l.by === by);
    return lot !== undefined && rings.includes(lot.ring);
  };
  // The board the model stands on. It runs far past the town and fades into the fog.
  L.solid.flat(0, -0.03, 0, 900, 900, tones.paper);

  const reserved = reservedRects(layout, blocks);
  const lit = features.includes("street_lights");
  const second = features.includes("second_main_road");
  const isMain = (line: number): boolean =>
    layout.mainRoads.xs.includes(line) || (second && secondMainLines(blocks, PITCH).includes(line));

  for (let by = 0; by < blocks; by++) {
    for (let bx = 0; bx < blocks; bx++) {
      const x0 = bx * PITCH;
      const y0 = by * PITCH;
      const mid = gridToWorld(size, x0 + 1 + BLOCK_SIZE / 2, y0 + 1 + BLOCK_SIZE / 2);
      if (!open(bx, by)) continue;
      // The road round the block, then the block's pavement standing on it.
      L.solid.flat(mid.x, 0, mid.z, PITCH + 1, PITCH + 1, C.road);
      L.solid.slab(mid.x, 0, mid.z, BLOCK_SIZE, KERB, BLOCK_SIZE, tones.pavement, BLOCK_CORNER);
      // Dashes down the middle of the roads on the block's north and west sides.
      const rng = rngFromString(`${seed}|street|${bx},${by}`);
      for (let i = 0; i < 8; i++) {
        const t = -BLOCK_SIZE / 2 + 0.375 + i * 0.75;
        L.solid.flat(mid.x + t, 0.012, mid.z - BLOCK_SIZE / 2 - 0.5, 0.34, 0.05, C.marking);
        L.solid.flat(mid.x - BLOCK_SIZE / 2 - 0.5, 0.012, mid.z + t, 0.05, 0.34, C.marking);
        if (!open(bx, by + 1))
          L.solid.flat(mid.x + t, 0.012, mid.z + BLOCK_SIZE / 2 + 0.5, 0.34, 0.05, C.marking);
        if (!open(bx + 1, by))
          L.solid.flat(mid.x + BLOCK_SIZE / 2 + 0.5, 0.012, mid.z + t, 0.05, 0.34, C.marking);
      }
      if (lit) {
        // Two corners of four, across from each other: each crossing gets two lamps, not four
        // pools on top of each other.
        const e = BLOCK_SIZE / 2 - 0.12;
        lamp(L, mid.x - e, mid.z - e);
        lamp(L, mid.x + e, mid.z + e);
      }
      // A few street trees on the kerb, where the seed puts them.
      for (let i = 0; i < 3; i++) {
        if (!rng.chance(0.5)) continue;
        const side = rng.int(4);
        const t = (rng.next() - 0.5) * (BLOCK_SIZE - 1.2);
        const e = BLOCK_SIZE / 2 - 0.1;
        const tx = side === 0 ? t : side === 1 ? e : side === 2 ? t : -e;
        const tz = side === 0 ? -e : side === 1 ? t : side === 2 ? e : t;
        const here = {
          x: Math.floor(x0 + 1 + BLOCK_SIZE / 2 + tx),
          y: Math.floor(y0 + 1 + BLOCK_SIZE / 2 + tz),
          w: 1,
          h: 1,
        };
        // Never in front of a plot: its door and its sign stay clear.
        if (taken.some((r) => overlaps(here, r))) continue;
        tree(L, mid.x + tx, KERB, mid.z + tz, 0.7 + rng.next() * 0.3, rng.int(2));
      }
    }
  }

  // Main roads: a darker strip over the road, as far as the open blocks reach.
  const mains = new Set<number>();
  for (let line = 0; line < size; line += PITCH) if (isMain(line)) mains.add(line);
  for (const line of mains) {
    const openAlong = (i: number, vertical: boolean): boolean => {
      const b = line / PITCH;
      const near = [b - 1, b].filter((n) => n >= 0 && n < blocks);
      return near.some((n) => (vertical ? open(n, i) : open(i, n)));
    };
    for (const vertical of [true, false]) {
      for (let i = 0; i < blocks; i++) {
        if (!openAlong(i, vertical)) continue;
        const a = gridToWorld(
          size,
          vertical ? line + 0.5 : i * PITCH + PITCH / 2 + 0.5,
          vertical ? i * PITCH + PITCH / 2 + 0.5 : line + 0.5,
        );
        // Wide enough to run under the pavement and fill its rounded corners: a strip as wide as the
        // road left a paler triangle of the road beneath at every one.
        const wide = 1 + BLOCK_CORNER * 2;
        L.solid.flat(a.x, 0.005, a.z, vertical ? wide : PITCH + 1, vertical ? PITCH + 1 : wide, C.mainRoad);
        // One solid line instead of dashes. It was two thin ones side by side, each under a pixel
        // wide from the home view, which broke into rows of dots there (decision 449).
        L.solid.flat(
          a.x,
          0.014,
          a.z,
          vertical ? MAIN_LINE : PITCH - 1,
          vertical ? PITCH - 1 : MAIN_LINE,
          C.marking,
        );
      }
    }
  }

  // Land the town hasn't opened: bare paper with each lot pegged out in survey lines.
  const pegOut = (at: { x: number; z: number; w: number; d: number }): void => {
    const hw = at.w / 2 - 0.06;
    const hd = at.d / 2 - 0.06;
    L.solid.flat(at.x, -0.025, at.z - hd, at.w - 0.12, 0.03, tones.surveyLine);
    L.solid.flat(at.x, -0.025, at.z + hd, at.w - 0.12, 0.03, tones.surveyLine);
    L.solid.flat(at.x - hw, -0.025, at.z, 0.03, at.d - 0.12, tones.surveyLine);
    L.solid.flat(at.x + hw, -0.025, at.z, 0.03, at.d - 0.12, tones.surveyLine);
  };
  // Past the town's last block the paper is pegged out too, always (decision 463): the
  // faint squares to the side of a small town stay when the town has no more room to grow. Each block beyond the edge is split in four by its own cut from the seed.
  for (const [bx, by] of surveyBlocks(blocks, SURVEY_RINGS)) {
    const cut = rngFromString(`${seed}|survey|${bx},${by}`);
    const cx = 2 + cut.int(3);
    const cy = 2 + cut.int(3);
    for (const [lx, ly, lw, lh] of [
      [0, 0, cx, cy],
      [cx, 0, BLOCK_SIZE - cx, cy],
      [0, cy, cx, BLOCK_SIZE - cy],
      [cx, cy, BLOCK_SIZE - cx, BLOCK_SIZE - cy],
    ] as Array<[number, number, number, number]>)
      pegOut(rectToWorld(size, { x: bx * PITCH + 1 + lx, y: by * PITCH + 1 + ly, w: lw, h: lh }));
  }

  for (const lot of layout.lots) {
    const at = rectToWorld(size, lot);
    if (!rings.includes(lot.ring)) {
      pegOut(at);
      continue;
    }
    if (taken.some((r) => overlaps(lot, r))) continue;
    if (reserved.some((r) => overlaps(lot, r))) {
      // Kept for a tower or a landmark that hasn't come yet: grass until it does.
      lawn(L, lot, at, seed, tones.grass);
      continue;
    }
    if (lot.ambient === "park") {
      park(L, lot, at, seed, tones);
      continue;
    }
    const rng = rngFromString(`${seed}|lot|${lot.id}`);
    const roll = rng.next();
    if (lot.ambient === "home" || roll < 0.56) {
      if (lot.ambient === "home") lawn(L, lot, at, seed, tones.grass);
      cardBuilding(L, lot, at, seed);
    } else if (roll < 0.84) {
      lawn(L, lot, at, seed, tones.grass);
      const count = 1 + rng.int(2);
      for (let i = 0; i < count; i++)
        tree(
          L,
          at.x + (rng.next() - 0.5) * (at.w - 0.5),
          KERB,
          at.z + (rng.next() - 0.5) * (at.d - 0.5),
          0.9 + rng.next() * 0.5,
          rng.int(4),
        );
    }
    // Otherwise the lot is bare pavement: a small square.
  }
}
