import { describe, expect, it } from "vitest";
import { pointsToLetter } from "../grades";
import type { WorldState } from "../state";
import { gradeTracking, TRACK_MIN } from "./tracking";

/** Rounds of three ideas each; the first of each round is the best by the office vote. */
function world(rounds: number, extra: (round: number, k: number) => Record<string, unknown> = () => ({})) {
  const ideas: Record<string, unknown> = {};
  const roundMap: Record<string, unknown> = {};
  const tests: Record<string, unknown> = {};
  for (let r = 0; r < rounds; r++) {
    roundMap[`r${r}`] = { league: "real", number: r + 1 };
    for (let k = 0; k < 3; k++) {
      const overall = 3.5 - k;
      const more = extra(r, k);
      const testResult = more.test as string | undefined;
      if (testResult) tests[`t${r}-${k}`] = { result: testResult };
      ideas[`r${r}-i${k}`] = {
        id: `r${r}-i${k}`,
        roundId: `r${r}`,
        mergedInto: null,
        testLogIds: testResult ? [`t${r}-${k}`] : [],
        evidence: { rarity: more.rarity === undefined ? null : { rarity: more.rarity, practice: false } },
        score: {
          overall,
          letter: pointsToLetter(overall),
          final: { originality: (more.originality as number | undefined) ?? overall },
          dimLetters: { originality: pointsToLetter(overall), usefulness: pointsToLetter(overall - 0.3) },
        },
      };
    }
  }
  return {
    ideas,
    rounds: roundMap,
    roundOrder: Object.keys(roundMap),
    tests,
  } as unknown as WorldState;
}

describe("what the grades track (decision 209)", () => {
  it("names the best idea of each round, not the mean", () => {
    const tracking = gradeTracking(world(2), "real");
    expect(tracking.rounds).toHaveLength(2);
    expect(tracking.rounds[0]?.best).toMatchObject({ ideaId: "r0-i0", letter: pointsToLetter(3.5) });
    expect(gradeTracking(world(2), "mock").rounds).toHaveLength(0);
  });

  it("leaves out a round the owner has still to rate blind (decision 494)", () => {
    const state = world(2);
    (state.rounds.r1 as { gradesHidden: boolean }).gradesHidden = true;
    expect(gradeTracking(state, "real").rounds.map((r) => r.round)).toEqual([1]);
    (state.rounds.r1 as { gradesHidden: boolean }).gradesHidden = false;
    expect(gradeTracking(state, "real").rounds).toHaveLength(2);
  });

  it("says where tested ideas sat only once enough have passed and failed", () => {
    const few = gradeTracking(
      world(2, (_r, k) => ({ test: k === 0 ? "pass" : "fail" })),
      "real",
    );
    expect(few.tests.passed).toEqual({ n: 2, meanPlace: null });
    const many = gradeTracking(
      world(TRACK_MIN, (_r, k) => ({ test: k === 0 ? "pass" : k === 2 ? "fail" : undefined })),
      "real",
    );
    expect(many.tests.passed).toEqual({ n: TRACK_MIN, meanPlace: 1 });
    expect(many.tests.failed).toEqual({ n: TRACK_MIN, meanPlace: 0 });
  });

  it("gives the rarity spread per round, and catches rarer ideas being marked down", () => {
    const tracking = gradeTracking(
      world(2, (_r, k) => ({ rarity: 0.2 + 0.3 * k, originality: 4 - k })),
      "real",
    );
    expect(tracking.rounds[0]?.rarity).toEqual({ low: 0.2, high: 0.8, scored: 3 });
    expect(tracking.originalityByRarity?.n).toBe(6);
    expect(tracking.originalityByRarity?.r).toBeLessThan(-0.9);
    // All as rare as each other: no correlation, which was shown as r = 0.00.
    const flat = gradeTracking(
      world(2, (_r, k) => ({ rarity: 0.8, originality: 4 - k })),
      "real",
    );
    expect(flat.originalityByRarity).toEqual({ r: null, n: 6 });
    expect(
      gradeTracking(
        world(1, () => ({ rarity: 0.5 })),
        "real",
      ).originalityByRarity,
    ).toBeNull();
  });
});
