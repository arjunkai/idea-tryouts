import { describe, expect, it } from "vitest";
import { keepInside, placeLabel, placeMapLabels } from "./labels";

describe("placeLabel", () => {
  const lots = [
    { x: 0, y: 0, w: 4, h: 4 },
    { x: 4, y: 0, w: 4, h: 4 },
    { x: 8, y: 0, w: 4, h: 4 },
  ];

  it("keeps the middle of the lots when nothing is built there", () => {
    expect(placeLabel(lots, { w: 3, h: 1 }, [])).toEqual({ x: 6, y: 2 });
  });

  it("moves to the nearest free lot when a landmark covers the middle", () => {
    const landmark = { x: 4, y: 0, w: 4, h: 4 };
    const spot = placeLabel(lots, { w: 3, h: 1 }, [landmark]);
    expect(spot).not.toBeNull();
    expect([2, 10]).toContain(spot?.x);
  });

  it("falls back to the middle when every spot is covered", () => {
    expect(placeLabel(lots, { w: 3, h: 1 }, [{ x: -1, y: -1, w: 14, h: 6 }])).toEqual({ x: 6, y: 2 });
  });

  it("has nowhere to go without lots", () => {
    expect(placeLabel([], { w: 3, h: 1 }, [])).toBeNull();
  });
});

describe("keepInside", () => {
  const box = { x: 0, y: 0, w: 20, h: 10 };
  it("leaves a label that fits where it is", () => {
    expect(keepInside({ x: 10, y: 5 }, { w: 4, h: 1 }, box, 0.5)).toEqual({ x: 10, y: 5 });
  });
  it("moves a label over an edge back inside, with the pad", () => {
    expect(keepInside({ x: 19, y: 0 }, { w: 4, h: 1 }, box, 0.5)).toEqual({ x: 17.5, y: 1 });
    expect(keepInside({ x: 0.5, y: 9.9 }, { w: 4, h: 1 }, box, 0.5)).toEqual({ x: 2.5, y: 9 });
  });
  it("centres a label wider than the box", () => {
    expect(keepInside({ x: 3, y: 5 }, { w: 30, h: 1 }, box).x).toBe(10);
  });
});

describe("placeLabel inside a view (the audit's P2-7)", () => {
  it("moves a spot over the edge inside, and still keeps it clear of what is taken", () => {
    const lots = [{ x: 0, y: 0, w: 2, h: 2 }];
    const view = { x: 0, y: 0, w: 10, h: 10 };
    // The middle (1, 1) would put a 6-wide name half outside: it moves in to x 3.25.
    expect(placeLabel(lots, { w: 6, h: 1 }, [], 0.25, view)).toEqual({ x: 3.25, y: 1 });
    // A landmark where it would land: the name is still placed (over it), never outside the view.
    const spot = placeLabel(lots, { w: 6, h: 1 }, [{ x: 0, y: 0, w: 10, h: 3 }], 0.25, view);
    expect(spot?.x).toBeGreaterThanOrEqual(3.25);
  });
});

describe("placeMapLabels: names beside the things they name", () => {
  const view = { x: 0, y: 0, w: 200, h: 200 };
  it("puts a lone name under its footprint", () => {
    const [placed] = placeMapLabels(
      [{ id: "a", box: { x: 80, y: 80, w: 40, h: 40 }, w: 30, h: 10 }],
      [],
      view,
      4,
    );
    expect(placed).toEqual({ id: "a", side: "below", box: { x: 85, y: 124, w: 30, h: 10 } });
  });
  it("goes above when the thing under it is in the way, and never covers a footprint", () => {
    const top = { x: 80, y: 40, w: 40, h: 40 };
    const under = { x: 80, y: 84, w: 40, h: 40 };
    const placed = placeMapLabels([{ id: "top", box: top, w: 30, h: 10 }], [top, under], view, 4);
    expect(placed[0]?.side).toBe("above");
  });
  it("keeps two names apart: the second one moves on, never on top", () => {
    const a = { x: 40, y: 80, w: 40, h: 40 };
    const b = { x: 84, y: 80, w: 40, h: 40 };
    const placed = placeMapLabels(
      [
        { id: "a", box: a, w: 60, h: 10 },
        { id: "b", box: b, w: 60, h: 10 },
      ],
      [a, b],
      view,
      4,
    );
    expect(placed.map((p) => p.side)).toEqual(["below", "above"]);
  });
  it("leaves a name out rather than cut it short or run it off the view", () => {
    const f = { x: 0, y: 0, w: 200, h: 200 };
    expect(placeMapLabels([{ id: "a", box: f, w: 30, h: 10 }], [f], view, 4)).toEqual([]);
  });
});
