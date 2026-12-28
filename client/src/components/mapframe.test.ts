import { describe, expect, it } from "vitest";
import { bringIn, fitRoofNames, nameBreak, presetFrame, thingsFrame } from "./mapview";

describe("thingsFrame: the 2D map shows the towers and the pizzeria (decision 441)", () => {
  const towers = [
    { x: 40, y: 40, w: 3, h: 3 },
    { x: 43, y: 43, w: 3, h: 3 },
    { x: 50, y: 52, w: 2, h: 2 },
  ];
  const opts = { margin: 2, least: 10, town: 100 };

  it("holds every thing and its margin, in the window's shape", () => {
    for (const aspect of [1, 1.6, 2.67, 0.6]) {
      const f = thingsFrame(towers, { ...opts, aspect });
      expect(f.w / f.h, `aspect ${aspect}`).toBeCloseTo(aspect);
      for (const t of towers) {
        expect(t.x - 2, `left ${aspect}`).toBeGreaterThanOrEqual(f.x - 1e-9);
        expect(t.y - 2, `top ${aspect}`).toBeGreaterThanOrEqual(f.y - 1e-9);
        expect(t.x + t.w + 2, `right ${aspect}`).toBeLessThanOrEqual(f.x + f.w + 1e-9);
        expect(t.y + t.h + 2, `bottom ${aspect}`).toBeLessThanOrEqual(f.y + f.h + 1e-9);
      }
    }
  });

  it("is no bigger than it has to be: one side is the things' own, with their margin", () => {
    const wide = thingsFrame(towers, { ...opts, aspect: 2.67 });
    expect(wide.h).toBeCloseTo(54 - 40 + 4);
    const tall = thingsFrame(towers, { ...opts, aspect: 0.6 });
    expect(tall.w).toBeCloseTo(52 - 40 + 4);
  });

  it("does not grow as the town does: the same towers give the same frame in a town twice the size", () => {
    const a = thingsFrame(towers, { ...opts, aspect: 1.6 });
    const b = thingsFrame(towers, { ...opts, aspect: 1.6, town: 200 });
    expect(b).toEqual(a);
  });

  it("does not fill the window with one tower: its shorter side is never under the least", () => {
    const f = thingsFrame([{ x: 48, y: 48, w: 3, h: 3 }], { ...opts, aspect: 1.6 });
    expect(Math.min(f.w, f.h)).toBeCloseTo(10);
    expect(f.x + f.w / 2).toBeCloseTo(49.5);
  });

  it("stays inside the town where it fits, and is centred on it where it is wider", () => {
    const corner = thingsFrame([{ x: 1, y: 1, w: 3, h: 3 }], { ...opts, aspect: 1 });
    expect(corner.x).toBeCloseTo(0);
    expect(corner.y).toBeCloseTo(0);
    const wide = thingsFrame([{ x: 1, y: 1, w: 3, h: 3 }], { margin: 2, least: 10, town: 12, aspect: 3 });
    expect(wide.x + wide.w / 2).toBeCloseTo(6);
  });

  it("shows the middle of a town with nothing on it yet", () => {
    const f = thingsFrame([], { ...opts, aspect: 2 });
    expect(f.h).toBeCloseTo(10);
    expect(f.x + f.w / 2).toBeCloseTo(50);
  });
});

describe("presetFrame: one preset view of the 2D map", () => {
  const towers = [
    { x: 40, y: 40, w: 3, h: 3 },
    { x: 43, y: 43, w: 3, h: 3 },
  ];
  const opts = { margin: 2, least: 10, town: 100, aspect: 1.6 };

  it("takes in the pizzeria while it is near the towers", () => {
    const near = { x: 48, y: 48, w: 2, h: 2 };
    expect(presetFrame(towers, near, opts)).toEqual(thingsFrame([...towers, near], opts));
  });

  it("keeps to the towers once the pizzeria has moved to the town's edge", () => {
    const far = { x: 90, y: 90, w: 2, h: 2 };
    expect(presetFrame(towers, far, opts)).toEqual(thingsFrame(towers, opts));
  });

  it("shows the pizzeria where there is no tower yet, and the towers where there is no pizzeria", () => {
    const only = { x: 50, y: 50, w: 2, h: 2 };
    expect(presetFrame([], only, opts)).toEqual(thingsFrame([only], opts));
    expect(presetFrame(towers, null, opts)).toEqual(thingsFrame(towers, opts));
  });
});

describe("nameBreak: where a name parts to stand on two lines", () => {
  it("parts at a space, or where a small letter meets a capital", () => {
    expect(nameBreak("OpenRouter")).toEqual(["Open", "Router"]);
    expect(nameBreak("Night Owl")).toEqual(["Night", "Owl"]);
  });

  it("takes the break nearest the middle", () => {
    expect(nameBreak("The Long Night Shift")).toEqual(["The Long", "Night Shift"]);
  });

  it("has none in one word or in capitals", () => {
    expect(nameBreak("Claude")).toBeNull();
    expect(nameBreak("NVIDIA")).toBeNull();
    expect(nameBreak("")).toBeNull();
  });
});

describe("fitRoofNames: every tower's name on its own roof (decision 441)", () => {
  // Seven units a letter at the largest size, 14.
  const width = (text: string): number => text.length * 7;
  const opts = { max: 14, min: 11, lineRatio: 1.25 };
  const roof = (id: string, name: string, w: number, h = 60) => ({ id, name, room: { w, h } });

  it("uses the largest size at which every name fits on one line", () => {
    const fit = fitRoofNames([roof("a", "Claude", 60), roof("b", "Groq", 60)], width, opts);
    expect(fit).toEqual({ px: 14, lines: { a: ["Claude"], b: ["Groq"] } });
  });

  it("takes one size down for all, never a size each", () => {
    const fit = fitRoofNames([roof("a", "Claude", 36), roof("b", "Groq", 60)], width, opts);
    expect(fit?.px).toBe(12);
    expect(fit?.lines).toEqual({ a: ["Claude"], b: ["Groq"] });
  });

  it("stands a long name on two lines before it makes every name smaller than it need be", () => {
    // "OpenRouter" is 70 wide at 14 and 55 at 11: a 45-wide roof never holds it on one line.
    const fit = fitRoofNames([roof("a", "OpenRouter", 45), roof("b", "Claude", 45)], width, opts);
    expect(fit?.lines.a).toEqual(["Open", "Router"]);
    expect(fit?.lines.b).toEqual(["Claude"]);
    expect(fit?.px).toBe(14);
  });

  it("keeps a name on one line where two would not fit the roof's height", () => {
    const fit = fitRoofNames([roof("a", "OpenRouter", 56, 20)], width, opts);
    expect(fit).toEqual({ px: 11, lines: { a: ["OpenRouter"] } });
  });

  it("cuts a name no roof holds, with an ellipsis, and leaves the others whole", () => {
    const fit = fitRoofNames([roof("a", "Supercalifragilistic", 44), roof("b", "Groq", 44)], width, opts);
    expect(fit?.px).toBe(11);
    expect(fit?.lines.b).toEqual(["Groq"]);
    const cut = fit?.lines.a?.[0] ?? "";
    expect(cut.endsWith("…")).toBe(true);
    expect((width(cut) * 11) / 14).toBeLessThanOrEqual(44);
    expect("Supercalifragilistic".startsWith(cut.slice(0, -1))).toBe(true);
  });

  it("gives up only where a roof would not hold a few letters: the names then stand beside", () => {
    expect(fitRoofNames([roof("a", "Claude", 12)], width, opts)).toBeNull();
    expect(fitRoofNames([roof("a", "Claude", 60, 8)], width, opts)).toBeNull();
    expect(fitRoofNames([], width, opts)).toBeNull();
  });
});

describe("bringIn: a thing out of sight is brought into the map's view", () => {
  const view = { x: 0, y: 0, w: 100, h: 60 };
  const pad = { top: 5, right: 30, bottom: 5, left: 2 };
  const box = (x: number, y: number) => ({ x, y, w: 10, h: 10 });
  it("moves nothing for a thing in sight", () => {
    expect(bringIn(view, box(40, 20), pad)).toEqual(view);
  });
  it("moves no further than it takes, clear of what covers the edges", () => {
    // The test site of a grown town, under the window's edge.
    expect(bringIn(view, box(40, 70), pad)).toEqual({ ...view, y: 25 });
    expect(bringIn(view, box(-8, 20), pad)).toEqual({ ...view, x: -10 });
    // Under the open panel on the right.
    expect(bringIn(view, box(80, 20), pad)).toEqual({ ...view, x: 20 });
  });
  it("shows a thing too big for the room from its start", () => {
    expect(bringIn(view, { x: 90, y: 20, w: 90, h: 10 }, pad).x).toBe(88);
  });
});
