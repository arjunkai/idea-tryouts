import {
  clicheHits,
  DUPLICATE_SIMILARITY,
  type FloorPick,
  type Pick,
  pickCandidate,
  pickWithFloor,
} from "@agent-city/shared";
import { cosine } from "../providers/types";
import type { ChosenCandidate, DescribeOutput, DivergeOutput, FrameOutput } from "../tasks";

/**
 * The town's half of the drafting steps (decision 199): how rare each framed candidate is against
 * the town's recent ideas, the pick, and what the writing call and the drafted event are handed.
 * The calls themselves are made by whoever drafts (a round, the focus check, the measure).
 */

/** The text a candidate and a recent idea are compared on: the same two parts for both. */
export const pickText = (i: { title: string; oneLiner: string }): string => `${i.title}. ${i.oneLiner}`;

/**
 * 1 minus each candidate's highest cosine similarity to a recent idea, or null for all when there
 * is nothing to compare with. Both lists must come from one embedding call, so one embedder.
 */
export function rarityAgainst(
  candidates: readonly number[][],
  recent: readonly number[][],
): Array<number | null> {
  if (recent.length === 0) return candidates.map(() => null);
  return candidates.map((c) => 1 - Math.max(...recent.map((r) => cosine(c, r))));
}

/** The pick, and the candidate as the writing call is handed it. */
export function chooseFromFrame(
  frame: FrameOutput,
  rarity: readonly (number | null)[],
): { pick: Pick; chosen: ChosenCandidate } {
  const pick = pickCandidate(frame.candidates, rarity);
  const c = frame.candidates[pick.index] as FrameOutput["candidates"][number];
  return {
    pick,
    chosen: {
      title: c.title,
      oneLiner: c.oneLiner,
      constraint: c.constraint,
      borrowed: c.borrowed,
      problem: frame.problems[Math.min(c.problem, frame.problems.length) - 1] ?? frame.problems[0] ?? "",
    },
  };
}

/** The candidates as the drafted event records them. */
export function recordedCandidates(frame: FrameOutput, rarity: readonly (number | null)[]) {
  return frame.candidates.map((c, i) => ({
    title: c.title,
    oneLiner: c.oneLiner,
    typicality: c.typicality,
    paysToday: c.paysToday,
    testable: c.testable,
    rarity: rarity[i] ?? null,
  }));
}

/**
 * Frame, pick, then write, given the three things a drafter does: the framing call, an embedding of
 * texts, and the writing call for the chosen candidate. Null when a call fails.
 */
export async function frameThenWrite<W>(steps: {
  frame: () => Promise<{ ok: true; data: FrameOutput } | { ok: false }>;
  embed: (texts: string[]) => Promise<number[][]>;
  recent: ReadonlyArray<{ title: string; oneLiner: string }>;
  write: (chosen: ChosenCandidate) => Promise<{ ok: true; data: W } | { ok: false }>;
}): Promise<{
  frame: FrameOutput;
  rarity: Array<number | null>;
  pick: Pick;
  chosen: ChosenCandidate;
  written: W;
} | null> {
  const framed = await steps.frame();
  if (!framed.ok) return null;
  const frame = framed.data;
  const texts = [...frame.candidates.map(pickText), ...steps.recent.map(pickText)];
  const vectors = steps.recent.length > 0 ? await steps.embed(texts) : [];
  const rarity =
    vectors.length === texts.length
      ? rarityAgainst(vectors.slice(0, frame.candidates.length), vectors.slice(frame.candidates.length))
      : frame.candidates.map(() => null);
  const { pick, chosen } = chooseFromFrame(frame, rarity);
  const written = await steps.write(chosen);
  if (!written.ok) return null;
  return { frame, rarity, pick, chosen, written: written.data };
}

// ── The diverging form (decision 264; research 65, sections 2 and 6) ──────────────────────────

export interface Shortlist {
  /** The bolder titles kept, in the order they were shortlisted. */
  titles: string[];
  /** Titles the cliché rules took out. */
  cliches: number;
  /** Titles taken out as near-duplicates of a recent idea or of an earlier title. */
  nearDuplicates: number;
}

/**
 * From the writer's bolder titles to the few that are described. Clichés out by rule; a title at or
 * above `DUPLICATE_SIMILARITY` to a recent idea's title, or to an earlier title of the same list,
 * out; then the rest are taken one at a time, each the least like those already taken (the first
 * the least like the town's recent ideas, or the first in the list with nothing to compare), so
 * the shortlist is spread across what the writer wrote. Fewer than two survivors: the clichés (never
 * a near-copy) come back in rather than leave the writer nothing. `vectors` holds one embedding per title, then one
 * per recent title; empty when there is no embedder (practice), and then only the rules apply and
 * the list's order decides.
 */
export function shortlistTitles(
  bolder: readonly string[],
  recentCount: number,
  vectors: readonly number[][],
  size: number,
): Shortlist {
  const titles = bolder.map((t) => t.trim()).filter((t) => t.length > 0);
  const haveVectors = vectors.length === titles.length + recentCount;
  const vec = (i: number) => vectors[i] as number[];
  const recentSims = (i: number): number[] =>
    haveVectors ? Array.from({ length: recentCount }, (_, r) => cosine(vec(i), vec(titles.length + r))) : [];
  const seen = new Set<string>();
  const kept: number[] = [];
  const clicheIdx: number[] = [];
  let nearDuplicates = 0;
  for (let i = 0; i < titles.length; i++) {
    const key = (titles[i] as string).toLowerCase();
    if (seen.has(key)) {
      nearDuplicates++;
      continue;
    }
    seen.add(key);
    const cliche = clicheHits(titles[i] as string).length > 0;
    // A clean title is held against the clean ones kept; a cliché, which may come back in, against all.
    const against = cliche ? [...kept, ...clicheIdx] : kept;
    const nearRecent = recentSims(i).some((sim) => sim >= DUPLICATE_SIMILARITY);
    const nearOwn = haveVectors && against.some((j) => cosine(vec(i), vec(j)) >= DUPLICATE_SIMILARITY);
    if (nearRecent || nearOwn) {
      nearDuplicates++;
      continue;
    }
    if (cliche) clicheIdx.push(i);
    else kept.push(i);
  }
  const pool = kept.length >= 2 ? kept : [...kept, ...clicheIdx].sort((a, b) => a - b);
  const chosen: number[] = [];
  const remaining = [...pool];
  while (chosen.length < size && remaining.length > 0) {
    let best = 0;
    if (haveVectors) {
      // The least like what is already taken; the first pick, the least like the town's recent ideas.
      const closeness = (i: number): number => {
        const against = chosen.length > 0 ? chosen.map((j) => cosine(vec(i), vec(j))) : recentSims(i);
        return against.length > 0 ? Math.max(...against) : 0;
      };
      for (let n = 1; n < remaining.length; n++) {
        if (closeness(remaining[n] as number) < closeness(remaining[best] as number)) best = n;
      }
    }
    chosen.push(remaining[best] as number);
    remaining.splice(best, 1);
  }
  return {
    titles: chosen.map((i) => titles[i] as string),
    // Clichés that did not reach the shortlist, whether or not they were let back in.
    cliches: clicheIdx.filter((i) => !chosen.includes(i)).length,
    nearDuplicates,
  };
}

/** The described candidates as the frame's shape, so the writing call and the board read them as before. */
export function describedAsFrame(described: DescribeOutput): FrameOutput {
  return {
    problems: described.candidates.map((c) => c.problem),
    rough: [],
    candidates: described.candidates.map((c, i) => ({
      title: c.title,
      oneLiner: c.oneLiner,
      problem: i + 1,
      changes: "mechanism" as const,
      constraint: c.constraint,
      borrowed: "",
      paysToday: c.paysToday,
      testable: c.testable,
      typicality: c.typicality,
    })),
  };
}

/**
 * Titles, then bolder; the rules and the embedder shortlist; the shortlist described; a floor
 * against the town's recent ideas, then quality; then the same writing call as the framing form.
 * Null when a call fails.
 */
export async function divergeThenWrite<W>(steps: {
  size: number;
  diverge: () => Promise<{ ok: true; data: DivergeOutput } | { ok: false }>;
  describe: (titles: string[]) => Promise<{ ok: true; data: DescribeOutput } | { ok: false }>;
  /** Null: no embedder (a practice writer), so only the rules shortlist. */
  embed: ((texts: string[]) => Promise<number[][]>) | null;
  recent: ReadonlyArray<{ title: string; oneLiner: string }>;
  write: (chosen: ChosenCandidate) => Promise<{ ok: true; data: W } | { ok: false }>;
}): Promise<{
  frame: FrameOutput;
  rarity: Array<number | null>;
  pick: FloorPick;
  chosen: ChosenCandidate;
  written: W;
  counts: { titles: number; cliches: number; nearDuplicates: number; described: number; floorEmpty: boolean };
} | null> {
  const diverged = await steps.diverge();
  if (!diverged.ok) return null;
  const bolder = diverged.data.bolder.length >= 2 ? diverged.data.bolder : diverged.data.titles;
  const titleVectors =
    steps.embed !== null ? await steps.embed([...bolder, ...steps.recent.map((r) => r.title)]) : [];
  const short = shortlistTitles(bolder, steps.recent.length, titleVectors, steps.size);
  if (short.titles.length === 0) return null;
  const described = await steps.describe(short.titles);
  if (!described.ok) return null;
  const frame = describedAsFrame(described.data);
  const texts = [...frame.candidates.map(pickText), ...steps.recent.map(pickText)];
  const vectors = steps.embed !== null && steps.recent.length > 0 ? await steps.embed(texts) : [];
  const rarity =
    vectors.length === texts.length
      ? rarityAgainst(vectors.slice(0, frame.candidates.length), vectors.slice(frame.candidates.length))
      : frame.candidates.map(() => null);
  const pick = pickWithFloor(
    frame.candidates.map((c, i) => ({ ...c, text: `${frame.problems[i] ?? ""} ${c.oneLiner}` })),
    rarity,
  );
  const c = frame.candidates[pick.index] as FrameOutput["candidates"][number];
  const chosen: ChosenCandidate = {
    title: c.title,
    oneLiner: c.oneLiner,
    constraint: c.constraint,
    borrowed: "",
    problem: frame.problems[pick.index] ?? "",
  };
  const written = await steps.write(chosen);
  if (!written.ok) return null;
  return {
    frame,
    rarity,
    pick,
    chosen,
    written: written.data,
    counts: {
      titles: diverged.data.titles.length,
      cliches: short.cliches,
      nearDuplicates: short.nearDuplicates,
      described: frame.candidates.length,
      floorEmpty: pick.floorEmpty,
    },
  };
}
