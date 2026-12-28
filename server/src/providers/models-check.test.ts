import { describe, expect, it } from "vitest";
import { type AppConfig, loadConfig } from "../config";
import { FAKE_CLOUD_KEYS, fakeCloud, jsonResponse } from "../testing/fake-cloud";
import { checkModelIds, configuredCloudModels, listModels, modelsUrlFor } from "./models-check";

/**
 * `npm run models:check` against the fake cloud fetch only. The list answers are written from
 * the providers' docs; none has been seen from a real service (research 36, item 4).
 */

const HOSTS: Record<string, string> = {
  gemini: "generativelanguage.googleapis.com",
  groq: "api.groq.com",
  openrouter: "openrouter.ai",
  nvidia: "integrate.api.nvidia.com",
};
const NOW = () => Date.UTC(2026, 11, 3, 12);

/** Every configured id listed by its provider, as on a day nothing has been retired. */
function allListed(config: AppConfig): Record<string, string[]> {
  const listed: Record<string, string[]> = {};
  for (const [providerId, byModel] of configuredCloudModels(config)) {
    const host = HOSTS[providerId];
    if (host) listed[host] = ["some-other-model", ...byModel.keys()];
  }
  return listed;
}

describe("the model-id check", () => {
  const config = loadConfig();

  it("finds the cloud ids in config, with what uses them", () => {
    const used = configuredCloudModels(config);
    expect([...used.keys()]).toEqual(expect.arrayContaining(["gemini", "groq", "openrouter"]));
    const gemini = [...(used.get("gemini")?.entries() ?? [])];
    expect(gemini[0]?.[1].some((u) => u.startsWith("tower "))).toBe(true);
    // Local and practice towers are not cloud providers.
    expect(used.has("ollama")).toBe(false);
    expect(used.has("mock")).toBe(false);
  });

  it("asks nobody without keys", async () => {
    const cloud = fakeCloud();
    const report = await checkModelIds({ config, keys: {}, now: NOW, fetch: cloud.fetch });
    expect(cloud.requests).toHaveLength(0);
    expect(report.providers.every((p) => p.status === "no_key")).toBe(true);
    expect(report.providers[0]?.message).toMatch(/^No key: add [A-Z_]+ to \.env/);
    expect(report.unverified).toBe(true);
    expect(report.ranAt).toBe("2026-12-03T12:00:00.000Z");
  });

  it("reports an id its provider no longer lists, and reads Gemini's list across pages", async () => {
    const listed = allListed(config);
    const groqIds = [...(configuredCloudModels(config).get("groq")?.keys() ?? [])];
    const gone = groqIds[0] as string;
    listed[HOSTS.groq as string] = (listed[HOSTS.groq as string] ?? []).filter((id) => id !== gone);
    const cloud = fakeCloud({ listed, pageSize: 1 });
    const report = await checkModelIds({ config, keys: FAKE_CLOUD_KEYS, now: NOW, fetch: cloud.fetch });
    const groq = report.providers.find((p) => p.providerId === "groq");
    expect(groq?.status).toBe("checked");
    expect(groq?.ids.find((i) => i.model === gone)?.listed).toBe(false);
    expect(groq?.message).toMatch(/^1 of \d+ ids? (is|are) not listed\.$/);
    for (const p of report.providers.filter((p) => p.providerId !== "groq" && HOSTS[p.providerId])) {
      expect(p.status, p.providerId).toBe("checked");
      expect(p.ids.every((i) => i.listed === true)).toBe(true);
    }
    // Gemini pages its list; the key travels in a header, never in the address.
    const geminiCalls = cloud.requests.filter((r) => r.host === HOSTS.gemini);
    expect(geminiCalls.length).toBeGreaterThan(1);
    expect(geminiCalls.every((r) => r.headers["x-goog-api-key"] === FAKE_CLOUD_KEYS.GEMINI_API_KEY)).toBe(
      true,
    );
    expect(cloud.requests.every((r) => !r.url.includes("test-"))).toBe(true);
    // The others send a bearer key over https.
    const groqCall = cloud.requests.find((r) => r.host === HOSTS.groq);
    expect(groqCall?.url).toBe("https://api.groq.com/openai/v1/models");
    expect(groqCall?.headers.authorization).toBe(`Bearer ${FAKE_CLOUD_KEYS.GROQ_API_KEY}`);
  });

  it("reads Cloudflare's own list, page by page, until a page comes back empty", async () => {
    const pages = [["@cf/meta/llama-4-scout-17b-16e-instruct", "@cf/other/model"], []];
    const asked: string[] = [];
    const fetcher = (async (input: string | URL) => {
      const url = String(input);
      asked.push(url);
      const page = Number(new URL(url).searchParams.get("page"));
      return jsonResponse(200, { success: true, result: (pages[page - 1] ?? []).map((name) => ({ name })) });
    }) as typeof fetch;
    const cloudflare = config.cloud.cloudflare;
    if (!cloudflare) throw new Error("no cloudflare entry");
    const keys = { CLOUDFLARE_API_KEY: "test-cf", CLOUDFLARE_ACCOUNT_ID: "acct-1" };
    const ids = await listModels(cloudflare, "test-cf", keys, fetcher);
    expect(ids).toEqual(["@cf/meta/llama-4-scout-17b-16e-instruct", "@cf/other/model"]);
    expect(asked[0]).toBe(
      "https://api.cloudflare.com/client/v4/accounts/acct-1/ai/models/search?per_page=100&page=1",
    );
    expect(asked).toHaveLength(2);
  });

  it("says a list couldn't be read, without the key, and that an empty list proves nothing", async () => {
    const cloud = fakeCloud({
      listed: allListed(config),
      intercept: (request) =>
        request.host === HOSTS.groq
          ? jsonResponse(401, { error: { message: `Invalid API key ${FAKE_CLOUD_KEYS.GROQ_API_KEY}` } })
          : request.host === HOSTS.openrouter
            ? jsonResponse(200, { data: [] })
            : null,
    });
    const report = await checkModelIds({ config, keys: FAKE_CLOUD_KEYS, now: NOW, fetch: cloud.fetch });
    const groq = report.providers.find((p) => p.providerId === "groq");
    expect(groq?.status).toBe("failed");
    expect(groq?.message).toContain("401");
    expect(groq?.message).not.toContain(FAKE_CLOUD_KEYS.GROQ_API_KEY);
    const openrouter = report.providers.find((p) => p.providerId === "openrouter");
    expect(openrouter?.ids.every((i) => i.listed === null)).toBe(true);
    expect(openrouter?.message).toMatch(/listed no models/);
  });

  it("leaves a provider the app has no adapter for", async () => {
    const withAnthropic: AppConfig = {
      ...config,
      towers: [
        ...config.towers,
        { ...(config.towers[0] as AppConfig["towers"][number]), id: "s", providerId: "anthropic-api" },
      ],
    };
    const cloud = fakeCloud();
    const report = await checkModelIds({
      config: withAnthropic,
      keys: { ANTHROPIC_API_KEY: "test-anthropic-key" },
      now: NOW,
      fetch: cloud.fetch,
    });
    expect(report.providers.find((p) => p.providerId === "anthropic-api")?.status).toBe("no_adapter");
    expect(cloud.requests).toHaveLength(0);
  });

  it("fails a list it couldn't read to the end, instead of calling unread ids retired", async () => {
    const listed = allListed(config);
    // Eleven pages of one name each, the configured ids last.
    const host = HOSTS.gemini as string;
    listed[host] = [...Array.from({ length: 11 }, (_, i) => `filler-${i}`), ...(listed[host] ?? [])];
    const cloud = fakeCloud({ listed, pageSize: 1 });
    const report = await checkModelIds({ config, keys: FAKE_CLOUD_KEYS, now: NOW, fetch: cloud.fetch });
    const gemini = report.providers.find((p) => p.providerId === "gemini");
    expect(gemini?.status).toBe("failed");
    expect(gemini?.message).toMatch(/past 10 pages/);
    expect(gemini?.ids.every((i) => i.listed === null)).toBe(true);
  });

  it("counts a Gemini id as listed when a versioned name stands for it", async () => {
    const geminiIds = [...(configuredCloudModels(config).get("gemini")?.keys() ?? [])];
    const cloud = fakeCloud({
      listed: allListed(config),
      intercept: (request) =>
        request.host === HOSTS.gemini
          ? jsonResponse(200, {
              models: geminiIds.map((id) => ({ name: `models/${id}-001`, baseModelId: id })),
            })
          : null,
    });
    const report = await checkModelIds({ config, keys: FAKE_CLOUD_KEYS, now: NOW, fetch: cloud.fetch });
    const gemini = report.providers.find((p) => p.providerId === "gemini");
    expect(gemini?.ids.every((i) => i.listed === true)).toBe(true);
  });

  it("fills a placeholder in a list address from .env, and says which one is missing", () => {
    const provider = { ...(config.cloud.cloudflare as AppConfig["cloud"][string]) };
    expect(provider.baseUrl).toContain("{CLOUDFLARE_ACCOUNT_ID}");
    expect(modelsUrlFor(provider, { CLOUDFLARE_ACCOUNT_ID: "abc123" })).toBe(
      "https://api.cloudflare.com/client/v4/accounts/abc123/ai/models/search",
    );
    expect(() => modelsUrlFor(provider, {})).toThrow(/CLOUDFLARE_ACCOUNT_ID/);
    // An adapter with no base URL reads its address from config.
    expect(modelsUrlFor(config.cloud.groq as AppConfig["cloud"][string], {})).toBe(
      "https://api.groq.com/openai/v1/models",
    );
  });
});
