import { castFor } from "@agent-city/shared";
import type { FastifyInstance } from "fastify";
import { afterEach, describe, expect, it } from "vitest";
import { pendingTowers } from "../game/sites";
import { ProviderError } from "../providers/types";
import { FAKE_CLOUD_KEYS, fakeCloud, jsonResponse } from "../testing/fake-cloud";
import { type TestApp, testApp } from "../testing/harness";
import { type ApiOptions, buildServer } from "./server";

/** What a tower's provider says is what its sign says, and staff can be told apart (the pass of 2026-12-23). */
const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()?.();
});

type Weather = "ok" | "badkey" | "nomodel" | "failing" | "gone" | "stuck";

async function town(options: ApiOptions = {}) {
  const now = { weather: "ok" as Weather };
  const cloud = fakeCloud({ answer: () => ({ ok: true }) });
  const asked = { count: 0 };
  const dropped: string[] = [];
  const cloudFetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    asked.count += 1;
    switch (now.weather) {
      case "badkey":
        return jsonResponse(401, {
          error: { message: "Incorrect API key provided", code: "invalid_api_key" },
        });
      case "nomodel":
        return jsonResponse(404, {
          error: {
            message: "The model does not exist or you do not have access to it.",
            code: "model_not_found",
          },
        });
      case "failing":
        return jsonResponse(503, { error: { message: "Overloaded. Try again later." } });
      case "gone":
        throw new TypeError("fetch failed");
      case "stuck":
        return new Promise<Response>((_done, fail) => {
          init?.signal?.addEventListener("abort", () => {
            dropped.push("dropped");
            fail(init.signal?.reason);
          });
        });
      default:
        return cloud.fetch(input as never, init as never);
    }
  }) as typeof fetch;
  const app: TestApp = testApp({ realProviders: true, cloudKeys: { ...FAKE_CLOUD_KEYS }, cloudFetch });
  const { server } = await buildServer(app, options);
  cleanups.push(async () => {
    await server.close();
    await app.dispose();
  });
  const sign = () => app.store.state.towers.groq?.status;
  return { app, server, now, asked, dropped, sign };
}
const post = (server: FastifyInstance, url: string, payload: object = {}) =>
  server.inject({ method: "POST", url, payload });

describe("Reopen asks the provider, as Test connection does", () => {
  it("keeps a tower shut whose key is refused, whose model has gone or who can't be asked, and says why", async () => {
    const { server, now, sign } = await town();
    now.weather = "badkey";
    expect((await post(server, "/api/towers/groq/test")).json()).toMatchObject({ ok: false });
    expect(sign()).toBe("for_lease");
    for (const [weather, says] of [
      ["badkey", /refused this key/],
      ["nomodel", /model/],
      ["failing", /503/],
      ["gone", /couldn't be reached/],
    ] as const) {
      now.weather = weather;
      const refused = await post(server, "/api/towers/groq/reopen");
      expect(refused.statusCode, weather).toBe(409);
      expect(refused.json().reason, weather).toMatch(says);
      expect(sign(), weather).not.toBe("open");
    }
    now.weather = "ok";
    expect((await post(server, "/api/towers/groq/reopen")).statusCode).toBe(200);
    expect(sign()).toBe("open");
  });

  it("is not opened by looking at what a round would take, nor played, while its key is refused", async () => {
    const { app, server, now, sign } = await town();
    now.weather = "badkey";
    await post(server, "/api/towers/groq/test");
    const estimate = async () => {
      const said = (await post(server, "/api/round/estimate", { towers: ["mock", "groq"] })).json();
      return { skipped: said.skipped as Array<{ towerId: string; reason: string }>, towers: said.towers };
    };
    const shut = await estimate();
    expect(shut.towers).toEqual(["mock"]);
    expect(shut.skipped.find((s) => s.towerId === "groq")?.reason).toMatch(/refused this key/);
    expect(sign()).toBe("for_lease");
    now.weather = "ok";
    expect((await estimate()).towers).toContain("groq");
    expect(app.store.state.towers.groq?.status).toBe("open");
  });

  it("opens a tower a limit stopped without asking anyone, as before", async () => {
    const { app, server, now, asked, sign } = await town();
    app.gate.reportLimit(
      "groq",
      new ProviderError("usage_limit", "Used up for today.", {
        limitKind: "day",
        status: "on_break",
        resetsAt: app.clock.now() + 3_600_000,
      }),
    );
    expect(sign()).toBe("on_break");
    now.weather = "badkey";
    const before = asked.count;
    expect((await post(server, "/api/towers/groq/reopen")).statusCode).toBe(200);
    expect(asked.count).toBe(before);
    expect(sign()).toBe("open");
  });
});

describe("Test connection says what happened, on the sign and in the sentence", () => {
  it("stops an open tower whose model the service doesn't have", async () => {
    const { server, now, sign } = await town();
    expect(sign()).toBe("open");
    now.weather = "nomodel";
    const said = (await post(server, "/api/towers/groq/test")).json();
    expect(said).toMatchObject({ ok: false, status: "maintenance" });
    expect(said.message).toMatch(/model/);
    expect(said.message).not.toMatch(/reached/);
    expect(sign()).toBe("maintenance");
  });
  it("tells a service in trouble from one that can't be reached, and leaves the sign for both", async () => {
    const { server, now, sign } = await town();
    now.weather = "failing";
    const trouble = (await post(server, "/api/towers/groq/test")).json();
    expect(trouble).toMatchObject({ ok: false, status: "open" });
    expect(trouble.message).toMatch(/answered.*503/);
    now.weather = "gone";
    expect((await post(server, "/api/towers/groq/test")).json().message).toMatch(/couldn't be reached/);
    expect(sign()).toBe("open");
  });
});

describe("a dropped connection", () => {
  it("is said as one, never as an answer the app couldn't read", async () => {
    const { app, server, now } = await town();
    now.weather = "gone";
    const model = app.config.towers.find((t) => t.id === "groq")?.model;
    const { sentence } = (await post(server, "/api/towers/groq/try", { model })).json();
    expect(sentence).toMatch(/Couldn't reach Groq/);
    expect(sentence).not.toMatch(/couldn't read/);
  });
});

describe("a model being tested", () => {
  it("is let go when the page stops waiting, and nothing is held against the tower", async () => {
    const { app, server, now, asked, dropped, sign } = await town();
    await server.listen({ host: "127.0.0.1", port: 0 });
    const { port } = server.server.address() as { port: number };
    now.weather = "stuck";
    const model = app.config.towers.find((t) => t.id === "groq")?.model;
    const stop = new AbortController();
    const trying = fetch(`http://127.0.0.1:${port}/api/towers/groq/try`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model }),
      signal: stop.signal,
    }).catch(() => "stopped");
    await expect.poll(() => asked.count).toBe(1);
    stop.abort();
    expect(await trying).toBe("stopped");
    await expect.poll(() => dropped.length, { timeout: 3000 }).toBe(1);
    await expect.poll(() => Object.keys(app.store.state.calls).length).toBe(0);
    const failed = app.store.all().filter((e) => e.type === "call.failed");
    expect(failed.map((e) => (e.payload as { kind: string }).kind)).toEqual(["aborted"]);
    expect(sign()).toBe("open");
  });
});

describe("a key changed in one window", () => {
  it("tells every window to read the settings again, and never says the key", async () => {
    const { app, server } = await town();
    await server.listen({ host: "127.0.0.1", port: 0 });
    const { port } = server.server.address() as { port: number };
    const heard: string[] = [];
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    socket.addEventListener("message", (m) => heard.push(String(m.data)));
    await expect.poll(() => heard.length).toBeGreaterThan(0);
    const news = () => heard.filter((h) => (JSON.parse(h) as { type: string }).type === "config").length;
    const headers = {
      origin: `http://127.0.0.1:${app.env.port}`,
      "x-agent-city": "1",
      "content-type": "application/json",
    };
    const url = "/api/cloud/groq/key";
    const put = await server.inject({
      method: "PUT",
      url,
      headers,
      payload: { key: "another-made-up-key-wxyz" },
    });
    expect(put.statusCode).toBe(200);
    await expect.poll(news).toBe(1);
    expect((await server.inject({ method: "DELETE", url, headers, payload: {} })).statusCode).toBe(200);
    await expect.poll(news).toBe(2);
    expect(heard.join()).not.toContain("another-made-up-key-wxyz");
    socket.close();
  });
});

describe("staff", () => {
  it("are moved and hired only into towers this page shows", async () => {
    const { app, server } = await town({ mockOnly: true });
    const { state } = app.store;
    const someone = state.towers.mock?.agentIds[0] ?? "";
    const refused = await post(server, `/api/staff/${someone}/move`, { towerId: "groq" });
    expect(refused.statusCode).toBe(409);
    expect(refused.json().reason).toMatch(/practice/i);
    expect(state.agents[someone]?.towerId).toBe("mock");
    const hire = await post(server, "/api/staff/hire", { towerId: "groq", candidateId: "anyone" });
    expect(hire.json().reason).toMatch(/practice/i);
    // A tower the owner founded is on the page whatever it runs on.
    app.game.foundTower({ name: "Annex", providerId: "mock", model: "mock-1" });
    const annex = state.towerOrder.at(-1) as string;
    expect((await post(server, `/api/staff/${someone}/move`, { towerId: annex })).statusCode).toBe(200);
  });

  it("never take the name of someone who comes with a tower still to open", async () => {
    // They arrive with its first key, when nobody checks a name.
    const app = testApp({ cloudKeys: {} });
    const { server } = await buildServer(app);
    cleanups.push(async () => {
      await server.close();
      await app.dispose();
    });
    const toCome = pendingTowers(app).find((t) => (castFor(t.towerId)?.members.length ?? 0) > 0);
    const theirs = castFor(toCome?.towerId ?? "")?.members[0]?.name ?? "";
    expect(theirs).not.toBe("");
    const a = app.store.state.towers.mock?.agentIds[0] ?? "";
    const early = await post(server, `/api/staff/${a}/edit`, { name: theirs });
    expect(early.statusCode).toBe(409);
    expect(early.json().reason).toContain(toCome?.name);
  });

  it("never share a name, whatever its case and spaces; two who do already can still be edited", async () => {
    const { app, server } = await town();
    const { state } = app.store;
    const [a, b] = (state.towers.mock?.agentIds ?? []) as [string, string];
    const taken = state.agents[b]?.profile.name ?? "";
    const typed = `  ${taken.toUpperCase().replace(" ", "   ")} `;
    const before = state.agents[a]?.profile.name;
    const refused = await post(server, `/api/staff/${a}/edit`, { name: typed });
    expect(refused.statusCode).toBe(409);
    expect(refused.json().reason).toContain(taken);
    expect(refused.json().reason).toContain(state.towers.mock?.name);
    expect(state.agents[a]?.profile.name).toBe(before);
    // Their own name in another case is no clash.
    expect((await post(server, `/api/staff/${a}/edit`, { name: before?.toUpperCase() })).statusCode).toBe(
      200,
    );
    // A town from before the rule: both keep working, and either may take a name of their own.
    app.emit({ type: "staff.edited", actorId: a, towerId: "mock", payload: { name: taken } });
    expect((await post(server, `/api/staff/${a}/edit`, { name: taken, bio: "Still here." })).statusCode).toBe(
      200,
    );
    expect((await post(server, `/api/staff/${a}/edit`, { name: "Somebody New" })).statusCode).toBe(200);
    // Someone who has left leaves their name free.
    await post(server, `/api/staff/${b}/fire`, {});
    expect((await post(server, `/api/staff/${a}/edit`, { name: taken })).statusCode).toBe(200);
  });
});
