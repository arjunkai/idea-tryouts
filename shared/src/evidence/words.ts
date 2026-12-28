/**
 * Evidence words (docs/grading-design.md, "The Decide rows and evidence
 * words"). Each row of the evidence card gets one word, set from what kind
 * of signal it is and how much data is behind it. The dashboard shows the
 * word with an icon, never colour alone.
 */
export const EVIDENCE_WORDS = ["strong", "some", "thin", "none"] as const;
export type EvidenceWord = (typeof EVIDENCE_WORDS)[number];

/** The rows of the Decide table, in order. No overall row. */
export const DECIDE_ROWS = [
  "demand",
  "problemCustomer",
  "solution",
  "business",
  "originality",
  "feasibility",
  "founderFit",
  "referenceCases",
  "headToHead",
  "realTests",
] as const;
export type DecideRow = (typeof DECIDE_ROWS)[number];

/** Why a row has the word it has. The dashboard turns each into a sentence. */
export type EvidenceReason =
  // none
  | "not_run"
  | "no_independent_judge"
  | "private_no_local_judge"
  | "practice_only"
  | "panel_failed_selftest"
  | "panel_not_tested"
  | "panel_not_in_top"
  | "no_founder_profile"
  | "no_corpus"
  | "judge_not_measured"
  | "no_test_logged"
  | "not_enough_data"
  | "pool_too_small"
  // thin
  | "unvalidated_checklist"
  | "one_judge"
  | "single_sample"
  | "quick_panel"
  | "one_family_panel"
  | "weak_signal"
  | "similar_cases"
  // some
  | "measured_judge"
  | "panel_passed"
  | "interviews_only"
  // strong
  | "real_test"
  // strong or some, and against the idea
  | "test_failed";

export interface EvidenceLevel {
  word: EvidenceWord;
  reasons: EvidenceReason[];
}

const none = (...reasons: EvidenceReason[]): EvidenceLevel => ({ word: "none", reasons });
const thin = (...reasons: EvidenceReason[]): EvidenceLevel => ({ word: "thin", reasons });

export interface ChecklistFacts {
  /** False when the stage didn't run for this idea. */
  ran: boolean;
  /** Why it didn't run, when it didn't. */
  notRunReason?: "not_run" | "no_independent_judge" | "private_no_local_judge" | "practice_only";
  /** Judges from families other than the author's that answered. */
  judgeFamilies: number;
  /** Whether every judge has been measured by the Grader lab. */
  judgesMeasured: boolean;
  /** One sample per question and no token probabilities (the dev profile). */
  singleSample: boolean;
  /** Questions in this row that got an answer other than "unknown". */
  answered: number;
}

/** A checklist row: unvalidated until a measured judge fills it. */
export function checklistLevel(facts: ChecklistFacts): EvidenceLevel {
  if (!facts.ran) return none(facts.notRunReason ?? "not_run");
  if (facts.judgeFamilies === 0) return none("no_independent_judge");
  if (facts.answered === 0) return none("not_enough_data");
  if (facts.judgesMeasured && facts.judgeFamilies >= 2 && !facts.singleSample)
    return { word: "some", reasons: ["measured_judge"] };
  const reasons: EvidenceReason[] = ["unvalidated_checklist"];
  if (facts.judgeFamilies === 1) reasons.push("one_judge");
  if (facts.singleSample) reasons.push("single_sample");
  return thin(...reasons);
}

export interface PanelFacts {
  ran: boolean;
  notRunReason?:
    | "not_run"
    | "no_independent_judge"
    | "private_no_local_judge"
    | "practice_only"
    | "panel_not_in_top";
  /** The self-test for this embedder and persona model: passed, failed, or never run. */
  selfTest: "passed" | "failed" | "not_run";
  /** Only the 10-persona quick panel ran. */
  quickOnly: boolean;
  /** Model families that wrote the personas' answers. */
  families: number;
}

/** Demand: a simulated customer panel. Hidden until it passes its self-test. */
export function panelLevel(facts: PanelFacts): EvidenceLevel {
  if (facts.selfTest === "failed") return none("panel_failed_selftest");
  if (facts.selfTest === "not_run") return none("panel_not_tested");
  if (!facts.ran) return none(facts.notRunReason ?? "not_run");
  if (facts.families === 0) return none("no_independent_judge");
  if (facts.quickOnly) return thin("quick_panel");
  if (facts.families < 2) return thin("one_family_panel");
  return { word: "some", reasons: ["panel_passed"] };
}

/** Originality as rarity in the pool: easy to measure, weak link to success. */
export function rarityLevel(facts: { ran: boolean; poolSize: number; practice: boolean }): EvidenceLevel {
  if (facts.practice) return none("practice_only");
  if (!facts.ran) return none("not_run");
  if (facts.poolSize < 2) return none("pool_too_small");
  return thin("weak_signal");
}

export function founderFitLevel(facts: { hasProfile: boolean; checklist: ChecklistFacts }): EvidenceLevel {
  if (!facts.hasProfile) return none("no_founder_profile");
  return checklistLevel(facts.checklist);
}

/** Reference cases: similar cases add about one point over random ones. */
export function referenceLevel(facts: { corpusSize: number; found: number }): EvidenceLevel {
  if (facts.corpusSize === 0) return none("no_corpus");
  if (facts.found === 0) return none("not_enough_data");
  return thin("similar_cases");
}

/** Head-to-head: never shown as a rank until the judge is measured. */
export function headToHeadLevel(facts: {
  ran: boolean;
  judgeMeasured: boolean;
  notRunReason?: "not_run" | "no_independent_judge" | "private_no_local_judge";
  practice?: boolean;
}): EvidenceLevel {
  if (!facts.ran) return none(facts.notRunReason ?? "not_run");
  if (facts.practice) return none("practice_only");
  if (!facts.judgeMeasured) return none("judge_not_measured");
  return { word: "some", reasons: ["measured_judge"] };
}

/**
 * Real tests: the only source of "strong", and only when somebody did something. Five interviews can
 * end an idea but not confirm it, so on their own they are "some"
 * (decision 486).
 */
export function realTestLevel(facts: {
  logged: number;
  reachedMinimum: number;
  /** Of those that reached their minimum, the ones that measured an act: a sign-up, a promise, a payment. */
  acted: number;
  /** Of those that reached their minimum, the ones that met their bar. */
  passed: number;
}): EvidenceLevel {
  if (facts.logged === 0) return none("no_test_logged");
  if (facts.reachedMinimum === 0) return none("not_enough_data");
  // Every one fell short: the evidence is as strong, and it speaks against the idea.
  const against: EvidenceReason[] = facts.passed === 0 ? ["test_failed"] : [];
  if (facts.acted === 0) return { word: "some", reasons: [...against, "interviews_only"] };
  return { word: "strong", reasons: [...against, "real_test"] };
}
