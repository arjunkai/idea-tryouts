/** Ends a text at its last clean word where it slips into Chinese or Japanese signs. One written in them is left alone. */
export function cleanEnd(text: string): string {
  const slip = /[;,:]?\s+\S*[\u3040-\u30ff\u3400-\u9fff\uff00-\uffef]\S*\s*$/u;
  if (!slip.test(text)) return text;
  const out = text.replace(slip, "");
  return out.trim() === "" ? text : `${out.replace(/[;,:]$/, "")}…`;
}

/** A test's rule as a sentence of its own: a capital and a full stop, and no second "if". */
export function ruleWords(text: string): string {
  const t = cleanEnd(text)
    .trim()
    .replace(/^if\s+/i, "")
    .replace(/\.$/, "");
  // Nothing was said: a full stop by itself stood in the table of saved ideas.
  if (t === "") return "";
  return `${t.charAt(0).toUpperCase()}${t.slice(1)}${/…$/.test(t) ? "" : "."}`;
}

/** One name for an idea in every list; what stands after the colon is only on the idea's own page. */
export function shortName(title: string): string {
  const at = title.indexOf(": ");
  return cleanEnd(at > 0 ? title.slice(0, at) : title);
}
