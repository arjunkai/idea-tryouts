import {
  bendsAhead,
  cooksItsOwn,
  curvatureAt,
  type DeliveryFrom,
  type DeliveryTrack,
  type Drive,
  deliveriesInFlight,
  deliveryRoute,
  deliveryTrack,
  doorSpot,
  fromTowerFrame,
  frontDoorCell,
  type GridPoint,
  nextDoor,
  type Plot,
  pointOnTrack,
  stallSpots,
  type TownLayout,
  towerFrame,
  type WorldState,
} from "@agent-city/shared";
import { CELL, type Ground, type GroundRect, gridToWorld, worldToGrid } from "./grid";
import { KERB } from "./heights";
import { boxCorners, CLEARANCE } from "./probe";

/**
 * Deliveries. A scooter leaves the pizzeria when a model call starts and
 * hands its box over when the call finishes: the pizza is the usage meter,
 * not decoration. Nobody knows how long a call takes, so a scooter rides to
 * its tower and waits in a stall on the tower's forecourt until it is done.
 *
 * Everything here follows `deliveriesInFlight(state)`, the same list the
 * flat map draws, so the two views always agree on who is on the road.
 *
 * A ride is one number: how far along its track the scooter is. That is
 * path following in its simplest form (Reynolds 1999, "Steering Behaviors
 * for Autonomous Characters": follow a point that moves along the path),
 * and it is why a scooter cannot leave the road. Scooters keep a gap to the
 * one in front in their lane, which is Reynolds's queuing reduced to one
 * dimension: the one behind slows instead of overlapping. Speed follows a
 * braking curve (v² = v₀² + 2ad), the same paper's "arrival": a scooter
 * slows into a corner and into its stall and picks up again after, instead
 * of changing speed in one frame.
 *
 * The hand-off (research 63, decision 259). The road ends in front of the
 * tower's door, arriving with the tower on the right. Each tower has four
 * stalls on its own forecourt, nose to the door; a ride reserves the free one
 * furthest along its way in when it joins the pizzeria's line (never one
 * beyond a stall whose scooter is still coming), and with none free it waits
 * inside. Its track is the road to the turn-in, a quarter turn from its lane
 * to the kerb, and straight up into the stall (`stallTrack`). When its call
 * ends the box lifts, arcs into the door and, on the frame it gets there,
 * the door glows and the tower's plate counts it; the scooter holds a moment
 * and dissolves where it stands.
 *
 * A delivery waits inside until the drive has room, then appears at the
 * start of the drive and joins the line; the one at the front leaves when
 * the road is clear. The scooters parked in the bays beside the drive are
 * the place's own and never move (the owner, 2026-12-16). A tower that cooks
 * its own sends no scooters: its pizzas count when each call ends.
 */

/** Cells a scooter covers each second on the road. */
export const SCOOTER_SPEED = 5;
/** The fastest it takes a corner. */
export const BEND_SPEED = 3.2;
/** How fast it rolls up the line on the drive. */
export const QUEUE_SPEED = 2.6;
/** How hard it brakes, in cells a second, each second: the most its speed changes. */
export const BRAKING = 26;
/** How hard it pulls away, in cells a second, each second: from rest to its road pace in 0.4 s. */
export const PULL_AWAY = 12;
/**
 * The share of that a scooter plans its slowing with, so that following the plan never needs more
 * than it has: the rest covers the error of moving in whole frames.
 */
const PLAN = 0.8;
/** How long a scooter takes to fade in when it first shows, in milliseconds. */
export const ENTER_MS = 250;
/** How long it takes to dissolve after handing over, in milliseconds (an exit is quicker than an entrance). */
export const FADE_MS = 400;
/** How far it rolls on towards the door while it dissolves, in cells: it goes, it does not vanish. */
export const ROLL = 0.05;
/** The least distance between two scooters in one lane, in cells. */
export const HEADWAY = 0.7;
/** From one scooter to the next in the line on the drive, in cells: a scooter is 0.3 long, so there is air between them. */
export const QUEUE_GAP = 0.52;
/** The least time between two scooters leaving the pizzeria, in milliseconds. */
export const DISPATCH_MS = 260;
/** How far out from the middle of the road a scooter rides, in cells: it keeps to one side. */
export const LANE = 0.2;
/** How far past the kerb the drive's ramp runs down to the road, in cells; a scooter climbs onto a forecourt over as much. */
export const RAMP = 0.22;
/**
 * How fast a scooter takes a kerb's ramp, in cells a second: slowly, as a rider does. At its usual
 * pace it crossed the ramp in two frames and was seen to drop off the forecourt (the owner,
 * 2026-12-20, watching the pizzeria's ramp; decision 446).
 */
export const RAMP_SPEED = 1.6;
/** From a scooter's front wheel to its back one, in cells. */
export const WHEELBASE = 0.2;
/** The radius of the turn from the lane to the kerb, measured down the middle of the road, in cells (0.30 on the ground in the lane). */
export const TURN_IN = 0.5;
/**
 * A scooter turning in counts as in its lane, for the ones behind it, while any of its box is
 * within this of the road's middle, in cells.
 */
export const LANE_CLEAR = 0.3;

/** The box's hand-off: it lifts off the rack, then arcs into the door, in milliseconds. */
export const LIFT_MS = 80;
export const ARC_MS = 350;
/** From the box leaving the rack to its reaching the door. */
export const HAND_MS = LIFT_MS + ARC_MS;
/** How high the box lifts before it goes, and how far above the straight line its arc peaks, in world units. */
export const BOX_LIFT = 0.03;
export const BOX_PEAK = 0.15;
/** The least time between two boxes going into one tower, in milliseconds: each is its own event. */
export const LAUNCH_GAP_MS = 150;
/** How long a scooter stands after its box has gone in, before it dissolves, in milliseconds. */
export const HOLD_MS = 200;
/** How long the door's glow takes to go back after a box goes in, in milliseconds. */
export const PULSE_MS = 180;
/** Where the box rides on a scooter: how far behind its middle, in cells, and how high its bottom is, in world units. */
export const BOX_BACK = 0.125;
export const BOX_UP = 0.075;

/** The forecourt's bays, where the place's own scooters stand parked: how many, and where, in cells. */
export const BAYS = 4;
/** From the middle of the drive to the middle of the first bay. */
export const BAY_FIRST = 0.6;
/** From one bay to the next. */
export const BAY_GAP = 0.24;
/** From the plot's front edge in to the middle of a bay. */
export const BAY_IN = 0.34;

/** Bays beside a drive: how many, and where across it. */
export interface Bays {
  count: number;
  first: number;
  gap: number;
}

export const PIZZERIA_BAYS: Bays = { count: BAYS, first: BAY_FIRST, gap: BAY_GAP };
/**
 * A kitchen has room for two between its ramp and the tower's front door; the rest of its queue
 * waits below, out of sight.
 */
export const KITCHEN_BAYS: Bays = { count: 2, first: 0.35, gap: 0.18 };

/** The bays for a place scooters set out from. */
export function baysFor(from: DeliveryFrom): Bays {
  return from === "kitchen" ? KITCHEN_BAYS : PIZZERIA_BAYS;
}

/**
 * The place a ride sets out from, as a key: every scooter from the pizzeria shares its drive and
 * its line, and each kitchen has its own.
 */
export function originOf(ride: Pick<Ride, "from" | "towerId">): string {
  return ride.from === "kitchen" ? `kitchen:${ride.towerId}` : "pizzeria";
}

/** When a scooter last left each place, by `originOf`, on the page's clock. */
export type Dispatch = Record<string, number>;

/** One of a tower's stalls, in grid cells. */
export interface Stall {
  /** Where a scooter standing in it has its middle. */
  x: number;
  y: number;
  /** Which way it faces: to the door, away from the road. */
  dx: number;
  dy: number;
  /** The middle of the door, in its own plane: where the box goes in. */
  door: GridPoint;
}

/** The road to a tower, and its stalls, furthest along the way in first. */
export interface TowerTrack extends DeliveryTrack {
  stalls: Stall[];
}

/** A ride into one stall: the road to the turn-in, the turn to the kerb, and straight up into the stall. */
export interface StallTrack extends DeliveryTrack {
  stall: Stall;
  /** Where it leaves its lane: the turn in starts here. */
  turnAt: number;
  /** Where its middle crosses the kerb onto the forecourt: the end of the turn. */
  climbAt: number;
  /** Where it stands in the stall. Past it, the track runs `ROLL` on towards the door. */
  standAt: number;
  /** The middle of the road where the turn starts, and the way the road runs there. */
  middle: GridPoint;
  heading: GridPoint;
}

export function isStallTrack(track: DeliveryTrack): track is StallTrack {
  return "standAt" in track;
}

export interface Ride {
  callId: string;
  towerId: string;
  /** Where it sets out from: the pizzeria, or the kitchen under its own tower. */
  from: DeliveryFrom;
  /** Still where it sets out from: inside, or in the line on the drive. */
  waiting: boolean;
  /** When it was first drawn, by the page's clock: it fades in from then. */
  seenAt: number | null;
  /**
   * The track it set out on, into its stall, kept for the whole ride: a new building that moves
   * the roads moves only the scooters that have not left yet. Null while it waits.
   */
  track: DeliveryTrack | null;
  /** Its call has started, so it may take a stall and join the line. */
  called: boolean;
  /** When its call started, in order: the first to start is the first to get a stall. */
  turn: number;
  /** Its place in the line on the drive, in the order rides got their stalls: lower leaves first. */
  joined: number | null;
  /** In the line and out from under the awning, so it is drawn. */
  shown: boolean;
  /** How far along its track it is, in cells. */
  s: number;
  /** How fast it is going, in cells a second. */
  v: number;
  /** Not null once its call is done: the box is ready to hand over. */
  goal: number | null;
  /** Its stall at its tower (an index of the tower's `stalls`), reserved before it sets out. */
  stall: number | null;
  /** Standing in its stall. */
  parked: boolean;
  /** When its box left the rack for the door, by the page's clock. */
  handFrom: number | null;
  /** When its box reached the door: the frame the door glowed and the plate counted it. */
  arrivedAt: number | null;
  /** When it began to dissolve, by the page's clock. */
  fadeFrom: number | null;
  /** Pizzas to hand over, known when the call finishes. */
  pizzas: number;
  /** How far from the middle of the road it is: it moves over to its lane after the drive. */
  side: number;
  /** The colour it wears when it is its tower's own (from the kitchen); null for the pizzeria's. */
  colour: string | null;
  /**
   * Its call ended and left no record (it failed). There is nothing to hand over and nothing to
   * say about it: it dissolves at once, and is not a thing to point at.
   */
  lost: boolean;
}

export interface Receipt {
  callId: string;
  towerId: string;
  pizzas: number;
}

/**
 * One scooter as it is drawn this frame, in the world: what the pointer can find, where its plate
 * hangs and what an outline follows. `dx`, `dz` is the way it faces.
 */
export interface ScooterSpot {
  /** Its address in the town: `DELIVERY_PREFIX` and its call's id. */
  id: string;
  callId: string;
  towerId: string;
  x: number;
  y: number;
  z: number;
  dx: number;
  dz: number;
  /** Cells a second; 0 while it stands in the line. */
  speed: number;
  /** Out on the road and still going: not in the line, not in its stall. */
  riding: boolean;
}

/** When a box last went into each tower's door, by tower id, on the page's clock. */
export type Pulses = Record<string, number>;

/**
 * How bright a tower's door glows over its usual light, 0 to 1: all at once on the frame a box goes
 * in, and back over `PULSE_MS`. For whatever draws the door; `pulses` is filled from `contacts`.
 */
export function doorPulse(pulses: Readonly<Pulses>, towerId: string, now: number): number {
  const at = pulses[towerId];
  if (at === undefined) return 0;
  const t = (now - at) / PULSE_MS;
  if (t < 0 || t >= 1) return 0;
  return (1 - t) * (1 - t);
}

/** A tower's stalls on the grid, furthest along a delivery's way in first (`stallSpots`). */
export function stallsFor(plot: Pick<Plot, "x" | "y" | "w" | "h" | "entrance">, shape: string): Stall[] {
  const frame = towerFrame(plot);
  const door = doorSpot(shape);
  const at = fromTowerFrame(frame, door.x, door.z);
  return stallSpots(shape).map((s) => {
    const p = fromTowerFrame(frame, s.x, s.z);
    return { x: p.x, y: p.y, dx: -frame.front.x + 0, dy: -frame.front.y + 0, door: at };
  });
}

/**
 * The road a delivery to a tower rides, and the tower's stalls. A tower that cooks its own has
 * none (it sends no scooters), and neither has a road that does not end in front of the door (the
 * town has no way there with the tower on the right): its pizzas count when the call ends.
 */
export function towerTrack(
  layout: Pick<TownLayout, "cells" | "size">,
  state: WorldState,
  towerId: string,
): TowerTrack {
  const route = deliveryRoute(layout, state, towerId);
  const track = deliveryTrack(route);
  const tower = state.towers[towerId];
  const plot = Object.values(state.plots).find((p) => p.kind === "tower" && p.ownerId === towerId);
  const end = route.path[route.path.length - 1];
  const door = plot ? frontDoorCell(plot, tower?.shape ?? "") : null;
  const atDoor = end !== undefined && door !== null && end.x === door.x && end.y === door.y;
  const stalls = plot && atDoor && !cooksItsOwn(tower) ? stallsFor(plot, tower?.shape ?? "") : [];
  return { ...track, stalls };
}

/** The right of a heading on the grid (x east, y south): where a positive lane offset is. */
function rightOf(h: GridPoint): GridPoint {
  return { x: -h.y, y: h.x };
}

/** Straight pieces the turn in is drawn with. */
const TURN_STEPS = 8;

/**
 * The track into one stall: the tower's road as far as the turn-in, a quarter turn from the lane
 * to the kerb (a listed bend, so braking and lane speed work as at any corner), then straight up
 * into the stall, and `ROLL` on. The track runs down the middle of the road and a scooter keeps
 * `LANE` to its right, so the turn is drawn with radius `TURN_IN` and ridden with 0.3 on the ground.
 */
export function stallTrack(track: DeliveryTrack, stall: Stall): StallTrack {
  const d = pointOnTrack(track, track.doorAt);
  const h = { x: Math.round(d.dx), y: Math.round(d.dy) };
  const n = { x: stall.dx, y: stall.dy };
  const rn = rightOf(n);
  // Where the middle of the road would be for a scooter in its lane to stand in the stall.
  const end = { x: stall.x - LANE * rn.x, y: stall.y - LANE * rn.y };
  const rel = { x: end.x - d.x, y: end.y - d.y };
  const u = rel.x * h.x + rel.y * h.y - TURN_IN;
  const deep = Math.max(0, rel.x * n.x + rel.y * n.y - TURN_IN);
  const turnAt = track.doorAt + u;
  const middle = { x: d.x + h.x * u, y: d.y + h.y * u };

  const points: GridPoint[] = [];
  const at: number[] = [];
  for (let i = 0; i < track.points.length; i++) {
    if ((track.at[i] as number) >= turnAt - 1e-9) break;
    points.push(track.points[i] as GridPoint);
    at.push(track.at[i] as number);
  }
  let length = turnAt;
  points.push(middle);
  at.push(turnAt);
  const add = (p: GridPoint): void => {
    const last = points[points.length - 1] as GridPoint;
    length += Math.hypot(p.x - last.x, p.y - last.y);
    points.push(p);
    at.push(length);
  };
  const cx = middle.x + TURN_IN * n.x;
  const cy = middle.y + TURN_IN * n.y;
  for (let k = 1; k <= TURN_STEPS; k++) {
    const t = (k / TURN_STEPS) * (Math.PI / 2);
    add({
      x: cx - TURN_IN * n.x * Math.cos(t) + TURN_IN * h.x * Math.sin(t),
      y: cy - TURN_IN * n.y * Math.cos(t) + TURN_IN * h.y * Math.sin(t),
    });
  }
  const climbAt = length;
  const top = points[points.length - 1] as GridPoint;
  const stand = { x: top.x + n.x * deep, y: top.y + n.y * deep };
  if (deep > 1e-6) add(stand);
  const standAt = length;
  add({ x: stand.x + n.x * ROLL, y: stand.y + n.y * ROLL });
  return {
    points,
    at,
    kerbAt: track.kerbAt,
    stopAt: track.stopAt,
    doorAt: length,
    lap: 0,
    bends: [...track.bends.filter((b) => b.to <= turnAt + 1e-9), { from: turnAt, to: climbAt }],
    stall,
    turnAt,
    climbAt,
    standAt,
    middle,
    heading: h,
  };
}

const stallTracks = new WeakMap<TowerTrack, StallTrack[]>();

/** The track into a tower's stall number `index`, found once for each road. */
export function stallTrackFor(track: TowerTrack, index: number): StallTrack {
  let list = stallTracks.get(track);
  if (!list) {
    list = track.stalls.map((s) => stallTrack(track, s));
    stallTracks.set(track, list);
  }
  return list[index] as StallTrack;
}

/**
 * The stall a ride may take at its tower now, or null: the free one furthest along the way in, and
 * never one beyond a stall whose scooter is still on its way, so nobody passes anybody in the lane
 * to reach a stall. A stall is free once the scooter that had it has gone.
 */
export function reserveStall(rides: Map<string, Ride>, ride: Ride, track: TowerTrack): number | null {
  const others = new Map(rides);
  others.delete(ride.callId);
  return freeStall(stallUse(others).get(ride.towerId), track);
}

/** One tower's stalls with a scooter in them or on its way, and the furthest one still being ridden to. */
interface StallUse {
  taken: Set<number>;
  coming: number;
}

/** Every tower's stall use, read in one pass over the rides. */
function stallUse(rides: Map<string, Ride>): Map<string, StallUse> {
  const use = new Map<string, StallUse>();
  for (const ride of rides.values()) {
    if (ride.stall === null) continue;
    let tower = use.get(ride.towerId);
    if (!tower) {
      tower = { taken: new Set(), coming: -1 };
      use.set(ride.towerId, tower);
    }
    tower.taken.add(ride.stall);
    if (!ride.parked) tower.coming = Math.max(tower.coming, ride.stall);
  }
  return use;
}

function freeStall(use: StallUse | undefined, track: TowerTrack): number | null {
  for (let i = (use?.coming ?? -1) + 1; i < track.stalls.length; i++) if (!use?.taken.has(i)) return i;
  return null;
}

/**
 * How many scooters for calls already over may wait inside for a stall at one tower. Calls that
 * end faster than four stalls can take them (quick local calls, a practice round) would otherwise
 * line up without end, each delivered long after its call; the ones past this count at once. A
 * round's burst of a dozen still rides, every one of them.
 */
export const WAITING_DONE_MOST = 24;

/**
 * Bring the rides in line with the calls in flight: a new call adds a
 * scooter at the pizzeria, a started call lets it take a stall and join the
 * line, a call that has gone sends it to hand over.
 */
export function stepRides(
  rides: Map<string, Ride>,
  state: WorldState,
  trackFor: (towerId: string) => DeliveryTrack,
): void {
  let turn = 0;
  for (const ride of rides.values()) turn = Math.max(turn, ride.turn);
  const call = (ride: Ride): void => {
    if (ride.called) return;
    ride.called = true;
    turn += 1;
    ride.turn = turn;
  };
  const seen = new Set<string>();
  for (const d of deliveriesInFlight(state)) {
    seen.add(d.callId);
    let ride = rides.get(d.callId);
    if (!ride) {
      ride = {
        callId: d.callId,
        towerId: d.towerId,
        from: d.from,
        waiting: true,
        seenAt: null,
        track: null,
        called: false,
        turn: 0,
        joined: null,
        shown: false,
        s: 0,
        v: 0,
        goal: null,
        stall: null,
        parked: false,
        handFrom: null,
        arrivedAt: null,
        fadeFrom: null,
        pizzas: 0,
        side: 0,
        colour: d.from === "kitchen" ? d.colour : null,
        lost: false,
      };
      rides.set(d.callId, ride);
    }
    if (!d.queued) call(ride);
  }
  for (const [id, ride] of rides) {
    if (ride.goal !== null || seen.has(id)) continue;
    // The call is over. A scooter that never left still makes the trip: the pizza was eaten.
    call(ride);
    ride.goal = nextDoor(trackOfRide(ride, trackFor), ride.s);
    const done = state.recentCalls.findLast((c) => c.callId === id);
    ride.pizzas = done?.pizzas ?? 0;
    ride.lost = done === undefined;
  }
}

/** The track a ride follows: the one it set out on, or, while it waits, its tower's road now. */
export function trackOfRide<T extends DeliveryTrack>(
  ride: Ride,
  trackFor: (towerId: string) => T,
): DeliveryTrack {
  return ride.track ?? trackFor(ride.towerId);
}

/** How much of `x` towards `target` to move in `dt` seconds at rate `k`, the same at any frame rate. */
function ease(k: number, dt: number): number {
  return 1 - Math.exp(-k * dt);
}

/** As fast as it can go and still be down to `slow` after `gap` cells, braking as planned. */
function braked(slow: number, gap: number): number {
  return Math.sqrt(slow * slow + 2 * PLAN * BRAKING * Math.max(0, gap));
}

/**
 * The fastest it can go and still stop within `gap` cells, moving in steps of `dt`: the braking
 * curve in whole frames, so the last step lands on the mark instead of stopping it short at speed.
 */
function stopWithin(gap: number, dt: number): number {
  const a = PLAN * BRAKING;
  if (dt <= 0) return braked(0, gap);
  return a * dt * (Math.sqrt(0.25 + (2 * Math.max(0, gap)) / (a * dt * dt)) - 0.5);
}

/**
 * Speed `v` moved towards `want`: slowing by no more than the braking allows in `dt`, and picking
 * up at `PULL_AWAY`, which is gentler. A scooter that left a corner at its braking's rate gained
 * over a cell a second in one frame, and was seen to jerk (decision 446).
 */
function towards(v: number, want: number, dt: number): number {
  return want > v ? Math.min(want, v + PULL_AWAY * dt) : Math.max(want, v - BRAKING * dt);
}

/**
 * Whether a ride on the road is in its lane, as the ones behind it see it: always before its
 * turn-in, and through the turn while any of its box is within `LANE_CLEAR` of the road's middle.
 */
export function inLane(ride: Ride, track: DeliveryTrack, at: RidePlace): boolean {
  if (ride.waiting || ride.parked) return false;
  if (!isStallTrack(track) || ride.s <= track.turnAt) return true;
  const inward = { x: track.stall.dx, y: track.stall.dy };
  let least = Number.POSITIVE_INFINITY;
  for (const c of boxCorners(at, CLEARANCE / 2))
    least = Math.min(least, (c.x - track.middle.x) * inward.x + (c.y - track.middle.y) * inward.y);
  return least < LANE_CLEAR;
}

/**
 * Move every ride on by `dt` seconds. Returns the receipts of the boxes
 * that reached a door in this step and the towers whose doors they reached
 * (`contacts`, for the door's glow). `leftAt` is when a scooter last left
 * each place; pass the returned value back in next time.
 *
 * Speed never changes by more than `BRAKING * dt` in a step while a scooter
 * rides: every slow point (a bend, the turn in, the stall, the one in front,
 * the stop on the drive) is planned for with a braking curve, so nothing has
 * to stop it dead.
 */
export function advanceRides(
  rides: Map<string, Ride>,
  trackFor: (towerId: string) => TowerTrack,
  dt: number,
  now: number,
  leftAt: Dispatch,
  still = false,
): { receipts: Receipt[]; leftAt: Dispatch; contacts: string[] } {
  const receipts: Receipt[] = [];
  const contacts: string[] = [];
  let left = leftAt;
  /** The box is in: the plate counts it and the door glows, on this frame. */
  const contact = (ride: Ride): void => {
    ride.arrivedAt = now;
    contacts.push(ride.towerId);
    if (ride.pizzas > 0) receipts.push({ callId: ride.callId, towerId: ride.towerId, pizzas: ride.pizzas });
  };

  // Every scooter moving in a lane, where it was drawn last: each keeps its distance from the one in
  // front of it in its lane, whichever tower either is bound for (Treiber 2000's car following). One
  // turning in to its stall is still in its lane, where it left it, until it is clear of it.
  const moving: Mover[] = [];
  for (const ride of rides.values()) {
    if (ride.waiting || ride.parked || ride.from === "kitchen") continue;
    const track = trackOfRide(ride, trackFor);
    const at = ridePlace(ride, track, false);
    if (!at || !inLane(ride, track, at)) continue;
    if (isStallTrack(track) && ride.s > track.turnAt) {
      const h = track.heading;
      const lane = { x: track.middle.x + rightOf(h).x * LANE, y: track.middle.y + rightOf(h).y * LANE };
      const along = (at.x - lane.x) * h.x + (at.y - lane.y) * h.y;
      moving.push({
        id: ride.callId,
        x: lane.x + h.x * along,
        y: lane.y + h.y * along,
        dx: h.x,
        dy: h.y,
        v: 0,
      });
    } else moving.push({ id: ride.callId, x: at.x, y: at.y, dx: at.dx, dy: at.dy, v: ride.v });
  }

  // A ride whose call has started takes a stall, in the order the calls started, and joins the line.
  let joined = 0;
  for (const ride of rides.values()) joined = Math.max(joined, ride.joined ?? 0);
  const inside = [...rides.values()]
    .filter((r) => r.from !== "kitchen" && r.waiting && r.called && r.stall === null && r.fadeFrom === null)
    .sort((a, b) => a.turn - b.turn);
  // Stall use is read once a frame and kept up to date as stalls are given: asking every waiting
  // ride to look at every other one cost a frame 80 ms behind a line of thousands.
  const use = stallUse(rides);
  const waitingDone = new Map<string, number>();
  for (const ride of inside) {
    let tower = use.get(ride.towerId);
    const stall = freeStall(tower, trackFor(ride.towerId));
    if (stall === null) {
      // A failed call's scooter is taken away further on, and never counts as a delivery.
      if (ride.goal === null || ride.lost) continue;
      // Its call is over and there is no stall for it: past the few that wait, it counts now.
      const ahead = waitingDone.get(ride.towerId) ?? 0;
      if (ahead < WAITING_DONE_MOST) waitingDone.set(ride.towerId, ahead + 1);
      else if (!still) {
        contact(ride);
        rides.delete(ride.callId);
      }
      continue;
    }
    ride.stall = stall;
    if (!tower) {
      tower = { taken: new Set(), coming: -1 };
      use.set(ride.towerId, tower);
    }
    tower.taken.add(stall);
    tower.coming = Math.max(tower.coming, stall);
    joined += 1;
    ride.joined = joined;
  }

  /** In its stall: it stands; when its call is over it hands its box in, a moment after the last one at its tower. */
  const stand = (ride: Ride): void => {
    ride.v = 0;
    if (ride.goal === null || ride.lost) return;
    if (ride.handFrom === null) {
      let last = Number.NEGATIVE_INFINITY;
      for (const other of rides.values())
        if (other.towerId === ride.towerId && other.handFrom !== null) last = Math.max(last, other.handFrom);
      if (now - last < LAUNCH_GAP_MS) return;
      ride.handFrom = now;
    }
    if (ride.arrivedAt === null) {
      if (still || now - ride.handFrom >= HAND_MS) contact(ride);
      return;
    }
    if (now - ride.arrivedAt >= HOLD_MS) ride.fadeFrom = now;
  };

  const lines = new Map<string, Ride[]>();
  for (const ride of rides.values()) {
    // A tower that cooks its own carries nothing across town: its pizzas go up from its kitchen and
    // count on its plate when the call ends; its flue shows the cooking (the owner, 2026-12-16).
    if (ride.from === "kitchen") {
      if (ride.goal !== null) {
        ride.arrivedAt = now;
        if (ride.pizzas > 0)
          receipts.push({ callId: ride.callId, towerId: ride.towerId, pizzas: ride.pizzas });
        rides.delete(ride.callId);
      }
      continue;
    }
    const tower = trackFor(ride.towerId);
    // No road to it, or no stall: nothing is drawn, and the pizzas count when the call ends.
    if (ride.track === null && (tower.points.length === 0 || tower.stalls.length === 0)) {
      if (ride.goal !== null) {
        if (!ride.lost) contact(ride);
        rides.delete(ride.callId);
      }
      continue;
    }
    // A failed call has nothing to hand over: it dissolves where it is, or is never shown.
    if (ride.lost && ride.goal !== null && ride.fadeFrom === null) {
      if (ride.stall === null || (!still && ride.waiting && !ride.shown)) {
        rides.delete(ride.callId);
        continue;
      }
      ride.fadeFrom = now;
    }
    if (ride.fadeFrom !== null) {
      const t = (now - ride.fadeFrom) / FADE_MS;
      if (t >= 1) {
        // Gone, and its stall is free.
        rides.delete(ride.callId);
        continue;
      }
      if (ride.parked) {
        // It rolls on a little towards the door as it goes, slowing.
        const track = trackOfRide(ride, trackFor);
        if (!still && isStallTrack(track)) ride.s = track.standAt + ROLL * (1 - (1 - t) * (1 - t));
        continue;
      }
      // A failed one still on its way rides on as it fades.
    }
    if (still) {
      // With motion off nothing rides: a ride with a stall stands in it while its call runs, and a
      // call that ends with no stall free counts at once.
      if (ride.stall === null) {
        if (ride.goal !== null) {
          contact(ride);
          rides.delete(ride.callId);
        }
        continue;
      }
      if (!ride.parked) {
        const track = ride.track && isStallTrack(ride.track) ? ride.track : stallTrackFor(tower, ride.stall);
        ride.track = track;
        ride.waiting = false;
        ride.shown = false;
        ride.s = track.standAt;
        ride.side = LANE;
        ride.parked = true;
      }
      stand(ride);
      continue;
    }
    if (ride.parked) {
      stand(ride);
      continue;
    }
    if (ride.waiting) {
      if (ride.called && ride.stall !== null) {
        const origin = originOf(ride);
        const line = lines.get(origin);
        if (line) line.push(ride);
        else lines.set(origin, [ride]);
      }
      continue;
    }
    const track = trackOfRide(ride, trackFor);
    if (!isStallTrack(track)) continue;
    const stop = track.standAt;
    let want = SCOOTER_SPEED;
    // As fast as it can go and still be slow enough at every corner ahead, the turn in among them,
    // each taken slower on its inside, a frame ahead; down to a stop in its stall; and behind the
    // one in front while it is in its lane.
    for (const bend of bendsAhead(track, ride.s, (SCOOTER_SPEED * SCOOTER_SPEED) / (2 * PLAN * BRAKING)))
      want = Math.min(
        want,
        braked(BEND_SPEED * Math.min(1, 1 - ride.side * bend.curvature), bend.gap - ride.v * dt),
      );
    // Slow over a kerb's ramp, with the same braking planned ahead of it as for a corner.
    for (const gap of rampsAhead(track, ride.s)) want = Math.min(want, braked(RAMP_SPEED, gap - ride.v * dt));
    want = Math.min(want, stopWithin(stop - ride.s, dt));
    if (ride.s <= track.turnAt) {
      const me = ridePlace(ride, track, false);
      const front = me ? frontOf({ x: me.x, y: me.y, dx: me.dx, dy: me.dy }, moving, ride.callId) : null;
      if (front) want = Math.min(want, braked(front.v, front.gap - HEADWAY - ride.v * dt));
    }
    ride.v = towards(ride.v, want, dt);
    // The track is measured down the middle of the road and the scooter keeps to one side: on the
    // inside of a bend it covers less ground for the same distance along, on the outside more. Its
    // speed is the ground's.
    const lane = Math.max(0.3, 1 - ride.side * curvatureAt(track, ride.s));
    let s = ride.s + (ride.v * dt) / lane;
    if (s >= stop - 1e-6) {
      s = Math.max(ride.s, stop);
      ride.v = 0;
    }
    ride.s = s;
    // Over to its lane after the drive; in it exactly from the turn in, which is laid out for it.
    if (ride.s >= track.turnAt) ride.side = LANE;
    else ride.side += (LANE - ride.side) * ease(5, dt);
    if (ride.s >= stop - 1e-6) {
      // In its stall, nose to the door.
      ride.parked = true;
      if (ride.fadeFrom === null) stand(ride);
    }
  }

  // The line on each drive, in the order the rides got their stalls. Every track from one place
  // begins with the same drive, so a distance means the same place for all of them there.
  for (const [origin, line] of lines) {
    line.sort((a, b) => (a.joined ?? 0) - (b.joined ?? 0));
    let lead = Number.POSITIVE_INFINITY;
    line.forEach((ride, place) => {
      const track = trackFor(ride.towerId);
      const limit = place === 0 ? track.stopAt : lead - QUEUE_GAP;
      if (limit < 0) {
        // No room on the drive yet: it waits inside.
        ride.shown = false;
        lead = Number.NEGATIVE_INFINITY;
        return;
      }
      ride.shown = true;
      // It rolls up the line and comes to rest at its place, braking as it would on the road.
      ride.v = towards(ride.v, Math.min(QUEUE_SPEED, stopWithin(limit - ride.s, dt)), dt);
      const s = ride.s + ride.v * dt;
      if (s >= limit - 1e-9) {
        ride.s = Math.max(ride.s, limit);
        ride.v = 0;
      } else ride.s = s;
      lead = ride.s;
      const last = left[origin] ?? Number.NEGATIVE_INFINITY;
      if (place !== 0 || ride.fadeFrom !== null || ride.s < track.stopAt - 0.02 || now - last < DISPATCH_MS)
        return;
      // It pulls out only with room on the road ahead of it.
      const me = ridePlace(ride, track, false);
      const front = me ? frontOf({ x: me.x, y: me.y, dx: me.dx, dy: me.dy }, moving, ride.callId) : null;
      if (front && front.gap < HEADWAY * 1.5) return;
      ride.waiting = false;
      ride.track = stallTrackFor(track, ride.stall as number);
      left = { ...left, [origin]: now };
    });
  }

  // From the first frame it is drawn, it fades in.
  for (const ride of rides.values()) {
    if (ride.seenAt !== null) continue;
    const drawn = still ? ride.called && ride.stall !== null : !ride.waiting || ride.shown;
    if (drawn) ride.seenAt = now;
  }
  return { receipts, leftAt: left, contacts };
}

/** A scooter on the road as the others see it: where it is drawn, which way it faces, how fast it goes. */
export interface Mover {
  id: string;
  x: number;
  y: number;
  dx: number;
  dy: number;
  v: number;
}

/**
 * The scooter just ahead in the same lane, going the same way: within a quarter turn of the same
 * heading, in front, and less than a lane's width to either side. Its distance ahead, in cells, and
 * its speed; null when the lane ahead is clear. Scooters going the other way ride the other side
 * of the road and are never in front.
 */
export function frontOf(
  me: { x: number; y: number; dx: number; dy: number },
  others: readonly Mover[],
  myId: string,
): { gap: number; v: number } | null {
  let best: { gap: number; v: number } | null = null;
  for (const o of others) {
    if (o.id === myId) continue;
    if (o.dx * me.dx + o.dy * me.dy < 0.7) continue;
    const rx = o.x - me.x;
    const ry = o.y - me.y;
    const ahead = rx * me.dx + ry * me.dy;
    if (ahead <= 0) continue;
    if (Math.abs(rx * me.dy - ry * me.dx) > 0.2) continue;
    if (!best || ahead < best.gap) best = { gap: ahead, v: o.v };
  }
  return best;
}

export interface RidePlace {
  x: number;
  y: number;
  dx: number;
  dy: number;
  /** 1 on a forecourt (the pizzeria's, its drive, a tower's), which stands a kerb above the road; 0 on the road. */
  up: number;
  /**
   * How much higher its front wheel stands than its back one, in kerb heights: under 0 nose down a
   * ramp, over 0 nose up one, absent or 0 on the level.
   */
  nose?: number;
}

/**
 * How far up the kerb a wheel stands at a distance along a track: 1 on the place's forecourt and
 * its drive, down the drive's ramp to 0 on the road, and up the ramp onto the tower's forecourt.
 */
export function wheelUp(track: DeliveryTrack, s: number): number {
  const clamp = (v: number): number => Math.min(1, Math.max(0, v));
  let up = track.kerbAt > 0 ? clamp((track.kerbAt + RAMP - s) / RAMP) : 0;
  // The tower's ramp lies outside its kerb, as it is drawn: it ends where the forecourt begins.
  if (isStallTrack(track)) up = Math.max(up, clamp((s - (track.climbAt - RAMP)) / RAMP));
  return up;
}

/**
 * The ramps a ride has not yet cleared, as the distance to where each begins for it (0 while any
 * of it is on one): from its front wheel reaching the ramp to its back wheel leaving it.
 */
export function rampsAhead(track: DeliveryTrack, s: number): number[] {
  const half = WHEELBASE / 2;
  const spans: Array<[number, number]> = [];
  if (track.kerbAt > 0) spans.push([track.kerbAt - half, track.kerbAt + RAMP + half]);
  if (isStallTrack(track)) spans.push([track.climbAt - RAMP - half, track.climbAt + half]);
  return spans.filter(([, to]) => s < to).map(([from]) => Math.max(0, from - s));
}

/** How high a scooter stands, in world units, for how far up on a forecourt it is (`RidePlace.up`). */
export function rideHeight(up: number): number {
  return 0.02 + up * (KERB + 0.034);
}

/** The top of a forecourt's paving and a lobby's floor: where a box goes in at a door, in world units. */
export const FORECOURT_Y = KERB + 0.03;

/** Where a ride is drawn, in grid cells, and which way it faces. Null while it waits inside. */
export function ridePlace(ride: Ride, track: DeliveryTrack, still: boolean): RidePlace | null {
  if (track.points.length === 0 || ride.from === "kitchen") return null;
  if (still) {
    // With motion off a scooter simply stands in its stall while its call runs.
    if (!ride.called || ride.stall === null || !isStallTrack(track)) return null;
  } else if (ride.waiting && !ride.shown) return null;
  const p = pointOnTrack(track, ride.s);
  // Each wheel stands where the ground is under it: on a ramp the scooter tips, and its middle
  // goes down or up over the ramp's length and its own, not in one step.
  const front = wheelUp(track, ride.s + WHEELBASE / 2);
  const back = wheelUp(track, ride.s - WHEELBASE / 2);
  return {
    x: p.x - p.dy * ride.side,
    y: p.y + p.dx * ride.side,
    dx: p.dx,
    dy: p.dy,
    up: (front + back) / 2,
    nose: front - back,
  };
}

/** 0 to 1 with no jolt at either end. */
function smooth(t: number): number {
  const x = Math.min(1, Math.max(0, t));
  return x * x * (3 - 2 * x);
}

/**
 * How solid a ride is drawn, 0 to 1: it fades in over `ENTER_MS` from when it is first drawn and
 * out over `FADE_MS` once it has handed over, faster at the end (an exit accelerates away), so it
 * is gone at the frame it is deleted. It never shrinks: an object that implodes is the hardest
 * exit to follow (Scholl & Pylyshyn 1999). Dissolves are kept under reduced motion (Apple).
 */
export function rideAlpha(ride: Ride, now: number): number {
  const shown = ride.seenAt === null ? 0 : smooth((now - ride.seenAt) / ENTER_MS);
  if (ride.fadeFrom === null) return shown;
  const t = Math.min(1, Math.max(0, (now - ride.fadeFrom) / FADE_MS));
  return Math.min(shown, 1 - t * t);
}

/** A ride's box as it is drawn: where its bottom's middle is (grid cells, and world units up), which way it faces, how far into the door. */
export interface BoxPlace {
  x: number;
  y: number;
  h: number;
  dx: number;
  dy: number;
  /** 0 on the rack, rising to 1 at the door. */
  progress: number;
  /** On the rack, the slope it tips to with the scooter: its rise over its run, 0 on the level. */
  tip: number;
}

/** A scooter's slope on a ramp, as rise over run in world units: over 0 nose up. */
export function rideTip(at: RidePlace): number {
  return ((at.nose ?? 0) * (rideHeight(1) - rideHeight(0))) / WHEELBASE;
}

/**
 * Where a ride's box is: on the rack at its back, or on its way into the door. When the call is
 * over it lifts `BOX_LIFT` over `LIFT_MS`, then arcs over `ARC_MS` (eased, peaking `BOX_PEAK`
 * above the straight line) to the middle of the door, and is gone from the frame it gets there:
 * that frame the door glows and the plate counts it. With motion off it goes in at once, no arc.
 * Null once it is in. `at` is where the scooter is drawn.
 */
export function boxPlace(
  ride: Ride,
  at: RidePlace,
  track: DeliveryTrack,
  now: number,
  still: boolean,
): BoxPlace | null {
  if (ride.arrivedAt !== null || (ride.fadeFrom !== null && !ride.lost)) return null;
  const base = rideHeight(at.up) + BOX_UP;
  // The rack is behind the scooter's middle: on a ramp it is lower than the middle nose up, higher nose down.
  const tip = rideTip(at);
  const rack = {
    x: at.x - at.dx * BOX_BACK,
    y: at.y - at.dy * BOX_BACK,
    h: base - tip * BOX_BACK,
    dx: at.dx,
    dy: at.dy,
    progress: 0,
    tip,
  };
  if (ride.handFrom === null || still || !isStallTrack(track)) return rack;
  const t = now - ride.handFrom;
  if (t <= LIFT_MS) return { ...rack, h: rack.h + BOX_LIFT * smooth(t / LIFT_MS) };
  const u = smooth((t - LIFT_MS) / ARC_MS);
  const door = track.stall.door;
  const from = base + BOX_LIFT;
  return {
    x: rack.x + (door.x - rack.x) * u,
    y: rack.y + (door.y - rack.y) * u,
    h: from + (FORECOURT_Y - from) * u + 4 * BOX_PEAK * u * (1 - u),
    dx: at.dx,
    dy: at.dy,
    progress: u,
    tip: 0,
  };
}

/**
 * Where the scooters parked beside a drive stand: the place's own, always there and never moving.
 * Deliveries never use them; they set out from the start of the drive.
 */
export function parkedPlaces(drive: Drive, bays: Bays): RidePlace[] {
  return Array.from({ length: bays.count }, (_, i) => bayPlace(drive, i, bays));
}

/** A scooter as it is drawn: where, how solid, and whether it is out riding (for whoever rides behind one). */
export interface DrawnRide {
  place: RidePlace;
  /** How solid it is drawn, 0 to 1 (`rideAlpha`). */
  alpha: number;
  riding: boolean;
}

/** Where a ride is drawn this frame and how solid, or null when it is not drawn (it waits inside). */
export function drawnRide(ride: Ride, track: DeliveryTrack, now: number, still: boolean): DrawnRide | null {
  const on = ridePlace(ride, track, still);
  if (!on) return null;
  const riding = !ride.waiting && !ride.parked && ride.fadeFrom === null;
  return { place: on, alpha: still && ride.fadeFrom === null ? 1 : rideAlpha(ride, now), riding };
}

/** A rectangle of ground, in grid cells: whole numbers are the middles of cells. */
export interface CellBounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

/**
 * The ground a delivery has still to cover, for a view that holds all of it and so never has to
 * move: the block it laps, with its door, and the way there from where the scooter is now (`at`,
 * in cells). With no `at` (the scooter is not drawn yet) it is its whole road, from where it
 * sets out. Null when it has no road.
 */
export function roadAhead(track: DeliveryTrack, at: GridPoint | null): CellBounds | null {
  const { points } = track;
  if (points.length === 0) return null;
  const door = Math.max(
    0,
    track.at.findIndex((s) => s >= track.doorAt - 1e-9),
  );
  let from = 0;
  if (at) {
    // The nearest point of its track is about where it is; the way on from there is what is left.
    let nearest = Number.POSITIVE_INFINITY;
    for (let i = 0; i < points.length; i++) {
      const p = points[i] as GridPoint;
      const d = Math.hypot(p.x - at.x, p.y - at.y);
      if (d < nearest) {
        nearest = d;
        from = i;
      }
    }
    // Once it is lapping, the whole ring is still ahead of it.
    from = Math.min(from, door);
  }
  const first = at ?? (points[from] as GridPoint);
  const b: CellBounds = { minX: first.x, maxX: first.x, minY: first.y, maxY: first.y };
  for (let i = from; i < points.length; i++) {
    const p = points[i] as GridPoint;
    b.minX = Math.min(b.minX, p.x);
    b.maxX = Math.max(b.maxX, p.x);
    b.minY = Math.min(b.minY, p.y);
    b.maxY = Math.max(b.maxY, p.y);
  }
  return b;
}

/** Where the bay number `index` beside a drive is, in grid cells, facing the road. */
export function bayPlace(drive: Drive, index: number, bays: Bays = PIZZERIA_BAYS): RidePlace {
  const edge = { x: drive.start.x + drive.dx * drive.depth, y: drive.start.y + drive.dy * drive.depth };
  const across = bays.first + bays.gap * index;
  return {
    x: edge.x - drive.dx * BAY_IN + drive.inward.x * across,
    y: edge.y - drive.dy * BAY_IN + drive.inward.y * across,
    dx: drive.dx,
    dy: drive.dy,
    up: 1,
  };
}

/** A view of some ground: its middle, its size, and what a camera needs to hold all of it. */
export interface GroundView extends GroundRect {
  radius: number;
  height: number;
}

/**
 * The view of the road a delivery has still to ride (`roadAhead`), in the world: the whole cells
 * it covers. `spot` is where its scooter is drawn now, or null when it is not. Null when it has
 * no road. A camera sent here holds the scooter until it is handed over, and so never has to follow.
 */
export function roadView(size: number, track: DeliveryTrack, spot: Ground | null): GroundView | null {
  // A cell's index is its north-west corner's; a track's points are cells.
  const cell = spot ? worldToGrid(size, spot.x, spot.z) : null;
  const road = roadAhead(track, cell ? { x: cell.x - 0.5, y: cell.y - 0.5 } : null);
  if (!road) return null;
  const mid = gridToWorld(size, (road.minX + road.maxX) / 2 + 0.5, (road.minY + road.maxY) / 2 + 0.5);
  const w = (road.maxX - road.minX + 1) * CELL;
  const d = (road.maxY - road.minY + 1) * CELL;
  return { x: mid.x, z: mid.z, w, d, radius: Math.max(w, d) / 2, height: 0.3 };
}
