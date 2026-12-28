import { afterEach, expect, it } from "vitest";
import { type TestApp, testApp } from "../testing/harness";
import { buildServer } from "./server";

let app: TestApp | null = null;
afterEach(async () => {
  await app?.dispose();
  app = null;
});

it("finds the failed calls among all that are kept, not among the newest", async () => {
  app = testApp({ cloudKeys: {} });
  const { server } = await buildServer(app, {});
  const put = app.open.sqlite.prepare<unknown[]>(
    "INSERT INTO proj_calls (call_id, ts, tower_id, provider_id, model, purpose, tokens_in, tokens_out, tokens_total, duration_ms, cached, ok) VALUES (?, ?, 'mock', 'mock', 'mock-1', 'grade', 1, 1, 2, 1, 0, ?)",
  );
  put.run("call:old-failure", 1, 0);
  for (let i = 0; i < 300; i++) put.run(`call:good-${i}`, 100 + i, 1);
  const origin = `http://127.0.0.1:${app.env.port}`;
  const get = async (query: string) =>
    (await server.inject({ method: "GET", url: `/api/calls${query}`, headers: { origin } })).json();
  expect((await get("")).calls.some((c: { ok: boolean }) => !c.ok)).toBe(false);
  expect((await get("?failed=1")).calls.map((c: { callId: string }) => c.callId)).toEqual([
    "call:old-failure",
  ]);
  await server.close();
});

it("finds the calls of one round and of one AI, as Rounds and Usage ask for them", async () => {
  app = testApp({ cloudKeys: {} });
  const { server } = await buildServer(app, {});
  const put = app.open.sqlite.prepare<unknown[]>(
    "INSERT INTO proj_calls (call_id, ts, round_id, tower_id, provider_id, model, purpose, tokens_in, tokens_out, tokens_total, duration_ms, cached, ok) VALUES (?, ?, ?, ?, 'mock', 'mock-1', 'grade', 1, 1, 2, 1, 0, 1)",
  );
  put.run("a", 1, "round-1", "groq");
  put.run("b", 2, "round-1", "ollama");
  put.run("c", 3, "round-2", "groq");
  const origin = `http://127.0.0.1:${app.env.port}`;
  const get = async (query: string): Promise<string[]> =>
    (await server.inject({ method: "GET", url: `/api/calls${query}`, headers: { origin } }))
      .json()
      .calls.map((c: { callId: string }) => c.callId);
  expect(await get("?round=round-1")).toEqual(["b", "a"]);
  expect(await get("?tower=groq")).toEqual(["c", "a"]);
  expect(await get("?round=round-1&tower=groq")).toEqual(["a"]);
  await server.close();
});
