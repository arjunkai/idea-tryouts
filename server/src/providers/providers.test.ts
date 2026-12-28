import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { capped, IdeaFields, outputTokenCap, toModelJsonSchema } from "@agent-city/shared";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { ensureWorld } from "../app";
import { loadConfig } from "../config";
import { RoundRunner } from "../round/run";
import { type FakeOllama, startFakeOllama } from "../testing/fake-ollama";
import { eventsOfType, FAKE_CLAUDE, type TestApp, testApp } from "../testing/harness";
import {
  buildCleanEnv,
  ClaudeCliProvider,
  COMMAND_LINE_LIMIT,
  detectLimit,
  parsePlanUsage,
  parseResetTime,
  readSignIn,
  scrubCliOutput,
  withoutLengths,
} from "./claude-cli";
import { hashEmbed, MockProvider, mockLatent } from "./mock";
import { OllamaProvider } from "./ollama";
import { cosine, ProviderError } from "./types";

const config = loadConfig();
const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()?.();
});

function app(options: Parameters<typeof testApp>[0] = {}): TestApp {
  const a = testApp(options);
  cleanups.push(() => a.dispose());
  return a;
}

async function fakeOllama(options: Parameters<typeof startFakeOllama>[0] = {}): Promise<FakeOllama> {
  const server = await startFakeOllama(options);
  cleanups.push(() => server.close());
  return server;
}

function tempLog(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "agent-city-fake-"));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return path.join(dir, "log.jsonl");
}

type LoggedRun = { args: string[]; envKeys: string[] };
const loggedRuns = (log: string): LoggedRun[] =>
  existsSync(log)
    ? readFileSync(log, "utf8")
        .trim()
        .split("\n")
        .filter((line) => line !== "")
        .map((line) => JSON.parse(line) as LoggedRun)
    : [];
const modelCalls = (log: string): LoggedRun[] =>
  loggedRuns(log).filter((run) => run.args.includes("--output-format") && run.args.includes("--model"));

function claude(env: Record<string, string> = {}, sourceEnv?: NodeJS.ProcessEnv): ClaudeCliProvider {
  const provider = new ClaudeCliProvider({
    config: config.providers["claude-cli"],
    fakeScript: FAKE_CLAUDE,
    fakeEnv: env,
    sourceEnv,
  });
  cleanups.push(() => provider.dispose());
  return provider;
}

const Simple = z.object({ title: z.string().min(2), ok: z.boolean() });
/** A form whose every part has a limit, so its answer has an output cap. */
const Capped = z.object({ title: capped(40, 2), ok: z.boolean() });
const request = (over: Record<string, unknown> = {}) => ({
  model: "claude-haiku-5-5",
  system: "You are Margot Achebe.",
  prompt: "Say hello.",
  jsonSchema: toModelJsonSchema(Simple),
  purpose: "health" as const,
  input: { kind: "health" },
  ...over,
});

describe("mock provider", () => {
  it("answers the same request the same way", async () => {
    const one = new MockProvider();
    const two = new MockProvider();
    const input = {
      kind: "draft",
      agentId: "bea",
      brief: "x",
      angle: "y",
      seeds: [{ kind: "word", text: "laundromat" }],
      candidates: 5,
      roundSeed: "s",
      attempt: 0,
    };
    const req = { model: "mock-1", system: "", prompt: "", jsonSchema: {}, purpose: "draft" as const, input };
    const a = await one.generate(req, AbortSignal.timeout(1000));
    const b = await two.generate(req, AbortSignal.timeout(1000));
    expect(a.data).toEqual(b.data);
    const other = await one.generate(
      { ...req, input: { ...input, roundSeed: "t" } },
      AbortSignal.timeout(1000),
    );
    expect(other.data).not.toEqual(a.data);
    const drafted = a.data as { candidates: Array<{ typicality: number }>; chosen: number; idea: unknown };
    expect(drafted.candidates).toHaveLength(5);
    // It submits the least typical candidate.
    const least = Math.min(...drafted.candidates.map((c) => c.typicality));
    expect(drafted.candidates[drafted.chosen - 1]?.typicality).toBe(least);
    expect(() => IdeaFields.parse(drafted.idea)).not.toThrow();
  });

  it("gives graders their fixed biases", async () => {
    const provider = new MockProvider();
    const idea = IdeaFields.parse({
      title: "Sunday swap shelf",
      oneLiner: "A swap shelf for renters at the laundromat.",
      whoFor: "Renters.",
      howItWorks: "Leave a thing, take a thing.",
      whyNow: "Rents are up.",
      firstTest: "One shelf, one month.",
      category: "retail",
      claims: [],
    });
    const items = Array.from({ length: 12 }, (_, i) => ({
      key: `K${i}`,
      idea: { ...idea, title: `Shelf number ${i}` },
    }));
    const mean = async (bias: string): Promise<number> => {
      const result = await provider.generate(
        {
          model: "mock-1",
          system: "",
          prompt: "",
          jsonSchema: {},
          purpose: "grade",
          input: {
            kind: "grade",
            graderId: bias,
            mockBias: bias,
            phrasing: "P1",
            dimOrder: ["originality", "usefulness", "doability", "wow"],
            items,
            roundSeed: "s",
          },
        },
        AbortSignal.timeout(1000),
      );
      const points: Record<string, number> = {
        "A+": 4.3,
        A: 4,
        "A-": 3.7,
        "B+": 3.3,
        B: 3,
        "B-": 2.7,
        "C+": 2.3,
        C: 2,
        "C-": 1.7,
        "D+": 1.3,
        D: 1,
        "D-": 0.7,
        F: 0,
      };
      const letters = Object.values(
        result.data as Record<string, Record<string, { letter: string }>>,
      ).flatMap((g) => Object.values(g).map((x) => points[x.letter] as number));
      return letters.reduce((s, x) => s + x, 0) / letters.length;
    };
    const [sensible, generous, harsh] = await Promise.all([
      mean("sensible"),
      mean("generous"),
      mean("harsh"),
    ]);
    expect(generous).toBeGreaterThan(sensible + 0.6);
    expect(harsh).toBeLessThan(sensible - 0.6);
    expect(Object.keys(mockLatent(idea))).toHaveLength(4);
  });

  it("has a deterministic embed that tells near-copies from different ideas", () => {
    const a = hashEmbed("A lending shelf in the lobby of apartment blocks for renters who need a drill");
    const b = hashEmbed("A lending shelf in the lobby of apartment blocks for renters who need a ladder");
    const c = hashEmbed("Polite emails go out when a plumber's invoice is seven days late");
    expect(hashEmbed("same text")).toEqual(hashEmbed("same text"));
    expect(Math.sqrt(a.reduce((s, x) => s + x * x, 0))).toBeCloseTo(1, 5);
    expect(cosine(a, b)).toBeGreaterThan(0.8);
    expect(cosine(a, c)).toBeLessThan(0.3);
  });

  it("can be told to fail, to answer with junk, and to hit a usage limit", async () => {
    const failing = new MockProvider({ failEvery: 1 });
    await expect(
      failing.generate({ ...request(), model: "mock-1" }, AbortSignal.timeout(1000)),
    ).rejects.toThrow(ProviderError);
    const junk = new MockProvider({ invalidEvery: 1 });
    const result = await junk.generate({ ...request(), model: "mock-1" }, AbortSignal.timeout(1000));
    expect(typeof result.data).toBe("string");
    const limited = new MockProvider({ usageLimitAfter: 0 });
    await expect(
      limited.generate({ ...request(), model: "mock-1" }, AbortSignal.timeout(1000)),
    ).rejects.toMatchObject({ kind: "usage_limit" });
  });

  it("waits in paced mode and stops waiting when skipped", async () => {
    const slept: number[] = [];
    const provider = new MockProvider({ latencyMs: () => 1000, sleep: async (ms) => void slept.push(ms) });
    await provider.generate({ ...request(), model: "mock-1" }, AbortSignal.timeout(1000));
    expect(slept.reduce((s, x) => s + x, 0)).toBe(1000);
    slept.length = 0;
    provider.skipPacing = true;
    await provider.generate({ ...request(), model: "mock-1" }, AbortSignal.timeout(1000));
    expect(slept).toEqual([]);
  });
});

describe("Ollama provider (against the fake server)", () => {
  it("sends think: false, num_ctx and the schema on every structured call", async () => {
    const server = await fakeOllama();
    const provider = new OllamaProvider({ ...config.providers.ollama, baseUrl: server.url });
    const result = await provider.generate(
      { ...request(), model: "qwen3.5:4b", numCtx: 16384, temperature: 0, seed: 7 },
      AbortSignal.timeout(5000),
    );
    expect(Simple.safeParse(result.data).success).toBe(true);
    expect(result.usage.input).toBeGreaterThan(0);
    expect(result.usage.output).toBeGreaterThan(0);
    expect(result.costUsd).toBeNull();
    const body = server.chats[0];
    expect(body?.think).toBe(false);
    expect(body?.stream).toBe(false);
    // Long enough for a round's pauses; for ever left it, and its 8 GB of prompts, in memory all day.
    expect(body?.keep_alive).toBe("15m");
    expect(body?.options?.num_ctx).toBe(16384);
    expect(body?.options?.seed).toBe(7);
    expect(body?.format).toEqual(request().jsonSchema);
    expect(body?.messages.map((m) => m.role)).toEqual(["system", "user"]);
    // The default context is always sent too.
    await provider.generate({ ...request(), model: "qwen3.5:4b" }, AbortSignal.timeout(5000));
    expect(server.chats[1]?.options?.num_ctx).toBe(8192);
  });

  it("lets a model go when memory is short and it holds enough to be worth it (decision 548)", async () => {
    const server = await fakeOllama();
    let free = 1024 ** 3;
    const unloaded: string[] = [];
    const watched: typeof fetch = (input, init) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as { model?: string; keep_alive?: unknown };
      if (String(input).endsWith("/api/generate") && body.keep_alive === 0) {
        unloaded.push(body.model ?? "");
        // What it says makes no difference to the answer already in hand.
        if (unloaded.length === 2) return Promise.reject(new Error("gone"));
      }
      return fetch(input, init);
    };
    const provider = new OllamaProvider(
      { ...config.providers.ollama, baseUrl: server.url },
      watched,
      () => free,
    );
    const ask = async (model: string, times: number) => {
      for (let i = 0; i < times; i++) {
        const said = await provider.generate({ ...request(), model }, AbortSignal.timeout(5000));
        expect(Simple.safeParse(said.data).success).toBe(true);
      }
    };
    await ask("qwen3.5:4b", 7);
    expect(unloaded).toEqual([]);
    await ask("qwen3.5:4b", 1);
    expect(unloaded).toEqual(["qwen3.5:4b"]);
    // Plenty free: it stays, however many prompts. Then short: the one holding the most goes, not the last used.
    free = 8 * 1024 ** 3;
    await ask("qwen3.5:4b", 9);
    expect(unloaded).toHaveLength(1);
    free = 1024 ** 3;
    await ask("gemma4:e2b-it-qat", 1);
    expect(unloaded).toEqual(["qwen3.5:4b", "qwen3.5:4b"]);
  });

  it("caps output at the form's limits and says where a call's time went (research 68, fixes 6 and 7)", async () => {
    const server = await fakeOllama();
    const provider = new OllamaProvider({ ...config.providers.ollama, baseUrl: server.url });
    const result = await provider.generate(
      { ...request(), model: "qwen3.5:4b", maxOutputTokens: 300 },
      AbortSignal.timeout(5000),
    );
    expect(server.chats[0]?.options?.num_predict).toBe(300);
    // Never past the context.
    await provider.generate(
      { ...request(), model: "qwen3.5:4b", numCtx: 8192, maxOutputTokens: 20_000 },
      AbortSignal.timeout(5000),
    );
    expect(server.chats[1]?.options?.num_predict).toBe(8192);
    // No cap asked for, none sent.
    await provider.generate({ ...request(), model: "qwen3.5:4b" }, AbortSignal.timeout(5000));
    expect(server.chats[2]?.options?.num_predict).toBeUndefined();
    // The fake says 20 ms loading, 200 reading, 900 writing.
    expect(result.timings).toEqual({ loadMs: 20, promptMs: 200, outputMs: 900 });
  });

  it("puts the form's cap on a real call and the timings on its finished event", async () => {
    const server = await fakeOllama();
    const a = app({ ollamaBaseUrl: server.url, realProviders: true });
    const result = await a.calls.callModel({
      towerId: "ollama",
      actorId: null,
      providerId: "ollama",
      model: "qwen3.5:4b",
      purpose: "draft",
      template: "test@1",
      system: "s",
      prompt: "p",
      schema: Capped,
      input: {},
      step: null,
      roundId: null,
      cacheKey: ["output-cap-test"],
    });
    expect(result.ok).toBe(true);
    const cap = outputTokenCap(toModelJsonSchema(Capped));
    expect(cap).toBeGreaterThan(20);
    expect(server.chats[server.chats.length - 1]?.options?.num_predict).toBe(cap);
    const finished = eventsOfType(a.store.all(), "call.finished").at(-1);
    expect(finished?.payload.timings).toEqual({ loadMs: 20, promptMs: 200, outputMs: 900 });
  });

  it("fails an answer cut off at its cap once, says so, and leaves the tower open", async () => {
    const server = await fakeOllama({ cutOff: true });
    const a = app({ ollamaBaseUrl: server.url, realProviders: true });
    a.gate.reopen("ollama");
    const result = await a.calls.callModel({
      towerId: "ollama",
      actorId: null,
      providerId: "ollama",
      model: "qwen3.5:4b",
      purpose: "draft",
      template: "test@1",
      system: "s",
      prompt: "p",
      schema: Capped,
      input: {},
      step: null,
      roundId: null,
      cacheKey: ["cut-off-test"],
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.kind).toBe("invalid_output");
      expect(result.message).toMatch(/ran past its limit of \d+ tokens and was cut off/);
    }
    // Asked once: the same cap would cut it off again.
    expect(server.chats).toHaveLength(1);
    expect(a.store.state.towers.ollama?.status).toBe("open");
  });

  it("reports health, warms models and warns when one spills out of GPU memory", async () => {
    const server = await fakeOllama({ vramShare: 0.88 });
    const provider = new OllamaProvider({ ...config.providers.ollama, baseUrl: server.url });
    expect((await provider.health()).ok).toBe(true);
    await provider.warm("qwen3.5:9b");
    expect(server.warmed).toEqual(["qwen3.5:9b"]);
    const health = await provider.health();
    expect(health.version).toBe("0.40.18");
    expect(health.warnings[0]).toContain("88%");
  });

  it("says what to do when Ollama isn't running or a model is missing", async () => {
    const down = new OllamaProvider({ ...config.providers.ollama, baseUrl: "http://127.0.0.1:1" });
    const health = await down.health();
    expect(health).toMatchObject({ ok: false, status: "power_cut" });
    expect(health.message).toBe(
      "Ollama isn't running on this computer. Open the Ollama app, then reopen the tower.",
    );
    await expect(
      down.generate({ ...request(), model: "qwen3.5:4b" }, AbortSignal.timeout(5000)),
    ).rejects.toMatchObject({ kind: "unavailable" });

    const server = await fakeOllama({ models: ["qwen3.5:4b"] });
    const partial = new OllamaProvider({ ...config.providers.ollama, baseUrl: server.url });
    const missing = await partial.health();
    expect(missing.ok).toBe(false);
    expect(missing.message).toContain("ollama pull gemma4:e2b-it-qat");
    await expect(
      partial.generate({ ...request(), model: "gemma4:e2b-it-qat" }, AbortSignal.timeout(5000)),
    ).rejects.toMatchObject({ kind: "unavailable" });
  });

  it("embeds through /api/embed", async () => {
    const server = await fakeOllama();
    const provider = new OllamaProvider({ ...config.providers.ollama, baseUrl: server.url });
    const vectors = await provider.embed(["one idea", "another idea"]);
    expect(vectors).toHaveLength(2);
    expect(server.embeds[0]).toMatchObject({ model: "embeddinggemma", input: ["one idea", "another idea"] });
    // A text past embeddinggemma's 2K-token context is chunked and averaged.
    const long = await provider.embed(["word ".repeat(3000)]);
    expect(long).toHaveLength(1);
    expect(server.embeds[1]?.input.length).toBeGreaterThan(1);
  });

  it("plays a whole round, with invalid JSON retried through the call function", async () => {
    const server = await fakeOllama({ invalidChats: 2 });
    const a = app({ ollamaBaseUrl: server.url });
    // The round alone: the evidence stages that follow it make one-word calls, tested on their own.
    const outcome = await new RoundRunner(a).run({
      towers: ["ollama"],
      brief: "ideas for a town of 2,000",
      evidence: false,
    });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    const events = a.store.all();
    expect(
      eventsOfType(events, "call.failed").filter((e) => e.payload.kind === "invalid_output"),
    ).toHaveLength(2);
    expect(a.store.state.rounds[outcome.roundId]).toMatchObject({
      league: "real",
      embedder: "embeddinggemma",
    });
    // Local judges from two families sit on the jury.
    expect(a.store.state.rounds[outcome.roundId]?.jury.map((j) => j.family).sort()).toEqual([
      "gemma",
      "qwen",
    ]);
    expect(server.warmed).toEqual(["qwen3.5:4b"]);
    // Every chat was structured, with thinking off and a context size.
    expect(server.chats.length).toBeGreaterThan(15);
    for (const chat of server.chats) {
      expect(chat.think).toBe(false);
      expect(chat.options?.num_ctx).toBeGreaterThanOrEqual(8192);
      expect(chat.format).toBeDefined();
    }
    // One context size for every call, so the model is never reloaded between writing and grading (decision 281).
    expect(new Set(server.chats.map((c) => c.options?.num_ctx))).toEqual(new Set([8192]));
    // The two local families were not interleaved: at most a couple of model swaps in the vote.
    const voteModels = server.chats.slice(-10).map((c) => c.model);
    const swaps = voteModels.filter((m, i) => i > 0 && m !== voteModels[i - 1]).length;
    expect(swaps).toBeLessThanOrEqual(2);
    // Local calls are free, and show no API-equivalent cost.
    expect(outcome.summary.usage[0]).toMatchObject({ towerId: "ollama", costUsd: 0, equivCostUsd: 0 });
  });

  it("skips the Ollama tower with a clear message when it isn't running, and the others play", async () => {
    const a = app();
    const outcome = await new RoundRunner(a).run({ towers: ["mock", "ollama"] });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.skipped).toHaveLength(1);
    expect(outcome.skipped[0]?.reason).toContain(
      "Ollama isn't running on this computer. Open the Ollama app, then reopen the tower.",
    );
    expect(a.store.state.towers.ollama?.status).toBe("power_cut");
    expect(a.store.state.rounds[outcome.roundId]?.league).toBe("mock");
  });
});

describe("Claude CLI provider (against the fake CLI)", () => {
  it("builds a clean environment from scratch", () => {
    const env = buildCleanEnv({
      PATH: "/usr/bin",
      USERPROFILE: "C:\\Users\\someone",
      ANTHROPIC_API_KEY: "sk-ant-secret",
      ANTHROPIC_BASE_URL: "https://example.com",
      CLAUDECODE: "1",
      CLAUDE_CODE_ENTRYPOINT: "cli",
      CLAUDE_CODE_SSE_PORT: "1234",
      OPENAI_API_KEY: "sk-other",
      SECRET_THING: "x",
    });
    expect(Object.keys(env).sort()).toEqual(["PATH", "USERPROFILE"]);
  });

  it("spawns with the isolation flags, from an empty non-git folder, with the prompt on stdin", async () => {
    const log = tempLog();
    const provider = claude(
      { FAKE_CLAUDE_LOG: log },
      { ...process.env, ANTHROPIC_API_KEY: "sk-ant-secret", CLAUDECODE: "1", CLAUDE_CODE_ENTRYPOINT: "cli" },
    );
    const result = await provider.generate(request(), AbortSignal.timeout(20000));
    expect(Simple.safeParse(result.data).success).toBe(true);
    expect(result.model).toBe("claude-haiku-5-5");
    expect(result.usage.input).toBeGreaterThan(1000);
    expect(result.costUsd).toBeNull();
    // API-equivalent cost, not money spent.
    expect(result.equivCostUsd).toBeCloseTo(0.0021);

    const run = JSON.parse(readFileSync(log, "utf8").trim().split("\n").pop() as string) as {
      args: string[];
      cwd: string;
      cwdEntries: string[];
      envKeys: string[];
      stdin: string;
      system: string;
    };
    const pairs: Array<[string, string]> = [
      ["--setting-sources", ""],
      ["--permission-mode", "default"],
      ["--tools", ""],
      ["--model", "claude-haiku-5-5"],
      ["--effort", "low"],
      ["--output-format", "json"],
    ];
    for (const [flag, value] of pairs) {
      const i = run.args.indexOf(flag);
      expect(i, flag).toBeGreaterThan(-1);
      expect(run.args[i + 1], flag).toBe(value);
    }
    for (const flag of [
      "-p",
      "--safe-mode",
      "--strict-mcp-config",
      "--disable-slash-commands",
      "--no-session-persistence",
      "--system-prompt-file",
      "--json-schema",
    ]) {
      expect(run.args, flag).toContain(flag);
    }
    expect(run.args).not.toContain("--bare");
    expect(run.stdin).toBe("Say hello.");
    expect(run.system).toBe("You are Margot Achebe.");
    // No API key, and nothing that says "you are inside Claude Code".
    expect(run.envKeys.filter((k) => /^ANTHROPIC_|^CLAUDE_CODE_|^CLAUDECODE$/i.test(k))).toEqual([]);
    // An empty folder that isn't a git repository, outside this repository.
    expect(run.cwdEntries).toEqual([]);
    // The temporary folder can have two names (on a Mac, and on Windows for a long user name): the same one for both.
    expect(realpathSync.native(run.cwd).toLowerCase()).toBe(
      realpathSync.native(provider.directories.workDir).toLowerCase(),
    );
    expect(run.cwd.toLowerCase()).not.toContain("agent-city\\server");
    expect(existsSync(path.join(run.cwd, ".git"))).toBe(false);
    // The system prompt file is removed after the call.
    const i = run.args.indexOf("--system-prompt-file");
    expect(existsSync(run.args[i + 1] as string)).toBe(false);
  });

  it("only uses Haiku or Sonnet", async () => {
    const provider = claude();
    await expect(
      provider.generate(request({ model: "claude-opus-5-5" }), AbortSignal.timeout(5000)),
    ).rejects.toThrow(/may only use/);
    await expect(
      provider.generate(request({ model: "claude-opus-5-6" }), AbortSignal.timeout(5000)),
    ).rejects.toThrow(/may only use/);
    await expect(
      provider.generate(request({ model: "claude-fable-5-2" }), AbortSignal.timeout(5000)),
    ).rejects.toThrow(ProviderError);
    for (const model of ["claude-sonnet-5-5", "claude-sonnet-5-6"]) {
      const sonnet = await provider.generate(request({ model }), AbortSignal.timeout(20000));
      expect(sonnet.model).toBe(model);
    }
  });

  it("turns limit messages into usage-limit hits with the right status", async () => {
    const cases: Array<[string, string, string]> = [
      ["session_limit", "session", "on_break"],
      ["weekly_limit", "week", "closed_week"],
      ["sonnet_limit", "model_week", "closed_week"],
    ];
    for (const [mode, limitKind, status] of cases) {
      const provider = claude({ FAKE_CLAUDE_MODE: mode });
      const error = await provider.generate(request(), AbortSignal.timeout(20000)).catch((e: unknown) => e);
      expect(error, mode).toBeInstanceOf(ProviderError);
      const e = error as ProviderError;
      expect(e.kind).toBe("usage_limit");
      expect(e.detail.limitKind).toBe(limitKind);
      expect(e.detail.status).toBe(status);
      expect(e.detail.resetsAt, mode).toBeGreaterThan(0);
    }
  });

  it("pauses the tower with the status sign and a back-at time when a limit is hit mid-round", async () => {
    // Local judges are up, so the practice ideas still get graded after Claude stops.
    const server = await fakeOllama();
    const a = app({
      realProviders: true,
      ollamaBaseUrl: server.url,
      claudeFakeScript: FAKE_CLAUDE,
      claudeFakeEnv: { FAKE_CLAUDE_MODE: "session_limit" },
    });
    const outcome = await new RoundRunner(a).run({ towers: ["mock", "claude"], staff: { claude: 1 } });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    const tower = a.store.state.towers.claude;
    expect(tower?.status).toBe("on_break");
    expect(tower?.backAt).toBeGreaterThan(0);
    expect(tower?.limitHit?.kind).toBe("session");
    expect(outcome.summary.stopped.map((s) => s.towerId)).toEqual(["claude"]);
    // The mock tower finished its work, graded by the two local judges.
    expect(eventsOfType(a.store.all(), "idea.scored").length).toBe(4);
    // One failed call was enough: the tower wasn't hammered.
    const claudeCalls = eventsOfType(a.store.all(), "call.started").filter((e) => e.towerId === "claude");
    expect(claudeCalls.length).toBeLessThanOrEqual(2);
  });

  it("fails health with a plain message when the CLI isn't logged in or changes its output", async () => {
    const auth = claude({ FAKE_CLAUDE_MODE: "auth_error" });
    await expect(auth.generate(request(), AbortSignal.timeout(20000))).rejects.toMatchObject({
      kind: "unavailable",
    });
    const authHealth = await auth.health();
    expect(authHealth.ok).toBe(false);
    expect(authHealth.message).toContain("isn't logged in");

    const changed = claude({ FAKE_CLAUDE_MODE: "no_model_usage" });
    await expect(changed.generate(request(), AbortSignal.timeout(20000))).rejects.toThrow(
      /without usage details/,
    );
    expect((await changed.health()).ok).toBe(false);

    const garbage = claude({ FAKE_CLAUDE_MODE: "garbage" });
    await expect(garbage.generate(request(), AbortSignal.timeout(20000))).rejects.toThrow(/doesn't know/);

    const fine = claude();
    const health = await fine.health();
    expect(health).toMatchObject({ ok: true, version: "2.1.284" });
    expect(health.warnings).toEqual([]);
  });

  it("lets Claude back in once it is logged in again, or answers in a form the app reads", async () => {
    for (const mode of ["auth_error", "garbage", "no_model_usage"]) {
      const env: Record<string, string> = { FAKE_CLAUDE_MODE: mode };
      const provider = claude(env);
      await expect(provider.generate(request(), AbortSignal.timeout(20000))).rejects.toThrow();
      expect((await provider.health()).ok, mode).toBe(false);
      env.FAKE_CLAUDE_MODE = "ok";
      expect((await provider.health()).ok, mode).toBe(true);
    }
  });

  it("records a call the owner stopped as stopped, never as the model being too slow", async () => {
    const stopper = new AbortController();
    // A provider that says what a dropped connection looks like from the inside.
    const a = app({ realProviders: true });
    const ollama = a.providers.get("ollama") as OllamaProvider;
    ollama.generate = async () => {
      stopper.abort();
      throw new ProviderError("timeout", "The local model took too long and the call was stopped.", {
        retryable: false,
      });
    };
    const result = await a.calls.callModel({
      towerId: "ollama",
      providerId: "ollama",
      actorId: null,
      roundId: "round-1",
      model: "qwen3.5:4b",
      purpose: "draft",
      step: "draft",
      template: "test",
      system: "s",
      prompt: "p",
      schema: Simple,
      input: {},
      cacheKey: ["stopped"],
      signal: stopper.signal,
    } as never);
    expect(result).toMatchObject({ ok: false, kind: "aborted" });
    expect(eventsOfType(a.store.all(), "call.failed").map((e) => e.payload.kind)).toEqual(["aborted"]);
    expect(a.store.state.towers.ollama?.modelOutcomes ?? {}).toEqual({});
    expect(a.store.state.towers.ollama?.totals.failedCalls).toBe(0);
  });

  it("kills the process on a timeout", async () => {
    const provider = new ClaudeCliProvider({
      config: { ...config.providers["claude-cli"], timeoutMs: 600 },
      fakeScript: FAKE_CLAUDE,
      fakeEnv: { FAKE_CLAUDE_MODE: "hang" },
    });
    cleanups.push(() => provider.dispose());
    const started = Date.now();
    await expect(provider.generate(request(), AbortSignal.timeout(30000))).rejects.toMatchObject({
      kind: "timeout",
    });
    expect(Date.now() - started).toBeLessThan(10000);
  });

  it("kills the process when the round it belongs to is stopped", async () => {
    const provider = claude({ FAKE_CLAUDE_MODE: "hang" });
    const stopper = new AbortController();
    const asked = provider.generate(request(), stopper.signal);
    setTimeout(() => stopper.abort(), 400);
    const from = Date.now();
    await expect(asked).rejects.toMatchObject({ kind: "aborted" });
    expect(Date.now() - from).toBeLessThan(10_000);
  });

  describe("who pays (decision 629)", () => {
    const KEY = "sk-ant-made-up-wxyz";
    const pay = (
      pays: () => { by: "plan" } | { by: "key"; key: string | null },
      env: Record<string, string> = {},
      ask?: typeof fetch,
    ): ClaudeCliProvider => {
      const provider = new ClaudeCliProvider({
        config: config.providers["claude-cli"],
        fakeScript: FAKE_CLAUDE,
        fakeEnv: env,
        // A key somebody set on their computer for other work.
        sourceEnv: { ...process.env, ANTHROPIC_API_KEY: "sk-ant-of-another-app" },
        pays,
        ask: ask ?? (async () => new Response("{}", { status: 200 })),
      });
      cleanups.push(() => provider.dispose());
      return provider;
    };

    it("on the plan no key ever reaches Claude Code, not even one set on the computer", async () => {
      const log = tempLog();
      const provider = pay(() => ({ by: "plan" }), { FAKE_CLAUDE_LOG: log });
      await provider.health();
      const result = await provider.generate(request(), AbortSignal.timeout(20000));
      expect(result.costUsd).toBeNull();
      expect(loggedRuns(log).length).toBeGreaterThan(1);
      for (const run of loggedRuns(log)) {
        expect(run.envKeys.filter((k) => /ANTHROPIC/i.test(k))).toEqual([]);
        expect(run.args).not.toContain("--bare");
      }
    });

    it("with the key each call is bare and carries it, and what it cost is money", async () => {
      const log = tempLog();
      const provider = pay(() => ({ by: "key", key: KEY }), { FAKE_CLAUDE_LOG: log });
      expect((await provider.health()).message).toContain("paid for with your API key");
      const result = await provider.generate(request(), AbortSignal.timeout(20000));
      expect(result.costUsd).toBeCloseTo(0.0021);
      const calls = modelCalls(log);
      expect(calls).toHaveLength(1);
      expect(calls[0]?.args[0]).toBe("--bare");
      expect(calls[0]?.envKeys).toContain("ANTHROPIC_API_KEY");
      // The key is for the call alone: asking for the version or the sign-in doesn't carry it, and no command line does.
      for (const run of loggedRuns(log)) {
        if (!run.args.includes("--bare")) expect(run.envKeys).not.toContain("ANTHROPIC_API_KEY");
        expect(run.args.join(" ")).not.toContain(KEY);
      }
    });

    it("with the key chosen and none there, nothing is sent, and never on the plan instead", async () => {
      const log = tempLog();
      const provider = pay(() => ({ by: "key", key: null }), { FAKE_CLAUDE_LOG: log });
      await expect(provider.generate(request(), AbortSignal.timeout(20000))).rejects.toThrow(/has no key/);
      expect(await provider.health()).toMatchObject({ ok: false, status: "for_lease" });
      expect(modelCalls(log)).toEqual([]);
    });

    it("doesn't spend money through a sign-in that pays by the request, until that was chosen", async () => {
      const log = tempLog();
      let by: "plan" | "key" = "plan";
      const provider = pay(() => (by === "plan" ? { by } : { by, key: null }), {
        FAKE_CLAUDE_LOG: log,
        FAKE_CLAUDE_SIGNIN: "console",
      });
      await expect(provider.generate(request(), AbortSignal.timeout(20000))).rejects.toThrow(
        /each request would cost money/,
      );
      expect((await provider.health()).message).toContain("each request would cost money");
      expect(provider.signIn).toBe("paid");
      expect(modelCalls(log)).toEqual([]);
      by = "key";
      const result = await provider.generate(request(), AbortSignal.timeout(20000));
      expect(result.costUsd).toBeCloseTo(0.0021);
      expect(modelCalls(log)[0]?.args).not.toContain("--bare");
    });

    it("sends nothing more once that sign-in has become a plan, which may learn from what it is sent", async () => {
      const log = tempLog();
      const env: Record<string, string> = { FAKE_CLAUDE_LOG: log, FAKE_CLAUDE_SIGNIN: "console" };
      const provider = pay(() => ({ by: "key", key: null }), env);
      await provider.generate(request(), AbortSignal.timeout(20000));
      expect(modelCalls(log)).toHaveLength(1);
      for (const signin of ["plan", "free"]) {
        env.FAKE_CLAUDE_SIGNIN = signin;
        await expect(provider.generate(request(), AbortSignal.timeout(20000)), signin).rejects.toThrow(
          /no key/,
        );
      }
      expect(modelCalls(log)).toHaveLength(1);
    });

    it("reads what a sign-in is from what Claude Code says of it", () => {
      const said = (value: object): string | null => readSignIn(JSON.stringify(value));
      expect(said({ loggedIn: true, authMethod: "claude.ai", subscriptionType: "max" })).toBe("plan");
      expect(said({ loggedIn: true, authMethod: "claude.ai", subscriptionType: null })).toBe("noPlan");
      for (const authMethod of ["api_key", "api_key_helper", "third_party"])
        expect(said({ loggedIn: true, authMethod }), authMethod).toBe("paid");
      expect(said({ loggedIn: false, authMethod: "none" })).toBe("none");
      // A made token is a plan's as far as anybody can tell: nothing is claimed.
      expect(said({ loggedIn: true, authMethod: "oauth_token" })).toBeNull();
      expect(readSignIn("error: unknown command 'auth'")).toBeNull();
    });

    it("says so when nobody is signed in, and lets an older Claude Code that can't say it through", async () => {
      const none = pay(() => ({ by: "plan" }), { FAKE_CLAUDE_SIGNIN: "none" });
      expect((await none.health()).message).toContain("isn't signed in");
      await expect(none.generate(request(), AbortSignal.timeout(20000))).rejects.toThrow(/isn't signed in/);
      const old = pay(() => ({ by: "plan" }), { FAKE_CLAUDE_SIGNIN: "old" });
      expect(await old.health()).toMatchObject({ ok: true });
      expect((await old.generate(request(), AbortSignal.timeout(20000))).model).toBe("claude-haiku-5-5");
    });

    it("takes an answer Claude Code gave up on as a bad answer, not as Claude out of order", async () => {
      const result = await pay(() => ({ by: "plan" }), { FAKE_CLAUDE_MODE: "gave_up" }).generate(
        request(),
        AbortSignal.timeout(20000),
      );
      // Nothing usable, and what it took is counted: the call's own check then asks once more.
      expect(Simple.safeParse(result.data).success).toBe(false);
      expect(result.usage.output).toBe(4000);
    });

    it("asks for a text's length in words, and leaves the rest of the form as it is", () => {
      const form = {
        type: "object",
        properties: {
          line: { type: "string", minLength: 1, maxLength: 170, description: "What it is." },
          maxLength: { type: "string", maxLength: 9 },
          list: { type: "array", maxItems: 3, items: { type: "string", maxLength: 40 } },
        },
      };
      expect(withoutLengths(form)).toEqual({
        type: "object",
        properties: {
          line: { type: "string", minLength: 1, description: "What it is. At most 170 characters." },
          maxLength: { type: "string", description: "At most 9 characters." },
          list: {
            type: "array",
            maxItems: 3,
            items: { type: "string", description: "At most 40 characters." },
          },
        },
      });
    });

    it("rests Claude when the account has to be paid into, and says which account", async () => {
      const cases: Array<[string, RegExp]> = [
        ["extra_usage", /usage credits, which are paid for separately/],
        ["no_credit", /no credit left/],
      ];
      for (const [mode, words] of cases) {
        const error = (await pay(() => ({ by: "plan" }), { FAKE_CLAUDE_MODE: mode })
          .generate(request(), AbortSignal.timeout(20000))
          .catch((e: unknown) => e)) as ProviderError;
        expect(error, mode).toBeInstanceOf(ProviderError);
        expect(error.message).toMatch(words);
        expect(error).toMatchObject({ kind: "usage_limit" });
        expect(error.detail).toMatchObject({
          limitKind: "credit",
          status: "budget_frozen",
          retryable: false,
        });
      }
    });

    it("a refused key is named as that, and is let back in once Anthropic takes one", async () => {
      let status = 401;
      let key = "sk-ant-refused";
      const provider = pay(
        () => ({ by: "key", key }),
        {},
        async () => new Response("{}", { status }),
      );
      await expect(provider.generate(request(), AbortSignal.timeout(20000))).rejects.toThrow(
        /Anthropic refused the key/,
      );
      expect((await provider.health()).message).toContain("Anthropic refused the key");
      status = 200;
      key = KEY;
      expect(await provider.health()).toMatchObject({ ok: true });
    });

    it("goes on with the round without Claude when its account is empty", async () => {
      const server = await fakeOllama();
      const a = app({
        realProviders: true,
        ollamaBaseUrl: server.url,
        claudeFakeScript: FAKE_CLAUDE,
        claudeFakeEnv: { FAKE_CLAUDE_MODE: "extra_usage" },
      });
      const outcome = await new RoundRunner(a).run({ towers: ["mock", "claude"], staff: { claude: 1 } });
      expect(outcome.ok).toBe(true);
      if (!outcome.ok) return;
      expect(outcome.summary.stopped.map((s) => s.towerId)).toEqual(["claude"]);
      expect(a.store.state.towers.claude?.status).toBe("budget_frozen");
      expect(eventsOfType(a.store.all(), "idea.scored").length).toBe(4);
      const calls = eventsOfType(a.store.all(), "call.started").filter((e) => e.towerId === "claude");
      expect(calls.length).toBeLessThanOrEqual(2);
    });
  });

  it("moves a schema that is too long for a Windows command line into the prompt", async () => {
    const log = tempLog();
    const provider = claude({ FAKE_CLAUDE_LOG: log });
    const shape: Record<string, z.ZodType> = {};
    for (let i = 0; i < 400; i++)
      shape[`a_rather_long_property_name_number_${i}`] = z.object({
        reason: z.string().min(3).max(170),
        letter: z.enum(["A", "B", "C"]),
      });
    const Big = z.object(shape);
    const jsonSchema = toModelJsonSchema(Big);
    expect(JSON.stringify(jsonSchema).length).toBeGreaterThan(COMMAND_LINE_LIMIT);
    const result = await provider.generate(request({ jsonSchema }), AbortSignal.timeout(20000));
    expect(Big.safeParse(result.data).success).toBe(true);
    const run = JSON.parse(readFileSync(log, "utf8").trim().split("\n").pop() as string) as {
      args: string[];
      stdin: string;
    };
    expect(run.args).not.toContain("--json-schema");
    expect(run.stdin).toContain("JSON Schema:");
    expect(run.args.join(" ").length).toBeLessThan(COMMAND_LINE_LIMIT);
  });

  it("reads the plan's real usage from /usage without a model call", async () => {
    const log = tempLog();
    const provider = claude({ FAKE_CLAUDE_LOG: log });
    const reading = await provider.readPlanUsage();
    expect(reading.ok).toBe(true);
    expect(reading.session).toMatchObject({ usedPct: 35 });
    expect(reading.week).toMatchObject({ usedPct: 23, label: "Current week (all models)" });
    expect(reading.models).toHaveLength(1);
    expect(reading.week?.resetsAt).toBeGreaterThan(0);
    const run = JSON.parse(readFileSync(log, "utf8").trim().split("\n").pop() as string) as {
      args: string[];
    };
    // Slash commands must stay enabled for this one call.
    expect(run.args).toContain("/usage");
    expect(run.args).not.toContain("--disable-slash-commands");
    expect(run.args).not.toContain("--bare");
  });

  it("counts a round on the person's own key in dollars (decision 629)", async () => {
    const a = app({
      realProviders: true,
      claudeFakeScript: FAKE_CLAUDE,
      cloudKeys: { ANTHROPIC_API_KEY: "sk-ant-made-up-wxyz" },
      cloudFetch: async () => new Response("{}", { status: 200 }),
    });
    ensureWorld(a);
    // The key on its own pays for nothing.
    expect(a.store.state.towers.claude?.policy).toBe("subscription");
    a.setClaudePays("key");
    expect(a.store.state.towers.claude?.policy).toBe("api");
    const outcome = await new RoundRunner(a).run({ towers: ["mock", "claude"], staff: { claude: 1 } });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    const usage = outcome.summary.usage.find((u) => u.towerId === "claude");
    expect(usage?.costUsd).toBeGreaterThan(0);
    expect(JSON.stringify(a.store.all())).not.toContain("sk-ant-made-up");
  });

  it("plays a round with the mock tower, and counts its usage as free to the user", async () => {
    const a = app({ realProviders: true, claudeFakeScript: FAKE_CLAUDE });
    const outcome = await new RoundRunner(a).run({ towers: ["mock", "claude"], staff: { claude: 1 } });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    const round = a.store.state.rounds[outcome.roundId];
    expect(round?.league).toBe("real");
    expect(round?.roster.filter((r) => r.towerId === "claude")).toHaveLength(2);
    // On a subscription tower agents keep their fixed angle: no staffing call.
    const claudeCalls = eventsOfType(a.store.all(), "call.finished").filter((e) => e.towerId === "claude");
    expect(claudeCalls.some((e) => e.payload.purpose === "staffing")).toBe(false);
    expect(claudeCalls.length).toBe(round?.estimate.claude?.calls);
    const usage = outcome.summary.usage.find((u) => u.towerId === "claude");
    expect(usage?.costUsd).toBe(0);
    expect(usage?.equivCostUsd).toBeGreaterThan(0);
    // Mock agents drafted but did not grade, and the Claude staff grade no peers unless asked
    // (decision 224): only the Claude judge did.
    const graders = new Set(eventsOfType(a.store.all(), "grade.given").map((e) => e.actorId));
    expect([...graders].sort()).toEqual(["judge-claude"]);
    // Mock ideas are marked, so they never enter a brief's pool.
    const ideas = Object.values(a.store.state.ideas);
    expect(ideas.filter((i) => i.mock)).toHaveLength(4);
    expect(ideas.filter((i) => !i.mock)).toHaveLength(2);
  });
});

describe("reading the CLI's text", () => {
  const now = Date.UTC(2026, 10, 26, 6, 0, 0);

  it("parses plan usage tolerantly", () => {
    const text = [
      "You are currently using your subscription to power your Claude Code usage",
      "Current session: 35% used \uFFFD resets Nov 26, 3:59am (America/New_York)",
      "Current week (all models): 23% used · resets Nov 28, 12:59am (America/New_York)",
      "Current week (Fable): 11% used - resets Nov 28, 12:59am (America/New_York)",
    ].join("\n");
    const reading = parsePlanUsage(text, now);
    expect(reading.ok).toBe(true);
    expect(reading.session?.usedPct).toBe(35);
    expect(reading.week?.usedPct).toBe(23);
    expect(reading.models.map((m) => m.label)).toEqual(["Current week (Fable)"]);
    // 3:59am in New York on 26 November is 08:59 UTC.
    expect(reading.session?.resetsAt).toBe(Date.UTC(2026, 10, 26, 8, 59, 0));
    expect(reading.week?.resetsAt).toBe(Date.UTC(2026, 10, 28, 5, 59, 0));
  });

  it("never guesses when the text can't be read", () => {
    for (const text of ["", "Something else entirely.", "Usage: lots"]) {
      const reading = parsePlanUsage(text, now);
      expect(reading.ok).toBe(false);
      expect(reading.session).toBeNull();
      expect(reading.note).toBe("Plan usage unreadable.");
    }
  });

  it("reads reset times with or without a date, and gives up politely", () => {
    expect(parseResetTime("3:40pm (America/New_York)", now)).toBe(Date.UTC(2026, 10, 26, 20, 40, 0));
    // A time already past today means tomorrow.
    expect(parseResetTime("12:30am (UTC)", now)).toBe(Date.UTC(2026, 10, 27, 0, 30, 0));
    expect(parseResetTime("Jan 2, 9am (UTC)", Date.UTC(2026, 11, 30, 0, 0, 0))).toBe(
      Date.UTC(2027, 0, 2, 9, 0, 0),
    );
    expect(parseResetTime("soon", now)).toBeNull();
  });

  it("recognises each limit message", () => {
    expect(
      detectLimit("You've hit your session limit · resets 3:40pm (America/New_York)", now),
    ).toMatchObject({ kind: "session", status: "on_break" });
    expect(detectLimit("You've hit your weekly limit", now)).toMatchObject({
      kind: "week",
      status: "closed_week",
      resetsAt: null,
    });
    expect(detectLimit("You've hit your Opus limit", now)).toMatchObject({ kind: "model_week" });
    expect(detectLimit("You've hit your Fable limit", now)?.message).toContain("Fable");
    expect(detectLimit("Here is your answer.", now)).toBeNull();
  });

  it("scrubs emails, home paths and session ids from output kept as a fixture", () => {
    const raw =
      '{"session_id":"abc-123","result":"hi someone@example.org at C:\\\\Users\\\\someone\\\\code and /home/someone/x"}';
    const scrubbed = scrubCliOutput(raw);
    expect(scrubbed).not.toContain("someone@example.org");
    expect(scrubbed).not.toContain("Users\\\\someone");
    expect(scrubbed).not.toContain("/home/someone");
    expect(scrubbed).not.toContain("abc-123");
  });

  it("takes a key out of it as well", () => {
    // Made up, and put together here so that no file holds the shape of one.
    const key = ["sk", "ant", "api03", "a".repeat(40)].join("-");
    expect(scrubCliOutput(`Invalid API key ${key} was refused`)).toBe("Invalid API key [key] was refused");
  });
});
