/**
 * Sleep, and keeping the computer awake while there is work (decision 556). The server reads Windows'
 * settings (`server/src/power.ts`); a page says them in words.
 */
export type LidAction = "nothing" | "sleep" | "hibernate" | "shutdown";

/** Windows' own settings; 0 seconds is "never". Null where it can't be read. */
export interface PowerView {
  /** On mains now; null where it can't be read. */
  onMains: boolean | null;
  /** Whether there is a battery at all: a desktop has only the one answer. */
  battery: boolean;
  sleepAfter: { mains: number; battery: number } | null;
  lid: { mains: LidAction; battery: LidAction } | null;
}

/** When the computer is kept awake for a round: only on mains unless the owner says otherwise. */
export const AWAKE_KEY = "power.awake";
export const AWAKE_CHOICES = ["mains", "always", "off"] as const;
export type AwakeChoice = (typeof AWAKE_CHOICES)[number];
export const awakeChoice = (settings: Record<string, unknown>): AwakeChoice =>
  AWAKE_CHOICES.find((c) => c === settings[AWAKE_KEY]) ?? "mains";

/**
 * How long the computer would stay awake if left alone now, in seconds, where that is less than the work
 * takes; null where it stays awake long enough, or it can't be known.
 */
export function sleepsBefore(
  power: PowerView | null,
  choice: AwakeChoice,
  workSeconds: number,
): number | null {
  if (!power?.sleepAfter || power.onMains === null || choice === "always") return null;
  if (power.onMains && choice === "mains") return null;
  const after = power.onMains ? power.sleepAfter.mains : power.sleepAfter.battery;
  return after > 0 && after < workSeconds ? after : null;
}
