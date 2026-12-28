import { readFileSync } from "node:fs";
import path from "node:path";
import {
  type AppEvent,
  findTownThing,
  neverConnected,
  reduceEvents,
  roundStatus,
  townLink,
  townStatus,
  townThings,
  type WorldState,
} from "@agent-city/shared";
import { describe, expect, it } from "vitest";
import { REPO_ROOT } from "../config";
import { FIXTURE_NAMES } from "./fixtures";

/**
 * The town's HUD reads two selectors: what the status line says, and what
 * can be selected with its address. Both are checked on the recorded logs,
 * replayed to the moments the line has to change.
 */

const dir = path.join(REPO_ROOT, "fixtures", "events");
const events = (name: string): AppEvent[] =>
  readFileSync(path.join(dir, `${name}.jsonl`), "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as AppEvent);
const upTo = (log: AppEvent[], seq: number): WorldState => reduceEvents(log.filter((e) => e.seq <= seq));
const seqOf = (log: AppEvent[], match: (e: AppEvent) => boolean): number => {
  const event = log.find(match);
  if (!event) throw new Error("no such event in the fixture");
  return event.seq;
};

describe("the town's status line", () => {
  it("season-one: a tower that was never connected stays off the line; one stopped by its limit goes on it", () => {
    const log = events("season-one");
    const cut = seqOf(
      log,
      (e) => e.type === "tower.status_changed" && /Open the Ollama app/.test(e.payload.reason),
    );
    // Before anybody looked for it, nothing is stopped in the town.
    expect(townStatus(upTo(log, cut - 1)).kind).toBe("none");
    // The local tower has no program behind it and never had: its building says so, the line does not.
    const afterCut = upTo(log, cut);
    expect(afterCut.towers.ollama).toMatchObject({ status: "power_cut" });
    expect(afterCut.towers.ollama?.statusReason).toMatch(/Open the Ollama app/);
    expect(neverConnected(afterCut.towers.ollama as NonNullable<typeof afterCut.towers.ollama>)).toBe(true);
    expect(townStatus(afterCut).kind).not.toBe("tower");
    expect(townStatus(afterCut).kind).not.toBe("towers");

    // The practice tower has worked, so its stopping is news: it is on the line, alone.
    const frozen = seqOf(
      log,
      (e) => e.type === "tower.status_changed" && e.payload.status === "budget_frozen",
    );
    const stopped = townStatus(upTo(log, frozen));
    expect(stopped).toMatchObject({ kind: "tower", towerId: "mock", status: "budget_frozen" });
    if (stopped.kind === "tower") expect(stopped.since).toBeGreaterThan(0);

    const reopened = seqOf(
      log,
      (e) => e.seq > frozen && e.type === "tower.status_changed" && e.payload.status === "open",
    );
    expect(["none", "round"]).toContain(townStatus(upTo(log, reopened)).kind);
  });

  it("season-one: the season's end adds nothing to the line", () => {
    const log = events("season-one");
    const end = seqOf(log, (e) => e.type === "season.ended");
    expect(["none", "round"]).toContain(townStatus(upTo(log, end)).kind);
  });

  it("a tower that has answered a call and then loses its power is news", () => {
    const log = events("season-one");
    const cut = seqOf(
      log,
      (e) => e.type === "tower.status_changed" && e.towerId === "ollama" && e.payload.status === "power_cut",
    );
    const state = upTo(log, cut);
    const tower = state.towers.ollama as NonNullable<typeof state.towers.ollama>;
    tower.totals.calls = 3;
    expect(neverConnected(tower)).toBe(false);
    expect(townStatus(state)).toMatchObject({
      kind: "tower",
      towerId: "ollama",
      status: "power_cut",
      since: tower.statusSince,
    });
    // With the tower's notice closed, the line falls back to the round, or to nothing.
    expect(["none", "round"]).toContain(roundStatus(state).kind);
  });

  it("only a wait on set-up can be never connected: a break or a fault is news from the first", () => {
    const totals = {
      calls: 0,
      cachedCalls: 0,
      failedCalls: 0,
      tokens: 0,
      pizzas: 0,
      costUsd: 0,
      equivCostUsd: 0,
    };
    expect(neverConnected({ status: "power_cut", totals })).toBe(true);
    expect(neverConnected({ status: "for_lease", totals })).toBe(true);
    expect(neverConnected({ status: "maintenance", totals })).toBe(false);
    expect(neverConnected({ status: "on_break", totals })).toBe(false);
    expect(neverConnected({ status: "power_cut", totals: { ...totals, calls: 1 } })).toBe(false);
    // A failed call is not an answer.
    expect(neverConnected({ status: "power_cut", totals: { ...totals, failedCalls: 4 } })).toBe(true);
  });

  it("cloud-towers: a round running, short-staffed ignored, a break with a back-at time, then an outage beside it", () => {
    const log = events("cloud-towers");
    const short = seqOf(
      log,
      (e) => e.type === "tower.status_changed" && e.payload.status === "short_staffed",
    );
    const running = townStatus(upTo(log, short));
    expect(running).toMatchObject({ kind: "round", roundNumber: 1, practice: false, roundsLeft: null });
    if (running.kind === "round") {
      expect(running.stepNumber).toBeGreaterThanOrEqual(1);
      expect(running.stepNumber).toBeLessThanOrEqual(running.stepCount);
    }

    const pause = seqOf(log, (e) => e.type === "tower.status_changed" && e.payload.status === "on_break");
    const onBreak = townStatus(upTo(log, pause));
    expect(onBreak).toMatchObject({ kind: "tower", towerId: "openrouter", status: "on_break" });
    if (onBreak.kind === "tower") expect(onBreak.backAt).toBeGreaterThan(0);

    const outage = seqOf(log, (e) => e.type === "tower.status_changed" && e.payload.status === "maintenance");
    const two = townStatus(upTo(log, outage));
    expect(two).toMatchObject({ kind: "towers" });
    if (two.kind === "towers") expect(two.towerIds).toEqual(["openrouter", "nvidia"]);
  });

  it("first-round: a practice round says so, and the line goes when it ends", () => {
    const log = events("first-round");
    const step = seqOf(log, (e) => e.type === "round.step_started" && e.payload.index === 3);
    expect(townStatus(upTo(log, step))).toMatchObject({ kind: "round", practice: true, stepNumber: 3 });
    const finished = seqOf(log, (e) => e.type === "round.finished");
    expect(townStatus(upTo(log, finished)).kind).toBe("none");
  });

  it("counts the rounds left while several play in a row", () => {
    const log = events("first-round");
    const step = seqOf(log, (e) => e.type === "round.step_started");
    const state = upTo(log, step);
    state.autoplay = { on: true, roundsLeft: 4, reason: "", at: 0 };
    // Four left with the one being played: three after it. Asked to stop, none.
    expect(townStatus(state)).toMatchObject({ kind: "round", roundsLeft: 3, stopping: false });
    state.autoplay = { on: true, roundsLeft: 0, reason: "", at: 0 };
    expect(townStatus(state)).toMatchObject({ kind: "round", roundsLeft: 0, stopping: true });
  });
});

describe("things in the town", () => {
  for (const name of FIXTURE_NAMES) {
    it(`${name}: no two things share an address, and every address finds its thing`, () => {
      const log = events(name);
      // Mid-round as well as at the end: whiteboard notes exist only while a round runs.
      const midRound = seqOf(log, (e) => e.type === "idea.drafted");
      for (const state of [upTo(log, midRound + 5), reduceEvents(log)]) {
        const things = townThings(state);
        expect(things.length).toBeGreaterThan(0);
        const ids = things.map((t) => t.id);
        expect(new Set(ids).size, `duplicate ids in ${name}`).toBe(ids.length);
        for (const thing of things) {
          expect(thing.link).toBe(townLink(thing.kind, thing.refId));
          const id = decodeURIComponent(thing.link.slice("#/town/".length));
          expect(findTownThing(state, id)).toEqual(thing);
        }
      }
    });
  }

  it("lists towers, people, buildings and places, with the built idea, and no field office before the test site (decision 418)", () => {
    const state = reduceEvents(events("season-one"));
    const things = townThings(state);
    const groups = [...new Set(things.map((t) => t.group))];
    expect(groups).toEqual(["towers", "people", "buildings", "places"]);
    expect(things.some((t) => t.kind === "building")).toBe(true);
    // Ideas in testing are on My ideas until the test site opens: no noticeboard, so no field office.
    expect(things.some((t) => t.kind === "field_office")).toBe(false);
    expect(things.filter((t) => t.kind === "pizzeria")).toHaveLength(1);
    expect(findTownThing(state, "no-such-thing")).toBeNull();
  });
});
