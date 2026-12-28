import { describe, expect, it } from "vitest";
import { pairedR } from "../evidence/stats";
import { rRange } from "./roster";

describe("a grader's agreement with the others' order (r)", () => {
  it("is 1 for the same order and -1 for the reverse", () => {
    expect(
      pairedR([
        [1, 2],
        [2, 3],
        [3, 4],
      ]),
    ).toBeCloseTo(1);
    expect(
      pairedR([
        [1, 3],
        [2, 2],
        [3, 1],
      ]),
    ).toBeCloseTo(-1);
  });

  it("is between for a partial match", () => {
    const r = pairedR([
      [1, 1],
      [2, 3],
      [3, 2],
      [4, 4],
    ]) as number;
    expect(r).toBeGreaterThan(0);
    expect(r).toBeLessThan(1);
  });

  it("is null with no spread on either side, or one pair", () => {
    expect(
      pairedR([
        [2, 1],
        [2, 2],
        [2, 3],
      ]),
    ).toBeNull();
    expect(
      pairedR([
        [1, 5],
        [2, 5],
        [3, 5],
      ]),
    ).toBeNull();
    expect(pairedR([[1, 1]])).toBeNull();
  });
});

describe("where a correlation could be", () => {
  it("is Fisher's 90% range: wide on ten grades, narrower on forty", () => {
    // Worked by hand: atanh(0.58) = 0.6625, 1.6449 / sqrt(7) = 0.6217, tanh(0.0408) and tanh(1.2842).
    const ten = rRange(0.58, 10);
    expect(ten?.low).toBeCloseTo(0.041, 2);
    expect(ten?.high).toBeCloseTo(0.857, 2);
    const forty = rRange(0.58, 40);
    expect((forty?.high ?? 0) - (forty?.low ?? 0)).toBeLessThan((ten?.high ?? 0) - (ten?.low ?? 0));
    expect(rRange(0.5, 3)).toBeNull();
    expect(rRange(1, 20)).toBeNull();
  });
});
