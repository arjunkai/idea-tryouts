import { ownTestOf, reduceEvents } from "@agent-city/shared";
import { describe, expect, it } from "vitest";
import { countIn, testFaults } from "../check/test-wording";
import { readFixture } from "../game/replay";
import { RoundRunner } from "../round/run";
import { testApp } from "../testing/harness";
import { askedIn } from "./mock";

describe("the practice ideas' own tests", () => {
  it("reads how many people a test's words ask", () => {
    expect(askedIn("Ask eight of them this week what they paid last time.")).toBe(8);
    expect(askedIn("Take three pre-orders at half price from people you already know, or stop.")).toBe(3);
    expect(askedIn("Give a test build to one club of twenty and see who opens it.")).toBe(20);
    expect(askedIn("Set up one table on one Saturday and take $40 in parts money or stop.")).toBeNull();
  });

  it("never ask for more people than their words do, in new rounds and in the recorded ones", async () => {
    const app = testApp();
    try {
      for (let i = 0; i < 4; i++) {
        const outcome = await new RoundRunner(app).run({ towers: ["mock"], evidence: false });
        if (!outcome.ok) throw new Error(outcome.reason);
      }
      const ideas = [
        ...Object.values(app.store.state.ideas),
        ...["first-round", "season-one"].flatMap((name) =>
          Object.values(reduceEvents(readFixture(name)).ideas),
        ),
      ];
      expect(ideas.length).toBeGreaterThan(40);
      let counted = 0;
      for (const { current } of ideas) {
        const asked = askedIn(current.firstTest);
        const bar = countIn(current.passIf ?? "");
        if (asked === null || bar === null) continue;
        counted += 1;
        expect(bar.of, `${current.firstTest} / ${current.passIf}`).toBe(asked);
        expect(countIn(current.killIf ?? "")?.of ?? asked, current.killIf).toBe(asked);
        expect(testFaults(current).numbers, current.firstTest).toBe(false);
        expect(ownTestOf(current)).not.toBeNull();
      }
      expect(counted).toBeGreaterThan(20);
    } finally {
      await app.dispose();
    }
  }, 60_000);
});
