import {
  gradesHidden,
  type IdeaState,
  letterToPoints,
  type RoundState,
  type WorldState,
} from "@agent-city/shared";

/** How Ideas is ordered: by round, or by one of the two grades. Never by both at once: there is no single score. */
export type Order = "new" | "originality" | "usefulness";

const points = (idea: IdeaState, line: "originality" | "usefulness"): number =>
  idea.score ? letterToPoints(idea.score.dimLetters[line]) : -1;

/**
 * Best first by one grade; where that is the same, by the other, then the newer. The order by "Graders' letter" put
 * ideas with better grades under worse ones, since it went by an average nobody saw (three testers, 2026-12-24). Ideas
 * nobody graded come last, the newest first: left out, a search for a stopped round found three and showed none (43).
 */
export function byGrade(ideas: readonly IdeaState[], line: "originality" | "usefulness"): IdeaState[] {
  const other = line === "originality" ? "usefulness" : "originality";
  return [...ideas].sort(
    (a, b) =>
      points(b, line) - points(a, line) || points(b, other) - points(a, other) || b.createdAt - a.createdAt,
  );
}

/** A round's ideas, or a run of rounds not rated yet, which stand as one line. */
export interface Stretch {
  hidden: boolean;
  rounds: RoundState[];
  ideas: IdeaState[];
}

/** The ideas by round, the newest first. Rounds that wait for ratings and follow each other are one stretch. */
export function byRound(state: WorldState, ideas: readonly IdeaState[]): Stretch[] {
  const of = new Map<string, IdeaState[]>();
  for (const idea of ideas) of.set(idea.roundId, [...(of.get(idea.roundId) ?? []), idea]);
  const out: Stretch[] = [];
  for (const id of [...state.roundOrder].reverse()) {
    const round = state.rounds[id];
    const its = of.get(id);
    if (!round || !its) continue;
    its.sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
    const hidden = gradesHidden(state, id);
    const last = out.at(-1);
    if (hidden && last?.hidden) {
      last.rounds.push(round);
      last.ideas.push(...its);
    } else out.push({ hidden, rounds: [round], ideas: its });
  }
  return out;
}
