import type { Rng } from "../rng";
import { BALANCE } from "./balance";

/**
 * The storyteller's deck. Seeded and recorded: the
 * same world and round always draw the same event.
 *
 * Rules: at least one event every three rounds, and never two crises in a
 * row. Events never change the real pipeline (prompts, steps, call counts);
 * their effects are mood, XP and visuals. The one exception is the
 * Hackathon, where agents on the practice tower draft two ideas.
 */

export type StoryType = "crisis" | "boon" | "flavour";

/** Three of these are only in older towns: their cards were about coins or notices (decision 496). */
export const STORY_EVENT_IDS = [
  "oven_breaks",
  "investor_visit",
  "poaching_attempt",
  "hackathon",
  "heatwave",
  "fuse_blown",
  "free_lunch",
  "press_feature",
  "office_cold",
  "birthday",
  "copier_jam",
  "rival_trash_talk",
  "audit",
  "mentor_visit",
  "burnout",
  "team_offsite",
  "rent_rise",
  "lucky_find",
  "delivery_strike",
  "fire_drill",
  "crunch_week",
  "holiday_party",
] as const;
export type StoryEventId = (typeof STORY_EVENT_IDS)[number];

export interface StoryCard {
  id: StoryEventId;
  name: string;
  type: StoryType;
  /** 0 means it is never drawn at random: the calendar plays it. */
  weight: number;
  /** What it does, in a sentence the dashboard can show. */
  effect: string;
  /** Two or three wordings, so repeats don't read the same. */
  lines: string[];
  needs: Array<"tower" | "rival" | "agent" | "junior" | "tired" | "auditee" | "hackathon">;
}

export const STORY_DECK: StoryCard[] = [
  {
    id: "oven_breaks",
    name: "Oven breaks",
    type: "flavour",
    weight: 3,
    effect: "No effect.",
    lines: [
      "The pizzeria's oven is down. {tower} is eating cold slices this round.",
      "One oven out of two is cold, and {tower} is last in the queue.",
      "The oven tripped a breaker again. {tower} has sent somebody down with a torch.",
    ],
    needs: ["tower"],
  },
  {
    id: "investor_visit",
    name: "Investor visit",
    type: "flavour",
    weight: 3,
    effect: "No effect.",
    lines: [
      "An investor is touring the towers today. Everyone's wearing a tie.",
      "An investor is in town and has asked to see a whiteboard. Every whiteboard is being cleaned.",
      "Somebody with money is walking the floors. Desks have never been this tidy.",
    ],
    needs: [],
  },
  {
    id: "hackathon",
    name: "Hackathon",
    type: "boon",
    weight: 2,
    effect: "Agents on the practice tower draft two ideas this round.",
    lines: [
      "Hackathon night. Two ideas each, pizza on the house.",
      "It's a hackathon. The practice tower pitches two ideas each this round.",
      "Hackathon: two pitches a head, and nobody goes home before nine.",
    ],
    needs: ["hackathon"],
  },
  {
    id: "heatwave",
    name: "Heatwave",
    type: "crisis",
    weight: 2,
    effect: "Mood drops by 5 for everyone without air conditioning.",
    lines: [
      "It's 34 degrees in the office. Nobody's happy.",
      "The fans are just moving hot air around. Tempers are short on every floor.",
      "34 degrees by ten in the morning. Towers with air conditioning barely notice.",
    ],
    needs: [],
  },
  {
    id: "fuse_blown",
    name: "Fuse blown",
    type: "crisis",
    weight: 1,
    effect: "One tower's floors go dark for a round.",
    lines: [
      "A fuse blew on {tower}'s floors. The electrician is on the way.",
      "{tower} is working by torchlight this round.",
    ],
    needs: ["tower"],
  },
  {
    id: "free_lunch",
    name: "Free lunch",
    type: "boon",
    weight: 3,
    effect: "Mood rises by 5 for one tower.",
    lines: [
      "Someone left a tray of sandwiches in {tower}'s kitchen.",
      "A caterer delivered to the wrong floor. {tower} is not complaining.",
      "There are forty samosas in {tower}'s kitchen and no note.",
    ],
    needs: ["tower"],
  },
  {
    id: "press_feature",
    name: "Press feature",
    type: "flavour",
    weight: 2,
    effect: "No effect.",
    lines: [
      "A local paper will write about this round's winner, once there is one.",
      "The local paper has a page to fill, and is keeping it for whoever wins this round.",
    ],
    needs: [],
  },
  {
    id: "office_cold",
    name: "Office cold",
    type: "flavour",
    weight: 2,
    effect: "One agent is under the weather: mood drops by 3.",
    lines: [
      "{agent} is sniffling and wearing a scarf indoors.",
      "{agent} has a cold and a desk covered in tissues.",
    ],
    needs: ["agent"],
  },
  {
    id: "birthday",
    name: "Birthday",
    type: "flavour",
    weight: 3,
    effect: "Mood rises by 3 for the agent and by 1 for the team.",
    lines: [
      "It's {agent}'s birthday. There's cake on floor {floor}.",
      "Floor {floor} sang for {agent} at four o'clock. The cake lasted six minutes.",
    ],
    needs: ["agent"],
  },
  {
    id: "copier_jam",
    name: "Copier jam",
    type: "flavour",
    weight: 2,
    effect: "No effect.",
    lines: [
      "The printer on floor {floor} has eaten another report.",
      "The copier on floor {floor} is jammed. Page 3 of somebody's pitch is inside it.",
    ],
    needs: ["tower"],
  },
  {
    id: "rival_trash_talk",
    name: "Rival trash talk",
    type: "flavour",
    weight: 2,
    effect: "Mood rises by 2 for whichever of the two towers out-grades the other this round.",
    lines: [
      "{tower} says {rival} couldn't pitch a tent.",
      "{tower} has put a rude poster about {rival} in its lobby.",
    ],
    needs: ["tower", "rival"],
  },
  {
    id: "audit",
    name: "Audit",
    type: "crisis",
    weight: 1,
    effect: "Last round's lowest grader has to explain themselves: mood drops by 5.",
    lines: [
      "Head office wants a word with {agent} about last round's grades.",
      "{agent} has been asked to bring last round's grades to a meeting.",
    ],
    needs: ["auditee"],
  },
  {
    id: "mentor_visit",
    name: "Mentor visit",
    type: "boon",
    weight: 2,
    effect: "One junior earns bonus points.",
    lines: [
      "A retired founder drops by and sits with {agent} for an hour.",
      "A retired founder spent the afternoon at {agent}'s desk, drawing on napkins.",
    ],
    needs: ["junior"],
  },
  {
    id: "burnout",
    name: "Burnout",
    type: "crisis",
    weight: 1,
    effect: "The agent with the most rounds in a row is exhausted: mood drops by 10 and points come slower.",
    lines: [
      "{agent} has worked {n} rounds straight and it shows.",
      "{agent} fell asleep in a meeting after {n} rounds without a break.",
    ],
    needs: ["tired"],
  },
  {
    id: "team_offsite",
    name: "Team offsite",
    type: "boon",
    weight: 1,
    effect: "Clashing traits stop clashing in one tower for 3 rounds.",
    lines: [
      "{tower} goes bowling. Old arguments are forgotten, for now.",
      "{tower} spent the afternoon at the bowling alley. Nobody is arguing this week.",
    ],
    needs: ["tower"],
  },
  {
    id: "delivery_strike",
    name: "Delivery strike",
    type: "crisis",
    weight: 1,
    effect: "Scooters slow down for a round. Nothing else changes.",
    lines: [
      "The delivery riders are on strike until tomorrow.",
      "The riders are working to rule. Pizza arrives when it arrives.",
    ],
    needs: [],
  },
  {
    id: "fire_drill",
    name: "Fire drill",
    type: "flavour",
    weight: 2,
    effect: "No effect.",
    lines: [
      "Fire drill on all floors. Everyone stands outside with their coffee.",
      "The alarm went at eleven. It was a drill, and it was raining.",
    ],
    needs: [],
  },
  {
    id: "crunch_week",
    name: "Crunch week",
    type: "flavour",
    weight: 0,
    effect: "The last round of the season. No effect.",
    lines: [
      "Last round of the season. The lights are on late in every tower.",
      "It's the end of the season, and nobody has left before seven all week.",
    ],
    needs: [],
  },
  {
    id: "holiday_party",
    name: "Holiday party",
    type: "boon",
    weight: 0,
    effect: "The last week of the year: mood rises by 4 for everyone.",
    lines: [
      "The holiday party is on floor 2. Someone brought a karaoke machine.",
      "Year-end party tonight. The good biscuits are out.",
    ],
    needs: [],
  },
];

export function storyCard(id: string): StoryCard | undefined {
  return STORY_DECK.find((c) => c.id === id);
}

export interface StoryAgent {
  id: string;
  name: string;
  towerId: string;
  level: number;
  title: string;
  roundsInARow: number;
}

export interface StoryTower {
  id: string;
  name: string;
  floors: number;
  /** Whether this tower may run a hackathon: practice towers only, since it doubles the calls. */
  hackathonOk: boolean;
}

export interface StoryContext {
  roundNumber: number;
  seasonLength: number;
  seasonsPerYear: number;
  /** The round of the last event, and its type. Null before the first one. */
  lastEventRound: number | null;
  lastEventType: StoryType | null;
  /** Towers and agents playing this round. */
  towers: readonly StoryTower[];
  agents: readonly StoryAgent[];
  /** Open towers that aren't playing can still be the rival. */
  otherTowers: readonly StoryTower[];
  /** The agent who gave the lowest average grade last round, if they play this round. */
  auditeeId: string | null;
}

export interface StoryDraw {
  eventId: StoryEventId;
  name: string;
  type: StoryType;
  effect: string;
  feedLine: string;
  towerId: string | null;
  agentId: string | null;
  rivalTowerId: string | null;
}

function fillLine(line: string, vars: Record<string, string>): string {
  return line.replace(/\{(\w+)\}/g, (_, key: string) => vars[key] ?? "");
}

function pickWeighted<T extends { weight: number }>(items: readonly T[], rng: Rng): T | undefined {
  const total = items.reduce((s, i) => s + i.weight, 0);
  if (total <= 0) return undefined;
  let at = rng.next() * total;
  for (const item of items) {
    at -= item.weight;
    if (at < 0) return item;
  }
  return items[items.length - 1];
}

/** The event for a round, or null for a quiet one. Pure: everything random comes from `rng`. */
export function drawStory(ctx: StoryContext, rng: Rng): StoryDraw | null {
  const juniors = ctx.agents.filter((a) => a.title === "Intern" || a.title === "Junior");
  const tired = ctx.agents
    .filter((a) => a.roundsInARow >= BALANCE.mood.burnoutRounds)
    .sort((a, b) => b.roundsInARow - a.roundsInARow || a.id.localeCompare(b.id));
  const allTowers = [...ctx.towers, ...ctx.otherTowers];
  const has = (need: StoryCard["needs"][number]): boolean => {
    switch (need) {
      case "tower":
        return ctx.towers.length > 0;
      case "rival":
        return allTowers.length >= 2;
      case "agent":
        return ctx.agents.length > 0;
      case "junior":
        return juniors.length > 0;
      case "tired":
        return tired.length > 0;
      case "auditee":
        return ctx.auditeeId !== null && ctx.agents.some((a) => a.id === ctx.auditeeId);
      case "hackathon":
        return ctx.towers.some((t) => t.hackathonOk);
    }
  };

  // The calendar's own events come first: the last week of a quarter, and of the year.
  const week = ((ctx.roundNumber - 1) % ctx.seasonLength) + 1;
  const season = Math.floor((ctx.roundNumber - 1) / ctx.seasonLength) + 1;
  let card: StoryCard | undefined;
  if (week === ctx.seasonLength) {
    card = storyCard(season % ctx.seasonsPerYear === 0 ? "holiday_party" : "crunch_week");
  } else {
    const quietRounds =
      ctx.lastEventRound === null ? ctx.roundNumber - 1 : ctx.roundNumber - ctx.lastEventRound - 1;
    const forced = quietRounds >= BALANCE.story.maxGap - 1;
    // The draw is made either way, so a forced round and a free one use the stream alike.
    const lucky = rng.chance(BALANCE.story.chance);
    if (!forced && !lucky) return null;
    const pool = STORY_DECK.filter(
      (c) =>
        c.weight > 0 &&
        // Never two crises in a row.
        !(c.type === "crisis" && ctx.lastEventType === "crisis") &&
        c.needs.every(has),
    );
    card = pickWeighted(pool, rng);
  }
  if (!card) return null;

  const tower =
    card.id === "hackathon" ? undefined : card.needs.includes("tower") ? rng.pick(ctx.towers) : undefined;
  let agent: StoryAgent | undefined;
  if (card.needs.includes("junior")) agent = rng.pick(juniors);
  else if (card.needs.includes("tired")) agent = tired[0];
  else if (card.needs.includes("auditee")) agent = ctx.agents.find((a) => a.id === ctx.auditeeId);
  else if (card.needs.includes("agent")) agent = rng.pick(ctx.agents);
  const home = agent ? allTowers.find((t) => t.id === agent.towerId) : tower;
  let rival: StoryTower | undefined;
  if (card.needs.includes("rival")) {
    const others = allTowers.filter((t) => t.id !== home?.id);
    if (others.length === 0) return null;
    rival = rng.pick(others);
  }
  const floorOf = home ?? tower ?? ctx.towers[0];
  const vars: Record<string, string> = {
    tower: (tower ?? home)?.name ?? "",
    agent: agent?.name ?? "",
    rival: rival?.name ?? "",
    floor: String(1 + rng.int(Math.max(1, floorOf?.floors ?? 1))),
    n: String(agent?.roundsInARow ?? 0),
  };
  return {
    eventId: card.id,
    name: card.name,
    type: card.type,
    effect: card.effect,
    feedLine: fillLine(rng.pick(card.lines), vars),
    towerId: tower?.id ?? (card.needs.includes("rival") ? (home?.id ?? null) : null),
    agentId: agent?.id ?? null,
    rivalTowerId: rival?.id ?? null,
  };
}

/** "The Skeptic and the Hype Machine are not speaking": lines for a trait clash on one team. */
export const CLASH_LINES = [
  "The {traitA} and the {traitB} are not speaking. {a} and {b} have moved their chairs apart.",
  "{a} and {b} disagreed about a whiteboard and have not let it go.",
  "{a} ({traitA}) and {b} ({traitB}) took separate lifts this morning.",
];

export function clashLine(rng: Rng, vars: { a: string; b: string; traitA: string; traitB: string }): string {
  return fillLine(rng.pick(CLASH_LINES), vars);
}
