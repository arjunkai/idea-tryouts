import {
  type AppEvent,
  ARRIVE_DETOUR,
  approachHeading,
  bendsAhead,
  cooksItsOwn,
  curvatureAt,
  DELIVERY_PREFIX,
  type DeliveryTrack,
  DOOR_DEPTH,
  type Drive,
  deliveriesInFlight,
  deliveryFacts,
  deliveryRoute,
  deliveryRoutesKey,
  deliveryTrack,
  distanceToBend,
  doorSpot,
  type FinishedCall,
  findRoadPath,
  findTownThing,
  fromTowerFrame,
  frontDoorCell,
  type GridPoint,
  isRoadCell,
  KITCHEN_DEPTH,
  kitchenDrive,
  kitchenDriveFor,
  kitchenOrders,
  kitchenSide,
  type LiveCall,
  nextDoor,
  type PizzeriaDrive,
  type Plot,
  pizzeriaDrive,
  pizzeriaDriveFor,
  pizzeriaOrders,
  plotFront,
  pointOnTrack,
  positionOnRoute,
  reduceEvents,
  stallSpots,
  type TowerSpec,
  type TowerState,
  type TownLayout,
  towerFrame,
  townScene,
  townThings,
  type WorldState,
} from "@agent-city/shared";
import { describe, expect, it } from "vitest";
import cloudTowers from "../../../fixtures/events/cloud-towers.jsonl?raw";
import firstRound from "../../../fixtures/events/first-round.jsonl?raw";
import seasonOne from "../../../fixtures/events/season-one.jsonl?raw";
import { type Box, districtNames, mapNameSize } from "../components/labels";
import { FLAT_FADE_CELLS, flatRidePlace } from "../components/mapview";
import { SURVEY_RINGS, surveyBlocks } from "./build-ground";
import {
  besideDoor,
  coreFor,
  drawTower,
  KITCHEN,
  kitchenBox,
  kitchenSpot,
  LOBBY_INSET,
  placeTower,
  platesFor,
  roofY,
} from "./build-towers";
import towersSource from "./build-towers.ts?raw";
import {
  type Bounds,
  blockIsOpen,
  cellCentre,
  gridToWorld,
  openBounds,
  rectToWorld,
  townEdge,
  worldToGrid,
} from "./grid";
import { FINE, keepOnly, type Layers, layers, place } from "./kit";
import { hourFor, lampsLit, skyAt } from "./look";
import {
  buildGroundModel,
  buildThingsModel,
  districtSpots,
  districtsKey,
  facing,
  groundKey,
  layoutOf,
  PERSON,
  personAt,
  seatProxies,
  seatsModel,
  thingsKey,
  turn,
} from "./model";
import {
  boxProxy,
  drawnSize,
  MIN_TARGET_PX,
  MOVING_HALF,
  type MovingTarget,
  pick,
  pickMoving,
  rayBox,
  rayBoxSpan,
  TAIL_MOST,
  TAIL_SECONDS,
} from "./pick";
import { boxesMeet, JOLT_CLIMB, type ProbeFrame, type ProbeRide, readProbe } from "./probe";
import { PICTURES, pictureFor, QUALITIES, tooSlowFor3d } from "./quality";
import {
  advanceRides,
  BEND_SPEED,
  BRAKING,
  bayPlace,
  boxPlace,
  type CellBounds,
  DISPATCH_MS,
  type Dispatch,
  doorPulse,
  drawnRide,
  ENTER_MS,
  FADE_MS,
  frontOf,
  HAND_MS,
  HEADWAY,
  HOLD_MS,
  inLane,
  isStallTrack,
  LANE,
  LAUNCH_GAP_MS,
  originOf,
  PIZZERIA_BAYS,
  PULL_AWAY,
  type Pulses,
  parkedPlaces,
  QUEUE_GAP,
  RAMP,
  RAMP_SPEED,
  type Ride,
  type RidePlace,
  ROLL,
  rampsAhead,
  reserveStall,
  rideAlpha,
  ridePlace,
  roadAhead,
  roadView,
  SCOOTER_SPEED,
  type StallTrack,
  stallsFor,
  stallTrackFor,
  stepRides,
  type TowerTrack,
  towerTrack,
  trackOfRide,
  WAITING_DONE_MOST,
  WHEELBASE,
} from "./rides";
import {
  aroundPoint,
  boxPoints,
  cameraPosition,
  clampRig,
  EL_HIGHEST,
  EL_LOWEST,
  elevationAt,
  elevationOf,
  fitDistance,
  flightMs,
  flyRig,
  flyRound,
  focusRig,
  HOME_AZ,
  homeRig,
  LEAST_ROAM,
  MARGIN,
  MIN_DIST,
  outlinePoints,
  pointsOnScreen,
  projectPoint,
  type Rig,
  TURN,
  turnBetween,
  turnMs,
  turnsAbout,
  viewAfterClose,
  wholeRig,
  zoomAt,
  zoomEnd,
} from "./rig";

const FIXTURES: Record<string, string> = {
  "first-round": firstRound,
  "season-one": seasonOne,
  "cloud-towers": cloudTowers,
};

/** Each tower's road and stalls, found once, as the scooters find them. */
function tracksOf(layout: TownLayout, state: WorldState): (towerId: string) => TowerTrack {
  const tracks = new Map<string, TowerTrack>();
  return (towerId) => {
    let track = tracks.get(towerId);
    if (!track) {
      track = towerTrack(layout, state, towerId);
      tracks.set(towerId, track);
    }
    return track;
  };
}

function fixture(name: string, upTo = Number.POSITIVE_INFINITY): WorldState {
  const events = (FIXTURES[name] ?? "")
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line) as AppEvent)
    .filter((e) => e.seq <= upTo);
  return reduceEvents(events);
}

describe("grid to world", () => {
  it("puts the middle of the town at the origin, x east and z south", () => {
    expect(gridToWorld(50, 25, 25)).toEqual({ x: 0, z: 0 });
    expect(gridToWorld(50, 26, 25).x).toBeGreaterThan(0);
    expect(gridToWorld(50, 25, 26).z).toBeGreaterThan(0);
    expect(cellCentre(50, 0, 0)).toEqual({ x: -24.5, z: -24.5 });
  });

  it("round-trips a point and centres a rectangle", () => {
    const at = gridToWorld(50, 12.5, 30.25);
    expect(worldToGrid(50, at.x, at.z)).toEqual({ x: 12.5, y: 30.25 });
    expect(rectToWorld(50, { x: 10, y: 20, w: 4, h: 2 })).toEqual({ x: -13, z: -4, w: 4, d: 2 });
  });

  it("opens the same blocks the flat map does, and half a block of border round them", () => {
    expect(blockIsOpen(7, [0], 3, 3)).toBe(true);
    // The first ring's reach is the centre block and the blocks round it, as on the flat map.
    expect(blockIsOpen(7, [0], 2, 3)).toBe(true);
    expect(blockIsOpen(7, [0], 1, 3)).toBe(false);
    expect(blockIsOpen(7, [0, 1], 1, 1)).toBe(true);
    expect(blockIsOpen(7, [0, 1], 0, 3)).toBe(false);
    expect(blockIsOpen(7, [0, 1, 2], 0, 0)).toBe(true);
    const one = openBounds(7, [0]);
    const two = openBounds(7, [0, 1]);
    expect(two.maxX - two.minX).toBeGreaterThan(one.maxX - one.minX);
    expect(one.minX).toBeCloseTo(-one.maxX + (one.minX + one.maxX), 6);
  });
});

describe("the paper past the town's edge", () => {
  it("is pegged out two blocks deep on every side, and never on one of the town's own blocks", () => {
    for (const blocks of [3, 5, 7]) {
      const beyond = surveyBlocks(blocks, SURVEY_RINGS);
      const all = (blocks + SURVEY_RINGS * 2) ** 2;
      expect(beyond).toHaveLength(all - blocks ** 2);
      for (const [bx, by] of beyond) {
        expect(bx >= 0 && by >= 0 && bx < blocks && by < blocks).toBe(false);
        expect(bx).toBeGreaterThanOrEqual(-SURVEY_RINGS);
        expect(by).toBeLessThan(blocks + SURVEY_RINGS);
      }
      expect(new Set(beyond.map(([bx, by]) => `${bx},${by}`)).size).toBe(beyond.length);
    }
    // A town that has opened every ring keeps its grid: there is always land drawn beyond it.
    expect(surveyBlocks(7, SURVEY_RINGS).length).toBeGreaterThan(0);
  });
});

describe("the camera rig", () => {
  const bounds = { minX: -20, maxX: 20, minZ: -20, maxZ: 20 };
  const max = fitDistance(bounds, 1.6);

  it("comes down as it comes closer", () => {
    expect(elevationAt(MIN_DIST, max)).toBeLessThan(elevationAt(max, max));
    expect(cameraPosition({ tx: 0, tz: 0, dist: max, az: 0 }, max).y).toBeGreaterThan(0);
  });

  it("lets a drag move the widest view a little, and keeps it inside the borders up close", () => {
    // Decision 200: a drag always moves the town, at the widest view by LEAST_ROAM of the half-width.
    const far = clampRig({ tx: 30, tz: -30, dist: max * 2, az: HOME_AZ }, bounds, max);
    const back = clampRig({ tx: -30, tz: 30, dist: max * 2, az: HOME_AZ }, bounds, max);
    expect(far.dist).toBe(max);
    expect(far.tx - back.tx).toBeCloseTo(2 * 20 * LEAST_ROAM, 6);
    expect(back.tz - far.tz).toBeCloseTo(2 * 20 * LEAST_ROAM, 6);
    expect(homeRig(bounds, 1.6).tilt).toBeUndefined();
    const near = clampRig({ tx: 99, tz: -99, dist: 1, az: HOME_AZ }, bounds, max);
    expect(near.dist).toBe(MIN_DIST);
    expect(near.tx).toBe(20);
    expect(near.tz).toBe(-20);
  });

  it("tilts inside a band at every distance, and never shows the sky", () => {
    for (const dist of [MIN_DIST, (MIN_DIST + max) / 2, max]) {
      for (const tilt of [-3, -0.2, 0.3, 3]) {
        const rig = clampRig({ tx: 0, tz: 0, dist, az: HOME_AZ, tilt }, bounds, max);
        const el = elevationOf(rig, max);
        expect(el).toBeGreaterThanOrEqual(EL_LOWEST - 1e-9);
        expect(el).toBeLessThanOrEqual(EL_HIGHEST + 1e-9);
      }
      // At the lowest angle a point on the ground far ahead, near the horizon, is above the window's top.
      const low = clampRig({ tx: 0, tz: 0, dist, az: 0, tilt: -3 }, bounds, max);
      const far = projectPoint({ x: 0, y: 0, z: -1e5 }, low, max, 1280 / 480);
      expect(far === null || far.y > 1).toBe(true);
    }
    // A tilt of nought is no tilt.
    expect(clampRig({ tx: 0, tz: 0, dist: max, az: 0, tilt: 0 }, bounds, max).tilt).toBeUndefined();
  });

  it("keeps a tilt through a zoom, a pick and a flight, and a flight eases it", () => {
    const tilted: Rig = { tx: 0, tz: 0, dist: 20, az: HOME_AZ, tilt: -0.1 };
    expect(zoomAt(tilted, 15, { x: 0, z: 0 }, bounds, max).tilt).toBeCloseTo(-0.1, 6);
    const picked = focusRig({ x: 5, z: 5 }, 1, 3, tilted, bounds, max, 1.6);
    expect(picked.tilt).toBeCloseTo(-0.1, 6);
    const seen = pointsOnScreen(boxPoints({ x: 5, z: 5, w: 2, d: 2, height: 3 }), picked, max, 1.6);
    expect(Math.abs(seen?.x ?? 9)).toBeLessThan(0.01);
    expect(Math.abs(seen?.y ?? 9)).toBeLessThan(0.01);
    const home: Rig = { tx: 0, tz: 0, dist: 20, az: HOME_AZ };
    expect(flyRig(tilted, home, 0.5).tilt).toBeCloseTo(-0.05, 6);
    expect(flyRig(tilted, home, 1).tilt).toBeCloseTo(0, 6);
  });

  /** How far the town's edge stays from the window's, in shares of it, as the camera draws it. */
  const airRound = (of: Bounds, rig: Rig, aspect: number) => {
    const e = townEdge(of);
    const at = [e.minX, e.maxX].flatMap((x) =>
      [e.minZ, e.maxZ].map((z) => projectPoint({ x, y: 0, z }, rig, rig.dist, aspect)),
    );
    const xs = at.map((p) => p?.x ?? Number.NaN);
    const ys = at.map((p) => p?.y ?? Number.NaN);
    return {
      left: (Math.min(...xs) + 1) / 2,
      right: (1 - Math.max(...xs)) / 2,
      top: (1 - Math.max(...ys)) / 2,
      bottom: (Math.min(...ys) + 1) / 2,
    };
  };
  const windows = [1192 / 760, 1160 / 700, 1700 / 900, 1072 / 480, 820 / 700, 492 / 900];

  it("starts with the whole town in view and the same air round it at every size (609)", () => {
    for (const aspect of windows) {
      const airs = [[0], [0, 1], [0, 1, 2], [0, 1, 2, 3]].map((rings) => {
        const town = openBounds(7, rings);
        return airRound(town, homeRig(town, aspect), aspect);
      });
      for (const air of airs) {
        expect(air.left).toBeCloseTo(air.right, 3);
        expect(air.top - air.bottom).toBeCloseTo(MARGIN.top - MARGIN.bottom, 3);
        // One way the town fills the window but for its margin; the other way it has more air, never less.
        expect(Math.min(air.left - MARGIN.side, air.top - MARGIN.top)).toBeCloseTo(0, 3);
        for (const side of ["left", "right", "top", "bottom"] as const)
          expect(air[side]).toBeCloseTo(airs[0]?.[side] ?? Number.NaN, 2);
      }
    }
  });

  it("goes no further out than the whole town, and leaves the start view where it is", () => {
    for (const aspect of windows) {
      for (const rings of [[0], [0, 1], [0, 1, 2]]) {
        const town = openBounds(7, rings);
        const home = homeRig(town, aspect);
        const most = fitDistance(town, aspect);
        expect(home.dist).toBe(most);
        const held = clampRig(home, town, most);
        expect(held.tx).toBeCloseTo(home.tx, 6);
        expect(held.tz).toBeCloseTo(home.tz, 6);
        // A drag has about as much room one way as the other.
        const half = (town.maxX - town.minX) / 2;
        const out = clampRig({ ...home, tx: 99, tz: 99 }, town, most);
        const back = clampRig({ ...home, tx: -99, tz: -99 }, town, most);
        expect(Math.abs((out.tx + back.tx) / 2 - home.tx)).toBeLessThan(half * 0.05);
        expect(Math.abs((out.tz + back.tz) / 2 - home.tz)).toBeLessThan(half * 0.05);
        expect(zoomEnd(home.dist, most)).toBe("far");
        expect(zoomEnd(home.dist * 0.9, most)).toBeNull();
        expect(zoomEnd(MIN_DIST, most)).toBe("near");
      }
    }
  });

  it("turns by a quarter round the town's own middle: the same air at the end, and nothing cut on the way (609)", () => {
    for (const aspect of windows) {
      const town = openBounds(7, [0, 1]);
      const home = homeRig(town, aspect);
      const start = airRound(town, home, aspect);
      const about = turnsAbout(home, town, fitDistance(town, aspect));
      expect(about).toEqual({ x: (town.minX + town.maxX) / 2, z: (town.minZ + town.maxZ) / 2 });
      const next = wholeRig(town, aspect, HOME_AZ + TURN);
      const end = airRound(town, next, aspect);
      for (const side of ["left", "right", "top", "bottom"] as const) {
        expect(end[side]).toBeCloseTo(start[side], 6);
        for (let k = 0; k <= 20; k++)
          expect(airRound(town, flyRound(home, next, about, TURN, k / 20), aspect)[side]).toBeGreaterThan(
            0.02,
          );
      }
      // It goes round in one piece: as far off all the way, and there at the end.
      const half = flyRound(home, next, about, TURN, 0.5);
      expect(half.dist).toBeCloseTo(home.dist, 6);
      expect(half.az).toBeCloseTo(HOME_AZ + TURN / 2, 6);
      const there = flyRound(home, next, about, TURN, 1);
      expect(there.tx).toBeCloseTo(next.tx, 6);
      expect(there.tz).toBeCloseTo(next.tz, 6);
    }
  });

  it("closer in, turns round what the middle of the window shows, and ends where it was sent from any view", () => {
    const from: Rig = { tx: 7, tz: -5, dist: 20, az: 1 };
    const about = turnsAbout(from, bounds, max);
    expect(about.x).toBeCloseTo(7, 6);
    expect(about.z).toBeCloseTo(-5, 6);
    const turned = aroundPoint(from, about, TURN);
    expect(turned.tx).toBeCloseTo(7, 6);
    expect(turned.tz).toBeCloseTo(-5, 6);
    expect(turned.az).toBeCloseTo(1 + TURN, 6);
    // A press while another flight is under way: from wherever that one is, to the place it was sent.
    const to: Rig = { tx: 1, tz: 2, dist: 40, az: 1 + TURN };
    const end = flyRound(from, to, about, TURN, 1, true);
    expect(end.tx).toBeCloseTo(1, 6);
    expect(end.tz).toBeCloseTo(2, 6);
    expect(end.dist).toBeCloseTo(40, 6);
    expect(flyRound(from, to, about, TURN, 0, true).tx).toBeCloseTo(7, 6);
    expect(turnMs(TURN)).toBeLessThan(1000);
    expect(turnMs(Math.PI)).toBeGreaterThan(turnMs(TURN));
    expect(turnBetween(HOME_AZ + 4 * TURN, HOME_AZ)).toBeCloseTo(0, 6);
  });

  it("zooms towards the point under the cursor", () => {
    const from: Rig = { tx: 0, tz: 0, dist: 30, az: 0 };
    const anchor = { x: 6, z: 4 };
    const to = zoomAt(from, 15, anchor, bounds, max);
    expect(to.dist).toBe(15);
    // The anchor keeps its place on screen: the target moves half-way towards it at half the distance.
    expect(to.tx).toBeCloseTo(3, 6);
    expect(to.tz).toBeCloseTo(2, 6);
    expect(zoomAt(from, 0.1, anchor, bounds, max).dist).toBe(MIN_DIST);
  });

  it("flies from one view to the other, and takes longer for a longer trip", () => {
    const a: Rig = { tx: 0, tz: 0, dist: 40, az: 0.2 };
    const b: Rig = { tx: 10, tz: -4, dist: 12, az: 0.2 + Math.PI * 2 };
    expect(flyRig(a, b, 0)).toEqual(a);
    const end = flyRig(a, b, 1);
    expect(end.tx).toBeCloseTo(10, 6);
    expect(end.dist).toBeCloseTo(12, 6);
    // A full turn is no turn.
    expect(end.az).toBeCloseTo(0.2, 6);
    expect(flightMs(a, b)).toBeGreaterThan(flightMs(a, { ...a, tx: 0.5 }));
    expect(flightMs(a, a)).toBeGreaterThanOrEqual(380);
    expect(flightMs(a, { tx: 900, tz: 900, dist: 9, az: 3 })).toBeLessThanOrEqual(1100);
  });

  it("puts a selected thing in the part of the window a sheet leaves clear", () => {
    const from: Rig = { tx: 0, tz: 0, dist: 30, az: 0 };
    const plain = focusRig({ x: 0, z: 0 }, 2, 2, from, bounds, max, 1.6, 0);
    const beside = focusRig({ x: 0, z: 0 }, 2, 2, from, bounds, max, 1.6, 0.3);
    // The target moves right, so the thing sits left of the middle.
    expect(beside.tx).toBeGreaterThan(plain.tx);
    expect(plain.dist).toBeGreaterThanOrEqual(MIN_DIST);
  });

  it("puts a tall thing, as drawn, at the middle of the clear part of the window", () => {
    const wide = { minX: -200, maxX: 200, minZ: -200, maxZ: 200 };
    const far = 400;
    for (const az of [0, HOME_AZ, 2.4]) {
      for (const [right, top] of [
        [0, 0],
        [0.29, 0.15],
        [0.4, 0.3],
      ]) {
        const from: Rig = { tx: 0, tz: 0, dist: 60, az };
        const box = { x: 7, z: -3, w: 3, d: 3, height: 6 };
        // A tower with a tank in the middle of its roof: the frame is round what is drawn.
        const outline = outlinePoints([
          ...boxPoints({ ...box, height: 4.5 }),
          ...boxPoints({ x: 7, z: -3, y: 4.5, w: 1, d: 1, height: 1.5 }),
        ]);
        const rig = focusRig(box, 1.5, 6, from, wide, far, 1.6, right, top, outline);
        const seen = pointsOnScreen(outline, rig, far, 1.6);
        // Within a pixel of an 800 px window either way.
        expect(Math.abs((seen?.x ?? 9) + right)).toBeLessThan(0.0025);
        expect(Math.abs((seen?.y ?? 9) + top)).toBeLessThan(0.0025);
      }
    }
  });

  it("looks at a desk on an upper floor where it is, not at the ground under it", () => {
    const from: Rig = { tx: 0, tz: 0, dist: 30, az: 0 };
    const ground = focusRig({ x: 0, z: 0 }, 0.3, 0.36, from, bounds, max, 1.6);
    const upstairs = focusRig({ x: 0, z: 0, y: 2 }, 0.3, 0.36, from, bounds, max, 1.6);
    // From az 0 the camera stands at +z: the target moves away from it, to -z, by the desk's height.
    expect(upstairs.tz).toBeLessThan(ground.tz);
    expect(upstairs.tx).toBeCloseTo(ground.tx, 6);
    // And from nearer: a thing with a plot of its own keeps its surroundings in the picture, somebody at a desk doesn't.
    expect(upstairs.dist).toBeLessThan(ground.dist);
  });
});

describe("picking", () => {
  it("finds where a ray enters a box, or that it misses", () => {
    const min = { x: -1, y: 0, z: -1 };
    const max = { x: 1, y: 2, z: 1 };
    expect(rayBox({ x: 0, y: 10, z: 0 }, { x: 0, y: -1, z: 0 }, min, max)).toBeCloseTo(8, 6);
    expect(rayBox({ x: 5, y: 10, z: 0 }, { x: 0, y: -1, z: 0 }, min, max)).toBeNull();
    expect(rayBox({ x: 0, y: 10, z: 0 }, { x: 0, y: 1, z: 0 }, min, max)).toBeNull();
  });

  it("takes the nearest box, and a small thing ahead of the big thing it stands in", () => {
    const tower = boxProxy("tower", 0, 0, 4, 4, 3);
    const behind = boxProxy("behind", 0, -6, 4, 4, 3);
    const agent = boxProxy("agent", 0, 0, 0.5, 0.5, 0.4, 2, 1);
    const origin = { x: 0, y: 1.2, z: 20 };
    const dir = { x: 0, y: 0, z: -1 };
    expect(pick(origin, dir, [behind, tower])?.id).toBe("tower");
    expect(pick(origin, dir, [behind, tower, agent])?.id).toBe("agent");
    expect(pick({ x: 30, y: 1, z: 20 }, dir, [behind, tower, agent])).toBeNull();
  });
});

describe("the light", () => {
  it("has no jump anywhere in the day, midnight included", () => {
    for (let h = 0; h < 24; h += 0.25) {
      const a = skyAt(h);
      const b = skyAt(h + 0.25);
      expect(Math.abs(a.glow - b.glow)).toBeLessThan(0.35);
      expect(Math.abs(a.sunPower - b.sunPower)).toBeLessThan(0.9);
      expect(Math.hypot(...a.sun)).toBeCloseTo(1, 4);
      // The light always comes from above.
      expect(a.sun[1]).toBeGreaterThan(0.05);
    }
    expect(skyAt(24).glow).toBeCloseTo(skyAt(0).glow, 6);
  });

  it("is dark with lamps at night and bright without them at noon", () => {
    expect(skyAt(13).glow).toBe(0);
    expect(skyAt(1).glow).toBe(1);
    // One picked in View holds at every hour; else it is the current time (decision 613).
    expect(hourFor("day", new Date(2026, 0, 1, 2))).toBe(hourFor("day", new Date(2026, 0, 1, 15)));
    expect(skyAt(hourFor("night", new Date(2026, 0, 1, 12))).glow).toBe(1);
    expect(hourFor("clock", new Date(2026, 0, 1, 18, 30))).toBeCloseTo(18.5, 6);
    expect(hourFor(undefined, new Date(2026, 0, 1, 6, 0))).toBe(6);
  });

  it("says when the lamps are lit: the three fixed lights, and once each way across a day", () => {
    expect(lampsLit(hourFor("day", new Date(2026, 0, 1, 2)))).toBe(false);
    expect(lampsLit(hourFor("dusk", new Date(2026, 0, 1, 12)))).toBe(true);
    expect(lampsLit(hourFor("night", new Date(2026, 0, 1, 12)))).toBe(true);
    expect(lampsLit(0)).toBe(true);
    expect(lampsLit(12)).toBe(false);
    // One switch on in the evening and one off in the morning: the plates do not flicker between looks.
    let flips = 0;
    for (let h = 0; h < 24; h += 0.25) if (lampsLit(h) !== lampsLit(h + 0.25)) flips += 1;
    expect(flips).toBe(2);
  });
});

describe("the model of the town", () => {
  it("turns a thing to face its entrance", () => {
    const rect = { x: 10, y: 10, w: 4, h: 4 };
    // The entrance is south of the plot: the front (+z) already faces it.
    expect(facing(rect, { x: 12, y: 14 })).toBeCloseTo(0, 6);
    const east = facing(rect, { x: 14, y: 12 });
    const front = turn(0, 1, east);
    expect(front.x).toBeCloseTo(1, 6);
    expect(front.z).toBeCloseTo(0, 6);
    const north = turn(0, 1, facing(rect, { x: 12, y: 9 }));
    expect(north.z).toBeCloseTo(-1, 6);
  });

  for (const name of ["first-round", "season-one", "cloud-towers"]) {
    it(`gives every thing in ${name} a place to click and a place to fly to`, () => {
      const state = fixture(name);
      const layout = layoutOf(state);
      expect(layout).not.toBeNull();
      if (!layout) return;
      const scene = townScene(state);
      const ground = buildGroundModel(state, layout);
      const things = buildThingsModel(state, layout);
      const seats = seatsModel(scene, things.towers);
      const ids = new Set([...things.anchors.keys(), ...seats.map((s) => s.agentId)]);
      const picked = new Set([...things.proxies, ...seatProxies(seats)].map((p) => p.id));
      for (const thing of townThings(state)) {
        // A note on a whiteboard is found at its author's desk.
        if (thing.kind === "whiteboard") continue;
        expect(ids.has(thing.id), `${thing.kind} ${thing.id} has an anchor`).toBe(true);
        // A field office still pinned to the noticeboard is reached through the board: the board is the target.
        if (thing.kind === "field_office" && scene.fieldOfficesOn === "noticeboard") continue;
        expect(picked.has(thing.id), `${thing.kind} ${thing.id} can be clicked`).toBe(true);
      }
      // Every desk the scene lists has a seat on a floor plate, inside its tower's plot.
      const open = new Set(scene.towers.filter((t) => !t.buildingSite).map((t) => t.towerId));
      expect(seats.length).toBe(scene.seats.filter((s) => open.has(s.towerId)).length);
      for (const seat of seats) {
        const tower = things.anchors.get(seat.towerId);
        expect(tower).toBeDefined();
        if (!tower) continue;
        expect(Math.abs(seat.x - tower.x)).toBeLessThanOrEqual(tower.w / 2);
        expect(Math.abs(seat.z - tower.z)).toBeLessThanOrEqual(tower.d / 2);
        expect(seat.y).toBeGreaterThan(0.5);
        // The person is behind their desk the way the desk faces, on their own tower's plot, and
        // the plate's pointer stands on their hat: never a fixed step along the world's axis,
        // which left it beside the person on any tower turned another way.
        const person = personAt(seat);
        const back = turn(0, -PERSON.back, seat.ry);
        expect(person.x - seat.x).toBeCloseTo(back.x, 6);
        expect(person.z - seat.z).toBeCloseTo(back.z, 6);
        expect(person.y - seat.y).toBeCloseTo(PERSON.top, 6);
        expect(Math.abs(person.x - tower.x)).toBeLessThanOrEqual(tower.w / 2);
        expect(Math.abs(person.z - tower.z)).toBeLessThanOrEqual(tower.d / 2);
      }
      // Everything stands inside the open borders.
      for (const a of things.anchors.values()) {
        expect(a.x).toBeGreaterThanOrEqual(ground.bounds.minX);
        expect(a.x).toBeLessThanOrEqual(ground.bounds.maxX);
        expect(a.z).toBeGreaterThanOrEqual(ground.bounds.minZ);
        expect(a.z).toBeLessThanOrEqual(ground.bounds.maxZ);
      }
      // A guard against a part that costs far more than it shows. Raised from 400,000 on
      // 2026-12-20 for the finer trees and the patches snow lies on (decisions 440, 444): about
      // 90,000 more here, with a frame measured the same before and after on the integrated card.
      expect(ground.triangles + things.triangles).toBeLessThan(480_000);
      ground.solid?.dispose();
      ground.glow?.dispose();
      things.solid?.dispose();
      things.glow?.dispose();
    });
  }

  it("adds a tower again from what it drew before, and draws it afresh when anything it is drawn from changes", () => {
    const spec = townScene(fixture("cloud-towers")).towers.find((t) => t.plot && !t.buildingSite);
    expect(spec).toBeDefined();
    if (!spec) return;
    const at = { x: 3.5, z: -1.5 };
    const numbers = (L: Layers): Array<number[]> => {
      const out: Array<number[]> = [];
      for (const bag of [L.solid, L.glow, L.night, L.blink]) {
        const g = bag.build();
        for (const name of ["position", "normal", "color", FINE])
          out.push(g?.getAttribute(name) ? Array.from(g.getAttribute(name).array) : []);
        g?.dispose();
      }
      return out;
    };
    const fresh = (s: TowerSpec, tall: boolean, pavement: string, ry: number, x = at.x): Array<number[]> => {
      const L = layers(2);
      place(L, x, 0, at.z, ry, () => drawTower(L, s, tall, pavement, ry));
      return numbers(L);
    };
    const kept = (s: TowerSpec, tall: boolean, pavement: string, ry: number, x = at.x): Array<number[]> => {
      const L = layers(2);
      placeTower(L, s, tall, pavement, { x, z: at.z }, ry);
      return numbers(L);
    };
    keepOnly(new Set());
    const base = fresh(spec, false, "#d9d4c8", 0);
    expect(base[0]?.length).toBeGreaterThan(1000);
    // Drawn once, then added again twice from what was kept: the same numbers each time.
    expect(kept(spec, false, "#d9d4c8", 0)).toEqual(base);
    expect(kept(spec, false, "#d9d4c8", 0)).toEqual(base);
    expect(kept(spec, false, "#d9d4c8", 0)).toEqual(base);
    // Every one of these changes the drawing, and the kept tower follows each.
    const changes: Array<[string, TowerSpec, boolean, string, number, number?]> = [
      ["maintenance", { ...spec, status: "maintenance" }, false, "#d9d4c8", 0],
      ["short staffed", { ...spec, status: "short_staffed" }, false, "#d9d4c8", 0],
      ["a floor more", { ...spec, floors: spec.floors + 1 }, false, "#d9d4c8", 0],
      ["another colour", { ...spec, colour: "#3f7f6a" }, false, "#d9d4c8", 0],
      ["another shape", { ...spec, shape: spec.shape === "slab" ? "wedge" : "slab" }, false, "#d9d4c8", 0],
      ["the champion", { ...spec, champion: !spec.champion }, false, "#d9d4c8", 0],
      [
        "a trophy",
        { ...spec, lobbyTrophies: [...spec.lobbyTrophies, "Best idea of the season"] },
        false,
        "#d9d4c8",
        0,
      ],
      [
        "a kitchen",
        { ...spec, kitchen: spec.kitchen ? null : ({ side: 1 } as TowerSpec["kitchen"]) },
        false,
        "#d9d4c8",
        0,
      ],
      ["a building site", { ...spec, buildingSite: true }, false, "#d9d4c8", 0],
      ["taller towers", spec, true, "#d9d4c8", 0],
      ["another pavement", spec, false, "#c8d4d9", 0],
      ["turned", spec, false, "#d9d4c8", Math.PI / 2],
      ["moved", spec, false, "#d9d4c8", 0, at.x + 4],
    ];
    for (const [name, s, tall, pavement, ry, x] of changes) {
      const want = fresh(s, tall, pavement, ry, x);
      expect(kept(s, tall, pavement, ry, x), name).toEqual(want);
      // And back to the first: what was kept for the change is not handed out for the tower as it was.
      expect(kept(spec, false, "#d9d4c8", 0), `back from ${name}`).toEqual(base);
    }
    // A scaffold's rods are marked fine in a town that has a site, and a tower kept from that town
    // carries no mark into one that has none.
    const site = { ...spec, buildingSite: true };
    const withSite = layers(2);
    placeTower(withSite, spec, false, "#d9d4c8", at, 0);
    placeTower(withSite, { ...site, towerId: "site:other" }, false, "#d9d4c8", { x: 9.5, z: at.z }, 0);
    const marked = withSite.solid.build();
    expect(marked?.getAttribute(FINE)).toBeDefined();
    const alone = layers(2);
    placeTower(alone, spec, false, "#d9d4c8", at, 0);
    const plain = alone.solid.build();
    expect(plain).not.toBeNull();
    expect(plain?.getAttribute(FINE)).toBeUndefined();
    keepOnly(new Set());
    // The key in `placeTower` lists what the drawing reads from a tower. A new read must join it.
    const read = new Set<string>();
    for (const m of towersSource.matchAll(/\bspec\.([a-zA-Z]+)/g)) read.add(m[1] as string);
    for (const m of towersSource.matchAll(/\{([^{}]*)\}\s*=\s*spec\b/g))
      for (const name of (m[1] as string).split(",")) read.add(name.trim());
    expect([...read].sort()).toEqual([
      "buildingSite",
      "champion",
      "colour",
      "floors",
      "kitchen",
      "lobbyTrophies",
      "shape",
      "status",
      "towerId",
    ]);
  });

  it("draws the same town twice from the same events", () => {
    const one = fixture("first-round");
    const two = fixture("first-round");
    const a = buildThingsModel(one, layoutOf(one) as NonNullable<ReturnType<typeof layoutOf>>);
    const b = buildThingsModel(two, layoutOf(two) as NonNullable<ReturnType<typeof layoutOf>>);
    expect(a.triangles).toBe(b.triangles);
    const pa = a.solid?.getAttribute("position").array ?? [];
    const pb = b.solid?.getAttribute("position").array ?? [];
    expect(pa.length).toBeGreaterThan(0);
    expect(pa.length).toBe(pb.length);
    let same = true;
    for (let i = 0; i < pa.length; i++) if (pa[i] !== pb[i]) same = false;
    expect(same).toBe(true);
    expect(thingsKey(one, townScene(one))).toBe(thingsKey(two, townScene(two)));
    expect(groundKey(one, townScene(one))).toBe(groundKey(two, townScene(two)));
  });

  it("rebuilds the merged town only when something that is drawn changed", () => {
    const early = fixture("season-one", 400);
    const late = fixture("season-one");
    expect(thingsKey(early, townScene(early))).not.toBe(thingsKey(late, townScene(late)));
  });
});

describe("what counts as a target", () => {
  it("gives the pointer the tower when the person inside is too small to point at, and the person up close", () => {
    const tower = boxProxy("tower", 0, 0, 3, 3, 4, 0);
    const person = boxProxy("ada", 0, 0, 0.42, 0.42, 0.42, 2, 1);
    const fov = 35;
    const view = 800;
    const counts = (proxy: { priority: number; max: { y: number }; min: { y: number } }, at: number) =>
      proxy.priority < 2 || drawnSize(proxy.max.y - proxy.min.y, at, fov, view) >= MIN_TARGET_PX;
    const down = { x: 0, y: -1, z: 0 };
    // From 60 units up a 0.42-unit person is about 9 pixels tall: the tower is the target.
    expect(drawnSize(0.42, 59, fov, view)).toBeLessThan(MIN_TARGET_PX);
    expect(pick({ x: 0, y: 60.4, z: 0 }, down, [tower, person], counts)?.id).toBe("tower");
    // From 8 units up the same person is over 60 pixels tall.
    expect(drawnSize(0.42, 7, fov, view)).toBeGreaterThan(MIN_TARGET_PX);
    expect(pick({ x: 0, y: 8.4, z: 0 }, down, [tower, person], counts)?.id).toBe("ada");
    // Without the rule a person always wins, as before.
    expect(pick({ x: 0, y: 60.4, z: 0 }, down, [tower, person])?.id).toBe("ada");
  });
});

describe("deliveries in the 3D town", () => {
  const liveCall = (callId: string, towerId: string, state: "queued" | "running"): LiveCall => ({
    callId,
    roundId: "r1",
    towerId,
    agentId: null,
    providerId: "mock",
    model: "m",
    purpose: "draft",
    state,
    waitReason: null,
    cached: false,
    queuedAt: 0,
    startedAt: 0,
  });
  /** A real town from a fixture, so the roads, the doors and the rings are the ones the app draws. */
  const world = () => {
    const state = fixture("first-round");
    state.calls = {};
    const layout = layoutOf(state) as TownLayout;
    const trackFor = tracksOf(layout, state);
    const drive = pizzeriaDriveFor(layout, state) as PizzeriaDrive;
    const pizzeria = Object.values(state.plots).find((p) => p.kind === "pizzeria") as Plot;
    /** The plots of the towers that cook their own: their scooters come up on their own plot. */
    const kitchens = Object.values(state.plots).filter(
      (p) => p.kind === "tower" && p.ownerId !== null && cooksItsOwn(state.towers[p.ownerId]),
    );
    /** The towers' own plots, whose forecourts hold their stalls. */
    const towers = Object.values(state.plots).filter((p) => p.kind === "tower");
    /**
     * On a road, on the drive, on the pizzeria's own plot or on a tower's: the only places a
     * scooter may be.
     */
    const allowed = (x: number, y: number): boolean => {
      const cx = Math.round(x);
      const cy = Math.round(y);
      if (isRoadCell(layout, cx, cy)) return true;
      if (drive.cells.some((c) => c.x === cx && c.y === cy)) return true;
      return [pizzeria, ...towers].some((r) => cx >= r.x && cx < r.x + r.w && cy >= r.y && cy < r.y + r.h);
    };
    return { state, layout, trackFor, drive, pizzeria, kitchens, allowed };
  };

  it("knows when the roads a delivery takes may have changed", () => {
    const state = fixture("first-round");
    const before = deliveryRoutesKey(state);
    expect(deliveryRoutesKey(fixture("first-round"))).toBe(before);
    const plot = Object.values(state.plots)[0] as Plot;
    plot.entrance = { x: plot.entrance.x + 1, y: plot.entrance.y };
    expect(deliveryRoutesKey(state)).not.toBe(before);
    // A call starting or ending moves no road.
    const busy = fixture("first-round");
    busy.calls = {};
    expect(deliveryRoutesKey(busy)).toBe(before);
    // A tower that starts or stops cooking its own rides other roads, and its shape says which
    // side its ramp is on, and where its door is (a campus's is in its wing).
    const local = fixture("first-round");
    (local.towers.claude as TowerState).policy = "local";
    expect(deliveryRoutesKey(local)).not.toBe(before);
    const out = fixture("first-round");
    (out.towers.ollama as TowerState).policy = "subscription";
    expect(deliveryRoutesKey(out)).not.toBe(before);
    const campus = fixture("first-round");
    (campus.towers.ollama as TowerState).shape = "campus";
    expect(deliveryRoutesKey(campus)).not.toBe(before);
    const other = fixture("first-round");
    (other.towers.claude as TowerState).shape = "campus";
    expect(deliveryRoutesKey(other)).not.toBe(before);
    const name = fixture("first-round");
    (name.towers.claude as TowerState).name = "Another";
    expect(deliveryRoutesKey(name)).toBe(before);
  });

  it("gives the pizzeria a drive straight to the nearest road, clear of everything else", () => {
    for (const name of ["first-round", "season-one", "cloud-towers"]) {
      const state = fixture(name);
      const layout = layoutOf(state) as TownLayout;
      const pizzeria = Object.values(state.plots).find((p) => p.kind === "pizzeria") as Plot;
      const drive = pizzeriaDriveFor(layout, state) as PizzeriaDrive;
      expect(drive, name).not.toBeNull();
      expect(isRoadCell(layout, drive.gate.x, drive.gate.y)).toBe(true);
      // It starts on the pizzeria's own plot and runs in a straight line of pavement cells.
      const inside = (p: GridPoint): boolean =>
        p.x >= pizzeria.x - 0.5 &&
        p.x <= pizzeria.x + pizzeria.w - 0.5 &&
        p.y >= pizzeria.y - 0.5 &&
        p.y <= pizzeria.y + pizzeria.h - 0.5;
      expect(inside(drive.start)).toBe(true);
      expect(drive.cells.length).toBeLessThanOrEqual(3);
      const others = [
        ...Object.values(state.plots).filter((p) => p !== pizzeria),
        ...Object.values(state.buildings).map((b) => b.spec.plot),
      ];
      for (const cell of drive.cells) {
        expect(isRoadCell(layout, cell.x, cell.y)).toBe(false);
        expect(
          others.some((r) => cell.x >= r.x && cell.x < r.x + r.w && cell.y >= r.y && cell.y < r.y + r.h),
        ).toBe(false);
      }
      // The road is nearer than the road cell the block is known by, or the same one.
      const far = (p: GridPoint): number =>
        Math.abs(p.x - (pizzeria.x + 0.5)) + Math.abs(p.y - (pizzeria.y + 0.5));
      expect(far(drive.gate)).toBeLessThanOrEqual(far(pizzeria.entrance));
    }
  });

  it("moves the drive when a building stands in its way", () => {
    const { state, layout, drive } = world();
    const cell = drive.cells[0] as GridPoint;
    expect(cell).toBeDefined();
    const pizzeria = Object.values(state.plots).find((p) => p.kind === "pizzeria") as Plot;
    const moved = pizzeriaDrive(layout, pizzeria, [{ x: cell.x, y: cell.y, w: 1, h: 1 }]) as PizzeriaDrive;
    expect(moved.cells.some((c) => c.x === cell.x && c.y === cell.y)).toBe(false);
    expect(isRoadCell(layout, moved.gate.x, moved.gate.y)).toBe(true);
  });

  it("lays one unbroken track for every tower: down the drive, out to the door, then a lap back to it", () => {
    const { state, trackFor, allowed } = world();
    for (const towerId of state.towerOrder) {
      const track = trackFor(towerId);
      expect(track.points.length, towerId).toBeGreaterThan(1);
      expect(track.lap, towerId).toBeGreaterThan(0);
      expect(track.stopAt, towerId).toBeGreaterThan(0);
      expect(track.kerbAt, towerId).toBeGreaterThan(track.stopAt);
      expect(track.doorAt, towerId).toBeGreaterThan(track.kerbAt);
      expect(track.bends.length, towerId).toBeGreaterThan(0);
      for (let i = 1; i < track.points.length; i++) {
        const p = track.points[i] as GridPoint;
        const q = track.points[i - 1] as GridPoint;
        // No hop across a block: every step is a short one, and it stays on the road or the drive.
        expect(Math.hypot(p.x - q.x, p.y - q.y)).toBeLessThanOrEqual(1.25);
        expect(allowed(p.x, p.y), `${towerId} ${p.x},${p.y}`).toBe(true);
      }
      // The door is the middle of its cell, and every lap comes back to it.
      const door = pointOnTrack(track, track.doorAt);
      expect(Number.isInteger(door.x) && Number.isInteger(door.y)).toBe(true);
      const again = pointOnTrack(track, track.doorAt + track.lap * 3);
      expect(again.x).toBeCloseTo(door.x, 6);
      expect(again.y).toBeCloseTo(door.y, 6);
      expect(nextDoor(track, track.doorAt - 1)).toBe(track.doorAt);
      expect(nextDoor(track, track.doorAt + 0.5)).toBeCloseTo(track.doorAt + track.lap, 6);
    }
  });

  it("rounds every corner: equal steps along the track are equal steps on the ground, and the nose turns a little at a time", () => {
    const { state, trackFor } = world();
    const step = 0.02;
    for (const towerId of state.towerOrder) {
      const track = trackFor(towerId);
      let sharpest = 0;
      let shortest = Number.POSITIVE_INFINITY;
      let longest = 0;
      const end = track.doorAt + track.lap * 2;
      let before = pointOnTrack(track, 0);
      for (let s = step; s < end; s += step) {
        const now = pointOnTrack(track, s);
        const moved = Math.hypot(now.x - before.x, now.y - before.y);
        shortest = Math.min(shortest, moved);
        longest = Math.max(longest, moved);
        const turned = Math.acos(Math.min(1, Math.max(-1, now.dx * before.dx + now.dy * before.dy)));
        sharpest = Math.max(sharpest, turned);
        before = now;
      }
      // A chamfer, which is what this replaced, covered 30% less ground per step in a corner.
      expect(shortest, towerId).toBeGreaterThan(step * 0.97);
      expect(longest, towerId).toBeLessThan(step * 1.001);
      // A quarter turn of radius 0.4 is 0.05 radians for each 0.02 cells: nothing snaps round.
      expect(sharpest, towerId).toBeLessThan(0.12);
    }
  });

  it.each([60, 30])(
    "keeps every scooter on the road, moving without a jump, with a gap to the one in front, at %i frames a second",
    (fps) => {
      const { state, trackFor, allowed } = world();
      const rides = new Map<string, Ride>();
      // A whole round of calls at the same moment, as the practice tower sends them.
      const towers = state.towerOrder;
      for (let i = 0; i < 18; i++) {
        const id = `c${i}`;
        state.calls[id] = liveCall(
          id,
          towers[i % towers.length] as string,
          i % 5 === 0 ? "queued" : "running",
        );
      }
      stepRides(rides, state, trackFor);
      const dt = 1 / fps;
      let now = 0;
      let leftAt: Dispatch = {};
      const last = new Map<
        string,
        { x: number; y: number; dx: number; dy: number; v: number; waiting: boolean; up: number }
      >();
      let steepest = 0;
      let quickest = 0;
      let tipped = 0;
      let longest = 0;
      let offRoad = 0;
      let closest = Number.POSITIVE_INFINITY;
      let closestInLine = Number.POSITIVE_INFINITY;
      let sharpest = 0;
      let hardest = 0;
      let slowedForBend = false;
      let handed = 0;
      for (let frame = 0; frame < 60 * fps; frame++) {
        now += dt * 1000;
        // Calls end at different times; the queued ones get their turn after five seconds.
        if (frame === 5 * fps) for (const c of Object.values(state.calls)) c.state = "running";
        if (frame > 2 * fps && frame % Math.round(1.5 * fps) === 0) {
          const next = Object.keys(state.calls)[0];
          if (next) {
            delete state.calls[next];
            state.recentCalls.push({ callId: next, pizzas: 2 } as WorldState["recentCalls"][number]);
          }
        }
        stepRides(rides, state, trackFor);
        const moved = advanceRides(rides, trackFor, dt, now, leftAt);
        leftAt = moved.leftAt;
        handed += moved.receipts.length;
        const places: Array<{ tower: string; from: string; s: number; parked: boolean; waiting: boolean }> =
          [];
        for (const ride of rides.values()) {
          const track = trackOfRide(ride, trackFor);
          const p = ridePlace(ride, track, false);
          if (!p) {
            last.delete(ride.callId);
            continue;
          }
          if (!allowed(p.x, p.y)) offRoad++;
          const before = last.get(ride.callId);
          if (before) {
            longest = Math.max(longest, Math.hypot(p.x - before.x, p.y - before.y));
            sharpest = Math.max(
              sharpest,
              Math.acos(Math.min(1, Math.max(-1, p.dx * before.dx + p.dy * before.dy))),
            );
            // Speed changes by no more than the braking allows, slowing as well as speeding up: every slow
            // point is planned for, so nothing stops it dead.
            // (Measured on the road: a scooter coming to rest in the line lands on its mark within a centimetre.)
            // (and in its place at the kerb, the same: landing on its mark).
            if (!ride.waiting && !before.waiting && !ride.parked) {
              hardest = Math.max(hardest, Math.abs(before.v - ride.v));
              quickest = Math.max(quickest, ride.v - before.v);
            }
            // How far up or down the kerb it goes in one frame: it rides a ramp, it never steps.
            steepest = Math.max(steepest, Math.abs(p.up - before.up));
          }
          tipped = Math.max(tipped, Math.abs(p.nose ?? 0));
          // On a ramp it goes no faster than a rider takes one.
          if (!ride.waiting && !ride.parked && rampsAhead(track, ride.s).includes(0))
            expect(ride.v).toBeLessThanOrEqual(RAMP_SPEED + BRAKING * dt + 1e-6);
          if (!ride.waiting && distanceToBend(track, ride.s) === 0 && ride.v <= BEND_SPEED * 1.15)
            slowedForBend = true;
          if (!ride.waiting && distanceToBend(track, ride.s) === 0)
            // One frame's ride into the curve is all it can be over by.
            expect(ride.v).toBeLessThanOrEqual(BEND_SPEED + BRAKING * dt);
          // Round the inside of a bend, slower again by as much as the curve is tighter in its lane.
          for (const bend of bendsAhead(track, ride.s, 0))
            if (!ride.waiting && bend.gap === 0)
              expect(ride.v).toBeLessThanOrEqual(
                BEND_SPEED * Math.min(1, 1 - ride.side * bend.curvature) + BRAKING * dt + 1e-6,
              );
          // A ride standing in the line or at the door is at rest there, not still rolling.
          if (ride.waiting && !ride.shown) expect(ride.v).toBe(0);
          last.set(ride.callId, {
            x: p.x,
            y: p.y,
            dx: p.dx,
            dy: p.dy,
            v: ride.v,
            waiting: ride.waiting,
            up: p.up,
          });
          places.push({
            tower: ride.towerId,
            from: originOf(ride),
            s: ride.s,
            // Off the road: turned in to its stall, or in it. Rides into one tower share their road
            // until they turn in, so a distance along means the same place for them before that.
            parked: ride.parked || (isStallTrack(track) && ride.s > track.turnAt),
            waiting: ride.waiting,
          });
        }
        for (const a of places) {
          for (const b of places) {
            if (a === b || a.parked || b.parked) continue;
            // In the line on one drive every track is the same road, so every pair from one place counts.
            if (a.waiting && b.waiting) {
              if (a.from === b.from) closestInLine = Math.min(closestInLine, Math.abs(a.s - b.s));
            } else if (!a.waiting && !b.waiting && a.tower === b.tower)
              closest = Math.min(closest, Math.abs(a.s - b.s));
          }
        }
      }
      expect(offRoad).toBe(0);
      // The fastest a scooter goes, plus the ease over to its lane: nothing further in one frame.
      expect(longest).toBeLessThan(SCOOTER_SPEED * dt + 0.06 * (60 / fps));
      expect(closest).toBeGreaterThanOrEqual(HEADWAY - 1e-6);
      expect(closestInLine).toBeGreaterThanOrEqual(QUEUE_GAP - 1e-6);
      // The nose never swings more than a sixth of a quarter turn in a sixtieth of a second, at any speed.
      expect(sharpest).toBeLessThan(0.27 * (60 / fps));
      expect(slowedForBend).toBe(true);
      // Every call that ended handed its pizzas over at the door, once.
      expect(handed).toBe(18);
      expect(rides.size).toBe(0);
      expect(hardest).toBeLessThanOrEqual(BRAKING * dt + 1e-6);
      // It picks up more gently than it brakes: no jerk out of a corner.
      expect(quickest).toBeLessThanOrEqual(PULL_AWAY * dt + 1e-6);
      // Down the drive's ramp and up a tower's over several frames, tipping with the slope (decision
      // 446): at its road pace it crossed a ramp in two frames and was seen to drop off the kerb.
      expect(steepest).toBeLessThan(JOLT_CLIMB * (30 / fps));
      expect(tipped).toBeGreaterThan(0.5);
    },
  );

  it("lines up on the drive and leaves one at a time, one for each stall; a queued call's scooter stays inside", () => {
    const { state, trackFor, drive } = world();
    const rides = new Map<string, Ride>();
    const tower = state.towerOrder[0] as string;
    const track = trackFor(tower);
    for (let i = 0; i < 6; i++) state.calls[`c${i}`] = liveCall(`c${i}`, tower, "running");
    state.calls.q = liveCall("q", tower, "queued");
    stepRides(rides, state, trackFor);
    let leftAt: Dispatch = {};
    const out = (): number => [...rides.values()].filter((r) => !r.waiting).length;
    const shown = (): Ride[] => [...rides.values()].filter((r) => r.waiting && r.shown);
    // Nobody leaves before rolling down the drive to the road.
    let now = 0;
    leftAt = advanceRides(rides, trackFor, 1 / 60, now, leftAt).leftAt;
    expect(out()).toBe(0);
    expect(shown().length).toBe(1);
    const departures: number[] = [];
    let most = 0;
    for (let i = 0; i < 900; i++) {
      now += 1000 / 60;
      const before = out();
      leftAt = advanceRides(rides, trackFor, 1 / 60, now, leftAt).leftAt;
      if (out() > before) departures.push(now);
      expect(out() - before).toBeLessThanOrEqual(1);
      most = Math.max(most, shown().length);
      // Nobody in the line is past the stop, and they stand in the order they got their stalls.
      const line = shown().sort((a, b) => (a.joined ?? 0) - (b.joined ?? 0));
      for (const r of line) expect(r.stall).not.toBeNull();
      for (let k = 0; k < line.length; k++) {
        expect((line[k] as Ride).s).toBeLessThanOrEqual(track.stopAt + 1e-9);
        if (k > 0)
          expect((line[k - 1] as Ride).s - (line[k] as Ride).s).toBeGreaterThanOrEqual(QUEUE_GAP - 1e-9);
      }
    }
    // Four stalls at the tower: two of the six wait inside, never drawn, until one frees.
    expect(departures.length).toBe(track.stalls.length);
    expect(track.stalls.length).toBe(4);
    const inside = [...rides.values()].filter((r) => r.called && r.stall === null);
    expect(inside.map((r) => r.callId)).toEqual(["c4", "c5"]);
    for (const r of inside) expect(ridePlace(r, track, false)).toBeNull();
    for (let i = 1; i < departures.length; i++)
      expect((departures[i] as number) - (departures[i - 1] as number)).toBeGreaterThanOrEqual(
        DISPATCH_MS - 1,
      );
    // The drive holds a line of more than one, and the queued call never joined it.
    expect(most).toBeGreaterThan(1);
    const q = rides.get("q") as Ride;
    expect(q.waiting && !q.called && !q.shown).toBe(true);
    expect(ridePlace(q, track, false)).toBeNull();
    // Its bay is on the pizzeria's plot, beside the drive and not on it.
    const bay = bayPlace(drive, 0);
    const first = pointOnTrack(track, 0);
    expect(Math.hypot(bay.x - first.x, bay.y - first.y)).toBeGreaterThan(0.4);
    expect(Math.hypot(bay.x - first.x, bay.y - first.y)).toBeLessThan(1.2);
  });

  it("on the flat map shows only on the street and stops in its lane by its tower, never on a footprint", () => {
    const { state, trackFor } = world();
    const rides = new Map<string, Ride>();
    const tower = state.towerOrder[0] as string;
    state.calls = { a: liveCall("a", tower, "running") };
    stepRides(rides, state, trackFor);
    const ride = rides.get("a") as Ride;
    let shown = 0;
    let lastAlpha = 0;
    for (let f = 0; f < 60 * 20; f++) {
      advanceRides(rides, trackFor, 1 / 60, f * (1000 / 60), {}, false);
      const track = trackOfRide(ride, trackFor);
      const at = flatRidePlace(ride, track, f * (1000 / 60), false);
      if (ride.s <= track.kerbAt) expect(at).toBeNull();
      if (!at) continue;
      shown++;
      // It fades in over its first stretch of street, and never blinks back out.
      if (ride.s - track.kerbAt < FLAT_FADE_CELLS) expect(at.alpha).toBeLessThan(1);
      expect(at.alpha).toBeGreaterThanOrEqual(lastAlpha - 1e-9);
      lastAlpha = at.alpha;
      if (isStallTrack(track) && ride.s >= track.turnAt) {
        const kerb = ridePlace({ ...ride, s: track.turnAt }, track, false) as RidePlace;
        expect(at.place.x).toBeCloseTo(kerb.x, 9);
        expect(at.place.y).toBeCloseTo(kerb.y, 9);
      }
    }
    expect(shown).toBeGreaterThan(30);
    expect(ride.parked).toBe(true);
  });

  it("stands in its stall with motion off, and still hands over: no arc, the count and the glow on the same frame", () => {
    const { state, trackFor } = world();
    const rides = new Map<string, Ride>();
    const tower = state.towerOrder[0] as string;
    state.calls = { a: liveCall("a", tower, "running") };
    stepRides(rides, state, trackFor);
    const ride = rides.get("a") as Ride;
    expect(advanceRides(rides, trackFor, 1 / 60, 0, {}, true).receipts).toEqual([]);
    const stood = ridePlace(ride, trackOfRide(ride, trackFor), true) as RidePlace;
    const [stall] = trackFor(tower).stalls;
    expect(stood.x).toBeCloseTo(stall?.x ?? Number.NaN, 6);
    expect(stood.y).toBeCloseTo(stall?.y ?? Number.NaN, 6);
    expect(stood.up).toBe(1);
    // Its box is on its rack, and stays there: with motion off there is no arc.
    expect(boxPlace(ride, stood, trackOfRide(ride, trackFor), 5, true)?.progress).toBe(0);
    state.calls = {};
    state.recentCalls.push({ callId: "a", pizzas: 4 } as WorldState["recentCalls"][number]);
    stepRides(rides, state, trackFor);
    const handed = advanceRides(rides, trackFor, 1 / 60, 10, {}, true);
    expect(handed.receipts).toEqual([{ callId: "a", towerId: tower, pizzas: 4 }]);
    expect(handed.contacts).toEqual([tower]);
    expect(boxPlace(ride, stood, trackOfRide(ride, trackFor), 10, true)).toBeNull();
    // It stands, then dissolves where it is, without rolling.
    advanceRides(rides, trackFor, 1 / 60, 10 + HOLD_MS, {}, true);
    expect(ride.fadeFrom).toBe(10 + HOLD_MS);
    advanceRides(rides, trackFor, 1 / 60, 10 + HOLD_MS + FADE_MS / 2, {}, true);
    const going = ridePlace(ride, trackOfRide(ride, trackFor), true) as RidePlace;
    expect(going.x).toBeCloseTo(stood.x, 9);
    expect(going.y).toBeCloseTo(stood.y, 9);
    advanceRides(rides, trackFor, 1 / 60, 10 + HOLD_MS + FADE_MS, {}, true);
    expect(rides.size).toBe(0);
  });

  it("sends a burst out from the start of the drive, one at a time: none blinks, none comes from a bay", () => {
    const { state, trackFor, drive } = world();
    const tower = state.towerOrder[0] as string;
    const track = trackFor(tower);
    const rides = new Map<string, Ride>();
    const ids = Array.from({ length: 12 }, (_, i) => `b${i}`);
    // Twelve calls queue at once, start a moment later, and end over the next few seconds.
    for (const id of ids) state.calls[id] = liveCall(id, tower, "queued");
    let now = 0;
    let leftAt: Dispatch = {};
    const shownBefore = new Map<string, boolean>();
    const flips = new Map<string, number>();
    const firstSeen = new Map<string, { x: number; y: number }>();
    for (let frame = 0; frame < 60 * 45; frame++) {
      now += 1000 / 60;
      if (frame === 6) for (const id of ids) (state.calls[id] as LiveCall).state = "running";
      if (frame > 60 && frame % 30 === 0) {
        const next = Object.keys(state.calls)[0];
        if (next) {
          delete state.calls[next];
          state.recentCalls.push({ callId: next, pizzas: 1 } as WorldState["recentCalls"][number]);
        }
      }
      stepRides(rides, state, trackFor);
      leftAt = advanceRides(rides, trackFor, 1 / 60, now, leftAt).leftAt;
      for (const id of ids) {
        const ride = rides.get(id);
        const d = ride ? drawnRide(ride, trackOfRide(ride, trackFor), now, false) : null;
        const on = d !== null;
        if (on !== (shownBefore.get(id) ?? false)) flips.set(id, (flips.get(id) ?? 0) + 1);
        shownBefore.set(id, on);
        if (d && !firstSeen.has(id)) firstSeen.set(id, { x: d.place.x, y: d.place.y });
      }
    }
    // Each is drawn once, from the moment it shows until it is handed over: on, then off.
    for (const id of ids) expect(flips.get(id) ?? 0, id).toBeLessThanOrEqual(2);
    // Each first shows at the start of the drive, never in a bay beside it.
    const start = pointOnTrack(track, 0);
    const bays = parkedPlaces(drive, PIZZERIA_BAYS);
    for (const [id, p] of firstSeen) {
      expect(Math.hypot(p.x - start.x, p.y - start.y), id).toBeLessThan(0.3);
      for (const bay of bays) expect(Math.hypot(p.x - bay.x, p.y - bay.y), id).toBeGreaterThan(0.3);
    }
    expect(firstSeen.size).toBe(ids.length);
    expect(rides.size).toBe(0);
  });

  it("keeps no endless line when calls end faster than the stalls take them: the rest count at once", () => {
    const { state, trackFor } = world();
    const tower = state.towerOrder[0] as string;
    const rides = new Map<string, Ride>();
    let now = 0;
    let leftAt: Dispatch = {};
    let made = 0;
    let counted = 0;
    let most = 0;
    // Three calls a second, each over in 0.4 s, for three minutes: far more than four stalls take.
    const ends = new Map<string, number>();
    for (let frame = 0; frame < 60 * 180; frame++) {
      now += 1000 / 60;
      while (made < (now / 1000) * 3) {
        const id = `q${made++}`;
        state.calls[id] = liveCall(id, tower, "running");
        ends.set(id, now + 400);
      }
      for (const [id, end] of ends)
        if (end <= now) {
          delete state.calls[id];
          ends.delete(id);
          state.recentCalls.push({ callId: id, pizzas: 1 } as WorldState["recentCalls"][number]);
        }
      state.seq += 1;
      stepRides(rides, state, trackFor);
      const moved = advanceRides(rides, trackFor, 1 / 60, now, leftAt);
      leftAt = moved.leftAt;
      counted += moved.receipts.reduce((sum, r) => sum + r.pizzas, 0);
      const waitingDone = [...rides.values()].filter((r) => r.waiting && r.stall === null && r.goal !== null);
      expect(waitingDone.length).toBeLessThanOrEqual(WAITING_DONE_MOST);
      most = Math.max(most, rides.size);
    }
    // The line stays short, and every call's pizzas still count once.
    expect(most).toBeLessThan(WAITING_DONE_MOST + 10);
    for (const id of ends.keys()) {
      delete state.calls[id];
      state.recentCalls.push({ callId: id, pizzas: 1 } as WorldState["recentCalls"][number]);
    }
    state.seq += 1;
    stepRides(rides, state, trackFor);
    for (let k = 0; k < 60 * 90 && rides.size > 0; k++) {
      now += 1000 / 60;
      const moved = advanceRides(rides, trackFor, 1 / 60, now, leftAt);
      leftAt = moved.leftAt;
      counted += moved.receipts.reduce((sum, r) => sum + r.pizzas, 0);
    }
    expect(rides.size).toBe(0);
    expect(counted).toBe(made);
  });

  it("parks the place's own scooters in its bays: a fixed set, whatever is on the road", () => {
    const { drive } = world();
    const bays = parkedPlaces(drive, PIZZERIA_BAYS);
    expect(bays).toHaveLength(PIZZERIA_BAYS.count);
    expect(parkedPlaces(drive, PIZZERIA_BAYS)).toEqual(bays);
    // Side by side, a scooter's width apart, all facing the road.
    for (let i = 1; i < bays.length; i++) {
      const a = bays[i - 1] as RidePlace;
      const b = bays[i] as RidePlace;
      expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeCloseTo(PIZZERIA_BAYS.gap, 6);
      expect(b.dx).toBe(drive.dx);
      expect(b.dy).toBe(drive.dy);
    }
  });

  it("fades a scooter in when it first shows, keeps it whole until it has handed over, then fades it out", () => {
    const { state, trackFor } = world();
    const tower = state.towerOrder[0] as string;
    const rides = new Map<string, Ride>();
    state.calls = { g: liveCall("g", tower, "running") };
    stepRides(rides, state, trackFor);
    const ride = rides.get("g") as Ride;
    let now = 0;
    let leftAt: Dispatch = {};
    leftAt = advanceRides(rides, trackFor, 1 / 60, now, leftAt).leftAt;
    expect(ride.seenAt).toBe(0);
    expect(rideAlpha(ride, now)).toBe(0);
    let lowest = 1;
    let lastAlpha = 0;
    let handedAt: number | null = null;
    let fadeAt: number | null = null;
    let parkedFor = 0;
    for (let frame = 1; frame < 60 * 30 && rides.has("g"); frame++) {
      now += 1000 / 60;
      // A long call: the scooter is parked at its tower well before it ends.
      if (frame === 600) {
        state.calls = {};
        state.recentCalls.push({ callId: "g", pizzas: 2 } as WorldState["recentCalls"][number]);
        stepRides(rides, state, trackFor);
      }
      leftAt = advanceRides(rides, trackFor, 1 / 60, now, leftAt).leftAt;
      if (!rides.has("g")) break;
      if (ride.parked && ride.arrivedAt === null) {
        parkedFor++;
        // Waiting, it stands still in its stall.
        expect(ride.v).toBe(0);
        expect(ride.s).toBe((ride.track as StallTrack).standAt);
      }
      const alpha = rideAlpha(ride, now);
      if (now >= ENTER_MS && ride.fadeFrom === null) lowest = Math.min(lowest, alpha);
      if (ride.arrivedAt !== null) handedAt ??= ride.arrivedAt;
      if (ride.fadeFrom !== null) fadeAt ??= ride.fadeFrom;
      lastAlpha = alpha;
    }
    // Whole from the end of its entrance until after the handover has been seen.
    expect(lowest).toBe(1);
    expect(parkedFor).toBeGreaterThan(60);
    expect(handedAt).not.toBeNull();
    // It holds a moment after its box has gone in, then dissolves over FADE_MS: about a second from
    // the call's end to gone.
    expect((fadeAt as number) - (handedAt as number)).toBeGreaterThanOrEqual(HOLD_MS - 1);
    expect((fadeAt as number) - (handedAt as number)).toBeLessThan(HOLD_MS + 20);
    expect(now - 600 * (1000 / 60)).toBeLessThan(HAND_MS + HOLD_MS + FADE_MS + 60);
    // The last frame it is drawn, it has all but gone.
    expect(lastAlpha).toBeLessThan(0.15);
    expect(rides.has("g")).toBe(false);
  });

  it("rolls on a little towards the door as it dissolves, and frees its stall only when it has gone", () => {
    const { state, trackFor } = world();
    const tower = state.towerOrder[0] as string;
    const rides = new Map<string, Ride>();
    state.calls = { r: liveCall("r", tower, "running") };
    stepRides(rides, state, trackFor);
    const ride = rides.get("r") as Ride;
    let now = 0;
    let leftAt: Dispatch = {};
    let stood: RidePlace | null = null;
    let furthest: RidePlace | null = null;
    let freeWhileGoing = false;
    for (let frame = 0; frame < 60 * 30 && rides.has("r"); frame++) {
      now += 1000 / 60;
      if (frame === 60 * 10) {
        state.calls = {};
        state.recentCalls.push({ callId: "r", pizzas: 1 } as WorldState["recentCalls"][number]);
        stepRides(rides, state, trackFor);
      }
      leftAt = advanceRides(rides, trackFor, 1 / 60, now, leftAt).leftAt;
      if (!rides.has("r")) break;
      const at = ridePlace(ride, trackOfRide(ride, trackFor), false) as RidePlace;
      if (ride.parked && ride.fadeFrom === null) stood = at;
      if (ride.fadeFrom !== null) {
        furthest = at;
        // Another ride for the tower would not get this stall while it is still drawn.
        const probe = { ...ride, callId: "x", stall: null, parked: false } as Ride;
        if (reserveStall(rides, probe, trackFor(tower)) === ride.stall) freeWhileGoing = true;
      }
    }
    const a = stood as RidePlace;
    const b = furthest as RidePlace;
    // Forwards, towards the door, by ROLL at most.
    const rolled = (b.x - a.x) * a.dx + (b.y - a.y) * a.dy;
    expect(rolled).toBeGreaterThan(ROLL * 0.8);
    expect(rolled).toBeLessThanOrEqual(ROLL + 1e-9);
    expect(Math.abs((b.x - a.x) * a.dy - (b.y - a.y) * a.dx)).toBeLessThan(1e-9);
    expect(freeWhileGoing).toBe(false);
    // An exit is quicker than an entrance.
    expect(FADE_MS).toBeGreaterThan(ENTER_MS);
  });

  it("dissolves a failed call's scooter at once, wherever it is, with nothing handed over", () => {
    const { state, trackFor } = world();
    const tower = state.towerOrder[0] as string;
    const rides = new Map<string, Ride>();
    state.calls = { f: liveCall("f", tower, "running"), w: liveCall("w", tower, "queued") };
    stepRides(rides, state, trackFor);
    const ride = rides.get("f") as Ride;
    let now = 0;
    let leftAt: Dispatch = {};
    const receipts: string[] = [];
    for (let frame = 0; frame < 60 * 3; frame++) {
      now += 1000 / 60;
      leftAt = advanceRides(rides, trackFor, 1 / 60, now, leftAt).leftAt;
    }
    expect(ride.waiting).toBe(false);
    const failedAt = now;
    // Its call ends with no record, while it is on the road; the queued one's never started.
    state.calls = {};
    stepRides(rides, state, trackFor);
    expect(ride.lost).toBe(true);
    let lastAlpha = 1;
    while (rides.has("f")) {
      now += 1000 / 60;
      const moved = advanceRides(rides, trackFor, 1 / 60, now, leftAt);
      leftAt = moved.leftAt;
      for (const r of moved.receipts) receipts.push(r.callId);
      if (rides.has("f")) lastAlpha = rideAlpha(ride, now);
    }
    expect(ride.fadeFrom).toBeCloseTo(failedAt + 1000 / 60, 6);
    // Two frames: the one that learns of it, and the one it is gone in.
    expect(now - failedAt).toBeLessThanOrEqual(FADE_MS + 2 * (1000 / 60) + 1e-6);
    expect(lastAlpha).toBeLessThan(0.15);
    expect(receipts).toEqual([]);
    expect(rides.has("w")).toBe(false);
  });

  it("finds the scooter just ahead in the same lane, whatever tower it is bound for", () => {
    const me = { x: 0, y: 0, dx: 1, dy: 0 };
    const mover = (id: string, x: number, y: number, dx: number, dy: number, v = 3) => ({
      id,
      x,
      y,
      dx,
      dy,
      v,
    });
    // Ahead in the same lane: the nearer one counts.
    expect(frontOf(me, [mover("a", 2, 0.05, 1, 0), mover("b", 1, 0, 1, 0, 2)], "me")).toEqual({
      gap: 1,
      v: 2,
    });
    // Behind, going the other way, or in the other lane: none.
    expect(frontOf(me, [mover("c", -1, 0, 1, 0)], "me")).toBeNull();
    expect(frontOf(me, [mover("d", 1, 0, -1, 0)], "me")).toBeNull();
    expect(frontOf(me, [mover("e", 1, 0.4, 1, 0)], "me")).toBeNull();
    // Turning the same way round a corner still counts; across a junction does not.
    expect(frontOf(me, [mover("f", 1, 0.1, 0.8, 0.6)], "me")?.gap).toBeCloseTo(1, 6);
    expect(frontOf(me, [mover("g", 1, 0, 0, 1)], "me")).toBeNull();
  });

  it("lets a scooter finish the road it set out on when a new building moves the roads", () => {
    const { state, trackFor } = world();
    const towers = state.towerOrder;
    const tower = towers[0] as string;
    const other = trackFor(towers[1] as string);
    const rides = new Map<string, Ride>();
    state.calls = { k: liveCall("k", tower, "running") };
    let moved = false;
    // Until the change, the tower's road is its own; after it, a different one (another tower's).
    const roads = (towerId: string): TowerTrack => (moved && towerId === tower ? other : trackFor(towerId));
    stepRides(rides, state, roads);
    const ride = rides.get("k") as Ride;
    let now = 0;
    let leftAt: Dispatch = {};
    let before: { x: number; y: number } | null = null;
    let longest = 0;
    for (let frame = 0; frame < 60 * 8; frame++) {
      now += 1000 / 60;
      if (frame === 120) moved = true;
      leftAt = advanceRides(rides, roads, 1 / 60, now, leftAt).leftAt;
      const p = ridePlace(ride, trackOfRide(ride, roads), false);
      if (!p) continue;
      if (before) longest = Math.max(longest, Math.hypot(p.x - before.x, p.y - before.y));
      before = { x: p.x, y: p.y };
    }
    expect(ride.track).toBe(stallTrackFor(trackFor(tower), ride.stall as number));
    expect(longest).toBeLessThan(SCOOTER_SPEED / 60 + 0.06);
  });

  it("keeps its speed on the ground in either lane: the inside of a bend is shorter, the outside longer", () => {
    const { state, trackFor } = world();
    for (const towerId of state.towerOrder) {
      const track = trackFor(towerId);
      const ride = { side: LANE, waiting: false, shown: true, s: 0 } as Ride;
      // A corner is drawn with straight pieces, so the ground is measured over a tenth of a cell at
      // a time: about two frames at bend speed.
      const step = 0.02;
      const window = 5;
      let shortest = Number.POSITIVE_INFINITY;
      let longest = 0;
      let s = 0;
      const ground: number[] = [];
      let before = ridePlace(ride, track, false) as RidePlace;
      const end = track.doorAt + track.lap * 2;
      while (s < end) {
        // As `advanceRides` moves it: a step on the ground is this much along the middle of the road.
        s += step / Math.max(0.3, 1 - LANE * curvatureAt(track, s));
        ride.s = s;
        const now = ridePlace(ride, track, false) as RidePlace;
        ground.push(Math.hypot(now.x - before.x, now.y - before.y));
        before = now;
      }
      for (let i = 0; i + window <= ground.length; i++) {
        const moved = ground.slice(i, i + window).reduce((sum, d) => sum + d, 0);
        shortest = Math.min(shortest, moved);
        longest = Math.max(longest, moved);
      }
      // Without the correction the inside of a bend covered half the ground and the outside half as
      // much again. What is left is where a bend starts and ends, drawn with straight pieces.
      expect(shortest, towerId).toBeGreaterThan(step * window * 0.92);
      expect(longest, towerId).toBeLessThan(step * window * 1.08);
    }
  });
});

describe("the hand-off at the tower (research 63)", () => {
  const SHAPES = ["slab", "garage", "campus", "wedge", "arcade", "lab", "depot", "block"];
  const NAMES = ["first-round", "season-one", "cloud-towers"];
  const liveCall = (callId: string, towerId: string): LiveCall => ({
    callId,
    roundId: "r1",
    towerId,
    agentId: null,
    providerId: "mock",
    model: "m",
    purpose: "draft",
    state: "running",
    waitReason: null,
    cached: false,
    queuedAt: 0,
    startedAt: 0,
  });
  /** The towers of a fixture that order out: the ones scooters ride to. */
  const outTowers = (state: WorldState): string[] =>
    state.towerOrder.filter((id) => !cooksItsOwn(state.towers[id]));
  const plotOf = (state: WorldState, towerId: string): Plot =>
    Object.values(state.plots).find((p) => p.kind === "tower" && p.ownerId === towerId) as Plot;

  it("puts the door where the tower draws it, for every shape", () => {
    for (const shape of SHAPES)
      for (const floors of [1, 3, 6]) {
        const front = platesFor(shape, 0, floors)[0] as ReturnType<typeof platesFor>[number];
        const door = doorSpot(shape);
        expect(door.x, shape).toBeCloseTo(front.x, 9);
        expect(door.z, shape).toBeCloseTo(front.z + front.d / 2 - LOBBY_INSET, 9);
      }
  });

  it("ends every road in front of the drawn door, arriving with the tower on its right, never turning back, at most a block round", () => {
    for (const name of NAMES) {
      const state = fixture(name);
      const layout = layoutOf(state) as TownLayout;
      const drive = pizzeriaDriveFor(layout, state) as PizzeriaDrive;
      for (const towerId of outTowers(state)) {
        const where = `${name} ${towerId}`;
        const plot = plotOf(state, towerId);
        const shape = state.towers[towerId]?.shape ?? "";
        const route = deliveryRoute(layout, state, towerId);
        const door = frontDoorCell(plot, shape) as GridPoint;
        // The cell in front of the door's own column, the campus's in its wing.
        const drawn = fromTowerFrame(towerFrame(plot), doorSpot(shape).x, 2);
        expect(Math.abs(drawn.x - door.x) + Math.abs(drawn.y - door.y), where).toBeLessThanOrEqual(0.5);
        expect(route.path[route.path.length - 1], where).toEqual(door);
        const h = approachHeading(plot);
        const a = route.path[route.path.length - 2] as GridPoint;
        expect({ x: door.x - a.x, y: door.y - a.y }, where).toEqual(h);
        // With the tower on its right: the right of the way it heads is the way to the tower.
        const front = plotFront(plot, plot.entrance);
        expect({ x: -h.y + 0, y: h.x + 0 }, where).toEqual({ x: -front.x + 0, y: -front.y + 0 });
        for (let i = 2; i < route.path.length; i++) {
          const p = route.path[i] as GridPoint;
          const q = route.path[i - 1] as GridPoint;
          const r = route.path[i - 2] as GridPoint;
          expect(p.x === r.x && p.y === r.y, `${where} turns back at ${i}`).toBe(false);
          expect(Math.abs(p.x - q.x) + Math.abs(p.y - q.y)).toBe(1);
        }
        expect(route.path.length, where).toBeLessThanOrEqual(
          findRoadPath(layout, drive.gate, door).length + ARRIVE_DETOUR,
        );
        // The flat map's scooter reaches the same door.
        expect(positionOnRoute(route, route.path.length - 1), where).toEqual(door);
        // The plot is still known by its entrance everywhere else.
        expect(isRoadCell(layout, plot.entrance.x, plot.entrance.y)).toBe(true);
        expect(towerTrack(layout, state, towerId).stalls, where).toHaveLength(4);
      }
    }
  });

  /** An upright rectangle in a tower's own frame: middle, half width across, half depth. */
  interface Rect {
    x: number;
    z: number;
    hw: number;
    hd: number;
    what: string;
  }
  const apart = (a: Rect, b: Rect, air: number): boolean =>
    Math.abs(a.x - b.x) >= a.hw + b.hw + air - 1e-9 || Math.abs(a.z - b.z) >= a.hd + b.hd + air - 1e-9;

  it("puts four stalls on the forecourt, square to the kerb, nose to the door, clear of what stands there", () => {
    for (const shape of SHAPES) {
      const door = doorSpot(shape);
      const face = door.z + DOOR_DEPTH / 2;
      const spots = stallSpots(shape);
      expect(spots, shape).toHaveLength(4);
      const stalls: Rect[] = spots.map((p) => ({ x: p.x, z: p.z, hw: 0.07, hd: 0.15, what: "stall" }));
      // Furthest along the way in first: the way in runs to the tower's -x.
      for (let i = 1; i < spots.length; i++)
        expect((spots[i] as { x: number }).x).toBeGreaterThan((spots[i - 1] as { x: number }).x);
      const by = besideDoor(shape, null, 5);
      const ground: Rect[] = [
        { x: by.plinth, z: door.z + 0.3, hw: by.plinthW / 2, hd: 0.08, what: "plinth" },
        { x: by.notice, z: door.z + 0.3, hw: 0.15, hd: 0.015, what: "notice" },
        // The street lamps at the block's corners, which are the plot's.
        { x: -1.38, z: 1.38, hw: 0.022, hd: 0.022, what: "lamp" },
        { x: 1.38, z: 1.38, hw: 0.022, hd: 0.022, what: "lamp" },
        // A short-staffed tower's queue at the door.
        ...[0, 1, 2, 3].map((i) => ({
          x: by.queue - 0.03 + i * 0.02,
          z: door.z + 0.45 + i * 0.16,
          hw: 0.055,
          hd: 0.055,
          what: "queue",
        })),
        // The lobby's columns and the plates' front edges over the ground floor.
        ...platesFor(shape, 0, 1)
          .filter((p) => p.w >= 0.7)
          .flatMap((p) =>
            [-1, 1].map((sx) => ({
              x: p.x + sx * (p.w / 2 - 0.12 - p.corner * 0.25),
              z: p.z + p.d / 2 - 0.12 - p.corner * 0.25,
              hw: 0.055,
              hd: 0.055,
              what: "column",
            })),
          ),
      ];
      for (const stall of stalls) {
        const where = `${shape} stall ${stall.x.toFixed(2)}`;
        // Inside the plot, and its tail on the plot's paving.
        expect(Math.abs(stall.x) + stall.hw, where).toBeLessThanOrEqual(1.43);
        expect(stall.z + stall.hd, where).toBeLessThanOrEqual(1.5);
        // Nose to the door: in front of its face, and within 0.75 of the door's middle.
        const nose = stall.z - stall.hd;
        expect(nose - face, where).toBeGreaterThan(0.1);
        expect(nose - face, where).toBeLessThanOrEqual(0.22 + 1e-9);
        expect(Math.hypot(stall.x - door.x, nose - door.z), where).toBeLessThan(0.75);
        for (const thing of ground) expect(apart(stall, thing, 0.03), `${where} ${thing.what}`).toBe(true);
        for (const other of stalls) if (other !== stall) expect(apart(stall, other, 0.03), where).toBe(true);
      }
      // A door the box can reach from every stall: two each side of the way in.
      expect(spots.filter((p) => p.x < door.x)).toHaveLength(2);
    }
    // On the grid, every tower that orders out has them on its own plot, facing its door.
    for (const name of NAMES) {
      const state = fixture(name);
      for (const towerId of outTowers(state)) {
        const plot = plotOf(state, towerId);
        const front = plotFront(plot, plot.entrance);
        const h = approachHeading(plot);
        const stalls = stallsFor(plot, state.towers[towerId]?.shape ?? "");
        stalls.forEach((stall, i) => {
          expect(stall.x).toBeGreaterThanOrEqual(plot.x - 0.5);
          expect(stall.x).toBeLessThanOrEqual(plot.x + plot.w - 0.5);
          expect(stall.y).toBeGreaterThanOrEqual(plot.y - 0.5);
          expect(stall.y).toBeLessThanOrEqual(plot.y + plot.h - 0.5);
          expect({ x: stall.dx, y: stall.dy }).toEqual({ x: -front.x + 0, y: -front.y + 0 });
          const prev = stalls[i - 1];
          if (prev) expect(stall.x * h.x + stall.y * h.y).toBeLessThan(prev.x * h.x + prev.y * h.y);
        });
      }
    }
  });

  it("lays the way into each stall: the road to the turn-in, a quarter turn listed as a bend, straight up into the stall", () => {
    for (const name of NAMES) {
      const state = fixture(name);
      const layout = layoutOf(state) as TownLayout;
      for (const towerId of outTowers(state)) {
        const road = towerTrack(layout, state, towerId);
        road.stalls.forEach((stall, i) => {
          const where = `${name} ${towerId} stall ${i}`;
          const track = stallTrackFor(road, i);
          // The turn-in is on the straight in front of the tower, after the last corner.
          const corner = road.bends.find((b) => b.to > track.turnAt - 0.3 && b.from < track.turnAt);
          expect(corner, where).toBeUndefined();
          expect(track.bends[track.bends.length - 1], where).toEqual({
            from: track.turnAt,
            to: track.climbAt,
          });
          expect(track.lap).toBe(0);
          const ride = {
            side: LANE,
            waiting: false,
            shown: true,
            s: 0,
            from: "pizzeria",
            called: true,
            stall: i,
          } as Ride;
          // The road part is the tower's road, in the lane.
          // (Its heading is read a tenth of a cell either side, so the last tenth starts to turn.)
          for (let s = 0; s < track.turnAt - 0.1; s += 0.37) {
            ride.s = s;
            const a = ridePlace(ride, track, false) as RidePlace;
            const b = ridePlace(ride, road, false) as RidePlace;
            expect(Math.hypot(a.x - b.x, a.y - b.y), where).toBeLessThan(1e-9);
          }
          // It stands in its stall, facing the door, up on the forecourt.
          ride.s = track.standAt;
          const at = ridePlace(ride, track, false) as RidePlace;
          expect(at.x, where).toBeCloseTo(stall.x, 9);
          expect(at.y, where).toBeCloseTo(stall.y, 9);
          expect(at.dx, where).toBeCloseTo(stall.dx, 9);
          expect(at.dy, where).toBeCloseTo(stall.dy, 9);
          expect(at.up).toBe(1);
          // It crosses the kerb, the plot's front edge, as the turn ends, and climbs as it does.
          ride.s = track.climbAt;
          const kerb = ridePlace(ride, track, false) as RidePlace;
          const plot = plotOf(state, towerId);
          const front = plotFront(plot, plot.entrance);
          const out = (kerb.x - (plot.x + 1)) * front.x + (kerb.y - (plot.y + 1)) * front.y;
          // (The turn is drawn with straight pieces, so its end is a centimetre out.)
          expect(Math.abs(out - 1.5), where).toBeLessThan(0.02);
          // Still on the road until its front wheel reaches the ramp, then nose up as it climbs.
          ride.s = track.climbAt - RAMP - WHEELBASE / 2 - 0.001;
          expect((ridePlace(ride, track, false) as RidePlace).up).toBe(0);
          ride.s = track.climbAt;
          expect((ridePlace(ride, track, false) as RidePlace).nose).toBeGreaterThan(0);
          ride.s = track.climbAt + WHEELBASE / 2 + 0.001;
          expect(ridePlace(ride, track, false) as RidePlace).toMatchObject({ up: 1, nose: 0 });
          // On the ground the turn has a radius of 0.3: a quarter of a circle 0.47 long.
          let ground = 0;
          ride.s = track.turnAt;
          let before = ridePlace(ride, track, false) as RidePlace;
          for (let s = track.turnAt + 0.01; s <= track.climbAt + 1e-9; s += 0.01) {
            ride.s = s;
            const now = ridePlace(ride, track, false) as RidePlace;
            ground += Math.hypot(now.x - before.x, now.y - before.y);
            before = now;
          }
          // (Its lane is set off from a heading read over a tenth of a cell, so the ends of the turn
          // are a little wider.)
          expect(ground, where).toBeGreaterThan(0.3 * (Math.PI / 2) * 0.97);
          expect(ground, where).toBeLessThan(0.3 * (Math.PI / 2) * 1.05);
        });
      }
    }
  });

  type Ending = "together" | "staggered" | "before arrival";
  /** When call number `i` of `n` ends, in milliseconds. */
  const endAt = (ending: Ending, i: number): number =>
    ending === "together" ? 9000 : ending === "staggered" ? 5000 + i * 800 : 300 + i * 50;

  /**
   * A burst of `n` calls to one tower, all starting at once and ending as `ending` says, at `fps`
   * frames a second, measured frame by frame.
   */
  function burst(name: string, towerId: string, fps: number, n: number, ending: Ending) {
    const state = fixture(name);
    state.calls = {};
    const layout = layoutOf(state) as TownLayout;
    const trackFor = tracksOf(layout, state);
    const road = trackFor(towerId);
    const ids = Array.from({ length: n }, (_, i) => `c${i}`);
    for (const id of ids) state.calls[id] = liveCall(id, towerId);
    const rides = new Map<string, Ride>();
    stepRides(rides, state, trackFor);
    const dt = 1 / fps;
    let now = 0;
    let leftAt: Dispatch = {};
    let pulses: Pulses = {};
    const frames: ProbeFrame[] = [];
    const last = new Map<
      string,
      { x: number; y: number; dx: number; dy: number; v: number; riding: boolean }
    >();
    const boxAt = new Map<string, { frame: number; progress: number }>();
    const r = {
      receipts: [] as string[],
      departures: [] as number[],
      launches: [] as number[],
      crossings: 0,
      offPlace: 0,
      contactMisses: [] as string[],
      longestStill: 0,
      hardest: 0,
      longest: 0,
      sharpest: 0,
      orderFaults: 0,
      offStall: 0,
      mostAtTower: 0,
    };
    const still = new Map<string, number>();
    const ended = new Set<string>();
    for (let frame = 0; frame < 90 * fps && (rides.size > 0 || ended.size < n); frame++) {
      now += dt * 1000;
      ids.forEach((id, i) => {
        if (ended.has(id) || now < endAt(ending, i)) return;
        ended.add(id);
        delete state.calls[id];
        state.recentCalls.push({ callId: id, pizzas: 1 + (i % 3) } as WorldState["recentCalls"][number]);
        stepRides(rides, state, trackFor);
      });
      const waitingBefore = new Map([...rides.values()].map((x) => [x.callId, x.waiting]));
      const moved = advanceRides(rides, trackFor, dt, now, leftAt);
      leftAt = moved.leftAt;
      for (const t of moved.contacts) pulses = { ...pulses, [t]: now };
      // The count and the glow fall on the frame the box gets to the door: the frame after the last
      // one it was drawn on its way, with nothing drawn now.
      for (const receipt of moved.receipts) {
        r.receipts.push(receipt.callId);
        const seen = boxAt.get(receipt.callId);
        if (!seen || seen.frame !== frame - 1 || seen.progress < 0.9 || seen.progress >= 1)
          r.contactMisses.push(`${receipt.callId} box ${JSON.stringify(seen)} at ${frame}`);
        if (doorPulse(pulses, towerId, now) !== 1) r.contactMisses.push(`${receipt.callId} no pulse`);
      }
      const drawn: ProbeRide[] = [];
      const places: Array<{ id: string; at: RidePlace }> = [];
      let atTower = 0;
      for (const ride of rides.values()) {
        if (waitingBefore.get(ride.callId) && !ride.waiting) r.departures.push(ride.stall as number);
        if (ride.handFrom === now) r.launches.push(now);
        if (ride.stall !== null && !ride.waiting) atTower++;
        const track = trackOfRide(ride, trackFor);
        const d = drawnRide(ride, track, now, false);
        if (!d) {
          last.delete(ride.callId);
          continue;
        }
        const at = d.place;
        places.push({ id: ride.callId, at });
        drawn.push({
          id: ride.callId,
          x: at.x,
          y: at.y,
          dx: at.dx,
          dy: at.dy,
          alpha: d.alpha,
          phase: ride.waiting ? "line" : ride.fadeFrom !== null ? "going" : ride.parked ? "parked" : "riding",
          lane: d.riding && inLane(ride, track, at),
        });
        const box = boxPlace(ride, at, track, now, false);
        if (box && box.progress > 0) boxAt.set(ride.callId, { frame, progress: box.progress });
        // Standing still only in the line or in its stall.
        if (!ride.waiting && !ride.parked && ride.v === 0) {
          still.set(ride.callId, (still.get(ride.callId) ?? 0) + 1);
          r.longestStill = Math.max(r.longestStill, (still.get(ride.callId) ?? 0) * dt);
        } else still.delete(ride.callId);
        // In its stall it stands where the stall is (rolling on by ROLL at most as it goes).
        if (ride.parked && isStallTrack(track)) {
          const stall = track.stall;
          const off = Math.hypot(at.x - stall.x, at.y - stall.y);
          if (off > (ride.fadeFrom !== null ? ROLL : 0) + 1e-6) r.offStall++;
        }
        const before = last.get(ride.callId);
        if (before) {
          r.longest = Math.max(r.longest, Math.hypot(at.x - before.x, at.y - before.y));
          r.sharpest = Math.max(
            r.sharpest,
            Math.acos(Math.min(1, Math.max(-1, at.dx * before.dx + at.dy * before.dy))),
          );
          if (before.riding && d.riding) r.hardest = Math.max(r.hardest, Math.abs(before.v - ride.v));
          // No step crosses another scooter: the box halfway along it meets none of theirs.
          const mid = { x: (at.x + before.x) / 2, y: (at.y + before.y) / 2, dx: at.dx, dy: at.dy };
          for (const other of rides.values()) {
            if (other === ride) continue;
            const o = drawnRide(other, trackOfRide(other, trackFor), now, false);
            if (o && boxesMeet(mid, o.place, 0)) r.crossings++;
          }
        }
        last.set(ride.callId, { x: at.x, y: at.y, dx: at.dx, dy: at.dy, v: ride.v, riding: d.riding });
      }
      r.mostAtTower = Math.max(r.mostAtTower, atTower);
      // Scooters still on their way to the tower got their stalls in the order they left, the
      // further along first: none has to pass another to reach its stall.
      const coming = [...rides.values()]
        .filter((x) => !x.waiting && !x.parked && x.stall !== null)
        .sort((a, b) => (a.joined ?? 0) - (b.joined ?? 0));
      for (let i = 1; i < coming.length; i++)
        if (((coming[i] as Ride).stall ?? -1) <= ((coming[i - 1] as Ride).stall ?? -1)) r.orderFaults++;
      frames.push({ t: now, rides: drawn });
    }
    return { ...r, probe: readProbe(frames), left: rides.size, road };
  }

  it.each(NAMES.flatMap((name) => [60, 30].map((fps) => [name, fps] as const)))(
    "hands over cleanly at every tower of %s, at %i frames a second: no overlap, no pass, furthest first, the count on the box's frame",
    (name, fps) => {
      const state = fixture(name);
      for (const towerId of outTowers(state))
        for (const n of [1, 4, 7, 12])
          for (const ending of ["together", "staggered", "before arrival"] as const) {
            const where = `${name} ${towerId} ${n} ${ending} ${fps}`;
            const r = burst(name, towerId, fps, n, ending);
            expect(r.probe.overlaps, where).toEqual([]);
            expect(r.probe.passes, where).toEqual([]);
            expect(r.probe.blinks, where).toEqual([]);
            expect(r.probe.pops, where).toEqual([]);
            expect(r.crossings, where).toBe(0);
            expect(r.orderFaults, where).toBe(0);
            expect(r.offStall, where).toBe(0);
            expect(r.contactMisses, where).toEqual([]);
            // Furthest first: the first four to leave take the stalls in order.
            expect(r.departures.slice(0, 4), where).toEqual([0, 1, 2, 3].slice(0, Math.min(4, n)));
            expect(r.mostAtTower, where).toBeLessThanOrEqual(4);
            // Every call handed over once, and every scooter gone.
            expect([...r.receipts].sort(), where).toEqual(
              Array.from({ length: n }, (_, i) => `c${i}`).sort(),
            );
            expect(r.left, where).toBe(0);
            // Boxes go in one at a time at a tower.
            for (let i = 1; i < r.launches.length; i++)
              expect((r.launches[i] as number) - (r.launches[i - 1] as number), where).toBeGreaterThanOrEqual(
                LAUNCH_GAP_MS - 1e-6,
              );
            // Nothing stands still on the road: a moment behind one turning in at most.
            expect(r.longestStill, where).toBeLessThanOrEqual(0.25);
            // The speed, step and turn limits of any ride.
            expect(r.hardest, where).toBeLessThanOrEqual(BRAKING / fps + 1e-6);
            expect(r.longest, where).toBeLessThan(SCOOTER_SPEED / fps + 0.06 * (60 / fps));
            expect(r.sharpest, where).toBeLessThan(0.27 * (60 / fps));
          }
    },
    // Every tower of a whole town, four burst sizes and three endings: about 25 s beside the suite.
    120_000,
  );
});

describe("a tower that cooks its own", () => {
  const SHAPES = ["slab", "garage", "campus", "wedge", "arcade", "lab", "depot", "block"];
  const liveCall = (callId: string, towerId: string, state: "queued" | "running"): LiveCall => ({
    callId,
    roundId: "r1",
    towerId,
    agentId: null,
    providerId: "ollama",
    model: "m",
    purpose: "draft",
    state,
    waitReason: state === "queued" ? "local_queue" : null,
    cached: false,
    queuedAt: 0,
    startedAt: 0,
  });
  const world = () => {
    const state = fixture("first-round");
    state.calls = {};
    // Found and answering: before that Ollama is a building site, and cooks nothing.
    for (const tower of Object.values(state.towers)) {
      tower.status = "open";
      tower.totals.calls = 1;
    }
    const layout = layoutOf(state) as TownLayout;
    const trackFor = tracksOf(layout, state);
    const plot = Object.values(state.plots).find((p) => p.ownerId === "ollama") as Plot;
    return { state, layout, trackFor, plot };
  };
  const on = (plot: Plot, p: GridPoint): boolean =>
    p.x >= plot.x - 0.5 &&
    p.x <= plot.x + plot.w - 0.5 &&
    p.y >= plot.y - 0.5 &&
    p.y <= plot.y + plot.h - 0.5;

  it("is the local model's tower and no other", () => {
    const { state } = world();
    expect(state.towerOrder.filter((id) => cooksItsOwn(state.towers[id]))).toEqual(["ollama"]);
    const scene = townScene(state);
    expect(scene.towers.filter((t) => t.kitchen !== null).map((t) => t.towerId)).toEqual(["ollama"]);
  });

  it("has its ramp beside the front door of every tower site, on the side away from the road cell the tower is known by", () => {
    for (const name of ["first-round", "season-one", "cloud-towers"]) {
      const state = fixture(name);
      const layout = layoutOf(state) as TownLayout;
      for (const plot of Object.values(state.plots).filter((p) => p.kind === "tower")) {
        const front = plotFront(plot, plot.entrance);
        for (const shape of SHAPES) {
          const drive = kitchenDrive(layout, plot, shape) as Drive;
          const where = `${name} ${plot.plotId} ${shape}`;
          expect(drive, where).not.toBeNull();
          // Straight out of the front of the plot, onto the road that front faces.
          expect({ x: drive.dx, y: drive.dy }, where).toEqual(front);
          expect(isRoadCell(layout, drive.gate.x, drive.gate.y), where).toBe(true);
          expect(drive.cells, where).toEqual([]);
          expect(on(plot, drive.start), where).toBe(true);
          // It comes up `KITCHEN_DEPTH` inside the plot's front edge.
          const out = (drive.gate.x - drive.start.x) * front.x + (drive.gate.y - drive.start.y) * front.y;
          expect(out, where).toBeCloseTo(0.5 + KITCHEN_DEPTH, 9);
          // One cell to one side of the middle of the front, and the bays are towards the middle.
          const middle = { x: plot.x + (plot.w - 1) / 2, y: plot.y + (plot.h - 1) / 2 };
          const across = (p: GridPoint): number => (p.x - middle.x) * front.y - (p.y - middle.y) * front.x;
          const side = kitchenSide(plot, shape);
          expect(across(drive.gate), where).toBeCloseTo(side, 9);
          expect(
            across({ x: middle.x + drive.inward.x, y: middle.y + drive.inward.y }) * side,
            where,
          ).toBeLessThan(0);
          // Not in front of the road cell the scooters hand over at, a campus apart: its door is in its left wing.
          if (shape !== "campus")
            expect(drive.gate.x !== plot.entrance.x || drive.gate.y !== plot.entrance.y, where).toBe(true);
          else expect(side, where).toBe(1);
        }
      }
    }
  });

  it("sends its scooters from its own kitchen: a short road to its door, and never the pizzeria's", () => {
    const { state, layout, trackFor, plot } = world();
    const route = deliveryRoute(layout, state, "ollama");
    const drive = kitchenDriveFor(layout, state, "ollama") as Drive;
    expect(route.drive).toEqual([drive.start]);
    expect(route.path[0]).toEqual(drive.gate);
    expect(route.path[route.path.length - 1]).toEqual(plot.entrance);
    // The door is a cell or two along the same road.
    expect(route.path.length).toBeGreaterThan(1);
    expect(route.path.length).toBeLessThanOrEqual(3);
    // A tower that orders out has no kitchen, and the town needs no pizzeria for one that has.
    expect(kitchenDriveFor(layout, state, "claude")).toBeNull();
    const bare = fixture("first-round");
    for (const p of Object.values(bare.plots)) if (p.kind === "pizzeria") delete bare.plots[p.plotId];
    expect(deliveryRoute(layout, bare, "ollama")).toEqual(route);
    expect(deliveryRoute(layout, bare, "claude")).toEqual({ drive: [], path: [], loop: [] });

    const track = trackFor("ollama");
    const pizzeria = Object.values(state.plots).find((p) => p.kind === "pizzeria") as Plot;
    expect(track.lap).toBeGreaterThan(0);
    // It waits just inside the kerb, and the whole way to the door is shorter than the pizzeria's drive alone.
    expect(track.stopAt).toBeGreaterThan(0);
    expect(track.kerbAt).toBeCloseTo(KITCHEN_DEPTH, 9);
    expect(track.doorAt).toBeLessThan(4);
    expect(track.doorAt).toBeLessThan(trackFor("claude").kerbAt + 4);
    for (let s = 0; s <= track.doorAt + track.lap; s += 0.05) {
      const p = pointOnTrack(track, s);
      // Its own plot, then the road: nowhere near the pizzeria.
      expect(isRoadCell(layout, Math.round(p.x), Math.round(p.y)) || on(plot, p), `${s}`).toBe(true);
      expect(Math.hypot(p.x - (pizzeria.x + 0.5), p.y - (pizzeria.y + 0.5))).toBeGreaterThan(3);
    }
    // The nose turns a little at a time, out of the ramp too.
    let before = pointOnTrack(track, 0);
    let sharpest = 0;
    for (let s = 0.02; s < track.doorAt + track.lap; s += 0.02) {
      const now = pointOnTrack(track, s);
      sharpest = Math.max(
        sharpest,
        Math.acos(Math.min(1, Math.max(-1, now.dx * before.dx + now.dy * before.dy))),
      );
      before = now;
    }
    expect(sharpest).toBeLessThan(0.12);
  });

  it("sends no scooters: its pizzas go up from its own kitchen and count when each call ends", () => {
    const { state, trackFor } = world();
    const rides = new Map<string, Ride>();
    state.calls = {
      p1: liveCall("p1", "claude", "running"),
      k1: liveCall("k1", "ollama", "running"),
      k2: liveCall("k2", "ollama", "queued"),
    };
    stepRides(rides, state, trackFor);
    let leftAt: Dispatch = {};
    let now = 0;
    let kitchenDrawn = 0;
    const receipts: string[] = [];
    for (let i = 0; i < 600; i++) {
      now += 1000 / 60;
      if (i === 120) {
        delete state.calls.k1;
        state.recentCalls.push({ callId: "k1", pizzas: 3 } as WorldState["recentCalls"][number]);
        stepRides(rides, state, trackFor);
      }
      const moved = advanceRides(rides, trackFor, 1 / 60, now, leftAt);
      leftAt = moved.leftAt;
      for (const r of moved.receipts) receipts.push(`${r.callId}:${r.pizzas}`);
      for (const ride of rides.values())
        if (ride.from === "kitchen" && drawnRide(ride, trackOfRide(ride, trackFor), now, false))
          kitchenDrawn++;
    }
    // Never a scooter from the kitchen, still or moving; the pizzeria's goes out as before.
    expect(kitchenDrawn).toBe(0);
    expect(rides.get("p1")?.waiting).toBe(false);
    // The kitchen's call counts on its plate the moment it ends.
    expect(receipts).toEqual(["k1:3"]);
    expect(rides.has("k1")).toBe(false);
    expect(Object.keys(leftAt)).toEqual(["pizzeria"]);
  });

  it("draws the portal on the plot, clear of the door and the columns, with a scooter's length of cover", () => {
    for (const shape of SHAPES)
      for (const floors of [1, 3, 6])
        for (const side of [1, -1] as const) {
          if (shape === "campus" && side === -1) continue;
          const where = `${shape} ${floors} ${side}`;
          const k = kitchenSpot(shape, floors, side);
          const box = kitchenBox(shape, floors, side);
          const plates = platesFor(shape, 0, floors);
          const front = plates[0] as (typeof plates)[number];
          // On the plot's paving, on its own side of the door.
          expect(box.z + box.d / 2, where).toBeLessThan(1.43);
          expect(Math.abs(box.x) + box.w / 2, where).toBeLessThanOrEqual(1.25 + 1e-9);
          expect(Math.abs(box.x - front.x) - box.w / 2, where).toBeGreaterThan(0.37);
          // A scooter comes up wholly under cover: 0.3 long, its middle `KITCHEN_DEPTH` in from the edge.
          const up = 1.5 - KITCHEN_DEPTH;
          expect(up - 0.15, where).toBeGreaterThanOrEqual(k.back - 1e-9);
          expect(up + 0.15, where).toBeLessThanOrEqual(k.mouth + 1e-9);
          // No lobby column stands in the ramp.
          for (const p of plates) {
            if (p.w < 0.7) continue;
            const cz = p.z + p.d / 2 - 0.12 - p.corner * 0.25;
            expect(cz + 0.055, where).toBeLessThanOrEqual(k.back + 1e-9);
          }
          // The flue stands on the portal, in front of every floor's edge, and ends above the roof.
          expect(k.flue.z, where).toBeGreaterThan(k.back);
          expect(k.flue.z, where).toBeLessThan(k.mouth);
          for (let s = 0; s < floors; s++)
            for (const p of platesFor(shape, s, floors))
              expect(k.flue.z - KITCHEN.flue, where).toBeGreaterThan(p.z + p.d / 2 + 0.025);
          expect(k.flue.y, where).toBeGreaterThan(roofY(floors) + 0.2);
          // The lift's core is nowhere near it.
          const core = coreFor(shape);
          expect(core.z + core.d / 2, where).toBeLessThan(k.back);
        }
  });

  it("is in the model: a flue above the roof on the door's side, and a lamp at the ramp's mouth", () => {
    const { state, layout, plot } = world();
    const things = buildThingsModel(state, layout);
    expect(things.kitchens.map((k) => k.towerId)).toEqual(["ollama"]);
    const k = things.kitchens[0] as (typeof things.kitchens)[number];
    const frame = things.towers.find((t) => t.spec.towerId === "ollama") as (typeof things.towers)[number];
    expect(k.flue.y).toBeGreaterThan(roofY(frame.spec.floors));
    expect(k.flue.y).toBeLessThan(frame.top);
    // Both are on the tower's own plot, on the side its door is on.
    const front = plotFront(plot, plot.entrance);
    for (const p of [k.flue, k.lamp]) {
      const g = worldToGrid(layout.size, p.x, p.z);
      const cell = { x: g.x - 0.5, y: g.y - 0.5 };
      expect(on(plot, cell)).toBe(true);
      const out = (cell.x - (plot.x + 1)) * front.x + (cell.y - (plot.y + 1)) * front.y;
      expect(out).toBeGreaterThan(1);
    }
    // The lamp is over the road end of the ramp the scooters use.
    const drive = kitchenDriveFor(layout, state, "ollama") as Drive;
    const start = gridToWorld(layout.size, drive.start.x + 0.5, drive.start.y + 0.5);
    expect(Math.hypot(k.lamp.x - start.x, k.lamp.z - start.z)).toBeLessThan(0.3);
    expect(k.dark).toBe(false);
    // A change of side is a change of model.
    const scene = townScene(state);
    const before = thingsKey(state, scene);
    const flipped = {
      ...scene,
      towers: scene.towers.map((t) =>
        t.kitchen ? { ...t, kitchen: { side: -t.kitchen.side as 1 | -1 } } : t,
      ),
    };
    expect(thingsKey(state, flipped)).not.toBe(before);
    // A tower without power has no light at its kitchen.
    (state.towers.ollama as NonNullable<typeof state.towers.ollama>).status = "power_cut";
    expect(buildThingsModel(state, layout).kitchens[0]?.dark).toBe(true);
  });
});

describe("orders, and what one delivery is", () => {
  const live = (callId: string, over: Partial<LiveCall>): LiveCall => ({
    callId,
    roundId: "r1",
    towerId: "claude",
    agentId: null,
    providerId: "mock",
    model: "m-1",
    purpose: "draft",
    state: "running",
    waitReason: null,
    cached: false,
    queuedAt: 1000,
    startedAt: 2000,
    ...over,
  });
  const finished = (callId: string, over: Partial<FinishedCall>): FinishedCall => ({
    callId,
    roundId: "r1",
    towerId: "claude",
    agentId: null,
    providerId: "mock",
    model: "m-1",
    purpose: "critique",
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0 },
    tokens: 5400,
    pizzas: 3,
    costUsd: null,
    equivCostUsd: null,
    durationMs: 8200,
    cached: false,
    finishedAt: 9000,
    ...over,
  });
  const world = (): WorldState => {
    const state = fixture("first-round");
    state.calls = {
      a: live("a", {}),
      b: live("b", { towerId: "mock", state: "queued", startedAt: null, waitReason: "rate_limit" }),
      c: live("c", { towerId: "ollama" }),
      d: live("d", { towerId: "ollama", state: "queued", startedAt: null, waitReason: "local_queue" }),
      e: live("e", { towerId: "ollama", state: "queued", startedAt: null, waitReason: "local_queue" }),
      hit: live("hit", { cached: true }),
      side: live("side", { towerId: null }),
    };
    state.recentCalls = [];
    return state;
  };

  it("counts the pizzeria's orders apart from a kitchen's", () => {
    const state = world();
    expect(deliveriesInFlight(state).map((d) => `${d.callId}:${d.from}`)).toEqual([
      "a:pizzeria",
      "b:pizzeria",
      "c:kitchen",
      "d:kitchen",
      "e:kitchen",
    ]);
    // Cooking is a call that is running; waiting is one still queued. The cache's answer is no order.
    expect(pizzeriaOrders(state)).toEqual({ cooking: 1, waiting: 1 });
    expect(kitchenOrders(state, "ollama")).toEqual({ cooking: 1, waiting: 2 });
    // A tower that orders out has no kitchen to count.
    expect(kitchenOrders(state, "claude")).toEqual({ cooking: 0, waiting: 0 });
    expect(kitchenOrders(state, "nobody")).toEqual({ cooking: 0, waiting: 0 });
    state.calls = {};
    expect(pizzeriaOrders(state)).toEqual({ cooking: 0, waiting: 0 });
  });

  it("says what a delivery is from its call: waiting, on the road, delivered", () => {
    const state = world();
    const agentId = state.towers.claude?.agentIds[0] as string;
    const name = state.agents[agentId]?.profile.name as string;
    expect(name).toBeTruthy();
    (state.calls.a as LiveCall).agentId = agentId;
    expect(deliveryFacts(state, "a")).toEqual({
      callId: "a",
      towerId: "claude",
      tower: state.towers.claude?.name,
      colour: state.towers.claude?.colour,
      agentId,
      agent: name,
      from: "pizzeria",
      purpose: "draft",
      label: "Drafting an idea",
      model: "m-1",
      roundId: "r1",
      stage: "riding",
      waitReason: null,
      queuedAt: 1000,
      startedAt: 2000,
      pizzas: null,
      tokens: null,
      durationMs: null,
    });
    const waiting = deliveryFacts(state, "d");
    expect(waiting?.stage).toBe("waiting");
    expect(waiting?.from).toBe("kitchen");
    expect(waiting?.waitReason).toBe("local_queue");
    expect(waiting?.agent).toBeNull();
    // Handed over: what arrived and how long it took, from the record of recent calls.
    delete state.calls.c;
    state.recentCalls.push(finished("c", { towerId: "ollama" }));
    const done = deliveryFacts(state, "c");
    expect(done?.stage).toBe("delivered");
    expect(done?.from).toBe("kitchen");
    expect(done?.label).toBe("Writing a critique");
    expect([done?.pizzas, done?.tokens, done?.durationMs]).toEqual([3, 5400, 8200]);
    expect(done?.waitReason).toBeNull();
    // No scooter went for the cache's answer or for a call no tower asked for; an unknown id is nothing.
    expect(deliveryFacts(state, "hit")).toBeNull();
    expect(deliveryFacts(state, "side")).toBeNull();
    expect(deliveryFacts(state, "nope")).toBeNull();
    state.recentCalls.push(finished("old", { cached: true }));
    expect(deliveryFacts(state, "old")).toBeNull();
  });

  it("gives a scooter its tower's colour when the tower cooked it, and knows one whose call left no record", () => {
    const state = world();
    const layout = layoutOf(state) as TownLayout;
    const trackFor = (towerId: string): DeliveryTrack => deliveryTrack(deliveryRoute(layout, state, towerId));
    expect(deliveriesInFlight(state).map((d) => d.colour)).toEqual([
      state.towers.claude?.colour,
      state.towers.mock?.colour,
      state.towers.ollama?.colour,
      state.towers.ollama?.colour,
      state.towers.ollama?.colour,
    ]);
    const rides = new Map<string, Ride>();
    stepRides(rides, state, trackFor);
    // The pizzeria's scooters are its own red: no house colour.
    expect(rides.get("a")?.colour).toBeNull();
    expect(rides.get("c")?.colour).toBe(state.towers.ollama?.colour);
    expect([...rides.values()].some((r) => r.lost)).toBe(false);
    // One finishes and one fails: both ride their last stretch, and only the first has a sheet.
    delete state.calls.a;
    state.recentCalls.push(finished("a", {}));
    delete state.calls.c;
    stepRides(rides, state, trackFor);
    expect(rides.get("a")).toMatchObject({ lost: false, pizzas: 3 });
    expect(rides.get("a")?.goal).not.toBeNull();
    expect(rides.get("c")).toMatchObject({ lost: true, pizzas: 0 });
    expect(rides.get("c")?.goal).not.toBeNull();
    expect(deliveryFacts(state, "c")).toBeNull();
    expect(deliveryFacts(state, "a")?.stage).toBe("delivered");
  });

  it("gives a delivery an address, and keeps it out of the list of things", () => {
    const state = world();
    const id = `${DELIVERY_PREFIX}c`;
    const thing = findTownThing(state, id);
    expect(thing).toEqual({
      kind: "delivery",
      id,
      refId: "c",
      name: state.towers.ollama?.name,
      group: "places",
      markId: "plot-tower-ollama",
      link: `#/town/${encodeURIComponent(id)}`,
    });
    // Scooters come and go: the list is of what stays.
    expect(townThings(state).some((t) => t.kind === "delivery")).toBe(false);
    expect(findTownThing(state, `${DELIVERY_PREFIX}hit`)).toBeNull();
    expect(findTownThing(state, `${DELIVERY_PREFIX}gone`)).toBeNull();
    // Everything else is found as before.
    expect(findTownThing(state, "ollama")?.kind).toBe("tower");
  });
});

describe("a scooter under the pointer, and the view of its road", () => {
  const FOV = 30;
  const VIEW = 800;
  const scooter = (id: string, x: number, z: number, more: Partial<MovingTarget> = {}): MovingTarget => ({
    id,
    x,
    y: 0,
    z,
    dx: 1,
    dz: 0,
    speed: 0,
    ...more,
  });
  /** A ray from an eye to a point at a scooter's height. */
  const from = (eye: { x: number; y: number; z: number }) => (x: number, z: number) => ({
    x: x - eye.x,
    y: MOVING_HALF - eye.y,
    z: z - eye.z,
  });
  const near = { x: 0, y: 2, z: 2 };
  const far = { x: 0, y: 60, z: 60 };

  it("says where a ray enters and leaves a box", () => {
    const min = { x: -1, y: 0, z: -1 };
    const max = { x: 1, y: 2, z: 1 };
    const down = { x: 0, y: -1, z: 0 };
    const through = rayBoxSpan({ x: 0, y: 10, z: 0 }, down, min, max);
    expect(through?.near).toBeCloseTo(8, 6);
    expect(through?.far).toBeCloseTo(10, 6);
    // From inside, it came in behind the eye; where it enters is here.
    const inside = rayBoxSpan({ x: 0, y: 1, z: 0 }, down, min, max);
    expect(inside?.near).toBeLessThan(0);
    expect(inside?.far).toBeCloseTo(1, 6);
    expect(rayBox({ x: 0, y: 1, z: 0 }, down, min, max)).toBe(0);
    expect(rayBoxSpan({ x: 5, y: 10, z: 0 }, down, min, max)).toBeNull();
    expect(rayBoxSpan({ x: 0, y: 10, z: 0 }, { x: 0, y: 1, z: 0 }, min, max)).toBeNull();
  });

  it("is picked on its body close up, and not a body's width to the side", () => {
    const aim = from(near);
    const s = scooter("s", 0, 0);
    expect(pickMoving(near, aim(0, 0), [s], FOV, VIEW)?.id).toBe("s");
    expect(pickMoving(near, aim(MOVING_HALF * 0.8, 0), [s], FOV, VIEW)?.id).toBe("s");
    expect(pickMoving(near, aim(MOVING_HALF * 2, 0), [s], FOV, VIEW)).toBeNull();
    // Behind the eye is not under the pointer.
    expect(pickMoving(near, { x: 0, y: 0, z: 1 }, [s], FOV, VIEW)).toBeNull();
    expect(pickMoving(near, { x: 0, y: 0, z: 0 }, [s], FOV, VIEW)).toBeNull();
  });

  it("is a target of the guideline's size when it is drawn a few pixels long", () => {
    const aim = from(far);
    const s = scooter("s", 0, 0);
    const distance = Math.hypot(far.y - MOVING_HALF, far.z);
    const pixel = (2 * Math.tan((FOV * Math.PI) / 360) * distance) / VIEW;
    // The scooter itself is under six pixels across from here.
    expect((MOVING_HALF * 2) / pixel).toBeLessThan(6);
    // Half the guideline's size to either side still finds it; a little more does not.
    const half = (MIN_TARGET_PX / 2) * pixel;
    expect(pickMoving(far, aim(half * 0.9, 0), [s], FOV, VIEW)?.id).toBe("s");
    expect(pickMoving(far, aim(-half * 0.9, 0), [s], FOV, VIEW)?.id).toBe("s");
    expect(pickMoving(far, aim(half * 1.2, 0), [s], FOV, VIEW)).toBeNull();
    // On a taller screen the same world distance is more pixels, so the reach in the world is less.
    expect(pickMoving(far, aim(half * 0.9, 0), [s], FOV, VIEW * 2)).toBeNull();
  });

  it("is picked where it was a moment ago, by a tail as long as its speed and no longer than the most", () => {
    const aim = from(near);
    const riding = scooter("s", 0, 0, { speed: 2 });
    const tail = 2 * TAIL_SECONDS;
    expect(pickMoving(near, aim(-tail + 0.05, 0), [riding], FOV, VIEW)?.id).toBe("s");
    // Never ahead of it, and not past the tail's end.
    expect(pickMoving(near, aim(tail - 0.05, 0), [riding], FOV, VIEW)).toBeNull();
    expect(pickMoving(near, aim(-tail - MOVING_HALF * 2, 0), [riding], FOV, VIEW)).toBeNull();
    // One that stands has no tail.
    expect(pickMoving(near, aim(-tail + 0.05, 0), [scooter("s", 0, 0)], FOV, VIEW)).toBeNull();
    // A fast one's tail stops at the most.
    const fast = scooter("s", 0, 0, { speed: 40 });
    expect(pickMoving(near, aim(-TAIL_MOST + 0.05, 0), [fast], FOV, VIEW)?.id).toBe("s");
    expect(pickMoving(near, aim(-TAIL_MOST - MOVING_HALF * 2, 0), [fast], FOV, VIEW)).toBeNull();
    // The tail lies along the way it goes.
    const south = scooter("s", 0, 0, { speed: 2, dx: 0, dz: 1 });
    expect(pickMoving(near, aim(0, -tail + 0.05), [south], FOV, VIEW)?.id).toBe("s");
    expect(pickMoving(near, aim(-tail + 0.05, 0), [south], FOV, VIEW)).toBeNull();
  });

  it("takes the nearer of two to the pointer", () => {
    const aim = from(near);
    const pair = [scooter("a", 0, 0), scooter("b", 0.25, 0)];
    expect(pickMoving(near, aim(0.2, 0), pair, FOV, VIEW)?.id).toBe("b");
    expect(pickMoving(near, aim(0.04, 0), pair, FOV, VIEW)?.id).toBe("a");
    expect(pickMoving(near, aim(0.2, 0), [], FOV, VIEW)).toBeNull();
  });

  it("is not picked through a tower, and is picked in a bay on its tower's own plot", () => {
    const eye = { x: 0, y: 2, z: 10 };
    const aim = from(eye);
    const s = scooter("s", 0, 0);
    const between = boxProxy("tower", 0, 5, 2, 2, 3);
    expect(pickMoving(eye, aim(0, 0), [s], FOV, VIEW, [between])).toBeNull();
    // A box to one side is not in the way.
    expect(pickMoving(eye, aim(0, 0), [s], FOV, VIEW, [boxProxy("tower", 4, 5, 2, 2, 3)])?.id).toBe("s");
    // Its own plot's box holds it: the ray is still inside when it reaches the scooter.
    expect(pickMoving(eye, aim(0, 0), [s], FOV, VIEW, [boxProxy("plot", 0, 0, 3, 3, 3)])?.id).toBe("s");
  });

  it("turns that road into a view in the world that holds the scooter and every cell it will cross", () => {
    const state = fixture("first-round");
    const layout = layoutOf(state) as TownLayout;
    const inView = (v: { x: number; z: number; w: number; d: number }, p: { x: number; z: number }) =>
      Math.abs(p.x - v.x) <= v.w / 2 + 1e-9 && Math.abs(p.z - v.z) <= v.d / 2 + 1e-9;
    for (const towerId of state.towerOrder) {
      const track = deliveryTrack(deliveryRoute(layout, state, towerId));
      if (track.points.length === 0) continue;
      const whole = roadView(layout.size, track, null);
      if (!whole) throw new Error(towerId);
      // Every cell of its road, whole: the middle of each and half a cell round it.
      for (const p of track.points) {
        const c = cellCentre(layout.size, p.x, p.y);
        expect(inView(whole, c), towerId).toBe(true);
        expect(inView(whole, { x: c.x + 0.5, z: c.z + 0.5 }), towerId).toBe(true);
        expect(inView(whole, { x: c.x - 0.5, z: c.z - 0.5 }), towerId).toBe(true);
      }
      expect(whole.radius, towerId).toBe(Math.max(whole.w, whole.d) / 2);
      // From where a scooter is drawn, part of the way: it is in the view, and the view is no bigger.
      const door = track.at.findIndex((s) => s >= track.doorAt - 1e-9);
      const at = track.points[Math.floor(door / 2)] as GridPoint;
      const spot = cellCentre(layout.size, at.x, at.y);
      const later = roadView(layout.size, track, spot);
      if (!later) throw new Error(towerId);
      expect(inView(later, spot), towerId).toBe(true);
      expect(later.w * later.d, towerId).toBeLessThanOrEqual(whole.w * whole.d);
    }
    expect(roadView(layout.size, deliveryTrack({ drive: [], path: [], loop: [] }), null)).toBeNull();
  });

  it("frames the road it has still to ride: all of it before it sets out, less as it goes, the ring to the end", () => {
    const state = fixture("first-round");
    const layout = layoutOf(state) as TownLayout;
    const holds = (b: CellBounds, p: GridPoint): boolean =>
      p.x >= b.minX && p.x <= b.maxX && p.y >= b.minY && p.y <= b.maxY;
    const area = (b: CellBounds): number => (b.maxX - b.minX) * (b.maxY - b.minY);
    for (const towerId of state.towerOrder) {
      const track = deliveryTrack(deliveryRoute(layout, state, towerId));
      if (track.points.length === 0) continue;
      const whole = roadAhead(track, null) as CellBounds;
      for (const p of track.points) expect(holds(whole, p), towerId).toBe(true);
      const door = track.at.findIndex((s) => s >= track.doorAt - 1e-9);
      // Part of the way to the door: what is behind it need not be in view, what is ahead is.
      const index = Math.floor(door / 2);
      const at = track.points[index] as GridPoint;
      const later = roadAhead(track, at) as CellBounds;
      expect(holds(later, at), towerId).toBe(true);
      for (const p of track.points.slice(index)) expect(holds(later, p), towerId).toBe(true);
      expect(area(later), towerId).toBeLessThanOrEqual(area(whole));
      // Lapping: the block it rides round, the same from anywhere on the ring.
      const ring = roadAhead(track, track.points[door] as GridPoint) as CellBounds;
      for (const p of track.points.slice(door)) {
        expect(roadAhead(track, p), towerId).toEqual(ring);
      }
      expect(area(ring), towerId).toBeLessThanOrEqual(area(later));
      // Off the track (in its lane, half a cell out), the scooter itself is still in the frame.
      const lane = { x: at.x + 0.4, y: at.y - 0.4 };
      expect(holds(roadAhead(track, lane) as CellBounds, lane), towerId).toBe(true);
    }
    // A tower that orders out has more road than one that cooks its own.
    const out = state.towerOrder.find((id) => !cooksItsOwn(state.towers[id])) as string;
    const far = roadAhead(deliveryTrack(deliveryRoute(layout, state, out)), null) as CellBounds;
    const home = roadAhead(deliveryTrack(deliveryRoute(layout, state, "ollama")), null) as CellBounds;
    expect(area(home)).toBeLessThan(area(far));
    expect(roadAhead(deliveryTrack({ drive: [], path: [], loop: [] }), null)).toBeNull();
  });
});

describe("the districts' names", () => {
  const overlap = (a: Box, b: Box): boolean =>
    a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

  it("names every named district of an open ring but downtown, once, clear of each other", () => {
    let named = 0;
    for (const name of Object.keys(FIXTURES)) {
      const state = fixture(name);
      const layout = layoutOf(state);
      if (!layout) throw new Error("no town");
      const rings = townScene(state).rings;
      const names = districtNames(state, layout, rings);
      const expected = Object.values(state.town.districts)
        .filter((d) => d.id !== "downtown" && rings.includes(d.ring))
        .map((d) => d.id)
        .sort();
      expect(names.map((n) => n.id).sort(), name).toEqual(expected);
      for (const n of names) expect(n.name).toBe(state.town.districts[n.id]?.name);
      const boxes = names.map((n) => {
        const s = mapNameSize(n.name);
        return { x: n.x - s.w / 2, y: n.y - s.h / 2, w: s.w, h: s.h };
      });
      for (let i = 0; i < boxes.length; i++)
        for (let j = i + 1; j < boxes.length; j++)
          expect(
            overlap(boxes[i] as Box, boxes[j] as Box),
            `${name}: ${names[i]?.name} and ${names[j]?.name}`,
          ).toBe(false);
      named += names.length;
    }
    expect(named).toBeGreaterThan(0);
  });

  it("lies in the 3D town where the flat map puts it, and is placed again only when its inputs change", () => {
    const state = fixture("season-one");
    const layout = layoutOf(state);
    if (!layout) throw new Error("no town");
    const rings = townScene(state).rings;
    const flat = districtNames(state, layout, rings);
    const spots = districtSpots(state, layout, rings);
    expect(spots.map((s) => s.id)).toEqual(flat.map((f) => f.id));
    spots.forEach((s, i) => {
      const at = gridToWorld(layout.size, flat[i]?.x ?? 0, flat[i]?.y ?? 0);
      expect(s.x).toBeCloseTo(at.x, 9);
      expect(s.z).toBeCloseTo(at.z, 9);
    });
    const key = districtsKey(state, rings);
    expect(districtsKey(fixture("season-one"), rings)).toBe(key);
    const renamed = fixture("season-one");
    const first = Object.values(renamed.town.districts)[0];
    if (!first) throw new Error("no district");
    first.name = `${first.name} Upper`;
    expect(districtsKey(renamed, rings)).not.toBe(key);
    expect(districtsKey(state, [...rings, 9])).not.toBe(key);
  });
});

describe("closing a picked thing's panel", () => {
  const home = homeRig({ minX: 0, maxX: 40, minZ: 0, maxZ: 40 }, 1.6);
  it("goes back to the view before the pick, unless the user moved the camera meanwhile", () => {
    expect(viewAfterClose({ rig: home, byHand: false, whole: true })).toBe(home);
    expect(viewAfterClose({ rig: home, byHand: true, whole: true })).toBeNull();
    expect(viewAfterClose(null)).toBeNull();
  });
});

describe("tooSlowFor3d: when a machine is sent to the 2D map", () => {
  it("only at the lowest level, and only past 33 ms a frame", () => {
    expect(tooSlowFor3d(40, "low")).toBe(true);
    expect(tooSlowFor3d(30, "low")).toBe(false);
    expect(tooSlowFor3d(80, "medium")).toBe(false);
    expect(tooSlowFor3d(80, "high")).toBe(false);
  });
});

describe("pictureFor: what a Graphics level draws (decision 449)", () => {
  it("gives Full its four samples a pixel only when it was picked by hand", () => {
    expect(pictureFor("high", true).edges).toBe("msaa");
    // Automatic's Full keeps the cheaper smoothing: the measurement it passed is the one it is held to.
    expect(pictureFor("high").edges).toBe("smaa");
    expect(pictureFor("high", false)).toEqual(PICTURES.high);
  });

  it("draws the other levels the same picked or found", () => {
    for (const level of ["medium", "low"] as const)
      expect(pictureFor(level, true)).toEqual(pictureFor(level, false));
  });

  it("never blurs the edges of the view, at any level (decision 445)", () => {
    for (const level of QUALITIES) expect(pictureFor(level, true)).not.toHaveProperty("tilt");
  });
});
