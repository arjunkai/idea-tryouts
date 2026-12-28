import type { AddressInfo } from "node:net";
import {
  type AppEvent,
  applyEvent,
  feedLineShown,
  gradesHidden,
  ideasToMark,
  ideasToRank,
  initialState,
  marksMade,
  neverConnected,
  rankingAgreement,
  roundsToRank,
  roundToRank,
  type TowerState,
  type WorldState,
} from "@agent-city/shared";
import type { FastifyInstance } from "fastify";
import { afterEach, describe, expect, it } from "vitest";
import type { RoundRunner } from "../round/run";
import { type TestApp, testApp } from "../testing/harness";
import { buildServer, cameThroughProxy, idsAreSafe, requestAllowed, safeId } from "./server";

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()?.();
});

async function api(
  options: Parameters<typeof testApp>[0] = {},
  apiOptions: Parameters<typeof buildServer>[1] = {},
): Promise<{ app: TestApp; server: FastifyInstance; runner: RoundRunner }> {
  const app = testApp(options);
  const { server, runner } = await buildServer(app, apiOptions);
  cleanups.push(async () => {
    await server.close();
    await app.dispose();
  });
  return { app, server, runner };
}

async function waitFor(check: () => boolean, ms = 8000): Promise<void> {
  const started = Date.now();
  while (!check()) {
    if (Date.now() - started > ms) throw new Error("timed out waiting");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

describe("who may talk to the server", () => {
  const ports = new Set(["8787", "5173"]);

  it("accepts the dashboard and local tools, and nothing else", () => {
    expect(requestAllowed("127.0.0.1:8787", undefined, ports)).toBe(true);
    expect(requestAllowed("localhost:5173", "http://localhost:5173", ports)).toBe(true);
    expect(requestAllowed("127.0.0.1:5173", "http://127.0.0.1:5173", ports)).toBe(true);
    // Another website in the same browser.
    expect(requestAllowed("127.0.0.1:8787", "https://evil.example", ports)).toBe(false);
    expect(requestAllowed("127.0.0.1:8787", "null", ports)).toBe(false);
    // Another local web app on a different port.
    expect(requestAllowed("127.0.0.1:8787", "http://localhost:3000", ports)).toBe(false);
    // DNS rebinding: the attacker's name resolves to 127.0.0.1, but the Host header still says so.
    expect(requestAllowed("evil.example:8787", undefined, ports)).toBe(false);
    expect(requestAllowed("evil.example:8787", "http://evil.example:8787", ports)).toBe(false);
    expect(requestAllowed(undefined, undefined, ports)).toBe(false);
  });

  it("refuses a cross-site request to the API and to the WebSocket", async () => {
    const { app, server } = await api();
    const state = await server.inject({
      method: "GET",
      url: "/api/state",
      headers: { origin: "https://evil.example" },
    });
    expect(state.statusCode).toBe(403);
    const start = await server.inject({
      method: "POST",
      url: "/api/round/start",
      headers: { origin: "https://evil.example" },
      payload: { towers: ["mock"] },
    });
    expect(start.statusCode).toBe(403);
    expect(app.store.state.roundOrder).toHaveLength(0);
    const rebind = await server.inject({
      method: "GET",
      url: "/api/state",
      headers: { host: "evil.example" },
    });
    expect(rebind.statusCode).toBe(403);

    await server.listen({ host: "127.0.0.1", port: 0 });
    const { port } = server.server.address() as AddressInfo;
    const outcome = await new Promise<string>((resolve) => {
      const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`, {
        headers: { origin: "https://evil.example" },
      } as unknown as string[]);
      socket.addEventListener("message", () => resolve("got the snapshot"));
      socket.addEventListener("error", () => resolve("refused"));
      socket.addEventListener("close", () => resolve("refused"));
    });
    expect(outcome).toBe("refused");
  });

  it("refuses what a proxy carried here, with this machine's own Host in it", async () => {
    const { server } = await api();
    for (const name of [
      "x-forwarded-for",
      "X-Forwarded-Host",
      "x-forwarded-proto",
      "forwarded",
      "via",
      "x-real-ip",
      "Tailscale-User-Login",
      "Tailscale-Funnel-Request",
    ])
      for (const url of ["/api/state", "/ws", "/"]) {
        const carried = await server.inject({
          method: "GET",
          url,
          headers: { host: "127.0.0.1:8787", [name]: "1" },
        });
        expect(carried.statusCode, `${name} on ${url}`).toBe(403);
      }
    expect(cameThroughProxy({ host: "127.0.0.1:8787", "user-agent": "x", "sec-fetch-site": "none" })).toBe(
      false,
    );
  });

  it("refuses a GET another site's page started, even with no Origin", async () => {
    expect(requestAllowed("127.0.0.1:8787", undefined, ports, "cross-site")).toBe(false);
    expect(requestAllowed("127.0.0.1:8787", undefined, ports, "same-origin")).toBe(true);
    expect(requestAllowed("127.0.0.1:8787", undefined, ports, "none")).toBe(true);
    const { server } = await api();
    const image = await server.inject({
      method: "GET",
      url: "/api/setup",
      headers: { "sec-fetch-site": "cross-site" },
    });
    expect(image.statusCode).toBe(403);
  });
});

describe("ids from a request", () => {
  it("accepts the town's own ids and nothing a plain object already has", () => {
    for (const id of ["idea-1-7ca7764a", "round-5", "test-idea-1-T1-1", "brief-q12", "idea:idea-3", "1"])
      expect(safeId(id), id).toBe(true);
    for (const id of ["__proto__", "constructor", "toString", "hasOwnProperty", "", "../data", "a b", 7])
      expect(safeId(id), String(id)).toBe(false);
    expect(idsAreSafe({ id: "idea-1" }, { towerId: "mock", ideaIds: ["idea-2"], staff: { mock: 2 } })).toBe(
      true,
    );
    expect(idsAreSafe({ id: "idea-1" }, { queueItemId: null, brief: "anything at all" })).toBe(true);
    expect(idsAreSafe({ id: "__proto__" }, {})).toBe(false);
    expect(idsAreSafe({}, { towers: ["mock", "constructor"] })).toBe(false);
    expect(idsAreSafe({}, { staff: { ["__proto__"]: 1 } })).toBe(false);
  });

  it("never writes onto Object.prototype, now or when the log is replayed", async () => {
    const { app, server } = await api();
    const before = app.store.lastSeq;
    for (const id of ["__proto__", "constructor"]) {
      const vote = await server.inject({
        method: "POST",
        url: `/api/ideas/${id}/vote`,
        payload: { vote: "up" },
      });
      expect(vote.statusCode, id).toBe(400);
      const rename = await server.inject({
        method: "POST",
        url: `/api/buildings/${id}/rename`,
        payload: { name: "Mine now" },
      });
      expect(rename.statusCode, id).toBe(400);
    }
    expect(app.store.lastSeq).toBe(before);
    expect(({} as Record<string, unknown>).vote).toBeUndefined();
  });
});

describe("the API", () => {
  it("tries a tower's model in one call and says how it went; a model it can't run is refused (decision 399)", async () => {
    const { server, app } = await api();
    const tried = await server.inject({
      method: "POST",
      url: "/api/towers/mock/try",
      payload: { model: "mock-1" },
    });
    expect(tried.json()).toMatchObject({ ok: true, worked: true });
    expect(tried.json().sentence).toMatch(/^mock-1 answered in \d+ s\.$/);
    // It went through the call function, so the records have it.
    expect(app.store.state.towers.mock?.totals.calls).toBeGreaterThan(0);
    const refused = await server.inject({
      method: "POST",
      url: "/api/towers/mock/try",
      payload: { model: "gpt-9" },
    });
    expect(refused.statusCode).toBe(400);
    // No list where there is no cloud key.
    const listed = await server.inject({ method: "GET", url: "/api/towers/mock/listed" });
    expect(listed.json()).toEqual({ ok: true, listed: null });
  });

  it("serves the world state and config", async () => {
    const { server } = await api();
    const state = (await server.inject({ method: "GET", url: "/api/state" })).json() as {
      seq: number;
      state: WorldState;
    };
    expect(state.seq).toBeGreaterThan(0);
    expect(Object.keys(state.state.towers).sort()).toEqual(["claude", "mock", "ollama"]);
    // Four people to an AI, as `config/towers.json` says: Claude's own cast is three, so somebody joins them.
    expect(Object.values(state.state.towers).map((t) => t.agentIds.length)).toEqual([4, 4, 4]);
    const config = (await server.inject({ method: "GET", url: "/api/config" })).json() as {
      towers: Array<{ id: string; dataUse: string; effectiveDataUse: string }>;
    };
    expect(config.towers.find((t) => t.id === "claude")).toMatchObject({
      dataUse: "may train",
      effectiveDataUse: "may train",
    });
    expect(config.towers.find((t) => t.id === "ollama")?.dataUse).toBe("local");
  });

  it("estimates a round before it starts, with who sits out and why", async () => {
    const { server } = await api();
    const response = await server.inject({
      method: "POST",
      url: "/api/round/estimate",
      payload: { towers: ["mock", "ollama", "claude"] },
    });
    const body = response.json() as {
      ok: boolean;
      towers: string[];
      skipped: Array<{ towerId: string; reason: string }>;
      estimate: Record<string, { calls: number; pizzas: number }>;
    };
    expect(body.ok).toBe(true);
    expect(body.towers).toEqual(["mock"]);
    expect(body.skipped.map((s) => s.towerId).sort()).toEqual(["claude", "ollama"]);
    // Asked for nobody by name: a tower with no key yet is not part of the town, and is not named.
    const all = await server.inject({ method: "POST", url: "/api/round/estimate", payload: {} });
    expect(all.body).not.toContain("There is no tower called");
    // 23 calls for the round itself (four ideas framed, then written), 5 sanitiser rewrites (four
    // ideas and the canary), 4 held-out grading calls and 4 notebook curator calls.
    expect(body.estimate.mock?.calls).toBe(36);
    expect(body.estimate.mock?.pizzas).toBeGreaterThan(0);
  });

  it("starts a round, refuses a second one, and records the user's vote and status", async () => {
    const { app, server } = await api();
    const start = await server.inject({
      method: "POST",
      url: "/api/round/start",
      payload: { towers: ["mock"], brief: "ideas for a town of 2,000" },
    });
    expect(start.statusCode).toBe(200);
    const { roundId } = start.json() as { roundId: string };
    await waitFor(() => app.store.state.rounds[roundId]?.status === "finished");
    const ideaId = app.store.state.rounds[roundId]?.ideaIds[0] as string;

    expect(
      (await server.inject({ method: "POST", url: `/api/ideas/${ideaId}/vote`, payload: { vote: "up" } }))
        .statusCode,
    ).toBe(200);
    expect(
      (
        await server.inject({
          method: "POST",
          url: `/api/ideas/${ideaId}/status`,
          payload: { status: "shelve" },
        })
      ).statusCode,
    ).toBe(200);
    expect(app.store.state.ideas[ideaId]).toMatchObject({ vote: "up", status: "shelve" });
    // One press saves (decision 535).
    expect(
      (
        await server.inject({
          method: "POST",
          url: `/api/ideas/${ideaId}/status`,
          payload: { status: "shortlist" },
        })
      ).statusCode,
    ).toBe(200);
    expect(
      (
        await server.inject({
          method: "POST",
          url: `/api/ideas/${ideaId}/status`,
          payload: { status: "deep-dive" },
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (await server.inject({ method: "POST", url: "/api/ideas/nope/vote", payload: { vote: "up" } }))
        .statusCode,
    ).toBe(400);
  });

  it("hides a round's grades until each idea is marked, and counts those marks as blind (decision 221)", async () => {
    const { app, server } = await api();
    const setting = await server.inject({
      method: "POST",
      url: "/api/settings",
      payload: { key: "marks.first", value: true },
    });
    expect(setting.statusCode).toBe(200);
    const start = await server.inject({
      method: "POST",
      url: "/api/round/start",
      payload: { towers: ["mock"], brief: "ideas for a town of 2,000" },
    });
    const { roundId } = start.json() as { roundId: string };
    await waitFor(() => app.store.state.rounds[roundId]?.status === "finished");
    const state = app.store.state;
    expect(gradesHidden(state, roundId)).toBe(true);
    const ids = ideasToMark(state, state.rounds[roundId] as never).map((i) => i.id);
    expect(ids.length).toBeGreaterThan(1);
    // Every idea has its office vote; the owner simply does not see it yet.
    expect(ids.every((id) => state.ideas[id]?.score !== null)).toBe(true);

    // The feed keeps the round's end, without its winner, and no grade lines.
    const shown = state.feed
      .filter((item) => item.roundId === roundId)
      .map((item) => feedLineShown(state, item))
      .filter((item) => item !== null);
    expect(shown.some((item) => item.kind === "grade.given" || item.kind === "idea.launched")).toBe(false);
    expect(shown.find((item) => item.kind === "round.finished")?.text).toMatch(/once you have rated/);

    const [first, ...rest] = ids as [string, ...string[]];
    await server.inject({ method: "POST", url: `/api/ideas/${first}/vote`, payload: { vote: "up" } });
    expect(state.ideas[first]?.blindMark).toBe(1);
    expect(marksMade(state, roundId)).toEqual({ marked: 1, of: ids.length });
    expect(gradesHidden(state, roundId)).toBe(true);
    for (const [k, id] of rest.entries())
      await server.inject({
        method: "POST",
        url: `/api/ideas/${id}/${k === 0 ? "status" : "vote"}`,
        payload: k === 0 ? { status: "reject", reason: "Too small a market." } : { vote: "down" },
      });
    // The last answer leaves them hidden: the owner asks for them, and may change an answer before (decision 575).
    expect(gradesHidden(state, roundId)).toBe(true);
    await server.inject({ method: "POST", url: `/api/rounds/${roundId}/show-grades`, payload: {} });
    expect(gradesHidden(state, roundId)).toBe(false);
    const blind = (id: string) => state.ideas[id]?.blindMark;
    expect(ids.map(blind)).toEqual([1, ...rest.map(() => -1)]);
    // Acting on an idea afterwards leaves what was said blind as it was said, whichever way it goes.
    const act = (id: string, status: string) =>
      server.inject({
        method: "POST",
        url: `/api/ideas/${id}/status`,
        payload: { status, reason: "Later." },
      });
    await act(first, "build");
    expect(blind(first)).toBe(1);
    await act(first, "shelve");
    expect(blind(first)).toBe(1);
    await act(rest[1] as string, "build");
    expect(blind(rest[1] as string)).toBe(-1);
    // A rating changed afterwards was made while looking at the grades.
    await server.inject({ method: "POST", url: `/api/ideas/${first}/vote`, payload: { vote: "down" } });
    expect(blind(first)).toBe(0);
  });

  it("shows a round's grades on request, keeping the marks made before (decision 221)", async () => {
    const { app, server } = await api();
    await server.inject({
      method: "POST",
      url: "/api/settings",
      payload: { key: "marks.first", value: true },
    });
    const start = await server.inject({
      method: "POST",
      url: "/api/round/start",
      payload: { towers: ["mock"], brief: "ideas for a town of 2,000" },
    });
    const { roundId } = start.json() as { roundId: string };
    await waitFor(() => app.store.state.rounds[roundId]?.status === "finished");
    const ideaId = app.store.state.rounds[roundId]?.ideaIds[0] as string;
    await server.inject({ method: "POST", url: `/api/ideas/${ideaId}/vote`, payload: { vote: "up" } });
    const show = await server.inject({ method: "POST", url: `/api/rounds/${roundId}/show-grades` });
    expect(show.statusCode).toBe(200);
    expect(gradesHidden(app.store.state, roundId)).toBe(false);
    expect(app.store.state.ideas[ideaId]?.blindMark).toBe(1);
    const shown = app.store.all().filter((e) => e.type === "round.grades_shown");
    expect(shown).toHaveLength(1);
    expect(shown[0]?.payload).toMatchObject({ marked: 1 });
    // Asking again changes nothing; an unknown round is refused.
    await server.inject({ method: "POST", url: `/api/rounds/${roundId}/show-grades` });
    expect(app.store.all().filter((e) => e.type === "round.grades_shown")).toHaveLength(1);
    expect((await server.inject({ method: "POST", url: "/api/rounds/nope/show-grades" })).statusCode).toBe(
      400,
    );

    // With the setting off, a round's grades show as before.
    await server.inject({
      method: "POST",
      url: "/api/settings",
      payload: { key: "marks.first", value: false },
    });
    const again = await server.inject({
      method: "POST",
      url: "/api/round/start",
      payload: { towers: ["mock"], brief: "ideas for a town of 2,000" },
    });
    const next = (again.json() as { roundId: string }).roundId;
    await waitFor(() => app.store.state.rounds[next]?.status === "finished");
    expect(gradesHidden(app.store.state, next)).toBe(false);
  });

  it("records the owner's ranking of a round's ideas, blind while its grades hide (decision 265)", async () => {
    const { app, server } = await api();
    await server.inject({
      method: "POST",
      url: "/api/settings",
      payload: { key: "marks.first", value: true },
    });
    const start = await server.inject({
      method: "POST",
      url: "/api/round/start",
      payload: { towers: ["mock"], brief: "ideas for a town of 2,000" },
    });
    const { roundId } = start.json() as { roundId: string };
    await waitFor(() => app.store.state.rounds[roundId]?.status === "finished");
    const state = app.store.state;
    expect(roundsToRank(state).map((r) => r.id)).toEqual([roundId]);
    const ids = ideasToRank(state, roundId).map((i) => i.id);
    expect(ids.length).toBeGreaterThanOrEqual(2);
    // Not every idea, or one twice: refused, and nothing recorded.
    const short = await server.inject({
      method: "POST",
      url: `/api/rounds/${roundId}/rank`,
      payload: { order: ids.slice(1) },
    });
    expect(short.statusCode).toBe(400);
    const twice = await server.inject({
      method: "POST",
      url: `/api/rounds/${roundId}/rank`,
      payload: { order: [ids[0], ...ids.slice(0, -1)] },
    });
    expect(twice.statusCode).toBe(400);
    const order = [...ids].reverse();
    const ok = await server.inject({
      method: "POST",
      url: `/api/rounds/${roundId}/rank`,
      payload: { order },
    });
    expect(ok.statusCode).toBe(200);
    expect(state.rounds[roundId]?.ranking).toMatchObject({ order, blind: true, skipped: false });
    expect(roundsToRank(state)).toEqual([]);
    // The board still offers the newest round, now with its saved order.
    expect(roundToRank(state)?.id).toBe(roundId);
    // A whole blind order stands for the round's marks (decision 272), so saving it shows the
    // grades, as marking every idea would (decision 369).
    expect(gradesHidden(state, roundId)).toBe(false);
    // A practice round's ranking never counts toward the judges' agreement.
    expect(rankingAgreement(state)).toEqual([]);
    // The same order saved again (nothing moved, or a second window) is still the blind one.
    await server.inject({ method: "POST", url: `/api/rounds/${roundId}/rank`, payload: { order } });
    expect(state.rounds[roundId]?.ranking).toMatchObject({ order, blind: true });
    // Shown the grades, another order replaces the old one and is no longer blind.
    await server.inject({ method: "POST", url: `/api/rounds/${roundId}/show-grades` });
    await server.inject({ method: "POST", url: `/api/rounds/${roundId}/rank`, payload: { order: ids } });
    expect(state.rounds[roundId]?.ranking).toMatchObject({ order: ids, blind: false });
    // A skip never wipes a saved ranking.
    await server.inject({ method: "POST", url: `/api/rounds/${roundId}/rank`, payload: { skip: true } });
    expect(state.rounds[roundId]?.ranking).toMatchObject({ order: ids, skipped: false });
    expect(roundToRank(state)?.id).toBe(roundId);
    expect(
      (await server.inject({ method: "POST", url: "/api/rounds/nope/rank", payload: { skip: true } }))
        .statusCode,
    ).toBe(400);
    // A skip shows nothing: the grades still wait for the marks.
    const other = (
      (
        await server.inject({
          method: "POST",
          url: "/api/round/start",
          payload: { towers: ["mock"], brief: "ideas for a town of 2,000" },
        })
      ).json() as { roundId: string }
    ).roundId;
    await waitFor(() => app.store.state.rounds[other]?.status === "finished");
    await server.inject({ method: "POST", url: `/api/rounds/${other}/rank`, payload: { skip: true } });
    expect(gradesHidden(app.store.state, other)).toBe(true);
  });

  it("answers a start with a plain reason when no tower can play", async () => {
    const { server } = await api();
    const response = await server.inject({
      method: "POST",
      url: "/api/round/start",
      payload: { towers: ["ollama"] },
    });
    expect(response.statusCode).toBe(409);
    expect((response.json() as { reason: string }).reason).toContain("Ollama isn't running");
  });

  it("only accepts settings it knows, with values that fit", async () => {
    const { app, server } = await api();
    const post = (payload: unknown) =>
      server.inject({ method: "POST", url: "/api/settings", payload: payload as object });
    expect(
      (await post({ key: "tower.claude.limits", value: { callsPerHour: 20, pauseAtWeekPct: 70 } }))
        .statusCode,
    ).toBe(200);
    expect(app.gate.limits("claude")).toMatchObject({
      callsPerHour: 20,
      pauseAtWeekPct: 70,
      callsPerWeek: 300,
    });
    expect((await post({ key: "tower.claude.privacyConfirmed", value: true })).statusCode).toBe(200);
    expect((await post({ key: "tower.claude.privacyConfirmed", value: "yes" })).statusCode).toBe(400);
    expect((await post({ key: "tower.claude.limits", value: { callsPerHour: -1 } })).statusCode).toBe(400);
    expect((await post({ key: "world.seed", value: "x" })).statusCode).toBe(400);
    // A closed notice is kept by its stop, so a reload keeps it closed (decision 190).
    expect(
      (await post({ key: "town.noticeClosed", value: "ollama:power_cut:1700000000000" })).statusCode,
    ).toBe(200);
    expect(app.store.state.settings["town.noticeClosed"]).toBe("ollama:power_cut:1700000000000");
    expect((await post({ key: "town.noticeClosed", value: "x".repeat(4001) })).statusCode).toBe(400);
    const config = (await server.inject({ method: "GET", url: "/api/config" })).json() as {
      towers: Array<{ id: string; effectiveDataUse: string }>;
    };
    expect(config.towers.find((t) => t.id === "claude")?.effectiveDataUse).toBe("no training");
  });

  it("reports usage windows, the dev cap counter and tower health", async () => {
    const { server } = await api({
      devUsage: { cap: 60, sonnetCap: 10, used: 7, sonnetUsed: 1, softCap: 40 },
    });
    const usage = (await server.inject({ method: "GET", url: "/api/usage" })).json() as {
      devCap: { used: number; cap: number; left: number };
      towers: Array<{ towerId: string; limits: Record<string, number>; week: { calls: number } }>;
    };
    expect(usage.devCap).toMatchObject({ used: 7, cap: 40, left: 33 });
    expect(usage.towers.find((t) => t.towerId === "claude")?.limits).toMatchObject({
      callsPerHour: 60,
      callsPerWeek: 300,
      pauseAtWeekPct: 80,
    });
    const test = (await server.inject({ method: "POST", url: "/api/towers/ollama/test" })).json() as {
      ok: boolean;
      message: string;
    };
    expect(test.ok).toBe(false);
    expect(test.message).toContain("Open the Ollama app, then reopen the tower.");
    const setup = (await server.inject({ method: "GET", url: "/api/setup" })).json() as {
      rows: Array<{ id: string; status: string }>;
    };
    expect(setup.rows.length).toBeGreaterThanOrEqual(3);
    expect(setup.rows.length).toBeLessThanOrEqual(5);
    expect(setup.rows.find((r) => r.id === "ollama")?.status).toBe("not_found");
  });

  it("opens an AI on this computer once it has answered, and never before", async () => {
    const { app, server } = await api();
    // Nobody has looked yet: a building site, on no page but the one that adds it, and no news in the feed.
    expect(neverConnected(app.store.state.towers.ollama as TowerState)).toBe(true);
    expect(neverConnected(app.store.state.towers.claude as TowerState)).toBe(true);
    await server.inject({ method: "GET", url: "/api/setup" });
    expect(app.store.state.towers.ollama?.status).toBe("power_cut");
    expect(app.store.state.feed.filter((f) => f.towerId === "ollama")).toEqual([]);
    // Found, it is a building.
    const ollama = app.providers.get("ollama") as unknown as { health: () => Promise<unknown> };
    ollama.health = async () => ({ ok: true, status: "open", message: "Ollama is running.", warnings: [] });
    await server.inject({ method: "GET", url: "/api/setup" });
    expect(app.store.state.towers.ollama?.status).toBe("open");
    expect(app.store.state.feed.filter((f) => f.towerId === "ollama").map((f) => f.text)).toEqual([
      "Ollama Tower is connected.",
    ]);
  });

  it("keeps a building site for every AI that wants a key, in practice mode too", async () => {
    const { server } = await api({ env: { mockOnly: true } }, { mockOnly: true });
    const config = (await server.inject({ method: "GET", url: "/api/config" })).json() as {
      sites: Array<{ towerId: string }>;
      cloud: unknown[];
    };
    expect(config.sites.map((s) => s.towerId)).toEqual(["gemini", "groq", "openrouter", "nvidia"]);
    // No key can be typed there: the panel says so.
    expect(config.cloud).toEqual([]);
  });

  it("plays a town's very first practice round slowly, and every later one at full speed", async () => {
    const { app, server } = await api();
    for (const paced of [true, false]) {
      const start = await server.inject({
        method: "POST",
        url: "/api/round/start",
        payload: { towers: ["mock"] },
      });
      const { roundId } = start.json() as { roundId: string };
      await waitFor(() => app.store.state.rounds[roundId]?.status === "finished");
      expect(app.store.state.rounds[roundId]?.paced).toBe(paced);
    }
  });

  it("plays only the practice tower in mock-only mode", async () => {
    const { app, server } = await api({}, { mockOnly: true });
    const start = await server.inject({
      method: "POST",
      url: "/api/round/start",
      payload: { towers: ["claude", "ollama"] },
    });
    expect(start.statusCode).toBe(200);
    const { roundId } = start.json() as { roundId: string };
    await waitFor(() => app.store.state.rounds[roundId]?.status === "finished");
    expect(app.store.state.rounds[roundId]?.towers).toEqual(["mock"]);
    const config = (await server.inject({ method: "GET", url: "/api/config" })).json() as {
      towers: Array<{ id: string }>;
      mockOnly: boolean;
    };
    expect(config.mockOnly).toBe(true);
    expect(config.towers.map((t) => t.id)).toEqual(["mock"]);
  });

  it("sends a snapshot, then every event, over the WebSocket, and a client reducer stays in sync", async () => {
    const { app, server } = await api();
    await server.listen({ host: "127.0.0.1", port: 0 });
    const { port } = server.server.address() as AddressInfo;
    const client: { state: WorldState | null; events: number } = { state: null, events: 0 };
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    socket.addEventListener("message", (message) => {
      const data = JSON.parse(String(message.data)) as { type: string; state?: WorldState; event?: AppEvent };
      if (data.type === "snapshot" && data.state) client.state = data.state;
      else if (data.type === "event" && data.event && client.state) {
        applyEvent(client.state, data.event);
        client.events += 1;
      }
    });
    await waitFor(() => client.state !== null);
    expect(client.state?.seq).toBe(app.store.lastSeq);
    const start = await server.inject({
      method: "POST",
      url: "/api/round/start",
      payload: { towers: ["mock"] },
    });
    const { roundId } = start.json() as { roundId: string };
    await waitFor(() => app.store.state.rounds[roundId]?.status === "finished");
    await waitFor(() => client.state?.seq === app.store.lastSeq);
    expect(client.events).toBeGreaterThan(100);
    // The dashboard's copy matches the server's, and both match a replay of the log.
    expect(JSON.parse(JSON.stringify(client.state))).toEqual(JSON.parse(JSON.stringify(app.store.state)));
    const replay = initialState();
    for (const event of app.store.all()) applyEvent(replay, event);
    expect(JSON.parse(JSON.stringify(replay))).toEqual(JSON.parse(JSON.stringify(app.store.state)));
    socket.close();
  });
});
