import { describe, expect, it } from "vitest";
import type { WorldState } from "../state";
import { initialState } from "../state";
import { needsYou } from "./needs";

const tower = (over: Record<string, unknown>) => ({
  opened: true,
  closed: false,
  status: "open",
  backAt: null,
  totals: { calls: 5, tokens: 0, costUsd: 0, equivCostUsd: 0 },
  ...over,
});
function town(towers: Record<string, ReturnType<typeof tower>>): WorldState {
  const state = initialState();
  state.towers = towers as never;
  state.towerOrder = Object.keys(towers);
  return state;
}

describe("what waits for the owner", () => {
  it("says nothing when nothing does", () => {
    expect(needsYou(town({ a: tower({}) }), 0, 5)).toEqual([]);
  });

  it("names a stopped tower, unless it reopens by itself, was never set up, or is closed", () => {
    const state = town({
      cut: tower({ status: "power_cut" }),
      back: tower({ status: "power_cut", backAt: 9_000 }),
      gone: tower({ status: "power_cut", closed: true }),
      site: tower({ status: "power_cut", opened: false }),
    });
    expect(needsYou(state, 0, 5)).toEqual([{ kind: "tower", towerIds: ["cut"] }]);
  });

  it("asks about a season's ceremony until it is watched", () => {
    const state = town({});
    state.game.seasons.push({ season: 2 } as never);
    expect(needsYou(state, 0, 5)).toEqual([{ kind: "ceremony", season: 2 }]);
    state.ceremonies[2] = { watched: true } as never;
    expect(needsYou(state, 0, 5)).toEqual([]);
  });
});
