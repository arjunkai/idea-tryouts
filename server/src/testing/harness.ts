import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { AppEvent } from "@agent-city/shared";
import { type App, type AppOptions, createApp } from "../app";
import { type Clock, fixedClock, type Sleep } from "../clock";
import { loadConfig } from "../config";

/**
 * Test helpers. Every test app gets an in-memory database, a fixed clock that a
 * wait moves on at once, its own temp data folder (so the real dev-cap file is never
 * touched) and real providers switched off unless a test turns them on.
 */

export const FAKE_CLAUDE = fileURLToPath(new URL("./fake-claude.mjs", import.meta.url));

/**
 * A wait that takes no time and moves the test's clock on by as much. With the clock left where it was, the gate's
 * wait for a new minute asked 60,000 times whether it had come: 17 s of one test (2026-12-24).
 */
export const sleepOn =
  (clock: Clock): Sleep =>
  async (ms) => {
    (clock as Partial<ReturnType<typeof fixedClock>>).advance?.(ms);
  };

export interface TestApp extends App {
  dataDir: string;
  dispose(): Promise<void>;
}

export interface TestAppOptions extends AppOptions {
  seed?: string;
  realProviders?: boolean;
  /** Contents for dev-usage.json in the test's data folder; omitted means no file. */
  devUsage?: Record<string, unknown>;
}

export function testApp(options: TestAppOptions = {}): TestApp {
  const dataDir = mkdtempSync(path.join(os.tmpdir(), "agent-city-test-"));
  if (options.devUsage) writeFileSync(path.join(dataDir, "dev-usage.json"), JSON.stringify(options.devUsage));
  const config = options.config ?? loadConfig();
  const clock = options.clock ?? fixedClock();
  const app = createApp({
    newTown: {},
    dbFile: ":memory:",
    clock,
    sleep: sleepOn(clock),
    // Never the real Ollama on this machine: nothing listens here, so health fails at once.
    ollamaBaseUrl: "http://127.0.0.1:1",
    // Never this machine's own memory: a busy laptop made a round unload its model, and a test fail.
    freeBytes: () => Number.POSITIVE_INFINITY,
    // No cloud keys, whatever the shell has exported: a test that wants a cloud tower passes its own.
    cloudKeys: {},
    // A key saved in a test goes to the test's own .env, never the repository's.
    envFile: path.join(dataDir, ".env"),
    ...options,
    config,
    env: {
      dataDir,
      worldSeed: options.seed ?? "test-world",
      realProvidersOff: options.realProviders !== true,
      // The build's profile: fewer personas and samples, so tests stay fast.
      gradingProfile: "dev",
      ...options.env,
    },
  });
  return Object.assign(app, {
    dataDir,
    dispose: async () => {
      await app.close();
      rmSync(dataDir, { recursive: true, force: true });
    },
  });
}

/** Events with timestamps and durations removed, for determinism comparisons. */
export function stripTimes(events: readonly AppEvent[]): unknown[] {
  const strip = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(strip);
    if (value !== null && typeof value === "object") {
      const out: Record<string, unknown> = {};
      for (const [key, child] of Object.entries(value)) {
        if (
          key === "ts" ||
          key === "durationMs" ||
          key === "seconds" ||
          key === "resetsAt" ||
          key === "backAt"
        )
          continue;
        out[key] = strip(child);
      }
      return out;
    }
    return value;
  };
  return events.map(strip);
}

export function eventsOfType<T extends AppEvent["type"]>(
  events: readonly AppEvent[],
  type: T,
): Array<Extract<AppEvent, { type: T }>> {
  return events.filter((e): e is Extract<AppEvent, { type: T }> => e.type === type);
}
