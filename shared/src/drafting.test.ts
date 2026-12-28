import { describe, expect, it } from "vitest";
import { pickCandidate, recentTitles } from "./drafting";
import type { AppEvent } from "./events";
import type { IdeaState, WorldState } from "./state";
import { applyEvent, initialState } from "./state";

const c = (typicality: number, paysToday = true, testable = true) => ({ typicality, paysToday, testable });

describe("the town's pick among framed candidates (decision 199)", () => {
  it("keeps to the candidates that pass both gates, then takes the rarest against the town", () => {
    const pick = pickCandidate([c(0.1, false), c(0.6), c(0.5), c(0.05, true, false)], [0.9, 0.2, 0.4, 0.95]);
    expect(pick).toEqual({ index: 2, by: "rarity", gated: true });
  });

  it("falls back to the writer's guess with nothing of the town's to compare, and to all when none pass", () => {
    expect(pickCandidate([c(0.6), c(0.3), c(0.3)], [null, null, null])).toEqual({
      index: 1,
      by: "typicality",
      gated: true,
    });
    expect(pickCandidate([c(0.6, false), c(0.3, false, false)], [0.1, 0.2])).toEqual({
      index: 1,
      by: "rarity",
      gated: false,
    });
  });

  it("refuses an empty list", () => {
    expect(() => pickCandidate([], [])).toThrow();
  });
});

describe("the town's recent titles", () => {
  const idea = (id: string, roundId: string, title: string, mock = false, mergedInto: string | null = null) =>
    ({
      id,
      roundId,
      mock,
      mergedInto,
      current: { title, oneLiner: `${title}, in one line.` },
    }) as unknown as IdeaState;

  it("lists the latest rounds' titles, newest first, once each, practice and real apart", () => {
    const state: WorldState = initialState();
    state.roundOrder.push("round-1", "round-2", "round-3", "round-4");
    for (const i of [
      idea("a", "round-1", "Too old"),
      idea("b", "round-2", "Tool shelf"),
      idea("c", "round-4", "Late bus bakery"),
      idea("d", "round-3", "tool shelf"),
      idea("e", "round-4", "A copy", false, "c"),
      idea("f", "round-4", "Practice idea", true),
    ])
      state.ideas[i.id] = i;
    expect(recentTitles(state, false, true)).toEqual(["Late bus bakery", "tool shelf"]);
    expect(recentTitles(state, true, true)).toEqual(["Practice idea"]);
    expect(recentTitles(state, false, true, { rounds: 3, max: 1 })).toEqual(["Late bus bakery"]);
    // A flagged pitch is never shown to another writer; a sanitised one is shown as graders saw it.
    (state.ideas.c as IdeaState & { flagged: boolean }).flagged = true;
    expect(recentTitles(state, false, true)).toEqual(["tool shelf"]);
    (state.ideas.c as IdeaState).flagged = false;
    (state.ideas.c as IdeaState).neutral = { title: "Late bus bread", oneLiner: "x" } as IdeaState["neutral"];
    expect(recentTitles(state, false, true)[0]).toBe("Late bus bread");
    (state.ideas.c as IdeaState).neutral = null;
    // The round being drafted has no ideas yet and takes no place among the three.
    state.roundOrder.push("round-5");
    state.rounds["round-5"] = { status: "running" } as WorldState["rounds"][string];
    expect(recentTitles(state, false, true, { rounds: 3, max: 30 })).toEqual([
      "Late bus bakery",
      "tool shelf",
    ]);
    delete state.rounds["round-5"];
    state.roundOrder.pop();
    // A private brief's ideas reach only a tower that may see a private brief.
    state.rounds["round-4"] = { private: true } as WorldState["rounds"][string];
    expect(recentTitles(state, false, false)).toEqual(["tool shelf"]);
    expect(recentTitles(state, false, true)).toEqual(["Late bus bakery", "tool shelf"]);
  });
});

describe("an idea drafted before the drafting steps", () => {
  it("reads back with no framing, picked by its writer, from an event stored without the new fields", () => {
    const state = initialState();
    applyEvent(state, {
      seq: 1,
      ts: 0,
      roundId: "round-1",
      type: "idea.drafted",
      actorId: "a",
      towerId: "t",
      v: 1,
      // As stored: JSON read back without the schema's defaults.
      payload: {
        ideaId: "old",
        idea: {
          title: "Old",
          oneLiner: "An old idea, one line.",
          whoFor: "x",
          howItWorks: "y",
          whyNow: "z",
          firstTest: "w",
          category: "other",
          claims: [],
        },
        seeds: [],
        candidates: [],
        chosenIndex: 0,
        angle: "",
        mock: false,
      },
    } as unknown as AppEvent);
    expect(state.ideas.old).toMatchObject({ pickedBy: "writer", gated: true, problems: [], riskiest: null });
  });
});
