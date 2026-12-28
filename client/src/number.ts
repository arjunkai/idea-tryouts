/**
 * A whole number as someone typed it, or null when it isn't one. A field keeps what was typed and says
 * what is wrong: fields that dropped every character but the digits turned 3.5 into 35, -1 into 1 and
 * 1e9 into 19 without a word (the playtest of 2026-12-22, by two testers).
 */
export function wholeNumber(text: string): number | null {
  const t = text.trim().replace(/^\+/, "");
  if (!/^\d{1,15}$/.test(t)) return null;
  return Number(t);
}

/** The same for an amount or a share, which may have decimals after a point. */
export function plainNumber(text: string): number | null {
  const t = text.trim().replace(/^\+/, "");
  return /^\d{1,15}(\.\d{1,6})?$/.test(t) ? Number(t) : null;
}

/** Whether `text` is a whole number from `min` to `max`. */
export function wholeBetween(text: string, min: number, max: number): number | null {
  const n = wholeNumber(text);
  return n !== null && n >= min && n <= max ? n : null;
}
