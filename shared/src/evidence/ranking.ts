import { letterToPoints } from "../grades";
import { rngFromString } from "../rng";
import type { IdeaState, RoundState, WorldState } from "../state";
import { agreementOver, type RoundPair } from "./agree";
import { ideasToMark } from "./marking";

/**
 * The owner ranks each round's top ideas (decision 265; research 65, step 8). In Si et al. 2024
 * the author's own hand-picked ideas were the only set that scored higher overall than an AI
 * ranker's; a person's order is the one signal here that is not a model's. It is recorded as
 * events, never changes a grade, and is read later to see which judges agree with the owner.
 */

/**
 * On Decide, the idea the owner would test first, picked before any judge's reasons show (decision
 * 314; research 66, section 1: people who thought before seeing AI advice did better, and the risk
 * here is deferring to a persuasive judge at the pick). Recorded, never changes a grade.
 */
export interface OwnerPick {
  /** The ideas shown when the pick was made. */
  ideaIds: string[];
  pickedId: string | null;
  skipped: boolean;
  at: number;
}

/** Picks kept in state: older ones stay in the event log. */
export const PICKS_KEPT = 50;

/** The same set of ideas in any order. */
export function pickKey(ideaIds: readonly string[]): string {
  return [...ideaIds].sort().join("|");
}

/** The owner's pick (or skip) for exactly these ideas, or null when they have not been asked. */
export function pickFor(
  state: Pick<WorldState, "shortlistPicks">,
  ideaIds: readonly string[],
): OwnerPick | null {
  const key = pickKey(ideaIds);
  // Fewer of the ideas already picked from is no new question: nothing in it is unseen.
  return (
    state.shortlistPicks.find((p) => pickKey(p.ideaIds) === key) ??
    [...state.shortlistPicks]
      .reverse()
      .find(
        (p) =>
          ideaIds.length > 1 &&
          ideaIds.every((id) => p.ideaIds.includes(id)) &&
          (p.pickedId === null || ideaIds.includes(p.pickedId)),
      ) ??
    null
  );
}

/** At most this many ideas are ranked: past eight, an order by hand gets careless (research 65). */
export const RANK_MAX = 8;
/** A ranking needs two ideas to say anything. */
export const RANK_MIN = 2;
/** Agreement is not read on fewer ranked rounds than this. */
export const RANK_ROUNDS_MIN = 3;

export interface OwnerRanking {
  /** Idea ids, best first. Empty when the round was skipped. */
  order: string[];
  /** Made while the round's grades were hidden (decision 221), so not led by them. */
  blind: boolean;
  skipped: boolean;
  at: number;
}

/**
 * The ideas a round asks the owner to rank, in the order first shown: every idea not merged, in
 * the order drafted (never by grade, which would lead the owner). Past `RANK_MAX`, the first
 * drafted: the set must not change when the grades show, or a blind ranking would stop matching it,
 * and picking by grade while they hide would tell the owner which ideas graded well.
 */
export function ideasToRank(state: WorldState, roundId: string): IdeaState[] {
  const round = state.rounds[roundId];
  if (round?.status !== "finished") return [];
  const all = ideasToMark(state, round).sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
  return all.length < RANK_MIN ? [] : all.slice(0, RANK_MAX);
}

/** How many ideas the round has to rank before the cap: the page says so when it shows fewer. */
export function ideasInRound(state: WorldState, roundId: string): number {
  const round = state.rounds[roundId];
  return round ? ideasToMark(state, round).length : 0;
}

/**
 * The order the ideas to rank are first shown in: shuffled, the same for a round every time it is
 * opened. Items shown first are ranked higher whatever they say (Vriens et al. 2017, a primacy
 * effect), so a fixed order (the drafting order) would tilt every ranking the same way; a shuffle
 * spreads it as noise. Never by grade, which would lead the owner.
 */
export function rankStartOrder(state: WorldState, roundId: string): string[] {
  return rngFromString(`rank-start|${roundId}`).shuffle(ideasToRank(state, roundId).map((i) => i.id));
}

/** Whether `order` is exactly the round's ideas to rank, each once. */
export function validRanking(state: WorldState, roundId: string, order: readonly string[]): boolean {
  const ids = ideasToRank(state, roundId).map((i) => i.id);
  return (
    order.length === ids.length &&
    new Set(order).size === order.length &&
    order.every((id) => ids.includes(id))
  );
}

/**
 * The round the Idea board offers for ranking. First the newest round whose grades still hide and
 * that has no ranking or skip: it can still be ranked blind, which is what the office vote's check
 * counts, and its rating panel already says a ranking shows its grades (the owner ranked round 24
 * on 2026-12-20 and rounds 16 to 23 sat blind with no way to rank them). Otherwise the newest
 * finished round with ideas to rank, unless the owner skipped it: once ranked it shows the saved
 * order, which is the confirmation. Rounds whose grades show never queue up as a backlog.
 */
export function roundToRank(state: WorldState): RoundState | null {
  for (let i = state.roundOrder.length - 1; i >= 0; i--) {
    const r = state.rounds[state.roundOrder[i] as string];
    if (
      r?.status === "finished" &&
      r.gradesHidden === true &&
      !r.ranking &&
      ideasToRank(state, r.id).length > 0
    )
      return r;
  }
  for (let i = state.roundOrder.length - 1; i >= 0; i--) {
    const r = state.rounds[state.roundOrder[i] as string];
    if (r?.status !== "finished" || ideasToRank(state, r.id).length === 0) continue;
    return r.ranking?.skipped ? null : r;
  }
  return null;
}

/** Finished rounds still waiting for a ranking or a skip, newest first. */
export function roundsToRank(state: WorldState): RoundState[] {
  return state.roundOrder
    .map((id) => state.rounds[id])
    .filter(
      (r): r is RoundState =>
        r !== undefined &&
        r.status === "finished" &&
        r.ranking === null &&
        ideasToRank(state, r.id).length > 0,
    )
    .reverse();
}

/** Each pair of a ranking a grader's values reach: 1 in the owner's order, half a tie; a missing value is left out. */
function orderPairs(
  order: readonly string[],
  value: (ideaId: string) => number | null,
  round: string,
): RoundPair[] {
  const out: RoundPair[] = [];
  for (let i = 0; i < order.length; i++) {
    for (let j = i + 1; j < order.length; j++) {
      const better = value(order[i] as string);
      const worse = value(order[j] as string);
      if (better === null || worse === null) continue;
      // Two means of the same letters in another order differ in their last digit, and are a tie all the same.
      const tie = Math.abs(better - worse) < 1e-9;
      out.push({ round, agree: tie ? 0.5 : better > worse ? 1 : 0 });
    }
  }
  return out;
}

/**
 * How often a grader's values put two ideas in the owner's order, over every pair of a ranking:
 * a pair counts 1 when the values agree, half when they tie, and is left out when either is
 * missing.
 */
export function pairAgreement(
  order: readonly string[],
  value: (ideaId: string) => number | null,
): { agree: number; pairs: number } {
  const pairs = orderPairs(order, value, "");
  return { agree: pairs.reduce((s, p) => s + p.agree, 0), pairs: pairs.length };
}

export interface RankAgreement {
  /** "office" for the office vote as a whole, else a grader's id. */
  id: string;
  kind: "office" | "jury" | "peer";
  agree: number;
  pairs: number;
  /** Ranked rounds this grader graded in. */
  rounds: number;
  /** A 90% interval on the share `agree / pairs`, by bootstrap over rounds (decision 272). */
  low: number;
  high: number;
  /** Whether it rests on `RANK_ROUNDS_MIN` ranked rounds or more, and so may be shown. */
  readable: boolean;
}

/**
 * The real rounds the owner ranked while their grades were hidden, oldest first. A ranking made
 * with the grades showing may copy them, so agreeing with it would be circular: it never counts,
 * as in the office vote's standing (decision 272, after the review).
 */
export function blindRankedRounds(state: WorldState): RoundState[] {
  return state.roundOrder
    .map((id) => state.rounds[id])
    .filter(
      (r): r is RoundState =>
        r !== undefined && r.league === "real" && r.ranking !== null && !r.ranking.skipped && r.ranking.blind,
    );
}

/**
 * The real rounds the owner answered with Yes and No while their grades were hidden, and didn't rank: both answers are in
 * it, so it says that some ideas are better than others (decision 575). A ranking says more, and stands for its round.
 */
export function blindAnsweredRounds(state: WorldState): RoundState[] {
  return state.roundOrder
    .map((id) => state.rounds[id])
    .filter((r): r is RoundState => {
      if (r === undefined || r.status !== "finished" || r.league !== "real") return false;
      if (r.ranking && !r.ranking.skipped && r.ranking.blind) return false;
      const marks = ideasToMark(state, r).map((i) => i.blindMark);
      return marks.some((m) => m > 0) && marks.some((m) => m < 0);
    });
}

/** Each Yes of a round against each No, as a grader's values put them: 1 the owner's way round, half a tie. */
function answerPairs(
  ideas: readonly IdeaState[],
  value: (idea: IdeaState) => number | null,
  round: string,
): RoundPair[] {
  const yes = ideas.filter((i) => i.blindMark > 0);
  const no = ideas.filter((i) => i.blindMark < 0);
  return yes.flatMap((y) =>
    no.flatMap((n) => orderPairs([y.id, n.id], (id) => value(id === y.id ? y : n), round)),
  );
}

/** A grader's mean over the lines it gave an idea, in grade points; null if it did not grade it. */
function graderValue(idea: IdeaState, graderId: string): number | null {
  const mine = idea.grades.filter((g) => g.graderId === graderId);
  const points = mine.flatMap((g) => Object.values(g.grades).map((line) => letterToPoints(line.letter)));
  return points.length > 0 ? points.reduce((s, p) => s + p, 0) / points.length : null;
}

/**
 * How the office vote, and each grader in it, agree with the owner: over the real rounds the owner ranked blind, and
 * those answered with Yes and No, where every Yes should stand over every No (decision 575) (practice rankings never count, as practice grades never mix with real
 * ones). Read it only past `RANK_ROUNDS_MIN` rounds: pairs within a round are not independent.
 */
export function rankingAgreement(state: WorldState): RankAgreement[] {
  const kinds = new Map<string, RankAgreement["kind"]>();
  const pairsOf = new Map<string, RoundPair[]>();
  const add = (id: string, kind: RankAgreement["kind"], pairs: RoundPair[]): void => {
    if (pairs.length === 0) return;
    kinds.set(id, kind);
    pairsOf.set(id, [...(pairsOf.get(id) ?? []), ...pairs]);
  };
  for (const round of blindRankedRounds(state)) {
    const order = (round.ranking as OwnerRanking).order;
    const ideas = order.map((id) => state.ideas[id]).filter((i): i is IdeaState => i !== undefined);
    add(
      "office",
      "office",
      orderPairs(order, (id) => state.ideas[id]?.score?.overall ?? null, round.id),
    );
    const graders = new Map<string, "jury" | "peer">();
    for (const idea of ideas)
      for (const g of idea.grades) graders.set(g.graderId, g.graderKind === "peer" ? "peer" : "jury");
    for (const [graderId, kind] of graders)
      add(
        graderId,
        kind,
        orderPairs(
          order,
          (id) => {
            const idea = state.ideas[id];
            return idea ? graderValue(idea, graderId) : null;
          },
          round.id,
        ),
      );
  }
  for (const round of blindAnsweredRounds(state)) {
    const ideas = ideasToMark(state, round).filter((i) => i.blindMark !== 0);
    add(
      "office",
      "office",
      answerPairs(ideas, (i) => i.score?.overall ?? null, round.id),
    );
    const graders = new Map<string, "jury" | "peer">();
    for (const idea of ideas)
      for (const g of idea.grades) graders.set(g.graderId, g.graderKind === "peer" ? "peer" : "jury");
    for (const [graderId, kind] of graders)
      add(
        graderId,
        kind,
        answerPairs(ideas, (i) => graderValue(i, graderId), round.id),
      );
  }
  const rows: RankAgreement[] = [];
  for (const [id, pairs] of pairsOf) {
    const a = agreementOver(pairs, `ranking|${id}`);
    if (!a) continue;
    rows.push({
      id,
      kind: kinds.get(id) ?? "jury",
      agree: pairs.reduce((s, p) => s + p.agree, 0),
      pairs: a.pairs,
      rounds: a.rounds,
      low: a.low,
      high: a.high,
      readable: a.rounds >= RANK_ROUNDS_MIN,
    });
  }
  return rows.sort((a, b) => (a.kind === "office" ? -1 : b.kind === "office" ? 1 : a.id.localeCompare(b.id)));
}
