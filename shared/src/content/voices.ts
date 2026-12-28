import type { Rng } from "../rng";

/**
 * Voice examples for in-game prompts. Two or three
 * are shown at a time, rotated by seed, so outputs don't copy one of them.
 *
 * These were drafted to match the style rules, not collected from real
 * people. Don't label them as human data.
 */

export const VOICE_PITCHES: string[] = [
  "Tool Shelf. A lending shelf in the lobby of apartment blocks: drills, ladders, a steam cleaner. $3 a month per flat, paid with the rent. For renters who need a drill twice a year and have nowhere to keep one.",
  "Late Bus Bakery. A van that sells yesterday's bread at the last bus stop of the night routes, half price. For shift workers going home at 1am when every shop is shut.",
  "Second Coat. A paint-swap shelf at hardware stores. Bring half a tin you'll never use, take someone else's. The store gets foot traffic; you get free paint for the shed.",
  "Quiet Hour Gym. Off-peak gym slots sold to people with autism or anxiety: no music, low lights, eight people max. Gyms fill dead hours.",
  "Receipt Twin. You forward a receipt by email, and it tells you if the warranty runs out in the next 30 days. For people who bought a fridge in 2023 and can't remember when.",
];

export const VOICE_CRITIQUES: string[] = [
  "Nobody pays monthly for something they use twice a year. Charge per borrow, $2. Keep the lobby idea, it's the whole point.",
  "Bakeries throw stale bread out because selling it cheap eats into full-price sales. Ask one bakery if they'd do it before you buy a van. The late-route angle is good.",
  "Who checks the paint isn't dried out? Add a stir-and-sniff rule at the counter. The foot-traffic pitch to the store is strong.",
  "You'd be asking gyms to turn away members for an hour. Start with one gym that's empty at 2pm anyway. Eight people max is the right number.",
];

export interface GradeReasonExample {
  dimension: string;
  reason: string;
  letter: string;
}
export const VOICE_GRADE_REASONS: GradeReasonExample[] = [
  {
    dimension: "Usefulness",
    reason: "People already pay a locksmith $80 for the same thing, so the need is real.",
    letter: "B+",
  },
  {
    dimension: "Originality",
    reason: "Tool libraries exist in a lot of cities; putting one in the lobby is the new bit.",
    letter: "B-",
  },
  {
    dimension: "Doability",
    reason: "One shelf, one padlock and a spreadsheet gets you a test this month.",
    letter: "A-",
  },
  { dimension: "Wow", reason: "Nice to have, but nobody will tell a friend about it.", letter: "C+" },
  { dimension: "Usefulness", reason: "I can't name who has this problem.", letter: "D" },
  { dimension: "Originality", reason: "This is a food delivery app with a different colour.", letter: "F" },
];

export const VOICE_NARRATOR: string[] = [
  "The Groq intern posts an A on originality. The Claude tower goes quiet.",
  "Two towers pitch the same laundromat idea. One of them gets there first.",
  "Ollama's night shift turns in three ideas and a tidy kitchen.",
  "The Skeptic hands out four Ds and goes to lunch.",
  "Round 12 is over. The paint swap wins, and nobody saw it coming.",
];

export const VOICE_LESSONS: string[] = [
  "Name the user. 'Busy people' isn't anyone.",
  "If I can't think of a cheap way to test it, I don't understand it yet.",
  "Price it per use when people use it rarely.",
  "People who already pay for a bad fix are the easiest first customers.",
];

/** Two or three examples, chosen by the round's seed. */
export function rotateExamples<T>(examples: readonly T[], rng: Rng, count = 2): T[] {
  return rng.sample(examples, Math.min(count, examples.length));
}

/**
 * What makes an idea good, in short, for drafting and revising prompts. Plain wording on purpose.
 * Problem first since draft@4 (research 47, 6.1; decision 197): good ideas come
 * from a real problem a few people want solved badly, and real signal is a
 * commitment, not an opinion.
 */
export const IDEA_GUIDE_SHORT = [
  "A good idea starts from a problem, not a product. A small group of people has a real, costly problem. The product solves it clearly better than what they do now. You can reach those people and charge them. And a small team could start it soon.",
  "Start with one time it went wrong: a person, a day, a place, and what it cost them. If you can't tell it as something that happened, you don't have the problem yet.",
  'Name a small group who want it solved badly, and where you would find ten of them this week. Never "everyone".',
  'Say what they do about it today and what that costs them. People already paying for a bad fix are the best sign. "Nothing" is a warning.',
  "Be specific about what it does and how it works.",
  "Name the change that makes it possible or needed now: a price, a rule, a tool or a habit, and roughly when it changed.",
  "The first test asks people for something real: money, their time, or their name on it. Opinions are free to give and mean little. Set the result that says carry on and the one that says stop before you start, as numbers.",
  "Watch for traps: a pleasant idea many have tried, a technology hunting for a problem, a marketplace with no plan for its first side, and customers who like it but won't pay.",
  "New is only worth something if the idea still works.",
].join("\n");

/** Every sentence of the drafting guide; the echo check in chunk 02 reads this. */
export function draftingGuideSentences(): string[] {
  return IDEA_GUIDE_SHORT.split(/\n|(?<=[.!?])\s+/).filter((s) => s.trim().length > 0);
}

export const CRITIQUE_LENSES = [
  {
    id: "user",
    label: "The user",
    instruction: "Read it as the person it's for. Would you bother, and what would stop you?",
  },
  {
    id: "feasibility",
    label: "Feasibility",
    instruction: "Read it as the person who has to build and run it. What breaks first?",
  },
  {
    id: "competitor",
    label: "A competitor",
    instruction: "Read it as someone already selling to these customers. Why would they stay with you?",
  },
  { id: "sceptic", label: "A sceptic", instruction: "Assume it fails in a year. What was the reason?" },
] as const;
export type CritiqueLensId = (typeof CRITIQUE_LENSES)[number]["id"];
