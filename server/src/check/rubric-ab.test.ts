import { DIMENSIONS, type Dimension, type IdeaFields } from "@agent-city/shared";
import { describe, expect, it } from "vitest";
import { compareWays, StoredReport, storedJudges, storedPairs, type WayGrades } from "./rubric-ab";

const idea = (title: string) => ({ title }) as unknown as IdeaFields;

/** A report shaped like `diverge-24c`: Gemini answered nothing, Groq answered the first pairs. */
function report() {
  return StoredReport.parse({
    run: {
      runId: "diverge-test",
      writer: { family: "qwen" },
      pairs: [0, 1, 2, 3].map((index) => ({ index, before: idea(`b${index}`), after: idea(`a${index}`) })),
      verdicts: [
        ...[0, 1, 2, 3].map((pair) => ({ pair, judgeId: "held-gemini", wholeWins: null, grades: null })),
        { pair: 0, judgeId: "held-groq", wholeWins: 1, grades: { before: 2, after: 3 } },
        { pair: 1, judgeId: "held-groq", wholeWins: 0, grades: { before: 3, after: 2 } },
        { pair: 2, judgeId: "held-groq", wholeWins: 0.5, grades: { before: 2.5, after: 2.5 } },
        { pair: 3, judgeId: "held-groq", wholeWins: null, grades: null },
      ],
    },
  });
}

describe("stored pairs read the judge that answered (decision 308)", () => {
  it("counts each judge's answered pairs", () => {
    expect(storedJudges(report())).toEqual([
      { judgeId: "held-gemini", answered: 0 },
      { judgeId: "held-groq", answered: 3 },
    ]);
  });

  it("takes the judge that answered most, not the first verdict listed", () => {
    const pairs = storedPairs(report());
    expect(pairs.map((p) => p.reference)).toEqual(["held-groq", "held-groq", "held-groq", "held-groq"]);
    expect(pairs.map((p) => p.wholeWins)).toEqual([1, 0, 0.5, null]);
    expect(pairs[0]?.heldout).toEqual({ before: 2, after: 3 });
    expect(pairs[3]?.heldout).toBeNull();
  });

  it("takes the judge named, even one that answered nothing", () => {
    const pairs = storedPairs(report(), "held-gemini");
    expect(pairs.every((p) => p.wholeWins === null && p.heldout === null)).toBe(true);
  });

  it("names no reference when no judge answered", () => {
    const empty = report();
    empty.run.verdicts = empty.run.verdicts.filter((v) => v.judgeId === "held-gemini");
    expect(storedPairs(empty).every((p) => p.reference === null)).toBe(true);
  });
});

describe("one way against another, pair by pair", () => {
  const flat = (x: number) => Object.fromEntries(DIMENSIONS.map((d) => [d, x])) as Record<Dimension, number>;
  const graded = (way: WayGrades["way"], pair: number, before: number, after: number): WayGrades => ({
    way,
    judgeId: "h2h-gemma",
    source: "diverge-test",
    pair,
    before: flat(before),
    after: flat(after),
  });

  it("counts only pairs both ways graded, as the difference in agreement", () => {
    // Pairs 0..5, the reference picks after, before, after, before, after, before.
    const pairs = [0, 1, 2, 3, 4, 5].map((index) => ({
      source: "diverge-test",
      index,
      before: idea("b"),
      after: idea("a"),
      wholeWins: index % 2 === 0 ? 1 : 0,
      heldout: { before: 2, after: index % 2 === 0 ? 3 : 1 },
      reference: "held-groq",
    }));
    const grades: WayGrades[] = [];
    for (const p of pairs) {
      // v2-cal always agrees; v2 always prefers after (agrees on the even pairs only).
      grades.push(graded("v2-cal", p.index, p.index % 2 === 0 ? 2 : 3, p.index % 2 === 0 ? 3 : 2));
      if (p.index !== 5) grades.push(graded("v2", p.index, 2, 3));
    }
    const c = compareWays(grades, pairs, "v2-cal", "v2", "h2h-gemma", "seed");
    // Pairs 0..4: agreement differences 0, 1, 0, 1, 0.
    expect(c.headToHead?.n).toBe(5);
    expect(c.headToHead?.mean).toBeCloseTo(0.4);
    expect(c.heldout?.mean).toBeCloseTo(0.4);
    // One pair graded both ways is too few for an interval.
    const tie = compareWays(
      [graded("v2-cal", 0, 2, 2), graded("v2", 0, 2, 3)],
      pairs,
      "v2-cal",
      "v2",
      "h2h-gemma",
      "s",
    );
    expect(tie.headToHead).toBeNull(); // under three pairs: too few
  });
});
