/**
 * Where a name plate stands on the screen, in pixels. No three.js and no page: the scene gives the
 * point its thing projects to and the plate's measured size, and this says where it goes, on how
 * long a stem, or that it has no place.
 *
 * A name over a roof is a line or two: it hides when its thing leaves the view.
 */

/** How far a plate stands off the thing it names: the length of its stem. */
export const STEM = 22;
/**
 * The longest stem a plate will stand on to clear another plate; past this it hides. With the whole town in view seven towers
 * stand close together, and at 170 one or two of them lost their name in a window of 1400 by 700 (2026-12-27).
 */
export const STEM_MAX = 260;
/** How many heights are tried, each just clear of what was in the way at the one before. */
const HEIGHTS = 9;

export interface PlateRect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** A plate as it is drawn this frame, and the thing it names. */
export interface PlateSpot extends PlateRect {
  id: string;
}

/**
 * The thing whose name is at this point of the picture, or null. A name belongs to its thing wherever
 * the plate stands: a press went through it to what lay behind, and from the first view none of seven
 * towers' names opened its own tower (the pass of 2026-12-23).
 */
export function plateAt(plates: readonly PlateSpot[], x: number, y: number): string | null {
  return plates.find((p) => x >= p.x0 && x <= p.x1 && y >= p.y0 && y <= p.y1)?.id ?? null;
}

export interface Placed {
  /** The foot of the stem. */
  x: number;
  y: number;
  stem: number;
  /** How far the plate's middle stands to the right of its stem: 0, or slid to keep clear. */
  dx: number;
  /** The room the plate takes, with a little air: what a later plate must keep clear of. */
  rect: PlateRect;
  /** The room its stem takes: a later plate must not cover it either. */
  stemRect: PlateRect;
}

/** How near a plate's edge its stem may stand when the plate slides to keep clear. */
const STEM_INSET = 8;

/** Whether a plate has a place at all, before it is measured. `behind`: its thing is behind the eye. */
export function plateInView(
  foot: { x: number; y: number },
  behind: boolean,
  view: { width: number; height: number },
): boolean {
  if (behind || foot.y > view.height + 40) return false;
  return foot.x >= 8 && foot.x <= view.width - 8 && foot.y >= 28 + STEM;
}

/**
 * The place of a plate of this size whose thing projects to `foot`, clear of the plates already
 * placed (which matter more: place them first) and of their stems. Null when it has to stand down.
 *
 * As a map places a point's label (decision 191): the plate is tried centred over its stem, then
 * slid left and right so its stem stands near one edge, all on the shortest stem; only when none
 * of those is clear does it stand on a longer one, and the same three are tried there.
 */
export function placePlate(
  foot: { x: number; y: number },
  box: { w: number; h: number },
  view: { width: number; height: number },
  placed: readonly PlateRect[],
  stems: readonly PlateRect[] = [],
  /** The place it had last frame: taken again, if it is still clear, before anything else is tried. */
  prefer?: { stem: number; dx: number },
): Placed | null {
  const { x, y } = foot;
  const rect = (lift: number, dx = 0): PlateRect => ({
    x0: x + dx - box.w / 2 - 3,
    y0: y - lift - box.h - 3,
    x1: x + dx + box.w / 2 + 3,
    y1: y - lift + 3,
  });
  const stemRect = (lift: number): PlateRect => ({ x0: x - 3, y0: y - lift, x1: x + 3, y1: y });
  const hits = (r: PlateRect, p: PlateRect): boolean =>
    r.x0 < p.x1 && r.x1 > p.x0 && r.y0 < p.y1 && r.y1 > p.y0;
  const inWayOf = (r: PlateRect): PlateRect[] => [...placed, ...stems].filter((p) => hits(r, p));
  const slide = Math.max(0, box.w / 2 - STEM_INSET);
  // Whole in the window: a plate centred over a thing near the edge would run off it, so one slid
  // inward wins there; if none is whole, centred it is.
  const fits = (dx: number): boolean => x + dx - box.w / 2 >= 4 && x + dx + box.w / 2 <= view.width - 4;
  const whole = [0, -slide, slide].filter(fits);
  const slides = whole.length > 0 ? whole : [0];
  // Where it would cover a plate that matters more, or its stem, it slides; where no slide is clear
  // it stands on a longer stem, just clear of what was in its way, and tries again. Three towers
  // side by side get plates at three heights. Only past the longest stem does it stand down.
  if (
    prefer &&
    prefer.stem <= STEM_MAX &&
    (prefer.dx === 0 || slides.includes(prefer.dx) || fits(prefer.dx))
  ) {
    const r = rect(prefer.stem, prefer.dx);
    if (r.y0 > 4 && inWayOf(r).length === 0)
      return { x, y, stem: prefer.stem, dx: prefer.dx, rect: r, stemRect: stemRect(prefer.stem) };
  }
  let lift: number | null = STEM;
  for (let tries = 0; tries < HEIGHTS && lift !== null; tries++) {
    const at: number = lift;
    if (rect(at).y0 <= 4) return null;
    const blocked = slides.map((d) => ({ d, inWay: inWayOf(rect(at, d)) }));
    const clear = blocked.find((b) => b.inWay.length === 0);
    if (clear) return { x, y, stem: at, dx: clear.d, rect: rect(at, clear.d), stemRect: stemRect(at) };
    // The next stem is the shortest that clears what was in the way of one of the places tried
    // (never the place not tried: near the edge the centred one is not).
    const above: number = Math.min(...blocked.map((b) => y - Math.min(...b.inWay.map((p) => p.y0)) + 5));
    lift = Number.isFinite(above) && above > at && above <= STEM_MAX && tries < HEIGHTS - 1 ? above : null;
  }
  return null;
}

/**
 * How far the eye must be from a district's name, in world units, for it to show. A name lies on
 * the ground of its district: from far off it says which part of town is which, close in it sits
 * in the street and covers what is there.
 */
export const DISTRICT_NEAR = 26;

/**
 * Where a district's name goes on the screen, centred on the point its spot projects to, or null:
 * when the spot is behind the eye or nearer than `DISTRICT_NEAR`, when the name would not be
 * whole on the screen, or when it would cover a plate already placed. A plate names a thing and
 * a district name gives way to it; it never moves to make room.
 */
export function placeDistrictName(
  foot: { x: number; y: number },
  box: { w: number; h: number },
  behind: boolean,
  distance: number,
  view: { width: number; height: number },
  placed: readonly PlateRect[],
): PlateRect | null {
  if (behind || distance < DISTRICT_NEAR) return null;
  const rect = {
    x0: foot.x - box.w / 2 - 3,
    y0: foot.y - box.h / 2 - 3,
    x1: foot.x + box.w / 2 + 3,
    y1: foot.y + box.h / 2 + 3,
  };
  if (rect.x0 < 4 || rect.y0 < 4 || rect.x1 > view.width - 4 || rect.y1 > view.height - 4) return null;
  if (placed.some((p) => rect.x0 < p.x1 && rect.x1 > p.x0 && rect.y0 < p.y1 && rect.y1 > p.y0)) return null;
  return rect;
}

/**
 * A plate's place from frame to frame (research 61): what it was placed at, what it is drawn at
 * now (easing towards that), and since when a shorter or re-centred place has been free.
 */
export interface PlateMemory {
  /** The place chosen: its stem and its slide. */
  stem: number;
  dx: number;
  /** The place drawn, easing towards the chosen one. */
  shownStem: number;
  shownDx: number;
  /** Since when, in milliseconds, a better place than the chosen one has been free; null if none is. */
  betterSince: number | null;
}

/** How long a better place must stay free before a plate moves down or back to it, in milliseconds. */
export const PLATE_HOLD_MS = 400;
/** The least a stem must shorten by to be worth moving for, in pixels. */
export const PLATE_HOLD_PX = 8;
/** How fast a plate eases to its new place: the time constant, in milliseconds (95% in about 360). */
export const PLATE_TAU_MS = 120;
/** A move longer than this, in pixels, or a frame longer than `PLATE_SNAP_MS`, is made at once. */
export const PLATE_SNAP_PX = 80;
export const PLATE_SNAP_MS = 250;

/**
 * Which place a plate takes this frame: `fresh` is the best free place now (`placePlate`), `kept`
 * the place it had, if that is still free (`placePlate` asked with `prefer`). A plate moves up or
 * aside at once when its place is taken, but only moves down, or back to the middle, once the
 * better place has stayed free for `PLATE_HOLD_MS`: labels on a map change place as seldom as
 * they can (Been et al. 2006; Vaaraniemi et al. 2012).
 */
export function holdPlace(
  fresh: Placed | null,
  kept: Placed | null,
  memory: PlateMemory | undefined,
  nowMs: number,
): { place: Placed | null; betterSince: number | null } {
  if (!kept || !memory) return { place: fresh, betterSince: null };
  if (!fresh) return { place: kept, betterSince: null };
  const better =
    memory.stem - fresh.stem >= PLATE_HOLD_PX || (fresh.stem <= kept.stem && fresh.dx !== kept.dx);
  if (!better) return { place: kept, betterSince: null };
  const since = memory.betterSince ?? nowMs;
  return nowMs - since >= PLATE_HOLD_MS
    ? { place: fresh, betterSince: null }
    : { place: kept, betterSince: since };
}

/**
 * Where a plate is drawn after `dtMs`, easing from where it was drawn towards its place, the same
 * at any frame rate (`1 - exp(-dt / tau)`). A cut, a long frame or a long move is made at once:
 * a plate sent flying across the screen is worse than one that is simply there.
 */
export function settlePlate(
  shown: { stem: number; dx: number },
  target: { stem: number; dx: number },
  dtMs: number,
  snap = false,
): { stem: number; dx: number } {
  const far =
    Math.abs(target.stem - shown.stem) > PLATE_SNAP_PX || Math.abs(target.dx - shown.dx) > PLATE_SNAP_PX;
  if (snap || far || dtMs > PLATE_SNAP_MS) return { ...target };
  const k = 1 - Math.exp(-Math.max(0, dtMs) / PLATE_TAU_MS);
  const ease = (a: number, b: number): number => (Math.abs(b - a) < 0.05 ? b : a + (b - a) * k);
  return { stem: ease(shown.stem, target.stem), dx: ease(shown.dx, target.dx) };
}

/**
 * The order plates are placed in, the one that wins a place first: by rank, then nearest first
 * (the lower foot on the screen), then by id, so the order holds still from frame to frame and
 * pointing at a thing does not reshuffle every plate (research 77, item 3; Google Maps' rule for
 * equal priority, MapKit's display priority apart from what draws on top).
 */
export function plateOrder<T extends { id: string; rank: number; footY: number }>(plates: readonly T[]): T[] {
  return [...plates].sort(
    (a, b) => b.rank - a.rank || b.footY - a.footY || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
}

/** What the order of the plates is worked out from: each one's foot and size, and how much it matters. */
export interface PlateAsk {
  id: string;
  rank: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * The order in which every name finds a place: by rank and nearest first, and where that leaves one without, two at a time
 * change places as long as fewer are left out or their stems get shorter. From far off seven towers stand so close together that
 * one had no name in a window of 1400 by 700 (2026-12-27). What matters more never gives way to what matters less.
 */
export function orderWithRoom(
  plates: readonly PlateAsk[],
  view: { width: number; height: number },
  covered: readonly PlateRect[] = [],
): string[] {
  const costOf = (order: readonly PlateAsk[]): number => {
    const placed = [...covered];
    const stems: PlateRect[] = [];
    let cost = 0;
    for (const p of order) {
      const at = placePlate(p, p, view, placed, stems);
      cost += at ? at.stem : LEFT_OUT * 10 ** p.rank;
      if (!at) continue;
      placed.push(at.rect);
      stems.push(at.stemRect);
    }
    return cost;
  };
  let order: PlateAsk[] = plateOrder(plates.map((p) => ({ ...p, footY: p.y })));
  let cost = costOf(order);
  // Where each has a place already, the order stays the plain one: nothing changes that need not.
  for (let more = cost >= LEFT_OUT; more; ) {
    let best = { order, cost };
    for (let i = 0; i < order.length; i++)
      for (let j = i + 1; j < order.length; j++) {
        const swapped = [...order];
        [swapped[i], swapped[j]] = [order[j] as PlateAsk, order[i] as PlateAsk];
        const its = costOf(swapped);
        if (its < best.cost) best = { order: swapped, cost: its };
      }
    more = best.cost < cost;
    ({ order, cost } = best);
  }
  return order.map((p) => p.id);
}
/** What a name left out costs beside the stems of those that have a place, for the least of ranks. */
const LEFT_OUT = 1e4;

/**
 * While the camera has moved within this long, in milliseconds, a plate keeps the place it had
 * and rides with its thing; the places are worked out again once it has been still this long
 * (research 77, item 4: Madsen et al. 2016, a limited update rate; Grasset et al. 2012).
 */
export const PLATE_FREEZE_MS = 250;
/** A plate that gave way comes back only once its place has stayed free this long, in milliseconds (MapLibre's fade, Vaaraniemi's timer). */
export const PLATE_BACK_MS = 400;

/**
 * Whether a plate shows this frame, with hysteresis: it goes the frame it has no place (fading out
 * over 200 ms in the stylesheet), and comes back only once a place has been free for
 * `PLATE_BACK_MS` (research 77, item 5; Been et al. 2006). `freeSince` is when its place came free,
 * null while it has none; `shown` is last frame's answer.
 */
export function plateShows(
  hasPlace: boolean,
  shown: boolean,
  freeSince: number | null,
  nowMs: number,
): boolean {
  if (!hasPlace) return false;
  if (shown) return true;
  return freeSince !== null && nowMs - freeSince >= PLATE_BACK_MS;
}
