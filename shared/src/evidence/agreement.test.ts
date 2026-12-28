import { describe, expect, it } from "vitest";
import { weightedMedian } from "../grades";
import { rngFromString } from "../rng";
import { HUMAN_HALVES_CEILING, krippendorffAlpha, splitHalfAgreement } from "./agreement";

describe("agreement between graders (decision 207)", () => {
  it("gives alpha 1 for full agreement and below 0 for graders who reverse each other", () => {
    expect(
      krippendorffAlpha([
        [1, 1],
        [2, 2],
        [3, 3],
      ]),
    ).toBeCloseTo(1, 9);
    // Two graders who always reverse each other: worse than chance.
    expect(
      krippendorffAlpha([
        [1, 2],
        [2, 1],
      ]),
    ).toBeCloseTo(-0.5, 9);
    // The standard formula, by hand: units [1,2,3], [3,3], [1,1,2].
    const units = [
      [1, 2, 3],
      [3, 3],
      [1, 1, 2],
    ];
    const all = units.flat();
    const n = all.length;
    let within = 0;
    for (const u of units) {
      let s = 0;
      for (const a of u) for (const b of u) s += (a - b) ** 2;
      within += s / (u.length - 1);
    }
    let between = 0;
    for (const a of all) for (const b of all) between += (a - b) ** 2;
    expect(krippendorffAlpha(units)).toBeCloseTo(1 - ((n - 1) * within) / between, 9);
  });

  it("leaves out an idea with one grade, and says nothing with no spread or too little", () => {
    expect(krippendorffAlpha([[1, 1], [2, 2], [4]])).toBeCloseTo(1, 9);
    expect(
      krippendorffAlpha([
        [2, 2],
        [2, 2],
      ]),
    ).toBeNull();
    expect(krippendorffAlpha([[1, 2]])).toBeNull();
  });

  it("comes out near 0 for graders who answer at random", () => {
    const rng = rngFromString("alpha-random");
    const units = Array.from({ length: 400 }, () => Array.from({ length: 3 }, () => rng.int(13) / 3));
    expect(Math.abs(krippendorffAlpha(units) as number)).toBeLessThan(0.08);
  });

  it("finds halves that always agree, and halves at chance near 50%", () => {
    const cells = [];
    for (const g of ["a", "b", "c", "d"])
      for (const [i, v] of [
        ["x", 1],
        ["y", 2],
        ["z", 3],
      ] as const)
        cells.push({ ideaId: i, graderId: g, value: v });
    expect(splitHalfAgreement(cells, rngFromString("h"))).toEqual({ agreement: 1, pairs: 3 });

    const rng = rngFromString("halves-random");
    const noisy = [];
    for (let g = 0; g < 8; g++)
      for (let i = 0; i < 40; i++) noisy.push({ ideaId: `i${i}`, graderId: `g${g}`, value: rng.int(13) / 3 });
    const result = splitHalfAgreement(noisy, rngFromString("h2"));
    expect(result?.agreement).toBeGreaterThan(0.4);
    expect(result?.agreement).toBeLessThan(0.6);
    expect(HUMAN_HALVES_CEILING).toBeCloseTo(0.561, 3);
  });

  it("needs two graders and two ideas", () => {
    expect(splitHalfAgreement([{ ideaId: "x", graderId: "a", value: 1 }], rngFromString("h"))).toBeNull();
  });
});

describe("the jury panel's median (decision 207)", () => {
  it("takes the middle judge, so one far-off judge cannot carry the panel", () => {
    expect(weightedMedian([0, 0.2, 3], [1, 1, 1])).toBe(0.2);
    // Weights count: a half-weight judge (same family as the author) moves the middle less.
    expect(weightedMedian([0, 1, 2], [0.5, 1, 1])).toBe(1);
    expect(weightedMedian([0, 1, 2, 3], [1, 1, 1, 1])).toBe(1.5);
    expect(weightedMedian([], [])).toBe(0);
  });
});
