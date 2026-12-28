import { WELCOME_KEY } from "./welcomekey";

/**
 * When the box about a new version may open by itself (the owner, 2026-12-25; decision 584). All of these, or it waits, and
 * only the words in the menu show: a new person must get the welcome and their first round first, and nobody is interrupted.
 */
export interface Moment {
  /** The version that is running, the newest there is, and the one whose box was closed with "Not now". */
  newest: string | null;
  notNow: unknown;
  /** The opening is over. */
  opened: boolean;
  /** The welcome has been closed, by whoever this town belongs to, and isn't on screen. */
  welcomed: boolean;
  /** A round of this town has ended. */
  playedOne: boolean;
  /** A round is running, or a run of them is on. */
  playing: boolean;
  /** Something is typed and not saved. */
  typing: boolean;
  /** Another box is open. */
  boxOpen: boolean;
  /** How long ago the last key was pressed, in ms. */
  sinceKey: number;
  /** The window is the one in front. */
  inFront: boolean;
}
export const KEYS_QUIET_MS = 30_000;
/** Any box or question that is open: a dialog of the browser's own, and a small one under its button (25). */
export const OPEN_BOX = 'dialog[open], [role="dialog"]';

export function mayOpen(m: Moment): boolean {
  return (
    m.newest !== null &&
    m.notNow !== m.newest &&
    m.opened &&
    m.welcomed &&
    m.playedOne &&
    !m.playing &&
    !m.typing &&
    !m.boxOpen &&
    m.sinceKey >= KEYS_QUIET_MS &&
    m.inFront
  );
}

/** A town whose owner has seen the welcome, or that is older than it. */
export const wasWelcomed = (settings: Readonly<Record<string, unknown>>): boolean =>
  settings[WELCOME_KEY] === true || settings["firstRun.done"] === true;
