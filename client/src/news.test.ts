import { type AppEvent, reduceEvents, type WorldState } from "@agent-city/shared";
import { describe, expect, it } from "vitest";
import firstRound from "../../fixtures/events/first-round.jsonl?raw";
import seasonOne from "../../fixtures/events/season-one.jsonl?raw";
import { ceremonyWaitsSince, isNews, roundEndedAt, runEndedAt } from "./news";

const log = (raw: string): AppEvent[] =>
  raw
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line) as AppEvent);
const first = log(firstRound);
const season = log(seasonOne);

describe("what is new beside a page in the menu (decision 522)", () => {
  it("is nothing while a round runs, and the round's end once it is over", () => {
    const end = first.find((e) => e.type === "round.finished") as AppEvent;
    expect(roundEndedAt(reduceEvents(first.filter((e) => e.seq < end.seq)))).toBeNull();
    expect(roundEndedAt(reduceEvents(first))).toBe(end.ts);
  });

  it("waits for the end of a run of rounds, not of each round in it", () => {
    const state: WorldState = reduceEvents(first);
    state.autoplay = { ...state.autoplay, on: true, roundsLeft: 2 };
    expect(roundEndedAt(state)).toBeNull();
    expect(runEndedAt(state)).toBeNull();
    state.autoplay = { ...state.autoplay, on: false, roundsLeft: 0, reason: "All 3 rounds ran.", at: 77 };
    expect(roundEndedAt(state)).not.toBeNull();
    expect(runEndedAt(state)).toBe(77);
  });

  it("names a season whose ceremony waits, and none once it was watched", () => {
    const state = reduceEvents(season);
    const ended = state.game.seasons.at(-1);
    if (!ended) throw new Error("the fixture has no season");
    state.ceremonies = {};
    expect(ceremonyWaitsSince(state)).toBe(ended.endedAt);
    for (const s of state.game.seasons) state.ceremonies[s.season] = { at: 1, skipped: false };
    expect(ceremonyWaitsSince(state)).toBeNull();
  });

  it("is news only until it has been read", () => {
    expect(isNews(10, 9)).toBe(true);
    expect(isNews(10, 10)).toBe(false);
    expect(isNews(null, 0)).toBe(false);
  });
});
