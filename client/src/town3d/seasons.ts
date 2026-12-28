import { Color } from "three";
import { C, crownOf, roofColours, tonesFor } from "./look";

/**
 * The seasons' looks by the real date (brief 05: "seasonal looks by the real date"). A season
 * recolours what grows and what weather lies on: the leaves of every tree and the grass of every
 * lawn and park, wherever they are (a tower's roof garden and a shop's yard too), and where snow
 * lies in winter: the crown of a tree, the middle of a lawn, a plain card roof inside its edge.
 * A building an event made keeps its own colours, walls and roofs: colour means "this came from
 * an event". Nothing here rebuilds a model: the town is built in summer's
 * colours and `recolour` swaps them (decision 160).
 *
 * Snow lies on a thing and the thing shows at its edge (decision 440). A tree, a lawn or a roof
 * painted white all over read as a model nobody had coloured. So each has a part drawn in
 * `crownOf` its colour, which no eye tells from the rest: winter turns that part to snow, and
 * every other season paints it as the rest.
 */

import type { Season } from "../season";

/** Summer's colours the town is built in, and what each season turns them into. */
const GROWN = {
  leaves: C.leaves,
  grass: [tonesFor("paper").grass, tonesFor("seaside").grass],
  park: [tonesFor("paper").park, tonesFor("seaside").park],
  roof: C.cardRoof,
};

interface Look {
  leaves: readonly [string, string, string, string];
  grass: string;
  park: string;
  /** What lies on the crowns, the lawns and the plain roofs; null when nothing does. */
  snow: string | null;
}

const LOOKS: Record<Exclude<Season, "summer">, Look> = {
  // Fresh greens, and blossom on one tree in four: a round one, never a conifer (the third kind).
  spring: {
    leaves: ["#9fd08a", "#b4da8f", "#8cc77e", C.blossom],
    grass: "#b6dea0",
    park: "#9fd38c",
    snow: null,
  },
  // Warm leaves on the round trees, the conifers still green, and grass gone a little gold.
  autumn: {
    leaves: ["#d98b3a", "#e5a84b", "#6e9b6c", "#c9653b"],
    grass: "#c9d39c",
    park: "#bccb8e",
    snow: null,
  },
  // Dark evergreens and frosted grass, with snow lying on them and on the plain roofs.
  winter: {
    leaves: ["#6d8f78", "#7f9e88", "#5f8270", "#77977c"],
    grass: "#bfcfb9",
    park: "#b0c5ae",
    snow: "#f4f7f9",
  },
};

/** Each summer colour's swap for a season, as linear RGB the way vertex colours hold them. */
function swapsFor(season: Season): Array<{ from: Color; to: Color }> {
  if (season === "summer") return [];
  const look = LOOKS[season];
  const painted: Array<[string, string]> = [
    ...GROWN.leaves.map((from, i): [string, string] => [from, look.leaves[i] ?? from]),
    ...GROWN.grass.map((from): [string, string] => [from, look.grass]),
    ...GROWN.park.map((from): [string, string] => [from, look.park]),
    // A plain roof keeps its colour in every season: only what lies on it changes.
    [GROWN.roof, GROWN.roof],
  ];
  // Where snow lies on each of those: snow in winter, the thing's own colour otherwise.
  const snowed = [...painted, ...[...roofColours()].map((c): [string, string] => [c, c])].map(
    ([from, to]): [string, string] => [crownOf(from), look.snow ?? to],
  );
  return [...painted, ...snowed]
    .filter(([from, to]) => from !== to)
    .map(([from, to]) => ({ from: new Color(from), to: new Color(to) }));
}

const near = (a: number, b: number): boolean => Math.abs(a - b) < 1e-4;

/**
 * Vertex colours for a season, from the summer colours a model was built with: every colour that
 * is one of summer's leaves, grasses or snow-catching parts is swapped, and every other colour is
 * kept. Returns a new array; the summer one is untouched, so going back is the same call with
 * "summer".
 */
export function recolour(summer: Float32Array, season: Season): Float32Array {
  const out = new Float32Array(summer);
  const swaps = swapsFor(season);
  if (swaps.length === 0) return out;
  for (let i = 0; i + 2 < out.length; i += 3) {
    const r = out[i] as number;
    const g = out[i + 1] as number;
    const b = out[i + 2] as number;
    for (const { from, to } of swaps) {
      if (near(r, from.r) && near(g, from.g) && near(b, from.b)) {
        out[i] = to.r;
        out[i + 1] = to.g;
        out[i + 2] = to.b;
        break;
      }
    }
  }
  return out;
}
