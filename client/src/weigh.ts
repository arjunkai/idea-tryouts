import {
  copiedReason,
  type Dimension,
  gradesHidden,
  type IdeaGrade,
  type Letter,
  letterToPoints,
  type WorldState,
} from "@agent-city/shared";
import { standsOf } from "./votes";

/**
 * What an idea's grades say at a glance (decision 626): the strongest words for it and against it, and why its letter is lower
 * than the one most of them gave. Four testers of four asked for both. Pure, and tested.
 */

const BANDS = "ABCDF";
const band = (letter: Letter): number => BANDS.indexOf(letter[0] ?? "F");

export interface Word {
  grade: IdeaGrade;
  line: Dimension;
}

/**
 * The strongest words among an idea's graders, one for it and one against it, each by somebody else: whether it is useful
 * before whether it is new, the best (or worst) letter first, and of two alike the one that names a figure, then the longer.
 * A side nobody took, from B− up or from C+ down, stays null.
 */
export function strongestWords(grades: readonly IdeaGrade[]): { good: Word | null; bad: Word | null } {
  const words = (["usefulness", "originality"] as const).flatMap((line) =>
    grades
      .filter((g) => g.grades[line].reason.trim() !== "" && !copiedReason(g.grades[line].reason))
      .map((grade) => ({ grade, line })),
  );
  const reason = (w: Word): string => w.grade.grades[w.line].reason;
  const at = (w: Word): number => band(w.grade.grades[w.line].letter);
  const telling = (a: Word, b: Word): number =>
    Number(/\d/.test(reason(b))) - Number(/\d/.test(reason(a))) || reason(b).length - reason(a).length;
  const first = (side: Word[], best: 1 | -1): Word | null =>
    (["usefulness", "originality"] as const)
      .map((line) =>
        side.filter((w) => w.line === line).sort((a, b) => best * (at(a) - at(b)) || telling(a, b)),
      )
      .find((of) => of.length > 0)?.[0] ?? null;
  const good = first(
    words.filter((w) => letterToPoints(w.grade.grades[w.line].letter) >= letterToPoints("B-")),
    1,
  );
  const low = words.filter((w) => letterToPoints(w.grade.grades[w.line].letter) < letterToPoints("B-"));
  const others = low.filter((w) => w.grade.graderId !== good?.grade.graderId);
  return { good, bad: first(others.length > 0 ? others : low, -1) };
}

/** A grader's habit is told from so many grades on. */
const ENOUGH = 5;

/**
 * Why an idea's letter is lower than the one that at least half of its graders gave, in the one of two ways that is so:
 * "usual", they give that letter, or a better one, to most ideas, so it counts for less from them (a grade is set against what
 * its grader usually gives); or "judges", whose half of it was lower. Null where neither is, or where there is nothing to explain.
 */
export function whyLower(
  state: WorldState,
  grades: readonly IdeaGrade[],
  line: Dimension,
  letter: Letter,
): { why: "usual" | "judges"; gave: string } | null {
  const [most] = [...standsOf(grades, line)].sort((a, b) => b.grades.length - a.grades.length);
  if (!most || grades.length < 3 || most.grades.length < grades.length / 2) return null;
  const gave = BANDS.indexOf(most.band);
  if (band(letter) <= gave) return null;
  const them = new Set(most.grades.map((g) => g.graderId));
  const given = new Map<string, number[]>();
  for (const idea of Object.values(state.ideas)) {
    if (idea.mergedInto !== null || gradesHidden(state, idea.roundId)) continue;
    for (const g of idea.grades)
      if (them.has(g.graderId)) {
        const by = given.get(g.graderId) ?? [0, 0, 0, 0, 0];
        by[band(g.grades[line].letter)] = (by[band(g.grades[line].letter)] ?? 0) + 1;
        given.set(g.graderId, by);
      }
  }
  const usually = [...given.values()].filter((by) => {
    const all = by.reduce((a, b) => a + b, 0);
    return all >= ENOUGH && by.indexOf(Math.max(...by)) <= gave;
  }).length;
  if (usually >= them.size / 2) return { why: "usual", gave: most.band };
  const jury = grades.filter((g) => g.graderKind === "jury");
  const people = grades.filter((g) => g.graderKind !== "jury");
  const mean = (of: readonly IdeaGrade[]): number =>
    of.reduce((sum, g) => sum + letterToPoints(g.grades[line].letter), 0) / of.length;
  return jury.length > 0 && people.length > 0 && mean(jury) < mean(people) - 0.3
    ? { why: "judges", gave: most.band }
    : null;
}
