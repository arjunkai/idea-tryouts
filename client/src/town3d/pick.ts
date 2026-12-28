/**
 * Picking without the scene graph: every selectable thing has a box in world
 * units, and a click or a hover is a ray tested against the boxes. It costs
 * no draw calls, the boxes can be more generous than the shapes (a small
 * thing still has a target), and it is plain maths that a test can check.
 */

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface PickBox {
  /** The thing's town address id (`TownThing.id`). */
  id: string;
  min: Vec3;
  max: Vec3;
  /** Things inside other things (a person inside a tower) win over what holds them. */
  priority: number;
}

/** Where a ray enters a box, as a distance along the ray, or null if it misses. */
export function rayBox(origin: Vec3, dir: Vec3, min: Vec3, max: Vec3): number | null {
  const span = rayBoxSpan(origin, dir, min, max);
  return span ? Math.max(0, span.near) : null;
}

/**
 * Where a ray enters and leaves a box, as distances along it, or null if it misses. `near` is
 * below nought when the ray starts inside.
 */
export function rayBoxSpan(
  origin: Vec3,
  dir: Vec3,
  min: Vec3,
  max: Vec3,
): { near: number; far: number } | null {
  let near = Number.NEGATIVE_INFINITY;
  let far = Number.POSITIVE_INFINITY;
  for (const axis of ["x", "y", "z"] as const) {
    const o = origin[axis];
    const d = dir[axis];
    if (Math.abs(d) < 1e-9) {
      if (o < min[axis] || o > max[axis]) return null;
      continue;
    }
    let t1 = (min[axis] - o) / d;
    let t2 = (max[axis] - o) / d;
    if (t1 > t2) [t1, t2] = [t2, t1];
    near = Math.max(near, t1);
    far = Math.min(far, t2);
    if (near > far) return null;
  }
  if (far < 0) return null;
  return { near, far };
}

/**
 * The thing a ray hits: the highest priority among the boxes it passes through, then the nearest.
 * `counts` can leave a box out by how far away it is hit: a person a few pixels tall inside a
 * tower is not a target, and the pointer gets the tower instead.
 */
export function pick(
  origin: Vec3,
  dir: Vec3,
  proxies: readonly PickBox[],
  counts?: (proxy: PickBox, distance: number) => boolean,
): PickBox | null {
  let best: PickBox | null = null;
  let bestAt = Number.POSITIVE_INFINITY;
  for (const proxy of proxies) {
    const at = rayBox(origin, dir, proxy.min, proxy.max);
    if (at === null) continue;
    if (counts && !counts(proxy, at)) continue;
    if (
      best === null ||
      proxy.priority > best.priority ||
      (proxy.priority === best.priority && at < bestAt)
    ) {
      best = proxy;
      bestAt = at;
    }
  }
  return best;
}

/** The smallest a target may be drawn and still be one, in CSS pixels (WCAG 2.5.8, Target Size). */
export const MIN_TARGET_PX = 24;

/**
 * How many pixels tall something `size` world units across is drawn at `distance`, for a camera
 * with a vertical field of view of `fovDegrees` in a view `viewHeight` pixels high.
 */
export function drawnSize(size: number, distance: number, fovDegrees: number, viewHeight: number): number {
  if (distance <= 0) return Number.POSITIVE_INFINITY;
  return (size * viewHeight) / (2 * Math.tan((fovDegrees * Math.PI) / 360) * distance);
}

/** Something small that moves (a scooter): where it is, which way it is going and how fast, in world units. */
export interface MovingTarget {
  id: string;
  x: number;
  y: number;
  z: number;
  /** The way it is going on the ground, unit length. */
  dx: number;
  dz: number;
  /** World units a second; 0 when it stands. */
  speed: number;
}

/**
 * A moving target is aimed at where it was a moment ago as often as where it is. Hasan, Grossman
 * and Irani (CHI 2011, "Comet and Target Ghost") measured it: an unaided cursor missed moving
 * targets two times in three, and a target with a tail behind it, longer the faster it goes
 * (their "comet": tail = speed / 1.6 + half its width), was missed far less. Their targets
 * crossed a screen at 400 to 800 pixels a second and their tail was drawn. A scooter is several
 * times slower and its tail is not drawn, so the tail here is shorter: the ground it covered in
 * the last `TAIL_SECONDS`, and never more than `TAIL_MOST`, so a fast one cannot be picked from
 * a block behind.
 */
export const TAIL_SECONDS = 0.3;
export const TAIL_MOST = 1.5;
/** Half a scooter's own size, in world units: it is a target at least this far from its middle. */
export const MOVING_HALF = 0.16;
/** A box counts as in front of a moving target only if the ray is out of it this far before the target. */
const HIDES_BY = 0.25;

/** How near a ray passes a line from `a` to `b`, and how far along the ray that is. `d` is unit length. */
function raySegment(o: Vec3, d: Vec3, a: Vec3, b: Vec3): { gap: number; along: number } {
  const ux = b.x - a.x;
  const uy = b.y - a.y;
  const uz = b.z - a.z;
  const wx = a.x - o.x;
  const wy = a.y - o.y;
  const wz = a.z - o.z;
  const uu = ux * ux + uy * uy + uz * uz;
  const ud = ux * d.x + uy * d.y + uz * d.z;
  const uw = ux * wx + uy * wy + uz * wz;
  const dw = d.x * wx + d.y * wy + d.z * wz;
  const den = uu - ud * ud;
  const s = den > 1e-9 ? Math.min(1, Math.max(0, (ud * dw - uw) / den)) : 0;
  const along = Math.max(0, dw + ud * s);
  return {
    gap: Math.hypot(wx + ux * s - d.x * along, wy + uy * s - d.y * along, wz + uz * s - d.z * along),
    along,
  };
}

/**
 * The moving target a ray points at: the one whose body or tail it passes nearest, within reach.
 * Reach is the target's own half size, and never less than half of `MIN_TARGET_PX` on a screen
 * `viewHeight` pixels high, so a scooter a few pixels long still has a target the size the
 * guideline asks for. One the ray has passed right through a box to get to (`blockers`: a tower,
 * a building) is behind that box and is left out; one inside a box (a scooter in a bay on its
 * tower's own plot) is not.
 */
export function pickMoving<T extends MovingTarget>(
  origin: Vec3,
  dir: Vec3,
  targets: readonly T[],
  fovDegrees: number,
  viewHeight: number,
  blockers: readonly PickBox[] = [],
): T | null {
  const len = Math.hypot(dir.x, dir.y, dir.z);
  if (len < 1e-9) return null;
  const d = { x: dir.x / len, y: dir.y / len, z: dir.z / len };
  // World units to one pixel, at a distance of one.
  const perPixel = (2 * Math.tan((fovDegrees * Math.PI) / 360)) / Math.max(1, viewHeight);
  let best: T | null = null;
  let bestScore = 1;
  for (const t of targets) {
    const tail = Math.min(Math.max(0, t.speed) * TAIL_SECONDS, TAIL_MOST);
    const head = { x: t.x, y: t.y + MOVING_HALF, z: t.z };
    const end = { x: t.x - t.dx * tail, y: head.y, z: t.z - t.dz * tail };
    const { gap, along } = raySegment(origin, d, end, head);
    if (along <= 0) continue;
    const reach = Math.max(MOVING_HALF, (MIN_TARGET_PX / 2) * perPixel * along);
    const score = gap / reach;
    if (score > bestScore || (score === bestScore && best !== null)) continue;
    const hidden = blockers.some((b) => {
      const span = rayBoxSpan(origin, d, b.min, b.max);
      return span !== null && span.far < along - HIDES_BY;
    });
    if (hidden) continue;
    best = t;
    bestScore = score;
  }
  return best;
}

/** A box around a footprint, from the ground up. */
export function boxProxy(
  id: string,
  x: number,
  z: number,
  w: number,
  d: number,
  height: number,
  priority = 0,
  y = 0,
): PickBox {
  return {
    id,
    min: { x: x - w / 2, y, z: z - d / 2 },
    max: { x: x + w / 2, y: y + height, z: z + d / 2 },
    priority,
  };
}
