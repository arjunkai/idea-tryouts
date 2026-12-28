import { describe, expect, it } from "vitest";
import {
  formatBackTime,
  formatClock,
  formatDay,
  formatDuration,
  formatIsoDay,
  formatShortDay,
  formatWeekdayClock,
  formatWhen,
  isoDay,
  readableReset,
} from "./format";

describe("a calendar day", () => {
  it("says the day that was typed, on any computer's clock", () => {
    // A quit date of 2026-12-10 is stored as midnight UTC: read in New York it was 9 Dec (the audit).
    const stored = Date.parse("2026-12-10T00:00:00Z");
    // In the region's own order, so only the parts are held to: "Dec 9, 2026" or "9 Dec 2026".
    const parts = (said: string) => new Set(said.match(/[A-Za-z]+|\d+/g));
    expect(parts(formatDay(stored, "America/New_York"))).toEqual(new Set(["9", "Dec", "2026"]));
    expect(parts(formatDay(stored, "UTC"))).toEqual(new Set(["10", "Dec", "2026"]));
    expect(parts(formatIsoDay("2026-12-10"))).toEqual(new Set(["10", "Dec", "2026"]));
    expect(parts(formatIsoDay("2026-01-01"))).toEqual(new Set(["1", "Jan", "2026"]));
    expect(formatIsoDay("not a day")).toBe("not a day");
  });

  it("is this computer's day, also in the evening, for a date field", () => {
    expect(isoDay(new Date(2026, 11, 22, 23, 30).getTime())).toBe("2026-12-22");
    expect(isoDay(new Date(2026, 11, 22, 0, 10).getTime())).toBe("2026-12-22");
    expect(isoDay(new Date(2027, 0, 5, 12).getTime())).toBe("2027-01-05");
  });

  it("has one order everywhere: the short day is the start of the time in a list", () => {
    const at = new Date(2026, 11, 19, 14, 32).getTime();
    const later = new Date(2026, 11, 22, 9).getTime();
    expect(formatWhen(at, later).startsWith(formatShortDay(at, later))).toBe(true);
  });
});

describe("days on both sides of New Year", () => {
  const eve = new Date(2026, 11, 30, 14, 0).getTime();
  const january = new Date(2027, 0, 2, 9, 0).getTime();
  it("carry their year once it isn't this one, in lists too", () => {
    expect(formatShortDay(eve, eve)).not.toContain("2026");
    expect(formatShortDay(eve, january)).toContain("2026");
    expect(formatWhen(eve, eve + 24 * 3_600_000)).not.toContain("2026");
    expect(formatWhen(eve, january)).toContain("2026");
    expect(formatWhen(eve, january)).toContain(formatClock(eve));
    // Five past midnight: yesterday was last year.
    expect(
      formatWhen(new Date(2026, 11, 31, 23, 58).getTime(), new Date(2027, 0, 1, 0, 5).getTime()),
    ).toContain("2026");
  });

  it("name the date when a tower is back a week or more away, where a weekday could be either", () => {
    const wednesday = new Date(2026, 11, 30, 9, 0).getTime();
    const nextWednesday = new Date(2027, 0, 6, 8, 0).getTime();
    expect(formatBackTime(nextWednesday, wednesday)).toBe(
      formatWhen(nextWednesday, nextWednesday - 86_400_000),
    );
    expect(formatBackTime(nextWednesday, wednesday)).toContain("Jan");
    const monday = new Date(2027, 0, 4, 8, 0).getTime();
    expect(formatBackTime(monday, wednesday)).toBe(formatWeekdayClock(monday));
  });
});

describe("how long something took", () => {
  it("reads in tenths under a second, then seconds, minutes and hours", () => {
    expect(formatDuration(0)).toBe("0 s");
    expect(formatDuration(-50)).toBe("0 s");
    expect(formatDuration(400)).toBe("0.4 s");
    expect(formatDuration(949)).toBe("0.9 s");
    expect(formatDuration(950)).toBe("1 s");
    expect(formatDuration(8200)).toBe("8 s");
    expect(formatDuration(59_600)).toBe("1 min");
    expect(formatDuration(65_000)).toBe("1 min 5 s");
    expect(formatDuration(3_600_000)).toBe("1 h");
    expect(formatDuration(7_380_000)).toBe("2 h 3 min");
  });
});

describe("when a stopped tower is back", () => {
  const now = Date.UTC(2026, 11, 19, 12, 0);
  it("gives the clock time today, and the weekday on any other day", () => {
    // 23:55 on one day and 11:27 the next are under a day apart, and must not read as today.
    const late = new Date(2026, 11, 19, 23, 55).getTime();
    const nextMorning = new Date(2026, 11, 20, 11, 27).getTime();
    expect(formatBackTime(nextMorning, late)).toBe(formatWeekdayClock(nextMorning));
    const soon = now + 40_000;
    const tomorrow = now + 30 * 3_600_000;
    expect(formatBackTime(soon, now)).toBe(formatClock(soon));
    expect(formatBackTime(tomorrow, now)).toBe(formatWeekdayClock(tomorrow));
    expect(formatBackTime(tomorrow, now)).not.toBe(formatClock(tomorrow));
  });
});

describe("readableReset: a plan window's reset, as calendars say it", () => {
  const december = new Date("2026-12-20T12:00:00Z");
  it("turns Claude's text into 12-hour time and the zone's short name", () => {
    expect(readableReset("Dec 20, 8:40pm (America/New_York)", december)).toBe("Dec 20, 8:40 PM EST");
    expect(readableReset("Dec 26, 1am (America/New_York)", december)).toBe("Dec 26, 1:00 AM EST");
  });
  it("leaves what it can't read as it was", () => {
    expect(readableReset("in 3 hours", december)).toBe("in 3 hours");
    expect(readableReset("1am (Not/AZone)", december)).toBe("1:00 AM Not/AZone");
  });
});
