import type { Rng } from "../rng";
import { IDEA_FOCUSES, type IdeaFocusId } from "./focus";

/** Idea seeds for the "draft alone" step. */

export const SEED_WORDS: string[] = `laundromat, beekeeping, night shift, receipts, lost luggage, compost,
bus stop, wedding speech, parking ticket, swimming pool, landlord, sourdough,
piano lessons, jury duty, moving day, vending machine, allotment, hearing
aid, school run, chess club, dog walker, hospital waiting room, flat tyre,
second-hand bikes, choir, umbrella, fire drill, elevator, pawn shop,
karaoke, toll road, library fines, ice rink, snow day, tax return, tattoo,
farmers market, ferry, bowling alley, thermostat, voicemail, recycling bin,
cemetery, rooftop, apprentice, lunchbox, power cut, garden shed, typewriter,
night bus, tailor, food truck, pharmacy queue, birthday card, hostel,
fishing licence, car boot sale, mechanic, crossword, ski lift, roommate,
dentist, plumber, scrapyard, train delay, overdraft, lighthouse, notary,
paper round, bird feeder, stamp collection, oil change, vet bill, carpool,
spare key, school uniform, tool library, bake sale, laundry pile, quiz
night, broken zip, hand-me-downs, garage door, refill station, street
market, care home, first apartment, cold call, warranty card, lost dog,
shoe repair, ferry timetable, blood donor, campsite, haircut, dry cleaner,
church hall, rent day, scaffolding, bus pass, model trains, pothole,
heirloom, lunch break, tip jar, mailbox, wet paint, foster cat`
  .split(",")
  .map((s) => s.replace(/\s+/g, " ").trim())
  .filter(Boolean);

export const SEED_CONSTRAINTS: string[] = [
  "It must work without a smartphone.",
  "It must cost the customer less than $5.",
  "The first version can be built in one weekend.",
  "It must work in a town of 2,000 people.",
  "It can only use email.",
  "Nobody may need to create an account.",
  "It must make money from day one.",
  "It must be run by one person, part time.",
  "It has to work offline.",
  "The customer is over 70.",
  "The customer is under 12, and a parent pays.",
  "It can't use any AI.",
  "It must fit on a single printed page.",
  "It must be something you can sell at a market stall.",
  "It must use something people already throw away.",
  "It must be done in under five minutes.",
  "It has to be useful exactly once a year.",
  "It must work for people who don't speak the local language.",
  "It must be legal in every country.",
  "It has to be physical, not software.",
  "It must start with ten customers you could name.",
  "It uses only a spreadsheet.",
  "It has to work during a power cut.",
  "It must be boring on purpose.",
  "The customer is a small business with one employee.",
  "It must be cheaper than the thing it replaces.",
  "It has to be shared between neighbours.",
  "It must run entirely by text message.",
  "It has to be done in public.",
  "It must save someone at least an hour a week.",
];

export const SEED_FIELDS: string[] = `air traffic control,
beekeeping, airline loyalty schemes, libraries, pawnbroking, insurance
pools, sports leagues, wine auctions, blood banks, theatre understudies,
tool hire, seed banks, carpools, credit unions, lost property offices,
pub quizzes, emergency triage, chess clubs, choirs, laundromats, deposit
return schemes, ride shares, time banks, apprenticeships, dating apps,
volunteer fire brigades, school timetables, restaurant kitchens (brigade
system), farmers' cooperatives, rental cars, warranty schemes, subscription
boxes, flea markets, bounty hunting, lottery syndicates, recipe swaps,
public allotments, theme park queues, couriers`
  .split(",")
  .map((s) => s.replace(/\s+/g, " ").trim())
  .filter(Boolean);

export const SEED_NEGATIVES: string[] = [
  "Not an app.",
  "Not a marketplace.",
  "Not a subscription.",
  "Not a chatbot or an AI assistant.",
  "Not for startups or developers.",
  "Not a social network.",
  'Nothing with "smart" in the name.',
  "Not a dashboard.",
  "No ads.",
  "Not for people who already love technology.",
];

/**
 * Chores people still do by hand: seed material for the "build with AI
 * tools" focus only (research 38, "Proposed presets"). Each is a job, not a
 * product, so it starts a draft without naming its answer.
 */
export const SEED_CHORES: string[] = [
  "chasing unpaid invoices",
  "renaming scanned receipts",
  "copying orders from email into a spreadsheet",
  "writing the same quote for the tenth time",
  "matching bank lines to receipts",
  "filling a rota by phone",
  "answering the same five customer questions",
  "sorting four thousand photos after a job",
  "writing up meeting notes nobody reads",
  "checking ten supplier price lists every week",
  "reminding people about appointments",
  "turning a voice memo into a to-do list",
  "collecting forty permission slips",
  "keeping a reading list in open browser tabs",
  "re-typing a paper form into a website",
  "writing show notes for a podcast",
  "reading every review to find the complaints",
  "booking the same room every Thursday",
  "tracking who has paid their subs",
  "comparing two versions of a contract",
  "tidying a mailing list before a newsletter",
  "logging mileage for a tax return",
  "translating a menu for visitors",
  "making a weekly report from three exports",
  "finding a free hour in five diaries",
  "labelling files so they can be found again",
  "checking a spreadsheet for broken sums",
  "writing a reference for a former employee",
  "planning a week of meals from what is in the fridge",
  "working out who owes what after a trip",
];

export type SeedKind = "word" | "constraint" | "field" | "negative" | "chore";
export interface Seed {
  kind: SeedKind;
  text: string;
}

/** How often a draft also gets a negative constraint. */
export const NEGATIVE_SEED_RATE = 0.25;

/** The lists a focus draws from: every seed stays, less the few that contradict the focus. */
export function seedListsFor(focus: IdeaFocusId): Record<SeedKind, string[]> {
  const info = IDEA_FOCUSES[focus];
  const keep = (list: string[]): string[] => list.filter((text) => !info.drops.includes(text));
  return {
    word: SEED_WORDS,
    constraint: keep(SEED_CONSTRAINTS),
    field: SEED_FIELDS,
    negative: keep(SEED_NEGATIVES),
    chore: info.chores ? SEED_CHORES : [],
  };
}

/**
 * One item from two or three of the lists, plus a negative constraint about
 * one draft in four. The lists follow the idea focus: a constraint that
 * contradicts it is not drawn, and nothing else is taken away (seeds are
 * what keep a narrow ask from giving one idea twelve times: research 38,
 * 5.6). With no focus given the draw is the one the town always made.
 */
export function drawSeeds(rng: Rng, focus: IdeaFocusId = "anything"): Seed[] {
  const lists = seedListsFor(focus);
  const order: SeedKind[] = [
    "word",
    "constraint",
    "field",
    ...(lists.chore.length > 0 ? (["chore"] as const) : []),
  ];
  const kinds = rng.shuffle<SeedKind>(order).slice(0, rng.chance(0.5) ? 3 : 2);
  const seeds: Seed[] = [];
  for (const kind of order) {
    if (!kinds.includes(kind)) continue;
    seeds.push({ kind, text: rng.pick(lists[kind]) });
  }
  if (rng.chance(NEGATIVE_SEED_RATE)) seeds.push({ kind: "negative", text: rng.pick(lists.negative) });
  return seeds;
}

export function describeSeed(seed: Seed): string {
  switch (seed.kind) {
    case "word":
      return `A word to start from: ${seed.text}.`;
    case "constraint":
      return `A constraint: ${seed.text}`;
    case "field":
      return `Borrow a mechanism from: ${seed.text}.`;
    case "negative":
      return `Stay away from the default: ${seed.text}`;
    case "chore":
      return `A chore someone still does by hand: ${seed.text}.`;
  }
}
