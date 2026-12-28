import { type Letter, letterToPoints } from "../grades";
import type { IdeaState, WorldState } from "../state";
import { gradesHidden } from "./marking";
import { pairedR } from "./stats";

/**
 * What the grades track (decision 209; research 47, section 6.6). Three things a grade that means
 * something should show over time, each with the number of ideas behind it:
 *
 * - **whether favoured ideas pass real tests**: where the ideas that passed and failed a test sat
 *   in their round's office vote. The only check on the grades against the world; nothing has
 *   shown an idea score from a model predicting a market (Si et al. 2024);
 * - **the best idea of each round**, not the mean: a round is worth what its best idea is worth
 *   to someone who will test one (Girotra, Terwiesch and Ulrich 2010 on idea tournaments);
 * - **the rarity spread of each round**, and whether the graders mark rarer ideas down: judges
 *   penalise the most novel ideas (Boudreau et al. 2016), so originality against rarity is shown.
 *
 * Practice and real rounds are kept apart. A figure on too few ideas is not given.
 */

/** Ideas a figure needs before it is given. */
export const TRACK_MIN = 5;

export interface RoundTrack {
  roundId: string;
  round: number;
  ideas: number;
  /** The best idea by the office vote, with its two lead lines. */
  best: { ideaId: string; letter: Letter; originality: Letter; usefulness: Letter } | null;
  /** Rarity of the round's ideas where the evidence card scored it: least, most, and how many. */
  rarity: { low: number; high: number; scored: number } | null;
}

export interface GradeTracking {
  league: "mock" | "real";
  rounds: RoundTrack[];
  /** Where tested ideas sat in their round's office vote: 1 the top, 0 the bottom. */
  tests: {
    passed: { n: number; meanPlace: number | null };
    failed: { n: number; meanPlace: number | null };
  };
  /** Originality grade against rarity, over the ideas that have both. Null under TRACK_MIN. */
  /** `r` is null when either side is the same throughout: there is no correlation to give, not one of 0. */
  originalityByRarity: { r: number | null; n: number } | null;
}

/** An idea's place in its round's office vote: 1 the best, 0 the worst, 0.5 alone. */
function placesIn(ideas: readonly IdeaState[]): Map<string, number> {
  const scored = ideas
    .filter((i) => i.score)
    .sort((a, b) => (b.score?.overall ?? 0) - (a.score?.overall ?? 0));
  const out = new Map<string, number>();
  scored.forEach((idea, k) => {
    out.set(idea.id, scored.length === 1 ? 0.5 : 1 - k / (scored.length - 1));
  });
  return out;
}

export function gradeTracking(state: WorldState, league: "mock" | "real"): GradeTracking {
  // A round that waits for the owner's blind ratings is left out until they are in: its best letter
  // here would tell them what the graders thought first (decisions 221 and 494).
  const roundIds = state.roundOrder.filter(
    (id) => state.rounds[id]?.league === league && !gradesHidden(state, id),
  );
  const byRound = new Map<string, IdeaState[]>();
  for (const idea of Object.values(state.ideas)) {
    if (idea.mergedInto !== null || !roundIds.includes(idea.roundId)) continue;
    byRound.set(idea.roundId, [...(byRound.get(idea.roundId) ?? []), idea]);
  }
  const rounds: RoundTrack[] = [];
  const passed: number[] = [];
  const failed: number[] = [];
  const pairs: Array<{ rarity: number; originality: number }> = [];
  for (const roundId of roundIds) {
    const ideas = (byRound.get(roundId) ?? []).sort((a, b) => a.id.localeCompare(b.id));
    const scored = ideas.filter((i) => i.score);
    const top = scored.reduce<IdeaState | null>(
      (best, i) => (best === null || (i.score?.overall ?? 0) > (best.score?.overall ?? 0) ? i : best),
      null,
    );
    const rarities = ideas.flatMap((i) =>
      i.evidence.rarity && !i.evidence.rarity.practice ? [i.evidence.rarity.rarity] : [],
    );
    rounds.push({
      roundId,
      round: state.rounds[roundId]?.number ?? 0,
      ideas: scored.length,
      best: top?.score
        ? {
            ideaId: top.id,
            letter: top.score.letter,
            originality: top.score.dimLetters.originality,
            usefulness: top.score.dimLetters.usefulness,
          }
        : null,
      rarity:
        rarities.length > 0
          ? { low: Math.min(...rarities), high: Math.max(...rarities), scored: rarities.length }
          : null,
    });
    const places = placesIn(scored);
    for (const idea of scored) {
      const results = idea.testLogIds
        .map((id) => state.tests[id]?.result)
        .filter((r) => r === "pass" || r === "fail");
      const last = results[results.length - 1];
      const place = places.get(idea.id);
      if (place !== undefined && last === "pass") passed.push(place);
      if (place !== undefined && last === "fail") failed.push(place);
      const rarity = idea.evidence.rarity;
      if (rarity && !rarity.practice && idea.score)
        pairs.push({ rarity: rarity.rarity, originality: idea.score.final.originality });
    }
  }
  const meanOf = (xs: number[]): number | null =>
    xs.length >= TRACK_MIN ? xs.reduce((s, x) => s + x, 0) / xs.length : null;
  return {
    league,
    rounds,
    tests: {
      passed: { n: passed.length, meanPlace: meanOf(passed) },
      failed: { n: failed.length, meanPlace: meanOf(failed) },
    },
    originalityByRarity:
      pairs.length >= TRACK_MIN
        ? {
            r: pairedR(pairs.map((p) => [p.rarity, p.originality] as const)),
            n: pairs.length,
          }
        : null,
  };
}

/** The best idea's letter, as points, for a strip of rounds. */
export function bestPoints(track: RoundTrack): number | null {
  return track.best ? letterToPoints(track.best.letter) : null;
}
