import type { WorldState } from "@agent-city/shared";
import { describe, expect, it } from "vitest";
import { ownId, ownIdeaAt, ownIdeaOf } from "./ownidea";
import { S } from "./strings";

const line = (letter: string) => ({ letter, reason: "It is new." });
const grades = (o: string, u: string) => ({
  originality: line(o),
  usefulness: line(u),
  doability: line("C"),
  wow: line("C"),
});
const judge = (id: string, o: string, u: string) => ({
  graderId: id,
  graderName: id,
  graderFamily: "qwen",
  grades: grades(o, u),
});
const idea = (id: string, u: string) => ({
  id,
  roundId: "round-1",
  mergedInto: null,
  current: { title: id },
  grades: [{ graderId: "judge-a", graderKind: "jury", grades: grades("C", u) }],
});
function town(own: Record<string, unknown> | null, shown = true): WorldState {
  return {
    settings: {},
    rounds: {
      "round-1": {
        id: "round-1",
        number: 1,
        status: "finished",
        ideaIds: ["a", "b"],
        shownAt: shown ? 1 : null,
      },
    },
    roundOrder: ["round-1"],
    ideas: { a: idea("a", "D"), b: idea("b", "A") },
    ideaOrder: ["a", "b"],
    ownerIdeas: own ? { "round-1": own } : {},
  } as unknown as WorldState;
}

describe("the owner's own idea", () => {
  it("is named by what stands before its colon until it is written up, and has a name of its own without one", () => {
    const named = ownIdeaOf(town({ text: "Plant Sitter: a text when your plants need water." }), "round-1");
    expect([named?.name, named?.line]).toEqual(["Plant Sitter", "a text when your plants need water."]);
    const bare = ownIdeaOf(town({ text: "An app that waters plants" }), "round-1");
    expect([bare?.name, bare?.line]).toEqual([S.labels.yourOwnIdea, "An app that waters plants"]);
  });

  it("stands under an address of its own, and under no other", () => {
    const state = town({ text: "An app" });
    expect(ownIdeaAt(state, ownId("round-1"))?.roundId).toBe("round-1");
    expect(ownIdeaAt(state, "a")).toBeNull();
    expect(ownIdeaAt(state, ownId("round-9"))).toBeNull();
  });

  it("is set beside the ideas the same judges graded", () => {
    const own = ownIdeaOf(
      town({
        text: "An app",
        graded: { neutral: null, grades: [judge("judge-a", "B", "B")], notGraded: null },
      }),
      "round-1",
    );
    expect(own?.letters).toEqual({ originality: "B", usefulness: "B" });
    expect(own?.place).toEqual({ below: 1, above: 1, of: 2 });
  });

  it("says how many it comes before in words that fit the count", () => {
    expect(S.body.ownIdeaPlace(5, 3, 8)).toBe("More useful than 5 of the round’s 8 ideas");
    expect(S.body.ownIdeaPlace(3, 0, 3)).toBe("More useful than all 3 of the round’s ideas");
    expect(S.body.ownIdeaPlace(0, 1, 1)).toBe("Less useful than the round’s one idea");
    expect(S.body.ownIdeaPlace(0, 0, 4)).toBe("As useful as the round’s ideas");
  });
});
