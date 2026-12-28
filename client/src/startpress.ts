/**
 * A press on Start while the estimate isn't there yet. It is for the round as it stood at that moment, and for that moment:
 * one made while the app was away waited, and started a round by itself with half a sentence (2026-12-25).
 */
export interface StartPress {
  /** The round it was for, all of it, as one string. */
  standsFor: string;
  at: number;
}

/** How long a press may wait for the estimate, which takes under a second. */
export const START_WAITS_MS = 6000;

/** Start now, go on waiting, forget it without a word (something was changed), or forget it and say why. */
export function startPressNow(
  press: StartPress,
  now: { standsFor: string; at: number; connected: boolean; ready: boolean; cannot: boolean },
): "start" | "wait" | "forget" | "say" {
  if (!now.connected) return "say";
  // Why it can't start is said beside the button already.
  if (now.cannot || press.standsFor !== now.standsFor) return "forget";
  if (now.ready) return "start";
  return now.at - press.at >= START_WAITS_MS ? "say" : "wait";
}
