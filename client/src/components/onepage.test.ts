import { describe, expect, it } from "vitest";
import { partRead } from "./onepage";

describe("which part of an idea's page is being read (decision 623)", () => {
  it("is the last whose head has come into the upper third of the window", () => {
    expect(partRead([240, 900, 1500], 700, false)).toBe(0);
    expect(partRead([-400, 233, 860], 700, false)).toBe(1);
    expect(partRead([-400, 234, 860], 700, false)).toBe(0);
    expect(partRead([-2000, -900, -10], 700, false)).toBe(2);
  });

  it("is the last of all at the foot, whose head may never come so far up", () => {
    expect(partRead([-2000, -900, 480], 700, true)).toBe(2);
  });
});
