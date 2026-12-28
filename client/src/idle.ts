import type { WorldState } from "@agent-city/shared";

/**
 * Watch mode when nobody is there (decision 250, research 57): after two minutes with no input and
 * no work running, the town home goes to watch mode by itself, and any input brings the user's own
 * view back. No three.js and no DOM here, so it is tested without a browser.
 */

/** Two minutes: under the five a plugged-in Windows 11 waits before the screen goes off. */
export const IDLE_WATCH_MS = 120_000;
/** A pointer must move this far, in pixels, to count as someone there (a desk knock is not). */
export const IDLE_MOVE_PX = 4;

/**
 * Whether the town is doing work the user may come back to: a round running, rounds queued to run
 * one after another, an evidence run or a model call in flight. Then the screen stays as it is.
 */
export function townBusy(state: WorldState): boolean {
  const round = state.currentRoundId ? state.rounds[state.currentRoundId] : undefined;
  return (
    round?.status === "running" ||
    state.autoplay.on ||
    state.evidenceRun !== null ||
    Object.keys(state.calls).length > 0
  );
}

export interface IdleCheck {
  now: number;
  /** The last input: a press, a key, a wheel, a touch, or a move past `IDLE_MOVE_PX`. */
  lastInput: number;
  /** When work last stopped, or now while it runs. */
  lastWork: number;
  /** The "Watch when idle" switch in View; on unless turned off. */
  enabled: boolean;
  /** Still view or reduced motion: nothing starts moving by itself. */
  still: boolean;
  /** The page is on screen. */
  visible: boolean;
  /** The town home is showing and its 3D scene is drawn. */
  ready: boolean;
  /** Something is open over the town: a sheet, set-up or the ceremony. */
  covered: boolean;
  /** Watch mode is on already. */
  watching: boolean;
  /** Work is running now (`townBusy`): a long call can send nothing for minutes. */
  busy: boolean;
}

/** Whether to go to watch mode now: the switch is on, nothing moves for Still view, and two quiet minutes have passed. */
export function idleWatchDue(c: IdleCheck): boolean {
  if (!c.enabled || c.still || !c.visible || !c.ready || c.covered || c.watching || c.busy) return false;
  return c.now - Math.max(c.lastInput, c.lastWork) >= IDLE_WATCH_MS;
}

/** What someone does while the town is watching by itself. */
export type IdleWatchInput =
  /** The pointer moved: `far` is past `IDLE_MOVE_PX` from where it last counted, `pressed` with a button held. */
  | { kind: "move"; far: boolean; pressed: boolean }
  /** A button let go: `dragged` when the press had already become a drag. */
  | { kind: "release"; dragged: boolean }
  | { kind: "wheel" }
  /** A key: `camera` for one the camera takes (arrows, plus and minus, Home). */
  | { kind: "key"; camera: boolean };

/**
 * What an input does to a watch the town started by itself (decision 468). "take" hands the camera
 * over where it stands: a drag, the wheel and a camera key are someone taking hold of the view, and
 * they carry on from the shot on screen, as they do in a watch the user started (decision 398).
 * "back" ends the watch and flies back to the view that was left: a move of the pointer, a click, any
 * other key. Null leaves it running.
 *
 * It used to swallow whatever ended it: someone coming back to the app and dragging the town at
 * once moved nothing until they let go and pressed again.
 */
export function idleWatchEnd(input: IdleWatchInput): "take" | "back" | null {
  switch (input.kind) {
    case "move":
      if (!input.far) return null;
      return input.pressed ? "take" : "back";
    case "release":
      return input.dragged ? null : "back";
    case "wheel":
      return "take";
    case "key":
      return input.camera ? "take" : "back";
  }
}

/** Whether a pointer move is far enough to be someone there. */
export function movedEnough(dx: number, dy: number): boolean {
  return Math.hypot(dx, dy) >= IDLE_MOVE_PX;
}
