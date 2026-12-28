import { DIMENSIONS, type Dimension, letterToPoints } from "../grades";
import type { RoundState, WorldState } from "../state";

/**
 * How closely the office vote's graders agree, pooled over rounds (research 72, recommendation 6).
 *
 * One round's 4 to 8 ideas are too few for an agreement figure to mean anything (Hughes, arXiv
 * 2210.13265), so every idea of a stretch of rounds is pooled, one Krippendorff's alpha (interval
 * metric) per line. A stretch ends where the rubric or the jury's models changed, since alpha
 * describes one set of graders on one kind of item. A grader is its id and model, so an agent who
 * moved to another model counts as another grader. Two figures per line:
 *
 * - **raw**: the letters as given, so a lenient grader and a harsh one disagree (absolute
 *   agreement);
 * - **each grader's leniency taken out**: each grader's grades z-scored over the stretch first,
 *   which removes differences of level and so reads higher (research 72, statistics 4).
 *
 * The 90% range is a jackknife over rounds (each round left out in turn; ideas in a round share a
 * batch, so rounds are the unit), which covers better than a bootstrap in small samples (Hughes).
 * This is precision: how much the graders agree with one another. It says nothing about whether
 * their grades track anything outside the app (VIM 2.15; de Vet et al. 2006).
 */

/** Rounds the office vote moved to rubric-v2 (grade@3 for peers, grade@4 for the jury), 2026-12-16. */
export const RUBRIC_V2_FROM = Date.UTC(2026, 11, 16, 14, 18);

/** Fewer rounds than this and a stretch gets no range: a jackknife over two is no range at all. */
export const PRECISION_MIN_ROUNDS = 3;

export interface LinePrecision {
  alpha: number | null;
  low: number | null;
  high: number | null;
}

export interface PrecisionStretch {
  /** The rubric version, as recorded or dated ("grade@4", "before rubric-v2"). */
  grading: string;
  /** The jury's models, sorted; empty for a round with no jury. */
  jury: string[];
  firstRound: number;
  lastRound: number;
  rounds: number;
  ideas: number;
  graders: number;
  raw: Record<Dimension, LinePrecision>;
  leniencyOut: Record<Dimension, LinePrecision>;
}

interface Cell {
  round: string;
  idea: string;
  grader: string;
  values: Record<Dimension, number>;
}

/** The rubric a round was graded with: recorded from 2026-12-19, dated before that. */
export function gradingOf(round: Pick<RoundState, "grading" | "startedAt">): string {
  if (round.grading) return round.grading;
  return round.startedAt >= RUBRIC_V2_FROM ? "grade@4" : "before rubric-v2";
}

/**
 * A stretch's grades with every name turned into a number, for the jackknife: each figure is worked out
 * once for the stretch and once without each of its rounds, 8 lines over, so what is done per grade has
 * to be little. With names as keys and a copy of a list per grade, it took 77 seconds on a town of 2,300
 * ideas, with the page frozen all the while (the playtest of 2026-12-22).
 */
interface Indexed {
  unit: Int32Array;
  grader: Int32Array;
  round: Int32Array;
  units: number;
  graders: number;
  rounds: number;
}

function indexed(cells: readonly Cell[], rounds: readonly string[]): Indexed {
  const numbered = (names: readonly string[]): { at: Int32Array; count: number } => {
    const ids = new Map<string, number>();
    const at = new Int32Array(names.length);
    names.forEach((name, k) => {
      let id = ids.get(name);
      if (id === undefined) {
        id = ids.size;
        ids.set(name, id);
      }
      at[k] = id;
    });
    return { at, count: ids.size };
  };
  const unit = numbered(cells.map((c) => c.idea));
  const grader = numbered(cells.map((c) => c.grader));
  const roundAt = new Map(rounds.map((r, k) => [r, k]));
  return {
    unit: unit.at,
    units: unit.count,
    grader: grader.at,
    graders: grader.count,
    round: Int32Array.from(cells, (c) => roundAt.get(c.round) ?? -1),
    rounds: rounds.length,
  };
}

/**
 * Krippendorff's alpha (interval metric) of the grades `xs`, leaving out round `without` (-1: none), by
 * running totals: the same figure as `krippendorffAlpha` (tested against it). With `leniencyOut` each
 * grader's grades are z-scored over the grades counted; a grader with one grade, or all alike, can't be
 * scaled and is left out.
 */
function alphaWithout(ix: Indexed, xs: Float64Array, without: number, leniencyOut: boolean): number | null {
  const n = xs.length;
  const mean = new Float64Array(ix.graders);
  const sd = new Float64Array(ix.graders);
  if (leniencyOut) {
    const count = new Int32Array(ix.graders);
    for (let k = 0; k < n; k++) {
      if (ix.round[k] === without) continue;
      const g = ix.grader[k] as number;
      count[g] = (count[g] as number) + 1;
      mean[g] = (mean[g] as number) + (xs[k] as number);
    }
    for (let g = 0; g < ix.graders; g++) mean[g] = (mean[g] as number) / Math.max(1, count[g] as number);
    for (let k = 0; k < n; k++) {
      if (ix.round[k] === without) continue;
      const g = ix.grader[k] as number;
      sd[g] = (sd[g] as number) + ((xs[k] as number) - (mean[g] as number)) ** 2;
    }
    for (let g = 0; g < ix.graders; g++) {
      const c = count[g] as number;
      sd[g] = c < 2 ? 0 : Math.sqrt((sd[g] as number) / (c - 1));
    }
  }
  const m = new Int32Array(ix.units);
  const sum = new Float64Array(ix.units);
  const square = new Float64Array(ix.units);
  for (let k = 0; k < n; k++) {
    if (ix.round[k] === without) continue;
    let v = xs[k] as number;
    if (leniencyOut) {
      const g = ix.grader[k] as number;
      if ((sd[g] as number) <= 1e-9) continue;
      v = (v - (mean[g] as number)) / (sd[g] as number);
    }
    const u = ix.unit[k] as number;
    m[u] = (m[u] as number) + 1;
    sum[u] = (sum[u] as number) + v;
    square[u] = (square[u] as number) + v * v;
  }
  let pairable = 0;
  let all = 0;
  let allSum = 0;
  let allSquare = 0;
  let within = 0;
  for (let u = 0; u < ix.units; u++) {
    const c = m[u] as number;
    // An idea with one grade has nobody to agree with.
    if (c < 2) continue;
    const s = sum[u] as number;
    const q = square[u] as number;
    pairable += 1;
    all += c;
    allSum += s;
    allSquare += q;
    within += (2 * (c * q - s * s)) / (c - 1);
  }
  if (pairable < 2 || all < 3) return null;
  const expected = (2 * (all * allSquare - allSum * allSum)) / (all * (all - 1));
  return expected <= 1e-12 ? null : 1 - within / all / expected;
}

function line(ix: Indexed, xs: Float64Array, leniencyOut: boolean): LinePrecision {
  const alpha = alphaWithout(ix, xs, -1, leniencyOut);
  if (alpha === null || ix.rounds < PRECISION_MIN_ROUNDS) return { alpha, low: null, high: null };
  // Jackknife over rounds: leave each out, recompute (z-scores included), and spread the pseudo-values.
  const leaveOut: number[] = [];
  for (let r = 0; r < ix.rounds; r++) {
    const a = alphaWithout(ix, xs, r, leniencyOut);
    if (a === null) return { alpha, low: null, high: null };
    leaveOut.push(a);
  }
  const n = leaveOut.length;
  const mean = leaveOut.reduce((s, a) => s + a, 0) / n;
  const se = Math.sqrt(((n - 1) / n) * leaveOut.reduce((s, a) => s + (a - mean) ** 2, 0));
  return { alpha, low: alpha - 1.645 * se, high: alpha + 1.645 * se };
}

/** The office vote's precision per stretch of a league's rounds, newest stretch first. */
export function gradingPrecision(state: WorldState, league: "mock" | "real"): PrecisionStretch[] {
  const stretches: Array<{ key: string; grading: string; jury: string[]; rounds: RoundState[] }> = [];
  // Only rounds with a graded idea: one that ended without grades, or skipped a jury tower and
  // graded nothing, must not split a stretch in two.
  const graded = new Set(
    Object.values(state.ideas)
      .filter((i) => i.mergedInto === null && i.grades.length > 0)
      .map((i) => i.roundId),
  );
  for (const id of state.roundOrder) {
    const round = state.rounds[id];
    if (!round || round.league !== league || !graded.has(id)) continue;
    const grading = gradingOf(round);
    const jury = [...new Set(round.jury.map((j) => j.model))].sort();
    const key = `${grading}|${jury.join(",")}`;
    const last = stretches.at(-1);
    if (last && last.key === key) last.rounds.push(round);
    else stretches.push({ key, grading, jury, rounds: [round] });
  }
  const out: PrecisionStretch[] = [];
  for (const stretch of stretches) {
    const inStretch = new Set(stretch.rounds.map((r) => r.id));
    const modelOf = new Map<string, string>();
    for (const r of stretch.rounds) {
      for (const a of r.roster) modelOf.set(`${r.id}|${a.agentId}`, a.model);
      for (const j of r.jury) modelOf.set(`${r.id}|${j.judgeId}`, j.model);
    }
    const cells: Cell[] = [];
    for (const idea of Object.values(state.ideas)) {
      if (!inStretch.has(idea.roundId) || idea.mergedInto !== null) continue;
      for (const g of idea.grades) {
        const model = modelOf.get(`${idea.roundId}|${g.graderId}`) ?? "unknown";
        const values = {} as Record<Dimension, number>;
        for (const d of DIMENSIONS) values[d] = letterToPoints(g.grades[d].letter);
        cells.push({ round: idea.roundId, idea: idea.id, grader: `${g.graderId}@${model}`, values });
      }
    }
    if (cells.length === 0) continue;
    const rounds = [...new Set(cells.map((c) => c.round))].sort();
    const ix = indexed(cells, rounds);
    const raw = {} as Record<Dimension, LinePrecision>;
    const leniencyOut = {} as Record<Dimension, LinePrecision>;
    for (const d of DIMENSIONS) {
      const xs = Float64Array.from(cells, (c) => c.values[d]);
      raw[d] = line(ix, xs, false);
      leniencyOut[d] = line(ix, xs, true);
    }
    const numbers = stretch.rounds.filter((r) => rounds.includes(r.id)).map((r) => r.number);
    out.push({
      grading: stretch.grading,
      jury: stretch.jury,
      firstRound: Math.min(...numbers),
      lastRound: Math.max(...numbers),
      rounds: rounds.length,
      ideas: new Set(cells.map((c) => c.idea)).size,
      graders: new Set(cells.map((c) => c.grader)).size,
      raw,
      leniencyOut,
    });
  }
  return out.reverse();
}
