import { castFor, cleanEnd as endOf, ruleWords as rule, shortName as short } from "@agent-city/shared";

/** Straight quotes as a page sets them, one sign for one sign. What a model wrote has both kinds, often in one sentence. */
export const quotes = (text: string): string =>
  text
    .replace(/(^|[\s([{/“‘—–-])"/g, "$1“")
    .replace(/"/g, "”")
    .replace(/(^|[\s([{/“—–-])'/g, "$1‘")
    .replace(/'/g, "’");

/** A rule ("Build it if"), as its own sentence. */
export const ruleWords = (text: string): string => quotes(rule(text));

/** A stored text for the page: its end mended, its quotes set. */
export const cleanEnd = (text: string): string => quotes(endOf(text));

/**
 * An idea's words as a list shows them (the new look, 2026-12-25). What the writer stored is never changed: a model
 * sometimes ends a text in another script or is cut off in mid-word, and that is mended where it is read.
 */

/** One name for an idea in every list; what stands after the colon is only on the idea's own page. */
export const shortName = (title: string): string => quotes(short(title));
export function secondName(title: string): string {
  const at = title.indexOf(": ");
  return at > 0 ? cleanEnd(title.slice(at + 2)) : "";
}

/**
 * What somebody is called in a sentence: their first name. A judge ("Qwen judge") and a practice person keep the whole one:
 * "Test" and "Harsh" are no names, and a new person with no AI meets exactly those (30).
 */
export const calledBy = (name: string): string =>
  name.endsWith("judge") || castFor("mock")?.members.some((m) => m.name === name)
    ? name
    : (name.split(" ")[0] ?? name);

/** A line that was cut at its limit ends at a whole word. */
export function wholeLine(text: string): string {
  const cut = cleanEnd(text)
    .replace(/(,?\s+(and|or|with))?\s+\S*[-‐‑]$/, "…")
    .replace(/\s+(a|an|the|to|of|and|or|with|for|in)$/i, "…");
  return cut.replace(/[;,:]\s*$/, ".");
}
