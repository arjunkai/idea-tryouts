import {
  gradesHidden,
  type IdeaState,
  type Letter,
  letterToPoints,
  pointsToLetter,
  ROSTER_MIN,
  type WorldState,
} from "@agent-city/shared";
import { S } from "./strings";

/**
 * How somebody's own ideas, or an AI's, were graded: the middle grade for originality and the middle one for usefulness,
 * never the two made into one (decisions 206 and 568: "Typical grade" was one letter for both), and none under three ideas.
 */
export interface Typical {
  /** Ideas graded, whose grades show. */
  graded: number;
  /** Ideas whose grades wait for the owner's own answer. */
  waiting: number;
  /** Ideas written, but for one that was merged into another's. One that never had a grade is in neither count above. */
  all: number;
  /** Ideas that were the same as another's, in no count above. */
  same: number;
  originality: Letter | null;
  usefulness: Letter | null;
}

const middle = (letters: Letter[]): Letter => {
  const p = letters.map(letterToPoints).sort((a, b) => a - b);
  const at = p.length >> 1;
  return pointsToLetter(
    p.length % 2 === 1 ? (p[at] as number) : ((p[at - 1] as number) + (p[at] as number)) / 2,
  );
};

export function typicalOf(state: WorldState, ideas: readonly IdeaState[]): Typical {
  const own = ideas.filter((i) => i.mergedInto === null);
  // A round that waits for the owner's ratings is counted in "of 23", and tells nothing else.
  const scores = own
    .filter((i) => !gradesHidden(state, i.roundId))
    .flatMap((i) => (i.score ? [i.score] : []));
  const enough = scores.length >= ROSTER_MIN;
  return {
    graded: scores.length,
    waiting: own.filter(
      (i) =>
        gradesHidden(state, i.roundId) && (i.score !== null || state.rounds[i.roundId]?.status === "running"),
    ).length,
    all: own.length,
    same: ideas.length - own.length,
    originality: enough ? middle(scores.map((s) => s.dimLetters.originality)) : null,
    usefulness: enough ? middle(scores.map((s) => s.dimLetters.usefulness)) : null,
  };
}

/** Why somebody has no idea that counts: a person who had written one was said to have "No ideas yet" (2026-12-26). */
export const noneOf = (t: Typical): string => (t.same > 0 ? S.body.onlySame(t.same) : S.body.noIdeasBy);

export type LeadLine = "originality" | "usefulness";

/** A typical grade as a number to sort by; under none that is too few to say. */
export const gradePoints = (t: Typical, line: LeadLine): number => {
  const letter = t[line];
  return letter === null ? -1 : letterToPoints(letter);
};

/** Best first by one of the two lines, whoever has too few last; in the order they came where no line is picked. */
export function byGrade<T extends { typical: Typical }>(people: T[], line: LeadLine | null): T[] {
  return line === null
    ? people
    : [...people].sort((a, b) => gradePoints(b.typical, line) - gradePoints(a.typical, line));
}

/** The ideas somebody wrote that count here: practice and real rounds are never mixed (decision 175). */
export function ideasBy(state: WorldState, who: { agentId?: string; towerId?: string }): IdeaState[] {
  const practice = (towerId: string): boolean => state.towers[towerId]?.policy === "mock";
  return Object.values(state.ideas).filter(
    (i) =>
      (who.agentId === undefined || i.agentId === who.agentId) &&
      (who.towerId === undefined || i.towerId === who.towerId) &&
      i.mock === practice(i.towerId),
  );
}
