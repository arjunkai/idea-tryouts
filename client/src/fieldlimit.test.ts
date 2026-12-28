import { describe, expect, it } from "vitest";
import { overLimit } from "./fieldlimit";

describe("a field at its limit", () => {
  const at = (length: number, incoming: number, selected = 0, max = 600) =>
    overLimit({ length, selected, incoming, max });
  it("counts what a paste loses", () => {
    expect(at(0, 700)).toBe(100);
    expect(at(590, 50)).toBe(40);
    expect(at(0, 600)).toBe(0);
  });
  it("counts a letter typed into a full field, which the browser says nothing about", () => {
    expect(at(600, 1)).toBe(1);
    expect(at(599, 1)).toBe(0);
  });
  it("gives back the room of what is selected, and says nothing of a field with no limit", () => {
    expect(at(600, 50, 100)).toBe(0);
    expect(at(600, 50, 0, -1)).toBe(0);
  });
});
