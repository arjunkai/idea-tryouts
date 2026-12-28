import { afterEach, describe, expect, it } from "vitest";
import { type FakeOllama, startFakeOllama } from "../testing/fake-ollama";
import { type TestApp, testApp } from "../testing/harness";
import { buildServer } from "./server";

/**
 * The addresses no test called until the playtest of 2026-12-22: the call list, stopping what isn't
 * going, the lab's refusals and reopening a tower. Each refusal says what to do.
 */
const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()?.();
});

async function town(options: Parameters<typeof testApp>[0] = {}, ollama?: FakeOllama) {
  const app: TestApp = testApp(options);
  const { server } = await buildServer(app);
  cleanups.push(async () => {
    await server.close();
    await app.dispose();
    await ollama?.close();
  });
  const ask = async (method: "GET" | "POST", url: string, payload?: object) => {
    const r = await server.inject({ method, url, ...(payload ? { payload } : {}) });
    return { status: r.statusCode, body: r.json() as Record<string, unknown> };
  };
  return {
    app,
    get: (url: string) => ask("GET", url),
    post: (url: string, payload: object = {}) => ask("POST", url, payload),
  };
}

async function untilRoundEnds(app: TestApp): Promise<void> {
  await expect
    .poll(() => app.store.state.rounds[app.store.state.roundOrder.at(-1) ?? ""]?.status, { timeout: 15_000 })
    .toBe("finished");
}

describe("the call list", () => {
  it("gives the newest calls, filtered by kind and by person, and refuses what it doesn't know", async () => {
    const { app, get, post } = await town();
    expect((await post("/api/round/start", { brief: "Tools for bakers", towers: ["mock"] })).status).toBe(
      200,
    );
    await untilRoundEnds(app);

    const all = (await get("/api/calls?limit=5")).body.calls as Array<Record<string, unknown>>;
    expect(all).toHaveLength(5);
    const drafts = (await get("/api/calls?purpose=draft")).body.calls as Array<Record<string, unknown>>;
    expect(drafts.length).toBeGreaterThan(0);
    expect(new Set(drafts.map((c) => c.purpose))).toEqual(new Set(["draft"]));
    const agent = String(drafts[0]?.agentId);
    const theirs = (await get(`/api/calls?agent=${agent}`)).body.calls as Array<Record<string, unknown>>;
    expect(new Set(theirs.map((c) => c.agentId))).toEqual(new Set([agent]));

    for (const bad of ["purpose=nonsense", "limit=0", "limit=9999", "limit=x"])
      expect((await get(`/api/calls?${bad}`)).status, bad).toBe(400);
  });

  it("forgets the text of calls when told to, and keeps the list and the ideas", async () => {
    const { app, get, post } = await town();
    await post("/api/round/start", { brief: "Tools for bakers", towers: ["mock"] });
    await untilRoundEnds(app);
    const calls = (await get("/api/calls")).body.calls as Array<Record<string, unknown>>;
    const ideas = Object.keys(app.store.state.ideas).length;
    expect((await post("/api/calls/clear")).status).toBe(200);
    const text = await get(`/api/calls/${encodeURIComponent(String(calls[0]?.callId))}/transcript`);
    expect(text.body.kept).toBe(false);
    expect(((await get("/api/calls")).body.calls as unknown[]).length).toBe(calls.length);
    expect(Object.keys(app.store.state.ideas)).toHaveLength(ideas);
  });
});

describe("stopping and starting what can't be", () => {
  it("says so when there is nothing to stop", async () => {
    const { post } = await town();
    for (const url of ["/api/evidence/stop", "/api/lab/stop", "/api/round/stop"]) {
      const r = await post(url);
      expect(r.status, url).toBe(409);
      expect(String(r.body.reason), url).toMatch(/nothing to stop/);
    }
  });

  it("checks evidence again only for ideas it is given", async () => {
    const { post } = await town();
    for (const body of [{}, { ideaIds: [] }, { roundId: "no-such-round" }, { ideaIds: "all" }])
      expect((await post("/api/evidence/run", body)).status, JSON.stringify(body)).toBe(400);
  });

  it("runs no lab job it doesn't have, on a bad sample, or without a benchmark", async () => {
    const { get, post } = await town();
    expect((await get("/api/lab")).body.busy).toBe(null);
    expect((await post("/api/lab/dance")).status).toBe(404);
    expect((await post("/api/lab/build", { sample: 3 })).status).toBe(400);
    const run = await post("/api/lab/run");
    expect(run.status).toBe(409);
    expect(run.body.reason).toMatch(/no launches here to test/);
    expect((await get("/api/lab/error")).body.error).toBe(null);
    // The page's one button: with Ollama away only practice judges could sit, and they measure nothing.
    const test = await post("/api/lab/test");
    expect(test.status).toBe(409);
    expect(test.body.reason).toMatch(/run on Ollama/);
    expect((await get("/api/lab")).body.estimate).toMatchObject({ practice: true, items: 40 });
  });
});

describe("reopening a tower", () => {
  it("refuses one that isn't there, and a local one whose program doesn't answer", async () => {
    const ollama = await startFakeOllama({
      models: ["qwen3.5:4b", "gemma4:e2b-it-qat", "embeddinggemma:latest"],
    });
    const { app, post } = await town({ realProviders: true, ollamaBaseUrl: ollama.url }, ollama);
    expect((await post("/api/towers/nowhere/reopen")).status).toBe(404);

    app.gate.reportStatus("ollama", "power_cut", "Ollama isn't running on this computer.");
    expect(app.store.state.towers.ollama?.status).not.toBe("open");
    expect((await post("/api/towers/ollama/reopen")).status).toBe(200);
    expect(app.store.state.towers.ollama?.status).toBe("open");

    await ollama.close();
    const down = await post("/api/towers/ollama/reopen");
    expect(down.status).toBe(409);
    expect(String(down.body.reason)).toMatch(/Ollama/);
    expect(app.store.state.towers.ollama?.status).not.toBe("open");
  });
});
