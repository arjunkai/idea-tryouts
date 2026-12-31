import { WELCOME_KEY } from "./welcomekey";

/**
 * When the box about a new version may open by itself (the owner, 2026-12-25 and 27; decisions 584 and 637). All of these, or
 * it waits, and only the line in the menu shows: it belongs to the opening of the app, a new person gets the welcome and their
 * first round first, and nobody is interrupted.
 */
export interface Moment {
  /** The newest version there is, where this one is older. */
  newest: string | null;
  /** The one that was skipped, for good. */
  skipped: unknown;
  /** The one whose box was closed in this window: it opens again with the app. */
  later: string | null;
  /** The owner wants to be told (Settings, Updates). */
  told: boolean;
  /** The opening is over. */
  opened: boolean;
  /** The welcome has been closed, by whoever this town belongs to, and isn't on screen. */
  welcomed: boolean;
  /** The welcome was over when this window opened, or a round of this town has ended since. */
  settledIn: boolean;
  /** A round is running, or a run of them is on. */
  playing: boolean;
  /** Something is typed and not saved. */
  typing: boolean;
  /** Another box is open. */
  boxOpen: boolean;
  /** How long ago the last key was pressed, in ms; endless where none was. */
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
    m.skipped !== m.newest &&
    m.later !== m.newest &&
    m.told &&
    m.opened &&
    m.welcomed &&
    m.settledIn &&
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
