import { describe, expect, it } from "vitest";
import type { WorldState } from "../state";
import { runAhead } from "./hud";

/** A town with so many rounds behind it, the last one still playing or not, and a run asked for. */
const town = (rounds: number, playing: boolean, autoplay: Partial<WorldState["autoplay"]>): WorldState => {
  const roundOrder = Array.from({ length: rounds }, (_, i) => `round-${i + 1}`);
  const last = roundOrder.at(-1) ?? "";
  return {
    roundOrder,
    currentRoundId: playing ? last : null,
    rounds: { [last]: { status: playing ? "running" : "finished" } },
    autoplay: { on: true, roundsLeft: 20, reason: "", at: 0, ...autoplay },
  } as unknown as WorldState;
};

describe("the rounds a run still has to play", () => {
  it("counts what was asked, without the one that is playing", () => {
    expect(runAhead(town(1, true, { roundsLeft: 3 }))).toEqual({ rounds: 2 });
    expect(runAhead(town(2, false, { roundsLeft: 2 }))).toEqual({ rounds: 2 });
    expect(runAhead(town(2, false, { on: false }))).toBeNull();
  });
  it("carries on past a season's end (decision 580)", () => {
    expect(runAhead(town(27, true, {}))).toEqual({ rounds: 19 });
    expect(runAhead(town(30, false, {}))).toEqual({ rounds: 20 });
    expect(runAhead(town(27, true, { until: 5 }))).toEqual({ rounds: 19 });
  });
});
