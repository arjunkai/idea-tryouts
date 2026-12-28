import { DAY_MS, type IdeaState, remindersFor, type WorldState } from "@agent-city/shared";
import { afterEach, describe, expect, it } from "vitest";
import { watchStart, watchStep } from "./api/lifecycle";
import { fixedClock } from "./clock";
import { localDay } from "./day";
import { parseResetTime } from "./providers/claude-cli";
import { nextDailyReset } from "./providers/cloud";
import { eventsOfType, type TestApp, testApp } from "./testing/harness";

/**
 * Dates and clocks: midnight, New Year, clocks going forward and back, a clock set
 * back, other time zones. Each test names its own zone, so that none depends on where it runs or when.
 */

const HOUR = 3_600_000;
const home = process.env.TZ;
const zone = (name: string): void => {
  process.env.TZ = name;
  // Where the zone can't be changed the rest would pass or fail for the wrong reason.
  expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe(name);
};
const apps: TestApp[] = [];
afterEach(async () => {
  if (home === undefined) delete process.env.TZ;
  else process.env.TZ = home;
  while (apps.length > 0) await apps.pop()?.dispose();
});

describe("when a Claude limit resets", () => {
  const at = (text: string, now: string): string | null => {
    const ms = parseResetTime(text, Date.parse(now));
    return ms === null ? null : new Date(ms).toISOString().slice(0, 16);
  };

  it("is this evening when it says so, though the day in Greenwich is already the next one", () => {
    // Eight in the evening in New York: "11pm" was read as 11 pm tomorrow, and the tower stood shut for 27 hours.
    expect(at("11pm (America/New_York)", "2026-12-24T01:00:00Z")).toBe("2026-12-24T04:00");
    // On New Year's Eve the year in Greenwich was the next one too: shut until the end of 2027.
    expect(at("Dec 31, 11pm (America/New_York)", "2027-01-01T01:00:00Z")).toBe("2027-01-01T04:00");
    // Ahead of Greenwich: one in the morning on 1 January in Tokyo, still 2026 in Greenwich.
    expect(at("3am (Asia/Tokyo)", "2026-12-31T16:00:00Z")).toBe("2026-12-31T18:00");
    expect(at("Jan 1, 3am (Asia/Tokyo)", "2026-12-31T16:00:00Z")).toBe("2026-12-31T18:00");
  });

  it("is right with no zone named, in this computer's own", () => {
    zone("America/New_York");
    expect(at("11pm", "2027-01-01T01:00:00Z")).toBe("2027-01-01T04:00");
    zone("Asia/Calcutta");
    // Half past one in the morning on 1 January.
    expect(at("3am", "2026-12-31T20:00:00Z")).toBe("2026-12-31T21:30");
    zone("Asia/Tokyo");
    expect(at("Jan 1, 9am", "2026-12-31T16:00:00Z")).toBe("2027-01-01T00:00");
  });

  it("keeps to the right year on both sides of New Year", () => {
    expect(at("Jan 3, 9am (America/New_York)", "2026-12-29T12:00:00Z")).toBe("2027-01-03T14:00");
    // Just gone by, not eleven months away.
    expect(at("Dec 31, 11pm (America/New_York)", "2027-01-01T05:30:00Z")).toBe("2027-01-01T04:00");
  });

  it("is right in the hours around a change of the clocks", () => {
    // Half past one on the night New York goes forward: four o'clock is an hour and a half away.
    expect(at("4am (America/New_York)", "2027-03-14T06:30:00Z")).toBe("2027-03-14T08:00");
    expect(at("Nov 7, 6am (America/New_York)", "2027-11-07T03:00:00Z")).toBe("2027-11-07T11:00");
  });
});

describe("a free day that ends at midnight Pacific", () => {
  const at = (now: string): string =>
    new Date(nextDailyReset("pacific_midnight", Date.parse(now)) ?? 0).toISOString();
  it("ends at midnight there on the days of 23 and 25 hours too, and over New Year", () => {
    expect(at("2027-01-01T07:59:59.500Z")).toBe("2027-01-01T08:00:00.000Z");
    expect(at("2027-01-01T08:00:00.000Z")).toBe("2027-01-02T08:00:00.000Z");
    // Half past midnight on the day the clocks go forward, then the day they go back.
    expect(at("2027-03-14T08:30:00Z")).toBe("2027-03-15T07:00:00.000Z");
    expect(at("2027-11-07T07:30:00Z")).toBe("2027-11-08T08:00:00.000Z");
  });
});

describe("a date the owner set", () => {
  const world = (killBy: string | null, startDate: string | null): WorldState => {
    const idea = {
      id: "i1",
      decision: killBy ? { why: "A hunch.", chanceToPass: 60, killBy } : null,
      testLogIds: startDate ? ["t1"] : [],
      outcome: null,
      status: "shortlist",
      statusAt: null,
    } as unknown as IdeaState;
    return {
      ideas: { i1: idea },
      ideaOrder: ["i1"],
      tests: { t1: { testLogId: "t1", ideaId: "i1", testId: "T3", startDate, result: null, criteria: [] } },
      reminders: {},
    } as unknown as WorldState;
  };
  const asks = (state: WorldState, now: number): string[] => remindersFor(state, now).map((r) => r.kind);

  it.each(["America/New_York", "Asia/Calcutta", "Pacific/Auckland", "UTC"])(
    "has passed when its day is over in %s, not in Greenwich",
    (name) => {
      zone(name);
      const quit = world("2026-12-31", null);
      expect(asks(quit, new Date(2026, 11, 31, 23, 59).getTime())).toEqual([]);
      expect(asks(quit, new Date(2027, 0, 1, 0, 1).getTime())).toEqual(["kill_by"]);
      // Fourteen days from 24 December: due on 7 January, all of 6 January still to run.
      const test = world(null, "2026-12-24");
      expect(asks(test, new Date(2027, 0, 6, 23, 59).getTime())).toEqual([]);
      expect(asks(test, new Date(2027, 0, 7, 0, 1).getTime())).toEqual(["test_overdue"]);
    },
  );

  it.each(["America/New_York", "Asia/Calcutta", "Pacific/Auckland"])(
    "is counted in whole days in %s, over New Year and a change of the clocks",
    (name) => {
      zone(name);
      expect(localDay(new Date(2026, 11, 31, 23, 59).getTime(), 1)).toBe("2027-01-01");
      expect(localDay(new Date(2027, 0, 1, 0, 1).getTime())).toBe("2027-01-01");
      // The nights the clocks change in New York and in Auckland.
      for (const [m, d] of [
        [2, 13],
        [10, 6],
        [3, 3],
        [8, 25],
      ] as const)
        expect(localDay(new Date(2027, m, d, 23, 30).getTime(), 1)).toBe(
          localDay(new Date(2027, m, d + 1, 12).getTime()),
        );
    },
  );
});

describe("a clock set back", () => {
  it("doesn't hold the app open with no window until the old time comes round again", () => {
    const state = watchStart(10 * HOUR);
    const step = (now: number) => watchStep(state, { now, windows: 0, busy: false, autoplay: false });
    let now = 9 * HOUR;
    expect(step(now).close).toBe(false);
    for (let i = 0; i < 24; i++) {
      now += 5_000;
      step(now);
    }
    expect(step(now + 5_000).close).toBe(true);
  });

  it("doesn't keep a call waiting an hour for room in a minute", async () => {
    const clock = fixedClock(Date.UTC(2026, 11, 31, 12), 10);
    const sleeps: number[] = [];
    const app = testApp({
      clock,
      sleep: async (ms) => {
        sleeps.push(ms);
        clock.advance(ms);
      },
    });
    apps.push(app);
    app.store.append({
      type: "settings.changed",
      actorId: "user",
      payload: { key: "tower.mock.limits", value: { requestsPerMinute: 1, concurrency: 4 } },
    });
    const ask = async (): Promise<void> => {
      const got = await app.gate.acquire({
        towerId: "mock",
        providerId: "mock",
        model: "mock-1",
        roundId: null,
      } as never);
      expect(got.ok).toBe(true);
      if (got.ok) (got as { release: () => void }).release();
    };
    await ask();
    clock.advance(-HOUR);
    await ask();
    expect(Math.max(0, ...sleeps)).toBeLessThanOrEqual(60_000);
    expect(eventsOfType(app.store.all(), "tower.status_changed").length).toBeLessThanOrEqual(2);
    expect(DAY_MS).toBe(24 * HOUR);
  });
});
