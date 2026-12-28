import { describe, expect, it } from "vitest";
import { lightsOver } from "./still";
import { fromHex, type Plot, paintOf, partOf, plotAt, roomOf } from "./still-paint";

const groq: Plot = { id: "groq", x: 0, z: 0, colour: "#d97706" };
const dull = (c: readonly number[]): number => Math.max(...c) - Math.min(...c);

describe("the still town's paint", () => {
  it("leaves the town grey, and gives a building its own colour where its lights are on", () => {
    expect(dull(paintOf(fromHex("#c2371f"), null, false, "night"))).toBeLessThan(0.02);
    const on = paintOf(fromHex(groq.colour), groq, true, "day");
    const off = paintOf(fromHex(groq.colour), groq, false, "day");
    expect(dull(on)).toBeGreaterThan(0.5);
    expect(dull(off)).toBeLessThan(dull(on) / 3);
  });

  it("knows a building the owner founded by its own colour", () => {
    const own: Plot = { id: "my-own", x: 0, z: 0, colour: "#884488" };
    expect(paintOf(fromHex(own.colour), own, true, "day")).toEqual(fromHex(own.colour));
  });

  it("puts out the rooms, the screens and the core's windows of a dark building", () => {
    expect(roomOf(1, false, true, "night")).toEqual([0, 0, 0]);
    expect(roomOf(1, true, true, "night")[0]).toBeGreaterThan(1);
    for (const part of ["cores", "lamps"] as const)
      expect(partOf(part, [1, 1, 1], false, "night")[0]).toBeLessThan(0.03);
  });

  it("finds whose plot a spot is on", () => {
    expect(plotAt([groq], 1.5, -1.5)?.id).toBe("groq");
    expect(plotAt([groq], 1.6, 0)).toBeNull();
  });
});

describe("a building's lights over the dark town", () => {
  const w = 40;
  const h = 40;
  const at = { x: 0, y: 0, w, h };
  const piece = (dot: (x: number, y: number) => [number, number, number]) => {
    const px = new Uint8Array(w * h * 3);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) px.set(dot(x, y), (y * w + x) * 3);
    return { ...at, px };
  };
  const mine = (x: number, y: number): boolean => x >= 10 && x < 20 && y >= 10 && y < 30;
  const front = (x: number, y: number): boolean => x >= 20 && x < 30 && y >= 10 && y < 30;
  const dark = piece(() => [20, 20, 20]);
  const lit = piece((x, y) => (mine(x, y) ? [220, 180, 90] : [20, 20, 20]));
  const shape = piece((x, y) => [mine(x, y) ? 255 : 0, front(x, y) ? 255 : 0, 0]);
  const { rgba, box } = lightsOver(dark, lit, shape, 0.5);
  const dot = (x: number, y: number) => [...rgba.slice((y * w + x) * 4, (y * w + x) * 4 + 4)];

  it("covers the building wholly, in its lit colours", () =>
    expect(dot(15, 20)).toEqual([220, 180, 90, 255]));
  it("lays nothing on the building that stands in front", () => expect(dot(25, 20)[3]).toBe(0));
  it("says where the building stands", () => expect(box).toEqual([10, 10, 19, 29]));
});
