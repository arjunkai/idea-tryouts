import { type IdeaFields, rngFromString, type WorldState } from "@agent-city/shared";
import type { AbPair, AbVerdict } from "./ideas-ab";
import { pairedInterval } from "./ideas-ab";

/**
 * The critique A/B (decision 56; research 69, step 3): does a round's critique and revision make
 * an idea better? Each pair is one idea as its writer first drafted it and as the writer revised it
 * after a critic of another family, from rounds already played; judges of neither the writer's nor
 * any critic's family pick between them blind, in both orders (`judgePair` in `ideas-ab.ts`). No
 * idea is written for it. A private round's pairs go to no judge that is not on this machine.
 */

export interface CritiquePair extends AbPair {
  ideaId: string;
  roundId: string;
  /** The writer's family, from the round's roster: a judge of that family sits out. */
  family: string;
  model: string;
  /** The critics' families: a judge of one of them would be judging its own family's advice. */
  criticFamilies: string[];
  /** From a private brief: only a judge on this machine may see it. */
  private: boolean;
}

/** Whether a judge may judge a pair: of neither the writer's nor a critic's family, and local for a private brief. */
export function judgeMaySee(
  pair: CritiquePair,
  judge: { family: string; kind: "held-out" | "local" },
): boolean {
  if (pair.family === judge.family || pair.criticFamilies.includes(judge.family)) return false;
  return !pair.private || judge.kind === "local";
}

/** What a world's rounds hold for the A/B, with what was left out and why. */
export interface CritiquePairs {
  pairs: CritiquePair[];
  /** Revisions the round itself put back (too close to another idea): not in play, so not compared. */
  reverted: number;
  /** Ideas with no revision (no critic, or the revision failed). */
  unrevised: number;
}

const words = (idea: IdeaFields): number =>
  Object.values(idea)
    .filter((v): v is string => typeof v === "string")
    .join(" ")
    .split(/\s+/)
    .filter(Boolean).length;

/**
 * Every real idea in the world with a revision kept in play, in the order the ideas were drafted,
 * so a pair's index stays the same as later rounds add more. Practice ideas are left out.
 */
export function critiquePairs(state: WorldState): CritiquePairs {
  const pairs: CritiquePair[] = [];
  let reverted = 0;
  let unrevised = 0;
  for (const id of state.ideaOrder) {
    const idea = state.ideas[id];
    if (!idea || idea.mock) continue;
    if (!idea.revision) {
      unrevised++;
      continue;
    }
    if (idea.revision.reverted) {
      reverted++;
      continue;
    }
    const round = state.rounds[idea.roundId];
    const writer = round?.roster.find((r) => r.agentId === idea.agentId);
    if (!round || !writer) continue;
    const criticFamilies = [
      ...new Set(
        idea.critiques.flatMap((c) => {
          const critic = round.roster.find((r) => r.agentId === c.criticId);
          return critic ? [critic.family] : [];
        }),
      ),
    ];
    pairs.push({
      index: pairs.length,
      ideaId: id,
      roundId: idea.roundId,
      brief: round.brief,
      agentId: idea.agentId,
      family: writer.family,
      model: writer.model,
      criticFamilies,
      private: round.private,
      before: idea.original,
      after: idea.revision.idea,
    });
  }
  return { pairs, reverted, unrevised };
}

type Interval = ReturnType<typeof pairedInterval>;

export interface CritiqueSummary {
  judgeId: string;
  pairs: number;
  /** The revision's share of both orders, whole idea: 0.5 is no difference. */
  revisedWins: Interval;
  /** The same with both sides cut to their core: without the problem-first parts (the occasion, today's fix, the pass and stop lines). */
  revisedWinsCore: Interval;
  /** Share of pairs where the judge picked the same side in both orders. */
  consistent: number | null;
  /** Grade points, revision minus draft, mean of the four lines. */
  gradeDiff: Interval;
  /** Words, revision minus draft: a longer side can win for its length alone. */
  lengthDiff: Interval;
}

export function summariseCritique(
  pairs: readonly CritiquePair[],
  verdicts: readonly AbVerdict[],
  judgeId: string,
  seed: string,
): CritiqueSummary {
  const mine = verdicts.filter((v) => v.judgeId === judgeId);
  const pairOf = (v: AbVerdict) => pairs.find((p) => p.index === v.pair);
  const rng = (tag: string) => rngFromString(`${seed}|${judgeId}|${tag}`);
  const whole = mine.map((v) => v.wholeWins).filter((x): x is number => x !== null);
  const core = mine.map((v) => v.coreWins).filter((x): x is number => x !== null);
  const consistent = mine.map((v) => v.consistent).filter((x): x is boolean => x !== null);
  const grades = mine.flatMap((v) => (v.grades ? [v.grades.after - v.grades.before] : []));
  const lengths = mine.flatMap((v) => {
    const p = pairOf(v);
    return p?.before && p.after ? [words(p.after) - words(p.before)] : [];
  });
  return {
    judgeId,
    pairs: mine.length,
    revisedWins: pairedInterval(whole, rng("whole")),
    revisedWinsCore: pairedInterval(core, rng("core")),
    consistent: consistent.length > 0 ? consistent.filter(Boolean).length / consistent.length : null,
    gradeDiff: pairedInterval(grades, rng("grades")),
    lengthDiff: pairedInterval(lengths, rng("length")),
  };
}
