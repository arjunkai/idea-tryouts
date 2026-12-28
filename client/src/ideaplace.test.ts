import type { IdeaState, WorldState } from "@agent-city/shared";
import { describe, expect, it } from "vitest";
import { placeOfIdea } from "./ideaplace";

const state = (hidden: boolean): WorldState =>
  ({
    rounds: { r7: { id: "r7", number: 7, status: "finished", gradesHidden: hidden } },
    agents: { bea: { profile: { name: "Bea Okonkwo" } } },
  }) as unknown as WorldState;
const idea = { id: "i", roundId: "r7" } as IdeaState;

describe("the way back from an idea (decision 576)", () => {
  it("names the page it was opened from, and leads there", () => {
    expect(placeOfIdea(state(false), idea, "#/board")).toMatchObject({ label: "Ideas", page: "board" });
    expect(placeOfIdea(state(false), idea, "#/myideas")).toMatchObject({ label: "Saved", href: "#/myideas" });
    expect(placeOfIdea(state(false), idea, "#/myideas/compare")).toMatchObject({ label: "Side by side" });
    expect(placeOfIdea(state(false), idea, "#/agents/bea")).toMatchObject({
      label: "Bea Okonkwo",
      href: "#/agents/bea",
    });
    expect(placeOfIdea(state(false), idea, "#/round")).toMatchObject({
      label: "Round 7",
      href: "#/round/r7",
    });
  });

  it("is its round for one still to be rated that a link led to, but the list for one found by searching", () => {
    expect(placeOfIdea(state(true), idea, "#/usage")).toMatchObject({ label: "Round 7", page: "round" });
    expect(placeOfIdea(state(true), idea, "#/board")).toMatchObject({ label: "Ideas" });
  });
});
