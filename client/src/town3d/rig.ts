import { type Bounds, type Ground, townEdge } from "./grid";

/**
 * The camera's maths, with no three.js in it so it can be tested. The camera
 * looks at a point on the ground from a distance and a compass angle; its
 * height angle follows the distance (steep from far away, lower up close).
 * Pan, zoom and flights all go through `clampRig`, so the view stops at the
 * town's borders instead of creeping past them (ROADMAP, "Pan and zoom the
 * town, inside its borders").
 */

export interface Rig {
  /** The point on the ground the camera looks at. */
  tx: number;
  tz: number;
  /** Distance from that point. */
  dist: number;
  /** Compass angle, radians: 0 looks north from the south. */
  az: number;
  /**
   * Added to the height angle the distance gives, radians: below nought looks further across
   * the town, above it looks more from overhead (decision 200). Nought, or absent, at home.
   */
  tilt?: number;
}

/** Vertical field of view, degrees. Narrow, so the town reads as a model. */
export const FOV = 30;
export const HOME_AZ = 0.62;
/** Closest: about one block across the window. */
export const MIN_DIST = 9;
const EL_FAR = 0.84;
const EL_NEAR = 0.5;
/**
 * The band a tilt keeps the camera's angle in. The lowest keeps the top of the view 7 degrees
 * below the horizon (half the field of view, 15 degrees, under 22), so the sky never shows; the
 * highest stops short of looking straight down.
 */
export const EL_LOWEST = 0.38;
export const EL_HIGHEST = 1.35;
/** The lowest angle at the widest view: from far out a low look leaves the town small and high. */
const EL_LOWEST_FAR = 0.56;
/** The least share of the town's half-width a drag may move the view, even at the widest view. */
export const LEAST_ROAM = 0.3;
/**
 * The air round the whole town where the view starts, in shares of the window (609): the same at every size the town has,
 * so a small one is looked at from closer. The town is a square standing on its corner: the window's height decides, and
 * these are the least at its sides.
 */
export const MARGIN = { side: 0.06, top: 0.085, bottom: 0.055 } as const;

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const tanHalf = (deg: number): number => Math.tan((deg * Math.PI) / 360);

/** The share of the window's height a pick keeps clear at the top, where the round's sign stands: about 120 px. */
export function clearTopFor(height: number): number {
  return Math.min(0.3, 120 / Math.max(320, height));
}

/** The camera's angle above the ground at a distance: steeper the further out. */
export function elevationAt(dist: number, maxDist: number): number {
  const t = maxDist <= MIN_DIST ? 1 : clamp((dist - MIN_DIST) / (maxDist - MIN_DIST), 0, 1);
  return EL_NEAR + (EL_FAR - EL_NEAR) * Math.sqrt(t);
}

/** The lowest angle a tilt may reach at a distance: EL_LOWEST up close, higher further out. */
export function lowestAt(dist: number, maxDist: number): number {
  const t = maxDist <= MIN_DIST ? 1 : clamp((dist - MIN_DIST) / (maxDist - MIN_DIST), 0, 1);
  return EL_LOWEST + (EL_LOWEST_FAR - EL_LOWEST) * Math.sqrt(t);
}

/** The camera's angle for a rig: the distance's angle and the tilt, inside the band. */
export function elevationOf(rig: Rig, maxDist: number): number {
  const base = elevationAt(rig.dist, maxDist);
  return clamp(base + (rig.tilt ?? 0), Math.min(base, lowestAt(rig.dist, maxDist)), EL_HIGHEST);
}

/** The rectangle round the town's edge in the window, each way from -1 to 1. */
function edgeOnScreen(bounds: Bounds, rig: Rig, aspect: number): Record<"x0" | "x1" | "y0" | "y1", number> {
  const e = townEdge(bounds);
  const xs: number[] = [];
  const ys: number[] = [];
  for (const x of [e.minX, e.maxX])
    for (const z of [e.minZ, e.maxZ]) {
      const p = projectPoint({ x, y: 0, z }, rig, rig.dist, aspect);
      // Behind the camera, which stands too near: as far out as makes it step back.
      xs.push(p?.x ?? (x < rig.tx ? -9 : 9));
      ys.push(p?.y ?? -9);
    }
  return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
}

/** The point the camera looks at, from its first side, for the whole town to lie in the middle of its margins. */
function middleOf(bounds: Bounds, dist: number, from: Ground): Ground {
  const { right, up } = screenAxes(HOME_AZ);
  const box = edgeOnScreen(bounds, { tx: from.x, tz: from.z, dist, az: HOME_AZ }, 1);
  const reach = dist * tanHalf(FOV);
  const across = ((box.x0 + box.x1) / 2) * reach;
  const away = (((box.y0 + box.y1) / 2 - (MARGIN.bottom - MARGIN.top)) * reach) / Math.sin(EL_FAR);
  return { x: from.x + right.x * across + up.x * away, z: from.z + right.z * across + up.z * away };
}

const townMiddle = (b: Bounds): Ground => ({ x: (b.minX + b.maxX) / 2, z: (b.minZ + b.maxZ) / 2 });

/** The start view as it was last worked out, and for what: it is asked for in every frame. */
let known: { of: readonly number[]; rig: Rig } | null = null;

/**
 * The view that holds the whole open town, its edge as far from the window's as `MARGIN` says: Reset view, and where the
 * camera starts. The edge is measured as the camera draws it, a few times over.
 */
export function homeRig(bounds: Bounds, aspect: number): Rig {
  const of = [bounds.minX, bounds.maxX, bounds.minZ, bounds.maxZ, aspect];
  if (known && of.every((n, i) => n === known?.of[i])) return { ...known.rig };
  let at = townMiddle(bounds);
  let dist = (bounds.maxX - bounds.minX + bounds.maxZ - bounds.minZ) * 1.2;
  for (let k = 0; k < 9; k++) {
    const box = edgeOnScreen(bounds, { tx: at.x, tz: at.z, dist, az: HOME_AZ }, Math.max(0.2, aspect));
    const wide = (box.x1 - box.x0) / (2 - 4 * MARGIN.side);
    const high = (box.y1 - box.y0) / (2 - 2 * (MARGIN.top + MARGIN.bottom));
    dist = Math.max(MIN_DIST * 1.5, dist * Math.max(wide, high));
    at = middleOf(bounds, dist, at);
  }
  known = { of, rig: { tx: at.x, tz: at.z, dist, az: HOME_AZ } };
  return { ...known.rig };
}

/** The furthest the camera goes, from every side: where the whole town is in view. */
export function fitDistance(bounds: Bounds, aspect: number): number {
  return homeRig(bounds, aspect).dist;
}

/** The camera carried round a point on the ground by an angle: what stands there keeps its place in the window. */
export function aroundPoint(rig: Rig, about: Ground, by: number): Rig {
  const x = rig.tx - about.x;
  const z = rig.tz - about.z;
  const c = Math.cos(by);
  const s = Math.sin(by);
  return { ...rig, tx: about.x + x * c + z * s, tz: about.z + z * c - x * s, az: rig.az + by };
}

/** The whole town seen from any side: carried round its middle. A quarter of the way round it fills the window just as it did. */
export function wholeRig(bounds: Bounds, aspect: number, az: number): Rig {
  return aroundPoint(homeRig(bounds, aspect), townMiddle(bounds), az - HOME_AZ);
}

/** The shorter way round from one angle to another. */
export function turnBetween(from: number, to: number): number {
  return Math.atan2(Math.sin(to - from), Math.cos(to - from));
}

/** One press of Turn: a quarter of the way round, as Google Maps and the city games turn (609). */
export const TURN = Math.PI / 2;

/** What a turn goes round: the town's own middle while all of it is in view, and closer in what the window's middle shows. */
export function turnsAbout(rig: Rig, bounds: Bounds, maxDist: number): Ground {
  const middle = townMiddle(bounds);
  const near = Math.min(1, closeness(rig.dist, maxDist) * 2);
  return { x: middle.x + (rig.tx - middle.x) * near, z: middle.z + (rig.tz - middle.z) * near };
}

/** How far in the camera is, from 0 at the widest view to 1 at the closest; it grows fast at first. */
function closeness(dist: number, maxDist: number): number {
  return maxDist <= MIN_DIST ? 0 : clamp(1 - (dist - MIN_DIST) / (maxDist - MIN_DIST), 0, 1) ** 0.6;
}

/**
 * Keep a rig inside the borders: the closer the camera, the further its target may roam, and at
 * the widest view still `least` of the way (decision 200: a drag always moves the town), about the
 * point the whole town is looked at from there. A tilt is kept inside the band.
 */
export function clampRig(rig: Rig, bounds: Bounds, maxDist: number, least = LEAST_ROAM): Rig {
  const dist = clamp(rig.dist, MIN_DIST, maxDist);
  // At the widest view the target stays near the middle; zoomed in, it may reach the border itself.
  const zoomed = closeness(dist, maxDist);
  const slack = Math.max(least, zoomed);
  const middle = townMiddle(bounds);
  const first = middleOf(bounds, maxDist, middleOf(bounds, maxDist, middle));
  const whole = aroundPoint({ tx: first.x, tz: first.z, dist, az: HOME_AZ }, middle, rig.az - HOME_AZ);
  const cx = whole.tx + (middle.x - whole.tx) * zoomed;
  const cz = whole.tz + (middle.z - whole.tz) * zoomed;
  const hx = ((bounds.maxX - bounds.minX) / 2) * slack;
  const hz = ((bounds.maxZ - bounds.minZ) / 2) * slack;
  return {
    tx: clamp(rig.tx, cx - hx, cx + hx),
    tz: clamp(rig.tz, cz - hz, cz + hz),
    dist,
    az: rig.az,
    ...tiltFor(rig.tilt, dist, maxDist),
  };
}

/** A tilt held so the angle stays inside the band at this distance; nothing when there is none. */
function tiltFor(tilt: number | undefined, dist: number, maxDist: number): { tilt?: number } {
  if (!tilt) return {};
  const base = elevationAt(dist, maxDist);
  const held = clamp(tilt, Math.min(0, lowestAt(dist, maxDist) - base), EL_HIGHEST - base);
  return Math.abs(held) < 1e-6 ? {} : { tilt: held };
}

/** Where a zoom ends: as far out as the whole town, or as close as the camera goes. Null in between. */
export type ZoomEnd = "far" | "near" | null;
export function zoomEnd(dist: number, maxDist: number): ZoomEnd {
  return dist >= maxDist * 0.999 ? "far" : dist <= MIN_DIST * 1.001 ? "near" : null;
}

/** Zoom to a new distance, keeping the ground point under the cursor where it is. */
export function zoomAt(rig: Rig, dist: number, anchor: Ground, bounds: Bounds, maxDist: number): Rig {
  const next = clamp(dist, MIN_DIST, maxDist);
  const k = next / rig.dist;
  return clampRig(
    {
      tx: anchor.x + (rig.tx - anchor.x) * k,
      tz: anchor.z + (rig.tz - anchor.z) * k,
      dist: next,
      az: rig.az,
      ...(rig.tilt ? { tilt: rig.tilt } : {}),
    },
    bounds,
    maxDist,
  );
}

/** The ground directions the screen's right and up point along, for panning. */
export function screenAxes(az: number): { right: Ground; up: Ground } {
  return {
    right: { x: Math.cos(az), z: -Math.sin(az) },
    up: { x: -Math.sin(az), z: -Math.cos(az) },
  };
}

/** Where the camera sits for a rig. */
export function cameraPosition(rig: Rig, maxDist: number): { x: number; y: number; z: number } {
  const el = elevationOf(rig, maxDist);
  const flat = Math.cos(el) * rig.dist;
  return {
    x: rig.tx + Math.sin(rig.az) * flat,
    y: Math.sin(el) * rig.dist,
    z: rig.tz + Math.cos(rig.az) * flat,
  };
}

/** How wide the ground is across the middle of the window at this distance. */
export function viewWidth(dist: number, aspect: number): number {
  return 2 * dist * tanHalf(FOV) * aspect;
}

type Vec = { x: number; y: number; z: number };

/** The camera's own axes for a rig, as `camera.lookAt` makes them: forward, right and up. */
function cameraAxes(rig: Rig, maxDist: number): { pos: Vec; f: Vec; r: Vec; u: Vec } {
  const pos = cameraPosition(rig, maxDist);
  const fx = rig.tx - pos.x;
  const fy = -pos.y;
  const fz = rig.tz - pos.z;
  const fl = Math.hypot(fx, fy, fz);
  const f = { x: fx / fl, y: fy / fl, z: fz / fl };
  // right = forward x world up; up = right x forward.
  const rl = Math.hypot(f.z, f.x);
  const r = { x: -f.z / rl, y: 0, z: f.x / rl };
  const u = { x: r.y * f.z - r.z * f.y, y: r.z * f.x - r.x * f.z, z: r.x * f.y - r.y * f.x };
  return { pos, f, r, u };
}

/**
 * Where a point lands in the window, from -1 to 1 each way (x right, y up), as the
 * camera draws it. Null behind the camera.
 */
export function projectPoint(
  point: Vec,
  rig: Rig,
  maxDist: number,
  aspect: number,
): { x: number; y: number } | null {
  const { pos, f, r, u } = cameraAxes(rig, maxDist);
  const d = { x: point.x - pos.x, y: point.y - pos.y, z: point.z - pos.z };
  const depth = d.x * f.x + d.y * f.y + d.z * f.z;
  if (depth <= 0) return null;
  const v = tanHalf(FOV);
  return {
    x: (d.x * r.x + d.y * r.y + d.z * r.z) / (depth * v * aspect),
    y: (d.x * u.x + d.y * u.y + d.z * u.z) / (depth * v),
  };
}

/** The corners of a box standing at `y` (the ground when not given). */
export function boxPoints(box: {
  x: number;
  z: number;
  y?: number;
  w: number;
  d: number;
  height: number;
}): Vec[] {
  const base = box.y ?? 0;
  const out: Vec[] = [];
  for (const sx of [-1, 1])
    for (const sz of [-1, 1])
      for (const top of [0, box.height])
        out.push({ x: box.x + (sx * box.w) / 2, y: base + top, z: box.z + (sz * box.d) / 2 });
  return out;
}

/** Twenty-six directions: the corners, edges and faces of a cube, as seen from its middle. */
const DIRECTIONS: Vec[] = [];
for (const x of [-1, 0, 1])
  for (const y of [-1, 0, 1]) for (const z of [-1, 0, 1]) if (x || y || z) DIRECTIONS.push({ x, y, z });

/**
 * A thing's outline cut down to the points furthest out in each of 26 directions, so a pick
 * frames what is drawn (a roof's tank in the middle, not at a corner) at the cost of 26 points.
 * The rectangle round them on screen is within a few pixels of the one round every corner for
 * views from above, since the screen's own axes lie close to those directions.
 */
export function outlinePoints(points: readonly Vec[]): Vec[] {
  const kept = new Set<Vec>();
  for (const dir of DIRECTIONS) {
    let best: Vec | null = null;
    let most = Number.NEGATIVE_INFINITY;
    for (const p of points) {
      const along = p.x * dir.x + p.y * dir.y + p.z * dir.z;
      if (along > most) {
        most = along;
        best = p;
      }
    }
    if (best) kept.add(best);
  }
  return [...kept];
}

/**
 * Where a set of points lands in the window: the middle of the rectangle round them, from -1 to
 * 1 each way. Null if one is behind the camera.
 */
export function pointsOnScreen(
  points: readonly Vec[],
  rig: Rig,
  maxDist: number,
  aspect: number,
): { x: number; y: number } | null {
  let x0 = Number.POSITIVE_INFINITY;
  let x1 = Number.NEGATIVE_INFINITY;
  let y0 = Number.POSITIVE_INFINITY;
  let y1 = Number.NEGATIVE_INFINITY;
  for (const point of points) {
    const p = projectPoint(point, rig, maxDist, aspect);
    if (!p) return null;
    x0 = Math.min(x0, p.x);
    x1 = Math.max(x1, p.x);
    y0 = Math.min(y0, p.y);
    y1 = Math.max(y1, p.y);
  }
  return Number.isFinite(x0) ? { x: (x0 + x1) / 2, y: (y0 + y1) / 2 } : null;
}

/**
 * The view for one thing: close enough to see it whole, with the thing as it is
 * drawn (the rectangle round its outline on screen) at the middle of the part of
 * the window nothing covers: the convention of Mapbox's and ArcGIS's view
 * padding and of a 3D editor's "frame selected" (research 43). `clearRight` is
 * the share of the window's width a sheet covers on the right, `clearTop` the
 * share of its height the plates along the top cover. `outline` is what is
 * drawn for the thing (`outlinePoints`); without it, the box of `at`.
 *
 * The camera's angle and distance are fixed, so the ray through any point of
 * the window is fixed too, and the target is where that ray, sent back through
 * the thing's middle, meets the ground. Seen from above, the roof and the near
 * corner make the drawn shape sit lower than its middle, so the aim is then
 * corrected by how far the outline's rectangle is off, twice, which brings it
 * within a pixel. The old shift, a width measured at the target, put a tower
 * near the camera about 50 px left and 90 px low in a 1280 by 800 window.
 */
export function focusRig(
  at: Ground & { y?: number; w?: number; d?: number },
  radius: number,
  height: number,
  from: Rig,
  bounds: Bounds,
  maxDist: number,
  aspect: number,
  clearRight = 0,
  clearTop = 0,
  outline?: readonly Vec[],
): Rig {
  // Somebody at a desk is looked at from as near as the camera goes; a thing with a plot of its own keeps its surroundings.
  const span = Math.max(radius * 4.4, height * 3, at.y !== undefined ? 5 : 8);
  const dist = clamp(span / (2 * tanHalf(FOV)), MIN_DIST, maxDist);
  // A pick keeps the user's tilt: it moves the view to the thing, not the angle it is seen at.
  const tilt = tiltFor(from.tilt, dist, maxDist);
  const { pos, f, r, u } = cameraAxes({ tx: 0, tz: 0, dist, az: from.az, ...tilt }, maxDist);
  const v = tanHalf(FOV);
  // A desk on an upper floor is looked at where it is, not at the ground under it.
  const points =
    outline && outline.length > 0
      ? outline
      : boxPoints({ x: at.x, z: at.z, y: at.y, w: at.w ?? radius * 2, d: at.d ?? radius * 2, height });
  const lo = {
    x: Math.min(...points.map((p) => p.x)),
    y: Math.min(...points.map((p) => p.y)),
    z: Math.min(...points.map((p) => p.z)),
  };
  const hi = {
    x: Math.max(...points.map((p) => p.x)),
    y: Math.max(...points.map((p) => p.y)),
    z: Math.max(...points.map((p) => p.z)),
  };
  const mid = { x: (lo.x + hi.x) / 2, y: (lo.y + hi.y) / 2, z: (lo.z + hi.z) / 2 };
  const aim = (nx: number, ny: number): Rig => {
    const ray = {
      x: f.x + r.x * nx * v * aspect + u.x * ny * v,
      y: f.y + r.y * nx * v * aspect + u.y * ny * v,
      z: f.z + r.z * nx * v * aspect + u.z * ny * v,
    };
    // The camera stands at target + pos; the ray from there reaches the thing's middle after s.
    const s = (mid.y - pos.y) / ray.y;
    return { tx: mid.x - pos.x - s * ray.x, tz: mid.z - pos.z - s * ray.z, dist, az: from.az, ...tilt };
  };
  const want = { x: -clearRight, y: -clearTop };
  let aimAt = { ...want };
  let rig = aim(aimAt.x, aimAt.y);
  for (let k = 0; k < 2; k++) {
    const seen = pointsOnScreen(points, rig, maxDist, aspect);
    if (!seen) break;
    aimAt = { x: aimAt.x + want.x - seen.x, y: aimAt.y + want.y - seen.y };
    rig = aim(aimAt.x, aimAt.y);
  }
  return clampRig(rig, bounds, maxDist);
}

const easeInOut = (t: number): number => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

/** A flight between two rigs: `t` from 0 to 1. Distance moves on a log scale, so zooming feels even. */
export function flyRig(a: Rig, b: Rig, t: number): Rig {
  const k = easeInOut(clamp(t, 0, 1));
  let turn = (b.az - a.az) % (Math.PI * 2);
  if (turn > Math.PI) turn -= Math.PI * 2;
  if (turn < -Math.PI) turn += Math.PI * 2;
  return {
    tx: a.tx + (b.tx - a.tx) * k,
    tz: a.tz + (b.tz - a.tz) * k,
    dist: Math.exp(Math.log(a.dist) + (Math.log(b.dist) - Math.log(a.dist)) * k),
    az: a.az + turn * k,
    ...(a.tilt || b.tilt ? { tilt: (a.tilt ?? 0) + ((b.tilt ?? 0) - (a.tilt ?? 0)) * k } : {}),
  };
}

/**
 * A flight that carries the camera round a point: what stands there keeps its place the whole way. Whatever else is between
 * the two views comes evenly on the way. `moving` goes on from a turn under way, without starting slowly again.
 */
export function flyRound(a: Rig, b: Rig, about: Ground, by: number, t: number, moving = false): Rig {
  const at = clamp(t, 0, 1);
  const k = moving ? 1 - (1 - at) ** 3 : easeInOut(at);
  const now = aroundPoint(a, about, by * k);
  const end = aroundPoint(a, about, by);
  return {
    tx: now.tx + (b.tx - end.tx) * k,
    tz: now.tz + (b.tz - end.tz) * k,
    dist: a.dist * (b.dist / a.dist) ** k,
    az: now.az,
    ...(a.tilt || b.tilt ? { tilt: (a.tilt ?? 0) + ((b.tilt ?? 0) - (a.tilt ?? 0)) * k } : {}),
  };
}

/** How long a turn takes, in milliseconds: just under a second for a quarter. */
export function turnMs(by: number): number {
  return clamp(450 + Math.abs(by) * 320, 450, 1400);
}

/** How long a flight takes, in milliseconds: longer for a longer trip, never long. */
export function flightMs(a: Rig, b: Rig): number {
  const move = Math.hypot(b.tx - a.tx, b.tz - a.tz);
  const zoom = Math.abs(Math.log(b.dist / a.dist));
  const tilt = Math.abs((b.tilt ?? 0) - (a.tilt ?? 0));
  return clamp(380 + move * 14 + zoom * 320 + tilt * 400, 380, 1100);
}

/** The view the camera had before a thing was picked, and whether the user has moved it since. */
export interface BeforePick {
  rig: Rig;
  byHand: boolean;
  /** The whole town was in view: going back fits it anew, since it may have grown. */
  whole: boolean;
}

/**
 * Where the camera goes when a picked thing's panel closes (the owner's question, research 79,
 * recommendations 4 and 5): back to the view from before the pick, which from the home view is the
 * whole town; but a view the user moved to by hand while the panel was open is theirs, and stays.
 */
export function viewAfterClose(before: BeforePick | null): Rig | null {
  return before && !before.byHand ? before.rig : null;
}
