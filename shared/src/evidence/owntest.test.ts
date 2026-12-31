import { describe, expect, it } from "vitest";
import { testDueAt } from "../game/myideas";
import { plainNotes } from "./findings";
import { daysIn, OWN_TEST, ownCriterion, ownSignal, ownTestOf, readBar } from "./owntest";
import { fillBlanks, TEST_LIBRARY, testById, testResult } from "./testplans";

describe("the idea's own test", () => {
  it("reads how many have to say yes, and out of how many, from the writer's words", () => {
    const read = (text: string) => {
      const { yes, of } = readBar(text);
      return [yes, of];
    };
    expect(
      read("At least 6 of 10 keep forwarding enquiries for 2 weeks and approve at least 3 drafts."),
    ).toEqual([6, 10]);
    expect(read("five of ten use the link within forty minutes")).toEqual([5, 10]);
    expect(read("15 of 20 people sign up within 48 hours")).toEqual([15, 20]);
    expect(read("Twenty out of the thirty reply")).toEqual([20, 30]);
    expect(read("30% of 50 visitors leave an email")).toEqual([15, 50]);
    expect(read("In week two, 3 of the 10 pay £15")).toEqual([3, 10]);
  });

  it("leaves the numbers empty where the words don't say them, and guesses nothing", () => {
    for (const text of [
      "Five plumbers agree to take it for one job each",
      "At least $300 of 500 is paid",
      "3 of 10,000 visitors buy",
      "12 of 10 agree",
      "0 of 10 complain",
      "Half of them pay",
      "",
    ])
      expect(readBar(text), text).toMatchObject({ yes: null, of: null });
    expect(readBar(undefined)).toEqual({ yes: null, of: null, countsAs: "" });
  });

  it("says what counts as a yes in the writer's words", () => {
    expect(readBar("At least 6 of 10 pay the $20.").countsAs).toBe("Pay the $20");
    // Words before the numbers mean something, so the sentence stays whole.
    expect(readBar("in week two 3 of 10 pay £15").countsAs).toBe("In week two 3 of 10 pay £15");
  });

  it("is a test like the others: its result comes from its numbers", () => {
    expect(testById(OWN_TEST)?.name).toBe("The idea’s own test");
    // Never one a model may pick from the library.
    expect(TEST_LIBRARY.some((t) => t.id === OWN_TEST)).toBe(false);
    const bar = ownCriterion({ yes: 6, of: 10, countsAs: "Pay the $20" });
    expect(testResult([{ ...bar, count: 6, sample: 10 }], "all")).toBe("pass");
    expect(testResult([{ ...bar, count: 5, sample: 10 }], "all")).toBe("fail");
    expect(testResult([{ ...bar, count: 4, sample: 6 }], "all")).toBe("not enough data");
  });

  it("weighs a yes by what the test asks people for", () => {
    expect([ownSignal("money"), ownSignal("time"), ownSignal("reputation"), ownSignal("opinion")]).toEqual([
      "payment",
      "commitment",
      "signup",
      "conversation",
    ]);
    expect(ownSignal(undefined)).toBe("conversation");
  });

  it("is due when its own words say it ends, not after a fixed two weeks", () => {
    expect(daysIn("Run three Thursday pools. 7 of 10 pay and reorder in week three.")).toBe(21);
    expect(daysIn("Forward emails for 2 weeks; approve 3 drafts per week")).toBe(14);
    expect(daysIn("Print permits by hand over the next month")).toBe(30);
    // A price is no length.
    expect(daysIn("8 of 10 say they would pay £2 a month")).toBeNull();
    const day = 24 * 3_600_000;
    const log = { startDate: "2027-01-04", testId: OWN_TEST, whatWasDone: "Run pools.", criteria: [] };
    const start = Date.UTC(2027, 0, 4);
    expect(testDueAt(log)).toBe(start + 14 * day);
    const bar = ownCriterion({ yes: 7, of: 10, countsAs: "Reorder in week three" });
    expect(testDueAt({ ...log, criteria: [bar] })).toBe(start + 21 * day);
  });

  it("is absent where the pitch has none", () => {
    expect(ownTestOf({ firstTest: "Not stated." })).toBeNull();
    expect(ownTestOf({ firstTest: "Ask ten plumbers.", passIf: "4 of 10 pay" })?.bar).toMatchObject({
      yes: 4,
      of: 10,
    });
  });
});

describe("words a reader can follow", () => {
  it("never puts a remark about the price where a price goes", () => {
    const step = "A button: Buy for {price}. For {segment}.";
    expect(fillBlanks(step, { price: "The price is named and so is the buyer", segment: "Plumbers." })).toBe(
      "A button: Buy for a price you pick. For Plumbers.",
    );
    expect(fillBlanks(step, { price: "$20 a month", segment: "plumbers" })).toBe(
      "A button: Buy for $20 a month. For plumbers.",
    );
  });

  it("names a critique, not its key in the prompt", () => {
    expect(plainNotes("which is the feel C1 flagged as a scam")).toBe(
      "which is the feel the critique flagged as a scam",
    );
    expect(plainNotes("C1 and C2 both asked for it")).toBe("the critiques both asked for it");
    expect(plainNotes("Vitamin C drinks, HC12 and C++ stay")).toBe("Vitamin C drinks, HC12 and C++ stay");
  });
});
