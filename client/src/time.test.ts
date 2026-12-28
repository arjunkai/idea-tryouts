/// <reference types="node" />
import { afterEach, describe, expect, it } from "vitest";
import { formatBackTime, formatIsoDay, formatShortDay, formatWhen, isoDay } from "./format";
import { nextTimeOfDay } from "./roundruns";
import { seasonFor } from "./season";
import { settledLevel } from "./town3d/quality";

/**
 * Dates and clocks on the page, in zones ahead of, behind and half an hour off
 * Greenwich. Each test names its own zone, so that none depends on where it runs or when.
 */

const HOUR = 3_600_000;
const home = process.env.TZ;
afterEach(() => {
  if (home === undefined) delete process.env.TZ;
  else process.env.TZ = home;
});

describe.each(["America/New_York", "Asia/Calcutta", "Pacific/Auckland"])("in %s", (zone) => {
  const here = (): void => {
    process.env.TZ = zone;
    expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe(zone);
  };

  it("says which year a day is of, from the first minute of January", () => {
    here();
    const eve = new Date(2026, 11, 31, 23, 58).getTime();
    const newYear = new Date(2027, 0, 1, 0, 1).getTime();
    expect(isoDay(newYear)).toBe("2027-01-01");
    expect(formatShortDay(eve, eve)).not.toContain("2026");
    expect(formatShortDay(eve, newYear)).toContain("2026");
    expect(formatWhen(eve, newYear)).toContain("2026");
    expect(formatWhen(newYear, newYear + HOUR)).not.toContain("Jan");
    expect(formatIsoDay("2027-01-01")).toContain("2027");
    expect(formatBackTime(newYear, eve)).not.toContain("Jan");
  });

  it("ends a night run at the hour that was set, on New Year's night and when the clocks change", () => {
    here();
    const until = (y: number, m: number, d: number, h: number): Date => {
      const now = new Date(y, m, d, h).getTime();
      const at = nextTimeOfDay("07:00", now) as number;
      expect(at).toBeGreaterThan(now);
      expect(at - now).toBeLessThanOrEqual(25 * HOUR);
      return new Date(at);
    };
    expect(isoDay(until(2026, 11, 31, 23).getTime())).toBe("2027-01-01");
    for (const [m, d] of [
      [2, 13],
      [10, 6],
      [3, 3],
      [8, 25],
    ] as const) {
      const at = until(2027, m, d, 23);
      expect([at.getHours(), at.getDate()]).toEqual([7, d + 1]);
    }
    // Just after the hour: tomorrow's.
    expect(until(2027, 0, 1, 7).getDate()).toBe(2);
  });
});

describe("what lasts for a length of time", () => {
  it("keeps the town in winter over New Year, and in summer south of the equator", () => {
    for (const month of [11, 0, 1]) {
      expect(seasonFor("date", month, "America/New_York")).toBe("winter");
      expect(seasonFor("date", month, "Australia/Sydney")).toBe("summer");
    }
    expect(seasonFor("date", 2, "America/New_York")).toBe("spring");
  });

  it("forgets the picture level after its days, and one kept by a clock that was ahead", () => {
    const at = Date.UTC(2026, 11, 20);
    const saved = { quality: "high", pixels: 1000, card: "c", at };
    const now = (ms: number) => settledLevel(saved, { pixels: 1000, card: "c", at: at + ms });
    expect(now(14 * 24 * HOUR)).toBe("high");
    expect(now(31 * 24 * HOUR)).toBeNull();
    expect(now(-HOUR)).toBeNull();
  });
});
