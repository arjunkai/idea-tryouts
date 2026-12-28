/**
 * What a count of yeses and noes says, with no other file behind it: the phone's page works it out for the answers that
 * still wait there, by the computer's own rule.
 */
export type TryEnd = "" | "build" | "drop" | "between";

/** Where a count stands: sure as soon as it can't change any more, and "between" only once everybody is in. */
export function tryEnd(
  count: { yes: number; no: number },
  yes: number,
  of: number,
  below: number | null,
): TryEnd {
  if (count.yes + count.no === 0) return "";
  const left = Math.max(0, of - count.yes - count.no);
  if (count.yes >= yes) return "build";
  if (count.yes + left < (below ?? yes)) return "drop";
  return left > 0 ? "" : "between";
}
