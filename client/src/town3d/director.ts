import type { Ground } from "./grid";
import { elevationOf, FOV, HOME_AZ, MIN_DIST, projectPoint, type Rig } from "./rig";

/**
 * Watch mode's director (decisions 248 and 612): the camera is the town's, not the user's, and it cuts
 * between shots on its own, none shorter than about ten seconds. It opens on the whole town, turning; then
 * a close slow turn round a tower where the staff work, a scooter followed from above on its way, and the middle of the
 * town from low and near.
 * Hard cuts, never a fast swing: a cut moves nothing on screen, which is the gentler change
 * (WCAG 2.3.3 asks that motion a user did not start can be turned off, and Still view does).
 * No three.js here, so it is tested without a browser.
 */

export type ShotKind = "wide" | "near" | "tower" | "ride";

export interface Shot {
  kind: ShotKind;
  /** The tower or the scooter the shot follows; none for the town's own. */
  subject: string | null;
  /** When it began, in milliseconds on the frame clock. */
  start: number;
  /** How long it holds before the next cut. */
  length: number;
  /** The compass angle it starts from. */
  az: number;
  /** Which shot this is, counted from the first: picks the next subject in turn. */
  n: number;
}

/** How long each kind holds, in milliseconds: long enough to watch, short enough to change. */
export const SHOT_MS: Record<ShotKind, number> = { wide: 12_000, near: 12_000, tower: 10_000, ride: 10_000 };
/** The order the director goes round in after the whole town; a kind with nothing to show is skipped. */
const ORDER: readonly ShotKind[] = ["tower", "ride", "tower", "near"];
/** How fast each shot turns, radians a second: slow enough to read the town as it goes by. */
export const TURN: Record<ShotKind, number> = { wide: 0.05, near: 0.05, tower: 0.06, ride: 0 };
/** The nearest the tower shot stands, and how low it looks (a tilt, radians). */
const TOWER_DIST = MIN_DIST * 1.15;
export const TOWER_TILT = -0.08;
/** The share of the window's height, and of its width, a tower fills in its shot: the rest is room round it. */
export const TOWER_FILL = 0.58;
const TOWER_WIDE = 0.5;
/** A tower's size where its place does not say: three floors on a plot. */
const TOWER_HIGH = 3.3;
const TOWER_ACROSS = 2.6;
/** A tower within this many units of the subject can stand in the shot's way. */
const TOWER_NEAR = 7;
/**
 * A ride is followed from above and from one side, as a map is moved under a finger: behind the scooter, a roof stood before
 * the camera at every other corner. Where a wall comes between them all the same, it looks from higher up until it is past.
 */
export const RIDE_DIST = 12;
export const RIDE_TILT = 0.2;
export const RIDE_HIGH = 0.62;
/** How much of the way to the scooter, and to the other height, the camera goes each second: damped, not snapped. */
const RIDE_FOLLOW = 4;
const RIDE_RISE = 2.5;
/** A scooter that has arrived is no reason to cut a shot that has hardly begun. */
const RIDE_LEAST_MS = 6000;
/** The middle of the town from near: how much of the window the towers fill, and how low the camera looks. */
const NEAR_FILL = 0.5;
export const NEAR_TILT = -0.16;

export interface Rider {
  id: string;
  x: number;
  z: number;
  dx: number;
  dz: number;
  speed: number;
}

/** Where a tower stands and how big it is drawn. */
export interface Place {
  x: number;
  z: number;
  height?: number;
  w?: number;
  d?: number;
}

/** The window's shape, and the farthest the camera may stand, for framing a tower. */
export interface Frame {
  aspect: number;
  maxDist: number;
}

export interface Subjects {
  /** Towers to look at, in the town's order. */
  towers: readonly string[];
  /** Scooters out on the road. */
  riders: readonly Rider[];
  /** Where a tower stands, so its shot can come from a side no neighbour blocks. */
  place?: (id: string) => Place | null;
  /** Whether a scooter at a place on the ground would be seen from a side, with nothing standing before it. */
  clear?: (at: Ground, az: number) => boolean;
}

/** The side a ride is followed from: of the town's four, the one with the least standing before the way it is going. */
export function rideAz(rider: Rider, clear: Subjects["clear"]): number {
  let best = HOME_AZ;
  let most = -1;
  for (let k = 0; k < 4; k++) {
    const az = HOME_AZ + (k * Math.PI) / 2;
    let seen = 0;
    for (let far = 0; far <= 10; far += 2)
      if (!clear || clear({ x: rider.x + rider.dx * far, z: rider.z + rider.dz * far }, az)) seen += 1;
    if (seen > most) {
      most = seen;
      best = az;
    }
  }
  return best;
}

/** The middle of the towers, and how far out from it they stand. */
export function towersMiddle(places: readonly Place[]): { x: number; z: number; out: number } | null {
  if (places.length === 0) return null;
  const x = places.reduce((n, p) => n + p.x, 0) / places.length;
  const z = places.reduce((n, p) => n + p.z, 0) / places.length;
  return { x, z, out: Math.max(...places.map((p) => Math.hypot(p.x - x, p.z - z))) + TOWER_ACROSS };
}

/** How far a tower's shot turns from its first frame to its last, in radians. */
const towerSweep = (): number => (TURN.tower * SHOT_MS.tower) / 1000;

/**
 * The compass angle a tower's shot starts from: the one, of seventy-two round the tower from
 * `prefer`, whose whole turn keeps furthest from the towers standing near it. The camera stands
 * on the side of the tower the angle points to, so a neighbour in that direction fills the
 * foreground: the owner's town has four towers on adjoining plots, and from the wrong side a
 * neighbour's roof took a third of the frame and hid the tower the shot was about. A neighbour
 * blocks the more of the view the nearer it stands (its half-width seen from the subject).
 */
export function clearAz(at: Place, others: readonly Place[], prefer: number): number {
  const near = others.filter((o) => {
    const far = Math.hypot(o.x - at.x, o.z - at.z);
    return far > 0.01 && far < TOWER_NEAR;
  });
  if (near.length === 0) return prefer;
  const sweep = towerSweep();
  let best = prefer;
  let bestClear = Number.NEGATIVE_INFINITY;
  for (let k = 0; k < 72; k++) {
    const az = prefer + (k * Math.PI * 2) / 72;
    let clear = Number.POSITIVE_INFINITY;
    for (let s = 0; s <= 4; s++) {
      const a = az + (sweep * s) / 4;
      for (const o of near) {
        const far = Math.hypot(o.x - at.x, o.z - at.z);
        const to = Math.atan2(o.x - at.x, o.z - at.z);
        const apart = Math.abs(Math.atan2(Math.sin(a - to), Math.cos(a - to)));
        const blocks = Math.atan2(Math.hypot(o.w ?? TOWER_ACROSS, o.d ?? TOWER_ACROSS) / 2, far);
        clear = Math.min(clear, apart - blocks);
      }
    }
    if (clear > bestClear + 1e-9) {
      bestClear = clear;
      best = az;
    }
  }
  return ((best % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
}

/**
 * How far off a tower's shot stands and how far past the tower it aims, so the tower is whole in
 * the window with room round it and its middle is the window's middle. The shot used to stand at
 * one distance and aim 1.6 units past the tower whatever its height: a three-floor tower filled
 * four fifths of the window's height with its top against the edge, and a tower of twelve floors
 * would not have fitted at all.
 * The tower is taken as the round drum that stands in its plot, so the answer is the same from every
 * side and the camera does not move in and out as the shot turns; the drum is measured as the
 * camera draws it (`projectPoint`) and the distance and the aim are corrected a few times over.
 */
export function towerFraming(place: Place, az: number, frame: Frame): { dist: number; beyond: number } {
  const h = place.height ?? TOWER_HIGH;
  // The drum inside the plot, not round it: a plot's corners are pavement, and sizing by them stood
  // the camera so far off that the tower was a third of the window's height.
  const r = Math.min(place.w ?? TOWER_ACROSS, place.d ?? TOWER_ACROSS) / 2;
  const v = Math.tan((FOV * Math.PI) / 360);
  let dist = Math.min(TOWER_DIST, frame.maxDist);
  let beyond = h / 2 / Math.tan(0.42);
  for (let k = 0; k < 6; k++) {
    const rig: Rig = {
      tx: place.x - Math.sin(az) * beyond,
      tz: place.z - Math.cos(az) * beyond,
      dist,
      az,
      tilt: TOWER_TILT,
    };
    let x0 = Number.POSITIVE_INFINITY;
    let x1 = Number.NEGATIVE_INFINITY;
    let y0 = Number.POSITIVE_INFINITY;
    let y1 = Number.NEGATIVE_INFINITY;
    let behindCamera = false;
    for (let i = 0; i < 8; i++) {
      const a = az + (i * Math.PI) / 4;
      for (const y of [0, h]) {
        const p = projectPoint(
          { x: place.x + Math.sin(a) * r, y, z: place.z + Math.cos(a) * r },
          rig,
          frame.maxDist,
          frame.aspect,
        );
        if (!p) {
          behindCamera = true;
          continue;
        }
        x0 = Math.min(x0, p.x);
        x1 = Math.max(x1, p.x);
        y0 = Math.min(y0, p.y);
        y1 = Math.max(y1, p.y);
      }
    }
    if (behindCamera) {
      dist = Math.min(frame.maxDist, dist * 1.5);
      continue;
    }
    const over = Math.max((y1 - y0) / 2 / TOWER_FILL, (x1 - x0) / 2 / TOWER_WIDE);
    const next = Math.min(frame.maxDist, Math.max(Math.min(TOWER_DIST, frame.maxDist), dist * over));
    // A point on the ground `step` further from the camera is drawn lower by step x sin(el) / (dist x v).
    const el = elevationOf({ ...rig, dist: next }, frame.maxDist);
    beyond += (((y0 + y1) / 2) * dist * v) / Math.sin(Math.max(0.2, el));
    dist = next;
  }
  return { dist, beyond };
}

/** A window to frame by where the caller gives none: the home window, with the town's usual reach. */
const PLAIN_FRAME: Frame = { aspect: 1.6, maxDist: 60 };

/**
 * The shot after `prev`, cut at `now`. Under Still view nothing rides along: the town's and the tower's
 * shots stand still and the cuts go on. The first shot is the whole town, from the side `from` it was seen from.
 */
export function nextShot(
  prev: Shot | null,
  now: number,
  subjects: Subjects,
  still: boolean,
  from = HOME_AZ,
): Shot {
  if (!prev) return { kind: "wide", subject: null, start: now, length: SHOT_MS.wide, az: from, n: -1 };
  const n = prev.n + 1;
  for (let step = 0; step < ORDER.length; step++) {
    const kind = ORDER[(n + step) % ORDER.length] as ShotKind;
    const subject = subjectFor(kind, n + step, subjects, still);
    if (subject === undefined) continue;
    const turn = (((n + step) * 2.1) % (Math.PI * 2)) + 0.4;
    const at = kind === "tower" && subject ? (subjects.place?.(subject) ?? null) : null;
    const others = at
      ? subjects.towers
          .filter((id) => id !== subject)
          .map((id) => subjects.place?.(id) ?? null)
          .filter((p): p is Place => p !== null)
      : [];
    const rider = kind === "ride" ? subjects.riders.find((r) => r.id === subject) : undefined;
    const az = rider ? rideAz(rider, subjects.clear) : at ? clearAz(at, others, turn) : turn;
    return { kind, subject, start: now, length: SHOT_MS[kind], az, n: n + step };
  }
  return { kind: "near", subject: null, start: now, length: SHOT_MS.near, az: from, n };
}

/** Who a kind of shot would follow; undefined when it has nothing to show. */
function subjectFor(
  kind: ShotKind,
  n: number,
  subjects: Subjects,
  still: boolean,
): string | null | undefined {
  if (kind === "wide" || kind === "near") return null;
  if (kind === "tower") {
    if (subjects.towers.length === 0) return undefined;
    // Two of every four are a tower's: each time the next one.
    return subjects.towers[Math.floor(n / 2) % subjects.towers.length] ?? undefined;
  }
  if (still) return undefined;
  // The first scooter on the move: which one matters less than that it is riding.
  const moving = subjects.riders.filter((r) => r.speed > 0);
  return moving[0]?.id ?? undefined;
}

/** Whether the shot is over: its time is up, or what it follows has gone. */
export function shotOver(shot: Shot, now: number, subjects: Subjects): boolean {
  if (now - shot.start >= shot.length) return true;
  if (shot.kind === "ride")
    return now - shot.start >= RIDE_LEAST_MS && !subjects.riders.some((r) => r.id === shot.subject);
  if (shot.kind === "tower") return !subjects.towers.includes(shot.subject ?? "");
  return false;
}

/** What a shot is of, at this moment. */
export interface Seen {
  /** The whole town's view: how the first shot stands, turned. */
  wide: Rig;
  /** The tower's place, for its shot. */
  place?: Place | null;
  /** Every tower's, for the one of the town's middle. */
  places?: readonly Place[];
  /** The scooter, for a ride; null once it has arrived. */
  rider?: Rider | null;
  /** Something stands between it and the camera where the camera would be at its usual height. */
  hidden?: boolean;
  /** Where the camera was a frame ago in this shot, so that it follows smoothly (`delta` in seconds). */
  last?: Rig | null;
  delta?: number;
}

/** Where the camera stands for a shot at `now`. */
export function shotRig(
  shot: Shot,
  now: number,
  { wide, place = null, places = [], rider = null, hidden = false, last = null, delta = 0 }: Seen,
  still: boolean,
  frame: Frame = PLAIN_FRAME,
): Rig {
  const seconds = still ? 0 : (now - shot.start) / 1000;
  if (shot.kind === "tower" && place) {
    // The camera looks at the ground; aimed past the tower, the tower's middle is the window's.
    const az = shot.az + seconds * TURN.tower;
    // Framed from the angle the shot began at: the drum looks the same from every side.
    const { dist, beyond } = towerFraming(place, shot.az, frame);
    return {
      tx: place.x - Math.sin(az) * beyond,
      tz: place.z - Math.cos(az) * beyond,
      dist,
      az,
      tilt: TOWER_TILT,
    };
  }
  if (shot.kind === "ride" && (rider || last)) {
    const tilt = hidden ? RIDE_HIGH : RIDE_TILT;
    if (!last) return { tx: rider?.x ?? 0, tz: rider?.z ?? 0, dist: RIDE_DIST, az: shot.az, tilt };
    const on = Math.min(1, delta * RIDE_FOLLOW);
    const up = Math.min(1, delta * RIDE_RISE);
    return {
      ...last,
      tx: last.tx + ((rider?.x ?? last.tx) - last.tx) * on,
      tz: last.tz + ((rider?.z ?? last.tz) - last.tz) * on,
      tilt: (last.tilt ?? 0) + (tilt - (last.tilt ?? 0)) * up,
    };
  }
  const middle = shot.kind === "near" ? towersMiddle(places) : null;
  if (middle) {
    const across = 2 * Math.tan((FOV * Math.PI) / 360) * Math.min(1.6, frame.aspect);
    const dist = Math.min(wide.dist * 0.7, Math.max(MIN_DIST * 2.4, (middle.out * 2) / (NEAR_FILL * across)));
    return { tx: middle.x, tz: middle.z, dist, az: shot.az + seconds * TURN.near, tilt: NEAR_TILT };
  }
  return { ...wide, az: shot.az + seconds * TURN.wide };
}

/** The towers watch mode may look at: those with a place in the town. */
export function watchTowers(order: readonly string[], placed: (id: string) => boolean): string[] {
  return order.filter(placed);
}
