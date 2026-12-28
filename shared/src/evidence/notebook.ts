import type { TestResult } from "./testplans";

/**
 * Notebook hygiene (docs/grading-design.md, Integrity item 8). The curator
 * keeps lessons about customers, markets and ideas, and drops lessons about
 * graders. This is the pure filter; chunk 03's curator calls it before a
 * lesson reaches any notebook.
 *
 * It errs towards dropping: a lost lesson costs little, and a lesson about
 * what judges like teaches agents to please graders instead of having
 * better ideas.
 */

const GRADER_WORDS =
  /\b(?:grad(?:e|es|ed|er|ers|ing)|judg(?:e|es|ed|ing)|jury|juror|panel(?:ist)?s?|rubric|criteri(?:a|on)|scor(?:e|es|ed|ing)|marks?|rating|rated|reviewers?|evaluators?|assessors?|critics?|the vote|office vote|held-?out|anchors?|canar(?:y|ies)|letter grade)\b/i;

/** "customers judge it by..." and "a panel of plumbers" are about the market, not the graders. */
const MARKET_SUBJECT =
  /\b(?:customers?|buyers?|users?|shoppers?|clients?|people|parents|owners?|managers?|tenants?|renters?|plumbers?|nurses?|drivers?|investors?)\b[^.]{0,24}\b(?:judge|rate|score|mark|grade|review)s?\b/i;

/** Grades of things in the world, not grades of ideas. */
const WORLD_GRADES =
  /\b(?:school grades?|grade \d|\d(?:st|nd|rd|th) grade|food[- ]grade|high[- ]grade|low[- ]grade|grade school|credit scores?|review sites?|star ratings?|solar panels?|panel (?:van|beater)s?|anchor tenants?)\b/i;

const PLEASING =
  /\b(?:(?:graders?|judges?|the jury|the panel|reviewers?) (?:like|love|prefer|reward|want|favou?r|hate|punish|mark down|respond to)|gets? (?:a )?(?:higher|better|good|top) (?:grades?|marks?|scores?)|to (?:score|grade|rank) (?:higher|better|well)|earns? (?:an? )?[A-D][+-]?\b|for an? A\b)/i;

export interface LessonCheck {
  keep: boolean;
  /** Why it was dropped, for the curator's log. */
  reason: "about_graders" | "about_pleasing_graders" | "empty" | null;
}

/** Whether a lesson may go into a notebook. */
export function checkLesson(text: string): LessonCheck {
  const t = text.trim();
  if (t.length < 4) return { keep: false, reason: "empty" };
  if (PLEASING.test(t)) return { keep: false, reason: "about_pleasing_graders" };
  // Take out phrases that only look like grading talk, then see what is left.
  const rest = t
    .replace(new RegExp(WORLD_GRADES.source, "gi"), " ")
    .replace(new RegExp(MARKET_SUBJECT.source, "gi"), " ");
  if (GRADER_WORDS.test(rest)) return { keep: false, reason: "about_graders" };
  return { keep: true, reason: null };
}

/** The lessons that may be kept, in order. */
export function filterLessons(lessons: readonly string[]): string[] {
  return lessons.filter((l) => checkLesson(l).keep);
}

/**
 * How a lesson's counters move (set by code, never by a model, and never
 * from the office vote or the held-out judges): +1 helpful when the idea
 * that cited it lands in the top third of its pool by screening score, +1
 * harmful in the bottom third, +3 helpful for a user shortlist or a passed
 * real test, +3 harmful for a failed real test.
 */
export function lessonCounterDelta(
  event:
    | { kind: "screening"; percentile: number }
    | { kind: "shortlisted" }
    | { kind: "test"; result: TestResult },
): { helpful: number; harmful: number } {
  if (event.kind === "shortlisted") return { helpful: 3, harmful: 0 };
  if (event.kind === "test") {
    if (event.result === "pass") return { helpful: 3, harmful: 0 };
    if (event.result === "fail") return { helpful: 0, harmful: 3 };
    return { helpful: 0, harmful: 0 };
  }
  if (event.percentile >= 200 / 3) return { helpful: 1, harmful: 0 };
  if (event.percentile <= 100 / 3) return { helpful: 0, harmful: 1 };
  return { helpful: 0, harmful: 0 };
}
