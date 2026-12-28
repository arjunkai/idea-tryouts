import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { type AppEvent, BALANCE, candidatesFor, type IdeaState, type WorldState } from "@agent-city/shared";
import type { FastifyInstance } from "fastify";
import { buildServer } from "../api/server";
import { type App, createApp } from "../app";
import { fixedClock } from "../clock";
import { ProviderError } from "../providers/types";
import type { RoundRunner } from "../round/run";
import { fakeCloud, jsonResponse } from "../testing/fake-cloud";

/**
 * Recorded event logs for the 3D town to build against (`npm run fixtures`).
 *
 * Each fixture is a whole world played by script: practice or scripted
 * models only, a fixed seed, and a clock that is moved forward by hand
 * instead of waiting, so timestamps are spaced like a real round's (a call
 * takes seconds, a reveal four) and the same script always writes the same
 * file. User actions go through the same API routes the dashboard uses.
 *
 * Nothing personal is in them: no real model is called, and the world lives
 * in memory.
 */

export interface Fixture {
  name: string;
  about: string;
  events: AppEvent[];
  /** The live state when the script ended. Replaying the events must give the same. */
  state: WorldState;
}

export const FIXTURE_NAMES = ["first-round", "season-one", "cloud-towers"] as const;
export type FixtureName = (typeof FIXTURE_NAMES)[number];

/** A stable fingerprint of a world state. */
export function stateDigest(state: WorldState): string {
  return createHash("sha256").update(JSON.stringify(state)).digest("hex");
}

interface World {
  app: App;
  server: FastifyInstance;
  runner: RoundRunner;
  clock: ReturnType<typeof fixedClock>;
  post(url: string, payload?: unknown): Promise<{ status: number; body: Record<string, unknown> }>;
  close(): Promise<void>;
}

async function world(
  name: string,
  cloud?: { keys: Record<string, string>; fetch: typeof fetch },
  seed = `fixture-${name}`,
): Promise<World> {
  // Starts on a Friday morning, 27 November 2026, and moves only when the script says so.
  const clock = fixedClock(Date.UTC(2026, 10, 27, 9, 0, 0), 20);
  const dataDir = mkdtempSync(path.join(os.tmpdir(), "agent-city-fixture-"));
  const app = createApp({
    newTown: {},
    dbFile: ":memory:",
    clock,
    // "Waiting" moves the clock and returns at once: real-looking times, no real time spent.
    sleep: async (ms) => {
      clock.advance(ms);
    },
    env: {
      worldSeed: seed,
      // An empty folder of its own: no dev-cap file, and none of this machine's sample data.
      dataDir,
      realProvidersOff: cloud === undefined,
      gradingProfile: "dev",
      mockOnly: false,
    },
    // Nothing listens here, so the Ollama tower shows its "power cut" sign and no local model runs.
    ollamaBaseUrl: "http://127.0.0.1:1",
    cloudKeys: cloud?.keys ?? {},
    cloudFetch: cloud?.fetch,
  });
  const { server, runner } = await buildServer(app);
  return {
    app,
    server,
    runner,
    clock,
    post: async (url, payload = {}) => {
      const response = await server.inject({ method: "POST", url, payload: payload as object });
      return { status: response.statusCode, body: response.json() as Record<string, unknown> };
    },
    close: async () => {
      await server.close();
      await app.close();
      rmSync(dataDir, { recursive: true, force: true });
    },
  };
}

function must(
  result: { status: number; body: Record<string, unknown> },
  what: string,
): Record<string, unknown> {
  if (result.status !== 200) throw new Error(`Fixture step failed (${what}): ${JSON.stringify(result.body)}`);
  return result.body;
}

async function round(w: World, options: Parameters<RoundRunner["run"]>[0]): Promise<string> {
  const outcome = await w.runner.run({ paced: true, ...options });
  if (!outcome.ok) throw new Error(`Fixture round failed: ${outcome.reason}`);
  // A pause between rounds, as a person would leave.
  w.clock.advance(90_000);
  return outcome.roundId;
}

const scoredIdeas = (state: WorldState, roundId: string): IdeaState[] =>
  (state.rounds[roundId]?.ideaIds ?? [])
    .map((id) => state.ideas[id] as IdeaState)
    .filter((i) => i.mergedInto === null && i.score !== null)
    .sort((a, b) => (b.score?.overall ?? 0) - (a.score?.overall ?? 0) || a.id.localeCompare(b.id));

/** One practice round, start to launch, with its evidence cards. The smallest useful log. */
async function firstRound(): Promise<Fixture> {
  const w = await world("first-round");
  await round(w, { towers: ["mock"], brief: "ideas for a town of 2,000" });
  const fixture = {
    name: "first-round",
    about:
      "One practice round on the practice tower: staffing, drafts, critiques, the office vote, launch reveals, pay, and the evidence stages that follow. About a minute and a half of town time.",
    events: w.app.store.all(),
    state: structuredClone(w.app.store.state),
  };
  await w.close();
  return fixture;
}

/**
 * The season's world seed. Chosen while the game still dealt notices (until decision 496); kept, so
 * the town in the recording stands where it stood.
 */
const SEASON_SEED = "fixture-season-b";

/**
 * A whole season on the practice tower, with the things a 3D town has to
 * draw: a building from plan to completion, a hire, someone let go, a tower stopped by a usage limit, a tower with no power,
 * launch reveals every round, a logged test, a season's end with its
 * reports and ceremony, and a head-to-head.
 */
export async function seasonOne(seed = SEASON_SEED): Promise<Fixture> {
  const w = await world("season-one", undefined, seed);
  const { app } = w;
  const state = app.store.state;
  const mockStaff = (): string[] =>
    (state.towers.mock?.agentIds ?? []).filter((id) => state.agents[id]?.active);

  // Round 1. The Ollama tower is asked for and can't play: its sign goes up.
  const first = await round(w, { towers: ["mock", "ollama"], brief: "ideas for people who work nights" });
  const [winner, second, third] = scoredIdeas(state, first);
  if (!winner || !second || !third)
    throw new Error("Fixture: round 1 produced fewer than three scored ideas.");

  // The user's first moves: a profile, a vote, two ideas saved, a build, a hire.
  must(
    await w.post("/api/profile", {
      profile: {
        knows: "Ran the night desk at a hostel for three years.",
        skills: "Spreadsheets, a little web work, good on the phone.",
        reach: "Night-shift nurses and porters at two hospitals.",
        affordableLoss: "Two months of evenings and about $300.",
        advantage: "Knows what is open after midnight, and what isn't.",
        constraints: "Nothing that needs a shop lease.",
      },
      private: true,
    }),
    "profile",
  );
  must(await w.post(`/api/ideas/${winner.id}/vote`, { vote: "up" }), "vote");
  must(await w.post(`/api/ideas/${winner.id}/status`, { status: "shortlist" }), "save");
  must(await w.post(`/api/ideas/${second.id}/status`, { status: "shortlist" }), "save 2");
  await w.runner.evidence.idle();
  // The third idea goes straight to a building site.
  must(await w.post(`/api/ideas/${third.id}/status`, { status: "build" }), "build");
  const candidate = candidatesFor(state)[0];
  if (candidate)
    must(await w.post("/api/staff/hire", { towerId: "mock", candidateId: candidate.id }), "hire");
  w.clock.advance(20 * 60_000);

  // A real-world test on the saved idea: the bar and the guess lock, a result is logged, the user reviews it.
  const started = must(
    await w.post(`/api/ideas/${winner.id}/tests/start`, {
      testId: "T1",
      startDate: "2026-11-27",
      record: {
        why: "I know five people with this problem.",
        chanceToPass: 60,
        killBy: "2027-01-15",
        preMortem: "Nobody paid a second time.",
      },
    }),
    "test start",
  );
  const testLogId = String(started.testLogId);

  for (let n = 2; n <= BALANCE.season.length; n++) {
    // Round 3: the user's own cap is too tight, and the tower stops part-way with its sign up.
    if (n === 3)
      must(
        await w.post("/api/settings", { key: "tower.mock.limits", value: { callsPerRound: 14 } }),
        "tight limit",
      );
    if (n === 4) {
      must(await w.post("/api/settings", { key: "tower.mock.limits", value: {} }), "limit lifted");
      must(await w.post("/api/towers/mock/reopen"), "reopen");
    }
    // Round 6: the test's numbers are in.
    if (n === 6) {
      w.clock.advance(3 * 24 * 3_600_000);
      must(
        await w.post(`/api/ideas/${winner.id}/tests/result`, {
          testLogId,
          counts: [
            { count: 4, sample: 6 },
            { count: 2, sample: 6 },
          ],
          knownToFounder: 1,
          whatWasDone: "Six calls with night-shift staff at two hospitals.",
        }),
        "test result",
      );
      must(
        await w.post(`/api/ideas/${winner.id}/tests/review`, {
          testLogId,
          lesson: "They want it before the shift, not during it.",
          callWasSound: "yes",
        }),
        "test review",
      );
    }
    // Evidence follows the first, middle and last rounds only, to keep the log a readable size.
    await round(w, {
      towers: ["mock"],
      brief: n <= 5 ? "ideas for people who work nights" : "ideas for a town of 2,000",
      evidence: n === 5 || n === BALANCE.season.length,
    });
    // One person is let go in round 8: a desk that empties, and a name on the list of former staff.
    if (n === 8) {
      const leaver = mockStaff().find((id) => state.agents[id]?.profile.role !== "head");
      if (leaver)
        must(await w.post(`/api/staff/${leaver}/fire`, { reason: "The desk goes to a new hire." }), "fire");
    }
  }

  // After the season: the ceremony is watched, the offer is taken up, an outcome is logged.
  must(await w.post("/api/ceremony/1/watched", { skipped: false }), "ceremony");
  await w.runner.evidence.runHeadToHead();
  w.clock.advance(15 * 24 * 3_600_000);
  must(
    await w.post(`/api/ideas/${winner.id}/outcome`, { decision: "kept", note: "Two more calls booked." }),
    "outcome",
  );
  // A provider's own limit, as a subscription tower would report it, then lifted.
  app.gate.reportLimit(
    "mock",
    new ProviderError("usage_limit", "The practice tower's session allowance is used up.", {
      limitKind: "session",
      status: "on_break",
      resetsAt: app.clock.now() + 3_600_000,
    }),
  );
  w.clock.advance(3_600_000);
  app.gate.reopen("mock");
  await w.runner.evidence.idle();

  const fixture = {
    name: "season-one",
    about:
      "A ten-round season on the practice tower with a scripted player: a building planned in round 1 and finished four rounds later, a hire, someone let go, the tower stopped mid-round by a usage limit (round 3), the Ollama tower with no power, launch reveals every round, a real test logged and reviewed, the season's end with its reports and ceremony, a head-to-head, and an outcome.",
    events: app.store.all(),
    state: structuredClone(app.store.state),
  };
  await w.close();
  return fixture;
}

/**
 * Four cloud towers beside the practice one, on scripted responses (no
 * network, placeholder keys): eight buildings, back-room judges from other
 * model families, and the signs a provider's limits put up.
 */
async function cloudTowers(): Promise<Fixture> {
  let groqCalls = 0;
  let stage = 1;
  const clockRef: { clock: ReturnType<typeof fixedClock> | null } = { clock: null };
  const cloud = fakeCloud({
    intercept: (request) => {
      // Every answer takes a second or two of town time.
      clockRef.clock?.advance(1400);
      if (request.host === "api.groq.com") {
        groqCalls += 1;
        // One short rate limit: the tower is short-staffed for a few seconds, then carries on.
        if (groqCalls === 3)
          return jsonResponse(
            429,
            { error: { message: "Rate limit reached on tokens per minute (TPM): Limit 8000" } },
            { "retry-after": "6" },
          );
      }
      if (stage === 3 && request.host === "openrouter.ai")
        return jsonResponse(
          429,
          { error: { code: 429, message: "Rate limit exceeded: free-models-per-day" } },
          { "x-ratelimit-remaining": "0" },
        );
      if (stage === 3 && request.host === "integrate.api.nvidia.com")
        return jsonResponse(503, {
          title: "Service Unavailable",
          status: 503,
          detail: "Upstream is overloaded.",
        });
      return null;
    },
  });
  const w = await world("cloud-towers", {
    keys: {
      GEMINI_API_KEY: "placeholder",
      GROQ_API_KEY: "placeholder",
      OPENROUTER_API_KEY: "placeholder",
      NVIDIA_API_KEY: "placeholder",
    },
    fetch: cloud.fetch,
  });
  clockRef.clock = w.clock;
  // Gemini's free day (16 of Google's 20) holds no whole round; this log is about the status
  // line, so Gemini is given a paid key's room (decision 254), as the cloud test does.
  w.app.store.append({
    type: "settings.changed",
    actorId: "user",
    payload: { key: "tower.gemini.limits", value: { requestsPerMinute: 10, requestsPerDay: 200 } },
  });
  const one = { gemini: 1, groq: 1, openrouter: 1, nvidia: 1 };
  // Round 1: all four play, a head and one member of staff each.
  await round(w, {
    towers: ["gemini", "groq", "openrouter", "nvidia"],
    staff: one,
    brief: "ideas for a town of 2,000",
    evidence: false,
  });
  // Round 2: Gemini alone, so Groq and OpenRouter are free to grade in the back room.
  stage = 2;
  await round(w, { towers: ["gemini"], staff: one, brief: "ideas for a town of 2,000", evidence: false });
  // Round 3: OpenRouter's daily allowance runs out and NVIDIA has an outage; Groq finishes.
  stage = 3;
  await round(w, {
    towers: ["groq", "openrouter", "nvidia"],
    staff: one,
    brief: "ideas for a town of 2,000",
    evidence: false,
  });
  const fixture = {
    name: "cloud-towers",
    about:
      "Three rounds with four cloud towers (Gemini, Groq, OpenRouter, NVIDIA) on scripted responses: seven towers on the map, a short rate limit waited out (short-staffed), held-out judges from other model families grading round 2, then a used-up daily allowance (on break, with a back-at time) and an outage (maintenance) in round 3. No network call was made and the keys are placeholders.",
    events: w.app.store.all(),
    state: structuredClone(w.app.store.state),
  };
  await w.close();
  return fixture;
}

export async function buildFixture(name: FixtureName): Promise<Fixture> {
  if (name === "first-round") return firstRound();
  if (name === "season-one") return seasonOne();
  return cloudTowers();
}
