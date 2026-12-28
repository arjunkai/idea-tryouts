/**
 * What held the page up, written to the server's log (`data/app.log` from the one-click start).
 *
 * After the app was left alone for five or ten minutes, the camera didn't move for a couple of seconds. It never happened while a recorder was attached, and a
 * window cannot be reached from outside without starting it for that. So the built app records it
 * itself: each time the page is come back to after a minute or more, it watches the next ten
 * seconds and writes one line saying how long it was left, the longest gap between two frames,
 * the long tasks, how long the first press waited for a frame, and whether the graphics context
 * was lost, the connection dialled again, the computer slept, the browser froze the page or the
 * town was watching by itself. A task of 400 ms or more at any other time gets a line too, and so
 * does a page the browser threw away while it was hidden and had to load again. Nothing here is an event and
 * nothing leaves the machine: the server only answers on 127.0.0.1.
 */

/**
 * Left this long without a press, a move of the pointer, a key or the wheel (or hidden), what
 * comes next is "coming back".
 */
export const AWAY_MS = 60_000;
/** A return after this long is written down even when nothing was slow, so "it was fine" is on record too. */
export const AWAY_ALWAYS_MS = 300_000;
/** How long a return is watched. */
export const WATCH_MS = 10_000;
/** A gap between frames, or a task, at least this long is slow enough to say. */
export const SLOW_MS = 250;
/** A task this long is written down whenever it happens. */
export const TASK_MS = 400;
/** The most lines one visit writes. */
export const LINES_MOST = 40;

export interface Return {
  /** Since the last press, key or wheel, or since the page was hidden, whichever is longer ago. */
  awayMs: number;
  /** How much of that the page was hidden (minimised, covered or the screen off). */
  hiddenMs: number;
  /** The longest gap between two frames while the return was watched. */
  worstGapMs: number;
  /** Every task of `SLOW_MS` or more in that time. */
  tasks: number[];
  /** From the first press to the first frame after it; null when nothing was pressed. */
  pressToFrameMs: number | null;
  lostContext: boolean;
  /** Times the page dialled the server again. */
  redials: number;
  /** The clock jumped while the page was left: the computer slept. */
  slept: boolean;
  /** How long the browser had the page frozen while it was left (Edge's sleeping tabs do this). */
  frozenMs: number;
  /** The town was watching by itself (no card top left) when the page was come back to. */
  watching: boolean;
  /** The page's own name for where it is: "town" or a page id. */
  where: string;
  /** The 3D town's level, or "2D map", or "" away from the town. */
  picture: string;
}

const whole = (ms: number): string => Math.round(ms).toLocaleString("en-GB");

function span(ms: number): string {
  if (ms < 90_000) return `${Math.round(ms / 1000)} s`;
  if (ms < 5_400_000) return `${Math.round(ms / 60_000)} min`;
  return `${(ms / 3_600_000).toFixed(1)} h`;
}

/** Whether anything in a return was slow or broke. */
export function wasSlow(r: Return): boolean {
  return (
    r.worstGapMs >= SLOW_MS ||
    r.tasks.length > 0 ||
    (r.pressToFrameMs ?? 0) >= SLOW_MS ||
    r.lostContext ||
    r.redials > 0
  );
}

/** The line for a return, or null when it was short and nothing was slow. */
export function returnNote(r: Return): string | null {
  const slow = wasSlow(r);
  if (!slow && r.awayMs < AWAY_ALWAYS_MS) return null;
  const parts = [
    `back after ${span(r.awayMs)}${r.hiddenMs >= 1000 ? ` (hidden ${span(r.hiddenMs)})` : ""} on ${r.where}`,
    slow ? "slow" : "nothing slow",
    `longest gap between frames ${whole(r.worstGapMs)} ms`,
  ];
  if (r.tasks.length > 0) parts.push(`tasks of ${r.tasks.map(whole).join(", ")} ms`);
  if (r.pressToFrameMs !== null) parts.push(`first press to a frame ${whole(r.pressToFrameMs)} ms`);
  if (r.lostContext) parts.push("graphics context lost");
  if (r.redials > 0) parts.push(`dialled the server again ${r.redials} time${r.redials === 1 ? "" : "s"}`);
  if (r.slept) parts.push("the computer had slept");
  if (r.frozenMs >= 1000) parts.push(`the browser had frozen the page for ${span(r.frozenMs)}`);
  if (r.watching) parts.push("the town was watching by itself");
  if (r.picture) parts.push(r.picture);
  return parts.join("; ");
}

/**
 * The line for one long task away from a return, or null when it is too short to say. `opening`
 * says the town's scene was still being built, which is where a long one is expected.
 */
export function taskNote(ms: number, where: string, opening = false): string | null {
  if (ms < TASK_MS) return null;
  return `a task of ${whole(ms)} ms on ${where}${opening ? ", while the town was opening" : ""}`;
}

/**
 * The line for how the page came to load, or null for an ordinary opening. A browser short of
 * memory, or set to save it, throws a hidden page away and loads it again when it is shown: from
 * the user's side the app they left is slow to answer when they come back.
 */
export function loadNote(discarded: boolean, where: string): string | null {
  return discarded
    ? `the browser had thrown the page away while it was hidden; it loaded again on ${where}`
    : null;
}

interface Deps {
  /** Times the page has dialled the server so far. */
  dials: () => number;
  send: (text: string) => void;
}

function whereNow(): string {
  const page = location.hash.replace(/^#\/?/, "").split("/")[0];
  return page ? page : "town";
}

/** The town's scene is asked for and not yet drawn. */
function townOpening(): boolean {
  return (
    document.querySelector(".home-scene") !== null && document.querySelector(".home-scene-ready") === null
  );
}

function pictureNow(): string {
  const town = document.querySelector<HTMLElement>(".town3d");
  if (town) return `3D ${town.dataset.graphics ?? ""}`.trim();
  return document.querySelector(".home-flat") ? "2D map" : "";
}

/** Start recording. Returns a function that stops it. */
export function startStallLog(deps: Deps): () => void {
  let lines = 0;
  const say = (text: string | null): void => {
    if (text === null || lines >= LINES_MOST) return;
    lines += 1;
    deps.send(text);
  };
  // Wall time, since a sleeping computer stops the page's own clock.
  let activeAt = Date.now();
  let hiddenAt: number | null = document.visibilityState === "hidden" ? Date.now() : null;
  let hiddenMs = 0;
  let slept = false;
  let frozenAt: number | null = null;
  let frozenMs = 0;
  say(loadNote((document as Document & { wasDiscarded?: boolean }).wasDiscarded === true, whereNow()));
  let watch: {
    r: Return;
    until: number;
    last: number;
    pressAt: number | null;
    dials: number;
    frame: number;
    /** The window was hidden since the last frame: the gap to the next one is not counted. */
    skip: boolean;
  } | null = null;

  const tasks = new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) {
      if (watch) {
        if (entry.duration >= SLOW_MS) watch.r.tasks.push(entry.duration);
      } else say(taskNote(entry.duration, whereNow(), townOpening()));
    }
  });
  try {
    tasks.observe({ entryTypes: ["longtask"] });
  } catch {
    // A browser without long tasks: the gaps between frames still say it.
  }

  const finish = (): void => {
    if (!watch) return;
    cancelAnimationFrame(watch.frame);
    watch.r.redials = deps.dials() - watch.dials;
    say(returnNote(watch.r));
    watch = null;
  };
  const frame = (now: number): void => {
    if (!watch) return;
    const gap = now - watch.last;
    watch.last = now;
    // A gap across a time the window was hidden, or longer than the watch itself (the computer
    // slept, the window went away again), is not the page stalling: the watch starts over from here.
    if (watch.skip || gap > WATCH_MS) {
      watch.skip = false;
      watch.until = now + WATCH_MS;
    } else watch.r.worstGapMs = Math.max(watch.r.worstGapMs, gap);
    // A frame is stamped with when it began, which can be just before the press that it shows.
    if (watch.pressAt !== null && watch.r.pressToFrameMs === null)
      watch.r.pressToFrameMs = Math.max(0, performance.now() - watch.pressAt);
    if (now >= watch.until) finish();
    else watch.frame = requestAnimationFrame(frame);
  };
  const cameBack = (): void => {
    const now = Date.now();
    const awayMs = now - activeAt;
    activeAt = now;
    if (watch || awayMs < AWAY_MS) return;
    const at = performance.now();
    watch = {
      r: {
        awayMs,
        hiddenMs,
        worstGapMs: 0,
        tasks: [],
        pressToFrameMs: null,
        lostContext: false,
        redials: 0,
        slept,
        frozenMs,
        watching: whereNow() === "town" && pictureNow() !== "" && !document.querySelector(".hud-view"),
        where: whereNow(),
        picture: pictureNow(),
      },
      until: at + WATCH_MS,
      last: at,
      pressAt: null,
      dials: deps.dials(),
      frame: requestAnimationFrame(frame),
      skip: false,
    };
    hiddenMs = 0;
    slept = false;
    frozenMs = 0;
  };
  const onInput = (event: Event): void => {
    cameBack();
    if (watch && watch.pressAt === null && event.type === "pointerdown") watch.pressAt = performance.now();
  };
  const onVisibility = (): void => {
    const now = Date.now();
    if (document.visibilityState === "hidden") {
      // Left now, unless it had already been left alone for longer.
      hiddenAt = now;
      if (watch) watch.skip = true;
      return;
    }
    if (hiddenAt !== null) hiddenMs += now - hiddenAt;
    hiddenAt = null;
    cameBack();
  };
  const onFreeze = (): void => {
    frozenAt = Date.now();
  };
  const onResume = (): void => {
    if (frozenAt !== null) frozenMs += Date.now() - frozenAt;
    frozenAt = null;
  };
  const onLost = (): void => {
    if (watch) watch.r.lostContext = true;
    else say(`graphics context lost on ${whereNow()}`);
  };
  // A timer that fires far later than asked while the wall clock ran on: the computer slept.
  let tick = Date.now();
  const clock = window.setInterval(() => {
    const now = Date.now();
    // A hidden page's timers come as seldom as once a minute: only a longer silence is sleep.
    if (now - tick > 150_000) slept = true;
    tick = now;
  }, 5000);

  const inputs = ["pointerdown", "pointermove", "keydown", "wheel"] as const;
  for (const type of inputs) window.addEventListener(type, onInput, { capture: true, passive: true });
  document.addEventListener("visibilitychange", onVisibility);
  document.addEventListener("webglcontextlost", onLost, true);
  document.addEventListener("freeze", onFreeze);
  document.addEventListener("resume", onResume);
  // Closed within the ten seconds of a return: it is written down all the same.
  window.addEventListener("pagehide", finish);
  return () => {
    finish();
    window.removeEventListener("pagehide", finish);
    tasks.disconnect();
    window.clearInterval(clock);
    for (const type of inputs) window.removeEventListener(type, onInput, { capture: true });
    document.removeEventListener("visibilitychange", onVisibility);
    document.removeEventListener("webglcontextlost", onLost, true);
    document.removeEventListener("freeze", onFreeze);
    document.removeEventListener("resume", onResume);
  };
}
