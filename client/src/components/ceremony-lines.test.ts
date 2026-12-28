import { describe, expect, it } from "vitest";
import { cardMs } from "./ceremony-lines";

describe("how long a card stays", () => {
  it("is what its words take to read, and never under four seconds", () => {
    expect(cardMs("Quiet week")).toBe(4000);
    expect(cardMs(Array.from({ length: 76 }, () => "word").join(" "))).toBe(19_000);
    // A dash or a dot on its own is no word.
    expect(cardMs(Array.from({ length: 40 }, () => "·").join(" "))).toBe(4000);
  });
});
