import { countWords } from "../idea";
import { type RuleCategory, STYLE_RULES, type StyleRule, UI_ALLOW_LIST } from "./slop-rules";

/**
 * The style linter. Used in three places: a test
 * over every interface string, a check on every generated text at runtime,
 * and the eval report's "AI-ism rate".
 */

export interface StyleMatch {
  index: number;
  length: number;
  text: string;
}

export interface StyleHit {
  ruleId: string;
  category: RuleCategory;
  weight: number;
  count: number;
  matches: StyleMatch[];
}

export interface StyleThresholds {
  /** At or above: fine. */
  fineAt: number;
  /** Below: fails, and the runtime loop acts. Between the two: flagged in the eval only. */
  failBelow: number;
  /** Short texts are scored as if they had at least this many words. */
  minWords: number;
  /** True until the pass line has been calibrated on real human text. */
  provisional: boolean;
}

/** Defaults from the spec. `config/style-thresholds.json` holds the calibrated values. */
export const DEFAULT_STYLE_THRESHOLDS: StyleThresholds = {
  fineAt: 80,
  failBelow: 60,
  minWords: 150,
  provisional: true,
};

export interface GenLintResult {
  words: number;
  hits: StyleHit[];
  penalty: number;
  /** Penalty per 1,000 words. */
  density: number;
  /** 100 × exp(−0.04 × density). */
  score: number;
  verdict: "fine" | "flagged" | "fail";
  /** Sentence lengths too even (coefficient of variation under 0.3 over five or more sentences). */
  evenSentences: boolean;
  /** At least one hit of weight 2 or more: counts towards the AI-ism rate. */
  hasAiIsm: boolean;
}

const compiled = new Map<string, RegExp>();
function regexFor(rule: StyleRule): RegExp {
  let re = compiled.get(rule.id);
  if (!re) {
    const flags = new Set(`g${rule.flags ?? "i"}`.split(""));
    re = new RegExp(rule.pattern, [...flags].join(""));
    compiled.set(rule.id, re);
  }
  re.lastIndex = 0;
  return re;
}

function findMatches(rule: StyleRule, text: string): StyleMatch[] {
  const re = regexFor(rule);
  const out: StyleMatch[] = [];
  for (const m of text.matchAll(re)) {
    out.push({ index: m.index ?? 0, length: m[0].length, text: m[0] });
  }
  return out;
}

function stripAllowed(text: string, allow: readonly string[]): string {
  let out = text;
  for (const term of allow) {
    // Keep the length so match positions still point into the original text.
    out = out.split(term).join(" ".repeat(term.length));
  }
  return out;
}

export function splitSentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

function sentenceLengthCv(text: string): number | null {
  const lengths = splitSentences(text)
    .map(countWords)
    .filter((n) => n > 0);
  if (lengths.length < 5) return null;
  const mean = lengths.reduce((s, x) => s + x, 0) / lengths.length;
  if (mean === 0) return null;
  const variance = lengths.reduce((s, x) => s + (x - mean) ** 2, 0) / lengths.length;
  return Math.sqrt(variance) / mean;
}

function collectHits(text: string, scope: "ui" | "gen", allow: readonly string[]): StyleHit[] {
  const words = countWords(text);
  const scan = stripAllowed(text, allow);
  const hits: StyleHit[] = [];
  for (const rule of STYLE_RULES) {
    if (rule.scope !== "both" && rule.scope !== scope) continue;
    if (scope === "gen" && rule.minWords !== undefined && words < rule.minWords) continue;
    let matches = findMatches(rule, scan);
    if (matches.length === 0) continue;
    if (rule.minCount !== undefined && matches.length < rule.minCount) continue;
    if (scope === "gen" && rule.allowedPer150Words !== undefined) {
      const allowed = Math.max(1, Math.ceil(words / 150)) * rule.allowedPer150Words;
      if (matches.length <= allowed) continue;
      matches = matches.slice(allowed);
    }
    if (rule.maxCount !== undefined) matches = matches.slice(0, rule.maxCount);
    const weight = scope === "ui" ? (rule.uiWeight ?? rule.weight) : rule.weight;
    hits.push({ ruleId: rule.id, category: rule.category, weight, count: matches.length, matches });
  }
  return hits;
}

/** Lint one generated text (an idea, a critique, a batch of grade reasons). */
export function lintGenerated(
  text: string,
  thresholds: StyleThresholds = DEFAULT_STYLE_THRESHOLDS,
  allow: readonly string[] = [],
): GenLintResult {
  const words = countWords(text);
  const hits = collectHits(text, "gen", allow);
  const penalty = hits.reduce((s, h) => s + h.weight * (1 + 2.5 * (h.count - 1)), 0);
  const density = (penalty / Math.max(words, thresholds.minWords, 1)) * 1000;
  const score = 100 * Math.exp(-0.04 * density);
  const cv = sentenceLengthCv(text);
  const evenSentences = cv !== null && cv < 0.3;
  let verdict: GenLintResult["verdict"] =
    score >= thresholds.fineAt ? "fine" : score >= thresholds.failBelow ? "flagged" : "fail";
  if (verdict === "fine" && evenSentences) verdict = "flagged";
  return {
    words,
    hits,
    penalty,
    density,
    score,
    verdict,
    evenSentences,
    hasAiIsm: hits.some((h) => h.weight >= 2),
  };
}

export type UiStringKind = "label" | "button" | "error" | "empty" | "body" | "heading" | "flavour";

export interface UiLintResult {
  ok: boolean;
  hits: StyleHit[];
  problems: string[];
}

const SMALL_WORDS = new Set([
  "a",
  "an",
  "the",
  "of",
  "and",
  "or",
  "to",
  "in",
  "on",
  "for",
  "by",
  "at",
  "vs",
  "with",
]);

/** "Agent Leaderboard Overview": two or more capitalised words after the first. */
function looksTitleCase(text: string): boolean {
  const words = text
    .replace(/\{[^}]*\}/g, " ")
    .split(/\s+/)
    .filter((w) => /[A-Za-z]/.test(w));
  if (words.length < 2 || words.length > 8) return false;
  if (/[.!?]$/.test(text.trim()) && words.length > 4) return false;
  const rest = words.slice(1).filter((w) => !SMALL_WORDS.has(w.toLowerCase()));
  if (rest.length === 0) return false;
  const capitalised = rest.filter((w) => /^[A-Z][a-z]/.test(w)).length;
  return capitalised >= 2 || (rest.length === 1 && capitalised === 1 && words.length === 2);
}

/**
 * Lint one interface string together with its context (a whole empty state,
 * a whole error). Any rule of weight 3 or more fails outright.
 */
export function lintUi(
  text: string,
  kind: UiStringKind = "label",
  allow: readonly string[] = UI_ALLOW_LIST,
): UiLintResult {
  const hits = collectHits(text, "ui", allow);
  const problems = hits.filter((h) => h.weight >= 3).map((h) => `${h.ruleId}: "${h.matches[0]?.text ?? ""}"`);
  const scan = stripAllowed(text, allow);
  const bangs = (scan.match(/!/g) ?? []).length;
  if (kind === "error" && bangs > 0) problems.push("format.exclamation-in-error");
  if (bangs > 1) problems.push("format.more-than-one-exclamation");
  if (kind !== "flavour" && kind !== "body" && looksTitleCase(scan))
    problems.push(`format.title-case: "${text}"`);
  return { ok: problems.length === 0, hits, problems };
}

export interface AiIsmSummary {
  texts: number;
  words: number;
  /** Share of texts with at least one hit of weight 2 or more. */
  rate: number;
  /** Hits of weight 2 or more per 1,000 words. */
  hitsPer1000Words: number;
  byCategory: Record<string, number>;
  meanScore: number;
}

/** The eval report's AI-ism rate over a set of lint results. */
export function summariseAiIsms(results: readonly GenLintResult[]): AiIsmSummary {
  const byCategory: Record<string, number> = {};
  let words = 0;
  let heavyHits = 0;
  let withAiIsm = 0;
  let scoreSum = 0;
  for (const r of results) {
    words += r.words;
    scoreSum += r.score;
    if (r.hasAiIsm) withAiIsm += 1;
    for (const h of r.hits) {
      if (h.weight < 2) continue;
      heavyHits += h.count;
      byCategory[h.category] = (byCategory[h.category] ?? 0) + h.count;
    }
  }
  return {
    texts: results.length,
    words,
    rate: results.length > 0 ? withAiIsm / results.length : 0,
    hitsPer1000Words: words > 0 ? (heavyHits / words) * 1000 : 0,
    byCategory,
    meanScore: results.length > 0 ? scoreSum / results.length : 100,
  };
}

/** The sentences that contain a hit of weight 2 or more: what a span rewrite gets. */
export function flaggedSentences(text: string, result: GenLintResult): string[] {
  const sentences = splitSentences(text);
  const flagged = new Set<string>();
  for (const hit of result.hits) {
    if (hit.weight < 2) continue;
    for (const m of hit.matches) {
      const needle = m.text.trim();
      const found = sentences.find((s) => s.includes(needle));
      if (found) flagged.add(found);
    }
  }
  return [...flagged];
}

/** A short, positive hint for the one allowed regeneration. Never a banned-word list. */
export const REGENERATION_HINT =
  "Write it again in plain words. Use a number and a named person or place. Short sentences. Say the one thing that counts.";
