/**
 * When the app closes by itself. The one-click start (`npm start -- --app`, `Idea Tryouts.cmd`) runs
 * the server with no console, so it has to end when its windows do, as an app does.
 *
 * A window counts while its page holds a WebSocket. A minimised or covered window keeps its
 * socket: the browser answers pings even while the page's timers are slowed. So a window
 * that is still there is never mistaken for a closed one. After the last socket goes, the
 * server waits CLOSE_AFTER_MS, for a reload, a dropped network or a page the browser restarted.
 *
 * It never closes while a round, an evidence job or a lab job is running: those finish first.
 * Autoplay is stopped once the window has been gone that long (after the round in progress),
 * because closing the window is how a user stops a town playing, and spending usage, unseen.
 *
 * It stays for the owner's phone only when asked to, with a phone paired (research 101). A phone is never a
 * window: autoplay still stops when the last window goes.
 *
 * A computer that slept looks like a long silence. A gap between two
 * checks well over the check interval means the computer slept, and the silence restarts.
 */

export const CHECK_EVERY_MS = 5_000;
export const CLOSE_AFTER_MS = 120_000;
/** A gap between two checks this long means the computer slept. */
export const SLEPT_AFTER_MS = 20_000;
export const AUTOPLAY_STOPPED =
  "The Idea Tryouts window was closed, so autoplay stopped after the round in progress.";

export interface WatchState {
  /** When a window was last seen (a socket open). */
  lastSeen: number;
  /** When the last check ran. */
  lastTick: number;
}

export interface WatchInput {
  now: number;
  /** Dashboard sockets open now. */
  windows: number;
  /** A round, an evidence job or a lab job is running or queued. */
  busy: boolean;
  /** Autoplay is on. */
  autoplay: boolean;
  /** The owner asked for the app to stay for their phone (Settings, Phone). */
  phone?: boolean;
}

export type WatchResult =
  | { close: false; slept: boolean; stopAutoplay: boolean }
  | { close: true; reason: string };

export function watchStart(now: number): WatchState {
  return { lastSeen: now, lastTick: now };
}

/** One check. Updates `state` in place. */
export function watchStep(
  state: WatchState,
  input: WatchInput,
  closeAfter: number = CLOSE_AFTER_MS,
): WatchResult {
  const { now } = input;
  // A check from before the last one means the clock was set back: the silence restarts then too, or
  // the app stayed open with no window until the old time came round again.
  const slept = now - state.lastTick > SLEPT_AFTER_MS || now < state.lastTick;
  state.lastTick = now;
  if (slept || input.windows > 0) state.lastSeen = now;
  const quiet = now - state.lastSeen;
  if (input.windows > 0 || quiet <= closeAfter) return { close: false, slept, stopAutoplay: false };
  if (input.busy || input.autoplay || input.phone)
    return { close: false, slept, stopAutoplay: input.autoplay };
  return { close: true, reason: `no window for ${Math.round(quiet / 1000)} s and nothing running` };
}
