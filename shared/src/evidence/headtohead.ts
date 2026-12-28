import type { Rng } from "../rng";
import type { IdeaState, WorldState } from "../state";
import { shortlistedIdeas } from "./card";
import { judgeSetKey } from "./integrity";
import { bradleyTerry, bradleyTerryGroups, type PairResult, ranks } from "./stats";

/**
 * Stage C of the evidence card: the head-to-head tournament
 * (docs/grading-design.md, stage C). Everything here is a pure rule; the
 * server makes the calls.
 *
 * - It runs on the ideas the user shortlisted, or else on the top five of a
 *   brief's pool by screening score.
 * - Each pair is asked in both orders. When the two orders disagree the pair
 *   is a tie, and the disagreement counts towards the judge's position-flip
 *   rate.
 * - Pairs are drawn in Swiss rounds (decision 273; research 65, step 7): each
 *   round pairs every idea once with its nearest neighbour in the current
 *   standing that it has not met, for about five rounds, instead of a full
 *   round-robin. Strengths are Bradley–Terry; ideas the comparisons can't
 *   separate stay in one group.
 * - It can take one round's ideas, so the owner can see a measured judge's
 *   order of a whole round before shortlisting (decision 273).
 */

/** The tournament's rules: Swiss rounds since decision 273 (head-to-head@1 asked neighbours up to 2n pairs). */
export const HEAD_TO_HEAD_VERSION = "head-to-head@2";
/**
 * The one question asked of a pair. Unchanged by the schedule, so an answer cached under the
 * first rules is still the answer: the cache is keyed on this, not on the tournament's version.
 */
export const HEAD_TO_HEAD_PAIR_VERSION = "head-to-head@1";

/** The most ideas one tournament takes from the shortlist. */
export const HEAD_TO_HEAD_MAX = 8;
/** The most ideas one tournament takes from a round: past twelve, five Swiss rounds sort too little. */
export const HEAD_TO_HEAD_ROUND_MAX = 12;
/** How many ideas the fallback takes from a brief's pool. */
export const HEAD_TO_HEAD_TOP = 5;
/** Swiss rounds a tournament plays: five sorted ideas far better than one in research 65's source. */
export const SWISS_ROUNDS = 5;

export interface HeadToHeadField {
  ideas: IdeaState[];
  /** How many there were to take them from: more than `ideas` when the most a tournament takes cut some off. */
  of: number;
  source: "shortlist" | "top_screening" | "round";
  /** Practice ideas, compared by practice judges: for learning the row, not evidence. */
  practice: boolean;
}

function topByScreening(pool: IdeaState[], keep: IdeaState[], take: number): IdeaState[] {
  // Rank only among ideas checked by the same judges: the largest such group.
  const bySet = new Map<string, IdeaState[]>();
  for (const idea of pool) {
    const checklist = idea.evidence.checklist;
    if (checklist?.status !== "run" || checklist.screening === null) continue;
    const key = judgeSetKey(checklist.judges.map((j) => j.judgeId));
    bySet.set(key, [...(bySet.get(key) ?? []), idea]);
  }
  const largest = [...bySet.entries()].sort(
    (a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]),
  )[0]?.[1];
  const ranked = (largest ?? [])
    .slice()
    .sort(
      (a, b) =>
        (b.evidence.checklist?.screening ?? 0) - (a.evidence.checklist?.screening ?? 0) ||
        a.id.localeCompare(b.id),
    );
  const out = [...keep];
  for (const idea of ranked) {
    if (out.length >= take) break;
    if (!out.some((i) => i.id === idea.id)) out.push(idea);
  }
  return out;
}

/**
 * A finished round's ideas, in the order drafted (never by grade), the first twelve; null when
 * fewer than two have a neutral text to compare.
 */
export function roundField(state: WorldState, roundId: string): HeadToHeadField | null {
  const round = state.rounds[roundId];
  if (round?.status !== "finished") return null;
  const ideas = round.ideaIds
    .map((id) => state.ideas[id])
    .filter((i): i is IdeaState => i !== undefined && i.mergedInto === null && i.neutral !== null)
    .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
  return ideas.length >= 2
    ? {
        ideas: ideas.slice(0, HEAD_TO_HEAD_ROUND_MAX),
        of: ideas.length,
        source: "round",
        practice: round.league === "mock",
      }
    : null;
}

/**
 * Which ideas a tournament would compare right now, or null when there are
 * fewer than two. Real and practice ideas never share a tournament. With a
 * round named, that round's ideas.
 */
export function headToHeadField(state: WorldState, roundId?: string): HeadToHeadField | null {
  if (roundId !== undefined) return roundField(state, roundId);
  const all = state.ideaOrder.map((id) => state.ideas[id] as IdeaState).filter((i) => i.mergedInto === null);
  const shortlisted = shortlistedIdeas(state).filter((i) => i.neutral !== null);
  const real = shortlisted.filter((i) => !i.mock);
  const practiceListed = shortlisted.filter((i) => i.mock);
  if (real.length >= 2)
    return { ideas: real.slice(0, HEAD_TO_HEAD_MAX), of: real.length, source: "shortlist", practice: false };
  if (real.length === 0 && practiceListed.length >= 2)
    return {
      ideas: practiceListed.slice(0, HEAD_TO_HEAD_MAX),
      of: practiceListed.length,
      source: "shortlist",
      practice: true,
    };

  // Fewer than two on the shortlist: the top of one brief's pool, with a lone shortlisted idea kept in.
  const lone = real[0] ?? practiceListed[0];
  const lastRound = state.rounds[state.roundOrder[state.roundOrder.length - 1] ?? ""];
  const briefId = lone?.briefId ?? lastRound?.briefId;
  if (!briefId) return null;
  const practice = lone ? lone.mock : lastRound?.league === "mock";
  const pool = all.filter((i) => i.briefId === briefId && i.mock === practice && i.neutral !== null);
  const ideas = topByScreening(pool, lone ? [lone] : [], HEAD_TO_HEAD_TOP);
  return ideas.length >= 2 ? { ideas, of: ideas.length, source: "top_screening", practice } : null;
}

/**
 * The ideas named, as Compare has them side by side: "Ask a judge to compare them" compared the ones saved last instead
 * (46). Practice and real ideas never share one, so the kind there is more of is compared, real first where they tie.
 */
export function ideasField(
  state: WorldState,
  named: readonly Pick<IdeaState, "id">[],
): HeadToHeadField | null {
  const ideas = [...new Set(named.map((i) => i.id))]
    .map((id) => state.ideas[id])
    .filter((i): i is IdeaState => i !== undefined && i.mergedInto === null && i.neutral !== null);
  const real = ideas.filter((i) => !i.mock);
  const pretend = ideas.filter((i) => i.mock);
  const picked = pretend.length > real.length ? pretend : real;
  return picked.length >= 2
    ? {
        ideas: picked.slice(0, HEAD_TO_HEAD_MAX),
        of: picked.length,
        source: "shortlist",
        practice: picked === pretend,
      }
    : null;
}

/**
 * What another run would change, and what it never can: ideas it would compare that the last run left
 * out, and ideas side by side on Decide that it leaves out whatever is pressed, since practice and real
 * ideas never share a tournament.
 */
export function headToHeadGaps(
  field: Pick<HeadToHeadField, "ideas" | "practice"> | null,
  last: { ideaIds: readonly string[] } | null,
  shown: readonly Pick<IdeaState, "id" | "mock">[],
): { fresh: number; otherKind: number } {
  if (!field) return { fresh: 0, otherKind: 0 };
  return {
    fresh: last ? field.ideas.filter((i) => !last.ideaIds.includes(i.id)).length : 0,
    otherKind: shown.filter((i) => i.mock !== field.practice).length,
  };
}

export interface HeadToHeadCandidate {
  id: string;
  family: string;
  /** Runs on this machine (a local or practice model). */
  local: boolean;
  /** The lab's measured accuracy, or null while the judge is unmeasured. */
  auc: number | null;
}

/**
 * Pick the judges. Never one from an author's family. The one or two best
 * measured judges from different families; until any is measured, the first
 * eligible cloud judge in the configured order, else the local ones (two
 * families at most). `candidates` must already be in config order and
 * already filtered for what may run (keys, privacy, paid towers).
 */
export function pickHeadToHeadJudges<T extends HeadToHeadCandidate>(
  candidates: readonly T[],
  authorFamilies: readonly string[],
): { judges: T[]; measured: boolean } {
  const eligible = candidates.filter((c) => !authorFamilies.includes(c.family));
  const distinct = (list: readonly T[], take: number): T[] => {
    const out: T[] = [];
    for (const judge of list) {
      if (out.length >= take) break;
      if (!out.some((j) => j.family === judge.family)) out.push(judge);
    }
    return out;
  };
  const measured = eligible
    .filter((c) => c.auc !== null)
    .sort((a, b) => (b.auc as number) - (a.auc as number) || a.id.localeCompare(b.id));
  if (measured.length > 0) return { judges: distinct(measured, 2), measured: true };
  const cloud = eligible.find((c) => !c.local);
  if (cloud) return { judges: [cloud], measured: false };
  return { judges: distinct(eligible, 2), measured: false };
}

/** Pairs a tournament of n ideas may ask: `SWISS_ROUNDS` rounds of n/2 pairs, or a full round-robin when that is fewer. */
export function pairBudget(n: number): number {
  return Math.max(0, Math.min((n * (n - 1)) / 2, SWISS_ROUNDS * Math.floor(n / 2)));
}

export const pairKey = (a: string, b: string): string => (a < b ? `${a}|${b}` : `${b}|${a}`);

/**
 * One Swiss round (decision 273): the ideas in their current standing (Bradley–Terry on the
 * results so far; the starting order before any), and each, from the top, paired with the nearest
 * idea below it that is still free this round and that it has not met. Every idea plays at most
 * once a round; one may sit out when the count is odd or every free neighbour has been met.
 * Deterministic for the same inputs.
 */
export function swissPairs(
  ids: readonly string[],
  asked: ReadonlySet<string>,
  results: readonly PairResult[],
): Array<[string, string]> {
  if (ids.length < 2) return [];
  const order =
    results.length === 0
      ? [...ids]
      : (() => {
          const strength = bradleyTerry(ids, results, 60);
          const r = ranks(ids.map((id) => -(strength[id] as number)));
          return ids
            .map((id, i) => ({ id, rank: r[i] as number, at: i }))
            .sort((a, b) => a.rank - b.rank || a.at - b.at)
            .map((x) => x.id);
        })();
  const taken = new Set<string>();
  const out: Array<[string, string]> = [];
  for (let i = 0; i < order.length; i++) {
    const a = order[i] as string;
    if (taken.has(a)) continue;
    for (let j = i + 1; j < order.length; j++) {
      const b = order[j] as string;
      if (taken.has(b) || asked.has(pairKey(a, b))) continue;
      taken.add(a);
      taken.add(b);
      out.push([a, b]);
      break;
    }
  }
  return out;
}

export interface JudgedPair {
  a: string;
  b: string;
  judgeId: string;
  winner: "a" | "b" | "tie";
  /** The judge picked a different idea when the order was swapped. */
  flipped: boolean;
}

export function toPairResult(pair: JudgedPair): PairResult {
  return {
    a: pair.a,
    b: pair.b,
    winsA: pair.winner === "a" ? 1 : pair.winner === "tie" ? 0.5 : 0,
    winsB: pair.winner === "b" ? 1 : pair.winner === "tie" ? 0.5 : 0,
  };
}

export interface HeadToHeadResult {
  ideaId: string;
  /** Share of this idea's comparisons it won; a tie counts half. */
  winShare: number;
  strength: number;
  rank: number;
  rankLow: number;
  rankHigh: number;
  /** Ideas the comparisons can't separate share a group. 1 is the top group. */
  group: number;
  /** Comparisons this idea took part in. */
  compared: number;
}

/** Fit the tournament: Bradley–Terry strengths, bootstrap rank intervals, tied groups. */
export function scoreTournament(
  ids: readonly string[],
  pairs: readonly JudgedPair[],
  rng: Rng,
  resamples: number,
  level: number,
): HeadToHeadResult[] {
  const rows = bradleyTerryGroups(ids, pairs.map(toPairResult), rng, resamples, level);
  return rows.map((row) => ({
    ideaId: row.id,
    winShare: row.winShare,
    strength: row.strength,
    rank: row.rank,
    rankLow: row.rankLow,
    rankHigh: row.rankHigh,
    group: row.group,
    compared: pairs.filter((p) => p.a === row.id || p.b === row.id).length,
  }));
}

/** A judge's position-flip rate over every pair it has judged, or null before it has judged any. */
export function flipRate(flips: { pairs: number; flipped: number } | undefined): number | null {
  return !flips || flips.pairs === 0 ? null : flips.flipped / flips.pairs;
}
