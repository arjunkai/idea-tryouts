import { wholeBetween } from "./number";

/**
 * How many rounds Start plays (decision 580): one, a few, until a limit stops them, or through the night on this computer.
 * It was a form of its own with a second Start; now it is said on the line, and there is one Start.
 */
export type Runs =
  | { kind: "count"; n: number }
  /** Something typed as a number of rounds that can't be one: Start waits until it is put right (44). */
  | { kind: "wrong"; typed: string }
  | { kind: "limit" }
  /** `n` rounds at most, or as many as fit until `at` ("07:00"). */
  | { kind: "night"; at: string; n: number | null };

export const ONE_ROUND: Runs = { kind: "count", n: 1 };

/** As it is kept while the owner looks at another page: "3", "wrong 60", "limit", "night 07:00", "night 07:00 12". */
export function keepRuns(runs: Runs): string {
  if (runs.kind === "count") return runs.n === 1 ? "" : String(runs.n);
  if (runs.kind === "wrong") return `wrong ${runs.typed}`;
  return runs.kind === "limit" ? "limit" : `night ${runs.at}${runs.n === null ? "" : ` ${runs.n}`}`;
}
export function readRuns(kept: string, most: number, night: boolean): Runs {
  if (kept === "limit") return { kind: "limit" };
  if (kept.startsWith("wrong ")) return { kind: "wrong", typed: kept.slice(6) };
  const at = /^night (\S*)(?: (\d+))?$/.exec(kept);
  if (at) return night ? { kind: "night", at: at[1] ?? "", n: at[2] ? Number(at[2]) : null } : ONE_ROUND;
  const n = wholeBetween(kept, 1, most);
  return n === null ? ONE_ROUND : { kind: "count", n };
}

/** The counts to pick at a press, none past what Settings lets a run have. */
export const RUN_PICKS = [1, 2, 3, 6, 10] as const;

/** The next time the clock shows `hhmm` ("07:00"), in ms; null if it isn't a time. */
export function nextTimeOfDay(hhmm: string, now: number): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return null;
  const at = new Date(now);
  at.setHours(Number(m[1]), Number(m[2]), 0, 0);
  if (at.getTime() <= now) at.setDate(at.getDate() + 1);
  return at.getTime();
}
