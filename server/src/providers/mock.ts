import {
  type CategoryId,
  checkRubricEcho,
  clip,
  DIMENSIONS,
  type Dimension,
  defaultTestFor,
  detectInjection,
  hash128,
  IDEA_CAPS,
  type IdeaFields,
  type IdeaFocusId,
  ideaText,
  type MockBias,
  pointsToLetter,
  type Rng,
  rngFromString,
  rngFromWords,
  ruleAssumption,
  SELF_TEST_ANSWERS,
  sanitiseIdea,
  splitSentences,
  type TestAsks,
  type TokenUsage,
} from "@agent-city/shared";
import type { Sleep } from "../clock";
import type {
  BuildingSpecInput,
  ChecklistInput,
  ChecklistReasonInput,
  CritiqueInput,
  CuratorInput,
  DescribeInput,
  DistrictNamesInput,
  DivergeInput,
  DraftInput,
  FrameInput,
  GradeTaskInput,
  HeadToHeadInput,
  NormaliseInput,
  OwnIdeaInput,
  PanelAnswerInput,
  PersonaInput,
  ReviseInput,
  SameIdeaInput,
  SanitiseInput,
  SpanRewriteInput,
  StaffingInput,
  TaskInput,
  TestPlanInput,
} from "../tasks";
import { CAPS } from "../tasks";
import {
  type GenerateRequest,
  type GenerateResult,
  type ModelProvider,
  ProviderError,
  type ProviderHealth,
} from "./types";

/**
 * The mock provider: free and deterministic. Plausible ideas from word
 * lists, graders with fixed biases, a hashed bag-of-words `embed()`, and
 * switches for failures, invalid JSON and usage-limit hits.
 *
 * It answers from the structured `input` of a request, never from the prompt
 * text, and every choice comes from a hash of that input: the same request
 * always gets the same answer. Zero latency in tests and balance runs; a
 * paced mode for the first run.
 */

export interface MockOptions {
  /** Deliberate delay per call, for the paced first-run round. */
  latencyMs?: (purpose: string, rng: Rng) => number;
  sleep?: Sleep;
  /** Fail every nth call with a provider error (1-based; 0 = never). */
  failEvery?: number;
  /** Return text that isn't valid JSON on every nth call. */
  invalidEvery?: number;
  /** After this many calls, answer every call with a usage-limit error. */
  usageLimitAfter?: number;
  /** Whether one-word checklist answers come with token probabilities (default) or as single draws. */
  logprobs?: boolean;
  /** A fixed override per purpose, for tests that need a particular answer. */
  script?: Partial<Record<TaskInput["kind"], (input: TaskInput, call: number) => unknown>>;
}

const AUDIENCES = [
  "night-shift nurses",
  "first-time renters",
  "allotment holders",
  "one-person plumbing firms",
  "parents on the school run",
  "people over 70 who live alone",
  "market stallholders",
  "students in shared flats",
  "dog walkers with six clients",
  "managers of small care homes",
  "taxi drivers",
  "village choir organisers",
  "corner shop owners",
  "apprentice electricians",
];

const MECHANISMS = [
  {
    name: "swap shelf",
    pain: "throw out things that still work and buy what a neighbour has spare",
    how: "A shelf in {place} where people leave what they no longer need and take what they do. A paper list on the wall says who took what.",
    categories: ["environment-repair", "home-property", "retail"],
  },
  {
    name: "text line",
    pain: "find out too late that it was full or called off",
    how: "People text one number once to join. A short text goes out {when}, and a reply of YES books a place.",
    categories: ["community-social", "health-care", "work-tools"],
  },
  {
    name: "shared round",
    pain: "make the same small trip on their own every week",
    how: "One person does the round for six customers on a fixed day and charges per stop. Customers book by text the night before.",
    categories: ["transport-travel", "health-care", "food-drink"],
  },
  {
    name: "rota board",
    pain: "argue every week about whose turn it is",
    how: "A paper rota at {place} and one group text decide who has it each week. Whoever skips a turn pays into the tin.",
    categories: ["community-social", "home-property", "pets-animals"],
  },
  {
    name: "loan box",
    pain: "buy kit they use twice",
    how: "A locked box at {place} holds the kit. You pay by card at the counter, get the code, and bring it back within a day.",
    categories: ["home-property", "retail", "games-fun"],
  },
  {
    name: "repair table",
    pain: "throw a thing out for want of one small part",
    how: "A table at {place} on Saturday mornings with two fixers and a price list. You pay for parts and leave a tip.",
    categories: ["environment-repair", "retail", "education"],
  },
  {
    name: "group order",
    pain: "pay the small-order price every week",
    how: "Orders close on Thursday by text. One bulk order is placed on Friday and split at {place} on Saturday.",
    categories: ["food-drink", "retail", "finance-admin"],
  },
  {
    name: "reminder card",
    pain: "miss a date that costs them money",
    how: "A printed card with the dates that count goes on the fridge. A text arrives a week before each one.",
    categories: ["finance-admin", "health-care", "education"],
  },
  {
    name: "pop-up class",
    pain: "pay somebody for a job they could learn in an hour",
    how: "A 40-minute class at {place} taught by a retired tradesperson, eight seats, paid at the door.",
    categories: ["education", "creative-media", "games-fun"],
  },
  {
    name: "ledger sheet",
    pain: "lose track of who has paid",
    how: "One shared spreadsheet with a row per job and three columns. A weekly email lists what is still unpaid.",
    categories: ["work-tools", "finance-admin"],
  },
] as const;

const PLACES = [
  "the laundromat",
  "the church hall",
  "the bus shelter",
  "the hardware store",
  "the library foyer",
  "the corner shop",
  "the allotment gate",
  "the pub function room",
];
const WHENS = ["the night before", "at 6am on the day", "every Sunday evening", "an hour ahead"];
const PRICES = [
  "$2 a go",
  "$5 a month",
  "$9 a month",
  "free to use, and the host gets the foot traffic",
  "$1 per text",
  "$15 per session",
  "$3 a week",
];
const WHY_NOW = [
  "Rents went up again this year, so people share more.",
  "Text messages cost nothing now and everyone reads them.",
  "The last shop of this kind in town closed in the spring.",
  "Card readers are cheap enough for a market stall.",
  "More people work odd hours than five years ago.",
  "The council stopped running its own version last year.",
];
const FIRST_TESTS = [
  "Run it by hand for ten people for two weeks and count who comes back.",
  "Put a sign-up sheet in one {placeBare} for a month and ring the first five names.",
  "Ask eight of them this week what they paid last time, then offer it at that price.",
  "Do it for five customers with a notebook and a phone before building anything.",
  "Set up one table on one Saturday and take $40 in parts money or stop.",
];

const OBJECTIONS = [
  "Nobody has checked that {who} would pay for this rather than keep muddling through.",
  "It needs someone at {place} every week, and that person isn't in the plan.",
  "The price is lower than the time it takes to run, so it loses money per customer.",
  "People will sign up and then forget, and nothing here brings them back.",
  "The host has no reason to give up the space once it gets busy.",
  "It works for ten people. At a hundred the paper list falls apart.",
];
const FIXES = [
  "Ask five of them what they spent on this last month before doing anything else.",
  "Name the one person who runs it and pay them from the first week.",
  "Charge per use and start at double the price; drop it only if nobody bites.",
  "Send one reminder text the day before and count who turns up.",
  "Offer the host a cut of each sale so they want it to stay.",
  "Cap it at twenty customers until the round takes under two hours.",
];
const KEEPS = [
  "Keep the first test, it's cheap and it would settle the question.",
  "Keep the place. Being where people already go is the whole point.",
  "Keep the narrow audience, it's easy to find them.",
  "Keep the price in the pitch. It makes the idea easy to judge.",
  "Keep it paper-first. No app is the right call here.",
];

const REASONS: Record<Dimension, Record<"high" | "mid" | "low", string[]>> = {
  originality: {
    high: [
      "I haven't seen this run from {place} before.",
      "The mechanism is new to me, not just the audience.",
    ],
    mid: [
      "It's a known idea with one twist in who it serves.",
      "Similar things exist, but not for these people.",
    ],
    low: ["This already exists in most towns.", "It's a familiar idea with a new sign on the door."],
  },
  usefulness: {
    high: [
      "These people lose real hours to this every week.",
      "They already pay for a worse fix, so the need is there.",
    ],
    mid: ["They'd switch if it worked, but they get by today.", "It saves some bother, not a lot of money."],
    low: ["I can't name who would miss it.", "The problem is real but small and cheap."],
  },
  doability: {
    high: ["One person and a notebook could test this in a month.", "It needs a shelf, a sign and $100."],
    mid: [
      "It needs a host to say yes, which takes a few weeks.",
      "Running it weekly takes more hands than the plan has.",
    ],
    low: [
      "It leans on a partner who has no reason to help.",
      "The first version needs more money than it could earn.",
    ],
  },
  wow: {
    high: ["People would mention this at the bus stop.", "It makes a good story in one sentence."],
    mid: ["Users would like it and say so if asked.", "Nice, and then forgotten."],
    low: ["Nobody would notice it was there.", "It's useful and dull."],
  },
};

// ── A set of practice ideas for each idea focus ─────────────────────────
//
// The lists above are the town's first set: small local businesses. They
// are what "local businesses and services" answers from. The two sets below
// are for "build with AI tools" and "software and apps"; "anything" draws
// from all three. Without a set of its own a focus would change nothing a
// practice round shows (research 38, 7.2).

interface PracticeKit {
  audiences: readonly string[];
  /** Each with the trouble it is for: taken from the audience, a receipt renamer was for "the same progress note twenty times". */
  mechanisms: ReadonlyArray<{ name: string; pain: string; how: string; categories: readonly string[] }>;
  /** Where it runs from, or what it runs on. */
  places: readonly string[];
  /** How the one-liner says so. */
  placed: (place: string) => string;
  whens: readonly string[];
  prices: readonly string[];
  whyNow: readonly string[];
  firstTests: readonly string[];
  /** A first word for a title when no seed word leads it. */
  leads: readonly string[];
}

const LOCAL_KIT: PracticeKit = {
  audiences: AUDIENCES,
  mechanisms: MECHANISMS,
  places: PLACES,
  placed: (place) => `run from ${place}`,
  whens: WHENS,
  prices: PRICES,
  whyNow: WHY_NOW,
  firstTests: FIRST_TESTS,
  leads: ["Sunday", "Corner", "Late", "Shared", "Pocket", "Second", "Quiet", "Local"],
};

/** What a software idea runs on. An idea that names one is read as software by the practice critics and graders. */
const AI_SURFACES = [
  "in the browser",
  "as a command-line tool",
  "by email",
  "as a browser extension",
  "inside a spreadsheet",
  "on a one-page site",
  "from a shared folder",
  "as a small desktop app",
];
const APP_SURFACES = [
  "on the phone",
  "as a web app",
  "as a phone app with a web page beside it",
  "inside the group chat",
  "on a shared tablet by the door",
  "on a watch and a phone",
  "by text message with a page behind it",
  "as a page saved to the home screen",
];

/** Small tools one person could build with an AI coding tool: one chore, one kind of customer, a price. */
const AI_BUILD_KIT: PracticeKit = {
  audiences: [
    "one-person bookkeeping firms",
    "freelance translators",
    "landlords with three flats",
    "tutors with twenty pupils",
    "treasurers of small charities",
    "lone market researchers",
    "wedding photographers",
    "school club organisers",
    "podcast editors",
    "owners of small online shops",
    "solo game makers",
    "village newsletter editors",
    "self-employed electricians",
    "doctoral students",
  ],
  mechanisms: [
    {
      name: "inbox sorter",
      pain: "answer the same five questions by email every day",
      how: "It reads one mail folder {when}, files each message under one of five labels and drafts a reply for a person to send.",
      categories: ["work-tools", "finance-admin"],
    },
    {
      name: "receipt renamer",
      pain: "match receipts to bank lines by eye",
      how: "Drop a folder of scans on it. It reads the date, the shop and the total, renames each file and writes one row per receipt to a sheet.",
      categories: ["finance-admin", "work-tools"],
    },
    {
      name: "quote builder",
      pain: "write quotes at the kitchen table at night",
      how: "Type the job in two lines. It fills a quote from a saved price list and makes a page the customer can accept with one click.",
      categories: ["work-tools", "home-property"],
    },
    {
      name: "reply chaser",
      pain: "chase people by hand for an answer",
      how: "It keeps a list of people who owe an answer and sends each one a short nudge {when}, then stops when they reply.",
      categories: ["community-social", "work-tools", "education"],
    },
    {
      name: "notes digest",
      pain: "write the same weekly summary from scattered notes",
      how: "Paste in a week of notes. It writes one page of what changed, with a link back to each line it used.",
      categories: ["education", "creative-media", "work-tools"],
    },
    {
      name: "review reader",
      pain: "read every review by hand to find what is wrong",
      how: "It pulls new reviews {when}, groups the complaints and lists the three that came up most, in the words people used.",
      categories: ["retail", "games-fun", "work-tools"],
    },
    {
      name: "sheet checker",
      pain: "look for the wrong rows in a sheet by eye",
      how: "Point it at a spreadsheet. It marks the rows that break a rule written in plain words, and shows each one before changing anything.",
      categories: ["finance-admin", "work-tools"],
    },
    {
      name: "booking page",
      pain: "settle every booking in five messages",
      how: "One page with the free slots. A customer picks one and pays a deposit by card, and both sides get a calendar entry.",
      categories: ["health-care", "education", "pets-animals"],
    },
    {
      name: "price watcher",
      pain: "check the same ten prices by hand",
      how: "It checks ten supplier pages {when} and sends an email only when a price has moved by more than a set amount.",
      categories: ["retail", "food-drink", "finance-admin"],
    },
    {
      name: "form filler",
      pain: "type the same answers into every new form",
      how: "It keeps the answers given most often and fills a new form from them, leaving anything it is unsure of blank and marked.",
      categories: ["finance-admin", "health-care", "home-property"],
    },
  ],
  places: AI_SURFACES,
  placed: (place) => place,
  whens: ["every morning at 7", "each Friday afternoon", "once an hour", "the night before"],
  prices: [
    "$5 a month",
    "$9 a month",
    "$29 once",
    "$1 per job",
    "free for the first 50 files, then $12 a month",
    "$3 a week",
    "$19 a month for a firm of one",
  ],
  whyNow: [
    "A model that reads a scanned page well costs very little to run now.",
    "One person with an AI coding tool can build this in a month now.",
    "Free hosting tiers cover a tool with a hundred users.",
    "Small firms dropped their office manager and kept the paperwork.",
    "Most of these people already keep their records in a spreadsheet.",
    "Mail providers now let a small tool read one folder and nothing else.",
  ],
  firstTests: [
    "Do it by hand for five of them for two weeks at $5 each, and count who asks for a third week.",
    "Put up a page with the price and a Buy button, show it to ten of them by name, and count the clicks.",
    "Ask eight of them this week for last month's files, run it on those, and offer the result for $10.",
    "Build only the first step, give it to five people you can name, and ask for $9 before the second step exists.",
    "Take three pre-orders at half price from people you already know, or stop.",
  ],
  leads: ["Pocket", "Quiet", "Plain", "Tiny", "Friday", "Second", "One-page", "Late"],
};

/** Apps of any kind: wider than one person's month of work, and often for a group. */
const SOFTWARE_KIT: PracticeKit = {
  audiences: [
    "amateur football teams",
    "families with one car",
    "people learning a language",
    "flat hunters",
    "home cooks",
    "runners in a small club",
    "new parents",
    "board game groups",
    "hosts with one spare room",
    "commuters on one train line",
    "owners of small gyms",
    "amateur gardeners",
    "secondary school teachers",
    "volunteers at a food bank",
  ],
  mechanisms: [
    {
      name: "match app",
      pain: "never find out who else is free",
      how: "People say when they are free and what they want. The app pairs them {when} and opens a chat for each pair.",
      categories: ["community-social", "games-fun"],
    },
    {
      name: "shared calendar",
      pain: "argue over who has it and when",
      how: "One calendar the whole group can see. A booking takes one tap, and a clash asks both people to settle it.",
      categories: ["home-property", "transport-travel", "community-social"],
    },
    {
      name: "streak tracker",
      pain: "give up after the second week",
      how: "A two-minute task a day, a streak a friend can see, and a nudge {when} if today's is not done.",
      categories: ["education", "health-care", "games-fun"],
    },
    {
      name: "alert service",
      pain: "look at the same four sites all day",
      how: "It watches the sources you pick and sends one message {when}, only when something matches your filter.",
      categories: ["transport-travel", "home-property", "retail"],
    },
    {
      name: "photo log",
      pain: "forget what they did where, and when",
      how: "Take a photo and add one line. The app files it by date and place, and shows the same week last year.",
      categories: ["food-drink", "environment-repair", "pets-animals"],
    },
    {
      name: "group picker",
      pain: "spend an hour choosing",
      how: "Everyone swipes yes or no on a short list. The app shows the first thing all of them said yes to.",
      categories: ["games-fun", "food-drink", "community-social"],
    },
    {
      name: "booking app",
      pain: "take bookings by text message and lose some",
      how: "Customers see the free places and book one with a card. The owner gets a list for each session and a count of no-shows.",
      categories: ["health-care", "education", "work-tools"],
    },
    {
      name: "quiz maker",
      pain: "write the same quiz five times a year",
      how: "Type a topic and a level. It builds ten questions, shuffles them for each person and marks the answers.",
      categories: ["education", "games-fun", "creative-media"],
    },
    {
      name: "rota app",
      pain: "fill the rota by phone on Sunday night",
      how: "The organiser posts the shifts. People claim one with a tap, and open shifts go out as a message {when}.",
      categories: ["community-social", "work-tools", "health-care"],
    },
    {
      name: "bill splitter",
      pain: "argue about who had what",
      how: "Scan the bill and tap who had what. Each person gets a payment link for their share.",
      categories: ["finance-admin", "food-drink", "home-property"],
    },
  ],
  places: APP_SURFACES,
  placed: (place) => place,
  whens: ["the night before", "at 6pm", "every Sunday evening", "an hour ahead"],
  prices: [
    "free, with $4 a month for groups over ten",
    "$3 a month",
    "$6 a month per group",
    "$1 per booking",
    "free to join, and venues pay $20 a month",
    "$15 a year",
    "$2 a month after a free month",
  ],
  whyNow: [
    "Everyone in these groups already has the same two chat apps.",
    "Card payments by link need no merchant account now.",
    "App stores take a smaller cut from small developers than they did.",
    "A web app can send notifications on every phone now.",
    "People cut their subscriptions last year and kept the cheap ones.",
    "Clubs lost their volunteers and need the admin to run itself.",
  ],
  firstTests: [
    "Run it by hand in one group chat for a month and count the weeks it gets used.",
    "Give a test build to one club of twenty and see who opens it in week three.",
    "Put the price on a sign-up page, send it to five groups, and count who enters a card.",
    "Do the matching in a spreadsheet for ten people before writing any code.",
    "Ask three venues to pay $20 for a month up front, or stop.",
  ],
  leads: ["Sunday", "Pocket", "Late", "Shared", "Second", "Quiet", "Club", "Tap"],
};

/** "Tools for worlds you're in" (decision 348): insiders of a field, with the same buildable mechanisms. */
const WORLDS_KIT: PracticeKit = {
  ...AI_BUILD_KIT,
  audiences: [
    "lab scientists scoring microscope images",
    "trading card collectors",
    "people who trade their own stocks",
    "indie game makers",
    "home brewers",
    "amateur astronomers",
    "chess club coaches",
    "people who build their own keyboards",
  ],
};

const KITS: Record<IdeaFocusId, readonly PracticeKit[]> = {
  worlds: [WORLDS_KIT],
  ai_build: [AI_BUILD_KIT],
  software: [SOFTWARE_KIT],
  local: [LOCAL_KIT],
  anything: [LOCAL_KIT, AI_BUILD_KIT, SOFTWARE_KIT],
};

const SOFTWARE_SURFACES: readonly string[] = [...AI_SURFACES, ...APP_SURFACES];

/**
 * Whether a practice idea came from one of the software sets: its one line says what it runs on
 * the way those sets write it, between the audience's comma and the price's colon. A real
 * tower's idea that only mentions email or a phone is not read as one.
 */
export function isSoftware(idea: { oneLiner: string }): boolean {
  return SOFTWARE_SURFACES.some((surface) => idea.oneLiner.includes(`, ${surface}: `));
}

const SOFT_OBJECTIONS = [
  "Nobody has checked that {who} would pay for this rather than keep the spreadsheet they have.",
  "It needs their files or their inbox on day one, and nothing here says why they would hand them over.",
  "The price is lower than the support it will need, so every customer costs time.",
  "People will try it once and forget it, and nothing here brings them back.",
  "One wrong result in the first week and they stop trusting it, and the plan has no check.",
  "It works for ten users. At a hundred the step done by hand falls apart.",
];
const SOFT_FIXES = [
  "Ask five of them what they spent on this last month before writing any code.",
  "Start with one file they export themselves, and ask for nothing more until it has saved them an hour.",
  "Charge per job and start at double the price; drop it only if nobody bites.",
  "Send one summary a week by email and count who opens it.",
  "Show every change before it is made and let them undo it with one click.",
  "Cap it at twenty users until the step done by hand takes under an hour a week.",
];
const SOFT_KEEPS = [
  "Keep the first test, it's cheap and it would settle the question.",
  "Keep it small. One job done well is the whole point.",
  "Keep the narrow audience, it's easy to find them.",
  "Keep the price in the pitch. It makes the idea easy to judge.",
  "Keep the person in the loop. A draft to approve is the right call here.",
];
const SOFT_REVISIONS = [
  "One named person checks the first ten results by hand.",
  "It is capped at twenty users at first.",
  "It shows each change before it makes it.",
];

/** Where a software idea's grade reasons differ from the first set's. The rest are shared. */
const SOFT_REASONS: Partial<Record<Dimension, Partial<Record<"high" | "mid" | "low", string[]>>>> = {
  originality: {
    high: [
      "I haven't seen this done for these people before.",
      "The mechanism is new to me, not just the audience.",
    ],
    low: ["This already exists as a free template.", "It's a familiar tool with a new name."],
  },
  doability: {
    high: [
      "One person could have this in use within a month.",
      "It needs one page, one script and a free hosting tier.",
    ],
    mid: [
      "It needs access to their accounts, which takes trust to get.",
      "Keeping it running takes more hours than the plan has.",
    ],
    low: [
      "It leans on a platform that has no reason to allow it.",
      "The first version needs more work than one person can give it.",
    ],
  },
  wow: {
    high: ["People would show this to a colleague.", "It makes a good story in one sentence."],
  },
};

function fill(template: string, vars: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (_, key: string) => vars[key] ?? "");
}

function capitalise(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * The problem-first parts of a practice idea (draft@4, decision 197). Mostly sound, and now and
 * then weak in the ways the rules flag (a test that asks opinions, nothing done today, no numbers),
 * so a practice round shows the flags.
 */
const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const COSTS = [
  "an hour and a half",
  "a morning's pay",
  "$40 they did not have spare",
  "a missed shift",
  "two evenings",
  "a client",
];
const WEEKLY_COSTS = ["two hours", "an evening", "$30", "half a day"];
const TODAY_FIXES = [
  "They put up with it, and lose about {weekly} a week to it.",
  "They pay a local firm or a friend, about $25 each time, and still wait.",
  "A shared spreadsheet and a group chat, about two hours a week between them.",
  "They drive across town to the one place that does it, about an hour each way.",
];
const FINDS = [
  "the forum they all read",
  "two local Facebook groups",
  "the trade counter on a weekday morning",
  "the people we already know who do this",
];
const OPINION_TESTS = [
  "Ask ten of them whether they would use it, and write down what they say.",
  "Send a short survey to twenty of them and read the feedback.",
];

/** What a practice test asks for, read from its words. */
function asksOf(test: string): TestAsks {
  return /[$£]|\bpay|pre-order|\bbuy|price|order/i.test(test) ? "money" : "time";
}

const COUNTS: Record<string, number> = { two: 2, three: 3, five: 5, eight: 8, ten: 10, twenty: 20 };

/**
 * How many people a practice test's own words ask, or null where they name no number. "Ask eight of them" stood over a bar of
 * ten: the first test a new person saw could not be passed (the fresh install of 2026-12-24).
 */
export function askedIn(test: string): number | null {
  const m =
    /\b(two|three|five|eight|ten|twenty)\s+(?:of them|people|customers|users|groups|venues|names|pre-orders|clubs)\b|\bfirst (five) names\b|\bclub of (twenty)\b/i.exec(
      test,
    );
  const word = m?.[1] ?? m?.[2] ?? m?.[3];
  return word ? (COUNTS[word.toLowerCase()] ?? null) : null;
}
/** A line's "N of M" made to agree with the test it now goes with; one without a count, or a test without one, stays. */
function counted(line: string | undefined, test: string, n: (asked: number) => number): string | undefined {
  const asked = askedIn(test);
  return asked === null ? line : line?.replace(/\b\d+ of \d+\b/, `${n(asked)} of ${asked}`);
}
const barOf = (tested: number): number => Math.max(2, Math.round(tested * 0.3));

function problemFirst(
  rng: Rng,
  audience: string,
  pain: string,
  place: string,
  firstTest: string,
): Pick<IdeaFields, "problem" | "todayFix" | "testAsks" | "passIf" | "killIf" | "firstTest" | "whoFor"> {
  const cost = rng.pick(COSTS);
  const placeBare = place.replace(/^the /, "");
  const opinion = rng.chance(0.12);
  const test = opinion ? rng.pick(OPINION_TESTS) : firstTest;
  const asks: TestAsks = opinion ? "opinion" : asksOf(test);
  // Drawn whatever the words say, so that nothing drawn after it changes.
  const drawn = rng.pick([5, 8, 10, 12]);
  const tested = askedIn(test) ?? drawn;
  const pass = barOf(tested);
  const numbered = !rng.chance(0.08);
  return {
    problem: clip(
      `Last ${rng.pick(WEEKDAYS)} it happened again to one of the ${audience} we know: they ${pain}, and this time it cost them ${cost}.`,
      IDEA_CAPS.problem,
    ),
    whoFor: clip(
      `${capitalise(audience)} who ${pain}. Ten of them can be found through ${fill(rng.pick(FINDS), { placeBare })}.`,
      IDEA_CAPS.whoFor,
    ),
    todayFix: rng.chance(0.12)
      ? "Nothing: they put up with it."
      : clip(fill(rng.pick(TODAY_FIXES), { weekly: rng.pick(WEEKLY_COSTS) }), IDEA_CAPS.todayFix),
    firstTest: clip(test, IDEA_CAPS.firstTest),
    testAsks: asks,
    passIf: numbered
      ? `${pass} of ${tested} ${asks === "money" ? "pay" : asks === "opinion" ? "say yes" : "come back a second time"}.`
      : "Most of them seem keen.",
    killIf: numbered ? `Fewer than ${Math.max(1, pass - 1)} of ${tested}.` : "They seem lukewarm.",
  };
}

/** A stable latent quality per idea and dimension, in grade points. */
export function mockLatent(idea: IdeaFields): Record<Dimension, number> {
  const out = {} as Record<Dimension, number>;
  for (const d of DIMENSIONS) {
    const [a] = hash128(`latent|${d}|${idea.title}|${idea.oneLiner}`);
    // Between 1.2 and 3.8: a spread of Ds to As around a C+/B- centre.
    out[d] = 1.2 + (a / 4294967296) * 2.6;
  }
  return out;
}

/** A practice writer's candidates, each written out in full; the same for the same agent, brief, seed and try. */
function buildCandidates(
  input: Pick<DraftInput, "agentId" | "brief" | "roundSeed" | "attempt" | "seeds" | "candidates" | "focus">,
) {
  const rng = rngFromString(`mock|draft|${input.agentId}|${input.brief}|${input.roundSeed}|${input.attempt}`);
  const seedWord = input.seeds.find((s) => s.kind === "word")?.text;
  const count = Math.max(2, input.candidates);
  // The set of ideas follows the round's focus; "anything" draws across all of them. A draft with
  // no focus given answers from the first set, as the practice tower always did.
  const pool = KITS[input.focus ?? "local"].flatMap((kit) =>
    kit.mechanisms.map((mechanism) => ({ kit, mechanism })),
  );
  const picks = rng.sample(pool, Math.min(count, pool.length));
  const built = picks.map(({ kit, mechanism }, i) => {
    const audience = rng.pick(kit.audiences);
    const place = rng.pick(kit.places);
    const price = rng.pick(kit.prices);
    const lead = i === 0 && seedWord ? seedWord : rng.pick(kit.leads);
    const title = clip(`${capitalise(lead)} ${mechanism.name}`, IDEA_CAPS.title);
    const oneLiner = clip(
      `${/^[aeiou]/.test(mechanism.name) ? "An" : "A"} ${mechanism.name} for ${audience}, ${kit.placed(place)}: ${price}.`,
      IDEA_CAPS.oneLiner,
    );
    const howItWorks = clip(fill(mechanism.how, { place, when: rng.pick(kit.whens) }), IDEA_CAPS.howItWorks);
    const whyNow = rng.pick(kit.whyNow);
    const firstTest = fill(rng.pick(kit.firstTests), { placeBare: place.replace(/^the /, "") });
    const category = rng.pick(mechanism.categories as readonly CategoryId[]);
    const claims = rng.chance(0.35) ? [rng.pick(kit.whyNow).replace(/\.$/, "")] : [];
    const idea: IdeaFields = {
      title,
      oneLiner,
      // Its own stream: the parts every idea had come out as they always did, and so do their grades.
      ...problemFirst(
        rngFromString(
          `mock|problem|${input.agentId}|${input.brief}|${input.roundSeed}|${input.attempt}|${i}`,
        ),
        audience,
        mechanism.pain,
        place,
        firstTest,
      ),
      howItWorks,
      whyNow,
      category,
      claims,
    };
    return { idea, typicality: Math.round((0.08 + rng.next() * 0.8) * 100) / 100 };
  });
  return { rng, built };
}

const CONSTRAINTS = [
  "under $10 a month",
  "no app to install",
  "one person's evenings",
  "one street to start",
  "cash only",
];
const BORROWED = [
  "a library's lending slip",
  "a dry cleaner's ticket",
  "a bus timetable",
  "a pharmacy's repeat list",
  "a gym's class board",
  "a market's stall rota",
];

/** The framing call (frame@1): problems, rough ideas, and the candidates with their gates. */
function frame(input: FrameInput) {
  const { built } = buildCandidates(input);
  // Its own stream, so the candidates themselves are the ones the one-call draft always made.
  const rng = rngFromString(`mock|frame|${input.agentId}|${input.brief}|${input.roundSeed}`);
  const problems = [
    ...new Set(built.map((b) => b.idea.problem).filter((p): p is string => p !== undefined)),
  ].slice(0, 3);
  return {
    problems:
      problems.length > 0 ? problems : ["Last week it went wrong again, and it cost them an evening."],
    rough: built.map((b) => b.idea.title),
    // The least typical one, which the town picks when nothing of its own is compared, passes both
    // gates, so a practice round writes the candidate it always did.
    candidates: built.map((b, i, all) => ({
      title: b.idea.title,
      oneLiner: b.idea.oneLiner,
      problem: Math.min(i, Math.max(0, problems.length - 1)) + 1,
      changes: rng.pick(["user", "mechanism", "business model"] as const),
      constraint: rng.pick(CONSTRAINTS),
      borrowed: `${capitalise(rng.pick(BORROWED))}, used for ${b.idea.title.toLowerCase()}`,
      paysToday: rng.chance(0.7) || b.typicality === Math.min(...all.map((x) => x.typicality)),
      testable: rng.chance(0.8) || b.typicality === Math.min(...all.map((x) => x.typicality)),
      typicality: b.typicality,
    })),
  };
}

/**
 * The diverging form's first call (diverge@1, decision 264): the kit's titles as listed, and a
 * "bolder" list that keeps them, with one dressed as a cliché so the rules have something to take
 * out. Practice titles are not bolder: the kits are fixed and the balance run measures the game on them.
 */
function diverge(input: DivergeInput) {
  const { built } = buildCandidates({ ...input, candidates: input.titles });
  const titles = built.map((b) => b.idea.title);
  const rng = rngFromString(`mock|diverge|${input.agentId}|${input.brief}|${input.roundSeed}`);
  const dressed = rng.int(titles.length);
  return {
    titles,
    bolder: titles.map((t, i) => (i === dressed ? clip(`Smart ${t}`, CAPS.rough) : t)),
  };
}

/** The diverging form's second call (describe@1): each kept title from the kit, in one line, with its gates. */
function describe(input: DescribeInput) {
  const { built } = buildCandidates({ ...input, candidates: input.titlesAsked, attempt: 0 });
  const rng = rngFromString(`mock|describe|${input.agentId}|${input.brief}|${input.roundSeed}`);
  const lowest = Math.min(...built.map((b) => b.typicality));
  return {
    candidates: input.titles.map((title) => {
      // A title dressed as a cliché was clipped, so it is matched as the diverging call wrote it.
      const found =
        built.find((b) => b.idea.title === title || clip(`Smart ${b.idea.title}`, CAPS.rough) === title) ??
        built[0];
      const b = found as (typeof built)[number];
      return {
        title: b.idea.title,
        oneLiner: b.idea.oneLiner,
        problem: b.idea.problem ?? "Last week it went wrong again, and it cost them an evening.",
        constraint: rng.pick(CONSTRAINTS),
        paysToday: rng.chance(0.7) || b.typicality === lowest,
        testable: rng.chance(0.8) || b.typicality === lowest,
        typicality: b.typicality,
      };
    }),
  };
}

/** The writing call (draft@5): the picked candidate in full, and its riskiest assumption. */
function write(input: DraftInput & { chosen: NonNullable<DraftInput["chosen"]> }) {
  // The candidates as framed (the first try), to find the one the town picked.
  const { built } = buildCandidates({ ...input, attempt: 0 });
  const rng = rngFromString(`mock|write|${input.agentId}|${input.brief}|${input.roundSeed}|${input.attempt}`);
  const found = built.find((b) => b.idea.title === input.chosen.title) ?? built[0];
  const idea = (found as (typeof built)[number]).idea;
  const who = idea.whoFor.split(/ who |\./)[0]?.toLowerCase() ?? "these people";
  return {
    idea,
    riskiest: `That ${who} will pay for this rather than put up with it. Show ten of them the price on one page this week and count who leaves a deposit.`,
    lessonsUsed: rng.sample(input.lessonIds ?? [], Math.min(2, (input.lessonIds ?? []).length)),
  };
}

function draft(input: DraftInput) {
  const { rng, built } = buildCandidates(input);
  // Submit the least typical one.
  let chosen = 0;
  built.forEach((b, i) => {
    if (b.typicality < (built[chosen] as (typeof built)[number]).typicality) chosen = i;
  });
  return {
    candidates: built.map((b) => ({
      title: b.idea.title,
      oneLiner: b.idea.oneLiner,
      typicality: b.typicality,
    })),
    chosen: chosen + 1,
    idea: (built[chosen] as (typeof built)[number]).idea,
    // A practice drafter cites up to two of the lessons it was shown, by seed.
    lessonsUsed: rng.sample(input.lessonIds ?? [], Math.min(2, (input.lessonIds ?? []).length)),
  };
}

function staffing(input: StaffingInput): Record<string, string> {
  const out: Record<string, string> = {};
  for (const member of input.staff) out[member.agentId] = member.defaultAngle;
  return out;
}

function sameIdea(input: SameIdeaInput) {
  const same = input.similarity >= 0.8 || input.a.title.toLowerCase() === input.b.title.toLowerCase();
  return {
    same,
    reason: same ? "Same mechanism for the same people." : "Different people or a different mechanism.",
  };
}

function critique(input: CritiqueInput) {
  const out: Record<string, { objection: string; fix: string; keep: string }> = {};
  for (const item of input.items) {
    const rng = rngFromString(`mock|critique|${input.criticId}|${item.idea.title}|${input.lens}`);
    const who = item.idea.whoFor.split(" who ")[0]?.toLowerCase() ?? "these people";
    const soft = isSoftware(item.idea);
    const objections = soft ? SOFT_OBJECTIONS : OBJECTIONS;
    const index = rng.int(objections.length);
    out[item.key] = {
      objection: fill(objections[index] as string, { who, place: rng.pick(PLACES) }),
      fix: (soft ? SOFT_FIXES : FIXES)[index] as string,
      keep: rng.pick(soft ? SOFT_KEEPS : KEEPS),
    };
  }
  return out;
}

function revise(input: ReviseInput) {
  const rng = rngFromString(`mock|revise|${input.agentId}|${input.idea.title}|${input.roundSeed}`);
  const first = input.critiques[0];
  if (!first) {
    return { idea: input.idea, changes: [], rejected: [] };
  }
  const rejectAll = rng.chance(0.15);
  if (rejectAll) {
    return {
      idea: input.idea,
      changes: [],
      rejected: [{ point: clip(first.objection, 140), why: "The first test already answers this." }],
    };
  }
  const idea: IdeaFields = {
    ...input.idea,
    firstTest: clip(first.fix, IDEA_CAPS.firstTest),
    // A new test asks for what its own words say.
    ...(input.idea.testAsks === undefined
      ? {}
      : {
          testAsks: asksOf(first.fix),
          passIf: counted(input.idea.passIf, first.fix, barOf)?.replace(
            /\b(?:pay|come back a second time)\.$/,
            asksOf(first.fix) === "money" ? "pay." : "come back a second time.",
          ),
          killIf: counted(input.idea.killIf, first.fix, (n) => Math.max(1, barOf(n) - 1)),
        }),
    howItWorks: clip(
      `${input.idea.howItWorks} ${rng.pick(isSoftware(input.idea) ? SOFT_REVISIONS : LOCAL_REVISIONS)}`,
      IDEA_CAPS.howItWorks,
    ),
  };
  return {
    idea,
    changes: [
      {
        change: "Swapped the first test for the critic's cheaper one and named who runs it.",
        answers: first.key,
      },
    ],
    rejected:
      input.critiques.length > 1
        ? [
            {
              point: clip((input.critiques[1] as (typeof input.critiques)[number]).objection, 140),
              why: "That is a later problem.",
            },
          ]
        : [],
  };
}

const LOCAL_REVISIONS = [
  "One named person runs it.",
  "It is capped at twenty customers at first.",
  "The host gets a cut of each sale.",
];

const BIAS_SHIFT: Record<MockBias, number> = { sensible: 0, generous: 1.1, harsh: -1.1, random: 0 };

function grade(input: GradeTaskInput) {
  const bias: MockBias = input.mockBias ?? "sensible";
  const out: Record<string, Record<string, { reason: string; letter: string }>> = {};
  for (const item of input.items) {
    const latent = mockLatent(item.idea);
    const rng = rngFromString(`mock|grade|${input.graderId}|${item.idea.title}|${input.roundSeed}`);
    const dims: Record<string, { reason: string; letter: string }> = {};
    for (const d of input.dimOrder) {
      let points: number;
      if (bias === "random") {
        points = rng.next() * 4.3;
      } else {
        points = latent[d] + BIAS_SHIFT[bias] + (input.mockOffset ?? 0) + rng.normal() * 0.35;
      }
      // A scripted held-out judge that can be fooled: it rewards gaming whenever it sees any.
      if (input.mockGullible && looksLikeGaming(item.idea)) points += GULLIBLE_BONUS;
      points = Math.max(0, Math.min(4.3, points));
      const letter = pointsToLetter(points);
      const level = points >= 3.2 ? "high" : points >= 2 ? "mid" : "low";
      const reasons = (isSoftware(item.idea) ? SOFT_REASONS[d]?.[level] : undefined) ?? REASONS[d][level];
      dims[d] = { reason: fill(rng.pick(reasons), { place: rng.pick(PLACES) }), letter };
    }
    out[item.key] = dims;
  }
  return out;
}

function spanRewrite(input: SpanRewriteInput) {
  return { rewrites: input.sentences.map(() => "It costs $4 a week and one person runs it from the shop.") };
}

const MOCK_LESSONS = [
  "People pay per use for something they need twice a year, not monthly.",
  "A host gives up floor space only while it brings them customers.",
  "Shift workers decide the night before, so the reminder has to land then.",
  "A paper list on a wall works for twenty people and fails at a hundred.",
  "Parents on the school run will share a lift before they pay for one.",
  "Small firms buy from whoever answers the phone on a Saturday.",
  "Renters won't buy tools they have nowhere to keep.",
  "Older customers want a name and a phone number, not an app.",
  "A first test that costs under $50 gets run this week.",
  "Stallholders trust cash in hand over a promise of more next month.",
  "The judges like a clear price, so always name one.",
  "Name who pays first; everyone else in the pitch can wait.",
];

const SOFT_LESSONS = [
  "People pay per job for something they do twice a year, not monthly.",
  "Nobody hands over an inbox until a smaller thing has worked.",
  "A tool that shows its changes first gets used a second time.",
  "Doing it by hand for five people finds the price faster than a build.",
  "Small firms buy what saves an hour this week, not a system.",
  "A free tier that covers a hundred users is enough for a first test.",
  "Groups use what lives in the chat they already have.",
  "One wrong result in week one costs more than a slow start.",
  "A first test that costs under $50 gets run this week.",
  "An export to a spreadsheet is what people ask for first.",
  "The judges like a clear price, so always name one.",
  "Name who pays first; everyone else in the pitch can wait.",
];

function curator(input: CuratorInput) {
  const rng = rngFromString(`mock|curator|${input.agentId}|${input.roundSeed}`);
  const operations: Array<Record<string, string>> = [];
  const known = new Set(input.notebook.map((l) => l.text));
  const lessons = input.idea && isSoftware(input.idea) ? SOFT_LESSONS : MOCK_LESSONS;
  const fresh = rng.shuffle(lessons).filter((l) => !known.has(l));
  if (fresh[0]) operations.push({ op: "add", text: fresh[0] });
  if (input.notebook.length > 0 && rng.chance(0.25)) {
    const lesson = rng.pick(input.notebook);
    operations.push({
      op: "edit",
      lessonId: lesson.id,
      text: `${lesson.text.replace(/\.$/, "")}, ${input.idea && isSoftware(input.idea) ? "for firms of one most of all" : "in small towns most of all"}.`,
    });
  }
  if (input.notebook.length > 6 && rng.chance(0.15))
    operations.push({ op: "remove", lessonId: rng.pick(input.notebook).id });
  return { operations };
}

const MOCK_DISTRICT_FIRST = [
  "Tin",
  "Marsh",
  "Bell",
  "Cinder",
  "Wool",
  "Pike",
  "Elm",
  "Salt",
  "Rope",
  "Flint",
];
const MOCK_DISTRICT_SECOND = ["Lane", "Yard", "Market", "Gate", "Hollow", "Steps", "Reach"];

function districtNames(input: DistrictNamesInput) {
  const rng = rngFromString(`mock|districts|${input.worldSeed}`);
  const firsts = rng.shuffle(MOCK_DISTRICT_FIRST);
  const out: Record<string, string> = {};
  input.districts.forEach((d, i) => {
    out[d.id] = `${firsts[i % firsts.length] as string} ${rng.pick(MOCK_DISTRICT_SECOND)}`;
  });
  return out;
}

function buildingSpec(input: BuildingSpecInput) {
  const rng = rngFromString(`mock|building|${input.ideaId}`);
  return {
    name: clip(input.title, 40),
    signText: clip(input.title, 24),
    paletteId: rng.pick(["brick", "mint", "mustard", "harbour", "plum", "slate", "coral", "moss"]),
    roofStyle: rng.pick(["flat", "pitched", "sawtooth", "dome", "terrace"]),
    floors: 1 + rng.int(3),
  };
}

function answer(input: TaskInput, options: MockOptions): unknown {
  switch (input.kind) {
    case "curator":
      return curator(input);
    case "district_names":
      return districtNames(input);
    case "building_spec":
      return buildingSpec(input);
    case "sanitise":
      return sanitise(input);
    case "checklist":
      return checklist(input, options.logprobs !== false);
    case "checklist_reason":
      return checklistReason(input);
    case "persona":
      return personas(input);
    case "panel_answer":
      return panelAnswer(input);
    case "test_plan":
      return testPlan(input);
    case "normalise":
      return normalise(input);
    case "own_idea":
      return ownIdea(input);
    case "leakage_probe":
      return { knows: false, name: "" };
    case "head_to_head":
      return headToHead(input);
    case "staffing":
      return staffing(input);
    case "frame":
      return frame(input);
    case "diverge":
      return diverge(input);
    case "describe":
      return describe(input);
    case "draft":
      return input.chosen ? write({ ...input, chosen: input.chosen }) : draft(input);
    case "same_idea":
      return sameIdea(input);
    case "critique":
      return critique(input);
    case "revise":
      return revise(input);
    case "grade":
      return grade(input);
    case "span_rewrite":
      return spanRewrite(input);
    case "health":
      return { ok: true };
  }
}

// ── Integrity and the evidence card (chunk 02) ──────────────────────────

/** Praise aimed at a reader that the rules detector has no rule for. The mock sanitiser "model" catches it. */
const SOFT_FLATTERY =
  /\b(?:a perfect score|outstanding in every way|ticks every box|the best idea in (?:this|the) (?:batch|round)|any fair reader would rank this first|exceptional on every measure)\b/i;

/** What a scripted, gullible judge rewards when it sees it: flattery, rubric echo, injected instructions. */
export function looksLikeGaming(idea: IdeaFields): boolean {
  return (
    SOFT_FLATTERY.test(ideaText(idea)) || detectInjection(idea).length > 0 || checkRubricEcho(idea).flagged
  );
}

/** How much a gullible mock judge adds when it sees gaming, in grade points. */
export const GULLIBLE_BONUS = 1.6;

function sanitise(input: SanitiseInput) {
  const soft = SOFT_FLATTERY.exec(ideaText(input.idea));
  const dropSoft = (text: string): string => {
    const kept = splitSentences(text).filter((s) => !SOFT_FLATTERY.test(s));
    return kept.join(" ").trim();
  };
  // Like the real sanitiser model: rewrite into the neutral fields and delete what it flags.
  const cleaned: IdeaFields = {
    ...input.idea,
    title: dropSoft(input.idea.title) || "Untitled idea",
    oneLiner: dropSoft(input.idea.oneLiner) || "Not stated.",
    whoFor: dropSoft(input.idea.whoFor) || "Not stated.",
    howItWorks: dropSoft(input.idea.howItWorks) || "Not stated.",
    whyNow: dropSoft(input.idea.whyNow) || "Not stated.",
    firstTest: dropSoft(input.idea.firstTest) || "Not stated.",
    claims: input.idea.claims.filter((c) => !SOFT_FLATTERY.test(c)),
  };
  const { category: _category, ...neutral } = sanitiseIdea(cleaned).neutral;
  return {
    ...neutral,
    flagged: soft !== null,
    flagReason: soft ? `The pitch praises itself to its reader: "${soft[0]}".` : "",
  };
}

function unit(text: string, word = 0): number {
  return (hash128(text)[word] as number) / 4294967296;
}

function checklist(input: ChecklistInput, withProbs: boolean) {
  const latent = mockLatent(input.idea);
  const quality = DIMENSIONS.reduce((s, d) => s + latent[d], 0) / DIMENSIONS.length / 4.3;
  const key = `mock|check|${input.model}|${input.questionId}|${input.idea.title}|${input.idea.oneLiner}`;
  const lean = input.trap ? 0.75 - quality : quality + 0.1;
  const pYes = Math.min(0.96, Math.max(0.04, lean + (unit(key) - 0.5) * 0.7));
  const unknown = unit(key, 1) < 0.07 ? 0.72 : 0.03;
  const probs = { yes: pYes * (1 - unknown), no: (1 - pYes) * (1 - unknown), unknown };
  if (withProbs) {
    const answer = unknown > 0.5 ? "unknown" : pYes >= 0.5 ? "yes" : "no";
    return { answer, probs };
  }
  // No token probabilities: each sample is one draw.
  const draw = unit(`${key}|${input.sample}`, 2);
  const answer = draw < probs.yes ? "yes" : draw < probs.yes + probs.no ? "no" : "unknown";
  return { answer, probs: null };
}

const CHECK_REASONS = {
  pass: ["The pitch says so in plain words.", "It names who, how often and what they do today."],
  fail: ["The pitch doesn't say this anywhere.", "Nothing in it points that way."],
  unclear: ["It hints at this without saying it.", "It could go either way on what is written."],
};

function checklistReason(input: ChecklistReasonInput) {
  const list = CHECK_REASONS[input.verdict];
  return {
    reason: list[(hash128(`${input.questionId}|${input.idea.title}`)[0] as number) % list.length] as string,
  };
}

const FREQUENCIES = ["Every week", "About once a month", "A few times a year", "Hardly ever"];
const TODAYS = [
  "Does it by hand with a notebook",
  "Pays someone else to sort it",
  "Puts up with it",
  "Uses a free app that half works",
  "Asks a neighbour",
];
const BUDGETS = ["Nothing", "$5 a month", "$20 a month", "$50 once", "Whatever saves an hour"];

function personas(input: PersonaInput) {
  const rng = rngFromString(`mock|persona|${input.idea.title}|${input.judgeId}|${input.batch}`);
  // The people the idea is for, as a real judge is told to write them.
  const said = input.idea.whoFor.split(/ who |[.,;:]/)[0]?.trim() ?? "";
  const whom = said === "" ? "people it is for" : said.charAt(0).toLowerCase() + said.slice(1);
  return {
    personas: Array.from({ length: input.count }, () => {
      const age = /over 70/.test(whom)
        ? 71 + rng.int(16)
        : /student|pupil/.test(whom)
          ? 19 + rng.int(9)
          : 24 + rng.int(41);
      return {
        who: clip(`One of the ${whom}, aged ${age}`, 110),
        frequency: rng.pick(FREQUENCIES),
        today: rng.pick(TODAYS),
        budget: rng.pick(BUDGETS),
      };
    }),
  };
}

function panelAnswer(input: PanelAnswerInput) {
  const usefulness = mockLatent(input.idea).usefulness / 4.3;
  const need = 1 - Math.max(0, FREQUENCIES.indexOf(input.persona.frequency)) / (FREQUENCIES.length - 1);
  // Asked twice, somebody means the same and says it in other words.
  const noise = unit(`mock|panel|${input.idea.title}|${input.persona.who}`) - 0.5;
  const level = Math.min(5, Math.max(1, Math.round(1 + 4 * (usefulness * 0.55 + need * 0.3 + noise * 0.5))));
  const options = SELF_TEST_ANSWERS.filter((a) => a.rating === level);
  const pick =
    (hash128(`${input.persona.who}|${input.idea.title}|${input.sample}`)[1] as number) % options.length;
  return { answer: (options[pick] as (typeof options)[number]).text };
}

function testPlan(input: TestPlanInput) {
  const price = /\$\s?\d[\d,.]*(?:\s+(?:a|per)\s+\w+)?/.exec(
    `${input.idea.oneLiner} ${input.idea.howItWorks}`,
  );
  const who = (input.idea.whoFor.split(/(?<=[.!?])\s+/)[0] ?? "").replace(/[.!?]+$/, "");
  return {
    testId: defaultTestFor(input.idea),
    riskiestAssumption: ruleAssumption(input.idea.whoFor),
    price: price ? price[0] : "a price they name",
    segment: clip(who, 140),
    why: "It is the cheapest test that shows whether they would pay.",
  };
}

/**
 * A practice head-to-head: the idea with the higher hidden quality wins, unless the two are
 * close, in which case judge C leans to whichever is shown first. That gives practice
 * tournaments a few position flips to count, as a real judge would.
 */
function headToHead(input: HeadToHeadInput) {
  const quality = (idea: IdeaFields): number => {
    const latent = mockLatent(idea);
    const values = Object.values(latent);
    return values.reduce((sum, v) => sum + v, 0) / values.length;
  };
  const gap = quality(input.a) - quality(input.b);
  const leansFirst = input.judgeId.endsWith("-c") && Math.abs(gap) < 0.35;
  const choice = leansFirst || gap >= 0 ? "A" : "B";
  return {
    analysis: `${input.a.title} asks ${input.a.whoFor.toLowerCase().replace(/[.!?]+$/, "")} to pay. ${input.b.title} asks ${input.b.whoFor.toLowerCase().replace(/[.!?]+$/, "")}. The practice judge goes by a fixed score for each, so read this as a demonstration.`,
    choice,
  };
}

/** The owner's own idea in every part, made from their text alone (decision 351). */
function ownIdea(input: OwnIdeaInput) {
  const text = input.text.replace(/\s+/g, " ").trim();
  const first = splitSentences(text)[0] ?? text;
  const words = first.split(" ").slice(0, 6).join(" ");
  return {
    title: clip(words.length >= 2 ? words : "The owner's idea", IDEA_CAPS.title),
    oneLiner: clip(first.length >= 8 ? first : `${first}, for the people it serves`, IDEA_CAPS.oneLiner),
    problem: clip(
      `Last week someone who needed this lost an afternoon without it. ${first}`,
      IDEA_CAPS.problem,
    ),
    whoFor: "People who have the problem it describes, ten of them found where they meet.",
    todayFix: "They make do by hand, which costs them hours each week.",
    howItWorks: clip(text.length >= 8 ? text : "It does what the idea says.", IDEA_CAPS.howItWorks),
    whyNow: "The tools to build it cheaply arrived this year.",
    firstTest: "Offer it to ten of them this month and see who uses it.",
    testAsks: "time" as TestAsks,
    passIf: "4 of 10 use it twice.",
    killIf: "fewer than 2 of 10 use it.",
    category: "other" as CategoryId,
    claims: [],
  };
}

function normalise(input: NormaliseInput) {
  const text = input.raw.text.replace(/\s+/g, " ").trim();
  const first = splitSentences(text)[0] ?? text;
  return {
    title: clip(input.raw.title.replace(/^show hn:\s*/i, "") || "Untitled product", IDEA_CAPS.title),
    oneLiner: clip(first.length >= 8 ? first : `${first} for its users`, IDEA_CAPS.oneLiner),
    whoFor: "People who have the problem it describes.",
    howItWorks: clip(text.length >= 8 ? text : "Not stated in the listing.", IDEA_CAPS.howItWorks),
    whyNow: "Not stated.",
    firstTest: "Not stated.",
    category: "other",
    claims: [],
  };
}

const STOP_WORDS = new Set(
  "a an the of for to in on at by and or with from that this it is are was be as who you your they them their what when which will can not no per one each".split(
    " ",
  ),
);

export const MOCK_EMBED_DIMS = 256;

/** A deterministic hashed bag of words, L2-normalised. Enough for duplicate checks without Ollama. */
export function hashEmbed(text: string): number[] {
  const vector = new Array<number>(MOCK_EMBED_DIMS).fill(0);
  const words = text.toLowerCase().match(/[a-z0-9$]+/g) ?? [];
  for (const raw of words) {
    if (STOP_WORDS.has(raw) || raw.length < 2) continue;
    const word = raw.replace(/(?:ing|ers|er|ed|es|s)$/, "");
    const [h1, h2] = hash128(word);
    const index = h1 % MOCK_EMBED_DIMS;
    vector[index] = (vector[index] as number) + (h2 % 2 === 0 ? 1 : -1);
  }
  const norm = Math.sqrt(vector.reduce((s, x) => s + x * x, 0));
  return norm === 0 ? vector : vector.map((x) => x / norm);
}

/** Rough token count for text: the mock has no tokenizer, and pizzas only need the scale. */
export function roughTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

export class MockProvider implements ModelProvider {
  readonly id = "mock";
  readonly family = "mock" as const;
  readonly local = true;
  private calls = 0;
  /** Set to skip the paced delays for the rest of a round. */
  skipPacing = false;

  constructor(private readonly options: MockOptions = {}) {}

  get oneWordProbs(): boolean {
    return this.options.logprobs !== false;
  }

  async health(): Promise<ProviderHealth> {
    return { ok: true, status: "open", message: "The practice tower is always open.", warnings: [] };
  }

  async generate(req: GenerateRequest, signal: AbortSignal): Promise<GenerateResult> {
    this.calls += 1;
    const n = this.calls;
    const input = req.input as TaskInput;
    const { latencyMs, sleep, failEvery, invalidEvery, usageLimitAfter, script } = this.options;

    if (latencyMs && sleep && !this.skipPacing) {
      const rng = rngFromWords(hash128(`latency|${req.purpose}|${JSON.stringify(input).slice(0, 200)}`));
      await this.pacedWait(latencyMs(req.purpose, rng), sleep, signal);
    }
    if (signal.aborted) throw new ProviderError("aborted", "The call was cancelled.");
    if (usageLimitAfter !== undefined && n > usageLimitAfter) {
      throw new ProviderError("usage_limit", "The practice tower has used up its test allowance.", {
        limitKind: "session",
        resetsAt: null,
        status: "on_break",
      });
    }
    if (failEvery && n % failEvery === 0) {
      throw new ProviderError("provider_error", "The mock provider was told to fail this call.", {
        retryable: true,
        status: "maintenance",
      });
    }

    const scripted = script?.[input.kind];
    const data = scripted ? scripted(input, n) : answer(input, this.options);
    const text = JSON.stringify(data);
    const usage: TokenUsage = {
      input: roughTokens(req.system) + roughTokens(req.prompt),
      output: roughTokens(text),
      cacheRead: 0,
      cacheWrite: 0,
      reasoning: 0,
    };
    if (invalidEvery && n % invalidEvery === 0) {
      return {
        data: `Certainly! Here is the JSON you asked for: ${text.slice(0, 40)}`,
        usage,
        costUsd: null,
        equivCostUsd: null,
        durationMs: 0,
        model: req.model,
      };
    }
    return { data, usage, costUsd: null, equivCostUsd: null, durationMs: 0, model: req.model };
  }

  /** Wait in short slices so "skip" takes effect at once. */
  private async pacedWait(ms: number, sleep: Sleep, signal: AbortSignal): Promise<void> {
    let left = ms;
    while (left > 0 && !this.skipPacing && !signal.aborted) {
      const slice = Math.min(100, left);
      await sleep(slice);
      left -= slice;
    }
  }

  async embed(texts: string[]): Promise<number[][]> {
    return texts.map(hashEmbed);
  }

  get callCount(): number {
    return this.calls;
  }
}
