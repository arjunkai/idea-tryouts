import { DIMENSIONS, type Dimension, letterToPoints } from "../grades";
import { type Rng, rngFromString } from "../rng";
import type { WorldState } from "../state";

/**
 * How far the office vote's graders agree, per round (decision 207; research 47, section 6.4).
 *
 * Two measures:
 * - **Krippendorff's alpha**, interval metric, per line: 1 is full agreement, 0 what chance gives,
 *   below 0 worse than chance. It allows graders who left an idea out.
 * - **Halves**: the graders split in two at random, each half's mean ranks every pair of ideas,
 *   and the share of pairs both halves put the same way round, over many splits. This is what Si
 *   et al. (2024) measured for expert reviewers of research ideas: 56.1%, where chance is 50%. It
 *   is read against that ceiling: a panel of models far above it is more likely agreeing on
 *   something other than the idea (length, wording) than seeing better than experts.
 */

/** Krippendorff's alpha with the interval metric. Units are ideas, each a list of the values given. */
export function krippendorffAlpha(units: ReadonlyArray<ReadonlyArray<number>>): number | null {
  const pairable = units.filter((u) => u.length >= 2);
  const n = pairable.reduce((s, u) => s + u.length, 0);
  if (pairable.length < 2 || n < 3) return null;
  // Over ordered pairs within a unit: sum (vi - vj)^2 = 2 (m sum v^2 - (sum v)^2).
  const spread = (values: readonly number[]): number => {
    const sum = values.reduce((s, v) => s + v, 0);
    const sumSq = values.reduce((s, v) => s + v * v, 0);
    return 2 * (values.length * sumSq - sum * sum);
  };
  const observed = pairable.reduce((s, u) => s + spread(u) / (u.length - 1), 0) / n;
  const expected = spread(pairable.flat()) / (n * (n - 1));
  if (expected <= 1e-12) return null;
  return 1 - observed / expected;
}

export interface GradeCell {
  ideaId: string;
  graderId: string;
  value: number;
}

/**
 * The share of pairs of ideas two random halves of the graders rank the same way round, as Si et
 * al. (2024) measured it. Pairs either half ties, or an idea a half did not grade, are left out.
 */
export function splitHalfAgreement(
  cells: readonly GradeCell[],
  rng: Rng,
  splits = 200,
): { agreement: number; pairs: number } | null {
  const graders = [...new Set(cells.map((c) => c.graderId))].sort();
  const ideas = [...new Set(cells.map((c) => c.ideaId))].sort();
  if (graders.length < 2 || ideas.length < 2) return null;
  let agreed = 0;
  let compared = 0;
  let pairsSeen = 0;
  for (let s = 0; s < splits; s++) {
    const order = rng.shuffle(graders);
    const half = new Set(order.slice(0, Math.floor(order.length / 2)));
    const means = new Map<string, { a: number[]; b: number[] }>();
    for (const c of cells) {
      const m = means.get(c.ideaId) ?? { a: [], b: [] };
      (half.has(c.graderId) ? m.a : m.b).push(c.value);
      means.set(c.ideaId, m);
    }
    const avg = (xs: number[]): number | null =>
      xs.length > 0 ? xs.reduce((x, y) => x + y, 0) / xs.length : null;
    let pairsThisSplit = 0;
    for (let i = 0; i < ideas.length; i++) {
      for (let j = i + 1; j < ideas.length; j++) {
        const x = means.get(ideas[i] as string);
        const y = means.get(ideas[j] as string);
        const ax = avg(x?.a ?? []);
        const ay = avg(y?.a ?? []);
        const bx = avg(x?.b ?? []);
        const by = avg(y?.b ?? []);
        if (ax === null || ay === null || bx === null || by === null) continue;
        // A tie to within rounding is a tie: sums of the same letters differ in their last digit.
        if (Math.abs(ax - ay) < 1e-9 || Math.abs(bx - by) < 1e-9) continue;
        const a = Math.sign(ax - ay);
        const b = Math.sign(bx - by);
        compared += 1;
        pairsThisSplit += 1;
        if (a === b) agreed += 1;
      }
    }
    pairsSeen = Math.max(pairsSeen, pairsThisSplit);
  }
  if (compared === 0) return null;
  return { agreement: agreed / compared, pairs: pairsSeen };
}

/** Fewer pairs than this (five ideas make ten) is no figure: "28% of 1 pair" was on a page. */
export const HALVES_FEWEST_PAIRS = 10;

/** What experts reached between halves of reviewers in Si et al. (2024); chance is 50%. */
export const HUMAN_HALVES_CEILING = 0.561;

export interface RoundAgreement {
  roundId: string;
  round: number;
  league: "mock" | "real";
  ideas: number;
  graders: number;
  /** Alpha per line; null where too few grades or no spread. */
  alpha: Record<Dimension, number | null>;
  /** Halves' agreement on the mean of the four lines, the order the office vote ranks in. */
  halves: { agreement: number; pairs: number } | null;
}

/** Agreement among the office vote's graders (peers and jury) on one round's ideas. */
export function roundAgreement(state: WorldState, roundId: string, rng: Rng): RoundAgreement | null {
  const round = state.rounds[roundId];
  if (!round) return null;
  const ideas = Object.values(state.ideas).filter(
    (i) => i.roundId === roundId && i.mergedInto === null && i.grades.length > 0,
  );
  if (ideas.length === 0) return null;
  const graders = new Set(ideas.flatMap((i) => i.grades.map((g) => g.graderId)));
  const alpha = {} as Record<Dimension, number | null>;
  for (const d of DIMENSIONS)
    alpha[d] = krippendorffAlpha(ideas.map((i) => i.grades.map((g) => letterToPoints(g.grades[d].letter))));
  const cells: GradeCell[] = ideas.flatMap((i) =>
    i.grades.map((g) => ({
      ideaId: i.id,
      graderId: g.graderId,
      value: DIMENSIONS.reduce((s, d) => s + letterToPoints(g.grades[d].letter), 0) / DIMENSIONS.length,
    })),
  );
  return {
    roundId,
    round: round.number,
    league: round.league,
    ideas: ideas.length,
    graders: graders.size,
    alpha,
    halves: splitHalfAgreement(cells, rng),
  };
}

/** Rounds the Lab works agreement out for: enough for a trend, few enough to stay quick. */
export const AGREEMENT_ROUNDS = 12;

/**
 * Agreement for a league's latest rounds, oldest first. Worked out only where it is shown (the
 * Grader lab), not with the rest of the grading health, which the town and the server also read.
 */
export function gradingAgreement(state: WorldState, league: "mock" | "real"): RoundAgreement[] {
  return state.roundOrder
    .filter((id) => state.rounds[id]?.league === league)
    .slice(-AGREEMENT_ROUNDS)
    .map((id) => roundAgreement(state, id, rngFromString(`agreement|${id}`)))
    .filter((a): a is RoundAgreement => a !== null);
}
