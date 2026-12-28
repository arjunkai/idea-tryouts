import { describe, expect, it } from "vitest";
import {
  addDimMoments,
  type CombineIdea,
  combineOfficeVote,
  DEFAULT_COMBINE_SETTINGS,
  type DimMoments,
  EMPTY_REGRESSION,
  emptyDimMoments,
  type GradeInput,
  type IdeaScore,
} from "../grades";
import { rngFromString } from "../rng";
import type { IdeaState } from "../state";
import { COMPARE_MIN_GRADERS, compareIdeas } from "./compare";

const flat = (p: number) => ({ originality: p, usefulness: p, doability: p, wow: p });

/** Three ideas graded by `n` peers: "top" clearly best, "near" and "close" nearly level. */
function scores(n: number): IdeaScore[] {
  const ideas: CombineIdea[] = ["top", "near", "close"].map((ideaId) => ({
    ideaId,
    authorId: `a-${ideaId}`,
    authorFamily: "qwen",
    wordCount: 100,
  }));
  const grades: GradeInput[] = [];
  for (let g = 0; g < n; g++) {
    const wobble = g % 2 === 0 ? 0.3 : -0.3;
    for (const [ideaId, p] of [
      ["top", 3.7],
      ["near", 2.5 + wobble],
      ["close", 2.5 - wobble],
    ] as const)
      grades.push({
        graderId: `g${g}`,
        graderKind: "peer",
        graderFamily: "gemma",
        phrasing: "P1",
        target: { kind: "idea", ideaId },
        points: flat(p),
      });
  }
  const graderMoments: Record<string, DimMoments> = {};
  let town = emptyDimMoments();
  for (const g of grades) {
    const key = `${g.graderId}|${g.phrasing}`;
    graderMoments[key] = addDimMoments(graderMoments[key] ?? emptyDimMoments(), g.points);
    town = addDimMoments(town, g.points);
  }
  return combineOfficeVote({
    ideas,
    grades,
    graderMoments,
    town,
    favouritism: {},
    lengthHistory: EMPTY_REGRESSION,
    settings: { ...DEFAULT_COMBINE_SETTINGS, bootstrapResamples: 400 },
    rng: rngFromString("compare"),
  }).ideas;
}

const asIdea = (s: IdeaScore, roundId = "r1") =>
  ({ id: s.ideaId, roundId, score: s }) as unknown as Pick<IdeaState, "id" | "roundId" | "score">;

describe("two ideas compared over the bootstrap's resamples (research 72)", () => {
  it("records, for each pair, how often each came out above the other, adding up to the resamples", () => {
    const list = scores(8);
    const by = Object.fromEntries(list.map((s) => [s.ideaId, s])) as Record<string, IdeaScore>;
    const [topOverNear, of] = (by.top as IdeaScore).above.near as [number, number];
    expect(of).toBe(400);
    expect(topOverNear).toBe(400);
    const nearOverClose = (by.near as IdeaScore).above.close as [number, number];
    const closeOverNear = (by.close as IdeaScore).above.near as [number, number];
    expect(nearOverClose[0] + closeOverNear[0]).toBe(400);
    // Level on average: neither is above in nearly every resample.
    expect(nearOverClose[0]).toBeGreaterThan(40);
    expect(nearOverClose[0]).toBeLessThan(360);
  });

  it("shows the count with enough graders, says too few under the floor, and nothing across rounds", () => {
    const list = scores(8);
    const top = list.find((s) => s.ideaId === "top") as IdeaScore;
    const near = list.find((s) => s.ideaId === "near") as IdeaScore;
    expect(compareIdeas(asIdea(top), asIdea(near))).toEqual({ kind: "shown", above: 400, of: 400 });
    expect(compareIdeas(asIdea(top), asIdea(near, "r2"))).toEqual({ kind: "none" });
    expect(compareIdeas(asIdea(top), asIdea(top))).toEqual({ kind: "none" });
    const few = scores(COMPARE_MIN_GRADERS - 1);
    expect(compareIdeas(asIdea(few[0] as IdeaScore), asIdea(few[1] as IdeaScore))).toEqual({
      kind: "few",
      graders: COMPARE_MIN_GRADERS - 1,
    });
  });

  it("is not recorded for a round scored before the counts were kept", () => {
    const [a, b] = scores(8) as [IdeaScore, IdeaScore];
    const { above: _gone, ...older } = a;
    expect(compareIdeas(asIdea({ ...older } as IdeaScore), asIdea(b))).toEqual({ kind: "none" });
  });
});
