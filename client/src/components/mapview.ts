/**
 * The 2D map's view: where it looks and how close, with no DOM in it so it
 * can be tested. The same rules as the 3D camera (`town3d/rig.ts`; ROADMAP,
 * "Pan and zoom the town, inside its borders"): the view stops at the
 * town's borders on every move, zoom goes between the whole town and about
 * a block and a half, a zoom keeps the point under the cursor where it is,
 * and there is one way back to the whole town.
 */
import type { DeliveryTrack } from "@agent-city/shared";
import { type DrawnRide, drawnRide, isStallTrack, type Ride } from "../town3d/rides";

/** A rectangle in map units. */
export interface Frame {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The middle of the view and how far in it is: 1 shows the whole town. */
export interface MapView {
  cx: number;
  cy: number;
  zoom: number;
}

/** What the view is held to: the whole-town frame for this window, the borders and the closest zoom. */
export interface MapLimits {
  /** The frame that shows the whole open town in this window's shape. */
  fit: Frame;
  /** The open rings and their margin: the view never shows past them unless the whole town fits. */
  borders: Frame;
  maxZoom: number;
}

/** Closest: this many blocks across the shorter side of the window. */
const BLOCKS_CLOSE = 1.5;
/** The smallest thing to point at, in CSS pixels (WCAG 2.5.8). */
export const MIN_TARGET_PX = 24;

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

export function limitsFor(fit: Frame, borders: Frame, block: number): MapLimits {
  return { fit, borders, maxZoom: Math.max(1, Math.min(fit.w, fit.h) / (block * BLOCKS_CLOSE)) };
}

/** The whole town: Reset view, and where the map starts. */
export function homeView(limits: MapLimits): MapView {
  return { cx: limits.fit.x + limits.fit.w / 2, cy: limits.fit.y + limits.fit.h / 2, zoom: 1 };
}

/** What a view shows. */
export function frameOf(view: MapView, limits: MapLimits): Frame {
  const w = limits.fit.w / view.zoom;
  const h = limits.fit.h / view.zoom;
  return { x: view.cx - w / 2, y: view.cy - h / 2, w, h };
}

/** One axis: inside the borders, or on their middle when the view is wider than they are. */
function hold(c: number, size: number, lo: number, hi: number): number {
  return size >= hi - lo ? (lo + hi) / 2 : clamp(c, lo + size / 2, hi - size / 2);
}

/**
 * The view moved no further than it takes to show a thing whole, clear of what covers the window's edges
 * (`pad`, in map units). A thing in sight moves nothing; one too big for the room is shown from its start.
 */
export function bringIn(
  view: Frame,
  thing: Frame,
  pad: { top: number; right: number; bottom: number; left: number },
): Frame {
  const by = (at: number, size: number, lo: number, hi: number): number =>
    at < lo ? at - lo : at + size > hi ? Math.min(at + size - hi, at - lo) : 0;
  return {
    ...view,
    x: view.x + by(thing.x, thing.w, view.x + pad.left, view.x + view.w - pad.right),
    y: view.y + by(thing.y, thing.h, view.y + pad.top, view.y + view.h - pad.bottom),
  };
}

/**
 * The area that answers the pointer for a thing drawn in `box`: the box
 * itself, grown about its middle until it is at least the smallest target
 * in each direction. `unitsPerPx` is how many map units one CSS pixel covers.
 */
export function hitBox(box: Frame, unitsPerPx: number): Frame {
  const min = MIN_TARGET_PX * unitsPerPx;
  const w = Math.max(box.w, min);
  const h = Math.max(box.h, min);
  return { x: box.x + box.w / 2 - w / 2, y: box.y + box.h / 2 - h / 2, w, h };
}

/**
 * A district's name keeps this size on screen whatever the zoom or the window, as a map's labels
 * do (Mapbox's style spec sizes a label's text in pixels). It used to be drawn in map units, so a
 * short window took it down to about 8 px.
 */
export const NAME_PX = 15;
/** Map units for a size on screen; undefined (the stylesheet's size) before the map is measured. */
export function unitsFor(px: number, unitsPerPx: number): number | undefined {
  return unitsPerPx > 0 ? px * unitsPerPx : undefined;
}

/** The most characters of a tower's name on its plate over the 3D town (decision 495). */
export const PLATE_NAME_MAX = 20;

/**
 * A tower's name as its plate on either map: without a closing "Tower" (every building there is
 * one), and past `max` characters it ends after a whole word, with an ellipsis, so the plate stays about a
 * tower wide (critique, Town P2: the towers carried only their colour). Only a single word that is too long is cut.
 */
export function towerPlateName(name: string, max: number): string {
  const short = name.replace(/\s+tower$/i, "").trim() || name.trim();
  if (short.length <= max) return short;
  // One character more than there is room for: it shows whether a word ends just there.
  const whole = short.slice(0, max).replace(/\s+\S*$/, "");
  return `${whole.length < max ? whole : short.slice(0, Math.max(1, max - 1))}…`;
}

/**
 * What the 2D map shows (decision 441): the things the work goes between, the towers and the pizzeria, with `margin` round
 * them, and not every block the town has opened. So a tower is drawn big enough to carry its whole
 * name, whatever the town's level. The frame takes the window's shape (`aspect`, width over
 * height) about the things' middle, is never less than `least` on its shorter side (one tower
 * alone does not fill the window), and stays inside the town (`town` on a side) where it fits.
 * Any units, if all agree.
 */
export function thingsFrame(
  things: readonly Frame[],
  opts: { margin: number; least: number; aspect: number; town: number },
): Frame {
  const { margin, least, aspect, town } = opts;
  if (things.length === 0) {
    const side = Math.min(town, least);
    const w = aspect >= 1 ? side * aspect : side;
    const h = aspect >= 1 ? side : side / aspect;
    return { x: town / 2 - w / 2, y: town / 2 - h / 2, w, h };
  }
  const x0 = Math.min(...things.map((t) => t.x)) - margin;
  const y0 = Math.min(...things.map((t) => t.y)) - margin;
  const x1 = Math.max(...things.map((t) => t.x + t.w)) + margin;
  const y1 = Math.max(...things.map((t) => t.y + t.h)) + margin;
  // The smallest frame of the window's shape that holds the things and their margin.
  let h = Math.max(y1 - y0, (x1 - x0) / aspect);
  let w = h * aspect;
  const short = Math.min(w, h);
  if (short < least) {
    w *= least / short;
    h *= least / short;
  }
  return {
    x: hold((x0 + x1) / 2, w, 0, town) - w / 2,
    y: hold((y0 + y1) / 2, h, 0, town) - h / 2,
    w,
    h,
  };
}

/** How much taller or wider the pizzeria may make the 2D map's view before it is left out of it. */
const PIZZERIA_STRETCH = 1.6;

/**
 * The 2D map's one preset view (which the town's growth does not widen): the towers and the pizzeria. When the pizzeria has moved out to the
 * town's edge, holding it would shrink every tower, so the view keeps to the towers and deliveries
 * ride in from its edge.
 */
export function presetFrame(
  towers: readonly Frame[],
  pizzeria: Frame | null,
  opts: { margin: number; least: number; aspect: number; town: number },
): Frame {
  const close = thingsFrame(towers, opts);
  if (!pizzeria) return close;
  const all = thingsFrame([...towers, pizzeria], opts);
  return towers.length > 0 && all.h > close.h * PIZZERIA_STRETCH ? close : all;
}

/**
 * Where a name may be broken to stand on two lines: at a space, or where a small letter meets a
 * capital ("OpenRouter" is "Open" over "Router"). The break nearest the middle; null when the name
 * has none.
 */
export function nameBreak(name: string): [string, string] | null {
  const breaks: Array<[string, string]> = [];
  for (let i = 1; i < name.length; i++) {
    const before = name[i - 1] as string;
    const at = name[i] as string;
    if (at === " ") breaks.push([name.slice(0, i).trimEnd(), name.slice(i + 1).trimStart()]);
    else if (/\p{Ll}/u.test(before) && /\p{Lu}/u.test(at)) breaks.push([name.slice(0, i), name.slice(i)]);
  }
  const whole = breaks.filter(([a, b]) => a.length > 0 && b.length > 0);
  if (whole.length === 0) return null;
  return whole.reduce((best, next) =>
    Math.abs(next[0].length - next[1].length) < Math.abs(best[0].length - best[1].length) ? next : best,
  );
}

/** A name to stand on a roof, and the room it has there, in screen pixels. */
export interface RoofName {
  id: string;
  name: string;
  /** The widest a line of the name may be, and the height the name's lines may take together. */
  room: { w: number; h: number };
}

/** How names stand on their roofs: one type size for all, and each name's lines. */
export interface RoofNames {
  px: number;
  lines: Record<string, string[]>;
}

/**
 * Every tower's name on its own roof at one type size (decision 441): the largest from `max` down
 * to `min`, in half pixels, at which each name fits its roof on one line or, broken at
 * `nameBreak`, on two. At `min` a name that still does not fit is cut with an ellipsis, so one
 * long name never moves every name off the roofs; the whole name is in the tower's card. Null only
 * when a roof is too small for a few letters at `min`: then names stand beside their towers.
 * `width` measures a line at type size `max`; `lineRatio` is a line's height over its type size.
 */
export function fitRoofNames(
  names: readonly RoofName[],
  width: (text: string) => number,
  opts: { max: number; min: number; lineRatio: number },
): RoofNames | null {
  const { max, min, lineRatio } = opts;
  if (names.length === 0) return null;
  const at = (text: string, px: number): number => (width(text) * px) / max;
  /** A name's lines at a size, or null when it does not fit there whole. */
  const whole = (n: RoofName, px: number): string[] | null => {
    const one = px * lineRatio;
    if (one > n.room.h) return null;
    if (at(n.name, px) <= n.room.w) return [n.name];
    const two = nameBreak(n.name);
    if (two && 2 * one <= n.room.h && two.every((line) => at(line, px) <= n.room.w)) return two;
    return null;
  };
  for (let px = max; px >= min; px -= 0.5) {
    const lines = names.map((n) => whole(n, px));
    if (lines.every((l) => l !== null))
      return { px, lines: Object.fromEntries(names.map((n, i) => [n.id, lines[i] as string[]])) };
  }
  // At the smallest size, the names that fit stand whole and the others are cut to their roofs.
  const cut = (text: string, room: number): string | null => {
    const words = text.split(" ");
    for (let k = words.length - 1; k > 0; k--) {
      const short = `${words.slice(0, k).join(" ")}…`;
      if (at(short, min) <= room) return short;
    }
    for (let keep = text.length - 1; keep >= 3; keep--) {
      const short = `${text.slice(0, keep).trimEnd()}…`;
      if (at(short, min) <= room) return short;
    }
    return null;
  };
  const lines: Record<string, string[]> = {};
  for (const n of names) {
    const fits = whole(n, min);
    if (fits) {
      lines[n.id] = fits;
      continue;
    }
    if (min * lineRatio > n.room.h) return null;
    const two = nameBreak(n.name);
    const second = two && 2 * min * lineRatio <= n.room.h && at(two[0], min) <= n.room.w ? two : null;
    const last = second ? cut(second[1], n.room.w) : cut(n.name, n.room.w);
    if (!last) return null;
    lines[n.id] = second ? [second[0], last] : [last];
  }
  return { px: min, lines };
}

/** The road lines that become main roads at level 5, as the 3D town draws them (`isMain`). */
export function secondMainLines(blocks: number, pitch: number): number[] {
  const centre = Math.floor(blocks / 2);
  return [(centre - 1) * pitch, (centre + 2) * pitch];
}

/** Whether a road cell of the flat map is drawn as a main road, the second pair included. */
export function isMainRoadCell(kind: string, x: number, y: number, second: number[]): boolean {
  return kind === "main_road" || (kind === "road" && (second.includes(x) || second.includes(y)));
}

/**
 * The last `last` deliveries (calls that left the building: not answered from the cache), summed
 * by tower, busiest first (decision 244). A call with no tower is left out.
 */
/**
 * How big a delivery is drawn on the flat map, in map units, for a map drawn at `unitsPerPx` with
 * cells `cell` units wide: about 15 by 8 px on screen, so a scooter reads at the home view, but
 * never shorter than 0.45 of a cell (zoomed in) nor longer than 0.8 (zoomed out), and never wider
 * than 0.36 of a cell, so it keeps to its own half of a one-cell road (`LANE` is 0.2 off the middle).
 */
export function scooterSize(unitsPerPx: number, cell: number): { length: number; width: number } {
  const px = unitsPerPx > 0 ? 15 * unitsPerPx : 0.6 * cell;
  const length = Math.min(0.8 * cell, Math.max(0.45 * cell, px));
  return { length, width: Math.min(0.36 * cell, length * 0.54) };
}

/**
 * Where a delivery is drawn on the flat map, and how solid. The same ride as the 3D town's, with
 * two differences, since the flat map draws a whole plot as one footprint: a scooter shows only
 * once it is out on the street, fading in over its first `FLAT_FADE_CELLS` past the pizzeria's
 * kerb (the line on the drive is the pizzeria's business), and at its tower it stops in its lane
 * alongside the kerb, where its turn in would start, instead of riding up onto the footprint; its
 * box still goes in at the door.
 */
export function flatRidePlace(
  ride: Ride,
  track: DeliveryTrack,
  now: number,
  still: boolean,
): DrawnRide | null {
  const stall = isStallTrack(track) ? track : null;
  const kerb = stall ? Math.min(ride.s, stall.turnAt) : ride.s;
  const drawn = drawnRide(kerb === ride.s ? ride : { ...ride, s: kerb }, track, now, still);
  if (!drawn) return null;
  if (still || track.kerbAt <= 0) return drawn;
  const out = (ride.s - track.kerbAt) / FLAT_FADE_CELLS;
  if (out <= 0) return null;
  return { ...drawn, alpha: drawn.alpha * Math.min(1, out) };
}

/** How far past the pizzeria's kerb a scooter takes to fade in on the flat map, in cells. */
export const FLAT_FADE_CELLS = 0.6;
