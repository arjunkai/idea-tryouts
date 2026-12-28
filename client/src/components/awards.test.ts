import { describe, expect, it } from "vitest";
import { awardRows } from "./awards";

describe("an agent's awards", () => {
  it("lists each award once, most-won first, with the rounds it was won in", () => {
    const numbers: Record<string, number> = { r1: 1, r3: 3, r7: 7 };
    const rows = awardRows(
      [
        { award: "Hot Take", roundId: "r7" },
        { award: "Pizza Hog", roundId: "r1" },
        { award: "Hot Take", roundId: "r3" },
        { award: "Employee of the Season", roundId: null },
      ],
      (id) => numbers[id] ?? null,
    );
    expect(rows.map((r) => r.name)).toEqual(["Hot Take", "Employee of the Season", "Pizza Hog"]);
    expect(rows[0]).toMatchObject({ count: 2, rounds: [3, 7], seasons: 0 });
    expect(rows[1]).toMatchObject({ count: 1, rounds: [], seasons: 1 });
  });
});
