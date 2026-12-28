/**
 * How much the picture costs. The town runs beside a local model, and on
 * many laptops the browser draws on the integrated graphics while the
 * model has the other card, so the scene has to be cheap enough for the
 * weaker of the two.
 */

export const QUALITIES = ["high", "medium", "low"] as const;
export type Quality = (typeof QUALITIES)[number];

export interface Picture {
  /** Pixels drawn for each CSS pixel: the least and the most. */
  dpr: [number, number];
  /** The side of the sun's shadow map, in texels. */
  shadowMap: number;
  /** How edges are smoothed: more samples a pixel (the dearest), a pass over the finished picture, or not at all. */
  edges: "msaa" | "smaa" | "none";
  /** With `edges` "msaa", how many samples a pixel: four where nothing says otherwise. */
  samples?: 2 | 4;
  /** For a look at the shadows, from the console only: the filter's radius in texels, in place of the sun's own. */
  shadowRadius?: number;
  /** Shading in the creases: how many samples it takes, or none. */
  ao: "medium" | "performance" | "off";
  /** Lit windows glow. */
  bloom: boolean;
  /** Darker corners. */
  vignette: boolean;
  /**
   * Whether the halos round the current thing and a stopped tower are drawn: any number above 0.
   * It was the share of the picture's size the library's outline was drawn at; the town's own
   * halo is always drawn at the picture's size, and costs less (decision 443).
   */
  halo: number;
  /** Frames a second while nothing is being moved by hand: the scooters and the people at their desks. */
  idleFps: number;
}

/**
 * Measured on integrated graphics at 1280 by 800:
 * smoothing edges over the finished picture costs 2 ms where four samples
 * a pixel cost 9, and the lighter crease shading saves another 1. Every
 * level rests at 30 frames a second: nothing in the town moves fast when
 * nobody is moving the camera, and a drag or a zoom asks for its own frames.
 */
export const PICTURES: Record<Quality, Picture> = {
  high: {
    dpr: [1.5, 2],
    shadowMap: 4096,
    edges: "smaa",
    ao: "performance",
    bloom: true,
    vignette: true,
    halo: 0.5,
    idleFps: 30,
  },
  medium: {
    dpr: [1, 1.5],
    shadowMap: 2048,
    edges: "smaa",
    ao: "performance",
    bloom: true,
    vignette: true,
    halo: 0.5,
    idleFps: 30,
  },
  low: {
    dpr: [1, 1.5],
    shadowMap: 1024,
    edges: "smaa",
    ao: "off",
    bloom: false,
    vignette: true,
    halo: 0.5,
    idleFps: 30,
  },
};

/**
 * What a frame may cost, in milliseconds, for the level to be kept: a
 * screen at 60 frames a second gives 16.7, and the browser needs some of
 * that to put the page together.
 */
export const FRAME_BUDGET_MS = 14;

/**
 * A frame that costs more than this at the lowest level, in milliseconds (under 30 frames a
 * second), means this machine draws the 3D town too slowly to use: the town opens as the 2D map
 * instead, as drei's PerformanceMonitor falls back and detect-gpu's lowest tier does (research 82).
 */
export const TOO_SLOW_MS = 33;

/** The level Automatic settled on last, and for what: the window's dots, and the card that drew them. */
export interface SettledLevel {
  quality: Quality;
  pixels: number;
  card: string | null;
  at: number;
}
/** How long the best level is taken as settled. The town still measures while it runs, and steps down when it must. */
const BEST_KEPT_MS = 30 * 24 * 3_600_000;
/** A lower one is asked about again sooner: something else may have been using the card. */
const LOWER_KEPT_MS = 12 * 3_600_000;

/**
 * The level to open on without measuring, or null. Measuring took about two seconds of each start, with the logo standing
 * over a finished town, and gave the same answer every time (decision 537).
 */
export function settledLevel(
  saved: unknown,
  now: { pixels: number; card: string | null; at: number },
): Quality | null {
  const s = saved as Partial<SettledLevel> | null;
  if (
    !s ||
    !QUALITIES.includes(s.quality as Quality) ||
    typeof s.pixels !== "number" ||
    typeof s.at !== "number"
  )
    return null;
  const quality = s.quality as Quality;
  const age = now.at - s.at;
  if (age < 0 || age > (quality === "high" ? BEST_KEPT_MS : LOWER_KEPT_MS)) return null;
  // A window a good deal larger, or another card, is another question.
  if (s.card !== now.card || now.pixels > s.pixels * 1.2) return null;
  return quality;
}

/** Whether a measured frame cost sends the town to the 2D map: only at the lowest level, and only past `TOO_SLOW_MS`. */
export function tooSlowFor3d(ms: number, quality: Quality): boolean {
  return quality === "low" && ms > TOO_SLOW_MS;
}

/**
 * What a run of frames says a frame costs once the card is working, in milliseconds: the middle
 * value of the run's last third. The first frames of a run are never the answer: a new level
 * compiles its shaders in them, and a graphics card that has been resting runs slow and takes
 * about ten frames of work to reach its speed (measured on integrated graphics, 2026-12-20: 30 ms,
 * then 16, down to 11 by the tenth frame, at a level that then holds 11). Null for a run too short
 * to say.
 */
export function sustainedMs(frames: readonly number[]): number | null {
  if (frames.length < 6) return null;
  const tail = frames.slice(-Math.max(3, Math.floor(frames.length / 3))).sort((a, b) => a - b);
  const mid = Math.floor(tail.length / 2);
  const middle = tail.length % 2 === 1 ? tail[mid] : ((tail[mid - 1] ?? 0) + (tail[mid] ?? 0)) / 2;
  return middle ?? null;
}

/** How often the town measures a frame again while it runs in Automatic, in milliseconds. */
export const PROBE_EVERY_MS = 30_000;
/** Frames in one such measurement: about a quarter of a second at 60 a second, long enough for a resting card to reach its speed. */
export const PROBE_FRAMES = 24;
/** Frames in each run when the town opens, behind its loading sketch. */
export const START_FRAMES = 12;
/** The most runs one level gets when the town opens. */
export const START_RUNS = 6;
/** A run this many times over what the running measure allows settles a level as over without another run. */
export const START_HOPELESS = 2.5;

/**
 * What the runs so far say about a level when the town opens. A page that has just loaded is
 * still compiling, filling buffers and painting itself on the same card, so the first runs read
 * high and fall run by run (measured: 13 to 15 ms, and now and then 30 or more, in the first
 * runs of a level that then holds 9). So: a run inside the budget settles it at once; a level
 * over the budget is given another run while each is still a tenth better than the one before,
 * up to `START_RUNS`. Then it is over only if its best run was over by the same quarter the
 * running measure allows (`PROBE_OVER`). A level between the two is kept: an opening that reads
 * too high would cost a level for the whole visit, since the level never steps back up, while one
 * that reads too low is put right by the running measure within seconds (`probeDelay`).
 */
export function startVerdict(readings: readonly number[]): "fits" | "again" | "over" {
  const last = readings[readings.length - 1];
  if (last === undefined) return "again";
  if (last <= FRAME_BUDGET_MS) return "fits";
  // Far over is over at once: a slow machine must not wait through a second run of frames that
  // each take a sixth of a second. The worst first run measured for a level that fits read 2.2
  // times what it settled at.
  if (last > FRAME_BUDGET_MS * PROBE_OVER * START_HOPELESS) return "over";
  const before = readings[readings.length - 2];
  const falling = before === undefined || last <= before * 0.9;
  if (falling && readings.length < START_RUNS) return "again";
  return Math.min(...readings) <= FRAME_BUDGET_MS * PROBE_OVER ? "fits" : "over";
}

/** How soon the first measurements at a level follow each other, in milliseconds. */
export const PROBE_SOON_MS = 5000;

/**
 * How long until the next measurement while the town runs, given how many this level has had. A
 * level's first three come five seconds apart, so one the opening measure kept on the benefit of
 * the doubt is stepped down within a quarter of a minute if it does not fit; after that, one
 * every half minute.
 */
export function probeDelay(taken: number): number {
  return taken < PROBES_TO_STEP ? PROBE_SOON_MS : PROBE_EVERY_MS;
}
/** A measurement counts as over when a frame costs more than the budget times this: over a 60-a-second frame, so it shows. */
export const PROBE_OVER = 1.25;
/** Measurements over in a row before the level steps down: a minute and a half of it, not one busy moment. */
export const PROBES_TO_STEP = 3;

/**
 * What a measurement taken while the town runs does to the level (T17, decision 465). Three in a
 * row over the budget by a quarter step the level down one, and the count starts again at the new
 * level; one that fits clears the count. Only in Automatic: a level picked by hand is never
 * measured away (decision 424). It never steps up: within a visit the level only falls, so a
 * model that takes the card for one round cannot make the picture flip back and forth. At the
 * lowest level nothing happens: a busy quarter of an hour is not a reason to take the 3D town
 * away, which only the measurement on opening does (`tooSlowFor3d`).
 */
export function afterProbe(
  over: number,
  ms: number,
  quality: Quality,
  automatic: boolean,
): { over: number; lower: Quality | null } {
  if (!automatic) return { over: 0, lower: null };
  if (ms <= FRAME_BUDGET_MS * PROBE_OVER) return { over: 0, lower: null };
  const lower = lowerQuality(quality);
  if (!lower) return { over: 0, lower: null };
  if (over + 1 < PROBES_TO_STEP) return { over: over + 1, lower: null };
  return { over: 0, lower };
}

/** The next level down, or null at the bottom. */
export function lowerQuality(q: Quality): Quality | null {
  return q === "high" ? "medium" : q === "medium" ? "low" : null;
}

/** The level a saved setting names; null means "choose by measuring". */
export function chosenQuality(saved: unknown): Quality | null {
  return QUALITIES.find((q) => q === saved) ?? null;
}

/**
 * Full, picked by hand, draws four samples a pixel (decision 449). Smoothing the finished
 * picture cannot rebuild a line thinner than a pixel: rails, posts and road lines broke into dots.
 * Four samples keep them whole, and cost about 8 ms a frame on integrated graphics at 1920 by
 * 1200 (25.7 ms against 18.1). Someone who picks the top level has asked for the best picture;
 * Automatic's Full keeps the cheaper smoothing, so a machine it suits is not stepped down a level
 * by a cost it did not have before.
 *
 * On a screen of two pixels or more to the CSS pixel it draws two samples a pixel, not four
 * (decision 471). The owner's screen is such a one (2880 by 1800 at 200%), which nobody had
 * measured on: their window drew 2534 by 1530 pixels with four samples each, 27 ms a frame on
 * integrated graphics, about 36 frames a second at best while the camera moved. Two samples
 * there cost 20 ms, and a CSS pixel still gets eight samples where four at a pixel and a half
 * gave nine: magnified pixel for pixel the two pictures could not be told apart. Drawing fewer
 * pixels only while the camera moves, as game engines do, was built and taken out: each change of
 * size gives every buffer of the picture back and asks for it again, 0.1 to 0.3 s in which
 * nothing was drawn, at the start and end of every drag (research 88).
 */
export const DENSE_SCREEN = 2;
function sharpest(picture: Picture, quality: Quality, byHand: boolean, density: number): Picture {
  if (quality !== "high" || !byHand) return picture;
  return { ...picture, edges: "msaa", samples: density >= DENSE_SCREEN ? 2 : 4 };
}

/**
 * While measuring (a development build only), any part of the picture can
 * be overridden from the console:
 * `localStorage.setItem("town3d.picture", '{"ao":"off"}')`, then reload.
 */
export function pictureFor(
  quality: Quality,
  byHand = false,
  /** Device pixels to the CSS pixel on this screen. */
  density: number = globalThis.devicePixelRatio ?? 1,
): Picture {
  const base = sharpest(PICTURES[quality], quality, byHand, density);
  if (!import.meta.env.DEV) return base;
  try {
    const raw = globalThis.localStorage?.getItem("town3d.picture");
    return raw ? { ...base, ...(JSON.parse(raw) as Partial<Picture>) } : base;
  } catch {
    return base;
  }
}
