import { BALANCE } from "./game/balance";
import { rngFromString } from "./rng";

/**
 * The 2D town grid and its road pathfinder. Positions are grid units, never
 * screen or 3D coordinates, so the 2D map and the later 3D town read the
 * same data. Same seed and tower list, same town.
 *
 * Layout: blocks of 6 × 6 cells separated by one-cell roads, a few main
 * roads, lots of one to four cells. Towers stand downtown (the centre
 * blocks); the pizzeria starts at the downtown edge.
 * Districts, building specs and construction sit on top of this grid, in ./game/town.ts.
 *
 * Rings, out from the centre: 0 downtown (the centre block and the eight
 * around it), 1 offices, 2 homes and parks, 3 the industrial edge (the
 * eastern column of the outer ring). A ring opens with the town level.
 */

export const BLOCK_SIZE = 6;
/** One road cell, then a block. */
export const PITCH = BLOCK_SIZE + 1;

export type CellKind = "road" | "main_road" | "lot";

export interface GridPoint {
  x: number;
  y: number;
}

export interface Lot {
  id: string;
  /** Block column and row. */
  bx: number;
  by: number;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Rings out from the centre: 0 downtown, 1 offices, 2 homes and parks, 3 industrial edge. */
  ring: number;
  districtId: string;
  /** In the homes and parks ring, a lot is a home or a park until something is built on it. */
  ambient: "home" | "park" | null;
}

export interface TownPlot {
  plotId: string;
  kind: "tower" | "pizzeria" | "noticeboard" | "building" | "landmark" | "test_site";
  ownerId: string | null;
  x: number;
  y: number;
  w: number;
  h: number;
  entrance: GridPoint;
}

export const RING_NAMES = ["Downtown", "Offices", "Homes and parks", "Industrial edge"] as const;

export interface TownLayout {
  seed: string;
  /** Blocks per side. */
  blocks: number;
  /** Cells per side. */
  size: number;
  /** Row-major cell kinds. */
  cells: CellKind[];
  mainRoads: { xs: number[]; ys: number[] };
  lots: Lot[];
  plots: TownPlot[];
}

export const TOWN_BLOCKS: number = BALANCE.town.blocks;

export function cellIndex(size: number, x: number, y: number): number {
  return y * size + x;
}

export function isRoadCell(layout: Pick<TownLayout, "cells" | "size">, x: number, y: number): boolean {
  if (x < 0 || y < 0 || x >= layout.size || y >= layout.size) return false;
  const kind = layout.cells[cellIndex(layout.size, x, y)];
  return kind === "road" || kind === "main_road";
}

/** The ring a block belongs to. */
export function ringOf(bx: number, by: number, blocks: number): number {
  const centre = (blocks - 1) / 2;
  const d = Math.round(Math.max(Math.abs(bx - centre), Math.abs(by - centre)));
  if (d <= 1) return 0;
  if (d === 2) return 1;
  return bx === blocks - 1 ? 3 : 2;
}

/**
 * The district a block belongs to: one downtown, four office quarters, three
 * sides of homes and parks, and the industrial edge.
 */
export function districtOf(bx: number, by: number, blocks: number): string {
  const ring = ringOf(bx, by, blocks);
  const centre = (blocks - 1) / 2;
  if (ring === 0) return "downtown";
  if (ring === 3) return "industrial";
  if (ring === 1)
    return `offices-${by < centre || (by === centre && bx > centre) ? "n" : "s"}${bx < centre || (bx === centre && by < centre) ? "w" : "e"}`;
  if (by === 0) return "homes-n";
  if (by === blocks - 1) return "homes-s";
  return "homes-w";
}

export interface DistrictPlan {
  id: string;
  ring: number;
  /** What the district is for, in a few words: a hint for whoever names it. */
  theme: string;
}

/** Every district of a town of this size, ring by ring. */
export function districtsFor(blocks: number): DistrictPlan[] {
  const seen = new Map<string, DistrictPlan>();
  const themes: Record<string, string> = {
    downtown: "the towers, the pizzeria and the first shops",
    offices: "offices and workshops",
    homes: "houses, gardens and parks",
    industrial: "the pizzeria's kitchens, the data centre and the Grader lab",
  };
  for (let by = 0; by < blocks; by++) {
    for (let bx = 0; bx < blocks; bx++) {
      const id = districtOf(bx, by, blocks);
      if (!seen.has(id))
        seen.set(id, { id, ring: ringOf(bx, by, blocks), theme: themes[id.split("-")[0] as string] ?? "" });
    }
  }
  return [...seen.values()].sort((a, b) => a.ring - b.ring || a.id.localeCompare(b.id));
}

/** Split a block into lots of one to four cells by seeded recursive cuts. */
function splitBlock(seed: string, bx: number, by: number, blocks: number): Lot[] {
  const rng = rngFromString(`${seed}|block|${bx},${by}`);
  const originX = bx * PITCH + 1;
  const originY = by * PITCH + 1;
  const out: Lot[] = [];
  const ring = ringOf(bx, by, blocks);
  const districtId = districtOf(bx, by, blocks);
  const cut = (x: number, y: number, w: number, h: number): void => {
    const area = w * h;
    if (area <= 4 && (area <= 2 || rng.chance(0.6))) {
      out.push({ id: "", bx, by, x: originX + x, y: originY + y, w, h, ring, districtId, ambient: null });
      return;
    }
    const splitWide = w > h || (w === h && rng.chance(0.5));
    if (splitWide && w > 1) {
      const at = 1 + rng.int(w - 1);
      cut(x, y, at, h);
      cut(x + at, y, w - at, h);
    } else if (h > 1) {
      const at = 1 + rng.int(h - 1);
      cut(x, y, w, at);
      cut(x, y + at, w, h - at);
    } else {
      out.push({ id: "", bx, by, x: originX + x, y: originY + y, w, h, ring, districtId, ambient: null });
    }
  };
  cut(0, 0, BLOCK_SIZE, BLOCK_SIZE);
  // Homes and parks: about one lot in four is a park. A separate stream, so it never shifts the cuts.
  const ambientRng = rngFromString(`${seed}|ambient|${bx},${by}`);
  out.forEach((lot, i) => {
    lot.id = `lot-${bx}-${by}-${i}`;
    if (ring === 2) lot.ambient = ambientRng.chance(0.25) ? "park" : "home";
  });
  return out;
}

/** The road cell next to a rectangle, nearest the town centre. */
export function entranceFor(
  layout: Pick<TownLayout, "cells" | "size">,
  rect: { x: number; y: number; w: number; h: number },
): GridPoint {
  const centre = (layout.size - 1) / 2;
  const candidates: GridPoint[] = [];
  for (let x = rect.x; x < rect.x + rect.w; x++) {
    candidates.push({ x, y: rect.y - 1 }, { x, y: rect.y + rect.h });
  }
  for (let y = rect.y; y < rect.y + rect.h; y++) {
    candidates.push({ x: rect.x - 1, y }, { x: rect.x + rect.w, y });
  }
  const roads = candidates.filter((p) => isRoadCell(layout, p.x, p.y));
  if (roads.length === 0) {
    // Not beside a road: walk to the nearest one.
    return nearestRoad(layout, { x: rect.x, y: rect.y });
  }
  roads.sort(
    (a, b) =>
      Math.abs(a.x - centre) + Math.abs(a.y - centre) - (Math.abs(b.x - centre) + Math.abs(b.y - centre)) ||
      a.y - b.y ||
      a.x - b.x,
  );
  return roads[0] as GridPoint;
}

export function nearestRoad(layout: Pick<TownLayout, "cells" | "size">, from: GridPoint): GridPoint {
  let best: GridPoint = { x: 0, y: 0 };
  let bestDist = Number.POSITIVE_INFINITY;
  for (let y = 0; y < layout.size; y++) {
    for (let x = 0; x < layout.size; x++) {
      if (!isRoadCell(layout, x, y)) continue;
      const d = Math.abs(x - from.x) + Math.abs(y - from.y);
      if (d < bestDist) {
        bestDist = d;
        best = { x, y };
      }
    }
  }
  return best;
}

/** A rectangle of the grid, in cells. */
interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** How many places downtown a tower can stand. */
export const TOWER_SITES = 12;

/**
 * The places a tower can stand, in the order they are taken: the four corners of the centre
 * block first, then the inner corners of the blocks beside it. Each is a 3 by 3 footprint
 * touching a main road.
 */
export function towerSiteRects(blocks = TOWN_BLOCKS): Rect[] {
  const c = Math.floor(blocks / 2) * PITCH + 1;
  return [
    { x: c, y: c },
    { x: c + 3, y: c },
    { x: c, y: c + 3 },
    { x: c + 3, y: c + 3 },
    { x: c - PITCH + 3, y: c },
    { x: c + PITCH, y: c },
    { x: c, y: c - PITCH + 3 },
    { x: c, y: c + PITCH },
    { x: c - PITCH + 3, y: c + 3 },
    { x: c + PITCH, y: c + 3 },
    { x: c + 3, y: c - PITCH + 3 },
    { x: c + 3, y: c + PITCH },
  ].map((site) => ({ ...site, w: 3, h: 3 }));
}

/**
 * The tower sites nothing stands on, in the order they are taken. `taken` is every footprint
 * already on the grid: a site is free when it overlaps none of them.
 */
export function freeTowerSites(blocks: number, taken: readonly Rect[]): Rect[] {
  const overlaps = (a: Rect, b: Rect): boolean =>
    a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  return towerSiteRects(blocks).filter((site) => !taken.some((t) => overlaps(site, t)));
}

/**
 * Build the town for a seed and an ordered list of tower ids. Towers take
 * 3 × 3 footprints in the centre block and the blocks around it; the
 * pizzeria and the field-office noticeboard sit at the downtown edge.
 */
export function generateTown(seed: string, towerIds: readonly string[], blocks = TOWN_BLOCKS): TownLayout {
  const size = blocks * PITCH + 1;
  const cells: CellKind[] = new Array(size * size).fill("lot");
  const centreBlock = Math.floor(blocks / 2);
  // Main roads: the two roads that frame the centre block, in each direction.
  const mainXs = [centreBlock * PITCH, (centreBlock + 1) * PITCH];
  const mainYs = [centreBlock * PITCH, (centreBlock + 1) * PITCH];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const onRoad = x % PITCH === 0 || y % PITCH === 0;
      if (!onRoad) continue;
      const main = mainXs.includes(x) || mainYs.includes(y);
      cells[cellIndex(size, x, y)] = main ? "main_road" : "road";
    }
  }

  const lots: Lot[] = [];
  for (let by = 0; by < blocks; by++) {
    for (let bx = 0; bx < blocks; bx++) {
      lots.push(...splitBlock(seed, bx, by, blocks));
    }
  }

  const layout = { seed, blocks, size, cells, mainRoads: { xs: mainXs, ys: mainYs }, lots };

  const c = centreBlock * PITCH + 1;
  const sites = towerSiteRects(blocks);
  const plots: TownPlot[] = [];
  towerIds.forEach((towerId, i) => {
    const rect = sites[i % sites.length] as Rect;
    plots.push({
      plotId: `plot-tower-${towerId}`,
      kind: "tower",
      ownerId: towerId,
      ...rect,
      entrance: entranceFor(layout, rect),
    });
  });

  // The pizzeria starts at the downtown edge: the block diagonal to the centre.
  const pizzeria = { x: c + PITCH + 3, y: c + PITCH + 3, w: 2, h: 2 };
  plots.push({
    plotId: "plot-pizzeria",
    kind: "pizzeria",
    ownerId: null,
    ...pizzeria,
    entrance: entranceFor(layout, { x: c + PITCH, y: c + PITCH, w: BLOCK_SIZE, h: BLOCK_SIZE }),
  });
  const board = { x: c - PITCH + 4, y: c - PITCH + 4, w: 2, h: 1 };
  plots.push({
    plotId: "plot-noticeboard",
    kind: "noticeboard",
    ownerId: null,
    ...board,
    entrance: entranceFor(layout, { x: c - PITCH, y: c - PITCH, w: BLOCK_SIZE, h: BLOCK_SIZE }),
  });

  return { ...layout, plots };
}

/**
 * Shortest road path between two road cells (breadth-first, four
 * directions). Neighbours are visited in a fixed order, so the same inputs
 * always give the same path. Returns [] when there is no route.
 */
export function findRoadPath(
  layout: Pick<TownLayout, "cells" | "size">,
  from: GridPoint,
  to: GridPoint,
): GridPoint[] {
  if (!isRoadCell(layout, from.x, from.y) || !isRoadCell(layout, to.x, to.y)) return [];
  const { size } = layout;
  const start = cellIndex(size, from.x, from.y);
  const goal = cellIndex(size, to.x, to.y);
  if (start === goal) return [{ ...from }];
  const previous = new Int32Array(size * size).fill(-1);
  const queue: number[] = [start];
  previous[start] = start;
  const steps: Array<[number, number]> = [
    [1, 0],
    [0, 1],
    [-1, 0],
    [0, -1],
  ];
  for (let head = 0; head < queue.length; head++) {
    const current = queue[head] as number;
    if (current === goal) break;
    const cx = current % size;
    const cy = Math.floor(current / size);
    for (const [dx, dy] of steps) {
      const nx = cx + dx;
      const ny = cy + dy;
      if (!isRoadCell(layout, nx, ny)) continue;
      const next = cellIndex(size, nx, ny);
      if (previous[next] !== -1) continue;
      previous[next] = current;
      queue.push(next);
    }
  }
  if (previous[goal] === -1) return [];
  const path: GridPoint[] = [];
  for (let at = goal; ; at = previous[at] as number) {
    path.push({ x: at % size, y: Math.floor(at / size) });
    if (at === start) break;
  }
  return path.reverse();
}

/**
 * The shortest road path from `from` to `to` that arrives heading `heading`
 * (one of the four grid directions) and never turns back on itself: a search
 * over cell and heading, breadth-first, so it is as short as the rule allows.
 * `fromHeading` is the way it is already going at `from` (it may not turn
 * straight back), or null to set off any way. Neighbours are visited in a
 * fixed order, so the same inputs always give the same path. Returns [] when
 * there is no such path.
 */
export function findRoadPathArriving(
  layout: Pick<TownLayout, "cells" | "size">,
  from: GridPoint,
  fromHeading: GridPoint | null,
  to: GridPoint,
  heading: GridPoint,
): GridPoint[] {
  if (!isRoadCell(layout, from.x, from.y) || !isRoadCell(layout, to.x, to.y)) return [];
  const steps: Array<[number, number]> = [
    [1, 0],
    [0, 1],
    [-1, 0],
    [0, -1],
  ];
  const dirOf = (h: GridPoint): number => steps.findIndex(([x, y]) => x === h.x && y === h.y);
  const goalDir = dirOf(heading);
  if (goalDir === -1) return [];
  const startDir = fromHeading ? dirOf(fromHeading) : -1;
  if (from.x === to.x && from.y === to.y && startDir === goalDir) return [{ ...from }];
  const { size } = layout;
  const START = -2;
  // A state is a cell and the way it was entered: cell * 4 + direction.
  const previous = new Int32Array(size * size * 4).fill(-1);
  const queue: number[] = [];
  const goal = cellIndex(size, to.x, to.y) * 4 + goalDir;
  const expand = (cx: number, cy: number, came: number, at: number): void => {
    steps.forEach(([dx, dy], d) => {
      // Never straight back the way it came.
      if (came !== -1 && d === (came + 2) % 4) return;
      const nx = cx + dx;
      const ny = cy + dy;
      if (!isRoadCell(layout, nx, ny)) return;
      const next = cellIndex(size, nx, ny) * 4 + d;
      if (previous[next] !== -1) return;
      previous[next] = at;
      queue.push(next);
    });
  };
  expand(from.x, from.y, startDir, START);
  for (let head = 0; head < queue.length; head++) {
    const current = queue[head] as number;
    if (current === goal) break;
    const cell = Math.floor(current / 4);
    expand(cell % size, Math.floor(cell / size), current % 4, current);
  }
  if (previous[goal] === -1) return [];
  const path: GridPoint[] = [];
  for (let at = goal; at !== START; at = previous[at] as number) {
    const cell = Math.floor(at / 4);
    path.push({ x: cell % size, y: Math.floor(cell / size) });
  }
  path.push({ ...from });
  return path.reverse();
}

/** The road cells around a point, for a driver circling while a call runs long. */
export function loopAround(layout: Pick<TownLayout, "cells" | "size">, entrance: GridPoint): GridPoint[] {
  // Circle the block whose corner is nearest: follow its ring of road cells.
  const bx = Math.max(
    0,
    Math.min(Math.floor((entrance.x - 1) / PITCH), Math.floor((layout.size - 2) / PITCH)),
  );
  const by = Math.max(
    0,
    Math.min(Math.floor((entrance.y - 1) / PITCH), Math.floor((layout.size - 2) / PITCH)),
  );
  const x0 = bx * PITCH;
  const y0 = by * PITCH;
  const x1 = x0 + PITCH;
  const y1 = y0 + PITCH;
  const ring: GridPoint[] = [];
  for (let x = x0; x < x1; x++) ring.push({ x, y: y0 });
  for (let y = y0; y < y1; y++) ring.push({ x: x1, y });
  for (let x = x1; x > x0; x--) ring.push({ x, y: y1 });
  for (let y = y1; y > y0; y--) ring.push({ x: x0, y });
  const valid = ring.filter((p) => isRoadCell(layout, p.x, p.y));
  // Start the loop at the cell closest to the entrance.
  let startAt = 0;
  let best = Number.POSITIVE_INFINITY;
  valid.forEach((p, i) => {
    const d = Math.abs(p.x - entrance.x) + Math.abs(p.y - entrance.y);
    if (d < best) {
      best = d;
      startAt = i;
    }
  });
  return valid.slice(startAt).concat(valid.slice(0, startAt));
}
