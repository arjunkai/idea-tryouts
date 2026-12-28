import { readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { writeWhole } from "./wholefile";

/**
 * Which copy of the app has this town open. Two servers on one town each keep their own count of its
 * events, so once one has saved, the other's next save fails (seen on 2026-12-23: a copy left running on
 * another port, and the owner's own). The server that opens a town writes its port beside it; the next one
 * asks that port before it opens the same town, and scripts/start.mjs shows the window that is there.
 */
const Note = z.object({ pid: z.number().int(), port: z.number().int() });
const fileIn = (dataDir: string): string => path.join(dataDir, "running.json");

/** The port another live copy has this town open on, or null. A note left by a copy that has gone is ignored. */
export async function openElsewhere(dataDir: string, ask: typeof fetch = fetch): Promise<number | null> {
  try {
    const note = Note.parse(JSON.parse(readFileSync(fileIn(dataDir), "utf8")));
    const res = await ask(`http://127.0.0.1:${note.port}/api/health`, { signal: AbortSignal.timeout(2000) });
    const health = (await res.json()) as { app?: string; pid?: number };
    return health.app === "agent-city" && health.pid === note.pid ? note.port : null;
  } catch {
    return null;
  }
}

/** For a program that opens or replaces the town from the terminal: never beside an app that has it open, on whatever port. */
export async function refuseIfOpen(dataDir: string): Promise<void> {
  const port = await openElsewhere(dataDir);
  if (port !== null)
    throw new Error(
      `This town is open in Idea Tryouts, on port ${port}. Close it, then try again. Nothing was changed.`,
    );
}

export function noteRunning(dataDir: string, port: number): void {
  // Whole or not at all: read in the instant it stood empty, it said that nobody had the town open.
  writeWhole(fileIn(dataDir), `${JSON.stringify({ pid: process.pid, port })}\n`);
}

/** Takes the note away, unless a later copy has already put its own there. */
export function clearRunning(dataDir: string): void {
  try {
    if (Note.parse(JSON.parse(readFileSync(fileIn(dataDir), "utf8"))).pid === process.pid)
      rmSync(fileIn(dataDir), { force: true });
  } catch {
    // Nothing there.
  }
}
