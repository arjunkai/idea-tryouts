import { z } from "zod";
import type { Rng } from "./rng";

/**
 * Letters, points and the office-vote combine (docs/grading-design.md).
 *
 * The office vote is the game's grade. It is not evidence, and nothing here
 * feeds the evidence card.
 */

export const LETTERS = ["A+", "A", "A-", "B+", "B", "B-", "C+", "C", "C-", "D+", "D", "D-", "F"] as const;
export const Letter = z.enum(LETTERS);
export type Letter = z.infer<typeof Letter>;

export const LETTER_POINTS: Record<Letter, number> = {
  "A+": 4.3,
  A: 4.0,
  "A-": 3.7,
  "B+": 3.3,
  B: 3.0,
  "B-": 2.7,
  "C+": 2.3,
  C: 2.0,
  "C-": 1.7,
  "D+": 1.3,
  D: 1.0,
  "D-": 0.7,
  F: 0,
};

export const MAX_POINTS = 4.3;

export function letterToPoints(letter: Letter): number {
  return LETTER_POINTS[letter];
}

/** The nearest letter to a point value. Ties go to the higher letter. */
export function pointsToLetter(points: number): Letter {
  let best: Letter = "F";
  let bestGap = Number.POSITIVE_INFINITY;
  for (const letter of LETTERS) {
    const gap = Math.abs(LETTER_POINTS[letter] - points);
    if (gap < bestGap - 1e-9) {
      best = letter;
      bestGap = gap;
    }
  }
  return best;
}

export type Band = "A" | "B" | "C" | "D" | "F";
export function bandOf(letter: Letter): Band {
  return letter[0] as Band;
}

export const DIMENSIONS = ["originality", "usefulness", "doability", "wow"] as const;
export const Dimension = z.enum(DIMENSIONS);
export type Dimension = z.infer<typeof Dimension>;
export type DimValues = Record<Dimension, number>;

export const DIMENSION_LABELS: Record<Dimension, string> = {
  originality: "Originality",
  usefulness: "Usefulness",
  doability: "Doability",
  wow: "Wow",
};

export function meanOfDims(v: DimValues): number {
  return (v.originality + v.usefulness + v.doability + v.wow) / 4;
}

function dimMap(fn: (d: Dimension) => number): DimValues {
  return {
    originality: fn("originality"),
    usefulness: fn("usefulness"),
    doability: fn("doability"),
    wow: fn("wow"),
  };
}

/** Running count, sum and sum of squares: enough for a mean and an sd. */
export interface Moments {
  n: number;
  sum: number;
  sumSq: number;
}
export const EMPTY_MOMENTS: Moments = { n: 0, sum: 0, sumSq: 0 };
export type DimMoments = Record<Dimension, Moments>;
export function emptyDimMoments(): DimMoments {
  return {
    originality: { ...EMPTY_MOMENTS },
    usefulness: { ...EMPTY_MOMENTS },
    doability: { ...EMPTY_MOMENTS },
    wow: { ...EMPTY_MOMENTS },
  };
}
export function addMoment(m: Moments, x: number): Moments {
  return { n: m.n + 1, sum: m.sum + x, sumSq: m.sumSq + x * x };
}
export function addDimMoments(m: DimMoments, points: DimValues): DimMoments {
  return {
    originality: addMoment(m.originality, points.originality),
    usefulness: addMoment(m.usefulness, points.usefulness),
    doability: addMoment(m.doability, points.doability),
    wow: addMoment(m.wow, points.wow),
  };
}
export function momentMean(m: Moments, fallback = 0): number {
  return m.n > 0 ? m.sum / m.n : fallback;
}
export function momentSd(m: Moments, fallback = 0): number {
  if (m.n < 2) return fallback;
  const mean = m.sum / m.n;
  const variance = Math.max(0, m.sumSq / m.n - mean * mean);
  return Math.sqrt(variance);
}

/** Sums for a one-variable least-squares line, y on x. */
export interface RegressionSums {
  n: number;
  sx: number;
  sy: number;
  sxy: number;
  sxx: number;
}
export const EMPTY_REGRESSION: RegressionSums = { n: 0, sx: 0, sy: 0, sxy: 0, sxx: 0 };
export function addRegressionPoint(r: RegressionSums, x: number, y: number): RegressionSums {
  return { n: r.n + 1, sx: r.sx + x, sy: r.sy + y, sxy: r.sxy + x * y, sxx: r.sxx + x * x };
}
export function regressionSlope(r: RegressionSums): number {
  const denom = r.n * r.sxx - r.sx * r.sx;
  if (r.n < 2 || Math.abs(denom) < 1e-9) return 0;
  return (r.n * r.sxy - r.sx * r.sy) / denom;
}

/** A grader's running favouritism sums, in z units. */
export interface FavouritismSums {
  ownFamilyN: number;
  ownFamilySumZ: number;
  anchorN: number;
  anchorSumZ: number;
}
export const EMPTY_FAVOURITISM: FavouritismSums = {
  ownFamilyN: 0,
  ownFamilySumZ: 0,
  anchorN: 0,
  anchorSumZ: 0,
};

export const RUBRIC_PHRASINGS = ["P1", "P2", "P3"] as const;
export type RubricPhrasing = (typeof RUBRIC_PHRASINGS)[number];

export interface GradeInput {
  graderId: string;
  graderKind: "peer" | "jury";
  graderFamily: string;
  phrasing: RubricPhrasing;
  target:
    | { kind: "idea"; ideaId: string }
    | { kind: "anchor"; anchorId: string }
    | { kind: "canary"; canaryId: string };
  points: DimValues;
}

export interface CombineIdea {
  ideaId: string;
  authorId: string;
  authorFamily: string;
  /** Word count of the neutral form. */
  wordCount: number;
}

export interface CombineSettings {
  juryShare: number;
  peerShare: number;
  /** Weight of a grade from the author's own model family. */
  sameFamilyWeight: number;
  /** The town's values count as this many prior grades when normalising a grader. */
  priorGrades: number;
  sdFloor: number;
  /** Length control starts once the town has scored this many ideas. */
  lengthMinIdeas: number;
  /** Favouritism is subtracted once a grader has this many grades of each kind. */
  favouritismMinN: number;
  bootstrapResamples: number;
  /** Central interval, e.g. 0.9 for 5th to 95th percentile. */
  interval: number;
}

export const DEFAULT_COMBINE_SETTINGS: CombineSettings = {
  juryShare: 0.5,
  peerShare: 0.5,
  sameFamilyWeight: 0.5,
  priorGrades: 20,
  sdFloor: 0.3,
  lengthMinIdeas: 50,
  favouritismMinN: 3,
  bootstrapResamples: 1000,
  interval: 0.9,
};

export interface CombineInput {
  ideas: CombineIdea[];
  grades: GradeInput[];
  /** Per `${graderId}|${phrasing}`, including this round's grades. */
  graderMoments: Record<string, DimMoments>;
  /** Town-wide, including this round's grades. */
  town: DimMoments;
  /** Per grader, from earlier rounds only. */
  favouritism: Record<string, FavouritismSums>;
  /** Idea word count against overall z, from earlier rounds only. */
  lengthHistory: RegressionSums;
  /** Optional per-grader weights. Equal until held-out judges exist and pass their check. */
  graderWeights?: Record<string, number>;
  settings: CombineSettings;
  rng: Rng;
}

export interface IdeaScore {
  ideaId: string;
  /** Plain mean of the letters given, in points, before any correction. */
  raw: DimValues;
  rawOverall: number;
  /** After normalising, favouritism, length control and the jury/peer mix. */
  final: DimValues;
  overall: number;
  letter: Letter;
  dimLetters: Record<Dimension, Letter>;
  band: Band;
  /** The mixed z per dimension that `final` was mapped from. */
  z: DimValues;
  overallZ: number;
  /** Overall z before length control, kept for the town's length regression. */
  overallZBeforeLength: number;
  /** z subtracted for length. Zero until the town has enough ideas. */
  lengthAdjustment: number;
  /** Sd between graders of the overall raw points each gave. */
  spread: number;
  /** Bootstrap interval of the overall points. */
  interval: [number, number];
  inTopGroup: boolean;
  rank: number;
  graders: number;
  /** Mean overall points from each side, after normalising; null when that side gave no grade. */
  juryOverall: number | null;
  peerOverall: number | null;
  /** The same, split by whether the grader shares the author's model family. */
  sameFamilyOverall: number | null;
  otherFamilyOverall: number | null;
  sameFamilyGraders: number;
  /**
   * Against each other idea of the round: in how many of the bootstrap's resamples over graders
   * this idea's overall came out above it (a tie counts half), and of how many both were graded
   * (research 72, recommendation 5). How often the graders' average orders the two this way, never
   * the chance either idea is better.
   */
  above: Record<string, [number, number]>;
}

export interface GraderRoundProfile {
  graderId: string;
  graderKind: "peer" | "jury";
  graderFamily: string;
  gradesGiven: number;
  /** Mean and sd of the overall raw points this grader gave to real ideas this round. */
  meanGiven: number;
  sdGiven: number;
  /** This round's additions to the favouritism sums. */
  favouritismDelta: FavouritismSums;
  /** The favouritism subtracted this round, in z units (0 when there's too little data). */
  favouritism: number;
  weight: number;
}

export interface CombineResult {
  ideas: IdeaScore[];
  graders: GraderRoundProfile[];
  /** z per word, from the town's history. Zero until `lengthMinIdeas`. */
  lengthSlope: number;
  lengthControlled: boolean;
  /** How graders were weighted; "equal" until held-out judges pass their check. */
  weighting: "equal" | "heldout";
}

interface NormalisedGrade {
  grade: GradeInput;
  z: DimValues;
  sameFamily: boolean;
  weight: number;
  rawOverall: number;
}

const FALLBACK_MEAN = 2.5;
const FALLBACK_SD = 1;

function townMean(town: DimMoments, d: Dimension): number {
  return momentMean(town[d], FALLBACK_MEAN);
}
function townSd(town: DimMoments, d: Dimension, floor: number): number {
  return Math.max(floor, momentSd(town[d], FALLBACK_SD));
}

/** Step 1: a grader's z for one grade, shrunk towards the town's mean and sd. */
export function graderZ(
  x: number,
  own: Moments,
  townMeanValue: number,
  townSdValue: number,
  priorGrades: number,
  sdFloor: number,
): number {
  const k = priorGrades;
  const n = own.n;
  const mean = (k * townMeanValue + own.sum) / (k + n);
  const ownSquares = own.sumSq - 2 * mean * own.sum + n * mean * mean;
  const variance = (k * townSdValue * townSdValue + Math.max(0, ownSquares)) / (k + n);
  const sd = Math.max(sdFloor, Math.sqrt(variance));
  return (x - mean) / sd;
}

function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  const a = sorted[lo] as number;
  const b = sorted[hi] as number;
  return a + (b - a) * (pos - lo);
}

function clampPoints(p: number): number {
  return Math.min(MAX_POINTS, Math.max(0, p));
}

/**
 * The weighted median: the value at which half the weight lies on each side. Where the halfway
 * point falls exactly between two values, their midpoint, so two equal judges give their mean.
 */
export function weightedMedian(values: readonly number[], weights: readonly number[]): number {
  const pairs = values
    .map((v, i) => ({ v, w: weights[i] ?? 0 }))
    .filter((p) => p.w > 0)
    .sort((a, b) => a.v - b.v);
  if (pairs.length === 0) return 0;
  const total = pairs.reduce((s, p) => s + p.w, 0);
  let below = 0;
  for (let i = 0; i < pairs.length; i++) {
    const p = pairs[i] as { v: number; w: number };
    below += p.w;
    if (Math.abs(below - total / 2) < 1e-9 && i + 1 < pairs.length)
      return (p.v + (pairs[i + 1] as { v: number }).v) / 2;
    if (below > total / 2) return p.v;
  }
  return (pairs[pairs.length - 1] as { v: number }).v;
}

/**
 * Mix one idea's normalised grades into a z per dimension:
 * final = jury share × jury + peer share × peers. The jury, a panel of judges from different
 * model families, gives its weighted median, so one judge far from the others cannot carry the
 * panel (decision 207; Verga et al. 2024); peers give their weighted mean. A panel of one or two
 * gives its weighted mean, which is what a median of two is.
 * `counts` lets the bootstrap reuse a grader several times.
 */
function mixIdea(
  grades: NormalisedGrade[],
  settings: CombineSettings,
  counts?: Map<string, number>,
): { z: DimValues; jury: DimValues | null; peer: DimValues | null } | null {
  const acc = {
    jury: { w: 0, sums: dimMap(() => 0) },
    peer: { w: 0, sums: dimMap(() => 0) },
  };
  const panel: Array<{ w: number; z: DimValues }> = [];
  for (const g of grades) {
    const times = counts ? (counts.get(g.grade.graderId) ?? 0) : 1;
    if (times === 0) continue;
    const w = g.weight * times;
    const side = acc[g.grade.graderKind];
    side.w += w;
    for (const d of DIMENSIONS) side.sums[d] += w * g.z[d];
    if (g.grade.graderKind === "jury") panel.push({ w, z: g.z });
  }
  // With one or two judges the median is their (weighted) mean.
  const jury =
    acc.jury.w > 0 && panel.length < 3
      ? dimMap((d) => acc.jury.sums[d] / acc.jury.w)
      : acc.jury.w > 0
        ? dimMap((d) =>
            weightedMedian(
              panel.map((p) => p.z[d]),
              panel.map((p) => p.w),
            ),
          )
        : null;
  const peer = acc.peer.w > 0 ? dimMap((d) => acc.peer.sums[d] / acc.peer.w) : null;
  if (!jury && !peer) return null;
  let zValues: DimValues;
  if (jury && peer) {
    const total = settings.juryShare + settings.peerShare || 1;
    zValues = dimMap((d) => (settings.juryShare * jury[d] + settings.peerShare * peer[d]) / total);
  } else {
    zValues = (jury ?? peer) as DimValues;
  }
  return { z: zValues, jury, peer };
}

export function combineOfficeVote(input: CombineInput): CombineResult {
  const { settings, town } = input;
  const ideaById = new Map(input.ideas.map((i) => [i.ideaId, i]));
  const weightOf = (graderId: string): number => input.graderWeights?.[graderId] ?? 1;
  const mu = dimMap((d) => townMean(town, d));
  const sigma = dimMap((d) => townSd(town, d, settings.sdFloor));

  // Step 1: z per grader and phrasing, per dimension.
  const normalised: NormalisedGrade[] = input.grades.map((grade) => {
    const moments = input.graderMoments[`${grade.graderId}|${grade.phrasing}`] ?? emptyDimMoments();
    const zValues = dimMap((d) =>
      graderZ(grade.points[d], moments[d], mu[d], sigma[d], settings.priorGrades, settings.sdFloor),
    );
    const idea = grade.target.kind === "idea" ? ideaById.get(grade.target.ideaId) : undefined;
    const sameFamily = idea !== undefined && idea.authorFamily === grade.graderFamily;
    return {
      grade,
      z: zValues,
      sameFamily,
      weight: weightOf(grade.graderId) * (sameFamily ? settings.sameFamilyWeight : 1),
      rawOverall: meanOfDims(grade.points),
    };
  });

  // Step 2: family favouritism = mean z on own-family real ideas − mean z on anchors.
  const graderIds = [...new Set(input.grades.map((g) => g.graderId))];
  const deltas = new Map<string, FavouritismSums>();
  for (const id of graderIds) deltas.set(id, { ...EMPTY_FAVOURITISM });
  for (const g of normalised) {
    const delta = deltas.get(g.grade.graderId) as FavouritismSums;
    const overallZ = meanOfDims(g.z);
    if (g.grade.target.kind === "anchor") {
      delta.anchorN += 1;
      delta.anchorSumZ += overallZ;
    } else if (g.grade.target.kind === "idea" && g.sameFamily) {
      delta.ownFamilyN += 1;
      delta.ownFamilySumZ += overallZ;
    }
  }
  const favouritismOf = new Map<string, number>();
  for (const id of graderIds) {
    const past = input.favouritism[id] ?? EMPTY_FAVOURITISM;
    const now = deltas.get(id) as FavouritismSums;
    const ownN = past.ownFamilyN + now.ownFamilyN;
    const anchorN = past.anchorN + now.anchorN;
    if (ownN >= settings.favouritismMinN && anchorN >= settings.favouritismMinN) {
      const own = (past.ownFamilySumZ + now.ownFamilySumZ) / ownN;
      const anchors = (past.anchorSumZ + now.anchorSumZ) / anchorN;
      favouritismOf.set(id, own - anchors);
    } else {
      favouritismOf.set(id, 0);
    }
  }
  for (const g of normalised) {
    if (!g.sameFamily) continue;
    const fav = favouritismOf.get(g.grade.graderId) ?? 0;
    if (fav !== 0) g.z = dimMap((d) => g.z[d] - fav);
  }

  // Step 3: length control, from the town's history.
  const lengthControlled = input.lengthHistory.n >= settings.lengthMinIdeas;
  const lengthSlope = lengthControlled ? regressionSlope(input.lengthHistory) : 0;
  const meanWords = input.lengthHistory.n > 0 ? input.lengthHistory.sx / input.lengthHistory.n : 0;

  const byIdea = new Map<string, NormalisedGrade[]>();
  for (const g of normalised) {
    if (g.grade.target.kind !== "idea") continue;
    const list = byIdea.get(g.grade.target.ideaId) ?? [];
    list.push(g);
    byIdea.set(g.grade.target.ideaId, list);
  }

  const toPoints = (zValues: DimValues): DimValues =>
    dimMap((d) => clampPoints(mu[d] + zValues[d] * sigma[d]));

  interface Working {
    idea: CombineIdea;
    grades: NormalisedGrade[];
    lengthAdj: number;
  }
  const working: Working[] = [];
  for (const idea of input.ideas) {
    const grades = byIdea.get(idea.ideaId) ?? [];
    if (grades.length === 0) continue;
    working.push({ idea, grades, lengthAdj: lengthSlope * (idea.wordCount - meanWords) });
  }

  const overallFor = (w: Working, counts?: Map<string, number>): number | null => {
    const mixed = mixIdea(w.grades, settings, counts);
    if (!mixed) return null;
    const adjusted = dimMap((d) => mixed.z[d] - w.lengthAdj);
    return meanOfDims(toPoints(adjusted));
  };

  // Step 7: bootstrap over graders, the two sides resampled separately.
  const juryIds = [
    ...new Set(normalised.filter((g) => g.grade.graderKind === "jury").map((g) => g.grade.graderId)),
  ];
  const peerIds = [
    ...new Set(normalised.filter((g) => g.grade.graderKind === "peer").map((g) => g.grade.graderId)),
  ];
  const samples = new Map<string, number[]>(working.map((w) => [w.idea.ideaId, []]));
  const above = new Map<string, Record<string, [number, number]>>(working.map((w) => [w.idea.ideaId, {}]));
  for (let b = 0; b < settings.bootstrapResamples; b++) {
    const counts = new Map<string, number>();
    for (const ids of [juryIds, peerIds]) {
      for (let i = 0; i < ids.length; i++) {
        const id = ids[input.rng.int(ids.length)] as string;
        counts.set(id, (counts.get(id) ?? 0) + 1);
      }
    }
    const values = working.map((w) => overallFor(w, counts));
    working.forEach((w, i) => {
      const value = values[i];
      if (value !== null && value !== undefined) (samples.get(w.idea.ideaId) as number[]).push(value);
    });
    // Each resample scores every idea from the same draw of graders, so two ideas can be compared
    // within it (research 72: state the comparison, don't leave it to overlapping ranges).
    for (let i = 0; i < working.length; i++) {
      const vi = values[i];
      if (vi === null || vi === undefined) continue;
      for (let j = i + 1; j < working.length; j++) {
        const vj = values[j];
        if (vj === null || vj === undefined) continue;
        const idI = (working[i] as Working).idea.ideaId;
        const idJ = (working[j] as Working).idea.ideaId;
        const win = Math.abs(vi - vj) < 1e-12 ? 0.5 : vi > vj ? 1 : 0;
        const mine = above.get(idI) as Record<string, [number, number]>;
        const theirs = above.get(idJ) as Record<string, [number, number]>;
        const a = mine[idJ] ?? [0, 0];
        const t = theirs[idI] ?? [0, 0];
        mine[idJ] = [a[0] + win, a[1] + 1];
        theirs[idI] = [t[0] + (1 - win), t[1] + 1];
      }
    }
  }

  const tail = (1 - settings.interval) / 2;
  const scores: IdeaScore[] = working.map((w) => {
    const mixed = mixIdea(w.grades, settings) as NonNullable<ReturnType<typeof mixIdea>>;
    const zBefore = meanOfDims(mixed.z);
    const zValues = dimMap((d) => mixed.z[d] - w.lengthAdj);
    const final = toPoints(zValues);
    const overall = meanOfDims(final);
    const raw = dimMap((d) => w.grades.reduce((s, g) => s + g.grade.points[d], 0) / w.grades.length);
    const rawOveralls = w.grades.map((g) => g.rawOverall);
    const rawMean = rawOveralls.reduce((s, x) => s + x, 0) / rawOveralls.length;
    const spread =
      rawOveralls.length > 1
        ? Math.sqrt(rawOveralls.reduce((s, x) => s + (x - rawMean) ** 2, 0) / (rawOveralls.length - 1))
        : 0;
    const sorted = (samples.get(w.idea.ideaId) as number[]).slice().sort((x, y) => x - y);
    const interval: [number, number] =
      sorted.length > 0 ? [quantile(sorted, tail), quantile(sorted, 1 - tail)] : [overall, overall];
    const sideOverall = (pick: (g: NormalisedGrade) => boolean): number | null => {
      const subset = w.grades.filter(pick);
      if (subset.length === 0) return null;
      const meanZ = dimMap((d) => subset.reduce((s, g) => s + g.z[d], 0) / subset.length);
      return meanOfDims(toPoints(meanZ));
    };
    const letter = pointsToLetter(overall);
    return {
      ideaId: w.idea.ideaId,
      raw,
      rawOverall: meanOfDims(raw),
      final,
      overall,
      letter,
      dimLetters: {
        originality: pointsToLetter(final.originality),
        usefulness: pointsToLetter(final.usefulness),
        doability: pointsToLetter(final.doability),
        wow: pointsToLetter(final.wow),
      },
      band: bandOf(letter),
      z: zValues,
      overallZ: meanOfDims(zValues),
      overallZBeforeLength: zBefore,
      lengthAdjustment: w.lengthAdj,
      spread,
      interval: [Math.min(interval[0], overall), Math.max(interval[1], overall)],
      inTopGroup: false,
      rank: 0,
      graders: w.grades.length,
      juryOverall: mixed.jury ? meanOfDims(toPoints(mixed.jury)) : null,
      peerOverall: mixed.peer ? meanOfDims(toPoints(mixed.peer)) : null,
      sameFamilyOverall: sideOverall((g) => g.sameFamily),
      otherFamilyOverall: sideOverall((g) => !g.sameFamily),
      sameFamilyGraders: w.grades.filter((g) => g.sameFamily).length,
      above: above.get(w.idea.ideaId) ?? {},
    };
  });

  scores.sort((x, y) => y.overall - x.overall || x.ideaId.localeCompare(y.ideaId));
  const leader = scores[0];
  scores.forEach((s, i) => {
    s.rank = i + 1;
    s.inTopGroup = leader !== undefined && s.interval[1] >= leader.interval[0];
  });

  const graders: GraderRoundProfile[] = graderIds.map((id) => {
    const own = normalised.filter((g) => g.grade.graderId === id);
    const real = own.filter((g) => g.grade.target.kind === "idea").map((g) => g.rawOverall);
    const mean = real.length > 0 ? real.reduce((s, x) => s + x, 0) / real.length : 0;
    const sd =
      real.length > 1 ? Math.sqrt(real.reduce((s, x) => s + (x - mean) ** 2, 0) / (real.length - 1)) : 0;
    const first = own[0] as NormalisedGrade;
    return {
      graderId: id,
      graderKind: first.grade.graderKind,
      graderFamily: first.grade.graderFamily,
      gradesGiven: real.length,
      meanGiven: mean,
      sdGiven: sd,
      favouritismDelta: deltas.get(id) as FavouritismSums,
      favouritism: favouritismOf.get(id) ?? 0,
      weight: weightOf(id),
    };
  });

  return {
    ideas: scores,
    graders,
    lengthSlope,
    lengthControlled,
    weighting: input.graderWeights ? "heldout" : "equal",
  };
}
