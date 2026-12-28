import { castFor, minimalInstance } from "@agent-city/shared";
import type { App } from "../app";
import { type AppConfig, CloudProviderConfig } from "../config";

/**
 * A fake `fetch` for the cloud providers, so tests never reach the network.
 *
 * It answers in the two wire shapes the AI SDK adapters speak: OpenAI chat
 * completions (Groq, OpenRouter, NVIDIA and the rest) and Gemini's
 * `generateContent`. Answers are the smallest valid instance of the schema
 * that was sent, so the adapter's parsing and the call function's validation
 * run for real.
 *
 * These shapes were written from each provider's API documentation, not recorded from live calls:
 * no key existed on the build machine.
 */

export interface CloudRequest {
  url: string;
  host: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
  model: string;
  /** The JSON Schema the request carried, from the API field or from a JSON-mode prompt. */
  schema: unknown;
  system: string;
  prompt: string;
}

export interface FakeCloudOptions {
  /** Return a Response to answer a request yourself (a 429, a 401), or null to answer normally. */
  intercept?: (request: CloudRequest, index: number) => Response | null;
  /** Build the answer object yourself. */
  answer?: (request: CloudRequest) => unknown;
  /** Answer with text that isn't JSON this many times before behaving. */
  junk?: number;
  /**
   * The model ids a GET of `/models` lists, by host (`npm run models:check`). Gemini's answer
   * comes in pages of `pageSize` names; the others in OpenAI's `data` shape. A host not named
   * here lists nothing.
   */
  listed?: Record<string, string[]>;
  /** Gemini's page size for the list, to test paging. */
  pageSize?: number;
}

/** A model list, in the shape the host's provider answers with (written from docs, not recorded). */
function listAnswer(url: URL, ids: readonly string[], pageSize: number): Response {
  if (url.host.includes("googleapis.com")) {
    const from = Number(url.searchParams.get("pageToken") ?? 0);
    const page = ids.slice(from, from + pageSize);
    const next = from + pageSize < ids.length ? String(from + pageSize) : undefined;
    return jsonResponse(200, {
      models: page.map((id) => ({ name: `models/${id}`, supportedGenerationMethods: ["generateContent"] })),
      ...(next ? { nextPageToken: next } : {}),
    });
  }
  return jsonResponse(200, {
    object: "list",
    data: ids.map((id) => ({ id, object: "model", created: 1_795_000_000, owned_by: "someone" })),
  });
}

export interface FakeCloud {
  fetch: typeof fetch;
  requests: CloudRequest[];
}

export function jsonResponse(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map((part) => (part as { text?: string }).text ?? "").join("");
  return "";
}

function parse(url: string, headers: Record<string, string>, body: Record<string, unknown>): CloudRequest {
  const host = new URL(url).host;
  if (host.includes("googleapis.com")) {
    const config = (body.generationConfig ?? {}) as {
      responseJsonSchema?: unknown;
      responseSchema?: unknown;
    };
    const contents = (body.contents ?? []) as Array<{ parts?: Array<{ text?: string }> }>;
    const system = (body.systemInstruction as { parts?: Array<{ text?: string }> } | undefined)?.parts;
    return {
      url,
      host,
      headers,
      body,
      model: /models\/([^:]+):/.exec(url)?.[1] ?? "",
      schema: config.responseJsonSchema ?? config.responseSchema,
      system: (system ?? []).map((p) => p.text ?? "").join(""),
      prompt: contents
        .flatMap((c) => c.parts ?? [])
        .map((p) => p.text ?? "")
        .join(""),
    };
  }
  const messages = (body.messages ?? []) as Array<{ role: string; content: unknown }>;
  const prompt = textOf(messages.filter((m) => m.role === "user").at(-1)?.content);
  const format = body.response_format as { json_schema?: { schema?: unknown } } | undefined;
  let schema = format?.json_schema?.schema;
  if (schema === undefined) {
    // JSON mode: the provider put the schema at the end of the prompt.
    const inPrompt = /It must fit this JSON Schema:\n([\s\S]+?)(?:\n\nYour last answer|$)/.exec(prompt)?.[1];
    if (inPrompt) {
      try {
        schema = JSON.parse(inPrompt);
      } catch {
        schema = undefined;
      }
    }
  }
  return {
    url,
    host,
    headers,
    body,
    model: String(body.model ?? ""),
    schema,
    system: textOf(messages.find((m) => m.role === "system")?.content),
    prompt,
  };
}

export function fakeCloud(options: FakeCloudOptions = {}): FakeCloud {
  const requests: CloudRequest[] = [];
  let junkLeft = options.junk ?? 0;
  const fetchImpl = (async (...args: Parameters<typeof fetch>) => {
    const [input, init] = args;
    const url = String(input instanceof Request ? input.url : input);
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((value, key) => {
      headers[key.toLowerCase()] = value;
    });
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
    const request = parse(url, headers, body);
    requests.push(request);
    const scripted = options.intercept?.(request, requests.length - 1);
    if (scripted) return scripted;
    const parsed = new URL(url);
    if ((init?.method ?? "GET").toUpperCase() === "GET" && parsed.pathname.endsWith("/models"))
      return listAnswer(parsed, options.listed?.[parsed.host] ?? [], options.pageSize ?? 1000);
    let content: string;
    if (junkLeft > 0) {
      junkLeft -= 1;
      content = "Sure! Here is my answer: {";
    } else {
      // The persona's name salts the strings, so each agent's draft is its own.
      const salt = /You are ([^,.\n]+)/.exec(request.system)?.[1] ?? "";
      content = JSON.stringify(
        options.answer ? options.answer(request) : minimalInstance(request.schema, "sample", salt),
      );
    }
    const promptTokens = Math.ceil((request.system.length + request.prompt.length) / 4);
    const outputTokens = Math.ceil(content.length / 4);
    if (request.host.includes("googleapis.com")) {
      return jsonResponse(200, {
        candidates: [
          { content: { role: "model", parts: [{ text: content }] }, finishReason: "STOP", index: 0 },
        ],
        usageMetadata: {
          promptTokenCount: promptTokens,
          candidatesTokenCount: outputTokens,
          totalTokenCount: promptTokens + outputTokens,
        },
        modelVersion: request.model,
      });
    }
    return jsonResponse(
      200,
      {
        id: `chatcmpl-${requests.length}`,
        object: "chat.completion",
        created: 1_795_000_000,
        model: request.model,
        choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }],
        usage: {
          prompt_tokens: promptTokens,
          completion_tokens: outputTokens,
          total_tokens: promptTokens + outputTokens,
        },
      },
      { "x-ratelimit-remaining-requests": "999", "x-ratelimit-reset-requests": "1m26.4s" },
    );
  }) as typeof fetch;
  return { fetch: fetchImpl, requests };
}

/** Keys for every cloud tower, for a test that wants them all configured. */
export const FAKE_CLOUD_KEYS: Record<string, string> = {
  GEMINI_API_KEY: "test-gemini",
  GROQ_API_KEY: "test-groq",
  OPENROUTER_API_KEY: "test-openrouter",
  NVIDIA_API_KEY: "test-nvidia",
};

/**
 * A made-up paid provider and its tower, for tests only. The config has no paid cloud tower
 * today (the one it had was taken out on 2026-12-21, decision 472), but the app must still
 * charge one at its table price, hold it to dollar caps, keep its judge out of stage C until paid
 * towers are allowed, and ask for JSON in the prompt of a provider that takes no
 * `response_format`. Nothing here is a real service: the names say so, and the fake fetch
 * answers its host in the OpenAI shape like any other.
 */
export const PAID = {
  provider: "paidco",
  tower: "paidco",
  model: "paid-1",
  host: "api.paidco.test",
  keyEnv: "PAIDCO_API_KEY",
  judge: "h2h-paidco",
} as const;

/** The stand-in's key, to add to a test's keys. */
export const PAID_KEYS: Record<string, string> = { [PAID.keyEnv]: "test-paidco" };

/** A copy of the config with the stand-in added: its provider, tower, model, limits and head-to-head judge. */
export function withPaidTower(config: AppConfig): AppConfig {
  const like = config.towers.find((tower) => config.cloud[tower.providerId]);
  if (!like) throw new Error("The config has no cloud tower to model the stand-in on.");
  const judges = [...config.headToHeadJudges];
  // After the cloud judges and before the local ones, where a paid tower's judge stood.
  const local = judges.findIndex((judge) => !config.cloud[judge.providerId]);
  judges.splice(local === -1 ? judges.length : local, 0, {
    id: PAID.judge,
    name: "Paidco comparer",
    providerId: PAID.provider,
    towerId: PAID.tower,
    model: PAID.model,
    family: "other",
    league: "real",
  });
  return {
    ...config,
    towers: [
      ...config.towers,
      {
        ...like,
        id: PAID.tower,
        name: "Paidco Tower",
        providerId: PAID.provider,
        family: "other",
        policy: "api",
        dataUse: "may train",
        colour: "#e2b21c",
        shape: "depot",
        blurb: "A stand-in for tests: a tower that costs money.",
        enabled: true,
        model: PAID.model,
        modelByTitle: {},
        fallbackModels: [],
      },
    ],
    cloud: {
      ...config.cloud,
      [PAID.provider]: CloudProviderConfig.parse({
        id: PAID.provider,
        name: "Paidco",
        operator: "Nobody: a stand-in for tests",
        docs: "https://docs.paidco.test/",
        adapter: "openai-compatible",
        baseUrl: `https://${PAID.host}/v1`,
        keyEnv: [PAID.keyEnv],
        family: "other",
        dataUse: "may train",
        dataUseNote: "A stand-in for tests: it has no terms, so it is counted as 'may train'.",
        access: "paid",
        role: "tower",
        structured: "prompt",
        dailyReset: "rolling",
      }),
    },
    models: {
      ...config.models,
      [PAID.model]: {
        family: "other",
        tokensPerSecond: 80,
        checked: "2026-12-21",
        prices: [
          {
            validFrom: "2026-11-01",
            inputPerM: 0.3,
            outputPerM: 1.2,
            cacheReadPerM: 0.006,
            cacheWritePerM: 0,
          },
        ],
      },
    },
    limits: {
      ...config.limits,
      byTower: {
        ...config.limits.byTower,
        [PAID.tower]: { concurrency: 1, requestsPerMinute: 20, usdPerRound: 0.25, usdPerDay: 1 },
      },
    },
    headToHeadJudges: judges,
  };
}

/**
 * Give the stand-in tower a head and one member of staff, so it can play a round: it has no cast
 * of its own, so two people are copied from another tower's under new names.
 */
export function hirePaidStaff(app: Pick<App, "store">, like = "nvidia"): void {
  const people = castFor(like)?.members ?? [];
  const head = people.find((member) => member.role === "head");
  const staff = people.find((member) => member.role === "staff");
  if (!head || !staff) throw new Error(`No cast to copy for the stand-in tower: ${like}.`);
  for (const [member, id, name] of [
    [head, "paid-head", "Pat Example"],
    [staff, "paid-staff", "Sam Example"],
  ] as const) {
    const { id: _, ...profile } = member;
    app.store.append({
      type: "staff.hired",
      towerId: PAID.tower,
      actorId: id,
      payload: { profile: { ...profile, name } },
    });
  }
}
