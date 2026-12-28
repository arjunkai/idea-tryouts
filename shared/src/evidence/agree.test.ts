import { describe, expect, it } from "vitest";
import { agreementOfValues, pairsFromValues, permutationP, type RoundValues } from "./agree";

/** `n` rounds of `k` items; `other` gives the second order's value for the item `mine` ranks at i. */
function rounds(n: number, k: number, other: (i: number, round: number) => number): RoundValues[] {
  return Array.from({ length: n }, (_, r) => ({
    round: `r${r}`,
    values: Array.from({ length: k }, (_, i) => ({ mine: k - i, other: other(i, r) })),
  }));
}

describe("agreement with a permutation p-value (research 72)", () => {
  it("counts pairs the other order separates, a tie in mine as half", () => {
    const pairs = pairsFromValues([
      {
        round: "a",
        values: [
          { mine: 3, other: 3 },
          { mine: 3, other: 2 },
          { mine: 1, other: 2 },
        ],
      },
    ]);
    // (0,1) mine ties: 0.5; (0,2) agree; (1,2) other ties: left out.
    expect(pairs.map((p) => p.agree)).toEqual([0.5, 1]);
  });

  it("gives a small p when every round agrees, and says how many pairs agreed", () => {
    const a = agreementOfValues(
      rounds(5, 4, (i) => 4 - i),
      "same",
    );
    expect(a?.agreeing).toBe(30);
    expect(a?.pairs).toBe(30);
    expect(a?.rounds).toBe(5);
    expect(a?.p).toBeLessThan(0.01);
  });

  it("gives a p near 1 when the orders are reversed, and about a half's worth when unrelated", () => {
    expect(
      permutationP(
        rounds(5, 4, (i) => i),
        "reversed",
      ),
    ).toBeGreaterThan(0.99);
    // A fixed order unrelated to mine: alternate items swapped.
    const p = permutationP(
      rounds(6, 4, (i, r) => (r % 2 === 0 ? 4 - i : i)),
      "mixed",
    ) as number;
    expect(p).toBeGreaterThan(0.2);
    expect(p).toBeLessThan(0.8);
  });

  it("is null with no pair, and the same for the same seed", () => {
    expect(permutationP([], "none")).toBeNull();
    const data = rounds(3, 5, (i, r) => (i * 7 + r * 3) % 5);
    expect(permutationP(data, "seed")).toBe(permutationP(data, "seed"));
  });
});
