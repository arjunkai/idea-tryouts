import { describe, expect, it } from "vitest";
import { pagesNamed } from "./turns";

describe("the pages at the foot of a long list of rounds", () => {
  it("are all named while there are few", () => {
    expect(pagesNamed(1, 2)).toEqual([1, 2]);
    expect(pagesNamed(2, 3)).toEqual([1, 2, 3]);
  });

  it("are the ends, the open one and its neighbours once there are many, with a gap where some are left out", () => {
    expect(pagesNamed(1, 9)).toEqual([1, 2, 0, 9]);
    expect(pagesNamed(5, 9)).toEqual([1, 0, 4, 5, 6, 0, 9]);
    expect(pagesNamed(9, 9)).toEqual([1, 0, 8, 9]);
  });
});
