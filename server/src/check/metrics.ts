import type { Rng } from "@agent-city/shared";
import { cosine } from "../providers/types";

/**
 * The six-cell check's measurements. Pure functions of vectors and text: tested with no model.
 *
 * Variety is 1 minus the mean pairwise cosine of the ideas' embeddings.
 * Intervals come from a bootstrap over ideas, never over pairs, since pairs
 * share ideas.
 */

export type Matrix = number[][];

/** Every pair's cosine, once. */
export function cosineMatrix(vectors: readonly number[][]): Matrix {
  const n = vectors.length;
  const m: Matrix = Array.from({ length: n }, () => new Array<number>(n).fill(1));
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const c = cosine(vectors[i] as number[], vectors[j] as number[]);
      (m[i] as number[])[j] = c;
      (m[j] as number[])[i] = c;
    }
  }
  return m;
}

/**
 * 1 minus the mean pairwise cosine among the ideas at `picks` (all of them by
 * default). A resample may hold one idea twice: a pair of an idea with itself
 * says nothing about variety and is left out. Null with fewer than two
 * different ideas.
 */
export function variety(matrix: Matrix, picks?: readonly number[]): number | null {
  const at = picks ?? matrix.map((_, i) => i);
  let sum = 0;
  let pairs = 0;
  for (let a = 0; a < at.length; a++) {
    for (let b = a + 1; b < at.length; b++) {
      const i = at[a] as number;
      const j = at[b] as number;
      if (i === j) continue;
      sum += (matrix[i] as number[])[j] as number;
      pairs += 1;
    }
  }
  return pairs === 0 ? null : 1 - sum / pairs;
}

/** The mean, over ideas, of the cosine to the idea nearest it. Lower is more spread out. */
export function nearestNeighbour(matrix: Matrix): number | null {
  if (matrix.length < 2) return null;
  let sum = 0;
  for (let i = 0; i < matrix.length; i++) {
    let best = -1;
    for (let j = 0; j < matrix.length; j++)
      if (j !== i) best = Math.max(best, (matrix[i] as number[])[j] as number);
    sum += best;
  }
  return sum / matrix.length;
}

/** Pairs at or above a cosine: what the round's duplicate check would have looked at or merged. */
export function pairsAtOrAbove(matrix: Matrix, threshold: number): number {
  let count = 0;
  for (let i = 0; i < matrix.length; i++)
    for (let j = i + 1; j < matrix.length; j++)
      if (((matrix[i] as number[])[j] as number) >= threshold) count += 1;
  return count;
}

const STOP = new Set(
  "a an and are as at be but by can for from has have how i in into is it its my not of on or our so than that the their them then there these they this to was what when which who why will with you your ask hn show tell new best any way using use need want looking help does anyone".split(
    " ",
  ),
);

/** The words of a text that carry its subject: lower case, four letters or more, no common words. */
export function contentWords(text: string): Set<string> {
  const words = text.toLowerCase().match(/[a-z][a-z0-9'-]{3,}/g) ?? [];
  return new Set(words.map((w) => w.replace(/(?:'s|s)$/, "")).filter((w) => w.length >= 4 && !STOP.has(w)));
}

/** Mean pairwise overlap (Jaccard) of the titles' content words: a measure of sameness that needs no model. */
export function titleOverlap(titles: readonly string[]): number | null {
  const sets = titles.map(contentWords);
  let sum = 0;
  let pairs = 0;
  for (let i = 0; i < sets.length; i++) {
    for (let j = i + 1; j < sets.length; j++) {
      const a = sets[i] as Set<string>;
      const b = sets[j] as Set<string>;
      const shared = [...a].filter((w) => b.has(w)).length;
      const union = a.size + b.size - shared;
      sum += union === 0 ? 0 : shared / union;
      pairs += 1;
    }
  }
  return pairs === 0 ? null : sum / pairs;
}

/** Whether an idea took a word from a headline it was shown, and whether it lifted a run of five words. */
export function uptake(ideaText: string, shownTitles: readonly string[]): { took: boolean; quoted: boolean } {
  const words = contentWords(ideaText);
  const lower = ideaText.toLowerCase().replace(/\s+/g, " ");
  let took = false;
  let quoted = false;
  for (const title of shownTitles) {
    if ([...contentWords(title)].some((w) => words.has(w))) took = true;
    const tokens = title.toLowerCase().replace(/\s+/g, " ").trim().split(" ");
    for (let i = 0; i + 5 <= tokens.length && !quoted; i++)
      if (lower.includes(tokens.slice(i, i + 5).join(" "))) quoted = true;
  }
  return { took, quoted };
}

export interface Difference {
  /** The second group's value minus the first's. */
  diff: number;
  low: number;
  high: number;
  level: number;
}

function quantileOf(sorted: readonly number[], q: number): number {
  const at = (sorted.length - 1) * q;
  const lo = Math.floor(at);
  const hi = Math.ceil(at);
  return (sorted[lo] as number) + ((sorted[hi] as number) - (sorted[lo] as number)) * (at - lo);
}

/**
 * How much a statistic differs between two groups of ideas, with a
 * percentile bootstrap interval. Each resample draws ideas, with
 * replacement, inside each group on its own.
 */
export function bootstrapDifference(
  sizeA: number,
  sizeB: number,
  statA: (picks: number[]) => number | null,
  statB: (picks: number[]) => number | null,
  rng: Rng,
  resamples = 1000,
  level = 0.9,
): Difference | null {
  const all = (n: number): number[] => Array.from({ length: n }, (_, i) => i);
  const a0 = statA(all(sizeA));
  const b0 = statB(all(sizeB));
  if (a0 === null || b0 === null) return null;
  const draws: number[] = [];
  for (let r = 0; r < resamples; r++) {
    const a = statA(Array.from({ length: sizeA }, () => rng.int(sizeA)));
    const b = statB(Array.from({ length: sizeB }, () => rng.int(sizeB)));
    if (a !== null && b !== null) draws.push(b - a);
  }
  if (draws.length < resamples / 2) return null;
  draws.sort((x, y) => x - y);
  return {
    diff: b0 - a0,
    low: quantileOf(draws, (1 - level) / 2),
    high: quantileOf(draws, 1 - (1 - level) / 2),
    level,
  };
}

/** The mean of the values at `picks`, or null if there are none. */
export function meanAt(values: readonly number[], picks: readonly number[]): number | null {
  if (picks.length === 0 || values.length === 0) return null;
  let sum = 0;
  for (const i of picks) sum += values[i] as number;
  return sum / picks.length;
}

/**
 * What a difference in pooled variety says, by the rule written down before
 * the run (research 38, 7.4): a fall of more than 0.03 fails; a rise counts
 * only if the whole interval is above zero; anything else is no visible
 * change at this size.
 */
export function readVariety(d: Difference | null): "not measured" | "fell" | "rose" | "no visible change" {
  if (d === null) return "not measured";
  if (d.diff < -0.03) return "fell";
  if (d.diff > 0 && d.low > 0) return "rose";
  return "no visible change";
}
