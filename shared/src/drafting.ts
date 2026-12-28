import type { WorldState } from "./state";

/**
 * The drafting steps (research 47, section 6.2; decision 199): frame problems before any
 * solution, write rough ideas, rewrite them bolder and distinct, then let two gates and the town's
 * own ideas pick, not the writer's guess at how typical its idea is.
 */

/** How far back the town's titles go in a drafting prompt, and how many at most. */
export const RECENT_TITLES = { rounds: 3, max: 30 } as const;

/**
 * Titles of the town's latest ideas, newest round first, so a writer can steer clear of them.
 * Practice ideas are shown only to a practice round and real ones only to a real round. Merged
 * copies are left out: their first copy is already there.
 */
export function recentTitles(
  state: WorldState,
  practice: boolean,
  privateAllowed: boolean,
  limits: { rounds: number; max: number } = RECENT_TITLES,
): string[] {
  return recentIdeas(state, practice, privateAllowed, limits).map((i) => i.title);
}

/**
 * The same ideas with their one line, which the pick compares candidates with. An idea from a
 * private brief's round goes only where a private brief could (`privateAllowed`: a local tower,
 * or one that does not train on what it is sent), as a notebook's private lessons do.
 */
export function recentIdeas(
  state: WorldState,
  practice: boolean,
  privateAllowed: boolean,
  limits: { rounds: number; max: number } = RECENT_TITLES,
): Array<{ title: string; oneLiner: string }> {
  // Rounds that have finished: the one being drafted has no ideas yet and must not take a place.
  const done = state.roundOrder.filter((id) => state.rounds[id]?.status !== "running");
  const order = new Map(done.slice(-limits.rounds).map((id, n) => [id, n]));
  const seen = new Set<string>();
  const out: Array<{ title: string; oneLiner: string }> = [];
  const ideas = Object.values(state.ideas)
    .filter(
      (i) =>
        order.has(i.roundId) &&
        i.mock === practice &&
        i.mergedInto === null &&
        // A pitch that carried text aimed at the graders is not shown to another writer.
        !i.flagged &&
        (privateAllowed || state.rounds[i.roundId]?.private !== true),
    )
    .sort((a, b) => (order.get(b.roundId) ?? 0) - (order.get(a.roundId) ?? 0) || a.id.localeCompare(b.id));
  for (const idea of ideas) {
    // What graders saw, once the sanitiser has been: the rules' cleaned title.
    const shown = idea.neutral ?? idea.current;
    const title = shown.title.trim();
    const key = title.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ title, oneLiner: shown.oneLiner });
    if (out.length >= limits.max) break;
  }
  return out;
}

export interface CandidateForPick {
  typicality: number;
  /** A group already pays for a worse fix. */
  paysToday: boolean;
  /** A real test could run within a month. */
  testable: boolean;
}

export interface Pick {
  /** 0-based position in the list. */
  index: number;
  /** What decided among the candidates that passed the gates. */
  by: "rarity" | "typicality";
  /** Whether any candidate passed both gates; when none did, every one was in the running. */
  gated: boolean;
}

/**
 * The pick: candidates that pass both gates (a group already paying for a worse fix, testable
 * within a month), then the one least like the town's recent ideas. The writer's own typicality
 * guess decides only when there is nothing of the town's to compare with, and breaks ties.
 * `rarity[i]` is 1 minus the candidate's highest similarity to a recent idea, or null.
 */
export function pickCandidate(
  candidates: readonly CandidateForPick[],
  rarity: readonly (number | null)[],
): Pick {
  if (candidates.length === 0) throw new Error("pickCandidate needs at least one candidate.");
  const all = candidates.map((_, i) => i);
  const passing = all.filter((i) => candidates[i]?.paysToday && candidates[i]?.testable);
  const pool = passing.length > 0 ? passing : all;
  const known = pool.every((i) => typeof rarity[i] === "number");
  const typical = (i: number): number => candidates[i]?.typicality ?? 1;
  const better = (i: number, j: number): boolean => {
    if (known) {
      const a = rarity[i] as number;
      const b = rarity[j] as number;
      if (a !== b) return a > b;
    }
    return typical(i) < typical(j) || (typical(i) === typical(j) && i < j);
  };
  let best = pool[0] as number;
  for (const i of pool) if (better(i, best)) best = i;
  return { index: best, by: known ? "rarity" : "typicality", gated: passing.length > 0 };
}

/**
 * How alike two ideas may be before the later one is a near-duplicate (research 65, step 3: dedupe
 * by embedding at 0.8 against the round and the town's recent ideas). A candidate this close to a
 * recent idea is out of the running; below it, how different it is no longer decides.
 */
export const DUPLICATE_SIMILARITY = 0.8;

/**
 * How concrete a candidate's problem is, by rules: 0 to 3 for a number, a time it happened and
 * what it cost. The rubric counts specificity the same way (rubric-v2, decision 206). A rule,
 * never the writer's opinion of its own idea (a writer judging its own ideas correlates under 0.2
 * with outside judges: Girotra, Terwiesch & Ulrich 2010).
 */
export function concreteness(text: string): number {
  const number = /\d/.test(text);
  const when =
    /\b(yesterday|today|tonight|last (week|month|year|night|term|season|spring|summer|autumn|winter|monday|tuesday|wednesday|thursday|friday|saturday|sunday)|this (week|month|morning|year)|(on|every) (mon|tues|wednes|thurs|fri|satur|sun)day|every (day|week|month|morning|evening|night|shift)|at (\d|noon|midnight|closing|opening))\b/i.test(
      text,
    );
  const cost =
    /([$£€]\s?\d)|\b\d[\d,.]*\s?(hours?|hrs?|minutes?|mins?|days?|weeks?|dollars|pounds|euros|customers?|clients?|orders?|bookings?|sales)\b/i.test(
      text,
    );
  return Number(number) + Number(when) + Number(cost);
}

export interface CandidateForFloorPick extends CandidateForPick {
  /** The candidate's problem and one line, read for `concreteness`. */
  text: string;
}

export interface FloorPick {
  index: number;
  by: "quality" | "typicality";
  gated: boolean;
  /** Whether every candidate was too close to a recent idea, so the floor let them all back in. */
  floorEmpty: boolean;
}

/**
 * The diverging form's pick (decision 264; research 65, step 3): being unlike the town's recent
 * ideas is a floor, not the prize. Candidates at or above `DUPLICATE_SIMILARITY` to a recent idea
 * are out; of the rest, those passing both gates; then the most concrete problem; then the
 * writer's typicality guess breaks ties, and the first in the list after that. Until a measured
 * judge ranks candidates in pairs (research 65, step 7) these rules are the quality.
 */
export function pickWithFloor(
  candidates: readonly CandidateForFloorPick[],
  rarity: readonly (number | null)[],
): FloorPick {
  if (candidates.length === 0) throw new Error("pickWithFloor needs at least one candidate.");
  const all = candidates.map((_, i) => i);
  const above = all.filter((i) => {
    const r = rarity[i];
    return typeof r !== "number" || 1 - r < DUPLICATE_SIMILARITY;
  });
  const floored = above.length > 0 ? above : all;
  const passing = floored.filter((i) => candidates[i]?.paysToday && candidates[i]?.testable);
  const pool = passing.length > 0 ? passing : floored;
  const score = (i: number): number => concreteness(candidates[i]?.text ?? "");
  const typical = (i: number): number => candidates[i]?.typicality ?? 1;
  let best = pool[0] as number;
  for (const i of pool) {
    if (score(i) > score(best) || (score(i) === score(best) && typical(i) < typical(best))) best = i;
  }
  // Quality decided only if the pick is strictly more concrete than every other in the running.
  const byQuality = pool.every((i) => i === best || score(i) < score(best));
  return {
    index: best,
    by: byQuality && pool.length > 1 ? "quality" : "typicality",
    gated: passing.length > 0,
    floorEmpty: above.length === 0,
  };
}
