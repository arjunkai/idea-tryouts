import { freemem } from "node:os";
import type { CallTimings, TokenUsage } from "@agent-city/shared";
import type { OllamaConfig } from "../config";
import type { LoadedModel } from "../machine";
import {
  type GenerateRequest,
  type GenerateResult,
  type ModelProvider,
  ProviderError,
  type ProviderHealth,
} from "./types";

/**
 * Ollama through its native API (`/api/chat`, `/api/embed`), never the
 * OpenAI-compatible `/v1`: only the native API exposes logprobs, which
 * chunk 02 needs.
 *
 * Rules that came out of testing on this machine (research 27):
 * - `think: false` on every structured call. With thinking on, qwen3.5:4b
 *   wrote 8,156 thinking tokens and returned invalid JSON.
 * - Always send `options.num_ctx`; the default of 4096 truncates silently.
 * - One local call at a time, batched by model. The usage gate's local queue
 *   does that, so this class doesn't queue anything itself.
 */

/**
 * Where a call's time went, in ms, when Ollama says (research 68, fix 7): a call's duration alone
 * mixes loading the model with the work, so a slow call couldn't be told from a reload.
 */
function timingsOf(response: ChatResponse): CallTimings | undefined {
  if (response.load_duration === undefined && response.eval_duration === undefined) return undefined;
  const ms = (ns: number | undefined): number => Math.round((ns ?? 0) / 1e6);
  return {
    loadMs: ms(response.load_duration),
    promptMs: ms(response.prompt_eval_duration),
    outputMs: ms(response.eval_duration),
  };
}

interface ChatResponse {
  model?: string;
  message?: { content?: string; thinking?: string };
  done?: boolean;
  done_reason?: string;
  total_duration?: number;
  /** Nanoseconds spent loading the model, reading the prompt and writing the answer. */
  load_duration?: number;
  prompt_eval_duration?: number;
  eval_duration?: number;
  prompt_eval_count?: number;
  eval_count?: number;
  error?: string;
  /** Present when the request set `logprobs: true` (checked on 0.40.18). */
  logprobs?: Array<{
    token: string;
    logprob: number;
    top_logprobs?: Array<{ token: string; logprob: number }>;
  }>;
}

interface PsModel {
  name: string;
  size: number;
  size_vram: number;
  context_length?: number;
  details?: { parameter_size?: string; quantization_level?: string };
}

/**
 * Ollama's model server keeps the state of every prompt it has answered in main memory, up to 8 GB a
 * model ("prompt cache is enabled, size limit: 8192 MiB", about 200 MB a prompt here), whatever the
 * graphics card holds. On a 16 GB laptop a round filled it and Windows began to swap (decision 548).
 * It can't be told not to per call, so the model is let go and loaded afresh, which costs about 13 s:
 * only when the computer is short, and only once there is something worth getting back.
 */
const SHORT_OF_MEMORY = 2 * 1024 ** 3;
const PROMPTS_WORTH_FREEING = 8;

/** embeddinggemma has a 2K-token context; longer texts are embedded in chunks and averaged. */
const EMBED_CHUNK_CHARS = 5000;

export class OllamaProvider implements ModelProvider {
  readonly id = "ollama";
  readonly family = "qwen" as const;
  readonly local = true;
  readonly oneWordProbs = true;

  constructor(
    private readonly config: OllamaConfig,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly freeBytes: () => number = freemem,
  ) {}

  /** Prompts each model has answered since it was last let go. */
  private readonly answered = new Map<string, number>();

  /** After a call: short of memory, let go of the model that holds the most prompts. Never fails a call. */
  private async makeRoom(justUsed: string): Promise<void> {
    this.answered.set(justUsed, (this.answered.get(justUsed) ?? 0) + 1);
    if (this.freeBytes() >= SHORT_OF_MEMORY) return;
    const [model, prompts] = [...this.answered].reduce((a, b) => (b[1] > a[1] ? b : a));
    if (prompts < PROMPTS_WORTH_FREEING) return;
    this.answered.delete(model);
    try {
      await this.request(
        "/api/generate",
        { model, keep_alive: 0, stream: false },
        AbortSignal.timeout(10_000),
      );
    } catch {
      // The answer is in hand; the next call says whether Ollama is still there.
    }
  }

  private url(path: string): string {
    return `${this.config.baseUrl.replace(/\/$/, "")}${path}`;
  }

  private notRunning(): ProviderError {
    // Said as what to do, not where it was looked for (2026-12-20): on this computer it is the Ollama app; elsewhere, the machine it runs on.
    const host = this.config.baseUrl.replace(/^https?:\/\//, "").replace(/\/.*$/, "");
    const local = /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(host);
    const said = local
      ? "Ollama isn't running on this computer. Open the Ollama app, then reopen the tower."
      : `Ollama isn't responding at ${host}. Start it there, then reopen the tower.`;
    return new ProviderError("unavailable", said, {
      status: "power_cut",
      retryable: false,
    });
  }

  private async request<T>(path: string, body: unknown | undefined, signal?: AbortSignal): Promise<T> {
    let response: Response;
    try {
      response = await this.fetchImpl(this.url(path), {
        method: body === undefined ? "GET" : "POST",
        headers: body === undefined ? undefined : { "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal,
      });
    } catch {
      if (signal?.aborted) {
        throw new ProviderError("timeout", "The local model took too long and the call was stopped.", {
          retryable: false,
          status: "short_staffed",
        });
      }
      throw this.notRunning();
    }
    const text = await response.text();
    if (!response.ok) {
      let message = text;
      try {
        message = (JSON.parse(text) as { error?: string }).error ?? text;
      } catch {
        // keep the raw text
      }
      if (response.status === 404 || /not found|pull/i.test(message)) {
        throw new ProviderError(
          "unavailable",
          `Ollama doesn't have that model: ${message.trim()}. Pull it with "ollama pull", then retry.`,
          {
            status: "power_cut",
            retryable: false,
          },
        );
      }
      throw new ProviderError(
        "provider_error",
        `Ollama returned an error (${response.status}): ${message.trim().slice(0, 200)}`,
        {
          status: "maintenance",
          retryable: response.status >= 500,
        },
      );
    }
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new ProviderError("provider_error", "Ollama answered with something that isn't JSON.", {
        status: "maintenance",
        retryable: true,
      });
    }
  }

  async health(): Promise<ProviderHealth> {
    let tags: { models?: Array<{ name: string }> };
    try {
      tags = await this.request("/api/tags", undefined, AbortSignal.timeout(5000));
    } catch (err) {
      const message = err instanceof ProviderError ? err.message : this.notRunning().message;
      return { ok: false, status: "power_cut", message, warnings: [] };
    }
    const installed = (tags.models ?? []).map((m) => m.name);
    const has = (model: string): boolean =>
      installed.includes(model) ||
      installed.includes(`${model}:latest`) ||
      installed.some((n) => n.split(":")[0] === model);
    const missing = this.config.requiredModels.filter((m) => !has(m));
    const warnings: string[] = [];
    let version: string | undefined;
    try {
      version = (
        await this.request<{ version?: string }>("/api/version", undefined, AbortSignal.timeout(3000))
      ).version;
    } catch {
      // The version is only for display.
    }
    try {
      const ps = await this.request<{ models?: PsModel[] }>("/api/ps", undefined, AbortSignal.timeout(3000));
      for (const model of ps.models ?? []) {
        if (model.size > 0 && model.size_vram < model.size * 0.97) {
          const pct = Math.round((model.size_vram / model.size) * 100);
          warnings.push(`${model.name} only fits ${pct}% in GPU memory, so it will run slowly.`);
        }
      }
    } catch {
      // A missing /api/ps is not a reason to close the tower.
    }
    if (missing.length > 0) {
      return {
        ok: false,
        status: "power_cut",
        message: `Ollama is running but is missing ${missing.join(", ")}. Run "ollama pull ${missing[0]}", then retry.`,
        warnings,
        version,
        models: installed,
      };
    }
    return { ok: true, status: "open", message: "Ollama is running.", warnings, version, models: installed };
  }

  /** The models Ollama has loaded now, for the Usage page (decision 282). Empty when it is not running. */
  async loaded(): Promise<LoadedModel[]> {
    try {
      const ps = await this.request<{ models?: PsModel[] }>("/api/ps", undefined, AbortSignal.timeout(3000));
      return (ps.models ?? []).map((m) => ({
        name: m.name,
        sizeBytes: m.size,
        gpuShare: m.size > 0 ? Math.min(1, m.size_vram / m.size) : 0,
        context: m.context_length ?? null,
        parameters: m.details?.parameter_size ?? null,
        quantization: m.details?.quantization_level ?? null,
      }));
    } catch {
      return [];
    }
  }

  async warm(model: string, signal?: AbortSignal): Promise<void> {
    // An empty generate call loads the model. The first load after a pull or a reboot can take minutes.
    await this.request(
      "/api/generate",
      { model, keep_alive: this.config.keepAlive, stream: false },
      signal ?? AbortSignal.timeout(this.config.warmTimeoutMs),
    );
  }

  /**
   * One word, with the first token's probabilities. No `format` (a JSON schema would
   * replace the word with a quoted string and spread the probability over brackets),
   * `logprobs` on. Tokens are matched by their trimmed lower-case text, so "Yes",
   * " yes" and "yes" all count as yes.
   */
  private async oneWord(req: GenerateRequest, words: readonly string[], signal: AbortSignal) {
    const started = performance.now();
    const response = await this.request<ChatResponse>(
      "/api/chat",
      {
        model: req.model,
        messages: [
          { role: "system", content: req.system },
          { role: "user", content: req.prompt },
        ],
        think: false,
        stream: false,
        logprobs: true,
        top_logprobs: 10,
        keep_alive: this.config.keepAlive,
        options: {
          num_ctx: req.numCtx ?? this.config.numCtx,
          temperature: req.temperature ?? 0,
          num_predict: 4,
          ...(req.seed === undefined ? {} : { seed: req.seed }),
        },
      },
      signal,
    );
    if (response.error) {
      throw new ProviderError("provider_error", `Ollama returned an error: ${response.error}`, {
        status: "maintenance",
        retryable: true,
      });
    }
    const clean = (text: string): string =>
      text
        .trim()
        .toLowerCase()
        .replace(/[^a-z]/g, "");
    const said = clean(response.message?.content ?? "");
    const answer = words.find((w) => said === w) ?? words.find((w) => said.startsWith(w)) ?? said;
    let probs: Record<string, number> | null = null;
    const first = response.logprobs?.[0];
    if (first?.top_logprobs && first.top_logprobs.length > 0) {
      probs = {};
      for (const word of words) probs[word] = 0;
      for (const candidate of first.top_logprobs) {
        const token = clean(candidate.token);
        if (token.length === 0) continue;
        // A word split into pieces ("un" + "known") still counts through its first piece.
        const word =
          words.find((w) => w === token) ?? words.find((w) => token.length >= 2 && w.startsWith(token));
        if (word) probs[word] = (probs[word] as number) + Math.exp(candidate.logprob);
      }
    }
    const usage: TokenUsage = {
      input: response.prompt_eval_count ?? 0,
      output: response.eval_count ?? 0,
      cacheRead: 0,
      cacheWrite: 0,
      reasoning: 0,
    };
    const durationMs = response.total_duration ? response.total_duration / 1e6 : performance.now() - started;
    return {
      data: { answer, probs },
      usage,
      costUsd: null,
      equivCostUsd: null,
      durationMs,
      model: response.model ?? req.model,
      timings: timingsOf(response),
    };
  }

  async generate(req: GenerateRequest, signal: AbortSignal): Promise<GenerateResult> {
    const result = await (req.oneWord
      ? this.oneWord(req, req.oneWord, signal)
      : this.structured(req, signal));
    await this.makeRoom(req.model);
    return result;
  }

  private async structured(req: GenerateRequest, signal: AbortSignal): Promise<GenerateResult> {
    const started = performance.now();
    const response = await this.request<ChatResponse>(
      "/api/chat",
      {
        model: req.model,
        messages: [
          { role: "system", content: req.system },
          { role: "user", content: req.prompt },
        ],
        format: req.jsonSchema,
        think: false,
        stream: false,
        keep_alive: this.config.keepAlive,
        options: {
          num_ctx: req.numCtx ?? this.config.numCtx,
          temperature: req.temperature ?? 0.8,
          ...(req.seed === undefined ? {} : { seed: req.seed }),
          // No answer may run past its form's limits, nor past the context (research 68, fix 6).
          ...(req.maxOutputTokens === undefined
            ? {}
            : { num_predict: Math.min(req.maxOutputTokens, req.numCtx ?? this.config.numCtx) }),
        },
      },
      signal,
    );
    if (response.error) {
      throw new ProviderError("provider_error", `Ollama returned an error: ${response.error}`, {
        status: "maintenance",
        retryable: true,
      });
    }
    const content = response.message?.content ?? "";
    let data: unknown = content;
    try {
      data = JSON.parse(content);
    } catch {
      // Left as text; the call function's validation turns it into a retry.
    }
    const usage: TokenUsage = {
      input: response.prompt_eval_count ?? 0,
      output: response.eval_count ?? 0,
      cacheRead: 0,
      cacheWrite: 0,
      reasoning: 0,
    };
    const durationMs = response.total_duration ? response.total_duration / 1e6 : performance.now() - started;
    return {
      data,
      usage,
      costUsd: null,
      equivCostUsd: null,
      durationMs,
      model: response.model ?? req.model,
      timings: timingsOf(response),
      // Ollama stops at num_predict with this reason; the answer is cut off.
      ...(response.done_reason === "length" ? { truncated: true } : {}),
    };
  }

  async embed(texts: string[], signal?: AbortSignal): Promise<number[][]> {
    const out: number[][] = [];
    // Short texts go in one request; long ones are chunked and averaged.
    const short = texts.every((t) => t.length <= EMBED_CHUNK_CHARS);
    if (short) {
      const response = await this.request<{ embeddings?: number[][] }>(
        "/api/embed",
        { model: this.config.embedModel, input: texts, keep_alive: this.config.keepAlive },
        signal ?? AbortSignal.timeout(this.config.timeoutMs),
      );
      if (!response.embeddings || response.embeddings.length !== texts.length) {
        throw new ProviderError("provider_error", "Ollama returned the wrong number of embeddings.", {
          status: "maintenance",
          retryable: true,
        });
      }
      return response.embeddings;
    }
    for (const text of texts) {
      const chunks: string[] = [];
      for (let i = 0; i < text.length; i += EMBED_CHUNK_CHARS)
        chunks.push(text.slice(i, i + EMBED_CHUNK_CHARS));
      const response = await this.request<{ embeddings?: number[][] }>(
        "/api/embed",
        { model: this.config.embedModel, input: chunks, keep_alive: this.config.keepAlive },
        signal ?? AbortSignal.timeout(this.config.timeoutMs),
      );
      const vectors = response.embeddings ?? [];
      const dims = vectors[0]?.length ?? 0;
      const mean = new Array<number>(dims).fill(0);
      for (const v of vectors)
        for (let i = 0; i < dims; i++) mean[i] = (mean[i] as number) + (v[i] as number) / vectors.length;
      out.push(mean);
    }
    return out;
  }
}
