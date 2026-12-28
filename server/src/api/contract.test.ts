import { afterEach, describe, expect, it, vi } from "vitest";
import { type TestApp, testApp } from "../testing/harness";
import { buildServer } from "./server";

/**
 * Everything a page can ask for has an address the server answers, and a failure of any kind reaches the page as a
 * plain sentence. No test ran one of these requests until 2026-12-24.
 */

type Asks = Record<string, (...args: unknown[]) => Promise<unknown>>;
// By name and not by type: the page's code is another workspace's, with a browser's types.
const page = "../../../client/src/api";
const pageApi = async (): Promise<Asks> => ((await import(/* @vite-ignore */ page)) as { api: Asks }).api;

const apps: TestApp[] = [];
afterEach(async () => {
  vi.unstubAllGlobals();
  while (apps.length > 0) await apps.pop()?.dispose();
});

describe("what a page asks of the server", () => {
  it("is answered at every address the page uses", async () => {
    const app = testApp();
    apps.push(app);
    const { server } = await buildServer(app, { mockOnly: true });
    const lost: string[] = [];
    let asked = "";
    vi.stubGlobal("fetch", async (url: string, init: { method: string; headers?: object; body?: string }) => {
      const r = await server.inject({
        method: init.method as "GET",
        url,
        headers: { ...init.headers },
        payload: init.body,
      });
      // The server's own refusals carry a reason; this message is the router's, for an address nobody serves.
      if (/^Route /.test(String((r.json() as { message?: string }).message)))
        lost.push(`${asked}: ${init.method} ${url}`);
      return { ok: r.statusCode < 400, status: r.statusCode, json: async () => r.json() };
    });
    const api = await pageApi();
    expect(Object.keys(api).length).toBeGreaterThan(50);
    for (const [name, ask] of Object.entries(api)) {
      asked = name;
      await ask("no-such-one", "no-such-one", "no-such-one");
    }
    expect(lost).toEqual([]);
    await server.close();
  });

  it("comes back as a sentence whatever goes wrong", async () => {
    const api = await pageApi();
    const answers = async (response: () => Promise<unknown>) => {
      vi.stubGlobal("fetch", response);
      return (await api.usage?.()) as { ok: boolean; reason: string };
    };
    const json = (status: number, body: unknown) => async () => ({
      ok: status < 400,
      status,
      json: async () => body,
    });
    const refused = await answers(json(409, { ok: false, reason: "A round is running." }));
    expect(refused).toEqual({ ok: false, reason: "A round is running." });
    // The server broke: its own words are for its log.
    const broke = await answers(json(500, { statusCode: 500, error: "x", message: "SQLITE_FULL" }));
    expect(broke.ok).toBe(false);
    // The number is the log's: to a reader it says nothing (decision 557).
    expect(broke.reason).toMatch(/app\.log/);
    expect(broke.reason).not.toMatch(/500/);
    expect(broke.reason).not.toContain("SQLITE");
    const away = await answers(async () => {
      throw new TypeError("fetch failed");
    });
    expect(away.ok).toBe(false);
    expect(away.reason.length).toBeGreaterThan(20);
    const garbled = await answers(async () => ({
      ok: true,
      status: 200,
      json: async () => JSON.parse("<html>"),
    }));
    expect(garbled).toEqual(away);
  });
});
