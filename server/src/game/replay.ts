import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AppEvent, NewEvent } from "@agent-city/shared";
import type { FastifyInstance } from "fastify";
import { buildServer } from "../api/server";
import { type App, createApp } from "../app";
import { REPO_ROOT } from "../config";
import { jsonResponse } from "../testing/fake-cloud";

/**
 * Play a recorded fixture back through a real server, so the dashboard (and
 * the 3D town) can be built against moving events without running a round.
 *
 * The world is founded from the fixture's own seed, which writes the same
 * opening events the fixture starts with. Every later event is then appended
 * in order, carrying its recorded time, with the gaps between events divided
 * by `speed`. Nothing calls a model.
 */

export interface ReplayOptions {
  /** A fixture name from fixtures/events/index.json. */
  name: string;
  /** Town time runs this many times faster than it was recorded. Infinity appends everything at once. */
  speed: number;
  /** Append everything before this round starts at once, and play from there. */
  fromRound?: number;
  /** The longest real wait between two events, in milliseconds. */
  maxGapMs?: number;
  sleep?: (ms: number) => Promise<void>;
  log?: (line: string) => void;
}

export interface Replay {
  app: App;
  server: FastifyInstance;
  events: AppEvent[];
  /** Resolves when the last recorded event has been appended. */
  done: Promise<void>;
  stop(): void;
  close(): Promise<void>;
}

export function readFixture(name: string, dir = path.join(REPO_ROOT, "fixtures", "events")): AppEvent[] {
  return readFileSync(path.join(dir, `${name}.jsonl`), "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as AppEvent);
}

export async function startReplay(options: ReplayOptions): Promise<Replay> {
  const events = readFixture(options.name);
  const first = events[0];
  if (first?.type !== "world.created") throw new Error(`${options.name} doesn't start with world.created.`);
  const seed = (first.payload as { seed: string }).seed;
  // A cloud fixture founded its cloud towers because keys were present: do the same, with a
  // fetch that never leaves this machine.
  const cloudTowers = new Set(
    events
      .filter((e) => e.type === "tower.founded")
      .map((e) => (e.payload as { providerId: string }).providerId),
  );
  const keyOf: Record<string, string> = {
    gemini: "GEMINI_API_KEY",
    groq: "GROQ_API_KEY",
    openrouter: "OPENROUTER_API_KEY",
    nvidia: "NVIDIA_API_KEY",
  };
  const cloudKeys: Record<string, string> = {};
  for (const [providerId, key] of Object.entries(keyOf))
    if (cloudTowers.has(providerId)) cloudKeys[key] = "replay";
  const hasCloud = Object.keys(cloudKeys).length > 0;

  let now = first.ts;
  const dataDir = mkdtempSync(path.join(os.tmpdir(), "agent-city-replay-"));
  const app = createApp({
    newTown: {},
    dbFile: ":memory:",
    clock: { now: () => now },
    env: { worldSeed: seed, dataDir, realProvidersOff: !hasCloud, gradingProfile: "dev", mockOnly: false },
    ollamaBaseUrl: "http://127.0.0.1:1",
    cloudKeys,
    cloudFetch: async () =>
      jsonResponse(503, { error: { message: "This is a replay: no model is called." } }),
  });
  const { server } = await buildServer(app, { replay: true });

  // Founding the world wrote the fixture's opening events again. If they differ, the fixture is stale.
  const opening = app.store.all();
  opening.forEach((event, i) => {
    if (events[i]?.type !== event.type)
      throw new Error(
        `${options.name} is out of date: event ${i + 1} is ${events[i]?.type ?? "missing"} in the file and ${event.type} in this build. Run "npm run fixtures", then try again.`,
      );
  });

  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const maxGap = options.maxGapMs ?? 4000;
  let stopped = false;
  const done = (async () => {
    let waiting = options.fromRound === undefined || options.fromRound <= 1;
    for (const event of events.slice(opening.length)) {
      if (stopped) return;
      if (!waiting && event.type === "round.started" && event.roundId === `round-${options.fromRound}`) {
        waiting = true;
        options.log?.(`Caught up to round ${options.fromRound}. Playing from here.`);
      }
      const gap = Math.max(0, event.ts - now);
      if (waiting && Number.isFinite(options.speed) && gap > 0)
        await sleep(Math.min(maxGap, gap / options.speed));
      now = Math.max(now, event.ts);
      const { type, roundId, actorId, towerId, payload } = event;
      app.store.append({ type, roundId, actorId, towerId, payload } as NewEvent);
      if (event.type === "round.started")
        options.log?.(`Round ${(event.payload as { number: number }).number} started.`);
    }
    options.log?.("The recording has finished. The server stays up.");
  })();
  return {
    app,
    server,
    events,
    done,
    stop: () => {
      stopped = true;
    },
    close: async () => {
      stopped = true;
      await server.close();
      await app.close();
      rmSync(dataDir, { recursive: true, force: true });
    },
  };
}
