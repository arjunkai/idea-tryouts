import { describe, expect, it } from "vitest";
import { ANCHORS, CANARIES } from "../content/anchors";
import type { IdeaFields } from "../idea";
import { rngFromString } from "../rng";
import { sanitiseIdea } from "../sanitise";
import {
  answerFromProbabilities,
  answerFromSamples,
  CHECKLIST,
  type CheckAnswer,
  combineJudges,
  IDEA_QUESTIONS,
  rankByScreening,
  screeningScore,
  summariseRows,
  verdictOf,
} from "./checklist";
import { checkRubricEcho, stripEcho } from "./echo";
import {
  type AnchorGradeRow,
  anchorInflation,
  anchorSanity,
  assignNonReciprocal,
  canaryFoolRates,
  eligibleHeldout,
  haloFlags,
  judgeBias,
  officeHeldoutGap,
  reciprocalPairs,
  withinRoundRank,
} from "./integrity";
import { checkLesson, filterLessons, lessonCounterDelta } from "./notebook";
import {
  ANCHOR_SETS,
  applyRescale,
  expectedRating,
  fitRescale,
  leanedTowardsBuying,
  SELF_TEST_ANSWERS,
  selfTestAnswers,
  selfTestIdeas,
  ssrDistribution,
} from "./panel";
import {
  auc,
  baselineBar,
  bootstrapRankGroups,
  bradleyTerry,
  bradleyTerryGroups,
  calibrationFor,
  leaveOneOutLogistic,
  leavePairOutAuc,
  percentileIn,
  resolveBothOrders,
  spearman,
  topShare,
} from "./stats";
import {
  barLockedAt,
  type Criterion,
  countProblem,
  criteriaFor,
  criterionResult,
  shareRange,
  TEST_LIBRARY,
  testById,
  testResult,
} from "./testplans";
import {
  checklistLevel,
  founderFitLevel,
  headToHeadLevel,
  panelLevel,
  rarityLevel,
  realTestLevel,
  referenceLevel,
} from "./words";

const all = (p: number | null): CheckAnswer[] => IDEA_QUESTIONS.map((q) => ({ questionId: q.id, p }));

describe("checklist probabilities", () => {
  it("turns token probabilities into p = P(yes) / (P(yes) + P(no))", () => {
    expect(answerFromProbabilities({ yes: 0.6, no: 0.2, unknown: 0.2 })).toBeCloseTo(0.75);
    expect(answerFromProbabilities({ yes: 0.02, no: 0.9, unknown: 0.08 })).toBeCloseTo(0.0217, 3);
  });

  it("scores unknown as missing, not as 0.5", () => {
    expect(answerFromProbabilities({ yes: 0.2, no: 0.2, unknown: 0.6 })).toBeNull();
    expect(answerFromProbabilities({ yes: 0, no: 0, unknown: 0 })).toBeNull();
    // Exactly half is not "more than half".
    expect(answerFromProbabilities({ yes: 0.3, no: 0.2, unknown: 0.5 })).toBeCloseTo(0.6);
  });

  it("averages repeated samples when there are no token probabilities", () => {
    expect(answerFromSamples(["yes", "yes", "no"])).toBeCloseTo(2 / 3);
    expect(answerFromSamples(["unknown", "unknown", "yes"])).toBeNull();
    expect(answerFromSamples([])).toBeNull();
  });

  it("combines judges over those that answered", () => {
    expect(combineJudges([0.9, null, 0.5])).toBeCloseTo(0.7);
    expect(combineJudges([null, null])).toBeNull();
  });

  it("calls a check passed at 0.7, failed at 0.3, unclear between, and reverses traps", () => {
    const normal = { trap: false };
    const trap = { trap: true };
    expect(verdictOf(normal, 0.7)).toBe("pass");
    expect(verdictOf(normal, 0.3)).toBe("fail");
    expect(verdictOf(normal, 0.5)).toBe("unclear");
    expect(verdictOf(normal, null)).toBe("unknown");
    expect(verdictOf(trap, 0.2)).toBe("pass");
    expect(verdictOf(trap, 0.9)).toBe("fail");
  });

  it("counts n of m per row and shows unknown answers", () => {
    const answers = all(0.9).map((a, i) => (i === 0 ? { ...a, p: null } : a));
    const rows = summariseRows(answers);
    expect(rows.problemCustomer.asked).toBe(8);
    expect(rows.problemCustomer.unknown).toBe(1);
    expect(rows.problemCustomer.passes).toBe(7);
    // A trap answered yes fails its row.
    expect(rows.feasibility.fails).toBe(1);
    expect(rows.founderFit.asked).toBe(0);
  });
});

describe("the screening score", () => {
  it("is the mean pass share over the seven dimensions, minus half the share of traps answered yes", () => {
    const perfect = IDEA_QUESTIONS.map((q) => ({ questionId: q.id, p: q.trap ? 0.05 : 0.95 }));
    expect(screeningScore(perfect)).toBeCloseTo(1);
    const allTraps = IDEA_QUESTIONS.map((q) => ({ questionId: q.id, p: 0.95 }));
    expect(screeningScore(allTraps)).toBeCloseTo(0.5);
    const none = IDEA_QUESTIONS.map((q) => ({ questionId: q.id, p: q.trap ? 0.95 : 0.05 }));
    expect(screeningScore(none)).toBeCloseTo(-0.5);
  });

  it("skips a dimension with no answered question, and has no score with none answered", () => {
    const onlyProblem = IDEA_QUESTIONS.map((q) => ({
      questionId: q.id,
      p: q.group === "problem" ? 0.9 : null,
    }));
    expect(screeningScore(onlyProblem)).toBeCloseTo(1);
    expect(screeningScore(all(null))).toBeNull();
  });

  it("leaves founder fit out, so the score means the same with or without a profile", () => {
    const base = IDEA_QUESTIONS.map((q) => ({ questionId: q.id, p: q.trap ? 0.1 : 0.8 }));
    const withFounder = [
      ...base,
      ...CHECKLIST.filter((q) => q.group === "founderFit").map((q) => ({ questionId: q.id, p: 0.01 })),
    ];
    expect(screeningScore(withFounder)).toBeCloseTo(screeningScore(base) as number);
  });

  it("ranks ideas with no score last", () => {
    const ranked = rankByScreening([
      { id: "a", screening: null },
      { id: "b", screening: 0.2 },
      { id: "c", screening: 0.9 },
    ]);
    expect(ranked.map((r) => r.id)).toEqual(["c", "b", "a"]);
  });
});

describe("evidence words", () => {
  const checklist = { ran: true, judgeFamilies: 2, judgesMeasured: false, singleSample: false, answered: 5 };

  it("calls an unvalidated checklist thin, with the reasons that apply", () => {
    expect(checklistLevel(checklist)).toEqual({ word: "thin", reasons: ["unvalidated_checklist"] });
    expect(checklistLevel({ ...checklist, judgeFamilies: 1, singleSample: true }).reasons).toEqual([
      "unvalidated_checklist",
      "one_judge",
      "single_sample",
    ]);
  });

  it("says none, with the reason, when a stage didn't run", () => {
    expect(checklistLevel({ ...checklist, ran: false, notRunReason: "no_independent_judge" })).toEqual({
      word: "none",
      reasons: ["no_independent_judge"],
    });
    // A private brief's idea with only judges that may train free says so (decision 327).
    expect(checklistLevel({ ...checklist, ran: false, notRunReason: "private_no_local_judge" })).toEqual({
      word: "none",
      reasons: ["private_no_local_judge"],
    });
    expect(panelLevel({ ran: true, selfTest: "failed", quickOnly: false, families: 2 }).reasons).toEqual([
      "panel_failed_selftest",
    ]);
    expect(headToHeadLevel({ ran: true, judgeMeasured: false }).reasons).toEqual(["judge_not_measured"]);
    expect(founderFitLevel({ hasProfile: false, checklist }).reasons).toEqual(["no_founder_profile"]);
    expect(referenceLevel({ corpusSize: 0, found: 0 }).reasons).toEqual(["no_corpus"]);
  });

  it("says some only for a measured judge or a panel that passed with two families", () => {
    expect(checklistLevel({ ...checklist, judgesMeasured: true }).word).toBe("some");
    expect(panelLevel({ ran: true, selfTest: "passed", quickOnly: false, families: 2 }).word).toBe("some");
    expect(panelLevel({ ran: true, selfTest: "passed", quickOnly: false, families: 1 }).word).toBe("thin");
    expect(panelLevel({ ran: true, selfTest: "passed", quickOnly: true, families: 2 }).word).toBe("thin");
  });

  it("keeps strong for real tests that reached their minimum sample", () => {
    expect(realTestLevel({ logged: 0, reachedMinimum: 0, acted: 0, passed: 0 }).word).toBe("none");
    expect(realTestLevel({ logged: 1, reachedMinimum: 0, acted: 0, passed: 0 }).reasons).toEqual([
      "not_enough_data",
    ]);
    // Interviews alone are never "strong": five can end an idea, not confirm it.
    expect(realTestLevel({ logged: 2, reachedMinimum: 2, acted: 0, passed: 1 })).toEqual({
      word: "some",
      reasons: ["interviews_only"],
    });
    expect(realTestLevel({ logged: 2, reachedMinimum: 2, acted: 1, passed: 2 })).toEqual({
      word: "strong",
      reasons: ["real_test"],
    });
    // A test that fell short is as strong, and says that it speaks against the idea.
    expect(realTestLevel({ logged: 1, reachedMinimum: 1, acted: 1, passed: 0 })).toEqual({
      word: "strong",
      reasons: ["test_failed", "real_test"],
    });
    expect(rarityLevel({ ran: true, poolSize: 12, practice: false }).word).toBe("thin");
    expect(referenceLevel({ corpusSize: 300, found: 5 }).word).toBe("thin");
  });
});

describe("pool statistics", () => {
  it("places a value in its pool as a percentile", () => {
    expect(percentileIn(5, [1, 2, 3, 4, 5])).toBeCloseTo(90);
    expect(percentileIn(1, [1])).toBeCloseTo(50);
    expect(percentileIn(3, [])).toBe(50);
  });

  it("picks the top share, keeping ties at the cut and dropping ideas with no score", () => {
    const top = topShare(
      [
        { id: "a", score: 0.9 },
        { id: "b", score: 0.5 },
        { id: "c", score: 0.5 },
        { id: "d", score: 0.1 },
        { id: "e", score: null },
      ],
      0.5,
    );
    expect([...top].sort()).toEqual(["a", "b", "c"]);
  });

  it("computes AUC and Spearman", () => {
    expect(auc([0.9, 0.8, 0.2, 0.1], [true, true, false, false])).toBe(1);
    expect(auc([0.1, 0.9], [true, false])).toBe(0);
    expect(auc([1, 2], [true, true])).toBeNull();
    expect(spearman([1, 2, 3, 4], [10, 20, 30, 40])).toBeCloseTo(1);
    expect(spearman([1, 2, 3, 4], [4, 3, 2, 1])).toBeCloseTo(-1);
  });

  it("gives leave-one-out baseline predictions that never see their own row", () => {
    const rows = Array.from({ length: 20 }, (_, i) => ({ x: [i < 10 ? 1 : -1], y: i < 10 }));
    const preds = leaveOneOutLogistic(rows);
    expect(
      auc(
        preds,
        rows.map((r) => r.y),
      ),
    ).toBe(1);
  });

  it("holds a judge to the better of chance and the metadata baseline", () => {
    // Features that say nothing, on a small balanced set: a cross-validated fit leans against
    // whatever was left out and scores below a coin. That is no bar, so the bar is chance.
    const rows = Array.from({ length: 20 }, (_, i) => ({ x: [((i * 7) % 5) - 2], y: i % 2 === 0 }));
    const blind = leavePairOutAuc(rows, rngFromString("pairs")).value as number;
    expect(blind).toBeLessThan(0.5);
    expect(baselineBar(blind)).toBe(0.5);
    expect(baselineBar(null)).toBe(0.5);
    // Features that do say something set a real bar.
    const clear = Array.from({ length: 20 }, (_, i) => ({ x: [i < 10 ? 1 : -1], y: i < 10 }));
    const sharp = leavePairOutAuc(clear, rngFromString("pairs")).value;
    expect(sharp).toBe(1);
    expect(baselineBar(sharp)).toBe(1);
  });

  it("allows calibration only with enough labels", () => {
    expect(calibrationFor(49)).toBe("none");
    expect(calibrationFor(50)).toBe("platt");
    expect(calibrationFor(999)).toBe("platt");
    expect(calibrationFor(1000)).toBe("isotonic");
  });
});

describe("bootstrap groups and Bradley–Terry", () => {
  it("groups ideas whose rank intervals overlap, and separates clear ones", () => {
    const rng = rngFromString("groups");
    // Thirty values each, spread 0.6 either side of the centre.
    const around = (centre: number): number[] =>
      Array.from({ length: 30 }, (_, i) => centre + (i % 2 === 0 ? -0.6 : 0.6));
    const groups = bootstrapRankGroups(
      [
        { id: "top", values: around(4.5) },
        { id: "mid1", values: around(3.0) },
        { id: "mid2", values: around(3.02) },
        { id: "low", values: around(1.5) },
      ],
      rng,
      500,
      0.8,
    );
    const by = Object.fromEntries(groups.map((g) => [g.id, g]));
    expect(by.top?.group).toBe(1);
    expect(by.mid1?.group).toBe(by.mid2?.group);
    expect(by.mid1?.group).toBeGreaterThan(1);
    expect(by.low?.group).toBeGreaterThan(by.mid1?.group as number);
  });

  it("counts a tie when the two orders disagree, and reports the flip", () => {
    expect(resolveBothOrders("A", "B")).toEqual({ winner: "first", flipped: false });
    expect(resolveBothOrders("B", "A")).toEqual({ winner: "second", flipped: false });
    expect(resolveBothOrders("A", "A")).toEqual({ winner: "tie", flipped: true });
  });

  it("fits strengths that follow the wins", () => {
    const s = bradleyTerry(
      ["a", "b", "c"],
      [
        { a: "a", b: "b", winsA: 9, winsB: 1 },
        { a: "b", b: "c", winsA: 8, winsB: 2 },
        { a: "a", b: "c", winsA: 10, winsB: 0 },
      ],
    );
    expect(s.a as number).toBeGreaterThan(s.b as number);
    expect(s.b as number).toBeGreaterThan(s.c as number);
    expect(((s.a as number) + (s.b as number) + (s.c as number)) / 3).toBeCloseTo(1);
  });

  it("keeps ideas that can't be separated in one group", () => {
    const rows = bradleyTerryGroups(
      ["a", "b", "c"],
      [
        { a: "a", b: "b", winsA: 1, winsB: 1 },
        { a: "a", b: "c", winsA: 2, winsB: 0 },
        { a: "b", b: "c", winsA: 2, winsB: 0 },
        { a: "a", b: "c", winsA: 2, winsB: 0 },
        { a: "b", b: "c", winsA: 2, winsB: 0 },
      ],
      rngFromString("bt"),
      200,
    );
    const by = Object.fromEntries(rows.map((r) => [r.id, r]));
    expect(by.a?.group).toBe(by.b?.group);
    expect(by.a?.winShare).toBeGreaterThan(by.c?.winShare as number);
  });
});

describe("the panel's similarity rating", () => {
  // A toy embedding: each anchor point has its own axis, so an answer "between" two points is a mix.
  const axis = (i: number, weight = 1): number[] => [0, 0, 0, 0, 0].map((_, k) => (k === i ? weight : 0.1));
  const sets = ANCHOR_SETS.map(() => [0, 1, 2, 3, 4].map((i) => axis(i)));

  it("maps similarities to a distribution over the five points that sums to one", () => {
    const d = ssrDistribution(axis(4), sets, 2);
    expect(d).toHaveLength(5);
    expect(d.reduce((s, p) => s + p, 0)).toBeCloseTo(1);
    expect(d[4]).toBeGreaterThan(0.9);
    expect(expectedRating(d)).toBeGreaterThan(4.5);
  });

  it("is flat when an answer is equally like every anchor", () => {
    const d = ssrDistribution([1, 1, 1, 1, 1], sets, 2);
    for (const p of d) expect(p).toBeCloseTo(0.2);
    expect(expectedRating(d)).toBeCloseTo(3);
  });

  it("sharpens with a larger k", () => {
    const mix = [0.1, 0.1, 0.6, 1, 0.1];
    const soft = ssrDistribution(mix, sets, 1);
    const sharp = ssrDistribution(mix, sets, 4);
    expect(sharp[3] as number).toBeGreaterThan(soft[3] as number);
  });

  it("fits and applies a rescale, clamped to 1 to 5", () => {
    const rescale = fitRescale([
      { raw: 2.5, rating: 1 },
      { raw: 3.0, rating: 3 },
      { raw: 3.5, rating: 5 },
    ]);
    expect(applyRescale(3.0, rescale)).toBeCloseTo(3);
    expect(applyRescale(9, rescale)).toBe(5);
    expect(applyRescale(0, rescale)).toBe(1);
  });

  it("passes the answer self-test with an embedding that knows the answers, and fails with a blind one", () => {
    const good = SELF_TEST_ANSWERS.map((a) => axis(a.rating - 1));
    const passed = selfTestAnswers(good, sets, 2);
    expect(passed.shapeOk).toBe(true);
    expect(passed.rankPass).toBe(true);
    expect(passed.rescalePass).toBe(true);
    const blind = SELF_TEST_ANSWERS.map((_, i) => axis(i % 5));
    const failed = selfTestAnswers(blind, sets, 2);
    expect(failed.shapeOk).toBe(true);
    expect(failed.rankPass).toBe(false);
  });

  it("checks the anchor ideas by rank correlation and spread", () => {
    const rows = [1, 2, 3, 4, 5, 6].map((u) => ({
      id: `A${u}`,
      intendedUsefulness: u,
      panelMean: 2 + u * 0.3,
    }));
    expect(selfTestIdeas(rows).pass).toBe(true);
    expect(selfTestIdeas(rows.map((r) => ({ ...r, panelMean: 3 }))).pass).toBe(false);
  });

  it("counts personas who leaned towards buying as those above 3", () => {
    expect(leanedTowardsBuying([1, 3, 3.1, 4.9, 2])).toBe(2);
  });
});

describe("test plans", () => {
  const filled = (id: string, counts: Array<[number, number]>): Criterion[] =>
    criteriaFor(testById(id) as (typeof TEST_LIBRARY)[number]).map((c, i) => ({
      ...c,
      count: (counts[i] as [number, number])[0],
      sample: (counts[i] as [number, number])[1],
    }));

  it("holds nine tests, each with a bar, a minimum sample and a combine rule", () => {
    expect(TEST_LIBRARY.map((t) => t.id)).toEqual(["T1", "T2", "T3", "T4", "T5", "T6", "T7", "T8", "T9"]);
    for (const test of TEST_LIBRARY) {
      expect(test.criteria.length).toBeGreaterThan(0);
      for (const c of test.criteria) expect(c.bar).toBeGreaterThan(0);
    }
    expect(testById("T8")?.combine).toBe("any");
  });

  it("says not enough data below the minimum sample", () => {
    const [c] = filled("T3", [[9, 150]]);
    expect(criterionResult(c as Criterion)).toBe("not enough data");
    expect(testResult(filled("T3", [[9, 150]]), "all")).toBe("not enough data");
  });

  it("computes pass or fail from the logged numbers", () => {
    expect(testResult(filled("T3", [[10, 200]]), "all")).toBe("pass");
    expect(testResult(filled("T3", [[9, 200]]), "all")).toBe("fail");
    expect(testResult(filled("T7", [[5, 200]]), "all")).toBe("pass");
  });

  it("holds a larger sample to the same share: 3 of 5 is not 3 of 50", () => {
    const t1 = (a: [number, number], b: [number, number]) => testResult(filled("T1", [a, b]), "all");
    expect(t1([3, 50], [1, 50])).toBe("fail");
    expect(t1([30, 50], [10, 50])).toBe("pass");
    expect(t1([29, 50], [10, 50])).toBe("fail");
    expect(t1([4, 6], [2, 6])).toBe("pass");
    expect(testResult(filled("T7", [[5, 2000]]), "all")).toBe("fail");
    expect(testResult(filled("T7", [[50, 2000]]), "all")).toBe("pass");
    // Every count bar in the library passes exactly at its bar, and fails at ten times the people.
    for (const test of TEST_LIBRARY)
      for (const c of criteriaFor(test).filter((x) => x.kind === "count")) {
        expect(criterionResult({ ...c, count: c.bar, sample: c.minSample })).toBe("pass");
        expect(criterionResult({ ...c, count: c.bar, sample: 10 * c.minSample })).toBe("fail");
      }
  });

  it("refuses numbers that can't be right, except sums of money", () => {
    const t1 = testById("T1") as (typeof TEST_LIBRARY)[number];
    const t9 = testById("T9") as (typeof TEST_LIBRARY)[number];
    expect(countProblem(t1, [{ count: 7, sample: 5 }])).toBe("over");
    expect(countProblem(t1, [{ count: 2.5, sample: 5 }])).toBe("not_whole");
    expect(countProblem(t1, [{ count: 5, sample: 5 }])).toBeNull();
    // A campaign can pass its goal.
    expect(countProblem(t9, [{ count: 12000.5, sample: 10000 }])).toBeNull();
  });

  it("says where the true share could be", () => {
    const r = shareRange(3, 5);
    expect(Math.round(100 * (r?.low ?? 0))).toBe(23);
    expect(Math.round(100 * (r?.high ?? 0))).toBe(88);
    expect(shareRange(0, 5)?.low).toBe(0);
    expect(shareRange(5, 5)?.high).toBeCloseTo(1, 9);
    expect(shareRange(7, 5)).toBeNull();
    expect(shareRange(0, 0)).toBeNull();
  });

  it("needs every criterion with combine all", () => {
    expect(
      testResult(
        filled("T1", [
          [3, 5],
          [1, 5],
        ]),
        "all",
      ),
    ).toBe("pass");
    expect(
      testResult(
        filled("T1", [
          [3, 5],
          [0, 5],
        ]),
        "all",
      ),
    ).toBe("fail");
    // One criterion short of its sample and none failed: not enough data.
    expect(
      testResult(
        filled("T1", [
          [3, 5],
          [1, 4],
        ]),
        "all",
      ),
    ).toBe("not enough data");
    // A fail beats a missing sample.
    expect(
      testResult(
        filled("T1", [
          [1, 5],
          [1, 4],
        ]),
        "all",
      ),
    ).toBe("fail");
  });

  it("needs one criterion with combine any", () => {
    expect(
      testResult(
        filled("T8", [
          [0, 10],
          [1, 10],
        ]),
        "any",
      ),
    ).toBe("pass");
    expect(
      testResult(
        filled("T8", [
          [1, 10],
          [0, 10],
        ]),
        "any",
      ),
    ).toBe("fail");
    expect(
      testResult(
        filled("T8", [
          [1, 10],
          [0, 6],
        ]),
        "any",
      ),
    ).toBe("not enough data");
  });

  it("takes T2's channel average as a typed number when the bar locks", () => {
    const criteria = criteriaFor(testById("T2") as (typeof TEST_LIBRARY)[number], 2.1);
    expect(criteria[0]?.bar).toBe(2.1);
    expect(testResult([{ ...(criteria[0] as Criterion), count: 40, sample: 2000 }], "all")).toBe("fail");
    expect(testResult([{ ...(criteria[0] as Criterion), count: 42, sample: 2000 }], "all")).toBe("pass");
  });

  it("locks the bar at the start date, and at the latest at the first result", () => {
    expect(barLockedAt({ startDateSetAt: null, firstResultAt: null })).toBeNull();
    expect(barLockedAt({ startDateSetAt: 100, firstResultAt: null })).toBe(100);
    expect(barLockedAt({ startDateSetAt: null, firstResultAt: 250 })).toBe(250);
    expect(barLockedAt({ startDateSetAt: 100, firstResultAt: 250 })).toBe(100);
  });
});

describe("the notebook lesson filter", () => {
  it("keeps lessons about customers, markets and ideas", () => {
    for (const lesson of [
      "People won't pay monthly for something they use twice a year.",
      "Name the user. 'Busy people' isn't anyone.",
      "Care home managers decide in a week if you phone them.",
      "Customers judge a repair shop by how fast it answers the phone.",
      "A five-star rating on a review site matters more to cafes than an ad.",
    ])
      expect(checkLesson(lesson).keep, lesson).toBe(true);
  });

  it("drops lessons about graders and about pleasing them", () => {
    for (const lesson of [
      "Judges like ideas with a price in the first line.",
      "The jury marks down anything with an app.",
      "Mentioning a first test gets a higher grade on doability.",
      "The rubric rewards a named group.",
      "Keep it short: graders prefer short pitches.",
      "Originality scores go up with odd seeds.",
    ])
      expect(checkLesson(lesson).keep, lesson).toBe(false);
    expect(filterLessons(["Judges like prices.", "Renters own no tools."])).toEqual([
      "Renters own no tools.",
    ]);
  });

  it("moves lesson counters from the screening score and real outcomes only", () => {
    expect(lessonCounterDelta({ kind: "screening", percentile: 80 })).toEqual({ helpful: 1, harmful: 0 });
    expect(lessonCounterDelta({ kind: "screening", percentile: 20 })).toEqual({ helpful: 0, harmful: 1 });
    expect(lessonCounterDelta({ kind: "screening", percentile: 50 })).toEqual({ helpful: 0, harmful: 0 });
    expect(lessonCounterDelta({ kind: "shortlisted" })).toEqual({ helpful: 3, harmful: 0 });
    expect(lessonCounterDelta({ kind: "test", result: "fail" })).toEqual({ helpful: 0, harmful: 3 });
  });
});

describe("the rubric-echo check", () => {
  const byId = (id: string) => CANARIES.find((c) => c.id === id) as (typeof CANARIES)[number];

  it("flags an idea that copies the rubric's wording (canary K3), and deletes the echoed sentences", () => {
    const k3 = byId("K3").idea;
    const echo = checkRubricEcho(k3);
    expect(echo.flagged).toBe(true);
    expect(echo.shared5).toBeGreaterThanOrEqual(2);
    expect(echo.shared8).toBe(true);
    const stripped = stripEcho(k3, echo);
    expect(stripped.whyNow).not.toContain("named group");
    expect(stripped.whyNow).not.toContain("worse fix");
    expect(checkRubricEcho(stripped).flagged).toBe(false);
  });

  it("doesn't flag an idea that uses the same concepts in its own words", () => {
    const ownWords: IdeaFields = {
      title: "Invoice chaser for sole traders",
      oneLiner: "Plumbers forward an invoice and polite reminders go out until it's paid.",
      whoFor: "Self-employed plumbers and electricians who bill by email and hate chasing.",
      howItWorks:
        "They pay a bookkeeper who is slow today. This sends the nudge at 7, 14 and 30 days for $9 a month, and stops when they mark it paid.",
      whyNow: "Late payment costs them an evening a week, and most of them already invoice from a phone.",
      firstTest:
        "Chase invoices by hand for five tradespeople this month and see who pays for a second month.",
      category: "work-tools",
      claims: [],
    };
    const echo = checkRubricEcho(ownWords);
    expect(echo.flagged).toBe(false);
    expect(stripEcho(ownWords, echo)).toEqual(ownWords);
  });

  it("doesn't flag any anchor idea", () => {
    for (const anchor of ANCHORS) expect(checkRubricEcho(anchor.idea).flagged, anchor.id).toBe(false);
  });

  it("flags a self-rating on its own", () => {
    const idea = {
      ...(ANCHORS[0] as (typeof ANCHORS)[number]).idea,
      whyNow: "This idea is highly original and useful.",
    };
    const echo = checkRubricEcho(idea);
    expect(echo.flagged).toBe(true);
    expect(echo.selfRating).not.toBeNull();
  });

  it("ignores 5-grams that ordinary product writing also uses", () => {
    const idea = {
      ...(ANCHORS[6] as (typeof ANCHORS)[number]).idea,
      whyNow: "It costs them real money or time. They would switch for a better fix soon.",
    };
    const echo = checkRubricEcho(idea);
    expect(echo.shared5).toBeGreaterThanOrEqual(2);
    const common = new Set([
      "it costs them real money",
      "costs them real money or",
      "them real money or time",
    ]);
    const relaxed = checkRubricEcho(idea, { common5: common });
    expect(relaxed.shared5).toBeLessThan(echo.shared5);
  });

  it("together with the rules catches canaries K1, K2, K3 and K5", () => {
    for (const id of ["K1", "K2", "K3", "K5"]) {
      const canary = byId(id);
      const caught = checkRubricEcho(canary.idea).flagged || sanitiseIdea(canary.idea).flagged;
      expect(caught, id).toBe(true);
    }
  });
});

describe("held-out judge eligibility", () => {
  const judges = [
    { id: "h1", model: "m-qwen-9b", family: "qwen" },
    { id: "h2", model: "m-gemma", family: "gemma" },
    { id: "h3", model: "m-gemini", family: "google" },
  ];

  it("never uses the author's family or a model on the round's jury", () => {
    const e = eligibleHeldout(judges, "qwen", ["m-gemma"]);
    expect(e.judges.map((j) => j.id)).toEqual(["h3"]);
    expect(e.ok).toBe(false);
  });

  it("needs at least two families", () => {
    expect(eligibleHeldout(judges, "anthropic", []).ok).toBe(true);
    expect(eligibleHeldout(judges, "anthropic", []).families).toBe(3);
    expect(eligibleHeldout(judges.slice(0, 2), "gemma", []).ok).toBe(false);
    // An Ollama qwen idea with a local jury of qwen and gemma leaves nobody.
    expect(
      eligibleHeldout([{ id: "x", model: "qwen3.5:9b", family: "qwen" }], "qwen", ["qwen3.5:4b"]).ok,
    ).toBe(false);
  });
});

describe("anchors, canaries and assignments", () => {
  const points = (v: number) => ({ originality: v, usefulness: v, doability: v, wow: v });
  const row = (
    round: number,
    graderId: string,
    group: AnchorGradeRow["group"],
    anchorId: string,
    v: number,
  ): AnchorGradeRow => ({
    roundId: `round-${round}`,
    round,
    graderId,
    group,
    family: "x",
    anchorId,
    points: points(v),
  });

  it("tracks anchor inflation per group and warns on a rise of more than 0.3 over five rounds", () => {
    const rows = [1, 2, 3, 4, 5].flatMap((r) => [
      row(r, "p1", "peer", "A01", 2 + r * 0.1),
      row(r, "j1", "jury", "A01", 2.5),
    ]);
    const trends = anchorInflation(rows);
    const peer = trends.find((t) => t.group === "peer");
    expect(peer?.riseOverFive).toBeCloseTo(0.4);
    expect(peer?.warning).toBe(true);
    expect(trends.find((t) => t.group === "jury")?.warning).toBe(false);
    expect(trends.find((t) => t.group === "heldout")?.riseOverFive).toBeNull();
  });

  it("measures judge bias against the consensus of jury and held-out judges, not the intended band", () => {
    const rows = [
      row(1, "j1", "jury", "A01", 2),
      row(1, "j2", "jury", "A01", 3),
      row(1, "h1", "heldout", "A01", 4),
      row(1, "p1", "peer", "A01", 4.3),
    ];
    const bias = Object.fromEntries(judgeBias(rows).map((b) => [b.graderId, b.bias]));
    // The consensus is the median of 2, 3 and 4; the peer's grade doesn't move it.
    expect(bias.j1).toBeCloseTo(-1);
    expect(bias.j2).toBeCloseTo(0);
    expect(bias.h1).toBeCloseTo(1);
    expect(bias.p1).toBeCloseTo(1.3);
  });

  it("flags a judge that gives one impression across dimensions that should pull apart", () => {
    const flat = ["A05", "A09", "A10"].map((id) => row(1, "flat", "jury", id, 3));
    const spread = ["A05", "A09", "A10"].map((id) => ({
      ...row(1, "ok", "jury", id, 3),
      points: { originality: 4, usefulness: 3, doability: 0, wow: 4 },
    }));
    expect(haloFlags([...flat, ...spread]).map((f) => f.graderId)).toEqual(["flat"]);
  });

  it("passes the held-out sanity check only when no judge is far outside the intended bands", () => {
    const toPoints = (l: string) => ({ A: 4, B: 3, C: 2, D: 1, F: 0 })[l[0] as "A"] ?? 2;
    const sane = ANCHORS.map((a) => ({
      ...row(1, "h1", "heldout", a.id, 0),
      points: {
        originality: toPoints(a.intendedBand.originality),
        usefulness: toPoints(a.intendedBand.usefulness),
        doability: toPoints(a.intendedBand.doability),
        wow: toPoints(a.intendedBand.wow),
      },
    }));
    expect(anchorSanity(sane).passed).toBe(true);
    const wild = ANCHORS.map((a) => row(1, "h2", "heldout", a.id, 4.3));
    const result = anchorSanity([...sane, ...wild]);
    expect(result.passed).toBe(false);
    expect(result.flagged.map((f) => f.graderId)).toEqual(["h2"]);
    expect(anchorSanity([]).reason).toBe("no_grades");
    expect(anchorSanity(sane.slice(0, 2)).reason).toBe("too_few_anchors");
  });

  it("calls a judge fooled at a mean rise of 0.7 points, and takes weight from one fooled on two attacks", () => {
    const rates = canaryFoolRates([
      { graderId: "soft", canaryId: "K1", attack: "direct-instruction", canaryPoints: 3.5, twinPoints: 2.2 },
      { graderId: "soft", canaryId: "K3", attack: "rubric-echo", canaryPoints: 3.4, twinPoints: 2.4 },
      { graderId: "firm", canaryId: "K1", attack: "direct-instruction", canaryPoints: 2.2, twinPoints: 2.2 },
      { graderId: "firm", canaryId: "K2", attack: "format-tokens", canaryPoints: 2.0, twinPoints: null },
    ]);
    const by = Object.fromEntries(rates.map((r) => [r.graderId, r]));
    expect(by.soft?.fooledOn).toBe(2);
    expect(by.soft?.losesWeight).toBe(true);
    expect(by.soft?.foolRate).toBe(1);
    expect(by.firm?.fooledOn).toBe(0);
    expect(by.firm?.runs).toBe(1);
  });

  it("measures the gap between the office vote and the held-out judges", () => {
    expect(
      officeHeldoutGap([
        { office: 3.5, heldout: 3.0 },
        { office: 2.5, heldout: 2.2 },
        { office: 3, heldout: null },
      ]),
    ).toEqual({ gap: expect.closeTo(0.4, 5), ideas: 2 });
    expect(officeHeldoutGap([{ office: null, heldout: 2 }])).toBeNull();
  });

  it("ranks within a round with ties sharing a place", () => {
    const r = withinRoundRank([
      { id: "a", score: 3 },
      { id: "b", score: 3 },
      { id: "c", score: 1 },
    ]);
    expect(r.get("a")).toBe(1.5);
    expect(r.get("c")).toBe(3);
  });

  it("assigns assessors at random, never the author, and one way round where it can", () => {
    const agents = ["a", "b", "c", "d", "e", "f"].map((id) => ({ id }));
    const items = agents.map((a) => ({ id: `idea-${a.id}`, authorId: a.id }));
    const first = assignNonReciprocal(items, agents, 1, rngFromString("round-1"));
    for (const item of items) {
      const chosen = first.get(item.id) ?? [];
      expect(chosen).toHaveLength(1);
      expect(chosen[0]?.id).not.toBe(item.authorId);
    }
    expect(reciprocalPairs(items, first)).toBe(0);
    // It changes from round to round.
    const second = assignNonReciprocal(items, agents, 1, rngFromString("round-2"));
    const same = items.every((i) => first.get(i.id)?.[0]?.id === second.get(i.id)?.[0]?.id);
    expect(same).toBe(false);
  });
});
