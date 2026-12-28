import { describe, expect, it } from "vitest";
import { aimAt, DOWNTOWN, SHIPPED, wantsFullPicture } from "./townstill";

describe("the town's picture where it is shown large", () => {
  const middle = (ids: readonly string[], at: { w: number; x: number; y: number }) => {
    const k = at.w / SHIPPED.size[0];
    const boxes = ids.map((id) => SHIPPED.towers[id]?.box ?? DOWNTOWN);
    return {
      x: at.x + ((Math.min(...boxes.map((b) => b[0])) + Math.max(...boxes.map((b) => b[2]))) / 2) * k,
      y: at.y + ((Math.min(...boxes.map((b) => b[1])) + Math.max(...boxes.map((b) => b[3]))) / 2) * k,
    };
  };

  it("has the buildings it is about in the middle of its frame", () => {
    for (const ids of [["ollama"], ["claude", "groq"], Object.keys(SHIPPED.towers)]) {
      const at = aimAt(SHIPPED, ids, { w: 1500, x: 320, y: 150 });
      expect(at.w).toBe(1500);
      expect(Math.abs(middle(ids, at).x - 320)).toBeLessThanOrEqual(1);
      expect(Math.abs(middle(ids, at).y - 150)).toBeLessThanOrEqual(1);
    }
  });

  it("shows downtown where it is about no building it knows", () => {
    expect(aimAt(SHIPPED, ["nobody"], { w: 1000, x: 0, y: 0 })).toEqual(
      aimAt(SHIPPED, [], { w: 1000, x: 0, y: 0 }),
    );
  });

  it("is drawn at its full size only for a window that can show it", () => {
    expect(wantsFullPicture(1440 * 0.32, 2)).toBe(false);
    expect(wantsFullPicture(2560 * 0.32, 1.5)).toBe(true);
    expect(wantsFullPicture(1920 * 0.32, 1)).toBe(false);
  });
});
