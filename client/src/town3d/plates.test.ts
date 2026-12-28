import { describe, expect, it } from "vitest";
import {
  DISTRICT_NEAR,
  holdPlace,
  orderWithRoom,
  PLATE_BACK_MS,
  PLATE_HOLD_MS,
  PLATE_SNAP_PX,
  type PlateAsk,
  type PlateMemory,
  type PlateRect,
  placeDistrictName,
  placePlate,
  plateInView,
  plateOrder,
  plateShows,
  STEM,
  STEM_MAX,
  settlePlate,
} from "./plates";

const view = { width: 1280, height: 480 };
const name = { w: 120, h: 30 };

describe("where a plate stands", () => {
  it("hides a name whose thing has left the view", () => {
    expect(plateInView({ x: 640, y: 240 }, false, view)).toBe(true);
    for (const foot of [
      { x: 2, y: 240 },
      { x: 1279, y: 240 },
      { x: 640, y: 20 },
    ])
      expect(plateInView(foot, false, view)).toBe(false);
    // Behind the eye, or under the view: no plate.
    expect(plateInView({ x: 640, y: 240 }, true, view)).toBe(false);
    expect(plateInView({ x: 640, y: view.height + 41 }, false, view)).toBe(false);
  });

  it("stands a name on its stem over its thing", () => {
    const at = placePlate({ x: 640, y: 240 }, name, view, []);
    expect(at).toMatchObject({ x: 640, y: 240, stem: STEM });
    expect(at?.rect.y1).toBe(240 - STEM + 3);
  });

  it("lifts a plate over one that matters more, and stands it down past the longest stem", () => {
    const first = placePlate({ x: 640, y: 300 }, name, view, []);
    if (!first) throw new Error("no place");
    const second = placePlate({ x: 660, y: 300 }, name, view, [first.rect]);
    if (!second) throw new Error("no place");
    expect(second.stem).toBeGreaterThan(STEM);
    expect(second.rect.y1).toBeLessThanOrEqual(first.rect.y0);
    // A third finds its own height above both.
    const third = placePlate({ x: 650, y: 300 }, name, view, [first.rect, second.rect]);
    expect(third?.rect.y1).toBeLessThanOrEqual(second.rect.y0);
    // A wall of plates taller than the longest stem: it stands down.
    const tall = { x0: 500, y0: 300 - STEM_MAX - 40, x1: 800, y1: 300 };
    expect(placePlate({ x: 650, y: 300 }, name, view, [tall])).toBeNull();
    // And never off the top of the window.
    expect(placePlate({ x: 640, y: 34 + STEM }, name, view, [])).toBeNull();
  });
});

describe("plates that would crowd each other", () => {
  it("slides a plate off another's stem before standing it taller", () => {
    // One tower's plate high on a long stem (something below it pushed it up), its stem passing
    // where a neighbour's plate would go.
    const high = placePlate({ x: 520, y: 300 }, name, view, [{ x0: 400, y0: 200, x1: 640, y1: 300 }]);
    if (!high) throw new Error("no place");
    const near = placePlate({ x: 500, y: 300 }, name, view, [high.rect], [high.stemRect]);
    if (!near) throw new Error("no place");
    expect(near.stem).toBe(STEM);
    expect(near.dx).not.toBe(0);
    const r = near.rect;
    const s = high.stemRect;
    expect(r.x0 < s.x1 && r.x1 > s.x0 && r.y0 < s.y1 && r.y1 > s.y0).toBe(false);
  });

  it("keeps a plate centred when nothing is in its way", () => {
    expect(placePlate({ x: 640, y: 240 }, name, view, [])?.dx).toBe(0);
  });

  it("slides a plate near the window's edge inward, so it is whole", () => {
    const at = placePlate({ x: 40, y: 300 }, name, view, []);
    if (!at) throw new Error("no place");
    expect(at.x + at.dx - name.w / 2).toBeGreaterThanOrEqual(4);
    expect(at.dx).toBeGreaterThan(0);
  });

  it("keeps a slid plate whole in the window", () => {
    // A neighbour's stem just left of the foot, near the window's left edge: the slide left would
    // leave the window, so the plate slides right.
    const stem = { x0: 30, y0: 150, x1: 36, y1: 300 };
    const at = placePlate({ x: 90, y: 300 }, name, view, [], [stem]);
    if (!at) throw new Error("no place");
    expect(at.dx).toBeGreaterThan(0);
    expect(at.x + at.dx - name.w / 2).toBeGreaterThanOrEqual(4);
    expect(Number.isFinite(at.stem)).toBe(true);
  });

  it("stands taller near the edge when its only slide is blocked, never on a broken stem", () => {
    // Near the left edge only the slide to the right is whole; a plate is in its way there, while
    // the centred spot (off the window, so not tried) is clear.
    const inWay = { x0: 100, y0: 240, x1: 200, y1: 290 };
    const at = placePlate({ x: 40, y: 300 }, name, view, [inWay]);
    if (!at) throw new Error("no place");
    expect(Number.isFinite(at.stem)).toBe(true);
    expect(at.stem).toBeGreaterThan(STEM);
    expect(at.rect.y1).toBeLessThanOrEqual(inWay.y0);
    expect(at.x + at.dx - name.w / 2).toBeGreaterThanOrEqual(4);
  });
});

describe("the whole town in view", () => {
  // The seven towers of the owner's town, grown once more, in a window of 1400 by 700, two of them with a second line: Claude had
  // no name, a moment later Ollama and Practice had none (2026-12-27).
  const towers = [
    { id: "openrouter", x: 856, y: 229, w: 123, h: 50, rank: 2 },
    { id: "groq", x: 792, y: 236, w: 117, h: 50, rank: 2 },
    { id: "gemini", x: 838, y: 290, w: 90, h: 32, rank: 1 },
    { id: "nvidia", x: 898, y: 289, w: 91, h: 32, rank: 1 },
    { id: "practice", x: 809, y: 275, w: 98, h: 32, rank: 1 },
    { id: "ollama", x: 859, y: 269, w: 91, h: 32, rank: 1 },
    { id: "claude", x: 830, y: 255, w: 90, h: 32, rank: 1 },
  ];
  const window = { width: 1400, height: 700 };
  const plain = plateOrder(towers.map((t) => ({ ...t, footY: t.y }))).map((t) => t.id);
  const without = (
    order: readonly string[],
    among: readonly PlateAsk[],
    covered: PlateRect[] = [],
  ): string[] => {
    const placed = [...covered];
    const stems: PlateRect[] = [];
    return order.filter((id) => {
      const its = among.find((t) => t.id === id) as PlateAsk;
      const at = placePlate(its, its, window, placed, stems);
      if (at) {
        placed.push(at.rect);
        stems.push(at.stemRect);
      }
      return !at;
    });
  };

  it("finds a place for the name of each of seven towers that stand close together", () => {
    expect(without(plain, towers)).toEqual(["claude"]);
    const order = orderWithRoom(towers, window);
    expect([...order].sort()).toEqual([...plain].sort());
    expect(without(order, towers)).toEqual([]);
  });

  it("leaves the plain order alone where every name has a place", () => {
    const apart = towers.map((t, k) => ({ ...t, x: 100 + k * 180, y: 400 }));
    expect(orderWithRoom(apart, window)).toEqual(
      plateOrder(apart.map((t) => ({ ...t, footY: t.y }))).map((t) => t.id),
    );
  });

  it("lets what matters less give way where there is no room for all", () => {
    // Two on one spot under a ceiling: only one of them can stand.
    const two: PlateAsk[] = [
      { id: "well", x: 700, y: 100, w: 90, h: 32, rank: 1 },
      { id: "fails", x: 700, y: 99, w: 117, h: 50, rank: 2 },
    ];
    expect(without(orderWithRoom(two, window), two)).toEqual(["well"]);
  });
});

describe("where a district's name lies", () => {
  const big = { width: 1280, height: 800 };
  const box = { w: 110, h: 20 };
  const far = DISTRICT_NEAR + 10;

  it("lies centred on its spot, seen from far off", () => {
    expect(placeDistrictName({ x: 400, y: 300 }, box, false, far, big, [])).toEqual({
      x0: 342,
      y0: 287,
      x1: 458,
      y1: 313,
    });
  });

  it("is not there close in, behind the eye, or not whole on the screen", () => {
    expect(placeDistrictName({ x: 400, y: 300 }, box, false, DISTRICT_NEAR - 0.1, big, [])).toBeNull();
    expect(placeDistrictName({ x: 400, y: 300 }, box, true, far, big, [])).toBeNull();
    for (const foot of [
      { x: 40, y: 300 },
      { x: 1250, y: 300 },
      { x: 400, y: 8 },
      { x: 400, y: 795 },
    ])
      expect(placeDistrictName(foot, box, false, far, big, []), JSON.stringify(foot)).toBeNull();
  });

  it("gives way to a plate rather than move", () => {
    const plate = placePlate({ x: 400, y: 330 }, name, big, []);
    if (!plate) throw new Error("the plate has a place");
    expect(placeDistrictName({ x: 400, y: 300 }, box, false, far, big, [plate.rect])).toBeNull();
    expect(placeDistrictName({ x: 800, y: 300 }, box, false, far, big, [plate.rect])).not.toBeNull();
  });
});

describe("a plate from frame to frame", () => {
  const memoryOf = (stem: number, dx = 0): PlateMemory => ({
    stem,
    dx,
    shownStem: stem,
    shownDx: dx,
    betterSince: null,
  });

  it("keeps its place while it is clear, even when the camera has moved a little", () => {
    const foot = { x: 400, y: 300 };
    const kept = placePlate(foot, name, view, [], [], { stem: 60, dx: 0 });
    expect(kept?.stem).toBe(60);
    // Covered there, it cannot keep it.
    const blocker = { x0: 300, y0: 300 - 60 - 40, x1: 500, y1: 300 - 60 + 5 };
    expect(placePlate(foot, name, view, [blocker], [], { stem: 60, dx: 0 })?.stem).not.toBe(60);
  });

  it("moves down or back to the middle only once the better place has stayed free", () => {
    const foot = { x: 400, y: 300 };
    const fresh = placePlate(foot, name, view, []);
    const kept = placePlate(foot, name, view, [], [], { stem: 90, dx: 0 });
    let mem = memoryOf(90);
    const first = holdPlace(fresh, kept, mem, 1000);
    expect(first.place?.stem).toBe(90);
    mem = { ...mem, betterSince: first.betterSince };
    expect(holdPlace(fresh, kept, mem, 1000 + PLATE_HOLD_MS - 1).place?.stem).toBe(90);
    expect(holdPlace(fresh, kept, mem, 1000 + PLATE_HOLD_MS).place?.stem).toBe(STEM);
    // A few pixels shorter is not worth a move.
    const near = placePlate(foot, name, view, [], [], { stem: STEM + 4, dx: 0 });
    expect(holdPlace(fresh, near, memoryOf(STEM + 4), 0).place?.stem).toBe(STEM + 4);
    // With its place taken it moves at once.
    expect(holdPlace(fresh, null, memoryOf(90), 0).place?.stem).toBe(STEM);
  });

  it("eases to a new place the same at any frame rate, and makes a long move at once", () => {
    const from = { stem: 22, dx: 0 };
    const to = { stem: 82, dx: 0 };
    const once = settlePlate(from, to, 100);
    let tens = from;
    for (let i = 0; i < 10; i++) tens = settlePlate(tens, to, 10);
    expect(once.stem).toBeCloseTo(tens.stem, 6);
    // A 60 px change at 30 frames a second moves no frame by more than 15 px.
    let at = from;
    for (let i = 0; i < 30; i++) {
      const next = settlePlate(at, to, 1000 / 30);
      expect(Math.abs(next.stem - at.stem)).toBeLessThanOrEqual(15);
      at = next;
    }
    expect(at.stem).toBeCloseTo(82, 1);
    // A cut, a long frame or a long move: there at once.
    expect(settlePlate(from, to, 16, true)).toEqual(to);
    expect(settlePlate(from, to, 400)).toEqual(to);
    expect(settlePlate(from, { stem: 22 + PLATE_SNAP_PX + 1, dx: 0 }, 16).stem).toBe(22 + PLATE_SNAP_PX + 1);
  });
});

describe("the order and the fade", () => {
  it("places by rank, then nearest first, the same every frame", () => {
    const order = plateOrder([
      { id: "b", rank: 1, footY: 200 },
      { id: "a", rank: 1, footY: 200 },
      { id: "near", rank: 1, footY: 400 },
      { id: "picked", rank: 5, footY: 100 },
    ]).map((p) => p.id);
    expect(order).toEqual(["picked", "near", "a", "b"]);
  });
  it("goes at once and comes back only once its place has stayed free", () => {
    expect(plateShows(false, true, null, 0)).toBe(false);
    expect(plateShows(true, true, null, 0)).toBe(true);
    expect(plateShows(true, false, 1000, 1000 + PLATE_BACK_MS - 1)).toBe(false);
    expect(plateShows(true, false, 1000, 1000 + PLATE_BACK_MS)).toBe(true);
  });
});
