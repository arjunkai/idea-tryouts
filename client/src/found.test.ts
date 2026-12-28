import { type AppEvent, type IdeaState, reduceEvents, type WorldState } from "@agent-city/shared";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import seasonOne from "../../fixtures/events/season-one.jsonl?raw";
import { CheckRows } from "./components/findings";
import { type Found, madeOf, settledBy } from "./found";
import { S } from "./strings";

const season = (): WorldState =>
  reduceEvents(
    seasonOne
      .split("\n")
      .filter((l) => l.trim() !== "")
      .map((l) => JSON.parse(l) as AppEvent),
  );
/** A graded idea of the town, argued against and changed for it. */
function changed(state: WorldState): IdeaState {
  const idea = Object.values(state.ideas).find((i) => i.critiques.length > 0 && i.score) as IdeaState;
  idea.revision = {
    ...(idea.revision as object),
    changes: [{ change: "It asks one insurer first.", answers: "C1" }],
    rejected: [],
    reverted: false,
  } as never;
  return idea;
}

describe("how an idea was made (decision 622)", () => {
  it("tells what was argued against the first draft and what was changed for it, in that order", () => {
    const state = season();
    const idea = changed(state);
    idea.original = { ...idea.current, oneLiner: "Something else entirely at first." };
    const names = madeOf(state, idea, false).map((r) => r.name);
    const at = names.indexOf(S.labels.firstDraft);
    expect(at).toBeGreaterThanOrEqual(0);
    expect(names[at + 1]).toMatch(/argued against$/);
    expect(names[at + 2]).toMatch(/then changed it$/);
    // Before the owner's answer nothing that speaks against it shows.
    expect(madeOf(state, idea, true).map((r) => r.name)).not.toContain(names[at + 1]);
  });

  it("leaves an objection the idea was not changed for where it stands, under the idea", () => {
    const state = season();
    const idea = changed(state);
    expect(settledBy(idea)).toBe(true);
    idea.revision = { ...(idea.revision as object), reverted: true } as never;
    expect(settledBy(idea)).toBe(false);
    expect(madeOf(state, idea, false).some((r) => /argued against/.test(r.name))).toBe(false);
  });

  it("shows what the first draft did where only that was changed", () => {
    const state = season();
    const idea = changed(state);
    idea.original = { ...idea.current, howItWorks: "It charged before anybody had agreed." };
    const row = madeOf(state, idea, false).find((r) => r.name === S.labels.firstDraft);
    expect(row?.text).toBe("It charged before anybody had agreed.");
    idea.original = { ...idea.current };
    expect(madeOf(state, idea, false).some((r) => r.name === S.labels.firstDraft)).toBe(false);
  });

  it("tells what was dealt by chance only where something of it is left", () => {
    const state = season();
    const idea = Object.values(state.ideas).find((i) => i.seeds.length > 0) as IdeaState;
    idea.seeds = [{ kind: "field", text: "narrowboat lock keepers" }] as never;
    const has = (): boolean => madeOf(state, idea, false).some((r) => r.name === S.labels.dealt);
    expect(has()).toBe(false);
    idea.current = { ...idea.current, whoFor: "Two narrowboat lock keepers on one canal." };
    expect(has()).toBe(true);
  });
});

describe("what the checks found (decision 622)", () => {
  const found = (over: Partial<Found> = {}): Found => ({
    doubts: null,
    test: null,
    no: [{ who: "Emma, 35", said: "I have one already." }],
    yes: null,
    by: "Qwen",
    takes: null,
    past: { n: 2200, close: false, near: [{ name: "Remy", what: "Calls clinics.", from: "Y Combinator" }] },
    ...over,
  });
  const draw = (f: Found): string => renderToStaticMarkup(createElement(CheckRows, { found: f }));

  it("names a past launch only where it is close", () => {
    expect(draw(found())).not.toContain("Remy");
    expect(draw(found())).toContain(S.body.nonePast("2,200"));
    const near = found({ past: { n: 2200, close: true, near: [{ name: "Remy", what: "", from: "" }] } });
    expect(draw(near)).toContain("Remy");
  });

  it("says that the customers are made up before their words, whoever answered", () => {
    for (const f of [found(), found({ yes: "I would buy it." }), found({ no: [], yes: "I would buy it." })]) {
      const page = draw(f).toLowerCase();
      expect(page.indexOf("made-up customer")).toBeGreaterThanOrEqual(0);
      const words = Math.max(page.indexOf("i have one already"), page.indexOf("i would buy it"));
      expect(page.indexOf("made-up customer")).toBeLessThan(words);
      expect(page.split(S.body.madeUpBy("Qwen").toLowerCase()).length).toBe(2);
    }
  });
});
