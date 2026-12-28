import { z } from "zod";

/**
 * The idea focus: a standing choice of what kind of ideas the town works on.
 *
 * It is a standing brief, not a rule of the game: it goes to the writer in
 * the round-specific part of the drafting prompt, a round records the focus
 * it ran under, and a brief typed or queued for a round wins where the two
 * disagree. Graders are not told it.
 */

export const IDEA_FOCUS_IDS = ["ai_build", "software", "local", "anything", "worlds"] as const;
export const IdeaFocusId = z.enum(IDEA_FOCUS_IDS);
export type IdeaFocusId = z.infer<typeof IdeaFocusId>;

/** The longest the user's own words may be. They go into every drafting prompt. */
export const FOCUS_OWN_MAX = 300;

/** "Tools for worlds you're in" (decision 348): at most this many worlds, each this long. */
export const WORLDS_MAX = 8;
export const WORLD_MAX = 80;
/** What the founder has built, as the shape of a good idea. */
export const MADE_MAX = 600;
/** Topics picked on Briefs (2026-12-20): at most this many, each this long. */
export const TOPICS_MAX = 10;
export const TOPIC_MAX = 40;

export const IdeaFocus = z.object({
  id: IdeaFocusId,
  /** The user's own words, added to whichever choice is made. */
  own: z.string().trim().max(FOCUS_OWN_MAX).default(""),
  /**
   * Topics the owner picked (2026-12-20): kept apart from the own words, as labels are in production
   * apps, and told to the writer as fields any one of which will do. Lower case, as typed.
   */
  topics: z.array(z.string().trim().min(1).max(TOPIC_MAX)).max(TOPICS_MAX).optional(),
  /** The worlds the founder is part of, for the "worlds" choice: each writer gets one. */
  worlds: z.array(z.string().trim().min(1).max(WORLD_MAX)).max(WORLDS_MAX).optional(),
  /** What the founder has built, shown to writers as the shape of a good idea, not a subject. */
  made: z.string().trim().max(MADE_MAX).optional(),
  /**
   * Fields the founder wants to build for but isn't part of (decision 375): written for in turn with
   * the worlds, told plainly that the founder is an outsider there.
   */
  aims: z.array(z.string().trim().min(1).max(WORLD_MAX)).max(WORLDS_MAX).optional(),
  /** The one world this writer drafts for, set per writer by the round; never saved. */
  world: z.string().trim().max(WORLD_MAX).optional(),
  /** Whether that world is one of the fields the founder only aims at; set per writer, never saved. */
  aim: z.boolean().optional(),
});
export type IdeaFocus = z.infer<typeof IdeaFocus>;

/** What a town with no saved choice works on: the user's own default (ROADMAP, "What the agents pitch"). */
export const DEFAULT_IDEA_FOCUS: IdeaFocus = { id: "ai_build", own: "" };

/** What a round from before the setting existed ran under: no focus at all. */
export const NO_IDEA_FOCUS: IdeaFocus = { id: "anything", own: "" };

/** The setting's key in `state.settings`. */
export const IDEA_FOCUS_KEY = "idea.focus";

/**
 * "Buildable by one person with an AI coding tool", as eight lines a writer
 * can hold a pitch against (research 38, "Proposed definition"). They screen
 * for "can be built and tested cheaply", never for "will work".
 */
export const BUILDABLE_LINES: readonly string[] = [
  "It is software, an agent or a content product. The first version runs on a laptop or a free hosting tier: no hardware, stock or premises.",
  "It is small enough to finish: three to six parts, and one person working part time could have it in use within four weeks.",
  "It is new code on a plain stack. It needs no changes inside someone else's large system.",
  "Every outside service or dataset it needs is named, and each has a free tier.",
  "Nothing stands before the first test: no licence, regulator or partner's permission, and no health, payment-card or children's data to hold.",
  "It is useful to its first user alone. It needs no crowd and no second side of a market.",
  "The builder can check it: a wrong result shows on screen or in a test, and costs little when it happens.",
  "The first test has a price in it, and the pitch names that test.",
];

export interface IdeaFocusInfo {
  id: IdeaFocusId;
  /** A short name for feed lines and reports, lower case, read after "Idea focus:". */
  name: string;
  /** What the writer is told the town works on. Empty for "anything". */
  ask: string;
  /** Lines the idea should meet, after the ask. */
  lines: readonly string[];
  /** Seed constraints and negatives that contradict this focus and are not drawn under it. */
  drops: readonly string[];
  /** Whether a chore someone does by hand joins the seed lists. */
  chores: boolean;
}

export const IDEA_FOCUSES: Record<IdeaFocusId, IdeaFocusInfo> = {
  ai_build: {
    id: "ai_build",
    name: "build with AI tools",
    ask: "things one person could build with an AI coding tool such as Claude",
    lines: BUILDABLE_LINES,
    drops: [
      "It can't use any AI.",
      "It has to be physical, not software.",
      "It must be something you can sell at a market stall.",
      "It has to work during a power cut.",
      "Not an app.",
    ],
    chores: true,
  },
  software: {
    id: "software",
    name: "software and apps",
    ask: "software and apps of any kind",
    lines: ["The first version is software a person could use on a phone or a computer."],
    drops: ["It can't use any AI.", "It has to be physical, not software.", "Not an app."],
    chores: false,
  },
  local: {
    id: "local",
    name: "local businesses and services",
    ask: "local businesses and services",
    lines: ["It works in one town, for customers its owner could meet in person."],
    drops: [],
    chores: false,
  },
  anything: {
    id: "anything",
    name: "anything at all",
    ask: "",
    lines: [],
    drops: [],
    chores: false,
  },
  // The owner's own projects are tools for worlds they are inside, built alone with AI (decision 348).
  worlds: {
    id: "worlds",
    name: "your background and target users",
    ask: "tools one person could build with an AI coding tool, for people in a world the town's founder is part of",
    lines: [
      ...BUILDABLE_LINES,
      "It is for people in the world named below, and it uses what an insider knows: their words, their tools, the step they all dread, and the detail an outsider would get wrong.",
    ],
    drops: [
      "It can't use any AI.",
      "It has to be physical, not software.",
      "It must be something you can sell at a market stall.",
      "It has to work during a power cut.",
      "Not an app.",
    ],
    chores: true,
  },
};

/**
 * The focus as one writer gets it: under "worlds", one of the founder's worlds, turning from
 * writer to writer and round to round so each world is written for in turn. Other choices as saved.
 */
export function focusForWriter(focus: IdeaFocus, writer: number, round: number): IdeaFocus {
  // The founder's worlds, then the fields they aim at, written for in turn (decision 375).
  const pool = [
    ...(focus.worlds ?? []).map((w) => ({ w, aim: false })),
    ...(focus.aims ?? []).map((w) => ({ w, aim: true })),
  ];
  if (focus.id !== "worlds" || pool.length === 0) return focus;
  const pick = pool[(((writer + round) % pool.length) + pool.length) % pool.length] as {
    w: string;
    aim: boolean;
  };
  return pick.aim ? { ...focus, world: pick.w, aim: true } : { ...focus, world: pick.w };
}

/**
 * For a field the founder aims at but isn't part of, the insider line would have the writer invent
 * insider detail; this asks for what is public instead (decision 375).
 */
const AIM_ASK =
  "tools one person could build with an AI coding tool, for people the town's founder wants to build for";
const AIM_LINE =
  "It is for the people named below. The founder isn't one of them, so build on what is public about their work: their standards, open data and the tools they use. Leave out insider detail you can't back up.";

/** The saved setting, or the default when nothing valid is saved. */
export function focusFromSetting(value: unknown): IdeaFocus {
  const parsed = IdeaFocus.safeParse(value);
  return parsed.success ? parsed.data : DEFAULT_IDEA_FOCUS;
}

/** True when the focus adds nothing to a prompt: "anything", with no words of the user's own. */
export function focusIsOpen(focus: IdeaFocus): boolean {
  return focus.id === "anything" && focus.own.length === 0 && (focus.topics ?? []).length === 0;
}

/**
 * The focus as the writer reads it, or "" when it asks for nothing. The
 * user's own words are a JSON string, so a quote mark in them can't end the
 * line early. `briefGiven` adds the line that lets the round's own brief win.
 */
export function focusBlock(focus: IdeaFocus, briefGiven: boolean): string {
  if (focusIsOpen(focus)) return "";
  const info = IDEA_FOCUSES[focus.id];
  const parts: string[] = [];
  const aim = focus.id === "worlds" && focus.aim === true;
  const ask = aim ? AIM_ASK : info.ask;
  // The last worlds line is the insider line; a field the founder aims at gets the outsider's.
  const lines = aim ? [...info.lines.slice(0, -1), AIM_LINE] : info.lines;
  if (ask.length > 0) {
    parts.push(
      `What this town works on: ${ask}. The idea you hand in should meet ${lines.length === 1 ? "this line" : "every one of these lines"}:`,
    );
    parts.push(lines.map((line) => `- ${line}`).join("\n"));
  }
  if (focus.id === "worlds" && focus.world)
    parts.push(`${aim ? "The people" : "The world"} your idea is for: ${JSON.stringify(focus.world)}.`);
  if (focus.id === "worlds" && focus.made)
    parts.push(
      `Things the founder has built, as the shape of a good idea (the shape, not the subject: don't repeat them): ${JSON.stringify(focus.made)}`,
    );
  if ((focus.topics ?? []).length > 0)
    parts.push(
      `Fields the founder picked (an idea in any one of them will do): ${JSON.stringify(focus.topics)}`,
    );
  if (focus.own.length > 0)
    parts.push(`The town's founder adds, about the kind of idea wanted: ${JSON.stringify(focus.own)}`);
  if (briefGiven) parts.push("Where the brief asks for something this rules out, follow the brief.");
  return parts.join("\n");
}

/** Roughly how many input tokens the focus adds to a drafting prompt, for the usage estimate. */
export function focusTokens(focus: IdeaFocus, briefGiven: boolean): number {
  return Math.ceil(focusBlock(focus, briefGiven).length / 4);
}

/** One line for the feed and the round's page: the focus by name, with the user's words if any. */
export function describeFocus(focus: IdeaFocus): string {
  const name =
    focus.id === "worlds" && (focus.worlds ?? []).length > 0
      ? `${IDEA_FOCUSES.worlds.name} (${(focus.worlds ?? []).join(", ")})${(focus.aims ?? []).length > 0 ? `, and ${(focus.aims ?? []).length} ${(focus.aims ?? []).length === 1 ? "group" : "groups"} to build for` : ""}`
      : IDEA_FOCUSES[focus.id].name;
  const topics = (focus.topics ?? []).length > 0 ? `, in ${(focus.topics ?? []).join(", ")}` : "";
  return focus.own.length > 0 ? `${name}${topics}, and "${focus.own}"` : `${name}${topics}`;
}
