import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import {
  type LimitKind,
  type NewEvent,
  OWN_WAIT,
  type TowerStatus,
  type WaitReason,
  type WorldState,
  waitsItsTurn,
} from "@agent-city/shared";
import { z } from "zod";
import { type Clock, type Sleep, sleepUnless } from "./clock";
import { type AppConfig, limitsFor, type TowerConfig, type TowerLimits } from "./config";
import type { Sqlite } from "./db";
import type { PlanUsageReading } from "./providers/claude-cli";
import { ProviderError } from "./providers/types";
import { writeWhole } from "./wholefile";

/**
 * The usage gate. Every model call asks it first. It checks the tower's
 * limits and either lets the call through, makes it wait, or stops the tower
 * with a status sign and a plain reason.
 *
 * Real usage is tracked here, apart from play money, and never mixed.
 */

const DevUsageFile = z.object({
  cap: z.number().int(),
  sonnetCap: z.number().int(),
  used: z.number().int(),
  sonnetUsed: z.number().int(),
  /** Optional: a lower cap for the current build chunk (docs/decisions.md). */
  softCap: z.number().int().optional(),
  /** Calls to other cloud providers during the build, at most DEV_CAP_PER_CLOUD_PROVIDER each. */
  providers: z.record(z.string(), z.number().int()).optional(),
});
export type DevUsage = z.infer<typeof DevUsageFile> & { unreadable?: true };

/** A count that can't be read is not one that is used up. */
const DEV_COUNT_UNREADABLE =
  "The build's count of calls, data/dev-usage.json, can't be read, so no call is made. Put the file right, or delete it to play without it.";

/**
 * Real calls each paid cloud provider may take during the build. 50 until the first real run used
 * them up on Groq (2026-12-16); the owner raised it to 400 (decision 247). A free tower's calls are
 * counted but never stopped by it: the tower's own day cap, from the provider's free limits, already
 * guards them, and the allowance stopped the Grader lab twice (decision 293). Claude's own count is
 * separate.
 */
export const DEV_CAP_PER_CLOUD_PROVIDER = 400;

/**
 * The build-time cap on real Claude calls. While
 * `data/dev-usage.json` exists, every spawn of the real claude.exe is counted
 * there, retries included, and calls past either cap are refused. The README
 * tells the user to delete the file before playing.
 */
export class DevCap {
  constructor(private readonly file: string) {}

  static in(dataDir: string): DevCap {
    return new DevCap(path.join(dataDir, "dev-usage.json"));
  }

  read(): DevUsage | null {
    if (!existsSync(this.file)) return null;
    try {
      return DevUsageFile.parse(JSON.parse(readFileSync(this.file, "utf8")));
    } catch {
      // An unreadable counter must stop calls, not let them through uncounted.
      return { cap: 0, sonnetCap: 0, used: 0, sonnetUsed: 0, unreadable: true };
    }
  }

  private effectiveCap(usage: DevUsage): number {
    return usage.softCap === undefined ? usage.cap : Math.min(usage.cap, usage.softCap);
  }

  /** Why a call to this model would be refused, or null when there is room. */
  refusal(model: string): string | null {
    const usage = this.read();
    if (!usage) return null;
    if (usage.unreadable) return DEV_COUNT_UNREADABLE;
    const cap = this.effectiveCap(usage);
    if (usage.used >= cap) {
      return `The build's test allowance for Claude is used up (${usage.used} of ${cap} calls). Delete data/dev-usage.json to play without it.`;
    }
    if (/sonnet/i.test(model) && usage.sonnetUsed >= usage.sonnetCap) {
      return `The build's test allowance for Sonnet is used up (${usage.sonnetUsed} of ${usage.sonnetCap} calls).`;
    }
    if (/opus|fable/i.test(model)) return "Opus and Fable are never used from the app.";
    return null;
  }

  /** Count one spawn of the real executable. Throws when it would pass a cap. */
  countSpawn(model: string): void {
    const usage = this.read();
    if (!usage) return;
    const refusal = this.refusal(model);
    if (refusal) {
      throw new ProviderError("usage_limit", refusal, {
        limitKind: "dev_cap",
        resetsAt: null,
        status: "budget_frozen",
      });
    }
    usage.used += 1;
    if (/sonnet/i.test(model)) usage.sonnetUsed += 1;
    writeWhole(this.file, `${JSON.stringify(usage)}\n`);
  }

  /** Why a request to this cloud provider would be refused, or null when there is room. */
  cloudRefusal(providerId: string): string | null {
    const usage = this.read();
    if (!usage) return null;
    if (usage.unreadable) return DEV_COUNT_UNREADABLE;
    const used = usage.providers?.[providerId] ?? 0;
    return used >= DEV_CAP_PER_CLOUD_PROVIDER
      ? `The build's test allowance for ${providerId} is used up (${used} of ${DEV_CAP_PER_CLOUD_PROVIDER} calls). Delete data/dev-usage.json to play without it.`
      : null;
  }

  /** Count one real request to a cloud provider. Throws when it would pass the cap, unless the provider is free. */
  countCloud(providerId: string, free = false): void {
    const usage = this.read();
    // Never written over: the count in it may still be read by eye.
    if (!usage || (free && usage.unreadable)) return;
    const refusal = free ? null : this.cloudRefusal(providerId);
    if (refusal) {
      throw new ProviderError("usage_limit", refusal, {
        limitKind: "dev_cap",
        resetsAt: null,
        status: "budget_frozen",
      });
    }
    usage.providers = { ...usage.providers, [providerId]: (usage.providers?.[providerId] ?? 0) + 1 };
    writeWhole(this.file, `${JSON.stringify(usage)}\n`);
  }

  remaining(): {
    used: number;
    cap: number;
    sonnetUsed: number;
    sonnetCap: number;
    left: number;
    providers: Record<string, number>;
    providerCap: number;
  } | null {
    const usage = this.read();
    if (!usage) return null;
    const cap = this.effectiveCap(usage);
    return {
      used: usage.used,
      cap,
      sonnetUsed: usage.sonnetUsed,
      sonnetCap: usage.sonnetCap,
      left: Math.max(0, cap - usage.used),
      providers: usage.providers ?? {},
      providerCap: DEV_CAP_PER_CLOUD_PROVIDER,
    };
  }
}

export interface GateRequest {
  towerId: string;
  providerId: string;
  model: string;
  roundId: string | null;
  /** Called when the call has to wait, so the caller can emit `call.queued`. */
  onWait?: (reason: WaitReason) => void;
  signal?: AbortSignal;
  /** About how many tokens the call sends. A provider counts them as the call starts. */
  tokens?: number;
}

export type GateDecision =
  | {
      ok: true;
      /** Give the slot back, with the tokens the call took when that is known (0: refused at the door). */
      release: (tokens?: number) => void;
    }
  | {
      ok: false;
      kind: "gate_refused" | "usage_limit";
      limitKind: LimitKind;
      status: TowerStatus;
      message: string;
      resetsAt: number | null;
    };

interface Waiter {
  model: string;
  /** True: the slot is handed over (already counted in `running`). False: cancelled while queued. */
  resolve: (gotSlot: boolean) => void;
}

interface TowerRuntime {
  running: number;
  lastModel: string | null;
  waiters: Waiter[];
  /**
   * The last minute's calls, for per-minute rate limits: when each started, and its tokens. What it
   * sends counts from the start and what it took once it is over, so a call that failed counts too.
   */
  recentStarts: Array<{ at: number; tokens: number }>;
  /** Models the provider turned away for the minute, and when it said to come back. */
  held: Map<string, number>;
  paused: { until: number | null; kind: LimitKind; status: TowerStatus; message: string } | null;
  /** On a tower with fallback models: models whose day the provider says is used up, until when. */
  spent: Map<string, number | null>;
}

export interface GateDeps {
  config: AppConfig;
  clock: Clock;
  sleep: Sleep;
  sqlite: Sqlite;
  state: () => WorldState;
  emit: (event: NewEvent) => void;
  devCap: DevCap;
  realProvidersOff: boolean;
  /** Whether a provider runs on this machine. */
  isLocal: (providerId: string) => boolean;
  /** Whether a provider's calls count against the dev cap: the real Claude CLI, or a real cloud provider. */
  countsAgainstDevCap: (providerId: string) => "claude" | "cloud" | null;
}

/** The Claude plan's own limits, and how far under one a reading must be to say that it is over. */
const PLAN_LIMITS = new Set<LimitKind>(["session", "week", "model_week"]);
const PLAN_ROOM_PCT = 90;
/** Limits a provider reports. They hold until the reset time, or until the user reopens the tower. */
const PROVIDER_LIMITS = new Set<LimitKind>(["session", "week", "model_week", "rate", "day", "credit"]);

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/**
 * When a rolling day's cap has room again: the moment enough of the window's oldest calls turn a day
 * old to bring the count (or the tokens) under the cap. Not "a day from now": a tower that spent
 * its day this morning is back this morning tomorrow, not tonight (decision 325). `calls` oldest
 * first; with none (the count came from elsewhere), a day from now.
 */
export function rollingBackAt(
  calls: ReadonlyArray<{ ts: number; tokens: number }>,
  cap: { calls?: number; tokens?: number },
  now: number,
  span = DAY,
): number {
  if (calls.length === 0) return now + span;
  if (cap.calls !== undefined) {
    // Under the cap means calls.length - k < cap, so the k = length - cap + 1 oldest must age out.
    const k = calls.length - Math.max(0, cap.calls) + 1;
    if (k <= 0) return now;
    const last = calls[Math.min(k, calls.length) - 1] as { ts: number };
    return Math.max(now, last.ts + span);
  }
  if (cap.tokens !== undefined) {
    let total = calls.reduce((sum, c) => sum + c.tokens, 0);
    for (const c of calls) {
      total -= c.tokens;
      if (total < cap.tokens) return Math.max(now, c.ts + span);
    }
  }
  return now + span;
}
const WEEK = 7 * DAY;

export class UsageGate {
  private readonly towers = new Map<string, TowerRuntime>();
  private lastPlanRead = new Map<string, number>();

  constructor(private readonly deps: GateDeps) {}

  private runtime(towerId: string): TowerRuntime {
    let rt = this.towers.get(towerId);
    if (!rt) {
      rt = {
        running: 0,
        lastModel: null,
        waiters: [],
        recentStarts: [],
        held: new Map(),
        paused: null,
        spent: new Map(),
      };
      this.towers.set(towerId, rt);
      // A limit the provider reported before a restart still holds: pick it up from the log.
      const tower = this.deps.state().towers[towerId];
      const hit = tower?.limitHit;
      if (tower && hit && PROVIDER_LIMITS.has(hit.kind) && tower.status !== "open") {
        rt.paused = { until: hit.resetsAt, kind: hit.kind, status: tower.status, message: hit.message };
      }
    }
    return rt;
  }

  towerConfig(towerId: string): TowerConfig | undefined {
    return this.deps.config.towers.find((t) => t.id === towerId);
  }

  /** The tower's limits: policy defaults, then config, then what the user set. */
  limits(towerId: string): TowerLimits {
    const tower = this.towerConfig(towerId);
    if (!tower) return {};
    return limitsFor(this.deps.config, tower, this.deps.state().settings[`tower.${towerId}.limits`]);
  }

  /** Each call in a tower's window, oldest first: when it was made and its tokens. */
  private windowCalls(towerId: string, since: number, model?: string): Array<{ ts: number; tokens: number }> {
    const sql =
      "SELECT ts, COALESCE(tokens_total, 0) AS tokens FROM proj_calls WHERE tower_id = ? AND ts >= ? AND cached = 0";
    const calls = (
      model === undefined
        ? this.deps.sqlite.prepare(`${sql} ORDER BY ts`).all(towerId, since)
        : this.deps.sqlite.prepare(`${sql} AND model = ? ORDER BY ts`).all(towerId, since, model)
    ) as Array<{ ts: number; tokens: number }>;
    return [...calls, ...this.triedAgain(towerId, "ts >= ?", since, model)].sort((a, b) => a.ts - b.ts);
  }

  /**
   * Requests that failed and were sent again. They reached the provider, which counts them, but only the
   * last try is a row of its own: 16 went out on a limit of 4 while a service was down (2026-12-23). An
   * answer that didn't fit the form has a row for each try already.
   */
  private triedAgain(
    towerId: string,
    where: "ts >= ?" | "round_id = ?",
    value: number | string,
    model?: string,
  ): Array<{ ts: number; tokens: number }> {
    return (
      this.deps.sqlite
        .prepare(
          `SELECT ts, json_extract(payload, '$.model') AS model FROM events WHERE type = 'call.failed' AND tower_id = ? AND ${where} AND json_extract(payload, '$.willRetry') = 1 AND json_extract(payload, '$.kind') <> 'invalid_output'`,
        )
        .all(towerId, value) as Array<{ ts: number; model: string }>
    )
      .filter((t) => model === undefined || t.model === model)
      .map((t) => ({ ts: t.ts, tokens: 0 }));
  }

  /** Calls, tokens and cost for a tower since a time, from the SQL read model; for one model if given. */
  window(towerId: string, since: number, model?: string): { calls: number; tokens: number; costUsd: number } {
    const sql =
      "SELECT COUNT(*) AS calls, COALESCE(SUM(tokens_total), 0) AS tokens, COALESCE(SUM(cost_usd), 0) AS cost FROM proj_calls WHERE tower_id = ? AND ts >= ? AND cached = 0";
    const row = (
      model === undefined
        ? this.deps.sqlite.prepare(sql).get(towerId, since)
        : this.deps.sqlite.prepare(`${sql} AND model = ?`).get(towerId, since, model)
    ) as { calls: number; tokens: number; cost: number };
    const again = this.triedAgain(towerId, "ts >= ?", since, model).length;
    return { calls: row.calls + again, tokens: row.tokens, costUsd: row.cost };
  }

  /** Whether a tower's day limits count per model: it has models to fall back to. */
  /**
   * The last day's use of each of a tower's models, when its day is counted per model (a tower with
   * fallback models, as Groq and Gemini count them); null otherwise. For the Usage page.
   */
  dayByModel(towerId: string, now: number): Array<{ model: string; calls: number; tokens: number }> | null {
    if (!this.perModel(towerId)) return null;
    return this.modelsOf(towerId).map((model) => {
      const used = this.window(towerId, now - DAY, model);
      return { model, calls: used.calls, tokens: used.tokens };
    });
  }

  private perModel(towerId: string): boolean {
    return (this.towerConfig(towerId)?.fallbackModels.length ?? 0) > 0;
  }

  /** A tower's models in the order it tries them: its own, then its fallbacks. */
  private modelsOf(towerId: string): string[] {
    const tower = this.towerConfig(towerId);
    return tower ? [tower.model, ...tower.fallbackModels] : [];
  }

  /**
   * The first of `models` this tower could call now: not used up for the day by the provider's
   * word or by the gate's own count. Null when none is. Agents of a round are put on it.
   */
  modelWithRoom(towerId: string, providerId: string, models: readonly string[]): string | null {
    for (const model of models) if (this.precheck(towerId, providerId, model, null).ok) return model;
    return null;
  }

  roundWindow(towerId: string, roundId: string): { calls: number; tokens: number; costUsd: number } {
    const row = this.deps.sqlite
      .prepare(
        "SELECT COUNT(*) AS calls, COALESCE(SUM(tokens_total), 0) AS tokens, COALESCE(SUM(cost_usd), 0) AS cost FROM proj_calls WHERE tower_id = ? AND round_id = ? AND cached = 0",
      )
      .get(towerId, roundId) as { calls: number; tokens: number; cost: number };
    const again = this.triedAgain(towerId, "round_id = ?", roundId).length;
    return { calls: row.calls + again, tokens: row.tokens, costUsd: row.cost };
  }

  /** Stop a tower: emit the limit and the status sign once, and remember it. */
  private stop(
    towerId: string,
    kind: LimitKind,
    status: TowerStatus,
    message: string,
    resetsAt: number | null,
  ): void {
    const rt = this.runtime(towerId);
    const same = rt.paused && rt.paused.kind === kind && rt.paused.message === message;
    rt.paused = { until: resetsAt, kind, status, message };
    if (same) return;
    this.deps.emit({ type: "usage.limit_hit", towerId, payload: { kind, message, resetsAt } });
    const tower = this.deps.state().towers[towerId];
    if (!tower || tower.status !== status || tower.statusReason !== message) {
      this.deps.emit({
        type: "tower.status_changed",
        towerId,
        payload: { status, reason: message, backAt: resetsAt },
      });
    }
  }

  /**
   * A provider reported a limit (the CLI's messages, a 429, the mock's switch). On a tower with
   * fallback models, a day's limit parks only the model it was for, while another has room.
   */
  reportLimit(towerId: string, error: ProviderError, model?: string): void {
    const kind = error.detail.limitKind ?? "rate";
    if (model !== undefined && kind === "day" && this.perModel(towerId)) {
      const rt = this.runtime(towerId);
      rt.spent.set(model, error.detail.resetsAt ?? null);
      const others = this.modelsOf(towerId).filter((m) => m !== model);
      const tower = this.towerConfig(towerId);
      const next = tower ? this.modelWithRoom(towerId, tower.providerId, others) : null;
      if (tower && next !== null) {
        this.deps.emit({
          type: "usage.limit_hit",
          towerId,
          payload: {
            kind,
            message: `${model}: ${error.message}`,
            resetsAt: error.detail.resetsAt ?? null,
            model,
            next,
          },
        });
        return;
      }
    }
    this.stop(
      towerId,
      error.detail.limitKind ?? "rate",
      error.detail.status ?? "budget_frozen",
      error.message,
      error.detail.resetsAt ?? null,
    );
  }

  /**
   * The provider turned a call away and said when to come back. The calls queued behind it wait as
   * well: each used to be sent, was refused in its turn, and spent one of the two waits it has
   * (decision 560). The provider counts each model by itself, so its other models go on.
   */
  holdModel(towerId: string, model: string, until: number): void {
    const held = this.runtime(towerId).held;
    held.set(model, Math.max(until, held.get(model) ?? 0));
  }

  /** Mark a tower as down for a reason that isn't a usage limit. */
  reportStatus(towerId: string, status: TowerStatus, reason: string, backAt: number | null = null): void {
    const tower = this.deps.state().towers[towerId];
    if (tower && tower.status === status && tower.statusReason === reason) return;
    this.deps.emit({ type: "tower.status_changed", towerId, payload: { status, reason, backAt } });
  }

  /** It waits out one of its own limits, by the minute: said with the time, and never as trouble. */
  private reportOwnWait(towerId: string, backAt: number): void {
    const tower = this.deps.state().towers[towerId];
    // A stop, or the service's own word, says more. A time that hasn't passed yet still holds.
    if (!tower || (tower.status !== "open" && !waitsItsTurn(tower))) return;
    if (waitsItsTurn(tower) && (tower.backAt ?? 0) > this.deps.clock.now()) return;
    this.deps.emit({
      type: "tower.status_changed",
      towerId,
      payload: { status: "short_staffed", reason: OWN_WAIT, backAt, quiet: true },
    });
  }

  /**
   * A short wait is over. Take the "short-staffed" sign down, unless a longer limit closed the
   * tower while the call was waiting: that sign has to stay.
   */
  endShortWait(towerId: string): void {
    if (this.runtime(towerId).paused) return;
    const tower = this.deps.state().towers[towerId];
    if (tower?.status !== "short_staffed") return;
    if (waitsItsTurn(tower))
      this.deps.emit({
        type: "tower.status_changed",
        towerId,
        payload: { status: "open", reason: "", backAt: null, quiet: true },
      });
    else this.reportStatus(towerId, "open", "");
  }

  /** Reopen a tower: the user fixed the cause, or its reset time has passed. */
  reopen(towerId: string): void {
    const rt = this.runtime(towerId);
    const wasPaused = rt.paused !== null;
    rt.paused = null;
    const tower = this.deps.state().towers[towerId];
    if (wasPaused || tower?.limitHit) this.deps.emit({ type: "usage.limit_cleared", towerId, payload: {} });
    if (tower && tower.status !== "open") {
      this.deps.emit({
        type: "tower.status_changed",
        towerId,
        payload: { status: "open", reason: "", backAt: null },
      });
    }
  }

  /**
   * Take down every limit sign whose time has passed. A sign used to come down only when a round
   * next asked the tower for a call, and a restart forgot the app's own caps, so "Back at 11:27"
   * stayed up half a day after 11:27 (the owner, 2026-12-19). Run at start and every minute. A
   * tower whose cause hasn't gone (the provider's limit still holds, or the app's own cap is still
   * full) keeps its sign. Returns the towers reopened.
   */
  sweep(): string[] {
    const now = this.deps.clock.now();
    const reopened: string[] = [];
    for (const tower of Object.values(this.deps.state().towers)) {
      if (tower.status === "open" || tower.backAt === null || now < tower.backAt) continue;
      // A short wait's sign is the waiting call's to take down (`endShortWait`): it can outlast its
      // first time while calls queue behind a rate limit. With no call left to do it (the round was
      // over), "Back in 20 seconds" stood for eight minutes: past two, it comes down here.
      const waiting = Object.values(this.deps.state().calls).some((c) => c.towerId === tower.id);
      if (tower.status === "short_staffed" && (waiting || now < tower.backAt + 120_000)) continue;
      const config = this.towerConfig(tower.id);
      if (!config) continue;
      const rt = this.runtime(tower.id);
      if (rt.paused && rt.paused.until !== null && now < rt.paused.until) continue;
      if (rt.paused && rt.paused.until === null) continue;
      rt.paused = null;
      if (!this.modelsOf(tower.id).some((m) => this.precheck(tower.id, config.providerId, m, null).ok))
        continue;
      this.reopen(tower.id);
      reopened.push(tower.id);
    }
    return reopened;
  }

  /**
   * A tower the app's own caps stopped, whose cause has gone: the plan's new week, a line raised on
   * Usage, a round's own cap once the round is over. Its sign stood over a working tower (2026-12-23: "Budget frozen"
   * at 23% of the week, through a round of 18 calls). A limit the provider itself reported stays.
   */
  recheckCaps(): string[] {
    const state = this.deps.state();
    if (state.currentRoundId && state.rounds[state.currentRoundId]?.status === "running") return [];
    const reopened: string[] = [];
    for (const tower of Object.values(state.towers)) {
      if (tower.closed || tower.status !== "budget_frozen" || tower.backAt !== null) continue;
      const held = this.runtime(tower.id).paused?.kind ?? tower.limitHit?.kind;
      if (held && PROVIDER_LIMITS.has(held)) continue;
      const config = this.towerConfig(tower.id);
      if (!config) continue;
      if (!this.modelsOf(tower.id).some((m) => this.precheck(tower.id, config.providerId, m, null).ok))
        continue;
      if (this.deps.state().towers[tower.id]?.status !== "open") this.reopen(tower.id);
      reopened.push(tower.id);
    }
    return reopened;
  }

  /**
   * A tower on this computer that stopped because its program did, and answers again: opened by itself.
   * Usage said Ollama wasn't running while Settings said it was, for as long as nobody pressed a button
   * (three testers, 2026-12-22). Asked once a minute, and only of a stopped one; it costs nothing.
   */
  async lookAgain(health: (providerId: string) => Promise<{ ok: boolean } | null>): Promise<string[]> {
    const reopened: string[] = [];
    for (const tower of Object.values(this.deps.state().towers)) {
      if (tower.closed || !["power_cut", "maintenance"].includes(tower.status)) continue;
      if (!this.deps.isLocal(tower.providerId) || tower.providerId === "mock") continue;
      const now = await health(tower.providerId).catch(() => null);
      if (!now?.ok || this.deps.state().towers[tower.id]?.status === "open") continue;
      this.reopen(tower.id);
      reopened.push(tower.id);
    }
    return reopened;
  }

  /**
   * A tower the Claude plan holds is asked about again while it is shut: the plan's use was read only as a round was
   * planned, so after the owner's week had been set back to nothing the tower stood shut on the old 95% (2026-12-24).
   * Asked at the start and every ten minutes (`planReadEveryMinutes`), only of a tower that is held; it makes no model
   * call. A reading that says what the last one did leaves no event. Returns the towers opened.
   */
  async lookAtPlan(read: (providerId: string) => Promise<PlanUsageReading | null>): Promise<string[]> {
    const opened: string[] = [];
    for (const { id, providerId } of Object.values(this.deps.state().towers)) {
      const config = this.towerConfig(id);
      const held = (): boolean => {
        const tower = this.deps.state().towers[id];
        if (!config || !tower || tower.closed || config.policy !== "subscription") return false;
        const kind = this.runtime(id).paused?.kind ?? tower.limitHit?.kind;
        if (kind !== undefined && PLAN_LIMITS.has(kind) && tower.status !== "open") return true;
        const now = this.precheck(id, providerId, config.model, null);
        return !now.ok && "limitKind" in now && now.limitKind === "reserve";
      };
      if (!held() || !this.planReadDue(id)) continue;
      this.lastPlanRead.set(id, this.deps.clock.now());
      const reading = await read(providerId).catch(() => null);
      if (!reading?.ok || !held()) continue;
      const before = this.deps.state().planUsage;
      type Window = { usedPct: number; resets: string | null } | null;
      const use = (r: { session: Window; week: Window; models: Window[] }): string =>
        JSON.stringify([r.session, r.week, ...r.models].map((w) => [w?.usedPct, w?.resets]));
      if (!before?.ok || use(before) !== use(reading)) this.recordPlanUsage(id, reading);
      // The plan's own limit, over before its time: only a reading well under it says so.
      const kind = this.runtime(id).paused?.kind;
      const windows = [reading.session, reading.week, ...(kind === "model_week" ? reading.models : [])];
      if (
        kind !== undefined &&
        PLAN_LIMITS.has(kind) &&
        windows.every((w) => (w?.usedPct ?? 0) < PLAN_ROOM_PCT)
      )
        this.reopen(id);
      else if (!held()) this.recheckCaps();
      if (this.deps.state().towers[id]?.status === "open" && !held()) opened.push(id);
    }
    return opened;
  }

  isPaused(towerId: string): boolean {
    const rt = this.runtime(towerId);
    if (!rt.paused) return false;
    if (rt.paused.until !== null && this.deps.clock.now() >= rt.paused.until) {
      // The gate retries on its own after the reset time.
      this.reopen(towerId);
      return false;
    }
    return true;
  }

  /**
   * Would this tower be allowed to make a call right now? Used before a round
   * to skip a tower with a clear message instead of failing its first call.
   */
  precheck(
    towerId: string,
    providerId: string,
    model: string,
    roundId: string | null,
  ): GateDecision | { ok: true } {
    const refuse = (
      kind: "gate_refused" | "usage_limit",
      limitKind: LimitKind,
      status: TowerStatus,
      message: string,
      resetsAt: number | null = null,
    ): GateDecision => ({ ok: false, kind, limitKind, status, message, resetsAt });

    if (this.deps.realProvidersOff && !this.deps.isLocal(providerId)) {
      return refuse(
        "gate_refused",
        "own_cap",
        "budget_frozen",
        "Real providers are switched off for this run (AGENT_CITY_REAL_PROVIDERS=off).",
      );
    }
    const rt = this.runtime(towerId);
    // A model the provider said is used up for the day, on a tower with others to try.
    const spentUntil = rt.spent.get(model);
    if (spentUntil !== undefined) {
      if (spentUntil === null || spentUntil > this.deps.clock.now())
        return refuse(
          "usage_limit",
          "day",
          "on_break",
          `${model}'s free allowance for today is used up.`,
          spentUntil,
        );
      rt.spent.delete(model);
    }
    // A limit the provider reported holds until its reset time or until the user reopens the tower.
    if (rt.paused && PROVIDER_LIMITS.has(rt.paused.kind) && this.isPaused(towerId) && rt.paused) {
      return refuse("usage_limit", rt.paused.kind, rt.paused.status, rt.paused.message, rt.paused.until);
    }
    // The app's own caps are worked out afresh each time, so a tower reopens when the cause has gone.
    const result = this.evaluate(towerId, providerId, model, roundId, refuse);
    if (result.ok && rt.paused && !PROVIDER_LIMITS.has(rt.paused.kind)) this.reopen(towerId);
    return result;
  }

  private evaluate(
    towerId: string,
    providerId: string,
    model: string,
    roundId: string | null,
    refuse: (
      kind: "gate_refused" | "usage_limit",
      limitKind: LimitKind,
      status: TowerStatus,
      message: string,
      resetsAt?: number | null,
    ) => GateDecision,
  ): GateDecision | { ok: true } {
    const rt = this.runtime(towerId);
    const counted = this.deps.countsAgainstDevCap(providerId);
    if (counted !== null) {
      const refusal =
        counted === "claude" ? this.deps.devCap.refusal(model) : this.deps.devCap.cloudRefusal(providerId);
      if (refusal) return refuse("usage_limit", "dev_cap", "budget_frozen", refusal);
    }
    const limits = this.limits(towerId);
    const now = this.deps.clock.now();
    if (
      roundId &&
      (limits.callsPerRound !== undefined ||
        limits.tokensPerRound !== undefined ||
        limits.usdPerRound !== undefined)
    ) {
      const used = this.roundWindow(towerId, roundId);
      // Calls in flight count too, or a burst would slip past the cap.
      if (limits.callsPerRound !== undefined && used.calls + rt.running >= limits.callsPerRound) {
        return refuse(
          "usage_limit",
          "round_cap",
          "budget_frozen",
          `This tower's limit of ${limits.callsPerRound} calls per round is used up. Raise it on the Usage page, or let the round finish without it.`,
        );
      }
      if (limits.tokensPerRound !== undefined && used.tokens >= limits.tokensPerRound) {
        return refuse(
          "usage_limit",
          "round_cap",
          "budget_frozen",
          `This tower's limit of ${limits.tokensPerRound.toLocaleString("en-US")} tokens per round is used up.`,
        );
      }
      if (limits.usdPerRound !== undefined && used.costUsd >= limits.usdPerRound) {
        return refuse(
          "usage_limit",
          "round_cap",
          "budget_frozen",
          `This tower's limit of $${limits.usdPerRound.toFixed(2)} per round is used up.`,
        );
      }
    }
    if (limits.callsPerHour !== undefined) {
      const used = this.window(towerId, now - HOUR);
      if (used.calls + rt.running >= limits.callsPerHour) {
        return refuse(
          "usage_limit",
          "own_cap",
          "budget_frozen",
          `This tower's limit of ${limits.callsPerHour} calls per hour is used up.`,
          rollingBackAt(
            this.windowCalls(towerId, now - HOUR),
            { calls: limits.callsPerHour - rt.running },
            now,
            HOUR,
          ),
        );
      }
    }
    if (limits.callsPerWeek !== undefined) {
      const used = this.window(towerId, now - WEEK);
      if (used.calls + rt.running >= limits.callsPerWeek) {
        return refuse(
          "usage_limit",
          "own_cap",
          "budget_frozen",
          `This tower's limit of ${limits.callsPerWeek} calls per week is used up.`,
        );
      }
    }
    if (limits.usdPerDay !== undefined) {
      const used = this.window(towerId, now - DAY);
      if (used.costUsd >= limits.usdPerDay) {
        return refuse(
          "usage_limit",
          "own_cap",
          "budget_frozen",
          `This tower's limit of $${limits.usdPerDay.toFixed(2)} per day is used up.`,
        );
      }
    }
    // On a tower with fallback models, a day's limits are per model, as the provider counts them.
    const dayModel = this.perModel(towerId) ? model : undefined;
    if (limits.requestsPerDay !== undefined) {
      const used = this.window(towerId, now - DAY, dayModel);
      if (used.calls + rt.running >= limits.requestsPerDay) {
        return refuse(
          "usage_limit",
          "own_cap",
          "budget_frozen",
          `This tower's free allowance of ${limits.requestsPerDay} requests a day is used up.`,
          rollingBackAt(
            this.windowCalls(towerId, now - DAY, dayModel),
            { calls: limits.requestsPerDay - rt.running },
            now,
          ),
        );
      }
    }
    if (limits.tokensPerDay !== undefined) {
      const used = this.window(towerId, now - DAY, dayModel);
      if (used.tokens >= limits.tokensPerDay) {
        return refuse(
          "usage_limit",
          "own_cap",
          "budget_frozen",
          `This tower's free allowance of ${limits.tokensPerDay.toLocaleString("en-US")} tokens a day is used up.`,
          rollingBackAt(this.windowCalls(towerId, now - DAY, dayModel), { tokens: limits.tokensPerDay }, now),
        );
      }
    }
    // The reserve line: the plan's real usage, read from the CLI.
    const plan = this.deps.state().planUsage;
    const tower = this.towerConfig(towerId);
    if (tower?.policy === "subscription" && plan?.ok) {
      if (limits.pauseAtWeekPct !== undefined && plan.week && plan.week.usedPct >= limits.pauseAtWeekPct) {
        return refuse(
          "usage_limit",
          "reserve",
          "budget_frozen",
          `Your Claude plan is at ${plan.week.usedPct}% of its week. The reserve line is ${limits.pauseAtWeekPct}%, so the rest is kept for your own work.`,
        );
      }
      if (
        limits.pauseAtSessionPct !== undefined &&
        plan.session &&
        plan.session.usedPct >= limits.pauseAtSessionPct
      ) {
        return refuse(
          "usage_limit",
          "reserve",
          "budget_frozen",
          `Your Claude plan is at ${plan.session.usedPct}% of this session. The reserve line is ${limits.pauseAtSessionPct}%, so the rest is kept for your own work.`,
        );
      }
    }
    return { ok: true };
  }

  /**
   * Ask to make a call. Resolves when the call may start (after any wait in
   * the tower's queue), or with a refusal that has already been turned into
   * a tower status.
   */
  async acquire(req: GateRequest): Promise<GateDecision> {
    const check = this.precheck(req.towerId, req.providerId, req.model, req.roundId);
    if (!check.ok) {
      const refusal = check as Extract<GateDecision, { ok: false }>;
      // One model's day used up stops the tower only when none of its others has room.
      const another =
        refusal.kind === "usage_limit" &&
        this.perModel(req.towerId) &&
        this.modelWithRoom(
          req.towerId,
          req.providerId,
          this.modelsOf(req.towerId).filter((m) => m !== req.model),
        ) !== null;
      if (refusal.kind === "usage_limit" && !another) {
        this.stop(req.towerId, refusal.limitKind, refusal.status, refusal.message, refusal.resetsAt);
      }
      return refusal;
    }
    const rt = this.runtime(req.towerId);
    const limits = this.limits(req.towerId);
    const concurrency = limits.concurrency ?? 1;
    const tower = this.towerConfig(req.towerId);
    const cancelled = (): GateDecision => ({
      ok: false,
      kind: "gate_refused",
      limitKind: "rate",
      status: "short_staffed",
      message: "The call was cancelled while waiting.",
      resetsAt: null,
    });

    // A slot first. A freed slot is handed straight to the next waiter (`next` counts it), so no
    // call that arrives in between can take it: on a local tower that would load two models at once.
    const queued = rt.running >= concurrency;
    if (queued) {
      req.onWait?.(tower?.policy === "local" ? "local_queue" : "usage_gate");
      const gotSlot = await new Promise<boolean>((resolve) => {
        // A stopped round's calls leave the queue at once instead of each waiting its turn.
        const leave = (): void => {
          const index = rt.waiters.indexOf(waiter);
          if (index === -1) return;
          rt.waiters.splice(index, 1);
          resolve(false);
        };
        const waiter: Waiter = {
          model: req.model,
          // Off again with its slot: left on, it kept the call's whole prompt for as long as the signal lived,
          // and the server grew by megabytes a round (decision 586).
          resolve: (got) => {
            req.signal?.removeEventListener("abort", leave);
            resolve(got);
          },
        };
        rt.waiters.push(waiter);
        req.signal?.addEventListener("abort", leave, { once: true });
      });
      if (!gotSlot) return cancelled();
    } else {
      rt.running += 1;
    }
    const free = (): void => {
      rt.running -= 1;
      this.next(rt);
    };
    if (queued) {
      if (req.signal?.aborted) {
        free();
        return cancelled();
      }
      // Limits may have been used up while this call waited.
      const again = this.precheck(req.towerId, req.providerId, req.model, req.roundId);
      if (!again.ok) {
        const refusal = again as Extract<GateDecision, { ok: false }>;
        if (refusal.kind === "usage_limit") {
          this.stop(req.towerId, refusal.limitKind, refusal.status, refusal.message, refusal.resetsAt);
        }
        free();
        return refusal;
      }
    }

    // Per-minute limits, on requests and on tokens: wait for room, holding the slot, so a call that
    // queued for a slot is counted against the minute it really starts in. The tower shows
    // "short-staffed" meanwhile.
    if (
      limits.requestsPerMinute !== undefined ||
      limits.tokensPerMinute !== undefined ||
      rt.held.has(req.model)
    ) {
      let waited = false;
      // A token limit can only be waited out a minute at a time; give up on it after a few.
      let tokenWaits = 0;
      for (;;) {
        const now = this.deps.clock.now();
        // A start later than now is from before the clock was set back, and would hold a call for as long.
        rt.recentStarts = rt.recentStarts.filter((c) => c.at <= now && now - c.at < 60_000);
        const heldUntil = rt.held.get(req.model) ?? 0;
        // Two minutes at the most: the clock may have been set back since.
        const isHeld = heldUntil > now && heldUntil - now <= 120_000;
        if (!isHeld) rt.held.delete(req.model);
        const requestsFull =
          limits.requestsPerMinute !== undefined && rt.recentStarts.length >= limits.requestsPerMinute;
        // The minute's tokens, with room for one more call: the average of the minute's, or what this
        // one sends if that is more. A provider counts the call about to start, so starting at 6,000
        // of 6,400 with a 3,500-token call is refused (2026-12-16, Groq). The log knows a call's tokens
        // only when it was answered; one that failed took its share as well, and the next was sent
        // straight after it and refused (decision 560). So the gate keeps its own count beside the log's.
        const minute = limits.tokensPerMinute !== undefined ? this.window(req.towerId, now - 60_000) : null;
        const used = Math.max(
          minute?.tokens ?? 0,
          rt.recentStarts.reduce((sum, c) => sum + c.tokens, 0),
        );
        const average = used / Math.max(1, minute?.calls ?? 0, rt.recentStarts.length);
        const tokensFull =
          !requestsFull &&
          limits.tokensPerMinute !== undefined &&
          tokenWaits < 12 &&
          used > 0 &&
          used + Math.max(average, req.tokens ?? 0) > limits.tokensPerMinute;
        if (!isHeld && !requestsFull && !tokensFull) break;
        // When there may be room: the provider's own time, a minute after the oldest call, or a look in 5 s.
        const back = isHeld
          ? heldUntil
          : requestsFull
            ? (rt.recentStarts[0]?.at ?? now) + 60_000
            : now + 5_000;
        if (tokensFull && !isHeld) tokenWaits += 1;
        if (!waited) req.onWait?.("rate_limit");
        waited = true;
        // Held to the service's own word, it had turned one down; else nothing went wrong, and it isn't said as if (8).
        if (isHeld)
          this.reportStatus(
            req.towerId,
            "short_staffed",
            "Rate limited by the service. Back in a moment.",
            back,
          );
        else this.reportOwnWait(req.towerId, Math.max(back, (rt.recentStarts[0]?.at ?? now) + 60_000));
        await sleepUnless(this.deps.sleep, Math.max(50, back - now), req.signal);
        if (req.signal?.aborted) {
          if (waited) this.endShortWait(req.towerId);
          free();
          return cancelled();
        }
      }
      if (waited) this.endShortWait(req.towerId);
    }

    rt.lastModel = req.model;
    const started = { at: this.deps.clock.now(), tokens: req.tokens ?? 0 };
    rt.recentStarts.push(started);
    let released = false;
    return {
      ok: true,
      release: (tokens) => {
        if (released) return;
        released = true;
        if (tokens !== undefined) started.tokens = tokens;
        free();
      },
    };
  }

  /**
   * Hand a freed slot to the next waiter, counted in `running` before it wakes. Local towers batch
   * by model: a waiter for the model that is already loaded goes first, so 8 GB never swaps models
   * mid-step.
   */
  private next(rt: TowerRuntime): void {
    if (rt.waiters.length === 0) return;
    let index = rt.waiters.findIndex((w) => w.model === rt.lastModel);
    if (index === -1) index = 0;
    const [waiter] = rt.waiters.splice(index, 1);
    if (!waiter) return;
    rt.running += 1;
    waiter.resolve(true);
  }

  /** Whether the plan's real usage is due for another read: every ten minutes. */
  planReadDue(towerId: string): boolean {
    const every = (this.limits(towerId).planReadEveryMinutes ?? 10) * 60_000;
    const last = this.lastPlanRead.get(towerId);
    return last === undefined || this.deps.clock.now() - last >= every;
  }

  /** Record a reading of the plan's real usage. It is logged, and never counts against the dev cap. */
  recordPlanUsage(towerId: string, reading: PlanUsageReading): void {
    this.lastPlanRead.set(towerId, this.deps.clock.now());
    const strip = (w: PlanUsageReading["session"]) =>
      w ? { label: w.label, usedPct: w.usedPct, resets: w.resets } : null;
    this.deps.emit({
      type: "usage.plan_read",
      towerId,
      payload: {
        ok: reading.ok,
        session: strip(reading.session),
        week: strip(reading.week),
        models: reading.models.map((m) => ({ label: m.label, usedPct: m.usedPct, resets: m.resets })),
        note: reading.note,
      },
    });
  }
}
