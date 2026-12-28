import type { IdeaState } from "../state";

/**
 * Two ideas of one round side by side, as the office vote's bootstrap saw them (research 72,
 * recommendation 5): in how many of its resamples over graders the first came out above the
 * second. It answers "are these two apart?" directly, where reading two ranges by eye blurs it
 * (Kale, Kay & Hullman 2021). It says how often the graders' average orders them this way when the
 * graders are drawn again; it is never the chance either idea is better or will work.
 */

/** Under this many grades on either idea, the resamples are too few to say anything (research 72). */
export const COMPARE_MIN_GRADERS = 5;

export type IdeaComparison =
  /** Not recorded: a round scored before 2026-12-19, ideas of different rounds, or one not scored. */
  { kind: "none" } | { kind: "few"; graders: number } | { kind: "shown"; above: number; of: number };

export function compareIdeas(
  a: Pick<IdeaState, "id" | "roundId" | "score">,
  b: Pick<IdeaState, "id" | "roundId" | "score">,
): IdeaComparison {
  if (a.id === b.id || a.roundId !== b.roundId || !a.score || !b.score) return { kind: "none" };
  const cell = a.score.above?.[b.id];
  if (!cell || cell[1] === 0) return { kind: "none" };
  const graders = Math.min(a.score.graders, b.score.graders);
  if (graders < COMPARE_MIN_GRADERS) return { kind: "few", graders };
  return { kind: "shown", above: Math.round(cell[0]), of: cell[1] };
}
