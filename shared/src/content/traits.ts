/** Traits. The prompt line goes in the stable part of an agent's prompt. */

export const TRAIT_IDS = [
  "Contrarian",
  "Team Player",
  "Lone Wolf",
  "Perfectionist",
  "Hype Machine",
  "Skeptic",
  "Penny Pincher",
  "Big Thinker",
  "Customer Whisperer",
  "Tinkerer",
  "Storyteller",
  "Minimalist",
  "Night Owl",
  "Early Bird",
  "Copycat",
  "Nervous",
] as const;
export type TraitId = (typeof TRAIT_IDS)[number];

export interface Trait {
  id: TraitId;
  promptLine: string;
  /**
   * The line the writing prompts use instead, where `promptLine` would contradict them (decision
   * 284): the writer lists candidates and the town picks, and the guide asks for a small group.
   */
  draftLine?: string;
  /** Plain description of the number changes; the balance file in chunk 03 gives them values. */
  modifiers: string;
  clashesWith: TraitId[];
  /** Offset, in grade points, to grades a mock grader gives. Never applied to real agents. */
  mockGradeOffset: number;
}

export const TRAITS: Record<TraitId, Trait> = {
  Contrarian: {
    id: "Contrarian",
    promptLine: "Before you settle, flip the obvious answer and see if the reverse works.",
    modifiers: "novelty +, grades it gives −0.2",
    clashesWith: ["Team Player"],
    mockGradeOffset: -0.2,
  },
  "Team Player": {
    id: "Team Player",
    promptLine: "Build on what's already good. Name the one thing you'd keep.",
    modifiers: "critique harshness −, mood from team wins +",
    clashesWith: ["Contrarian", "Lone Wolf"],
    mockGradeOffset: 0,
  },
  "Lone Wolf": {
    id: "Lone Wolf",
    promptLine: "Ignore what's popular. Pick the idea nobody else in the room would.",
    draftLine: "Ignore what's popular. Write the ideas nobody else in the room would.",
    modifiers: "novelty +, mood from team events −",
    clashesWith: ["Team Player"],
    mockGradeOffset: 0,
  },
  Perfectionist: {
    id: "Perfectionist",
    promptLine: "Cut anything vague. Every sentence should be checkable.",
    modifiers: "doability grades received +, speed − (longer outputs)",
    clashesWith: ["Hype Machine"],
    mockGradeOffset: 0,
  },
  "Hype Machine": {
    id: "Hype Machine",
    promptLine: "Sell it. Lead with why someone would want it today.",
    modifiers: "wow +, grades it gives +0.3",
    clashesWith: ["Perfectionist", "Skeptic"],
    mockGradeOffset: 0.3,
  },
  Skeptic: {
    id: "Skeptic",
    promptLine: "Assume it fails. Say why, then say what would fix that.",
    modifiers: "critique strength +, grades it gives −0.3",
    clashesWith: ["Hype Machine"],
    mockGradeOffset: -0.3,
  },
  "Penny Pincher": {
    id: "Penny Pincher",
    promptLine: "Keep it cheap to start. Name the first $100 you'd spend.",
    modifiers: "doability +, wow −",
    clashesWith: ["Big Thinker"],
    mockGradeOffset: 0,
  },
  "Big Thinker": {
    id: "Big Thinker",
    promptLine: "Think about the version that serves a million people.",
    draftLine: "Start with a small group who want it badly, and say how it could grow from there.",
    modifiers: "wow +, doability −",
    clashesWith: ["Penny Pincher"],
    mockGradeOffset: 0,
  },
  "Customer Whisperer": {
    id: "Customer Whisperer",
    promptLine: "Name one real person who has this problem and what they do now.",
    modifiers: "usefulness +",
    clashesWith: [],
    mockGradeOffset: 0,
  },
  Tinkerer: {
    id: "Tinkerer",
    promptLine: "Describe how it actually works, step by step.",
    modifiers: "doability +",
    clashesWith: [],
    mockGradeOffset: 0,
  },
  Storyteller: {
    id: "Storyteller",
    promptLine: "Pitch it like you're telling a friend over lunch.",
    modifiers: "wow +, length +",
    clashesWith: ["Minimalist"],
    mockGradeOffset: 0,
  },
  Minimalist: {
    id: "Minimalist",
    promptLine: "Use as few words as you can. One idea, one sentence each.",
    modifiers: "length −, tokens −",
    clashesWith: ["Storyteller"],
    mockGradeOffset: 0,
  },
  "Night Owl": {
    id: "Night Owl",
    promptLine: "You do your best work late. Take one risk you wouldn't take at noon.",
    modifiers: "novelty +, mood during night shift +",
    clashesWith: ["Early Bird"],
    mockGradeOffset: 0,
  },
  "Early Bird": {
    id: "Early Bird",
    promptLine: "Start from the simplest version you could ship tomorrow.",
    modifiers: "doability +, mood during night shift −",
    clashesWith: ["Night Owl"],
    mockGradeOffset: 0,
  },
  Copycat: {
    id: "Copycat",
    promptLine: "Find something that works somewhere else and move it here.",
    modifiers: "Copycat award chance +, novelty −",
    clashesWith: ["Lone Wolf"],
    mockGradeOffset: 0,
  },
  Nervous: {
    id: "Nervous",
    promptLine: "Double-check your claims. Leave out anything you're unsure of.",
    modifiers: "unverified claims −, mood swings +",
    clashesWith: [],
    mockGradeOffset: 0,
  },
};
