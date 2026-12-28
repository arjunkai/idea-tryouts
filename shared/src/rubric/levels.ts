import { CALIBRATION_EXAMPLES } from "../content/calibration";
import { VOICE_GRADE_REASONS } from "../content/voices";
import { gradesHidden } from "../evidence/marking";
import type { Band, Dimension, Letter } from "../grades";
import type { IdeaGrade, IdeaState, WorldState } from "../state";

/**
 * What a letter means, for a reader (research 98, decision 516). None of six new people could say
 * what a B is worth, so every letter a page shows carries a word, and the idea's panel the sentence.
 *
 * The words are rubric-v2's own levels said shorter (`OFFICE_VOTE_RUBRIC`, phrasing P1): a test holds
 * each to its anchor, so a change to the rubric that isn't made here fails. They never reach a prompt.
 */
export interface Level {
  /** Two to seven words that stand beside the letter. */
  word: string;
  /** The rest of the level, or "" where the word says it all. */
  rest: string;
}

export const LEVELS: Record<Dimension, Record<Band, Level>> = {
  originality: {
    A: { word: "Rare", rest: "Few people would think of it, and it changes how the problem is solved." },
    B: {
      word: "Uncommon",
      rest: "A known approach with one real change to how it works or who it serves.",
    },
    C: {
      word: "Ordinary",
      rest: "A known approach moved to a nearby market, or with a small feature added.",
    },
    D: { word: "Like many", rest: "Close to products many people already use." },
    F: { word: "Already exists", rest: "" },
  },
  usefulness: {
    A: {
      word: "Clearly fixes it",
      rest: "People meet it often and pay for a worse fix today.",
    },
    B: { word: "Mostly fixes it", rest: "People would switch, though they cope today." },
    C: { word: "Helps a little", rest: "Nice to have; tried if free." },
    D: { word: "Loosely fits", rest: "Or the problem is rare and cheap." },
    F: { word: "Misses it", rest: "Or nobody has it." },
  },
  doability: {
    A: {
      word: "Test it within a month",
      rest: "A few hundred dollars, common skills, no rules against it.",
    },
    B: { word: "A few months", rest: "Some specialist skill; nobody involved would object." },
    C: {
      word: "Needs money, a partner or a licence",
      rest: "Or hard technology, or some involved would resist it.",
    },
    D: { word: "Years away", rest: "Or large funding, a breakthrough, or strong resistance." },
    F: { word: "Not possible or legal today", rest: "" },
  },
  wow: {
    A: { word: "The one people would bring up", rest: "" },
    B: { word: "Among the more striking", rest: "" },
    C: { word: "About as memorable as the rest", rest: "" },
    D: { word: "Less memorable than most", rest: "" },
    F: { word: "One people would avoid", rest: "" },
  },
};

/**
 * The four lines as a page names them. "Wow" is the name the graders are asked by
 * (`DIMENSION_LABELS`, which the prompts read and which stays); the published rubric calls it
 * "Talked about", which says what is asked.
 */
export const LINE_NAMES: Record<Dimension, string> = {
  originality: "Originality",
  usefulness: "Usefulness",
  doability: "Doability",
  wow: "Talked about",
};

export const BAND_ORDER: readonly Band[] = ["A", "B", "C", "D", "F"];

const band = (letter: Letter): Band => letter[0] as Band;

export function levelOf(line: Dimension, letter: Letter): Level {
  return LEVELS[line][band(letter)];
}

/**
 * How many graders chose the level a shown letter stands at. The letter is their average, evened out
 * for harsh and kind graders, so it can be one that nobody gave (15 of 89 ideas on one line, research
 * 98): "split" when they stood on both sides of it, "moved" when the evening-out carried it past them.
 */
export type LevelCount =
  | { kind: "gave"; count: number; of: number }
  | { kind: "split" | "moved"; of: number };

export function gradersAtLevel(
  grades: readonly Pick<IdeaGrade, "grades">[],
  line: Dimension,
  shown: Letter,
): LevelCount | null {
  if (grades.length === 0) return null;
  const at = BAND_ORDER.indexOf(band(shown));
  const places = grades.map((g) => BAND_ORDER.indexOf(band(g.grades[line].letter)));
  const count = places.filter((p) => p === at).length;
  if (count > 0) return { kind: "gave", count, of: grades.length };
  return {
    kind: places.some((p) => p < at) && places.some((p) => p > at) ? "split" : "moved",
    of: grades.length,
  };
}

export interface LetterCounts {
  ideas: number;
  /** Practice ideas are counted only in a town with no real one: the two are never mixed. */
  practice: boolean;
  /** Graded practice ideas left out because the town has real ones, for the page to say so. */
  leftOut: number;
  lines: Record<Dimension, Record<Band, number>>;
}

/** How this town's graded ideas fall on each line, so a letter has something to stand beside. Null before any. */
export function letterCounts(state: WorldState): LetterCounts | null {
  const graded = Object.values(state.ideas).filter(
    (i): i is IdeaState & { score: NonNullable<IdeaState["score"]> } =>
      Boolean(i.score) && i.mergedInto === null && !gradesHidden(state, i.roundId),
  );
  const real = graded.filter((i) => !i.mock);
  const pool = real.length > 0 ? real : graded;
  if (pool.length === 0) return null;
  const none = (): Record<Band, number> => ({ A: 0, B: 0, C: 0, D: 0, F: 0 });
  const lines: LetterCounts["lines"] = {
    originality: none(),
    usefulness: none(),
    doability: none(),
    wow: none(),
  };
  for (const idea of pool)
    for (const line of Object.keys(lines) as Dimension[]) lines[line][band(idea.score.dimLetters[line])] += 1;
  return {
    ideas: pool.length,
    practice: real.length === 0,
    leftOut: graded.length - pool.length,
    lines,
  };
}

const plain = (text: string): string =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}$]+/gu, " ")
    .trim();
const EXAMPLES: ReadonlySet<string> = new Set(
  [
    ...VOICE_GRADE_REASONS.map((e) => e.reason),
    // The three ideas graded in every judge's prompt, to set the scale, get copied too, if far less.
    ...CALIBRATION_EXAMPLES.flatMap((e) => Object.values(e.grades).map((g) => g.reason)),
  ].map(plain),
);

/**
 * Whether a grader handed back one of the prompt's own example reasons, word for word, instead of a
 * reason about the idea: at least 68 of 1,880 real reasons did (research 98). A page then says so,
 * since the sentence is about a different product.
 */
export function copiedReason(reason: string): boolean {
  return EXAMPLES.has(plain(reason));
}
