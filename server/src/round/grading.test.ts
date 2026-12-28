import {
  ANCHORS,
  CALIBRATION_EXAMPLES,
  DIMENSIONS,
  rngFromString,
  VOICE_GRADE_REASONS,
} from "@agent-city/shared";
import { describe, expect, it } from "vitest";
import { juryGradePrompt, OWN_REASONS, peerGradePrompt } from "../prompts";
import { gradeLineByLine, gradesOneLinePerCall, intoCalls, keptOffRewritten } from "./grading";
import { heldoutGradePrompt } from "./heldout";

const items = [{ key: "XA1", idea: ANCHORS[0]?.idea ?? CALIBRATION_EXAMPLES[0]!.idea }];

describe("how many ideas go in a call (decision 560)", () => {
  it("is the round's batch, or a judge's own smaller one spread evenly", () => {
    const sizes = (n: number, batch: number, most?: number): number[] => {
      const ideas = Array.from({ length: n }, (_, i) => i);
      const calls = intoCalls(ideas, batch, most);
      expect(calls.flat()).toEqual(ideas);
      return calls.map((c) => c.length);
    };
    expect(sizes(19, 10)).toEqual([10, 9]);
    expect(sizes(19, 3, 4)).toEqual([3, 3, 3, 3, 3, 3, 1]);
    expect(sizes(19, 10, 4)).toEqual([4, 4, 4, 4, 3]);
    // Not 4, 4, 4 and one by itself.
    expect(sizes(13, 10, 4)).toEqual([4, 3, 3, 3]);
    expect(sizes(2, 10, 4)).toEqual([2]);
    expect(sizes(0, 10, 4)).toEqual([]);
  });
});

describe("how the jury grades (decision 207)", () => {
  it("puts the four lines back together from one call per line", async () => {
    const asked: string[] = [];
    const graded = await gradeLineByLine(
      ["wow", "originality", "usefulness", "doability"],
      ["X1", "X2"],
      async (line) => {
        asked.push(line);
        return {
          X1: { reason: `${line} for X1`, letter: "B" },
          X2: { reason: `${line} for X2`, letter: "C" },
        };
      },
    );
    expect(asked).toEqual(["wow", "originality", "usefulness", "doability"]);
    expect(graded?.X1?.originality).toEqual({ reason: "originality for X1", letter: "B" });
    expect(graded?.X2?.wow?.letter).toBe("C");
  });

  it("counts the batch as not graded when a line failed or left an idea out", async () => {
    expect(
      await gradeLineByLine(["wow", "originality"], ["X1"], async (line) =>
        line === "wow" ? null : { X1: { reason: "r", letter: "B" } },
      ),
    ).toBeNull();
    expect(
      await gradeLineByLine(["wow"], ["X1", "X2"], async () => ({ X1: { reason: "r", letter: "B" } })),
    ).toBeNull();
  });

  it("splits only a jury judge on a real model", () => {
    expect(gradesOneLinePerCall({ kind: "jury", providerId: "ollama" }, true)).toBe(true);
    expect(gradesOneLinePerCall({ kind: "jury", providerId: "ollama" }, false)).toBe(false);
    expect(gradesOneLinePerCall({ kind: "jury", providerId: "mock" }, true)).toBe(false);
    expect(gradesOneLinePerCall({ kind: "peer", providerId: "claude-cli" }, true)).toBe(false);
    expect(gradesOneLinePerCall({ kind: "heldout", providerId: "gemini" }, true)).toBe(false);
  });

  it("keeps a grader off the ideas its family rewrote only when the rewrites are mixed", () => {
    const ideas = [
      { id: "a", by: "gemma", author: "anthropic" },
      { id: "b", by: "qwen", author: "anthropic" },
      { id: "c", by: null, author: "anthropic" },
    ];
    const by = (i: { by: string | null }) => i.by;
    const author = (i: { author: string }) => i.author;
    expect(keptOffRewritten(ideas, "gemma", by, author).map((i) => i.id)).toEqual(["b", "c"]);
    // Gemma rewrote every idea of a local round: it keeps them all, since any lift is shared.
    const allGemma = ideas.map((i) => ({ ...i, by: "gemma" }));
    expect(keptOffRewritten(allGemma, "gemma", by, author)).toHaveLength(3);
    expect(keptOffRewritten(ideas, "anthropic", by, author)).toHaveLength(3);
  });

  it("does not keep each judge off the other family's ideas in a two-family round (review)", () => {
    // Qwen writes x, Gemma writes y; each family's ideas are rewritten by the other.
    const ideas = [
      { id: "x1", by: "gemma", author: "qwen" },
      { id: "x2", by: "gemma", author: "qwen" },
      { id: "y1", by: "qwen", author: "gemma" },
    ];
    const by = (i: { by: string | null }) => i.by;
    const author = (i: { author: string }) => i.author;
    // The Gemma judge rewrote every idea it grades from another family: it keeps them all.
    expect(keptOffRewritten(ideas, "gemma", by, author)).toHaveLength(3);
    expect(keptOffRewritten(ideas, "qwen", by, author)).toHaveLength(3);
  });

  it("shows the jury the calibration examples in the lines it grades, and nobody else", () => {
    const rng = () => rngFromString("prompt");
    const all = juryGradePrompt("P1", DIMENSIONS, items, rng(), "gemma");
    for (const example of CALIBRATION_EXAMPLES) expect(all.system).toContain(example.idea.title);
    expect(all.system).toContain(`So ${CALIBRATION_EXAMPLES[0]?.grades.wow.letter}.`);
    const one = juryGradePrompt("P1", ["usefulness"], items, rng(), "gemma");
    expect(one.system).toContain("Grade only usefulness here");
    expect(one.system).toContain("Usefulness: ");
    expect(one.system).not.toContain("Originality:");
    expect(one.system).not.toMatch(/four lines/);
    expect(one.prompt).toContain("give usefulness, in that order");
    // Peers write ideas too, and held-out judges are the fixed yardstick: neither sees them.
    const persona = {
      profile: { name: "Ann", traits: [], angle: "", bio: "" },
      towerName: "T",
      family: "qwen",
    } as never;
    expect(peerGradePrompt(persona, "P1", DIMENSIONS, items, rng()).system).not.toContain(
      "Three ideas graded before",
    );
    expect(heldoutGradePrompt(DIMENSIONS, items, rng(), "gemma").system).not.toContain(
      "Three ideas graded before",
    );
    // The measure's older versions have no examples.
    expect(juryGradePrompt("P1", DIMENSIONS, items, rng(), "gemma", "grade@3").system).not.toContain(
      "Three ideas graded before",
    );
  });

  it("grade@5 says what grade@4 says, the judge and the batch first, so a judge's four line calls open alike (decision 300)", () => {
    const rng = () => rngFromString("prompt");
    const words = (p: { system: string; prompt: string }): string[] =>
      `${p.system}\n${p.prompt}`.split(/\s+/).filter(Boolean).sort();
    const opening = (line: (typeof DIMENSIONS)[number]) => {
      const p = juryGradePrompt("P1", [line], items, rng(), "gemma", "grade@5");
      expect(words(p)).toEqual(words(juryGradePrompt("P1", [line], items, rng(), "gemma", "grade@4")));
      return `${p.system}\n${p.prompt.slice(0, p.prompt.indexOf("The grading guide:"))}`;
    };
    const first = opening("originality");
    expect(first).toContain("[[ idea ");
    for (const line of DIMENSIONS) expect(opening(line)).toBe(first);
  });

  it("shows no grader who counts a sample reason to hand back (decision 528)", () => {
    const rng = () => rngFromString("prompt");
    const persona = {
      profile: { name: "Ann", traits: [], angle: "", bio: "" },
      towerName: "T",
      family: "qwen",
    } as never;
    const inUse = [
      peerGradePrompt(persona, "P1", DIMENSIONS, items, rng()),
      juryGradePrompt("P1", DIMENSIONS, items, rng(), "gemma"),
      ...DIMENSIONS.map((d) => juryGradePrompt("P1", [d], items, rng(), "gemma")),
    ];
    for (const p of inUse) {
      const all = `${p.system}\n${p.prompt}`;
      for (const sample of VOICE_GRADE_REASONS) expect(all).not.toContain(sample.reason);
      expect(all).toContain(OWN_REASONS);
    }
    // But for its samples it is what the jury had before, so a measure of the older form still can be made.
    expect(juryGradePrompt("P1", ["wow"], items, rng(), "gemma", "grade@4").prompt).toContain(
      "Reasons in the register",
    );
    expect(juryGradePrompt("P1", ["wow"], items, rng(), "gemma", "grade@6").system).toBe(
      juryGradePrompt("P1", ["wow"], items, rng(), "gemma", "grade@4").system,
    );
  });

  it("asks wow against the batch, and the held-out judges keep their own rules", () => {
    const rng = () => rngFromString("prompt");
    expect(juryGradePrompt("P2", ["wow"], items, rng(), "gemma").system).toContain(
      "Judge wow against the other ideas in this batch.",
    );
    expect(heldoutGradePrompt(DIMENSIONS, items, rng(), "gemma").system).not.toContain(
      "against the other ideas",
    );
  });
});
