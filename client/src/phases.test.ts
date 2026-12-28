import { describe, expect, it } from "vitest";
import { PHASES, phaseAt, phaseShare, phasesDone } from "./phases";

describe("a round in three parts", () => {
  it("shares its hundred percent out among them", () => {
    expect(PHASES.reduce((sum, _, k) => sum + phaseShare(k), 0)).toBeCloseTo(100, 5);
  });

  it("fills one part after the other", () => {
    expect(phasesDone(0)).toEqual([0, 0, 0]);
    const [writing, improving, grading] = phasesDone(phaseShare(0) + phaseShare(1) / 2) as [
      number,
      number,
      number,
    ];
    expect(writing).toBe(1);
    expect(improving).toBeCloseTo(0.5, 5);
    expect(grading).toBe(0);
    for (const done of phasesDone(100)) expect(done).toBeCloseTo(1, 5);
  });

  it("knows which part a step belongs to, and begins with writing", () => {
    expect(phaseAt(null)).toBe(0);
    expect(phaseAt("critique")).toBe(1);
    expect(phaseAt("vote")).toBe(2);
  });
});
