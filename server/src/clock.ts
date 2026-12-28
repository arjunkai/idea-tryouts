/**
 * Time is injected. Simulation code never calls Date.now() itself (a test
 * enforces it): it asks the clock it was given.
 */
export interface Clock {
  now(): number;
}

export const systemClock: Clock = { now: () => Date.now() };

/** A clock for tests and balance runs: starts at a fixed time and ticks by a fixed step. */
export function fixedClock(
  start = Date.UTC(2026, 10, 26, 9, 0, 0),
  stepMs = 1,
): Clock & { advance(ms: number): void } {
  let t = start;
  return {
    now: () => {
      const value = t;
      t += stepMs;
      return value;
    },
    advance: (ms: number) => {
      t += ms;
    },
  };
}

export type Sleep = (ms: number) => Promise<void>;
export const realSleep: Sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Sleeps, and wakes at once when the work it waits for is stopped. A round stopped while an AI waited out its limit went on
 * "Writing" for up to a minute (23): each wait asked only when it was over.
 */
export async function sleepUnless(sleep: Sleep, ms: number, signal: AbortSignal | undefined): Promise<void> {
  if (!signal) return sleep(ms);
  if (signal.aborted) return;
  let wake: () => void = () => undefined;
  const stopped = new Promise<void>((resolve) => {
    wake = resolve;
  });
  signal.addEventListener("abort", wake, { once: true });
  try {
    await Promise.race([sleep(ms), stopped]);
  } finally {
    signal.removeEventListener("abort", wake);
  }
}
