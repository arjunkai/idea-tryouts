import {
  BALANCE,
  candidatesFor,
  DAY_MS,
  fieldOffices,
  type IdeaState,
  ideaGroup,
  mayorCard,
  pickFor,
  remindersFor,
  yourCalls,
} from "@agent-city/shared";
import type { FastifyInstance } from "fastify";
import { afterEach, describe, expect, it } from "vitest";
import type { Autoplay } from "../game/autoplay";
import type { RoundRunner } from "../round/run";
import { stoppedByYou } from "../round/stopped";
import { eventsOfType, type TestApp, testApp } from "../testing/harness";
import { buildServer } from "./server";

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()?.();
});

async function api(
  apiOptions: Parameters<typeof buildServer>[1] = {},
): Promise<{ app: TestApp; server: FastifyInstance; runner: RoundRunner; autoplay: Autoplay }> {
  const app = testApp();
  const built = await buildServer(app, apiOptions);
  cleanups.push(async () => {
    await built.autoplay.done();
    await built.server.close();
    await app.dispose();
  });
  return { app, ...built };
}

async function waitFor(check: () => boolean, ms = 15_000): Promise<void> {
  const started = Date.now();
  while (!check()) {
    if (Date.now() - started > ms) throw new Error("timed out waiting");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

const post = (server: FastifyInstance, url: string, payload: unknown = {}) =>
  server.inject({ method: "POST", url, payload: payload as Record<string, unknown> });

/** One practice round through the API, with its evidence checks finished. */
async function playRound(
  app: TestApp,
  server: FastifyInstance,
  runner: RoundRunner,
  payload: object = {},
): Promise<string> {
  const start = await post(server, "/api/round/start", { towers: ["mock"], ...payload });
  expect(start.statusCode).toBe(200);
  const { roundId } = start.json() as { roundId: string };
  await waitFor(() => app.store.state.rounds[roundId]?.status === "finished");
  await waitFor(() => !runner.busy);
  await runner.evidence.idle();
  return roundId;
}

describe("briefs and autoplay", () => {
  it("queues briefs, and a round with no brief typed takes the first one", async () => {
    const { app, server, runner } = await api();
    expect((await post(server, "/api/briefs", { brief: "" })).statusCode).toBe(400);
    await post(server, "/api/briefs", { brief: "ideas for night-shift workers" });
    await post(server, "/api/briefs", { brief: "ideas for allotment holders", private: true });
    expect(app.store.state.briefQueue.map((q) => q.brief)).toEqual([
      "ideas for night-shift workers",
      "ideas for allotment holders",
    ]);
    const first = await playRound(app, server, runner);
    expect(app.store.state.rounds[first]?.brief).toBe("ideas for night-shift workers");
    expect(app.store.state.briefQueue).toHaveLength(1);
    // A typed brief leaves the queue alone.
    const typed = await playRound(app, server, runner, { brief: "ideas for a town of 2,000" });
    expect(app.store.state.rounds[typed]?.brief).toBe("ideas for a town of 2,000");
    expect(app.store.state.briefQueue).toHaveLength(1);
    const second = await playRound(app, server, runner);
    expect(app.store.state.rounds[second]).toMatchObject({
      brief: "ideas for allotment holders",
      private: true,
    });
    expect(app.store.state.briefQueue).toEqual([]);
    const id = (await post(server, "/api/briefs", { brief: "one to remove" })).json() as {
      queueItemId: string;
    };
    expect((await post(server, `/api/briefs/${id.queueItemId}/remove`)).statusCode).toBe(200);
    expect(app.store.state.briefQueue).toEqual([]);
  });

  it("runs N rounds in a row, says how many are left, and stops when told", async () => {
    const { app, server, autoplay } = await api();
    // Two starts in the same tick: the second is refused, because a run is already going.
    expect(autoplay.start(3, { towers: ["mock"], brief: "ideas for a town" })).toEqual({ ok: true });
    expect(autoplay.start(2, { towers: ["mock"] }).ok).toBe(false);
    expect(app.store.state.autoplay).toMatchObject({ on: true, roundsLeft: 3 });
    await autoplay.done();
    expect(app.store.state.roundOrder).toHaveLength(3);
    expect(app.store.state.autoplay).toMatchObject({ on: false, roundsLeft: 0 });
    expect(app.store.state.autoplay.reason).toBe("All 3 rounds are done.");
    const left = eventsOfType(app.store.all(), "autoplay.changed").map((e) => e.payload.roundsLeft);
    expect(left).toEqual([3, 2, 1, 0]);

    await post(server, "/api/autoplay/start", { rounds: 10, towers: ["mock"] });
    await post(server, "/api/autoplay/stop");
    await autoplay.done();
    expect(app.store.state.roundOrder.length).toBeLessThan(13);
    expect(app.store.state.autoplay.reason).toContain("You stopped it");
  });

  it("says at once that a run is stopping, and holds a run to the most rounds set in Settings", async () => {
    const { app, server, autoplay } = await api();
    await post(server, "/api/autoplay/start", { rounds: 10, towers: ["mock"] });
    await post(server, "/api/autoplay/stop");
    expect(app.store.state.autoplay).toMatchObject({ on: true, roundsLeft: 0 });
    await autoplay.done();
    expect(app.store.state.autoplay.on).toBe(false);
    await post(server, "/api/settings", { key: "autoplay.maxRounds", value: 5 });
    const many = await post(server, "/api/autoplay/start", { rounds: 6, towers: ["mock"] });
    expect(many.statusCode).toBe(400);
    expect((many.json() as { reason: string }).reason).toMatch(/allows 5 rounds/);
  });

  it("puts a queued brief back at the front when its round wrote nothing, and keeps it used when it wrote", async () => {
    const { app, server, runner } = await api();
    await post(server, "/api/briefs", { brief: "a private one", private: true });
    await post(server, "/api/briefs", { brief: "the next one" });
    const generate = app.mock.generate.bind(app.mock);
    app.mock.generate = async () => {
      throw new Error("no answer");
    };
    const roundId = await playRound(app, server, runner, { evidence: false });
    expect(app.store.state.rounds[roundId]?.ideaIds).toEqual([]);
    expect(app.store.state.briefQueue.map((q) => [q.brief, q.private])).toEqual([
      ["a private one", true],
      ["the next one", false],
    ]);
    app.mock.generate = generate;
    await app.gate.reopen("mock");
    await playRound(app, server, runner, { evidence: false });
    expect(app.store.state.briefQueue.map((q) => q.brief)).toEqual(["the next one"]);
    // Stopped before its first idea: the same, and the round says so.
    const unsubscribe = app.store.subscribe((e) => {
      if (e.type === "round.started") runner.stopRound();
    });
    await post(server, "/api/round/start", { towers: ["mock"], paced: true });
    await waitFor(() => !runner.busy);
    unsubscribe?.();
    const last = app.store.state.rounds[app.store.state.roundOrder.at(-1) ?? ""];
    expect(last?.ideaIds).toEqual([]);
    expect(last?.abortReason).toBe("You stopped it before any idea was written.");
    expect(app.store.state.briefQueue.map((q) => q.brief)).toEqual(["the next one"]);
  });

  it("says how far a stopped round had got", () => {
    expect(stoppedByYou(0, false)).toMatch(/before any idea/);
    expect(stoppedByYou(4, false)).toMatch(/kept, with no office vote/);
    expect(stoppedByYou(4, true)).toMatch(/grades are kept/);
    expect(stoppedByYou(4, true)).not.toMatch(/no office vote/);
  });

  it("stops the round that is running, keeps what it wrote, and ends a run with it", async () => {
    const { app, server, runner, autoplay } = await api();
    expect((await post(server, "/api/round/stop")).statusCode).toBe(409);
    // A practice round takes no time here, so it is stopped on its first idea, as the route would.
    let stopped: boolean | null = null;
    app.store.subscribe((e) => {
      if (e.type === "idea.drafted" && stopped === null) stopped = runner.stopRound();
    });
    await post(server, "/api/autoplay/start", { rounds: 5, towers: ["mock"] });
    await waitFor(() => stopped !== null);
    expect(stopped).toBe(true);
    await autoplay.done();
    const { state } = app.store;
    const round = state.rounds[state.roundOrder[0] ?? ""];
    expect(state.roundOrder).toHaveLength(1);
    expect(round?.status).toBe("aborted");
    expect(round?.abortReason).toMatch(/You stopped it/);
    expect(round?.ideaIds.length).toBeGreaterThan(0);
    expect(state.autoplay).toMatchObject({ on: false });
    expect(state.autoplay.reason).toMatch(/You stopped the round/);
    expect(Object.values(state.agents).every((a) => a.activity.state === "idle")).toBe(true);
    // The next round starts as usual.
    await playRound(app, server, runner, { evidence: false });
    expect(state.rounds[state.roundOrder[1] ?? ""]?.status).toBe("finished");
  });
});

describe("holes the code review found in the API", () => {
  it("runs a typed brief first in a several-round run, then the queue, each round on its own seed", async () => {
    const { app, server, autoplay } = await api();
    await post(server, "/api/settings", { key: "round.seed", value: "demo" });
    await post(server, "/api/briefs", { brief: "ideas for night-shift workers" });
    const started = await post(server, "/api/autoplay/start", {
      rounds: 3,
      towers: ["mock"],
      brief: "ideas for allotment holders",
    });
    expect(started.statusCode).toBe(200);
    await autoplay.done();
    const rounds = eventsOfType(app.store.all(), "round.started").map((e) => e.payload);
    expect(rounds.map((r) => r.brief)).toEqual([
      "ideas for allotment holders",
      "ideas for night-shift workers",
      "ideas for night-shift workers",
    ]);
    expect(rounds.map((r) => r.seed)).toEqual(["demo|round-1", "demo|round-2", "demo|round-3"]);
    expect(app.store.state.briefQueue).toEqual([]);
  }, 60_000);

  it("keeps the drafting form among the round settings, and refuses one that does not exist (decision 264)", async () => {
    const { app, server } = await api();
    await post(server, "/api/settings", {
      key: "round.settings",
      value: { critics: 2, draftForm: "diverge" },
    });
    expect(app.store.state.settings["round.settings"]).toEqual({ critics: 2, draftForm: "diverge" });
    const wrong = await post(server, "/api/settings", {
      key: "round.settings",
      value: { draftForm: "other" },
    });
    expect(wrong.statusCode).toBe(400);
  });

  it("changes only the round settings that were sent, and writes nothing for a value already saved", async () => {
    const { app, server, runner } = await api();
    const saved = (): number =>
      eventsOfType(app.store.all(), "settings.changed").filter((e) => e.payload.key === "round.settings")
        .length;
    expect(
      (await post(server, "/api/settings", { key: "round.settings", value: { critics: 2 } })).statusCode,
    ).toBe(200);
    expect(app.store.state.settings["round.settings"]).toEqual({ critics: 2 });
    await post(server, "/api/settings", { key: "round.settings", value: { critics: 2 } });
    expect(saved()).toBe(1);
    // The same value sent again and again is one event, not hundreds.
    for (let i = 0; i < 5; i++) await post(server, "/api/settings", { key: "feed.showDetail", value: true });
    expect(
      eventsOfType(app.store.all(), "settings.changed").filter((e) => e.payload.key === "feed.showDetail"),
    ).toHaveLength(1);
    // A round that overrides one setting keeps the saved value of the others.
    await playRound(app, server, runner, { settings: { candidatesPerDraft: 4 } });
    const round = eventsOfType(app.store.all(), "round.started")[0]?.payload;
    expect(round?.settings).toMatchObject({ critics: 2, candidatesPerDraft: 4 });
  }, 60_000);
});

describe("My ideas through the API", () => {
  it("takes an idea from shortlist to a logged test, a review and an outcome, and the town counts each once", async () => {
    const { app, server, runner } = await api();
    const roundId = await playRound(app, server, runner);
    const state = app.store.state;
    const idea = state.rounds[roundId]?.ideaIds
      .map((id) => state.ideas[id] as IdeaState)
      .find((i) => i.score !== null);
    if (!idea) throw new Error("no idea");
    const points = (): number => state.town.points;
    const before = points();
    expect(ideaGroup(idea)).toBeNull();

    await post(server, `/api/ideas/${idea.id}/status`, { status: "shortlist" });
    expect(ideaGroup(idea)).toBe("shortlisted");
    expect(points()).toBe(before + BALANCE.town.points.shortlist);
    // The author hears about it: a mood lift and a little XP, once, however often the button is pressed.
    const cheers = () =>
      eventsOfType(app.store.all(), "agent.mood_changed").filter((e) => e.payload.reason === "Idea saved");
    expect(cheers()).toHaveLength(1);
    for (const status of ["none", "shortlist"])
      await post(server, `/api/ideas/${idea.id}/status`, { status });
    expect(cheers()).toHaveLength(1);

    const started = await post(server, `/api/ideas/${idea.id}/tests/start`, {
      testId: "T1",
      startDate: "2026-11-26",
      record: { why: "I know five of these people.", chanceToPass: 70 },
    });
    const { testLogId } = started.json() as { testLogId: string };
    expect(ideaGroup(idea)).toBe("testing");
    expect(fieldOffices(state).map((f) => f.ideaId)).toEqual([idea.id]);
    expect(fieldOffices(state)[0]?.sign).toBe("testing");

    // Too small a sample: not enough data, no points, still testing.
    const thin = await post(server, `/api/ideas/${idea.id}/tests/result`, {
      testLogId,
      counts: [
        { count: 2, sample: 3 },
        { count: 1, sample: 3 },
      ],
    });
    expect(thin.json()).toMatchObject({ result: "not enough data" });
    expect(points()).toBe(before + BALANCE.town.points.shortlist);
    expect(ideaGroup(idea)).toBe("testing");

    // Seven of five is a slip of the hand, and a result is final: it is refused, not recorded.
    const slip = await post(server, `/api/ideas/${idea.id}/tests/result`, {
      testLogId,
      counts: [
        { count: 7, sample: 5 },
        { count: 1, sample: 5 },
      ],
    });
    expect(slip.statusCode).toBe(400);
    expect((slip.json() as { reason: string }).reason).toMatch(/higher than the number it is out of/);
    expect(state.tests[testLogId]?.result).toBe("not enough data");

    const failed = await post(server, `/api/ideas/${idea.id}/tests/result`, {
      testLogId,
      counts: [
        { count: 1, sample: 5 },
        { count: 0, sample: 5 },
      ],
      whatWasDone: "Five calls with stallholders.",
    });
    expect(failed.json()).toMatchObject({ result: "fail" });
    // A failed test earns the same as a passed one.
    expect(points()).toBe(before + BALANCE.town.points.shortlist + BALANCE.town.points.test);
    expect(state.town.testedIdeas).toEqual([idea.id]);
    expect(yourCalls(state).rows).toEqual([
      expect.objectContaining({ ideaId: idea.id, chance: 70, result: "fail" }),
    ]);
    // A settled result is final: the same log can't be turned into a pass afterwards.
    const again = await post(server, `/api/ideas/${idea.id}/tests/result`, {
      testLogId,
      counts: [
        { count: 5, sample: 5 },
        { count: 5, sample: 5 },
      ],
    });
    expect(again.statusCode).toBe(409);
    expect(state.tests[testLogId]?.result).toBe("fail");
    expect(eventsOfType(app.store.all(), "test.result_logged")).toHaveLength(2);

    const review = await post(server, `/api/ideas/${idea.id}/tests/review`, {
      testLogId,
      lesson: "They already swap stock by text.",
      callWasSound: "yes",
    });
    expect(review.statusCode).toBe(200);
    expect(state.tests[testLogId]?.review).toMatchObject({ callWasSound: "yes" });

    // An outcome logged straight away is kept, but earns its points only 14 days after the test.
    const early = await post(server, `/api/ideas/${idea.id}/outcome`, {
      decision: "dropped",
      note: "No pull.",
    });
    expect(early.json()).toMatchObject({ ok: true, counted: false });
    expect(ideaGroup(idea)).toBe("dropped");
    expect(fieldOffices(state)[0]?.sign).toBe("closed");
    expect(points()).toBe(before + BALANCE.town.points.shortlist + BALANCE.town.points.test);
    (app.clock as unknown as { advance(ms: number): void }).advance(15 * DAY_MS);
    const later = await post(server, `/api/ideas/${idea.id}/outcome`, {
      decision: "dropped",
      note: "No pull.",
    });
    expect(later.json()).toMatchObject({ counted: true });
    expect(points()).toBe(
      before + BALANCE.town.points.shortlist + BALANCE.town.points.test + BALANCE.town.points.outcome,
    );
    // Logging it a third time earns nothing more.
    await post(server, `/api/ideas/${idea.id}/outcome`, { decision: "dropped" });
    expect(points()).toBe(
      before + BALANCE.town.points.shortlist + BALANCE.town.points.test + BALANCE.town.points.outcome,
    );
    const card = mayorCard(state);
    expect(card).toMatchObject({ testedForReal: 1, droppedAfterTest: 1, outcomesLogged: 1 });
  });

  it("reminds only on due dates, once, with one repeat, and stops when asked", async () => {
    const { app, server, runner } = await api();
    const roundId = await playRound(app, server, runner);
    const state = app.store.state;
    const idea = state.ideas[state.rounds[roundId]?.ideaIds[0] ?? ""] as IdeaState;
    await post(server, `/api/ideas/${idea.id}/tests/start`, {
      testId: "T1",
      startDate: "2026-11-27",
      // The guess alone is enough: why is up to the owner.
      record: { chanceToPass: 40, killBy: "2026-12-10" },
    });
    expect(idea.decision).toMatchObject({ why: "", chanceToPass: 40 });
    const now = app.clock.now();
    expect(remindersFor(state, now)).toEqual([]);
    // Eight days on: the test's week is up and there is no result.
    const day8 = now + 8 * DAY_MS;
    expect(remindersFor(state, day8).map((r) => `${r.kind}:${r.show}`)).toEqual(["test_overdue:due"]);
    (app.clock as unknown as { advance(ms: number): void }).advance(8 * DAY_MS);
    await post(server, `/api/ideas/${idea.id}/reminders`, { kind: "test_overdue", answer: "not_now" });
    const answered = app.clock.now();
    expect(remindersFor(state, answered + DAY_MS).map((r) => r.show)).toEqual(["waiting"]);
    // One repeat, seven days after "Not now"; after a second "Not now" it only waits.
    expect(remindersFor(state, answered + 7 * DAY_MS + 1).find((r) => r.kind === "test_overdue")?.show).toBe(
      "repeat",
    );
    (app.clock as unknown as { advance(ms: number): void }).advance(8 * DAY_MS);
    await post(server, `/api/ideas/${idea.id}/reminders`, { kind: "test_overdue", answer: "not_now" });
    expect(
      remindersFor(state, app.clock.now() + 30 * DAY_MS).find((r) => r.kind === "test_overdue")?.show,
    ).toBe("waiting");
    // The quit date has passed by now too, with no test at its minimum sample.
    expect(remindersFor(state, app.clock.now()).map((r) => r.kind)).toContain("kill_by");
    await post(server, `/api/ideas/${idea.id}/reminders`, { kind: "kill_by", answer: "stop" });
    expect(remindersFor(state, app.clock.now() + 90 * DAY_MS).map((r) => r.kind)).not.toContain("kill_by");
  });

  it("asks for a reason when shelving, and turns Build into a building site", async () => {
    const { app, server, runner } = await api();
    const roundId = await playRound(app, server, runner);
    const state = app.store.state;
    const [first, second] = (state.rounds[roundId]?.ideaIds ?? []).map((id) => state.ideas[id] as IdeaState);
    if (!first || !second) throw new Error("no ideas");
    await post(server, `/api/ideas/${first.id}/status`, {
      status: "shelve",
      reason: "No time this quarter.",
    });
    expect(first).toMatchObject({ status: "shelve", statusReason: "No time this quarter." });
    expect(ideaGroup(first)).toBe("shelved");
    const built = await post(server, `/api/ideas/${second.id}/status`, { status: "build" });
    expect(built.json()).toMatchObject({ ok: true, note: null });
    expect(second.buildingId).toBe(`building-${second.id}`);
    expect(state.buildings[second.buildingId ?? ""]?.stage).toBe("surveyed");
    // A built idea shows on My ideas with its badge; it has no group of its own.
    expect(ideaGroup(second)).toBe("shortlisted");
    const rejected = await post(server, `/api/ideas/${first.id}/status`, {
      status: "reject",
      reason: "Not for me.",
    });
    expect(rejected.statusCode).toBe(200);
    expect(ideaGroup(first)).toBe("rejected");
    expect(state.agents[first.agentId]?.moodEffects.some((e) => e.reason === "Idea rejected")).toBe(true);
  });
});

describe("dates that cannot be (the playtest of 2026-12-22)", () => {
  it("refuses a quit date already gone, a start years away and an end before the start, and saves nothing", async () => {
    const { app, server, runner } = await api();
    const roundId = await playRound(app, server, runner, { evidence: false });
    const idea = Object.values(app.store.state.ideas).find(
      (i) => i.roundId === roundId && i.mergedInto === null,
    ) as IdeaState;
    const record = { why: "Worth a try.", chanceToPass: 50 };
    const start = (startDate: string, killBy?: string) =>
      post(server, `/api/ideas/${idea.id}/tests/start`, {
        testId: "T1",
        startDate,
        record: { ...record, killBy },
      });
    expect((await start("2026-11-26", "1999-01-01")).statusCode).toBe(400);
    expect(app.store.state.ideas[idea.id]?.decision).toBeNull();
    expect((await start("2031-01-01")).statusCode).toBe(400);
    expect(app.store.state.ideas[idea.id]?.testLogIds).toEqual([]);
    const { testLogId } = (await start("2026-11-26")).json() as { testLogId: string };

    const counts = [
      { count: 5, sample: 5 },
      { count: 5, sample: 5 },
    ];
    const end = (dateEnd: string) =>
      post(server, `/api/ideas/${idea.id}/tests/result`, { testLogId, counts, dateEnd });
    for (const day of ["1999-01-01", "2031-01-01"]) {
      const refused = await end(day);
      expect(refused.statusCode).toBe(400);
      expect((refused.json() as { reason: string }).reason).toMatch(/end date/);
    }
    expect(app.store.state.tests[testLogId]?.result).toBeNull();
    expect((await end("2026-11-26")).statusCode).toBe(200);
  });

  it("moves a start still to come to today, and nothing else about the test", async () => {
    const { app, server, runner } = await api();
    const roundId = await playRound(app, server, runner, { evidence: false });
    const { state } = app.store;
    const id = state.rounds[roundId]?.ideaIds[0] ?? "";
    const { testLogId } = (
      await post(server, `/api/ideas/${id}/tests/start`, {
        testId: "T1",
        startDate: "2026-12-10",
        whatWillBeDone: "Five talks",
        source: "The allotment society",
      })
    ).json() as { testLogId: string };
    const was = structuredClone(state.tests[testLogId]);
    (app.clock as unknown as { advance(ms: number): void }).advance(3 * DAY_MS);
    const url = `/api/ideas/${id}/tests/start-today`;
    expect((await post(server, url, { testLogId: "test-nobody" })).statusCode).toBe(404);
    expect((await post(server, url, { testLogId })).statusCode).toBe(200);
    // The bar, and the moment it locked, are as they were.
    expect(state.tests[testLogId]).toEqual({ ...was, startDate: "2026-11-29" });
    expect(state.ideas[id]?.testLogIds).toEqual([testLogId]);
    // Now its result can be logged, and a test that has started can't be moved again.
    const again = await post(server, url, { testLogId });
    expect(again.statusCode).toBe(409);
    expect((again.json() as { reason: string }).reason).toMatch(/already started/);
    const counts = [
      { count: 5, sample: 5 },
      { count: 5, sample: 5 },
    ];
    expect((await post(server, `/api/ideas/${id}/tests/result`, { testLogId, counts })).statusCode).toBe(200);
  });

  it("refuses a start already gone, a day that is not in the calendar, and a bar that is no bar", async () => {
    const { app, server, runner } = await api();
    const roundId = await playRound(app, server, runner, { evidence: false });
    const id = app.store.state.rounds[roundId]?.ideaIds[0] ?? "";
    const refused = async (body: object): Promise<string> => {
      const answer = await post(server, `/api/ideas/${id}/tests/start`, body);
      expect(answer.statusCode).toBe(400);
      expect(app.store.state.ideas[id]?.testLogIds).toEqual([]);
      return (answer.json() as { reason: string }).reason;
    };
    expect(await refused({ testId: "T1", startDate: "2026-11-20" })).toMatch(/already passed/);
    expect(await refused({ testId: "T1", startDate: "2027-02-31" })).toMatch(/start date/);
    for (const typedBar of [0, -1, 250])
      expect(await refused({ testId: "T2", startDate: "2026-11-27", typedBar })).toMatch(
        /percentage above 0 and up to 100/,
      );
    const direct = await post(server, `/api/ideas/${id}/tests/result`, {
      testId: "T2",
      typedBar: 0,
      counts: [{ count: 0, sample: 2000 }],
    });
    expect((direct.json() as { reason: string }).reason).toMatch(/percentage above 0/);
  });

  it("takes no result before the test has started, and says when it starts", async () => {
    const { app, server, runner } = await api();
    const roundId = await playRound(app, server, runner, { evidence: false });
    const id = app.store.state.rounds[roundId]?.ideaIds[0] ?? "";
    const started = await post(server, `/api/ideas/${id}/tests/start`, {
      testId: "T1",
      startDate: "2026-12-01",
    });
    const { testLogId } = started.json() as { testLogId: string };
    const counts = [
      { count: 5, sample: 5 },
      { count: 5, sample: 5 },
    ];
    const early = await post(server, `/api/ideas/${id}/tests/result`, { testLogId, counts });
    expect(early.statusCode).toBe(409);
    expect((early.json() as { reason: string }).reason).toMatch(/starts on Dec 1, 2026/);
    expect(app.store.state.tests[testLogId]?.result).toBeNull();
    (app.clock as unknown as { advance(ms: number): void }).advance(6 * DAY_MS);
    const then = await post(server, `/api/ideas/${id}/tests/result`, { testLogId, counts });
    expect(then.json()).toMatchObject({ result: "pass" });
  });
});

describe("what a test already holds", () => {
  it("keeps its notes, money, end date and who knew you when more numbers are added", async () => {
    const { app, server, runner } = await api();
    const roundId = await playRound(app, server, runner, { evidence: false });
    const id = app.store.state.rounds[roundId]?.ideaIds[0] ?? "";
    const started = await post(server, `/api/ideas/${id}/tests/start`, {
      testId: "T4",
      startDate: "2026-11-26",
    });
    const { testLogId } = started.json() as { testLogId: string };
    const first = {
      knownToFounder: 4,
      money: 12.5,
      notes: "Up for two days only.",
      whatWasDone: "One post",
      source: "A trade group",
      dateEnd: "2026-11-26",
    };
    await post(server, `/api/ideas/${id}/tests/result`, {
      testLogId,
      counts: [{ count: 1, sample: 100 }],
      ...first,
    });
    await post(server, `/api/ideas/${id}/tests/result`, { testLogId, counts: [{ count: 9, sample: 300 }] });
    expect(app.store.state.tests[testLogId]).toMatchObject({ result: "pass", ...first });
  });

  it("an outcome said again keeps its line on why; another answer does not take it", async () => {
    const { app, server, runner } = await api();
    const roundId = await playRound(app, server, runner, { evidence: false });
    const id = app.store.state.rounds[roundId]?.ideaIds[0] ?? "";
    await post(server, `/api/ideas/${id}/tests/result`, {
      testId: "T4",
      counts: [{ count: 9, sample: 300 }],
    });
    const say = (decision: string, note?: string) =>
      post(server, `/api/ideas/${id}/outcome`, { decision, note });
    await say("kept", "Going on with it.");
    await say("kept");
    expect(app.store.state.ideas[id]?.outcome?.note).toBe("Going on with it.");
    await say("dropped");
    expect(app.store.state.ideas[id]?.outcome?.note).toBe("");
  });
});

describe("profile, staff, town and settings through the API", () => {
  it("saves the founder profile as private, gives its points once, and re-runs founder fit", async () => {
    const { app, server, runner } = await api();
    await playRound(app, server, runner);
    const before = app.store.state.town.points;
    const profile = {
      knows: "Ten years running a care home.",
      skills: "Operations.",
      reach: "Forty managers.",
      affordableLoss: "$2,000 and ten hours a week.",
      advantage: "Knows the forms.",
      constraints: "No night shifts.",
    };
    const saved = await post(server, "/api/profile", { profile });
    expect(saved.json()).toMatchObject({ ok: true });
    expect(app.store.state.founderProfile).toMatchObject({ private: true, profile });
    expect(app.store.state.town.points).toBe(before + BALANCE.town.points.profile);
    await runner.evidence.idle();
    const fits = eventsOfType(app.store.all(), "evidence.checklist_answered").filter(
      (e) => e.payload.kind === "founder_fit",
    );
    expect(fits.length).toBeGreaterThan(0);
    await post(server, "/api/profile", { profile: { ...profile, skills: "Operations and hiring." } });
    expect(app.store.state.town.points).toBe(before + BALANCE.town.points.profile);
  });

  it("changes only the answer that is sent, or only who may read them", async () => {
    const { app, server } = await api();
    const now = () => app.store.state.founderProfile;
    await post(server, "/api/profile", { profile: { knows: "Care homes." }, private: false });
    // A field is saved as it is left, which pressing the switch does: the two arrive together, in either order.
    await Promise.all([
      post(server, "/api/profile", { profile: { skills: "Operations." } }),
      post(server, "/api/profile", { private: true }),
    ]);
    expect(now()).toMatchObject({ private: true, profile: { knows: "Care homes.", skills: "Operations." } });
    await post(server, "/api/profile", { profile: { reach: "Forty managers." } });
    expect(now()).toMatchObject({
      private: true,
      profile: { knows: "Care homes.", reach: "Forty managers." },
    });
  });

  it("takes nobody into an AI that has its six, by a move as by a hire", async () => {
    const { app, server } = await api();
    const { state } = app.store;
    const move = async (id: string) => post(server, `/api/staff/${id}/move`, { towerId: "ollama" });
    const others = Object.values(state.agents).filter((x) => x.active && x.towerId !== "ollama");
    const free = BALANCE.towers.maxStaff - (state.towers.ollama?.agentIds.length ?? 0);
    for (const x of others.slice(0, free)) expect((await move(x.id)).statusCode).toBe(200);
    const refused = await move(others[free]?.id ?? "");
    expect(refused.statusCode).toBe(409);
    expect((refused.json() as { reason: string }).reason).toMatch(/has 6 people, and that is the most/);
  });

  it("hires, moves and lets people go, each with a plain refusal when it can't", async () => {
    const { app, server } = await api();
    const state = app.store.state;
    const candidate = candidatesFor(state)[0];
    expect(
      (await post(server, "/api/staff/hire", { towerId: "mock", candidateId: candidate?.id })).statusCode,
    ).toBe(200);
    expect(state.towers.mock?.agentIds).toContain(candidate?.id);
    expect((await post(server, `/api/staff/${candidate?.id}/unhire`)).statusCode).toBe(200);
    expect(state.agents[candidate?.id ?? ""]).toBeUndefined();
    expect(
      (await post(server, "/api/staff/hire", { towerId: "mock", candidateId: candidate?.id })).statusCode,
    ).toBe(200);
    expect(
      (await post(server, `/api/staff/${candidate?.id}/edit`, { angle: "Things that break" })).statusCode,
    ).toBe(200);
    expect(state.agents[candidate?.id ?? ""]?.profile.angle).toBe("Things that break");
    expect((await post(server, `/api/staff/${candidate?.id}/move`, { towerId: "ollama" })).statusCode).toBe(
      200,
    );
    expect(state.agents[candidate?.id ?? ""]?.towerId).toBe("ollama");
    expect(
      (await post(server, `/api/staff/${candidate?.id}/fire`, { reason: "A change of plan." })).statusCode,
    ).toBe(200);
    expect(state.agents[candidate?.id ?? ""]?.active).toBe(false);
    expect((await post(server, `/api/staff/${candidate?.id}/fire`)).statusCode).toBe(409);
    expect((await post(server, "/api/staff/nobody/dance")).statusCode).toBe(404);
    // Raises, notices, floors and air conditioning went with the coins (decision 496), a second habit with 627.
    for (const gone of ["raise", "notice", "habit"])
      expect((await post(server, `/api/staff/generous-gary/${gone}`, { granted: true })).statusCode).toBe(
        404,
      );
    expect((await post(server, "/api/settings", { key: "game.forCoins", value: true })).statusCode).toBe(400);
  });

  it("plays a tower founded before in practice mode, beside the practice tower only", async () => {
    const { app, server, runner } = await api({ mockOnly: true });
    expect(app.game.foundTower({ name: "Practice Annex", providerId: "mock", model: "mock-1" })).toEqual({
      ok: true,
    });
    const id = app.store.state.towerOrder.at(-1) as string;
    expect(app.store.state.towers[id]?.opened).toBe(true);
    const roundId = await playRound(app, server, runner, { towers: ["mock", id, "claude"] });
    expect(app.store.state.rounds[roundId]?.towers).toEqual(["mock", id]);
  });

  it("applies any look from the start, and the centrepiece once the square stands (decision 230)", async () => {
    const { app, server } = await api();
    const look = (name: string, value: string) => post(server, "/api/town/look", { look: name, value });
    expect((await look("palette", "seaside")).statusCode).toBe(200);
    expect(app.store.state.town.looks.palette).toBe("seaside");
    // Free to change back at once, and roofs are open at level 1.
    expect((await look("palette", "paper")).statusCode).toBe(200);
    expect((await look("roof", "pitched")).statusCode).toBe(200);
    expect((await look("palette", "tartan")).statusCode).toBe(409);
    // The centrepiece stands in the square, which comes at level 5, or at once with no score.
    expect((await look("centrepiece", "clock")).statusCode).toBe(409);
    await post(server, "/api/settings", { key: "town.noScore", value: true });
    expect(app.store.state.town.rings).toEqual([0, 1, 2, 3]);
    expect((await look("centrepiece", "clock")).statusCode).toBe(200);
  });

  it("takes the new settings, and refuses a model a tower can't run", async () => {
    const { app, server } = await api();
    const set = (key: string, value: unknown) => post(server, "/api/settings", { key, value });
    expect((await set("evidence.allowPaid.A", true)).statusCode).toBe(200);
    expect((await set("evidence.allowPaid.Z", true)).statusCode).toBe(400);
    expect(
      (await set("round.settings", { critics: 2, ideasPerAgent: 2, juryShare: 0.6, peerShare: 0.4 }))
        .statusCode,
    ).toBe(200);
    expect((await set("round.settings", { critics: 9 })).statusCode).toBe(400);
    expect((await set("jury.judge-mock.off", true)).statusCode).toBe(200);
    expect((await set("evidence.quickPersonas", 6)).statusCode).toBe(200);
    expect(app.grading.quickPersonas).toBe(6);
    expect((await set("autoplay.maxRounds", 5)).statusCode).toBe(200);
    expect((await set("tower.claude.modelByTitle", { Senior: "claude-sonnet-5-5" })).statusCode).toBe(400);
    expect((await set("tower.mock.modelByTitle", { Senior: "mock-1" })).statusCode).toBe(200);
    expect((await set("tower.mock.modelByTitle", { Senior: "claude-opus-5-5" })).statusCode).toBe(400);
    // The round picks the saved settings up.
    const estimate = (await post(server, "/api/round/estimate", { towers: ["mock"] })).json() as {
      ok: boolean;
      jury: Array<{ judgeId: string }>;
      estimate: Record<string, { calls: number }>;
    };
    expect(estimate.ok).toBe(true);
    expect(estimate.jury).toEqual([]);
    expect(estimate.estimate.mock?.calls).toBeGreaterThan(32);
  });

  it("marks reports read and a season's ceremony watched, once", async () => {
    const { app, server, autoplay } = await api();
    await post(server, "/api/autoplay/start", { rounds: 10, towers: ["mock"] });
    await autoplay.done();
    const state = app.store.state;
    expect(state.game.seasons).toHaveLength(1);
    const report = state.reports.find((r) => r.kind === "tower");
    expect(report?.read).toBe(false);
    await post(server, `/api/reports/${report?.reportId}/read`);
    await post(server, `/api/reports/${report?.reportId}/read`);
    expect(report?.read).toBe(true);
    expect(eventsOfType(app.store.all(), "report.read")).toHaveLength(1);
    expect((await post(server, "/api/ceremony/2/watched")).statusCode).toBe(404);
    expect((await post(server, "/api/ceremony/1/watched", { skipped: true })).statusCode).toBe(200);
    await post(server, "/api/ceremony/1/watched", { skipped: false });
    expect(state.ceremonies[1]).toMatchObject({ skipped: true });
    expect(eventsOfType(app.store.all(), "ceremony.watched")).toHaveLength(1);
  }, 60_000);
});

describe("the owner's pick before the evidence on Decide (decision 314)", () => {
  it("records a pick for the ideas shown, keeps it over a later skip, and refuses a changed shortlist", async () => {
    const { app, server, runner } = await api();
    await playRound(app, server, runner);
    const state = app.store.state;
    const two = state.ideaOrder.slice(0, 2);
    for (const id of two) {
      const r = await post(server, `/api/ideas/${id}/status`, { status: "shortlist" });
      expect(r.statusCode).toBe(200);
    }
    const [a, b] = two as [string, string];
    expect(pickFor(state, two)).toBeNull();
    expect((await post(server, "/api/shortlist/pick", { ideaIds: two, pickedId: b })).statusCode).toBe(200);
    // The same set in another order is the same pick.
    expect(pickFor(state, [b, a])).toMatchObject({ pickedId: b, skipped: false });
    expect((await post(server, "/api/shortlist/pick", { ideaIds: two, skip: true })).statusCode).toBe(200);
    expect(pickFor(state, two)?.pickedId).toBe(b);
    expect(eventsOfType(app.store.all(), "shortlist.picked")).toHaveLength(1);

    const notShown = await post(server, "/api/shortlist/pick", { ideaIds: two, pickedId: "idea-x" });
    expect(notShown.statusCode).toBe(400);
    const stale = await post(server, "/api/shortlist/pick", { ideaIds: [a, "idea-gone"], pickedId: a });
    expect(stale.statusCode).toBe(400);
    expect((await post(server, "/api/shortlist/pick", { ideaIds: two })).statusCode).toBe(400);
    expect(
      (await post(server, "/api/shortlist/pick", { ideaIds: two, pickedId: a, skip: true })).statusCode,
    ).toBe(400);
  }, 60_000);
});

describe("the owner's own idea, written first (decision 338)", () => {
  it("is recorded with the round, and only the write-up and the jury's batches read it (decision 351)", async () => {
    const { app, server, runner } = await api();
    const text = "A shared tool shelf for the allotment, booked by text message.";
    const start = await post(server, "/api/round/start", { towers: ["mock"], ownIdea: text });
    expect(start.statusCode).toBe(200);
    const { roundId } = start.json() as { roundId: string };
    await waitFor(() => app.store.state.rounds[roundId]?.status === "finished");
    await waitFor(() => !runner.busy);
    await runner.evidence.idle();
    expect(app.store.state.ownerIdeas?.[roundId]?.text).toBe(text);
    const prompts = app.open.sqlite
      .prepare(
        "SELECT t.purpose AS purpose, c.provider_id AS provider, t.prompt AS prompt, t.system AS system FROM call_transcripts t JOIN proj_calls c USING (call_id)",
      )
      .all() as Array<{ purpose: string; provider: string; prompt: string | null; system: string | null }>;
    expect(prompts.length).toBeGreaterThan(0);
    const said = (t: string | null) => (t ?? "").includes("allotment, booked by text");
    const withIt = prompts.filter((p) => said(p.prompt) || said(p.system));
    expect(new Set(withIt.map((p) => p.purpose))).toEqual(new Set(["own_idea", "grade"]));
    expect(withIt.every((p) => p.provider === "mock")).toBe(true);
    // Without one, nothing is recorded.
    const again = await post(server, "/api/round/start", { towers: ["mock"] });
    const second = (again.json() as { roundId: string }).roundId;
    await waitFor(() => app.store.state.rounds[second]?.status === "finished");
    expect(app.store.state.ownerIdeas?.[second]).toBeUndefined();
  }, 60_000);
});
