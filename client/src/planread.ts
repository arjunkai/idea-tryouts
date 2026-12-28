import type { PlanUsage } from "@agent-city/shared";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * When a plan's window ends, from Claude's own words ("Dec 26, 1am (America/New_York)"), taken as this computer's time: the
 * plan is read here, in the zone Claude says. Null when the words give no day.
 */
export function windowEnds(resets: string | null, readAt: number): number | null {
  const m = /^([A-Z][a-z]{2}) (\d{1,2})(?:, (\d{1,2})(?::(\d{2}))?\s*(am|pm))?/i.exec(resets ?? "");
  const month = MONTHS.indexOf(m?.[1] ?? "");
  if (!m || month === -1) return null;
  const hour = m[3] ? (Number(m[3]) % 12) + (m[5]?.toLowerCase() === "pm" ? 12 : 0) : 0;
  const read = new Date(readAt);
  const ends = new Date(read.getFullYear(), month, Number(m[2]), hour, Number(m[4] ?? 0));
  // Read in December, over in January.
  if (ends.getTime() < readAt) ends.setFullYear(ends.getFullYear() + 1);
  return ends.getTime();
}

/** Older than this, a reading is said with its time: nine days later it still stood there as if it were today's. */
const FRESH_MS = 3 * 3_600_000;

/**
 * What the page says of the owner's plan. A reading that failed took the last good one off the page, and six testers of six
 * then couldn't say how much of the week was used (2026-12-25): the last good one stays, with its time, until its window ends.
 */
export function planShown(
  now: PlanUsage | null,
  last: PlanUsage | undefined,
  at: number,
): (Pick<PlanUsage, "week" | "session" | "readAt"> & { old: boolean }) | null {
  if (now?.ok && at - now.readAt < FRESH_MS) return now.week || now.session ? { ...now, old: false } : null;
  const read = now?.ok ? now : last;
  if (!read) return null;
  const open = <T extends { resets: string | null }>(w: T | null): T | null => {
    const ends = w ? windowEnds(w.resets, read.readAt) : null;
    return ends !== null && at < ends ? w : null;
  };
  const [week, session] = [open(read.week), open(read.session)];
  return week || session ? { week, session, readAt: read.readAt, old: true } : null;
}
