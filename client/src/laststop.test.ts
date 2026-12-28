import { OWN_WAIT, type TowerState, type WorldState } from "@agent-city/shared";
import { describe, expect, it } from "vitest";
import { isStopped } from "./ais";
import { lastStop } from "./laststop";
import { plainStop } from "./plainstop";

const round = (number: number, stopped: boolean, calls: number) => ({
  number,
  usage: { groq: { calls } },
  summary: { stopped: stopped ? [{ towerId: "groq", reason: "Groq is rate limited." }] : [] },
});
const world = (rounds: ReturnType<typeof round>[]): WorldState =>
  ({
    roundOrder: rounds.map((r) => `r${r.number}`),
    rounds: Object.fromEntries(rounds.map((r) => [`r${r.number}`, r])),
  }) as unknown as WorldState;
const groq = { id: "groq", opened: true, status: "open" } as unknown as TowerState;

describe("when an AI last stopped", () => {
  it("says that it hasn't been tried since: open again is not working again", () => {
    expect(lastStop(world([round(1, false, 4), round(2, true, 3)]), groq)).toMatchObject({
      round: 2,
      workedSince: false,
    });
    expect(lastStop(world([round(2, true, 3), round(3, false, 0)]), groq)).toMatchObject({
      round: 2,
      workedSince: false,
    });
  });
  it("counts a round the owner stopped, which has no summary (21)", () => {
    const state = world([round(1, false, 4), round(2, false, 1)]);
    Object.assign(state.rounds.r2 as object, {
      summary: null,
      stopped: [{ towerId: "groq", reason: "Couldn't reach Groq." }],
    });
    expect(lastStop(state, groq)).toMatchObject({ round: 2, now: false });
  });
  it("doesn't take a wait for its own limit for a stop (8)", () => {
    const waits = { ...groq, status: "short_staffed", statusReason: OWN_WAIT } as TowerState;
    expect(lastStop(world([round(1, false, 4)]), waits)).toBeNull();
    expect(isStopped(waits)).toBe(false);
    expect(plainStop(OWN_WAIT)).toBe("Waiting a moment");
    expect(isStopped({ ...waits, statusReason: "Groq is rate limited. Back in 9 seconds." })).toBe(true);
  });
  it("says why requests failed where it never stopped, by the newest round that has either", () => {
    const failing = (reason: string, text = `A call for Rosa Kim failed. ${reason}`) => {
      const state = world([round(1, true, 3), round(2, false, 1)]);
      Object.assign(state.rounds.r2 as object, { usage: { groq: { calls: 1, failedCalls: 6 } } });
      state.feed = [
        { kind: "call.failed", towerId: "groq", roundId: "r2", text },
        {
          kind: "call.failed",
          towerId: "gemini",
          roundId: "r2",
          text: "A call for Bea failed. Out of credit.",
        },
      ] as unknown as WorldState["feed"];
      return state;
    };
    expect(lastStop(failing("Groq took too long and the call was stopped."), groq)).toEqual({
      round: 2,
      why: plainStop("Groq took too long and the call was stopped."),
      now: false,
      workedSince: true,
    });
    const unread = failing("", "Rosa Kim's answer couldn't be read, so it was left out.");
    expect(lastStop(unread, groq)?.why).toBe("Unreadable answer");
    // The lines have moved on: the stop before it is the last that can be told.
    expect(lastStop({ ...failing("x"), feed: [] }, groq)).toMatchObject({ round: 1, workedSince: true });
  });
  it("says that it has worked once it answered in a later round", () => {
    expect(lastStop(world([round(2, true, 0), round(3, false, 5)]), groq)).toMatchObject({
      round: 2,
      workedSince: true,
    });
  });
});
