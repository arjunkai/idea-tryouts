/**
 * Style rules. Deterministic, no model calls.
 *
 * Each rule has an id, a case-insensitive pattern, a weight, a scope and a
 * category. Vocabulary weighs 2 in generated text and 3 in the interface.
 */

export type RuleScope = "ui" | "gen" | "both";
export type RuleCategory = "vocabulary" | "weak" | "phrase" | "structure" | "formatting";

export interface StyleRule {
  id: string;
  /** Source for a RegExp, compiled with the flags below. */
  pattern: string;
  /** Extra flags on top of "g". Defaults to "i". */
  flags?: string;
  weight: number;
  /** Weight in interface copy, when it differs. */
  uiWeight?: number;
  scope: RuleScope;
  category: RuleCategory;
  /** Only count in generated text with at least this many words. */
  minWords?: number;
  /** Only count once the pattern appears at least this many times. */
  minCount?: number;
  /** Count at most this many hits, however often the pattern appears. */
  maxCount?: number;
  /** Only count hits beyond this many per 150 words (generated text). */
  allowedPer150Words?: number;
}

const vocab = (id: string, body: string): StyleRule => ({
  id: `vocab.${id}`,
  pattern: `\\b(?:${body})\\b`,
  weight: 2,
  uiWeight: 3,
  scope: "both",
  category: "vocabulary",
});

const weak = (id: string, body: string): StyleRule => ({
  id: `weak.${id}`,
  pattern: `\\b(?:${body})\\b`,
  weight: 1,
  scope: "both",
  category: "weak",
});

const phrase = (id: string, body: string, scope: RuleScope = "both", flags?: string): StyleRule => ({
  id: `phrase.${id}`,
  pattern: body,
  flags,
  weight: 3,
  scope,
  category: "phrase",
});

const VOCABULARY: StyleRule[] = [
  vocab("delve", "delv(?:e|es|ed|ing)"),
  vocab("tapestry", "tapestr(?:y|ies)"),
  vocab("testament", "testament"),
  vocab("intricate", "intricate(?:ly)?|intricac(?:y|ies)"),
  vocab("interplay", "interplay"),
  vocab("meticulous", "meticulous(?:ly)?"),
  vocab("pivotal", "pivotal"),
  vocab("crucial", "crucial(?:ly)?"),
  vocab("vibrant", "vibrant"),
  vocab("enduring", "enduring"),
  vocab("garner", "garner(?:s|ed|ing)?"),
  vocab("bolster", "bolster(?:s|ed|ing)?"),
  vocab("boasts", "boasts?(?=\\s+(?:a|an|the|over|more|\\d))"),
  vocab("underscore", "underscor(?:e|es|ed|ing)"),
  vocab("showcase", "showcas(?:e|es|ed|ing)"),
  vocab("highlighting", "highlighting"),
  vocab("emphasizing", "emphasi[sz]ing"),
  vocab("fostering", "foster(?:s|ed|ing)"),
  vocab("enhance", "enhanc(?:e|es|ed|ing|ement|ements)"),
  vocab("align-with", "align(?:s|ed|ing)? with"),
  vocab("resonate", "resonat(?:e|es|ed|ing)"),
  vocab(
    "landscape",
    "(?:evolving|changing|competitive|digital|current|business|market|tech|ai|today's) landscape",
  ),
  vocab("realm", "realms?"),
  vocab("multifaceted", "multifaceted"),
  vocab("nuanced", "nuanced"),
  vocab("comprehensive", "comprehensive(?:ly)?"),
  vocab("notably", "notably"),
  vocab("valuable-insights", "valuable insights?"),
  vocab("robust", "robust(?:ly)?"),
  vocab("seamless", "seamless(?:ly)?"),
  vocab("leverage", "leverag(?:e|es|ed|ing)"),
  vocab("elevate", "elevat(?:e|es|ed|ing)"),
  vocab("unlock", "unlock(?:s|ed|ing)?"),
  vocab("unleash", "unleash(?:es|ed|ing)?"),
  vocab("empower", "empower(?:s|ed|ing|ment)?"),
  vocab("supercharge", "supercharg(?:e|es|ed|ing)"),
  vocab("game-changer", "game[- ]chang(?:er|ers|ing)"),
  vocab("revolutionary", "revolutionary|revolutioni[sz](?:e|es|ed|ing)"),
  vocab("world-class", "world[- ]class"),
  vocab("cutting-edge", "cutting[- ]edge"),
  vocab("streamline", "streamlin(?:e|es|ed|ing)"),
  vocab("harness", "harness(?:es|ed|ing)?(?=\\s+(?:the|its|their|your|our)\\b)"),
  vocab("embark", "embark(?:s|ed|ing)?"),
  vocab("journey", "(?:your|our|customer|user|learning|wellness|fitness|career|growth|personal) journey"),
  vocab("symphony", "symphony of"),
  vocab("kaleidoscope", "kaleidoscope"),
];

const WEAK: StyleRule[] = [
  weak("quietly", "quietly"),
  weak("dependable", "dependable"),
  weak("practical", "practical"),
  weak("matters", "(?:what|that|really|truly) matters"),
  weak("prioritize", "prioriti[sz](?:e|es|ed|ing)"),
  {
    id: "weak.additionally",
    pattern: "\\bAdditionally\\b",
    flags: "",
    weight: 0.5,
    scope: "both",
    category: "weak",
  },
  {
    id: "weak.curly-quotes",
    pattern: "[\\u2018\\u2019\\u201C\\u201D]",
    weight: 0.5,
    // Model prose only. The interface and the feed templates use curly
    // quotes on purpose (decision 104); decision 19 calibrated this rule
    // on generated text, so generated scores do not move.
    scope: "gen",
    category: "weak",
    minCount: 1,
    // A typographic habit, not a wording one: count it once per text.
    maxCount: 1,
  },
];

const PHRASES: StyleRule[] = [
  phrase("certainly", '(?:^|[.!?]\\s+|"|\\n)Certainly[,!.]', "both", "m"),
  phrase("absolutely", '(?:^|[.!?]\\s+|"|\\n)Absolutely[,!.]', "both", "m"),
  phrase("of-course", '(?:^|[.!?]\\s+|"|\\n)Of course[,!.]', "both", "m"),
  phrase("great-question", "\\bgreat question\\b"),
  phrase("hope-this-helps", "\\bI hope this helps\\b"),
  phrase("would-you-like", "\\bwould you like (?:me )?to\\b"),
  phrase("lets-dive-in", "\\blet'?s dive in\\b"),
  phrase("worth-noting", "\\bit'?s worth noting\\b|\\bit is worth noting\\b"),
  phrase("fast-paced", "\\bin today'?s fast-paced\\b"),
  phrase("in-conclusion", "\\bin conclusion\\b"),
  phrase("end-of-the-day", "\\bat the end of the day\\b"),
  phrase("serves-as", "\\bserv(?:es|ing) as\\b"),
  phrase("stands-as", "\\bstands as\\b"),
  phrase("plays-a-role", "\\bplays? an? (?:crucial|pivotal|key|vital) role\\b"),
  phrase("setting-the-stage", "\\bsett(?:ing|s) the stage for\\b"),
  phrase("marks-a-shift", "\\bmarks? a shift\\b"),
  phrase("evolving-landscape", "\\bevolving landscape\\b"),
  phrase("indelible-mark", "\\bindelible mark\\b"),
  phrase("reflects-broader", "\\breflects? broader\\b"),
  phrase("experts-argue", "\\bexperts argue\\b"),
  phrase("studies-show", "\\bstudies show\\b"),
  phrase("some-critics", "\\bsome critics argue\\b"),
  phrase("oops", "\\boops\\b"),
  phrase("something-went-wrong", "\\bsomething went wrong\\b"),
  phrase("future-of", "\\bwelcome to the future of\\b"),
  phrase("excited-to", "\\bwe(?:'re| are) excited to\\b"),
  phrase("next-level", "\\bto the next level\\b"),
  phrase("supercharge-your", "\\bsupercharge your\\b"),
  phrase("unleash-your", "\\bunleash your\\b"),
  phrase("endless-possibilities", "\\bendless possibilities\\b"),
  phrase("your-journey", "\\byour journey\\b"),
  phrase("nothing-to-see", "\\bnothing to see here\\b"),
  phrase("testament-to", "\\ba testament to\\b"),
  phrase("tapestry-of", "\\ba tapestry of\\b"),
  phrase("get-started", "\\bget started\\b", "ui"),
];

const STRUCTURES: StyleRule[] = [
  {
    id: "structure.not-just",
    // "not just / not only / not merely ... but / it's", also in short grade reasons.
    pattern: "\\bnot (?:just|only|merely)\\b[^.!?\\n]{0,80}?(?:\\bbut\\b|\\bit'?s\\b|\\bit is\\b)",
    weight: 3,
    scope: "both",
    category: "structure",
  },
  {
    id: "structure.its-not-x-its-y",
    pattern: "\\b(?:it|this|that)(?:'s| is|’s) not [^.!?\\n]{1,60}?[,;.:] ?(?:it|this|that)(?:'s| is|’s)\\b",
    weight: 3,
    scope: "both",
    category: "structure",
  },
  {
    id: "structure.no-x-no-y-just-z",
    pattern: "\\bno [\\w' -]{1,30}, no [\\w' -]{1,30}[,.;:] ?just\\b",
    weight: 3,
    scope: "both",
    category: "structure",
  },
  {
    id: "structure.trailing-participle",
    pattern: ", (?:highlighting|underscoring|emphasi[sz]ing|ensuring|reflecting|showcasing|fostering)\\b",
    weight: 3,
    scope: "gen",
    category: "structure",
    minWords: 40,
  },
  {
    id: "structure.setup-reveal",
    pattern: "(?:\\bhere'?s the thing:|\\bthe kicker:|\\bthe best part[:?]|\\bthe result\\?)",
    weight: 3,
    scope: "both",
    category: "structure",
  },
  {
    id: "structure.list-of-three",
    // "X, Y, and Z" / "X, Y and Z": flagged only from two per text.
    pattern: "\\b[\\w'-]+(?: [\\w'-]+)?, [\\w'-]+(?: [\\w'-]+)?,? and [\\w'-]+\\b",
    // Calibrated on 120 Show HN posts (2026-11-26): 21 of them had two or more, so at weight 3
    // this one rule set the human 10th percentile. It now counts from three per text, at weight 1.
    weight: 1,
    scope: "gen",
    category: "structure",
    minWords: 40,
    minCount: 3,
    maxCount: 1,
  },
];

const FORMATTING: StyleRule[] = [
  { id: "format.em-dash", pattern: "\\u2014", weight: 3, scope: "ui", category: "formatting" },
  {
    id: "format.em-dash-gen",
    pattern: "\\u2014",
    weight: 2,
    scope: "gen",
    category: "formatting",
    allowedPer150Words: 1,
  },
  {
    id: "format.emoji-line-start",
    pattern: "^\\s*(?:[-*•]\\s*)?[\\u{1F300}-\\u{1FAFF}\\u{2600}-\\u{27BF}]",
    flags: "mu",
    weight: 3,
    scope: "both",
    category: "formatting",
  },
  {
    id: "format.bold-label-bullet",
    pattern: "^\\s*[-*•]\\s*\\*\\*[^*\\n]+\\*\\*\\s*:",
    flags: "m",
    weight: 3,
    scope: "both",
    category: "formatting",
  },
  {
    id: "format.markdown",
    pattern: "(?:\\*\\*[^*\\n]+\\*\\*|^#{1,6}\\s)",
    flags: "m",
    weight: 2,
    scope: "gen",
    category: "formatting",
  },
];

export const STYLE_RULES: StyleRule[] = [...VOCABULARY, ...WEAK, ...PHRASES, ...STRUCTURES, ...FORMATTING];

export const STYLE_RULES_VERSION = "style-v1";

/**
 * Game terms that would otherwise trip the title-case rule. Award names and
 * a few proper names are meant to be capitalised.
 */
export const UI_ALLOW_LIST: string[] = [
  "Idea of the Round",
  "Most Original",
  "Best Comeback",
  "Sharpest Critic",
  "Your Pick",
  "Pizza Hog",
  "Cheapest Date",
  "Grade Inflation Award",
  "Mean Girl",
  "Participation Trophy",
  "Copycat",
  "Wordiest Pitch",
  "Never Changes Their Mind",
  "Hot Take",
  "Blander Than Before",
  "Rubber Stamp",
  "Night Owl",
  // Season awards and review verdicts: stamps and trophies, capitalised on purpose.
  "Tower of the Season",
  "Employee of the Season",
  "Rookie of the Season",
  "Most Improved",
  "Fairest Grader",
  "Most Built",
  "Needs Improvement",
  "Most Generous Grader",
  "Toughest Grader",
  // The town's levels that are two words: names of what the town has become.
  "Big city",
  "Idea Tryouts",
  "Claude Code",
  "Claude Tower",
  "Ollama Tower",
  "Practice Tower",
  "Gemini Tower",
  "Groq Tower",
  "OpenRouter Tower",
  // Proper names that may follow another word in a button or label.
  "Claude",
  "Ollama",
  "Sonnet",
  "Haiku",
  "Anthropic",
];
