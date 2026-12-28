import { describe, expect, it } from "vitest";
import { plainNumber, wholeBetween, wholeNumber } from "./number";

describe("numbers as they are typed", () => {
  it("never turns one number into another", () => {
    for (const odd of ["3.5", "3,5", "-1", "1e9", "abc", "", " ", "1 000", "٣"])
      expect(wholeNumber(odd), odd).toBeNull();
    expect(wholeNumber(" 7 ")).toBe(7);
    expect(wholeNumber("+7")).toBe(7);
    expect(plainNumber("3.5")).toBe(3.5);
    for (const odd of ["-1", "1e9", "3,5", ".", ""]) expect(plainNumber(odd), odd).toBeNull();
  });

  it("holds a number to its range", () => {
    expect(wholeBetween("50", 1, 50)).toBe(50);
    expect(wholeBetween("0", 1, 50)).toBeNull();
    expect(wholeBetween("99999999999", 1, 50)).toBeNull();
  });
});
