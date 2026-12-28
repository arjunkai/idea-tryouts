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
  it("says when it sleeps on each supply, and once where that is the same", () => {
    expect(powerFacts(laptop)).toBe(
      "Plugged in: never. On battery: after 10 minutes, or when you close the lid.",
    );
    expect(powerFacts({ ...laptop, sleepAfter: { mains: 60, battery: 60 }, lid: null })).toBe(
      "After 1 minute",
    );
    expect(
      powerFacts({ onMains: true, battery: false, sleepAfter: { mains: 1800, battery: 0 }, lid: null }),
    ).toBe("After 30 minutes");
  });

  it("says what closing the lid does where that ends a round", () => {
    const lid = { mains: "sleep", battery: "shutdown" } as const;
    expect(powerFacts({ ...laptop, lid })).toBe(
      "Plugged in: when you close the lid. On battery: after 10 minutes, and closing the lid shuts it down.",
    );
    expect(
      powerFacts({
        ...laptop,
        sleepAfter: { mains: 0, battery: 0 },
        lid: { mains: "shutdown", battery: "shutdown" },
      }),
    ).toBe("Never, but closing the lid shuts it down");
    expect(powerFacts({ ...laptop, lid: { mains: "hibernate", battery: "hibernate" } })).toBe(
      "Plugged in: when you close the lid. On battery: after 10 minutes, or when you close the lid.",
    );
  });

  it("says nothing it couldn't read", () => {
    expect(powerFacts({ ...laptop, sleepAfter: null })).toBe("");
  });
});
