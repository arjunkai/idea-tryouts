import { type AppEvent, reduceEvents, type WorldState } from "@agent-city/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import firstRound from "../../fixtures/events/first-round.jsonl?raw";

const asked: string[] = [];
const answers = (what: string, answer: unknown): Promise<unknown> => {
  asked.push(what);
  return Promise.resolve(answer);
};
vi.mock("./api", () => ({
  failed: () => false,
  api: {
    usage: () => answers("usage", { towers: [] }),
    calls: () => answers("calls", []),
    estimate: () => answers("estimate", { estimate: {}, jury: [], outside: [] }),
  },
}));

const events = firstRound
  .split("\n")
  .filter((line) => line.trim() !== "")
  .map((line) => JSON.parse(line) as AppEvent);
const start = events.find((e) => e.type === "round.started");
const during = (): WorldState => reduceEvents(events.filter((e) => e.seq <= (start?.seq ?? 0)));

describe("what is asked for before a page is opened", () => {
  afterEach(() => void asked.splice(0));

  it("is New round's figures, Usage and the newest requests once no round runs", async () => {
    const { warmFiguresAndCalls } = await import("./warmanswers");
    await warmFiguresAndCalls(reduceEvents(events), null);
    expect(asked).toContain("estimate");
    expect(asked.slice(-2)).toEqual(["usage", "calls"]);
  });

  // The app opened while a round ran asked for nothing, and a tower's card had no figure (2026-12-26).
  it("is Usage and the requests all the same while a round runs, and no figures for a next one", async () => {
    const { warmFiguresAndCalls } = await import("./warmanswers");
    await warmFiguresAndCalls(during(), null);
    expect(asked).toEqual(["usage", "calls"]);
  });
});
