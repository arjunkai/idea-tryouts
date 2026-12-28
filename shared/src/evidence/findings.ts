import { hasProblemParts, type IdeaFlag, ideaFlags } from "../idea";
import { TARPIT_QUESTION, tarpitState } from "../rubric/checks";
import { copiedReason } from "../rubric/levels";
import type { IdeaState, ReferenceEvidence } from "../state";

/**
 * What the agents found about an idea, in one place (research 99, decision 516). Everything here was
 * stored and folded away: the objection and what the writer did about it sat two presses and a scroll
 * down. Nothing is worked out by a model, nothing is counted into a score, and each part says whose
 * word it is.
 */

export interface Objection {
  /** Its key in the revision's own record: C1, C2. */
  key: string;
  criticId: string;
  /** The critic's viewpoint (`CRITIQUE_LENSES`), or one this version doesn't know. */
  lens: string;
  objection: string;
  fix: string;
  /** What the writer says it changed for this critique. */
  changes: string[];
}

export interface IdeaFindings {
  objections: Objection[];
  /** Points the writer refused. The record doesn't say whose they were. */
  refused: Array<{ point: string; why: string }>;
  /** The revision was put back, so the first draft is the one in play. */
  reverted: boolean;
  claims: string[];
  riskiest: string | null;
  /** What the rules and the checklist's tarpit question found; null for an idea too old to have the parts. */
  missing: Array<IdeaFlag | "tarpit"> | null;
  /**
   * The comparison with past products on this computer: not run yet, nothing on file, one close
   * enough to look at, or none close.
   */
  past:
    | { kind: "not_run" }
    | { kind: "none_on_file" }
    | { kind: "compared"; close: boolean; onFile: number; nearest: ReferenceEvidence["cases"] };
  /**
   * What graders wrote about how new it is, those that name something there already first. From a model's
   * memory, never a search; it sat in the last fold while this section said "Not checked" (decision 535).
   */
  newness: Array<{ graderId: string; said: string }>;
}

/** Reasons that speak of what there is already. */
const THERE_ALREADY =
  /\b(?:already|exist(?:s|ing)?|similar|common|known|like|same as|compet\w*|versions?|crowded|others?)\b/i;
const NEWNESS_MOST = 3;

function newnessOf(idea: IdeaState): IdeaFindings["newness"] {
  const score = (g: IdeaState["grades"][number]): number =>
    (THERE_ALREADY.test(g.grades.originality.reason) ? 2 : 0) + (g.graderKind === "jury" ? 1 : 0);
  return idea.grades
    .filter((g) => g.grades.originality.reason.trim() !== "" && !copiedReason(g.grades.originality.reason))
    .map((g, i) => ({ g, i }))
    .sort((a, b) => score(b.g) - score(a.g) || a.i - b.i)
    .slice(0, NEWNESS_MOST)
    .map(({ g }) => ({ graderId: g.graderId, said: g.grades.originality.reason.trim() }));
}

/** The prompt's own names for critiques ("the feel C1 flagged as a scam") as a reader knows them. */
export const plainNotes = (text: string): string =>
  text
    .replace(/\bC\d+(?:\s*(?:,|and|&)\s*C\d+)+\b/g, "the critiques")
    .replace(/\b(?:the\s+)?(?:critiques?\s+)?C\d+(?:'s)?\b(?!\+)/gi, (m) =>
      m.endsWith("'s") ? "the critique's" : "the critique",
    );

/** A sentence that says how to find out, not what the guess is. */
const A_TEST = new RegExp(
  [
    "^(?:(?:the|our|my|one|first|a|week['’]s)\\s+)*(?:(?:cheapest|quickest|simplest|best)\\s+)?test\\b",
    "^to (?:test|check|prove|verify)\\b",
    "^(?:i|we)(?:['’](?:ll|d)| will| would| need to| have to| should| must)?\\s+(?:first\\s+)?(?:test|show|ask|verify|check|prove|print|offer|run|send|build|put|post)\\b",
  ].join("|"),
  "i",
);
/** The same within a sentence: "..., so our cheapest test is offering it for a week". */
const TEST_WITHIN =
  /\s*[,;:]\s*(?:(?:and|so|then)\s+)?(?:(?:(?:the|our|my)\s+)?(?:(?:cheapest|quickest|simplest|best)\s+)?test\b|a test (?:showing|that|of)\b|(?:i|we)\s+(?:(?:need|have)\s+to\s+)?(?:verify|check|prove|test)\b).*$/is;
/**
 * The guess alone. Its writer is asked for the test that would settle it as well, and that one stands beside the pitch's own
 * and differs from it: two testers of 2026-12-27 didn't know which to follow (622). An end that was cut at its limit goes too.
 */
export function assumptionOnly(text: string): string {
  const whole = text.replace(/\s+/g, " ").trim();
  const guess = whole
    .replace(/^the (?:one|single|riskiest) [^:.]{0,60}:\s*/i, "")
    .replace(/^the (?:(?:biggest|main|riskiest|one|single) )?(?:assumption|risk|guess)(?: is)? that /i, "")
    .split(/(?<=[.!?]['"’”)]?)\s+(?=["'“‘(]?[A-Z0-9$£€])/)
    .filter((s, k) => !A_TEST.test(s) && (k === 0 || /[.!?]['"’”)]?$/.test(s)))
    .map((s) => (TEST_WITHIN.test(s) ? `${s.replace(TEST_WITHIN, "")}.` : s))
    .join(" ")
    .trim();
  return guess ? guess.replace(/^./, (c) => c.toUpperCase()) : whole;
}

/** "C1", "c1" or "C1, C2", as a writer names the notes it answers. */
const names = (answers: string, key: string): boolean => new RegExp(`\\b${key}\\b`, "i").test(answers);

export function ideaFindings(idea: IdeaState): IdeaFindings {
  const changes = idea.revision?.changes ?? [];
  const reference = idea.evidence.reference;
  const tarpit = tarpitState(
    idea.evidence.checklist?.answers.find((a) => a.questionId === TARPIT_QUESTION)?.p,
  );
  return {
    objections: idea.critiques.map((c, i) => {
      const key = `C${i + 1}`;
      return {
        key,
        criticId: c.criticId,
        lens: c.lens,
        objection: c.objection,
        fix: c.fix,
        changes: changes.filter((x) => names(x.answers, key)).map((x) => plainNotes(x.change)),
      };
    }),
    refused: (idea.revision?.rejected ?? []).map((r) => ({
      point: plainNotes(r.point),
      why: plainNotes(r.why),
    })),
    reverted: idea.revision?.reverted === true,
    claims: idea.current.claims,
    riskiest: idea.riskiest === null ? null : assumptionOnly(idea.riskiest),
    missing: hasProblemParts(idea.current)
      ? [...ideaFlags(idea.current), ...(tarpit === "flagged" ? (["tarpit"] as const) : [])]
      : null,
    past:
      reference === null
        ? { kind: "not_run" }
        : reference.cases.length === 0
          ? { kind: "none_on_file" }
          : {
              kind: "compared",
              close: reference.alreadyExists,
              onFile: reference.corpusSize,
              nearest: reference.cases,
            },
    newness: newnessOf(idea),
  };
}
