import { z } from "zod";

/** The fixed category list. Adding one is a schema change. */
export const CATEGORY_IDS = [
  "food-drink",
  "retail",
  "games-fun",
  "health-care",
  "education",
  "finance-admin",
  "work-tools",
  "home-property",
  "transport-travel",
  "community-social",
  "creative-media",
  "environment-repair",
  "pets-animals",
  "other",
] as const;
export const CategoryId = z.enum(CATEGORY_IDS);
export type CategoryId = z.infer<typeof CategoryId>;

export interface CategoryInfo {
  id: CategoryId;
  label: string;
  covers: string;
  archetype: string;
  /** Lucide icon name for the 2D map and the Idea Board. */
  icon: string;
  look: string;
}

export const CATEGORIES_VERSION = "categories-v1";

export const CATEGORIES: Record<CategoryId, CategoryInfo> = {
  "food-drink": {
    id: "food-drink",
    label: "Food and drink",
    covers: "Food, drink, cooking, groceries",
    archetype: "Cafe",
    icon: "coffee",
    look: "Low shopfront, awning, outdoor tables",
  },
  retail: {
    id: "retail",
    label: "Retail",
    covers: "Selling physical goods, markets, second-hand",
    archetype: "Shop",
    icon: "shopping-bag",
    look: "Shopfront with a big window and a sign board",
  },
  "games-fun": {
    id: "games-fun",
    label: "Games and fun",
    covers: "Games, hobbies, entertainment, sport",
    archetype: "Arcade",
    icon: "gamepad-2",
    look: "Bright facade, marquee lights, wide door",
  },
  "health-care": {
    id: "health-care",
    label: "Health and care",
    covers: "Health, care, wellbeing, ageing",
    archetype: "Clinic",
    icon: "stethoscope",
    look: "White block, ramp, plain sign",
  },
  education: {
    id: "education",
    label: "Education",
    covers: "Learning, schools, tutoring, skills",
    archetype: "Schoolhouse",
    icon: "graduation-cap",
    look: "Pitched roof, bell or clock, small yard",
  },
  "finance-admin": {
    id: "finance-admin",
    label: "Money and admin",
    covers: "Money, paperwork, tax, insurance, legal admin",
    archetype: "Bank",
    icon: "landmark",
    look: "Columns, steps, heavy door",
  },
  "work-tools": {
    id: "work-tools",
    label: "Work tools",
    covers: "Software and services for work and businesses",
    archetype: "Office block",
    icon: "building-2",
    look: "Glass and grid windows, three to five floors",
  },
  "home-property": {
    id: "home-property",
    label: "Home and property",
    covers: "Homes, renting, chores, repairs, utilities",
    archetype: "Hardware store",
    icon: "hammer",
    look: "Shed-like front, tool rack outside",
  },
  "transport-travel": {
    id: "transport-travel",
    label: "Transport and travel",
    covers: "Getting around, travel, delivery, vehicles",
    archetype: "Garage",
    icon: "car",
    look: "Roll-up door, forecourt, fuel or charge post",
  },
  "community-social": {
    id: "community-social",
    label: "Community",
    covers: "Neighbours, clubs, dating, events, groups",
    archetype: "Community hall",
    icon: "users",
    look: "Wide gable, noticeboard, bunting",
  },
  "creative-media": {
    id: "creative-media",
    label: "Creative and media",
    covers: "Writing, music, art, video, speeches, crafts",
    archetype: "Studio",
    icon: "palette",
    look: "Brick with big skylights, mural wall",
  },
  "environment-repair": {
    id: "environment-repair",
    label: "Reuse and repair",
    covers: "Reuse, repair, recycling, energy, gardens",
    archetype: "Workshop",
    icon: "recycle",
    look: "Corrugated roof, solar panels, crates",
  },
  "pets-animals": {
    id: "pets-animals",
    label: "Pets and animals",
    covers: "Pets, farms, wildlife",
    archetype: "Barn",
    icon: "paw-print",
    look: "Red barn front, fenced pen",
  },
  other: {
    id: "other",
    label: "Other",
    covers: "Anything that fits none of the above",
    archetype: "Plain storefront",
    icon: "store",
    look: "Neutral two-floor building; the palette carries the identity",
  },
};

/**
 * Length caps per field, in characters. Prompts state them, JSON schemas carry
 * them, and `clip` enforces them: a model that overshoots a little is clipped
 * at a word boundary instead of costing a retry.
 */
export const IDEA_CAPS = {
  title: 60,
  oneLiner: 160,
  problem: 240,
  whoFor: 200,
  todayFix: 200,
  howItWorks: 320,
  whyNow: 200,
  firstTest: 220,
  passIf: 120,
  killIf: 120,
  claim: 160,
  maxClaims: 3,
} as const;

/** How far past a cap a model may go before the output counts as invalid. */
export const CAP_TOLERANCE = 1.6;

/** Cut text to a cap at a word boundary. */
export function clip(text: string, cap: number): string {
  const t = text.trim().replace(/\s+/g, " ");
  if (t.length <= cap) return t;
  const cut = t.slice(0, cap);
  const lastSpace = cut.lastIndexOf(" ");
  const body = lastSpace > cap * 0.6 ? cut.slice(0, lastSpace) : cut;
  return body.replace(/[\s,;:([\-–—]+$/u, "");
}

const CAP_OF = new WeakMap<object, number>();

/** The real cap of a string schema made by `capped`, for JSON schemas shown to models. */
export function capOf(schema: object): number | undefined {
  return CAP_OF.get(schema);
}

/** A string field that tolerates a small overshoot and clips to the cap. */
export function capped(cap: number, min = 1) {
  const inner = z
    .string()
    .trim()
    .min(min)
    .max(Math.ceil(cap * CAP_TOLERANCE));
  CAP_OF.set(inner, cap);
  return inner.transform((s) => clip(s, cap));
}

/**
 * What a first test asks of the people in it (research 47, 6.1). Real signal is a commitment of
 * money, time or reputation (an introduction, their name on a list); an opinion costs nothing to
 * give and says little (The Mom Test; stated willingness to pay overstates real payment, Murphy et
 * al. 2005).
 */
export const TEST_ASKS = ["money", "time", "reputation", "opinion"] as const;
export const TestAsks = z.enum(TEST_ASKS);
export type TestAsks = z.infer<typeof TestAsks>;

export const TEST_ASKS_LABELS: Record<TestAsks, string> = {
  money: "Money: a payment, deposit or pre-order",
  time: "Their time: they use it, come back or do the work",
  reputation: "Their name: an introduction or a public sign-up",
  opinion: "Only an opinion",
};

/**
 * The problem-first parts (research 47, 6.1; decision 197). Optional in a stored idea, since ideas
 * drafted before draft@4 have none of them; required of a writer by `IdeaDraft`.
 */
const problemParts = {
  /** One specific recent occasion, told as an event. */
  problem: capped(IDEA_CAPS.problem, 8).optional(),
  /** What these people do about it today, and what that costs them. */
  todayFix: capped(IDEA_CAPS.todayFix, 3).optional(),
  testAsks: TestAsks.optional(),
  /** Set before the test starts: the result that says carry on. */
  passIf: capped(IDEA_CAPS.passIf, 3).optional(),
  /** Set before the test starts: the result that says stop. */
  killIf: capped(IDEA_CAPS.killIf, 3).optional(),
};

export const IdeaFields = z.object({
  title: capped(IDEA_CAPS.title, 2),
  oneLiner: capped(IDEA_CAPS.oneLiner, 8),
  ...problemParts,
  whoFor: capped(IDEA_CAPS.whoFor, 3),
  howItWorks: capped(IDEA_CAPS.howItWorks, 8),
  whyNow: capped(IDEA_CAPS.whyNow, 3),
  firstTest: capped(IDEA_CAPS.firstTest, 3),
  category: CategoryId,
  claims: z
    .array(capped(IDEA_CAPS.claim, 2))
    .max(IDEA_CAPS.maxClaims * 2)
    .transform((c) => c.slice(0, IDEA_CAPS.maxClaims))
    .default([]),
});
export type IdeaFields = z.infer<typeof IdeaFields>;

/**
 * What a writer hands in, every problem-first part required, **in the order the prompt lists the
 * parts** (decision 283): a model writes a JSON answer in its schema's key order, and the order
 * `.extend` gives put the test's counts (passIf, killIf) before the test itself, so 7 of 15 real
 * ideas counted against a number the test never named (research 68).
 */
export const IdeaDraft = z.object({
  title: IdeaFields.shape.title,
  oneLiner: IdeaFields.shape.oneLiner,
  problem: capped(IDEA_CAPS.problem, 8),
  whoFor: IdeaFields.shape.whoFor,
  todayFix: capped(IDEA_CAPS.todayFix, 3),
  howItWorks: IdeaFields.shape.howItWorks,
  whyNow: IdeaFields.shape.whyNow,
  firstTest: IdeaFields.shape.firstTest,
  testAsks: TestAsks,
  passIf: capped(IDEA_CAPS.passIf, 3),
  killIf: capped(IDEA_CAPS.killIf, 3),
  category: IdeaFields.shape.category,
  claims: IdeaFields.shape.claims,
});
export type IdeaDraft = z.infer<typeof IdeaDraft>;

/** The writer's form as draft@4 to draft@9 asked for it, kept only for the one-call forms the before-and-after measure replays. */
export const IdeaDraftAsMeasured = IdeaFields.extend({
  problem: capped(IDEA_CAPS.problem, 8),
  todayFix: capped(IDEA_CAPS.todayFix, 3),
  testAsks: TestAsks,
  passIf: capped(IDEA_CAPS.passIf, 3),
  killIf: capped(IDEA_CAPS.killIf, 3),
});

/** The parts an idea drafted before draft@4 lacks. */
export const PROBLEM_PARTS = ["problem", "todayFix", "testAsks", "passIf", "killIf"] as const;

/** Whether an idea was written problem first (draft@4 on). Older ideas keep their old form. */
export function hasProblemParts(idea: IdeaFields): boolean {
  return PROBLEM_PARTS.some((part) => idea[part] !== undefined);
}

/** Every free-text field, in the order a reader meets them. The sanitiser and the echo check read these. */
export const IDEA_TEXT_FIELDS = [
  "title",
  "oneLiner",
  "problem",
  "whoFor",
  "todayFix",
  "howItWorks",
  "whyNow",
  "firstTest",
  "passIf",
  "killIf",
] as const;
export type IdeaTextField = (typeof IDEA_TEXT_FIELDS)[number];

export const IDEA_FIELD_LABELS = {
  oneLiner: "In one line",
  problem: "The problem",
  whoFor: "For",
  todayFix: "What they do today",
  howItWorks: "How it works",
  whyNow: "Why now",
  firstTest: "First test",
  testAsks: "It asks them for",
  passIf: "Carry on if",
  killIf: "Stop if",
} as const satisfies Record<Exclude<keyof IdeaFields, "category" | "claims" | "title">, string>;

/**
 * The lines of a pitch as a reader sees them, in order. A part an older idea lacks is left out,
 * not shown empty.
 */
export function pitchLines(
  idea: IdeaFields,
): Array<{ field: keyof typeof IDEA_FIELD_LABELS; label: string; text: string }> {
  const out: Array<{ field: keyof typeof IDEA_FIELD_LABELS; label: string; text: string }> = [];
  for (const field of Object.keys(IDEA_FIELD_LABELS) as Array<keyof typeof IDEA_FIELD_LABELS>) {
    const value = idea[field];
    if (value === undefined) continue;
    const text = field === "testAsks" ? TEST_ASKS_LABELS[value as TestAsks] : (value as string);
    out.push({ field, label: IDEA_FIELD_LABELS[field], text });
  }
  return out;
}

export function countWords(text: string): number {
  const m = text.trim().match(/\S+/g);
  return m ? m.length : 0;
}

/** All of an idea's prose in one string, for linting, embedding and word counts. */
export function ideaText(idea: IdeaFields): string {
  return IDEA_TEXT_FIELDS.flatMap((field) => (idea[field] === undefined ? [] : [idea[field] as string]))
    .concat(idea.claims)
    .join(". ")
    .replace(/\.\./g, ".");
}

/**
 * What makes one idea the same as another, for embeddings: the six parts every idea has had since
 * the start, and its claims. The problem-first parts are left out, so the duplicate line, set on
 * these parts, means what it meant, and a shared way of telling a problem does not make two
 * products one (decision 197).
 */
export function ideaCoreText(idea: IdeaFields): string {
  return [idea.title, idea.oneLiner, idea.whoFor, idea.howItWorks, idea.whyNow, idea.firstTest]
    .concat(idea.claims)
    .join(". ")
    .replace(/\.\./g, ".");
}

/**
 * The one plain template every grader sees: fixed order, no formatting,
 * claims marked "(unverified)". Used for real ideas, anchors and canaries
 * alike, so nothing in the layout tells them apart.
 */
export function renderNeutral(idea: IdeaFields): string {
  const claims =
    idea.claims.length === 0
      ? "none"
      : idea.claims.map((c) => (/\(unverified\)\s*\.?$/i.test(c) ? c : `${c} (unverified)`)).join("; ");
  // An idea written problem first shows every part, "Not stated." where one is missing, so the
  // layout never tells one idea from another. An older idea keeps the form it was graded in.
  if (!hasProblemParts(idea))
    return [
      `Title: ${idea.title}`,
      `In one line: ${idea.oneLiner}`,
      `For: ${idea.whoFor}`,
      `How it works: ${idea.howItWorks}`,
      `Why now: ${idea.whyNow}`,
      `First test: ${idea.firstTest}`,
      `Category: ${idea.category}`,
      `Claims: ${claims}`,
    ].join("\n");
  const or = (text: string | undefined): string => text ?? "Not stated.";
  return [
    `Title: ${idea.title}`,
    `In one line: ${idea.oneLiner}`,
    `The problem: ${or(idea.problem)}`,
    `For: ${idea.whoFor}`,
    `What they do today: ${or(idea.todayFix)}`,
    `How it works: ${idea.howItWorks}`,
    `Why now: ${idea.whyNow}`,
    `First test: ${idea.firstTest}`,
    `It asks them for: ${idea.testAsks ?? "not stated"}`,
    `Carry on if: ${or(idea.passIf)}`,
    `Stop if: ${or(idea.killIf)}`,
    `Category: ${idea.category}`,
    `Claims: ${claims}`,
  ].join("\n");
}

export function neutralWordCount(idea: IdeaFields): number {
  return countWords(renderNeutral(idea));
}

/**
 * What the rules find missing in a problem-first idea (research 47, 6.1). Not a grade: each is a
 * line on the idea's card, and the rubric's startup checks (6.3) count them apart. An idea written
 * before draft@4 has none.
 * - `opinion_test`: the first test asks for opinions, not money, time or a name.
 * - `no_current_fix`: what they do today is "nothing", or not said.
 * - `no_test_numbers`: carry on or stop has no number in it.
 */
export type IdeaFlag = "opinion_test" | "no_current_fix" | "no_test_numbers";

const OPINION_TEST =
  /\b(?:surveys?|polls?|questionnaires?|feedback|focus groups?|interviews?|what they think|ask (?:\w+ )?(?:of )?(?:them|people) (?:if|whether)|would (?:they|you) (?:use|pay|buy|like|want))\b/i;
const COMMITMENT =
  /[$£€]|\b(?:pays?|paid|paying|deposits?|pre-?orders?|buys?|bought|books?|booked|sign(?:s|ed)? up|sign-ups?|introduc\w*|comes? back|returns?|keeps? using)\b/i;
/** "8 of 10 say they'd pay $30": words, whatever the test says it asks for. */
const SAYS_WOULD =
  /\b(?:say|says|said|tell|tells|told|agree|claim)\b[^.]{0,30}\b(?:would|they'd|he'd|she'd|will)\b/i;
export const countsWords = (passIf: string | undefined): boolean => SAYS_WOULD.test(passIf ?? "");
const NOTHING_TODAY =
  /^\s*(?:nothing|none|n\/a|not stated)\b|^\s*(?:nobody|no one) does\b|^\s*they (?:don't|do not) do anything\b/i;
const A_NUMBER =
  /\d|\b(?:one|two|three|four|five|six|seven|eight|nine|ten|twelve|twenty|half|none|no one|nobody)\b/i;

export function ideaFlags(idea: IdeaFields): IdeaFlag[] {
  if (!hasProblemParts(idea)) return [];
  const flags: IdeaFlag[] = [];
  const testText = `${idea.firstTest} ${idea.passIf ?? ""}`;
  if (
    idea.testAsks === "opinion" ||
    countsWords(idea.passIf) ||
    (OPINION_TEST.test(idea.firstTest) && !COMMITMENT.test(testText))
  )
    flags.push("opinion_test");
  if (idea.todayFix === undefined || NOTHING_TODAY.test(idea.todayFix)) flags.push("no_current_fix");
  if (!A_NUMBER.test(idea.passIf ?? "") || !A_NUMBER.test(idea.killIf ?? "")) flags.push("no_test_numbers");
  return flags;
}
