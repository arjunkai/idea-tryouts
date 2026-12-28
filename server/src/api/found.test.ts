import type { FastifyInstance } from "fastify";
import { afterEach, describe, expect, it } from "vitest";
import { FAKE_CLOUD_KEYS, fakeCloud, jsonResponse } from "../testing/fake-cloud";
import type { FakeOllama } from "../testing/fake-ollama";
import { type TestApp, testApp } from "../testing/harness";
import { buildServer } from "./server";

/** Founding a tower on an AI that does not work, and closing one (the playtest of 2026-12-22). */
const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()?.();
});

async function town(answer: { status: number; body: unknown } | null, ollama?: FakeOllama) {
  const cloud = fakeCloud({
    intercept: () => (answer ? jsonResponse(answer.status, answer.body) : null),
    answer: () => ({ ok: true }),
  });
  const app: TestApp = testApp({
    realProviders: true,
    cloudKeys: { ...FAKE_CLOUD_KEYS },
    cloudFetch: cloud.fetch,
    ...(ollama ? { ollamaBaseUrl: ollama.url } : {}),
  });
  const { server } = await buildServer(app);
  cleanups.push(async () => {
    await server.close();
    await app.dispose();
    await ollama?.close();
  });
  return { app, server, cloud };
}
const post = (server: FastifyInstance, url: string, payload: object = {}) =>
  server.inject({ method: "POST", url, payload });
const _reason = (r: { json: () => unknown }): string => (r.json() as { reason: string }).reason;

describe("one building for each AI", () => {
  it("has no way to put a second one on the same service (decision 579)", async () => {
    const { app, server } = await town(null);
    const before = app.store.state.towerOrder.length;
    const r = await post(server, "/api/towers/found", {
      name: "Second Groq",
      providerId: "groq",
      model: "openai/gpt-oss-20b",
    });
    expect(r.statusCode).toBe(404);
    expect(app.store.state.towerOrder).toHaveLength(before);
    // Each service the app knows has one building at most, from the first day on.
    const services = app.config.towers.map((t) => t.providerId);
    expect(new Set(services).size).toBe(services.length);
  });
});

describe("closing a tower", () => {
  it("frees its site and name, lets its people go, and keeps it for what it wrote", async () => {
    const { app, server } = await town(null);
    const { state } = app.store;
    const found = { name: "Annex", providerId: "mock", model: "mock-1" };
    expect(app.game.foundTower(found)).toEqual({ ok: true });
    const id = state.towerOrder.at(-1) ?? "";
    const staff = [...(state.towers[id]?.agentIds ?? [])];
    expect(staff).toHaveLength(2);
    const plots = Object.keys(state.plots).length;
    expect((await post(server, `/api/towers/${id}/close`)).statusCode).toBe(200);
    expect(state.towerOrder).not.toContain(id);
    expect(state.towers[id]).toMatchObject({ name: "Annex", opened: false, closed: true, agentIds: [] });
    expect(Object.keys(state.plots)).toHaveLength(plots - 1);
    for (const who of staff) {
      expect(state.agents[who]?.active).toBe(false);
      expect(state.agents[who]?.history.at(-1)?.text).toMatch(/Annex closed/);
    }
    expect(app.config.towers.some((t) => t.id === id)).toBe(false);
    expect((await post(server, `/api/towers/${id}/close`)).statusCode).toBe(409);
    // Its name and its site can be used again, under an id of its own.
    expect(app.game.foundTower(found)).toEqual({ ok: true });
    expect(state.towerOrder.at(-1)).not.toBe(id);
  });

  it("is for towers the owner founded only", async () => {
    const { app, server } = await town(null);
    const r = await post(server, "/api/towers/claude/close");
    expect(r.statusCode).toBe(409);
    expect(app.store.state.towers.claude?.opened).toBe(true);
  });
});
