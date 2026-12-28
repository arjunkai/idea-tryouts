import { DIMENSIONS, type Dimension, type Letter, letterToPoints, pointsToLetter } from "../grades";
import type { WorldState } from "../state";

/**
 * The owner's own idea set beside the round's ideas (decision 351; research 66, section 1). The
 * jury's judges on this machine graded it blind, unmarked in the same batches as the round's ideas.
 * Each judge has its own level, so it is compared only on the judges that graded it, and only with
 * ideas every one of those judges graded too: raw letters, the same judges on both sides, line by
 * line (originality and usefulness are never averaged, decisions 206 and 223). A grade ranks ideas
 * for testing; it never says an idea will work.
 */
export interface OwnIdeaStanding {
  judges: Array<{ id: string; name: string }>;
  own: Record<Dimension, Letter>;
  /** The round's ideas by the same judges, in the round's order. */
  ideas: Array<{ ideaId: string; title: string; lines: Record<Dimension, Letter> }>;
  /** Per line, how many of those ideas the judges graded higher, and lower, than the owner's. */
  place: Record<Dimension, { above: number; below: number }>;
}

type Graded = { grades: Record<Dimension, { letter: Letter }> };

const mean = (xs: readonly number[]): number => xs.reduce((s, x) => s + x, 0) / xs.length;
const pointsBy = (sets: readonly Graded[], d: Dimension): number =>
  mean(sets.map((g) => letterToPoints(g.grades[d].letter)));
const lettersOf = (points: Record<Dimension, number>): Record<Dimension, Letter> =>
  Object.fromEntries(DIMENSIONS.map((d) => [d, pointsToLetter(points[d])])) as Record<Dimension, Letter>;
const pointsOf = (sets: readonly Graded[]): Record<Dimension, number> =>
  Object.fromEntries(DIMENSIONS.map((d) => [d, pointsBy(sets, d)])) as Record<Dimension, number>;

export function ownIdeaStanding(
  state: Pick<WorldState, "ownerIdeas" | "ideas" | "ideaOrder">,
  roundId: string,
): OwnIdeaStanding | null {
  const graded = state.ownerIdeas?.[roundId]?.graded;
  if (!graded || graded.grades.length === 0) return null;
  const judges = graded.grades.map((g) => ({ id: g.graderId, name: g.graderName }));
  const own = pointsOf(graded.grades);

  const rows: Array<{ ideaId: string; title: string; points: Record<Dimension, number> }> = [];
  for (const id of state.ideaOrder) {
    const idea = state.ideas[id];
    if (!idea || idea.roundId !== roundId || idea.mergedInto !== null) continue;
    const byJudge = judges.map((j) => idea.grades.find((g) => g.graderId === j.id));
    if (byJudge.some((g) => g === undefined)) continue;
    rows.push({ ideaId: id, title: idea.current.title, points: pointsOf(byJudge as Graded[]) });
  }
  // Counted by the letters the page shows: two judges' averages that both read B are the same grade there,
  // and "1 idea graded higher" beside a table of Bs read as a mistake (two testers, 2026-12-23).
  const shown = (points: number): number => letterToPoints(pointsToLetter(points));
  const place = Object.fromEntries(
    DIMENSIONS.map((d) => [
      d,
      {
        above: rows.filter((r) => shown(r.points[d]) > shown(own[d])).length,
        below: rows.filter((r) => shown(r.points[d]) < shown(own[d])).length,
      },
    ]),
  ) as OwnIdeaStanding["place"];
  return {
    judges,
    own: lettersOf(own),
    ideas: rows.map((r) => ({ ideaId: r.ideaId, title: r.title, lines: lettersOf(r.points) })),
    place,
  };
}
