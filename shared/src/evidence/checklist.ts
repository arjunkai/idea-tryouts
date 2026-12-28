/**
 * Stage A of the evidence card: the yes/no checklist, the maths that turns answers into "n of m checks pass", and the
 * screening score (docs/grading-design.md, "The brief's pool and the
 * screening score").
 *
 * The wording is fixed and versioned: the evidence card uses the wording the
 * Grader lab measured, so a change here makes a new version and marks stored
 * measurements out of date.
 */
export const CHECKLIST_VERSION = "checklist-v1";

export const CHECK_DIMENSIONS = [
  "problem",
  "customer",
  "solution",
  "whyNow",
  "business",
  "competition",
  "feasibility",
] as const;
export type CheckDimension = (typeof CHECK_DIMENSIONS)[number];

export type CheckGroup = CheckDimension | "traps" | "founderFit";

/** The rows of the Decide table a checklist question feeds. */
export type ChecklistRow = "problemCustomer" | "solution" | "business" | "feasibility" | "founderFit";

export interface CheckQuestion {
  id: string;
  group: CheckGroup;
  /** Which Decide row shows it. Traps sit in the row they speak to. */
  row: ChecklistRow;
  /** A trap: "yes" counts against the idea. */
  trap: boolean;
  text: string;
  /** What the judges hold when the answer is in the idea's favour. */
  short: string;
}

const q = (
  n: number,
  group: CheckGroup,
  row: ChecklistRow,
  short: string,
  text: string,
  trap = false,
): CheckQuestion => ({ id: `Q${String(n).padStart(2, "0")}`, group, row, trap, text, short });

export const CHECKLIST: CheckQuestion[] = [
  q(
    1,
    "problem",
    "problemCustomer",
    "Names a specific group",
    "Does the idea name a specific group of people (role and situation)?",
  ),
  q(
    2,
    "problem",
    "problemCustomer",
    "They already use a workaround",
    "Do those people already use a workaround for this problem?",
  ),
  q(
    3,
    "problem",
    "problemCustomer",
    "They already spend on it",
    "Do they already spend money or paid time on it?",
  ),
  q(
    4,
    "problem",
    "problemCustomer",
    "Happens at least monthly",
    "Does the problem happen at least monthly for them?",
  ),
  q(
    5,
    "problem",
    "problemCustomer",
    "Told by what people do, not how they feel",
    "Is the problem described from real behaviour rather than imagined?",
  ),
  q(
    6,
    "customer",
    "problemCustomer",
    "A small group wants it now",
    "Is there a small group that would want this urgently now?",
  ),
  q(
    7,
    "customer",
    "problemCustomer",
    "A path to a larger market",
    "Is there a believable path from that group to a much larger market?",
  ),
  q(
    8,
    "customer",
    "problemCustomer",
    "The payer is the user",
    "Is the person who pays the same as, or close to, the person who uses it?",
  ),
  q(
    9,
    "solution",
    "solution",
    "Clearly better than the workaround",
    "Is it clearly better than the current workaround, not just slightly?",
  ),
  q(
    10,
    "solution",
    "solution",
    "A rough first version is worth using",
    "Would a rough first version from an unknown small team still be worth using?",
  ),
  q(
    11,
    "solution",
    "solution",
    "Specific about how it works",
    "Is it specific about what it does and how it works?",
  ),
  q(
    12,
    "whyNow",
    "solution",
    "A recent change makes it possible",
    "Is there a recent change (technology, cost, rules, behaviour) that makes this possible or needed now?",
  ),
  q(
    13,
    "business",
    "business",
    "A price the customer can pay",
    "Is there a plausible price that the target customer could pay from an existing budget?",
  ),
  q(
    14,
    "business",
    "business",
    "A channel for the first 100",
    "Is there a named, realistic channel for the first 100 customers?",
  ),
  q(
    15,
    "competition",
    "business",
    "Different from the obvious options",
    "Does the idea do something meaningfully different from the obvious existing options (including doing nothing)?",
  ),
  q(
    16,
    "competition",
    "business",
    "Hard to copy later",
    "Is there a plausible route to something that stops easy copying later?",
  ),
  q(
    17,
    "feasibility",
    "feasibility",
    "Testable in a month under $1,000",
    "Could a first version be tested within a month for under $1,000?",
  ),
  q(
    18,
    "feasibility",
    "feasibility",
    "Legal without special approval",
    "Is it legal and acceptable without special licences or approvals?",
  ),
  q(
    19,
    "traps",
    "business",
    "Not a common idea that keeps failing",
    "Is this a tarpit: an appealing, common idea many have tried and failed?",
    true,
  ),
  q(
    20,
    "traps",
    "solution",
    "Starts from a problem, not from a technology",
    "Is it a technology looking for a problem?",
    true,
  ),
  q(
    21,
    "traps",
    "business",
    "Useful before two kinds of people have joined",
    "Does it need two sides (buyers and sellers, users and creators) before it's useful, without a plan for the first side?",
    true,
  ),
  q(
    22,
    "traps",
    "business",
    "These people are likely to pay",
    "Is willingness to pay likely to be low (students, hobbyists, casual consumers, very small businesses) with no other revenue?",
    true,
  ),
  q(
    23,
    "traps",
    "feasibility",
    "Small enough to start",
    "Is it too big to start (needs large funding or a full product before anyone benefits)?",
    true,
  ),
  q(
    24,
    "founderFit",
    "founderFit",
    "Knows the customer first-hand",
    "Does the founder know this customer or domain first-hand?",
  ),
  q(
    25,
    "founderFit",
    "founderFit",
    "Can build the first version alone",
    "Can the founder build the first version without hiring?",
  ),
  q(
    26,
    "founderFit",
    "founderFit",
    "Can reach ten customers this week",
    "Could the founder reach ten likely customers this week?",
  ),
  q(
    27,
    "founderFit",
    "founderFit",
    "The first test fits the affordable loss",
    "Does the first real test fit within the founder's affordable loss (money and hours)?",
  ),
  q(
    28,
    "founderFit",
    "founderFit",
    "An advantage others can't easily get",
    "Does the founder have an advantage others can't easily get (data, access, audience, licence, insight)?",
  ),
  q(
    29,
    "founderFit",
    "founderFit",
    "Fits the founder's constraints",
    "Does it fit the founder's stated constraints and interests?",
  ),
];

/**
 * What the judges hold when the answer is against the idea. A page states what they think and never a question with a yes or
 * a no beside it: "Trap" with a tick, then "No. Starts from a problem", each read as either (four testers, decision 535).
 */
export const CHECK_AGAINST: Readonly<Record<string, string>> = {
  Q01: "Names no specific group",
  Q02: "They use no workaround today",
  Q03: "They don't spend on it today",
  Q04: "Happens less than monthly",
  Q05: "Told by how people feel, not what they do",
  Q06: "No small group wants it now",
  Q07: "No clear path to a larger market",
  Q08: "Whoever pays isn't the user",
  Q09: "Not clearly better than the workaround",
  Q10: "A rough first version isn't worth using",
  Q11: "Vague about how it works",
  Q12: "No recent change makes it possible",
  Q13: "No price the customer can pay",
  Q14: "No channel for the first 100",
  Q15: "Much like the obvious options",
  Q16: "Easy to copy later",
  Q17: "Can't be tested in a month under $1,000",
  Q18: "Needs special approval",
  Q19: "A common idea that many have tried and failed at",
  Q20: "A technology looking for a problem",
  Q21: "Needs two kinds of people at once, with no plan for the first",
  Q22: "These people seldom pay",
  Q23: "Too big to start",
  // About whoever filled in the six answers, who is the one reading this.
  Q24: "You don't know these customers first-hand",
  Q25: "You can't build the first version alone",
  Q26: "You can't reach ten customers this week",
  Q27: "The first test costs more than you can afford to lose",
  Q28: "You have no advantage that others lack",
  Q29: "It goes against something you said you'd never do",
};

/** The questions about the idea itself (asked of every idea). */
export const IDEA_QUESTIONS = CHECKLIST.filter((c) => c.group !== "founderFit");
/** The questions that need a founder profile. */
export const FOUNDER_QUESTIONS = CHECKLIST.filter((c) => c.group === "founderFit");

export function questionById(id: string): CheckQuestion | undefined {
  return CHECKLIST.find((c) => c.id === id);
}

/** Every checklist sentence, for the rubric-echo check. */
export function checklistSentences(): string[] {
  return CHECKLIST.map((c) => c.text);
}

export const PASS_AT = 0.7;
export const FAIL_AT = 0.3;

/**
 * One answer to one question, after combining judges and samples.
 * `p` is P(yes) / (P(yes) + P(no)); null means "unknown", which is scored as
 * missing, never as 0.5.
 */
export interface CheckAnswer {
  questionId: string;
  p: number | null;
}

export interface WordProbabilities {
  yes: number;
  no: number;
  unknown: number;
}

/**
 * From token probabilities: p = P(yes) / (P(yes) + P(no)), and "unknown"
 * when P(unknown) > 0.5 or when neither yes nor no got any probability.
 */
export function answerFromProbabilities(probs: WordProbabilities): number | null {
  const total = probs.yes + probs.no + probs.unknown;
  if (total <= 0) return null;
  if (probs.unknown / total > 0.5) return null;
  const decided = probs.yes + probs.no;
  if (decided <= 0) return null;
  return probs.yes / decided;
}

/** Without token probabilities: repeated one-word samples. */
export function answerFromSamples(samples: ReadonlyArray<"yes" | "no" | "unknown">): number | null {
  if (samples.length === 0) return null;
  const yes = samples.filter((s) => s === "yes").length;
  const no = samples.filter((s) => s === "no").length;
  const unknown = samples.length - yes - no;
  return answerFromProbabilities({ yes, no, unknown });
}

/** Combine several judges' answers to one question: the mean of those that answered. */
export function combineJudges(values: ReadonlyArray<number | null>): number | null {
  const answered = values.filter((v): v is number => v !== null);
  if (answered.length === 0) return null;
  return answered.reduce((s, v) => s + v, 0) / answered.length;
}

export type CheckVerdict = "pass" | "fail" | "unclear" | "unknown";

/** What the card shows for one question. A trap passes when P(yes) is at most 0.3. */
export function verdictOf(question: Pick<CheckQuestion, "trap">, p: number | null): CheckVerdict {
  if (p === null) return "unknown";
  if (question.trap) return p <= FAIL_AT ? "pass" : p >= PASS_AT ? "fail" : "unclear";
  return p >= PASS_AT ? "pass" : p <= FAIL_AT ? "fail" : "unclear";
}

export interface RowSummary {
  row: ChecklistRow;
  passes: number;
  fails: number;
  unclear: number;
  unknown: number;
  /** Questions asked for this row. */
  asked: number;
  /** Asked and not unknown. */
  answered: number;
}

/** "n of m checks pass" per Decide row. Unknown answers are counted and shown, not hidden. */
export function summariseRows(answers: readonly CheckAnswer[]): Record<ChecklistRow, RowSummary> {
  const rows: ChecklistRow[] = ["problemCustomer", "solution", "business", "feasibility", "founderFit"];
  const out = {} as Record<ChecklistRow, RowSummary>;
  for (const row of rows)
    out[row] = { row, passes: 0, fails: 0, unclear: 0, unknown: 0, asked: 0, answered: 0 };
  for (const answer of answers) {
    const question = questionById(answer.questionId);
    if (!question) continue;
    const summary = out[question.row];
    summary.asked += 1;
    const verdict = verdictOf(question, answer.p);
    if (verdict === "unknown") summary.unknown += 1;
    else {
      summary.answered += 1;
      if (verdict === "pass") summary.passes += 1;
      else if (verdict === "fail") summary.fails += 1;
      else summary.unclear += 1;
    }
  }
  return out;
}

/**
 * The screening score. Internal: it ranks ideas for the next stage and is
 * never shown to the user.
 *
 * The mean, over the seven idea dimensions (founder fit excluded), of
 * passes ÷ answered, minus 0.5 × the share of answered trap questions that
 * were answered yes (P(yes) ≥ 0.7). A dimension with no answered question is
 * skipped. With nothing answered the idea has no score (null) and ranks last.
 */
export function screeningScore(answers: readonly CheckAnswer[]): number | null {
  const byDimension = new Map<CheckDimension, { passes: number; answered: number }>();
  let trapsAnswered = 0;
  let trapsYes = 0;
  for (const answer of answers) {
    const question = questionById(answer.questionId);
    if (!question || answer.p === null) continue;
    if (question.group === "founderFit") continue;
    if (question.group === "traps") {
      trapsAnswered += 1;
      if (answer.p >= PASS_AT) trapsYes += 1;
      continue;
    }
    const d = byDimension.get(question.group) ?? { passes: 0, answered: 0 };
    d.answered += 1;
    if (answer.p >= PASS_AT) d.passes += 1;
    byDimension.set(question.group, d);
  }
  if (byDimension.size === 0) return null;
  let sum = 0;
  for (const d of byDimension.values()) sum += d.passes / d.answered;
  const mean = sum / byDimension.size;
  const trapShare = trapsAnswered === 0 ? 0 : trapsYes / trapsAnswered;
  return mean - 0.5 * trapShare;
}

/** Rank ideas by screening score, best first; ideas with no score go last. Ties keep their order. */
export function rankByScreening<T extends { screening: number | null }>(ideas: readonly T[]): T[] {
  return ideas
    .map((idea, index) => ({ idea, index }))
    .sort((a, b) => {
      if (a.idea.screening === null && b.idea.screening === null) return a.index - b.index;
      if (a.idea.screening === null) return 1;
      if (b.idea.screening === null) return -1;
      return b.idea.screening - a.idea.screening || a.index - b.index;
    })
    .map((x) => x.idea);
}
