import { describe, expect, it } from "vitest";
import { CHAIR, DESK, DESK_LAMP, deskGeometry, SCREEN } from "./build-desk";
import { DESK_SOLID } from "./build-towers";
import { PERSON } from "./model";

describe("a desk as it is drawn", () => {
  const g = deskGeometry();
  g.computeBoundingBox();
  const box = g.boundingBox;

  it("stands on the floor, inside the room a desk is given", () => {
    expect(box).not.toBeNull();
    if (!box) return;
    expect(box.min.y).toBeCloseTo(0, 6);
    expect(box.min.x).toBeGreaterThanOrEqual(-DESK_SOLID.w / 2 - 1e-6);
    expect(box.max.x).toBeLessThanOrEqual(DESK_SOLID.w / 2 + 1e-6);
    expect(box.min.z).toBeGreaterThanOrEqual(DESK_SOLID.z - DESK_SOLID.d / 2 - 1e-6);
    expect(box.max.z).toBeLessThanOrEqual(DESK_SOLID.z + DESK_SOLID.d / 2 + 1e-6);
  });

  it("has the chair's back behind the sitter and below their head", () => {
    // The sitter is `PERSON.back` behind the desk's spot; the chair's back is behind them, and
    // their head shows over it.
    expect(CHAIR.z).toBeLessThan(-PERSON.back);
    expect(CHAIR.top).toBeLessThan(PERSON.top - 0.05);
  });

  it("stands the screen on the desk, clear of its top, with the sitter's head showing over it", () => {
    expect(SCREEN.y - SCREEN.h / 2).toBeGreaterThan(DESK.h);
    expect(SCREEN.y + SCREEN.h / 2).toBeLessThanOrEqual(PERSON.top);
    expect(Math.abs(SCREEN.x) + SCREEN.w / 2).toBeLessThanOrEqual(DESK.w / 2);
  });

  it("stands a lamp on the corner of the desk away from the screen, its shade below the sitter's eyes", () => {
    expect(Math.abs(DESK_LAMP.x) + DESK_LAMP.r).toBeLessThanOrEqual(DESK.w / 2);
    expect(Math.abs(DESK_LAMP.z - DESK.z) + DESK_LAMP.r).toBeLessThanOrEqual(DESK.d / 2);
    expect(Math.sign(DESK_LAMP.x)).toBe(-Math.sign(SCREEN.x));
    expect(DESK_LAMP.y - DESK_LAMP.h / 2).toBeGreaterThan(DESK.h);
    expect(DESK_LAMP.y + DESK_LAMP.h / 2).toBeLessThan(PERSON.top);
  });

  it("is painted, and costs little: one desk is drawn for every person in town", () => {
    expect(g.getAttribute("color")).toBeDefined();
    const triangles = (g.getAttribute("position")?.count ?? 0) / 3;
    // A guard, not a budget. On 2026-12-20 a first cut with softened edges and finer people came
    // to 1,150 triangles a seat and a frame measured about 1 ms dearer at the home view of a town
    // with 27 people (19 to 21 ms against 19 to 20); with square edges it is under 200 a desk.
    expect(triangles).toBeLessThan(200);
  });
});
