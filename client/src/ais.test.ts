import type { WorldState } from "@agent-city/shared";
import { describe, expect, it } from "vitest";
import { keepsFailing } from "./ais";

/** A town with one AI: what it was asked in its one round, by model. */
const town = (
  outcomes: Record<string, string[]>,
  settings: Record<string, unknown> = {},
  model: string | null = null,
) => {
  const all = Object.values(outcomes).flat();
  const ok = all.filter((o) => o === "ok").length;
  return {
    settings,
    roundOrder: ["r1"],
    rounds: { r1: { usage: { groq: { calls: ok, failedCalls: all.length - ok } } } },
    towers: {
      groq: {
        id: "groq",
        model,
        modelOutcomes: Object.fromEntries(
          Object.entries(outcomes).map(([m, o]) => [m, { outcomes: o, last: 1, lastRound: "r1" }]),
        ),
      },
    },
  } as unknown as WorldState;
};
const times = (n: number, what: string): string[] => Array.from({ length: n }, () => what);

describe("an AI that keeps failing", () => {
  it("is one that failed more than it answered lately, out of enough", () => {
    expect(keepsFailing(town({ old: [...times(6, "timeout"), ...times(2, "ok")] }), "groq")).toBe(true);
    expect(keepsFailing(town({ old: [...times(2, "timeout"), ...times(6, "ok")] }), "groq")).toBe(false);
    expect(keepsFailing(town({ old: times(3, "timeout") }), "groq")).toBe(false);
  });

  it("isn't held to what its old model failed at once the owner has picked another", () => {
    const old = times(9, "timeout");
    const picked = { "tower.groq.modelByTitle": { Intern: "new", Manager: "new" } };
    expect(keepsFailing(town({ old }, picked), "groq")).toBe(false);
    // Nor for the first few of the new one; but it is once that one fails as well.
    expect(keepsFailing(town({ old, new: times(3, "ok") }, picked), "groq")).toBe(false);
    expect(keepsFailing(town({ old, new: times(7, "error") }, picked), "groq")).toBe(true);
    // One the owner added has its model in the town itself.
    expect(keepsFailing(town({ old }, {}, "new"), "groq")).toBe(false);
    expect(keepsFailing(town({ old }, {}, "old"), "groq")).toBe(true);
  });

  it("is over once the last finished round it was asked in went right", () => {
    const after = (...rounds: [calls: number, failedCalls: number, status?: string][]) =>
      ({
        ...town({ old: times(9, "timeout") }),
        roundOrder: rounds.map((_, i) => `r${i}`),
        rounds: Object.fromEntries(
          rounds.map(([calls, failedCalls, status = "finished"], i) => [
            `r${i}`,
            { status, usage: calls + failedCalls > 0 ? { groq: { calls, failedCalls } } : {} },
          ]),
        ),
      }) as unknown as WorldState;
    expect(keepsFailing(after([0, 6], [1, 5]), "groq")).toBe(true);
    expect(keepsFailing(after([0, 6], [1, 5], [3, 0]), "groq")).toBe(false);
    // A round without it says nothing, and one that still runs may yet go wrong.
    expect(keepsFailing(after([0, 6], [3, 0], [0, 0]), "groq")).toBe(false);
    expect(keepsFailing(after([0, 6], [3, 0, "running"]), "groq")).toBe(true);
    expect(keepsFailing(after([0, 6], [3, 0], [0, 4]), "groq")).toBe(true);
  });
});
