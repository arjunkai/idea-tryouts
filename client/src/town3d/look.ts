/**
 * The scene's colours and its light at each hour. One
 * time-of-day value drives the sun, the sky, the fog and how bright the
 * lights are.
 */

export interface Tones {
  paper: string;
  surveyLine: string;
  grass: string;
  park: string;
  pavement: string;
}

const PAPER: Tones = {
  paper: "#f1e9d6",
  surveyLine: "#d6ccb2",
  grass: "#bcd9a2",
  park: "#a3cf8e",
  pavement: "#e9dfc9",
};

const SEASIDE: Tones = {
  paper: "#eef0e4",
  surveyLine: "#cdd6c8",
  grass: "#b4dcc2",
  park: "#96cfae",
  pavement: "#f3ead6",
};

/** The board, grass and pavement for the user's palette look. */
export function tonesFor(palette: string): Tones {
  return palette === "seaside" ? SEASIDE : PAPER;
}

export const C = {
  road: "#9da3b0",
  mainRoad: "#8b92a1",
  marking: "#f4efe2",
  water: "#8fc8d8",
  card: "#fbf6ea",
  cardRoof: "#e7ddc9",
  cardShade: "#dcd2bc",
  glass: "#3d4862",
  light: "#ffd98a",
  pizza: "#c2371f",
  cream: "#fbf1d0",
  ink: "#1d2433",
  wood: "#c99b63",
  trunk: "#8d6d4d",
  leaves: ["#8fc27c", "#a6d08b", "#7bb872", "#b5d58f"],
  blossom: "#f2b8c6",
  concrete: "#cfcabe",
  steel: "#8a93a3",
  scaffold: "#e3a73c",
  gold: "#f0b23e",
  skin: "#edd0ab",
} as const;

/**
 * The light in an office after dark (decision 458): a warm lamp's, a good deal dimmer than day.
 * It falls on the floor, the desks and the people of every tower whose lights are on.
 */
export const ROOM_LIGHT = "#8f7448";

/**
 * The colour of the part of a tree that snow lies on: its leaf's colour one step of blue away. No
 * eye tells the two apart, so the tree is one colour in every other season, and winter can find
 * the crown by its colour, the way a season finds everything it repaints (`seasons.ts`).
 */
/** How far down a round tree's crown snow lies, from the top, and how far it tips to one side. */
export const SNOW_ANGLE = 0.82;
export const SNOW_LEAN = 0.2;

export function crownOf(leaf: string): string {
  const blue = Number.parseInt(leaf.slice(5, 7), 16);
  const next = blue < 255 ? blue + 1 : blue - 1;
  return `${leaf.slice(0, 5)}${next.toString(16).padStart(2, "0")}`;
}

/**
 * The colours of roofs that are nobody's plant or lawn (a tower's deck, a built idea's roof, a
 * landmark's), each put here as it is drawn: winter lays snow on their crowns too, and a new roof
 * joins by being drawn in `snowOn` its colour, with no list to keep in step.
 */
const roofs = new Set<string>();
export const roofColours = (): ReadonlySet<string> => roofs;
/** The colour of the part of a roof where snow lies: the roof's own to the eye, until winter. */
export function snowOn(colour: string): string {
  const own = colour.toLowerCase();
  roofs.add(own);
  return crownOf(own);
}

/** The part of a sloping roof snow lies on: the upper slope, with the roof's own colour under it at the eave. */
export const snowyRoof = (colour: string): { colour: string; from: number } => ({
  colour: snowOn(colour),
  from: 0.42,
});

export interface Sky {
  /** Where the light comes from (towards the sun or the moon), unit length. */
  sun: [number, number, number];
  sunColour: string;
  sunPower: number;
  skyColour: string;
  groundColour: string;
  hemiPower: number;
  /** The horizon: the background and the fog. */
  horizon: string;
  /** How bright lamps and windows are, 0 by day to 1 at night. */
  glow: number;
}

interface Key {
  at: number;
  el: number;
  az: number;
  sunColour: string;
  sunPower: number;
  skyColour: string;
  groundColour: string;
  hemiPower: number;
  horizon: string;
  glow: number;
}

// Hours of the day. The night's light is the moon, low and blue; the sun takes over at dawn.
const KEYS: Key[] = [
  {
    at: 0,
    el: 0.9,
    az: -0.6,
    sunColour: "#a9bdf0",
    sunPower: 1.5,
    skyColour: "#4e5c8e",
    groundColour: "#262539",
    hemiPower: 0.75,
    horizon: "#1f2747",
    glow: 1,
  },
  {
    at: 5,
    el: 0.8,
    az: -0.2,
    sunColour: "#a9bdf0",
    sunPower: 1.5,
    skyColour: "#4e5c8e",
    groundColour: "#262539",
    hemiPower: 0.75,
    horizon: "#232b4d",
    glow: 1,
  },
  {
    at: 6.5,
    el: 0.32,
    az: 1.9,
    sunColour: "#ffc59a",
    sunPower: 1.5,
    skyColour: "#c9c6d8",
    groundColour: "#7a6f6a",
    hemiPower: 0.75,
    horizon: "#f1cdb6",
    glow: 0.55,
  },
  {
    at: 8.5,
    el: 0.7,
    az: 1.5,
    sunColour: "#fff0d8",
    sunPower: 2.5,
    skyColour: "#d5e6f2",
    groundColour: "#b3a88f",
    hemiPower: 1.05,
    horizon: "#e6eef0",
    glow: 0,
  },
  {
    at: 13,
    el: 1.05,
    az: 0.7,
    sunColour: "#fff6e6",
    sunPower: 2.9,
    skyColour: "#d3e7f5",
    groundColour: "#bfb49a",
    hemiPower: 1.1,
    horizon: "#e4eef2",
    glow: 0,
  },
  {
    at: 17,
    el: 0.6,
    az: -0.5,
    sunColour: "#ffe6c2",
    sunPower: 2.5,
    skyColour: "#d9e2ee",
    groundColour: "#b9a88c",
    hemiPower: 1.0,
    horizon: "#f0e8dc",
    glow: 0,
  },
  {
    at: 19,
    el: 0.24,
    az: -1.1,
    sunColour: "#ffb978",
    sunPower: 3.6,
    skyColour: "#a3a6d8",
    groundColour: "#9a8578",
    hemiPower: 1.45,
    horizon: "#f0b99a",
    glow: 0.6,
  },
  {
    at: 20.5,
    el: 0.7,
    az: -0.9,
    sunColour: "#a9bdf0",
    sunPower: 1.5,
    skyColour: "#4e5c8e",
    groundColour: "#262539",
    hemiPower: 0.75,
    horizon: "#262c52",
    glow: 1,
  },
  {
    at: 24,
    el: 0.9,
    az: -0.6,
    sunColour: "#a9bdf0",
    sunPower: 1.5,
    skyColour: "#4e5c8e",
    groundColour: "#262539",
    hemiPower: 0.75,
    horizon: "#1f2747",
    glow: 1,
  },
];

const channel = (hex: string, i: number): number => Number.parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16);
function lerpHex(a: string, b: string, t: number): string {
  const part = (i: number): string =>
    Math.round(channel(a, i) + (channel(b, i) - channel(a, i)) * t)
      .toString(16)
      .padStart(2, "0");
  return `#${part(0)}${part(1)}${part(2)}`;
}
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/** The light at an hour of the day, 0 to 24. */
export function skyAt(hours: number): Sky {
  const h = ((hours % 24) + 24) % 24;
  let i = 0;
  while (i < KEYS.length - 2 && h >= (KEYS[i + 1] as Key).at) i++;
  const a = KEYS[i] as Key;
  const b = KEYS[i + 1] as Key;
  const raw = (h - a.at) / (b.at - a.at);
  const t = raw * raw * (3 - 2 * raw);
  const el = lerp(a.el, b.el, t);
  const az = lerp(a.az, b.az, t);
  return {
    sun: [Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)],
    sunColour: lerpHex(a.sunColour, b.sunColour, t),
    sunPower: lerp(a.sunPower, b.sunPower, t),
    skyColour: lerpHex(a.skyColour, b.skyColour, t),
    groundColour: lerpHex(a.groundColour, b.groundColour, t),
    hemiPower: lerp(a.hemiPower, b.hemiPower, t),
    horizon: lerpHex(a.horizon, b.horizon, t),
    glow: lerp(a.glow, b.glow, t),
  };
}

/**
 * Whether the town is lit by its lamps at an hour: from dusk until the morning is up. The plates
 * over the town wear the night's look then, whatever look the page has, so that nothing bright
 * sits on a dark town (decision 171). No three.js in this file: the town's home reads it.
 */
export function lampsLit(hours: number): boolean {
  return skyAt(hours).glow >= 0.5;
}

/** The hour whose light the town stands in: the one picked in View, else the current one (decision 613). */
export function hourFor(setting: unknown, now: Date): number {
  if (setting === "day") return 13;
  if (setting === "night") return 22;
  if (setting === "dusk") return 19;
  return now.getHours() + now.getMinutes() / 60;
}
