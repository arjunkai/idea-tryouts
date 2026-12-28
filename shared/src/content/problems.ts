import { normaliseText } from "../sanitise";
import { cleanTitle, HEADLINE_TITLE_MAX, type Headline } from "./headlines";

/**
 * Problem mining (research 65, section 4; decision 275): lines where somebody says what they lack,
 * taken from public posts, for the six-cell check to hand writers as material. People who have a
 * problem make more novel, more useful ideas than professionals (Poetz & Schreier 2012); no study
 * compares complaint-grounded model ideas with ungrounded ones, so the check measures it.
 *
 * Everything here is rules. A line is cut from a post around a cue ("I wish there was", "is there
 * a tool", "I'd pay"), a pay cue under a negation is dropped ("I wouldn't pay"), lines that say the
 * same are grouped, and each group counts the distinct people behind it: research 65 says to count
 * people, not to trust any "intensity" score. Names are counted and never kept. What comes out is
 * a `Headline`, so it reaches a prompt only through `screenHeadlines`.
 */

export interface MinedPost {
  /** Stable within its source. */
  id: string;
  /** The post's text, plain or HTML. */
  text: string;
  /** Who wrote it, only to count distinct people; never stored. */
  author: string;
  source: string;
  /** YYYY-MM-DD. */
  date: string;
  url: string;
}

export interface MinedProblem extends Headline {
  /** Distinct people who said it. */
  people: number;
}

/** Cues that a sentence names something missing. Matched case-blind on plain text. */
export const PROBLEM_CUES: ReadonlyArray<{ id: string; pattern: RegExp; pay?: true }> = [
  { id: "wish", pattern: /\bi wish (there (was|were|is)|someone would|i could|it (was|were))\b/i },
  { id: "is-there", pattern: /\bis there (a|an|any) (tool|app|service|way|product)\b/i },
  { id: "pay", pattern: /\bi(?:'d| would)(?: happily| gladly)? pay\b/i, pay: true },
  { id: "frustrating", pattern: /\b(so|really|incredibly) (frustrating|annoying|painful)\b/i },
];

/**
 * A pay cue that is no cue: a negation or a doubt in the words just before it ("I wouldn't pay",
 * "not something I would pay for", "not sure why I would pay"). Read on the live sample (decision 275).
 */
const PAY_NEGATED =
  /(\b(not|never|no|why)\b|n't\b)[^.!?]{0,30}\bi(?:'d| would)(?: happily| gladly)? pay\b|\bi(?:'d| would)(?:n't| not| never)\b[^.!?]{0,20}\bpay\b/i;

/** The post as plain text: tags out, entities read, one space between words. */
export function plainPost(text: string): string {
  return normaliseText(
    text
      .replace(/<p>/gi, ". ")
      .replace(/<[^>]{0,200}>/g, " ")
      .replace(/&#x27;|&#39;/g, "'")
      .replace(/&quot;/g, '"')
      .replace(/&gt;/g, ">")
      .replace(/&lt;/g, "<")
      .replace(/&amp;/g, "&"),
  )
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * The first sentence of a post that carries a cue, cleaned and capped as a headline is; null when
 * none does, or when the only cue is a pay cue under a negation.
 */
export function problemLine(text: string): { line: string; cue: string } | null {
  const sentences = plainPost(text).split(/(?<=[.!?])\s+/);
  for (const sentence of sentences) {
    for (const cue of PROBLEM_CUES) {
      if (!cue.pattern.test(sentence)) continue;
      if (cue.pay && PAY_NEGATED.test(sentence)) continue;
      const line = cleanTitle(sentence.replace(/^[.\s]+/, ""));
      if (line.length < 20 || line.length > HEADLINE_TITLE_MAX) continue;
      return { line, cue: cue.id };
    }
  }
  return null;
}

/** Words that carry no meaning of their own here, the cues' words among them, so a cue never makes two lines alike. */
const STOP = new Set(
  (
    "a an the and or of to for in on at is are was were be it i my me we you that this there with any some would could " +
    "wish way tool tools app pay paid really like something thing things just know easy simple use using get can one more"
  ).split(" "),
);

/** The words that carry a line's meaning, for grouping. */
function keyWords(line: string): Set<string> {
  return new Set(
    line
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter((w) => w.length > 2 && !STOP.has(w)),
  );
}

/**
 * Lines whose key words overlap this much (shared over all, Jaccard), on three shared words or
 * more, say the same thing. Shared over the smaller set grouped thirteen unrelated wishes on the
 * live sample (decision 275).
 */
export const SAME_PROBLEM = 0.5;

function overlap(a: Set<string>, b: Set<string>): number {
  let shared = 0;
  for (const w of a) if (b.has(w)) shared += 1;
  if (shared < 3) return 0;
  return shared / (a.size + b.size - shared);
}

/**
 * Posts into problems: each post's cue line, lines that say the same grouped under the first,
 * and the distinct people behind each group counted. Most people first, then newest. Authors are
 * counted here and appear nowhere in what is returned.
 */
export function mineProblems(posts: readonly MinedPost[]): MinedProblem[] {
  const groups: Array<{ problem: Headline; words: Set<string>; people: Set<string> }> = [];
  for (const post of posts) {
    const found = problemLine(post.text);
    if (!found) continue;
    const words = keyWords(found.line);
    const same = groups.find((g) => overlap(g.words, words) >= SAME_PROBLEM);
    if (same) {
      same.people.add(post.author.toLowerCase());
      continue;
    }
    groups.push({
      problem: { id: post.id, title: found.line, source: post.source, date: post.date, url: post.url },
      words,
      people: new Set([post.author.toLowerCase()]),
    });
  }
  return groups
    .map((g) => ({ ...g.problem, people: g.people.size }))
    .sort((a, b) => b.people - a.people || b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
}
