import type { PowerView } from "@agent-city/shared";
import { describe, expect, it } from "vitest";
import { powerFacts } from "./away";

const laptop: PowerView = {
  onMains: true,
  battery: true,
  sleepAfter: { mains: 0, battery: 600 },
  lid: { mains: "nothing", battery: "sleep" },
};

describe("how Windows is set, in words", () => {
  it("says what each supply does, and one sentence where they do the same", () => {
    expect(powerFacts(laptop)).toBe(
      "Plugged in, it never sleeps, and closing the lid does nothing. On battery, it sleeps after 10 minutes, and closing the lid puts it to sleep.",
    );
    expect(powerFacts({ ...laptop, sleepAfter: { mains: 60, battery: 60 }, lid: null })).toBe(
      "Left alone, it sleeps after 1 minute.",
    );
    expect(
      powerFacts({ onMains: true, battery: false, sleepAfter: { mains: 1800, battery: 0 }, lid: null }),
    ).toBe("Left alone, it sleeps after 30 minutes.");
  });

  it("says nothing it couldn't read", () => {
    expect(powerFacts({ ...laptop, sleepAfter: null })).toBe("");
  });
});
