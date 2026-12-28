import type { BufferGeometry } from "three";
import { Bag, mix } from "./kit";
import { C } from "./look";

/**
 * A desk as it is drawn on every floor of every tower (decision 456). It was one brown block with a screen lying against it and a person standing behind
 * it on nothing. Now, in the kit's own shapes: a top a shade lighter than its two ends, with the
 * knee space open on the sitter's side and a panel across the front; a chair's back behind the
 * sitter; a foot and a neck under the screen; a keyboard. All of it is one geometry, drawn once
 * for every desk in town, so a finished desk costs no more draw calls than the block did.
 *
 * Everything is in the desk's own frame: its spot is the origin, the floor is y 0, the sitter is
 * at -z and the street side is +z. It stays inside `DESK_SOLID` (build-towers.ts), the room a
 * floor's whiteboard keeps clear of.
 */

/** The desk: how wide, how deep, how high its top is, and where its middle is from the desk's spot. */
export const DESK = { w: 0.34, d: 0.19, h: 0.13, z: 0.02, top: 0.02 } as const;

/**
 * The screen: lit in the colour of what its person is doing, so it is drawn apart, one for each
 * desk. Its middle, from the desk's spot, and its size. It stands on the foot and neck drawn here.
 */
export const SCREEN = { x: 0.07, y: 0.207, z: 0.045, w: 0.13, h: 0.094, d: 0.014 } as const;

/**
 * The desk lamp (decision 458), so that nobody works in the dark: its foot and stem are drawn here, on
 * the corner of the desk away from the screen; its shade is lit after dark, so it is drawn apart,
 * one for each desk. Where the stem stands from the desk's spot, how high the shade's middle is
 * above the floor, and the shade's size.
 */
export const DESK_LAMP = { x: -0.115, z: 0.07, y: 0.196, r: 0.024, top: 0.012, h: 0.026 } as const;

/** The chair's back: how far behind the desk's spot, and how high it reaches. */
export const CHAIR = { z: -0.226, top: 0.17 } as const;

const TOP = mix(C.wood, C.card, 0.3);
const END = mix(C.wood, C.trunk, 0.35);
const PANEL = mix(C.wood, C.trunk, 0.6);
const CHAIR_COLOUR = mix(C.steel, C.ink, 0.35);
const DARK = mix(C.ink, C.steel, 0.25);

/** The desk, its chair and what stands on it, as one geometry in the desk's own frame. */
export function deskGeometry(): BufferGeometry {
  // The plain kit, with square edges: an edge softened by a hundredth of a cell is under a pixel
  // at the closest zoom, and cost a hundred triangles a box.
  const bag = new Bag(1);
  const under = DESK.h - DESK.top;
  // The top, a little proud of its ends all round.
  bag.box(0, under, DESK.z, DESK.w, DESK.top, DESK.d, TOP);
  // Two ends, and the panel across the front, set in from the top's edge.
  for (const side of [-1, 1])
    bag.box(side * (DESK.w / 2 - 0.022), 0, DESK.z, 0.02, under, DESK.d - 0.03, END);
  bag.box(0, 0.035, DESK.z + DESK.d / 2 - 0.028, DESK.w - 0.06, under - 0.035, 0.012, PANEL);
  // The screen's foot and neck: the screen itself is lit, and drawn apart (`SCREEN`).
  bag.box(SCREEN.x, DESK.h, SCREEN.z, 0.07, 0.006, 0.045, DARK);
  bag.box(SCREEN.x, DESK.h, SCREEN.z + 0.006, 0.014, SCREEN.y - SCREEN.h / 2 - DESK.h + 0.01, 0.008, DARK);
  // The lamp's foot and stem, up to its shade (`DESK_LAMP`).
  bag.cyl(DESK_LAMP.x, DESK.h, DESK_LAMP.z, 0.018, 0.005, DARK, 0.018, 8);
  bag.box(DESK_LAMP.x, DESK.h, DESK_LAMP.z, 0.006, DESK_LAMP.y - DESK.h, 0.006, DARK);
  // A keyboard, under the sitter's hands.
  bag.box(SCREEN.x - 0.005, DESK.h, DESK.z - 0.045, 0.1, 0.006, 0.034, DARK);
  // The chair: a back on a post behind the sitter, and a foot on the floor.
  bag.cyl(0, 0, CHAIR.z + 0.04, 0.05, 0.008, CHAIR_COLOUR, 0.05, 10);
  bag.box(0, 0, CHAIR.z, 0.014, CHAIR.top - 0.1, 0.014, CHAIR_COLOUR);
  bag.box(0, CHAIR.top - 0.105, CHAIR.z, 0.11, 0.105, 0.018, CHAIR_COLOUR);
  return bag.build() as BufferGeometry;
}
