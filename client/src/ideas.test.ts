import { type AppEvent, type IdeaGrade, reduceEvents, type WorldState } from "@agent-city/shared";
import { describe, expect, it } from "vitest";
import seasonOne from "../../fixtures/events/season-one.jsonl?raw";
import { findIdeas, foundWords } from "./ideasearch";
import { standsOf } from "./votes";

const world = (): WorldState =>
  reduceEvents(
    seasonOne
      .split("\n")
      .filter((l) => l.trim() !== "")
      .map((l) => JSON.parse(l) as AppEvent),
  );

describe("the search of Ideas (decision 576)", () => {
  const state = world();
  const all = Object.values(state.ideas);

  it("finds an idea by its words, whatever their case, and everything for nothing typed", () => {
    const one = all[0];
    if (!one) throw new Error("no idea");
    expect(findIdeas(state, all, ` ${one.current.title.toUpperCase()} `)).toContain(one);
    expect(findIdeas(state, all, "")).toHaveLength(all.length);
    expect(findIdeas(state, all, "zzz not here")).toEqual([]);
  });

  it("finds a person's, an AI's and a round's, and round 1 is not round 10", () => {
    const who = Object.values(state.agents).find((a) => all.some((i) => i.agentId === a.id));
    if (!who) throw new Error("nobody wrote");
    const his = findIdeas(state, all, who.profile.name);
    expect(his.length).toBeGreaterThan(0);
    expect(foundWords(state, his, who.profile.name)).toContain(`by ${who.profile.name}`);
    const first = findIdeas(state, all, "round 1");
    expect(first.length).toBeGreaterThan(0);
    expect(new Set(first.map((i) => state.rounds[i.roundId]?.number))).toEqual(new Set([1]));
    expect(foundWords(state, first, "Round 1")).toContain("from round 1");
    const ai = state.towers[all[0]?.towerId ?? ""]?.name.replace(/ Tower$/, "") ?? "";
    expect(findIdeas(state, all, ai).length).toBeGreaterThan(0);
  });

  it("says they are by somebody only where every one of them is", () => {
    const who = Object.values(state.agents).find((a) => all.some((i) => i.agentId === a.id));
    if (!who) throw new Error("nobody wrote");
    const his = findIdeas(state, all, who.profile.name);
    const another = all.find((i) => i.agentId !== who.id);
    if (!another) throw new Error("one writer only");
    const words = foundWords(state, [...his, another], who.profile.name);
    expect(words).not.toContain(`by ${who.profile.name}`);
    expect(words).toContain(`with “${who.profile.name}”`);
  });

  it("finds practice ideas by that word", () => {
    expect(findIdeas(state, all, "practice").every((i) => i.mock)).toBe(true);
  });
});

describe("how the graders stand", () => {
  const grade = (graderId: string, letter: string, reason = "own words"): IdeaGrade =>
    ({ graderId, graderKind: "peer", grades: { usefulness: { letter, reason } } }) as unknown as IdeaGrade;
  const grades = [grade("a", "C"), grade("b", "A-"), grade("c", "A"), grade("d", "F"), grade("e", "C+")];

  it("under the letter each gave, the best first", () => {
    expect(standsOf(grades, "usefulness").map((s) => [s.band, s.grades.map((g) => g.graderId)])).toEqual([
      ["A", ["b", "c"]],
      ["C", ["a", "e"]],
      ["F", ["d"]],
    ]);
  });
});
