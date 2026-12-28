import { describe, expect, it } from "vitest";
import type { WorldState } from "../state";
import { mayorCard } from "./myideas";

/** Three ideas checked by one judge, one of them built, and two towers of which the owner founded one. */
function world(measured: boolean): WorldState {
  const idea = (id: string, screening: number, buildingId: string | null) => ({
    id,
    mock: false,
    mergedInto: null,
    buildingId,
    outcome: null,
    status: "none",
    testLogIds: [],
    current: { title: id },
    roundId: "r1",
    evidence: {
      checklist: {
        status: "run",
        screening,
        judges: [{ judgeId: "j1", model: "gemma", family: "google", measured }],
      },
    },
  });
  return {
    ideaOrder: ["i1", "i2", "i3"],
    ideas: { i1: idea("i1", 0.4, null), i2: idea("i2", 0.9, "b1"), i3: idea("i3", 0.6, null) },
    buildingOrder: ["b1", "b2"],
    towerOrder: ["t1", "t2"],
    towers: { t1: { custom: false }, t2: { custom: true } },
    agents: {},
    roundOrder: [],
    rounds: {},
    town: { testedIdeas: [], level: 1, population: 0 },
    game: { seasons: [] },
    world: null,
  } as unknown as WorldState;
}

describe("the mayor's card", () => {
  it("counts the towers the owner founded and the ideas they had built, not every tower and building", () => {
    const card = mayorCard(world(true));
    expect(card.towersFounded).toBe(1);
    expect(card.ideasBuilt).toBe(1);
    expect(card.ideasDrafted).toBe(3);
  });

  it("never picks an idea from a round whose grades wait for the owner's own", () => {
    const state = world(true);
    state.rounds = { r1: { roster: [], gradesHidden: true } } as unknown as WorldState["rounds"];
    expect(mayorCard(state).bestByEvidence).toBeNull();
  });

  it("says whether the judges behind the best idea are measured", () => {
    expect(mayorCard(world(true)).bestByEvidence).toMatchObject({
      ideaId: "i2",
      comparedWith: 3,
      measured: true,
    });
    expect(mayorCard(world(false)).bestByEvidence?.measured).toBe(false);
  });
});
