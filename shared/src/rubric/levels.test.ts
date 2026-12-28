import { describe, expect, it } from "vitest";
import { VOICE_GRADE_REASONS } from "../content/voices";
import { DIMENSIONS, type Letter } from "../grades";
import { initialState } from "../state";
import { lintUi } from "../style/linter";
import {
  BAND_ORDER,
  copiedReason,
  gradersAtLevel,
  LEVELS,
  LINE_NAMES,
  letterCounts,
  levelOf,
} from "./levels";
import { OFFICE_VOTE_RUBRIC } from "./office-vote";

/** Words that carry no claim of their own. */
const SMALL = new Set(
  "about also among away from have here into less more most only other over same some than that them then they this those though what when which with would your".split(
    " ",
  ),
);
/** Said another way than the rubric does, each checked by eye. */
const SAID_AS: Record<string, string> = {
  avoid: "avoid",
  eases: "ease",
  fixes: "fix",
  fits: "tied", // "Loosely fits" for "Loosely tied to the problem it names"
  misses: "address", // "Misses it" for "It does not address the problem"
  resistance: "resist",
  little: "only", // "Helps a little" for "would only ease it"
  helps: "ease",
  like: "common", // "Like many" for "Common": beside a C's "Ordinary" nobody could tell which was worse (decision 575)
};
const words = (text: string): string[] =>
  (text.toLowerCase().match(/[a-z]{4,}/g) ?? []).filter((w) => !SMALL.has(w));

const grade = (letter: Letter) => ({
  grades: Object.fromEntries(DIMENSIONS.map((d) => [d, { letter, reason: "r" }])) as never,
});

describe("what a letter means (decision 516)", () => {
  it("says each level in the rubric's own words", () => {
    for (const line of DIMENSIONS)
      for (const band of BAND_ORDER) {
        const { word, rest } = LEVELS[line][band];
        const anchor = OFFICE_VOTE_RUBRIC.P1[line].anchors[band].toLowerCase();
        const strange = words(`${word} ${rest}`).filter(
          (w) =>
            !anchor.includes(w) &&
            !anchor.includes(w.replace(/s$/, "")) &&
            !anchor.includes(SAID_AS[w] ?? "\n"),
        );
        expect(strange, `${line} ${band}: ${word}. ${rest} | ${anchor}`).toEqual([]);
      }
  });

  it("keeps the house style, and names no two levels of a line alike", () => {
    for (const line of DIMENSIONS) {
      const all = BAND_ORDER.map((b) => LEVELS[line][b]);
      expect(new Set(all.map((l) => l.word)).size).toBe(5);
      for (const { word, rest } of all) {
        expect(lintUi(word, "label").problems, word).toEqual([]);
        if (rest) expect(lintUi(rest, "body").problems, rest).toEqual([]);
      }
      expect(lintUi(LINE_NAMES[line], "label").problems).toEqual([]);
    }
    expect(levelOf("originality", "B-").word).toBe("Uncommon");
    expect(levelOf("usefulness", "A+").word).toBe("Clearly fixes it");
  });

  it("counts who chose the level shown, and says when nobody did", () => {
    expect(gradersAtLevel([grade("B+"), grade("B-"), grade("A")], "wow", "B")).toEqual({
      kind: "gave",
      count: 2,
      of: 3,
    });
    // An average of an A and a C is a B that neither gave.
    expect(gradersAtLevel([grade("A"), grade("C")], "wow", "B")).toEqual({ kind: "split", of: 2 });
    // Two kind graders evened out to a B: they weren't split.
    expect(gradersAtLevel([grade("A"), grade("A-")], "wow", "B+")).toEqual({ kind: "moved", of: 2 });
    expect(gradersAtLevel([], "wow", "B")).toBeNull();
  });

  it("counts a town's letters on real ideas, or on practice ones where there are no others", () => {
    const state = initialState();
    expect(letterCounts(state)).toBeNull();
    const add = (id: string, mock: boolean, letter: Letter, over: object = {}): void => {
      state.ideas[id] = {
        id,
        mock,
        roundId: "r1",
        mergedInto: null,
        score: { dimLetters: Object.fromEntries(DIMENSIONS.map((d) => [d, letter])) },
        ...over,
      } as never;
    };
    add("p", true, "A");
    expect(letterCounts(state)).toMatchObject({ ideas: 1, practice: true, leftOut: 0 });
    add("a", false, "B-");
    add("b", false, "B+");
    add("c", false, "F");
    add("merged", false, "A", { mergedInto: "a" });
    add("ungraded", false, "A", { score: null });
    const counts = letterCounts(state);
    // The practice idea is left out, and said to be.
    expect(counts).toMatchObject({ ideas: 3, practice: false, leftOut: 1 });
    expect(counts?.lines.originality).toEqual({ A: 0, B: 2, C: 0, D: 0, F: 1 });
    // A round that waits for the owner's ratings gives nothing away.
    state.rounds.r1 = { id: "r1", gradesHidden: true } as never;
    expect(letterCounts(state)).toBeNull();
  });

  it("knows a reason that is one of the prompt's own examples", () => {
    for (const example of VOICE_GRADE_REASONS) {
      expect(copiedReason(example.reason), example.reason).toBe(true);
      expect(copiedReason(` ${example.reason.toUpperCase().replace(/\.$/, "")} `)).toBe(true);
    }
    expect(copiedReason("One shelf and a till would do for a test this month.")).toBe(false);
    expect(copiedReason("")).toBe(false);
  });
});
