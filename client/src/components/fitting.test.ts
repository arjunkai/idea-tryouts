import { describe, expect, it } from "vitest";
import { fitting } from "./kit";

/** As if every letter were one wide. */
const wide = (text: string): number => [...text].length;

describe("words that end where their line ends", () => {
  it("takes the first wording that fits, and else ends at a whole word", () => {
    expect(fitting(["A, B, C and 4 more", "A and 6 more"], 13, wide)).toBe("A and 6 more");
    expect(fitting(["Pocket form filler"], 14, wide)).toBe("Pocket form…");
  });
  it("shows as much of a single long word as there is room for, never three dots by themselves", () => {
    expect(fitting(["Donaudampfschiff"], 8, wide)).toBe("Donauda…");
    expect(fitting(["Donaudampfschiff for hats"], 8, wide)).toBe("Donauda…");
    expect(fitting(["Donaudampfschiff"], 0, wide)).toBe("D…");
  });
});
