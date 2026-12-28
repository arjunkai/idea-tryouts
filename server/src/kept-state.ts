import { createHash, randomUUID } from "node:crypto";
import { readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { deserialize, serialize } from "node:v8";
import type { WorldState } from "@agent-city/shared";
import type { OpenDb } from "./db";

/**
 * The town as it stood at some event, beside its log, so a start applies the events after it and not all of them
 * (decision 532: 77,000 took a second, more with every round). It is a shortcut and never a source: the log is.
 * It is read only when it was written by this very build of the app, and the log still holds the same event at the same
 * place; anything else, a damaged file included, and the whole log is replayed as before. It is written right after a
 * replay, when the state is the log's and nothing else's.
 */
export class KeptState {
  constructor(
    private readonly file: string,
    /** Which code made it: another reducer would have made another state. */
    private readonly build: string,
  ) {}

  read(open: OpenDb): { seq: number; state: WorldState } | null {
    try {
      const kept = deserialize(readFileSync(this.file)) as {
        build: string;
        seq: number;
        count: number;
        last: string;
        state: WorldState;
      };
      if (kept.build !== this.build || !(kept.seq > 0)) return null;
      const now = this.mark(open, kept.seq);
      return now !== null && now.last === kept.last && now.count === kept.count
        ? { seq: kept.seq, state: kept.state }
        : null;
    } catch {
      return null;
    }
  }

  /** Never fails a start: without it the next one is a second slower. */
  write(open: OpenDb, seq: number, state: WorldState): void {
    const temp = `${this.file}.${randomUUID()}.tmp`;
    try {
      const mark = this.mark(open, seq);
      if (mark === null) return;
      // Node's own form, not JSON: it keeps what is undefined, and one thing named twice stays one thing.
      writeFileSync(temp, serialize({ build: this.build, seq, ...mark, state }));
      renameSync(temp, this.file);
    } catch {
      rmSync(temp, { force: true });
    }
  }

  /** What tells one log from another at this event: how many there are up to it, and the event itself. */
  private mark(open: OpenDb, seq: number): { count: number; last: string } | null {
    const row = open.sqlite.prepare("SELECT * FROM events WHERE seq = ?").get(seq);
    if (row === undefined) return null;
    const { count } = open.sqlite.prepare("SELECT count(*) AS count FROM events WHERE seq <= ?").get(seq) as {
      count: number;
    };
    return { count, last: createHash("sha256").update(JSON.stringify(row)).digest("hex") };
  }
}

/** This build of the server, when it runs as one packed file; null from its sources, which change under it. */
export function packedBuild(entry: string | undefined = process.argv[1]): string | null {
  if (entry === undefined || !/[\\/]dist[\\/]main\.mjs$/.test(entry)) return null;
  try {
    return createHash("sha256").update(readFileSync(entry)).digest("hex");
  } catch {
    return null;
  }
}
