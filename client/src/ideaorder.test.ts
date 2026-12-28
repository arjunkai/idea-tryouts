import {
  type AppEvent,
  type IdeaState,
  letterToPoints,
  reduceEvents,
  type WorldState,
} from "@agent-city/shared";
import { describe, expect, it } from "vitest";
import seasonOne from "../../fixtures/events/season-one.jsonl?raw";
import { byGrade, byRound } from "./ideaorder";

const world = (): WorldState =>
  reduceEvents(
    seasonOne
      .split("\n")
      .filter((l) => l.trim() !== "")
      .map((l) => JSON.parse(l) as AppEvent),
  );

describe("the order of Ideas", () => {
  it("never puts an idea with better grades under one with worse, by either grade", () => {
    const all = Object.values(world().ideas).filter((i) => i.score);
    const at = (i: IdeaState | undefined, line: "originality" | "usefulness"): number =>
      letterToPoints(i?.score?.dimLetters[line] ?? "F");
    for (const line of ["originality", "usefulness"] as const) {
      const other = line === "originality" ? "usefulness" : "originality";
      const sorted = byGrade(all, line);
      expect(sorted).toHaveLength(all.length);
      for (const [n, idea] of sorted.slice(1).entries()) {
        const over = sorted[n];
        expect(at(over, line)).toBeGreaterThanOrEqual(at(idea, line));
        // Better on both could stand lower while the order went by an average (three testers, 2026-12-24).
        expect(at(idea, line) > at(over, line) && at(idea, other) > at(over, other)).toBe(false);
        if (at(over, line) === at(idea, line))
          expect(at(over, other)).toBeGreaterThanOrEqual(at(idea, other));
      }
    }
  });

  it("leaves nobody out: ideas without a grade come last, by either grade (43)", () => {
    const all = Object.values(world().ideas);
    const never = all.filter((i) => !i.score).length;
    expect(never).toBeGreaterThan(0);
    for (const line of ["originality", "usefulness"] as const) {
      const sorted = byGrade(all, line);
      expect(sorted).toHaveLength(all.length);
      expect(sorted.slice(-never).every((i) => !i.score)).toBe(true);
    }
  });

  it("stands rounds that wait and follow each other as one stretch, each in its place", () => {
    const state = world();
    const ids = state.roundOrder;
    for (const n of [-1, -2, -4])
      (state.rounds[ids.at(n) ?? ""] as { gradesHidden: boolean }).gradesHidden = true;
    const stretches = byRound(state, Object.values(state.ideas));
    expect(stretches.slice(0, 3).map((s) => [s.hidden, s.rounds.length])).toEqual([
      [true, 2],
      [false, 1],
      [true, 1],
    ]);
    expect(stretches.flatMap((s) => s.ideas)).toHaveLength(Object.keys(state.ideas).length);
  });
});
