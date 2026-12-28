import { describe, expect, it } from "vitest";
import { callsAHireAdds } from "./estimate";
import { splitHalfAgreement } from "./evidence/agreement";
import { pairAgreement } from "./evidence/ranking";
import { shareBehind } from "./evidence/stats";
import { needsYou } from "./game/needs";
import { rngFromString } from "./rng";
import { DEFAULT_ROUND_SETTINGS } from "./settings";
import { initialState } from "./state";

/** Figures a page showed wrong, found by working each out again from the events. */
describe("figures worked out again", () => {
  it("is ahead only of the ideas it beats, not of itself or of its equals", () => {
    expect(shareBehind(5, [1, 2, 3, 4])).toBe(100);
    expect(shareBehind(3, [3, 3, 3, 3])).toBe(0);
    expect(shareBehind(2, [1, 2, 2, 3])).toBe(25);
    expect(shareBehind(2, [])).toBe(0);
  });

  // The same four letters average 4.225 in one order and 4.2250000000000005 in the other.
  const same = [(4.3 + 4.3 + 4.3 + 4) / 4, (4 + 4.3 + 4.3 + 4.3) / 4] as const;

  it("counts two grades that are equal but for rounding as a tie", () => {
    expect(same[0]).not.toBe(same[1]);
    const value = (id: string): number => (id === "a" ? same[0] : same[1]);
    expect(pairAgreement(["a", "b"], value)).toEqual({ agree: 0.5, pairs: 1 });
    expect(pairAgreement(["b", "a"], value)).toEqual({ agree: 0.5, pairs: 1 });
    const cells = [
      { ideaId: "a", graderId: "x", value: same[0] },
      { ideaId: "b", graderId: "x", value: same[1] },
      { ideaId: "a", graderId: "y", value: 1 },
      { ideaId: "b", graderId: "y", value: 2 },
    ];
    expect(splitHalfAgreement(cells, rngFromString("t"))).toBeNull();
  });

  it("counts all the calls a new hire adds, those made for them by the local models too", () => {
    const at = (id: string, policy: "local" | "subscription", agents: number) => ({
      id,
      policy,
      agents,
      opened: true,
    });
    // The server's own estimate rose by 6 and by 9 on such a town (2026-12-24); this said 4 and 7.
    const towers = [at("claude", "subscription", 3), at("ollama", "local", 20)];
    const settings = { ...DEFAULT_ROUND_SETTINGS, juryOneLinePerCall: true };
    expect(callsAHireAdds(towers, "claude", settings)).toBe(6);
    expect(callsAHireAdds(towers, "ollama", settings)).toBe(9);
    expect(callsAHireAdds(towers.slice(0, 1), "claude", settings)).toBe(4);
  });

  it("counts an idea with two dates due once, and asks for no ceremony that waits for ratings", () => {
    const state = initialState();
    state.ideas = {
      i: {
        id: "i",
        status: "shortlist",
        mergedInto: null,
        outcome: null,
        testLogIds: ["t"],
        decision: { killBy: "2026-01-02", recordedAt: 0 },
      },
    } as never;
    state.ideaOrder = ["i"];
    state.tests = { t: { testLogId: "t", testId: "T1", startDate: "2026-01-01", result: null } } as never;
    const now = Date.UTC(2026, 5, 1);
    expect(needsYou(state, now, 5)).toEqual([{ kind: "test", count: 1 }]);
    state.game.seasons.push({ season: 1 } as never);
    expect(needsYou(state, now, 5)).toContainEqual({ kind: "ceremony", season: 1 });
    state.rounds = { r: { id: "r", number: 3, gradesHidden: true, status: "running" } } as never;
    state.roundOrder = ["r"];
    expect(needsYou(state, now, 5)).toEqual([{ kind: "test", count: 1 }]);
  });
});
