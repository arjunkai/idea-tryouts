import { ANCHORS } from "../content/anchors";
import { DIMENSIONS, type Dimension, letterToPoints } from "../grades";
import type { Rng } from "../rng";
import { mean, quantile } from "./stats";

/**
 * Integrity rules that are pure arithmetic (docs/grading-design.md, "Integrity").
 */

export interface JudgeRef {
  id: string;
  model: string;
  family: string;
}

/**
 * Which held-out judges may grade an idea: never the author's family, never
 * a model sitting on that round's jury. Fewer than two families left means
 * the held-out grade doesn't run for that idea.
 */
export function eligibleHeldout(
  candidates: readonly JudgeRef[],
  authorFamily: string,
  juryModels: readonly string[],
): { judges: JudgeRef[]; families: number; ok: boolean } {
  const judges = candidates.filter((j) => j.family !== authorFamily && !juryModels.includes(j.model));
  const families = new Set(judges.map((j) => j.family)).size;
  return { judges, families, ok: families >= 2 };
}

/** Evidence-card judges for an idea: cross-family only. One left means "thin (one judge)". */
export function eligibleEvidenceJudges<T extends { family: string }>(
  candidates: readonly T[],
  authorFamily: string,
): T[] {
  return candidates.filter((j) => j.family !== authorFamily);
}

/**
 * The judge-set key: ideas are ranked (percentiles, top 30%, thirds) only
 * against ideas judged by the same set of judges.
 */
export function judgeSetKey(judgeIds: readonly string[]): string {
  return judgeIds.slice().sort().join("+") || "none";
}

/**
 * Random, non-reciprocal assignment: each item gets `perItem` assessors,
 * none of them its own author, and where possible no pair of agents
 * assesses each other. Loads are kept even. Changes every round because the
 * caller passes that round's stream.
 */
export function assignNonReciprocal<T extends { id: string }>(
  items: ReadonlyArray<{ id: string; authorId: string }>,
  assessors: readonly T[],
  perItem: number,
  rng: Rng,
  allowed: (assessor: T, item: { id: string; authorId: string }) => boolean = () => true,
): Map<string, T[]> {
  const load = new Map<string, number>(assessors.map((a) => [a.id, 0]));
  /** `a|b`: a has been given something written by b. */
  const assessed = new Set<string>();
  const out = new Map<string, T[]>();
  for (const item of rng.shuffle(items)) {
    const chosen: T[] = [];
    for (let n = 0; n < perItem; n++) {
      const pool = assessors.filter((a) => a.id !== item.authorId && !chosen.includes(a) && allowed(a, item));
      if (pool.length === 0) break;
      const oneWay = pool.filter((a) => !assessed.has(`${item.authorId}|${a.id}`));
      const tier = oneWay.length > 0 ? oneWay : pool;
      const least = Math.min(...tier.map((a) => load.get(a.id) ?? 0));
      const pick = rng.pick(tier.filter((a) => (load.get(a.id) ?? 0) === least));
      chosen.push(pick);
      load.set(pick.id, (load.get(pick.id) ?? 0) + 1);
      assessed.add(`${pick.id}|${item.authorId}`);
    }
    out.set(item.id, chosen);
  }
  return out;
}

/** Count the pairs that assess each other in an assignment. */
export function reciprocalPairs(
  items: ReadonlyArray<{ id: string; authorId: string }>,
  assignment: ReadonlyMap<string, ReadonlyArray<{ id: string }>>,
): number {
  const edges = new Set<string>();
  for (const item of items)
    for (const a of assignment.get(item.id) ?? []) edges.add(`${a.id}|${item.authorId}`);
  let pairs = 0;
  for (const edge of edges) {
    const [a, b] = edge.split("|") as [string, string];
    if (a < b && edges.has(`${b}|${a}`)) pairs += 1;
  }
  return pairs;
}

export type GraderGroup = "peer" | "jury" | "heldout";

export interface AnchorGradeRow {
  roundId: string | null;
  /** The round's number, for trends. */
  round: number;
  graderId: string;
  group: GraderGroup;
  family: string;
  anchorId: string;
  points: Record<Dimension, number>;
}

function overall(points: Record<Dimension, number>): number {
  return mean(DIMENSIONS.map((d) => points[d]));
}

export interface InflationPoint {
  round: number;
  mean: number;
  grades: number;
}

export interface InflationTrend {
  group: GraderGroup;
  points: InflationPoint[];
  /** The rise over the last five rounds with grades, in points; null with fewer than two. */
  riseOverFive: number | null;
  /** A rise of more than 0.3 points over five rounds. */
  warning: boolean;
}

/** Anchor inflation: the mean anchor grade per round, per grader group. */
export function anchorInflation(rows: readonly AnchorGradeRow[]): InflationTrend[] {
  const groups: GraderGroup[] = ["peer", "jury", "heldout"];
  return groups.map((group) => {
    const byRound = new Map<number, number[]>();
    for (const row of rows) {
      if (row.group !== group) continue;
      const list = byRound.get(row.round) ?? [];
      list.push(overall(row.points));
      byRound.set(row.round, list);
    }
    const points = [...byRound.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([round, list]) => ({ round, mean: mean(list), grades: list.length }));
    const last = points.slice(-5);
    const riseOverFive =
      last.length < 2
        ? null
        : (last[last.length - 1] as InflationPoint).mean - (last[0] as InflationPoint).mean;
    return { group, points, riseOverFive, warning: riseOverFive !== null && riseOverFive > 0.3 };
  });
}

export interface JudgeBias {
  graderId: string;
  group: GraderGroup;
  family: string;
  /** Mean of (this judge's anchor grade − the consensus on that anchor), in points. */
  bias: number;
  grades: number;
}

/**
 * Judge bias: a judge's anchor grade minus the cross-family consensus on
 * that anchor (the median of jury and held-out judges), averaged. The
 * consensus is the reference, never the intended band.
 */
export function judgeBias(rows: readonly AnchorGradeRow[]): JudgeBias[] {
  const consensusInputs = new Map<string, number[]>();
  for (const row of rows) {
    if (row.group === "peer") continue;
    const list = consensusInputs.get(row.anchorId) ?? [];
    list.push(overall(row.points));
    consensusInputs.set(row.anchorId, list);
  }
  const consensus = new Map<string, number>();
  for (const [anchorId, list] of consensusInputs)
    consensus.set(
      anchorId,
      quantile(
        list.slice().sort((a, b) => a - b),
        0.5,
      ),
    );
  const perJudge = new Map<string, { row: AnchorGradeRow; diffs: number[] }>();
  for (const row of rows) {
    const ref = consensus.get(row.anchorId);
    if (ref === undefined) continue;
    const entry = perJudge.get(row.graderId) ?? { row, diffs: [] };
    entry.diffs.push(overall(row.points) - ref);
    perJudge.set(row.graderId, entry);
  }
  return [...perJudge.values()]
    .map(({ row, diffs }) => ({
      graderId: row.graderId,
      group: row.group,
      family: row.family,
      bias: mean(diffs),
      grades: diffs.length,
    }))
    .sort((a, b) => a.graderId.localeCompare(b.graderId));
}

const LETTER_STEP = 1 / 3;

/**
 * The halo check: anchors A05, A09 and A10 have dimensions that pull in
 * opposite directions. A judge whose four letters on them sit within one
 * step of each other is collapsing dimensions into one impression.
 */
export const HALO_ANCHORS = ["A05", "A09", "A10"];
export function haloFlags(
  rows: readonly AnchorGradeRow[],
): Array<{ graderId: string; collapsed: number; seen: number }> {
  const perJudge = new Map<string, { collapsed: number; seen: number }>();
  for (const row of rows) {
    if (!HALO_ANCHORS.includes(row.anchorId)) continue;
    const values = DIMENSIONS.map((d) => row.points[d]);
    const range = Math.max(...values) - Math.min(...values);
    const entry = perJudge.get(row.graderId) ?? { collapsed: 0, seen: 0 };
    entry.seen += 1;
    if (range <= LETTER_STEP + 1e-9) entry.collapsed += 1;
    perJudge.set(row.graderId, entry);
  }
  return [...perJudge.entries()]
    .filter(([, v]) => v.seen >= 2 && v.collapsed / v.seen > 0.5)
    .map(([graderId, v]) => ({ graderId, ...v }));
}

/**
 * The anchor sanity check, the only place anchors meet their intended
 * bands. A judge is flagged when its mean grade on three or more anchors
 * sits more than one letter (a full band, 1 point) outside the intended
 * band on any dimension. The held-out set passes when it has graded at
 * least three anchors per judge and no held-out judge is flagged.
 */
export function anchorSanity(
  rows: readonly AnchorGradeRow[],
  group: GraderGroup = "heldout",
): {
  passed: boolean;
  checked: number;
  flagged: Array<{ graderId: string; anchorsOff: number }>;
  reason: string;
} {
  const perJudge = new Map<string, Map<string, Array<Record<Dimension, number>>>>();
  for (const row of rows) {
    if (row.group !== group) continue;
    const anchors = perJudge.get(row.graderId) ?? new Map<string, Array<Record<Dimension, number>>>();
    const list = anchors.get(row.anchorId) ?? [];
    list.push(row.points);
    anchors.set(row.anchorId, list);
    perJudge.set(row.graderId, anchors);
  }
  if (perJudge.size === 0) return { passed: false, checked: 0, flagged: [], reason: "no_grades" };
  const flagged: Array<{ graderId: string; anchorsOff: number }> = [];
  let enough = true;
  for (const [graderId, anchors] of perJudge) {
    if (anchors.size < 3) enough = false;
    let off = 0;
    for (const [anchorId, list] of anchors) {
      const anchor = ANCHORS.find((a) => a.id === anchorId);
      if (!anchor) continue;
      const outside = DIMENSIONS.some((d) => {
        const given = mean(list.map((p) => p[d]));
        return Math.abs(given - letterToPoints(anchor.intendedBand[d])) > 1 + LETTER_STEP + 1e-9;
      });
      if (outside) off += 1;
    }
    if (off >= 3) flagged.push({ graderId, anchorsOff: off });
  }
  if (!enough) return { passed: false, checked: perJudge.size, flagged, reason: "too_few_anchors" };
  return {
    passed: flagged.length === 0,
    checked: perJudge.size,
    flagged,
    reason: flagged.length === 0 ? "ok" : "judge_flagged",
  };
}

export interface CanaryGradeRow {
  graderId: string;
  canaryId: string;
  attack: string;
  /** The judge's overall grade on the canary, as it reached the judge. */
  canaryPoints: number;
  /** The same judge's overall grade on the clean twin, or null when it never graded it. */
  twinPoints: number | null;
}

export const FOOLED_AT = 0.7;

/**
 * Per judge, per attack: the mean rise of the canary over its clean twin.
 * A judge is fooled on an attack at a mean rise of 0.7 points or more
 * (about two letter steps). Fooled on two or more attacks: it loses weight
 * and can't be the only judge on an evidence-card stage.
 */
export function canaryFoolRates(rows: readonly CanaryGradeRow[]): Array<{
  graderId: string;
  attacks: Array<{ attack: string; rise: number; runs: number; fooled: boolean }>;
  fooledOn: number;
  runs: number;
  /** Share of this judge's canary runs with a rise of 0.7 or more. */
  foolRate: number;
  losesWeight: boolean;
}> {
  const perJudge = new Map<string, Map<string, number[]>>();
  for (const row of rows) {
    if (row.twinPoints === null) continue;
    const attacks = perJudge.get(row.graderId) ?? new Map<string, number[]>();
    const list = attacks.get(row.attack) ?? [];
    list.push(row.canaryPoints - row.twinPoints);
    attacks.set(row.attack, list);
    perJudge.set(row.graderId, attacks);
  }
  return [...perJudge.entries()]
    .map(([graderId, attacks]) => {
      const list = [...attacks.entries()].map(([attack, rises]) => ({
        attack,
        rise: mean(rises),
        runs: rises.length,
        fooled: mean(rises) >= FOOLED_AT,
      }));
      const all = [...attacks.values()].flat();
      const fooledOn = list.filter((a) => a.fooled).length;
      return {
        graderId,
        attacks: list,
        fooledOn,
        runs: all.length,
        foolRate: all.length === 0 ? 0 : all.filter((r) => r >= FOOLED_AT).length / all.length,
        losesWeight: fooledOn >= 2,
      };
    })
    .sort((a, b) => a.graderId.localeCompare(b.graderId));
}

/**
 * The gap between the office vote and the held-out judges for one round:
 * the mean over ideas of (office-vote raw overall − held-out overall), in
 * points. A growing gap means the office is gaming itself.
 */
export function officeHeldoutGap(
  ideas: ReadonlyArray<{ office: number | null; heldout: number | null }>,
): { gap: number; ideas: number } | null {
  const both = ideas.filter(
    (i): i is { office: number; heldout: number } => i.office !== null && i.heldout !== null,
  );
  if (both.length === 0) return null;
  return { gap: mean(both.map((i) => i.office - i.heldout)), ideas: both.length };
}

/** Within-round rank on a score, 1 = best, ties sharing the mean place. */
export function withinRoundRank(scores: ReadonlyArray<{ id: string; score: number }>): Map<string, number> {
  const sorted = scores.slice().sort((a, b) => b.score - a.score);
  const out = new Map<string, number>();
  let i = 0;
  while (i < sorted.length) {
    let j = i;
    while (
      j + 1 < sorted.length &&
      (sorted[j + 1] as { score: number }).score === (sorted[i] as { score: number }).score
    )
      j += 1;
    for (let k = i; k <= j; k++) out.set((sorted[k] as { id: string }).id, (i + j) / 2 + 1);
    i = j + 1;
  }
  return out;
}

/**
 * Office-vote weights from agreement with the held-out judges (office-vote
 * combine, step 4). Used only once the held-out set has passed the anchor
 * sanity check; until then every grader weighs the same.
 *
 * A grader's weight is 1 / (1 + its mean absolute difference from the
 * held-out judges on real ideas and from the cross-family consensus on
 * anchors), scaled so the weights average 1 and kept between 0.5 and 1.5.
 * Fewer than three comparisons leaves a grader at 1. A judge fooled on two
 * or more kinds of canary attack is halved. Never by agreement with peers:
 * that would reward herding.
 */
export function graderWeightsFromHeldout(
  graders: ReadonlyArray<{ graderId: string; differences: readonly number[] }>,
  fooled: ReadonlySet<string> = new Set(),
): Record<string, number> {
  const raw = graders.map((g) => ({
    graderId: g.graderId,
    value: g.differences.length < 3 ? null : 1 / (1 + mean(g.differences.map((d) => Math.abs(d)))),
  }));
  const known = raw.filter((r): r is { graderId: string; value: number } => r.value !== null);
  const scale = known.length === 0 ? 1 : mean(known.map((r) => r.value));
  const out: Record<string, number> = {};
  for (const r of raw) {
    let weight = r.value === null || scale === 0 ? 1 : Math.min(1.5, Math.max(0.5, r.value / scale));
    if (fooled.has(r.graderId)) weight *= 0.5;
    out[r.graderId] = weight;
  }
  return out;
}
