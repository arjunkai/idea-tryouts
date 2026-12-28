import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { CAST, feedFor, type IdeaState } from "@agent-city/shared";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { buildServer } from "../api/server";
import { TRANSIENT_WAITS_MS } from "../call";
import { fixedClock } from "../clock";
import { loadConfig } from "../config";
import { usableSideJudges } from "../evidence/judges";
import { DEV_CAP_PER_CLOUD_PROVIDER, DevCap, UsageGate } from "../gate";
import { planRound, RoundRunner } from "../round/run";
import {
  FAKE_CLOUD_KEYS,
  type FakeCloudOptions,
  fakeCloud,
  hirePaidStaff,
  jsonResponse,
  PAID,
  PAID_KEYS,
  withPaidTower,
} from "../testing/fake-cloud";
import { eventsOfType, type TestApp, testApp } from "../testing/harness";
import {
  type CloudFailure,
  CloudProvider,
  extractJson,
  fillAddress,
  isDailyLimit,
  mapCloudFailure,
  modelNamed,
  nextDailyReset,
  parseDuration,
  redactKeys,
  retryDelayMs,
  shouldStepDown,
  unwrapJsonString,
} from "./cloud";
import { ProviderError } from "./types";

/**
 * The cloud providers, against scripted responses. No test reaches the
 * network: the fake fetch answers in each provider's wire shape, written from
 * its API docs.
 */

const config = loadConfig();
// The same config with a made-up paid tower added: the real one has no paid cloud tower, and what
// the app does for one (a table price, JSON asked for in the prompt, dollar caps) is tested on it.
const paid = withPaidTower(config);
const PAID_TOO = { ...FAKE_CLOUD_KEYS, ...PAID_KEYS };
const apps: TestApp[] = [];
afterEach(async () => {
  while (apps.length > 0) await apps.pop()?.dispose();
});

/** A world where the named cloud towers have keys and talk to the fake. */
function cloudApp(
  keys: Record<string, string> = FAKE_CLOUD_KEYS,
  fake: FakeCloudOptions = {},
  options: Parameters<typeof testApp>[0] = {},
) {
  const cloud = fakeCloud(fake);
  const a = testApp({ realProviders: true, cloudKeys: keys, cloudFetch: cloud.fetch, ...options });
  apps.push(a);
  return { a, cloud };
}

const NOW = Date.UTC(2026, 10, 27, 20, 0, 0);
const failure = (
  status: number | null,
  body: unknown = "",
  headers: Record<string, string> = {},
): CloudFailure => ({
  status,
  headers,
  body: typeof body === "string" ? body : JSON.stringify(body),
  message: "request failed",
});
const cfg = (id: string) => paid.cloud[id] as NonNullable<(typeof paid.cloud)[string]>;

describe("cloud provider config", () => {
  it("names an operator, official docs, a key variable and a data-use label for every entry", () => {
    const ids = Object.keys(config.cloud);
    for (const id of [
      "gemini",
      "groq",
      "openrouter",
      "nvidia",
      "cloudflare",
      "cohere",
      "openai",
      "xai",
      "mistral",
      "anthropic-api",
    ])
      expect(ids, id).toContain(id);
    // Taken out by the review of 2026-12-21 (decision 480): not proven or not reputable enough.
    for (const id of [
      "upstage",
      "deepseek",
      "qwen",
      "kimi",
      "mimo",
      "minimax",
      "sarvam",
      "publicai",
      "longcat",
    ])
      expect(ids, id).not.toContain(id);
    for (const entry of Object.values(config.cloud)) {
      expect(entry.operator.length, entry.id).toBeGreaterThan(1);
      expect(entry.docs, entry.id).toMatch(/^https:\/\//);
      expect(entry.keyEnv[0], entry.id).toMatch(/^[A-Z0-9_]+$/);
      expect(["local", "no training", "may train", "trial terms"], entry.id).toContain(entry.dataUse);
      expect(entry.dataUseNote.length, entry.id).toBeGreaterThan(10);
    }
    // "No training" only where the provider's own terms were read to say so (research 95);
    // nothing unread gets a kinder label.
    expect(
      Object.values(config.cloud)
        .filter((c) => c.dataUse === "no training")
        .map((c) => c.id),
    ).toEqual(["groq", "cloudflare", "openai", "xai", "anthropic-api"]);
    for (const entry of Object.values(config.cloud))
      expect((entry.checked ?? "") >= "2026-12-21", entry.id).toBe(true);
    // The shutting-down provider is not on file at all, and the tests' stand-in is in no file.
    expect(ids).not.toContain("inception");
    expect(ids).not.toContain(PAID.provider);
  });

  it("gives every cloud tower a provider, a pinned model with a family, and a cast", () => {
    // Enabled ones: a disabled entry only hosts a back-room judge for the measures (decision 316).
    const towers = config.towers.filter((t) => config.cloud[t.providerId] && t.enabled);
    expect(towers.map((t) => t.id).sort()).toEqual(["gemini", "groq", "nvidia", "openrouter"]);
    for (const tower of towers) {
      expect(config.cloud[tower.providerId]?.role, tower.id).toBe("tower");
      expect(config.models[tower.model]?.family, tower.id).toBe(tower.family);
      expect(config.models[tower.model]?.checked, tower.id).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(tower.dataUse, tower.id).toBe(config.cloud[tower.providerId]?.dataUse);
      const cast = CAST.find((c) => c.towerId === tower.id);
      expect(
        cast?.members.filter((m) => m.role === "head"),
        tower.id,
      ).toHaveLength(1);
      expect(cast?.members, tower.id).toHaveLength(4);
    }
    // Only Groq may see a private brief: its services agreement forbids training on what it is sent
    // (research 95, decision 480). Every other cloud tower may train or is on trial terms.
    expect(
      towers.filter((t) => t.dataUse === "local" || t.dataUse === "no training").map((t) => t.id),
    ).toEqual(["groq"]);
    // Every judge's model is on file.
    for (const judge of [...config.judges, ...config.heldoutJudges, ...config.headToHeadJudges])
      expect(config.models[judge.model], judge.id).toBeDefined();
    // No unmeasured cloud judge fills a checklist: since decision 269 a cloud checker may be listed
    // for the Grader lab to measure, and `usableSideJudges` keeps it to the lab until then (tested
    // in judges.test.ts). Only NVIDIA's is listed; adding another is a decision.
    expect(config.evidenceJudges.filter((j) => config.cloud[j.providerId]).map((j) => j.id)).toEqual([
      "ev-nvidia",
    ]);
    // NVIDIA judges nothing that counts: no jury seat, no held-out seat.
    for (const list of [config.judges, config.heldoutJudges])
      expect(list.some((j) => j.providerId === "nvidia")).toBe(false);
  });
});

describe("reading a provider's rate-limit answer", () => {
  it("parses the durations providers write", () => {
    expect(parseDuration("2m59.56s")).toBe(179_560);
    expect(parseDuration("7.66s")).toBe(7660);
    expect(parseDuration("250ms")).toBe(250);
    expect(parseDuration("1h2m")).toBe(3_720_000);
    expect(parseDuration("60")).toBe(60_000);
    expect(parseDuration("soon")).toBeNull();
  });

  it("knows when a daily allowance comes back", () => {
    expect(nextDailyReset("utc_midnight", NOW)).toBe(Date.UTC(2026, 10, 28));
    // 20:00 UTC on 27 November is noon in Los Angeles (UTC-8): midnight there is 08:00 UTC.
    expect(nextDailyReset("pacific_midnight", NOW)).toBe(Date.UTC(2026, 10, 28, 8));
    // In July Los Angeles is on UTC-7.
    expect(nextDailyReset("pacific_midnight", Date.UTC(2026, 6, 1, 20))).toBe(Date.UTC(2026, 6, 2, 7));
    expect(nextDailyReset("rolling", NOW)).toBeNull();
  });

  it("Groq: a tokens-per-minute hit is short-staffed with the time from retry-after", () => {
    const hit = failure(
      429,
      { error: { message: "Rate limit reached on tokens per minute (TPM): Limit 8000", type: "tokens" } },
      {
        "retry-after": "7",
        "x-ratelimit-remaining-requests": "998",
        "x-ratelimit-reset-requests": "1m26.4s",
        "x-ratelimit-remaining-tokens": "0",
        "x-ratelimit-reset-tokens": "7.66s",
      },
    );
    expect(isDailyLimit(hit)).toBe(false);
    const error = mapCloudFailure(cfg("groq"), hit, NOW);
    expect(error.kind).toBe("usage_limit");
    expect(error.detail).toMatchObject({ limitKind: "rate", status: "short_staffed", resetsAt: NOW + 7000 });
    expect(error.message).toContain("Back in 7 seconds");
    // Without retry-after, the reset header of the limit that is used up says when.
    expect(retryDelayMs({ ...hit, headers: { ...hit.headers, "retry-after": "" } }, NOW)).toBe(7660);
  });

  it("Groq: no requests left for the day closes the tower until the provider's time", () => {
    const hit = failure(
      429,
      { error: { message: "Rate limit reached", type: "requests" } },
      { "retry-after": "5400", "x-ratelimit-remaining-requests": "0", "x-ratelimit-reset-requests": "1h30m" },
    );
    const error = mapCloudFailure(cfg("groq"), hit, NOW);
    expect(error.detail).toMatchObject({ limitKind: "day", status: "on_break", resetsAt: NOW + 5_400_000 });
  });

  it("reads 'no requests left' as a daily limit for Groq only", () => {
    // Other OpenAI-style hosts use the same header for a per-minute window.
    const hit = failure(
      429,
      { error: { message: "Too many requests" } },
      { "x-ratelimit-remaining-requests": "0", "x-ratelimit-reset-requests": "2s" },
    );
    expect(mapCloudFailure(cfg("nvidia"), hit, NOW).detail).toMatchObject({
      limitKind: "rate",
      status: "short_staffed",
      resetsAt: NOW + 2000,
    });
    expect(mapCloudFailure(cfg("groq"), hit, NOW).detail).toMatchObject({
      limitKind: "day",
      status: "on_break",
    });
  });

  it("OpenRouter: the free daily allowance is back at midnight UTC; a burst limit in a minute", () => {
    const body = {
      error: {
        code: 429,
        message: "Rate limit exceeded",
        metadata: { error_type: "rate_limit_exceeded", provider_code: "rate_limited" },
      },
    };
    const midnight = Date.UTC(2026, 10, 28);
    const daily = mapCloudFailure(
      cfg("openrouter"),
      failure(429, body, { "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(midnight) }),
      NOW,
    );
    expect(daily.detail).toMatchObject({ limitKind: "day", status: "on_break", resetsAt: midnight });
    expect(daily.message).toContain("00:00 UTC");
    const burst = mapCloudFailure(cfg("openrouter"), failure(429, body, { "retry-after": "60" }), NOW);
    expect(burst.detail).toMatchObject({
      limitKind: "rate",
      status: "short_staffed",
      resetsAt: NOW + 60_000,
    });
    // No credit: also what a free model answers on a negative balance.
    const broke = mapCloudFailure(
      cfg("openrouter"),
      failure(402, { error: { message: "Insufficient credits" } }),
      NOW,
    );
    expect(broke.detail).toMatchObject({ limitKind: "credit", status: "budget_frozen", resetsAt: null });
  });

  it("Gemini: a per-day quota waits for midnight Pacific, a per-minute one for the delay given", () => {
    const quota = (quotaId: string, retryDelay: string) => ({
      error: {
        code: 429,
        status: "RESOURCE_EXHAUSTED",
        message: "You exceeded your current quota.",
        details: [
          {
            "@type": "type.googleapis.com/google.rpc.QuotaFailure",
            violations: [{ quotaId, quotaValue: "250" }],
          },
          { "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay },
        ],
      },
    });
    const day = mapCloudFailure(
      cfg("gemini"),
      failure(429, quota("GenerateRequestsPerDayPerProjectPerModel-FreeTier", "1s")),
      NOW,
    );
    expect(day.detail).toMatchObject({
      limitKind: "day",
      status: "on_break",
      resetsAt: Date.UTC(2026, 10, 28, 8),
    });
    const minute = mapCloudFailure(
      cfg("gemini"),
      failure(429, quota("GenerateRequestsPerMinutePerProjectPerModel-FreeTier", "34s")),
      NOW,
    );
    expect(minute.detail).toMatchObject({
      limitKind: "rate",
      status: "short_staffed",
      resetsAt: NOW + 34_000,
    });
  });

  it("a wait given in the body as retry_after, and an empty allowance answered with 402 or 403", () => {
    const hit = failure(429, {
      error: { code: "rate_limit_exceeded", message: "Request rate limit exceeded", retry_after: 60 },
    });
    expect(mapCloudFailure(cfg(PAID.provider), hit, NOW).detail).toMatchObject({
      limitKind: "rate",
      resetsAt: NOW + 60_000,
    });
    for (const status of [402, 403]) {
      const empty = mapCloudFailure(
        cfg(PAID.provider),
        failure(status, { error: { code: "insufficient_quota", message: "Insufficient token quota" } }),
        NOW,
      );
      expect(empty.detail, String(status)).toMatchObject({ limitKind: "credit", status: "budget_frozen" });
    }
  });

  it("maps a refused key, a retired model, an outage and no network to the right sign", () => {
    // NVIDIA answers a bad key in plain text, not JSON.
    const key = mapCloudFailure(cfg("nvidia"), failure(401, "Unauthorized access"), NOW);
    expect(key.kind).toBe("unavailable");
    expect(key.detail.status).toBe("for_lease");
    expect(key.message).toContain("Settings");
    const gone = mapCloudFailure(
      cfg("groq"),
      failure(404, { error: { message: "model not found" } }),
      NOW,
      "x/y",
    );
    expect(gone.kind).toBe("unavailable");
    expect(gone.detail.status).toBe("maintenance");
    expect(gone.message).toContain("x/y");
    const down = mapCloudFailure(cfg("gemini"), failure(503, { error: { message: "overloaded" } }), NOW);
    expect(down).toMatchObject({
      kind: "provider_error",
      detail: { status: "maintenance", retryable: true },
    });
    const offline = mapCloudFailure(cfg("gemini"), failure(null), NOW);
    expect(offline).toMatchObject({ kind: "provider_error", detail: { retryable: true } });
    const bad = mapCloudFailure(cfg("groq"), failure(400, { error: { message: "bad request" } }), NOW);
    expect(bad).toMatchObject({ kind: "provider_error", detail: { retryable: false, modelRefused: false } });
  });

  it("marks a refusal of the model itself, so the status line offers another model (decision 395)", () => {
    const gone = mapCloudFailure(cfg("groq"), failure(404, { error: { message: "model not found" } }), NOW);
    expect(gone).toMatchObject({ kind: "unavailable", detail: { modelRefused: true } });
    const retired = failure(400, { error: { message: "The model llama-3.1-70b has been decommissioned" } });
    expect(modelNamed(retired)).toBe(true);
    expect(mapCloudFailure(cfg("groq"), retired, NOW)).toMatchObject({ detail: { modelRefused: true } });
    expect(modelNamed(failure(400, { error: { message: "context length exceeded" } }))).toBe(false);
    // The review's cases: an ordinary 400 with the usual type, a context limit naming the model, and a
    // failed generation that quotes an idea's "business model".
    expect(
      modelNamed(
        failure(400, {
          error: {
            message: "This model's maximum context length is 8192 tokens.",
            type: "invalid_request_error",
          },
        }),
      ),
    ).toBe(false);
    expect(
      modelNamed(
        failure(400, {
          error: {
            message: "Failed to validate JSON.",
            type: "invalid_request_error",
            code: "json_validate_failed",
            failed_generation: "a new business model for invalid parking tickets",
          },
        }),
      ),
    ).toBe(false);
    expect(modelNamed(failure(404, { error: { message: "x", code: "model_not_found" } }))).toBe(true);
    // A busy service is no refusal, whatever it says.
    expect(
      mapCloudFailure(cfg("groq"), failure(503, { error: { message: "model overloaded" } }), NOW),
    ).toMatchObject({
      detail: { modelRefused: false },
    });
  });

  it("steps down only for a refusal the next way of asking could fix", () => {
    expect(shouldStepDown(failure(422, { detail: "Extra inputs are not permitted: response_format" }))).toBe(
      true,
    );
    expect(shouldStepDown(failure(400, { error: { message: "json_schema is not supported" } }))).toBe(true);
    expect(shouldStepDown(failure(400, { error: { message: "context length exceeded" } }))).toBe(false);
    expect(
      shouldStepDown(failure(404, { error: { message: "No endpoints found that support json_schema" } })),
    ).toBe(true);
    expect(shouldStepDown(failure(404, { error: { message: "model not found" } }))).toBe(false);
    expect(shouldStepDown(failure(429))).toBe(false);
    expect(extractJson('```json\n{"a": 1}\n```')).toEqual({ a: 1 });
    expect(extractJson('Here you go: {"a": {"b": 2}} Hope it helps.')).toEqual({ a: { b: 2 } });
    expect(extractJson("no json here")).toBe("no json here");
  });
});

const Simple = z.object({ title: z.string().min(2), ok: z.boolean() });
const SIMPLE_SCHEMA = {
  type: "object",
  properties: { title: { type: "string", minLength: 2 }, ok: { type: "boolean" } },
  required: ["title", "ok"],
  additionalProperties: false,
};
const request = (model: string) => ({
  model,
  system: "You are Test Person, a tester.",
  prompt: "Say something.",
  jsonSchema: SIMPLE_SCHEMA,
  purpose: "health" as const,
  input: {},
  temperature: 0,
});

function provider(id: string, fake: FakeCloudOptions = {}, keys: Record<string, string> = PAID_TOO) {
  const cloud = fakeCloud(fake);
  const p = new CloudProvider({
    config: cfg(id),
    models: paid.models,
    keys,
    now: () => NOW,
    fetch: cloud.fetch,
  });
  return { p, cloud };
}

const groqCall = () => ({
  towerId: "groq",
  actorId: null,
  providerId: "groq",
  model: "openai/gpt-oss-120b",
  purpose: "health" as const,
  step: null,
  roundId: null,
  template: "t@1",
  system: "",
  prompt: "Answer.",
  schema: Simple,
  input: null,
  cacheKey: ["x"],
});

describe("cloud providers (against scripted responses)", () => {
  it("makes no request and says 'for lease' without a key", async () => {
    const { p, cloud } = provider("gemini", {}, {});
    expect(p.configured).toBe(false);
    const health = await p.health();
    expect(health).toMatchObject({ ok: false, status: "for_lease" });
    expect(health.message).toContain("Settings");
    await expect(p.generate(request("gemini-3.8-flash"), AbortSignal.timeout(5000))).rejects.toMatchObject({
      kind: "unavailable",
      detail: { status: "for_lease" },
    });
    expect(cloud.requests).toHaveLength(0);
  });

  it("Gemini: sends the key, the system text and the JSON Schema, and reads the answer and usage", async () => {
    const { p, cloud } = provider("gemini");
    const result = await p.generate(request("gemini-3.8-flash"), AbortSignal.timeout(5000));
    expect(Simple.safeParse(result.data).success).toBe(true);
    expect(result.usage.input).toBeGreaterThan(0);
    expect(result.usage.output).toBeGreaterThan(0);
    expect(result.costUsd).toBeNull();
    expect(result.model).toBe("gemini-3.8-flash");
    const sent = cloud.requests[0];
    expect(sent?.url).toBe(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent",
    );
    expect(sent?.headers["x-goog-api-key"]).toBe("test-gemini");
    expect(sent?.system).toContain("Test Person");
    expect(sent?.schema).toMatchObject({ required: ["title", "ok"] });
  });

  it("Groq, OpenRouter and NVIDIA: OpenAI chat completions with a strict JSON Schema", async () => {
    const cases = [
      ["groq", "openai/gpt-oss-20b", "https://api.groq.com/openai/v1/chat/completions", "test-groq"],
      [
        "openrouter",
        "nvidia/nemotron-3.5-super-vl:free",
        "https://openrouter.ai/api/v1/chat/completions",
        "test-openrouter",
      ],
      ["nvidia", "z-ai/glm-5.3-flash", "https://integrate.api.nvidia.com/v1/chat/completions", "test-nvidia"],
    ] as const;
    for (const [id, model, url, key] of cases) {
      const { p, cloud } = provider(id);
      const result = await p.generate(request(model), AbortSignal.timeout(5000));
      expect(Simple.safeParse(result.data).success, id).toBe(true);
      const sent = cloud.requests[0];
      expect(sent?.url, id).toBe(url);
      expect(sent?.headers.authorization, id).toBe(`Bearer ${key}`);
      expect(sent?.model, id).toBe(model);
      expect((sent?.body.response_format as { type?: string } | undefined)?.type, id).toBe("json_schema");
    }
    // OpenRouter only routes to hosts that honour every parameter, the schema included.
    const { p, cloud } = provider("openrouter");
    await p.generate(request("nvidia/nemotron-3.5-super-vl:free"), AbortSignal.timeout(5000));
    expect(cloud.requests[0]?.body.provider).toMatchObject({ require_parameters: true });
  });

  it("sends the form's output cap only where the provider's config asks (Cloudflare, decision 367)", async () => {
    const withCap = (on: boolean) => {
      const cloud = fakeCloud();
      const p = new CloudProvider({
        config: { ...cfg("nvidia"), sendOutputCap: on },
        models: config.models,
        keys: FAKE_CLOUD_KEYS,
        now: () => NOW,
        fetch: cloud.fetch,
      });
      return { p, cloud };
    };
    const capped = withCap(true);
    await capped.p.generate(
      { ...request("z-ai/glm-5.3-flash"), maxOutputTokens: 900 },
      AbortSignal.timeout(5000),
    );
    expect(capped.cloud.requests[0]?.body.max_tokens).toBe(900);
    const open = withCap(false);
    await open.p.generate(
      { ...request("z-ai/glm-5.3-flash"), maxOutputTokens: 900 },
      AbortSignal.timeout(5000),
    );
    expect(open.cloud.requests[0]?.body.max_tokens).toBeUndefined();
    expect(cfg("cloudflare").sendOutputCap).toBe(true);
    // Groq stops an answer sent with no limit at one of its own and throws it away. A model that thinks
    // needs room for that beside the form's cap (decision 560).
    const groq = provider("groq");
    await groq.p.generate(
      { ...request("openai/gpt-oss-120b"), maxOutputTokens: 900 },
      AbortSignal.timeout(5000),
    );
    expect(groq.cloud.requests[0]?.body.max_tokens).toBe(900 + cfg("groq").thinkingAllowance);
    expect(cfg("groq").thinkingAllowance).toBeGreaterThanOrEqual(3000);
  });

  it("a provider set to ask in the prompt: no response_format at all; the schema goes in the prompt and the JSON is found in the text", async () => {
    expect(cfg(PAID.provider).structured).toBe("prompt");
    const { p, cloud } = provider(PAID.provider, {
      answer: () => ({ title: "From plain text", ok: true }),
    });
    const result = await p.generate(request(PAID.model), AbortSignal.timeout(5000));
    expect(result.data).toEqual({ title: "From plain text", ok: true });
    const sent = cloud.requests[0];
    expect(sent?.url).toBe(`https://${PAID.host}/v1/chat/completions`);
    expect(sent?.body.response_format).toBeUndefined();
    expect(sent?.prompt).toContain("It must fit this JSON Schema:");
    expect(sent?.prompt).toContain("JSON object");
  });

  it("steps down when a provider refuses the JSON Schema, and remembers what worked", async () => {
    // A provider that rejects any request carrying response_format, as NVIDIA's request schema suggests it might.
    const { p, cloud } = provider("nvidia", {
      intercept: (req) =>
        req.body.response_format === undefined
          ? null
          : jsonResponse(422, {
              type: "urn:nvcf-worker-service:problem-details:unprocessable-entity",
              title: "Unprocessable Entity",
              status: 422,
              detail: "Extra inputs are not permitted: response_format",
            }),
    });
    const first = await p.generate(request("z-ai/glm-5.3-flash"), AbortSignal.timeout(5000));
    expect(Simple.safeParse(first.data).success).toBe(true);
    // Schema, then JSON mode, then plain text.
    expect(
      cloud.requests.map((r) => (r.body.response_format as { type?: string } | undefined)?.type),
    ).toEqual(["json_schema", "json_object", undefined]);
    await p.generate(request("z-ai/glm-5.3-flash"), AbortSignal.timeout(5000));
    expect(cloud.requests).toHaveLength(4);
    expect(cloud.requests[3]?.body.response_format).toBeUndefined();
  });

  it("keeps the tower open over an answer the provider threw away (round 25, 2026-12-24)", async () => {
    const lost = {
      error: {
        message: "max completion tokens reached before generating a valid document: the output was truncated",
        type: "invalid_request_error",
        code: "json_validate_failed",
        failed_generation: "",
      },
    };
    const all = provider("groq", { intercept: () => jsonResponse(400, lost) });
    const model = "openai/gpt-oss-20b";
    // An answer that doesn't fit, as any other: the call asks once more, and nothing is said of the tower.
    const got = await all.p.generate(request(model), AbortSignal.timeout(5000));
    expect(Simple.safeParse(got.data).success).toBe(false);
    expect(String(got.data)).toContain("threw the answer away");
    // One request: asking another way at once went past the gate and was refused (decision 560).
    expect(all.cloud.requests).toHaveLength(1);
    // What is wrong with the service itself is still said, by the second try.
    let n = 0;
    const then = cloudApp(
      { GROQ_API_KEY: "k" },
      {
        intercept: () =>
          n++ === 0 ? jsonResponse(400, lost) : new Response("Unauthorized", { status: 401 }),
      },
    );
    const said = await then.a.calls.callModel(groqCall());
    expect(said).toMatchObject({ ok: false, kind: "unavailable" });
    expect(then.a.store.state.towers.groq?.status).toBe("for_lease");
  });

  it("asks again in a new minute after an answer the provider threw away (decision 560)", async () => {
    const lost = { error: { message: "Failed to validate JSON.", code: "json_validate_failed" } };
    let n = 0;
    const at: number[] = [];
    const { a, cloud } = cloudApp(
      { GROQ_API_KEY: "k" },
      {
        intercept: () => {
          at.push(a.clock.now());
          return n++ === 0 ? jsonResponse(400, lost) : null;
        },
      },
    );
    // About 4,400 tokens sent: the lost answer left no count of its own, and two don't fit in a minute.
    const got = await a.calls.callModel({ ...groqCall(), prompt: "word ".repeat(3000) });
    expect(got.ok).toBe(true);
    expect(cloud.requests).toHaveLength(2);
    expect((at[1] ?? 0) - (at[0] ?? 0)).toBeGreaterThanOrEqual(55_000);
    expect(a.store.state.towers.groq?.status).toBe("open");
  });

  it("reads Groq's 'request too large' for a minute as the rate limit it is, not a broken tower", () => {
    const large = failure(
      413,
      {
        error: {
          message: "Request too large for model: tokens per minute (TPM): Limit 8000, Requested 9436",
          code: "rate_limit_exceeded",
        },
      },
      { "retry-after": "11", "x-ratelimit-remaining-requests": "93" },
    );
    expect(mapCloudFailure(cfg("groq"), large, NOW)).toMatchObject({
      kind: "usage_limit",
      detail: { limitKind: "rate", status: "short_staffed", resetsAt: NOW + 11_000 },
    });
    expect(mapCloudFailure(cfg("groq"), failure(413, "Payload too large"), NOW).kind).toBe("provider_error");
  });

  it("reports the first refusal when every way of asking fails, and doesn't step down for a bad key", async () => {
    const all = provider("nvidia", {
      intercept: () => jsonResponse(400, { error: { message: "bad schema" } }),
    });
    await expect(
      all.p.generate(request("z-ai/glm-5.3-flash"), AbortSignal.timeout(5000)),
    ).rejects.toMatchObject({
      kind: "provider_error",
    });
    expect(all.cloud.requests).toHaveLength(3);
    const key = provider("nvidia", {
      intercept: () => new Response("Unauthorized access", { status: 401 }),
    });
    await expect(
      key.p.generate(request("z-ai/glm-5.3-flash"), AbortSignal.timeout(5000)),
    ).rejects.toMatchObject({
      kind: "unavailable",
      detail: { status: "for_lease" },
    });
    expect(key.cloud.requests).toHaveLength(1);
  });

  it("never lets a key ride along in an error message (the message becomes an event)", async () => {
    const echoed = provider(
      "groq",
      {
        intercept: () =>
          jsonResponse(401, {
            error: { message: "Invalid API Key: gsk_live1234567890abcdefXYZ was refused" },
          }),
      },
      { GROQ_API_KEY: "gsk_live1234567890abcdefXYZ" },
    );
    const failure = await echoed.p
      .generate(request("openai/gpt-oss-20b"), AbortSignal.timeout(5000))
      .catch((err: unknown) => err);
    expect(failure).toBeInstanceOf(ProviderError);
    expect((failure as ProviderError).message).not.toContain("gsk_live1234567890abcdefXYZ");
    expect((failure as ProviderError).message).toContain("[key]");
    expect((failure as ProviderError).detail.status).toBe("for_lease");
    // Anything shaped like another provider's key goes too, and short ordinary words stay.
    expect(
      redactKeys(
        "AIzaSyA1234567890abcdefghijk and Bearer abcdefghijklmnop1234 and sk-or-v1-0123456789abcdef",
      ),
    ).toBe("[key] and Bearer [key] and [key]");
    expect(redactKeys("Groq is rate limited. Back in 30 seconds.", "k")).toBe(
      "Groq is rate limited. Back in 30 seconds.",
    );
  });

  it("hands text that isn't JSON to the call function, which retries once with the error appended", async () => {
    const { a, cloud } = cloudApp({ GROQ_API_KEY: "k" }, { junk: 1 });
    const result = await a.calls.callModel({
      towerId: "groq",
      actorId: null,
      providerId: "groq",
      model: "openai/gpt-oss-20b",
      purpose: "health",
      step: null,
      roundId: null,
      template: "test@1",
      system: "You are a tester.",
      prompt: "Say something.",
      schema: Simple,
      input: {},
      cacheKey: ["junk"],
    });
    expect(result.ok).toBe(true);
    expect(cloud.requests).toHaveLength(2);
    expect(cloud.requests[1]?.prompt).toContain("Your last answer could not be used");
  });

  it("charges a paid tower at the table price, and a free one nothing", async () => {
    const { a } = cloudApp(PAID_TOO, {}, { config: paid });
    expect(a.store.state.towers[PAID.tower]?.policy).toBe("api");
    const call = (towerId: string, model: string) =>
      a.calls.callModel({
        towerId,
        actorId: null,
        providerId: towerId,
        model,
        purpose: "health",
        step: null,
        roundId: null,
        template: "test@1",
        system: "You are a tester.",
        prompt: "Say something.",
        schema: Simple,
        input: {},
        cacheKey: [towerId],
      });
    expect((await call(PAID.tower, PAID.model)).ok).toBe(true);
    expect((await call("groq", "openai/gpt-oss-20b")).ok).toBe(true);
    const finished = eventsOfType(a.store.all(), "call.finished");
    const charged = finished.find((e) => e.towerId === PAID.tower)?.payload;
    const groq = finished.find((e) => e.towerId === "groq")?.payload;
    expect(charged?.costUsd).toBeGreaterThan(0);
    expect(groq?.costUsd).toBeNull();
    // What the free call would have cost on the paid plan.
    expect(groq?.equivCostUsd).toBeGreaterThan(0);
  });

  it("refuses a paid tower's call once its dollars for the round, then for the day, are spent", async () => {
    const { a, cloud } = cloudApp(PAID_TOO, {}, { config: paid });
    const limit = (value: Record<string, number>) =>
      a.store.append({
        type: "settings.changed",
        actorId: "user",
        payload: { key: `tower.${PAID.tower}.limits`, value },
      });
    let n = 0;
    const call = (roundId: string | null) =>
      a.calls.callModel({
        towerId: PAID.tower,
        actorId: null,
        providerId: PAID.provider,
        model: PAID.model,
        purpose: "health",
        step: null,
        roundId,
        template: "test@1",
        system: "You are a tester.",
        prompt: "Say something.",
        schema: Simple,
        input: {},
        // A new key each time, so no answer comes from the cache.
        cacheKey: [PAID.tower, String(n++)],
      });
    // One call costs a fraction of a cent, so a cap of a millionth of a dollar holds exactly one.
    limit({ usdPerRound: 0.000001 });
    expect((await call("round-cap-1")).ok).toBe(true);
    const spent = eventsOfType(a.store.all(), "call.finished").at(-1)?.payload.costUsd ?? 0;
    expect(spent).toBeGreaterThan(0.000001);
    const sent = cloud.requests.length;
    const refused = await call("round-cap-1");
    expect(refused.ok).toBe(false);
    if (!refused.ok) {
      expect(refused.kind).toBe("usage_limit");
      expect(refused.message).toContain("$0.00 per round is used up");
    }
    // Refused at the gate: nothing went out, so nothing more was spent.
    expect(cloud.requests.length).toBe(sent);
    const hit = eventsOfType(a.store.all(), "usage.limit_hit").at(-1)?.payload;
    expect(hit?.kind).toBe("round_cap");
    expect(a.store.state.towers[PAID.tower]?.status).toBe("budget_frozen");
    // A round cap is per round: the next round's first call goes out and reopens the tower.
    expect((await call("round-cap-2")).ok).toBe(true);
    expect(a.store.state.towers[PAID.tower]?.status).toBe("open");

    // The day's cap counts every round and none: the day has spent more than this already.
    limit({ usdPerDay: 0.000001 });
    const before = cloud.requests.length;
    for (const roundId of ["round-cap-3", null]) {
      const day = await call(roundId);
      expect(day.ok).toBe(false);
      if (!day.ok) expect(day.message).toContain("per day is used up");
    }
    expect(cloud.requests.length).toBe(before);
    expect(eventsOfType(a.store.all(), "usage.limit_hit").at(-1)?.payload.kind).toBe("own_cap");
    // Raised above what was spent, the tower calls again.
    limit({ usdPerDay: 5 });
    expect((await call(null)).ok).toBe(true);
  });
});

describe("cloud towers in the town", () => {
  it("builds no cloud tower without a key, and lists each as not configured", async () => {
    const a = testApp();
    apps.push(a);
    expect(Object.keys(a.store.state.towers).sort()).toEqual(["claude", "mock", "ollama"]);
    const { server } = await buildServer(a);
    const body = (await server.inject({ method: "GET", url: "/api/config" })).json();
    expect(body.towers.map((t: { id: string }) => t.id).sort()).toEqual(["claude", "mock", "ollama"]);
    const gemini = body.cloud.find((c: { id: string }) => c.id === "gemini");
    expect(gemini).toMatchObject({ configured: false, keyVar: "GEMINI_API_KEY", towerId: "gemini" });
    expect(body.cloud.length).toBe(Object.keys(config.cloud).length);
    const plan = await new RoundRunner(a).start({ towers: ["gemini"] });
    expect(plan.ok).toBe(false);
    await server.close();
  });

  it("builds a cloud tower with its cast when its key turns up, and marks it for lease when the key goes", async () => {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), "agent-city-cloud-"));
    const dbFile = path.join(dataDir, "world.sqlite");
    const open = (keys: Record<string, string>) =>
      testApp({ dbFile, realProviders: true, cloudKeys: keys, cloudFetch: fakeCloud().fetch });
    try {
      const first = open({ GEMINI_API_KEY: "k", NVIDIA_API_KEY: "k" });
      expect(Object.keys(first.store.state.towers).sort()).toEqual([
        "claude",
        "gemini",
        "mock",
        "nvidia",
        "ollama",
      ]);
      expect(first.store.state.towers.nvidia?.agentIds).toHaveLength(4);
      expect(first.store.state.towers.gemini?.status).toBe("open");
      expect(first.store.state.plots["plot-tower-gemini"]).toBeDefined();
      await first.dispose();
      // The key is gone: the building stays, with its sign.
      const second = open({ NVIDIA_API_KEY: "k" });
      expect(second.store.state.towers.gemini?.status).toBe("for_lease");
      expect(second.store.state.towers.gemini?.statusReason).toContain("Settings");
      await second.dispose();
      // And back.
      const third = open({ GEMINI_API_KEY: "k", NVIDIA_API_KEY: "k" });
      expect(third.store.state.towers.gemini?.status).toBe("open");
      await third.dispose();
    } finally {
      rmSync(dataDir, { recursive: true, force: true });
    }
  });

  it("gives a founded tower the data-use label its provider's terms now carry, once", async () => {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), "agent-city-datause-"));
    const dbFile = path.join(dataDir, "world.sqlite");
    // The world was founded when Groq's terms had not been read, so it was counted as "may train".
    const before = {
      ...config,
      towers: config.towers.map((t) => (t.id === "groq" ? { ...t, dataUse: "may train" as const } : t)),
    };
    const open = (cfg: typeof config) =>
      testApp({
        dbFile,
        config: cfg,
        realProviders: true,
        cloudKeys: { GROQ_API_KEY: "k" },
        cloudFetch: fakeCloud().fetch,
      });
    try {
      const first = open(before);
      expect(first.store.state.towers.groq?.dataUse).toBe("may train");
      await first.dispose();
      const second = open(config);
      expect(config.towers.find((t) => t.id === "groq")?.dataUse).toBe("no training");
      expect(second.store.state.towers.groq?.dataUse).toBe("no training");
      const changed = eventsOfType(second.store.all(), "tower.data_use_changed");
      expect(changed.map((e) => [e.towerId, e.payload.was, e.payload.dataUse])).toEqual([
        ["groq", "may train", "no training"],
      ]);
      expect(feedFor(changed[0] as never, second.store.state)?.text).toContain("terms were read again");
      await second.dispose();
      // Started again on the same config: nothing more to say.
      const third = open(config);
      expect(eventsOfType(third.store.all(), "tower.data_use_changed")).toHaveLength(1);
      await third.dispose();
    } finally {
      rmSync(dataDir, { recursive: true, force: true });
    }
  });

  it("plays a round on each cloud tower, a head and one member of staff, through the one call function", async () => {
    // The config's four cloud towers and the made-up paid one, which is given two people to play with.
    const { a, cloud } = cloudApp(PAID_TOO, {}, { config: paid });
    hirePaidStaff(a);
    // Gemini's free day (16 of Google's 20 for gemini-4-hydrogen) holds no whole round; this test is
    // about the call function, so it is given room, as a paid key would have.
    a.store.append({
      type: "settings.changed",
      actorId: "user",
      payload: { key: "tower.gemini.limits", value: { requestsPerMinute: 10, requestsPerDay: 200 } },
    });
    const runner = new RoundRunner(a);
    const towers = ["gemini", "groq", "openrouter", "nvidia", PAID.tower];
    const outcome = await runner.run({
      towers,
      staff: Object.fromEntries(towers.map((t) => [t, 1])),
      evidence: false,
      brief: "ideas for a town of 2,000",
    });
    if (!outcome.ok) throw new Error(outcome.reason);
    expect(outcome.skipped).toEqual([]);
    expect(outcome.summary.stopped).toEqual([]);
    const round = a.store.state.rounds[outcome.roundId];
    expect(round?.league).toBe("real");
    const ideas = (round?.ideaIds ?? []).map((id) => a.store.state.ideas[id] as IdeaState);
    for (const tower of towers) {
      expect(ideas.filter((i) => i.towerId === tower).length, tower).toBe(2);
      expect(a.store.state.towers[tower]?.status, tower).toBe("open");
    }
    // Every request went to a provider's own address.
    const hosts = new Set(cloud.requests.map((r) => r.host));
    expect([...hosts].sort()).toEqual([
      "api.groq.com",
      PAID.host,
      "generativelanguage.googleapis.com",
      "integrate.api.nvidia.com",
      "openrouter.ai",
    ]);
    // The jury: one judge per playing family that has a seat. NVIDIA and the paid stand-in have none.
    expect(round?.jury.map((j) => j.judgeId).sort()).toEqual([
      "judge-gemini",
      "judge-groq",
      "judge-openrouter",
    ]);
    // Each idea was graded, and the round paid out.
    expect(ideas.every((i) => i.score !== null)).toBe(true);
    expect(eventsOfType(a.store.all(), "round.finished")).toHaveLength(1);
  }, 90_000); // A whole round on five towers takes 17 s alone, and longer beside the rest of the suite.

  it("M6b with cloud families: held-out judges grade a real round when two other families have keys", async () => {
    const { a, cloud } = cloudApp({ GEMINI_API_KEY: "k", GROQ_API_KEY: "k", OPENROUTER_API_KEY: "k" });
    const outcome = await new RoundRunner(a).run({
      towers: ["gemini"],
      staff: { gemini: 1 },
      evidence: false,
    });
    if (!outcome.ok) throw new Error(outcome.reason);
    // Groq's free minute can't hold a call of ten ideas: its judge gets four at the most (decision 560).
    const inCalls = (model: string): number[] =>
      cloud.requests
        .filter((r) => r.model === model)
        .map((r) => Object.keys((r.schema as { properties: object }).properties).length);
    const groq = inCalls("openai/gpt-oss-120b");
    expect(Math.max(...groq)).toBeLessThanOrEqual(4);
    expect(Math.min(...groq)).toBeGreaterThan(1);
    const others = inCalls("z-ai/glm-5.3:free");
    expect(Math.max(...others)).toBe(10);
    // Both grade the same ideas, however many calls it takes.
    const all = (n: number[]): number => n.reduce((sum, x) => sum + x, 0);
    expect(all(groq)).toBe(all(others));
    const scored = eventsOfType(a.store.all(), "heldout.round_scored");
    expect(scored).toHaveLength(1);
    // Neither the author's family (Google) nor a model on the jury.
    expect(scored[0]?.payload.judges.map((j) => j.judgeId).sort()).toEqual(["held-groq", "held-openrouter"]);
    expect(eventsOfType(a.store.all(), "heldout.not_run")).toHaveLength(0);
    expect(a.store.state.heldoutRounds.at(-1)).toMatchObject({ status: "run", league: "real" });
    for (const id of a.store.state.rounds[outcome.roundId]?.ideaIds ?? [])
      expect(a.store.state.ideas[id]?.heldout.grades.length, id).toBe(2);
  });

  it("M6b with one other family: the round records heldout_not_run with the reason", async () => {
    const { a } = cloudApp({ GEMINI_API_KEY: "k", GROQ_API_KEY: "k" });
    const outcome = await new RoundRunner(a).run({
      towers: ["gemini"],
      staff: { gemini: 1 },
      evidence: false,
    });
    if (!outcome.ok) throw new Error(outcome.reason);
    expect(eventsOfType(a.store.all(), "heldout.round_scored")).toHaveLength(0);
    const notRun = eventsOfType(a.store.all(), "heldout.not_run");
    expect(notRun).toHaveLength(1);
    expect(notRun[0]?.payload.reason).toContain("two model families");
  });

  it("keeps a private brief away from every cloud tower that may train, and makes no request", async () => {
    const { a, cloud } = cloudApp(PAID_TOO, {}, { config: paid });
    // Groq is left out: it says it does not train on what it is sent, so a private brief may go there.
    const started = await new RoundRunner(a).start({
      towers: ["gemini", "openrouter", "nvidia", PAID.tower],
      private: true,
    });
    expect(started.ok).toBe(false);
    if (!started.ok) {
      expect(started.skipped.map((s) => s.code)).toEqual(Array(4).fill("privacy"));
      expect(started.skipped[0]?.reason).toContain("private");
    }
    expect(cloud.requests).toHaveLength(0);
  });

  it("waits out a short rate limit: the tower is short-staffed for a moment, then the call goes through", async () => {
    let limited = 0;
    const { a } = cloudApp(
      { GROQ_API_KEY: "k" },
      {
        intercept: () => {
          limited += 1;
          return limited === 2
            ? jsonResponse(
                429,
                { error: { message: "Rate limit reached on tokens per minute (TPM)" } },
                {
                  "retry-after": "3",
                },
              )
            : null;
        },
      },
    );
    const outcome = await new RoundRunner(a).run({ towers: ["groq"], staff: { groq: 1 }, evidence: false });
    if (!outcome.ok) throw new Error(outcome.reason);
    expect(outcome.summary.stopped).toEqual([]);
    const statuses = eventsOfType(a.store.all(), "tower.status_changed")
      .filter((e) => e.towerId === "groq")
      .map((e) => e.payload);
    const shortStaffed = statuses.find((s) => s.status === "short_staffed" && s.reason.includes("Groq"));
    expect(shortStaffed?.backAt).toBeGreaterThan(0);
    expect(statuses.at(-1)?.status).toBe("open");
    const retried = eventsOfType(a.store.all(), "call.failed").filter(
      (e) => e.payload.kind === "usage_limit",
    );
    expect(retried).toHaveLength(1);
    expect(retried[0]?.payload.willRetry).toBe(true);
  });

  it("waits longer each time a service says it is overloaded (503), and the call then goes through (decision 245)", async () => {
    let seen = 0;
    const slept: number[] = [];
    const clock = fixedClock();
    const { a } = cloudApp(
      { GROQ_API_KEY: "k" },
      {
        intercept: () => {
          seen += 1;
          // The second and third requests meet a busy service; the fourth goes through.
          return seen === 2 || seen === 3
            ? jsonResponse(503, { error: { message: "This model is currently experiencing high demand." } })
            : null;
        },
      },
      {
        clock,
        sleep: async (ms: number) => {
          slept.push(ms);
          clock.advance(ms);
        },
      },
    );
    const outcome = await new RoundRunner(a).run({ towers: ["groq"], staff: { groq: 1 }, evidence: false });
    if (!outcome.ok) throw new Error(outcome.reason);
    expect(outcome.summary.stopped).toEqual([]);
    const busy = eventsOfType(a.store.all(), "call.failed").filter(
      (e) => e.payload.kind === "provider_error",
    );
    expect(busy).toHaveLength(2);
    expect(busy.every((e) => e.payload.willRetry)).toBe(true);
    // Each busy answer was waited out with one of the waits, the first wait first (calls run side by side).
    const waits = slept.filter((ms) => (TRANSIENT_WAITS_MS as readonly number[]).includes(ms));
    // Both busy answers were waited out (the two failures above), with waits from the list. They may
    // fall on one call (10 s, then 30 s) or on two (10 s each), so the waits are not counted exactly:
    // pacing sleeps of the same length would make a count flaky. The escalation is in call.ts.
    expect(waits.length).toBeGreaterThanOrEqual(1);
    expect(waits).toContain(TRANSIENT_WAITS_MS[0]);
    expect(waits.every((ms) => (TRANSIENT_WAITS_MS as readonly number[]).includes(ms))).toBe(true);
  });

  it("stops one tower cleanly on a used-up daily allowance, with a back-at time, and the others finish", async () => {
    const { a } = cloudApp(
      { GROQ_API_KEY: "k", OPENROUTER_API_KEY: "k" },
      {
        intercept: (req) =>
          req.host === "openrouter.ai"
            ? jsonResponse(
                429,
                { error: { code: 429, message: "Rate limit exceeded: free-models-per-day" } },
                { "x-ratelimit-remaining": "0" },
              )
            : null,
      },
    );
    const outcome = await new RoundRunner(a).run({
      towers: ["groq", "openrouter"],
      staff: { groq: 1, openrouter: 1 },
      evidence: false,
    });
    if (!outcome.ok) throw new Error(outcome.reason);
    expect(outcome.summary.stopped.map((s) => s.towerId)).toEqual(["openrouter"]);
    const tower = a.store.state.towers.openrouter;
    expect(tower?.status).toBe("on_break");
    expect(tower?.limitHit?.kind).toBe("day");
    // Midnight UTC after the test clock's day.
    expect(tower?.backAt).toBe(Date.UTC(2026, 10, 27));
    const ideas = (a.store.state.rounds[outcome.roundId]?.ideaIds ?? []).map((id) => a.store.state.ideas[id]);
    expect(ideas.filter((i) => i?.towerId === "groq").length).toBe(2);
    expect(ideas.every((i) => i?.towerId !== "openrouter" || i.score === null)).toBe(true);
  });

  it("holds a provider's limit across a restart, and lifts it when its time has passed", async () => {
    const { a } = cloudApp({ GROQ_API_KEY: "k" });
    const backAt = a.clock.now() + 3_600_000;
    a.gate.reportLimit(
      "groq",
      new ProviderError("usage_limit", "Groq's free allowance for today is used up.", {
        limitKind: "day",
        status: "on_break",
        resetsAt: backAt,
      }),
    );
    // A new gate over the same log, as after a restart.
    let now = a.clock.now();
    const restarted = new UsageGate({
      config: a.config,
      clock: { now: () => now },
      sleep: a.sleep,
      sqlite: a.open.sqlite,
      state: () => a.store.state,
      emit: a.emit,
      devCap: a.devCap,
      realProvidersOff: false,
      isLocal: () => false,
      countsAgainstDevCap: () => null,
    });
    const refused = restarted.precheck("groq", "groq", "openai/gpt-oss-20b", null);
    expect(refused).toMatchObject({ ok: false, limitKind: "day", status: "on_break", resetsAt: backAt });
    now = backAt + 1;
    expect(restarted.precheck("groq", "groq", "openai/gpt-oss-20b", null).ok).toBe(true);
    expect(a.store.state.towers.groq?.status).toBe("open");
  });

  it("leaves a longer limit's sign up when a short wait ends", async () => {
    const { a } = cloudApp({ GROQ_API_KEY: "k" });
    a.gate.reportStatus(
      "groq",
      "short_staffed",
      "Groq is rate limited. Back in 20 seconds.",
      a.clock.now() + 20_000,
    );
    // While one call waits, another runs into the daily limit.
    a.gate.reportLimit(
      "groq",
      new ProviderError("usage_limit", "Groq's free allowance for today is used up.", {
        limitKind: "day",
        status: "on_break",
        resetsAt: a.clock.now() + 3_600_000,
      }),
    );
    a.gate.endShortWait("groq");
    expect(a.store.state.towers.groq?.status).toBe("on_break");
    expect(a.store.state.towers.groq?.backAt).toBeGreaterThan(0);
    // With nothing longer in force, the short sign comes down.
    a.gate.reopen("groq");
    a.gate.reportStatus("groq", "short_staffed", "Groq is rate limited. Back in 20 seconds.");
    a.gate.endShortWait("groq");
    expect(a.store.state.towers.groq?.status).toBe("open");
  });

  it("paces a tower by tokens a minute as well as requests", async () => {
    const { a } = cloudApp({ GROQ_API_KEY: "k" });
    expect(a.gate.limits("groq")).toMatchObject({
      // 80% of what Groq's own headers gave on 2026-12-16 (decision 249).
      requestsPerMinute: 8,
      requestsPerDay: 80,
      tokensPerMinute: 6400,
      tokensPerDay: 160_000,
    });
    // 9,000 tokens in the last minute: the next call has to wait, and the tower says so.
    a.store.append({
      type: "call.started",
      towerId: "groq",
      payload: {
        callId: "c1",
        providerId: "groq",
        model: "openai/gpt-oss-20b",
        purpose: "draft",
        cached: false,
        attempt: 1,
      },
    });
    a.store.append({
      type: "call.finished",
      towerId: "groq",
      payload: {
        callId: "c1",
        providerId: "groq",
        model: "openai/gpt-oss-20b",
        purpose: "draft",
        usage: { input: 6000, output: 3000, cacheRead: 0, cacheWrite: 0, reasoning: 0 },
        costUsd: null,
        equivCostUsd: null,
        durationMs: 10,
        cached: false,
        attempts: 1,
      },
    });
    const waits: string[] = [];
    const slot = await a.gate.acquire({
      towerId: "groq",
      providerId: "groq",
      model: "openai/gpt-oss-20b",
      roundId: null,
      onWait: (reason) => waits.push(reason),
    });
    expect(slot.ok).toBe(true);
    expect(waits).toEqual(["rate_limit"]);
    expect(
      eventsOfType(a.store.all(), "tower.status_changed").some(
        (e) => e.towerId === "groq" && e.payload.status === "short_staffed",
      ),
    ).toBe(true);
  });

  it("waits when the next call, at the minute's average, would pass the token limit", async () => {
    const { a } = cloudApp({ GROQ_API_KEY: "k" });
    const finished = (callId: string, tokens: number): void => {
      a.store.append({
        type: "call.started",
        towerId: "groq",
        payload: { callId, providerId: "groq", model: "m", purpose: "grade", cached: false, attempt: 1 },
      });
      a.store.append({
        type: "call.finished",
        towerId: "groq",
        payload: {
          callId,
          providerId: "groq",
          model: "m",
          purpose: "grade",
          usage: { input: tokens, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0 },
          costUsd: null,
          equivCostUsd: null,
          durationMs: 10,
          cached: false,
          attempts: 1,
        },
      });
    };
    const ask = async (): Promise<string[]> => {
      const waits: string[] = [];
      const slot = await a.gate.acquire({
        towerId: "groq",
        providerId: "groq",
        model: "m",
        roundId: null,
        onWait: (reason) => waits.push(reason),
      });
      if (slot.ok) slot.release();
      return waits;
    };
    // One grade of 3,000 in the minute: another of that size fits under 6,400.
    finished("g1", 3000);
    expect(await ask()).toEqual([]);
    // Two of 3,500: under the limit, but a third would pass it, so it waits.
    finished("g2", 3500);
    expect(await ask()).toEqual(["rate_limit"]);
  });
});

describe("the build's allowance for cloud providers", () => {
  it("counts real requests per provider and refuses the fifty-first", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "agent-city-devcap-"));
    try {
      const file = path.join(dir, "dev-usage.json");
      writeFileSync(
        file,
        JSON.stringify({
          cap: 60,
          sonnetCap: 10,
          used: 16,
          sonnetUsed: 1,
          providers: { groq: DEV_CAP_PER_CLOUD_PROVIDER - 2 },
        }),
      );
      const cap = DevCap.in(dir);
      expect(cap.cloudRefusal("groq")).toBeNull();
      cap.countCloud("groq");
      cap.countCloud("groq");
      expect(JSON.parse(readFileSync(file, "utf8"))).toMatchObject({
        used: 16,
        providers: { groq: DEV_CAP_PER_CLOUD_PROVIDER },
      });
      expect(cap.cloudRefusal("groq")).toContain(
        `${DEV_CAP_PER_CLOUD_PROVIDER} of ${DEV_CAP_PER_CLOUD_PROVIDER}`,
      );
      expect(() => cap.countCloud("groq")).toThrow(ProviderError);
      // A free tower's calls are counted past it, never stopped (decision 293).
      expect(() => cap.countCloud("groq", true)).not.toThrow();
      expect(JSON.parse(readFileSync(file, "utf8")).providers.groq).toBe(DEV_CAP_PER_CLOUD_PROVIDER + 1);
      // Another provider has its own count, and Claude's is untouched.
      expect(cap.cloudRefusal("gemini")).toBeNull();
      expect(cap.remaining()).toMatchObject({
        used: 16,
        providers: { groq: DEV_CAP_PER_CLOUD_PROVIDER + 1 },
        providerCap: DEV_CAP_PER_CLOUD_PROVIDER,
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("lets a free tower's own day cap guard it: the allowance never stops it (decision 293)", () => {
    // A real provider object (no scripted fetch), so its requests would count; precheck sends none.
    const a = testApp({
      realProviders: true,
      cloudKeys: { GROQ_API_KEY: "k" },
      devUsage: {
        cap: 60,
        sonnetCap: 10,
        used: 0,
        sonnetUsed: 0,
        providers: { groq: DEV_CAP_PER_CLOUD_PROVIDER },
      },
    });
    apps.push(a);
    expect(a.store.state.towers.groq?.policy).toBe("free");
    expect(a.gate.precheck("groq", "groq", "openai/gpt-oss-20b", null).ok).toBe(true);
  });

  it("lets a back-room judge's free tower that is never built pass the allowance too (decision 323)", () => {
    const a = testApp({
      realProviders: true,
      cloudKeys: { CLOUDFLARE_API_KEY: "k", CLOUDFLARE_ACCOUNT_ID: "a", COHERE_API_KEY: "k" },
      devUsage: {
        cap: 60,
        sonnetCap: 10,
        used: 0,
        sonnetUsed: 0,
        providers: { cloudflare: DEV_CAP_PER_CLOUD_PROVIDER, cohere: DEV_CAP_PER_CLOUD_PROVIDER },
      },
    });
    apps.push(a);
    expect(a.store.state.towers.cloudflare).toBeUndefined();
    expect(
      a.gate.precheck("cloudflare", "cloudflare", "@cf/meta/llama-4-scout-17b-16e-instruct", null).ok,
    ).toBe(true);
    expect(a.gate.precheck("cohere", "cohere", "command-a-plus-05-2026", null).ok).toBe(true);
  });

  it("never counts a scripted request, and never reads a key when real providers are off", async () => {
    const { a } = cloudApp(
      { GROQ_API_KEY: "k" },
      {},
      { devUsage: { cap: 60, sonnetCap: 10, used: 0, sonnetUsed: 0 } },
    );
    const outcome = await new RoundRunner(a).run({ towers: ["groq"], staff: { groq: 1 }, evidence: false });
    expect(outcome.ok).toBe(true);
    expect(a.devCap.remaining()?.providers).toEqual({});
    // Real providers off and no keys handed in: the environment is not consulted.
    process.env.GROQ_API_KEY = "from-the-shell";
    try {
      const off = testApp({ cloudKeys: undefined });
      apps.push(off);
      expect((off.providers.get("groq") as CloudProvider).configured).toBe(false);
      expect(off.store.state.towers.groq).toBeUndefined();
    } finally {
      delete process.env.GROQ_API_KEY;
    }
  });
});

describe("a tower's fallback models", () => {
  it("parks only the model whose day is used up, plays the next, and stops the tower when all are spent", async () => {
    const { a } = cloudApp({ GROQ_API_KEY: "k" });
    const groq = a.config.towers.find((t) => t.id === "groq");
    expect(groq?.fallbackModels).toEqual(["openai/gpt-oss-120b"]);
    // Groq says gpt-oss-20b's free day is used up.
    a.gate.reportLimit(
      "groq",
      new ProviderError("usage_limit", "Groq's free allowance for today is used up.", {
        limitKind: "day",
        status: "on_break",
        resetsAt: a.clock.now() + 3_600_000,
      }),
      "openai/gpt-oss-20b",
    );
    // The tower stays open; that model is refused, the other is not.
    expect(a.store.state.towers.groq?.status).toBe("open");
    // The event says which model it moves to, so the feed can say it carries on (decision 305).
    const hit = eventsOfType(a.store.all(), "usage.limit_hit").at(-1);
    expect(hit?.payload).toMatchObject({ model: "openai/gpt-oss-20b", next: "openai/gpt-oss-120b" });
    expect(feedFor(hit as never, a.store.state)?.text).toContain(
      "moves from openai/gpt-oss-20b to openai/gpt-oss-120b",
    );
    expect(a.gate.precheck("groq", "groq", "openai/gpt-oss-20b", null).ok).toBe(false);
    expect(a.gate.precheck("groq", "groq", "openai/gpt-oss-120b", null).ok).toBe(true);
    expect(a.gate.modelWithRoom("groq", "groq", ["openai/gpt-oss-20b", "openai/gpt-oss-120b"])).toBe(
      "openai/gpt-oss-120b",
    );
    // A round puts the tower's agents on the model with room.
    const plan = await planRound(a, { towers: ["groq"], staff: { groq: 1 }, evidence: false });
    if ("error" in plan) throw new Error(plan.error);
    const models = plan.roster.filter((r) => r.towerId === "groq").map((r) => r.model);
    expect(models.length).toBeGreaterThan(0);
    expect(new Set(models)).toEqual(new Set(["openai/gpt-oss-120b"]));
    // When the last one's day is used up too, the tower stops.
    a.gate.reportLimit(
      "groq",
      new ProviderError("usage_limit", "Groq's free allowance for today is used up.", {
        limitKind: "day",
        status: "on_break",
        resetsAt: a.clock.now() + 3_600_000,
      }),
      "openai/gpt-oss-120b",
    );
    expect(a.store.state.towers.groq?.status).toBe("on_break");
  });
});

describe("back-room judges for the measures only (decision 316)", () => {
  it("fills Cloudflare's account id into its address, and leaves it uncallable without one", () => {
    const base = "https://api.cloudflare.com/client/v4/accounts/{CLOUDFLARE_ACCOUNT_ID}/ai/v1";
    expect(fillAddress(base, { CLOUDFLARE_ACCOUNT_ID: "abc 123" })).toBe(
      "https://api.cloudflare.com/client/v4/accounts/abc%20123/ai/v1",
    );
    expect(fillAddress(base, {})).toBeNull();
    expect(fillAddress("https://api.cohere.ai/compatibility/v1", {})).toBe(
      "https://api.cohere.ai/compatibility/v1",
    );
    const cf = config.cloud.cloudflare as ConstructorParameters<typeof CloudProvider>[0]["config"];
    const keyOnly = new CloudProvider({
      config: cf,
      models: config.models,
      keys: { CLOUDFLARE_API_KEY: "k" },
      now: () => NOW,
    });
    expect(keyOnly.configured).toBe(false);
    // The account id alone is no key (the code review, decision 320).
    const idOnly = new CloudProvider({
      config: cf,
      models: config.models,
      keys: { CLOUDFLARE_ACCOUNT_ID: "a" },
      now: () => NOW,
    });
    expect(idOnly.configured).toBe(false);
    const both = new CloudProvider({
      config: cf,
      models: config.models,
      keys: { CLOUDFLARE_API_KEY: "k", CLOUDFLARE_ACCOUNT_ID: "a" },
      now: () => NOW,
    });
    expect(both.configured).toBe(true);
  });

  it("are configured as evalOnly on towers that are never built, so rounds never seat them", () => {
    for (const id of ["held-cloudflare", "held-cohere"]) {
      const judge = config.heldoutJudges.find((j) => j.id === id);
      expect(judge?.evalOnly, id).toBe(true);
      const tower = config.towers.find((t) => t.id === judge?.towerId);
      expect(tower?.enabled, id).toBe(false);
    }
    const a = testApp({
      cloudKeys: { CLOUDFLARE_API_KEY: "k", CLOUDFLARE_ACCOUNT_ID: "a", COHERE_API_KEY: "k" },
      realProviders: true,
    });
    apps.push(a);
    expect(a.store.state.towers.cloudflare).toBeUndefined();
    expect(a.store.state.towers.cohere).toBeUndefined();
    const seated = usableSideJudges(a, "heldout", "real", "B", false).map((j) => j.id);
    expect(seated).not.toContain("held-cloudflare");
    expect(seated).not.toContain("held-cohere");
  });
});

describe("a structured answer sent as a JSON string (decision 341)", () => {
  it("is read as the object inside; anything else is left as it was", () => {
    expect(unwrapJsonString('{"X1":{"originality":{"letter":"B"}}}')).toEqual({
      X1: { originality: { letter: "B" } },
    });
    expect(unwrapJsonString({ a: 1 })).toEqual({ a: 1 });
    expect(unwrapJsonString("not json")).toBe("not json");
    expect(unwrapJsonString(null)).toBeNull();
  });
});
