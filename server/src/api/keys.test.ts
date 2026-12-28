import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { type PendingTower, towerSites } from "@agent-city/shared";
import type { FastifyInstance } from "fastify";
import { afterEach, describe, expect, it } from "vitest";
import { ensureWorld } from "../app";
import { type FakeCloudOptions, fakeCloud } from "../testing/fake-cloud";
import { FAKE_CLAUDE, type TestApp, testApp } from "../testing/harness";
import { buildServer } from "./server";

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()?.();
});

async function api(
  cloud?: FakeCloudOptions,
): Promise<{ app: TestApp; server: FastifyInstance; origin: string; envFile: string }> {
  const app = testApp({
    cloudKeys: {},
    ...(cloud ? { realProviders: true, cloudFetch: fakeCloud(cloud).fetch } : {}),
  });
  const { server } = await buildServer(app, {});
  cleanups.push(async () => {
    await server.close();
    await app.dispose();
  });
  return { app, server, origin: `http://127.0.0.1:${app.env.port}`, envFile: path.join(app.dataDir, ".env") };
}

const KEY = "not-a-real-key-abcd";

describe("a cloud key saved from Settings (decision 428)", () => {
  it("writes it to .env, builds the tower at once, and never sends the key back", async () => {
    const { app, server, origin, envFile } = await api();
    writeFileSync(envFile, "# keep me\nAGENT_CITY_PORT=8790\n");
    expect(app.store.state.towers.groq).toBeUndefined();
    const saved = await server.inject({
      method: "PUT",
      url: "/api/cloud/groq/key",
      headers: { origin, "x-agent-city": "1", "content-type": "application/json" },
      payload: { key: KEY },
    });
    expect(saved.statusCode).toBe(200);
    expect(saved.body).not.toContain(KEY);
    expect(saved.json()).toEqual({ ok: true, keyEnds: "abcd", checked: false });
    expect(readFileSync(envFile, "utf8")).toBe(`# keep me\nAGENT_CITY_PORT=8790\nGROQ_API_KEY=${KEY}\n`);
    // The tower is built without a restart, and no event or state carries the key.
    expect(app.store.state.towers.groq).toBeDefined();
    expect(JSON.stringify(app.store.state)).not.toContain(KEY);
    const config = await server.inject({ method: "GET", url: "/api/config", headers: { origin } });
    expect(config.body).not.toContain(KEY);
    expect(config.body).toContain('"keyEnds":"abcd"');
    // Taken out again: the line goes, the rest stays.
    const removed = await server.inject({
      method: "DELETE",
      url: "/api/cloud/groq/key",
      headers: { origin, "x-agent-city": "1", "content-type": "application/json" },
      payload: {},
    });
    expect(removed.json()).toEqual({ ok: true, keyEnds: null });
    expect(readFileSync(envFile, "utf8")).toBe("# keep me\nAGENT_CITY_PORT=8790\n");
  });

  it("lists the towers still to come, and raises each where its building site was drawn, in any order (decision 450)", async () => {
    const { app, server, origin } = await api();
    const sites = async (): Promise<PendingTower[]> =>
      (await server.inject({ method: "GET", url: "/api/config", headers: { origin } })).json().sites;
    const save = (provider: string) =>
      server.inject({
        method: "PUT",
        url: `/api/cloud/${provider}/key`,
        headers: { origin, "x-agent-city": "1", "content-type": "application/json" },
        payload: { key: KEY },
      });
    const at = (p: { x: number; y: number } | undefined): string => `${p?.x},${p?.y}`;
    // With no keys: every enabled cloud tower in the config's order, none of them in the world.
    const pending = await sites();
    const enabled = app.config.towers
      .filter((t) => t.enabled && app.config.cloud[t.providerId])
      .map((t) => t.id);
    expect(pending.map((p) => p.towerId)).toEqual(enabled);
    expect(pending.length).toBeGreaterThan(2);
    for (const p of pending) {
      expect(app.store.state.towers[p.towerId]).toBeUndefined();
      expect(p).toMatchObject({
        name: expect.any(String),
        colour: expect.stringMatching(/^#/),
        shape: expect.any(String),
      });
    }
    const drawn = new Map(towerSites(app.store.state, pending).map((s) => [s.towerId, at(s.plot)]));
    expect(new Set(drawn.values()).size).toBe(pending.length);
    // The second in line gets its key first, then the first: each stands where its site stood.
    const [first, second, third] = pending as [PendingTower, PendingTower, PendingTower];
    for (const tower of [second, first]) {
      expect((await save(tower.providerId)).statusCode).toBe(200);
      expect(app.store.state.towers[tower.towerId]?.opened).toBe(true);
      expect(at(app.store.state.plots[`plot-tower-${tower.towerId}`])).toBe(drawn.get(tower.towerId));
      // The ones still waiting have not moved.
      const left = await sites();
      expect(left.some((p) => p.towerId === tower.towerId)).toBe(false);
      for (const s of towerSites(app.store.state, left)) expect(at(s.plot)).toBe(drawn.get(s.towerId));
    }
    // A tower the mayor founds takes none of the sites that are kept.
    const kept = new Set(towerSites(app.store.state, await sites()).map((s) => at(s.plot)));
    expect(kept.has(drawn.get(third.towerId) as string)).toBe(true);
    expect(app.game.foundTower({ name: "Spare Tower", providerId: "mock", model: "mock-1" }).ok).toBe(true);
    const spare = Object.values(app.store.state.plots).find((p) => p.ownerId?.includes("spare-tower"));
    expect(spare).toBeDefined();
    expect(kept.has(at(spare))).toBe(false);
    const plots = Object.values(app.store.state.plots)
      .filter((p) => p.kind === "tower")
      .map(at);
    expect(new Set(plots).size).toBe(plots.length);
  });

  it("refuses a request without the dashboard's header, Origin or JSON, another site, and a value that is not a key", async () => {
    const { server, origin, envFile } = await api();
    const put = (headers: Record<string, string>, payload: unknown) =>
      server.inject({ method: "PUT", url: "/api/cloud/groq/key", headers, payload: payload as string });
    const json = { "content-type": "application/json" };
    expect((await put({ origin, ...json }, { key: KEY })).statusCode).toBe(403);
    expect((await put({ "x-agent-city": "1", ...json }, { key: KEY })).statusCode).toBe(403);
    expect(
      (await put({ origin, "x-agent-city": "1", "content-type": "text/plain" }, JSON.stringify({ key: KEY })))
        .statusCode,
    ).toBe(403);
    expect(
      (await put({ origin: "https://evil.example", "x-agent-city": "1", ...json }, { key: KEY })).statusCode,
    ).toBe(403);
    expect((await put({ origin, "x-agent-city": "1", ...json }, { key: `${KEY}\nEVIL=1` })).statusCode).toBe(
      400,
    );
    expect(
      (
        await server.inject({
          method: "PUT",
          url: "/api/cloud/nope/key",
          headers: { origin, "x-agent-city": "1", ...json },
          payload: { key: KEY },
        })
      ).statusCode,
    ).toBe(404);
    expect(existsSync(envFile)).toBe(false);
  });
});

describe("a page's note of what held it up (client/src/stalls.ts)", () => {
  it("goes to the server's own log as one line, and is never an event", async () => {
    const app = testApp({ cloudKeys: {} });
    const said: string[] = [];
    const { server } = await buildServer(app, { say: (text) => said.push(text) });
    cleanups.push(async () => {
      await server.close();
      await app.dispose();
    });
    const origin = `http://127.0.0.1:${app.env.port}`;
    const note = (payload: unknown) =>
      server.inject({
        method: "POST",
        url: "/api/page/note",
        headers: { origin, "content-type": "application/json" },
        payload: payload as object,
      });
    const before = app.store.lastSeq;
    const ok = await note({ text: "back after 9 min on town;\n slow; longest gap between frames 2,140 ms" });
    expect(ok.json()).toEqual({ ok: true });
    // With what the computer had free, which the page can't know.
    expect(said).toHaveLength(1);
    expect(said[0]).toMatch(
      /^page: back after 9 min on town; slow; longest gap between frames 2,140 ms; [\d,]+ MB free$/,
    );
    expect(app.store.lastSeq).toBe(before);
    // Too long, empty or not text: refused, and nothing is written.
    expect((await note({ text: "x".repeat(401) })).statusCode).toBe(400);
    expect((await note({ text: "" })).statusCode).toBe(400);
    expect((await note({ words: 3 })).statusCode).toBe(400);
    expect(said.length).toBe(1);
    // A page gone wrong cannot fill the log: the lines stop at a few hundred.
    for (let i = 0; i < 320; i++) await note({ text: `a task of ${400 + i} ms on town` });
    expect(said.length).toBe(300);
  });
});

describe("Claude on the plan or on a key (decision 629)", () => {
  const open = async () => {
    let status = 200;
    const asked: string[] = [];
    const app = testApp({
      realProviders: true,
      claudeFakeScript: FAKE_CLAUDE,
      cloudKeys: {},
      cloudFetch: (async (url: string) => {
        asked.push(String(url));
        return new Response("{}", { status });
      }) as unknown as typeof fetch,
    });
    ensureWorld(app);
    const { server } = await buildServer(app, {});
    cleanups.push(async () => {
      await server.close();
      await app.dispose();
    });
    const origin = `http://127.0.0.1:${app.env.port}`;
    const send = (method: "GET" | "PUT" | "POST" | "DELETE", url: string, payload?: object, from = origin) =>
      server.inject({
        method,
        url,
        headers: { origin: from, "x-agent-city": "1", "content-type": "application/json" },
        ...(payload ? { payload } : {}),
      });
    return { app, send, asked, answer: (s: number) => (status = s) };
  };
  const claude = (app: TestApp) => app.store.state.towers.claude;

  it("saves the key and still uses the plan, until the key is chosen", async () => {
    const { app, send, asked } = await open();
    expect((await send("PUT", "/api/claude/pays", { by: "key" })).statusCode).toBe(409);
    expect(claude(app)?.policy).toBe("subscription");
    const saved = await send("PUT", "/api/cloud/anthropic-api/key", { key: KEY });
    expect(saved.json()).toEqual({ ok: true, keyEnds: "abcd", checked: true });
    expect(asked).toEqual(["https://api.anthropic.com/v1/models?limit=1"]);
    expect(claude(app)?.policy).toBe("subscription");
    expect((await send("PUT", "/api/claude/pays", { by: "key" })).statusCode).toBe(200);
    expect(claude(app)?.policy).toBe("api");
    expect(JSON.stringify(app.store.all())).not.toContain(KEY);
    expect((await send("GET", "/api/config")).body).not.toContain(KEY);
  });

  it("goes back to the plan when the key is taken out", async () => {
    const { app, send } = await open();
    await send("PUT", "/api/cloud/anthropic-api/key", { key: KEY });
    await send("PUT", "/api/claude/pays", { by: "key" });
    expect((await send("DELETE", "/api/cloud/anthropic-api/key", {})).json()).toEqual({
      ok: true,
      keyEnds: null,
    });
    expect(claude(app)?.policy).toBe("subscription");
    expect((await send("PUT", "/api/claude/pays", { by: "key" })).statusCode).toBe(409);
  });

  it("doesn't save a key Anthropic refuses, and takes the choice from no other page", async () => {
    const { app, send, answer } = await open();
    answer(401);
    const refused = await send("PUT", "/api/cloud/anthropic-api/key", { key: KEY });
    expect(refused.statusCode).toBe(409);
    expect(refused.json().reason).toContain("Anthropic refused this key");
    expect(app.claudeCanPay()).toBe(false);
    answer(200);
    await send("PUT", "/api/cloud/anthropic-api/key", { key: KEY });
    expect((await send("PUT", "/api/claude/pays", { by: "key" }, "https://example.com")).statusCode).toBe(
      403,
    );
    // Nor through the settings any page may change.
    const around = await send("POST", "/api/settings", { key: "claude.pays", value: "key" });
    expect(around.statusCode).toBe(400);
    expect(claude(app)?.policy).toBe("subscription");
  });
});

describe("a key and a tower are asked of the provider, not assumed (decision 518)", () => {
  const headers = (origin: string) => ({ origin, "x-agent-city": "1", "content-type": "application/json" });
  it("does not save a key the provider refuses, nor open its tower", async () => {
    const { app, server, origin, envFile } = await api({
      intercept: () => new Response('{"error":{"message":"Incorrect API key"}}', { status: 401 }),
    });
    const put = await server.inject({
      method: "PUT",
      url: "/api/cloud/groq/key",
      headers: headers(origin),
      payload: { key: KEY },
    });
    expect(put.statusCode).toBe(409);
    expect(put.json().reason).toContain("refused this key");
    expect(app.store.state.towers.groq).toBeUndefined();
    expect(existsSync(envFile) ? readFileSync(envFile, "utf8") : "").not.toContain(KEY);
  });
  // A made-up key was taken by three services of four (2026-12-27): two list their models to anybody, and Google says 400.
  // These answers are theirs of that day.
  it.each([
    ["openrouter", "/key", 401, '{"error":{"message":"User not found.","code":401}}'],
    [
      "nvidia",
      "/chat/completions",
      403,
      '{"status":403,"title":"Forbidden","detail":"Authorization failed"}',
    ],
    [
      "gemini",
      "/models",
      400,
      '{"error":{"code":400,"message":"API key not valid. Please pass a valid API key.","status":"INVALID_ARGUMENT"}}',
    ],
  ])("doesn't take a wrong key at %s, and takes a right one", async (id, at, status, body) => {
    let wrong = true;
    const { app, server, origin } = await api({
      intercept: (request) =>
        wrong && new URL(request.url).pathname.endsWith(at) ? new Response(body, { status }) : null,
    });
    const put = () =>
      server.inject({
        method: "PUT",
        url: `/api/cloud/${id}/key`,
        headers: headers(origin),
        payload: { key: KEY },
      });
    const refused = await put();
    expect(refused.statusCode).toBe(409);
    expect(refused.json().reason).toContain("refused this key");
    expect(app.store.state.towers[id]?.status).not.toBe("open");
    wrong = false;
    expect((await put()).statusCode).toBe(200);
    expect(app.store.state.towers[id]?.status).toBe("open");
  });
  it("says a refused tower is refused when its connection is tested, and won't open one with no key", async () => {
    let refuse = false;
    const { app, server, origin } = await api({
      intercept: () => (refuse ? new Response("no", { status: 401 }) : null),
    });
    const send = (method: "PUT" | "POST" | "DELETE", url: string, payload: object = {}) =>
      server.inject({ method, url, headers: headers(origin), payload });
    expect((await send("PUT", "/api/cloud/groq/key", { key: KEY })).statusCode).toBe(200);
    refuse = true;
    const test = await send("POST", "/api/towers/groq/test");
    // The sign a round's own call puts up for a refused key, so the tower's panel offers the key for both.
    expect(test.json()).toMatchObject({ ok: false, status: "for_lease" });
    expect(app.store.state.towers.groq?.status).toBe("for_lease");
    // Started again, the app does not open it on the same key.
    ensureWorld(app);
    expect(app.store.state.towers.groq?.status).toBe("for_lease");
    refuse = false;
    expect((await send("POST", "/api/towers/groq/test")).json().ok).toBe(true);
    expect(app.store.state.towers.groq?.status).toBe("open");
    await send("DELETE", "/api/cloud/groq/key");
    expect((await send("POST", "/api/towers/groq/reopen")).statusCode).toBe(409);
  });
});
