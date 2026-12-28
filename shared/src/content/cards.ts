import type { Rng } from "../rng";
import { IDEA_FOCUSES, type IdeaFocusId } from "./focus";

/**
 * The combination card (research 65, section 2; decision 264): each writer gets one person, one
 * job they are trying to get done and one place in their week where it happens, drawn apart from
 * every other writer's. Plain prompting gives "AI for X" whether a model is asked for five ideas
 * or fifty; a venture studio (PSL) breaks that by combining a vertical, a job title and a workflow
 * before any idea is written. The lists follow the idea focus as seeds do: a line that
 * contradicts the focus is taken away, and nothing is ever put in its place.
 */

export const CARD_WHO: readonly string[] = [
  "a night-shift nurse",
  "a school's office manager",
  "a plumber with two vans",
  "a church treasurer",
  "a self-employed translator",
  "a landlord with three flats",
  "a youth football coach",
  "a care home's activities lead",
  "a food-truck owner",
  "a wedding photographer",
  "a PhD student",
  "a freelance bookkeeper",
  "a small-town librarian",
  "a dog groomer",
  "a community choir's organiser",
  "a primary-school teacher",
  "an allotment society's secretary",
  "an independent pharmacist",
  "a driving instructor",
  "a tattoo studio owner",
  "a farm shop's manager",
  "a hostel manager",
  "someone caring for a parent with dementia",
  "a hospital porter",
  "a court interpreter",
  "a museum's volunteer coordinator",
  "a bike courier",
  "a market stallholder",
  "a live-sound engineer",
  "a vet who works alone",
  "a lettings clerk",
  "a supply teacher",
  "a recruiter at a ten-person agency",
  "a gym's front-desk worker",
  "a removals firm's owner",
  "a theatre's box-office manager",
  "a beekeeper who sells at markets",
  "a funeral director",
  "a podcast producer",
  "a locksmith",
];

export const CARD_JOBS: readonly string[] = [
  "get paid on time",
  "stop double bookings",
  "prove what was done and when",
  "find the one document fast",
  "know what to reorder",
  "hand over cleanly at the end of a shift",
  "keep regulars coming back",
  "answer the same question less often",
  "chase a reply that never came",
  "fill a last-minute gap",
  "spot a mistake before it costs money",
  "decide what to drop this week",
  "keep a promise made over the phone",
  "split a cost fairly",
  "get a straight answer from a big company",
  "keep up with a rule that just changed",
  "price a job without underquoting",
  "keep a record an inspector will ask for",
  "turn a busy hour into more sales",
  "plan around the weather",
  "keep two lists in step",
  "explain a delay to a customer",
  "train a new starter",
  "say no without losing the customer",
  "find out who to ask",
  "get through a long form",
  "remember what a customer said last time",
  "spread the work evenly",
  "find a cheaper supplier",
  "know whether last month made money",
];

export const CARD_WORKFLOWS: readonly string[] = [
  "at the end of a shift",
  "on a phone call while their hands are full",
  "in a group chat that runs all day",
  "in a shared spreadsheet three people edit",
  "on paper forms filled in at the counter",
  "on a whiteboard by the back door",
  "in a weekly email to forty people",
  "in photos taken on a phone and never sorted",
  "in a Monday-morning catch-up",
  "in an invoice sent from a template",
  "in a calendar shared with family",
  "in a monthly bank statement",
  "in voice notes",
  "in a notebook kept in a coat pocket",
  "on a booking site that takes a cut",
  "in a stock count done by hand",
  "on a handover sheet",
  "in a quote typed up after a site visit",
  "in receipts kept in a shoebox",
  "in the queue at opening time",
  "on a rota stuck to the fridge",
  "texting customers one by one",
  "in a tax return once a year",
  "in an inbox with 2,000 unread",
  "when a delivery arrives while they are out",
  "on a printed price list",
  "in the van between jobs",
  "in a paper diary at the front desk",
];

/** Lines that contradict a focus and are not drawn under it (none yet: a line is dropped, never replaced). */
const CARD_DROPS: Record<IdeaFocusId, readonly string[]> = {
  ai_build: [],
  software: [],
  local: [],
  anything: [],
  worlds: [],
};

export interface CombinationCard {
  /** Null when the round has a brief of its own: the people come from the brief (decision 271). */
  who: string | null;
  job: string;
  workflow: string;
}

/** The lists a focus draws from: every line, less the few that contradict the focus. */
export function cardListsFor(focus: IdeaFocusId): { who: string[]; job: string[]; workflow: string[] } {
  // A seed the focus drops is dropped from the card too, so the two can never disagree.
  const drops = new Set([...CARD_DROPS[focus], ...IDEA_FOCUSES[focus].drops]);
  const keep = (list: readonly string[]): string[] => list.filter((line) => !drops.has(line));
  return { who: keep(CARD_WHO), job: keep(CARD_JOBS), workflow: keep(CARD_WORKFLOWS) };
}

/**
 * One person, one job and one workflow, from the writer's own stream. When the round has a brief of
 * its own, no person is drawn (decision 271): a drawn person pulled ideas off briefs that name who
 * they are for (decision 270), so the who comes from the brief and the card gives the job and the
 * moment.
 */
export function drawCard(rng: Rng, focus: IdeaFocusId = "anything", briefGiven = false): CombinationCard {
  const lists = cardListsFor(focus);
  const who = briefGiven ? null : rng.pick(lists.who);
  return { who, job: rng.pick(lists.job), workflow: rng.pick(lists.workflow) };
}

/** The card as the writer reads it. */
export function describeCard(card: CombinationCard): string {
  return `Your card: ${card.who ?? "whoever the brief is for"}, who needs to ${card.job}, ${card.workflow}.`;
}

/**
 * Titles plain prompting gives over and over (research 65, section 2: "AI for X" at any count).
 * Matched by rules on the writer's titles and taken out before any are described; a frontier
 * model is also told them, a small model never is (naming a word to a small model can make it
 * more likely: prompts.ts).
 */
export const CLICHE_RULES: ReadonlyArray<{ id: string; pattern: RegExp; words: string }> = [
  { id: "ai-powered", pattern: /\bai[- ]?(powered|driven|based)\b/i, words: "AI-powered" },
  { id: "ai-for", pattern: /\bai (for|that)\b/i, words: "AI for X" },
  {
    id: "brand-for",
    pattern: /\b(uber|airbnb|tinder|netflix|spotify|duolingo|linkedin|tiktok) (for|of)\b/i,
    words: "Uber for X",
  },
  { id: "copilot", pattern: /\b(co-?pilot|chat ?bot|gpt)\b/i, words: "copilot, chatbot" },
  { id: "smart", pattern: /\bsmart\s+\w/i, words: "Smart X" },
  {
    id: "platform",
    pattern: /\b(platform|marketplace|super ?app|ecosystem)\b/i,
    words: "platform, marketplace",
  },
  { id: "one-stop", pattern: /\b(all[- ]in[- ]one|one[- ]stop)\b/i, words: "all-in-one" },
  { id: "hub", pattern: /\b\w+ ?hub\b/i, words: "X Hub" },
  { id: "revolution", pattern: /\b(revolutioni[sz]|disrupt|reimagin|next[- ]gen)/i, words: "revolutionise" },
];

/** The clichés a title hits, by id; empty when it hits none. */
export function clicheHits(title: string): string[] {
  return CLICHE_RULES.filter((r) => r.pattern.test(title)).map((r) => r.id);
}
