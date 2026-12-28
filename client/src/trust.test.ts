import type { WorldState } from "@agent-city/shared";
import { describe, expect, it } from "vitest";
import { S } from "./strings";
import { testedOn, trustAnswer, trustOwner } from "./trust";

const setup = (judgeModel: string, items: number, beatsBaseline: boolean) => ({
  judgeModel,
  items,
  beatsBaseline,
});
const world = (setups: ReturnType<typeof setup>[]): WorldState =>
  ({
    settings: {},
    roundOrder: [],
    rounds: {},
    ideas: {},
    ideaOrder: [],
    agents: {},
    lab: { runs: setups.length > 0 ? [{ setups }] : [] },
  }) as unknown as WorldState;

describe("can you trust the letters (decision 571)", () => {
  it("says so when no judge has been tried on real launches", () => {
    expect(testedOn(world([]))).toBeNull();
    expect(trustAnswer(world([]))).toBe(`${S.body.trustUntested} ${S.body.trustRate}`);
  });

  it("counts each judge's launches once, over the places they came from", () => {
    const state = world([
      setup("a", 17, false),
      setup("a", 18, false),
      setup("b", 17, false),
      setup("b", 18, false),
    ]);
    expect(testedOn(state)).toEqual({ items: 35, judges: 2, beat: 0 });
    expect(trustAnswer(state)).toContain("Tested on 35 real launches, no judge clearly beat a simple guess.");
  });

  it("says how many beat the guess once one does, and still answers not yet", () => {
    const state = world([setup("a", 17, true), setup("a", 18, false), setup("b", 35, false)]);
    expect(trustAnswer(state)).toContain("1 of 2 judges beat a simple guess");
    expect(trustAnswer(state).startsWith("Not yet.")).toBe(true);
  });

  const agreed = (rounds: number, pairs: number, agreeing: number, low: number) => ({
    rounds,
    pairs,
    agreeing,
    low,
    high: 1,
    share: agreeing / pairs,
    p: null,
  });
  it("counts the rounds left to five, and then says what was found, also where that is nothing (12)", () => {
    expect(trustOwner(agreed(1, 6, 3, 0.2))).toBe(
      "Not yet. So far they put 3 of 6 pairs of ideas in your order. Rate 4 more rounds to know.",
    );
    expect(trustOwner(agreed(4, 60, 30, 0.2))).toContain("Rate 1 more round to know.");
    for (const rounds of [5, 6, 7])
      expect(trustOwner(agreed(rounds, 112, 20, 0.1))).toBe(
        `No. They agree with you no better than chance: 20 of 112 pairs of ideas in your order, over ${rounds} rounds.`,
      );
    expect(trustOwner(agreed(6, 80, 60, 0.6))).toContain("more often than chance: 60 of 80 pairs");
    // Few pairs say nothing yet, and it says how many it takes.
    expect(trustOwner(agreed(6, 12, 9, 0.55))).toContain("It takes 30 pairs to know.");
  });
});
