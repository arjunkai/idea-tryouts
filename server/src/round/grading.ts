import type { Dimension } from "@agent-city/shared";
import type { GradeLine, GradeSet } from "../tasks";

/**
 * One line per call (decision 207; research 47, section 6.4). A judge asked for all four lines
 * at once lets one lift the others: scores anchor across attributes judged together (Stureborg et
 * al. 2024). So a jury judge gets one call per line, each with only that line's guide, and the
 * answers are put back together into the four-line grade every grade event has always carried.
 *
 * `callLine` returns the line's grade per item key, or null when its call failed. If any line
 * failed, or left an item out, the batch counts as not graded, as a failed four-line call did.
 */
export async function gradeLineByLine(
  dimOrder: readonly Dimension[],
  keys: readonly string[],
  callLine: (line: Dimension) => Promise<Record<string, GradeLine> | null>,
): Promise<Record<string, GradeSet> | null> {
  const answers = await Promise.all(dimOrder.map((line) => callLine(line)));
  const out: Record<string, Partial<GradeSet>> = {};
  for (const key of keys) out[key] = {};
  for (let i = 0; i < dimOrder.length; i++) {
    const answer = answers[i];
    if (!answer) return null;
    const line = dimOrder[i] as Dimension;
    for (const key of keys) {
      const grade = answer[key];
      if (!grade) return null;
      (out[key] as Partial<GradeSet>)[line] = grade;
    }
  }
  return out as Record<string, GradeSet>;
}

/**
 * A grader's ideas, cut into its calls: the round's batch, or fewer for a judge whose service can't
 * take that many. Those are spread evenly, so thirteen ideas at four a call are 4, 3, 3 and 3, not a
 * last call of a single idea with nothing beside it.
 */
export function intoCalls<T>(items: readonly T[], roundBatch: number, judgeMost?: number): T[][] {
  const out: T[][] = [];
  if (judgeMost === undefined || judgeMost >= roundBatch) {
    for (let at = 0; at < items.length; at += roundBatch) out.push(items.slice(at, at + roundBatch));
    return out;
  }
  const calls = Math.ceil(items.length / judgeMost);
  for (let at = 0, left = calls; left > 0; left--) {
    const size = Math.ceil((items.length - at) / left);
    out.push(items.slice(at, at + size));
    at += size;
  }
  return out;
}

/** Whether a grader grades one line per call: a jury judge on a real model (decision 207). */
export function gradesOneLinePerCall(
  grader: { kind: "peer" | "jury" | "heldout"; providerId: string },
  oneLinePerCall: boolean,
): boolean {
  // Practice judges answer from a hash of the title, so splitting their calls would measure
  // nothing and move every practice grade (decision 202): they keep one call.
  return oneLinePerCall && grader.kind === "jury" && grader.providerId !== "mock";
}

/**
 * Keep a grader off the ideas its own model family rewrote (decision 207; research 47, 6.4):
 * judges prefer text they recognise as their own (Panickssery et al. 2024), and the sanitiser's
 * rewrite is partly its family's text. Only when the rewrites are mixed: if the grader's family
 * rewrote every idea it grades, or none, any lift is the same for all of them and moves no idea
 * past another. Keeping it off then would only lose a judge, often the one outside view a local
 * round has (Qwen writes, Gemma rewrites and judges). Ideas from the grader's own family are
 * left out of the count: the sanitiser is never the author's family, so they are always rewritten
 * by another, and counting them would make every two-family round look mixed and keep each judge
 * off the other family's ideas, leaving every idea to judges of its own family.
 */
export function keptOffRewritten<T>(
  items: readonly T[],
  graderFamily: string,
  rewrittenBy: (item: T) => string | null,
  writtenBy: (item: T) => string,
): T[] {
  const others = items.filter((item) => writtenBy(item) !== graderFamily);
  const theirs = others.filter((item) => rewrittenBy(item) === graderFamily).length;
  if (theirs === 0 || theirs === others.length) return [...items];
  return items.filter((item) => rewrittenBy(item) !== graderFamily);
}
