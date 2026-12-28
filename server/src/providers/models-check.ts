import type { AppConfig, CloudProviderConfig } from "../config";
import { redactKeys } from "./cloud";

/**
 * `npm run models:check` (research 36, item 4): ask each cloud provider that has a key for its
 * list of models, and report the model ids in our config that it no longer lists. Providers
 * retire ids without notice, and a retired id shows up only as a failed round.
 *
 * UNVERIFIED: none of these list endpoints has been called with a real key. The URLs and answer
 * shapes come from each provider's API docs as written in research 29; the tests use the fake
 * cloud fetch. The first run with real keys should expect to correct something here.
 *
 * Listing models is not a model call: it costs nothing and is not counted by the usage gate,
 * so it doesn't go through `callModel`. Nothing in the app calls this; only the script does.
 */

const TIMEOUT_MS = 15_000;
/** Google pages its list; past this many pages, something is wrong. */
const MAX_PAGES = 10;

export interface ModelIdCheck {
  model: string;
  /** The towers and judges in config that use it. */
  usedBy: string[];
  /** Null when the provider wasn't asked. */
  listed: boolean | null;
}

export interface ProviderModelCheck {
  providerId: string;
  name: string;
  status: "checked" | "no_key" | "no_adapter" | "failed";
  /** How many models the provider listed. */
  listedCount: number;
  ids: ModelIdCheck[];
  message: string;
}

export interface ModelsCheckReport {
  /** ISO time the check ran, from the injected clock. */
  ranAt: string;
  unverified: true;
  providers: ProviderModelCheck[];
}

/** Every cloud model id in config, by provider, with what uses it. */
export function configuredCloudModels(config: AppConfig): Map<string, Map<string, string[]>> {
  const out = new Map<string, Map<string, string[]>>();
  const note = (providerId: string, model: string, user: string): void => {
    if (!config.cloud[providerId]) return;
    const byModel = out.get(providerId) ?? new Map<string, string[]>();
    byModel.set(model, [...(byModel.get(model) ?? []), user]);
    out.set(providerId, byModel);
  };
  for (const tower of config.towers) note(tower.providerId, tower.model, `tower ${tower.id}`);
  for (const judge of config.judges) note(judge.providerId, judge.model, `judge ${judge.id}`);
  for (const judge of [...config.evidenceJudges, ...config.heldoutJudges, ...config.headToHeadJudges])
    note(judge.providerId, judge.model, `side judge ${judge.id}`);
  for (const byModel of out.values())
    for (const [model, users] of byModel) byModel.set(model, [...new Set(users)]);
  return out;
}

function keyFor(provider: CloudProviderConfig, keys: Record<string, string | undefined>): string | null {
  for (const name of provider.keyEnv) {
    const value = keys[name]?.trim();
    if (value) return value;
  }
  return null;
}

/**
 * Where a provider lists its models: `modelsUrl` in config/cloud-providers.json, else its base
 * URL plus `/models`. `{NAME}` in an address is filled from the environment.
 */
export function modelsUrlFor(
  provider: CloudProviderConfig,
  keys: Record<string, string | undefined>,
): string {
  const raw =
    provider.modelsUrl ?? (provider.baseUrl ? `${provider.baseUrl.replace(/\/+$/, "")}/models` : "");
  if (!raw.startsWith("https://"))
    throw new Error("It has no https address for its model list in config/cloud-providers.json.");
  return raw.replace(/\{([A-Z0-9_]+)\}/g, (_match, name: string) => {
    const value = keys[name]?.trim();
    if (!value) throw new Error(`Its address needs ${name} in .env.`);
    return encodeURIComponent(value);
  });
}

/** The ids a provider lists, from either answer shape. */
export async function listModels(
  provider: CloudProviderConfig,
  key: string,
  keys: Record<string, string | undefined>,
  fetcher: typeof fetch,
): Promise<string[]> {
  const listUrl = modelsUrlFor(provider, keys);
  const ids: string[] = [];
  if (provider.adapter === "google") {
    // Gemini: `models/<id>` names, in pages. The key goes in a header, never in the URL.
    let page: string | undefined;
    for (let n = 0; n < MAX_PAGES; n++) {
      const url = `${listUrl}?pageSize=1000${page ? `&pageToken=${encodeURIComponent(page)}` : ""}`;
      const body = (await getJson(fetcher, url, { "x-goog-api-key": key, ...provider.headers })) as {
        models?: Array<{ name?: string; baseModelId?: string }>;
        nextPageToken?: string;
      };
      for (const m of body.models ?? []) {
        if (m.name) ids.push(m.name.replace(/^models\//, ""));
        // A versioned name (`-001`) also stands for the model it versions.
        if (m.baseModelId) ids.push(m.baseModelId.replace(/^models\//, ""));
      }
      page = body.nextPageToken;
      if (!page) return ids;
    }
    // Half a list would call every id it didn't reach retired.
    throw new Error(`Its list ran past ${MAX_PAGES} pages, so it wasn't read to the end.`);
  }
  if (/\/ai\/models\/search(\?|$)/.test(listUrl)) {
    // Cloudflare Workers AI lists its models at an address of its own, not under the OpenAI-shaped
    // one (that answers 405), as `result[].name`, in pages. Read on 2026-12-22: 54 models on one
    // page while `total_count` said 350, so the pages are read until one comes back empty.
    for (let page = 1; page <= MAX_PAGES; page++) {
      const url = `${listUrl}${listUrl.includes("?") ? "&" : "?"}per_page=100&page=${page}`;
      const body = (await getJson(fetcher, url, { authorization: `Bearer ${key}`, ...provider.headers })) as {
        result?: Array<{ name?: string }>;
      };
      const got = body.result ?? [];
      if (got.length === 0) return ids;
      for (const m of got) if (m.name) ids.push(m.name);
    }
    throw new Error(`Its list ran past ${MAX_PAGES} pages, so it wasn't read to the end.`);
  }
  // OpenAI's shape, which Groq, OpenRouter and the OpenAI-compatible providers copy.
  const body = (await getJson(fetcher, listUrl, {
    authorization: `Bearer ${key}`,
    ...provider.headers,
  })) as { data?: Array<{ id?: string }> };
  for (const m of body.data ?? []) if (m.id) ids.push(m.id);
  return ids;
}

/** A provider that did answer, with an error: told apart from one that couldn't be reached. */
export class ListRefused extends Error {
  constructor(
    readonly status: number,
    readonly body: string,
  ) {
    super(`It answered ${status}: ${body.replace(/\s+/g, " ").slice(0, 160)}`);
  }
}

/** Tries a key where the model list is shown to anybody. Throws `ListRefused` only when the key itself is turned away. */
export async function tryKey(
  provider: CloudProviderConfig,
  key: string,
  model: string | undefined,
  fetcher: typeof fetch,
): Promise<void> {
  const at = provider.keyCheck;
  if (!at) return;
  const chat = at.chat === undefined ? null : { model: model ?? at.chat, messages: [], max_tokens: 1 };
  const response = await fetcher(at.url, {
    method: chat ? "POST" : "GET",
    headers: {
      authorization: `Bearer ${key}`,
      ...(chat ? { "content-type": "application/json" } : {}),
      ...provider.headers,
    },
    ...(chat ? { body: JSON.stringify(chat) } : {}),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const text = await response.text();
  if (response.status === 401 || response.status === 403) throw new ListRefused(response.status, text);
}

/** Whether an answer says the key is wrong. Google says it with a 400. */
export const keyRefused = (status: number | null, body: string): boolean =>
  status === 401 || status === 403 || (status === 400 && /API_KEY_INVALID|API key not valid/i.test(body));

async function getJson(
  fetcher: typeof fetch,
  url: string,
  headers: Record<string, string>,
): Promise<unknown> {
  const response = await fetcher(url, { method: "GET", headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
  const text = await response.text();
  if (!response.ok) throw new ListRefused(response.status, text);
  try {
    return JSON.parse(text);
  } catch {
    throw new Error("Its answer wasn't JSON.");
  }
}

export async function checkModelIds(options: {
  config: AppConfig;
  keys: Record<string, string | undefined>;
  now: () => number;
  fetch?: typeof fetch;
}): Promise<ModelsCheckReport> {
  const { config, keys } = options;
  const fetcher = options.fetch ?? fetch;
  const used = configuredCloudModels(config);
  const providers: ProviderModelCheck[] = [];
  for (const [providerId, byModel] of used) {
    const provider = config.cloud[providerId] as CloudProviderConfig;
    const ids = [...byModel].map(([model, usedBy]) => ({ model, usedBy, listed: null as boolean | null }));
    const base = { providerId, name: provider.name, listedCount: 0, ids };
    if (provider.adapter === "none") {
      providers.push({ ...base, status: "no_adapter", message: "The app has no adapter for it yet." });
      continue;
    }
    const key = keyFor(provider, keys);
    if (!key) {
      providers.push({
        ...base,
        status: "no_key",
        message: `No key: add ${provider.keyEnv[0]} to .env to check it.`,
      });
      continue;
    }
    try {
      const listed = new Set(await listModels(provider, key, keys, fetcher));
      for (const id of ids) id.listed = listed.has(id.model);
      const gone = ids.filter((id) => !id.listed).length;
      providers.push({
        ...base,
        status: "checked",
        listedCount: listed.size,
        message:
          listed.size === 0
            ? "It listed no models at all, so nothing can be said about the ids."
            : gone === 0
              ? "Every id is listed."
              : `${gone} of ${ids.length} ${ids.length === 1 ? "id is" : "ids are"} not listed.`,
      });
      // An empty list says nothing: don't report every id as gone.
      if (listed.size === 0) for (const id of ids) id.listed = null;
    } catch (err) {
      const said = redactKeys(err instanceof Error ? err.message : String(err), key);
      providers.push({ ...base, status: "failed", message: `The list couldn't be read. ${said}` });
    }
  }
  return { ranAt: new Date(options.now()).toISOString(), unverified: true, providers };
}
