import type { LimitKind, ModelFamily, TokenUsage, TowerStatus } from "@agent-city/shared";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createGroq } from "@ai-sdk/groq";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { createOpenRouter } from "@openrouter/ai-sdk-provider";
import {
  APICallError,
  generateText,
  jsonSchema,
  type LanguageModel,
  NoObjectGeneratedError,
  Output,
} from "ai";
import type { CloudProviderConfig, ModelConfig } from "../config";
import { dayIn, momentIn } from "../day";
import { keyRefused, ListRefused, listModels, tryKey } from "./models-check";
import {
  type GenerateRequest,
  type GenerateResult,
  type ModelProvider,
  ProviderError,
  type ProviderHealth,
} from "./types";

/**
 * Cloud providers, through the Vercel AI SDK v7 (`generateText` with
 * `Output.object`). One class for all of them: the adapter and the terms come
 * from `config/cloud-providers.json`, the model ids from `config/models.json`.
 *
 * - No key, no tower: without a key the provider reports "for lease" and makes
 *   no request.
 * - The SDK's own retries are off. The usage gate paces calls, and the one
 *   call function decides what is retried.
 * - A provider's rate-limit answer becomes a tower status with a back-at time
 *   (`mapCloudFailure`): seconds or minutes is "short-staffed", a used-up daily
 *   allowance is "on break" until the provider's reset.
 * - Three ways to ask for JSON, in falling order of strictness: a JSON Schema
 *   in the request, JSON mode with the schema in the prompt, and plain text
 *   with the schema in the prompt. A provider that turns one down is asked the
 *   next way, and the provider remembers what worked for that model. Whatever
 *   comes back is validated by the call function like any other answer.
 *
 * Nothing here was run against a real endpoint during the build (no key
 * existed). The request and error shapes come from each provider's own docs.
 */

export interface CloudFailure {
  /** HTTP status, or null when no answer came back. */
  status: number | null;
  headers: Record<string, string>;
  body: string;
  message: string;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** "2m59.56s", "7.66s", "250ms", "1h2m" or a bare number of seconds, in milliseconds. */
export function parseDuration(text: string): number | null {
  const value = text.trim().toLowerCase();
  if (value.length === 0) return null;
  if (/^\d+(\.\d+)?$/.test(value)) return Math.round(Number(value) * 1000);
  const parts = [...value.matchAll(/(\d+(?:\.\d+)?)(ms|h|m|s)/g)];
  if (parts.length === 0 || parts.map((p) => p[0]).join("") !== value) return null;
  let ms = 0;
  for (const [, amount, unit] of parts) {
    const n = Number(amount);
    ms += unit === "h" ? n * HOUR : unit === "m" ? n * MINUTE : unit === "s" ? n * 1000 : n;
  }
  return Math.round(ms);
}

const PACIFIC = "America/Los_Angeles";

/** The next time a daily allowance comes back, or null when the provider's reset isn't a fixed hour. */
export function nextDailyReset(reset: CloudProviderConfig["dailyReset"], now: number): number | null {
  if (reset === "rolling") return null;
  if (reset === "utc_midnight") {
    const d = new Date(now);
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1);
  }
  // The next midnight on Los Angeles' own calendar: twice a year its day has 23 or 25 hours.
  const today = dayIn(now, PACIFIC);
  return momentIn(PACIFIC, { ...today, day: today.day + 1 });
}

/**
 * How long the provider asks us to wait, from its headers or its error body.
 * `retry-after` first (seconds or an HTTP date), then the reset headers Groq
 * and OpenRouter send, then the delay some providers put in the body (Gemini does).
 */
export function retryDelayMs(failure: CloudFailure, now: number): number | null {
  const header = (name: string): string | undefined => failure.headers[name];
  const afterMs = header("retry-after-ms");
  if (afterMs && /^\d+$/.test(afterMs.trim())) return Number(afterMs);
  const after = header("retry-after");
  if (after) {
    const asDuration = parseDuration(after);
    if (asDuration !== null) return asDuration;
    const asDate = Date.parse(after);
    if (Number.isFinite(asDate)) return Math.max(0, asDate - now);
  }
  // An absolute reset time: milliseconds or seconds since 1970, in a header or echoed in the body.
  const inBody = /x-ratelimit-reset"?\s*[:=]\s*"?(\d{9,})/i.exec(failure.body)?.[1];
  const absolute = header("x-ratelimit-reset") ?? inBody;
  if (absolute && /^\d+(\.\d+)?$/.test(absolute.trim())) {
    const n = Number(absolute);
    if (n > 1e12) return Math.max(0, n - now);
    if (n > 1e9) return Math.max(0, n * 1000 - now);
    return Math.round(n * 1000);
  }
  const durations = ["x-ratelimit-reset-requests", "x-ratelimit-reset-tokens"]
    .map((name) => {
      const remaining = header(name.replace("reset", "remaining"));
      // Only the limit that is actually used up says when to come back.
      if (remaining !== undefined && Number(remaining) > 0) return null;
      const value = header(name);
      return value ? parseDuration(value) : null;
    })
    .filter((ms): ms is number => ms !== null);
  if (durations.length > 0) return Math.max(...durations);
  const delay =
    /"retryDelay"\s*:\s*"([\d.]+)s"/.exec(failure.body) ??
    /"retry_after"\s*:\s*"?([\d.]+)/.exec(failure.body) ??
    /retry in ([\d.]+)\s*s/i.exec(failure.body);
  if (delay?.[1]) return Math.round(Number(delay[1]) * 1000);
  return null;
}

/** Whether a 429 is about a daily allowance and not a per-minute rate. */
/**
 * A base address with each `{VAR}` filled from the keys, such as Cloudflare's account id
 * (decision 316). An address with none comes back as it is; one with a missing value, null.
 */
export function fillAddress(
  baseUrl: string | undefined,
  keys: Record<string, string | undefined>,
): string | null {
  if (!baseUrl) return "";
  let missing = false;
  const filled = baseUrl.replace(/\{([A-Z0-9_]+)\}/g, (_m, name: string) => {
    const value = keys[name]?.trim();
    if (!value) missing = true;
    return encodeURIComponent(value ?? "");
  });
  return missing ? null : filled;
}

export function isDailyLimit(failure: CloudFailure, adapter?: CloudProviderConfig["adapter"]): boolean {
  // Groq's request counter is per day: none left means the day's requests are gone. Other
  // OpenAI-style hosts use the same header for a per-minute window, so this is Groq's rule only.
  if (adapter === "groq" && failure.headers["x-ratelimit-remaining-requests"]?.trim() === "0") return true;
  return /per[\s_-]?day|daily|quota_exceeded|\b[rt]pd\b|free-models-per-day/i.test(
    `${failure.body} ${failure.message}`,
  );
}

function excerpt(failure: CloudFailure): string {
  let text = failure.message;
  try {
    const parsed = JSON.parse(failure.body) as {
      error?: { message?: unknown } | string;
      message?: unknown;
      detail?: unknown;
    };
    const inner =
      typeof parsed.error === "string"
        ? parsed.error
        : (parsed.error?.message ?? parsed.message ?? parsed.detail);
    if (typeof inner === "string" && inner.length > 0) text = inner;
  } catch {
    // Not JSON (NVIDIA answers a bad key in plain text): the SDK's own message will do.
  }
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length > 160 ? `${clean.slice(0, 157)}...` : clean;
}

/**
 * Shapes of API keys the providers on file hand out: Google's `AIza...`, Groq's `gsk_...`,
 * OpenRouter's `sk-or-...`, OpenAI-style `sk-...`, NVIDIA's `nvapi-...`, and a bearer token.
 */
const KEY_SHAPES = [
  /\bAIza[0-9A-Za-z_-]{20,}/g,
  /\bgsk_[0-9A-Za-z]{16,}/g,
  /\bsk-[0-9A-Za-z_-]{16,}/g,
  /\bnvapi-[0-9A-Za-z_-]{16,}/g,
  /\b(Bearer)\s+[0-9A-Za-z._~+/=-]{16,}/gi,
];

/**
 * Take a key out of text that is about to become an event. A provider's error can echo the key
 * it was sent (OpenAI-style hosts print part of it), and error text lands in the event log, the
 * tower's sign and any exported fixture. The key itself goes first, then anything shaped like one.
 */
export function redactKeys(text: string, key?: string): string {
  let out = key && key.length >= 8 ? text.split(key).join("[key]") : text;
  for (const shape of KEY_SHAPES) {
    // With no group in the pattern the second argument is the match's offset, a number.
    out = out.replace(shape, (_match, group: unknown) =>
      typeof group === "string" ? `${group} [key]` : "[key]",
    );
  }
  return out;
}

const clock = (at: number): string => new Date(at).toISOString().slice(11, 16);

/** Past this, a rate limit is no longer "back in a minute" and the tower closes until the reset. */
const SHORT_WAIT_MS = 10 * MINUTE;

/**
 * Turn a provider's failure into the error the call function understands,
 * with the tower status to show and a back-at time where the provider gave
 * one (the status table in docs/architecture.md).
 */
export function mapCloudFailure(
  provider: Pick<CloudProviderConfig, "name" | "keyEnv" | "dailyReset" | "adapter">,
  failure: CloudFailure,
  now: number,
  model = "",
): ProviderError {
  const { name } = provider;
  const said = excerpt(failure);
  const limit = (
    message: string,
    limitKind: LimitKind,
    status: TowerStatus,
    resetsAt: number | null,
  ): ProviderError =>
    new ProviderError("usage_limit", message, { limitKind, status, resetsAt, retryable: false });
  const noCredit = (): ProviderError =>
    limit(
      `${name} says this account has no credit or allowance left. Add credit or pick a free model, then reopen the tower. (${said})`,
      "credit",
      "budget_frozen",
      null,
    );

  if (failure.status === null) {
    return new ProviderError(
      "provider_error",
      `Couldn't reach ${name}. Check the internet connection, then retry. (${said})`,
      { status: "maintenance", retryable: true },
    );
  }
  if (failure.status === 402) return noCredit();
  if (keyRefused(failure.status, `${failure.body} ${failure.message}`)) {
    // Some providers answer an empty allowance with 403 as well as 402.
    if (/insufficient|quota|balance|billing|payment/i.test(`${failure.body} ${failure.message}`))
      return noCredit();
    return new ProviderError(
      "unavailable",
      `${name} refused the key. Change it in Settings, under AI providers, then try again. (${said})`,
      { status: "for_lease", retryable: false },
    );
  }
  if (failure.status === 404) {
    return new ProviderError(
      "unavailable",
      `${name} doesn't know the model ${model || "it was asked for"}. It may have been retired: choose another model in Settings, under AI providers. (${said})`,
      { status: "maintenance", retryable: false, modelRefused: true },
    );
  }
  // Groq's 413 is the same limit: a request that alone is counted as more than a minute's tokens.
  if (failure.status === 429 || (failure.status === 413 && /rate_limit_exceeded/i.test(failure.body))) {
    const delay = retryDelayMs(failure, now);
    const daily = isDailyLimit(failure, provider.adapter) || (delay !== null && delay > SHORT_WAIT_MS);
    if (daily) {
      // The provider's own time when it gave a long one; else its fixed reset hour; else a day at most.
      const resetsAt =
        delay !== null && delay > SHORT_WAIT_MS
          ? now + delay
          : (nextDailyReset(provider.dailyReset, now) ?? now + 24 * HOUR);
      return limit(
        `${name}'s free allowance for today is used up. Back by ${clock(resetsAt)} UTC. (${said})`,
        "day",
        "on_break",
        resetsAt,
      );
    }
    const wait = delay ?? MINUTE;
    return limit(
      `${name} is rate limited. Back in ${wait < MINUTE ? `${Math.max(1, Math.ceil(wait / 1000))} seconds` : `${Math.ceil(wait / MINUTE)} minutes`}. (${said})`,
      "rate",
      "short_staffed",
      now + wait,
    );
  }
  const transient = [408, 409, 425, 500, 502, 503, 504, 529].includes(failure.status);
  return new ProviderError(
    "provider_error",
    transient
      ? `${name} is having trouble (${failure.status}). Retry in a few minutes. (${said})`
      : failure.status !== null && failure.status < 300
        ? `${name} answered, but with nothing the app can read. Try again in a few minutes. (${said})`
        : `${name} turned the request down (${failure.status}). (${said})`,
    // A 400 that names the model (not found, retired, not on this plan) is the model's refusal.
    { status: "maintenance", retryable: transient, modelRefused: !transient && modelNamed(failure) },
  );
}

/** Whether no answer came at all: the line dropped, or nothing was sent in time. */
export function isNetworkFailure(err: unknown): boolean {
  for (let at = err; at instanceof Error; at = at.cause) {
    if (at.name === "TimeoutError" || at.name === "AbortError") return true;
    if (at instanceof TypeError && /^(fetch failed|failed to fetch|terminated)$/i.test(at.message))
      return true;
    const code = (at as { code?: unknown }).code;
    if (typeof code === "string" && /^(E[A-Z]+|UND_ERR_[A-Z_]+)$/.test(code)) return true;
  }
  return false;
}

/** Whether a refusal's words are about the model itself: unknown, retired or not allowed. */
export function modelNamed(failure: CloudFailure): boolean {
  // The error's own message and code only: a raw body carries "invalid_request_error" on nearly every
  // 400, and a failed generation quotes the model's output, where "business model" is common.
  let message = "";
  let code = "";
  try {
    const parsed = JSON.parse(failure.body) as { error?: { message?: unknown; code?: unknown } | string };
    const err = parsed.error;
    if (typeof err === "string") message = err;
    else if (err) {
      message = typeof err.message === "string" ? err.message : "";
      code = typeof err.code === "string" ? err.code : "";
    }
  } catch {
    message = failure.message;
  }
  if (/model_not_found|model_decommissioned|model_not_available/i.test(code)) return true;
  return (
    /\bmodel\b[^\n]{0,80}\b(not found|does not exist|has been decommissioned|is decommissioned|deprecated|retired|no longer (available|supported)|not available|not supported|is not allowed|unknown)/i.test(
      message,
    ) || /\b(unknown|invalid|unsupported) model\b/i.test(message)
  );
}

/** What a tower's sign says while its provider has no key. */
export const noKeyReason = (name: string): string =>
  `${name} has no key. Add one in Settings, under AI providers.`;

export type StructuredMode = "json_schema" | "json_object" | "prompt";
const MODES: StructuredMode[] = ["json_schema", "json_object", "prompt"];

/**
 * Whether a refusal looks like "this way of asking for JSON isn't supported
 * here", so the next way is worth one request. A key, credit, rate or length
 * problem would fail the same way again.
 */
export function shouldStepDown(failure: CloudFailure): boolean {
  const text = `${failure.body} ${failure.message}`;
  if (failure.status === 400 || failure.status === 422) {
    return !/context.{0,8}(length|window)|too many tokens|maximum context|api.?key|max_tokens/i.test(text);
  }
  // OpenRouter with `require_parameters`: no host for the model takes the schema.
  return failure.status === 404 && /support|parameter|endpoints? found/i.test(text);
}

/**
 * Whether the provider threw the model's own answer away: it checks the answer against the schema itself, and one
 * that ran too long or didn't fit comes back as a refused request (Groq's `json_validate_failed`). Nothing is
 * wrong with the tower then. It was put down for maintenance over one such answer, and its people sat out the rest
 * of the round (round 25, 2026-12-24).
 */
export function answerThrownAway(failure: CloudFailure): boolean {
  if (failure.status !== 400 && failure.status !== 422) return false;
  return /json_validate_failed|before generating a valid document/i.test(
    `${failure.body} ${failure.message}`,
  );
}

/** Pull the JSON object out of a plain-text answer: fences and a sentence around it are common. */
export function extractJson(text: string): unknown {
  const unfenced = text.replace(/```(?:json)?/gi, "").trim();
  const start = unfenced.indexOf("{");
  const end = unfenced.lastIndexOf("}");
  if (start === -1 || end <= start) return text;
  try {
    return JSON.parse(unfenced.slice(start, end + 1));
  } catch {
    return text;
  }
}

/**
 * A structured answer that came back as a string holding the JSON object (Cloudflare's Llama 4
 * Scout, for the larger grading form; decision 341): the object inside. Anything else as it was.
 */
export function unwrapJsonString(output: unknown): unknown {
  if (typeof output !== "string") return output;
  const inner = extractJson(output);
  return inner !== null && typeof inner === "object" ? inner : output;
}

export interface CloudProviderOptions {
  config: CloudProviderConfig;
  /** Model settings by id (config/models.json). */
  models: Record<string, ModelConfig>;
  /** Where keys are read from. Entry points pass the process environment after loading `.env`. */
  keys: Record<string, string | undefined>;
  now: () => number;
  /** A fetch for tests: scripted responses in place of the network. */
  fetch?: typeof fetch;
  /** Called before each real request, for the build's per-provider allowance. Throws to refuse. */
  onRequest?: (providerId: string) => void;
}

export class CloudProvider implements ModelProvider {
  readonly id: string;
  readonly family: ModelFamily;
  readonly local = false;
  readonly oneWordProbs = false;
  private readonly key: string | undefined;
  private readonly keyVar: string;
  /** The way of asking for JSON that last worked for a model, when it wasn't the configured one. */
  private readonly workingMode = new Map<string, StructuredMode>();

  /** The address with any `{VAR}` filled from the keys (Cloudflare's account id); null if one is missing. */
  private readonly address: string | null;

  constructor(private readonly options: CloudProviderOptions) {
    const { config, keys } = options;
    this.id = config.id;
    this.family = config.family;
    this.keyVar =
      config.keyEnv.find((name) => (keys[name] ?? "").trim().length > 0) ?? (config.keyEnv[0] as string);
    const key = keys[this.keyVar]?.trim();
    this.address = fillAddress(config.baseUrl, keys);
    // A provider whose address needs a value that isn't there can't be called: treat it as keyless.
    this.key = key && key.length > 0 && this.address !== null ? key : undefined;
  }

  /** The key's last four characters, for Settings to say which key is held; never the key itself. */
  get keyEnds(): string | null {
    return this.key ? this.key.slice(-4) : null;
  }

  /** Whether a key is present. Without one the provider never makes a request. */
  get configured(): boolean {
    return this.key !== undefined;
  }

  /** Real requests count against the build's allowance; scripted ones in tests don't. */
  get isReal(): boolean {
    return this.options.fetch === undefined;
  }

  get name(): string {
    return this.options.config.name;
  }

  /**
   * The model ids the provider lists for this key (research 79, recommendation 6). A GET of its
   * model list, not a model call: it spends no allowance. Null without a key.
   */
  async listedModels(): Promise<string[] | null> {
    if (!this.key) return null;
    try {
      return await listModels(this.options.config, this.key, this.options.keys, this.options.fetch ?? fetch);
    } catch (err) {
      // The page shows what this says, and a service can hand the key back in it (decision 549).
      if (err instanceof ListRefused) throw new ListRefused(err.status, redactKeys(err.body, this.key));
      const said = err instanceof Error ? err.message : String(err);
      const clean = redactKeys(said, this.key);
      throw clean === said ? err : new Error(clean, { cause: err });
    }
  }

  /**
   * Whether the provider takes this key and still lists these models: its model list is read, which costs
   * no allowance. `ok` is null when that could not be found out, which is said as not checked, never as
   * fine: `message` tells a service that answered with an error from one that could not be reached.
   */
  async checkKey(
    models: readonly string[] = [],
  ): Promise<
    { ok: true } | { ok: false; status: TowerStatus; message: string } | { ok: null; message: string }
  > {
    if (!this.key) return { ok: false, status: "for_lease", message: noKeyReason(this.name) };
    try {
      const listed = await this.listedModels();
      await tryKey(this.options.config, this.key, models[0], this.options.fetch ?? fetch);
      const gone = listed && listed.length > 0 ? models.filter((m) => !listed.includes(m)) : [];
      if (gone.length > 0)
        return {
          ok: false,
          status: "maintenance",
          message: `${this.name} takes the key, but no longer lists ${gone.join(" or ")}. Pick another model in Settings, under AI providers.`,
        };
      return { ok: true };
    } catch (err) {
      if (!(err instanceof ListRefused))
        return {
          ok: null,
          message: isNetworkFailure(err)
            ? `${this.name} couldn't be reached. Check the internet connection, then try again.`
            : `${this.name} answered, but its list of models couldn't be read. Try again in a few minutes.`,
        };
      if (keyRefused(err.status, err.body))
        // The sign a refused call puts up, so the tower's panel offers the key for both.
        return {
          ok: false,
          status: "for_lease",
          message: `${this.name} refused this key. Copy it again from your ${this.name} account, or make a new one there.`,
        };
      if (
        models.length > 0 &&
        modelNamed({ status: err.status, headers: {}, body: err.body, message: err.body })
      )
        return {
          ok: false,
          status: "maintenance",
          message: `${this.name} answered, but doesn't have ${models.join(" or ")} for this key. Pick another model in Settings, under AI providers.`,
        };
      return {
        ok: null,
        message: `${this.name} answered with an error (${err.status}). Try again in a few minutes.`,
      };
    }
  }

  async health(): Promise<ProviderHealth> {
    // No request is made: a health check must not spend a free allowance.
    if (!this.configured)
      return { ok: false, status: "for_lease", message: noKeyReason(this.name), warnings: [] };
    const warnings = this.options.config.unverified.map((note) => `Not checked yet: ${note}`);
    return { ok: true, status: "open", message: `${this.name} has a key (${this.keyVar}).`, warnings };
  }

  private fetcher(): typeof fetch {
    const inner = this.options.fetch ?? fetch;
    return (async (...args: Parameters<typeof fetch>) => {
      if (this.isReal) this.options.onRequest?.(this.id);
      return inner(...args);
    }) as typeof fetch;
  }

  private languageModel(modelId: string): LanguageModel {
    const { config } = this.options;
    const settings = { apiKey: this.key as string, fetch: this.fetcher(), headers: config.headers };
    switch (config.adapter) {
      case "google":
        return createGoogleGenerativeAI({
          ...settings,
          ...(config.baseUrl ? { baseURL: config.baseUrl } : {}),
        })(modelId);
      case "groq":
        return createGroq({ ...settings, ...(config.baseUrl ? { baseURL: config.baseUrl } : {}) })(modelId);
      case "openrouter":
        // Only route to hosts that honour every parameter sent, the JSON schema included.
        return createOpenRouter(settings)(modelId, {
          provider: { require_parameters: true },
        }) as LanguageModel;
      case "openai-compatible":
        return createOpenAICompatible({
          ...settings,
          name: config.id,
          baseURL: this.address as string,
          supportsStructuredOutputs: true,
        }).chatModel(modelId);
      default:
        throw new ProviderError(
          "unavailable",
          `${this.name} is kept for reference only and can't be called.`,
          {
            status: "for_lease",
            retryable: false,
          },
        );
    }
  }

  async generate(req: GenerateRequest, signal: AbortSignal): Promise<GenerateResult> {
    try {
      return await this.ask(req, signal);
    } catch (err) {
      // Every message from here becomes an event: no key may ride along in one.
      if (err instanceof ProviderError)
        throw new ProviderError(err.kind, redactKeys(err.message, this.key), err.detail);
      throw new ProviderError(
        "provider_error",
        redactKeys(err instanceof Error ? err.message : String(err), this.key),
        {
          status: "maintenance",
          retryable: false,
        },
      );
    }
  }

  private async ask(req: GenerateRequest, signal: AbortSignal): Promise<GenerateResult> {
    const { config, models, now } = this.options;
    if (!this.configured) {
      throw new ProviderError("unavailable", noKeyReason(this.name), {
        status: "for_lease",
        retryable: false,
      });
    }
    // The injected clock, so a scripted run records the same durations every time.
    const started = now();
    const model = models[req.model];
    const configured = model?.structured ?? config.structured;
    const first = this.workingMode.get(req.model) ?? configured;
    const finish = (
      data: unknown,
      usage: TokenUsage,
      served: string | undefined,
      rawCost: unknown,
    ): GenerateResult => ({
      data,
      usage,
      // A free tier charges nothing; OpenRouter reports what a paid route really cost.
      costUsd: typeof rawCost === "number" && rawCost > 0 ? rawCost : null,
      equivCostUsd: null,
      durationMs: Math.max(0, now() - started),
      // The configured id keeps prices and families attached, even when the host names its own build.
      model: served && models[served] ? served : req.model,
    });
    const withSchema = `${req.prompt}\n\nAnswer with one JSON object and nothing else. It must fit this JSON Schema:\n${JSON.stringify(req.jsonSchema)}`;

    let firstFailure: ProviderError | null = null;
    for (const mode of MODES.slice(MODES.indexOf(first))) {
      try {
        const result = await generateText({
          model: this.languageModel(req.model),
          system: req.system,
          // Without a schema in the request, the schema goes in the prompt (which also names "JSON", as DeepSeek requires).
          prompt: mode === "json_schema" ? req.prompt : withSchema,
          ...(mode === "json_schema"
            ? { output: Output.object({ schema: jsonSchema(req.jsonSchema) }) }
            : mode === "json_object"
              ? { output: Output.json() }
              : {}),
          maxRetries: 0,
          temperature: req.temperature,
          seed: req.seed,
          ...(config.sendOutputCap && req.maxOutputTokens
            ? { maxOutputTokens: req.maxOutputTokens + config.thinkingAllowance }
            : {}),
          abortSignal: signal,
          ...(model?.providerOptions
            ? {
                providerOptions: {
                  // The SDK files options under the adapter's own name.
                  [config.adapter === "openai-compatible" ? config.id : config.adapter]:
                    model.providerOptions,
                } as Parameters<typeof generateText>[0]["providerOptions"],
              }
            : {}),
        });
        if (mode !== configured) this.workingMode.set(req.model, mode);
        return finish(
          mode === "prompt" ? extractJson(result.text) : unwrapJsonString(result.output),
          usageOf(result.usage),
          result.response.modelId,
          (result.usage.raw as { cost?: unknown } | undefined)?.cost,
        );
      } catch (err) {
        if (err instanceof ProviderError) throw err;
        if (NoObjectGeneratedError.isInstance(err)) {
          // The model answered, but not with JSON. Hand the text on: validation fails and the call function retries once.
          if (mode !== configured) this.workingMode.set(req.model, mode);
          return finish(extractJson(err.text ?? ""), usageOf(err.usage), err.response?.modelId, undefined);
        }
        if (signal.aborted) {
          throw new ProviderError("timeout", `${this.name} took too long and the call was stopped.`, {
            retryable: false,
            status: "short_staffed",
          });
        }
        // A line that dropped without a cause reaches here as it is, and was called an unreadable answer.
        if (!APICallError.isInstance(err) && !isNetworkFailure(err)) {
          // An answer came back in a shape the adapter couldn't read (NVIDIA's 202 "pending", say).
          const message = redactKeys(err instanceof Error ? err.message : String(err), this.key);
          throw new ProviderError(
            "provider_error",
            `${this.name} answered in a form the app couldn't read. Try again, and if it keeps happening pick another model in Settings. (${message.replace(/\s+/g, " ").slice(0, 160)})`,
            { status: "maintenance", retryable: false },
          );
        }
        // Before anything is cut to length: half a key at the cut looks like no key and was kept.
        const failure: CloudFailure = APICallError.isInstance(err)
          ? {
              status: err.statusCode ?? null,
              headers: lowerKeys(err.responseHeaders),
              body: redactKeys(err.responseBody ?? "", this.key),
              message: redactKeys(err.message, this.key),
            }
          : {
              status: null,
              headers: {},
              body: "",
              message: redactKeys(err instanceof Error ? err.message : String(err), this.key),
            };
        // An answer that can't be used, as one that came and didn't fit: the call asks once more, and the tower stays
        // open. It says nothing against the way of asking. Asking the next way at once went past the gate with a
        // larger request, in a minute the lost answer had filled, and Groq refused it (decision 560).
        if (answerThrownAway(failure)) {
          if (mode !== configured) this.workingMode.set(req.model, mode);
          return finish(
            `${this.name} threw the answer away: it ran too long or didn't fit the form.`,
            usageOf(undefined),
            undefined,
            undefined,
          );
        }
        // Report the first refusal if every way of asking fails: it names the real problem.
        firstFailure ??= mapCloudFailure(config, failure, now(), req.model);
        if (mode !== "prompt" && shouldStepDown(failure)) continue;
        throw firstFailure;
      }
    }
    throw (
      firstFailure ??
      new ProviderError("provider_error", `${this.name} gave no answer.`, { retryable: false })
    );
  }
}

function lowerKeys(headers: Record<string, string> | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers ?? {})) out[key.toLowerCase()] = value;
  return out;
}

interface SdkUsage {
  inputTokens?: number;
  outputTokens?: number;
  inputTokenDetails?: { noCacheTokens?: number; cacheReadTokens?: number; cacheWriteTokens?: number };
  outputTokenDetails?: { textTokens?: number; reasoningTokens?: number };
}

/** The SDK's usage as ours: input without cache reads, output without reasoning. */
export function usageOf(usage: SdkUsage | undefined): TokenUsage {
  const cacheRead = usage?.inputTokenDetails?.cacheReadTokens ?? 0;
  const cacheWrite = usage?.inputTokenDetails?.cacheWriteTokens ?? 0;
  const reasoning = usage?.outputTokenDetails?.reasoningTokens ?? 0;
  return {
    input:
      usage?.inputTokenDetails?.noCacheTokens ??
      Math.max(0, (usage?.inputTokens ?? 0) - cacheRead - cacheWrite),
    output: usage?.outputTokenDetails?.textTokens ?? Math.max(0, (usage?.outputTokens ?? 0) - reasoning),
    cacheRead,
    cacheWrite,
    reasoning,
  };
}
