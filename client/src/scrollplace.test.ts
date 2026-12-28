import { beforeEach, describe, expect, it } from "vitest";
import { arriveAt, leftAt, resetPlaces, takeArrival } from "./scrollplace";

describe("where a page opens", () => {
  beforeEach(resetPlaces);

  it("starts at the top by a link, and at the place it was left by Back", () => {
    leftAt(0, 700);
    arriveAt(1, true);
    expect(takeArrival()).toBe(0);
    leftAt(1, 40);
    arriveAt(0, false);
    expect(takeArrival()).toBe(700);
    // Asked once: a redraw of the same page leaves the reader where they are.
    expect(takeArrival()).toBeNull();
  });

  it("starts at the top of an entry it never saw", () => {
    arriveAt(9, false);
    expect(takeArrival()).toBe(0);
  });
});
