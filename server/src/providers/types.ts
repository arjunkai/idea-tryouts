import type {
  CallPurpose,
  CallTimings,
  LimitKind,
  ModelFamily,
  TokenUsage,
  TowerStatus,
} from "@agent-city/shared";

/**
 * One interface for every model source.
 * Recorded in docs/architecture.md.
 *
 * Providers return the model's answer unvalidated. The one call function
 * (../call.ts) validates it with Zod, applies the retry rule, asks the usage
 * gate, records usage and emits the call events. No other code calls a
 * provider directly.
 */

export interface GenerateRequest {
  model: string;
  /** Stable part first (persona, traits), so prompt caching works where supported. */
  system: string;
  /** The round-specific part. */
  prompt: string;
  /** JSON Schema for the structured answer. */
  jsonSchema: Record<string, unknown>;
  purpose: CallPurpose;
  /**
   * The structured inputs the prompt was rendered from. The mock provider
   * answers from these; real providers ignore them.
   */
  input: unknown;
  temperature?: number;
  /** Context window to request (Ollama `num_ctx`). */
  numCtx?: number;
  /** A sampling seed, where the provider takes one. */
  seed?: number;
  /** Reasoning effort, where the provider takes one. */
  effort?: string;
  /** The most output tokens the answer's form could need: a guard against runaways, where the provider takes one. */
  maxOutputTokens?: number;
  /**
   * Ask for one word from this list instead of JSON. A provider that exposes token
   * probabilities returns `{ answer, probs }` with the first token's probability of
   * each word; others answer through the JSON schema as usual with `probs: null`.
   */
  oneWord?: readonly string[];
}

export interface GenerateResult {
  /** The parsed JSON the model returned, or its raw text when that wasn't JSON. Not yet validated. */
  data: unknown;
  usage: TokenUsage;
  /** Money actually charged for this call, or null. */
  costUsd: number | null;
  /** What the call would have cost on a paid API, when it was free to the user; or null. */
  equivCostUsd: number | null;
  durationMs: number;
  /** The model that actually answered. */
  model: string;
  /** Where the time went, where the provider says. */
  timings?: CallTimings;
  /** The answer stopped at its output cap, so what came back is cut off. */
  truncated?: boolean;
}

export interface ProviderHealth {
  ok: boolean;
  /** The tower status this health maps to when it isn't ok. */
  status: TowerStatus;
  /** Plain words: what happened and what to do. */
  message: string;
  warnings: string[];
  version?: string;
  models?: string[];
}

export type ProviderErrorKind = "usage_limit" | "unavailable" | "timeout" | "provider_error" | "aborted";

export class ProviderError extends Error {
  constructor(
    readonly kind: ProviderErrorKind,
    message: string,
    readonly detail: {
      /** For usage limits: which one, and when it resets if known. */
      limitKind?: LimitKind;
      resetsAt?: number | null;
      /** Whether trying once more could help. */
      retryable?: boolean;
      /** The tower status to show. */
      status?: TowerStatus;
      /**
       * The provider refused the model itself (unknown, retired, or the request turned down as
       * not allowed for it): another try fails the same way, and another model is the fix
       * (decision 395).
       */
      modelRefused?: boolean;
    } = {},
  ) {
    super(message);
    this.name = "ProviderError";
  }
}

export interface ModelProvider {
  /** "mock", "ollama", "claude-cli", ... */
  id: string;
  /** The provider's default family; a model's own family comes from config/models.json. */
  family: ModelFamily;
  /** Local providers run on this machine and are never switched off by AGENT_CITY_REAL_PROVIDERS. */
  local: boolean;
  /** Whether one-word calls come back with token probabilities. Without them the caller samples repeatedly. */
  readonly oneWordProbs?: boolean;
  health(): Promise<ProviderHealth>;
  generate(req: GenerateRequest, signal: AbortSignal): Promise<GenerateResult>;
  embed?(texts: string[], signal?: AbortSignal): Promise<number[][]>;
  /** Load a model ahead of a round, where that takes time (Ollama). */
  warm?(model: string, signal?: AbortSignal): Promise<void>;
  /** Release temp files and child processes. */
  dispose?(): Promise<void>;
}

export function cosine(a: readonly number[], b: readonly number[]): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    const x = a[i] as number;
    const y = b[i] as number;
    dot += x * y;
    na += x * x;
    nb += y * y;
  }
  if (na === 0 || nb === 0) return 0;
  return dot / Math.sqrt(na * nb);
}
