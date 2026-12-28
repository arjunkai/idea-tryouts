import { countsWords, type IdeaFields, type TestAsks } from "../idea";
import type { Criterion, Signal, TestDefinition } from "./testplans";

/**
 * The idea's own first test (decision 535). Every idea since draft@4 says what to try first, what result
 * says carry on and what says stop; Saved ideas offered a test from the library instead, "Buy button, 300
 * visitors" for an idea that asks ten plumbers (two testers, 2026-12-23). Its numbers are read from the
 * writer's own words by rule, shown, and changed by the owner if they are wrong, before the bar locks.
 */
export const OWN_TEST = "OWN";

export const OWN_TEST_DEFINITION: TestDefinition = {
  id: OWN_TEST,
  name: "The idea's own test",
  signal: "conversation",
  measures: "What the idea's writer said to try first.",
  costAndTime: "",
  fits: "Any idea whose pitch says what to try first.",
  doubt: "problem",
  script: [],
  passBar: "",
  criteria: [],
  combine: "all",
  weak: true,
  failMeans: "",
};

const NUMBER_WORDS = [
  "zero",
  "one",
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
  "nine",
  "ten",
  "eleven",
  "twelve",
  "thirteen",
  "fourteen",
  "fifteen",
  "sixteen",
  "seventeen",
  "eighteen",
  "nineteen",
  "twenty",
];
const TENS: Record<string, number> = { thirty: 30, forty: 40, fifty: 50, hundred: 100 };
const NUMBER = `\\d{1,5}|${[...NUMBER_WORDS].reverse().join("|")}|${Object.keys(TENS).join("|")}`;

const toNumber = (word: string): number => {
  const w = word.toLowerCase();
  if (/^\d+$/.test(w)) return Number(w);
  return TENS[w] ?? NUMBER_WORDS.indexOf(w);
};

/** "6 of 10", "six out of the ten", "30% of 50": how many have to say yes, and out of how many. */
const SHARE = new RegExp(
  `(?<![\\w$£€.,])(${NUMBER})(\\s?%| percent)?\\s+(?:out\\s+)?of\\s+(?:the\\s+|every\\s+)?(?:first\\s+)?(${NUMBER})(?![\\w%]|[.,]\\d)`,
  "i",
);

/** What stands before the numbers and adds nothing: "At least 6 of 10 ...". */
const PLAIN_START = /^(?:(?:if|when)\s+)?(?:at least|a minimum of|minimum)?\s*$/i;

export interface OwnBar {
  /** How many have to do it, and out of how many; null when the words don't say. */
  yes: number | null;
  of: number | null;
  /** What counts as a yes, in the writer's words. */
  countsAs: string;
}

const COUNTS_AS_MAX = 200;
const sentence = (text: string): string => text.replace(/^./, (c) => c.toUpperCase());

/** The pass bar in an idea's "Carry on if". Nothing is guessed: numbers it can't read are left empty. */
export function readBar(passIf: string | undefined): OwnBar {
  const text = (passIf ?? "").trim().replace(/[.\s]+$/, "");
  const found = SHARE.exec(text);
  const whole = sentence(text).slice(0, COUNTS_AS_MAX);
  if (!found) return { yes: null, of: null, countsAs: whole };
  const of = toNumber(found[3] as string);
  const said = toNumber(found[1] as string);
  const yes = found[2] ? Math.ceil((said * of) / 100) : said;
  if (of < 1 || yes < 1 || yes > of) return { yes: null, of: null, countsAs: whole };
  const before = text.slice(0, found.index);
  const after = text.slice(found.index + found[0].length).trim();
  const countsAs = PLAIN_START.test(before) && after.length > 2 ? sentence(after) : whole;
  return { yes, of, countsAs: countsAs.slice(0, COUNTS_AS_MAX) };
}

const SPAN = new RegExp(
  `\\b(${NUMBER}|(?:for|over|within|in) (?:a|the next))[\\s-]+(day|week|month)s?\\b|\\b(week|day|month) (${NUMBER})\\b`,
  "gi",
);
const DAYS = { day: 1, week: 7, month: 30 } as const;
const LONGEST_DAYS = 180;

/**
 * How long a test runs by its own words: the longest span they name ("for 2 weeks", "reorder in week three"). Null when
 * they name none. Two weeks was assumed for every own test, and one that counts in week three was due before it.
 */
export function daysIn(text: string): number | null {
  let days = 0;
  for (const m of text.matchAll(SPAN)) {
    const unit = (m[2] ?? m[3] ?? "").toLowerCase() as keyof typeof DAYS;
    const word = m[1] ?? m[4] ?? "";
    const n = /\s/.test(word) ? 1 : toNumber(word);
    days = Math.max(days, n * DAYS[unit]);
  }
  return days > 0 ? Math.min(days, LONGEST_DAYS) : null;
}

export interface OwnTest {
  what: string;
  carryOnIf: string | null;
  stopIf: string | null;
  asks: TestAsks | null;
  bar: OwnBar;
}

/** The idea's own test, or null for one whose pitch has none. */
export function ownTestOf(
  idea: Pick<IdeaFields, "firstTest" | "passIf" | "killIf" | "testAsks">,
): OwnTest | null {
  const what = idea.firstTest.trim();
  // What the filter puts in the place of a line it took out.
  if (what === "" || what === "Not stated.") return null;
  return {
    what,
    carryOnIf: idea.passIf?.trim() || null,
    stopIf: idea.killIf?.trim() || null,
    // A test that counts what people say they'd do asks for an opinion, whatever its writer calls it.
    asks: countsWords(idea.passIf) ? "opinion" : (idea.testAsks ?? null),
    bar: readBar(idea.passIf),
  };
}

/** What a yes in the idea's own test is worth, by what it asks people for. An opinion is only talk. */
export function ownSignal(asks: TestAsks | null | undefined): Signal {
  if (asks === "money") return "payment";
  if (asks === "time") return "commitment";
  if (asks === "reputation") return "signup";
  return "conversation";
}

/** The locked condition of the idea's own test. */
export const ownCriterion = (bar: {
  yes: number;
  of: number;
  countsAs: string;
  below?: number | null;
}): Criterion => ({
  label: bar.countsAs,
  kind: "count",
  bar: bar.yes,
  minSample: bar.of,
  below: bar.below ?? null,
  count: null,
  sample: null,
});
