/**
 * What a press on the Yes/No pill does (research/yes-no.md of the new look, round two), apart from how it is drawn: it
 * answers when the button goes down; held and moved, the thumb goes to the side under the pointer; well outside it goes
 * back; letting go keeps it. A press on the chosen side clears it, but never the second half of a double press. Pure, tested.
 */
export type Side = "yes" | "no" | "";
export interface Hold {
  was: Side;
  at: Side;
  moved: boolean;
}
interface Rect {
  left: number;
  right: number;
  top: number;
  bottom: number;
}
/** How far outside the pill the pointer may stray and still be on it. */
const NEAR = 24;
const DOUBLE_MS = 400;

export function sideAt(box: Rect, was: Side, x: number, y: number): Side {
  if (x < box.left - NEAR || x > box.right + NEAR || y < box.top - NEAR || y > box.bottom + NEAR) return was;
  return x < (box.left + box.right) / 2 ? "yes" : "no";
}
export const press = (box: Rect, was: Side, x: number, y: number): Hold => ({
  was,
  at: sideAt(box, was, x, y),
  moved: false,
});
export function move(hold: Hold, box: Rect, x: number, y: number): Hold {
  const at = sideAt(box, hold.was, x, y);
  return at === hold.at ? hold : { ...hold, at, moved: true };
}
/** The answer once the button is up. `since` is how long ago the last press on this pill ended. */
export function release(hold: Hold, since: number): Side {
  if (hold.at !== hold.was) return hold.at;
  return !hold.moved && hold.was !== "" && since >= DOUBLE_MS ? "" : hold.was;
}
