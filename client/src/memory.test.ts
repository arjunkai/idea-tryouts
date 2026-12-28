import { describe, expect, it } from "vitest";
import { roomIn, tightTwice } from "./memory";

describe("what a parked town does where memory is short", () => {
  it("is given up only when it was all but gone at two looks in a row", () => {
    const again = tightTwice();
    expect(again("tight")).toBe(false);
    expect(again("short")).toBe(false);
    expect(again("tight")).toBe(false);
    expect(again("tight")).toBe(true);
    const other = tightTwice();
    expect(other("tight")).toBe(false);
    expect(other("enough")).toBe(false);
    expect(other("tight")).toBe(false);
  });

  it("reads the computer's own figures", () => {
    expect(roomIn({ freeMb: 190, totalMb: 15_600 })).toBe("tight");
    expect(roomIn({ freeMb: 1_400, totalMb: 15_600 })).toBe("short");
    expect(roomIn({ freeMb: 2_400, totalMb: 15_600 })).toBe("enough");
    expect(roomIn({ freeMb: 2_400, totalMb: 32_000 })).toBe("short");
  });
});
