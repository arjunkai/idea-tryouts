import {
  type IdeaState,
  OWN_WAIT,
  reduceEvents,
  seasonHeld,
  towerSign,
  type WorldState,
} from "@agent-city/shared";
import { afterEach, describe, expect, it } from "vitest";
import { buildServer } from "./api/server";
import { realSleep, systemClock } from "./clock";
import { eventsOfType, type TestApp, testApp } from "./testing/harness";

/**
 * What stands in the town once something is over (decision 593): a season rated after its end, a round that was stopped, an
 * idea put back. Each went wrong where one part had moved on and the other kept what it had read before.
 */
const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()?.();
});

async function town(options: Parameters<typeof testApp>[0] = {}) {
  const app: TestApp = testApp(options);
  const built = await buildServer(app);
  cleanups.push(async () => {
    await built.autoplay.done();
    await built.server.close();
    await app.dispose();
  });
  const post = async (url: string, payload: object = {}) => {
    const r = await built.server.inject({ method: "POST", url, payload });
    return { code: r.statusCode, ...(r.json() as { ok?: boolean; reason?: string; roundId?: string }) };
  };
  const set = (key: string, value: unknown): void => {
    app.store.append({ type: "settings.changed", actorId: "user", payload: { key, value } as never });
  };
  const play = async (): Promise<string> => {
    const { roundId = "" } = await post("/api/round/start", { towers: ["mock"] });
    await until(() => app.store.state.rounds[roundId]?.status === "finished" && !built.runner.busy);
    return roundId;
  };
  return { app, ...built, post, set, play };
}

async function until(check: () => boolean, ms = 15_000): Promise<number> {
  const from = Date.now();
  while (!check()) {
    if (Date.now() - from > ms) throw new Error("timed out waiting");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  return Date.now() - from;
}

const inRound = (state: WorldState, id: string): IdeaState[] =>
  Object.values(state.ideas).filter((i) => i.roundId === id && i.mergedInto === null);

describe("a season whose rounds are rated after it ended", () => {
  it("counts the owner's picks for the season they were in, until its ceremony has been watched", async () => {
    const { app, post, set, play } = await town();
    set("marks.first", true);
    const rounds: string[] = [];
    for (let n = 0; n < 10; n++) rounds.push(await play());
    const { state } = app.store;
    const record = () => state.game.seasons[0];
    const paper = (id: string) => state.reports.find((r) => r.reportId === id);
    const decided = () => paper("report-season-s1")?.facts.find((f) => f.label === "Your decisions")?.value;
    const before = record()?.standings[0]?.points ?? 0;
    expect(record()?.standings[0]?.userPicks).toBe(0);

    for (const [n, id] of rounds.entries()) {
      // Held until the last of its rounds is rated: nothing is worked out before.
      expect(seasonHeld(state, 1)).toBe(true);
      expect(eventsOfType(app.store.all(), "season.reckoned")).toHaveLength(0);
      const ideas = inRound(state, id);
      for (const [k, i] of ideas.entries())
        await post(`/api/ideas/${i.id}/vote`, { vote: k ? "down" : "up" });
      await post(`/api/rounds/${id}/show-grades`);
      if (n < 9) expect(record()?.standings[0]?.userPicks).toBe(0);
    }
    const row = record()?.standings[0];
    expect(row?.userPicks).toBe(10);
    expect(row?.points).toBeCloseTo(before + 40, 5);
    expect(record()?.awards.find((a) => a.award === "Tower of the Season")?.note).toContain(`${row?.points}`);
    // The table, both reports, the feed and the price tell the same.
    const tower = paper("report-tower-mock-s1");
    expect(tower?.line).toContain(`${row?.points} league points`);
    expect(tower?.facts.find((f) => f.label === "League points")?.value).toBe(`${row?.points}`);
    expect(tower?.sections.find((s) => s.section === "Evidence")?.inputs).toContain("rated up 10");
    expect(paper("report-season-s1")?.line).toContain(`${row?.points} league points`);
    expect(state.feed.find((f) => f.kind === "season.ended")?.text).toContain(`${row?.points} points`);
    expect(state.towers.mock?.sharePrice).toEqual([100, row?.sharePrice]);
    expect(state.reports.filter((r) => r.season === 1 && r.kind === "season")).toHaveLength(1);
    // Employee of the Season went by points that its end set back to nothing: it stays whose it was.
    expect(record()?.awards.map((a) => a.award)).toContain("Employee of the Season");

    // Saved before the ceremony counts as well, and an idea put in the town brings its prize.
    const noes = Object.values(state.ideas).filter((i) => i.vote === "down");
    expect(decided()).toBe("0 saved, 0 put in the town");
    for (const i of noes.slice(0, 2)) await post(`/api/ideas/${i.id}/status`, { status: "shortlist" });
    expect(decided()).toBe("2 saved, 0 put in the town");
    expect(record()?.standings[0]?.userPicks).toBe(12);
    const built = noes[0] as IdeaState;
    const maker = state.agents[built.agentId];
    const levels = { xp: maker?.xp ?? 0, season: maker?.seasonXp ?? 0 };
    await post(`/api/ideas/${built.id}/status`, { status: "build" });
    expect(record()?.awards.find((a) => a.award === "Most Built")?.agentId).toBe(built.agentId);
    expect(maker?.awards.filter((a) => a.award === "Most Built")).toHaveLength(1);
    // Its points count for the level, and not in the season that is being played.
    expect((maker?.xp ?? 0) - levels.xp).toBeGreaterThanOrEqual(60);
    expect((maker?.seasonXp ?? 0) - levels.season).toBeLessThan(60);

    // Watched, it stays as it was.
    await post("/api/ceremony/1/watched");
    const then = structuredClone(record());
    await post(`/api/ideas/${noes[2]?.id}/status`, { status: "shortlist" });
    expect(record()).toEqual(then);
    // The log alone gives the same town.
    const again = reduceEvents(app.store.all());
    expect(again.game.seasons).toEqual(state.game.seasons);
    expect(again.towers.mock?.sharePrice).toEqual(state.towers.mock?.sharePrice);
  }, 90_000);
});

describe("an AI that waits out its own limit", () => {
  it("is waiting a moment, which is no trouble, and Stop ends the wait at once", async () => {
    const { app, post, set, runner } = await town({ clock: systemClock, sleep: realSleep });
    set("tower.mock.limits", { requestsPerMinute: 2, concurrency: 4 });
    const { roundId = "" } = await post("/api/round/start", { towers: ["mock"] });
    const { state } = app.store;
    await until(() => state.towers.mock?.status !== "open");
    const tower = state.towers.mock;
    expect(tower?.statusReason).toBe(OWN_WAIT);
    expect(towerSign(tower?.status ?? "", tower?.statusReason)).toBe("Waiting a moment");
    // With the time it goes on: a minute after the first of the calls that filled it.
    expect((tower?.backAt ?? 0) - Date.now()).toBeGreaterThan(45_000);

    expect((await post("/api/round/stop")).ok).toBe(true);
    // Said from the first moment, in every window.
    expect(eventsOfType(app.store.all(), "round.stop_asked")).toHaveLength(1);
    expect(await until(() => state.rounds[roundId]?.status === "aborted")).toBeLessThan(3_000);
    expect(state.rounds[roundId]?.stopping).toBeUndefined();
    await until(() => !runner.busy && state.towers.mock?.status === "open");
    // Nothing went wrong, so the feed says nothing of it, and the round names nobody who stopped.
    expect(state.feed.filter((f) => f.kind === "tower.status_changed")).toEqual([]);
    expect(state.rounds[roundId]?.stopped).toBeUndefined();
    // The calls that were still in the queue were let go of: they stood against the AI as failed.
    const let_go = eventsOfType(app.store.all(), "call.failed").filter((e) => !e.payload.willRetry);
    expect(let_go.length).toBeGreaterThan(0);
    expect(new Set(let_go.map((e) => e.payload.kind))).toEqual(new Set(["aborted"]));
    expect(state.towers.mock?.totals.failedCalls).toBe(0);
  }, 30_000);
});

describe("a round the owner stopped", () => {
  it("keeps who had stopped in it, and why", async () => {
    const { app, post, set, runner } = await town();
    set("tower.mock.limits", { callsPerRound: 2 });
    app.store.subscribe((e) => {
      if (e.type === "round.step_started" && e.payload.step === "critique") runner.stopRound();
    });
    const { roundId = "" } = await post("/api/round/start", { towers: ["mock"] });
    const round = () => app.store.state.rounds[roundId];
    await until(() => round()?.status === "aborted");
    expect(round()?.stopped?.map((s) => s.towerId)).toEqual(["mock"]);
    expect(round()?.stopped?.[0]?.reason).toMatch(/limit/i);
  }, 30_000);
});

describe("ideas on Saved", () => {
  it("goes back to Saved when Rejected is pressed again, and only there if it was", async () => {
    const { app, post, play } = await town();
    const [saved, other] = inRound(app.store.state, await play()) as [IdeaState, IdeaState];
    await post(`/api/ideas/${saved.id}/status`, { status: "shortlist" });
    for (const i of [saved, other]) await post(`/api/ideas/${i.id}/status`, { status: "reject" });
    // What the button sends (`rejectIdea`) goes by this.
    expect([saved.savedBefore, other.savedBefore]).toEqual([true, undefined]);
    await post(`/api/ideas/${saved.id}/status`, { status: "shortlist" });
    expect(saved.savedBefore).toBeUndefined();
  }, 30_000);

  it("can be picked from and compared as they stand side by side, also one that was kept", async () => {
    const { app, server, runner, post, play } = await town();
    const ideas = inRound(app.store.state, await play());
    await runner.evidence.idle();
    for (const i of ideas) await post(`/api/ideas/${i.id}/status`, { status: "shortlist" });
    const kept = ideas[0] as IdeaState;
    await post(`/api/ideas/${kept.id}/try/plan`, {
      what: "Ask two",
      yes: 1,
      of: 2,
      below: 1,
      countsAs: "Pays",
    });
    for (let n = 0; n < 2; n++) await post(`/api/ideas/${kept.id}/try`, { answer: "yes" });
    const done = await post(`/api/ideas/${kept.id}/outcome`, { decision: "kept", learned: "They paid" });
    expect(done.ok, done.reason).toBe(true);
    const side = [kept, ideas[2] as IdeaState].map((i) => i.id);
    const pick = await post("/api/shortlist/pick", { ideaIds: side, pickedId: kept.id });
    expect(pick.ok, pick.reason).toBe(true);

    const asked = await server.inject({
      method: "GET",
      url: `/api/evidence/headtohead?ideaIds=${side.join(",")}`,
    });
    expect((asked.json() as { ideas: Array<{ id: string }> }).ideas.map((i) => i.id)).toEqual(side);
    expect((await post("/api/evidence/headtohead", { ideaIds: side })).ok).toBe(true);
    await runner.evidence.idle();
    expect([...(app.store.state.headToHead.last?.ideaIds ?? [])].sort()).toEqual([...side].sort());
  }, 60_000);
});
