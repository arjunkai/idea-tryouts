import { describe, expect, it } from "vitest";
import type { IdeaState } from "../state";
import { OWN_TEST } from "./owntest";
import { tryEnd } from "./tryend";
import { lastCount, readBelow, tryoutOf, tryPlanOf } from "./tryout";

describe("how a count stands (decision 577)", () => {
  it("is sure as soon as it can't change any more, and in between only once everybody is in", () => {
    const at = (yes: number, no: number, below: number | null = 2) => tryEnd({ yes, no }, 4, 5, below);
    expect(at(0, 0)).toBe("");
    expect(at(3, 0)).toBe("");
    expect(at(4, 0)).toBe("build");
    expect(at(1, 3)).toBe("");
    expect(at(0, 4)).toBe("drop");
    expect(at(2, 3)).toBe("between");
    // With only the first bar known, everything under it is a drop.
    expect(at(2, 2, null)).toBe("drop");
  });

  it("reads under how many to drop it, and leaves out what makes no sense beside the bar", () => {
    expect(readBelow("Fewer than 2 of 5 finish it", 4)).toBe(2);
    expect(readBelow("less than three say yes", 4)).toBe(3);
    expect(readBelow("Fewer than 6 of 5", 4)).toBeNull();
    expect(readBelow("Nobody answers", 4)).toBeNull();
    expect(readBelow(undefined, null)).toBeNull();
  });

  it("goes by the owner's numbers before the writer's", () => {
    const current = { firstTest: "Ask five shops.", passIf: "4 of 5 pay", killIf: "Fewer than 2 of 5 pay" };
    const idea = { current } as unknown as IdeaState;
    expect(tryPlanOf(idea)).toMatchObject({ what: "Ask five shops.", yes: 4, of: 5, below: 2 });
    const mine = { what: "Ask ten.", yes: 6, of: 10, below: null, countsAs: "They pay" };
    expect(tryPlanOf({ ...idea, tryPlan: mine })).toMatchObject({
      what: "Ask ten.",
      yes: 6,
      of: 10,
      // With no second number, everything under the first drops it: said, since it is what decides.
      dropIf: "Fewer than 6 of 10 do",
    });
    expect(tryPlanOf({ current: { firstTest: "" } } as unknown as IdeaState)).toBeNull();
  });

  it("goes by a result that was typed, not by the answers counted before it", () => {
    const log = (count: number, sample: number) => ({
      testLogId: "t",
      testId: OWN_TEST,
      result: "pass",
      criteria: [{ label: "say yes", bar: 4, minSample: 5, count, sample, below: 2 }],
      tally: [
        { countId: "a", criterion: 0, answer: "yes" },
        { countId: "b", criterion: 0, answer: "no" },
      ],
    });
    const idea = { id: "i", testLogIds: ["t"], current: { firstTest: "Ask five." } } as unknown as IdeaState;
    const at = (count: number, sample: number) =>
      tryoutOf({ tests: { t: log(count, sample) } } as unknown as Parameters<typeof tryoutOf>[0], idea);
    expect(at(4, 5)).toMatchObject({ yes: 4, no: 1, full: true, ended: true, typed: true });
    // Counted to its end, the two are the same, and the last answer can be taken back.
    expect(at(1, 2)).toMatchObject({ yes: 1, no: 1, typed: false });
  });

  it("takes back the last answer that still stands", () => {
    const tally = [
      { countId: "a", criterion: 0, answer: "yes" as const },
      { countId: "b", criterion: 0, answer: "undone" as const },
    ];
    expect(lastCount({ tally } as never)).toEqual({ countId: "a", criterion: 0 });
    expect(lastCount(null)).toBeNull();
  });
});
