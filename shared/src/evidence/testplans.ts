import { z } from "zod";
import { capped } from "../idea";
import { OWN_TEST, OWN_TEST_DEFINITION } from "./owntest";

/**
 * The real-world tests behind stage D, stored as
 * data. The model picks a test and fills the blanks; it never invents a test
 * type or a pass bar. Results are computed from logged numbers, never typed.
 */
export const TESTS_VERSION = "tests-v1";

export const TEST_IDS = ["T1", "T2", "T3", "T4", "T5", "T6", "T7", "T8", "T9"] as const;
export const TestId = z.enum(TEST_IDS);
export type TestId = z.infer<typeof TestId>;
/** What a test log may be of: one from the library, or the idea's own (decision 535). */
export const LoggedTestId = z.enum([...TEST_IDS, OWN_TEST]);
export type LoggedTestId = z.infer<typeof LoggedTestId>;

/** What kind of real-world signal a test produces. Lower rank is stronger. */
export const SIGNAL_RANK = { payment: 1, commitment: 2, signup: 3, conversation: 4 } as const;
export type Signal = keyof typeof SIGNAL_RANK;

/**
 * One condition of a pass bar. `kind` says how `bar` is read. A "count" bar is said out of its
 * minimum sample ("3 of 5"), and a larger sample is held to the same share (decision 485).
 */
export const Criterion = z.object({
  label: z.string(),
  /** "count": at least `bar` of every `minSample`. "rate": at least `bar` percent of the sample. */
  kind: z.enum(["count", "rate"]),
  bar: z.number().min(0),
  minSample: z.number().int().min(0),
  /**
   * Fewer than this many of every `minSample` and it is dropped; from here up to the bar it is the owner's call. Null where
   * everything under the bar fails. Tests started before 2026-12-26 don't have it.
   */
  below: z.number().int().min(1).nullable().optional(),
  /** Filled in with the results. */
  count: z.number().min(0).nullable().default(null),
  sample: z.number().min(0).nullable().default(null),
});
export type Criterion = z.infer<typeof Criterion>;

export const Combine = z.enum(["all", "any"]);
export type Combine = z.infer<typeof Combine>;

export interface TestDefinition {
  id: LoggedTestId;
  name: string;
  signal: Signal;
  /** One line: what it measures. */
  measures: string;
  costAndTime: string;
  fits: string;
  /** Which doubt it settles: the picker's first cut. */
  doubt: "problem" | "interest" | "price" | "delivery" | "buyer" | "demand";
  script: string[];
  /** The pass bar in words, with `{price}` and `{segment}` blanks. */
  passBar: string;
  criteria: Array<Pick<Criterion, "label" | "kind" | "bar" | "minSample">>;
  combine: Combine;
  /** The bar rests on vendor guides or was chosen for this library: say so on the card. */
  weak: boolean;
  failMeans: string;
  /** The bar is a number the user types in when the bar locks (T2's channel average). */
  typedBar?: { criterion: number; label: string; default: number; required: boolean };
  /** The counts are sums of money, so they may pass the "out of" (a goal) and may have cents. */
  money?: boolean;
}

export const TEST_LIBRARY: TestDefinition[] = [
  {
    id: "T1",
    name: "Problem interviews",
    signal: "conversation",
    measures: "Whether the problem is real, from what people did last time.",
    costAndTime: "Free. Five calls of 15 to 30 minutes over about a week.",
    fits: "Any idea where nobody has checked the problem is real.",
    doubt: "problem",
    script: [
      "Name the segment narrowly enough that you know where to find them: {segment}.",
      "Find 5 people in it who don't know you: forums, a trade group, cold email.",
      "Ask for 15 minutes of advice on how they handle the problem. Don't describe your idea.",
      "Ask: when did this last happen, what did you do, what did it cost you, what do you use now?",
      "If they describe a real recent case, ask for one next step: a second call or an intro to whoever pays.",
      'Write down quotes the same day. Mark compliments and "I would" as noise.',
    ],
    passBar:
      "At least 3 of 5 describe a specific recent case and a workaround they spend time or money on, and at least 1 of 5 agrees to a next step.",
    criteria: [
      { label: "Describe a recent case and a workaround", kind: "count", bar: 3, minSample: 5 },
      { label: "Agree to a next step", kind: "count", bar: 1, minSample: 5 },
    ],
    combine: "all",
    weak: false,
    failMeans:
      "The problem is rare, mild or belongs to a different segment. If every answer differs, narrow the segment and run five more.",
  },
  {
    id: "T2",
    name: "Ad headline test",
    signal: "signup",
    measures: "Whether the message catches the segment. Best for comparing ideas side by side.",
    costAndTime: "About $50 per idea, 3 to 5 days.",
    fits: "Consumer and small-business ideas where ads can reach the segment.",
    doubt: "interest",
    script: [
      "Write one ad per idea: same image style, same length, one line on the problem and one on the result.",
      "Same audience, same budget, same days for every idea.",
      "Send clicks to a one-page site for each idea, so this runs together with the landing page test.",
    ],
    passBar: "Click-through at or above the channel average, with at least 2,000 impressions per idea.",
    criteria: [{ label: "Clicks per impression", kind: "rate", bar: 1.57, minSample: 2000 }],
    combine: "all",
    weak: false,
    failMeans: "The message doesn't catch the segment. A pass here only earns the idea a landing page test.",
    typedBar: { criterion: 0, label: "Channel average click-through (%)", default: 1.57, required: true },
  },
  {
    id: "T3",
    name: "Landing page with sign-up",
    signal: "signup",
    measures: "Whether strangers leave an email for it.",
    costAndTime:
      "A free page builder plus $100 to $200 of traffic, or free community posts. One to two weeks.",
    fits: "Software, apps, content and consumer products; founders without a network in the segment.",
    doubt: "interest",
    script: [
      "One page: who it's for, the problem, what the product does, a price or from {price}, one email box.",
      "Say plainly that it's not available yet.",
      "Send strangers from one named source. Record the source.",
      "Email every sign-up by hand within two days and ask about their last bad experience with the problem.",
    ],
    passBar:
      "Sign-up rate at or above the median for your traffic source, with at least 200 unique visitors: paid social 3%, Facebook 3.5%, paid search 4%, search ads 5%, email to a list that is not yours 15%, community posts 5%.",
    criteria: [{ label: "Sign-ups per visitor", kind: "rate", bar: 5, minSample: 200 }],
    combine: "all",
    weak: true,
    failMeans:
      "The promise doesn't pull from this source. Try one other source; a fail on two sources is a fail.",
    // The bar depends on where the visitors come from: 5% (community posts, search ads) unless another is typed in.
    typedBar: { criterion: 0, label: "Sign-up bar for your traffic source (%)", default: 5, required: false },
  },
  {
    id: "T4",
    name: "Buy button with a price",
    signal: "signup",
    measures: "Whether interest survives a price.",
    costAndTime: "The same page and traffic as a landing page test. One to two weeks.",
    fits: "Any idea where the price is the doubt.",
    doubt: "price",
    script: [
      "Make a one-page site: who it's for, what it does, and a button: Buy for {price}.",
      "Clicking it opens: Not available yet. Leave your email and we'll hold this price for you.",
      "Count unique visitors who click buy, and how many leave an email.",
    ],
    passBar: "At least 2% of unique visitors click buy, with at least 300 visitors.",
    criteria: [{ label: "Buy clicks per visitor", kind: "rate", bar: 2, minSample: 300 }],
    combine: "all",
    weak: true,
    failMeans: "They like the idea but not at {price}. Retest once at a lower price.",
  },
  {
    id: "T5",
    name: "Pre-sale to the sign-up list",
    signal: "payment",
    measures: "Whether people on the list pay before it exists.",
    costAndTime: "A payment link. Two weeks.",
    fits: "After a landing page or buy button test has produced a list.",
    doubt: "price",
    script: [
      "Email the list: what they'll get, when, the price, a launch discount, a full refund if it doesn't ship.",
      "One reminder after 5 days. No more chasing.",
      "Count payments, not replies.",
    ],
    passBar: "At least 10% of contacted sign-ups pay, with at least 30 contacted.",
    criteria: [{ label: "Payments per person contacted", kind: "rate", bar: 10, minSample: 30 }],
    combine: "all",
    weak: true,
    failMeans: "The sign-ups were curiosity. Ask the people who didn't pay what stopped them.",
  },
  {
    id: "T6",
    name: "Concierge version",
    signal: "payment",
    measures: "Whether people pay for the job done by hand, and pay again.",
    costAndTime: "Your time, often 5 to 10 hours a week for 2 to 4 weeks. Almost no money.",
    fits: "Services and marketplaces: anything you can do by hand before automating.",
    doubt: "delivery",
    script: [
      "Find 5 people in the segment: {segment}.",
      "Offer to do the job for them by hand, openly, for {price}, agreed before you start.",
      "Do it. Note every step you'd have to automate.",
      "At the end, offer the next round at the same price.",
    ],
    passBar: "At least 3 of 5 pay the agreed price, and at least 2 of 5 pay for a second round.",
    criteria: [
      { label: "Pay the agreed price", kind: "count", bar: 3, minSample: 5 },
      { label: "Pay for a second round", kind: "count", bar: 2, minSample: 5 },
    ],
    combine: "all",
    weak: true,
    failMeans:
      "If nobody pays, the problem isn't worth money. If they pay once but not twice, it is rare or the result disappoints.",
  },
  {
    id: "T7",
    name: "Wizard of Oz",
    signal: "payment",
    measures: "Whether strangers pay the real price through the real front door.",
    costAndTime: "A simple shop page and manual work behind it. $50 to $300, 2 to 4 weeks.",
    fits: "Marketplaces, shops and automation products where the customer only sees the output.",
    doubt: "delivery",
    script: [
      "Build only the part the customer sees: a page that takes the order and the money.",
      "Do the work behind it by hand.",
      "Deliver as promised. Refund anything you can't deliver.",
    ],
    passBar:
      "At least 5 paid orders at full price from strangers in 14 days for every 200 visitors, with at least 200 visitors.",
    criteria: [{ label: "Paid orders at full price", kind: "count", bar: 5, minSample: 200 }],
    combine: "all",
    weak: true,
    failMeans:
      "The offer doesn't sell even when it looks real. If orders come but the work costs more than the price, log both.",
  },
  {
    id: "T8",
    name: "Letter of intent or paid pilot",
    signal: "commitment",
    measures: "Whether a business buyer will put their name or money to it.",
    costAndTime: "Free. Two to six weeks, since buyers are slow.",
    fits: "Business ideas with a buyer who signs off on spend.",
    doubt: "buyer",
    script: [
      "Run problem interviews with 10 people who would buy or decide.",
      "To each who confirms the problem, offer a pilot: what you'll deliver, by when, at what price.",
      "Ask for a short signed letter stating the price and the start date, or a pilot fee.",
    ],
    passBar: "At least 2 of 10 sign a letter with a price, or at least 1 pays for a pilot.",
    criteria: [
      { label: "Sign a letter with a price", kind: "count", bar: 2, minSample: 10 },
      { label: "Pay for a pilot", kind: "count", bar: 1, minSample: 10 },
    ],
    combine: "any",
    weak: true,
    failMeans:
      "They'll talk but won't put their name to it. Find out who controls the budget before trying again.",
  },
  {
    id: "T9",
    name: "Crowdfunding campaign",
    signal: "payment",
    measures: "Whether strangers fund it up front.",
    costAndTime:
      "High: a video, rewards, a prototype. $500 to $5,000 and 4 to 8 weeks of prep, 30 days live.",
    fits: "Physical products, games, books and creative work, after a cheaper test has passed.",
    doubt: "demand",
    script: [
      "Build a pre-launch page and collect followers first.",
      "Set the goal at the smallest amount that lets you deliver.",
      "Launch to the list on day one.",
    ],
    passBar: "At least 20% of the goal from strangers in the first 7 days, and full funding by the end.",
    criteria: [
      { label: "Share of goal pledged in the first 7 days", kind: "rate", bar: 20, minSample: 1 },
      { label: "Share of goal pledged by the end", kind: "rate", bar: 100, minSample: 1 },
    ],
    combine: "all",
    weak: true,
    money: true,
    failMeans:
      "The reward or the price doesn't sell. Pledges on a failed campaign are still evidence; log the amount.",
  },
];

/**
 * The library's riskiest assumption for an idea no model picked a test for. Who it is for is often two
 * sentences ("Owners of small shops who... Ten of them can be found through..."): joined to an ending
 * they read as nonsense, cut off at 200 characters. The first says who.
 */
export function ruleAssumption(whoFor: string): string {
  const first = whoFor.trim().split(/(?<=[.!?])\s+/)[0] ?? "";
  const who = first.replace(/[.!?]+$/, "");
  const short = who.length <= 140 ? who : `${who.slice(0, who.lastIndexOf(" ", 137))}...`;
  return `${short} would pay for this instead of carrying on as they do today.`;
}

/** An idea's riskiest assumption as its plan has it; a plan written by rule is worked out again, whole. */
export function planAssumption(idea: {
  current: { whoFor: string };
  neutral: { whoFor: string } | null;
  evidence: { testPlan?: { source: string; pick: { riskiestAssumption: string } } | null };
}): string | null {
  const plan = idea.evidence.testPlan;
  if (!plan) return null;
  const whoFor = (idea.neutral ?? idea.current).whoFor;
  const said = plan.pick.riskiestAssumption;
  // The practice model joined it the same way, and saved it so.
  const joined =
    /[.!?]\s/.test(whoFor.trim()) && said.startsWith(whoFor.trim().slice(0, 60)) && /[.!?]\s+\S/.test(said);
  return plan.source === "rule" || joined ? ruleAssumption(whoFor) : said;
}

export function testById(id: string): TestDefinition | undefined {
  return id === OWN_TEST ? OWN_TEST_DEFINITION : TEST_LIBRARY.find((t) => t.id === id);
}

/**
 * Fill a library text's blanks from the idea. A "price" with no figure in it is a model's remark about the
 * price ("Buy for The price is named and so is the buyer"), so the words say to pick one.
 */
export function fillBlanks(text: string, blanks: { price: string; segment: string }): string {
  const price = /\d/.test(blanks.price) && blanks.price.length <= 40 ? blanks.price : "a price you pick";
  return text.replaceAll("{price}", price).replaceAll("{segment}", blanks.segment.replace(/[.!?]+$/, ""));
}

/** The criteria of a fresh test log, from the library. `typedBar` replaces the bar the user types in. */
export function criteriaFor(test: TestDefinition, typedBar?: number): Criterion[] {
  return test.criteria.map((c, i) => ({
    ...c,
    bar: test.typedBar && test.typedBar.criterion === i && typedBar !== undefined ? typedBar : c.bar,
    count: null,
    sample: null,
  }));
}

export const TEST_RESULTS = ["pass", "fail", "your call", "not enough data"] as const;
/** "your call": the numbers are in, and stand between the two the owner had set. Evidence neither for nor against. */
export type TestResult = (typeof TEST_RESULTS)[number];
/** Whether a result ends its test: only "not enough data" can be added to. */
export const endsTest = (result: TestResult | null | undefined): boolean =>
  result !== null && result !== undefined && result !== "not enough data";

/**
 * One criterion: not enough data below the minimum sample, otherwise the numbers against the bar.
 * "3 of 5" asked of 50 people is 30 of them, not 3 (decision 485).
 */
export function criterionResult(c: Criterion): TestResult {
  if (c.sample === null || c.count === null || c.sample < c.minSample) return "not enough data";
  if (c.kind === "rate") return c.sample > 0 && (100 * c.count) / c.sample >= c.bar ? "pass" : "fail";
  if (c.count >= c.bar && c.count * c.minSample >= c.bar * c.sample) return "pass";
  return c.below != null && c.count * c.minSample >= c.below * c.sample ? "your call" : "fail";
}

/** Numbers that can't be right: more people said yes than were asked, or part of a person. */
export type CountProblem = "over" | "not_whole";

/** What is wrong with a test's typed numbers, or null. Money may have cents and may pass its goal. */
export function countProblem(
  test: Pick<TestDefinition, "money">,
  counts: ReadonlyArray<{ count: number; sample: number }>,
): CountProblem | null {
  if (test.money) return null;
  if (counts.some((c) => !Number.isInteger(c.count) || !Number.isInteger(c.sample))) return "not_whole";
  return counts.some((c) => c.count > c.sample) ? "over" : null;
}

/**
 * Where the true share could be, given how many were asked: the 95% Wilson interval, 0 to 1. Three
 * of five is 23% to 88%, which is why a small test can end an idea but not confirm it.
 * Null when the numbers are no share.
 */
export function shareRange(count: number, sample: number): { low: number; high: number } | null {
  if (sample <= 0 || count < 0 || count > sample) return null;
  const z = 1.96;
  const p = count / sample;
  const d = 1 + (z * z) / sample;
  const mid = (p + (z * z) / (2 * sample)) / d;
  const half = (z / d) * Math.sqrt((p * (1 - p)) / sample + (z * z) / (4 * sample * sample));
  return { low: Math.max(0, mid - half), high: Math.min(1, mid + half) };
}

/**
 * The result of a test, computed from its criteria.
 * `all`: fails if any criterion fails; not enough data if any is and none
 * failed; passes only if all pass. `any`: passes if any passes; not enough
 * data if none passed and any is; fails otherwise. In between, it is the
 * owner's call.
 */
export function testResult(criteria: readonly Criterion[], combine: Combine): TestResult {
  if (criteria.length === 0) return "not enough data";
  const results = criteria.map(criterionResult);
  if (combine === "all") {
    if (results.includes("fail")) return "fail";
    if (results.includes("not enough data")) return "not enough data";
    return results.includes("your call") ? "your call" : "pass";
  }
  if (results.includes("pass")) return "pass";
  if (results.includes("not enough data")) return "not enough data";
  return results.includes("your call") ? "your call" : "fail";
}

/** What the model returns when it picks a test for an idea. */
export const TestPlanPick = z.object({
  testId: TestId,
  /** The one thing that must be true and isn't known yet. */
  riskiestAssumption: capped(200, 5),
  /** The blanks, from the idea. */
  price: capped(60, 1),
  segment: capped(140, 3),
  why: capped(200, 5),
});
export type TestPlanPick = z.infer<typeof TestPlanPick>;

/**
 * The pick when no model is available, or as the mock's answer: by the
 * idea's category and whether it names a price. Deterministic.
 */
export function defaultTestFor(idea: {
  category: string;
  oneLiner: string;
  howItWorks: string;
  whoFor: string;
}): TestId {
  const text = `${idea.oneLiner} ${idea.howItWorks}`.toLowerCase();
  const business =
    /\b(firms?|businesses|managers?|owners?|companies|care homes|societies|clinics|shops?)\b/i.test(
      idea.whoFor,
    );
  if (["work-tools", "finance-admin"].includes(idea.category) && business) return "T8";
  if (/\b(by hand|round|driver|collects?|delivers?|coach|class|call)\b/.test(text)) return "T6";
  if (/\$\s?\d/.test(text)) return "T4";
  if (["games-fun", "creative-media"].includes(idea.category)) return "T3";
  return "T1";
}

/** The lock rule: the bar locks when the start date is set, and at the latest when the first result is entered. */
export function barLockedAt(log: {
  startDateSetAt: number | null;
  firstResultAt: number | null;
}): number | null {
  if (log.startDateSetAt !== null && log.firstResultAt !== null)
    return Math.min(log.startDateSetAt, log.firstResultAt);
  return log.startDateSetAt ?? log.firstResultAt;
}
