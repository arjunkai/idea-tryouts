import { BALANCE } from "./balance";

/**
 * Mood: a sum of short-lived effects, each with a value and a number of
 * rounds ("won an award +8 for 3 rounds"). Mood moves game numbers only:
 * the pace of XP. It never changes a prompt, an output length or a call
 * count, so a game reason never makes a real idea worse.
 */
export interface MoodEffect {
  delta: number;
  reason: string;
  /** The last round number in which the effect still counts. */
  untilRound: number;
  /** The round number it came in, so one from a round still waiting for the owner's marks can wait too (decision 221). */
  since?: number;
}

/** Effects still in force in round `roundNumber`. */
export function activeMoodEffects(effects: readonly MoodEffect[], roundNumber: number): MoodEffect[] {
  return effects.filter((e) => e.untilRound >= roundNumber);
}

export function moodOf(effects: readonly MoodEffect[], roundNumber: number): number {
  return activeMoodEffects(effects, roundNumber).reduce((sum, e) => sum + e.delta, 0);
}

/** How much mood scales an XP gain: within ±20%, and cut further while exhausted. */
export function xpMultiplier(mood: number, exhausted: boolean): number {
  const swing = Math.max(-BALANCE.xp.moodCap, Math.min(BALANCE.xp.moodCap, mood * BALANCE.xp.moodPerPoint));
  return (1 + swing) * (exhausted ? 1 - BALANCE.xp.exhaustedCut : 1);
}

export function isExhausted(effects: readonly MoodEffect[], roundNumber: number): boolean {
  return activeMoodEffects(effects, roundNumber).some((e) => e.reason === EXHAUSTED_REASON);
}

export const EXHAUSTED_REASON = "Exhausted";
