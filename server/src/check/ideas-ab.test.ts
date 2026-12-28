import { hasProblemParts, rngFromString } from "@agent-city/shared";
import { afterEach, describe, expect, it } from "vitest";
import { eventsOfType, type TestApp, testApp } from "../testing/harness";
import {
  coreOnly,
  countsMatchTest,
  judgePair,
  pairedInterval,
  runAb,
  sideStats,
  townPlaceNamed,
  varietyByBrief,
} from "./ideas-ab";

const apps: TestApp[] = [];
afterEach(async () => {
  while (apps.length > 0) await apps.pop()?.dispose();
});

describe("counts that match the test (decision 283)", () => {
  it("checks every M of an N of M count is a number the first test names", () => {
    const idea = (firstTest: string, passIf: string, killIf: string) =>
      ({
        title: "t",
        oneLiner: "o",
        whoFor: "w",
        howItWorks: "h",
        whyNow: "n",
        firstTest,
        passIf,
        killIf,
      }) as never;
    expect(
      countsMatchTest(
        idea("Show 20 plumbers the price page.", "8 of 20 leave a deposit", "fewer than 3 of 20"),
      ),
    ).toBe(true);
    expect(
      countsMatchTest(
        idea("A landing page survey in three groups.", "10 of 20 pay $5", "fewer than 2 of 20"),
      ),
    ).toBe(false);
    expect(countsMatchTest(idea("Ask around.", "most say yes", "nobody says yes"))).toBeNull();
  });
});

describe("the town's own places in an idea (decision 276)", () => {
  it("are found in who it is for, how it works, the line and the problem", () => {
    const idea = (whoFor: string) =>
      ({ title: "t", oneLiner: "o", whoFor, howItWorks: "h", whyNow: "w", firstTest: "f" }) as never;
    expect(townPlaceNamed(idea("Families in Ollama Tower who need surgery"))).toBe(true);
    expect(townPlaceNamed(idea("Shop owners in Agent City"))).toBe(true);
    expect(townPlaceNamed(idea("Homeowners in Sector 4"))).toBe(true);
    expect(townPlaceNamed(idea("Plumbers in Leeds with two vans"))).toBe(false);
  });
});

describe("the before-and-after measure of the idea's form (decision 198)", () => {
  it("drafts each pair in the old form and the new, and judges them in both orders", async () => {
    const a = testApp();
    apps.push(a);
    const judges = a.config.heldoutJudges
      .filter((j) => j.league === "mock")
      .map((j) => ({ ...j, kind: "held-out" as const }));
    const run = await runAb(a, {
      runId: "t",
      towerId: "mock",
      pairs: 3,
      judges,
      before: "draft@3",
      after: "draft@4",
    });
    expect(run.pairs).toHaveLength(3);
    for (const pair of run.pairs) {
      expect(pair.before && hasProblemParts(pair.before)).toBe(false);
      expect(pair.after && hasProblemParts(pair.after)).toBe(true);
    }
    expect(run.verdicts).toHaveLength(3 * judges.length);
    for (const v of run.verdicts) {
      expect([0, 0.5, 1]).toContain(v.wholeWins);
      expect(v.grades).not.toBeNull();
    }
    // The core-only comparison really takes the new parts off.
    expect(hasProblemParts(coreOnly(run.pairs[0]?.after ?? run.pairs[0]!.before!))).toBe(false);
    const stats = sideStats(run.pairs.map((p) => p.after!));
    expect(stats.ideas).toBe(3);
    expect(stats.meanWords).toBeGreaterThan(sideStats(run.pairs.map((p) => p.before!)).meanWords);
  });

  it("drafts the after side with another model for a writer trial, one side after the other (decision 367)", async () => {
    const a = testApp();
    apps.push(a);
    const tower = a.config.towers.find((t) => t.id === "mock")!;
    const run = await runAb(a, {
      runId: "writer",
      towerId: "mock",
      pairs: 3,
      judges: [],
      before: "draft@4",
      after: "draft@4",
      afterModel: "mock-writer-b",
    });
    expect(run.pairs.every((p) => p.before && p.after)).toBe(true);
    expect(run.afterWriter?.model).toBe("mock-writer-b");
    const started = eventsOfType(a.store.all(), "call.started").map((e) => e.payload.model);
    expect(started.filter((m) => m === "mock-writer-b")).toHaveLength(3);
    expect(started.filter((m) => m === tower.model)).toHaveLength(3);
    // Sequential: each pair's before call starts before its after call, and never two at once.
    const order = eventsOfType(a.store.all(), "call.started").map((e) =>
      e.payload.model === tower.model ? "b" : "a",
    );
    expect(order.join("")).toBe("bababa");
  });

  it("cuts both sides to the core, for a habit as for a form (decisions 344 and 621)", async () => {
    const a = testApp();
    apps.push(a);
    const judge = {
      ...a.config.heldoutJudges.filter((j) => j.league === "mock")[0]!,
      kind: "held-out" as const,
    };
    const run = await runAb(a, {
      runId: "c",
      towerId: "mock",
      pairs: 3,
      judges: [judge],
      before: "draft@4",
      after: "draft@4",
      trait: "Minimalist",
    });
    const prompts = a.open.sqlite
      .prepare("SELECT prompt FROM call_transcripts WHERE purpose = 'head_to_head'")
      .all() as Array<{ prompt: string | null }>;
    // Four head-to-head calls a pair; the two on the core show neither side's problem part.
    expect(prompts).toHaveLength(12);
    for (const side of ["before", "after"] as const)
      for (const pair of run.pairs) {
        const problem = (pair[side]?.problem ?? "").slice(0, 30);
        expect(problem.length).toBeGreaterThan(10);
        const shown = prompts.filter((p) => (p.prompt ?? "").includes(problem)).length;
        expect(shown, `${side} of pair ${pair.index}`).toBe(2);
      }
  });

  it("judges only the whole idea in both orders when asked: two calls, no grades (decision 337)", async () => {
    const a = testApp();
    apps.push(a);
    const judge = {
      ...a.config.heldoutJudges.filter((j) => j.league === "mock")[0]!,
      kind: "held-out" as const,
    };
    const run = await runAb(a, {
      runId: "w",
      towerId: "mock",
      pairs: 3,
      judges: [],
      before: "draft@3",
      after: "draft@4",
    });
    const pair = run.pairs[0]!;
    const calls = () => eventsOfType(a.store.all(), "call.finished").length;
    const before = calls();
    const v = await judgePair(a, judge, pair, "w", new AbortController().signal, { wholeOnly: true });
    expect(calls() - before).toBe(2);
    expect([0, 0.5, 1]).toContain(v.wholeWins);
    expect(v.coreWins).toBeNull();
    expect(v.grades).toBeNull();
  });

  it("drafts the new side by framing, picking and writing, as a round does", async () => {
    const a = testApp();
    apps.push(a);
    const run = await runAb(a, {
      runId: "s",
      towerId: "mock",
      pairs: 3,
      judges: [],
      before: "draft@4",
      after: "steps",
    });
    expect(run.failed).toEqual({ before: 0, after: 0 });
    for (const pair of run.pairs) expect(pair.after && hasProblemParts(pair.after)).toBe(true);
    const purposes = a.store
      .all()
      .filter((e) => e.type === "call.started")
      .map((e) => (e.payload as { purpose: string }).purpose);
    expect(purposes.filter((p) => p === "frame")).toHaveLength(3);
    expect(purposes.filter((p) => p === "draft")).toHaveLength(6);
  });

  it("drafts the diverging form against the steps, and measures variety within each brief (decision 264)", async () => {
    const a = testApp();
    apps.push(a);
    const run = await runAb(a, {
      runId: "d",
      towerId: "mock",
      pairs: 12,
      judges: [],
      before: "steps",
      after: "diverge",
    });
    expect(run.failed).toEqual({ before: 0, after: 0 });
    for (const pair of run.pairs) expect(pair.after && hasProblemParts(pair.after)).toBe(true);
    const purposes = a.store
      .all()
      .filter((e) => e.type === "call.started")
      .map((e) => (e.payload as { purpose: string }).purpose);
    // The steps frame once and the diverging form twice, per pair; both write once.
    expect(purposes.filter((p) => p === "frame")).toHaveLength(36);
    expect(purposes.filter((p) => p === "draft")).toHaveLength(24);
    // Twelve pairs over six briefs: two ideas a side per brief.
    expect(run.variety).toHaveLength(6);
    for (const v of run.variety) {
      expect(v.before).toBeGreaterThanOrEqual(0);
      expect(v.after).toBeLessThanOrEqual(2);
    }
  });

  it("measures variety as 1 minus the mean cosine within a brief, per side", () => {
    const v = varietyByBrief(
      ["x", "x", "y"],
      [
        [1, 0],
        [1, 0],
        [1, 0],
        [1, 0],
        [0, 1],
        [0, 1],
      ],
    );
    expect(v).toEqual([{ brief: "x", before: 0, after: 1 }]);
  });

  it("gives a paired interval only on three or more values, around the mean", () => {
    expect(pairedInterval([1, 0], rngFromString("x"))).toBeNull();
    const ci = pairedInterval([1, 1, 0.5, 0, 1, 0.5], rngFromString("x"));
    expect(ci?.mean).toBeCloseTo(4 / 6);
    expect(ci && ci.low <= ci.mean && ci.mean <= ci.high).toBe(true);
  });
});
