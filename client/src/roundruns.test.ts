import { describe, expect, it } from "vitest";
import { keepRuns, nextTimeOfDay, ONE_ROUND, type Runs, readRuns } from "./roundruns";

describe("how many rounds Start plays", () => {
  it("is kept as it was set, and is one where nothing or nonsense is kept", () => {
    const all: Runs[] = [
      ONE_ROUND,
      { kind: "count", n: 6 },
      // Typed, and no number of rounds: it waits to be put right, and never counts as one (44).
      { kind: "wrong", typed: "60" },
      { kind: "wrong", typed: "1.5" },
      { kind: "limit" },
      { kind: "night", at: "07:00", n: null },
      { kind: "night", at: "06:30", n: 12 },
    ];
    for (const runs of all) expect(readRuns(keepRuns(runs), 20, true)).toEqual(runs);
    for (const bad of ["", "0", "21", "-1", "many", "nightly"])
      expect(readRuns(bad, 20, true)).toEqual(ONE_ROUND);
  });

  it("has no night where there is no AI on this computer", () => {
    expect(readRuns("night 07:00", 20, false)).toEqual(ONE_ROUND);
  });

  it("stops the next time the clock shows the time", () => {
    const evening = new Date(2026, 11, 25, 22, 0).getTime();
    expect(nextTimeOfDay("07:00", evening)).toBe(new Date(2026, 11, 26, 7, 0).getTime());
    expect(nextTimeOfDay("23:15", evening)).toBe(new Date(2026, 11, 25, 23, 15).getTime());
    for (const bad of ["", "25:00", "7", "07:60"]) expect(nextTimeOfDay(bad, evening)).toBeNull();
  });
});
