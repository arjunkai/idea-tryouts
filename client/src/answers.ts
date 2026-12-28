/**
 * What the app answered last to the questions a page asks as it opens. The page shows that in its first frame and asks again
 * behind it: Usage stood half a second without its figures, two rows of Settings came late and pushed the rest down. The first answer
 * of each is fetched before any page wants it (`warmanswers.ts`).
 */
const last = new Map<string, unknown>();

/** Kept in the browser as well, for what hardly ever changes: how Windows is set, which graphics card there is. */
const PLACE = "agentCity.answer.";

export function lastAnswer<T>(question: string): T | null {
  if (last.has(question)) return last.get(question) as T;
  try {
    const kept = localStorage.getItem(PLACE + question);
    return kept === null ? null : (JSON.parse(kept) as T);
  } catch {
    return null;
  }
}

export function keepAnswer<T>(question: string, answer: T, overStarts = false): T {
  last.set(question, answer);
  if (overStarts)
    try {
      localStorage.setItem(PLACE + question, JSON.stringify(answer));
    } catch {
      // Without a place to keep it, the next start asks again before it shows.
    }
  return answer;
}
