import { appendFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { buildServer } from "./api/server";
import { fixedClock } from "./clock";
import { loadConfig } from "./config";
import { planRound, type RoundRunner } from "./round/run";
import {
  FAKE_CLOUD_KEYS,
  fakeCloud,
  jsonResponse,
  PAID,
  PAID_KEYS,
  withPaidTower,
} from "./testing/fake-cloud";
import { type ChatBody, startFakeOllama } from "./testing/fake-ollama";
import { FAKE_CLAUDE, type TestApp, testApp } from "./testing/harness";

/**
 * The promises the pages make about privacy and limits, made to happen. For privacy, words
 * nobody else uses are put where a promise is given, and every request that leaves for another company is read.
 */

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()?.();
});

const PLAIN =
  "stallholders count stock hand friday pay bakers ladder ferry choir kettle tailor harbour orchard lantern pigeon quarry saddle thimble umbrella violin walnut anchor bicycle candle drum engine fiddle garden hammer island jacket kitchen lemon market needle oven pencil quilt river station ticket village window yard zipper".split(
    " ",
  );
/** A filled-in answer, lists included, with `mark` in every line of text. */
function filled(schema: unknown, seed: string, mark: string | null): unknown {
  let n = 0;
  const hash = (s: string): number => {
    let h = 2166136261;
    for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0;
    return h;
  };
  const walk = (raw: unknown): unknown => {
    const s = (raw ?? {}) as Record<string, unknown>;
    n += 1;
    const h = hash(`${seed}|${n}`);
    if (Array.isArray(s.enum)) return s.enum[h % s.enum.length];
    if ("const" in s) return s.const;
    const of = (s.anyOf ?? s.oneOf) as unknown[] | undefined;
    if (of) return walk(of[0]);
    const type = Array.isArray(s.type) ? s.type[0] : s.type;
    if (type === "object")
      return Object.fromEntries(Object.entries((s.properties ?? {}) as object).map(([k, v]) => [k, walk(v)]));
    if (type === "array") {
      const size = Math.max(Number(s.minItems ?? 0), Math.min(Number(s.maxItems ?? 2), 2));
      return Array.from({ length: size }, () => walk(s.items));
    }
    if (type === "string") {
      const words = Array.from({ length: 11 }, (_, i) => PLAIN[hash(`${h}|${i}`) % PLAIN.length]);
      let text = `${mark ?? "Plain"} ${words.join(" ")} ${h % 9973}`;
      while (text.length < Number(s.minLength ?? 1)) text += ` ${text}`;
      return text.slice(0, Number(s.maxLength ?? 400));
    }
    if (type === "integer" || type === "number") return Number(s.minimum ?? 0);
    if (type === "boolean") return true;
    return null;
  };
  return walk(schema);
}

async function waitFor(check: () => boolean, ms = 60_000): Promise<void> {
  const started = Date.now();
  while (!check()) {
    if (Date.now() - started > ms) throw new Error("timed out waiting");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

interface Town {
  app: TestApp;
  server: FastifyInstance;
  runner: RoundRunner;
  /** Answers of the AI on this computer carry this word on from what they were asked, until told otherwise. */
  mark: (word: string | null) => void;
  /** Everything sent to another company so far: to whom, and all of it as text. */
  sent: () => Array<{ to: string; text: string }>;
}

/** A town with every tower open: a pretend Ollama, a pretend Claude, and four pretend cloud services. */
async function town(options: Parameters<typeof testApp>[0] = {}): Promise<Town> {
  let word: string | null = null;
  const ollama = await startFakeOllama({
    // An answer carries the word on only when it was asked with it: the planted trick's own tidying never was.
    answer: (chat: ChatBody) => {
      const asked = JSON.stringify(chat.messages);
      return filled(chat.format, asked, word !== null && asked.includes(word) ? word : null);
    },
  });
  const cloud = fakeCloud({ answer: (q) => filled(q.schema, q.system + q.prompt, null) });
  const dir = mkdtempSync(path.join(os.tmpdir(), "agent-city-truth-"));
  const claudeLog = path.join(dir, "claude.jsonl");
  appendFileSync(claudeLog, "");
  const app = testApp({
    realProviders: true,
    ollamaBaseUrl: ollama.url,
    claudeFakeScript: FAKE_CLAUDE,
    claudeFakeEnv: { FAKE_CLAUDE_LOG: claudeLog },
    cloudKeys: { ...FAKE_CLOUD_KEYS },
    cloudFetch: cloud.fetch,
    ...options,
  });
  // Each pretend Claude call is a process of its own: a few show what it is sent.
  app.store.append({
    type: "settings.changed",
    actorId: "user",
    payload: { key: "tower.claude.limits", value: { callsPerRound: 4 } },
  });
  const built = await buildServer(app);
  cleanups.push(async () => {
    await built.runner.evidence.idle();
    await built.autoplay.done();
    await built.server.close();
    await app.dispose();
    await ollama.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return {
    app,
    server: built.server,
    runner: built.runner,
    mark: (w) => {
      word = w;
    },
    sent: () => [
      ...cloud.requests.map((r) => ({ to: r.host, text: JSON.stringify(r.body) })),
      ...readFileSync(claudeLog, "utf8")
        .split("\n")
        .filter((l) => l !== "")
        .map((l) => ({ to: "claude", text: l })),
    ],
  };
}

const post = async (t: Town, url: string, payload: unknown = {}): Promise<Record<string, unknown>> => {
  const r = await t.server.inject({ method: "POST", url, payload: payload as Record<string, unknown> });
  expect(r.statusCode, `${url}: ${r.body}`).toBe(200);
  return r.json() as Record<string, unknown>;
};

async function play(t: Town, body: object): Promise<string> {
  const { roundId } = (await post(t, "/api/round/start", body)) as { roundId: string };
  await waitFor(() => t.app.store.state.rounds[roundId]?.status === "finished" && !t.runner.busy);
  await t.runner.evidence.idle();
  return roundId;
}

const whoGot = (t: Town, word: string): string[] => [
  ...new Set(
    t
      .sent()
      .filter((s) => s.text.toLowerCase().includes(word))
      .map((s) => s.to),
  ),
];

describe("what leaves this computer", () => {
  it("sends a private brief, and all that came of it, to no service that may train, then or in later rounds", async () => {
    const t = await town();
    t.mark("zqprivate");
    const first = await play(t, {
      brief: "zqprivate stalls at night markets",
      private: true,
      towers: ["ollama", "gemini", "groq", "claude"],
    });
    t.mark(null);
    const { state } = t.app.store;
    const ids = state.rounds[first]?.ideaIds ?? [];
    expect(
      state.ideas[ids.find((id) => state.ideas[id]?.towerId === "ollama") ?? ""]?.current.title,
    ).toContain("zqprivate");
    // Groq says it doesn't train on what it is sent, and the page says so of it.
    expect(whoGot(t, "zqprivate")).toEqual(["api.groq.com"]);
    for (const id of ids) await post(t, `/api/ideas/${id}/status`, { status: "shortlist" });
    await post(t, `/api/ideas/${ids[0]}/status`, { status: "build" });
    await t.runner.evidence.idle();
    await post(t, "/api/evidence/headtohead", { roundId: first });
    await waitFor(() => !t.runner.evidence.headToHeadBusy);
    await play(t, { brief: "ideas for bakers" });
    // The later round did go to everyone, so the search had something to read.
    expect(new Set(whoGot(t, "ideas for bakers")).size).toBe(5);
    expect(whoGot(t, "zqprivate")).toEqual(["api.groq.com"]);
  }, 120_000);

  it("takes the private box at its word when the round takes its question from the queue", async () => {
    const t = await town();
    await post(t, "/api/briefs", { brief: "zqqueued", private: false });
    await play(t, { towers: ["ollama", "gemini"], private: true });
    expect(whoGot(t, "zqqueued")).toEqual([]);
  }, 120_000);

  it("has a private brief's ideas tidied only by a judge the brief may go to", async () => {
    const config = loadConfig();
    // As it would be once the Grader lab has measured the cloud checker.
    config.evidenceJudges = config.evidenceJudges.map((j) =>
      j.id === "ev-nvidia"
        ? {
            ...j,
            measurement: {
              source: "ideabench",
              auc: 0.62,
              low: 0.55,
              high: 0.69,
              items: 240,
              measured: "2026-12-16",
            },
          }
        : j,
    );
    const cloud = fakeCloud();
    const app = testApp({ realProviders: true, config, cloudKeys: FAKE_CLOUD_KEYS, cloudFetch: cloud.fetch });
    cleanups.push(() => app.dispose());
    const who = async (isPrivate: boolean): Promise<string[]> => {
      const plan = await planRound(app, { towers: ["groq"], private: isPrivate });
      return "error" in plan ? [plan.error] : plan.sanitisers.real.map((j) => j.id);
    };
    expect(await who(false)).toEqual(["ev-nvidia"]);
    expect(await who(true)).toEqual([]);
  });

  it("keeps your own idea, your guess, your tests and your reasons on this computer", async () => {
    const t = await town();
    t.mark("zqmine");
    const first = await play(t, {
      brief: "ideas for bakers",
      ownIdea: "zqmine: a shared tool shelf, booked by text message, for one street",
    });
    const [a, b, c] = (t.app.store.state.rounds[first]?.ideaIds ?? []) as [string, string, string];
    const { testLogId } = await post(t, `/api/ideas/${a}/tests/start`, {
      testId: "T1",
      startDate: "2026-11-26",
      record: {
        why: "zqmine",
        chanceToPass: 70,
        riskiestAssumption: "zqmine",
        preMortem: "zqmine",
      },
      whatWillBeDone: "zqmine",
      source: "zqmine",
    });
    await post(t, `/api/ideas/${a}/tests/result`, {
      testLogId,
      counts: [
        { count: 5, sample: 5 },
        { count: 5, sample: 5 },
      ],
      whatWasDone: "zqmine",
      notes: "zqmine",
    });
    await post(t, `/api/ideas/${a}/tests/review`, { testLogId, lesson: "zqmine", callWasSound: "yes" });
    await post(t, `/api/ideas/${a}/outcome`, { decision: "kept", note: "zqmine" });
    await post(t, `/api/ideas/${b}/status`, { status: "reject", reason: "zqmine" });
    const six = ["knows", "skills", "reach", "affordableLoss", "advantage", "constraints"];
    await post(t, "/api/profile", {
      profile: Object.fromEntries(six.map((part) => [part, "zqmine"])),
      private: true,
    });
    await post(t, `/api/ideas/${c}/status`, { status: "shortlist" });
    await t.runner.evidence.idle();
    await play(t, { brief: "ideas for plumbers" });
    await post(t, "/api/evidence/headtohead", { roundId: first });
    await waitFor(() => !t.runner.evidence.headToHeadBusy);
    expect(t.sent().length).toBeGreaterThan(50);
    expect(whoGot(t, "zqmine")).toEqual([]);
  }, 120_000);
});

describe("a tower's limits", () => {
  let n = 0;
  const ask = (a: TestApp, towerId: string, providerId: string, model: string) =>
    a.calls.callModel({
      towerId,
      actorId: null,
      providerId,
      model,
      purpose: "health",
      step: null,
      roundId: null,
      template: "health@1",
      system: "system",
      prompt: "prompt",
      schema: z.object({ ok: z.boolean() }),
      input: { kind: "health" },
      cache: false,
      cacheKey: [String(++n)],
    });
  const limited = (towerId: string, limits: object, options: Parameters<typeof testApp>[0]): TestApp => {
    const a = testApp(options);
    cleanups.push(() => a.dispose());
    a.store.append({
      type: "settings.changed",
      actorId: "user",
      payload: { key: `tower.${towerId}.limits`, value: limits },
    });
    return a;
  };

  it("counts every request sent, the ones a failing service made it send again too", async () => {
    const cloud = fakeCloud({
      intercept: () => jsonResponse(503, { error: { message: "This model is experiencing high demand." } }),
    });
    const a = limited(
      PAID.tower,
      { callsPerHour: 4 },
      {
        realProviders: true,
        config: withPaidTower(loadConfig()),
        cloudKeys: PAID_KEYS,
        cloudFetch: cloud.fetch,
      },
    );
    for (let i = 0; i < 6; i++) await ask(a, PAID.tower, PAID.provider, PAID.model);
    expect(cloud.requests).toHaveLength(4);
    expect(a.gate.window(PAID.tower, 0).calls).toBe(4);
  });

  it("says when an hour's limit has room again, and is open then", async () => {
    const clock = fixedClock();
    const a = limited("mock", { callsPerHour: 2 }, { clock });
    await ask(a, "mock", "mock", "mock-1");
    clock.advance(50 * 60_000);
    for (let i = 0; i < 2; i++) await ask(a, "mock", "mock", "mock-1");
    const tower = a.store.state.towers.mock;
    // The first of the two is an hour old in ten minutes, not in an hour.
    expect(((tower?.backAt ?? 0) - clock.now()) / 60_000).toBeCloseTo(10, 1);
    clock.advance(11 * 60_000);
    a.gate.sweep();
    expect(tower?.status).toBe("open");
    expect((await ask(a, "mock", "mock", "mock-1")).ok).toBe(true);
  });

  it("stops at the line on the Claude plan in the middle of a round, not only before the next", async () => {
    const clock = fixedClock();
    const env: Record<string, string> = { FAKE_CLAUDE_WEEK_PCT: "23" };
    const a = limited(
      "claude",
      {},
      { clock, realProviders: true, claudeFakeScript: FAKE_CLAUDE, claudeFakeEnv: env },
    );
    const once = () => ask(a, "claude", "claude-cli", "claude-haiku-5-5");
    expect((await once()).ok).toBe(true);
    env.FAKE_CLAUDE_WEEK_PCT = "84";
    clock.advance(10 * 60_000);
    const over = await once();
    expect(over.ok ? "" : over.message).toContain("84% of its week");
  });
});
