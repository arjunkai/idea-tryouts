import { describe, expect, it } from "vitest";
import { BEACON_ON, BEACON_PERIOD, beaconOn, SMOKE_LIFE, SMOKE_MAX, SMOKE_RISE, smokePuffs } from "./life";

describe("the aviation lights", () => {
  it("flash 30 times a minute, each flash lit for part of its two seconds", () => {
    expect(60 / BEACON_PERIOD).toBe(30);
    let lit = 0;
    let flashes = 0;
    let was = false;
    for (let ms = 0; ms < 60_000; ms += 10) {
      const on = beaconOn(ms / 1000, false);
      if (on) lit += 10;
      if (on && !was) flashes += 1;
      was = on;
    }
    expect(flashes).toBe(30);
    expect(lit / 30).toBeCloseTo(BEACON_ON * 1000, -1);
  });

  it("stay lit when nothing may move", () => {
    for (const s of [0, 0.7, 1.3, 1.99]) expect(beaconOn(s, true)).toBe(true);
  });
});

describe("the pizzeria's smoke", () => {
  it("rises only while orders are cooking, more for more orders, never past the most", () => {
    expect(smokePuffs(0, 3, false)).toEqual([]);
    expect(smokePuffs(-1, 3, false)).toEqual([]);
    expect(smokePuffs(1, 3, false)).toHaveLength(2);
    expect(smokePuffs(3, 3, false)).toHaveLength(4);
    expect(smokePuffs(40, 3, false)).toHaveLength(SMOKE_MAX);
  });

  it("goes up from the chimney and thins away, each puff in its own part of its life", () => {
    for (let s = 0; s < SMOKE_LIFE * 2; s += 0.37) {
      const puffs = smokePuffs(5, s, false);
      for (const p of puffs) {
        expect(p.y).toBeGreaterThan(0);
        expect(p.y).toBeLessThanOrEqual(0.04 + SMOKE_RISE + 1e-9);
        expect(p.scale).toBeGreaterThanOrEqual(0);
        expect(p.scale).toBeLessThan(0.25);
      }
      // Evenly spaced through their lives: no two at the same height.
      const heights = puffs.map((p) => p.y.toFixed(4));
      expect(new Set(heights).size).toBe(heights.length);
    }
    // A puff near the top of its rise has nearly gone.
    const top = smokePuffs(1, SMOKE_LIFE * 0.99, false).reduce((a, b) => (a.y > b.y ? a : b));
    expect(top.scale).toBeLessThan(0.01);
  });

  it("stands still when nothing may move", () => {
    expect(smokePuffs(3, 7.3, true)).toEqual(smokePuffs(3, 0, true));
    expect(smokePuffs(3, 0, true)).toEqual(smokePuffs(3, 0, false));
  });
});
