import type { PlanUsage } from "@agent-city/shared";
import { describe, expect, it } from "vitest";
import { planShown, windowEnds } from "./planread";

const at = (month: number, day: number, hour = 0): number => new Date(2026, month - 1, day, hour).getTime();
const good: PlanUsage = {
  ok: true,
  session: { label: "Current session", usedPct: 11, resets: "Dec 24, 8:30pm (America/New_York)" },
  week: { label: "Current week", usedPct: 13, resets: "Dec 26, 1am (America/New_York)" },
  models: [],
  note: "",
  readAt: at(12, 24, 17),
};
const failed: PlanUsage = {
  ok: false,
  session: null,
  week: null,
  models: [],
  note: "slow",
  readAt: at(12, 24, 18),
};

describe("how much of the owner's plan is used", () => {
  it("is the last reading, when it came through", () => {
    expect(planShown(good, undefined, at(12, 24, 19))).toMatchObject({ week: { usedPct: 13 }, old: false });
    expect(planShown(null, undefined, at(12, 24, 19))).toBeNull();
    expect(planShown(failed, undefined, at(12, 24, 19))).toBeNull();
  });

  it("stays the one before a failed reading, each window until it ends", () => {
    expect(planShown(failed, good, at(12, 24, 19))).toMatchObject({
      week: { usedPct: 13 },
      session: { usedPct: 11 },
      readAt: good.readAt,
      old: true,
    });
    expect(planShown(failed, good, at(12, 25, 9))).toMatchObject({ week: { usedPct: 13 }, session: null });
    expect(planShown(failed, good, at(12, 26, 2))).toBeNull();
  });

  it("says when it was read once that is a while ago, and goes when its window has ended", () => {
    expect(planShown(good, undefined, at(12, 25, 9))).toMatchObject({
      week: { usedPct: 13 },
      session: null,
      readAt: good.readAt,
      old: true,
    });
    expect(planShown(good, undefined, at(12, 27))).toBeNull();
  });

  it("reads the end of a window over the new year, and gives none where no day is said", () => {
    expect(windowEnds("Jan 2, 1am (America/New_York)", at(12, 29))).toBe(new Date(2027, 0, 2, 1).getTime());
    expect(windowEnds("1am (America/New_York)", at(12, 29))).toBeNull();
    expect(windowEnds(null, at(12, 29))).toBeNull();
  });
});
