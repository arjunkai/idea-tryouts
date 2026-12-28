import type { TowerFrame } from "./model";

/**
 * How the still town is painted (the new look, 2026-12-25): everything in greys, with a little left of what grows, and
 * each building's own colour, bright where its lights are on and faded where they are out. The values are the picture's
 * maker's own (`design/final/town2/maker` in the playtest folder). Pure: colours in, colours out.
 */
export type Rgb = [number, number, number];
export type Sky = "day" | "night";

export const toLinear = (c: number): number => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
export const toScreen = (c: number): number => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);
export const fromHex = (h: string): Rgb =>
  [1, 3, 5].map((i) => Number.parseInt(h.slice(i, i + 2), 16) / 255) as Rgb;
const map3 = (c: Rgb, f: (v: number, i: number) => number): Rgb => [f(c[0], 0), f(c[1], 1), f(c[2], 2)];
const mix = (a: Rgb, b: Rgb, t: number): Rgb => map3(a, (v, i) => v + ((b[i] as number) - v) * t);
const grey = (c: Rgb, keep = 0): Rgb => {
  const y = 0.3 * c[0] + 0.55 * c[1] + 0.15 * c[2];
  return map3(c, (v) => y + (v - y) * keep);
};
function hue([r, g, b]: Rgb): [degrees: number, strength: number] {
  const top = Math.max(r, g, b);
  const c = top - Math.min(r, g, b);
  if (!c) return [0, 0];
  const h = top === r ? ((g - b) / c) % 6 : top === g ? (b - r) / c + 2 : (r - g) / c + 4;
  return [(h * 60 + 360) % 360, c / top];
}

/** The six the app knows, as they look best in this light; any other wears its own colour. */
const OWN: Record<Sky, Record<string, string>> = {
  day: {
    claude: "#cf6034",
    ollama: "#2f8558",
    gemini: "#2b66d0",
    groq: "#ef8a1c",
    nvidia: "#7ab51a",
    openrouter: "#139a90",
  },
  night: {
    claude: "#d0603a",
    ollama: "#2f8a5c",
    gemini: "#2f69dc",
    groq: "#ee8a20",
    nvidia: "#74ae18",
    openrouter: "#149c92",
  },
};
const BOOST: Record<string, number> = {
  claude: 1.6,
  ollama: 1.45,
  gemini: 1.5,
  groq: 1.75,
  nvidia: 1.6,
  openrouter: 1.4,
};
const FADE: Record<Sky, number> = { day: 0.86, night: 0.62 };
/** The dark shade a building's own colour is mixed with for its trim (`drawTower`). */
const TRIM = fromHex("#1d2433");
const PRACTICE = "mock";

export type Plot = Pick<TowerFrame, "x" | "z"> & { id: string; colour: string };

/** The building whose plot this spot of the ground is on. */
export const plotAt = (plots: readonly Plot[], x: number, z: number): Plot | null =>
  plots.find((t) => Math.abs(x - t.x) < 1.56 && Math.abs(z - t.z) < 1.56) ?? null;

/** Nobody's colour: grey, with a little left of what grows and what is wood. */
function plain(c0: Rgb, sky: Sky, building: boolean): Rgb {
  const night = sky === "night";
  const c = building || night ? c0 : map3(c0, (v) => v * 0.93);
  const [h, s] = hue(c);
  if (h > 65 && h < 175 && s > 0.12) return mix(grey(c, night ? 0.12 : 0.2), [0, 0, 0], night ? 0.2 : 0.04);
  if (h < 50 && s > 0.3) return grey(c, night ? 0 : 0.14);
  return grey(c);
}

const near = (a: Rgb, c: Rgb): boolean =>
  Math.abs(a[0] - c[0]) + Math.abs(a[1] - c[1]) + Math.abs(a[2] - c[2]) < 0.02;

/** A painted surface's colour, as the screen shows it. */
export function paintOf(c0: Rgb, on: Plot | null, lit: boolean, sky: Sky): Rgb {
  if (!on) return plain(c0, sky, false);
  const own = fromHex(on.colour);
  const trim = !near(own, c0) && near(mix(own, TRIM, 0.35), c0);
  const its = trim || near(own, c0);
  if (on.id === PRACTICE && its) return trim ? [0.5, 0.5, 0.5] : [0.62, 0.62, 0.62];
  if (!its) return plain(c0, sky, on.id !== PRACTICE);
  const night = sky === "night";
  let c = fromHex(OWN[sky][on.id] ?? on.colour);
  if (!lit) c = map3(mix(c, grey(c), FADE[sky]), (v) => v * (night ? 0.78 : 0.8));
  if (trim) c = mix(c, [0.1, 0.1, 0.1], 0.35);
  return lit && night ? map3(c, (v) => v * (BOOST[on.id] ?? 1.5)) : c;
}

/** Added light in a building's rooms, by how strong the town's own lamp there is (linear). */
export function roomOf(strength: number, lit: boolean, building: boolean, sky: Sky): Rgb {
  const night = sky === "night";
  if (!building) return night ? [0.05, 0.036, 0.018] : [0, 0, 0];
  if (!lit) return [0, 0, 0];
  if (strength > 0.9) return night ? [1.5, 1.0, 0.42] : [1.0, 0.72, 0.36];
  if (strength > 0.2) return night ? [0.62, 0.41, 0.2] : [0.28, 0.176, 0.064];
  return night ? [0.45, 0.27, 0.1] : [0.15, 0.094, 0.032];
}

/** A lamp in the street: as it is, but never blue (linear in and out). */
export function lampOf(c: Rgb): Rgb {
  const seen = map3(c, toScreen);
  const [h] = hue(seen);
  return map3(h > 180 && h < 260 ? grey(seen, 0.25) : seen, toLinear);
}

/** What stands on a desk's spot: the desk, a person, their screen and lamp, and the core's window. */
export type Part = "desks" | "bodies" | "heads" | "hats" | "lamps" | "shades" | "cores";
const SKIN = map3(fromHex("#edd0ab"), toLinear);

/** That part's colour (linear). `c` is what it wears where the lights are on. */
export function partOf(part: Part, c: Rgb, lit: boolean, sky: Sky): Rgb {
  const night = sky === "night";
  if (lit) {
    if (part === "cores") return night ? [1.5, 1.0, 0.42] : [0.95, 0.68, 0.32];
    if (part === "lamps") return night ? [1.3, 1.1, 0.8] : [0.9, 0.75, 0.5];
    return c;
  }
  if (part === "cores") return night ? [0.012, 0.012, 0.012] : [0.035, 0.035, 0.037];
  if (part === "lamps") return [0.02, 0.02, 0.02];
  if (part === "shades") return night ? [0.03, 0.03, 0.03] : [0.4, 0.4, 0.4];
  const g = 0.3 * c[0] + 0.55 * c[1] + 0.15 * c[2];
  if (part === "heads") return map3(SKIN, (v) => (g * 0.6) / v);
  if (night) return [0.45 * g, 0.62 * g, 1.1 * g];
  const q = 0.12 + 0.6 * g;
  return [q, q, q];
}
