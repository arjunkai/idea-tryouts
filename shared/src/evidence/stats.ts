import type { Rng } from "../rng";

/**
 * The statistics the evidence card and the Grader lab share. All pure; any
 * randomness comes from the seeded generator the caller passes in.
 */

export function mean(xs: readonly number[]): number {
  return xs.length === 0 ? 0 : xs.reduce((s, x) => s + x, 0) / xs.length;
}

export function sd(xs: readonly number[]): number {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  return Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / (xs.length - 1));
}

export function quantile(sorted: readonly number[], q: number): number {
  if (sorted.length === 0) return 0;
  const pos = (sorted.length - 1) * Math.min(1, Math.max(0, q));
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  const a = sorted[lo] as number;
  const b = sorted[hi] as number;
  return a + (b - a) * (pos - lo);
}

/** Average ranks, 1 = smallest; ties share the mean of their places. */
export function ranks(xs: readonly number[]): number[] {
  const order = xs.map((x, i) => ({ x, i })).sort((a, b) => a.x - b.x);
  const out = new Array<number>(xs.length).fill(0);
  let i = 0;
  while (i < order.length) {
    let j = i;
    while (j + 1 < order.length && (order[j + 1] as { x: number }).x === (order[i] as { x: number }).x)
      j += 1;
    const rank = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) out[(order[k] as { i: number }).i] = rank;
    i = j + 1;
  }
  return out;
}

export function pearson(a: readonly number[], b: readonly number[]): number {
  const n = Math.min(a.length, b.length);
  if (n < 2) return 0;
  const ma = mean(a.slice(0, n));
  const mb = mean(b.slice(0, n));
  let sab = 0;
  let saa = 0;
  let sbb = 0;
  for (let i = 0; i < n; i++) {
    const da = (a[i] as number) - ma;
    const db = (b[i] as number) - mb;
    sab += da * db;
    saa += da * da;
    sbb += db * db;
  }
  return saa === 0 || sbb === 0 ? 0 : sab / Math.sqrt(saa * sbb);
}

/** Pearson's r of paired values, or null when either side never varies. */
export function pairedR(pairs: ReadonlyArray<readonly [number, number]>): number | null {
  if (pairs.length < 2) return null;
  const xs = pairs.map((p) => p[0]);
  const ys = pairs.map((p) => p[1]);
  const flat = (v: readonly number[]): boolean => Math.max(...v) - Math.min(...v) < 1e-9;
  return flat(xs) || flat(ys) ? null : pearson(xs, ys);
}

/** Spearman rank correlation, with average ranks for ties. */
export function spearman(a: readonly number[], b: readonly number[]): number {
  return pearson(ranks(a), ranks(b));
}

/**
 * Where a value sits in its pool, 0 to 100: the share of the pool strictly
 * below it, plus half of those equal to it (so a lone idea sits at 50).
 */
export function percentileIn(value: number, pool: readonly number[]): number {
  if (pool.length === 0) return 50;
  let below = 0;
  let equal = 0;
  for (const x of pool) {
    if (x < value) below += 1;
    else if (x === value) equal += 1;
  }
  return (100 * (below + equal / 2)) / pool.length;
}

/**
 * The share of the others a value is ahead of, 0 to 100, for a sentence that says "ahead of": an equal one
 * is not behind it. The percentile above said "Ahead of 50%" of a pool that was all alike, and "90%" for
 * the best of five.
 */
export function shareBehind(value: number, others: readonly number[]): number {
  return others.length === 0 ? 0 : (100 * others.filter((x) => x < value).length) / others.length;
}

/** The ids in the top `share` of a pool by score (ties at the cut are all kept). Null scores never qualify. */
export function topShare<T>(items: ReadonlyArray<{ id: T; score: number | null }>, share: number): Set<T> {
  const scored = items.filter((i): i is { id: T; score: number } => i.score !== null);
  if (scored.length === 0) return new Set();
  const sorted = scored.slice().sort((a, b) => b.score - a.score);
  const count = Math.max(1, Math.ceil(scored.length * share));
  const cut = (sorted[Math.min(count, sorted.length) - 1] as { score: number }).score;
  return new Set(sorted.filter((i) => i.score >= cut).map((i) => i.id));
}

/** Area under the ROC curve: the chance a random positive outranks a random negative. */
export function auc(scores: readonly number[], labels: readonly boolean[]): number | null {
  const pos: number[] = [];
  const neg: number[] = [];
  scores.forEach((s, i) => {
    (labels[i] ? pos : neg).push(s);
  });
  if (pos.length === 0 || neg.length === 0) return null;
  let wins = 0;
  for (const p of pos) for (const n of neg) wins += p > n ? 1 : p === n ? 0.5 : 0;
  return wins / (pos.length * neg.length);
}

/** Share of the top `share` by score that are positives. */
export function precisionAtTop(
  scores: readonly number[],
  labels: readonly boolean[],
  share: number,
): number | null {
  if (scores.length === 0) return null;
  const order = scores.map((s, i) => ({ s, i })).sort((a, b) => b.s - a.s);
  const k = Math.max(1, Math.round(scores.length * share));
  const top = order.slice(0, k);
  return top.filter((t) => labels[t.i]).length / top.length;
}

/** A percentile bootstrap interval for any statistic of paired rows. */
export function bootstrapInterval<T>(
  rows: readonly T[],
  statistic: (sample: T[]) => number | null,
  rng: Rng,
  resamples = 1000,
  level = 0.9,
): [number, number] | null {
  if (rows.length < 2) return null;
  const values: number[] = [];
  for (let b = 0; b < resamples; b++) {
    const sample = Array.from({ length: rows.length }, () => rows[rng.int(rows.length)] as T);
    const value = statistic(sample);
    if (value !== null && Number.isFinite(value)) values.push(value);
  }
  if (values.length < resamples / 2) return null;
  values.sort((a, b) => a - b);
  return [quantile(values, (1 - level) / 2), quantile(values, 1 - (1 - level) / 2)];
}

export interface RankGroupInput {
  id: string;
  /** One value per unit that gets resampled (a persona, a judge, a comparison). */
  values: number[];
}

export interface RankGroupResult {
  id: string;
  mean: number;
  /** Rank by mean, 1 = best. */
  rank: number;
  /** The rank interval from the bootstrap. */
  rankLow: number;
  rankHigh: number;
  /** Ideas whose rank intervals overlap form one group. 1 = the top group. */
  group: number;
}

/**
 * Bootstrap ranks. Each idea's units (personas, say) are resampled with
 * replacement, the ideas are re-ranked by mean, and the rank interval at
 * `level` is kept. Ideas whose intervals overlap can't be told apart and
 * share a group (research 23: 1,000 resamples, 80% intervals for the panel).
 */
export function bootstrapRankGroups(
  ideas: readonly RankGroupInput[],
  rng: Rng,
  resamples = 1000,
  level = 0.8,
): RankGroupResult[] {
  const usable = ideas.filter((i) => i.values.length > 0);
  if (usable.length === 0) return [];
  const means = usable.map((i) => mean(i.values));
  const seen: number[][] = usable.map(() => []);
  for (let b = 0; b < resamples; b++) {
    const draw = usable.map((idea) => {
      let sum = 0;
      for (let k = 0; k < idea.values.length; k++) sum += idea.values[rng.int(idea.values.length)] as number;
      return sum / idea.values.length;
    });
    // Higher mean is better: rank 1 is the largest.
    const r = ranks(draw.map((d) => -d));
    r.forEach((rank, i) => {
      (seen[i] as number[]).push(rank);
    });
  }
  const pointRanks = ranks(means.map((m) => -m));
  const rows = usable.map((idea, i) => {
    const sorted = (seen[i] as number[]).slice().sort((a, b) => a - b);
    return {
      id: idea.id,
      mean: means[i] as number,
      rank: pointRanks[i] as number,
      rankLow: Math.floor(quantile(sorted, (1 - level) / 2)),
      rankHigh: Math.ceil(quantile(sorted, 1 - (1 - level) / 2)),
      group: 0,
    };
  });
  // Walk from the best down; an idea joins the current group while its interval overlaps the group's.
  const order = rows.slice().sort((a, b) => a.rank - b.rank || a.id.localeCompare(b.id));
  let group = 0;
  let groupHigh = -1;
  for (const row of order) {
    if (row.rankLow > groupHigh) {
      group += 1;
      groupHigh = row.rankHigh;
    } else {
      groupHigh = Math.max(groupHigh, row.rankHigh);
    }
    row.group = group;
  }
  return rows;
}

export interface PairResult {
  a: string;
  b: string;
  /** Wins for a and for b; a tie counts half to each. */
  winsA: number;
  winsB: number;
}

/**
 * Head-to-head from both orders. When the judge picks a different idea in
 * each order, the pair is a tie, and the judge's flip is counted.
 */
export function resolveBothOrders(
  first: "A" | "B",
  /** The answer when the two ideas were shown the other way round, in that order's letters. */
  swapped: "A" | "B",
): { winner: "first" | "second" | "tie"; flipped: boolean } {
  const firstOrderPicksFirst = first === "A";
  const swappedOrderPicksFirst = swapped === "B";
  if (firstOrderPicksFirst === swappedOrderPicksFirst)
    return { winner: firstOrderPicksFirst ? "first" : "second", flipped: false };
  return { winner: "tie", flipped: true };
}

/**
 * Bradley–Terry strengths by the standard minorisation–maximisation
 * iteration, with a small prior (half a win and half a loss against an
 * average opponent) so an unbeaten idea still gets a finite strength.
 * Returns strengths that average 1.
 */
export function bradleyTerry(
  ids: readonly string[],
  pairs: readonly PairResult[],
  iterations = 200,
): Record<string, number> {
  const index = new Map(ids.map((id, i) => [id, i]));
  const n = ids.length;
  const wins = new Array<number>(n).fill(0.5);
  const games: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  for (const pair of pairs) {
    const a = index.get(pair.a);
    const b = index.get(pair.b);
    if (a === undefined || b === undefined || a === b) continue;
    wins[a] = (wins[a] as number) + pair.winsA;
    wins[b] = (wins[b] as number) + pair.winsB;
    const total = pair.winsA + pair.winsB;
    (games[a] as number[])[b] = ((games[a] as number[])[b] as number) + total;
    (games[b] as number[])[a] = ((games[b] as number[])[a] as number) + total;
  }
  let strength = new Array<number>(n).fill(1);
  for (let it = 0; it < iterations; it++) {
    const next = strength.map((_, i) => {
      // The prior: one game against an opponent of strength 1.
      let denom = 1 / ((strength[i] as number) + 1);
      for (let j = 0; j < n; j++) {
        const g = (games[i] as number[])[j] as number;
        if (g > 0) denom += g / ((strength[i] as number) + (strength[j] as number));
      }
      return (wins[i] as number) / denom;
    });
    const total = next.reduce((s, x) => s + x, 0);
    const scaled = next.map((x) => (x * n) / total);
    const moved = scaled.reduce((m, x, i) => Math.max(m, Math.abs(x - (strength[i] as number))), 0);
    strength = scaled;
    if (moved < 1e-9) break;
  }
  const out: Record<string, number> = {};
  ids.forEach((id, i) => {
    out[id] = strength[i] as number;
  });
  return out;
}

/** Bradley–Terry with a bootstrap over the comparisons, grouped the same way as the panel. */
export function bradleyTerryGroups(
  ids: readonly string[],
  pairs: readonly PairResult[],
  rng: Rng,
  resamples = 300,
  level = 0.8,
): Array<{
  id: string;
  strength: number;
  winShare: number;
  rank: number;
  rankLow: number;
  rankHigh: number;
  group: number;
}> {
  const point = bradleyTerry(ids, pairs);
  const seen: number[][] = ids.map(() => []);
  for (let b = 0; b < resamples && pairs.length > 0; b++) {
    const sample = Array.from({ length: pairs.length }, () => pairs[rng.int(pairs.length)] as PairResult);
    const s = bradleyTerry(ids, sample, 60);
    const r = ranks(ids.map((id) => -(s[id] as number)));
    r.forEach((rank, i) => {
      (seen[i] as number[]).push(rank);
    });
  }
  const pointRanks = ranks(ids.map((id) => -(point[id] as number)));
  const rows = ids.map((id, i) => {
    const sorted = (seen[i] as number[]).slice().sort((a, b) => a - b);
    let won = 0;
    let played = 0;
    for (const pair of pairs) {
      if (pair.a === id) {
        won += pair.winsA;
        played += pair.winsA + pair.winsB;
      } else if (pair.b === id) {
        won += pair.winsB;
        played += pair.winsA + pair.winsB;
      }
    }
    return {
      id,
      strength: point[id] as number,
      winShare: played === 0 ? 0.5 : won / played,
      rank: pointRanks[i] as number,
      rankLow: sorted.length === 0 ? 1 : Math.floor(quantile(sorted, (1 - level) / 2)),
      rankHigh: sorted.length === 0 ? ids.length : Math.ceil(quantile(sorted, 1 - (1 - level) / 2)),
      group: 0,
    };
  });
  const order = rows.slice().sort((a, b) => a.rank - b.rank || a.id.localeCompare(b.id));
  let group = 0;
  let groupHigh = -1;
  for (const row of order) {
    if (row.rankLow > groupHigh) {
      group += 1;
      groupHigh = row.rankHigh;
    } else groupHigh = Math.max(groupHigh, row.rankHigh);
    row.group = group;
  }
  return rows;
}

/**
 * Which calibration the Grader lab may fit for a target with this many
 * labels (research 23): none under 50, Platt scaling from 50 to 999,
 * isotonic only from 1,000.
 */
export function calibrationFor(labels: number): "none" | "platt" | "isotonic" {
  return labels < 50 ? "none" : labels < 1000 ? "platt" : "isotonic";
}

/**
 * A tiny logistic regression with an L2 penalty, by gradient descent. Used
 * for the lab's metadata baselines (a few features, a few dozen rows).
 * Features should already be scaled to about unit size.
 */
export function fitLogistic(
  rows: ReadonlyArray<{ x: number[]; y: boolean }>,
  l2 = 1,
  steps = 400,
  rate = 0.3,
  fixedBias?: number,
): { weights: number[]; bias: number } {
  const dims = rows[0]?.x.length ?? 0;
  const weights = new Array<number>(dims).fill(0);
  let bias = fixedBias ?? 0;
  const n = Math.max(1, rows.length);
  for (let step = 0; step < steps; step++) {
    const grad = new Array<number>(dims).fill(0);
    let gradBias = 0;
    for (const row of rows) {
      let z = bias;
      for (let d = 0; d < dims; d++) z += (weights[d] as number) * (row.x[d] as number);
      const err = 1 / (1 + Math.exp(-z)) - (row.y ? 1 : 0);
      for (let d = 0; d < dims; d++) grad[d] = (grad[d] as number) + err * (row.x[d] as number);
      gradBias += err;
    }
    for (let d = 0; d < dims; d++)
      weights[d] =
        (weights[d] as number) - rate * ((grad[d] as number) / n + (l2 * (weights[d] as number)) / n);
    if (fixedBias === undefined) bias -= rate * (gradBias / n);
  }
  return { weights, bias };
}

export function predictLogistic(model: { weights: number[]; bias: number }, x: readonly number[]): number {
  let z = model.bias;
  for (let d = 0; d < model.weights.length; d++) z += (model.weights[d] as number) * (x[d] ?? 0);
  return 1 / (1 + Math.exp(-z));
}

/**
 * Leave-one-out predictions from the logistic baseline: each row is scored by a model that
 * never saw it. The intercept is held at the whole set's base rate: left free, it would learn
 * which class the missing row belongs to (take one success out of a balanced set and the rest
 * lean towards failure), and features that say nothing would score an AUC of 0.
 */
export function leaveOneOutLogistic(rows: ReadonlyArray<{ x: number[]; y: boolean }>, l2 = 1): number[] {
  const positives = rows.filter((r) => r.y).length;
  const rate = Math.min(0.99, Math.max(0.01, rows.length === 0 ? 0.5 : positives / rows.length));
  const bias = Math.log(rate / (1 - rate));
  return rows.map((row, i) => {
    const rest = rows.filter((_, j) => j !== i);
    if (rest.length === 0) return 0.5;
    return predictLogistic(fitLogistic(rest, l2, 400, 0.3, bias), row.x);
  });
}

/** Mean pairwise accuracy over positive/negative pairs is the AUC; this is the same number by its other name. */
export function pairwiseAccuracy(scores: readonly number[], labels: readonly boolean[]): number | null {
  return auc(scores, labels);
}

/**
 * The baseline's AUC by leave-pair-out: for each pair of one positive and one negative, fit on
 * everything else and see whether the positive is scored higher. Leave-one-out can't be used for
 * an AUC on a small set: taking one row out tilts the fit against that row's own class, and
 * features that say nothing come out near 0 instead of 0.5 (Airola et al. 2011 recommend
 * leave-pair-out for this). With many pairs, a seeded sample of them is used.
 */
export function leavePairOutAuc(
  rows: ReadonlyArray<{ x: number[]; y: boolean }>,
  rng: Rng,
  maxPairs = 400,
  l2 = 1,
): { value: number | null; outcomes: number[] } {
  const positives = rows.map((r, i) => ({ r, i })).filter((p) => p.r.y);
  const negatives = rows.map((r, i) => ({ r, i })).filter((p) => !p.r.y);
  if (positives.length === 0 || negatives.length === 0) return { value: null, outcomes: [] };
  let pairs = positives.flatMap((p) => negatives.map((n) => [p, n] as const));
  if (pairs.length > maxPairs) pairs = rng.sample(pairs, maxPairs);
  const outcomes = pairs.map(([p, n]) => {
    const model = fitLogistic(
      rows.filter((_, j) => j !== p.i && j !== n.i),
      l2,
    );
    const a = predictLogistic(model, p.r.x);
    const b = predictLogistic(model, n.r.x);
    return a > b ? 1 : a === b ? 0.5 : 0;
  });
  return { value: mean(outcomes), outcomes };
}

/**
 * The bar a judge has to clear: the better of chance and the metadata baseline. On a small set
 * with features that say nothing, any cross-validated baseline comes out below 0.5 (the fit
 * leans against whatever was left out), and a baseline worse than a coin is no bar at all.
 */
export function baselineBar(baselineAuc: number | null): number {
  return Math.max(0.5, baselineAuc ?? 0.5);
}

/**
 * The most of a lab run's questions that may go unanswered (their calls failed) for it to count. A
 * run whose tower hit its cap part way scored the rest as blanks, which is no measure at all; a
 * stray failure or two is not worth a run again.
 */
export const LAB_FAILED_MOST = 0.02;

/** What a test of the judges that was stopped by hand says of itself; any other reason is a fault. */
export const LAB_STOPPED_REASON =
  "You stopped it. Every answer it had is kept, so testing again carries on from there.";

/** The share of a run's questions whose calls failed. */
export function failedShare(failed: number, asked: number): number {
  return asked === 0 ? 0 : failed / asked;
}
