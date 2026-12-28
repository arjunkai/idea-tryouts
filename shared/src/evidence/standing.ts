import type { IdeaState, WorldState } from "../state";
import { type Agreement, agreementOfValues, type RoundValues } from "./agree";

export { type Agreement, agreementOfValues, agreementOver, permutationP } from "./agree";

/**
 * Whether the office vote has earned the word "evidence" (decision 208; research 47, section 6.5).
 *
 * Its letters are called AI graders' opinions, never evidence (decisions 208 and 516): language models ranked
 * research ideas at chance in the best study (Si et al. 2024), and nothing has shown an idea score
 * from a model predicting what happens in a market. The label changes only when the office vote
 * is shown to agree, above chance and with the interval, with both of:
 *
 * - **the held-out judges**, a hidden set with its own wording, on real ideas of the same round;
 * - **the owner's own marks**: thumbs up or down, and ideas shortlisted or built against ideas
 *   shelved or rejected, in the same round, made before the idea had its office vote score. A
 *   mark made while looking at the grades mostly shows the owner followed them, so it never counts.
 *   Where the owner ranked a round while its grades were hidden, the ranking stands for the
 *   round instead of its marks (decision 272): a whole order says more than a few thumbs, and
 *   counting both would count the same opinion twice. A ranking made after the grades showed
 *   never counts, as a mark made then never does.
 *
 * Each is the share of pairs of ideas the office vote puts the same way round, with a 90%
 * interval by bootstrap over rounds (pairs within a round share ideas, so rounds are the unit) and
 * a permutation p-value that shuffles each round's order apart (research 72). The label still turns
 * on the interval, as decision 208 set it; the p-value is reported beside it.
 * Practice rounds never count. Until both lower bounds clear 50%, on enough pairs and rounds,
 * nothing changes; the Grader lab shows how far each has got.
 */

export const STANDING_MIN_PAIRS = 30;
export const STANDING_MIN_ROUNDS = 5;

export interface OfficeVoteStanding {
  heldout: Agreement | null;
  owner: Agreement | null;
  earned: boolean;
}

/** The owner's mark on an idea: 1 favoured, -1 turned down, 0 none. What they did outranks a thumb. */
export function ownerMark(idea: Pick<IdeaState, "status" | "vote">): number {
  if (idea.status === "build" || idea.status === "shortlist") return 1;
  if (idea.status === "shelve" || idea.status === "reject") return -1;
  return idea.vote === "up" ? 1 : idea.vote === "down" ? -1 : 0;
}

function valuesIn(ideas: readonly IdeaState[], other: (idea: IdeaState) => number | null): RoundValues[] {
  const byRound = new Map<string, Array<{ mine: number; other: number }>>();
  for (const idea of ideas) {
    const value = other(idea);
    if (!idea.score || value === null) continue;
    byRound.set(idea.roundId, [
      ...(byRound.get(idea.roundId) ?? []),
      { mine: idea.score.overall, other: value },
    ]);
  }
  return [...byRound].map(([round, values]) => ({ round, values }));
}

/**
 * An idea's place in a blind ranking of its round, as a value where higher is better (the first of
 * eight is 8); null if the round was ranked blind but this idea was not in it, undefined if its
 * round has no blind ranking. The office vote's standing reads it beside the blind marks.
 */
export function blindRankValue(
  state: WorldState,
  idea: Pick<IdeaState, "id" | "roundId">,
): number | null | undefined {
  const ranking = state.rounds[idea.roundId]?.ranking;
  if (!ranking || ranking.skipped || !ranking.blind) return undefined;
  const at = ranking.order.indexOf(idea.id);
  return at < 0 ? null : ranking.order.length - at;
}

function earns(a: Agreement | null): boolean {
  return a !== null && a.pairs >= STANDING_MIN_PAIRS && a.rounds >= STANDING_MIN_ROUNDS && a.low > 0.5;
}

/**
 * `withP` adds the permutation p-values (2,000 draws each): only the Lab shows them, so the note on
 * every page with grades leaves them out and stays cheap while a round streams events.
 */
export function officeVoteStanding(
  state: WorldState,
  { withP = false }: { withP?: boolean } = {},
): OfficeVoteStanding {
  const real = Object.values(state.ideas)
    .filter((i) => i.score && state.rounds[i.roundId]?.league === "real")
    .sort((a, b) => a.id.localeCompare(b.id));
  const heldoutMean = (idea: IdeaState): number | null => {
    const grades = idea.heldout.grades;
    if (grades.length === 0) return null;
    return (
      grades.reduce(
        (s, g) => s + (g.points.originality + g.points.usefulness + g.points.doability + g.points.wow) / 4,
        0,
      ) / grades.length
    );
  };
  const heldout = agreementOfValues(valuesIn(real, heldoutMean), "heldout", withP);
  const owner = agreementOfValues(
    valuesIn(real, (idea) => {
      const ranked = blindRankValue(state, idea);
      if (ranked !== undefined) return ranked;
      return idea.blindMark === 0 ? null : idea.blindMark;
    }),
    "owner",
    withP,
  );
  return { heldout, owner, earned: earns(heldout) && earns(owner) };
}
