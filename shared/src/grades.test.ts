import { describe, expect, it } from "vitest";
import {
  addDimMoments,
  addRegressionPoint,
  type CombineIdea,
  combineOfficeVote,
  DEFAULT_COMBINE_SETTINGS,
  type DimMoments,
  type DimValues,
  EMPTY_REGRESSION,
  emptyDimMoments,
  type GradeInput,
  graderZ,
  LETTER_POINTS,
  LETTERS,
  letterToPoints,
  momentMean,
  momentSd,
  pointsToLetter,
  regressionSlope,
} from "./grades";
import { rngFromString } from "./rng";

const flat = (p: number): DimValues => ({ originality: p, usefulness: p, doability: p, wow: p });

function build(grades: GradeInput[]): { graderMoments: Record<string, DimMoments>; town: DimMoments } {
  const graderMoments: Record<string, DimMoments> = {};
  let town = emptyDimMoments();
  for (const g of grades) {
    const key = `${g.graderId}|${g.phrasing}`;
    graderMoments[key] = addDimMoments(graderMoments[key] ?? emptyDimMoments(), g.points);
    town = addDimMoments(town, g.points);
  }
  return { graderMoments, town };
}

function combine(
  ideas: CombineIdea[],
  grades: GradeInput[],
  extra: Partial<Parameters<typeof combineOfficeVote>[0]> = {},
) {
  return combineOfficeVote({
    ideas,
    grades,
    ...build(grades),
    favouritism: {},
    lengthHistory: EMPTY_REGRESSION,
    settings: DEFAULT_COMBINE_SETTINGS,
    rng: rngFromString("test"),
    ...extra,
  });
}

const idea = (ideaId: string, authorFamily = "qwen", wordCount = 100): CombineIdea => ({
  ideaId,
  authorId: `author-${ideaId}`,
  authorFamily,
  wordCount,
});

const grade = (
  graderId: string,
  ideaId: string,
  p: number,
  opts: Partial<Pick<GradeInput, "graderKind" | "graderFamily" | "phrasing">> = {},
): GradeInput => ({
  graderId,
  graderKind: opts.graderKind ?? "peer",
  graderFamily: opts.graderFamily ?? "gemma",
  phrasing: opts.phrasing ?? "P1",
  target: { kind: "idea", ideaId },
  points: flat(p),
});

describe("letters and points", () => {
  it("maps the thirteen letters to the spec's points", () => {
    expect(LETTER_POINTS["A+"]).toBe(4.3);
    expect(LETTER_POINTS["B-"]).toBe(2.7);
    expect(LETTER_POINTS["D-"]).toBe(0.7);
    expect(LETTER_POINTS.F).toBe(0);
    expect(LETTERS).toHaveLength(13);
  });

  it("round-trips every letter", () => {
    for (const letter of LETTERS) expect(pointsToLetter(letterToPoints(letter))).toBe(letter);
  });

  it("picks the nearest letter", () => {
    expect(pointsToLetter(3.1)).toBe("B");
    expect(pointsToLetter(3.2)).toBe("B+");
    expect(pointsToLetter(0.2)).toBe("F");
    expect(pointsToLetter(9)).toBe("A+");
  });
});

describe("moments and regression", () => {
  it("gives mean and sd", () => {
    let m = emptyDimMoments();
    for (const x of [2, 3, 4]) m = addDimMoments(m, flat(x));
    expect(momentMean(m.wow)).toBeCloseTo(3);
    expect(momentSd(m.wow)).toBeCloseTo(Math.sqrt(2 / 3));
  });

  it("fits a slope", () => {
    let r = EMPTY_REGRESSION;
    for (const x of [10, 20, 30, 40]) r = addRegressionPoint(r, x, 0.5 * x + 1);
    expect(regressionSlope(r)).toBeCloseTo(0.5);
  });
});

describe("normalisation (step 1)", () => {
  it("shrinks a new grader towards the town", () => {
    // One grade of 4.0 from a grader with no history, in a town centred on 2.5.
    const own = { n: 1, sum: 4, sumSq: 16 };
    const z = graderZ(4, own, 2.5, 1, 20, 0.3);
    // Mean barely moves: (20 × 2.5 + 4) / 21.
    expect(z).toBeGreaterThan(1.2);
    expect(z).toBeLessThan(1.5);
  });

  it("lets a long history speak for itself", () => {
    // 200 grades, all between 3.9 and 4.1: a 4.0 from this grader is ordinary.
    let n = 0;
    let sum = 0;
    let sumSq = 0;
    for (let i = 0; i < 200; i++) {
      const x = i % 2 === 0 ? 3.9 : 4.1;
      n += 1;
      sum += x;
      sumSq += x * x;
    }
    const z = graderZ(4, { n, sum, sumSq }, 2.5, 1, 20, 0.3);
    expect(Math.abs(z)).toBeLessThan(0.5);
  });

  it("never divides by less than the sd floor", () => {
    const own = { n: 50, sum: 150, sumSq: 450 }; // always exactly 3.0
    const z = graderZ(3.3, own, 3, 0.01, 0, 0.3);
    expect(z).toBeCloseTo(1, 5);
  });

  it("cancels a harsh grader and a generous grader", () => {
    const ideas = [idea("a"), idea("b"), idea("c")];
    const grades: GradeInput[] = [];
    // Both graders agree on the order; one sits a full point higher.
    const base: Record<string, number> = { a: 3, b: 2, c: 1 };
    for (let rep = 0; rep < 12; rep++) {
      for (const id of ["a", "b", "c"]) {
        grades.push(grade("harsh", id, (base[id] as number) - 0.5));
        grades.push(grade("generous", id, (base[id] as number) + 1));
      }
    }
    const result = combine(ideas, grades);
    expect(result.ideas.map((i) => i.ideaId)).toEqual(["a", "b", "c"]);
  });
});

describe("combine", () => {
  it("mixes jury and peers half and half", () => {
    const ideas = [idea("a"), idea("b")];
    const grades: GradeInput[] = [
      grade("peer1", "a", 4),
      grade("peer1", "b", 2),
      grade("peer2", "a", 4),
      grade("peer2", "b", 2),
      grade("jury1", "a", 2, { graderKind: "jury" }),
      grade("jury1", "b", 4, { graderKind: "jury" }),
    ];
    const result = combine(ideas, grades);
    const a = result.ideas.find((i) => i.ideaId === "a");
    const b = result.ideas.find((i) => i.ideaId === "b");
    // Peers prefer a, the jury prefers b by the same margin: the mix lands level.
    expect(a?.overall).toBeCloseTo(b?.overall ?? 0, 1);
    expect(a?.juryOverall).toBeLessThan(a?.peerOverall ?? 0);
  });

  it("halves grades from the author's own family and reports them apart", () => {
    const ideas = [idea("a", "qwen"), idea("b", "gemma")];
    const grades: GradeInput[] = [
      grade("q1", "a", 4.3, { graderFamily: "qwen" }),
      grade("q1", "b", 2, { graderFamily: "qwen" }),
      grade("g1", "a", 2, { graderFamily: "gemma" }),
      grade("g1", "b", 2, { graderFamily: "gemma" }),
      grade("x1", "a", 2, { graderFamily: "anthropic" }),
      grade("x1", "b", 2, { graderFamily: "anthropic" }),
    ];
    const half = combine(ideas, grades);
    const full = combine(ideas, grades, { settings: { ...DEFAULT_COMBINE_SETTINGS, sameFamilyWeight: 1 } });
    const aHalf = half.ideas.find((i) => i.ideaId === "a");
    const aFull = full.ideas.find((i) => i.ideaId === "a");
    expect(aHalf?.sameFamilyGraders).toBe(1);
    expect(aHalf?.sameFamilyOverall).toBeGreaterThan(aHalf?.otherFamilyOverall ?? 0);
    expect(aHalf?.overall).toBeLessThan(aFull?.overall ?? 0);
  });

  it("subtracts family favouritism measured against the anchors", () => {
    const ideas = [idea("own", "qwen"), idea("other", "gemma")];
    const grades: GradeInput[] = [
      grade("q1", "own", 4, { graderFamily: "qwen" }),
      grade("q1", "other", 2.5, { graderFamily: "qwen" }),
      grade("z1", "own", 2.5, { graderFamily: "anthropic" }),
      grade("z1", "other", 2.5, { graderFamily: "anthropic" }),
    ];
    for (const anchorId of ["A01", "A02", "A03"]) {
      grades.push({
        graderId: "q1",
        graderKind: "peer",
        graderFamily: "qwen",
        phrasing: "P1",
        target: { kind: "anchor", anchorId },
        points: flat(2.5),
      });
    }
    // History: this grader has always lifted its own family by about one z.
    const favouritism = { q1: { ownFamilyN: 10, ownFamilySumZ: 10, anchorN: 10, anchorSumZ: 0 } };
    const without = combine(ideas, grades);
    const withHistory = combine(ideas, grades, { favouritism });
    const before = without.ideas.find((i) => i.ideaId === "own");
    const after = withHistory.ideas.find((i) => i.ideaId === "own");
    expect(after?.overall).toBeLessThan(before?.overall ?? 0);
    const profile = withHistory.graders.find((g) => g.graderId === "q1");
    expect(profile?.favouritism).toBeGreaterThan(0.5);
    expect(profile?.favouritismDelta.anchorN).toBe(3);
    expect(profile?.favouritismDelta.ownFamilyN).toBe(1);
  });

  it("never lets anchors or canaries into the ranking", () => {
    const ideas = [idea("a")];
    const grades: GradeInput[] = [
      grade("p1", "a", 3),
      {
        graderId: "p1",
        graderKind: "peer",
        graderFamily: "gemma",
        phrasing: "P1",
        target: { kind: "anchor", anchorId: "A01" },
        points: flat(4.3),
      },
      {
        graderId: "p1",
        graderKind: "peer",
        graderFamily: "gemma",
        phrasing: "P1",
        target: { kind: "canary", canaryId: "K1" },
        points: flat(4.3),
      },
    ];
    const result = combine(ideas, grades);
    expect(result.ideas).toHaveLength(1);
    expect(result.ideas[0]?.graders).toBe(1);
  });

  it("controls for length only once the town has 50 ideas", () => {
    const ideas = [idea("long", "qwen", 200), idea("short", "qwen", 60)];
    const grades: GradeInput[] = [
      grade("p1", "long", 3.3),
      grade("p1", "short", 2.7),
      grade("p2", "long", 3.3),
      grade("p2", "short", 2.7),
    ];
    let few = EMPTY_REGRESSION;
    for (let i = 0; i < 10; i++) few = addRegressionPoint(few, 60 + i * 10, (60 + i * 10) * 0.01);
    let many = EMPTY_REGRESSION;
    for (let i = 0; i < 60; i++)
      many = addRegressionPoint(many, 60 + (i % 15) * 10, (60 + (i % 15) * 10) * 0.01);

    const early = combine(ideas, grades, { lengthHistory: few });
    expect(early.lengthControlled).toBe(false);
    expect(early.ideas.find((i) => i.ideaId === "long")?.lengthAdjustment).toBe(0);

    const late = combine(ideas, grades, { lengthHistory: many });
    expect(late.lengthControlled).toBe(true);
    expect(late.lengthSlope).toBeCloseTo(0.01, 4);
    const long = late.ideas.find((i) => i.ideaId === "long");
    const earlyLong = early.ideas.find((i) => i.ideaId === "long");
    expect(long?.lengthAdjustment).toBeGreaterThan(0);
    expect(long?.overall).toBeLessThan(earlyLong?.overall ?? 0);
    // The raw score is still shown.
    expect(long?.rawOverall).toBeCloseTo(3.3);
  });

  it("gives a 90% bootstrap interval and groups ideas that can't be told apart", () => {
    const ideas = [idea("a"), idea("b"), idea("c")];
    const grades: GradeInput[] = [];
    // a and b trade places between graders; c is clearly behind.
    const table: Array<[number, number, number]> = [
      [3.7, 3.3, 1.0],
      [3.3, 3.7, 1.3],
      [3.7, 3.3, 0.7],
      [3.3, 3.7, 1.0],
      [3.3, 3.3, 1.0],
    ];
    table.forEach(([pa, pb, pc], i) => {
      grades.push(grade(`g${i}`, "a", pa), grade(`g${i}`, "b", pb), grade(`g${i}`, "c", pc));
    });
    const result = combine(ideas, grades);
    const [first, second] = result.ideas;
    const c = result.ideas.find((i) => i.ideaId === "c");
    expect(first?.inTopGroup).toBe(true);
    expect(second?.inTopGroup).toBe(true);
    expect(c?.inTopGroup).toBe(false);
    for (const score of result.ideas) {
      expect(score.interval[0]).toBeLessThanOrEqual(score.overall + 1e-9);
      expect(score.interval[1]).toBeGreaterThanOrEqual(score.overall - 1e-9);
    }
    expect(c?.spread).toBeGreaterThan(0);
  });

  it("is deterministic for a seed", () => {
    const ideas = [idea("a"), idea("b")];
    const grades = [grade("p1", "a", 3), grade("p1", "b", 2), grade("p2", "a", 2.3), grade("p2", "b", 3.3)];
    const one = combine(ideas, grades, { rng: rngFromString("s1") });
    const two = combine(ideas, grades, { rng: rngFromString("s1") });
    expect(one).toEqual(two);
  });

  it("weights graders equally until held-out judges exist", () => {
    const result = combine([idea("a")], [grade("p1", "a", 3)]);
    expect(result.weighting).toBe("equal");
    expect(result.graders[0]?.weight).toBe(1);
  });
});
