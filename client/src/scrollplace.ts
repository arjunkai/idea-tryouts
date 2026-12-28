/**
 * Where a page is scrolled to when it opens (the playtest of 2026-12-22: three of four players and the
 * production pass met pages that opened part-way down, as far as the page before had been scrolled).
 * A page opened by a link starts at its top. Back and Forward go to where that entry was left: the
 * browser can't do it alone, since a page's own chunk and lists arrive after it has tried.
 */
const places = new Map<number, number>();
let want: number | null = null;

/** The entry being left, and how far down it was. */
export function leftAt(place: number, y: number): void {
  places.set(place, y);
}

/** What the next page drawn should scroll to: the top for a link, the kept place for Back or Forward. */
export function arriveAt(place: number, byLink: boolean): void {
  want = byLink ? 0 : (places.get(place) ?? 0);
}

/** Taken once by the page that was drawn; null when the address changed within one page. */
export function takeArrival(): number | null {
  const y = want;
  want = null;
  return y;
}

/** For tests. */
export function resetPlaces(): void {
  places.clear();
  want = null;
}

/** Where the next page is to stand: at the row of what was just closed, in the middle of the window. */
let landing: string | null = null;
export function landOn(selector: string): void {
  landing = selector;
}
/** The row of an idea, on whichever list is opened next. */
export const landOnIdea = (id: string): void => landOn(`[data-idea="${CSS.escape(id)}"]`);
/** Goes there once its row is drawn, tried for a moment. False where nothing was asked for. */
export function takeLanding(): boolean {
  const selector = landing;
  landing = null;
  if (selector === null) return false;
  const until = performance.now() + 600;
  const go = (): void => {
    const row = document.querySelector(`#main ${selector}`);
    if (row) row.scrollIntoView({ block: "center" });
    else if (performance.now() < until) requestAnimationFrame(go);
  };
  go();
  return true;
}
