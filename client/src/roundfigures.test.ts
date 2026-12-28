import { type AppEvent, reduceEvents, type WorldState } from "@agent-city/shared";
import { describe, expect, it } from "vitest";
import firstRound from "../../fixtures/events/first-round.jsonl?raw";
import type { EstimateView } from "./api";
import { figuresFor, isBusy, keepFigures, keptFigures, type RoundPlan, roundRequest } from "./roundfigures";

const events = firstRound
  .split("\n")
  .filter((line) => line.trim() !== "")
  .map((line) => JSON.parse(line) as AppEvent);
const done = (): WorldState => reduceEvents(events);
const ais = (state: WorldState): string[] => state.towerOrder.filter((id) => state.towers[id]?.opened);
const plan = (state: WorldState, change: Partial<RoundPlan> = {}): RoundPlan => ({
  brief: "",
  isPrivate: false,
  selected: ais(state),
  outsideOff: false,
  connected: true,
  ...change,
});

describe("the figures of New round, worked out before the page is opened", () => {
  it("are of one round only: whatever changes what a press gets asks for others", () => {
    const state = done();
    const now = figuresFor(state, plan(state));
    expect(figuresFor(done(), plan(state))).toBe(now);
    const others: [string, string][] = [
      ["an AI left out", figuresFor(state, plan(state, { selected: ais(state).slice(1) }))],
      ["a private question", figuresFor(state, plan(state, { isPrivate: true, brief: "A tool for bakers" }))],
      ["a question typed", figuresFor(state, plan(state, { brief: "A tool for bakers" }))],
      ["the outside judges left out", figuresFor(state, plan(state, { outsideOff: true }))],
      ["another limit", figuresFor({ ...state, settings: { ...state.settings, "tower.x": 1 } }, plan(state))],
      ["one more round", figuresFor({ ...state, roundOrder: [...state.roundOrder, "r2"] }, plan(state))],
    ];
    for (const [what, asks] of others) expect(asks, what).not.toBe(now);
    // The words themselves change nothing: a figure for each letter typed would never be there.
    expect(figuresFor(state, plan(state, { brief: "One" }))).toBe(
      figuresFor(state, plan(state, { brief: "Two" })),
    );
  });

  it("stand there again for the same round, and never for another", () => {
    const estimate = { estimate: {}, jury: [], outside: [] } as unknown as EstimateView;
    expect(keptFigures("this one")).toBeNull();
    keepFigures("this one", estimate);
    expect(keptFigures("this one")).toBe(estimate);
    expect(keptFigures("another")).toBeNull();
  });

  it("ask for exactly what Start would start", () => {
    const state = done();
    expect(roundRequest(plan(state, { brief: "  A tool  ", isPrivate: true, outsideOff: true }))).toEqual({
      brief: "A tool",
      private: true,
      towers: ais(state),
      resting: [],
      settings: { heldout: false },
    });
    expect(roundRequest(plan(state)).brief).toBeUndefined();
    expect(roundRequest(plan(state)).settings).toBeUndefined();
  });

  it("wait while a round runs", () => {
    const start = events.find((e) => e.type === "round.started");
    expect(isBusy(done())).toBe(false);
    expect(isBusy(reduceEvents(events.filter((e) => e.seq <= (start?.seq ?? 0))))).toBe(true);
  });
});
