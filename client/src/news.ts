import { seasonHeld, type WorldState } from "@agent-city/shared";

/**
 * What has happened that the owner hasn't looked at yet (decision 522). It is a mark beside the page that shows it, in
 * the side menu, until that page is opened: never a box on every page. Pure, and tested; what was read is kept by
 * `useNews` in `components/activity.tsx`.
 */

/** When the last round ended, finished or stopped; null while one runs or a run of rounds goes on. */
export function roundEndedAt(state: WorldState): number | null {
  if (state.autoplay.on) return null;
  const last = state.rounds[state.roundOrder.at(-1) ?? ""];
  return last && last.status !== "running" ? last.finishedAt : null;
}

/** When a run of rounds ended with something to say about it; null while it goes on. */
export function runEndedAt(state: WorldState): number | null {
  return !state.autoplay.on && state.autoplay.reason ? state.autoplay.at : null;
}

/**
 * When the newest season ended whose ceremony waits on Reports; null when none waits. A season held until its last round
 * is rated doesn't count: Reports doesn't show it yet either.
 */
export function ceremonyWaitsSince(state: WorldState): number | null {
  const waiting = state.game.seasons.filter(
    (s) => !state.ceremonies[s.season] && !seasonHeld(state, s.season),
  );
  return waiting.length > 0 ? Math.max(...waiting.map((s) => s.endedAt)) : null;
}

export const isNews = (at: number | null, readAt: number): boolean => at !== null && at > readAt;
