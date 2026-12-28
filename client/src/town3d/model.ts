import {
  type Drive,
  type GradingRoom,
  type GridPoint,
  generateTown,
  gradingRoom,
  isScenery,
  type LabRoom,
  labRoom,
  pizzeriaDriveFor,
  plotFront,
  siteSpec,
  type TowerSite,
  type TowerSpec,
  type TownLayout,
  type TownScene,
  townScene,
  type WorldState,
} from "@agent-city/shared";
import type { BufferGeometry } from "three";
import { districtNames } from "../components/labels";
import { buildingHeight, drawBuilding } from "./build-buildings";
import { buildGround } from "./build-ground";
import type { LabLook } from "./build-lab";
import { chimneyTop, drawLandmark, drawNoticeboard, drawPizzeria, fieldOfficeSpot } from "./build-places";
import {
  coreFor,
  FLOOR,
  floorY,
  keptTowerId,
  kitchenSpot,
  placeTower,
  seatSpot,
  towerTop,
} from "./build-towers";
import { type Bounds, gridToWorld, openBounds, rectToWorld } from "./grid";
import { keepOnly, layers, type Point3, place, placeKept } from "./kit";
import { C, tonesFor } from "./look";
import { boxProxy, type PickBox } from "./pick";
import { outlinePoints } from "./rig";

/**
 * From the world's state to what the scene draws: merged geometry, a box to
 * click for every thing, a place to fly to and to hang a label on, and the
 * desks. Pure: the same state always gives the same model. Nothing here
 * reads the state except through `townScene` and the seeded layout.
 */

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Anchor {
  x: number;
  z: number;
  /** Half the thing's width on the ground. */
  radius: number;
  height: number;
  /** The footprint the selection ring is drawn round. */
  w: number;
  d: number;
  /** What it stands on, when that isn't the ground: a desk's floor. */
  y?: number;
  /**
   * What is drawn for it, cut to 26 points (`outlinePoints`), which the camera frames when it is
   * picked: the footprint and `height` above are a plot's and a plate's.
   */
  outline?: Point3[];
}

export interface SignSpec {
  key: string;
  text: string;
  x: number;
  y: number;
  z: number;
  ry: number;
  w: number;
  h: number;
  /** Text colour; the board behind is part of the model. */
  ink: string;
  /** Painted on a board, or standing letters with nothing behind them. */
  bare?: boolean;
}

export interface TowerFrame {
  spec: TowerSpec;
  x: number;
  z: number;
  ry: number;
  top: number;
}

export interface Geometry {
  solid: BufferGeometry | null;
  glow: BufferGeometry | null;
  /** Light that is added to the picture at night only. */
  night: BufferGeometry | null;
  /** Aviation lights on cranes and masts: one mesh that flashes. */
  blink: BufferGeometry | null;
  triangles: number;
}

/** The statuses that leave a tower's lights out. */
const DARK = new Set(["power_cut", "closed_week", "for_lease"]);

/** Which way a plot's door faces: the turn that points its own +z at its entrance. */
export function facing(rect: Rect, entrance: GridPoint): number {
  // The rule is the grid's (`plotFront`), so a kitchen's ramp is routed and drawn on the same side.
  const front = plotFront(rect, entrance);
  if (front.x !== 0) return front.x > 0 ? Math.PI / 2 : -Math.PI / 2;
  return front.y > 0 ? 0 : Math.PI;
}

/** A point in a turned frame, in the world. */
export function turn(x: number, z: number, ry: number): { x: number; z: number } {
  const c = Math.cos(ry);
  const s = Math.sin(ry);
  return { x: x * c + z * s, z: -x * s + z * c };
}

const quarter = (ry: number): boolean => Math.abs(Math.sin(ry)) > 0.5;

export function layoutOf(state: WorldState): TownLayout | null {
  const seed = state.world?.seed ?? "";
  if (!seed || state.towerOrder.length === 0) return null;
  return generateTown(seed, state.towerOrder, state.town.blocks);
}

/** What the ground depends on, as one string: when it changes, the ground is rebuilt. */
export function groundKey(state: WorldState, scene: TownScene, sites: readonly TowerSite[] = []): string {
  return JSON.stringify([
    sites.map((s) => [s.plot.x, s.plot.y]),
    state.world?.seed,
    state.towerOrder,
    scene.blocks,
    scene.rings,
    scene.features,
    state.town.looks.palette,
    Object.values(state.plots).map((p) => [p.x, p.y, p.w, p.h]),
    scene.buildings.map((b) => [b.spec.plot.x, b.spec.plot.y]),
  ]);
}

/** The cells the pizzeria's drive crosses, and the one each side of them. */
function driveClearance(drive: Drive | null): Rect[] {
  if (!drive) return [];
  return drive.cells.map((cell) => ({
    x: cell.x - Math.abs(drive.dy),
    y: cell.y - Math.abs(drive.dx),
    w: 1 + 2 * Math.abs(drive.dy),
    h: 1 + 2 * Math.abs(drive.dx),
  }));
}

export function buildGroundModel(
  state: WorldState,
  layout: TownLayout,
  sites: readonly TowerSite[] = [],
): Geometry & { bounds: Bounds } {
  const scene = townScene(state);
  const L = layers();
  const taken: Rect[] = [
    ...Object.values(state.plots).map((p) => ({ x: p.x, y: p.y, w: p.w, h: p.h })),
    // A site is kept clear like a plot: no street tree in front of it.
    ...sites.map((s) => ({ x: s.plot.x, y: s.plot.y, w: s.plot.w, h: s.plot.h })),
    ...scene.buildings.map((b) => b.spec.plot),
    // The pizzeria's drive crosses the pavement: nothing is planted or built on it, or close beside
    // it, so the scooters coming out can be seen from the road.
    ...driveClearance(pizzeriaDriveFor(layout, state)),
  ];
  const tones = tonesFor(state.town.looks.palette);
  buildGround(L, { layout, rings: scene.rings, features: scene.features, tones, taken });
  const triangles = L.solid.triangles + L.glow.triangles + L.blink.triangles;
  return {
    solid: L.solid.build(),
    glow: L.glow.build(),
    night: L.night.build(),
    blink: L.blink.build(),
    triangles,
    bounds: openBounds(scene.blocks, scene.rings),
  };
}

/** The Grader lab's id among the landmarks: the one landmark with rooms drawn inside it. */
export const LAB_ID = "grader-lab";

/**
 * What the lab's two rooms hold changes when a round ends, when the lab is run and when an
 * evidence job starts or stops: those, as a key. Null while the town has no lab.
 */
export function roomsKey(state: WorldState, scene: TownScene): string | null {
  if (!scene.landmarks.some((l) => l.id === LAB_ID)) return null;
  return JSON.stringify([
    Object.values(state.rounds).filter((r) => r.status === "finished").length,
    state.lab.runs.length,
    state.anchorGrades.length,
    state.heldoutRounds.length,
    Object.keys(state.judges),
    state.evidenceRun !== null,
  ]);
}

/** What the lab's drawing shows of its rooms: colours and counts, no words. */
export function labLook(grading: GradingRoom, lab: LabRoom, scene: TownScene): LabLook {
  const colourOf = (towerId: string): string =>
    scene.towers.find((t) => t.towerId === towerId)?.colour ?? C.steel;
  const colours = new Map(grading.desks.map((d) => [d.judgeId, colourOf(d.towerId)]));
  return {
    desks: grading.desks.map((d) => ({
      colour: colourOf(d.towerId),
      dim: d.standing.kind === "anchors" && d.standing.dropped,
      lit: grading.cards.some((c) => c.grades.some((g) => g.judgeId === d.judgeId)),
    })),
    cards: grading.cards.map((c) => ({
      dots: c.grades.map((g) => colours.get(g.judgeId) ?? C.steel),
      split: c.split,
    })),
    anchors: grading.anchors.map((a) => ({ graded: a.today !== null, drifted: a.drifted })),
    caught: grading.caught.caught,
    missed: grading.caught.missed,
    health: grading.desks.map((d) => ({
      colour: colourOf(d.towerId),
      share:
        d.standing.kind === "measured"
          ? d.standing.auc
          : d.standing.kind === "anchors"
            ? d.standing.agreed / d.standing.of
            : null,
    })),
    heldout:
      grading.heldout.status === "run" || grading.heldout.status === "partial" ? grading.heldout.judges : 0,
    rows: lab.board.map((b) => ({ value: b.auc, low: b.low, high: b.high })),
    busy: lab.busy,
  };
}

/** What the towers, buildings and places depend on. */
export function thingsKey(state: WorldState, scene: TownScene, sites: readonly TowerSite[] = []): string {
  return JSON.stringify([
    sites.map((s) => [s.towerId, s.colour, s.shape, s.plot.x, s.plot.y]),
    roomsKey(state, scene),
    state.world?.seed,
    state.world?.name,
    state.town.looks,
    scene.features,
    scene.towers.map((t) => [
      t.towerId,
      t.name,
      t.shape,
      t.floors,
      t.colour,
      t.status,
      t.buildingSite,
      t.champion,
      t.lobbyTrophies.length,
      t.plot,
      t.kitchen?.side,
    ]),
    scene.buildings.map((b) => [b.id, b.stage, b.spec.palette, b.spec.floors, b.spec.roofStyle, b.spec.plot]),
    scene.landmarks.map((l) => l.id),
    scene.fieldOffices.map((f) => [f.ideaId, f.sign]),
    scene.fieldOfficesOn,
    Object.values(state.plots)
      .filter((p) => p.kind === "pizzeria" || p.kind === "noticeboard")
      .map((p) => [p.x, p.y]),
  ]);
}

/** A thing's own stretch of the merged geometry, in vertices. */
export interface Stretch {
  start: number;
  count: number;
}

export interface ThingsModel extends Geometry {
  /** Where each thing's own triangles are in `solid`, so one thing can be outlined without a mesh of its own. */
  stretches: Map<string, Stretch>;
  proxies: PickBox[];
  anchors: Map<string, Anchor>;
  signs: SignSpec[];
  towers: TowerFrame[];
  /** The top of the pizzeria's chimney, where its smoke starts; null before the town has one. */
  chimney: { x: number; y: number; z: number } | null;
  /** Each tower that cooks its own: the top of its kitchen's flue, and the light over the ramp's mouth. */
  kitchens: KitchenModel[];
}

/** One tower's own kitchen, in the world: what shows that an order is cooking there. */
export interface KitchenModel {
  towerId: string;
  /** The top of the flue, where its steam starts. */
  flue: { x: number; y: number; z: number };
  /** The middle of the light along the front of the portal's roof, and the turn of the tower it is on. */
  lamp: { x: number; y: number; z: number; ry: number };
  /** No light: the tower has no power, or is shut. */
  dark: boolean;
}

export function buildThingsModel(
  state: WorldState,
  layout: TownLayout,
  sites: readonly TowerSite[] = [],
): ThingsModel {
  const scene = townScene(state);
  const L = layers(2);
  const stretches = new Map<string, Stretch>();
  let drawn = 0;
  let pieces = 0;
  const size = layout.size;
  const proxies: PickBox[] = [];
  const anchors = new Map<string, Anchor>();
  const signs: SignSpec[] = [];
  const towers: TowerFrame[] = [];
  let chimney: ThingsModel["chimney"] = null;
  const kitchens: KitchenModel[] = [];
  const tones = tonesFor(state.town.looks.palette);
  const tall = scene.features.includes("taller_towers");
  const thing = (
    id: string,
    at: { x: number; z: number; w: number; d: number },
    height: number,
    priority = 0,
  ): void => {
    const outline = outlinePoints(L.solid.cornersSince(pieces));
    pieces = L.solid.pieces;
    anchors.set(id, {
      x: at.x,
      z: at.z,
      radius: Math.max(at.w, at.d) / 2,
      height,
      w: at.w,
      d: at.d,
      outline: outline.length > 0 ? outline : undefined,
    });
    proxies.push(boxProxy(id, at.x, at.z, at.w - 0.1, at.d - 0.1, Math.max(0.5, height), priority));
    // Everything drawn since the last thing was registered belongs to this one.
    const now = L.solid.vertices;
    if (now > drawn) stretches.set(id, { start: drawn, count: now - drawn });
    drawn = now;
  };

  // What each thing drew is kept, so a change to one thing draws that one only (`placeKept`). A
  // key holds everything handed to the drawing, and where it stands.
  const keptIds = new Set<string>();
  const kept = <T>(id: string, key: unknown[], draw: () => T): T => {
    keptIds.add(id);
    return placeKept(L, id, JSON.stringify(key), draw);
  };

  /** Drawn since the last thing, and belonging to none: scenery. */
  const scenery = (): void => {
    pieces = L.solid.pieces;
    drawn = L.solid.vertices;
  };

  for (const spec of scene.towers) {
    if (!spec.plot) continue;
    const at = rectToWorld(size, spec.plot);
    const ry = facing(spec.plot, spec.plot.entrance);
    const top = towerTop(spec, tall);
    // The tower's name is on its plate, which faces the reader from every side; nothing is written on the roof.
    keptIds.add(keptTowerId(spec.towerId));
    placeTower(L, spec, tall, tones.pavement, at, ry);
    towers.push({ spec, x: at.x, z: at.z, ry, top });
    thing(spec.towerId, at, top);
    if (spec.kitchen && !spec.buildingSite) {
      const k = kitchenSpot(spec.shape, spec.floors, spec.kitchen.side);
      const flue = turn(k.flue.x, k.flue.z, ry);
      const lamp = turn(k.lamp.x, k.lamp.z, ry);
      kitchens.push({
        towerId: spec.towerId,
        flue: { x: at.x + flue.x, y: k.flue.y, z: at.z + flue.z },
        lamp: { x: at.x + lamp.x, y: k.lamp.y, z: at.z + lamp.z, ry },
        dark: spec.dark || DARK.has(spec.status),
      });
    }
  }

  // The towers still to come (decision 450): each a building site on the plot kept for it, in
  // its tower's colour. A thing to press.
  for (const site of sites) {
    const spec = siteSpec(site);
    const at = rectToWorld(size, site.plot);
    const ry = facing(site.plot, site.plot.entrance);
    keptIds.add(keptTowerId(spec.towerId));
    placeTower(L, spec, tall, tones.pavement, at, ry);
    thing(spec.towerId, at, towerTop(spec, tall));
  }

  for (const b of scene.buildings) {
    const at = rectToWorld(size, b.spec.plot);
    const ry = facing(b.spec.plot, b.spec.entrance);
    const w = quarter(ry) ? at.d : at.w;
    const d = quarter(ry) ? at.w : at.d;
    kept(`building:${b.id}`, [b, w, d, at.x, at.z, ry], () =>
      place(L, at.x, 0, at.z, ry, () => drawBuilding(L, b, w, d)),
    );
    thing(
      b.id,
      at,
      b.stage === "complete" ? buildingHeight(b) : Math.max(0.6, buildingHeight(b) * b.progress),
    );
  }

  const plots = Object.values(state.plots);
  const drive = pizzeriaDriveFor(layout, state);
  for (const plot of plots) {
    const at = rectToWorld(size, plot);
    // The pizzeria faces its drive, which can be on another side from the road cell its block is known by.
    const ry = facing(plot, plot.kind === "pizzeria" && drive ? drive.gate : plot.entrance);
    const w = quarter(ry) ? at.d : at.w;
    const d = quarter(ry) ? at.w : at.d;
    if (plot.kind === "pizzeria") {
      // Where the drive is across the plot's front, in the plot's own frame.
      const first = drive ? gridToWorld(size, drive.start.x + 0.5, drive.start.y + 0.5) : null;
      const across = first ? turn(first.x - at.x, first.z - at.z, -ry).x : null;
      const cells = drive?.cells.length ?? 0;
      kept(`plot:${plot.plotId}`, [w, d, across, cells, at.x, at.z, ry], () =>
        place(L, at.x, 0, at.z, ry, () => drawPizzeria(L, w, d, across, cells)),
      );
      const top = chimneyTop(w, d);
      const off = turn(top.x, top.z, ry);
      chimney = { x: at.x + off.x, y: top.y, z: at.z + off.z };
      thing(plot.plotId, at, 1.2);
    } else if (plot.kind === "noticeboard") {
      // The noticeboard stands in the 3D town again (decision 461), and only there: a card on it for each idea being
      // tested, until the test site opens. It opens its own panel, as the Grader lab does
      // (decision 462); the 2D map has no board.
      const pinned = scene.fieldOfficesOn === "noticeboard" ? scene.fieldOffices : [];
      kept(`plot:${plot.plotId}`, [w, d, pinned, at.x, at.z, ry], () =>
        place(L, at.x, 0, at.z, ry, () => drawNoticeboard(L, w, d, pinned)),
      );
      thing(plot.plotId, at, 0.95);
    }
  }

  for (const landmark of scene.landmarks) {
    const at = rectToWorld(size, landmark.plot);
    const ry = facing(landmark.plot, landmark.plot.entrance);
    const w = quarter(ry) ? at.d : at.w;
    const d = quarter(ry) ? at.w : at.d;
    const offices = landmark.plot.kind === "test_site" ? scene.fieldOffices : [];
    const isLab = landmark.id === LAB_ID;
    const look = isLab ? labLook(gradingRoom(state), labRoom(state), scene) : undefined;
    const how = {
      centrepiece: state.town.looks.centrepiece,
      offices,
      seed: layout.seed,
      lab: look,
      grass: tones.grass,
    };
    const height = kept(`landmark:${landmark.id}`, [w, d, how, at.x, at.z, ry], () => {
      let high = 1;
      place(L, at.x, 0, at.z, ry, () => {
        high = drawLandmark(L, landmark.id, w, d, how);
      });
      return high;
    });
    // Scenery (the stadium, the spire, the square, the hall, the data centre) is drawn but is not a
    // thing: nothing to click or point at (decision 430). What it drew belongs to no thing.
    if (isScenery(landmark.id)) scenery();
    else thing(landmark.id, at, height);
    offices.slice(0, Math.floor(w) * Math.floor(d)).forEach((office, i) => {
      const spot = fieldOfficeSpot(i, w, d);
      const p = turn(spot.x, spot.z, ry);
      thing(`field:${office.ideaId}`, { x: at.x + p.x, z: at.z + p.z, w: 0.7, d: 0.6 }, 0.5, 1);
    });
  }

  // What no longer stands in the town is let go: one drawing is kept for each thing that does.
  keepOnly(keptIds);
  const triangles = L.solid.triangles + L.glow.triangles + L.blink.triangles;
  return {
    solid: L.solid.build(),
    glow: L.glow.build(),
    night: L.night.build(),
    blink: L.blink.build(),
    triangles,
    proxies,
    anchors,
    signs,
    towers,
    chimney,
    kitchens,
    stretches,
  };
}

export interface SeatModel {
  agentId: string;
  towerId: string;
  name: string;
  x: number;
  y: number;
  z: number;
  ry: number;
  body: string;
  hat: string;
  state: string;
  label: string;
  pizzaBoxes: number;
  trophies: number;
  /** Lights out for the whole tower: a power cut, a blown fuse, shut for the week. */
  dark: boolean;
}

export interface CoreLight {
  towerId: string;
  floor: number;
  x: number;
  y: number;
  z: number;
  ry: number;
  w: number;
  d: number;
}

/** Where each agent sits, in the world. */
export function seatsModel(scene: TownScene, towers: readonly TowerFrame[]): SeatModel[] {
  const out: SeatModel[] = [];
  for (const seat of scene.seats) {
    const frame = towers.find((t) => t.spec.towerId === seat.towerId);
    if (!frame || frame.spec.buildingSite) continue;
    const spot = seatSpot(frame.spec.shape, seat.floor, seat.desk);
    const p = turn(spot.x, spot.z, frame.ry);
    out.push({
      agentId: seat.agentId,
      towerId: seat.towerId,
      name: seat.name,
      x: frame.x + p.x,
      y: spot.y,
      z: frame.z + p.z,
      ry: frame.ry,
      body: seat.look.palette[0],
      hat: seat.look.palette[2],
      state: seat.activity.state,
      label: seat.activity.label,
      pizzaBoxes: seat.pizzaBoxes,
      trophies: seat.deskTrophies.length,
      dark: frame.spec.dark || DARK.has(frame.spec.status),
    });
  }
  return out;
}

/**
 * The person at a desk, measured from the desk's own spot: how far behind it they sit, along the
 * way the desk faces, and how high the top of their hat is above the floor.
 */
export const PERSON = { back: 0.17, top: 0.255 } as const;

/**
 * Where the person at a desk is, in the world: the top of their hat. A desk is turned with its
 * tower, so the person is behind it along that turn, not along the world's own axis: the plate's
 * pointer, the halo and the figure itself all stand here.
 */
export function personAt(seat: Pick<SeatModel, "x" | "y" | "z" | "ry">): {
  x: number;
  y: number;
  z: number;
} {
  return {
    x: seat.x - Math.sin(seat.ry) * PERSON.back,
    y: seat.y + PERSON.top,
    z: seat.z - Math.cos(seat.ry) * PERSON.back,
  };
}

/** The core's window at each storey of each tower: lit while someone on that floor is at work. */
export function coreLights(towers: readonly TowerFrame[]): CoreLight[] {
  const out: CoreLight[] = [];
  for (const frame of towers) {
    if (frame.spec.buildingSite) continue;
    const core = coreFor(frame.spec.shape);
    const p = turn(core.x, core.z, frame.ry);
    for (let floor = 1; floor <= frame.spec.floors; floor++) {
      out.push({
        towerId: frame.spec.towerId,
        floor,
        x: frame.x + p.x,
        y: floorY(floor) + 0.14,
        z: frame.z + p.z,
        ry: frame.ry,
        w: core.w + 0.03,
        d: core.d + 0.03,
      });
    }
  }
  return out;
}

export const CORE_LIGHT_HEIGHT = FLOOR * 0.48;

/** The boxes for people at their desks: small, and they win over the tower that holds them. */
export function seatProxies(seats: readonly SeatModel[]): PickBox[] {
  return seats.map((s) => boxProxy(s.agentId, s.x, s.z, 0.42, 0.42, 0.42, 2, s.y));
}

/**
 * Each district's name and where it lies in the 3D town: the flat map's spot for it
 * (`districtNames`), on the ground. Open rings only, downtown left out, as on the flat map.
 */
export function districtSpots(
  state: WorldState,
  layout: TownLayout,
  rings: readonly number[],
): Array<{ id: string; name: string; x: number; z: number }> {
  return districtNames(state, layout, rings).map((d) => ({
    id: d.id,
    name: d.name,
    ...gridToWorld(layout.size, d.x, d.y),
  }));
}

/** What the district names are placed from: their names, the open rings and every plot. */
export function districtsKey(state: WorldState, rings: readonly number[]): string {
  return JSON.stringify([
    rings,
    Object.values(state.town.districts).map((d) => [d.id, d.name]),
    Object.values(state.plots).map((p) => [p.plotId, p.x, p.y, p.w, p.h]),
  ]);
}
