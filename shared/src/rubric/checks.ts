import { FAIL_AT, PASS_AT } from "../evidence/checklist";
import { hasProblemParts, type IdeaFields, ideaFlags, PROBLEM_PARTS } from "../idea";

/**
 * The startup checks of rubric-v2 (decision 206; research 47, section 6.3): pass or fail
 * questions, counted apart from the letters and never folded into them.
 *
 * Åstebro and Elhedhli (2006) reproduced experts' forecasts of which ventures would go on by
 * counting good cues and critical flaws separately (91.8%), so a flaw is a count of its own here,
 * not a lower letter. Three kill flags:
 *
 * - `no_current_fix`: nothing done about the problem today, or not said. People already paying for
 *   a worse fix are the best sign of a real problem (Graham; Jobs to be Done);
 * - `opinion_test`: the first test asks for opinions, not money, time or a name (The Mom Test;
 *   stated willingness to pay overstates real payment, Murphy et al. 2005);
 * - `tarpit`: an appealing, common idea many have tried and failed (YC), answered by the evidence
 *   card's judges (checklist question Q19) once its checklist has run, and "not asked" before.
 *
 * Specificity, Dean et al.'s fourth dimension, is counted, not graded: how many of the
 * problem-first parts are stated, and whether carry-on and stop both have numbers.
 */

export const KILL_FLAGS = ["no_current_fix", "opinion_test", "tarpit"] as const;
export type KillFlag = (typeof KILL_FLAGS)[number];
export type KillState = "flagged" | "clear" | "unclear" | "not_asked";

export const TARPIT_QUESTION = "Q19";

export interface IdeaChecks {
  specificity: {
    /** Problem-first parts stated, out of `of`. */
    stated: number;
    of: number;
    /** Carry-on and stop both carry a number. */
    numbersSet: boolean;
  };
  kill: Record<KillFlag, KillState>;
  /** Kill flags raised. "Unclear" and "not asked" are not counted. */
  flagged: number;
}

/**
 * The tarpit answer from a checklist's P(yes); a trap question, so "yes" raises the flag.
 * Undefined: not asked yet. Null: asked, and the judges could not say.
 */
export function tarpitState(p: number | null | undefined): KillState {
  if (p === undefined) return "not_asked";
  if (p === null) return "unclear";
  if (p >= PASS_AT) return "flagged";
  if (p <= FAIL_AT) return "clear";
  return "unclear";
}

/** The checks for an idea written problem first; null for one written before (decision 197). */
export function ideaChecks(idea: IdeaFields, tarpitP?: number | null): IdeaChecks | null {
  if (!hasProblemParts(idea)) return null;
  const flags = new Set(ideaFlags(idea));
  const stated = PROBLEM_PARTS.filter((part) => {
    const value = idea[part];
    return typeof value === "string" && value.trim().length > 0;
  }).length;
  const kill: Record<KillFlag, KillState> = {
    no_current_fix: flags.has("no_current_fix") ? "flagged" : "clear",
    opinion_test: flags.has("opinion_test") ? "flagged" : "clear",
    tarpit: tarpitState(tarpitP),
  };
  return {
    specificity: { stated, of: PROBLEM_PARTS.length, numbersSet: !flags.has("no_test_numbers") },
    kill,
    flagged: KILL_FLAGS.filter((f) => kill[f] === "flagged").length,
  };
}
