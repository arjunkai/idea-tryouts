import { checkLesson } from "../evidence/notebook";
import { bootstrapInterval, mean } from "../evidence/stats";
import type { Rng } from "../rng";
import { BALANCE } from "./balance";
import { notebookCapacity } from "./levels";

/**
 * Agent notebooks (research 24, grading-design Integrity item 8).
 *
 * A notebook is a short list of lessons about customers, markets and ideas.
 * After grading, a cheap curator call proposes at most three operations
 * (add, edit, remove); it never rewrites the notebook. Everything the
 * curator proposes passes the grader-lesson filter before it is stored.
 *
 * Counters are set by code, never by the curator, and never from the office
 * vote or the held-out judges. Agents never see counters or scores.
 */

export interface Lesson {
  id: string;
  text: string;
  helpful: number;
  harmful: number;
  /** Times a drafter cited this lesson's id. */
  uses: number;
  addedRound: number;
  /**
   * Learned from a private brief. A private lesson is shown only on towers
   * that are local or don't train on what they're sent, like the brief was.
   */
  private?: boolean;
}

export type NotebookOp =
  | { op: "add"; text: string }
  | { op: "edit"; lessonId: string; text: string }
  | { op: "remove"; lessonId: string };

export type DropReason =
  | "about_graders"
  | "about_pleasing_graders"
  | "empty"
  | "duplicate"
  | "no_such_lesson"
  | "too_many";

export type RemoveReason = "curator" | "harmful" | "full";

export interface NotebookChange {
  added: Array<{ lessonId: string; text: string }>;
  edited: Array<{ lessonId: string; text: string }>;
  removed: Array<{ lessonId: string; reason: RemoveReason }>;
  dropped: Array<{ text: string; reason: DropReason }>;
}

export function emptyChange(): NotebookChange {
  return { added: [], edited: [], removed: [], dropped: [] };
}

export function changeIsEmpty(change: NotebookChange): boolean {
  return change.added.length + change.edited.length + change.removed.length + change.dropped.length === 0;
}

function tidy(text: string): string {
  const one = text.replace(/\s+/g, " ").trim();
  return one.length <= BALANCE.notebook.maxLessonLength
    ? one
    : `${one.slice(0, BALANCE.notebook.maxLessonLength - 1).trimEnd()}…`;
}

/** Two lesson texts that say the same thing, ignoring case, spacing and punctuation. */
export function sameLesson(a: string, b: string): boolean {
  const norm = (t: string): string =>
    t
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  return norm(a) === norm(b);
}

/** The lesson to drop when the notebook is full: the lowest (helpful − harmful), oldest first. */
export function lessonToEvictWhenFull(notebook: readonly Lesson[]): Lesson | undefined {
  return notebook
    .slice()
    .sort(
      (a, b) =>
        a.helpful - a.harmful - (b.helpful - b.harmful) ||
        a.addedRound - b.addedRound ||
        a.id.localeCompare(b.id),
    )[0];
}

/** Lessons that have done more harm than good: at least three uses, and harmful − helpful of two or more. */
export function harmfulLessons(notebook: readonly Lesson[]): Lesson[] {
  return notebook.filter(
    (l) =>
      l.uses >= BALANCE.notebook.minUsesBeforeEviction &&
      l.harmful - l.helpful >= BALANCE.notebook.evictAtNetHarm,
  );
}

/**
 * Turn a curator's proposed operations into the change that will be stored.
 * At most three operations count. Every added or edited text passes the
 * grader-lesson filter first; duplicates and edits to unknown lessons are
 * dropped. A full notebook makes room by evicting its least useful lesson.
 */
export function planNotebookChange(
  notebook: readonly Lesson[],
  ops: readonly NotebookOp[],
  ctx: { level: number; nextId: number },
): NotebookChange {
  const change = emptyChange();
  const working = notebook.map((l) => ({ ...l }));
  let nextId = ctx.nextId;
  const capacity = notebookCapacity(ctx.level);
  ops.forEach((op, index) => {
    if (index >= BALANCE.notebook.maxOpsPerRound) {
      change.dropped.push({ text: op.op === "remove" ? op.lessonId : op.text, reason: "too_many" });
      return;
    }
    if (op.op === "remove") {
      const at = working.findIndex((l) => l.id === op.lessonId);
      if (at === -1) {
        change.dropped.push({ text: op.lessonId, reason: "no_such_lesson" });
        return;
      }
      working.splice(at, 1);
      change.removed.push({ lessonId: op.lessonId, reason: "curator" });
      return;
    }
    const text = tidy(op.text);
    const check = checkLesson(text);
    if (!check.keep) {
      change.dropped.push({ text, reason: check.reason ?? "empty" });
      return;
    }
    if (op.op === "edit") {
      const lesson = working.find((l) => l.id === op.lessonId);
      if (!lesson) {
        change.dropped.push({ text, reason: "no_such_lesson" });
        return;
      }
      if (working.some((l) => l.id !== lesson.id && sameLesson(l.text, text))) {
        change.dropped.push({ text, reason: "duplicate" });
        return;
      }
      lesson.text = text;
      change.edited.push({ lessonId: lesson.id, text });
      return;
    }
    if (working.some((l) => sameLesson(l.text, text))) {
      change.dropped.push({ text, reason: "duplicate" });
      return;
    }
    if (working.length >= capacity) {
      const out = lessonToEvictWhenFull(working);
      if (out) {
        working.splice(working.indexOf(out), 1);
        change.removed.push({ lessonId: out.id, reason: "full" });
      }
    }
    const lessonId = `L${nextId}`;
    nextId += 1;
    working.push({ id: lessonId, text, helpful: 0, harmful: 0, uses: 0, addedRound: 0 });
    change.added.push({ lessonId, text });
  });
  return change;
}

/**
 * The lessons a drafter is shown, as "id: text" lines. Counters pick the
 * order and are never shown. Lessons learned from private briefs are left
 * out unless the tower may see private material.
 */
export function lessonsForPrompt(
  notebook: readonly Lesson[],
  privateAllowed = true,
): Array<{ id: string; text: string }> {
  return notebook
    .filter((l) => privateAllowed || l.private !== true)
    .sort(
      (a, b) =>
        b.helpful - b.harmful - (a.helpful - a.harmful) ||
        b.addedRound - a.addedRound ||
        a.id.localeCompare(b.id),
    )
    .slice(0, BALANCE.notebook.shownToDrafter)
    .map((l) => ({ id: l.id, text: l.text }));
}

/** Keep only the ids that are really in the notebook: a drafter can't cite a lesson it wasn't shown. */
export function validCitations(notebook: readonly Lesson[], cited: readonly string[]): string[] {
  const known = new Set(notebook.map((l) => l.id));
  return [...new Set(cited.map((c) => c.trim().toUpperCase()))].filter((id) => known.has(id));
}

/** Where an idea's screening score sits in its pool, as a percentile; null when the pool is too small to say. */
export function screeningPercentile(value: number, pool: readonly number[], minPool: number): number | null {
  if (pool.length < minPool) return null;
  const below = pool.filter((x) => x < value).length;
  const equal = pool.filter((x) => x === value).length;
  return (100 * (below + 0.5 * equal)) / pool.length;
}

export interface NotebookAb {
  /** Panel means of ideas written with a notebook, and without one. */
  with: number;
  without: number;
  nWith: number;
  nWithout: number;
  /** Mean with a notebook minus mean without, and its interval. Null when there are too few to tell. */
  difference: number | null;
  low: number | null;
  high: number | null;
  verdict: "too_few" | "no_clear_difference" | "notebooks_help" | "rules_out_gain";
}

export const NOTEBOOK_AB_MIN_PER_ARM = 6;

/**
 * The notebook-off control: compare panel scores of ideas drafted with and
 * without a notebook over a season. The default changes only when the
 * interval rules a gain out; never on noise.
 */
export function notebookAb(
  withNotebook: readonly number[],
  withoutNotebook: readonly number[],
  rng: Rng,
  resamples = 400,
): NotebookAb {
  const base = {
    with: withNotebook.length > 0 ? mean(withNotebook) : 0,
    without: withoutNotebook.length > 0 ? mean(withoutNotebook) : 0,
    nWith: withNotebook.length,
    nWithout: withoutNotebook.length,
  };
  if (withNotebook.length < NOTEBOOK_AB_MIN_PER_ARM || withoutNotebook.length < NOTEBOOK_AB_MIN_PER_ARM) {
    return { ...base, difference: null, low: null, high: null, verdict: "too_few" };
  }
  const rows = [
    ...withNotebook.map((value) => ({ arm: 1, value })),
    ...withoutNotebook.map((value) => ({ arm: 0, value })),
  ];
  const stat = (sample: ReadonlyArray<{ arm: number; value: number }>): number | null => {
    const a = sample.filter((r) => r.arm === 1).map((r) => r.value);
    const b = sample.filter((r) => r.arm === 0).map((r) => r.value);
    return a.length === 0 || b.length === 0 ? null : mean(a) - mean(b);
  };
  const interval = bootstrapInterval(rows, stat, rng, resamples, 0.9);
  const difference = base.with - base.without;
  if (!interval) return { ...base, difference: null, low: null, high: null, verdict: "too_few" };
  const [low, high] = interval;
  const verdict = high < 0 ? "rules_out_gain" : low > 0 ? "notebooks_help" : "no_clear_difference";
  return { ...base, difference, low, high, verdict };
}
