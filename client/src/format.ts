import { clip } from "@agent-city/shared";
/**
 * The one number form and the one date and time form in the interface (research 34, item 6).
 * Numbers in one fixed form ("1,154,367"). Days and times as this computer's region writes them,
 * every one of them ("Dec 3, 2026", "Dec 3", "2:05 PM", "Thu, 2:05 PM" in the US): some had been
 * fixed to the British form and others not, so one page said "19 Dec" and the next "Dec 19"
 * (decision 490).
 */

export function formatCount(n: number): string {
  return Math.round(n).toLocaleString("en-US");
}

/** A day said on its own: "Dec 3, 2026". `timeZone` "UTC" for a calendar day stored as UTC midnight. */
export function formatDay(ms: number, timeZone?: string): string {
  return new Date(ms).toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
    ...(timeZone ? { timeZone } : {}),
  });
}

/**
 * A calendar day as typed into a date field ("2026-12-10"), said as every other day is: "Dec 10,
 * 2026". It is the day written, on any computer's clock; an unreadable one is left as it was.
 */
export function formatIsoDay(iso: string): string {
  const ms = Date.parse(`${iso}T00:00:00Z`);
  return Number.isFinite(ms) ? formatDay(ms, "UTC") : iso;
}

const dayAndMonth = (ms: number): string =>
  new Date(ms).toLocaleDateString(undefined, { day: "numeric", month: "short" });

/** A day in a list. The year only when it isn't this one: on 2 January "Dec 30" was last year's. */
export function formatShortDay(ms: number, now: number = Date.now()): string {
  if (new Date(ms).getFullYear() !== new Date(now).getFullYear()) return formatDay(ms);
  return dayAndMonth(ms);
}

/**
 * A day as a date field holds it ("2026-12-22"), on this computer's own calendar. Not
 * `toISOString`, which is the day in Greenwich: from the evening on in the US that is tomorrow, and
 * the test form then refused today as a start date.
 */
export function isoDay(ms: number): string {
  const d = new Date(ms);
  const two = (n: number): string => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}

export function formatClock(ms: number): string {
  return new Date(ms).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

/** A time in a list: the clock alone today, with the day before that ("Dec 19, 6:40 PM"). */
export function formatWhen(ms: number, now: number): string {
  const day = (t: number) => new Date(t).toDateString();
  if (day(ms) === day(now)) return formatClock(ms);
  return `${formatShortDay(ms, now)}, ${formatClock(ms)}`;
}

/** The whole date and time, for a hover over a shorter one: "Dec 19, 2026, 6:40 PM". */
export function formatDateTime(ms: number): string {
  return new Date(ms).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

/**
 * When a Claude plan window resets, as Claude's usage screen gives it ("Dec 20, 8:40pm
 * (America/New_York)", "1am (America/New_York)"), said the way calendars say it: "Dec 20,
 * 8:40 PM EST". A zone name the browser doesn't know is left as it was.
 */
export function readableReset(text: string, at: Date = new Date()): string {
  const zone = /\(([A-Za-z_]+\/[A-Za-z_/]+)\)\s*$/.exec(text)?.[1];
  let short = zone ?? "";
  if (zone) {
    try {
      short =
        new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "short" })
          .formatToParts(at)
          .find((p) => p.type === "timeZoneName")?.value ?? zone;
    } catch {
      short = zone;
    }
  }
  const body = (zone ? text.slice(0, text.lastIndexOf("(")) : text)
    .trim()
    .replace(
      /\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/gi,
      (_m, h: string, m: string | undefined, ap: string) => `${h}:${m ?? "00"} ${ap.toUpperCase()}`,
    );
  return zone ? `${body} ${short}` : body;
}

/** How long something took or has taken: "0.4 s", "8 s", "1 min 5 s", "2 h 3 min". */
export function formatDuration(ms: number): string {
  const t = Math.max(0, ms);
  if (t < 950) {
    const tenths = Math.round(t / 100);
    return tenths === 0 ? "0 s" : `0.${tenths} s`;
  }
  const s = Math.round(t / 1000);
  if (s < 60) return `${s} s`;
  if (s < 3600) return s % 60 === 0 ? `${s / 60} min` : `${Math.floor(s / 60)} min ${s % 60} s`;
  const m = Math.round(s / 60);
  return m % 60 === 0 ? `${m / 60} h` : `${Math.floor(m / 60)} h ${m % 60} min`;
}

/** A time within the coming week. */
/**
 * When a stopped tower is back, one rule everywhere it is shown: the clock time within a day, the
 * weekday and time past that. A fixed time never moves on screen, where a countdown would tick
 * beside the owner's work (research 76; Primer: precise times for future dates).
 */
/**
 * A time today as a clock; on any other day with its weekday, so 11:27 tomorrow never reads as today's.
 * From the same weekday on, the date: "Wed, 8:00 AM" said on a Wednesday could be either. No year: it is a
 * time to come, so it can only be the next 7 January.
 */
export function formatBackTime(backAt: number, now: number): string {
  if (isoDay(backAt) >= isoDay(new Date(now).setDate(new Date(now).getDate() + 7)))
    return `${dayAndMonth(backAt)}, ${formatClock(backAt)}`;
  return new Date(backAt).toDateString() === new Date(now).toDateString()
    ? formatClock(backAt)
    : formatWeekdayClock(backAt);
}

/** Words cut at a space to fit, with the mark that says there is more. */
export function shortened(text: string, cap: number): string {
  const cut = clip(text, cap);
  return cut.length < text.trim().replace(/\s+/g, " ").length ? `${cut}…` : cut;
}

export function formatWeekdayClock(ms: number): string {
  return new Date(ms).toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" });
}
