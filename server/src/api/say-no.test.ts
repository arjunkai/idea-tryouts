import { agentShown, stopCause } from "@agent-city/shared";
import type { FastifyInstance } from "fastify";
import { afterEach, describe, expect, it } from "vitest";
import { DevCap } from "../gate";
import { ProviderError } from "../providers/types";
import { FAKE_CLOUD_KEYS, jsonResponse } from "../testing/fake-cloud";
import { type TestApp, testApp } from "../testing/harness";
import { buildServer } from "./server";

/** Buttons that could only say no (decision 539): each now does its job, or the page is told why it can't. */
const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()?.();
});

async function town(listed: string[] = []) {
  const now = { listed };
  const cloudFetch = (async () =>
    jsonResponse(200, { data: now.listed.map((id) => ({ id })) })) as unknown as typeof fetch;
  const app: TestApp = testApp({ realProviders: true, cloudKeys: { ...FAKE_CLOUD_KEYS }, cloudFetch });
  const { server, runner } = await buildServer(app);
  cleanups.push(async () => {
    await server.close();
    await app.dispose();
  });
  const groq = () => {
    const tower = app.store.state.towers.groq;
    if (!tower) throw new Error("no Groq tower");
    return tower;
  };
  return { app, server, runner, now, groq };
}
const post = (server: FastifyInstance, url: string, payload: object = {}) =>
  server.inject({ method: "POST", url, payload });

describe("what stopped a tower", () => {
  it("is an empty account when the service says so, and Reopen opens it", async () => {
    const { app, server, groq } = await town();
    app.gate.reportLimit(
      "groq",
      new ProviderError("usage_limit", "Groq says this account has no credit or allowance left.", {
        limitKind: "credit",
        status: "budget_frozen",
        resetsAt: null,
      }),
    );
    expect(stopCause(groq())).toBe("credit");
    // Asking again can't tell that credit was added; the owner's word can.
    expect((await post(server, "/api/towers/groq/test")).json().ok).toBe(false);
    expect(stopCause(groq())).toBe("credit");
    expect((await post(server, "/api/towers/groq/reopen")).statusCode).toBe(200);
    expect(groq().status).toBe("open");
  });

  it("is the build's allowance in the words the app itself uses, wherever the sign came from", async () => {
    const { app, groq } = await town();
    const cap = {
      used: 60,
      cap: 60,
      sonnetUsed: 9,
      sonnetCap: 9,
      providers: { groq: 100_000 },
    };
    const words = new DevCap("unused");
    (words as unknown as { read: () => unknown }).read = () => cap;
    const said = [words.refusal("claude-haiku-5-5"), words.cloudRefusal("groq")];
    cap.used = 0;
    said.push(words.refusal("claude-sonnet-5-6"), words.refusal("claude-opus-5-6"));
    for (const reason of said) {
      expect(reason).toBeTruthy();
      app.gate.reportStatus("groq", "budget_frozen", reason ?? "");
      expect(stopCause(groq()), reason ?? "").toBe("build");
    }
    app.gate.reportStatus("groq", "budget_frozen", "This tower's limit of 60 calls per hour is used up.");
    expect(stopCause(groq())).toBe("limit");
  });

  it("is a limit with no end when a service names no time, and nothing when it does", async () => {
    const { app, groq } = await town();
    const hit = (resetsAt: number | null) =>
      app.gate.reportLimit(
        "groq",
        new ProviderError("usage_limit", `Used up. ${resetsAt}`, {
          limitKind: "week",
          status: "closed_week",
          resetsAt,
        }),
      );
    hit(null);
    expect(stopCause(groq())).toBe("untimed");
    hit(app.clock.now() + 3_600_000);
    expect(stopCause(groq())).toBeNull();
  });
});

describe("a model the service has retired", () => {
  it("stops the tower until its people run on another, and then Reopen works", async () => {
    const { app, server, now, groq } = await town();
    const tower = app.config.towers.find((t) => t.id === "groq");
    const other = tower?.fallbackModels[0] ?? "";
    expect(other).not.toBe("");
    now.listed = [other];
    const test = (await post(server, "/api/towers/groq/test")).json();
    expect(test.message).toContain(tower?.model);
    expect(test.message).toMatch(/under AI providers/);
    expect(stopCause(groq())).toBe("model");
    expect((await post(server, "/api/towers/groq/reopen")).statusCode).toBe(409);

    const ranks = new Set(groq().agentIds.map((id) => app.store.state.agents[id]?.profile.title ?? ""));
    const saved = await post(server, "/api/settings", {
      key: "tower.groq.modelByTitle",
      value: Object.fromEntries([...ranks].map((title) => [title, other])),
    });
    expect(saved.statusCode).toBe(200);
    expect((await post(server, "/api/towers/groq/reopen")).statusCode).toBe(200);
    expect(groq().status).toBe("open");
  });
});

describe("the full customer panel", () => {
  it("says why nobody can play the customers, where it said the checks were running", async () => {
    const { app, server, runner } = await town();
    expect((await runner.run({ towers: ["mock"], evidence: false })).ok).toBe(true);
    const id = app.store.state.ideaOrder[0] as string;
    const idea = app.store.state.ideas[id];
    if (!idea) throw new Error("no idea");
    // As a real idea, on a computer whose Ollama isn't there.
    idea.mock = false;
    const asked = await post(server, "/api/evidence/run", { ideaIds: [id], fullPanel: true });
    expect(asked.statusCode).toBe(409);
    expect(asked.json().reason).toMatch(/Ollama isn't answering/);
  }, 40_000);
});

describe("a title", () => {
  it("goes by the grades the page shows, so it gives no hidden one away", async () => {
    const { app, server, runner } = await town();
    const { state } = app.store;
    const agent = state.agents[state.towers.mock?.agentIds[1] ?? ""];
    if (!agent) throw new Error("nobody");
    expect((await runner.run({ towers: ["mock"], evidence: false })).ok).toBe(true);
    const round = state.rounds[state.roundOrder[0] ?? ""];
    if (!round) throw new Error("no round");
    // It waits for the owner's marks, as a real round does.
    round.gradesHidden = true;
    for (const id of round.ideaIds) {
      const idea = state.ideas[id];
      if (idea) idea.mock = false;
    }
    agent.level = 30;
    agent.profile.title = "Intern";
    agent.recentScores = [
      ...Array.from({ length: 5 }, () => ({ round: 900, score: 3.6 })),
      ...Array.from({ length: 5 }, () => ({ round: round.number, score: 0 })),
    ];
    const shown = agentShown(state, agent).recentScores;
    expect(shown).toEqual([3.6, 3.6, 3.6, 3.6, 3.6]);
    app.game.titles();
    expect(agent.profile.title).toBe("Director");
    // And the other way round: what is hidden earns nothing.
    agent.profile.title = "Intern";
    agent.recentScores = agent.recentScores.map((s) => ({ ...s, score: s.round === 900 ? 0 : 3.6 }));
    app.game.titles();
    expect(agent.profile.title).toBe("Intern");
    expect((await post(server, `/api/staff/${agent.id}/promote`)).statusCode).toBe(404);
  }, 40_000);
});
