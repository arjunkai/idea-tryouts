import { describe, expect, it } from "vitest";
import { plateAt } from "./plates";

describe("a press on a name", () => {
  const plates = [
    { id: "gemini", x0: 100, y0: 100, x1: 180, y1: 126 },
    { id: "site:groq", x0: 200, y0: 60, x1: 280, y1: 106 },
  ];
  it("is a press on the thing it names, over its whole plate", () => {
    expect(plateAt(plates, 140, 113)).toBe("gemini");
    expect(plateAt(plates, 100, 100)).toBe("gemini");
    expect(plateAt(plates, 279, 105)).toBe("site:groq");
  });
  it("is nothing beside a plate, where the town under the pointer answers", () => {
    expect(plateAt(plates, 190, 113)).toBeNull();
    expect(plateAt(plates, 140, 130)).toBeNull();
    expect(plateAt([], 140, 113)).toBeNull();
  });
});
