import {
  DOOR_DEPTH,
  DOOR_INSET,
  doorSpot,
  KITCHEN_ACROSS,
  rngFromString,
  SCOOTER_WIDE,
  stallSpots,
  type TowerSpec,
} from "@agent-city/shared";
import type { BufferGeometry } from "three";
import { FLOOR, KERB, LOBBY, roofY } from "./heights";
import type { Layers } from "./kit";
import { Bag, mix, place, placeKept } from "./kit";
import { C, crownOf, ROOM_LIGHT, SNOW_ANGLE, SNOW_LEAN, snowOn } from "./look";
import type { NoteModel } from "./notes";
import { BAY_IN, KITCHEN_BAYS, RAMP } from "./rides";
import { HOME_AZ } from "./rig";

/**
 * A provider's tower: a lobby, one open floor plate per floor the tower has,
 * a roof with its sign, all round a core in the tower's colour. The plan and
 * the roof are the provider's shape; the height is `floors` from the game.
 * Everything is drawn in the tower's own frame: the plot's middle is the
 * origin and +z is the side its door is on.
 */

export { FLOOR, LOBBY, roofY, towerTop } from "./heights";

const PLATE = 0.07;

export interface Plate {
  x: number;
  z: number;
  w: number;
  d: number;
  corner: number;
}

interface Box {
  x: number;
  z: number;
  w: number;
  d: number;
}

/** The floor plates of one storey (0 is the first above the lobby). */
export function platesFor(shape: string, storey: number, floors: number): Plate[] {
  switch (shape) {
    case "slab":
      return [{ x: 0, z: 0, w: 2.5, d: 1.3, corner: 0.22 }];
    case "garage":
      return [{ x: 0, z: 0, w: 2.5, d: 2.2, corner: 0.1 }];
    case "campus":
      return [
        { x: -0.74, z: 0, w: 1.02, d: 2.3, corner: 0.2 },
        { x: 0.74, z: 0, w: 1.02, d: 2.3, corner: 0.2 },
        // The bridge is deep enough to walk past the lift that stands in it.
        { x: 0, z: 0.2, w: 0.6, d: 0.9, corner: 0.05 },
      ];
    case "wedge": {
      // Each storey steps back from the right, so the whole tower leans like a wedge.
      const w = 2.5 - 1.05 * (floors <= 1 ? 0 : storey / (floors - 1));
      return [{ x: -(2.5 - w) / 2, z: 0, w, d: 1.9, corner: 0.12 }];
    }
    case "arcade":
      return [{ x: 0, z: 0, w: 2.5, d: 1.8, corner: 0.14 }];
    case "lab":
      return [{ x: 0, z: 0, w: 2.4, d: 1.9, corner: 0.1 }];
    case "depot":
      return [{ x: 0, z: 0, w: 2.5, d: 1.4, corner: 0.7 }];
    default:
      return [{ x: 0, z: 0, w: 2.1, d: 2.1, corner: 0.32 }];
  }
}

/** The lift core, from the ground to above the roof. */
export function coreFor(shape: string): Box {
  switch (shape) {
    case "slab":
      return { x: -0.95, z: -0.1, w: 0.42, d: 0.8 };
    case "garage":
      return { x: 0.85, z: -0.7, w: 0.5, d: 0.5 };
    case "campus":
      return { x: 0, z: 0, w: 0.4, d: 0.4 };
    case "wedge":
      return { x: -0.95, z: 0, w: 0.42, d: 0.9 };
    case "arcade":
      return { x: 0, z: -0.55, w: 0.9, d: 0.42 };
    case "lab":
      return { x: 0.85, z: -0.55, w: 0.5, d: 0.5 };
    case "depot":
      return { x: 0, z: -0.3, w: 0.5, d: 0.5 };
    default:
      return { x: 0, z: 0, w: 0.6, d: 0.6 };
  }
}

/**
 * Where the lift core comes out through a wall of the lobby, as a stretch along that wall from its
 * middle; null where it stays inside. The wall is `along` wide and stands `out` from the middle of
 * its plate, facing +z turned by `ry`.
 */
export function coreThrough(
  shape: string,
  plate: { x: number; z: number },
  out: number,
  ry: number,
): [number, number] | null {
  const core = coreFor(shape);
  const [cos, sin] = [Math.round(Math.cos(ry)), Math.round(Math.sin(ry))];
  const [x, z] = [core.x - plate.x, core.z - plate.z];
  const deep = (Math.abs(sin) * core.w + Math.abs(cos) * core.d) / 2;
  const wide = (Math.abs(cos) * core.w + Math.abs(sin) * core.d) / 2;
  const face = sin * x + cos * z;
  if (face + deep <= out || face - deep >= out) return null;
  const middle = cos * x - sin * z;
  return [middle - wide, middle + wide];
}

/** A wall's stretch from `from` to `to` without the gaps: what is left of it, slivers dropped. */
export function besideGaps(
  from: number,
  to: number,
  gaps: ReadonlyArray<readonly [number, number]>,
): Array<[number, number]> {
  let left: Array<[number, number]> = [[from, to]];
  for (const [a, b] of gaps)
    left = left.flatMap(
      ([l, r]): Array<[number, number]> =>
        b <= l || a >= r
          ? [[l, r]]
          : [
              [l, a],
              [b, r],
            ],
    );
  return left.filter(([l, r]) => r - l > 0.03);
}

const DESKS: Record<string, Array<[number, number]>> = {
  slab: [
    [-0.3, 0.2],
    [0.3, 0.2],
    [0.9, 0.2],
  ],
  garage: [
    [-0.8, 0.5],
    [-0.1, 0.5],
    [0.6, 0.5],
  ],
  campus: [
    [-0.74, 0.55],
    [0.74, 0.55],
    [-0.74, -0.45],
  ],
  wedge: [
    [-0.35, 0.6],
    [-0.35, 0.05],
    [-0.35, -0.5],
  ],
  arcade: [
    [-0.8, 0.35],
    [0, 0.35],
    [0.8, 0.35],
  ],
  lab: [
    [-0.75, 0.4],
    [0, 0.4],
    [0.75, 0.4],
  ],
  depot: [
    [-0.7, 0.25],
    [0, 0.25],
    [0.7, 0.25],
  ],
  block: [
    [-0.62, 0.62],
    [0.62, 0.62],
    [0.62, -0.62],
  ],
};

/** The lobby's glazing, the band of it that takes the sky, and the room's light through it after dark. */
const LOBBY_GLASS = "#8197b3";
const LOBBY_SKY = "#adbed3";
// The room's own light (decision 458), a little held back: it lies on glass, which is in front of the room.
const LOBBY_LIGHT = mix(ROOM_LIGHT, "#000000", 0.3);
/**
 * The light on an office floor after dark (decision 458): the room's own light, lying flat on the
 * floor from edge to edge, as the lobby's lies flat on its glass. Not a pool.
 */
const FLOOR_LIGHT = ROOM_LIGHT;

/** How far the lobby's glass stands in from the edge of the plate above it, all round: where the door is (`doorSpot`). */
export const LOBBY_INSET = DOOR_INSET;
/** How far a lobby's mullions stand in front of its glass, and its light in front of them: under the door's face (`DOOR_DEPTH`). */
const MULLION_OUT = 0.02;
const LOBBY_LIGHT_OUT = 0.022;
/** How wide the front door is, frame and all. */
const DOOR_W = 0.52;
/** The lobby's own floor. */
export const LOBBY_Y = KERB + 0.03;

/** From the middle of a tower's plot to its front edge, where the road starts: a plot is three cells deep. */
const PLOT_HALF = 1.5;

/** The air left between a delivery stall and what stands beside the door, in cells. */
const STALL_AIR = 0.09;
/** How wide the frozen notice's board is. */
const NOTICE_W = 0.3;

/**
 * Where what stands by a tower's door goes, across its front (its own x): the trophy plinth's
 * middle and width, and the frozen notice's middle. Clear of the delivery stalls either side of the
 * door (research 63): the plinth beyond the stalls on the +x side, the notice beyond them on the
 * other, or past the plinth when that side has no room (a campus, whose door is in its left wing).
 * A tower that cooks its own has no stalls (it sends no scooters): its kitchen has one side, and
 * both keep to the other.
 */
export function besideDoor(
  shape: string,
  kitchen: 1 | -1 | null,
  cups: number,
): { plinth: number; plinthW: number; notice: number; queue: number } {
  const door = doorSpot(shape);
  const plinthW = 0.12 + cups * 0.1;
  const xs = stallSpots(shape).map((p) => p.x);
  // A short-staffed tower's queue stands in the way in to the door, between the two inner stalls.
  const queue = ((xs[1] ?? door.x) + (xs[2] ?? door.x)) / 2;
  if (kitchen !== null) {
    // What stands by the door keeps to the side away from the kitchen's bays. A campus's kitchen is
    // under its other wing, clear of its door.
    const clear = shape === "campus" ? null : kitchen;
    return {
      plinth: door.x + (clear === 1 ? -0.62 : 0.62),
      plinthW,
      notice: door.x + (clear === null ? -0.55 : clear === 1 ? -1.1 : 1.1),
      queue,
    };
  }
  const edge = SCOOTER_WIDE / 2 + STALL_AIR;
  const inner = Math.max(...xs) + edge;
  const plinth = inner + plinthW / 2;
  const left = Math.min(...xs) - edge - NOTICE_W / 2;
  // The widest plinth there is (five cups), and the notice past it.
  const right = inner + 0.62 + STALL_AIR + NOTICE_W / 2;
  return { plinth, plinthW, notice: left >= -1.3 ? left : right, queue };
}

/**
 * The kitchen of a tower that cooks its own (the local model's): the way up from its basement,
 * beside the front door. A portal over a ramp, an apron out to the road, bays for the scooters
 * whose orders wait their turn, and a flue up the front of the building to above its roof.
 */
export const KITCHEN = {
  /** The portal, outside: how wide and how high. */
  w: 0.5,
  h: 0.44,
  /** How thick its cheeks and its roof are. */
  wall: 0.06,
  /** How far in from the plot's front edge its mouth is: a scooter comes up further in, out of sight. */
  mouth: 0.12,
  /** The least it runs back from its mouth: a scooter's length and a little. */
  deep: 0.34,
  /** The flue's radius, and how far above the roof it ends. */
  flue: 0.04,
  over: 0.34,
} as const;

/**
 * Where a kitchen's parts are, in the tower's own frame. The portal runs from `back` (just under
 * the first floor's front edge, short of the columns there) to `mouth`, with its middle at `x`;
 * the flue stands on its outer cheek, just clear of the floors' front edge, and `flue` is its top,
 * where the steam starts; `lamp` is the middle of the light along the front of its roof, on while
 * an order cooks.
 */
export function kitchenSpot(
  shape: string,
  floors: number,
  side: 1 | -1,
): {
  x: number;
  back: number;
  mouth: number;
  flue: { x: number; y: number; z: number };
  lamp: { x: number; y: number; z: number };
} {
  const plates = platesFor(shape, 0, floors);
  const edge = Math.max(...plates.map((p) => p.z + p.d / 2));
  const x = side * KITCHEN_ACROSS;
  const mouth = PLOT_HALF - KITCHEN.mouth;
  return {
    x,
    back: Math.min(edge - 0.06, mouth - KITCHEN.deep),
    mouth,
    flue: {
      x: x + side * (KITCHEN.w / 2 - KITCHEN.wall / 2),
      y: roofY(floors) + KITCHEN.over,
      z: Math.min(edge + 0.075, mouth - 0.06),
    },
    lamp: { x, y: LOBBY_Y + KITCHEN.h - KITCHEN.wall / 2, z: mouth + 0.046 },
  };
}

/** The portal's footprint in the tower's own frame. */
export function kitchenBox(shape: string, floors: number, side: 1 | -1): Box {
  const k = kitchenSpot(shape, floors, side);
  return { x: k.x, z: (k.back + k.mouth) / 2, w: KITCHEN.w, d: k.mouth - k.back };
}

/** How wide the light over a kitchen's mouth is, and how high. */
export const KITCHEN_LAMP = { w: KITCHEN.w - KITCHEN.wall * 2 - 0.06, h: 0.028 } as const;

/** The top of a storey's plate: where its desks stand. `floor` counts from 1. */
export function floorY(floor: number): number {
  return KERB + LOBBY + (floor - 1) * FLOOR + PLATE;
}

/** How far in from a plate's front or back edge its rail runs. */
const RAIL_IN = 0.04;

/** A floor's whiteboard: a white panel on two posts, standing on the floor's rail. */
export const BOARD = {
  w: 0.34,
  h: 0.24,
  /** How far above the floor the panel starts: just over the rail. */
  lift: 0.12,
  thick: 0.014,
  /** The posts at its two ends and the cap along its top. */
  frame: 0.016,
} as const;
/** The clear floor a board needs in front of it, so it never stands against a desk or the lift. */
const BOARD_ROOM = 0.26;
/** How far along the rail the board is tried next, when the middle has no room. */
const BOARD_STEP = 0.05;

/** The room a desk and the person behind it take, round the desk's own spot. */
export const DESK_SOLID = { z: -0.06, w: 0.34, d: 0.36 } as const;

/** How long the rail along a plate's front or back is: it stops short of the rounded corners. */
function railRun(p: Plate): number {
  return Math.max(0.1, p.w - p.corner * 2 - 0.2);
}

/** Whether the floor in front of a board at `x` on that rail is clear: no desk and no lift within `BOARD_ROOM`. */
function roomAt(shape: string, p: Plate, x: number, side: 1 | -1): boolean {
  const rail = p.z + side * (p.d / 2 - RAIL_IN);
  const half = BOARD.w / 2 + BOARD.frame;
  const lo = Math.min(rail, rail - side * BOARD_ROOM);
  const hi = Math.max(rail, rail - side * BOARD_ROOM);
  const desks = (DESKS[shape] ?? (DESKS.block as Array<[number, number]>)).map(
    ([dx, dz]): Box => ({ x: dx, z: dz + DESK_SOLID.z, w: DESK_SOLID.w, d: DESK_SOLID.d }),
  );
  return [coreFor(shape), ...desks].every(
    (b) =>
      b.x - b.w / 2 >= x + half || b.x + b.w / 2 <= x - half || b.z - b.d / 2 >= hi || b.z + b.d / 2 <= lo,
  );
}

/** Where on a rail the board goes: as near the middle as leaves clear floor in front of it. Null when nowhere does. */
function alongRail(shape: string, p: Plate, side: 1 | -1): number | null {
  const reach = railRun(p) / 2 - BOARD.w / 2 - BOARD.frame;
  // The side away from the lift is tried first.
  const first = coreFor(shape).x > p.x ? -1 : 1;
  for (let step = 0; step * BOARD_STEP <= reach + 1e-9; step++)
    for (const sign of step === 0 ? [1] : [first, -first]) {
      const x = p.x + sign * step * BOARD_STEP;
      if (roomAt(shape, p, x, side)) return x;
    }
  return null;
}

/**
 * Where a floor's whiteboard stands, in the tower's own frame: the middle of its panel's bottom
 * edge is `lift` above `y`. It is on the floor's rail, at the front (`side` 1, the door's) or the
 * back (-1): whichever the town's home view looks at for a tower turned by `ry`, so the round's
 * notes are seen from the angle the town is drawn for. Along that rail it is as near the middle
 * as leaves clear floor in front of it; a rail with no such place (the depot's back, where the
 * lift stands) sends it to the other one. `floor` counts from 1.
 */
export function boardSpot(
  shape: string,
  floor: number,
  floors: number,
  ry: number,
): { x: number; y: number; z: number; side: 1 | -1 } {
  const p = platesFor(shape, floor - 1, floors)[0] as Plate;
  const seen: 1 | -1 = Math.cos(ry - HOME_AZ) >= 0 ? 1 : -1;
  const other: 1 | -1 = seen === 1 ? -1 : 1;
  const here = alongRail(shape, p, seen);
  const there = here === null ? alongRail(shape, p, other) : null;
  const side = here === null && there !== null ? other : seen;
  return { x: here ?? there ?? p.x, y: floorY(floor), z: p.z + side * (p.d / 2 - RAIL_IN), side };
}

/** How far a note stands out of each face of its board. */
const NOTE_PROUD = 0.009;

/**
 * The round's notes as one geometry, or null when there are none. A note is a thin square pushed
 * through its board, so it shows on both faces: from the floor, and from the street side.
 */
export function buildNotes(notes: readonly NoteModel[]): BufferGeometry | null {
  const bag = new Bag();
  for (const n of notes)
    bag.card(
      n.x,
      n.y - n.size / 2,
      n.z,
      n.size,
      n.size,
      BOARD.thick + NOTE_PROUD * 2,
      n.colour,
      n.ry,
      n.tilt,
    );
  return bag.build();
}

/** A desk's place in the tower's own frame. Floors and desks count from 1. */
export function seatSpot(shape: string, floor: number, desk: number): { x: number; y: number; z: number } {
  const spots = DESKS[shape] ?? (DESKS.block as Array<[number, number]>);
  const [x, z] = spots[(desk - 1) % spots.length] as [number, number];
  return { x, y: floorY(floor), z };
}

function crane(L: Layers, x: number, z: number, height: number, reach: number): void {
  L.solid.box(x, KERB, z, 0.3, 0.06, 0.3, C.concrete);
  // The mast, the jib and the cable are rods, and cast no shadow (`Bag.fine`); what hangs from
  // them casts none either, or a weight's shadow would lie on the road with nothing holding it.
  L.solid.fine(() => {
    L.solid.box(x, KERB, z, 0.09, height, 0.09, C.scaffold);
    L.solid.box(x + reach * 0.3, KERB + height, z, reach * 1.4, 0.06, 0.07, C.scaffold);
    L.solid.box(x + reach * 0.8, KERB + height - 0.5, z, 0.012, 0.5, 0.012, C.ink);
    L.solid.box(x - reach * 0.32, KERB + height - 0.12, z, 0.2, 0.14, 0.14, C.concrete);
    L.solid.box(x + reach * 0.8, KERB + height - 0.58, z, 0.1, 0.08, 0.1, C.steel);
    L.solid.box(x, KERB + height + 0.06, z, 0.16, 0.14, 0.14, C.card, 0.02);
  });
  L.blink.ball(x, KERB + height + 0.2, z, 0.035, "#ff7a5a");
}

export { crane };

/** A scaffold against a face: posts, planks, a ladder's worth of rails. */
export function scaffold(L: Layers, x: number, z: number, w: number, height: number, ry = 0): void {
  L.solid.at(x, 0, z, ry, () => {
    const bays = Math.max(1, Math.round(w / 0.6));
    L.solid.fine(() => {
      for (let i = 0; i <= bays; i++) {
        const px = -w / 2 + (w / bays) * i;
        L.solid.box(px, KERB, 0, 0.03, height, 0.03, C.scaffold);
        L.solid.box(px, KERB, 0.2, 0.03, height, 0.03, C.scaffold);
      }
      for (let y = 0.45; y < height; y += 0.5)
        L.solid.box(0, KERB + y + 0.2, 0.2, w + 0.06, 0.02, 0.02, C.scaffold);
    });
    for (let y = 0.45; y < height; y += 0.5) L.solid.box(0, KERB + y, 0.1, w + 0.06, 0.025, 0.24, C.wood);
  });
}

/** Draw a tower's own kitchen (`KITCHEN`), in the tower's frame. `shut`: its shutter is down. */
function drawKitchen(L: Layers, spec: TowerSpec, side: 1 | -1, shut: boolean): void {
  const { colour } = spec;
  const ground = LOBBY_Y;
  const k = kitchenSpot(spec.shape, spec.floors, side);
  const long = k.mouth - k.back;
  const mid = (k.mouth + k.back) / 2;
  const inner = KITCHEN.w - KITCHEN.wall * 2;
  // The apron: asphalt from the back of the portal out to the plot's edge, and a ramp down the kerb.
  L.solid.slab(k.x, KERB, (k.back + PLOT_HALF) / 2, inner, 0.034, PLOT_HALF - k.back, C.road, 0.02);
  L.solid.wedge(k.x, 0, PLOT_HALF + RAMP / 2, inner, KERB + 0.034, RAMP, C.road);
  // Inside it is dark: the ramp goes down under the building.
  L.solid.flat(k.x, KERB + 0.035, mid, inner - 0.02, long - 0.04, C.ink);
  L.solid.box(k.x, ground, k.back + 0.012, inner, KITCHEN.h - KITCHEN.wall, 0.024, C.ink);
  // Two cheeks in concrete and a roof in the tower's own colour, as its door's canopy is.
  for (const s of [-1, 1])
    L.solid.box(
      k.x + (s * (KITCHEN.w - KITCHEN.wall)) / 2,
      ground,
      mid,
      KITCHEN.wall,
      KITCHEN.h - KITCHEN.wall,
      long,
      C.concrete,
      0.012,
    );
  L.solid.box(
    k.x,
    ground + KITCHEN.h - KITCHEN.wall,
    mid + 0.02,
    KITCHEN.w + 0.04,
    KITCHEN.wall,
    long + 0.04,
    colour,
    0.015,
  );
  if (shut) {
    // Shut for the week: the shutter is down.
    L.solid.box(k.x, ground, k.mouth - 0.03, inner, KITCHEN.h - KITCHEN.wall, 0.02, C.steel);
    for (let i = 0; i < 4; i++)
      L.solid.box(
        k.x,
        ground + 0.05 + i * 0.085,
        k.mouth - 0.018,
        inner - 0.04,
        0.012,
        0.008,
        mix(colour, C.ink, 0.35),
      );
  }
  // Bays on the paving between the ramp and the door, for scooters whose orders wait their turn.
  for (let i = 1; i <= KITCHEN_BAYS.count; i++)
    L.solid.flat(
      k.x - side * (KITCHEN_BAYS.first + KITCHEN_BAYS.gap * (i - 0.5)),
      ground + 0.001,
      PLOT_HALF - BAY_IN,
      0.02,
      0.34,
      C.marking,
    );
  // The flue: up from the portal's roof to above the tower's, with a cowl. Its steam says an order is cooking.
  const foot = ground + KITCHEN.h;
  L.solid.cyl(k.flue.x, foot, k.flue.z, KITCHEN.flue, k.flue.y - foot, C.steel, KITCHEN.flue, 8);
  L.solid.cyl(k.flue.x, foot, k.flue.z, KITCHEN.flue + 0.018, 0.04, C.steel, KITCHEN.flue + 0.012, 8);
  // A collar where it passes each floor, and a darker rim at the top.
  const band = mix(C.steel, C.ink, 0.25);
  for (let s = 0; s <= spec.floors; s++)
    L.solid.cyl(
      k.flue.x,
      KERB + LOBBY + s * FLOOR + 0.01,
      k.flue.z,
      KITCHEN.flue + 0.012,
      0.03,
      band,
      KITCHEN.flue + 0.012,
      8,
    );
  L.solid.cyl(k.flue.x, k.flue.y - 0.05, k.flue.z, KITCHEN.flue + 0.014, 0.05, band, KITCHEN.flue + 0.014, 8);
}

export function peg(L: Layers, x: number, y: number, z: number, body: string, hat: string): void {
  L.solid.cyl(x, y, z, 0.055, 0.15, body, 0.04, 8);
  L.solid.ball(x, y + 0.14, z, 0.05, C.skin);
  L.solid.dome(x, y + 0.2, z, 0.052, hat, 0.7);
}

/** The id a tower's drawing is kept under (`placeKept`). */
export const keptTowerId = (towerId: string): string => `tower:${towerId}`;

/**
 * Draw a tower where it stands, or add again what it drew the last time when nothing it is drawn
 * from has changed (`placeKept`). The key holds everything `drawTower` and what it calls read:
 * keep the two in step (a test draws towers both ways and compares them, and reads this file for
 * what is read from a tower).
 */
export function placeTower(
  L: Layers,
  spec: TowerSpec,
  tall: boolean,
  pavement: string,
  at: { x: number; z: number },
  ry: number,
): void {
  const key = JSON.stringify([
    spec.shape,
    spec.floors,
    spec.colour,
    spec.status,
    spec.buildingSite,
    spec.champion,
    spec.lobbyTrophies.length,
    spec.kitchen?.side ?? null,
    tall,
    pavement,
    at.x,
    at.z,
    ry,
  ]);
  placeKept(L, keptTowerId(spec.towerId), key, () =>
    place(L, at.x, 0, at.z, ry, () => drawTower(L, spec, tall, pavement, ry)),
  );
}

/**
 * Draw a tower in the current frame of the layers. Its name is on its plate, not on the building.
 * `turned` is the turn of that frame: it decides which rail each floor's whiteboard stands on.
 */
export function drawTower(L: Layers, spec: TowerSpec, tall: boolean, pavement: string, turned = 0): void {
  const { shape, floors, colour } = spec;
  const dark = mix(colour, C.ink, 0.35);
  const pale = mix(colour, C.card, 0.72);
  // The plot's own paving, tinted with the tower's colour.
  L.solid.slab(0, KERB, 0, 2.86, 0.03, 2.86, mix(colour, pavement, 0.82), 0.22);
  const ground = KERB + 0.03;

  if (spec.buildingSite) {
    // Founded, not open yet: a scaffold cage, a hut and a crane. The cage's bars cast no shadow
    // (`Bag.fine`, decision 469): a rail's shadow lay across the block inside it as a ragged dark
    // band.
    L.solid.fine(() => {
      for (const [x, z] of [
        [-0.9, -0.9],
        [0.9, -0.9],
        [0.9, 0.9],
        [-0.9, 0.9],
      ] as Array<[number, number]>)
        L.solid.box(x, ground, z, 0.05, 2.1, 0.05, C.scaffold);
      for (const y of [0.7, 1.4, 2.1]) {
        L.solid.box(0, ground + y, -0.9, 1.85, 0.04, 0.04, C.scaffold);
        L.solid.box(0, ground + y, 0.9, 1.85, 0.04, 0.04, C.scaffold);
        L.solid.box(-0.9, ground + y, 0, 0.04, 0.04, 1.85, C.scaffold);
        L.solid.box(0.9, ground + y, 0, 0.04, 0.04, 1.85, C.scaffold);
      }
    });
    L.solid.slab(0, ground, 0, 1.7, 0.1, 1.7, C.concrete, 0.1);
    L.solid.box(0, ground + 0.1, 0, coreFor(shape).w, 1.2, coreFor(shape).d, dark, 0.04);
    // The hut's lid reaches down past the hut's soft top edge, as a roof does (decision 467).
    L.solid.box(-1.0, ground, 1.05, 0.5, 0.3, 0.32, C.card, 0.04);
    L.solid.box(-1.0, ground + 0.26, 1.05, 0.54, 0.08, 0.36, colour);
    crane(L, 1.1, 1.1, 2.9, 1.3);
    return;
  }

  const shut = spec.status === "closed_week";
  // Somebody is in: the lobby is lit after dark, unless the tower is shut for the week or has no power.
  const lobbyLit = !shut && spec.status !== "power_cut";
  const base = platesFor(shape, 0, floors);
  // The lobby: a glass box set back under the first plate, on columns in the tower's colour. The
  // glass is an architect's model's glazing, pale blue-grey and lighter along the top where it
  // takes the sky, with thin mullions; at night the room behind it is lit (decision 157).
  for (const p of base) {
    if (p.w < 0.7) continue;
    const gw = p.w - LOBBY_INSET * 2;
    const gd = p.d - LOBBY_INSET * 2;
    const high = LOBBY - 0.03;
    L.solid.box(p.x, ground, p.z, gw, high, gd, shut ? C.steel : LOBBY_GLASS, 0.06);
    if (!shut) {
      L.solid.box(p.x, ground + high - 0.16, p.z, gw + 0.012, 0.12, gd + 0.012, LOBBY_SKY, 0.06);
      for (const face of [
        { along: gw, out: gd / 2, ry: 0 },
        { along: gw, out: gd / 2, ry: Math.PI },
        { along: gd, out: gw / 2, ry: Math.PI / 2 },
        { along: gd, out: gw / 2, ry: -Math.PI / 2 },
      ]) {
        const [cos, sin] = [Math.cos(face.ry), Math.sin(face.ry)];
        /** A place on this wall: `t` along it from its middle, `d` in front of its glass. */
        const on = (t: number, d: number): [number, number] => [
          p.x + sin * (face.out + d) + cos * t,
          p.z + cos * (face.out + d) - sin * t,
        ];
        const core = coreThrough(shape, p, face.out, face.ry);
        const n = Math.max(1, Math.round(face.along / 0.42));
        for (let i = 1; i < n; i++) {
          const t = -face.along / 2 + (face.along / n) * i;
          // The front door is in the middle of the front plate's front face: no mullion across it,
          // and none where the lift core stands through the wall.
          if (p === base[0] && face.ry === 0 && Math.abs(t) < 0.32) continue;
          if (core && t > core[0] - 0.012 && t < core[1] + 0.012) continue;
          const [x, z] = on(t, MULLION_OUT - 0.012);
          L.solid.box(x, ground, z, 0.024, high, 0.024, dark);
        }
        // The light lies on the glass and stops at what stands through it, the core and the door.
        // Laid across them, a hair behind their faces, it broke through in teeth from further off:
        // the night layer is drawn nearer than it is (decision 657).
        const gaps: Array<[number, number]> = [];
        if (core) gaps.push(core);
        if (p === base[0] && face.ry === 0) gaps.push([-DOOR_W / 2, DOOR_W / 2]);
        if (lobbyLit)
          for (const [l, r] of besideGaps(-face.along / 2 + 0.07, face.along / 2 - 0.07, gaps)) {
            const [x, z] = on((l + r) / 2, LOBBY_LIGHT_OUT);
            L.night.pane(x, ground + 0.06, z, r - l, high - 0.26, face.ry, LOBBY_LIGHT);
          }
      }
    }
    const ix = p.w / 2 - 0.12 - p.corner * 0.25;
    const iz = p.d / 2 - 0.12 - p.corner * 0.25;
    for (const [sx, sz] of [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ] as Array<[number, number]>)
      L.solid.cyl(
        p.x + sx * ix,
        ground,
        p.z + sz * iz,
        0.055,
        LOBBY - 0.03,
        shape === "arcade" ? pale : colour,
        0.055,
        8,
      );
  }
  const front = base[0] as Plate;
  // The door is where deliveries are counted from (`doorSpot`, shared with the roads and the stalls).
  const door = doorSpot(shape);
  const doorZ = door.z;
  // The door, its canopy, and the light inside. TODO(door-pulse): the light should glow up for
  // PULSE_MS each time a box goes in (`doorPulse` in rides.ts); it is merged into the town's one
  // glow mesh with every other light, so it cannot yet be lit door by door.
  L.solid.box(door.x, ground, doorZ, DOOR_W, 0.58, DOOR_DEPTH, dark, 0.02);
  if (!shut) L.glow.box(door.x, ground + 0.04, doorZ + 0.028, 0.4, 0.48, 0.012, C.light);
  // The lobby's light in the doorway, in front of the lit door: together they are bright enough to glow.
  if (lobbyLit) L.night.pane(door.x, ground + 0.06, doorZ + 0.036, 0.4, 0.46, 0, LOBBY_LIGHT);
  L.solid.box(door.x, ground + 0.6, doorZ + 0.14, 0.74, 0.05, 0.34, colour, 0.02);
  if (shape === "arcade") {
    // An arcade of arches along the front, the shape's namesake.
    for (let i = -2; i <= 2; i++) {
      if (i === 0) continue;
      // No arch where the kitchen's portal stands.
      if (spec.kitchen && Math.abs(front.x + i * 0.5 - spec.kitchen.side * KITCHEN_ACROSS) < 0.45) continue;
      L.solid.log(front.x + i * 0.5, ground + 0.42, doorZ + 0.06, 0.2, 0.06, pale, Math.PI / 2, 12);
    }
  }
  // A tower that cooks its own has its kitchen's ramp beside the door (the local model's: its
  // orders never go to the pizzeria).
  if (spec.kitchen) drawKitchen(L, spec, spec.kitchen.side, shut || spec.status === "for_lease");
  // Season trophies stand on a plinth by the door, and a frozen budget's notice: clear of the stalls.
  const cups = Math.min(5, spec.lobbyTrophies.length);
  const by = besideDoor(shape, spec.kitchen?.side ?? null, cups);
  if (cups > 0) {
    const px = by.plinth;
    L.solid.box(px, ground, doorZ + 0.3, by.plinthW, 0.1, 0.16, C.card, 0.02);
    for (let i = 0; i < cups; i++) {
      const cx = px + (i - (cups - 1) / 2) * 0.1;
      // A cup: a foot, a stem, a bowl that opens and a handle each side. As a stick with a cone on
      // it, five in a row read as golf tees.
      const cz = doorZ + 0.3;
      L.solid.cyl(cx, ground + 0.1, cz, 0.026, 0.014, C.gold, 0.02, 10);
      L.solid.cyl(cx, ground + 0.114, cz, 0.008, 0.03, C.gold, 0.008, 6);
      L.solid.cyl(cx, ground + 0.144, cz, 0.016, 0.022, C.gold, 0.03, 10);
      L.solid.cyl(cx, ground + 0.166, cz, 0.03, 0.036, C.gold, 0.034, 10);
      for (const side of [-1, 1])
        L.solid.box(cx + side * 0.039, ground + 0.166, cz, 0.008, 0.026, 0.008, C.gold);
    }
  }

  // The core, with a dark band at each storey for its window (the lit ones are drawn live).
  const core = coreFor(shape);
  const top = roofY(floors);
  L.solid.box(core.x, ground, core.z, core.w, top - ground + 0.3, core.d, colour, 0.05);

  for (let s = 0; s < floors; s++) {
    const y = KERB + LOBBY + s * FLOOR;
    for (const p of platesFor(shape, s, floors)) {
      // A band in the tower's colour under a card plate: the storey reads as a stripe from far off.
      L.solid.slab(p.x, y, p.z, p.w + 0.05, 0.04, p.d + 0.05, colour, p.corner + 0.02);
      L.solid.slab(p.x, y + 0.04, p.z, p.w, PLATE - 0.04, p.d, C.card, p.corner);
      if (p.w < 0.7) continue;
      const ix = p.w / 2 - 0.07 - p.corner * 0.3;
      const iz = p.d / 2 - 0.07 - p.corner * 0.3;
      for (const [sx, sz] of [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ] as Array<[number, number]>)
        L.solid.box(p.x + sx * ix, y + PLATE, p.z + sz * iz, 0.035, FLOOR - PLATE, 0.035, pale);
      // A low glass rail along the front and the back.
      L.solid.box(
        p.x,
        y + PLATE,
        p.z + p.d / 2 - RAIL_IN,
        railRun(p),
        0.11,
        0.012,
        mix(C.glass, C.card, 0.55),
      );
      L.solid.box(
        p.x,
        y + PLATE,
        p.z - p.d / 2 + RAIL_IN,
        railRun(p),
        0.11,
        0.012,
        mix(C.glass, C.card, 0.55),
      );
      if (shut)
        L.solid.box(p.x, y + PLATE, p.z + p.d / 2 - 0.08, p.w - p.corner * 2, FLOOR - PLATE, 0.02, C.steel);
      // The lights are on after dark wherever the lobby's are: the floor is lit, edge to edge.
      if (lobbyLit)
        L.night.slab(
          p.x,
          y + PLATE,
          p.z,
          p.w - 0.06,
          0.003,
          p.d - 0.06,
          FLOOR_LIGHT,
          Math.max(0.02, p.corner - 0.03),
        );
    }
    // The floor's whiteboard, on two posts at the rail. It is bare here: the notes of a round that
    // is running are hung on it as they are pitched (`notes.ts`), and are no part of this model.
    const b = boardSpot(shape, s + 1, floors, turned);
    const high = BOARD.lift + BOARD.h;
    for (const sx of [-1, 1])
      L.solid.box(b.x + (sx * (BOARD.w + BOARD.frame)) / 2, b.y, b.z, BOARD.frame, high, 0.018, C.steel);
    L.solid.box(b.x, b.y + BOARD.lift, b.z, BOARD.w, BOARD.h, BOARD.thick, C.card);
    L.solid.box(b.x, b.y + high, b.z, BOARD.w + BOARD.frame * 2, 0.012, 0.018, C.steel);
    // The room's light reaches the board on both faces: after dark it was a black square in a lit
    // room, and the round's notes could not be seen on it. The notes stand out past this.
    if (lobbyLit)
      for (const [face, ry] of [
        [1, 0],
        [-1, Math.PI],
      ] as const)
        L.night.pane(
          b.x,
          b.y + BOARD.lift,
          b.z + face * (BOARD.thick / 2 + 0.0015),
          BOARD.w,
          BOARD.h,
          ry,
          FLOOR_LIGHT,
        );
  }

  // The roof plate, then what makes this provider's roof its own.
  const roofPlates = platesFor(shape, floors - 1, floors);
  const ry = top - 0.09;
  for (const p of roofPlates) {
    L.solid.slab(p.x, ry, p.z, p.w + 0.05, 0.04, p.d + 0.05, colour, p.corner + 0.02);
    L.solid.slab(p.x, ry + 0.04, p.z, p.w, 0.05, p.d, C.card, p.corner);
  }
  // Winter lays snow on the deck, as on every plain roof round it; the tower's own colour stays clear.
  // The campus has its garden there.
  const lie = rngFromString(`roof-snow|${shape}`);
  if (shape !== "campus")
    for (const p of roofPlates)
      L.solid.drift(p.x, top - 0.005, p.z, p.w - 0.08, p.d - 0.08, snowOn(C.card), 0.04, 0.07, () =>
        lie.next(),
      );
  const r0 = roofPlates[0] as Plate;
  switch (shape) {
    case "slab":
      L.solid.box(r0.x + 0.3, top, r0.z - 0.25, 1.5, 0.3, 0.12, colour, 0.04);
      L.solid.box(r0.x + 0.75, top, r0.z + 0.2, 0.4, 0.16, 0.3, C.cardShade, 0.03);
      break;
    case "garage":
      L.solid.cyl(r0.x - 0.7, top, r0.z - 0.6, 0.26, 0.4, pale, 0.26, 12);
      L.solid.cyl(r0.x - 0.7, top + 0.4, r0.z - 0.6, 0.28, 0.1, colour, 0.02, 12);
      L.solid.wedge(r0.x + 0.2, top, r0.z + 0.3, 0.7, 0.3, 1.2, C.cardShade, Math.PI / 2);
      break;
    case "campus": {
      // A roof garden is under the same sky as a park: its lawn has the patch winter turns to
      // snow and its shrubs the crowns snow lies on, as every lawn and tree on the ground has
      // (decision 473). It was the one green lawn in a town under snow.
      const snow = rngFromString("campus-roof-garden");
      const lawn = "#a3cf8e";
      const cap = (leaf: string, turn: number) => ({
        colour: crownOf(leaf),
        angle: SNOW_ANGLE,
        lean: SNOW_LEAN,
        turn,
      });
      for (const [k, p] of roofPlates.slice(0, 2).entries()) {
        L.solid.flat(p.x, top - 0.005, p.z, p.w - 0.3, p.d - 0.5, lawn);
        L.solid.drift(p.x, top - 0.005, p.z, p.w - 0.3, p.d - 0.5, crownOf(lawn), 0.05, 0.1, () =>
          snow.next(),
        );
        // Set into the lawn: standing on it by a point, they read as balls left on the grass.
        L.solid.ball(p.x, top - 0.06, p.z + 0.5, 0.14, "#8fc27c", 1, cap("#8fc27c", 1.9 + k));
        L.solid.ball(p.x, top - 0.045, p.z - 0.5, 0.11, "#a6d08b", 1, cap("#a6d08b", 4.3 + k));
      }
      break;
    }
    case "wedge":
      L.solid.wedge(r0.x, top, r0.z, r0.d - 0.2, 0.55, r0.w - 0.2, colour, -Math.PI / 2);
      break;
    case "arcade":
      for (let i = -1; i <= 1; i++)
        L.solid.log(r0.x + i * 0.74, top - 0.26, r0.z - 0.1, 0.3, 1.3, colour, Math.PI / 2, 14);
      break;
    case "lab":
      for (let i = 0; i < 3; i++) {
        const z = r0.z - r0.d / 2 + 0.2 + (i + 0.5) * ((r0.d - 0.4) / 3);
        L.solid.wedge(r0.x - 0.2, top, z, r0.w - 0.9, 0.3, (r0.d - 0.4) / 3, colour);
      }
      break;
    case "depot":
      L.solid.slab(r0.x, top, r0.z, r0.w - 0.5, 0.2, r0.d - 0.4, pale, 0.5);
      L.solid.cyl(r0.x + 0.6, top + 0.2, r0.z, 0.05, 0.2, dark, 0.05, 8);
      break;
    default:
      L.solid.cyl(r0.x, top, r0.z, 0.62, 0.22, pale, 0.62, 16);
      L.solid.dome(r0.x, top + 0.22, r0.z, 0.6, colour, 0.5);
      break;
  }
  if (tall) {
    // Level 7: a mast, and a light on it.
    L.solid.cyl(core.x, top + 0.3, core.z, 0.03, 1.1, C.steel, 0.012, 6);
    L.blink.ball(core.x, top + 1.38, core.z, 0.04, "#ff7a5a");
  }
  if (spec.champion) {
    // Last season's champion flies the flag.
    const fx = r0.x + r0.w / 2 - 0.2;
    const fz = r0.z - r0.d / 2 + 0.2;
    L.solid.cyl(fx, top, fz, 0.018, 0.75, C.steel, 0.014, 6);
    L.solid.box(fx + 0.16, top + 0.52, fz, 0.3, 0.2, 0.012, C.gold);
    L.solid.ball(fx, top + 0.74, fz, 0.03, C.gold);
  }

  // What the tower's status does to the building itself; the words are on its sign.
  const faceZ = front.z + front.d / 2 + 0.06;
  if (spec.status === "maintenance") {
    scaffold(L, front.x, faceZ, front.w * 0.9, top - KERB + 0.2);
    L.solid.dome(front.x - 0.4, floorY(1), front.z + 0.3, 0.05, C.scaffold);
    L.solid.dome(front.x + 0.5, floorY(Math.min(2, floors)), front.z + 0.3, 0.05, C.scaffold);
  } else if (spec.status === "for_lease") {
    const y = (KERB + LOBBY + top) / 2 - 0.2;
    L.solid.box(front.x, y, faceZ - 0.02, front.w * 0.8, 0.5, 0.02, C.cream);
    L.solid.box(front.x, y + 0.02, faceZ - 0.008, front.w * 0.8 - 0.06, 0.46, 0.01, C.card);
  } else if (spec.status === "budget_frozen") {
    // The notice stands by the door, clear of the stalls and the trophies.
    const nx = by.notice;
    L.solid.box(nx, ground, doorZ + 0.3, 0.03, 0.34, 0.03, C.wood);
    L.solid.box(nx, ground + 0.3, doorZ + 0.3, 0.3, 0.22, 0.02, C.cream);
  } else if (spec.status === "short_staffed") {
    // A queue outside the door.
    for (let i = 0; i < 4; i++)
      peg(L, by.queue - 0.03 + i * 0.02, ground, doorZ + 0.45 + i * 0.16, i % 2 ? pale : C.cardShade, dark);
  }
}
