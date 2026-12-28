import { describe, expect, it } from "vitest";
import { LETTERS, type Letter, letterToPoints } from "../grades";
import type { WorldState } from "../state";
import { krippendorffAlpha } from "./agreement";
import { gradingOf, gradingPrecision, PRECISION_MIN_ROUNDS, RUBRIC_V2_FROM } from "./precision";

const letter = (i: number): Letter => LETTERS[Math.max(0, Math.min(LETTERS.length - 1, i))] as Letter;

/**
 * Rounds of `ideas` ideas, each graded by graders g0..g{n-1}; grader k gives the idea's true level
 * plus `offset(k)` letters (LETTERS runs best first, so +1 is a step harsher).
 */
function world(
  rounds: Array<{ jury: string; grading?: string | null; startedAt?: number }>,
  opts: {
    graders?: number;
    ideas?: number;
    offset?: (k: number) => number;
    noise?: (k: number, i: number) => number;
  } = {},
): WorldState {
  const graders = opts.graders ?? 4;
  const perRound = opts.ideas ?? 5;
  const state = {
    roundOrder: [] as string[],
    rounds: {} as Record<string, unknown>,
    ideas: {} as Record<string, unknown>,
  };
  rounds.forEach((r, n) => {
    const id = `round-${n + 1}`;
    state.roundOrder.push(id);
    state.rounds[id] = {
      id,
      number: n + 1,
      league: "real",
      grading: r.grading ?? null,
      startedAt: r.startedAt ?? RUBRIC_V2_FROM + n,
      jury: [{ judgeId: "j0", model: r.jury }],
      roster: Array.from({ length: graders - 1 }, (_, k) => ({ agentId: `g${k + 1}`, model: "qwen" })),
    };
    for (let i = 0; i < perRound; i++) {
      const level = 1 + ((i * 3 + n) % 9);
      state.ideas[`${id}-i${i}`] = {
        id: `${id}-i${i}`,
        roundId: id,
        mergedInto: null,
        grades: Array.from({ length: graders }, (_, k) => {
          const l = letter(level + (opts.offset?.(k) ?? 0) + (opts.noise?.(k, i + n) ?? 0));
          const line = { letter: l, reason: "" };
          return {
            graderId: k === 0 ? "j0" : `g${k}`,
            graderKind: k === 0 ? "jury" : "peer",
            grades: { originality: line, usefulness: line, doability: line, wow: line },
          };
        }),
      };
    }
  });
  return state as unknown as WorldState;
}

describe("the graders' precision, pooled over rounds (research 72)", () => {
  it("gives the figures of the plain calculation, by running totals", () => {
    const w = world(
      Array.from({ length: 7 }, () => ({ jury: "gemma" })),
      { graders: 6, ideas: 5, offset: (k) => k % 3, noise: (k, i) => ((k * 7 + i * 5) % 4) - 1 },
    );
    const [stretch] = gradingPrecision(w, "real");
    // The definition, by hand: a list per idea, z-scores per grader, and each round left out in turn.
    const plain = (without: string | null, scaled: boolean): number => {
      const cells = Object.values(w.ideas)
        .filter((i) => i.roundId !== without)
        .flatMap((i) =>
          i.grades.map((g) => ({ idea: i.id, by: g.graderId, v: letterToPoints(g.grades.wow.letter) })),
        );
      const z = (c: (typeof cells)[number]): number => {
        const own = cells.filter((x) => x.by === c.by).map((x) => x.v);
        const mean = own.reduce((s, v) => s + v, 0) / own.length;
        return (c.v - mean) / Math.sqrt(own.reduce((s, v) => s + (v - mean) ** 2, 0) / (own.length - 1));
      };
      const ideas = [...new Set(cells.map((c) => c.idea))];
      return krippendorffAlpha(
        ideas.map((id) => cells.filter((c) => c.idea === id).map((c) => (scaled ? z(c) : c.v))),
      ) as number;
    };
    for (const scaled of [false, true]) {
      const got = (scaled ? stretch?.leniencyOut : stretch?.raw)?.wow;
      expect(got?.alpha).toBeCloseTo(plain(null, scaled), 9);
      const out = w.roundOrder.map((r) => plain(r, scaled));
      const mean = out.reduce((s, a) => s + a, 0) / out.length;
      const se = Math.sqrt(((out.length - 1) / out.length) * out.reduce((s, a) => s + (a - mean) ** 2, 0));
      expect(got?.low).toBeCloseTo(plain(null, scaled) - 1.645 * se, 9);
    }
  });

  it("reads leniency as disagreement raw, and takes it out when each grader is scaled", () => {
    const [stretch] = gradingPrecision(
      world(
        Array.from({ length: 4 }, () => ({ jury: "gemma" })),
        { offset: (k) => k * 2 },
      ),
      "real",
    );
    expect(stretch?.rounds).toBe(4);
    expect(stretch?.ideas).toBe(20);
    expect(stretch?.graders).toBe(4);
    const raw = stretch?.raw.originality.alpha as number;
    const out = stretch?.leniencyOut.originality.alpha as number;
    expect(out).toBeGreaterThan(0.95);
    expect(raw).toBeLessThan(out);
  });

  it("splits where the jury's model or the rubric changed, newest stretch first", () => {
    const stretches = gradingPrecision(
      world([
        { jury: "gemma", startedAt: RUBRIC_V2_FROM - 1000 },
        { jury: "gemma" },
        { jury: "gemma" },
        { jury: "llama" },
        { jury: "llama", grading: "grade@5" },
      ]),
      "real",
    );
    expect(stretches.map((s) => [s.grading, s.jury.join(), s.firstRound, s.lastRound])).toEqual([
      ["grade@5", "llama", 5, 5],
      ["grade@4", "llama", 4, 4],
      ["grade@4", "gemma", 2, 3],
      ["before rubric-v2", "gemma", 1, 1],
    ]);
  });

  it("gives a jackknife range over rounds only from the floor up, around the pooled figure", () => {
    const noisy = { noise: (k: number, i: number) => ((k * 5 + i * 7) % 3) - 1 };
    const few = gradingPrecision(
      world(
        Array.from({ length: PRECISION_MIN_ROUNDS - 1 }, () => ({ jury: "gemma" })),
        noisy,
      ),
      "real",
    )[0];
    expect(few?.raw.wow.alpha).not.toBeNull();
    expect(few?.raw.wow.low).toBeNull();
    const enough = gradingPrecision(
      world(
        Array.from({ length: 6 }, () => ({ jury: "gemma" })),
        noisy,
      ),
      "real",
    )[0];
    const wow = enough?.raw.wow as { alpha: number; low: number; high: number };
    expect(wow.low).toBeLessThanOrEqual(wow.alpha);
    expect(wow.high).toBeGreaterThanOrEqual(wow.alpha);
    expect(wow.high - wow.low).toBeGreaterThan(0);
  });

  it("dates a round's rubric when it wasn't recorded", () => {
    expect(gradingOf({ grading: null, startedAt: RUBRIC_V2_FROM + 1 })).toBe("grade@4");
    expect(gradingOf({ grading: null, startedAt: RUBRIC_V2_FROM - 1 })).toBe("before rubric-v2");
    expect(gradingOf({ grading: "grade@5", startedAt: 0 })).toBe("grade@5");
  });

  it("doesn't split a stretch at a round that graded nothing (the code review of decision 365)", () => {
    const w = world([
      { jury: "gemma" },
      { jury: "gemma" },
      { jury: "other" },
      { jury: "gemma" },
      { jury: "gemma" },
    ]);
    for (const [id, idea] of Object.entries(w.ideas)) if (id.startsWith("round-3-")) idea.grades = [];
    const stretches = gradingPrecision(w, "real");
    expect(stretches.map((s) => [s.firstRound, s.lastRound, s.rounds])).toEqual([[1, 5, 4]]);
  });

  it("leaves the other league out", () => {
    expect(gradingPrecision(world([{ jury: "gemma" }]), "mock")).toEqual([]);
  });
});
