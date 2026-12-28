/**
 * How many characters of what is being typed, pasted or dropped a field has no room for. A browser drops
 * them without a word: 700 pasted letters became 600.
 */
export function overLimit(field: {
  length: number;
  /** Characters selected, which the new ones take the place of. */
  selected: number;
  incoming: number;
  max: number;
}): number {
  if (field.max <= 0) return 0;
  const room = Math.max(0, field.max - (field.length - field.selected));
  return Math.max(0, field.incoming - room);
}
