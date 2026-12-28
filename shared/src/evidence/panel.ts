import { quantile, ranks, spearman } from "./stats";

/**
 * The simulated customer panel, scored by meaning (semantic-similarity
 * rating; docs/grading-design.md, item 6).
 *
 * Each persona answers in free text. The answer's embedding is compared
 * with one anchor sentence per point on a 1 to 5 scale, in each of six
 * anchor sets; within a set p(r) ∝ (cos(answer, anchor_r) − min cos)^k; the
 * sets are averaged. Asking a model for a number directly collapses to "3".
 *
 * Everything here is pure: the caller supplies the embeddings.
 */
export const PANEL_VERSION = "panel-v1";

export const PANEL_QUESTION = "How likely are you to buy or use it in the next few months, and why?";

/** Six anchor sets, one sentence per point, 1 (no) to 5 (yes). Sets 1 to 3 are general; 4 to 6 lean on price, habit and need. */
export const ANCHOR_SETS: string[][] = [
  [
    "I wouldn't buy this. It's not for me.",
    "Probably not. I can't see myself paying for it.",
    "Maybe. I'd need to know more before deciding.",
    "I'd probably try it.",
    "I'd definitely buy this. I'd sign up today.",
  ],
  [
    "This doesn't solve anything I care about.",
    "It's a nice idea, but I'd stick with what I do now.",
    "I'm on the fence. It depends on the price.",
    "This would help me, and I'd likely pay for it.",
    "I've wanted exactly this. Where do I get it?",
  ],
  [
    "No chance. I'd never use that.",
    "Unlikely. It's not worth the effort to switch.",
    "I might give it a go if a friend recommended it.",
    "Good chance I'd use this. It fixes a real annoyance.",
    "Yes, absolutely. I'd pay for this right away.",
  ],
  [
    "I wouldn't pay anything for this.",
    "I might use it if it were free, but I wouldn't pay for it.",
    "I'd pay a little, but only after trying it first.",
    "I'd pay for this if the price was fair.",
    "I'd happily pay for this today.",
  ],
  [
    "I'm happy with what I do now. I wouldn't change.",
    "I'd have a look, but I doubt I'd switch.",
    "I could see myself switching if it worked well.",
    "I'd probably switch to this soon.",
    "I'd switch to this straight away.",
  ],
  [
    "I don't have this problem, so I wouldn't buy it.",
    "I have this problem, but it barely bothers me. Probably not.",
    "It's a bit of a hassle, so maybe.",
    "It's a real hassle for me. I'd probably get this.",
    "It's a big problem for me. I'd buy this right now.",
  ],
];

/** The 25 fixed self-test answers, with the rating each was written to carry. */
export const SELF_TEST_ANSWERS: Array<{ rating: number; text: string }> = [
  { rating: 1, text: "Honestly this isn't something I'd ever spend money on. My weekends are full enough." },
  { rating: 1, text: "Nope. I don't run into that problem and I don't see why anyone would pay." },
  { rating: 1, text: "Not for me at all, I'd ignore it if I saw an ad." },
  { rating: 1, text: "I'd pass. Seems like a solution for someone else's life." },
  { rating: 1, text: "No. I'd keep doing what I do, which costs me nothing." },
  { rating: 2, text: "It sounds fine but I doubt I'd bother signing up for it." },
  { rating: 2, text: "I can see the point, though I'd probably stick with my notebook." },
  { rating: 2, text: "Possibly useful to some, but I wouldn't pay for it myself." },
  { rating: 2, text: "Eh, it's a bit much for something that only annoys me now and then." },
  { rating: 2, text: "I'd look at the website and then most likely forget about it." },
  { rating: 3, text: "Depends what it costs. If it's cheap I might try it once." },
  { rating: 3, text: "I'm not sure. I'd want to see how it works with my bank first." },
  { rating: 3, text: "Could be handy. I'd have to ask my partner what she thinks." },
  { rating: 3, text: "Maybe for a month to see if it actually saves me time." },
  { rating: 3, text: "Hard to say until I've seen a real example of it." },
  { rating: 4, text: "That would save me an hour a week, I'd likely give it a go and pay if it works." },
  { rating: 4, text: "Yes, I'd probably sign up, the current way is a pain." },
  { rating: 4, text: "I think I'd use it. Ten dollars a month seems fair for that." },
  { rating: 4, text: "Sounds good, I'd try it next time this comes up and probably keep it." },
  { rating: 4, text: "I'd most likely buy it, it fixes something that bugs me every month." },
  { rating: 5, text: "I need this now. Where do I pay? I've been doing this by hand for years." },
  { rating: 5, text: "Absolutely, sign me up today, I'd pay more than you'd think." },
  { rating: 5, text: "This is exactly what I've been looking for. Take my money." },
  { rating: 5, text: "I'd buy it immediately and tell the other managers in my building." },
  { rating: 5, text: "Yes, today. This problem costs me real money every week." },
];

function cosine(a: readonly number[], b: readonly number[]): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    const x = a[i] as number;
    const y = b[i] as number;
    dot += x * y;
    na += x * x;
    nb += y * y;
  }
  return na === 0 || nb === 0 ? 0 : dot / Math.sqrt(na * nb);
}

/**
 * The distribution over the five points for one answer:
 * within each set p(r) ∝ (cos − min cos)^k, normalised; then the sets are averaged.
 * A set whose similarities are all equal contributes a flat distribution.
 */
export function ssrDistribution(
  answer: readonly number[],
  anchorSets: ReadonlyArray<ReadonlyArray<readonly number[]>>,
  k = 2,
): number[] {
  const out = [0, 0, 0, 0, 0];
  let sets = 0;
  for (const set of anchorSets) {
    if (set.length !== 5) continue;
    const sims = set.map((anchor) => cosine(answer, anchor));
    const min = Math.min(...sims);
    // Similarities that differ only by rounding are equal: the set says nothing, so it is flat.
    const flat = Math.max(...sims) - min < 1e-9;
    const raised = sims.map((s) => (s - min) ** k);
    const total = raised.reduce((s, x) => s + x, 0);
    for (let r = 0; r < 5; r++)
      out[r] = (out[r] as number) + (flat || total === 0 ? 0.2 : (raised[r] as number) / total);
    sets += 1;
  }
  return sets === 0 ? [0.2, 0.2, 0.2, 0.2, 0.2] : out.map((x) => x / sets);
}

/** The expected rating (1 to 5) of a distribution over the five points. */
export function expectedRating(distribution: readonly number[]): number {
  return distribution.reduce((s, p, i) => s + p * (i + 1), 0);
}

/** A linear map from the raw expected value to the 1 to 5 scale, stored per embedder. */
export interface Rescale {
  slope: number;
  intercept: number;
}

export const IDENTITY_RESCALE: Rescale = { slope: 1, intercept: 0 };

export function applyRescale(raw: number, rescale: Rescale): number {
  return Math.min(5, Math.max(1, rescale.slope * raw + rescale.intercept));
}

/** Least squares fit of intended rating on raw expected value. */
export function fitRescale(points: ReadonlyArray<{ raw: number; rating: number }>): Rescale {
  const n = points.length;
  if (n < 2) return IDENTITY_RESCALE;
  const mx = points.reduce((s, p) => s + p.raw, 0) / n;
  const my = points.reduce((s, p) => s + p.rating, 0) / n;
  let sxy = 0;
  let sxx = 0;
  for (const p of points) {
    sxy += (p.raw - mx) * (p.rating - my);
    sxx += (p.raw - mx) ** 2;
  }
  if (sxx === 0) return IDENTITY_RESCALE;
  const slope = sxy / sxx;
  return { slope, intercept: my - slope * mx };
}

export interface SelfTestSteps {
  /** Step 1: Spearman of the raw expected value against the intended rating. Needs 0.8. */
  rankSpearman: number;
  rankPass: boolean;
  /** Step 2: the fitted rescale, and its leave-one-out check. */
  rescale: Rescale;
  withinOne: number;
  of: number;
  refusalMean: number;
  buyingMean: number;
  rescalePass: boolean;
  /** Whether the output has the right shape: five probabilities that sum to one for every answer. */
  shapeOk: boolean;
  pointMeans: number[];
}

/**
 * Self-test steps 1 and 2 on the 25 fixed answers.
 * Step 1: the expected value must rank them with Spearman ≥ 0.8.
 * Step 2: a leave-one-out linear rescale must land at least 20 of 25 within
 * ±1 of the intended rating, with flat refusals below 2 and clear "buying
 * today" answers above 4 on average.
 */
export function selfTestAnswers(
  answerVectors: ReadonlyArray<readonly number[]>,
  anchorSets: ReadonlyArray<ReadonlyArray<readonly number[]>>,
  k = 2,
): SelfTestSteps {
  const intended = SELF_TEST_ANSWERS.map((a) => a.rating);
  const distributions = answerVectors.map((v) => ssrDistribution(v, anchorSets, k));
  const raw = distributions.map(expectedRating);
  const shapeOk =
    distributions.length === SELF_TEST_ANSWERS.length &&
    distributions.every(
      (d) =>
        d.length === 5 &&
        d.every((p) => p >= 0 && p <= 1) &&
        Math.abs(d.reduce((s, p) => s + p, 0) - 1) < 1e-6,
    );
  const rankSpearman = spearman(raw, intended);
  const points = raw.map((r, i) => ({ raw: r, rating: intended[i] as number }));
  const rescale = fitRescale(points);
  // Leave-one-out: each answer is scored by a rescale fitted on the other 24.
  const loo = points.map((p, i) => applyRescale(p.raw, fitRescale(points.filter((_, j) => j !== i))));
  const withinOne = loo.filter((v, i) => Math.abs(v - (intended[i] as number)) <= 1).length;
  const meanAt = (rating: number): number => {
    const vs = loo.filter((_, i) => intended[i] === rating);
    return vs.length === 0 ? 0 : vs.reduce((s, v) => s + v, 0) / vs.length;
  };
  const pointMeans = [1, 2, 3, 4, 5].map(meanAt);
  const refusalMean = pointMeans[0] as number;
  const buyingMean = pointMeans[4] as number;
  return {
    rankSpearman,
    rankPass: rankSpearman >= 0.8,
    rescale,
    withinOne,
    of: points.length,
    refusalMean,
    buyingMean,
    rescalePass: withinOne >= 20 && refusalMean < 2 && buyingMean > 4,
    shapeOk,
    pointMeans,
  };
}

/** Self-test step 3: the panel on the anchor ideas, against their intended usefulness order. */
export function selfTestIdeas(
  rows: ReadonlyArray<{ id: string; intendedUsefulness: number; panelMean: number }>,
): { spearman: number; spread: number; pass: boolean } {
  if (rows.length < 3) return { spearman: 0, spread: 0, pass: false };
  const s = spearman(
    rows.map((r) => r.panelMean),
    rows.map((r) => r.intendedUsefulness),
  );
  const sorted = rows.map((r) => r.panelMean).sort((a, b) => a - b);
  const spread = (sorted[sorted.length - 1] as number) - (sorted[0] as number);
  return { spearman: s, spread, pass: s >= 0.6 && spread >= 0.25 };
}

/** One persona's rating: the mean over its samples of the rescaled expected value. */
export function personaRating(sampleRatings: readonly number[]): number {
  return sampleRatings.length === 0 ? 3 : sampleRatings.reduce((s, x) => s + x, 0) / sampleRatings.length;
}

/** "12 of 30 leaned towards buying": personas whose rating is above 3. */
export function leanedTowardsBuying(ratings: readonly number[]): number {
  return ratings.filter((r) => r > 3).length;
}

/** The longest a simulated customer's answer is kept, in characters (the model's schema caps it). */
export const PANEL_ANSWER_CAP = 340;

/**
 * A simulated customer's answer as a page shows it. One that was cut at the cap ends at a whole
 * word with an ellipsis: stored answers were cut mid-word with nothing to say so (the audit of
 * 2026-12-21). An answer that ends a sentence, or is well short of the cap, is left as it is.
 */
export function quoteShown(text: string, cap = PANEL_ANSWER_CAP): string {
  // Answers stored before the data mark was stripped still carry it: it is never shown.
  const t = text.replace(/│/gu, "").trim();
  if (/[.!?…"”’)]$/u.test(t) || t.length < cap * 0.6) return t;
  // At the cap the last word may be a piece of one: it goes.
  const words = t.length >= cap && /\s/u.test(t) ? t.replace(/\s+\S*$/u, "") : t;
  return `${words.replace(/[\s,;:([\-–—]+$/u, "")}…`;
}

/** One keen, one neutral and one negative quote: the highest, the middle and the lowest rated answers. */
export function representativeQuotes<T extends { rating: number; text: string }>(
  answers: readonly T[],
): { keen: T | null; neutral: T | null; negative: T | null } {
  if (answers.length === 0) return { keen: null, neutral: null, negative: null };
  const sorted = answers.slice().sort((a, b) => a.rating - b.rating);
  const mid = sorted.reduce(
    (best, a) => (Math.abs(a.rating - 3) < Math.abs(best.rating - 3) ? a : best),
    sorted[0] as T,
  );
  return {
    keen: sorted[sorted.length - 1] as T,
    neutral: sorted.length >= 3 ? mid : null,
    negative: sorted.length >= 2 ? (sorted[0] as T) : null,
  };
}

/** Words of an answer, lower case, for telling two reasons apart. */
function wordsOf(text: string): Set<string> {
  return new Set(text.toLowerCase().match(/[a-z']{3,}/g) ?? []);
}

/**
 * Why simulated customers would pass (decision 266). Synthetic panels match people only in aggregate
 * and collapse onto a few common answers (NN/g; research 12, 58), so a count of buyers is close to
 * noise on a small model, while the objections can be read and answered. The answers of those who
 * did not lean towards buying (3 or less), lowest first, each kept only if it shares less than
 * half its words with a reason already kept.
 */
export function passReasons<T extends { rating: number; said: string }>(
  personas: readonly T[],
  max = 3,
): T[] {
  const kept: T[] = [];
  const sets: Array<Set<string>> = [];
  for (const p of personas.filter((x) => x.rating <= 3).sort((a, b) => a.rating - b.rating)) {
    const words = wordsOf(p.said);
    if (words.size === 0) continue;
    const alike = sets.some((other) => {
      let shared = 0;
      for (const w of words) if (other.has(w)) shared += 1;
      return shared / Math.min(words.size, other.size) >= 0.5;
    });
    if (alike) continue;
    kept.push(p);
    sets.push(words);
    if (kept.length >= max) break;
  }
  return kept;
}

/** A range in plain words: the middle 80% of a set of counts, as "4 to 9". */
export function plainRange(values: readonly number[], level = 0.8): [number, number] {
  const sorted = values.slice().sort((a, b) => a - b);
  return [Math.round(quantile(sorted, (1 - level) / 2)), Math.round(quantile(sorted, 1 - (1 - level) / 2))];
}

/** Rank within a pool by panel mean, 1 = best, ties sharing the better place. */
export function rankInPool(value: number, pool: readonly number[]): number {
  const all = [...pool, value];
  const r = ranks(all.map((x) => -x));
  return Math.floor(r[r.length - 1] as number);
}
