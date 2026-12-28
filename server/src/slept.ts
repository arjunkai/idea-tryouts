import type { EventStore } from "./store";

/** How often the server looks at the time while it runs. */
export const LOOK_EVERY_MS = 15_000;
/** A gap this much longer than the last look means the computer slept: a busy one is late by seconds. */
export const SLEPT_MS = 120_000;

/** How long the computer slept between two looks at the time; 0 when it didn't. */
export function sleptBetween(last: number, now: number): number {
  const gap = now - last - LOOK_EVERY_MS;
  return gap >= SLEPT_MS ? Math.round(gap) : 0;
}

/**
 * Leaves the hours the computer slept out of the running round's time. Round 25 said "7 h" after a night
 * in which the laptop slept from 03:28 to 10:30 (2026-12-24). A round that slept in two parts has both.
 */
export function noteSleep(
  store: Pick<EventStore, "state" | "append">,
  last: number,
  now: number,
  by: string | null = null,
): number {
  const ms = sleptBetween(last, now);
  const roundId = store.state.currentRoundId;
  const round = roundId ? store.state.rounds[roundId] : undefined;
  if (ms === 0 || !round || round.status !== "running") return 0;
  // Never more than the round has run: it may have started just before the computer went to sleep.
  const slept = Math.min(ms, now - round.startedAt - (round.sleptMs ?? 0));
  if (slept <= 0) return 0;
  store.append({ type: "round.slept", roundId, payload: by ? { ms: slept, by } : { ms: slept } });
  return slept;
}
