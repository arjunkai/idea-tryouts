import { roundWorkedMs } from "@agent-city/shared";
import { describe, expect, it } from "vitest";
import { LOOK_EVERY_MS, noteSleep, SLEPT_MS, sleptBetween } from "./slept";

const HOUR = 3_600_000;

/** A town with one round, that keeps what is written to it as the real one does. */
function town(status: "running" | "finished", startedAt = 0) {
  const round = {
    status,
    startedAt,
    finishedAt: null as number | null,
    sleptMs: undefined as number | undefined,
  };
  const written: unknown[] = [];
  const store = {
    state: { currentRoundId: "r1", rounds: { r1: round } },
    append: (event: { payload: { ms: number } }) => {
      written.push(event);
      round.sleptMs = (round.sleptMs ?? 0) + event.payload.ms;
    },
  };
  return { round, written, store: store as unknown as Parameters<typeof noteSleep>[0] };
}

describe("the hours the computer slept", () => {
  it("are a gap far longer than the time between two looks, never a busy moment", () => {
    expect(sleptBetween(0, LOOK_EVERY_MS)).toBe(0);
    expect(sleptBetween(0, LOOK_EVERY_MS + SLEPT_MS - 1)).toBe(0);
    expect(sleptBetween(0, LOOK_EVERY_MS + 7 * HOUR)).toBe(7 * HOUR);
    // A clock set back is no sleep.
    expect(sleptBetween(HOUR, 0)).toBe(0);
  });

  it("are left out of a running round's time, each time it happens", () => {
    const { round, store } = town("running");
    noteSleep(store, 60_000, 60_000 + LOOK_EVERY_MS + 7 * HOUR);
    noteSleep(store, 8 * HOUR, 8 * HOUR + LOOK_EVERY_MS + HOUR);
    expect(roundWorkedMs(round, 10 * HOUR)).toBe(2 * HOUR);
  });

  it("never take more than the round has run", () => {
    const { round, store } = town("running", 5 * HOUR);
    noteSleep(store, 0, 6 * HOUR);
    expect(roundWorkedMs(round, 6 * HOUR)).toBe(0);
  });

  it("are not written when no round runs", () => {
    const { written, store } = town("finished");
    expect(noteSleep(store, 0, 7 * HOUR)).toBe(0);
    expect(written).toEqual([]);
  });
});
