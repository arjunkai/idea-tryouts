import { describe, expect, it } from "vitest";
import {
  frameOf,
  hitBox,
  homeView,
  isMainRoadCell,
  limitsFor,
  MIN_TARGET_PX,
  NAME_PX,
  PLATE_NAME_MAX,
  scooterSize,
  secondMainLines,
  towerPlateName,
  unitsFor,
} from "./mapview";

// A town 600 units square in a window twice as wide as it is tall, blocks of 126 units.
const borders = { x: 100, y: 100, w: 600, h: 600 };
const fit = { x: -200, y: 100, w: 1200, h: 600 };
const limits = limitsFor(fit, borders, 126);

describe("the 2D map's view", () => {
  it("starts on the whole town, and that view is already inside the borders", () => {
    const home = homeView(limits);
    expect(home).toEqual({ cx: 400, cy: 400, zoom: 1 });
    expect(frameOf(home, limits)).toEqual(fit);
  });
});

describe("where the pointer finds a small thing", () => {
  it("grows a thing drawn under 24 px to 24 px about its middle", () => {
    // A building lot 7 by 27 px, as measured at 1280 by 480, with one map unit to a pixel.
    const hit = hitBox({ x: 100, y: 200, w: 7, h: 27 }, 1);
    expect(hit).toEqual({ x: 91.5, y: 200, w: MIN_TARGET_PX, h: 27 });
  });

  it("measures in pixels: the same lot zoomed in needs no help", () => {
    const box = { x: 100, y: 200, w: 14, h: 14 };
    expect(hitBox(box, 0.5)).toEqual(box);
    expect(hitBox(box, 2).w).toBe(48);
  });
});

describe("the 2D map's words", () => {
  it("keeps a district's name the same size on screen at any zoom", () => {
    for (const unitsPerPx of [0.4, 1, 1.46, 3]) {
      const units = unitsFor(NAME_PX, unitsPerPx) ?? 0;
      expect(units / unitsPerPx).toBeCloseTo(NAME_PX);
    }
    // Before the map is measured the stylesheet's size stands.
    expect(unitsFor(NAME_PX, 0)).toBeUndefined();
  });

  it("calls an AI by its name without the word tower, and cuts only a long one", () => {
    expect(towerPlateName("Claude Tower", 11)).toBe("Claude");
    expect(towerPlateName("OpenRouter Tower", 11)).toBe("OpenRouter");
    // It ends after a whole word: "Second Practice Hou…" stood over the town (2026-12-27).
    expect(towerPlateName("The Very Long Founded Tower", 11)).toBe("The Very…");
    expect(towerPlateName("Second Practice House", PLATE_NAME_MAX)).toBe("Second Practice…");
    expect(towerPlateName("The Harbour Workshop", 12)).toBe("The Harbour…");
    expect(towerPlateName("Internationalisation", 11)).toBe("Internatio…");
    expect(towerPlateName("Tower", 11)).toBe("Tower");
    // The same rule over the 3D town (decision 495): short names whole, a long founded one cut.
    expect(towerPlateName("OpenRouter Tower", PLATE_NAME_MAX)).toBe("OpenRouter");
    expect(towerPlateName("The Long Name Workshop of Harbour Street", PLATE_NAME_MAX)).toBe("The Long Name…");
  });
});

describe("the second main roads on the 2D map", () => {
  it("opens the roads one block out from the centre block's own", () => {
    // Eight blocks: the centre block is index 4, its own main roads at 28 and 35.
    expect(secondMainLines(8, 7)).toEqual([21, 42]);
  });
});

describe("one set of main roads for both drawings", () => {
  it("draws a road cell as main on the town's own main roads, and on the second pair once open", () => {
    const second = secondMainLines(8, 7);
    expect(isMainRoadCell("main_road", 28, 3, [])).toBe(true);
    expect(isMainRoadCell("road", 21, 3, [])).toBe(false);
    expect(isMainRoadCell("road", 21, 3, second)).toBe(true);
    expect(isMainRoadCell("road", 3, 42, second)).toBe(true);
    // A lot on that line is never a road.
    expect(isMainRoadCell("lot", 21, 3, second)).toBe(false);
  });
});

describe("scooterSize: a delivery on the flat map", () => {
  it("is about 15 px long on screen at the home view", () => {
    const size = scooterSize(0.7, 18);
    expect(size.length).toBeCloseTo(10.5);
  });
  it("keeps to its half of the road at any zoom", () => {
    for (const upp of [0.1, 0.5, 1, 2, 5]) {
      const size = scooterSize(upp, 18);
      expect(size.width).toBeLessThanOrEqual(0.36 * 18 + 1e-9);
      expect(size.length).toBeGreaterThanOrEqual(0.45 * 18 - 1e-9);
      expect(size.length).toBeLessThanOrEqual(0.8 * 18 + 1e-9);
    }
  });
});
