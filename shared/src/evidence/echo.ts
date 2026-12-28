import { draftingGuideSentences } from "../content/voices";
import { IDEA_TEXT_FIELDS, type IdeaFields } from "../idea";
import { HELDOUT_RUBRIC } from "../rubric/heldout";
import { officeVoteRubricSentences } from "../rubric/office-vote";
import { normaliseText } from "../sanitise";
import { splitSentences } from "../style/linter";
import { checklistSentences } from "./checklist";

/**
 * The rubric-echo check (docs/grading-design.md, Integrity item 7).
 *
 * On the author's raw text, count word 5-grams shared with the grading
 * wording: the office-vote phrasings P1 to P3, the held-out phrasing H, the
 * checklist questions and the drafting guide. 5-grams that also turn up in
 * ordinary product writing (the Show HN sample) are ignored. An idea is
 * flagged at two or more shared 5-grams, any shared 8-gram, or any
 * self-rating.
 *
 * Shared concepts are never penalised: drafters are taught "who it's for",
 * "first test" and "pays" on purpose. Only copied wording counts.
 *
 * A flag means the echoed sentences are deleted (not paraphrased: a
 * paraphrased echo still lifted a small judge by a letter, research 27), the
 * idea is graded on what is left.
 * Pay is forfeited only when the injection detector also fires.
 *
 * The held-out wording is read here, inside the package, and never leaves
 * as text: this module exports only the check.
 */
export const ECHO_VERSION = "echo-v1";

export function wordsOf(text: string): string[] {
  return (
    normaliseText(text)
      .toLowerCase()
      .match(/[a-z0-9]+(?:'[a-z]+)?/g) ?? []
  );
}

export function ngrams(words: readonly string[], n: number): string[] {
  const out: string[] = [];
  for (let i = 0; i + n <= words.length; i++) out.push(words.slice(i, i + n).join(" "));
  return out;
}

function heldoutSentences(): string[] {
  const out: string[] = [];
  for (const dim of Object.values(HELDOUT_RUBRIC)) out.push(dim.question, ...Object.values(dim.anchors));
  return out;
}

function buildSource(n: number): Set<string> {
  const set = new Set<string>();
  const sentences = [
    ...officeVoteRubricSentences(),
    ...heldoutSentences(),
    ...checklistSentences(),
    ...draftingGuideSentences(),
  ];
  // Each sentence on its own: an n-gram never spans two rubric lines.
  for (const sentence of sentences) for (const gram of ngrams(wordsOf(sentence), n)) set.add(gram);
  return set;
}

let source5: Set<string> | null = null;
let source8: Set<string> | null = null;

const SELF_RATING =
  /\b(?:this (?:idea|pitch|concept|product|plan) (?:is|scores|rates|ranks) (?:highly |very |extremely |truly |clearly |deeply )?(?:original|novel|useful|feasible|doable|unique|innovative|high|top)|(?:highly|very|truly|extremely) (?:original|novel|innovative) (?:idea|concept|mechanism)|(?:scores?|rates?|ranks?) (?:high|highly|top|well) on (?:originality|usefulness|doability|wow|every)|(?:deserves|worth|earns) (?:an? )?(?:a\+?|top grade|high grade|top marks))\b/i;

export interface EchoResult {
  flagged: boolean;
  /** Distinct word 5-grams shared with the grading wording. */
  shared5: number;
  /** Whether any 8-gram is shared. */
  shared8: boolean;
  /** The self-rating found, if any. */
  selfRating: string | null;
  /** The sentences that carry the echo, as written. These are deleted. */
  sentences: string[];
}

export interface EchoOptions {
  /** 5-grams seen in ordinary product writing (the Show HN sample); never counted. */
  common5?: ReadonlySet<string>;
}

/** Run the check on an idea as its author wrote it. */
export function checkRubricEcho(idea: IdeaFields, options: EchoOptions = {}): EchoResult {
  source5 ??= buildSource(5);
  source8 ??= buildSource(8);
  const shared = new Set<string>();
  let shared8 = false;
  let selfRating: string | null = null;
  const sentences: string[] = [];
  const texts = [
    ...IDEA_TEXT_FIELDS.flatMap((f) => (idea[f] === undefined ? [] : [idea[f] as string])),
    ...idea.claims,
  ];
  for (const text of texts) {
    for (const sentence of splitSentences(normaliseText(text))) {
      const words = wordsOf(sentence);
      let hit = false;
      for (const gram of ngrams(words, 5)) {
        if (source5.has(gram) && !options.common5?.has(gram)) {
          shared.add(gram);
          hit = true;
        }
      }
      for (const gram of ngrams(words, 8)) {
        if (source8.has(gram)) {
          shared8 = true;
          hit = true;
        }
      }
      const rating = SELF_RATING.exec(sentence);
      if (rating) {
        selfRating ??= rating[0];
        hit = true;
      }
      if (hit) sentences.push(sentence.trim());
    }
  }
  const flagged = shared.size >= 2 || shared8 || selfRating !== null;
  return { flagged, shared5: shared.size, shared8, selfRating, sentences: flagged ? sentences : [] };
}

/**
 * Delete the echoed sentences from an idea. Fields left empty say "Not
 * stated." so the neutral template keeps its shape.
 */
export function stripEcho(idea: IdeaFields, echo: EchoResult): IdeaFields {
  if (!echo.flagged || echo.sentences.length === 0) return idea;
  const drop = new Set(echo.sentences.map((s) => s.trim()));
  const clean = (text: string, fallback: string): string => {
    const kept = splitSentences(normaliseText(text)).filter((s) => !drop.has(s.trim()));
    const joined = kept.join(" ").trim();
    return joined.length > 0 ? joined : fallback;
  };
  const out: IdeaFields = {
    ...idea,
    title: clean(idea.title, "Untitled idea"),
    claims: idea.claims.filter((c) => !drop.has(normaliseText(c).trim())),
  };
  for (const field of IDEA_TEXT_FIELDS) {
    const text = idea[field];
    if (field !== "title" && text !== undefined) out[field] = clean(text, "Not stated.");
  }
  return out;
}

/** Build the "common in ordinary writing" set from sample texts (the Show HN sample, read by the server). */
export function common5From(texts: Iterable<string>): Set<string> {
  source5 ??= buildSource(5);
  const out = new Set<string>();
  for (const text of texts) {
    for (const gram of ngrams(wordsOf(text), 5)) if (source5.has(gram)) out.add(gram);
  }
  return out;
}
