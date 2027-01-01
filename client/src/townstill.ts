import places from "./townplaces.json";
import newPlaces from "./townplaces-new.json";

/**
 * The town at the left of every page is a picture (the new look, 2026-12-25): the whole of it dark, and each building
 * lit in a picture of its own that lies over the dark one. Where it stands is worked out from the window alone, never
 * from the page, so that nothing moves from one page to the next. All of it is maths, tested without a browser.
 */
export type Box = readonly [left: number, top: number, right: number, bottom: number];

export interface Building {
  /** Where its lit picture lies over the dark one, in percent: left, top, width, height. */
  lit: readonly [number, number, number, number];
  /** Its own outline, in the picture's pixels. */
  box: Box;
}

export interface TownPlaces {
  size: readonly [number, number];
  towers: Readonly<Record<string, Building>>;
}

/** The pictures that come with the app: the six buildings of a town with every AI connected. */
export const SHIPPED: TownPlaces = places as unknown as TownPlaces;
/** And a town of its first day: Practice, and six building sites. */
export const SHIPPED_NEW: TownPlaces = newPlaces as unknown as TownPlaces;

/** What the picture is fitted by: the ground the six downtown sites stand on, built on or not. */
export const DOWNTOWN: Box = [343, 2285, 2675, 4445];

/** The picture so wide, and so placed that the middle of these buildings stands at a point of its frame; of none, downtown's. */
export function aimAt(
  places: TownPlaces,
  ids: readonly string[],
  { w, x, y }: { w: number; x: number; y: number },
): { w: number; x: number; y: number } {
  const boxes = ids.flatMap((id) => places.towers[id]?.box ?? []);
  const [left, top, right, bottom] =
    boxes.length === 0
      ? DOWNTOWN
      : [0, 1, 2, 3].map((k) => {
          const side = boxes.filter((_, i) => i % 4 === k);
          return k < 2 ? Math.min(...side) : Math.max(...side);
        });
  const scale = w / places.size[0];
  return {
    w,
    x: Math.round(x - (((left as number) + (right as number)) / 2) * scale),
    y: Math.round(y - (((top as number) + (bottom as number)) / 2) * scale),
  };
}

/** How wide the whole town is in the menu's card, in window pixels. */
export const CARD_SHOWN = 262;
/** And in the picture made for it: sharp on a screen of three dots to the pixel. */
export const CARD_WIDE = CARD_SHOWN * 3;

/** Whether the picture at its full size is worth its weight: only a wide, dense window can show it. */
export const wantsFullPicture = (width: number, density: number): boolean =>
  (width / (DOWNTOWN[2] - DOWNTOWN[0])) * density > 0.52;
