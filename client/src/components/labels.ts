/** Where a district's name goes on both maps: near the middle of its lots, clear of anything built. */
import { districtsFor, type TownLayout, type WorldState } from "@agent-city/shared";

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Point {
  x: number;
  y: number;
}

const overlaps = (a: Box, b: Box, gap: number): boolean =>
  a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;

/**
 * The centre point for a label of the given size (grid units). It tries the middle of the lots
 * first, then each lot's centre from nearest to farthest, and takes the first spot that covers
 * no taken box. If every spot is covered it keeps the middle: a name over a lot beats no name.
 */
export function placeLabel(
  lots: Box[],
  size: { w: number; h: number },
  taken: Box[],
  gap = 0.25,
  /** The view a label must lie wholly inside: each spot is moved in first, then checked for room. */
  inside?: Box,
): Point | null {
  if (lots.length === 0) return null;
  const middle = {
    x: lots.reduce((sum, l) => sum + l.x + l.w / 2, 0) / lots.length,
    y: lots.reduce((sum, l) => sum + l.y + l.h / 2, 0) / lots.length,
  };
  const kept = (p: Point): Point => (inside ? keepInside(p, size, inside, gap) : p);
  const spots = [
    middle,
    ...lots
      .map((l) => ({ x: l.x + l.w / 2, y: l.y + l.h / 2 }))
      .sort(
        (a, b) => Math.hypot(a.x - middle.x, a.y - middle.y) - Math.hypot(b.x - middle.x, b.y - middle.y),
      ),
  ].map(kept);
  const free = spots.find((p) => {
    const box = { x: p.x - size.w / 2, y: p.y - size.h / 2, w: size.w, h: size.h };
    return !taken.some((t) => overlaps(box, t, gap));
  });
  return free ?? kept(middle);
}

/** A district's name and the middle of where it lies, in grid units. */
export interface DistrictName {
  id: string;
  name: string;
  x: number;
  y: number;
}

/**
 * The room a district's name takes on the flat map, in grid units: the map's 15 px type (`.map-district`) on its
 * 18 px cells. The 3D town puts its names at the same spots, so the two maps agree.
 */
export function mapNameSize(name: string): { w: number; h: number } {
  return { w: (name.length * 15 * 0.58) / 18, h: (15 * 1.2) / 18 };
}

/**
 * The names a town shows: every named district of an open ring but downtown (whose towers name
 * it), each near the middle of its lots, clear of every plot and of the names placed before it. A
 * district with no lots gets no name.
 */
export function districtNames(
  state: WorldState,
  layout: Pick<TownLayout, "lots">,
  rings: readonly number[],
  size: (name: string) => { w: number; h: number } = mapNameSize,
  /** The flat map's view, so a name near its edge is placed wholly inside it (the audit's P2-7). */
  inside?: Box,
): DistrictName[] {
  const taken: Box[] = Object.values(state.plots).map((p) => ({ x: p.x, y: p.y, w: p.w, h: p.h }));
  // A view that shows part of the town names a district by the lots it shows: one with no lot in
  // sight has no name there, where it used to be pulled in to the view's edge (decision 441).
  const seen = (l: Box): boolean =>
    !inside ||
    (l.x + l.w / 2 >= inside.x &&
      l.x + l.w / 2 <= inside.x + inside.w &&
      l.y + l.h / 2 >= inside.y &&
      l.y + l.h / 2 <= inside.y + inside.h);
  return districtsFor(state.town.blocks)
    .filter((d) => rings.includes(d.ring) && state.town.districts[d.id] && d.id !== "downtown")
    .flatMap((d) => {
      const name = state.town.districts[d.id]?.name ?? "";
      const box = size(name);
      const spot = placeLabel(
        layout.lots.filter((l) => l.districtId === d.id && seen(l)),
        box,
        taken,
        0.25,
        inside,
      );
      if (!spot) return [];
      taken.push({ x: spot.x - box.w / 2, y: spot.y - box.h / 2, w: box.w, h: box.h });
      return [{ id: d.id, name, x: spot.x, y: spot.y }];
    });
}

/**
 * A label's centre moved just far enough that the whole label, `size` wide and high, lies inside
 * `box` with `pad` to spare (the audit's P2-7: "Saddler Wharf" was cut to "Saddler Wha" at the flat
 * map's edge). A label wider than the box is centred on it. Any units, so long as all agree.
 */
export function keepInside(p: Point, size: { w: number; h: number }, box: Box, pad = 0): Point {
  const along = (at: number, half: number, start: number, length: number): number => {
    const lo = start + half + pad;
    const hi = start + length - half - pad;
    return lo > hi ? start + length / 2 : Math.min(hi, Math.max(lo, at));
  };
  return { x: along(p.x, size.w / 2, box.x, box.w), y: along(p.y, size.h / 2, box.y, box.h) };
}

/** A thing's name on the flat map: its footprint and the size its words take, in map units. */
export interface PointLabel {
  id: string;
  /** The footprint it names: the label stands beside this, never over it. */
  box: Box;
  w: number;
  h: number;
}

/** Where a name was put: its box, and which side of its thing it stands on. */
export interface PlacedLabel {
  id: string;
  box: Box;
  side: "below" | "above" | "right" | "left";
}

/**
 * Names beside the things they name, as a map labels its points (Imhof 1975; Christensen, Marks
 * and Shieber 1995): each name tries below its footprint, then above, then right, then left, and
 * takes the first spot that is wholly inside the view, covers no footprint and no name already
 * placed. Names are placed in the order given (the one that matters most first); one with no free
 * spot is left out rather than cut short or laid over another thing. Any units, if all agree.
 */
export function placeMapLabels(
  labels: readonly PointLabel[],
  footprints: readonly Box[],
  view: Box,
  gap: number,
): PlacedLabel[] {
  const placed: PlacedLabel[] = [];
  const inView = (b: Box): boolean =>
    b.x >= view.x && b.y >= view.y && b.x + b.w <= view.x + view.w && b.y + b.h <= view.y + view.h;
  for (const label of labels) {
    const { box: f, w, h } = label;
    const cx = f.x + f.w / 2;
    const cy = f.y + f.h / 2;
    const spots: Array<[PlacedLabel["side"], Box]> = [
      ["below", { x: cx - w / 2, y: f.y + f.h + gap, w, h }],
      ["above", { x: cx - w / 2, y: f.y - gap - h, w, h }],
      ["right", { x: f.x + f.w + gap, y: cy - h / 2, w, h }],
      ["left", { x: f.x - gap - w, y: cy - h / 2, w, h }],
    ];
    const free = spots.find(
      ([, b]) =>
        inView(b) &&
        !footprints.some((t) => overlaps(b, t, 0)) &&
        !placed.some((p) => overlaps(b, p.box, gap / 2)),
    );
    if (free) placed.push({ id: label.id, side: free[0], box: free[1] });
  }
  return placed;
}
