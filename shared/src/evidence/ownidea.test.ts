import { describe, expect, it } from "vitest";
import type { Letter } from "../grades";
import type { WorldState } from "../state";
import { ownIdeaStanding } from "./ownidea";

const all = (letter: Letter) => ({
  originality: { reason: "r", letter },
  usefulness: { reason: "r", letter },
  doability: { reason: "r", letter },
  wow: { reason: "r", letter },
});
const idea = (
  id: string,
  roundId: string,
  grades: Array<[string, Letter]>,
  mergedInto: string | null = null,
) => ({
  id,
  roundId,
  mergedInto,
  current: { title: `Idea ${id}` },
  grades: grades.map(([graderId, letter]) => ({ graderId, graderKind: "jury", grades: all(letter) })),
});

describe("the owner's idea beside the round's, by the same judges (decision 351)", () => {
  const state = (graded: unknown) =>
    ({
      ownerIdeas: { r1: { text: "mine", at: 1, graded } },
      ideaOrder: ["a", "b", "c", "d", "e"],
      ideas: {
        a: idea("a", "r1", [
          ["judge-gemma", "A"],
          ["peer-1", "F"],
        ]),
        b: idea("b", "r1", [["judge-gemma", "C"]]),
        // Not graded by the owner's judge: left out, never compared on other judges.
        c: idea("c", "r1", [["judge-qwen", "A+"]]),
        // Merged away, and another round's idea: left out.
        d: idea("d", "r1", [["judge-gemma", "A+"]], "a"),
        e: idea("e", "r2", [["judge-gemma", "A+"]]),
      },
    }) as unknown as Pick<WorldState, "ownerIdeas" | "ideas" | "ideaOrder">;
  const gemma = (letters: Record<string, Letter>) => ({
    graderId: "judge-gemma",
    graderName: "Gemma judge",
    graderFamily: "gemma",
    grades: Object.fromEntries(Object.entries(letters).map(([d, letter]) => [d, { reason: "r", letter }])),
  });

  it("compares the owner's letters with the same judges' letters, line by line", () => {
    const graded = {
      neutral: null,
      rewriter: { model: "qwen3.5:4b", family: "qwen" },
      grades: [gemma({ originality: "A+", usefulness: "B", doability: "C", wow: "F" })],
      satOut: ["judge-qwen"],
      notGraded: null,
    };
    const s = ownIdeaStanding(state(graded), "r1");
    expect(s?.judges).toEqual([{ id: "judge-gemma", name: "Gemma judge" }]);
    expect(s?.own).toEqual({ originality: "A+", usefulness: "B", doability: "C", wow: "F" });
    // The peer's F on idea a doesn't count: only the owner's judges, in the round's order.
    expect(s?.ideas.map((i) => [i.ideaId, i.lines.usefulness])).toEqual([
      ["a", "A"],
      ["b", "C"],
    ]);
    // Never one number: each line has its own place.
    expect(s?.place.originality).toEqual({ above: 0, below: 2 });
    expect(s?.place.usefulness).toEqual({ above: 1, below: 1 });
    expect(s?.place.doability).toEqual({ above: 1, below: 0 });
    expect(s?.place.wow).toEqual({ above: 2, below: 0 });
  });

  it("calls two averages that read as one letter the same grade", () => {
    const by = (letter: Letter) => [
      ["judge-gemma", letter],
      ["judge-qwen", "B"],
    ];
    const town = {
      ownerIdeas: {
        r1: {
          text: "mine",
          at: 1,
          graded: {
            neutral: null,
            rewriter: null,
            grades: [
              { graderId: "judge-gemma", graderName: "G", graderFamily: "gemma", grades: all("B") },
              { graderId: "judge-qwen", graderName: "Q", graderFamily: "qwen", grades: all("B") },
            ],
            satOut: [],
            notGraded: null,
          },
        },
      },
      ideaOrder: ["a"],
      ideas: { a: idea("a", "r1", by("B") as Array<[string, Letter]>) },
    } as unknown as Pick<WorldState, "ownerIdeas" | "ideas" | "ideaOrder">;
    const s = ownIdeaStanding(town, "r1");
    // Whatever the points behind them, the page shows letters: equal letters are never "graded higher".
    for (const d of ["originality", "usefulness", "doability", "wow"] as const) {
      const same = s?.ideas.filter((i) => i.lines[d] === s.own[d]).length ?? 0;
      const place = s?.place[d] ?? { above: 9, below: 9 };
      expect(place.above + place.below + same).toBe(1);
    }
  });

  it("averages several judges' points on both sides, and says nothing without grades", () => {
    const two = {
      neutral: null,
      rewriter: null,
      grades: [
        { graderId: "judge-gemma", graderName: "Gemma judge", graderFamily: "gemma", grades: all("A") },
        { graderId: "judge-qwen", graderName: "Qwen judge", graderFamily: "qwen", grades: all("C") },
      ],
      satOut: [],
      notGraded: null,
    };
    // (4.0 + 2.0) / 2 = 3.0: B. Only ideas both judges graded: none here.
    const s = ownIdeaStanding(state(two), "r1");
    expect(s?.own.usefulness).toBe("B");
    expect(s?.ideas).toEqual([]);
    expect(s?.place.wow).toEqual({ above: 0, below: 0 });
    expect(ownIdeaStanding(state({ ...two, grades: [], notGraded: "no_local_judge" }), "r1")).toBeNull();
    expect(ownIdeaStanding(state(undefined), "r1")).toBeNull();
    expect(ownIdeaStanding(state(two), "r2")).toBeNull();
  });
});
