import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { fixedClock } from "./clock";
import { costAt, loadConfig, priceAt } from "./config";
import { DevCap, rollingBackAt } from "./gate";
import type { ClaudeCliProvider } from "./providers/claude-cli";
import {
  type GenerateRequest,
  type GenerateResult,
  type ModelProvider,
  ProviderError,
} from "./providers/types";
import { planRound, RoundRunner } from "./round/run";
import { eventsOfType, FAKE_CLAUDE, type TestApp, testApp } from "./testing/harness";

const apps: TestApp[] = [];
function app(options: Parameters<typeof testApp>[0] = {}): TestApp {
  const a = testApp(options);
  apps.push(a);
  return a;
}
afterEach(async () => {
  while (apps.length > 0) await apps.pop()?.dispose();
});

const Answer = z.object({ ok: z.boolean() });

function spec(_a: TestApp, over: Record<string, unknown> = {}) {
  return {
    towerId: "mock",
    actorId: "test-pilot-tess",
    providerId: "mock",
    model: "mock-1",
    purpose: "health" as const,
    step: null,
    roundId: null,
    template: "health@1",
    system: "system",
    prompt: "prompt",
    schema: Answer,
    input: { kind: "health" },
    cacheKey: ["k"],
    ...over,
  };
}

describe("prices", () => {
  const config = loadConfig();

  it("uses the price in force on the day", () => {
    const model = {
      family: "anthropic" as const,
      tokensPerSecond: 0,
      prices: [
        { validFrom: "2026-01-01", inputPerM: 2, outputPerM: 10, cacheReadPerM: 0, cacheWritePerM: 0 },
        { validFrom: "2026-12-01", inputPerM: 4, outputPerM: 20, cacheReadPerM: 0, cacheWritePerM: 0 },
      ],
    };
    expect(priceAt(model, new Date("2026-11-30T12:00:00Z"))?.inputPerM).toBe(2);
    expect(priceAt(model, new Date("2026-12-01T00:00:00Z"))?.inputPerM).toBe(4);
    expect(priceAt(model, new Date("2025-06-01T00:00:00Z"))).toBeNull();
    const usage = { input: 1_000_000, output: 100_000, cacheRead: 0, cacheWrite: 0, reasoning: 50_000 };
    // Reasoning tokens bill as output.
    expect(costAt(model, usage, new Date("2026-11-30T00:00:00Z"))).toBeCloseTo(2 + 1.5);
  });

  it("has no price for local and mock models", () => {
    expect(priceAt(config.models["qwen3.5:4b"], new Date())).toBeNull();
    expect(
      costAt(
        config.models["mock-1"],
        { input: 10, output: 10, cacheRead: 0, cacheWrite: 0, reasoning: 0 },
        new Date(),
      ),
    ).toBeNull();
    for (const model of Object.values(config.models)) {
      for (const price of model.prices) expect(price.validFrom).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });
});

describe("the dev cap file", () => {
  it("counts every spawn and refuses past the cap", () => {
    const a = app({ devUsage: { cap: 3, sonnetCap: 1, used: 0, sonnetUsed: 0 } });
    const cap = DevCap.in(a.dataDir);
    cap.countSpawn("claude-haiku-5-5");
    cap.countSpawn("claude-sonnet-5-5");
    expect(cap.remaining()).toMatchObject({ used: 2, sonnetUsed: 1, left: 1 });
    // The Sonnet cap is separate.
    expect(() => cap.countSpawn("claude-sonnet-5-5")).toThrow(/Sonnet/);
    cap.countSpawn("claude-haiku-5-5");
    expect(() => cap.countSpawn("claude-haiku-5-5")).toThrow(ProviderError);
    const file = JSON.parse(readFileSync(path.join(a.dataDir, "dev-usage.json"), "utf8"));
    expect(file).toMatchObject({ cap: 3, sonnetCap: 1, used: 3, sonnetUsed: 1 });
  });

  it("honours a lower soft cap for the current build chunk", () => {
    const a = app({ devUsage: { cap: 60, sonnetCap: 10, used: 39, sonnetUsed: 0, softCap: 40 } });
    const cap = DevCap.in(a.dataDir);
    cap.countSpawn("claude-haiku-5-5");
    expect(cap.refusal("claude-haiku-5-5")).toMatch(/40 of 40/);
  });

  it("does nothing once the file is deleted, and never allows Opus or Fable while it exists", () => {
    const none = app();
    expect(DevCap.in(none.dataDir).remaining()).toBeNull();
    expect(() => DevCap.in(none.dataDir).countSpawn("claude-haiku-5-5")).not.toThrow();
    const some = app({ devUsage: { cap: 60, sonnetCap: 10, used: 0, sonnetUsed: 0 } });
    expect(DevCap.in(some.dataDir).refusal("claude-opus-5-5")).toMatch(/never used/);
    expect(DevCap.in(some.dataDir).refusal("claude-fable-5-2")).toMatch(/never used/);
  });

  it("stops calls when the file can't be read, instead of letting them through uncounted", () => {
    const a = app({ devUsage: { cap: "sixty" } });
    expect(DevCap.in(a.dataDir).refusal("claude-haiku-5-5")).toBeTruthy();
  });

  it("makes the gate refuse a real Claude call once the allowance is used up, before anything is spawned", async () => {
    // No fake script: this is the real provider object, so its calls would count. Nothing is spawned here.
    const a = app({
      realProviders: true,
      devUsage: { cap: 60, sonnetCap: 10, used: 40, sonnetUsed: 0, softCap: 40 },
    });
    const check = a.gate.precheck("claude", "claude-cli", "claude-haiku-5-5", null);
    expect(check.ok).toBe(false);
    if (!check.ok) {
      expect(check.limitKind).toBe("dev_cap");
      expect(check.status).toBe("budget_frozen");
      expect(check.message).toContain("40 of 40");
    }
    // Its plan would be read first, by the real program: twelve seconds of it on the owner's computer (2026-12-26).
    (a.providers.get("claude-cli") as ClaudeCliProvider).readPlanUsage = async () => ({
      ok: false,
      session: null,
      week: null,
      models: [],
      note: "",
    });
    const result = await a.calls.callModel(
      spec(a, { towerId: "claude", providerId: "claude-cli", model: "claude-haiku-5-5" }),
    );
    expect(result.ok).toBe(false);
    expect(a.store.state.towers.claude?.status).toBe("budget_frozen");
    const file = JSON.parse(readFileSync(path.join(a.dataDir, "dev-usage.json"), "utf8"));
    expect(file.used).toBe(40);
  });

  it("is checked by the gate before a real Claude call, and never for the fake CLI", async () => {
    const full = app({
      realProviders: true,
      claudeFakeScript: FAKE_CLAUDE,
      devUsage: { cap: 60, sonnetCap: 10, used: 60, sonnetUsed: 0 },
    });
    // The fake CLI doesn't count: the round runs even with the allowance used up.
    const outcome = await new RoundRunner(full).run({ towers: ["claude"], staff: { claude: 1 } });
    expect(outcome.ok).toBe(true);
    const file = JSON.parse(readFileSync(path.join(full.dataDir, "dev-usage.json"), "utf8"));
    expect(file.used).toBe(60);
  }, 60_000); // It runs the fake Claude CLI as real processes, which slow down beside the rest of the suite.
});

describe("the usage gate", () => {
  it("counts a call made by a later process on the same world, not only the first with its id", async () => {
    const a = app();
    expect((await a.calls.callModel(spec(a, { cacheKey: ["one"] }))).ok).toBe(true);
    // A new process on the same file starts with no counters: a measure carried on by its run name.
    (a.calls as unknown as { counters: Map<string, number> }).counters.clear();
    expect((await a.calls.callModel(spec(a, { cacheKey: ["two"] }))).ok).toBe(true);
    const ids = eventsOfType(a.store.all(), "call.finished").map((e) => e.payload.callId);
    expect(new Set(ids).size).toBe(2);
    expect(a.gate.window("mock", 0).calls).toBe(2);
  });

  it("answers a cache-only provider from the cache and never sends a call that misses (decision 308)", async () => {
    const a = app();
    expect((await a.calls.callModel(spec(a, { cacheKey: ["stored"] }))).ok).toBe(true);
    (a.calls as unknown as { deps: { cacheOnlyProviders?: ReadonlySet<string> } }).deps.cacheOnlyProviders =
      new Set(["mock"]);
    const again = await a.calls.callModel(spec(a, { cacheKey: ["stored"] }));
    expect(again.ok && again.cached).toBe(true);
    const sent = a.gate.window("mock", 0).calls;
    const missed = await a.calls.callModel(spec(a, { cacheKey: ["new"] }));
    expect(missed.ok).toBe(false);
    if (!missed.ok) expect(missed.message).toContain("cache only");
    expect(a.gate.window("mock", 0).calls).toBe(sent);
  });

  it("hard-disables non-local providers when real providers are off", async () => {
    const a = app({ claudeFakeScript: FAKE_CLAUDE });
    const result = await a.calls.callModel(
      spec(a, { towerId: "claude", providerId: "claude-cli", model: "claude-haiku-5-5" }),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.kind).toBe("gate_refused");
    expect(result.message).toContain("AGENT_CITY_REAL_PROVIDERS=off");
    // Local and mock providers still work.
    expect((await a.calls.callModel(spec(a))).ok).toBe(true);
  });

  it("skips a real tower with a clear message when real providers are off", async () => {
    const a = app({ claudeFakeScript: FAKE_CLAUDE });
    const outcome = await new RoundRunner(a).run({ towers: ["mock", "claude"] });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.skipped).toHaveLength(1);
    expect(outcome.skipped[0]).toMatchObject({ towerId: "claude", code: "real_providers_off" });
    expect(outcome.skipped[0]?.reason).toContain("switched off");
  });

  it("stops a tower cleanly when a tiny limit runs out mid-round, and the round still finishes", async () => {
    const a = app();
    a.store.append({
      type: "settings.changed",
      actorId: "user",
      payload: { key: "tower.mock.limits", value: { callsPerRound: 6 } },
    });
    const outcome = await new RoundRunner(a).run({ towers: ["mock"] });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    const events = a.store.all();
    const calls = eventsOfType(events, "call.finished").filter((e) => !e.payload.cached);
    expect(calls.length).toBe(6);
    const hit = eventsOfType(events, "usage.limit_hit");
    expect(hit).toHaveLength(1);
    expect(hit[0]?.payload.kind).toBe("round_cap");
    expect(hit[0]?.payload.message).toContain("6 calls per round");
    const tower = a.store.state.towers.mock;
    expect(tower?.status).toBe("budget_frozen");
    expect(tower?.statusReason).toContain("Raise it on the Usage page");
    expect(outcome.summary.stopped).toHaveLength(1);
    expect(a.store.state.rounds[outcome.roundId]?.status).toBe("finished");
    // The next round starts fresh: a round cap is per round.
    a.store.append({
      type: "settings.changed",
      actorId: "user",
      payload: { key: "tower.mock.limits", value: {} },
    });
    const next = await new RoundRunner(a).run({ towers: ["mock"] });
    expect(next.ok).toBe(true);
    expect(a.store.state.towers.mock?.status).toBe("open");
    expect(eventsOfType(a.store.all(), "usage.limit_cleared")).toHaveLength(1);
  });

  it("pauses a tower when the provider reports a limit, until the user reopens it", async () => {
    const a = app({ mock: { usageLimitAfter: 5 } });
    const outcome = await new RoundRunner(a).run({ towers: ["mock"] });
    expect(outcome.ok).toBe(true);
    expect(a.store.state.towers.mock?.status).toBe("on_break");
    expect(a.store.state.towers.mock?.limitHit?.kind).toBe("session");
    // Still paused: a new round can't start on it.
    const blocked = await new RoundRunner(a).run({ towers: ["mock"] });
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.skipped[0]?.code).toBe("budget");
    a.gate.reopen("mock");
    expect(a.store.state.towers.mock?.status).toBe("open");
    expect(a.store.state.towers.mock?.limitHit).toBeNull();
  });

  it("reopens on its own once a reported reset time has passed", () => {
    const clock = fixedClock(Date.UTC(2026, 10, 26, 12, 0, 0), 1000);
    const a = app({ clock });
    a.gate.reportLimit(
      "mock",
      new ProviderError("usage_limit", "Session limit used up.", {
        limitKind: "session",
        status: "on_break",
        resetsAt: Date.UTC(2026, 10, 26, 13, 0, 0),
      }),
    );
    expect(a.store.state.towers.mock?.status).toBe("on_break");
    expect(a.store.state.towers.mock?.backAt).toBe(Date.UTC(2026, 10, 26, 13, 0, 0));
    expect(a.gate.precheck("mock", "mock", "mock-1", null).ok).toBe(false);
    clock.advance(2 * 3_600_000);
    expect(a.gate.precheck("mock", "mock", "mock-1", null).ok).toBe(true);
    expect(a.store.state.towers.mock?.status).toBe("open");
  });

  it("takes a sign down once its time has passed, with no round asking, also after a restart", () => {
    const clock = fixedClock(Date.UTC(2026, 11, 19, 11, 0, 0), 1000);
    const a = app({ clock });
    const backAt = Date.UTC(2026, 11, 19, 11, 27, 0);
    // A sign the app's own cap put up before a restart: the gate holds no memory of it.
    a.gate.reportStatus("mock", "budget_frozen", "This tower's free allowance is used up.", backAt);
    expect(a.gate.sweep()).toEqual([]);
    expect(a.store.state.towers.mock?.status).toBe("budget_frozen");
    clock.advance(30 * 60_000);
    expect(a.gate.sweep()).toEqual(["mock"]);
    expect(a.store.state.towers.mock?.status).toBe("open");
    expect(a.store.state.towers.mock?.backAt).toBeNull();
  });

  it("takes down a sign of the app's own cap once its cause has gone, and leaves a provider's", () => {
    const a = app({ realProviders: true, claudeFakeScript: FAKE_CLAUDE });
    const week = (usedPct: number) =>
      a.gate.recordPlanUsage("claude", {
        ok: true,
        session: null,
        week: { label: "Current week", usedPct, resets: null, resetsAt: null },
        models: [],
        note: "",
      } as never);
    const model = "claude-haiku-5-5";
    week(85);
    const over = a.gate.precheck("claude", "claude-cli", model, null);
    expect(over.ok).toBe(false);
    a.gate.reportStatus("claude", "budget_frozen", "Your Claude plan is at 85% of its week.");
    // Still over the line: the sign is true.
    expect(a.gate.recheckCaps()).toEqual([]);
    week(12);
    expect(a.gate.recheckCaps()).toEqual(["claude"]);
    expect(a.store.state.towers.claude?.status).toBe("open");
    // No credit left, said by the provider: only the user knows when that is over.
    a.gate.reportLimit(
      "claude",
      new ProviderError("usage_limit", "No credit left.", {
        limitKind: "credit",
        status: "budget_frozen",
        resetsAt: null,
      }),
    );
    expect(a.gate.recheckCaps()).toEqual([]);
    expect(a.store.state.towers.claude?.status).toBe("budget_frozen");
  });

  it("leaves a short wait's sign to the waiting call, even past its time", () => {
    const clock = fixedClock(Date.UTC(2026, 11, 19, 11, 0, 0), 1000);
    const a = app({ clock });
    a.gate.reportStatus("mock", "short_staffed", "Rate limited.", Date.UTC(2026, 11, 19, 11, 1, 0));
    a.store.append({
      type: "call.queued",
      towerId: "mock",
      payload: {
        callId: "call:waiting",
        providerId: "mock",
        model: "mock-1",
        purpose: "grade",
        waitReason: "rate_limit",
      },
    });
    clock.advance(5 * 60_000);
    expect(a.gate.sweep()).toEqual([]);
    expect(a.store.state.towers.mock?.status).toBe("short_staffed");
  });

  it("takes a short wait's sign down when no call is left to do it", () => {
    // "Back in 20 seconds" stood for eight minutes after the round that waited had ended (2026-12-22).
    const clock = fixedClock(Date.UTC(2026, 11, 19, 11, 0, 0), 1000);
    const a = app({ clock });
    a.gate.reportStatus("mock", "short_staffed", "Rate limited.", Date.UTC(2026, 11, 19, 11, 1, 0));
    clock.advance(2 * 60_000);
    expect(a.gate.sweep()).toEqual([]);
    clock.advance(2 * 60_000);
    expect(a.gate.sweep()).toEqual(["mock"]);
  });

  it("opens a local tower by itself once its program answers again, and no other", async () => {
    const a = app({});
    a.gate.reportStatus("ollama", "power_cut", "Ollama isn't running.");
    a.gate.reportStatus("claude", "maintenance", "It broke.");
    expect(await a.gate.lookAgain(async () => ({ ok: false }))).toEqual([]);
    expect(await a.gate.lookAgain(async () => ({ ok: true }))).toEqual(["ollama"]);
    expect(a.store.state.towers.ollama?.status).toBe("open");
    expect(a.store.state.towers.claude?.status).toBe("maintenance");
  });

  it("leaves a provider's limit up until its own reset time, whatever the sign says", () => {
    const clock = fixedClock(Date.UTC(2026, 11, 19, 11, 0, 0), 1000);
    const a = app({ clock });
    a.gate.reportLimit(
      "mock",
      new ProviderError("usage_limit", "Session limit used up.", {
        limitKind: "session",
        status: "on_break",
        resetsAt: Date.UTC(2026, 11, 19, 13, 0, 0),
      }),
    );
    clock.advance(30 * 60_000);
    expect(a.gate.sweep()).toEqual([]);
    expect(a.store.state.towers.mock?.status).toBe("on_break");
    clock.advance(2 * 3_600_000);
    expect(a.gate.sweep()).toEqual(["mock"]);
    expect(a.store.state.towers.mock?.status).toBe("open");
  });

  it("enforces hourly and weekly call limits from recorded calls", async () => {
    const a = app();
    a.store.append({
      type: "settings.changed",
      actorId: "user",
      payload: { key: "tower.mock.limits", value: { callsPerHour: 2 } },
    });
    expect((await a.calls.callModel(spec(a, { cacheKey: ["1"] }))).ok).toBe(true);
    expect((await a.calls.callModel(spec(a, { cacheKey: ["2"] }))).ok).toBe(true);
    const third = await a.calls.callModel(spec(a, { cacheKey: ["3"] }));
    expect(third.ok).toBe(false);
    if (!third.ok) expect(third.message).toContain("2 calls per hour");
    expect(a.gate.window("mock", 0)).toMatchObject({ calls: 2 });
  });

  it("holds the reserve line from the plan's real usage", async () => {
    const a = app({
      realProviders: true,
      claudeFakeScript: FAKE_CLAUDE,
      claudeFakeEnv: { FAKE_CLAUDE_WEEK_PCT: "84" },
    });
    const outcome = await new RoundRunner(a).run({ towers: ["mock", "claude"], staff: { claude: 1 } });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    // The reading is logged, with session, week and per-model windows.
    const read = eventsOfType(a.store.all(), "usage.plan_read");
    expect(read).toHaveLength(1);
    expect(read[0]?.payload).toMatchObject({ ok: true, session: { usedPct: 35 }, week: { usedPct: 84 } });
    expect(read[0]?.payload.models[0]?.label).toContain("Fable");
    // 84% is past the 80% reserve line, so the Claude tower sat out with a plain reason.
    expect(outcome.skipped[0]).toMatchObject({ towerId: "claude", code: "budget" });
    expect(outcome.skipped[0]?.reason).toContain("84%");
    expect(a.store.state.towers.claude?.status).toBe("budget_frozen");
  });

  it("reads the plan at most every ten minutes, and New round's figures don't wait for it", async () => {
    const a = app({ realProviders: true, claudeFakeScript: FAKE_CLAUDE });
    const id = a.config.towers.find((t) => t.id === "claude")?.providerId ?? "";
    const provider = a.providers.get(id) as ClaudeCliProvider;
    let asked = 0;
    let answer: (week: number) => void = () => undefined;
    provider.readPlanUsage = () => {
      asked += 1;
      return new Promise((resolve) => {
        answer = (week) =>
          resolve({
            ok: true,
            session: null,
            week: {
              label: "Current week (all models)",
              usedPct: week,
              resets: "Dec 26, 1am",
              resetsAt: null,
            },
            models: [],
            note: "",
          });
      });
    };
    const look = () => planRound(a, { towers: ["claude"] }, { look: true });
    // Claude's own program is still thinking, and the figures are there.
    expect("error" in (await look())).toBe(false);
    expect("error" in (await look())).toBe(false);
    expect(asked).toBe(1);
    answer(84);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(a.store.state.planUsage?.week?.usedPct).toBe(84);
    // Read a moment ago, it counts: past the line, Claude sits out, also of a round that starts.
    expect((await look()).skipped[0]).toMatchObject({ towerId: "claude", code: "budget" });
    expect((await planRound(a, { towers: ["claude"] })).skipped[0]).toMatchObject({ towerId: "claude" });
    expect(asked).toBe(1);
  });

  describe("a Claude tower its plan holds", () => {
    const reading = (week: number, session = 5) => ({
      ok: true,
      session: { label: "Current session", usedPct: session, resets: "3:59am", resetsAt: null },
      week: { label: "Current week (all models)", usedPct: week, resets: "Dec 26, 1am", resetsAt: null },
      models: [{ label: "Current week (Fable)", usedPct: 99, resets: "Dec 26, 1am", resetsAt: null }],
      note: "Read from the Claude CLI.",
    });
    const reads = (a: ReturnType<typeof app>) => eventsOfType(a.store.all(), "usage.plan_read").length;

    it("opens by itself when the week was set back, asks only while it is held, and logs only news", async () => {
      const clock = fixedClock(Date.UTC(2026, 11, 24, 5, 0, 0), 1000);
      const a = app({ clock, realProviders: true, claudeFakeScript: FAKE_CLAUDE });
      let week = 95;
      let asked = 0;
      const read = async () => {
        asked += 1;
        return reading(week);
      };
      expect(await a.gate.lookAtPlan(read)).toEqual([]);
      // Open: nobody is asked.
      expect(asked).toBe(0);
      a.gate.recordPlanUsage("claude", reading(95));
      a.gate.reportStatus("claude", "budget_frozen", "Your Claude plan is at 95% of its week.");
      const logged = reads(a);
      clock.advance(11 * 60_000);
      expect(await a.gate.lookAtPlan(read)).toEqual([]);
      expect(asked).toBe(1);
      expect(reads(a)).toBe(logged);
      // The owner's week is set back. Not asked again before its time, then opened.
      week = 0;
      clock.advance(60_000);
      expect(await a.gate.lookAtPlan(read)).toEqual([]);
      expect(asked).toBe(1);
      clock.advance(10 * 60_000);
      expect(await a.gate.lookAtPlan(read)).toEqual(["claude"]);
      expect(a.store.state.towers.claude?.status).toBe("open");
      expect(a.store.state.planUsage?.week?.usedPct).toBe(0);
    });

    it("lets go of the plan's own limit before its time only when the reading is well under it", async () => {
      const clock = fixedClock(Date.UTC(2026, 11, 24, 5, 0, 0), 1000);
      const a = app({ clock, realProviders: true, claudeFakeScript: FAKE_CLAUDE });
      a.gate.reportLimit(
        "claude",
        new ProviderError("usage_limit", "Your Claude plan's weekly limit is used up.", {
          limitKind: "week",
          status: "closed_week",
          resetsAt: clock.now() + 40 * 3_600_000,
        }),
      );
      expect(await a.gate.lookAtPlan(async () => reading(100))).toEqual([]);
      clock.advance(11 * 60_000);
      // One that can't be read changes nothing.
      expect(await a.gate.lookAtPlan(async () => ({ ...reading(0), ok: false }))).toEqual([]);
      expect(a.store.state.towers.claude?.status).toBe("closed_week");
      clock.advance(11 * 60_000);
      expect(await a.gate.lookAtPlan(async () => reading(3))).toEqual(["claude"]);
      expect(a.store.state.towers.claude?.status).toBe("open");
    });
  });

  it("falls back to its own accounting when the plan's usage can't be read, and says so", async () => {
    const a = app({
      realProviders: true,
      claudeFakeScript: FAKE_CLAUDE,
      claudeFakeEnv: { FAKE_CLAUDE_MODE: "usage_unreadable" },
    });
    const outcome = await new RoundRunner(a).run({ towers: ["mock", "claude"], staff: { claude: 1 } });
    // "usage_unreadable" only changes the /usage answer in the fake; model calls still fail over to minimal answers.
    expect(a.store.state.planUsage?.ok).toBe(false);
    expect(a.store.state.planUsage?.note).toContain("Plan usage unreadable");
    expect(outcome.ok).toBe(true);
  });

  it("runs local calls one at a time and batches them by model", async () => {
    const order: string[] = [];
    let running = 0;
    let peak = 0;
    const local: ModelProvider = {
      id: "ollama",
      family: "qwen",
      local: true,
      health: async () => ({ ok: true, status: "open", message: "", warnings: [] }),
      generate: async (req: GenerateRequest): Promise<GenerateResult> => {
        running += 1;
        peak = Math.max(peak, running);
        order.push(req.model);
        await new Promise((resolve) => setTimeout(resolve, 5));
        running -= 1;
        return {
          data: { ok: true },
          usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, reasoning: 0 },
          costUsd: null,
          equivCostUsd: null,
          durationMs: 5,
          model: req.model,
        };
      },
    };
    const a = app({ providers: [local] });
    const models = ["qwen", "gemma", "qwen", "gemma", "qwen", "gemma"];
    const results = await Promise.all(
      models.map((model, i) =>
        a.calls.callModel(
          spec(a, {
            towerId: "ollama",
            providerId: "ollama",
            model,
            cacheKey: [String(i)],
            actorId: `a${i}`,
          }),
        ),
      ),
    );
    expect(results.every((r) => r.ok)).toBe(true);
    expect(peak).toBe(1);
    // All of one model, then all of the other: the GPU never swaps mid-batch.
    expect(order).toEqual(["qwen", "qwen", "qwen", "gemma", "gemma", "gemma"]);
    const queued = eventsOfType(a.store.all(), "call.queued");
    expect(queued).toHaveLength(5);
    expect(queued.every((q) => q.payload.waitReason === "local_queue")).toBe(true);
  });

  it("makes calls wait out a per-minute rate limit and shows the tower as short-staffed", async () => {
    const clock = fixedClock(Date.UTC(2026, 10, 26, 12, 0, 0), 10);
    const sleeps: number[] = [];
    const a = app({
      clock,
      sleep: async (ms) => {
        sleeps.push(ms);
        clock.advance(ms);
      },
    });
    a.store.append({
      type: "settings.changed",
      actorId: "user",
      payload: { key: "tower.mock.limits", value: { requestsPerMinute: 2, concurrency: 4 } },
    });
    for (let i = 0; i < 3; i++) {
      expect((await a.calls.callModel(spec(a, { cacheKey: [String(i)] }))).ok).toBe(true);
    }
    expect(sleeps.length).toBeGreaterThan(0);
    const statuses = eventsOfType(a.store.all(), "tower.status_changed")
      .filter((e) => e.towerId === "mock")
      .map((e) => e.payload.status);
    expect(statuses).toEqual(["short_staffed", "open"]);
    expect(eventsOfType(a.store.all(), "call.queued")[0]?.payload.waitReason).toBe("rate_limit");
  });
});

describe("the call function", () => {
  it("validates the answer, retries once with the error appended, and records both tries", async () => {
    const prompts: string[] = [];
    let n = 0;
    const flaky: ModelProvider = {
      id: "mock",
      family: "mock",
      local: true,
      health: async () => ({ ok: true, status: "open", message: "", warnings: [] }),
      generate: async (req: GenerateRequest): Promise<GenerateResult> => {
        prompts.push(req.prompt);
        n += 1;
        return {
          data: n === 1 ? { ok: "yes please" } : { ok: true },
          usage: { input: 10, output: 5, cacheRead: 0, cacheWrite: 0, reasoning: 0 },
          costUsd: null,
          equivCostUsd: null,
          durationMs: 1,
          model: req.model,
        };
      },
    };
    const a = app({ providers: [flaky] });
    const result = await a.calls.callModel(spec(a));
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.attempts).toBe(2);
    expect(prompts).toHaveLength(2);
    expect(prompts[1]).toContain("Your last answer could not be used");
    expect(prompts[1]).toContain("ok");
    const events = a.store.all();
    const failed = eventsOfType(events, "call.failed");
    expect(failed).toHaveLength(1);
    expect(failed[0]?.payload).toMatchObject({ kind: "invalid_output", willRetry: true });
    // Both tries spent tokens, and both are counted.
    expect(a.gate.window("mock", 0).calls).toBe(2);
  });

  it("gives up on the item gracefully after a second bad answer, as an event", async () => {
    const bad: ModelProvider = {
      id: "mock",
      family: "mock",
      local: true,
      health: async () => ({ ok: true, status: "open", message: "", warnings: [] }),
      generate: async (req: GenerateRequest): Promise<GenerateResult> => ({
        data: "Certainly! Here is the JSON",
        usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, reasoning: 0 },
        costUsd: null,
        equivCostUsd: null,
        durationMs: 1,
        model: req.model,
      }),
    };
    const a = app({ providers: [bad] });
    const result = await a.calls.callModel(spec(a));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.kind).toBe("invalid_output");
    const failed = eventsOfType(a.store.all(), "call.failed");
    expect(failed.map((f) => f.payload.willRetry)).toEqual([true, false]);
    // The agent is shown as blocked, not left "thinking" for ever.
    expect(a.store.state.agents["test-pilot-tess"]?.activity.state).toBe("blocked");
    expect(Object.keys(a.store.state.calls)).toHaveLength(0);
  });

  it("survives invalid JSON inside a whole round", async () => {
    const a = app({ mock: { invalidEvery: 4 } });
    const outcome = await new RoundRunner(a).run({ towers: ["mock"] });
    expect(outcome.ok).toBe(true);
    const failed = eventsOfType(a.store.all(), "call.failed").filter(
      (f) => f.payload.kind === "invalid_output",
    );
    expect(failed.length).toBeGreaterThan(2);
    expect(eventsOfType(a.store.all(), "idea.scored").length).toBeGreaterThan(0);
  });

  it("survives provider errors inside a whole round", async () => {
    const a = app({ mock: { failEvery: 7 } });
    const outcome = await new RoundRunner(a).run({ towers: ["mock"] });
    expect(outcome.ok).toBe(true);
    expect(a.store.state.rounds["round-1"]?.status).toBe("finished");
  });

  it("serves a repeat call from the cache at no cost", async () => {
    const a = app();
    const first = await a.calls.callModel(spec(a));
    const second = await a.calls.callModel(spec(a));
    expect(first.ok && !first.cached).toBe(true);
    expect(second.ok && second.cached).toBe(true);
    expect(a.mock.callCount).toBe(1);
    const finished = eventsOfType(a.store.all(), "call.finished");
    expect(finished.map((f) => f.payload.cached)).toEqual([false, true]);
    expect(finished[1]?.payload.usage).toEqual({
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      reasoning: 0,
    });
    // A cached call is no delivery and no usage.
    expect(a.store.state.towers.mock?.totals).toMatchObject({ calls: 1, cachedCalls: 1 });
    expect(a.gate.window("mock", 0).calls).toBe(1);
  });

  it("keys the cache on provider, model, template, inputs and the extra key parts", async () => {
    const a = app();
    await a.calls.callModel(spec(a));
    await a.calls.callModel(spec(a, { prompt: "another prompt" }));
    await a.calls.callModel(spec(a, { template: "health@2" }));
    await a.calls.callModel(spec(a, { model: "mock-judge" }));
    await a.calls.callModel(spec(a, { cacheKey: ["round-2"] }));
    await a.calls.callModel(spec(a, { cacheKey: ["k", "sample-1"] }));
    expect(a.mock.callCount).toBe(6);
    await a.calls.callModel(spec(a, { cache: false }));
    expect(a.mock.callCount).toBe(7);
  });

  it("makes two model calls for an anchor graded in two rounds", async () => {
    const a = app({ seed: "anchors" });
    const runner = new RoundRunner(a);
    await runner.run({ towers: ["mock"] });
    await runner.run({ towers: ["mock"] });
    const events = a.store.all();
    const gradeCalls = (roundId: string) =>
      eventsOfType(events, "call.finished").filter(
        (e) => e.roundId === roundId && e.payload.purpose === "grade",
      );
    // The practice judge grades all ten anchors every round: same anchors, same judge, same wording.
    const judge1 = gradeCalls("round-1").filter((e) => e.actorId === "judge-mock");
    const judge2 = gradeCalls("round-2").filter((e) => e.actorId === "judge-mock");
    expect(judge1.length).toBeGreaterThan(0);
    expect(judge2.length).toBe(judge1.length);
    expect(judge2.every((e) => !e.payload.cached)).toBe(true);
    const anchorA01 = eventsOfType(events, "grade.given").filter(
      (e) =>
        e.actorId === "judge-mock" &&
        e.payload.target.kind === "anchor" &&
        e.payload.target.anchorId === "A01",
    );
    expect(anchorA01.map((e) => e.roundId)).toEqual(["round-1", "round-2"]);
    // No grading call in round 2 came from the cache.
    expect(gradeCalls("round-2").every((e) => !e.payload.cached)).toBe(true);
  });
});

describe("when a rolling day's cap has room again (decision 325)", () => {
  const H = 3_600_000;
  const DAY_MS = 24 * H;
  const now = 30 * H;
  // Calls at hours 7, 8, 9 and 20 (all inside the last day), 100 tokens each.
  const calls = [7, 8, 9, 20].map((h) => ({ ts: h * H, tokens: 100 }));

  it("is when enough of the oldest calls turn a day old, not a day from now", () => {
    // Cap 4, 4 used: one must age out, the oldest, at hour 7 + 24.
    expect(rollingBackAt(calls, { calls: 4 }, now)).toBe(7 * H + DAY_MS);
    // Cap 3: two must, so the second oldest's.
    expect(rollingBackAt(calls, { calls: 3 }, now)).toBe(8 * H + DAY_MS);
    // 400 tokens against a cap of 250: two calls' tokens must age out.
    expect(rollingBackAt(calls, { tokens: 250 }, now)).toBe(8 * H + DAY_MS);
    // Already under: now.
    expect(rollingBackAt(calls, { calls: 9 }, now)).toBe(now);
    // Nothing to read: a day from now, as before.
    expect(rollingBackAt([], { calls: 4 }, now)).toBe(now + DAY_MS);
  });
});
