import {
  CALIBRATION_EXAMPLES,
  DIMENSIONS,
  type Dimension,
  type IdeaFields,
  letterToPoints,
  type ModelFamily,
  pearson,
  RUBRIC_PHRASINGS,
  type RubricPhrasing,
  rngFromString,
  VOICE_GRADE_REASONS,
} from "@agent-city/shared";
import { z } from "zod";
import type { App } from "../app";
import {
  BLANK_REASONS,
  type JuryPromptVersion,
  juryGradePrompt,
  peerGradePrompt,
  type ReasonStyle,
} from "../prompts";
import { gradeLineByLine } from "../round/grading";
import { type GradeLine, type GradeSet, gradeLineOutput, gradeOutput } from "../tasks";
import { type AbJudge, pairedInterval } from "./ideas-ab";

/**
 * Before and after for a change to how ideas are graded (decisions 206 and 207). A rubric change
 * leaves the ideas as they were, so `eval:ideas` cannot see it; this measure grades the same stored
 * pairs (from `eval:ideas` runs) once per way of grading, and asks of each way:
 *
 * - **agreement with the head-to-head**: on pairs where the comparer picked the same idea in both
 *   orders, does the way's mean of the four lines prefer that idea too? Si et al. (2024) found
 *   experts agree on such a pick 56% of the time, chance being 50%;
 * - **agreement with the held-out grades** on the same pairs (wording H), where they differ;
 * - **halo**: the correlation between originality and usefulness over every idea graded, and the
 *   mean over all six pairs of lines. People's ratings of novelty and usefulness pull against each
 *   other (r about -0.5, Diedrich et al. 2015); a judge that lets one line lift the others pushes
 *   them up together (Stureborg et al. 2024);
 * - **scale**: the spread of the letters given, and the share of A's.
 *
 * Every call goes through `callModel` with the run's id in its key, so a run carries on where it
 * stopped. The judges are whoever `eval:ideas` would seat; a 2B local judge is weak evidence.
 */

/**
 * Ways of grading. v1 and v2 are the rubric (decision 206). v2-cal adds the jury's calibration
 * examples, and v2-line grades one line per call with them, as the jury now does (decision 207).
 */
export const GRADING_WAYS = [
  "v1",
  "v2",
  "v2-cal",
  "v2-line",
  "v2-line-shared",
  // The same two forms without sample reasons, and with their facts left blank (research 98): "v2" is the
  // form the agents grade in, "v2-line" the judges'.
  "v2-own",
  "v2-line-own",
  "v2-blanks",
  "v2-line-blanks",
] as const;
export type GradingWay = (typeof GRADING_WAYS)[number];

/** A pair as an `eval:ideas` report stores it, with what its judges found. */
export interface StoredPair {
  source: string;
  index: number;
  before: IdeaFields;
  after: IdeaFields;
  /** The comparer's share for the after idea over both orders: 1, 0.5 or 0; null if a call failed. */
  wholeWins: number | null;
  /** Held-out wording H's mean grade for each side, when it graded the pair. */
  heldout: { before: number; after: number } | null;
  /** Whose verdict `wholeWins` and `heldout` are: the stored report's judge id, or null with none. */
  reference: string | null;
}

export const StoredReport = z.object({
  run: z.object({
    runId: z.string(),
    writer: z.object({ family: z.string() }),
    pairs: z.array(
      z.object({ index: z.number(), before: z.unknown().nullable(), after: z.unknown().nullable() }),
    ),
    verdicts: z.array(
      z.object({
        pair: z.number(),
        judgeId: z.string(),
        wholeWins: z.number().nullable(),
        grades: z.object({ before: z.number(), after: z.number() }).nullable(),
      }),
    ),
  }),
});

/** The judges whose verdicts a stored report holds, with how many pairs each one answered. */
export function storedJudges(report: z.infer<typeof StoredReport>): { judgeId: string; answered: number }[] {
  const counts = new Map<string, number>();
  for (const v of report.run.verdicts) {
    const answered = v.wholeWins !== null || v.grades !== null ? 1 : 0;
    counts.set(v.judgeId, (counts.get(v.judgeId) ?? 0) + answered);
  }
  return [...counts].map(([judgeId, answered]) => ({ judgeId, answered }));
}

/**
 * The pairs of one stored report that have both sides, each with one judge's verdicts: `against`'s
 * when named, else the judge that answered the most pairs (decision 308: taking the first verdict
 * read Gemini's empty ones on `diverge-24c` and never Groq's sixteen).
 */
export function storedPairs(report: z.infer<typeof StoredReport>, against?: string): StoredPair[] {
  const judges = storedJudges(report);
  const reference =
    against ?? [...judges].sort((a, b) => b.answered - a.answered).find((j) => j.answered > 0)?.judgeId;
  const out: StoredPair[] = [];
  for (const pair of report.run.pairs) {
    if (!pair.before || !pair.after) continue;
    const verdict =
      reference === undefined
        ? undefined
        : report.run.verdicts.find((v) => v.pair === pair.index && v.judgeId === reference);
    out.push({
      source: report.run.runId,
      index: pair.index,
      before: pair.before as IdeaFields,
      after: pair.after as IdeaFields,
      wholeWins: verdict?.wholeWins ?? null,
      heldout: verdict?.grades ? { before: verdict.grades.before, after: verdict.grades.after } : null,
      reference: verdict ? verdict.judgeId : null,
    });
  }
  return out;
}

/** How the reasons of a pair read: how many were the prompt's own samples, and how many named the idea. */
export interface ReasonCounts {
  reasons: number;
  copied: number;
  /** Reasons sharing a word of five letters or more with the idea they are about. */
  aboutIdea: number;
}

const plain = (text: string): string =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}$]+/gu, " ")
    .trim();
/** Every reason a grading prompt has ever shown a grader: the register's samples, the scale's, the blanks. */
const SHOWN: ReadonlySet<string> = new Set(
  [
    ...VOICE_GRADE_REASONS.map((e) => e.reason),
    ...CALIBRATION_EXAMPLES.flatMap((e) => DIMENSIONS.map((d) => e.grades[d].reason)),
    ...Object.values(BLANK_REASONS),
  ].map(plain),
);

export function countReasons(
  sets: readonly { idea: IdeaFields; reasons: readonly string[] }[],
): ReasonCounts {
  const out: ReasonCounts = { reasons: 0, copied: 0, aboutIdea: 0 };
  for (const { idea, reasons } of sets) {
    const words = new Set(
      plain(
        Object.values(idea)
          .filter((v) => typeof v === "string")
          .join(" "),
      )
        .split(" ")
        .filter((w) => w.length >= 5),
    );
    for (const reason of reasons) {
      out.reasons += 1;
      const text = plain(reason);
      // A blank left in is a copy too, whatever else was filled in.
      if (SHOWN.has(text) || /\[[^\]]+\]/.test(reason)) out.copied += 1;
      else if (text.split(" ").some((w) => words.has(w))) out.aboutIdea += 1;
    }
  }
  return out;
}

export interface WayGrades {
  /** Absent in reports made before it was counted. */
  counts?: ReasonCounts;
  way: GradingWay;
  judgeId: string;
  source: string;
  pair: number;
  before: Record<Dimension, number>;
  after: Record<Dimension, number>;
}

export interface RubricRunOptions {
  runId: string;
  pairs: readonly StoredPair[];
  judges: readonly AbJudge[];
  ways: readonly GradingWay[];
  /** The writer's family: a judge of that family sits out. */
  writerFamily: string;
  /** Seat a judge of the writer's own family too: its agreement means little, its copying is what is asked. */
  ownFamily?: boolean;
  log?: (line: string) => void;
  signal?: AbortSignal;
}

export async function runRubricAb(app: App, options: RubricRunOptions): Promise<WayGrades[]> {
  const log = options.log ?? (() => undefined);
  const signal = options.signal ?? new AbortController().signal;
  const out: WayGrades[] = [];
  for (const judge of options.judges) {
    if (judge.family === options.writerFamily && !options.ownFamily) continue;
    for (const way of options.ways) {
      for (const pair of options.pairs) {
        const graded = await gradePair(app, judge, way, pair, options.runId, signal);
        if (graded) out.push(graded);
      }
      log(`  ${judge.id}, ${way}: ${options.pairs.length} pairs graded.`);
    }
  }
  return out;
}

async function gradePair(
  app: App,
  judge: AbJudge,
  way: GradingWay,
  pair: StoredPair,
  runId: string,
  signal: AbortSignal,
): Promise<WayGrades | null> {
  // The same draws for every way, so only the way differs between them.
  const rng = rngFromString(`${runId}|${pair.source}|${pair.index}|draws`);
  const phrasing = rng.pick(RUBRIC_PHRASINGS) as RubricPhrasing;
  const dimOrder = rng.sample(DIMENSIONS, DIMENSIONS.length) as Dimension[];
  const afterFirst = rng.chance(0.5);
  const items = afterFirst
    ? [
        { key: "X1", idea: pair.after },
        { key: "X2", idea: pair.before },
      ]
    : [
        { key: "X1", idea: pair.before },
        { key: "X2", idea: pair.after },
      ];
  const version: JuryPromptVersion =
    way === "v1"
      ? "grade@2"
      : way === "v2" || way === "v2-own" || way === "v2-blanks"
        ? "grade@3"
        : way === "v2-line-shared"
          ? "grade@5"
          : "grade@4";
  const style: ReasonStyle = way.endsWith("-own") ? "own" : way.endsWith("-blanks") ? "blanks" : "samples";
  const oneLine = way.startsWith("v2-line");
  const keys = ["X1", "X2"];
  const ask = <T>(lines: readonly Dimension[], schema: z.ZodType<T>, tag: string) => {
    const prompt = juryGradePrompt(
      phrasing,
      lines,
      items,
      rngFromString(`${runId}|${pair.source}|${pair.index}|voices`),
      judge.family as ModelFamily,
      version,
      style,
    );
    return app.calls.callModel({
      towerId: judge.towerId,
      actorId: null,
      providerId: judge.providerId,
      model: judge.model,
      purpose: "grade",
      step: null,
      roundId: null,
      template: style === "samples" ? version : `${version}-${style}`,
      system: prompt.system,
      prompt: prompt.prompt,
      schema,
      input: {
        kind: "grade",
        graderId: judge.id,
        phrasing,
        dimOrder: lines,
        items,
        roundSeed: `${runId}|${pair.index}`,
      },
      // The four-line ways keep the key they were first run with, so a run carries on.
      cacheKey: [runId, judge.id, way, pair.source, `pair-${pair.index}`, ...(tag ? [tag] : [])],
      temperature: 0,
      signal,
    });
  };
  const data: Record<string, GradeSet> | null = oneLine
    ? await gradeLineByLine(dimOrder, keys, async (line) => {
        const result = await ask([line], gradeLineOutput(keys, line), line);
        if (!result.ok) return null;
        const out: Record<string, GradeLine> = {};
        for (const key of keys) {
          const grade = result.data[key]?.[line];
          if (grade) out[key] = grade;
        }
        return out;
      })
    : await ask(dimOrder, gradeOutput(keys, dimOrder), "").then((r) => (r.ok ? r.data : null));
  if (!data) return null;
  const afterKey = afterFirst ? "X1" : "X2";
  const beforeKey = afterFirst ? "X2" : "X1";
  const points = (key: string): Record<Dimension, number> | null => {
    const set = data[key];
    if (!set) return null;
    const out = {} as Record<Dimension, number>;
    for (const d of DIMENSIONS) out[d] = letterToPoints(set[d].letter);
    return out;
  };
  const before = points(beforeKey);
  const after = points(afterKey);
  if (!before || !after) return null;
  const reasonsOf = (key: string) => DIMENSIONS.map((d) => data[key]?.[d]?.reason ?? "");
  const counts = countReasons([
    { idea: pair.before, reasons: reasonsOf(beforeKey) },
    { idea: pair.after, reasons: reasonsOf(afterKey) },
  ]);
  return { way, judgeId: judge.id, source: pair.source, pair: pair.index, before, after, counts };
}

export interface PeerCopying extends ReasonCounts {
  style: ReasonStyle;
  batches: number;
  failed: number;
  /** Spread of the letters given, in points, and the share of A's: a change of words must not flatten them. */
  spread: number;
  shareA: number;
}

/**
 * How often the agents hand back a sample, in the form they really grade in: a persona, several ideas at once, four lines a
 * call. In rounds they did far more than any judge of two ideas (research 98; 134 of 1,744 reasons of the local writers).
 */
export async function measurePeerCopying(
  app: App,
  options: {
    runId: string;
    pairs: readonly StoredPair[];
    judge: AbJudge;
    styles: readonly ReasonStyle[];
    batch: number;
    log?: (line: string) => void;
  },
): Promise<PeerCopying[]> {
  const { judge, runId, batch } = options;
  const staff = Object.values(app.store.state.agents).filter((a) => a.towerId === judge.towerId);
  const ideas = options.pairs.flatMap((p) => [p.before, p.after]);
  const out: PeerCopying[] = [];
  for (const style of options.styles) {
    const sets: { idea: IdeaFields; reasons: string[] }[] = [];
    const points: number[] = [];
    let batches = 0;
    let failed = 0;
    for (let from = 0; from + batch <= ideas.length; from += batch) {
      const agent = staff[(from / batch) % staff.length];
      if (!agent) break;
      const rng = rngFromString(`${runId}|peers|${from}`);
      const phrasing = rng.pick(RUBRIC_PHRASINGS) as RubricPhrasing;
      const dimOrder = rng.sample(DIMENSIONS, DIMENSIONS.length) as Dimension[];
      const items = ideas.slice(from, from + batch).map((idea, i) => ({ key: `X${i + 1}`, idea }));
      const keys = items.map((i) => i.key);
      const persona = {
        profile: agent.profile,
        towerName: "Ollama Tower",
        family: judge.family as ModelFamily,
      };
      const prompt = peerGradePrompt(persona, phrasing, dimOrder, items, rng, style);
      const result = await app.calls.callModel({
        towerId: judge.towerId,
        actorId: null,
        providerId: judge.providerId,
        model: judge.model,
        purpose: "grade",
        step: null,
        roundId: null,
        template: style === "samples" ? "peer-grade" : `peer-grade-${style}`,
        system: prompt.system,
        prompt: prompt.prompt,
        schema: gradeOutput(keys, dimOrder),
        input: {
          kind: "grade",
          graderId: agent.id,
          phrasing,
          dimOrder,
          items,
          roundSeed: `${runId}|${from}`,
        },
        cacheKey: [runId, "peers", style, String(from), String(batch)],
        signal: new AbortController().signal,
      });
      batches += 1;
      if (!result.ok) {
        failed += 1;
        continue;
      }
      for (const item of items) {
        const set = result.data[item.key];
        if (!set) continue;
        sets.push({ idea: item.idea, reasons: DIMENSIONS.map((d) => set[d].reason) });
        points.push(...DIMENSIONS.map((d) => letterToPoints(set[d].letter)));
      }
    }
    const mean = points.reduce((s, x) => s + x, 0) / Math.max(1, points.length);
    out.push({
      style,
      batches,
      failed,
      ...countReasons(sets),
      spread: Math.sqrt(points.reduce((s, x) => s + (x - mean) ** 2, 0) / Math.max(1, points.length - 1)),
      shareA: points.filter((x) => x >= 3.7 - 1e-9).length / Math.max(1, points.length),
    });
    options.log?.(`  agents, ${style}: ${batches} batches of ${batch}.`);
  }
  return out;
}

type Interval = ReturnType<typeof pairedInterval>;

export interface WaySummary {
  way: GradingWay;
  judgeId: string;
  pairs: number;
  /** Agreement with the comparer's pick, on pairs it picked the same way in both orders. */
  agreeHeadToHead: Interval;
  /** Agreement with the held-out wording's preference, where it had one. */
  agreeHeldout: Interval;
  /** Originality against usefulness over every idea graded, with a 90% bootstrap interval. */
  originalityUsefulness: { r: number; low: number; high: number; n: number } | null;
  /** The mean correlation over all six pairs of lines. */
  meanInterLine: number | null;
  /** Spread of all the letters given, in points; share of letters in the A band. */
  spread: number;
  shareA: number;
  /** After minus before, mean of the four lines. */
  afterMinusBefore: Interval;
  /** Reasons that were the prompt's own, and reasons that named something in the idea. */
  counts: ReasonCounts;
}

const mean4 = (v: Record<Dimension, number>): number => DIMENSIONS.reduce((s, d) => s + v[d], 0) / 4;

/** Agreement of a preference with another: 1 the same, 0 the other, 0.5 when the way ties. */
function agreement(wayDiff: number, otherDiff: number): number {
  if (Math.abs(wayDiff) < 1e-9) return 0.5;
  return Math.sign(wayDiff) === Math.sign(otherDiff) ? 1 : 0;
}

export function summariseWay(
  grades: readonly WayGrades[],
  pairs: readonly StoredPair[],
  way: GradingWay,
  judgeId: string,
  seed: string,
): WaySummary {
  const mine = grades.filter((g) => g.way === way && g.judgeId === judgeId);
  const pairOf = (g: WayGrades) => pairs.find((p) => p.source === g.source && p.index === g.pair);
  const rng = (tag: string) => rngFromString(`${seed}|${way}|${judgeId}|${tag}`);
  const h2h: number[] = [];
  const heldout: number[] = [];
  const diffs: number[] = [];
  for (const g of mine) {
    const diff = mean4(g.after) - mean4(g.before);
    diffs.push(diff);
    const pair = pairOf(g);
    if (!pair) continue;
    if (pair.wholeWins === 1 || pair.wholeWins === 0)
      h2h.push(agreement(diff, pair.wholeWins === 1 ? 1 : -1));
    if (pair.heldout && Math.abs(pair.heldout.after - pair.heldout.before) > 1e-9)
      heldout.push(agreement(diff, pair.heldout.after - pair.heldout.before));
  }
  const ideas = mine.flatMap((g) => [g.before, g.after]);
  const all = ideas.flatMap((v) => DIMENSIONS.map((d) => v[d]));
  const avg = all.length > 0 ? all.reduce((s, x) => s + x, 0) / all.length : 0;
  const spread =
    all.length > 1 ? Math.sqrt(all.reduce((s, x) => s + (x - avg) ** 2, 0) / (all.length - 1)) : 0;
  const lines: number[] = [];
  for (let i = 0; i < DIMENSIONS.length; i++)
    for (let j = i + 1; j < DIMENSIONS.length; j++) {
      const a = DIMENSIONS[i] as Dimension;
      const b = DIMENSIONS[j] as Dimension;
      const r = pearson(
        ideas.map((v) => v[a]),
        ideas.map((v) => v[b]),
      );
      if (Number.isFinite(r)) lines.push(r);
    }
  return {
    way,
    judgeId,
    pairs: mine.length,
    agreeHeadToHead: pairedInterval(h2h, rng("h2h")),
    agreeHeldout: pairedInterval(heldout, rng("heldout")),
    originalityUsefulness: correlationInterval(
      ideas.map((v) => v.originality),
      ideas.map((v) => v.usefulness),
      rng("ou"),
    ),
    meanInterLine: lines.length > 0 ? lines.reduce((s, x) => s + x, 0) / lines.length : null,
    spread,
    shareA: all.length > 0 ? all.filter((x) => x >= 3.7 - 1e-9).length / all.length : 0,
    afterMinusBefore: pairedInterval(diffs, rng("diff")),
    counts: mine.reduce<ReasonCounts>(
      (sum, g) => ({
        reasons: sum.reasons + (g.counts?.reasons ?? 0),
        copied: sum.copied + (g.counts?.copied ?? 0),
        aboutIdea: sum.aboutIdea + (g.counts?.aboutIdea ?? 0),
      }),
      { reasons: 0, copied: 0, aboutIdea: 0 },
    ),
  };
}

/** The two open questions of decisions 300 and 302: each new way against the way it would replace. */
export const WAY_QUESTIONS: readonly { way: GradingWay; against: GradingWay; question: string }[] = [
  { way: "v2-cal", against: "v2", question: "Calibration examples against none" },
  { way: "v2-line-shared", against: "v2-line", question: "The shared part first (grade@5) against grade@4" },
  { way: "v2-own", against: "v2", question: "The agents' form: no sample reasons against samples" },
  { way: "v2-blanks", against: "v2", question: "The agents' form: samples with blanks against samples" },
  { way: "v2-line-own", against: "v2-line", question: "The judges' form: no sample reasons against samples" },
  {
    way: "v2-line-blanks",
    against: "v2-line",
    question: "The judges' form: samples with blanks against samples",
  },
];

export interface WayComparison {
  way: GradingWay;
  against: GradingWay;
  judgeId: string;
  /** Per pair, the way's agreement with the reference's pick minus the other way's. */
  headToHead: Interval;
  /** The same against the reference's held-out grades. */
  heldout: Interval;
}

/**
 * One way against another on the same pairs, graded by the same judge: the paired difference in
 * agreement with the reference judge, so pairs both ways find easy or hard cancel out. Only pairs
 * both ways graded count.
 */
export function compareWays(
  grades: readonly WayGrades[],
  pairs: readonly StoredPair[],
  way: GradingWay,
  against: GradingWay,
  judgeId: string,
  seed: string,
): WayComparison {
  const diffOf = (g: WayGrades) => mean4(g.after) - mean4(g.before);
  const find = (w: GradingWay, p: StoredPair) =>
    grades.find((g) => g.way === w && g.judgeId === judgeId && g.source === p.source && g.pair === p.index);
  const h2h: number[] = [];
  const heldout: number[] = [];
  for (const pair of pairs) {
    const a = find(way, pair);
    const b = find(against, pair);
    if (!a || !b) continue;
    if (pair.wholeWins === 1 || pair.wholeWins === 0) {
      const pick = pair.wholeWins === 1 ? 1 : -1;
      h2h.push(agreement(diffOf(a), pick) - agreement(diffOf(b), pick));
    }
    if (pair.heldout && Math.abs(pair.heldout.after - pair.heldout.before) > 1e-9) {
      const pref = pair.heldout.after - pair.heldout.before;
      heldout.push(agreement(diffOf(a), pref) - agreement(diffOf(b), pref));
    }
  }
  const rng = (tag: string) => rngFromString(`${seed}|${way}-${against}|${judgeId}|${tag}`);
  return {
    way,
    against,
    judgeId,
    headToHead: pairedInterval(h2h, rng("h2h")),
    heldout: pairedInterval(heldout, rng("heldout")),
  };
}

/** Pearson's r with a 90% bootstrap interval over the points. Null under five points or no spread. */
export function correlationInterval(
  a: readonly number[],
  b: readonly number[],
  rng: { int(n: number): number },
  resamples = 2000,
): { r: number; low: number; high: number; n: number } | null {
  if (a.length < 5 || a.length !== b.length) return null;
  const r = pearson(a, b);
  if (!Number.isFinite(r)) return null;
  const draws: number[] = [];
  for (let k = 0; k < resamples; k++) {
    const idx = a.map(() => rng.int(a.length));
    const value = pearson(
      idx.map((i) => a[i] as number),
      idx.map((i) => b[i] as number),
    );
    if (Number.isFinite(value)) draws.push(value);
  }
  if (draws.length < resamples / 2) return { r, low: r, high: r, n: a.length };
  draws.sort((x, y) => x - y);
  return {
    r,
    low: draws[Math.floor(draws.length * 0.05)] as number,
    high: draws[Math.floor(draws.length * 0.95)] as number,
    n: a.length,
  };
}
