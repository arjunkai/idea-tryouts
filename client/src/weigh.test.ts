import type { IdeaGrade, Letter, WorldState } from "@agent-city/shared";
import { describe, expect, it } from "vitest";
import { strongestWords, whyLower } from "./weigh";

const grade = (
  graderId: string,
  usefulness: [Letter, string],
  originality: [Letter, string] = ["C", "Seen before."],
  graderKind = "peer",
): IdeaGrade =>
  ({
    graderId,
    graderKind,
    grades: {
      usefulness: { letter: usefulness[0], reason: usefulness[1] },
      originality: { letter: originality[0], reason: originality[1] },
    },
  }) as unknown as IdeaGrade;

describe("the strongest words for an idea and against it (decision 626)", () => {
  it("are the best and the worst letter for usefulness, by two graders, the one with a figure first", () => {
    const { good, bad } = strongestWords([
      grade("vague", ["A+", "It solves a real pain and works well for everybody who has it."]),
      grade("exact", ["A", "They pay £90 now; this ends that."]),
      grade("low", ["D", "Nobody has shown that an insurer takes it."]),
      // A figure doesn't lift a lower letter over a better one.
      grade("middle", ["B", "It would save them £5 a day, if they ever got round to using it at all."]),
      grade("dear", ["C+", "It costs £90 to find out, and that is more than most of them would ever pay."]),
    ]);
    expect(good?.grade.graderId).toBe("exact");
    expect(good?.line).toBe("usefulness");
    expect(bad?.grade.graderId).toBe("low");
  });

  it("go over to whether it is new where nobody doubts its use, and stay empty where nobody took that side", () => {
    const all = [
      grade("a", ["A", "It ends a cost of £90."], ["D", "Three shops do this."]),
      grade("b", ["B", "It helps."], ["B", "New enough."]),
    ];
    expect(strongestWords(all).bad).toMatchObject({ line: "originality", grade: { graderId: "a" } });
    expect(strongestWords([grade("a", ["A", "Yes."], ["A", "New."])]).bad).toBeNull();
    expect(strongestWords([grade("a", ["D", "No."], ["F", "Old."])]).good).toBeNull();
  });
});

describe("why a letter is lower than the one most graders gave (decision 626)", () => {
  /** A town where somebody gave so many letters to other ideas, one idea each. */
  const town = (given: Record<string, Letter[]>, hidden = false): WorldState => {
    const ideas: Record<string, object> = {};
    for (const [who, letters] of Object.entries(given))
      letters.forEach((l, k) => {
        ideas[`${who}${k}`] = {
          id: `${who}${k}`,
          roundId: "r",
          mergedInto: null,
          vote: "none",
          grades: [grade(who, [l, "x"])],
        };
      });
    return {
      ideas,
      ideaOrder: Object.keys(ideas),
      rounds: {
        r: { id: "r", number: 1, status: "finished", gradesHidden: hidden, ideaIds: Object.keys(ideas) },
      },
      ownIdeas: {},
    } as unknown as WorldState;
  };
  const three = [grade("a", ["B", "x"]), grade("b", ["B", "x"]), grade("c", ["D", "x"])];
  const mostlyB: Letter[] = ["B", "B", "B+", "B-", "C"];

  it("is that they give that letter to most ideas, where that is so", () => {
    const state = town({ a: mostlyB, b: mostlyB });
    expect(whyLower(state, three, "usefulness", "C+")).toEqual({ why: "usual", gave: "B" });
  });

  it("is the judges' half, where they gave less and the others are not generous", () => {
    const strict: Letter[] = ["D", "D", "C", "D", "D"];
    const state = town({ a: strict, b: strict });
    const judged = [...three.slice(0, 2), grade("j", ["D", "x"], ["C", "x"], "jury")];
    expect(whyLower(state, judged, "usefulness", "C+")).toEqual({ why: "judges", gave: "B" });
    expect(whyLower(state, three, "usefulness", "C+")).toBeNull();
    // Judges who gave the same explain nothing.
    const agreed = [...three.slice(0, 2), grade("j", ["B", "x"], ["C", "x"], "jury")];
    expect(whyLower(state, agreed, "usefulness", "C+")).toBeNull();
  });

  it("says nothing where nothing asks for it: the same letter, a better one, no most, or too little known", () => {
    const state = town({ a: mostlyB, b: mostlyB });
    expect(whyLower(state, three, "usefulness", "B-")).toBeNull();
    expect(whyLower(state, three, "usefulness", "A-")).toBeNull();
    expect(whyLower(state, three.slice(0, 2), "usefulness", "C")).toBeNull();
    expect(whyLower(town({ a: ["B", "B"], b: ["B"] }), three, "usefulness", "C+")).toBeNull();
    // From a round that waits for the owner's answers nothing is counted.
    expect(whyLower(town({ a: mostlyB, b: mostlyB }, true), three, "usefulness", "C+")).toBeNull();
  });
});
