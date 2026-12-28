import { type AppEvent, type PayloadOf, reduceEvents } from "@agent-city/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { buildServer } from "./api/server";
import { fixedClock } from "./clock";
import { loadConfig } from "./config";
import { ProviderError } from "./providers/types";
import {
  FAKE_CLOUD_KEYS,
  fakeCloud,
  hirePaidStaff,
  PAID,
  PAID_KEYS,
  withPaidTower,
} from "./testing/fake-cloud";
import { startFakeOllama } from "./testing/fake-ollama";
import { eventsOfType, FAKE_CLAUDE, testApp } from "./testing/harness";

/**
 * Every setting that changes a round, turned both ways and to its ends, and its effect counted in the thing itself:
 * who was asked, what was drawn, what was graded. That it was saved is not the question.
 */

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()?.();
});

interface Estimate {
  ok: boolean;
  reason?: string;
  ungraded: boolean;
  jury: Array<{ judgeId: string }>;
  roster: Array<{ towerId: string; model: string }>;
  estimate: Record<string, { calls: number }>;
}

async function town(options: Parameters<typeof testApp>[0] = {}) {
  const app = testApp(options);
  const { server, runner, autoplay } = await buildServer(app);
  cleanups.push(async () => {
    await runner.evidence.idle();
    await autoplay.done();
    await server.close();
    await app.dispose();
  });
  const send = async <T>(url: string, payload: object): Promise<T> =>
    (await server.inject({ method: "POST", url, payload })).json() as T;
  const set = async (key: string, value: unknown): Promise<void> =>
    expect(await send("/api/settings", { key, value }), key).toEqual({ ok: true });
  const estimate = (towers: string[]) => send<Estimate>("/api/round/estimate", { towers });
  /** Play a round and wait for its checks; what it left in the log. */
  const play = async (towers: string[]): Promise<AppEvent[]> => {
    const started = await send<{ ok: boolean; reason?: string; roundId: string }>("/api/round/start", {
      towers,
    });
    expect(started.reason).toBeUndefined();
    while (runner.busy) await new Promise((resolve) => setTimeout(resolve, 5));
    await runner.evidence.idle();
    return app.store.forRound(started.roundId);
  };
  return { app, send, set, estimate, play, runner, autoplay };
}

const withPaid = (): Parameters<typeof testApp>[0] => ({
  realProviders: true,
  config: withPaidTower(loadConfig()),
  cloudKeys: PAID_KEYS,
  cloudFetch: fakeCloud().fetch,
});

describe("a round's own settings, counted", () => {
  const count = async (settings: object) => {
    const t = await town();
    await t.set("round.settings", settings);
    const events = await t.play(["mock"]);
    const graded = eventsOfType(events, "grade.given").filter((e) => e.payload.target.kind === "idea");
    return {
      ideas: eventsOfType(events, "idea.drafted").length,
      critiques: eventsOfType(events, "idea.critiqued").length,
      revisions: eventsOfType(events, "idea.revised").length,
      framed: eventsOfType(events, "call.started").filter((e) => e.payload.purpose === "frame").length,
      cards: eventsOfType(events, "idea.drafted").filter((e) => e.payload.diverge !== null).length,
      graders: new Set(graded.map((e) => e.actorId)).size,
      scores: eventsOfType(events, "idea.scored").map((e) => e.payload.score),
    };
  };

  it("writes one idea or two for each agent", async () => {
    expect((await count({ ideasPerAgent: 1 })).ideas).toBe(4);
    expect((await count({ ideasPerAgent: 2 })).ideas).toBe(8);
  });

  it("asks as many critics as it says, as many times", async () => {
    expect(await count({ critics: 0, critiqueCycles: 2 })).toMatchObject({ critiques: 0, revisions: 0 });
    expect(await count({ critics: 3 })).toMatchObject({ critiques: 12, revisions: 4 });
    expect(await count({ critics: 3, critiqueCycles: 2 })).toMatchObject({ critiques: 24, revisions: 8 });
  });

  it("gives the jury the share it says, none and all of it too", async () => {
    for (const juryShare of [0, 0.3, 1]) {
      const { scores } = await count({ juryShare, peerShare: 1 - juryShare });
      expect(scores).toHaveLength(4);
      for (const s of scores)
        expect(s.overall).toBeCloseTo(
          juryShare * (s.juryOverall as number) + (1 - juryShare) * (s.peerOverall as number),
          6,
        );
    }
  });

  it("lists titles first only when told to, for one more call an idea", async () => {
    expect(await count({ draftForm: "steps" })).toMatchObject({ framed: 4, cards: 0 });
    expect(await count({ draftForm: "diverge" })).toMatchObject({ framed: 8, cards: 4 });
  });

  it("draws from the seed set for new rounds, and from the world's without one", async () => {
    const drawn = async (seed: string | null) => {
      const t = await town();
      if (seed !== null) await t.set("round.seed", seed);
      const events = await t.play(["mock"]);
      // What every writer is given and how each grader is asked, on a real tower as on this one.
      return JSON.stringify([
        eventsOfType(events, "idea.drafted").map((e) => e.payload.seeds),
        eventsOfType(events, "grade.given").map((e) => [e.payload.phrasing, e.payload.dimOrder]),
      ]);
    };
    const world = await drawn(null);
    expect(await drawn("")).toBe(world);
    expect(await drawn("test-world")).toBe(world);
    const seven = await drawn("seven");
    expect(seven).not.toBe(world);
    expect(await drawn("seven")).toBe(seven);
  }, 60_000);
});

describe("who grades", () => {
  it("says so before a round that nobody would grade, and has them graded when somebody may", async () => {
    const t = await town(withPaid());
    hirePaidStaff(t.app);
    // No judge sits on this tower, and its agents don't grade unless they are let.
    expect(await t.estimate([PAID.tower])).toMatchObject({ jury: [], ungraded: true });
    expect(eventsOfType(await t.play([PAID.tower]), "idea.scored")).toHaveLength(0);
    await t.set("round.settings", { paidPeers: true });
    expect(await t.estimate([PAID.tower])).toMatchObject({ jury: [], ungraded: false });
    expect(eventsOfType(await t.play([PAID.tower]), "idea.scored")).toHaveLength(2);
  });

  it("leaves a judge that was stood down out, and the last one too", async () => {
    const t = await town();
    const graders = (events: AppEvent[]) => [
      ...new Set(eventsOfType(events, "grade.given").map((e) => e.payload.graderKind)),
    ];
    expect(graders(await t.play(["mock"])).sort()).toEqual(["jury", "peer"]);
    await t.set("jury.judge-mock.off", true);
    expect(await t.estimate(["mock"])).toMatchObject({ jury: [], ungraded: false });
    const without = await t.play(["mock"]);
    expect(graders(without)).toEqual(["peer"]);
    expect(eventsOfType(without, "idea.scored").every((e) => e.payload.score.juryOverall === null)).toBe(
      true,
    );
    await t.set("jury.judge-mock.off", false);
    expect(graders(await t.play(["mock"])).sort()).toEqual(["jury", "peer"]);
  });
});

describe("a tower's limits against a round", () => {
  it("keeps a tower with a round's limit of 0 out of the round, which it once took for nothing", async () => {
    for (const limits of [{ callsPerRound: 0 }, { tokensPerRound: 0 }, { usdPerRound: 0 }]) {
      const t = await town();
      await t.set("tower.mock.limits", limits);
      const asked = await t.estimate(["mock"]);
      expect(asked.ok).toBe(false);
      expect(asked.reason).toContain("limit for a round is 0");
      expect(await t.send("/api/round/start", { towers: ["mock"] })).toMatchObject({ ok: false });
      expect(t.app.store.state.roundOrder).toEqual([]);
      await t.set("tower.mock.limits", {});
      expect(eventsOfType(await t.play(["mock"]), "idea.scored")).toHaveLength(4);
    }
  });

  it("stops at a limit lower than the round needs, keeps what was written and plays on once raised", async () => {
    const t = await town();
    const need = (await t.estimate(["mock"])).estimate.mock?.calls as number;
    expect(need).toBeGreaterThan(8);
    await t.set("tower.mock.limits", { callsPerRound: 8 });
    const cut = await t.play(["mock"]);
    expect(eventsOfType(cut, "call.finished")).toHaveLength(8);
    expect(eventsOfType(cut, "idea.drafted").length).toBeGreaterThan(0);
    expect(t.app.store.state.rounds["round-1"]?.status).toBe("finished");
    await t.set("tower.mock.limits", { callsPerRound: 200 });
    expect(t.app.store.state.towers.mock?.status).toBe("open");
    expect(eventsOfType(await t.play(["mock"]), "idea.scored")).toHaveLength(4);
  });
});

describe("each limit on Usage", () => {
  it("lets through what it says and no more, and opens when there is room again", async () => {
    const DAY = 86_400_000;
    for (const [limits, let_, back] of [
      [{ callsPerHour: 2 }, 2, DAY / 24],
      [{ callsPerWeek: 3 }, 3, 7 * DAY],
      [{ requestsPerDay: 4 }, 4, DAY],
      // Each of these calls is far over one token: the first is let in, and the next is not.
      [{ tokensPerDay: 1 }, 1, DAY],
      [{ callsPerWeek: 0 }, 0, null],
    ] as const) {
      const clock = fixedClock();
      const t = await town({ clock });
      await t.set("tower.mock.limits", limits);
      let n = 0;
      const ask = () =>
        t.app.calls.callModel({
          towerId: "mock",
          actorId: null,
          providerId: "mock",
          model: "mock-1",
          purpose: "health",
          step: null,
          roundId: null,
          template: "health@1",
          system: "s",
          prompt: "p",
          schema: z.object({ ok: z.boolean() }),
          input: { kind: "health" },
          cache: false,
          cacheKey: [String(++n)],
        });
      const through = [];
      for (let i = 0; i < 6; i++) through.push((await ask()).ok);
      expect(through, JSON.stringify(limits)).toEqual(through.map((_, i) => i < let_));
      expect(t.app.store.state.towers.mock?.status).toBe("budget_frozen");
      if (back === null) continue;
      clock.advance(back + 60_000);
      t.app.gate.sweep();
      t.app.gate.recheckCaps();
      expect(t.app.store.state.towers.mock?.status, JSON.stringify(limits)).toBe("open");
      expect((await ask()).ok).toBe(true);
    }
  });
});

describe("a model for a rank", () => {
  it("runs that rank on it, and on the tower's own again when it is taken back", async () => {
    const ollama = await startFakeOllama();
    cleanups.push(() => ollama.close());
    const t = await town({ realProviders: true, ollamaBaseUrl: ollama.url });
    const models = async () => (await t.estimate(["ollama"])).roster.map((r) => r.model).sort();
    const before = await models();
    expect(new Set(before)).toEqual(new Set(["qwen3.5:4b"]));
    await t.set("tower.ollama.modelByTitle", { Intern: "gemma4:e2b-it-qat" });
    expect(new Set(await models())).toEqual(new Set(["gemma4:e2b-it-qat", "qwen3.5:4b"]));
    await t.set("tower.ollama.modelByTitle", { Intern: "" });
    expect(await models()).toEqual(before);
  }, 60_000);

  it("does not stop the tower when that model's day is used up and another has room", async () => {
    const t = await town({ realProviders: true, cloudKeys: FAKE_CLOUD_KEYS, cloudFetch: fakeCloud().fetch });
    const tower = t.app.config.towers.find((x) => x.id === "gemini");
    const [lite] = tower?.fallbackModels ?? [];
    await t.set("tower.gemini.limits", { requestsPerDay: 500 });
    await t.set("tower.gemini.modelByTitle", { Intern: lite });
    expect((await t.estimate(["gemini"])).roster.map((r) => r.model)).toContain(lite);
    t.app.gate.reportLimit(
      "gemini",
      new ProviderError("usage_limit", "Quota exceeded.", { limitKind: "day", resetsAt: null }),
      lite,
    );
    const events = await t.play(["gemini"]);
    const started = eventsOfType(events, "round.started")[0]?.payload as PayloadOf<"round.started">;
    expect(new Set(started.roster.map((r) => r.model))).toEqual(new Set([tower?.model]));
    expect(eventsOfType(events, "idea.drafted")).toHaveLength(started.roster.length);
  }, 60_000);
});

describe("the customer panel's sizes", () => {
  it("makes a full panel full, whatever size the quick one was when the idea had it", async () => {
    for (const [first, then] of [
      [2, 4],
      [4, 2],
    ]) {
      const t = await town();
      await t.set("evidence.quickPersonas", first);
      await t.set("evidence.fullPersonas", 6);
      await t.play(["mock"]);
      const { ideas } = t.app.store.state;
      const waiting = Object.values(ideas).filter((i) => i.evidence.fullPanel?.status !== "run");
      expect(waiting.length).toBeGreaterThan(0);
      expect(Object.values(ideas).every((i) => i.evidence.quickPanel?.personas.length === first)).toBe(true);
      await t.set("evidence.quickPersonas", then);
      for (const idea of waiting) await t.send(`/api/ideas/${idea.id}/status`, { status: "shortlist" });
      await t.runner.evidence.idle();
      expect(Object.values(ideas).map((i) => i.evidence.fullPanel?.personas.length)).toEqual([6, 6, 6, 6]);
    }
  });
});

describe("notebooks", () => {
  it("are read when drafting and revising, or when revising only", async () => {
    const t = await town();
    const read: Record<string, number> = {};
    const real = t.app.calls.callModel.bind(t.app.calls);
    t.app.calls.callModel = ((spec: Parameters<typeof real>[0]) => {
      // What the writer is really shown: the lessons as text, in the prompt.
      const lessons = Object.values(t.app.store.state.agents).flatMap((a) => a.notebook.map((l) => l.text));
      if (
        ["frame", "draft", "revise"].includes(spec.purpose) &&
        lessons.some((l) => `${spec.system}\n${spec.prompt}`.includes(l))
      )
        read[spec.purpose] = (read[spec.purpose] ?? 0) + 1;
      return real(spec);
    }) as typeof t.app.calls.callModel;
    const playAndRead = async (): Promise<string[]> => {
      for (const key of Object.keys(read)) delete read[key];
      await t.play(["mock"]);
      return Object.keys(read).sort();
    };
    // The first round has no lessons yet.
    expect(await playAndRead()).toEqual([]);
    expect(await playAndRead()).toEqual(["draft", "frame", "revise"]);
    await t.set("notebook.mode", "revise_only");
    expect(await playAndRead()).toEqual(["revise"]);
    await t.set("notebook.mode", "always");
    expect(await playAndRead()).toEqual(["draft", "frame", "revise"]);
  }, 60_000);
});

describe("runs of rounds", () => {
  it("play no more than the most Settings allows, counted or not", async () => {
    const t = await town();
    await t.set("autoplay.maxRounds", 2);
    expect(await t.send("/api/autoplay/start", { towers: ["mock"], rounds: 3 })).toMatchObject({ ok: false });
    expect(t.app.store.state.roundOrder).toHaveLength(0);
    expect(await t.send("/api/autoplay/start", { towers: ["mock"], rounds: null })).toEqual({ ok: true });
    await t.autoplay.done();
    expect(t.app.store.state.roundOrder).toHaveLength(2);
    await t.set("autoplay.maxRounds", 1);
    expect(await t.send("/api/autoplay/start", { towers: ["mock"], rounds: null })).toEqual({ ok: true });
    await t.autoplay.done();
    expect(t.app.store.state.roundOrder).toHaveLength(3);
  }, 60_000);
});

describe("the marks a Claude plan is kept under", () => {
  it("stop the tower at each mark, at 0 and at 100, for the session and for the week", async () => {
    const t = await town({ realProviders: true, claudeFakeScript: FAKE_CLAUDE });
    const read = (session: number, week: number) =>
      t.app.store.append({
        type: "usage.plan_read",
        towerId: "claude",
        payload: {
          ok: true,
          session: { label: "Session", usedPct: session, resets: null },
          week: { label: "Week", usedPct: week, resets: null },
          models: [],
          note: "",
        },
      });
    const open = () => t.app.gate.precheck("claude", "claude-cli", "claude-haiku-5-5", null).ok;
    for (const [key, at] of [
      ["pauseAtSessionPct", (n: number) => read(n, 0)],
      ["pauseAtWeekPct", (n: number) => read(0, n)],
    ] as const) {
      await t.set("tower.claude.limits", { [key]: 50 });
      at(49);
      expect(open(), key).toBe(true);
      at(50);
      expect(open(), key).toBe(false);
      await t.set("tower.claude.limits", { [key]: 100 });
      at(99);
      expect(open(), key).toBe(true);
      at(100);
      expect(open(), key).toBe(false);
      await t.set("tower.claude.limits", { [key]: 0 });
      at(0);
      expect(open(), key).toBe(false);
    }
  });
});

describe("a tower's tokens for a round", () => {
  it("stop it once they are spent, and only for that round", async () => {
    const t = await town();
    await t.set("tower.mock.limits", { tokensPerRound: 1500, concurrency: 1 });
    const cut = await t.play(["mock"]);
    const used = eventsOfType(cut, "call.finished").map(
      (e) => e.payload.usage.input + e.payload.usage.output,
    );
    // It is asked before each call, so the last one may end over the line and none starts after it.
    const total = used.reduce((sum, n) => sum + n, 0);
    expect(total).toBeGreaterThanOrEqual(1500);
    expect(total - (used.at(-1) as number)).toBeLessThan(1500);
    expect(eventsOfType(await t.play(["mock"]), "call.finished").length).toBeGreaterThan(0);
  });
});

describe("what a setting may hold", () => {
  it("takes what the pages send and refuses the rest, saving nothing", async () => {
    const t = await town();
    const ok: Array<[string, unknown[], unknown[]]> = [
      ["town.dayNight", ["clock", "day", "dusk", "night"], ["noon", true]],
      ["town.season", ["date", "spring", "summer", "autumn", "winter"], ["rainy"]],
      ["town.picture", ["auto", "high", "medium", "low"], ["best"]],
      ["town.stillView", [true, false], ["yes"]],
      ["town.idleWatch", [true, false], [1]],
      ["town.captionOff", [true, false], [null]],
      ["town.flatMap", [true, false], ["flat"]],
      ["sound.on", [true, false], ["off"]],
      ["sound.music", [true, false], [0]],
      ["sound.volume", [0, 100], [-5, 105, 2.5]],
      ["marks.first", [true, false], ["true"]],
      ["notebook.mode", ["always", "revise_only"], ["never"]],
      ["autoplay.maxRounds", [1, 50], [0, 51]],
      ["round.seed", ["", "seven"], ["x".repeat(61)]],
      ["evidence.quickPersonas", [2, 60], [1, 61]],
      ["evidence.fullPersonas", [2, 120], [1, 121]],
      ["round.settings", [{ critics: 0 }, { critics: 3 }], [{ critics: 4 }, { ideasPerAgent: 0 }]],
      ["tower.mock.limits", [{ callsPerRound: 0 }], [{ callsPerRound: -1 }, { concurrency: 0 }]],
      ["round.brief", [], ["nobody's setting"]],
      ["__proto__", [], [true]],
    ];
    for (const [key, good, bad] of ok) {
      for (const value of good) {
        await t.set(key, value);
        expect(t.app.store.state.settings[key]).toEqual(value);
      }
      const seq = t.app.store.lastSeq;
      for (const value of bad)
        expect(await t.send("/api/settings", { key, value }), `${key} ${value}`).toMatchObject({ ok: false });
      expect(t.app.store.lastSeq).toBe(seq);
    }
  });
});

describe("a building's name", () => {
  it("is the one typed, also after the log is played again", async () => {
    const t = await town();
    await t.play(["mock"]);
    const [idea] = t.app.store.state.ideaOrder;
    await t.send(`/api/ideas/${idea}/status`, { status: "build" });
    await vi.waitFor(() => expect(Object.keys(t.app.store.state.buildings)).toHaveLength(1));
    const [id] = Object.keys(t.app.store.state.buildings) as [string];
    expect(await t.send(`/api/buildings/${id}/rename`, { name: "  " })).toMatchObject({ ok: false });
    expect(await t.send(`/api/buildings/${id}/rename`, { name: "The Old Mill" })).toEqual({ ok: true });
    expect(t.app.store.state.buildings[id]?.spec.name).toBe("The Old Mill");
    expect(reduceEvents(t.app.store.all()).buildings[id]?.spec.name).toBe("The Old Mill");
  });
});
