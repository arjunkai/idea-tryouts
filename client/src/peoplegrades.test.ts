import { type AppEvent, letterToPoints, reduceEvents, type WorldState } from "@agent-city/shared";
import { describe, expect, it } from "vitest";
import seasonOne from "../../fixtures/events/season-one.jsonl?raw";
import { ideasBy, noneOf, byGrade as sortedBy, typicalOf } from "./peoplegrades";
import { S } from "./strings";

const world = (): WorldState =>
  reduceEvents(
    seasonOne
      .split("\n")
      .filter((l) => l.trim() !== "")
      .map((l) => JSON.parse(l) as AppEvent),
  );

describe("somebody's typical grades", () => {
  const someone = (state: WorldState): string =>
    Object.values(state.agents).find(
      (a) => ideasBy(state, { agentId: a.id }).filter((i) => i.score).length >= 3,
    )?.id ?? "";

  it("are the middle one of each line, apart, over the ideas that are graded", () => {
    const state = world();
    const ideas = ideasBy(state, { agentId: someone(state) }).filter((i) => i.mergedInto === null);
    const t = typicalOf(state, ideas);
    const scored = ideas.filter((i) => i.score);
    expect(t).toMatchObject({ graded: scored.length, all: ideas.length });
    for (const line of ["originality", "usefulness"] as const) {
      const p = scored.map((i) => letterToPoints(i.score?.dimLetters[line] ?? "F")).sort((a, b) => a - b);
      const said = letterToPoints(t[line] ?? "F");
      // As many at or under it as at or over it.
      expect(p.filter((x) => x <= said + 0.2).length).toBeGreaterThanOrEqual(p.length / 2);
      expect(p.filter((x) => x >= said - 0.2).length).toBeGreaterThanOrEqual(p.length / 2);
    }
  });

  it("are not given under three graded ideas", () => {
    const state = world();
    const two = Object.values(state.ideas)
      .filter((i) => i.score && i.mergedInto === null)
      .slice(0, 2);
    expect(typicalOf(state, two)).toEqual({
      graded: 2,
      waiting: 0,
      all: 2,
      same: 0,
      originality: null,
      usefulness: null,
    });
  });

  it("count a round that waits for ratings, and tell nothing of it", () => {
    const state = world();
    const ideas = ideasBy(state, { agentId: someone(state) }).filter((i) => i.mergedInto === null);
    for (const r of Object.values(state.rounds)) r.gradesHidden = true;
    // One that nobody graded has no grade to wait for: "2 more to rate" named one that can't be rated.
    const scored = ideas.filter((i) => i.score).length;
    expect(scored).toBeLessThan(ideas.length);
    expect(typicalOf(state, ideas)).toEqual({
      graded: 0,
      waiting: scored,
      all: ideas.length,
      same: 0,
      originality: null,
      usefulness: null,
    });
  });

  it("say that an idea was the same as another's, not that there was none", () => {
    const state = world();
    const [one, two] = Object.values(state.ideas).filter((i) => i.mergedInto === null);
    if (!one || !two) throw new Error("no ideas");
    expect(noneOf(typicalOf(state, []))).toBe(S.body.noIdeasBy);
    one.mergedInto = two.id;
    expect(typicalOf(state, [one])).toMatchObject({ all: 0, same: 1 });
    expect(noneOf(typicalOf(state, [one]))).toBe(S.body.onlySame(1));
  });

  it("never mix practice ideas into a real AI's", () => {
    const state = world();
    const real = Object.values(state.towers).find((t) => t.policy !== "mock");
    if (real) for (const i of ideasBy(state, { towerId: real.id })) expect(i.mock).toBe(false);
    const practice = Object.values(state.towers).find((t) => t.policy === "mock");
    if (practice) for (const i of ideasBy(state, { towerId: practice.id })) expect(i.mock).toBe(true);
  });
});

describe("sorting people by a grade", () => {
  const who = (name: string, originality: string | null) =>
    ({ name, typical: { graded: 3, all: 3, originality, usefulness: "C" } }) as never;
  it("puts the best first and whoever has too few graded last, and leaves them be otherwise", () => {
    const people = [who("few", null), who("c", "C+"), who("a", "A-")] as Array<{
      name: string;
      typical: never;
    }>;
    expect(sortedBy(people, "originality").map((p) => p.name)).toEqual(["a", "c", "few"]);
    expect(sortedBy(people, null).map((p) => p.name)).toEqual(["few", "c", "a"]);
  });
});
