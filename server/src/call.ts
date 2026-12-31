import { createHash } from "node:crypto";
import {
  ACTIVITY_FOR_PURPOSE,
  allowsPrivate,
  type CallFailureKind,
  type CallPurpose,
  type NewEvent,
  outputTokenCap,
  type RoundStep,
  type TokenUsage,
  toModelJsonSchema,
  type WorldState,
  ZERO_USAGE,
} from "@agent-city/shared";
import type { Statement } from "better-sqlite3";
import type { z } from "zod";
import { type Clock, type Sleep, sleepUnless } from "./clock";
import { type AppConfig, costAt } from "./config";
import type { Sqlite } from "./db";
import type { UsageGate } from "./gate";
import { effectiveDataUse } from "./privacy";
import { ClaudeCliProvider } from "./providers/claude-cli";
import { type ModelProvider, ProviderError } from "./providers/types";
import type { TranscriptStore } from "./transcripts";
import { CannotSave, troubleKind } from "./trouble";

/**
 * The one call function. Every model call in the app goes through
 * `callModel`: it emits the call events (which drive the pizza deliveries),
 * asks the usage gate, applies the timeout and the retry rule, validates the
 * answer with Zod, records usage and keeps the response cache. No other code
 * calls a provider's `generate`.
 */

export interface CallSpec<T> {
  towerId: string;
  /** The agent or judge making the call; null for system work. */
  actorId: string | null;
  providerId: string;
  model: string;
  purpose: CallPurpose;
  step: RoundStep | null;
  roundId: string | null;
  /** Prompt template id and version, e.g. "draft@1". Part of the cache key. */
  template: string;
  system: string;
  prompt: string;
  schema: z.ZodType<T>;
  /** Structured inputs: the mock answers from these. */
  input: unknown;
  /**
   * Extra cache-key parts. Round generation includes the round's seed, so new
   * rounds get new ideas. Calls that measure the graders (anchors, canaries,
   * held-out judges, lab runs) include the round or run id, and repeated
   * samples a `sampleIndex`, so they are never served from an earlier round.
   */
  cacheKey: string[];
  /** Set false to bypass the cache for this call. */
  cache?: boolean;
  temperature?: number;
  numCtx?: number;
  seed?: number;
  /** One-word answer from this list, with token probabilities where the provider has them. */
  oneWord?: readonly string[];
  timeoutMs?: number;
  /** A model being tried out (Settings, founding): its refusal does not stop the tower the call goes through. */
  trial?: boolean;
  /** A deterministic id; made from the round, purpose and actor when omitted. */
  callId?: string;
  signal?: AbortSignal;
}

export type CallResult<T> =
  | {
      ok: true;
      data: T;
      usage: TokenUsage;
      cached: boolean;
      callId: string;
      model: string;
      durationMs: number;
      attempts: number;
    }
  | {
      ok: false;
      kind: CallFailureKind;
      message: string;
      callId: string;
      /** The provider turned the model itself down: retired, unknown, or not for this key. */
      refused?: boolean;
    };

export interface CallDeps {
  config: AppConfig;
  clock: Clock;
  sleep: Sleep;
  sqlite: Sqlite;
  gate: UsageGate;
  /** The town as it is now, for what the owner may have changed since a round began. */
  state: () => WorldState;
  providers: Map<string, ModelProvider>;
  emit: (event: NewEvent) => void;
  /** Where each attempt's prompt and answer are kept for the Calls page (decision 280); none in some tests. */
  transcripts?: TranscriptStore;
  /**
   * Providers whose calls are answered from the response cache only: a miss fails, unsent. A
   * measure that judges stored drafts again uses it, so a changed prompt can't draft new ideas.
   */
  cacheOnlyProviders?: ReadonlySet<string>;
}

const DEFAULT_TIMEOUT_MS = 180_000;
/** A provider's rate limit that clears within this long is waited out, at most twice per call. */
const SHORT_RATE_WAIT_MS = 90_000;
const MAX_RATE_WAITS = 2;
/**
 * Waits before trying again after a service says it is briefly overloaded (a 5xx such as 503 "high
 * demand"), longer each time (decision 245). Seen on Gemini's free tier on 2026-12-16: an immediate
 * retry failed as often as the first try. These waits are not the one retry a bad answer gets.
 */
export const TRANSIENT_WAITS_MS = [10_000, 30_000] as const;

/**
 * Characters to a token in what a structured call sends, its JSON Schema included: 3.44 and 3.46 on
 * Groq's own count of two grading calls (2026-12-24). The form is about half of such a call.
 */
const CHARS_PER_TOKEN_SENT = 3.4;

function cacheKeyFor(spec: CallSpec<unknown>, jsonSchema: unknown): string {
  return createHash("sha256")
    .update(
      JSON.stringify([
        spec.providerId,
        spec.model,
        spec.template,
        spec.system,
        spec.prompt,
        jsonSchema,
        spec.temperature ?? null,
        spec.oneWord ?? null,
        spec.cacheKey,
      ]),
    )
    .digest("hex");
}

export class CallRunner {
  private readonly counters = new Map<string, number>();
  private readonly getCached: Statement<unknown[]>;
  private readonly putCached: Statement<unknown[]>;
  private readonly storedIds: Statement<unknown[]>;
  /** A reading of the Claude plan under way: calls that wait for it share the one. */
  private planRead: Promise<void> | null = null;

  constructor(private readonly deps: CallDeps) {
    this.storedIds = deps.sqlite.prepare<unknown[]>(
      "SELECT call_id FROM proj_calls WHERE call_id >= ? AND call_id < ?",
    );
    this.getCached = deps.sqlite.prepare<unknown[]>(
      "SELECT response, usage FROM response_cache WHERE key = ?",
    );
    this.putCached = deps.sqlite.prepare<unknown[]>(
      "INSERT OR REPLACE INTO response_cache (key, provider_id, model, purpose, template, response, usage, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    );
  }

  /**
   * A call id that depends only on what the call is, never on the order calls happen to finish in.
   * The count starts after the highest of the same kind already stored: calls outside a round
   * share one prefix in every process, and a measure carried on in a new process (the same run
   * name) once reused the ids of its earlier calls. The store keeps the first call of an id, so
   * the new calls never reached the gate's minute and Groq refused the burst that followed
   * (2026-12-16, `eval:rubric`). On a new world nothing is stored, so the ids are as they were.
   */
  private nextCallId(spec: CallSpec<unknown>): string {
    const base = `${spec.roundId ?? "none"}:${spec.purpose}:${spec.actorId ?? spec.towerId}`;
    if (!this.counters.has(base)) this.counters.set(base, this.highestStored(base));
    const n = (this.counters.get(base) ?? 0) + 1;
    this.counters.set(base, n);
    return `call:${base}:${n}`;
  }

  /** The highest number already stored after `call:<base>:`, or 0. */
  private highestStored(base: string): number {
    const prefix = `call:${base}:`;
    // Every id with the prefix sorts between it and the same text ending in ";", the next character.
    const rows = this.storedIds.all(prefix, `call:${base};`) as Array<{ call_id: string }>;
    let highest = 0;
    for (const { call_id } of rows) {
      // A call whose tries all failed is stored only as "<id>#1", "<id>#2": its number counts too.
      const n = Number(call_id.slice(prefix.length).split("#")[0]);
      if (Number.isInteger(n) && n > highest) highest = n;
    }
    return highest;
  }

  /**
   * The plan's real use, read again when the last reading is ten minutes old (free, and no model call).
   * It was read only as a round began, so a long round went on past the line the Usage page says rounds stop at.
   */
  async freshPlan(provider: ClaudeCliProvider, towerId: string): Promise<void> {
    if (!this.planRead && this.deps.gate.planReadDue(towerId))
      this.planRead = provider
        .readPlanUsage()
        .then((reading) => this.deps.gate.recordPlanUsage(towerId, reading))
        .finally(() => {
          this.planRead = null;
        });
    await this.planRead;
  }

  /** Whether this AI may be sent what belongs to a private round, as things stand now. */
  private mayRead(spec: CallSpec<unknown>): boolean {
    const state = this.deps.state();
    if (spec.roundId === null || state.rounds[spec.roundId]?.private !== true) return true;
    const tower = this.deps.gate.towerConfig(spec.towerId);
    return !tower || allowsPrivate(effectiveDataUse(state, tower));
  }

  async callModel<T>(spec: CallSpec<T>): Promise<CallResult<T>> {
    const { deps } = this;
    const callId = spec.callId ?? this.nextCallId(spec as CallSpec<unknown>);
    const envelope = { roundId: spec.roundId, actorId: spec.actorId, towerId: spec.towerId };
    const base = { callId, providerId: spec.providerId, model: spec.model, purpose: spec.purpose };
    const activity = ACTIVITY_FOR_PURPOSE[spec.purpose];
    const setActivity = (state: (typeof activity)["state"], label: string, id: string | null): void => {
      if (!spec.actorId) return;
      deps.emit({
        type: "agent.activity",
        ...envelope,
        payload: { state, step: spec.step, label, callId: id },
      });
    };
    const keep = (
      attempt: number,
      sent: string,
      answer: unknown,
      error: string | null,
      cached = false,
    ): void => {
      deps.transcripts?.record({
        callId,
        attempt,
        purpose: spec.purpose,
        template: spec.template,
        roundId: spec.roundId ?? null,
        system: spec.system,
        prompt: sent,
        answer: answer === undefined ? null : JSON.stringify(answer, null, 2),
        error,
        cached,
      });
    };
    let attemptNow = 1;
    let promptNow = spec.prompt;
    const fail = (kind: CallFailureKind, message: string, started = true, refused = false): CallResult<T> => {
      if (started) keep(attemptNow, promptNow, undefined, message);
      deps.emit({
        type: "call.failed",
        ...envelope,
        payload: { ...base, kind, message, willRetry: false, started, ...(refused ? { refused } : {}) },
      });
      setActivity("blocked", message.length > 80 ? `${message.slice(0, 77)}...` : message, null);
      return { ok: false, kind, message, callId, ...(refused ? { refused } : {}) };
    };

    const provider = deps.providers.get(spec.providerId);
    if (!provider) return fail("unavailable", `No provider is set up with the id ${spec.providerId}.`, false);

    const jsonSchema = toModelJsonSchema(spec.schema);
    // A guard against a runaway answer, taken from the form's own limits (research 68, fix 6).
    const maxOutputTokens = outputTokenCap(jsonSchema) ?? undefined;
    const formLength = JSON.stringify(jsonSchema).length;
    const useCache = spec.cache !== false;
    const key = cacheKeyFor(spec as CallSpec<unknown>, jsonSchema);

    // The response cache: a repeat call returns the stored result at no cost.
    if (useCache) {
      const row = this.getCached.get(key) as { response: string; usage: string } | undefined;
      if (row) {
        const parsed = spec.schema.safeParse(JSON.parse(row.response));
        if (parsed.success) {
          keep(1, spec.prompt, parsed.data, null, true);
          setActivity(activity.state, activity.label, callId);
          deps.emit({ type: "call.started", ...envelope, payload: { ...base, cached: true, attempt: 1 } });
          deps.emit({
            type: "call.finished",
            ...envelope,
            payload: {
              ...base,
              usage: ZERO_USAGE,
              costUsd: null,
              equivCostUsd: null,
              durationMs: 0,
              cached: true,
              attempts: 0,
            },
          });
          return {
            ok: true,
            data: parsed.data,
            usage: ZERO_USAGE,
            cached: true,
            callId,
            model: spec.model,
            durationMs: 0,
            attempts: 0,
          };
        }
      }
    }

    if (deps.cacheOnlyProviders?.has(spec.providerId))
      return fail(
        "unavailable",
        `No stored answer for this ${spec.purpose} call, and ${spec.providerId} is answered from the cache only in this run.`,
        false,
      );

    let prompt = spec.prompt;
    let lastError = "";
    let rateWaits = 0;
    let transientWaits = 0;
    const maxAttempts = 2;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      if (provider instanceof ClaudeCliProvider && provider.onPlan)
        await this.freshPlan(provider, spec.towerId);
      // Every attempt asks the gate, so a retry is counted like any other call.
      const decision = await deps.gate.acquire({
        towerId: spec.towerId,
        providerId: spec.providerId,
        model: spec.model,
        roundId: spec.roundId,
        signal: spec.signal,
        tokens: Math.ceil((spec.system.length + prompt.length + formLength) / CHARS_PER_TOKEN_SENT),
        onWait: (waitReason) => {
          deps.emit({ type: "call.queued", ...envelope, payload: { ...base, waitReason } });
          setActivity(
            "waiting",
            waitReason === "local_queue"
              ? "Waiting for the GPU"
              : waitReason === "rate_limit"
                ? "Waiting out a rate limit"
                : "Waiting for a free slot",
            callId,
          );
        },
      });
      // Let go of in the queue, as its round was stopped: that is no refusal, and no failure of the AI's.
      if (!decision.ok)
        return fail(spec.signal?.aborted ? "aborted" : decision.kind, decision.message, false);
      // Asked once more for every request: a round went on with an AI that may learn from it since the owner's last press (653).
      if (!this.mayRead(spec as CallSpec<unknown>)) {
        decision.release();
        return fail("aborted", "The question is private, and this AI may learn from it now.", false);
      }

      attemptNow = attempt;
      promptNow = prompt;
      try {
        setActivity(activity.state, activity.label, callId);
        deps.emit({ type: "call.started", ...envelope, payload: { ...base, cached: false, attempt } });
      } catch (err) {
        // The disk wouldn't take it. A slot kept here would hold up the tower's calls until a restart.
        decision.release();
        throw err;
      }
      const timeout = AbortSignal.timeout(spec.timeoutMs ?? DEFAULT_TIMEOUT_MS);
      const signal = spec.signal ? AbortSignal.any([spec.signal, timeout]) : timeout;
      const started = deps.clock.now();
      try {
        const result = await provider.generate(
          {
            model: spec.model,
            system: spec.system,
            prompt,
            jsonSchema,
            purpose: spec.purpose,
            input: spec.input,
            temperature: spec.temperature,
            numCtx: spec.numCtx,
            seed: spec.seed,
            oneWord: spec.oneWord,
            maxOutputTokens,
          },
          signal,
        );
        // An answer the provider threw away comes with no count: what was sent stands for it.
        const { input, output, reasoning, cacheWrite } = result.usage;
        decision.release(input + output + reasoning + cacheWrite || undefined);
        const parsed = spec.schema.safeParse(result.data);
        const at = new Date(deps.clock.now());
        // Free to the user (local, subscription): show what it would have cost on a paid API instead.
        const tableCost = costAt(
          deps.config.models[result.model] ?? deps.config.models[spec.model],
          result.usage,
          at,
        );
        // A paid tower whose provider reports no cost is charged at the table price, so its dollar caps bite.
        const paid = deps.gate.towerConfig(spec.towerId)?.policy === "api";
        const costUsd = result.costUsd ?? (paid ? tableCost : null);
        const equivCostUsd =
          costUsd === null ? (result.equivCostUsd ?? (provider.local ? null : tableCost)) : null;
        const durationMs =
          result.durationMs > 0 ? result.durationMs : Math.max(0, deps.clock.now() - started);

        if (!parsed.success) {
          // Validation failed: retry once with the error appended, then give up on this item.
          // An answer cut off at its output cap would be cut off again at the same cap: no retry.
          lastError = result.truncated
            ? `it ran past its limit of ${maxOutputTokens ?? "some"} tokens and was cut off`
            : summariseIssues(parsed.error);
          keep(attempt, prompt, result.data, `The answer didn't fit the form: ${lastError}`);
          const willRetry = attempt < maxAttempts && result.truncated !== true;
          // The tokens were spent either way: record them.
          deps.emit({
            type: "call.finished",
            ...envelope,
            payload: {
              ...base,
              callId: `${callId}#${attempt}`,
              model: result.model,
              usage: result.usage,
              costUsd,
              equivCostUsd,
              durationMs,
              cached: false,
              attempts: attempt,
              ...(result.timings ? { timings: result.timings } : {}),
            },
          });
          deps.emit({
            type: "call.failed",
            ...envelope,
            payload: {
              ...base,
              kind: "invalid_output",
              message: `The answer didn't fit the form: ${lastError}`,
              willRetry,
              // The last try reached the model: recorded as a failed call, so the Calls page says so.
              started: true,
            },
          });
          if (!willRetry) {
            setActivity("blocked", "Couldn't get a usable answer", null);
            return {
              ok: false,
              kind: "invalid_output",
              message: result.truncated
                ? `The model's answer ${lastError}.`
                : `The model's answer didn't fit the form twice. ${lastError}`,
              callId,
            };
          }
          prompt = `${spec.prompt}\n\nYour last answer could not be used: ${lastError}\nAnswer again as one JSON object that fits the schema exactly.`;
          continue;
        }

        keep(attempt, prompt, result.data, null);
        if (useCache) {
          this.putCached.run(
            key,
            spec.providerId,
            result.model,
            spec.purpose,
            spec.template,
            JSON.stringify(result.data),
            JSON.stringify(result.usage),
            deps.clock.now(),
          );
        }
        deps.emit({
          type: "call.finished",
          ...envelope,
          payload: {
            ...base,
            model: result.model,
            usage: result.usage,
            costUsd,
            equivCostUsd,
            durationMs,
            cached: false,
            attempts: attempt,
            ...(result.timings ? { timings: result.timings } : {}),
          },
        });
        return {
          ok: true,
          data: parsed.data,
          usage: result.usage,
          cached: false,
          callId,
          model: result.model,
          durationMs,
          attempts: attempt,
        };
      } catch (err) {
        // A call turned away by a limit took none of it.
        decision.release(err instanceof ProviderError && err.kind === "usage_limit" ? 0 : undefined);
        // The disk's trouble, not the tower's: it went on a working tower's sign as "maintenance" (2026-12-24).
        const trouble = troubleKind(err);
        if (trouble !== null) throw err instanceof CannotSave ? err : new CannotSave(trouble, err);
        // Stopped by the owner, whatever the provider made of its dropped connection: Gemini and Ollama
        // both called it "took too long", and it went on the model's record as a timeout (2026-12-23).
        if (spec.signal?.aborted) return fail("aborted", "The call was stopped before it answered.");
        const error =
          err instanceof ProviderError
            ? err
            : new ProviderError("provider_error", err instanceof Error ? err.message : String(err), {
                retryable: false,
              });
        const wait =
          error.kind === "usage_limit" && error.detail.limitKind === "rate" && error.detail.resetsAt
            ? error.detail.resetsAt - deps.clock.now()
            : null;
        if (wait !== null && wait <= SHORT_RATE_WAIT_MS && rateWaits < MAX_RATE_WAITS) {
          // Back in seconds: the tower is short-staffed for a moment, and the call waits its turn.
          rateWaits += 1;
          deps.gate.holdModel(spec.towerId, spec.model, deps.clock.now() + wait);
          deps.emit({
            type: "call.failed",
            ...envelope,
            payload: { ...base, kind: "usage_limit", message: error.message, willRetry: true },
          });
          deps.gate.reportStatus(spec.towerId, "short_staffed", error.message, error.detail.resetsAt ?? null);
          setActivity("waiting", "Waiting out a rate limit", callId);
          await sleepUnless(deps.sleep, Math.max(0, wait), spec.signal);
          deps.gate.endShortWait(spec.towerId);
          if (spec.signal?.aborted) return fail("aborted", "The call was cancelled while waiting.");
          // A wait is not the one retry a bad answer gets.
          attempt -= 1;
          continue;
        }
        if (error.kind === "usage_limit") {
          // The tower stops cleanly; the others finish.
          deps.gate.reportLimit(spec.towerId, error, spec.model);
          return fail("usage_limit", error.message);
        }
        if (error.kind === "unavailable") {
          // A model on trial that is turned down says nothing of the tower, which runs on another.
          if (!(spec.trial && error.detail.modelRefused))
            deps.gate.reportStatus(spec.towerId, error.detail.status ?? "maintenance", error.message);
          return fail("unavailable", error.message, true, error.detail.modelRefused === true);
        }
        if (error.kind === "aborted") return fail("aborted", error.message);
        const kind: CallFailureKind = error.kind === "timeout" ? "timeout" : "provider_error";
        const transientWait = TRANSIENT_WAITS_MS[transientWaits];
        if (kind === "provider_error" && error.detail.retryable === true && transientWait !== undefined) {
          transientWaits += 1;
          deps.emit({
            type: "call.failed",
            ...envelope,
            payload: { ...base, kind, message: error.message, willRetry: true },
          });
          setActivity("waiting", "Waiting for a busy service", callId);
          await sleepUnless(deps.sleep, transientWait, spec.signal);
          if (spec.signal?.aborted) return fail("aborted", "The call was cancelled while waiting.");
          attempt -= 1;
          continue;
        }
        const willRetry = attempt < maxAttempts && error.detail.retryable === true;
        if (!willRetry) {
          // One small call to try a model says nothing of the tower that runs on another: a bad answer to
          // "Found a tower" put a working tower down for maintenance (2026-12-23).
          if (kind === "provider_error" && !spec.trial) {
            deps.gate.reportStatus(spec.towerId, error.detail.status ?? "maintenance", error.message);
          }
          return fail(kind, error.message, true, error.detail.modelRefused === true);
        }
        deps.emit({
          type: "call.failed",
          ...envelope,
          payload: { ...base, kind, message: error.message, willRetry: true },
        });
      }
    }
    return fail("provider_error", lastError || "The call failed.");
  }
}

function summariseIssues(error: z.ZodError): string {
  return error.issues
    .slice(0, 4)
    .map((issue) => `${issue.path.join(".") || "answer"}: ${issue.message}`)
    .join("; ")
    .slice(0, 400);
}
