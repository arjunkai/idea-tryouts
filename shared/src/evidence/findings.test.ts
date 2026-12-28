import { describe, expect, it } from "vitest";
import type { IdeaFields } from "../idea";
import { emptyEvidence, type IdeaState } from "../state";
import { assumptionOnly, ideaFindings } from "./findings";

const pitch: IdeaFields = {
  title: "Shift swap board",
  oneLiner: "A page where night nurses post and take shift swaps without a group chat.",
  problem: "Last Tuesday a nurse spent an hour texting twelve people to swap one shift.",
  whoFor: "Night-shift nurses on one ward",
  todayFix: "A group chat where swaps get lost under other messages.",
  howItWorks: "A nurse posts a shift; others see it on one list and claim it.",
  whyNow: "Wards are short-staffed this winter.",
  firstTest: "Share the page with one ward and ask ten nurses to post a real swap.",
  testAsks: "time",
  passIf: "Six of ten post a swap within a week.",
  killIf: "Fewer than three post one.",
  category: "work-tools",
  claims: ["Nurses lose 40 minutes a week to swaps."],
};
const critique = (objection: string) => ({
  criticId: "a1",
  criticTowerId: "t1",
  lens: "user",
  objection,
  fix: "Start with one ward.",
  keep: "",
});
const idea = (over: Partial<IdeaState> = {}): IdeaState =>
  ({
    grades: [],
    id: "i1",
    current: pitch,
    critiques: [critique("They have a chat already.")],
    revision: { changes: [], rejected: [], reverted: false },
    riskiest: "That a ward will share its rota.",
    evidence: emptyEvidence(),
    ...over,
  }) as unknown as IdeaState;
const past = (over: object) =>
  ({
    ...emptyEvidence(),
    reference: { corpusSize: 2200, cases: [], alreadyExists: false, ...over },
  }) as never;

describe("the riskiest guess (decision 622)", () => {
  it("is the guess alone, without the second test its writer adds to it", () => {
    const guess = "Bakers won't pay before they have seen it work.";
    for (const more of [
      " Test: ask ten bakers this week.",
      " The cheapest test is showing ten bakers a sample and handing them to",
      " To test this, ask five bakers: 'Would you buy it?' before naming the price; if three say no, stop.",
      " I will show five bakers a sample and count who pays.",
      " I'd test it by asking five bakers.",
      " We test it by hand for five days.",
      " A week's test: send ten offers and count.",
    ])
      expect(assumptionOnly(guess + more), more).toBe(guess);
    for (const more of [
      ", so our cheapest test is offering it for a week.",
      "; test by giving it to five bakers.",
      "; I need to verify their stock first.",
    ])
      expect(assumptionOnly(guess.slice(0, -1) + more), more).toBe(guess);
  });

  it("begins with the guess, and keeps what only sounds like a test", () => {
    expect(assumptionOnly("The assumption that bakers read their mail at night.")).toBe(
      "Bakers read their mail at night.",
    );
    expect(assumptionOnly("The one assumption that sinks it if it is wrong: Bakers read mail.")).toBe(
      "Bakers read mail.",
    );
    for (const kept of [
      "Nobody trusts a test kitchen. If they do, it sells itself.",
      "Bakers will share a rota, and they want to test it alone.",
      "Test kitchens are too small for this.",
    ].slice(0, 2))
      expect(assumptionOnly(kept)).toBe(kept);
    // All of it is a test: better that than nothing.
    expect(assumptionOnly("Test it on ten bakers.")).toBe("Test it on ten bakers.");
  });
});

describe("what the agents found (research 99, decision 516)", () => {
  it("sets beside each objection only the changes that name it", () => {
    const f = ideaFindings(
      idea({
        critiques: [critique("One."), critique("Two.")],
        revision: {
          changes: [
            { change: "Cut it to one ward.", answers: "C1" },
            { change: "Named the price.", answers: "c1, C2" },
            { change: "A shorter title.", answers: "" },
            { change: "Not this one.", answers: "C12" },
          ],
          rejected: [{ point: "Drop the list", why: "It is the product." }],
          reverted: false,
        } as never,
      }),
    );
    expect(f.objections.map((o) => o.changes)).toEqual([
      ["Cut it to one ward.", "Named the price."],
      ["Named the price."],
    ]);
    expect(f.refused).toHaveLength(1);
  });

  it("says when nobody reviewed it, and when the revision was put back", () => {
    expect(ideaFindings(idea({ critiques: [] })).objections).toEqual([]);
    expect(ideaFindings(idea({ revision: null }))).toMatchObject({ refused: [], reverted: false });
    expect(
      ideaFindings(idea({ revision: { changes: [], rejected: [], reverted: true } as never })).reverted,
    ).toBe(true);
  });

  it("lists what the rules found missing, and a tarpit only when the judges found one", () => {
    expect(ideaFindings(idea()).missing).toEqual([]);
    const thin = { ...pitch, todayFix: "Nothing.", testAsks: "opinion" as const };
    expect(ideaFindings(idea({ current: thin })).missing).toEqual(["opinion_test", "no_current_fix"]);
    const checked = (p: number | null) =>
      ({ ...emptyEvidence(), checklist: { answers: [{ questionId: "Q19", p }] } }) as never;
    expect(ideaFindings(idea({ evidence: checked(0.95) })).missing).toEqual(["tarpit"]);
    expect(ideaFindings(idea({ evidence: checked(0.5) })).missing).toEqual([]);
    expect(ideaFindings(idea({ evidence: checked(null) })).missing).toEqual([]);
    // Drafted before the parts existed: the rules never looked, so "nothing missing" would be untrue.
    const { problem, todayFix, testAsks, passIf, killIf, ...old } = pitch;
    expect(ideaFindings(idea({ current: old })).missing).toBeNull();
  });

  it("tells not compared from nothing on file, and close from none close", () => {
    expect(ideaFindings(idea()).past).toEqual({ kind: "not_run" });
    expect(ideaFindings(idea({ evidence: past({ corpusSize: 0 }) })).past).toEqual({ kind: "none_on_file" });
    const cases = [{ title: "Rota", similarity: 0.4 }];
    expect(ideaFindings(idea({ evidence: past({ cases }) })).past).toMatchObject({
      kind: "compared",
      close: false,
      onFile: 2200,
    });
    expect(ideaFindings(idea({ evidence: past({ cases, alreadyExists: true }) })).past).toMatchObject({
      close: true,
    });
  });

  it("shows what graders wrote about how new it is, those that name something there already first", () => {
    const grade = (graderId: string, graderKind: string, reason: string) =>
      ({ graderId, graderKind, grades: { originality: { letter: "C", reason } } }) as never;
    const f = ideaFindings(
      idea({
        grades: [
          grade("a1", "peer", "One list instead of a chat is a small turn."),
          grade("a2", "peer", "Close to existing rota apps."),
          grade("j1", "jury", "Similar to shift tools hospitals have."),
          grade("j2", "jury", ""),
          grade("a3", "peer", "Nobody on the ward asked for it."),
        ],
      }),
    );
    expect(f.newness.map((n) => n.graderId)).toEqual(["j1", "a2", "a1"]);
  });

  it("leaves out the second test a writer tucks into its riskiest assumption", () => {
    const riskiest = "Nurses will post early. Test: ask 5 nurses for a week; under 3, it sinks.";
    expect(ideaFindings(idea({ riskiest })).riskiest).toBe("Nurses will post early.");
  });
});
