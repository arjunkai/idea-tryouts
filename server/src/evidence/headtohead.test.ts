import {
  BALANCE,
  buildEvidenceCard,
  flipRate,
  headToHeadGaps,
  type IdeaState,
  pairBudget,
  pairKey,
  pickHeadToHeadJudges,
  reduceEvents,
  rngFromString,
  roundField,
  SWISS_ROUNDS,
  scoreTournament,
  swissPairs,
} from "@agent-city/shared";
import { afterEach, describe, expect, it } from "vitest";
import { buildServer } from "../api/server";
import { loadConfig } from "../config";
import { RoundRunner } from "../round/run";
import { fakeCloud, PAID, PAID_KEYS, withPaidTower } from "../testing/fake-cloud";
import { eventsOfType, type TestApp, testApp } from "../testing/harness";
import { planHeadToHead } from "./headtohead";

/** Stage C: the head-to-head tournament. Rules first, then whole runs on practice and cloud judges. */

const apps: TestApp[] = [];
afterEach(async () => {
  while (apps.length > 0) await apps.pop()?.dispose();
});
function app(options: Parameters<typeof testApp>[0] = {}): TestApp {
  const a = testApp(options);
  apps.push(a);
  return a;
}

const ideasOf = (a: TestApp, roundId: string): IdeaState[] =>
  (a.store.state.rounds[roundId]?.ideaIds ?? [])
    .map((id) => a.store.state.ideas[id] as IdeaState)
    .filter((i) => i.mergedInto === null);

describe("head-to-head rules", () => {
  it("asks five Swiss rounds of pairs, or a full round-robin when that is fewer (decision 273)", () => {
    expect([2, 3, 4, 5, 6, 8, 12].map(pairBudget)).toEqual([1, 3, 6, 10, 15, 20, 30]);
    expect(SWISS_ROUNDS).toBe(5);
  });

  it("pairs each idea once a round with its nearest unmet neighbour in the standing", () => {
    const ids = ["a", "b", "c", "d", "e", "f"];
    const first = swissPairs(ids, new Set(), []);
    expect(first).toEqual([
      ["a", "b"],
      ["c", "d"],
      ["e", "f"],
    ]);
    // The second of each pair won: the standing is now b, d, f on top, and they meet each other.
    const asked = new Set(first.map(([a, b]) => pairKey(a, b)));
    const results = first.map(([a, b]) => ({ a, b, winsA: 0, winsB: 1 }));
    const next = swissPairs(ids, asked, results);
    expect(next).toHaveLength(3);
    const winners = new Set(["b", "d", "f"]);
    expect(winners.has(next[0]?.[0] as string) && winners.has(next[0]?.[1] as string)).toBe(true);
    for (const [a, b] of next) expect(asked.has(pairKey(a, b))).toBe(false);
    // Nothing is asked twice, no idea plays twice in a round, and it ends when every pair is done.
    const all = new Set<string>();
    let round = swissPairs(ids, all, []);
    let rounds = 0;
    while (round.length > 0) {
      const seen = round.flat();
      expect(new Set(seen).size).toBe(seen.length);
      for (const [a, b] of round) {
        expect(all.has(pairKey(a, b))).toBe(false);
        all.add(pairKey(a, b));
      }
      rounds += 1;
      round = swissPairs(ids, all, []);
    }
    expect(all.size).toBe(15);
    expect(rounds).toBeGreaterThanOrEqual(5);
    // An odd count leaves one idea out of a round.
    expect(swissPairs(["a", "b", "c"], new Set(), [])).toEqual([["a", "b"]]);
  });

  it("picks judges: never an author's family; measured ones first; else the first cloud judge; else the local pair", () => {
    const c = (id: string, family: string, local: boolean, auc: number | null = null) => ({
      id,
      family,
      local,
      auc,
    });
    const order = [
      c("gemini", "google", false),
      c("groq", "openai", false),
      c("qwen", "qwen", true),
      c("gemma", "gemma", true),
    ];
    expect(pickHeadToHeadJudges(order, ["anthropic"])).toMatchObject({
      judges: [{ id: "gemini" }],
      measured: false,
    });
    // The author is a Google model: the next cloud judge in the order.
    expect(pickHeadToHeadJudges(order, ["google"]).judges.map((j) => j.id)).toEqual(["groq"]);
    // No cloud judge is free: the local pair, less the author's family.
    expect(pickHeadToHeadJudges(order.slice(2), ["anthropic"]).judges.map((j) => j.id)).toEqual([
      "qwen",
      "gemma",
    ]);
    expect(pickHeadToHeadJudges(order.slice(2), ["qwen"]).judges.map((j) => j.id)).toEqual(["gemma"]);
    expect(pickHeadToHeadJudges(order.slice(2), ["qwen", "gemma"]).judges).toEqual([]);
    // Measured judges win over the order, best first, one per family, two at most.
    const measured = [
      c("gemini", "google", false),
      c("groq", "openai", false, 0.66),
      c("groq-b", "openai", false, 0.71),
      c("gemma", "gemma", true, 0.69),
      c("qwen", "qwen", true, 0.6),
    ];
    expect(pickHeadToHeadJudges(measured, ["anthropic"])).toMatchObject({
      judges: [{ id: "groq-b" }, { id: "gemma" }],
      measured: true,
    });
  });

  it("groups ideas the comparisons can't separate, and counts a judge's flips", () => {
    const ids = ["a", "b", "c"];
    // a beats everything four times over; b and c only ever tie.
    const pairs = Array.from({ length: 4 }, () => [
      { a: "a", b: "b", judgeId: "j", winner: "a" as const, flipped: false },
      { a: "a", b: "c", judgeId: "j", winner: "a" as const, flipped: false },
      { a: "b", b: "c", judgeId: "j", winner: "tie" as const, flipped: true },
    ]).flat();
    const rows = scoreTournament(ids, pairs, rngFromString("t"), 200, 0.8);
    const byId = Object.fromEntries(rows.map((r) => [r.ideaId, r]));
    expect(byId.a?.group).toBe(1);
    expect(byId.a?.winShare).toBe(1);
    expect(byId.b?.group).toBe(byId.c?.group);
    expect(byId.b?.group).toBe(2);
    expect(byId.b?.winShare).toBe(0.25);
    expect(byId.a?.compared).toBe(8);
    expect(flipRate({ pairs: 12, flipped: 4 })).toBeCloseTo(1 / 3);
    expect(flipRate(undefined)).toBeNull();
  });
});

async function practiceShortlist(count: number) {
  const a = app();
  const { server, runner } = await buildServer(a);
  const outcome = await runner.run({ towers: ["mock"] });
  if (!outcome.ok) throw new Error(outcome.reason);
  const ideas = ideasOf(a, outcome.roundId).slice(0, count);
  for (const idea of ideas) {
    const saved = await server.inject({
      method: "POST",
      url: `/api/ideas/${idea.id}/status`,
      payload: { status: "shortlist" },
    });
    expect(saved.statusCode).toBe(200);
  }
  await runner.evidence.idle();
  return { a, server, runner, ideas, roundId: outcome.roundId };
}

describe("head-to-head on a practice shortlist", () => {
  it("shows the estimate first, then runs both orders with two practice families and records one event", async () => {
    const { a, server, runner, ideas } = await practiceShortlist(3);
    const estimate = (await server.inject({ method: "GET", url: "/api/evidence/headtohead" })).json();
    expect(estimate).toMatchObject({
      ok: true,
      source: "shortlist",
      practice: true,
      measured: false,
      pairs: 3,
      possiblePairs: 3,
      calls: 12,
      running: false,
    });
    expect(estimate.ideas.map((i: { id: string }) => i.id).sort()).toEqual(ideas.map((i) => i.id).sort());
    expect(estimate.judges.map((j: { family: string }) => j.family)).toEqual(["mock-b", "mock-c"]);
    // The estimate made no call.
    expect(
      eventsOfType(a.store.all(), "call.started").filter((e) => e.payload.purpose === "head_to_head"),
    ).toHaveLength(0);

    const started = await server.inject({ method: "POST", url: "/api/evidence/headtohead" });
    expect(started.statusCode).toBe(200);
    await runner.evidence.idle();
    const scored = eventsOfType(a.store.all(), "evidence.headtohead_scored");
    expect(scored).toHaveLength(1);
    const payload = scored[0]?.payload;
    expect(payload).toMatchObject({
      status: "run",
      practice: true,
      measured: false,
      source: "shortlist",
      calls: 12,
    });
    // Three pairs, two judges: six verdicts, each from two calls.
    expect(payload?.pairs).toHaveLength(6);
    expect(payload?.results).toHaveLength(3);
    expect(payload?.results.every((r) => r.compared === 4)).toBe(true);
    const calls = eventsOfType(a.store.all(), "call.finished").filter(
      (e) => e.payload.purpose === "head_to_head",
    );
    expect(calls).toHaveLength(12);
    // Evidence calls belong to no round.
    expect(calls.every((e) => e.roundId === null)).toBe(true);
    // A flip is a tie, and is counted against the judge.
    for (const pair of payload?.pairs ?? []) expect(pair.flipped).toBe(pair.winner === "tie");
    const flips = a.store.state.headToHead.flips;
    expect(flips["h2h-mock-b"]).toEqual({ pairs: 3, flipped: 0 });
    expect(flips["h2h-mock-c"]?.pairs).toBe(3);

    // The card: practice ideas show their win share and group, under the practice label.
    for (const idea of ideas) {
      const state = a.store.state.ideas[idea.id] as IdeaState;
      expect(state.evidence.headToHead?.field).toHaveLength(3);
      const row = buildEvidenceCard(a.store.state, state).rows.find((r) => r.row === "headToHead");
      expect(row?.level).toEqual({ word: "none", reasons: ["practice_only"] });
      expect(row?.headToHead?.shown).toBe(true);
      expect(row?.headToHead?.winShare).toBeGreaterThanOrEqual(0);
      expect(row?.headToHead?.fieldSize).toBe(3);
      expect(row?.headToHead?.compared).toBe(4);
    }
    // The log rebuilds to the same state.
    expect(reduceEvents(a.store.all()).headToHead).toEqual(a.store.state.headToHead);
    await server.close();
  });

  it("serves a second run on an unchanged shortlist from the cache", async () => {
    const { a, server, runner } = await practiceShortlist(3);
    await runner.evidence.runHeadToHead();
    await runner.evidence.runHeadToHead();
    const calls = eventsOfType(a.store.all(), "call.finished").filter(
      (e) => e.payload.purpose === "head_to_head",
    );
    expect(calls).toHaveLength(24);
    expect(calls.slice(0, 12).every((e) => !e.payload.cached)).toBe(true);
    expect(calls.slice(12).every((e) => e.payload.cached)).toBe(true);
    const scored = eventsOfType(a.store.all(), "evidence.headtohead_scored");
    expect(scored[1]?.payload.pairs).toEqual(scored[0]?.payload.pairs);
    // The same pairs replayed are the same observations: a judge's flip record doesn't grow.
    expect(a.store.state.headToHead.flips["h2h-mock-b"]).toEqual({ pairs: 3, flipped: 0 });
    expect(a.store.state.headToHead.flips["h2h-mock-c"]?.pairs).toBe(3);
    expect(reduceEvents(a.store.all()).headToHead).toEqual(a.store.state.headToHead);
    await server.close();
  });

  it("starts one tournament at a time", async () => {
    const { a, server, runner } = await practiceShortlist(3);
    const [first, second] = await Promise.all([
      server.inject({ method: "POST", url: "/api/evidence/headtohead" }),
      server.inject({ method: "POST", url: "/api/evidence/headtohead" }),
    ]);
    expect([first.statusCode, second.statusCode].sort()).toEqual([200, 409]);
    await runner.evidence.idle();
    expect(eventsOfType(a.store.all(), "evidence.headtohead_scored")).toHaveLength(1);
    expect(runner.evidence.headToHeadBusy).toBe(false);
    await server.close();
  });

  it("keeps the last result when a later try doesn't run, and says why in the feed", async () => {
    const { a, server, runner, ideas } = await practiceShortlist(3);
    await runner.evidence.runHeadToHead();
    const before = structuredClone(a.store.state.ideas[ideas[0]?.id ?? ""]?.evidence.headToHead);
    expect(before?.status).toBe("run");
    const last = eventsOfType(a.store.all(), "evidence.headtohead_scored")[0]?.payload;
    if (!last) throw new Error("no tournament");
    a.store.append({
      type: "evidence.headtohead_scored",
      payload: {
        ...last,
        tournamentId: "h2h-later",
        status: "not_run",
        reason: "stopped",
        pairs: [],
        results: [],
        calls: 4,
      },
    });
    expect(a.store.state.ideas[ideas[0]?.id ?? ""]?.evidence.headToHead).toEqual(before);
    expect(a.store.state.headToHead.last?.status).toBe("run");
    expect(a.store.state.headToHead.lastFailed?.reason).toBe("stopped");
    expect(a.store.state.feed.at(-1)?.text).toContain("the judge stopped answering");
    await server.close();
  });

  it("says a tournament was cut short when some of its pairs were never answered", async () => {
    const { a, server, runner, ideas } = await practiceShortlist(3);
    await runner.evidence.runHeadToHead();
    expect(a.store.state.headToHead.last).toMatchObject({ pairs: 3, planned: 3 });
    const whole = eventsOfType(a.store.all(), "evidence.headtohead_scored").at(-1);
    if (!whole) throw new Error("nothing was scored");
    const rowOf = () =>
      buildEvidenceCard(a.store.state, a.store.state.ideas[ideas[0]?.id ?? ""] as IdeaState).rows.find(
        (r) => r.row === "headToHead",
      )?.headToHead;
    expect(rowOf()?.cutShort).toBeNull();
    // The key was refused after the first pair.
    a.store.append({
      type: "evidence.headtohead_scored",
      payload: { ...whole.payload, tournamentId: "h2h-cut", pairs: whole.payload.pairs.slice(0, 1) },
    });
    expect(a.store.state.headToHead.last).toMatchObject({ status: "run", pairs: 1, planned: 3 });
    expect(rowOf()?.cutShort).toEqual({ pairs: 1, planned: 3 });
    await server.close();
  });

  it("counts only what another run would change as missing from the last one", () => {
    const real = [1, 2, 3].map((n) => ({ id: `r${n}`, mock: false }) as IdeaState);
    const practice = [1, 2].map((n) => ({ id: `p${n}`, mock: true }) as IdeaState);
    const field = { ideas: real, practice: false };
    const last = { ideaIds: ["r1", "r2"] };
    expect(headToHeadGaps(field, last, [...real, ...practice])).toEqual({ fresh: 1, otherKind: 2 });
    // Run again, nothing is left to include: the practice ideas never join.
    expect(headToHeadGaps(field, { ideaIds: ["r1", "r2", "r3"] }, [...real, ...practice])).toEqual({
      fresh: 0,
      otherKind: 2,
    });
    expect(headToHeadGaps(null, last, real)).toEqual({ fresh: 0, otherKind: 0 });
  });

  it("falls back to the top five of the brief's pool by screening score when nothing is shortlisted", async () => {
    const a = app();
    const runner = new RoundRunner(a);
    const outcome = await runner.run({ towers: ["mock"] });
    if (!outcome.ok) throw new Error(outcome.reason);
    const plan = planHeadToHead(a, false);
    expect(plan.canRun).toBe(true);
    expect(plan.field?.source).toBe("top_screening");
    const pool = ideasOf(a, outcome.roundId);
    const expected = pool
      .slice()
      .sort(
        (x, y) =>
          (y.evidence.checklist?.screening ?? 0) - (x.evidence.checklist?.screening ?? 0) ||
          x.id.localeCompare(y.id),
      )
      .slice(0, 5)
      .map((i) => i.id);
    expect(plan.field?.ideas.map((i) => i.id)).toEqual(expected);
  });

  it("compares a whole round's ideas in Swiss rounds when asked by round (decision 273)", async () => {
    const a = app();
    const { server, runner } = await buildServer(a);
    const outcome = await new RoundRunner(a).run({ towers: ["mock"] });
    if (!outcome.ok) throw new Error(outcome.reason);
    const roundId = outcome.roundId;
    const field = roundField(a.store.state, roundId);
    expect(field?.source).toBe("round");
    expect(field?.practice).toBe(true);
    const n = field?.ideas.length ?? 0;
    expect(n).toBeGreaterThanOrEqual(2);
    // In the order drafted, never by grade.
    const created = field?.ideas.map((i) => i.createdAt) ?? [];
    expect(created).toEqual([...created].sort((x, y) => x - y));
    const estimate = (
      await server.inject({ method: "GET", url: `/api/evidence/headtohead?roundId=${roundId}` })
    ).json();
    expect(estimate).toMatchObject({ ok: true, source: "round", pairs: pairBudget(n) });
    expect(estimate.ideas).toHaveLength(n);
    const started = await server.inject({
      method: "POST",
      url: "/api/evidence/headtohead",
      payload: { roundId },
    });
    expect(started.statusCode).toBe(200);
    await runner.evidence.idle();
    const scored = eventsOfType(a.store.all(), "evidence.headtohead_scored");
    expect(scored).toHaveLength(1);
    expect(scored[0]?.payload).toMatchObject({ status: "run", source: "round", version: "head-to-head@2" });
    const drafted = (field?.ideas ?? []).map((i) => i.id);
    expect([...(scored[0]?.payload.ideaIds ?? [])]).toEqual(drafted);
    // The first Swiss round starts from the order drafted, not from any grade.
    expect([scored[0]?.payload.pairs[0]?.a, scored[0]?.payload.pairs[0]?.b]).toEqual([
      drafted[0],
      drafted[1],
    ]);
    // Kept apart from the shortlist's tournament: its own slot, and each idea's round result.
    const h2h = a.store.state.headToHead;
    expect(h2h.last).toBeNull();
    expect(h2h.rounds[roundId]?.status).toBe("run");
    for (const id of drafted) {
      const evidence = a.store.state.ideas[id]?.evidence;
      expect(evidence?.headToHead).toBeNull();
      expect(evidence?.headToHeadRound?.source).toBe("round");
    }
    expect(reduceEvents(a.store.all()).headToHead).toEqual(h2h);
    // A round id that is not a short string is refused, never read as the shortlist.
    const bad = await server.inject({
      method: "POST",
      url: "/api/evidence/headtohead",
      payload: { roundId: 123 },
    });
    expect(bad.statusCode).toBe(400);
    expect(eventsOfType(a.store.all(), "evidence.headtohead_scored")).toHaveLength(1);
    // A round not finished, or not there, has nothing to compare.
    const none = (
      await server.inject({ method: "GET", url: "/api/evidence/headtohead?roundId=nope" })
    ).json();
    expect(none).toMatchObject({ ok: true, canRun: false });
    expect(none.reason).toContain("finished round");
    await server.close();
  }, 60_000);

  it("says what it needs when there is nothing to compare", async () => {
    const a = app();
    const { server } = await buildServer(a);
    const estimate = (await server.inject({ method: "GET", url: "/api/evidence/headtohead" })).json();
    // An answer, not a failed request: the page said "reload the page" for ever (the coverage pass).
    expect(estimate).toMatchObject({ ok: true, canRun: false });
    expect(estimate.reason).toContain("two ideas");
    const started = await server.inject({ method: "POST", url: "/api/evidence/headtohead" });
    expect(started.statusCode).toBe(409);
    await server.close();
  });

  it("offers a head-to-head with its estimate when a season ends, and starts nothing", async () => {
    const a = app();
    const runner = new RoundRunner(a);
    for (let i = 0; i < BALANCE.season.length; i++) {
      const outcome = await runner.run({ towers: ["mock"] });
      if (!outcome.ok) throw new Error(outcome.reason);
    }
    const offers = eventsOfType(a.store.all(), "evidence.headtohead_offered");
    expect(offers).toHaveLength(1);
    expect(offers[0]?.payload).toMatchObject({ season: 1, source: "top_screening", pairs: 10, calls: 40 });
    expect(a.store.state.headToHead.offer?.season).toBe(1);
    expect(eventsOfType(a.store.all(), "evidence.headtohead_scored")).toHaveLength(0);
    expect(a.store.state.feed.some((f) => f.text.includes("Head-to-head on 5 ideas is ready"))).toBe(true);
    // Running it clears the offer.
    await runner.evidence.runHeadToHead();
    expect(a.store.state.headToHead.offer).toBeNull();
  }, 60_000);
});

describe("head-to-head on real ideas (cloud judges, scripted responses)", () => {
  async function realShortlist(
    keys: Record<string, string>,
    options: Parameters<typeof testApp>[0] = {},
    round: { private?: boolean } = {},
  ) {
    const cloud = fakeCloud();
    const a = app({ realProviders: true, cloudKeys: keys, cloudFetch: cloud.fetch, ...options });
    const { server, runner } = await buildServer(a);
    const tower = round.private ? "mock" : "gemini";
    const outcome = await runner.run({ towers: [tower], staff: { gemini: 1 }, evidence: false, ...round });
    if (!outcome.ok) throw new Error(outcome.reason);
    const ideas = ideasOf(a, outcome.roundId).slice(0, 2);
    for (const idea of ideas) {
      await server.inject({
        method: "POST",
        url: `/api/ideas/${idea.id}/status`,
        payload: { status: "shortlist" },
      });
    }
    await runner.evidence.idle();
    return { a, server, runner, ideas, cloud };
  }

  it("uses the first cloud judge in the order that isn't the author's family, and shows no rank while it is unmeasured", async () => {
    const { a, server, runner, ideas, cloud } = await realShortlist({
      GEMINI_API_KEY: "k",
      GROQ_API_KEY: "k",
    });
    const before = cloud.requests.length;
    const plan = planHeadToHead(a, false);
    // The ideas came from a Google model, so the Gemini judge is out; Groq is next in the order.
    expect(plan.judges.map((j) => j.id)).toEqual(["h2h-groq"]);
    expect(plan).toMatchObject({ canRun: true, measured: false, pairs: 1, calls: 2 });
    await runner.evidence.runHeadToHead();
    const asked = cloud.requests.slice(before);
    expect(asked).toHaveLength(2);
    expect(asked.every((r) => r.host === "api.groq.com" && r.model === "openai/gpt-oss-120b")).toBe(true);
    // Both orders: the same two ideas, swapped.
    expect(asked[0]?.prompt).toContain("[[ idea A ]]");
    expect(asked[0]?.prompt).not.toBe(asked[1]?.prompt);
    for (const idea of ideas) {
      const state = a.store.state.ideas[idea.id] as IdeaState;
      expect(state.evidence.headToHead?.status).toBe("run");
      const row = buildEvidenceCard(a.store.state, state).rows.find((r) => r.row === "headToHead");
      expect(row?.level).toEqual({ word: "none", reasons: ["judge_not_measured"] });
      // Nothing a page could draw as a rank.
      expect(row?.headToHead).toMatchObject({
        shown: false,
        winShare: null,
        group: null,
        groups: null,
        tiedWith: [],
      });
      expect(row?.headToHead?.judges.map((j) => j.model)).toEqual(["openai/gpt-oss-120b"]);
    }
    expect(a.store.state.feed.some((f) => f.text.includes("isn't measured yet"))).toBe(true);
    await server.close();
  });

  it("shows win share and groups once the Grader lab has measured the judge", async () => {
    const config = loadConfig();
    config.headToHeadJudges = config.headToHeadJudges.map((j) =>
      j.id === "h2h-groq"
        ? {
            ...j,
            measurement: {
              source: "kickstarter",
              auc: 0.68,
              low: 0.6,
              high: 0.75,
              items: 240,
              measured: "2026-12-01",
            },
          }
        : j,
    );
    const { a, server, runner, ideas } = await realShortlist(
      { GEMINI_API_KEY: "k", GROQ_API_KEY: "k" },
      { config },
    );
    expect(planHeadToHead(a, false)).toMatchObject({ canRun: true, measured: true });
    await runner.evidence.runHeadToHead();
    for (const idea of ideas) {
      const row = buildEvidenceCard(a.store.state, a.store.state.ideas[idea.id] as IdeaState).rows.find(
        (r) => r.row === "headToHead",
      );
      expect(row?.level).toEqual({ word: "some", reasons: ["measured_judge"] });
      expect(row?.headToHead?.shown).toBe(true);
      expect(typeof row?.headToHead?.winShare).toBe("number");
      expect(row?.headToHead?.group).toBeGreaterThanOrEqual(1);
    }
    await server.close();
  });

  it("records 'not run (no independent judge)' when the only judge with a key shares the author's family", async () => {
    const { a, server, runner, ideas } = await realShortlist({ GEMINI_API_KEY: "k" });
    const estimate = (await server.inject({ method: "GET", url: "/api/evidence/headtohead" })).json();
    expect(estimate).toMatchObject({ ok: true, canRun: false, notRun: "no_independent_judge" });
    expect(estimate.reason).toContain("no judge from another model family");
    await server.inject({ method: "POST", url: "/api/evidence/headtohead" });
    await runner.evidence.idle();
    const scored = eventsOfType(a.store.all(), "evidence.headtohead_scored");
    expect(scored[0]?.payload).toMatchObject({ status: "not_run", reason: "no_independent_judge", calls: 0 });
    const row = buildEvidenceCard(
      a.store.state,
      a.store.state.ideas[ideas[0]?.id ?? ""] as IdeaState,
    ).rows.find((r) => r.row === "headToHead");
    expect(row?.level).toEqual({ word: "none", reasons: ["no_independent_judge"] });
    expect(row?.headToHead).toBeUndefined();
    await server.close();
  });

  it("never uses a paid tower for stage C unless the user enables it", async () => {
    // The config has no paid cloud tower: a made-up one stands in (testing/fake-cloud.ts).
    const { a, server } = await realShortlist(
      { GEMINI_API_KEY: "k", ...PAID_KEYS },
      { config: withPaidTower(loadConfig()) },
    );
    expect(a.store.state.towers[PAID.tower]?.policy).toBe("api");
    expect(planHeadToHead(a, false).judges).toEqual([]);
    const set = await server.inject({
      method: "POST",
      url: "/api/settings",
      payload: { key: "evidence.allowPaid.C", value: true },
    });
    expect(set.statusCode).toBe(200);
    expect(planHeadToHead(a, false).judges.map((j) => j.id)).toEqual([PAID.judge]);
    await server.close();
  });

  it("stops with what it has when the judge runs out of allowance, and says not run if it has nothing", async () => {
    const cloud = fakeCloud({
      intercept: (req) =>
        req.model === "openai/gpt-oss-120b"
          ? new Response(
              JSON.stringify({ error: { message: "Rate limit reached on requests per day (RPD)" } }),
              {
                status: 429,
                headers: { "content-type": "application/json", "retry-after": "7200" },
              },
            )
          : null,
    });
    const a = app({
      realProviders: true,
      cloudKeys: { GEMINI_API_KEY: "k", GROQ_API_KEY: "k" },
      cloudFetch: cloud.fetch,
    });
    const { server, runner } = await buildServer(a);
    const outcome = await runner.run({ towers: ["gemini"], staff: { gemini: 1 }, evidence: false });
    if (!outcome.ok) throw new Error(outcome.reason);
    for (const idea of ideasOf(a, outcome.roundId).slice(0, 2))
      await server.inject({
        method: "POST",
        url: `/api/ideas/${idea.id}/status`,
        payload: { status: "shortlist" },
      });
    await runner.evidence.idle();
    await runner.evidence.runHeadToHead();
    const scored = eventsOfType(a.store.all(), "evidence.headtohead_scored");
    expect(scored.at(-1)?.payload).toMatchObject({ status: "not_run", reason: "stopped" });
    expect(a.store.state.towers.groq?.status).toBe("on_break");
    // With its tower on break the judge is no longer offered.
    expect(planHeadToHead(a, false).canRun).toBe(false);
    await server.close();
  });

  it("gives a judge-only tower another look after a passing fault", async () => {
    const { a, server } = await realShortlist({ GEMINI_API_KEY: "k", NVIDIA_API_KEY: "k" });
    a.gate.reportStatus("nvidia", "maintenance", "NVIDIA is having trouble (503).");
    expect(a.store.state.towers.nvidia?.status).toBe("maintenance");
    expect(planHeadToHead(a, false).judges.map((j) => j.id)).toEqual(["h2h-nvidia"]);
    expect(a.store.state.towers.nvidia?.status).toBe("open");
    await server.close();
  });
});
