import {
  ACTIVITY_FOR_PURPOSE,
  type CallPurpose,
  type ModelFamily,
  type TowerStatus,
  type WaitReason,
} from "../domain";
import type { ActivityInfo, IdeaState, Plot, RoundState, TowerState, WorldState } from "../state";
import {
  findRoadPath,
  findRoadPathArriving,
  type GridPoint,
  isRoadCell,
  loopAround,
  PITCH,
  type TownLayout,
} from "../town";
import { BALANCE } from "./balance";
import { isSite } from "./hud";
import { isScenery } from "./landmarks";
import { type FieldOffice, fieldOffices } from "./myideas";
import { SITE_PREFIX, type TowerSite } from "./sites";
import type { BuildingState } from "./town";
import { landmarksFor, townFeatures } from "./town";

/**
 * What a renderer needs, derived from events and nothing else: the 2D map
 * reads it now and the 3D town will read the same. Positions are grid
 * units. Deep links are the dashboard's own hash routes.
 */

export function deepLink(kind: "agent" | "idea" | "tower" | "building", id: string): string {
  switch (kind) {
    case "agent":
      return `#/agents/${id}`;
    case "idea":
      return `#/board/${id}`;
    case "tower":
      return `#/town/${id}`;
    case "building":
      return `#/town/${id}`;
  }
}

export interface TowerSpec {
  towerId: string;
  name: string;
  /** Null until the town has laid its plot out. */
  plot: Pick<Plot, "x" | "y" | "w" | "h" | "entrance"> | null;
  footprint: number;
  shape: string;
  floors: number;
  colour: string;
  /** The words on the building: its status sign when stopped, otherwise its name. */
  signText: string;
  /** One of the eight statuses (docs/architecture.md, "Tower status"), with why and, when known, until when. */
  status: TowerStatus;
  statusReason: string;
  /** When the tower expects to be back, in milliseconds since 1970, for a countdown; null when unknown. */
  backAt: number | null;
  providerId: string;
  family: ModelFamily;
  /** The share price after the last season it was ranked in, or null before its first. */
  sharePrice: number | null;
  /** Top of the league table in the last season that ended: the tower that flies the flag. */
  champion: boolean;
  buildingSite: boolean;
  /** Dark windows this round: a blown fuse. */
  dark: boolean;
  /**
   * Set for a tower that cooks its own (`cooksItsOwn`): which side of its front door the ramp up
   * from its basement kitchen is on, in the tower's own frame. Null for a tower that orders out.
   */
  kitchen: { side: 1 | -1 } | null;
  /** Measured output tokens per second, or null before any real call. */
  tokensPerSecond: number | null;
  lastActivityAt: number;
  /** Season awards and headline awards won by its staff: the lobby's trophies. */
  lobbyTrophies: string[];
  link: string;
}

export interface Seat {
  agentId: string;
  name: string;
  towerId: string;
  /** What the agent is doing now: idle, thinking, writing, critiquing, grading, waiting, blocked or done. */
  activity: ActivityInfo;
  /** Three colours and one detail for the figure. */
  look: { palette: [string, string, string]; detail: string };
  /** Floors count from 1; desks from 1 along each floor. */
  floor: number;
  desk: number;
  deskTrophies: string[];
  pizzaBoxes: number;
  link: string;
}

export interface Whiteboard {
  towerId: string;
  agentId: string;
  ideaId: string;
  title: string;
  oneLiner: string;
  link: string;
  /** Where its note hangs: the board on the storey its author sits on. Floors count from 1. */
  floor: number;
  /** The author's column on that board, from 0: the order of that floor's desks. */
  column: number;
  /** How far down the column, from 0: an author's second pitch of the round hangs under the first. */
  row: number;
  /** The note's colour: its author's own, the one their figure wears. */
  colour: string;
}

export function towerSpec(state: WorldState, tower: TowerState): TowerSpec {
  const plot = Object.values(state.plots).find((p) => p.kind === "tower" && p.ownerId === tower.id);
  const story = state.game.story.current;
  const staff = tower.agentIds.map((id) => state.agents[id]).filter((a) => a !== undefined);
  const lastSeason = state.game.seasons[state.game.seasons.length - 1];
  return {
    towerId: tower.id,
    name: tower.name,
    plot: plot ? { x: plot.x, y: plot.y, w: plot.w, h: plot.h, entrance: plot.entrance } : null,
    footprint: plot ? plot.w * plot.h : 9,
    shape: tower.shape,
    floors: tower.floors,
    colour: tower.colour,
    signText: tower.status === "open" ? tower.name : tower.statusReason || tower.name,
    status: tower.status,
    statusReason: tower.statusReason,
    backAt: tower.backAt,
    providerId: tower.providerId,
    family: tower.family,
    sharePrice:
      tower.sharePrice.length > 0 ? (tower.sharePrice[tower.sharePrice.length - 1] as number) : null,
    champion: lastSeason?.standings.find((s) => s.position === 1)?.towerId === tower.id,
    buildingSite: isSite(tower),
    dark:
      story?.eventId === "fuse_blown" &&
      story.towerId === tower.id &&
      story.round === state.roundOrder.length,
    kitchen: cooksItsOwn(tower) && plot ? { side: kitchenSide(plot, tower.shape) } : null,
    tokensPerSecond:
      tower.speed.ms > 0 ? Math.round((tower.speed.tokens / tower.speed.ms) * 10_000) / 10 : null,
    lastActivityAt: tower.lastActivityAt,
    lobbyTrophies: [
      ...staff.flatMap((a) => a.awards.filter((x) => x.kind === "season").map((x) => x.award)),
      ...state.game.seasons
        .flatMap((s) => s.awards)
        .filter((a) => a.agentId === null && a.towerId === tower.id)
        .map((a) => a.award),
    ],
    link: deepLink("tower", tower.id),
  };
}

/** Each agent's seat: tower, floor and desk, in the order they joined. Stable while the staff list is. */
export function seatsOf(state: WorldState, tower: TowerState): Seat[] {
  return tower.agentIds
    .map((id) => state.agents[id])
    .filter((a) => a !== undefined)
    .map((agent, i) => ({
      agentId: agent.id,
      name: agent.profile.name,
      towerId: tower.id,
      activity: agent.activity,
      look: agent.profile.look,
      floor: Math.min(tower.floors, 1 + Math.floor(i / BALANCE.towers.desksPerFloor)),
      desk: 1 + (i % BALANCE.towers.desksPerFloor),
      deskTrophies: agent.awards.filter((a) => a.kind === "headline").map((a) => a.award),
      pizzaBoxes: agent.pizzas,
      link: deepLink("agent", agent.id),
    }));
}

/** How many more people a tower has desks for. */
export function freeDesks(tower: Pick<TowerState, "floors" | "agentIds">): number {
  return Math.max(0, tower.floors * BALANCE.towers.desksPerFloor - tower.agentIds.length);
}

/** How many more people an AI can take. */
export function roomIn(tower: Pick<TowerState, "agentIds">): number {
  return Math.max(0, BALANCE.towers.maxStaff - tower.agentIds.length);
}

/**
 * Ideas on the whiteboards: what each agent has pitched in the round that is
 * running, and where each note hangs. A note's place comes from where its
 * author sat when the round started (`staffAtStart`) and from the order of
 * the round's pitches, so it does not move while the round runs: not when a
 * later pitch arrives, not when another idea is merged away, and not when
 * somebody joins, leaves or moves tower mid-round.
 */
export function whiteboards(state: WorldState): Whiteboard[] {
  const round = state.currentRoundId ? state.rounds[state.currentRoundId] : undefined;
  if (round?.status !== "running") return [];
  // Each author's board and column, by tower: their floor as the round started, and their place
  // among the people on it then.
  const places = new Map<string, { towerId: string; floor: number; column: number }>();
  const columns = new Map<string, number>();
  const nextColumn = (towerId: string, floor: number): number => {
    const key = `${towerId}|${floor}`;
    const column = columns.get(key) ?? 0;
    columns.set(key, column + 1);
    return column;
  };
  for (const towerId of state.towerOrder) {
    const tower = state.towers[towerId];
    if (!tower) continue;
    // A snapshot from a server older than this field has none: today's seats are the best there is.
    const start = (round.staffAtStart as RoundState["staffAtStart"] | undefined)?.[towerId] ?? {
      agentIds: seatsOf(state, tower).map((seat) => seat.agentId),
      floors: tower.floors,
    };
    start.agentIds.forEach((agentId, i) => {
      const floor = Math.min(start.floors, 1 + Math.floor(i / BALANCE.towers.desksPerFloor));
      places.set(`${towerId}|${agentId}`, { towerId, floor, column: nextColumn(towerId, floor) });
    });
  }
  const pitched = new Map<string, number>();
  const out: Whiteboard[] = [];
  for (const id of round.ideaIds) {
    const idea = state.ideas[id] as IdeaState;
    const author = `${idea.towerId}|${idea.agentId}`;
    let place = places.get(author);
    if (!place) {
      // The author was not at this tower when the round started. The note goes in a column of
      // its own after the desks' on the first floor, and stays there.
      place = { towerId: idea.towerId, floor: 1, column: nextColumn(idea.towerId, 1) };
      places.set(author, place);
    }
    // A merged idea's note comes down; the row it had stays empty.
    const row = pitched.get(author) ?? 0;
    pitched.set(author, row + 1);
    if (idea.mergedInto !== null) continue;
    out.push({
      towerId: idea.towerId,
      agentId: idea.agentId,
      ideaId: idea.id,
      title: idea.current.title,
      oneLiner: idea.current.oneLiner,
      link: deepLink("idea", idea.id),
      floor: place.floor,
      column: place.column,
      row,
      colour:
        state.agents[idea.agentId]?.profile.look.palette[0] ??
        state.towers[idea.towerId]?.colour ??
        "#8a93a3",
    });
  }
  return out;
}

export interface TownScene {
  blocks: number;
  level: number;
  rings: number[];
  features: string[];
  towers: TowerSpec[];
  seats: Seat[];
  whiteboards: Whiteboard[];
  buildings: Array<BuildingState & { link: string }>;
  /** Landmark and test-site plots that have opened. */
  landmarks: Array<{ id: string; name: string; plot: Plot }>;
  fieldOffices: FieldOffice[];
  /** Whether the queue shows on the noticeboard (before the test-site plot opens) or as offices on the plot. */
  fieldOfficesOn: "noticeboard" | "test_site";
}

// ── Things in the town: what can be selected, and its address ───────────

export type TownThingKind =
  | "delivery"
  | "tower"
  // A tower still to come: the building site kept for a cloud tower with no key yet (`sites.ts`).
  | "site"
  | "agent"
  | "whiteboard"
  | "building"
  | "field_office"
  | "landmark"
  | "pizzeria"
  | "noticeboard";

/** The four groups of the list of things in town (research 31, part 4). */
export type TownThingGroup = "towers" | "people" | "buildings" | "places";

export interface TownThing {
  kind: TownThingKind;
  /** The id in the address: the thing's own id, or prefixed where two kinds come from one idea. */
  id: string;
  /** The id of the record itself: tower, agent, idea, building, landmark or plot. */
  refId: string;
  name: string;
  group: TownThingGroup;
  /** What a map marks for it: the plot id of a tower, landmark, pizzeria or noticeboard, or a building's id. */
  markId: string | null;
  link: string;
}

/**
 * Whiteboard notes and field offices both come from an idea, so their ids
 * carry the kind. Towers, agents, buildings, landmarks and plots each have
 * ids of their own shape ("claude", "coin-flip-colin", "building-idea-…",
 * "town-hall", "plot-pizzeria"); a test over the fixtures checks that none
 * of them share one.
 */
const PREFIXED: Partial<Record<TownThingKind, string>> = {
  whiteboard: "idea:",
  field_office: "field:",
  delivery: "delivery:",
  site: SITE_PREFIX,
};
/** What a delivery's address starts with: its call's id follows. */
export const DELIVERY_PREFIX = "delivery:";

/** "Show in town": the address that selects a thing in the town (or marks it on the narrow-window map). */
export function townLink(kind: TownThingKind, id: string): string {
  return `#/town/${encodeURIComponent(`${PREFIXED[kind] ?? ""}${id}`)}`;
}

/**
 * Every thing in the town that can be selected, in the list's order: towers, people, buildings,
 * places. `sites` are the towers still to come (`towerSites`): each is listed after the towers,
 * so it is reached without a pointer too.
 */
export function townThings(state: WorldState, sites: readonly TowerSite[] = []): TownThing[] {
  const scene = townScene(state);
  const thing = (
    kind: TownThingKind,
    refId: string,
    name: string,
    group: TownThingGroup,
    markId: string | null,
  ): TownThing => ({
    kind,
    id: `${PREFIXED[kind] ?? ""}${refId}`,
    refId,
    name,
    group,
    markId,
    link: townLink(kind, refId),
  });
  const towerPlot = (towerId: string): string | null =>
    Object.values(state.plots).find((p) => p.kind === "tower" && p.ownerId === towerId)?.plotId ?? null;
  const plotOfKind = (kind: Plot["kind"]): Plot | undefined =>
    Object.values(state.plots).find((p) => p.kind === kind);
  const testSite = plotOfKind("test_site");
  const pizzeria = plotOfKind("pizzeria");
  const noticeboard = plotOfKind("noticeboard");
  return [
    ...scene.towers.map((t) => thing("tower", t.towerId, t.name, "towers", towerPlot(t.towerId))),
    // No mark on the 2D map: a site is drawn in the 3D town only.
    ...sites.map((s) => thing("site", s.towerId, s.name, "towers", null)),
    ...scene.seats.map((s) => thing("agent", s.agentId, s.name, "people", towerPlot(s.towerId))),
    ...scene.whiteboards.map((w) =>
      thing("whiteboard", w.ideaId, w.title, "buildings", towerPlot(w.towerId)),
    ),
    ...scene.buildings.map((b) => thing("building", b.id, b.spec.name, "buildings", b.id)),
    // Before the test site opens, an idea in testing is on My ideas and has no place in town: the
    // noticeboard is not drawn: the dashboard shows it.
    ...(scene.fieldOfficesOn === "test_site"
      ? scene.fieldOffices.map((f) =>
          thing("field_office", f.ideaId, f.title, "buildings", testSite?.plotId ?? null),
        )
      : []),
    // Scenery is drawn and never a thing to open (decision 430).
    ...scene.landmarks
      .filter((l) => !isScenery(l.id))
      .map((l) => thing("landmark", l.id, l.name, "places", l.plot.plotId)),
    ...(pizzeria ? [thing("pizzeria", pizzeria.plotId, "", "places", pizzeria.plotId)] : []),
    // The noticeboard stands in the 3D town and can be opened there, as the Grader lab can
    // (decision 462). No mark on the 2D map, which has no board.
    ...(noticeboard ? [thing("noticeboard", noticeboard.plotId, "", "places", null)] : []),
  ];
}

/**
 * What an id in `#/town/<id>` is, or null when nothing in the town has it (yet, or any more).
 * A delivery has an address and is not in `townThings`: scooters come and go every few seconds,
 * and a list that changed that fast under the pointer could not be used. It is reached by
 * pointing at it, and from the list of orders on the sheet of the place it left.
 */
export function findTownThing(
  state: WorldState,
  id: string,
  sites: readonly TowerSite[] = [],
): TownThing | null {
  if (id.startsWith(DELIVERY_PREFIX)) {
    const facts = deliveryFacts(state, id.slice(DELIVERY_PREFIX.length));
    if (!facts) return null;
    const plot = Object.values(state.plots).find((p) => p.kind === "tower" && p.ownerId === facts.towerId);
    return {
      kind: "delivery",
      id,
      refId: facts.callId,
      name: facts.tower,
      group: "places",
      markId: plot?.plotId ?? null,
      link: townLink("delivery", facts.callId),
    };
  }
  return townThings(state, sites).find((t) => t.id === id) ?? null;
}

/** Whether the test site stands yet: before it, an idea in testing has no place of its own in the town. */
export const testSiteOpen = (state: Pick<WorldState, "plots">): boolean =>
  Object.values(state.plots).some((p) => p.kind === "test_site");

/** The whole town as a renderer needs it. Same seed and events, same scene. */
export function townScene(state: WorldState): TownScene {
  const noScore = state.settings["town.noScore"] === true;
  const towers = state.towerOrder.map((id) => state.towers[id]).filter((t) => t !== undefined);
  const names = new Map(landmarksFor(state.town.blocks).map((l) => [l.id, l.name]));
  const landmarkPlots = Object.values(state.plots).filter(
    (p) => p.kind === "landmark" || p.kind === "test_site",
  );
  return {
    blocks: state.town.blocks,
    level: state.town.level,
    rings: state.town.rings.slice().sort((a, b) => a - b),
    features: townFeatures(state.town.level, noScore),
    towers: towers.map((t) => towerSpec(state, t)),
    // Nobody works on a building site.
    seats: towers.filter((t) => !isSite(t)).flatMap((t) => seatsOf(state, t)),
    whiteboards: whiteboards(state),
    buildings: state.buildingOrder
      .map((id) => state.buildings[id])
      .filter((b) => b !== undefined)
      .map((b) => ({ ...b, link: deepLink("building", b.id) })),
    landmarks: landmarkPlots.map((plot) => ({
      id: plot.ownerId ?? plot.plotId,
      name: names.get(plot.ownerId ?? "") ?? plot.plotId,
      plot,
    })),
    fieldOffices: fieldOffices(state),
    fieldOfficesOn: landmarkPlots.some((p) => p.kind === "test_site") ? "test_site" : "noticeboard",
  };
}

// ── Deliveries: the pizza is the usage meter ────────────────────────────

/**
 * A tower that cooks its own: its model runs on this machine, so its calls are not orders from
 * the pizzeria. Nothing of them leaves the building: no provider's allowance is used, and the
 * pizzeria is never closed to it. The practice tower is not one: it stands in for a provider, so
 * the first round shows how every other tower's orders arrive.
 */
export function cooksItsOwn(tower: Pick<TowerState, "policy"> | undefined): boolean {
  return tower?.policy === "local";
}

/** Where a delivery sets out from: the town's pizzeria, or the kitchen under the tower itself. */
export type DeliveryFrom = "pizzeria" | "kitchen";

/** A model call with a scooter out: to the tower that asked, from the pizzeria or from its own kitchen. */
export interface DeliveryInFlight {
  callId: string;
  towerId: string;
  agentId: string | null;
  /** Waiting for a turn where it sets out from, or on the road. */
  queued: boolean;
  from: DeliveryFrom;
  /** Its tower's colour: what a scooter from the tower's own kitchen wears, and its plate's chip. */
  colour: string | null;
}

/**
 * The calls that have a scooter now: every call a tower is waiting on or
 * running, except the ones answered from the cache, which cost no pizza.
 * Both the flat map and the 3D town draw their scooters from this.
 */
export function deliveriesInFlight(state: WorldState): DeliveryInFlight[] {
  return Object.values(state.calls)
    .filter((call) => !call.cached && call.towerId !== null)
    .map((call) => ({
      callId: call.callId,
      towerId: call.towerId as string,
      agentId: call.agentId,
      queued: call.state === "queued",
      from: cooksItsOwn(state.towers[call.towerId as string]) ? "kitchen" : "pizzeria",
      colour: state.towers[call.towerId as string]?.colour ?? null,
    }));
}

/** Orders at one place: cooking (calls running) and waiting their turn (calls queued). */
export interface Orders {
  cooking: number;
  waiting: number;
}

/** The pizzeria's orders: every delivery in flight that did not come from a tower's own kitchen. */
export function pizzeriaOrders(state: WorldState): Orders {
  const all = deliveriesInFlight(state).filter((d) => d.from === "pizzeria");
  const waiting = all.filter((d) => d.queued).length;
  return { cooking: all.length - waiting, waiting };
}

/** One tower's share of the pizzeria's orders: how many it has out now, cooking or waiting. */
export interface TowerOrders {
  towerId: string;
  name: string;
  colour: string;
  out: number;
}

/**
 * The pizzeria's orders by tower: one line for every opened tower that orders from it, in the
 * town's order, whether or not it has an order out. The list is the same length all round long
 * and only its numbers change, so a sheet that shows it never grows or jumps as calls come and go
 * (decision 447: a line for each order did both).
 */
export function pizzeriaOrdersByTower(state: WorldState): TowerOrders[] {
  const out = new Map<string, number>();
  for (const d of deliveriesInFlight(state))
    if (d.from === "pizzeria") out.set(d.towerId, (out.get(d.towerId) ?? 0) + 1);
  return state.towerOrder.flatMap((id) => {
    const tower = state.towers[id];
    if (!tower?.opened || cooksItsOwn(tower)) return [];
    return [{ towerId: id, name: tower.name, colour: tower.colour, out: out.get(id) ?? 0 }];
  });
}

/** The most orders a sheet lists one by one; the rest are a count (decision 447). */
export const ORDERS_LISTED = 6;

/** The orders a sheet lists one by one, the newest kept, and how many more there are. */
export function listedOrders<T>(orders: readonly T[]): { shown: T[]; more: number } {
  return { shown: orders.slice(0, ORDERS_LISTED), more: Math.max(0, orders.length - ORDERS_LISTED) };
}

/** One kitchen's orders: the calls of the tower it is under. Nothing for a tower that orders out. */
export function kitchenOrders(state: WorldState, towerId: string): Orders {
  const all = deliveriesInFlight(state).filter((d) => d.from === "kitchen" && d.towerId === towerId);
  const waiting = all.filter((d) => d.queued).length;
  return { cooking: all.length - waiting, waiting };
}

/** What one delivery is, for its sheet: the call behind it, in the words the rest of the app uses. */
export interface DeliveryFacts {
  callId: string;
  towerId: string;
  /** The tower's name. */
  tower: string;
  /** The tower's colour, for the chip on the delivery's plate. */
  colour: string;
  agentId: string | null;
  /** Who asked, by name; null for a call nobody at a desk made (an evidence check, a side job). */
  agent: string | null;
  from: DeliveryFrom;
  purpose: CallPurpose;
  /** What the call is for, in plain words: the line its author's desk shows. */
  label: string;
  model: string;
  roundId: string | null;
  /** Waiting its turn, out on the road, or handed over. */
  stage: "waiting" | "riding" | "delivered";
  /** Why it waits, while it does. */
  waitReason: WaitReason | null;
  /** When the call was asked for, and when it started: milliseconds since 1970. */
  queuedAt: number | null;
  startedAt: number | null;
  /** Once delivered: what arrived and how long the call took. */
  pizzas: number | null;
  tokens: number | null;
  durationMs: number | null;
}

/**
 * The delivery for a call: in flight, or among the last calls that finished. Null for a call the
 * cache answered (no scooter went), one no tower asked for, one that failed, and one that has
 * left the record of recent calls.
 */
export function deliveryFacts(state: WorldState, callId: string): DeliveryFacts | null {
  const live = state.calls[callId];
  const done = live ? undefined : state.recentCalls.findLast((c) => c.callId === callId);
  const call = live ?? done;
  if (!call || call.cached || call.towerId === null) return null;
  const tower = state.towers[call.towerId];
  if (!tower) return null;
  return {
    callId,
    towerId: tower.id,
    tower: tower.name,
    colour: tower.colour,
    agentId: call.agentId,
    agent: call.agentId ? (state.agents[call.agentId]?.profile.name ?? null) : null,
    from: cooksItsOwn(tower) ? "kitchen" : "pizzeria",
    purpose: call.purpose,
    label: ACTIVITY_FOR_PURPOSE[call.purpose].label,
    model: call.model,
    roundId: call.roundId,
    stage: done ? "delivered" : live?.state === "queued" ? "waiting" : "riding",
    waitReason: live?.waitReason ?? null,
    queuedAt: live?.queuedAt ?? null,
    startedAt: live?.startedAt ?? null,
    pizzas: done?.pizzas ?? null,
    tokens: done?.tokens ?? null,
    durationMs: done?.durationMs ?? null,
  };
}

/** The pizzeria as a thing in town: its id is its plot's, as in `townThings`. Null before the town has one. */
export function pizzeriaThingId(state: WorldState): string | null {
  return Object.values(state.plots).find((p) => p.kind === "pizzeria")?.plotId ?? null;
}

/** A tower the pizzeria is closed to, and when it opens to it again if the provider said. */
export interface ClosedTo {
  towerId: string;
  name: string;
  resetsAt: number | null;
}

/**
 * The towers the pizzeria is closed to: each one a usage limit has stopped,
 * in the town's own order.
 *
 * Stopped means all three: a limit was recorded and not cleared, the
 * tower's status is not back to open (the gate takes a provider's limit on
 * a tower that says open as over), and the reset time, if one was given, is
 * still ahead of `now` (from then on the gate lets the next call try). Any
 * kind of limit counts, the app's own caps too: a round cap stops a tower
 * for the rest of its round, and the tower's own sign says so until the
 * gate opens it again. A reset time in the past shows nothing here; the
 * tower's own plate says whatever its status still says. `now` is the
 * clock the gate runs on, the real one, so a replay of recorded events
 * shows no sign for a limit whose reset time has passed in real time. A
 * tower that is only busy, or shut for another reason, is not on it.
 */
export function pizzeriaClosedTo(state: WorldState, now: number): ClosedTo[] {
  const out: ClosedTo[] = [];
  for (const id of state.towerOrder) {
    const tower = state.towers[id];
    const hit = tower?.limitHit;
    if (!tower || !hit || tower.status === "open") continue;
    if (hit.resetsAt !== null && now >= hit.resetsAt) continue;
    out.push({ towerId: tower.id, name: tower.name, resetsAt: hit.resetsAt });
  }
  return out;
}

/** When the soonest of these opens again by itself, so a page can draw the sign again then. Null if none will. */
export function pizzeriaNextOpening(closed: readonly ClosedTo[]): number | null {
  let soonest: number | null = null;
  for (const c of closed)
    if (c.resetsAt !== null && (soonest === null || c.resetsAt < soonest)) soonest = c.resetsAt;
  return soonest;
}

/** How far in from the edge of its plot a scooter comes out from under the pizzeria's awning, in cells. */
export const YARD_DEPTH = 0.7;
/** The most cells of pavement a drive crosses to reach a road. */
const DRIVE_REACH = 3;

interface Footprint {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * A way out for scooters: from where they come out on a plot, straight
 * across the pavement to the road. The pizzeria's runs from under its
 * awning to the nearest road (a plot's stored entrance is the road cell its
 * block is known by, which can be half a block from the building, so
 * deliveries start from here instead); a kitchen's runs from the ramp
 * beside its tower's front door.
 */
export interface Drive {
  /** The road cell the drive meets. */
  gate: GridPoint;
  /** Which way it runs, from the pizzeria to the road. */
  dx: number;
  dy: number;
  /** Where a scooter comes out, on the plot. Not a whole cell. */
  start: GridPoint;
  /** How far in from the plot's front edge that is, in cells. */
  depth: number;
  /** The cells of pavement it crosses between the plot and the road; none when the plot is on the road. */
  cells: GridPoint[];
  /** Across the drive, towards the middle of the plot: where the forecourt is. */
  inward: GridPoint;
}

export type PizzeriaDrive = Drive;

/** Which way a plot's front faces: towards its entrance, along the axis the entrance is further off on. */
export function plotFront(
  rect: { x: number; y: number; w: number; h: number },
  entrance: GridPoint,
): GridPoint {
  const dx = entrance.x + 0.5 - (rect.x + rect.w / 2);
  const dy = entrance.y + 0.5 - (rect.y + rect.h / 2);
  if (Math.abs(dx) > Math.abs(dy)) return { x: dx > 0 ? 1 : -1, y: 0 };
  return { x: 0, y: dy > 0 ? 1 : -1 };
}

/** How far in from the front edge of its plot a scooter comes up out of a tower's kitchen, in cells. */
export const KITCHEN_DEPTH = 0.3;
/** How many cells from the middle of the plot's front the kitchen's ramp is. */
export const KITCHEN_ACROSS = 1;

type TowerPlot = Footprint & { entrance: GridPoint };

/**
 * Which side of the front door a tower's kitchen ramp is on, in the tower's own frame (its +x is
 * `{ x: front.y, y: -front.x }` on the grid). It is the side away from the road cell the tower is
 * known by, so a scooter comes out, turns along the road and reaches the door a cell or two on;
 * the left when that cell is straight ahead. A campus has its door in its left wing, so its
 * kitchen is always under the right one.
 */
export function kitchenSide(plot: TowerPlot, shape: string): 1 | -1 {
  if (shape === "campus") return 1;
  const front = plotFront(plot, plot.entrance);
  const along =
    (plot.entrance.x - (plot.x + (plot.w - 1) / 2)) * front.y -
    (plot.entrance.y - (plot.y + (plot.h - 1) / 2)) * front.x;
  return along < 0 ? 1 : -1;
}

/** How far a tower's door stands in from the front edge of the first floor's plate over it, in cells: the lobby's glass is set back that far. */
export const DOOR_INSET = 0.17;
/** How thick the door is drawn: its face is half this in front of `doorSpot`. */
export const DOOR_DEPTH = 0.05;

/**
 * The first floor's front plate of each shape: where across the tower's front its middle is, and
 * how far out from the plot's middle its front edge reaches. The same numbers `platesFor` in the
 * 3D town draws with (a test holds the two together). A campus has its door in its left wing.
 */
const FRONT_PLATE: Record<string, { x: number; edge: number }> = {
  slab: { x: 0, edge: 0.65 },
  garage: { x: 0, edge: 1.1 },
  campus: { x: -0.74, edge: 1.15 },
  wedge: { x: 0, edge: 0.95 },
  arcade: { x: 0, edge: 0.9 },
  lab: { x: 0, edge: 0.95 },
  depot: { x: 0, edge: 0.7 },
};
const BLOCK_PLATE = { x: 0, edge: 1.05 };

/**
 * Where a tower's front door is, in the tower's own frame (the plot's middle is the origin, +z is
 * the side the door is on, +x is `{ x: front.y, y: -front.x }` on the grid), in cells: the middle of
 * the door, in its own plane.
 */
export function doorSpot(shape: string): { x: number; z: number } {
  const plate = FRONT_PLATE[shape] ?? BLOCK_PLATE;
  return { x: plate.x, z: plate.edge - DOOR_INSET };
}

/** A tower's own frame on the grid: its plot's middle, and which way its +x and its +z (its front) run. */
export interface TowerFrame {
  middle: GridPoint;
  right: GridPoint;
  front: GridPoint;
}

export function towerFrame(plot: TowerPlot): TowerFrame {
  const front = plotFront(plot, plot.entrance);
  return {
    middle: { x: plot.x + (plot.w - 1) / 2, y: plot.y + (plot.h - 1) / 2 },
    right: { x: front.y, y: -front.x },
    front,
  };
}

/** A point given in a tower's own frame, on the grid. */
export function fromTowerFrame(frame: TowerFrame, x: number, z: number): GridPoint {
  return {
    x: frame.middle.x + frame.right.x * x + frame.front.x * z,
    y: frame.middle.y + frame.right.y * x + frame.front.y * z,
  };
}

/**
 * The road cell in front of the column a tower's door is drawn in: where a delivery's road ends
 * (research 63). The plot's stored `entrance` is the road cell nearest the town's middle, an end
 * of the frontage, and stays what the plot is known by everywhere else. Null when the door's cell
 * is not a whole cell.
 */
export function frontDoorCell(plot: TowerPlot, shape: string): GridPoint | null {
  const frame = towerFrame(plot);
  const deep = frame.front.x !== 0 ? plot.w : plot.h;
  const cell = fromTowerFrame(frame, Math.round(doorSpot(shape).x), (deep - 1) / 2 + 1);
  return Number.isInteger(cell.x) && Number.isInteger(cell.y) ? cell : null;
}

/**
 * The way a delivery is heading when it reaches a tower's door: along the frontage with the tower
 * on its right, the side it keeps to, so it pulls in without crossing the other lane.
 */
export function approachHeading(plot: TowerPlot): GridPoint {
  const front = plotFront(plot, plot.entrance);
  return { x: -front.y + 0, y: front.x + 0 };
}

/**
 * Where a tower's delivery stalls are, across its front from the door's middle, in cells: four on
 * its own forecourt, two each side of the door's way in (research 63). In the tower's own frame
 * they run from -x to +x, which is the furthest along a delivery's way in first.
 */
export const STALL_ALONG = [-0.62, -0.34, 0.34, 0.62] as const;
/** How far short of the door's face a scooter in a stall stands, nose to it, in cells. */
export const STALL_SHORT = 0.22;
/** A scooter's length and width, in cells. */
export const SCOOTER_LONG = 0.3;
export const SCOOTER_WIDE = 0.14;
/**
 * The furthest a stall's middle is from the middle of its tower's front, in cells: a street lamp
 * stands 0.12 in from the corner of each block, and every tower's plot is on a corner. A row that
 * would reach further (a campus's, round the door in its wing) is pressed in from that end, its
 * neighbours keeping `STALL_PACK` apart.
 */
export const STALL_REACH = 1.25;
/**
 * The least distance between two stalls' middles when a row is pressed in, in cells: a scooter
 * turning in to one sweeps 0.12 past its middle, and the next one is 0.07 wide and wants 0.03 of air.
 */
export const STALL_PACK = 0.23;
/** How far inside the plot's front edge a scooter's tail stays, in cells. */
const TAIL_IN = 0.02;

/** A tower's delivery stalls in its own frame, furthest along the way in first: each one's middle. */
export function stallSpots(shape: string): Array<{ x: number; z: number }> {
  const door = doorSpot(shape);
  const xs = STALL_ALONG.map((a) => door.x + a);
  for (let i = 0; i < xs.length; i++) {
    const before = i === 0 ? -STALL_REACH - STALL_PACK : (xs[i - 1] as number);
    xs[i] = Math.max(xs[i] as number, before + STALL_PACK);
  }
  for (let i = xs.length - 1; i >= 0; i--) {
    const after = i === xs.length - 1 ? STALL_REACH + STALL_PACK : (xs[i + 1] as number);
    xs[i] = Math.min(xs[i] as number, after - STALL_PACK);
  }
  // Nose to the door, `STALL_SHORT` from its face; on a deep plate that would put the tail over
  // the kerb, so it stands a little nearer.
  const z = Math.min(
    door.z + DOOR_DEPTH / 2 + STALL_SHORT + SCOOTER_LONG / 2,
    1.5 - SCOOTER_LONG / 2 - TAIL_IN,
  );
  return xs.map((x) => ({ x, z }));
}

/**
 * The way out of a tower's own kitchen: up the ramp beside its front door and straight onto the
 * road its front faces. Null when no road lies there.
 */
export function kitchenDrive(
  layout: Pick<TownLayout, "cells" | "size">,
  plot: TowerPlot,
  shape: string,
): Drive | null {
  const front = plotFront(plot, plot.entrance);
  const side = kitchenSide(plot, shape);
  const across = { x: front.y * side, y: -front.x * side };
  const deep = front.x !== 0 ? plot.w : plot.h;
  // The cell at the plot's front edge, in the kitchen's column.
  const edge = {
    x: plot.x + (plot.w - 1) / 2 + across.x * KITCHEN_ACROSS + (front.x * (deep - 1)) / 2,
    y: plot.y + (plot.h - 1) / 2 + across.y * KITCHEN_ACROSS + (front.y * (deep - 1)) / 2,
  };
  const gate = { x: edge.x + front.x, y: edge.y + front.y };
  if (!Number.isInteger(gate.x) || !Number.isInteger(gate.y)) return null;
  if (!isRoadCell(layout, gate.x, gate.y)) return null;
  return {
    gate,
    dx: front.x,
    dy: front.y,
    start: { x: edge.x + front.x * (0.5 - KITCHEN_DEPTH), y: edge.y + front.y * (0.5 - KITCHEN_DEPTH) },
    depth: KITCHEN_DEPTH,
    cells: [],
    inward: { x: -across.x, y: -across.y },
  };
}

/** The drive of one tower's kitchen as the town stands now. Null for a tower that orders out. */
export function kitchenDriveFor(
  layout: Pick<TownLayout, "cells" | "size">,
  state: WorldState,
  towerId: string,
): Drive | null {
  const tower = state.towers[towerId];
  if (!tower || !cooksItsOwn(tower)) return null;
  const plot = Object.values(state.plots).find((p) => p.kind === "tower" && p.ownerId === towerId);
  return plot ? kitchenDrive(layout, plot, tower.shape) : null;
}

/** The shortest straight way from the plot to a road that crosses nothing in `blocked`. Null when there is none. */
export function pizzeriaDrive(
  layout: Pick<TownLayout, "cells" | "size">,
  plot: Footprint,
  blocked: readonly Footprint[] = [],
): PizzeriaDrive | null {
  const centre = (layout.size - 1) / 2;
  const found: PizzeriaDrive[] = [];
  const taken = (p: GridPoint): boolean =>
    blocked.some((r) => p.x >= r.x && p.x < r.x + r.w && p.y >= r.y && p.y < r.y + r.h);
  const walk = (x: number, y: number, dx: number, dy: number): void => {
    const cells: GridPoint[] = [];
    for (let i = 1; i <= DRIVE_REACH + 1; i++) {
      const p = { x: x + dx * i, y: y + dy * i };
      if (p.x < 0 || p.y < 0 || p.x >= layout.size || p.y >= layout.size) return;
      if (isRoadCell(layout, p.x, p.y)) {
        const across = dx !== 0 ? plot.y + (plot.h - 1) / 2 - y : plot.x + (plot.w - 1) / 2 - x;
        const side = across < 0 ? -1 : 1;
        found.push({
          gate: p,
          dx,
          dy,
          start: { x: x + dx * (0.5 - YARD_DEPTH), y: y + dy * (0.5 - YARD_DEPTH) },
          depth: YARD_DEPTH,
          cells,
          inward: dx !== 0 ? { x: 0, y: side } : { x: side, y: 0 },
        });
        return;
      }
      if (taken(p)) return;
      cells.push(p);
    }
  };
  for (let x = plot.x; x < plot.x + plot.w; x++) {
    walk(x, plot.y, 0, -1);
    walk(x, plot.y + plot.h - 1, 0, 1);
  }
  for (let y = plot.y; y < plot.y + plot.h; y++) {
    walk(plot.x, y, -1, 0);
    walk(plot.x + plot.w - 1, y, 1, 0);
  }
  const far = (p: GridPoint): number => Math.abs(p.x - centre) + Math.abs(p.y - centre);
  found.sort(
    (a, b) =>
      a.cells.length - b.cells.length ||
      far(a.gate) - far(b.gate) ||
      a.gate.y - b.gate.y ||
      a.gate.x - b.gate.x,
  );
  return found[0] ?? null;
}

/** The drive of the town's pizzeria as it stands now, clear of every other plot and building. */
export function pizzeriaDriveFor(
  layout: Pick<TownLayout, "cells" | "size">,
  state: WorldState,
): PizzeriaDrive | null {
  const plots = Object.values(state.plots);
  const pizzeria = plots.find((p) => p.kind === "pizzeria");
  if (!pizzeria) return null;
  return pizzeriaDrive(layout, pizzeria, [
    ...plots.filter((p) => p !== pizzeria),
    ...Object.values(state.buildings).map((b) => b.spec.plot),
    ...landmarksFor(state.town.blocks).map((l) => l.rect),
  ]);
}

/**
 * Changes whenever a delivery's road could: a plot placed or moved, a door moved, a building put
 * up, or a tower becoming one that cooks its own or changing shape (where its door is, and which
 * side its ramp is on).
 * For whoever keeps routes from one frame to the next and needs to know when to find them again.
 */
export function deliveryRoutesKey(state: WorldState): string {
  return Object.values(state.plots)
    .map((p) => `${p.plotId}:${p.x},${p.y}:${p.entrance.x},${p.entrance.y}`)
    .concat(Object.keys(state.buildings))
    .concat(
      state.towerOrder.map((id) => {
        const tower = state.towers[id];
        // The shape says where the door is (a campus's is in its wing), and so where the road ends.
        return `${id}:${cooksItsOwn(tower) ? "kitchen" : "out"}:${tower?.shape}`;
      }),
    )
    .join("|");
}

export interface DeliveryRoute {
  /** The way out before the road: from under the pizzeria's awning and down its drive, or up a kitchen's ramp. Not road cells. */
  drive: GridPoint[];
  /** Road cells from the end of that drive to the tower's door. */
  path: GridPoint[];
  /** The ring of road round the tower's block, ridden while the call is still running. */
  loop: GridPoint[];
}

/**
 * The road a delivery to this tower takes: from the pizzeria to the road cell in front of the
 * tower's door, arriving with the tower on its right (`roadToDoor`), or, for a tower that cooks its
 * own, from its own kitchen and no further than its own block. Empty until the tower has a plot
 * and, for a tower that orders out, the town a pizzeria.
 */
export function deliveryRoute(
  layout: Pick<TownLayout, "cells" | "size">,
  state: WorldState,
  towerId: string,
): DeliveryRoute {
  const plots = Object.values(state.plots);
  const pizzeria = plots.find((p) => p.kind === "pizzeria");
  const tower = plots.find((p) => p.kind === "tower" && p.ownerId === towerId);
  if (tower && cooksItsOwn(state.towers[towerId])) {
    const ramp = kitchenDriveFor(layout, state, towerId);
    const way = findRoadPath(layout, ramp?.gate ?? tower.entrance, tower.entrance);
    return {
      drive: ramp && way.length > 0 ? [ramp.start] : [],
      path: way,
      loop: loopAround(layout, tower.entrance),
    };
  }
  if (!pizzeria || !tower) return { drive: [], path: [], loop: [] };
  const drive = pizzeriaDriveFor(layout, state);
  const from = drive?.gate ?? pizzeria.entrance;
  const path = roadToDoor(
    layout,
    from,
    drive ? { x: drive.dx, y: drive.dy } : null,
    tower,
    state.towers[towerId]?.shape ?? "",
  );
  const end = path[path.length - 1] ?? tower.entrance;
  return {
    drive: drive && path.length > 0 ? [drive.start, ...drive.cells] : [],
    path,
    loop: loopAround(layout, end),
  };
}

/**
 * How much longer than the shortest road a way that arrives with the tower on its right may be, in
 * cells: once round a block, two of its sides (a door five cells from the corner it has to come
 * round needs ten more).
 */
export const ARRIVE_DETOUR = 2 * PITCH;

/**
 * The road from `from` to a tower's front door, arriving with the tower on the right
 * (`approachHeading`) and never turning back, when that is at most `ARRIVE_DETOUR` longer than
 * the shortest road there; otherwise the shortest road to the cell the plot is known by.
 */
function roadToDoor(
  layout: Pick<TownLayout, "cells" | "size">,
  from: GridPoint,
  heading: GridPoint | null,
  plot: TowerPlot,
  shape: string,
): GridPoint[] {
  const door = frontDoorCell(plot, shape);
  if (door && isRoadCell(layout, door.x, door.y)) {
    const way = findRoadPathArriving(layout, from, heading, door, approachHeading(plot));
    const shortest = findRoadPath(layout, from, door);
    if (way.length > 0 && way.length <= shortest.length + ARRIVE_DETOUR) return way;
  }
  return findRoadPath(layout, from, plot.entrance);
}

/**
 * Where a scooter is after riding `cells` cells of its route. Nobody knows
 * how long a call takes, so past the end of the path it slows down and
 * circles the tower's block until the call is done.
 */
export function positionOnRoute(route: Pick<DeliveryRoute, "path" | "loop">, cells: number): GridPoint {
  const { path, loop } = route;
  if (path.length === 0) return { x: 0, y: 0 };
  const at = (list: GridPoint[], t: number): GridPoint => {
    const i = Math.floor(t);
    const a = list[i % list.length] as GridPoint;
    const b = list[(i + 1) % list.length] as GridPoint;
    const f = t - i;
    return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f };
  };
  if (cells < path.length - 1) return at(path, Math.max(0, cells));
  if (loop.length < 2) return path[path.length - 1] as GridPoint;
  return at(loop, (cells - (path.length - 1)) * 0.6);
}

/**
 * One continuous ride: down the pizzeria's drive, out along the road to the
 * tower's door, then round the tower's block as many times as the call
 * takes, passing the door once a lap. Distances are in cells. A scooter is
 * a single number on this track, so it can never leave it or jump: it only
 * moves along.
 *
 * Every corner is a quarter of a circle, so a scooter keeps its speed
 * through it and its nose follows the curve (a fillet: the arc that touches
 * both roads). The door is never rounded off: it is the middle of its cell.
 */
export interface DeliveryTrack {
  /** The line a scooter rides, corners rounded. Whole numbers are the middles of cells. */
  points: GridPoint[];
  /** The distance along the track at each point. */
  at: number[];
  /** Where the pizzeria's drive meets the edge of the road. 0 when there is no drive. */
  kerbAt: number;
  /** Where scooters wait their turn on the drive, just short of the road. 0 when there is no drive. */
  stopAt: number;
  /** How far along the door is, on the way out. */
  doorAt: number;
  /** The length of one lap of the block; 0 when the block has no ring of road to ride. */
  lap: number;
  /** Where each corner's curve starts and ends, so a scooter can slow for it. */
  bends: Array<{ from: number; to: number }>;
}

/** The radius of a corner, in cells. A road is one cell wide, so this keeps the curve inside it. */
const TURN = 0.4;
/** Straight pieces a corner's curve is drawn with. */
const ARC_STEPS = 8;
/** How far short of the road's edge a scooter waits on the drive. */
const STOP_SHORT = 0.25;

export function deliveryTrack(route: DeliveryRoute): DeliveryTrack {
  const door = route.path[route.path.length - 1];
  if (!door) return { points: [], at: [], kerbAt: 0, stopAt: 0, doorAt: 0, lap: 0, bends: [] };
  const out: GridPoint[] = [...route.drive, ...route.path].map((p) => ({ x: p.x, y: p.y }));
  const doorIndex = out.length - 1;
  const gateIndex = route.drive.length;

  // The lap starts and ends at the door. It only counts if the door is on the ring itself: a ring
  // that starts somewhere else would need a hop across the block to reach.
  const ring = route.loop;
  const start = ring.findIndex((p) => p.x === door.x && p.y === door.y);
  let lapPoints: GridPoint[] = [];
  if (start !== -1 && ring.length >= 4) {
    lapPoints = [...ring.slice(start + 1), ...ring.slice(0, start + 1)];
    // Ride on the way the scooter is already facing, not back the way it came.
    const before = out[doorIndex - 1];
    const first = lapPoints[0] as GridPoint;
    if (before && (first.x - door.x) * (door.x - before.x) + (first.y - door.y) * (door.y - before.y) < 0) {
      lapPoints = [...ring.slice(0, start).reverse(), ...ring.slice(start).reverse()];
    }
    // A ring with a gap in it (a road cell missing at the town's edge) cannot be ridden.
    let from = door;
    for (const p of lapPoints) {
      if (Math.abs(p.x - from.x) + Math.abs(p.y - from.y) !== 1) lapPoints = [];
      from = p;
    }
  }
  const coarse = [...out, ...lapPoints];

  const points: GridPoint[] = [];
  const at: number[] = [];
  const bends: Array<{ from: number; to: number }> = [];
  let length = 0;
  const add = (p: GridPoint): void => {
    const last = points[points.length - 1];
    if (last) length += Math.hypot(p.x - last.x, p.y - last.y);
    points.push(p);
    at.push(length);
  };
  let doorAt = 0;
  let gateAt = 0;
  for (let i = 0; i < coarse.length; i++) {
    const p = coarse[i] as GridPoint;
    const a = coarse[i - 1];
    const b = coarse[i + 1];
    const corner = a && b && i !== doorIndex ? cornerAt(a, p, b) : null;
    if (!corner) {
      add(p);
      if (i === doorIndex) doorAt = length;
      if (i === gateIndex) gateAt = length;
      continue;
    }
    // The curve touches the road in and the road out, `r` short of the corner on each.
    const { r, d1, d2 } = corner;
    const ox = p.x - r * d1.x + r * d2.x;
    const oy = p.y - r * d1.y + r * d2.y;
    add({ x: p.x - r * d1.x, y: p.y - r * d1.y });
    const from = length;
    for (let k = 1; k <= ARC_STEPS; k++) {
      const t = (k / ARC_STEPS) * (Math.PI / 2);
      const c = Math.cos(t);
      const s = Math.sin(t);
      add({ x: ox + r * (-d2.x * c + d1.x * s), y: oy + r * (-d2.y * c + d1.y * s) });
    }
    bends.push({ from, to: length });
    // The middle of the corner's cell is not on the curve: measure the drive's end from where the curve began.
    if (i === gateIndex) gateAt = from + r;
  }
  const kerbAt = route.drive.length > 0 ? Math.max(0, gateAt - 0.5) : 0;
  return {
    points,
    at,
    kerbAt,
    stopAt: Math.max(0, kerbAt - STOP_SHORT),
    doorAt,
    lap: lapPoints.length > 0 ? length - doorAt : 0,
    bends,
  };
}

/** A right-angle corner at `p` on the way from `a` to `b`: its radius and the two directions. Null when the way goes straight on. */
function cornerAt(
  a: GridPoint,
  p: GridPoint,
  b: GridPoint,
): { r: number; d1: GridPoint; d2: GridPoint } | null {
  const la = Math.hypot(p.x - a.x, p.y - a.y);
  const lb = Math.hypot(b.x - p.x, b.y - p.y);
  if (la < 1e-6 || lb < 1e-6) return null;
  const d1 = { x: (p.x - a.x) / la, y: (p.y - a.y) / la };
  const d2 = { x: (b.x - p.x) / lb, y: (b.y - p.y) / lb };
  // Only a square corner is rounded: straight on needs nothing, and a road never doubles back.
  if (Math.abs(d1.x * d2.x + d1.y * d2.y) > 1e-6) return null;
  const r = Math.min(TURN, la / 2, lb / 2);
  return r < 0.05 ? null : { r, d1, d2 };
}

/** A distance on the track, with laps folded back onto the one lap that is stored. */
function foldLaps(track: DeliveryTrack, s: number): number {
  const end = track.doorAt + track.lap;
  if (s <= track.doorAt || track.lap <= 0) return Math.max(0, Math.min(s, end));
  return track.doorAt + ((s - track.doorAt) % track.lap);
}

function rawPoint(track: DeliveryTrack, s: number): GridPoint {
  const { points, at } = track;
  if (points.length === 0) return { x: 0, y: 0 };
  const d = foldLaps(track, s);
  let lo = 0;
  let hi = at.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if ((at[mid] as number) <= d) lo = mid;
    else hi = mid;
  }
  const a = points[lo] as GridPoint;
  const b = points[hi] as GridPoint;
  const span = (at[hi] as number) - (at[lo] as number);
  const f = span > 0 ? Math.min(1, Math.max(0, (d - (at[lo] as number)) / span)) : 0;
  return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f };
}

/** How far each side of a scooter its heading is read from, in cells: short, so it follows a curve. */
const HEADING = 0.1;

/**
 * Where a scooter is at distance `s`, and which way it faces. The place is
 * exactly on the track, so equal steps of `s` are equal steps on the
 * ground, through corners too. The heading is the direction of the track
 * just behind to just ahead: on a curve, its tangent.
 */
export function pointOnTrack(
  track: DeliveryTrack,
  s: number,
): { x: number; y: number; dx: number; dy: number } {
  if (track.points.length === 0) return { x: 0, y: 0, dx: 0, dy: 1 };
  const p = rawPoint(track, s);
  const a = rawPoint(track, Math.max(0, s - HEADING));
  const b = rawPoint(track, s + HEADING);
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  if (len < 1e-6) return { x: p.x, y: p.y, dx: 0, dy: 1 };
  return { x: p.x, y: p.y, dx: dx / len, dy: dy / len };
}

/**
 * How fast the heading `pointOnTrack` gives turns at distance `s`, in radians a cell: positive
 * when it turns towards (-dy, dx), the side a positive lane offset is on. Read from the heading
 * itself, so it agrees with where a scooter is drawn, through the start and end of a bend too.
 */
export function curvatureAt(track: DeliveryTrack, s: number): number {
  if (track.points.length === 0) return 0;
  const h = 0.03;
  const a = pointOnTrack(track, Math.max(0, s - h));
  const b = pointOnTrack(track, s + h);
  const turn = Math.atan2(a.dx * b.dy - a.dy * b.dx, a.dx * b.dx + a.dy * b.dy);
  return turn / (s + h - Math.max(0, s - h));
}

/**
 * The corners within `within` cells ahead of distance `s`, and the one it is in: how far along
 * each starts (0 inside it) and how sharply it turns, in radians a cell, signed as `curvatureAt`.
 * Corners past the end of a lap are found on the next one.
 */
export function bendsAhead(
  track: DeliveryTrack,
  s: number,
  within: number,
): Array<{ gap: number; curvature: number }> {
  const d = foldLaps(track, s);
  const out: Array<{ gap: number; curvature: number }> = [];
  const laps = track.lap > 0 ? [0, track.lap] : [0];
  for (const bend of track.bends) {
    // Every corner is a quarter turn (`cornerAt` rounds only square ones); which way, the roads
    // either side of it say.
    const length = bend.to - bend.from;
    if (length <= 0) continue;
    let curvature: number | null = null;
    for (const shift of laps) {
      // A corner on the way out is not on the lap.
      if (shift > 0 && bend.from < track.doorAt) continue;
      const from = bend.from + shift;
      const to = bend.to + shift;
      if (to < d || from - d > within) continue;
      if (curvature === null) {
        const a = pointOnTrack(track, Math.max(0, bend.from - 0.15));
        const b = pointOnTrack(track, bend.to + 0.15);
        curvature = (Math.sign(a.dx * b.dy - a.dy * b.dx) * Math.PI) / 2 / length;
      }
      out.push({ gap: Math.max(0, from - d), curvature });
    }
  }
  return out;
}

/** How far along the track the nearest corner's curve is, ahead or behind: 0 inside one. */
export function distanceToBend(track: DeliveryTrack, s: number): number {
  const d = foldLaps(track, s);
  let nearest = Number.POSITIVE_INFINITY;
  for (const bend of track.bends) {
    const gap = d < bend.from ? bend.from - d : d > bend.to ? d - bend.to : 0;
    if (gap < nearest) nearest = gap;
  }
  return nearest;
}

/** The next time the track passes the door at or after distance `s`. */
export function nextDoor(track: DeliveryTrack, s: number): number {
  if (s <= track.doorAt || track.lap <= 0) return track.doorAt;
  return track.doorAt + Math.ceil((s - track.doorAt) / track.lap - 1e-9) * track.lap;
}
