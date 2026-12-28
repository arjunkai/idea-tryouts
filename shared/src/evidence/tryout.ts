import type { BriefTest } from "../build";
import type { IdeaState, TestLog, WorldState } from "../state";
import { countedByHand, tallyOf, testOpen } from "./counting";
import { OWN_TEST, ownTestOf } from "./owntest";
import { type Combine, type Criterion, endsTest, type TestResult, testById, testResult } from "./testplans";
import { type TryEnd, tryEnd } from "./tryend";

/**
 * Trying an idea out (decision 577). There is no start button: nine testers all had to guess what one does. The first Yes or
 * No starts the test and locks its numbers, each person is one press, the answer stands there as soon as it is sure, and the
 * last person's answer gives the result. All of it is worked out here, from the plan and the count, and tested.
 */
export interface TryPlan {
  /** What to do first, in the writer's words or the owner's. */
  what: string;
  /** What has to be true to build it, and to drop it, as sentences. */
  buildIf: string;
  dropIf: string;
  /** How many have to say yes, of how many; null where the writer gave no numbers. */
  yes: number | null;
  of: number | null;
  /** Drop it under this many; null where only the first bar is known. */
  below: number | null;
  /** What counts as a yes. */
  countsAs: string;
}

/** "Fewer than 2 of 5": under how many yeses it isn't worth going on. */
const BELOW = /\b(?:fewer|less) than\s+(\d{1,4}|one|two|three|four|five|six|seven|eight|nine|ten)\b/i;
const SMALL = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];

/** Reads the number a "Stop if" names. Nothing is guessed: one that makes no sense beside the bar is left out. */
export function readBelow(killIf: string | null | undefined, yes: number | null): number | null {
  const word = BELOW.exec(killIf ?? "")?.[1]?.toLowerCase();
  if (!word) return null;
  const n = /^\d+$/.test(word) ? Number(word) : SMALL.indexOf(word);
  return n >= 1 && (yes === null || n <= yes) ? n : null;
}

/** "Fewer than 2 of 5 do". With no second number set, everything under the first one drops it. */
const dropWords = (below: number | null, yes: number, of: number): string =>
  `Fewer than ${below ?? yes} of ${of} do`;

/** What was saved for trying it out: the owner's own words and numbers, else the writer's. */
export function tryPlanOf(idea: Pick<IdeaState, "current" | "tryPlan">): TryPlan | null {
  const own = ownTestOf(idea.current);
  const mine = idea.tryPlan;
  if (mine)
    return {
      what: mine.what,
      buildIf: `${mine.yes} of ${mine.of}: ${mine.countsAs}`,
      dropIf: dropWords(mine.below, mine.yes, mine.of),
      yes: mine.yes,
      of: mine.of,
      below: mine.below,
      countsAs: mine.countsAs,
    };
  if (!own) return null;
  return {
    what: own.what,
    buildIf: own.carryOnIf ?? "",
    dropIf: own.stopIf ?? "",
    yes: own.bar.yes,
    of: own.bar.of,
    below: readBelow(own.stopIf, own.bar.yes),
    countsAs: own.bar.countsAs || "It did what the idea hopes",
  };
}

/** A test's own number for dropping it. One started before that was locked with it goes by the plan it was started from. */
function belowOf(log: TestLog, saved: TryPlan | null): number | null {
  const bar = log.criteria[0];
  if (!bar) return null;
  if (bar.below !== undefined) return bar.below;
  const its = log.testId === OWN_TEST && saved?.yes === bar.bar && saved.of === bar.minSample;
  return its ? (saved?.below ?? null) : null;
}

/**
 * A test that is being counted, or was, as a plan: what the page, the comparing, the copies and the phone all read
 * (decision 592). They read the writer's words instead, while the test's own numbers decided.
 */
function planOfLog(log: TestLog, saved: TryPlan | null): TryPlan | null {
  const bar = log.criteria[0];
  const what =
    log.whatWasDone || (log.testId === OWN_TEST && saved ? saved.what : (testById(log.testId)?.name ?? ""));
  if (!bar) return null;
  if (log.criteria.length > 1 || bar.kind === "rate")
    return {
      what,
      buildIf: log.criteria
        .map((c) => `${c.kind === "rate" ? `${c.bar}%` : `${c.bar} of ${c.minSample}`}: ${c.label}`)
        .join(log.combine === "any" ? ", or " : ", and "),
      dropIf: "",
      yes: null,
      of: null,
      below: null,
      countsAs: bar.label,
    };
  const below = belowOf(log, saved);
  // Started as it was saved: the same sentences go on standing there.
  if (
    saved &&
    log.testId === OWN_TEST &&
    [saved.what, saved.yes, saved.of, saved.below, saved.countsAs].join("|") ===
      [what, bar.bar, bar.minSample, below, bar.label].join("|")
  )
    return saved;
  return {
    what,
    buildIf: `${bar.bar} of ${bar.minSample}: ${bar.label}`,
    dropIf: dropWords(below, bar.bar, bar.minSample),
    yes: bar.bar,
    of: bar.minSample,
    below,
    countsAs: bar.label,
  };
}

/** The id an idea's next test of its own gets. A phone counts on it before the first answer has begun the test. */
export const nextOwnTestId = (idea: Pick<IdeaState, "id" | "testLogIds">): string =>
  `test-${idea.id}-${OWN_TEST}-${idea.testLogIds.length + 1}`;

/**
 * A result as the owner had set it. In between was written down as a fail until 2026-12-26: read back, such a result says
 * what it was.
 */
export function resultAsSet(
  idea: Pick<IdeaState, "current" | "tryPlan">,
  logged: { testId: string; criteria: readonly Criterion[]; combine: Combine; result: TestResult },
): TestResult {
  const [bar] = logged.criteria;
  if (logged.result !== "fail" || logged.testId !== OWN_TEST || !bar || bar.below !== undefined)
    return logged.result;
  const saved = tryPlanOf(idea);
  if (saved?.yes !== bar.bar || saved.of !== bar.minSample || saved.below === null) return logged.result;
  return testResult([{ ...bar, below: saved.below }], logged.combine);
}

export interface Tryout {
  /** The test in force: the one that is being counted, or was counted last; before any, what was saved. */
  plan: TryPlan | null;
  /** What was saved for the next test: what Change shows, and what another kind of test starts from. */
  saved: TryPlan | null;
  /** The test that is being counted, or was counted last; null once another one has been set. */
  log: TestLog | null;
  yes: number;
  no: number;
  need: number | null;
  of: number | null;
  end: TryEnd;
  /** Everybody has been asked. */
  full: boolean;
  /** Somebody has been asked, and not everybody yet. */
  going: boolean;
  /** Counted person by person; a test with rates or two conditions has fields for its numbers instead. */
  byHand: boolean;
  /** It has its result, and another test may be set. */
  ended: boolean;
  /** That result was typed as numbers, not counted: there is no answer to take back. */
  typed: boolean;
}

export function tryoutOf(state: Pick<WorldState, "tests">, idea: IdeaState): Tryout {
  const saved = tryPlanOf(idea);
  const logs = idea.testLogIds.map((id) => state.tests[id]).filter((t): t is TestLog => t !== undefined);
  const open = logs.filter(testOpen).at(-1);
  // Set after the last one ended: it is for the next test, which hasn't begun.
  const next = !open && logs.length > 0 && idea.tryPlan?.after === idea.testLogIds.length;
  // The open one, else the one that ended last.
  const log = open ?? (next ? undefined : logs.at(-1)) ?? null;
  const plan = log ? planOfLog(log, saved) : saved;
  const byHand =
    log === null || (log.criteria.length === 1 && countedByHand(testById(log.testId)) && log.testId !== "");
  const bar = log?.criteria[0];
  const tally = log ? tallyOf(log, 0) : { yes: 0, no: 0 };
  // A result typed on the computer stands over whatever was counted before it: a pass of 4 of 5 stood behind "1 yes, 1 no".
  const typed =
    log?.result != null &&
    bar?.count != null &&
    bar.sample != null &&
    (bar.count !== tally.yes || bar.sample !== tally.yes + tally.no);
  const yes = typed ? (bar?.count ?? 0) : tally.yes;
  const no = typed ? (bar?.sample ?? 0) - (bar?.count ?? 0) : tally.no;
  const need = log ? (bar?.bar ?? null) : (plan?.yes ?? null);
  const of = log ? (bar?.minSample ?? null) : (plan?.of ?? null);
  const asked = yes + no;
  const below = log ? belowOf(log, saved) : (saved?.below ?? null);
  return {
    plan,
    saved,
    log,
    yes,
    no,
    need,
    of,
    end: byHand && need !== null && of !== null ? tryEnd({ yes, no }, need, of, below) : "",
    full: of !== null && asked >= of && asked > 0,
    going: asked > 0 && of !== null && asked < of && testOpen(log ?? undefined),
    byHand,
    ended: log !== null && endsTest(log.result),
    typed,
  };
}

/** The last answer that still stands, which Undo takes back; null where there is none. */
export function lastCount(log: TestLog | null): { countId: string; criterion: number } | null {
  const last = (log?.tally ?? []).filter((c) => c.answer !== "undone").at(-1);
  return last ? { countId: last.countId, criterion: last.criterion } : null;
}

/** "4 yes and 2 no, of 6 asked. That is enough to build it.": what a test says so far, in a sentence for a copy. */
export function cameOfIt(t: Tryout): string | null {
  if (t.log === null) return null;
  if (!t.byHand) {
    const said: Record<TestResult, string> = {
      pass: "It passed.",
      fail: "It failed.",
      "your call": "It came out in between.",
      "not enough data": "Not enough numbers yet.",
    };
    return t.log.result === null ? null : said[t.log.result];
  }
  const asked = t.yes + t.no;
  if (asked === 0) return null;
  const count = `${t.yes} yes and ${t.no} no, of ${asked} asked`;
  if (!t.full) return `${count} so far; ${t.of} are to be asked.`;
  if (t.end === "build") return `${count}. That is enough to build it.`;
  return t.end === "drop"
    ? `${count}. That is too few to go on.`
    : `${count}. That is in between: neither enough to build it nor few enough to drop it.`;
}

/** The test in force, for a copy of the idea; null for one with no test at all. */
export function briefTest(state: Pick<WorldState, "tests">, idea: IdeaState): BriefTest | null {
  const t = tryoutOf(state, idea);
  // Nothing of the owner's yet: the writer's own words stand, as they are.
  if (!t.plan || (t.log === null && idea.tryPlan === undefined)) return null;
  const { what, buildIf, dropIf } = t.plan;
  return { what, buildIf, dropIf, came: cameOfIt(t), passed: t.ended && t.end === "build" };
}
