import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { minimalInstance } from "@agent-city/shared";
import { hashEmbed } from "../providers/mock";

/**
 * A fake Ollama HTTP server for tests: `/api/tags`, `/api/ps`, `/api/version`,
 * `/api/generate`, `/api/chat` and `/api/embed`, in the shapes the real one
 * returned on this machine (0.40.18). Chat answers are the smallest valid
 * instance of the `format` schema, so the provider's parsing and the call
 * function's validation run for real.
 */

export interface FakeOllamaOptions {
  models?: string[];
  /** Answer chat calls with text that isn't JSON this many times before behaving. */
  invalidChats?: number;
  /** Answer chat calls with HTTP 500 this many times before behaving. */
  failChats?: number;
  /** Cut structured answers off as Ollama does at `num_predict`: half the JSON, done_reason "length". */
  cutOff?: boolean;
  /** Report this share of each loaded model in VRAM (1 = all of it). */
  vramShare?: number;
  /** Build a chat answer yourself. */
  answer?: (body: ChatBody) => unknown;
  /** For one-word calls (no `format`, `logprobs` on): the probabilities of yes, no and unknown. */
  wordProbs?: (body: ChatBody) => { yes: number; no: number; unknown: number };
}

export interface ChatBody {
  model: string;
  messages: Array<{ role: string; content: string }>;
  format?: unknown;
  think?: boolean;
  stream?: boolean;
  keep_alive?: number | string;
  options?: { num_ctx?: number; temperature?: number; seed?: number; num_predict?: number };
  logprobs?: boolean;
  top_logprobs?: number;
}

export interface FakeOllama {
  url: string;
  /** Every chat request body, in order. */
  chats: ChatBody[];
  embeds: Array<{ model: string; input: string[] }>;
  warmed: string[];
  close(): Promise<void>;
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    let data = "";
    req.setEncoding("utf8");
    req.on("data", (chunk: string) => {
      data += chunk;
    });
    req.on("end", () => resolve(data));
  });
}

export async function startFakeOllama(options: FakeOllamaOptions = {}): Promise<FakeOllama> {
  const models = options.models ?? ["qwen3.5:4b", "gemma4:e2b-it-qat", "qwen3.5:9b", "embeddinggemma:latest"];
  let invalidLeft = options.invalidChats ?? 0;
  let failLeft = options.failChats ?? 0;
  const chats: ChatBody[] = [];
  const embeds: FakeOllama["embeds"] = [];
  const warmed: string[] = [];
  let loaded: string | null = null;

  const server: Server = createServer(async (req, res) => {
    const send = (status: number, body: unknown): void => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    const url = req.url ?? "";
    if (req.method === "GET" && url === "/api/tags") {
      send(200, { models: models.map((name) => ({ name, model: name, size: 3_300_000_000 })) });
      return;
    }
    if (req.method === "GET" && url === "/api/version") {
      send(200, { version: "0.40.18" });
      return;
    }
    if (req.method === "GET" && url === "/api/ps") {
      const size = 3_360_000_000;
      send(200, {
        models: loaded
          ? [{ name: loaded, size, size_vram: Math.round(size * (options.vramShare ?? 1)) }]
          : [],
      });
      return;
    }
    const raw = await readBody(req);
    let body: Record<string, unknown> = {};
    try {
      body = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      send(400, { error: "invalid JSON" });
      return;
    }
    const model = String(body.model ?? "");
    const known = models.some((m) => m === model || m === `${model}:latest`);
    if (!known) {
      send(404, { error: `model "${model}" not found, try pulling it first` });
      return;
    }
    if (url === "/api/generate") {
      loaded = model;
      warmed.push(model);
      send(200, { model, response: "", done: true, done_reason: "load" });
      return;
    }
    if (url === "/api/embed") {
      const input = Array.isArray(body.input) ? (body.input as string[]) : [String(body.input ?? "")];
      embeds.push({ model, input });
      send(200, { model, embeddings: input.map((text) => hashEmbed(text)) });
      return;
    }
    if (url === "/api/chat") {
      const chat = body as unknown as ChatBody;
      chats.push(chat);
      loaded = model;
      if (failLeft > 0) {
        failLeft -= 1;
        send(500, { error: "the model runner stopped unexpectedly" });
        return;
      }
      if (chat.logprobs && chat.format === undefined) {
        // A one-word call: the first token's probabilities, in the shape 0.40.18 returned.
        const probs = options.wordProbs?.(chat) ?? { yes: 0.8, no: 0.15, unknown: 0.05 };
        const ordered = (Object.entries(probs) as Array<[string, number]>).sort((a, b) => b[1] - a[1]);
        const top = ordered.map(([token, p]) => ({ token, logprob: Math.log(Math.max(p, 1e-9)) }));
        send(200, {
          model,
          message: { role: "assistant", content: (ordered[0] as [string, number])[0] },
          done: true,
          done_reason: "stop",
          logprobs: [{ ...(top[0] as { token: string; logprob: number }), top_logprobs: top }],
          total_duration: 300_000_000,
          prompt_eval_count: Math.ceil(chat.messages.reduce((n, m) => n + m.content.length, 0) / 4),
          eval_count: 2,
        });
        return;
      }
      let content: string;
      if (invalidLeft > 0) {
        invalidLeft -= 1;
        content = "Sure! Here's what I came up with: {";
      } else {
        // The persona's name salts the strings, so each agent's draft is its own.
        const salt = /You are ([^,.\n]+)/.exec(chat.messages[0]?.content ?? "")?.[1] ?? "";
        content = JSON.stringify(
          options.answer ? options.answer(chat) : minimalInstance(chat.format, "sample", salt),
        );
      }
      if (options.cutOff) content = content.slice(0, Math.max(1, Math.floor(content.length / 2)));
      send(200, {
        model,
        message: { role: "assistant", content },
        done: true,
        done_reason: options.cutOff ? "length" : "stop",
        total_duration: 1_200_000_000,
        load_duration: 20_000_000,
        prompt_eval_count: Math.ceil(chat.messages.reduce((n, m) => n + m.content.length, 0) / 4),
        prompt_eval_duration: 200_000_000,
        eval_count: Math.ceil(content.length / 4),
        eval_duration: 900_000_000,
      });
      return;
    }
    send(404, { error: "not found" });
  });

  // Node closes a quiet connection after five seconds; a call that met it read as Ollama not running.
  server.keepAliveTimeout = 120_000;
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    chats,
    embeds,
    warmed,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
