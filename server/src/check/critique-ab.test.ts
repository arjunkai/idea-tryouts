import { afterEach, describe, expect, it } from "vitest";
import { RoundRunner } from "../round/run";
import { type TestApp, testApp } from "../testing/harness";
import { critiquePairs, judgeMaySee, summariseCritique } from "./critique-ab";
import type { AbVerdict } from "./ideas-ab";

const apps: TestApp[] = [];
afterEach(async () => {
  while (apps.length > 0) await apps.pop()?.dispose();
});

async function playedWorld() {
  const a = testApp();
  apps.push(a);
  const outcome = await new RoundRunner(a).run({ towers: ["mock"], evidence: false });
  expect(outcome.ok).toBe(true);
  // A practice round stands in for a real one: its ideas count once marked real.
  const state = structuredClone(a.store.state);
  for (const idea of Object.values(state.ideas)) idea.mock = false;
  return state;
}

describe("the critique A/B's pairs (decision 310)", () => {
  it("pairs each idea's draft with its revision, with the writer's family, and leaves practice ideas out", async () => {
    const state = await playedWorld();
    const { pairs, reverted, unrevised } = critiquePairs(state);
    const revised = Object.values(state.ideas).filter((i) => i.revision && !i.revision.reverted);
    expect(pairs.length).toBe(revised.length);
    expect(pairs.length).toBeGreaterThan(0);
    expect(reverted + unrevised + pairs.length).toBe(state.ideaOrder.length);
    const first = pairs[0];
    const idea = state.ideas[first?.ideaId ?? ""];
    expect(first?.before).toEqual(idea?.original);
    expect(first?.after).toEqual(idea?.revision?.idea);
    expect(first?.family).toBe(
      state.rounds[idea?.roundId ?? ""]?.roster.find((r) => r.agentId === idea?.agentId)?.family,
    );
    expect(pairs.map((p) => p.index)).toEqual(pairs.map((_, i) => i));
    for (const i of Object.values(state.ideas)) i.mock = true;
    expect(critiquePairs(state).pairs).toEqual([]);
  });

  it("leaves out a revision the round put back", async () => {
    const state = await playedWorld();
    const before = critiquePairs(state);
    const id = before.pairs[0]?.ideaId as string;
    const revision = state.ideas[id]?.revision;
    if (revision) revision.reverted = true;
    const after = critiquePairs(state);
    expect(after.pairs.length).toBe(before.pairs.length - 1);
    expect(after.reverted).toBe(before.reverted + 1);
    expect(after.pairs.some((p) => p.ideaId === id)).toBe(false);
  });

  it("sums the revision's share of picks, its grades and its extra words", async () => {
    const state = await playedWorld();
    const { pairs } = critiquePairs(state);
    const verdicts: AbVerdict[] = pairs.map((p, i) => ({
      pair: p.index,
      judgeId: "h2h-gemma",
      wholeWins: i % 2 === 0 ? 1 : 0.5,
      coreWins: null,
      consistent: i % 2 === 0,
      grades: { before: 2, after: 2.5, byDim: {} as never },
    }));
    const s = summariseCritique(pairs, verdicts, "h2h-gemma", "seed");
    expect(s.pairs).toBe(pairs.length);
    if (pairs.length >= 3) {
      expect(s.revisedWins?.mean).toBeCloseTo(
        verdicts.reduce((t, v) => t + (v.wholeWins ?? 0), 0) / pairs.length,
      );
      expect(s.gradeDiff?.mean).toBeCloseTo(0.5);
      expect(s.lengthDiff?.n).toBe(pairs.length);
    }
    expect(s.revisedWinsCore).toBeNull();
    expect(summariseCritique(pairs, verdicts, "someone-else", "seed").pairs).toBe(0);
  });
});

describe("who may judge a critique pair", () => {
  const pair = {
    index: 0,
    ideaId: "i",
    roundId: "r",
    brief: "b",
    agentId: "a",
    before: null,
    after: null,
    family: "qwen",
    model: "qwen3.5:4b",
    criticFamilies: ["google"],
    private: false,
  };

  it("leaves out the writer's family and every critic's family", () => {
    expect(judgeMaySee(pair, { family: "qwen", kind: "local" })).toBe(false);
    expect(judgeMaySee(pair, { family: "google", kind: "local" })).toBe(false);
    expect(judgeMaySee(pair, { family: "openai", kind: "held-out" })).toBe(true);
  });

  it("shows a private brief's pair to judges on this machine only", () => {
    const secret = { ...pair, private: true };
    expect(judgeMaySee(secret, { family: "openai", kind: "held-out" })).toBe(false);
    expect(judgeMaySee(secret, { family: "openai", kind: "local" })).toBe(true);
  });

  it("records the critics' families and whether the brief was private", async () => {
    const state = await playedWorld();
    const { pairs } = critiquePairs(state);
    const first = pairs[0];
    const idea = state.ideas[first?.ideaId ?? ""];
    const round = state.rounds[idea?.roundId ?? ""];
    const expected = [
      ...new Set(
        (idea?.critiques ?? []).flatMap((c) => {
          const f = round?.roster.find((r) => r.agentId === c.criticId)?.family;
          return f ? [f] : [];
        }),
      ),
    ];
    expect(first?.criticFamilies).toEqual(expected);
    expect(first?.criticFamilies.length).toBeGreaterThan(0);
    expect(first?.private).toBe(false);
  });
});
