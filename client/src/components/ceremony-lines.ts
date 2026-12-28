/** What people read of a text silently, a second: 238 words a minute in 190 studies (Brysbaert, 2019). */
const WORDS_A_SECOND = 4;
const CARD_LEAST_MS = 4000;

/** How long a card stays: what its words take to read. Every card had 4 s, and the awards' has 76 words. */
export function cardMs(text: string): number {
  const words = text.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
  return Math.max(CARD_LEAST_MS, Math.round((words / WORDS_A_SECOND) * 1000));
}
