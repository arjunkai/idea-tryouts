/** The owner's day (this machine's), `addDays` from `now`, as a date field writes it. */
export function localDay(now: number, addDays = 0): string {
  const d = new Date(now);
  d.setDate(d.getDate() + addDays);
  const two = (n: number): string => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}

/** How far a zone's clocks are ahead of UTC at a moment. */
function zoneOffsetMs(utcMs: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(utcMs));
  const get = (type: string): number => Number(parts.find((p) => p.type === type)?.value ?? 0);
  const asUtc = Date.UTC(
    get("year"),
    get("month") - 1,
    get("day"),
    get("hour"),
    get("minute"),
    get("second"),
  );
  return asUtc - Math.floor(utcMs / 1000) * 1000;
}

/** Whether this machine knows a zone's name. */
export function isZone(timeZone: string): boolean {
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone }) !== null;
  } catch {
    return false;
  }
}

/** The day it is in a zone, or on this machine when `timeZone` is null. Months count from 0. */
export function dayIn(now: number, timeZone: string | null): { year: number; month: number; day: number } {
  const d = new Date(now);
  if (timeZone === null) return { year: d.getFullYear(), month: d.getMonth(), day: d.getDate() };
  const there = new Date(now + zoneOffsetMs(now, timeZone));
  return { year: there.getUTCFullYear(), month: there.getUTCMonth(), day: there.getUTCDate() };
}

/** The moment a zone's clocks show a day and time; a day past the month's end is one in the next. */
export function momentIn(
  timeZone: string | null,
  at: { year: number; month: number; day: number; hour?: number; minute?: number },
): number {
  const { year, month, day, hour = 0, minute = 0 } = at;
  if (timeZone === null) return new Date(year, month, day, hour, minute).getTime();
  const shown = Date.UTC(year, month, day, hour, minute);
  // Asked twice: the first answer can fall on the other side of a change of the clocks.
  const near = shown - zoneOffsetMs(shown, timeZone);
  return shown - zoneOffsetMs(near, timeZone);
}

/** A day as a sentence says it: "Nov 30, 2026". */
export const dayName = (d: string): string =>
  new Date(`${d}T00:00:00Z`).toLocaleDateString("en-US", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
