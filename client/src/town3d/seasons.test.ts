import { Color } from "three";
import { describe, expect, it } from "vitest";
import { isSouthernZone, SEASON_SETTINGS, seasonFor, seasonOfMonth } from "../season";
import { CONIFER_LEAF, treeLeaf } from "./build-ground";
import { C, crownOf, tonesFor } from "./look";
import { recolour } from "./seasons";

describe("the season by the date", () => {
  it("counts whole months as meteorologists do, the other way round in the south", () => {
    const north = Array.from({ length: 12 }, (_, m) => seasonOfMonth(m, false));
    expect(north).toEqual([
      "winter",
      "winter",
      "spring",
      "spring",
      "spring",
      "summer",
      "summer",
      "summer",
      "autumn",
      "autumn",
      "autumn",
      "winter",
    ]);
    const south = Array.from({ length: 12 }, (_, m) => seasonOfMonth(m, true));
    const opposite = { winter: "summer", summer: "winter", spring: "autumn", autumn: "spring" } as const;
    expect(south).toEqual(north.map((s) => opposite[s]));
  });

  it("knows the southern time zones it is sure of, and takes any other for the north", () => {
    for (const zone of [
      "Australia/Sydney",
      "Pacific/Auckland",
      "America/Sao_Paulo",
      "America/Argentina/Cordoba",
      "America/Buenos_Aires",
      "America/Lima",
      "Africa/Johannesburg",
    ])
      expect(isSouthernZone(zone), zone).toBe(true);
    for (const zone of ["Europe/London", "America/New_York", "Asia/Kolkata", "Africa/Lagos", "UTC", ""])
      expect(isSouthernZone(zone), zone).toBe(false);
  });

  it("draws the season the setting holds, or the date's when it holds none", () => {
    expect(seasonFor("autumn", 6, "Europe/London")).toBe("autumn");
    expect(seasonFor("date", 11, "Europe/London")).toBe("winter");
    expect(seasonFor(undefined, 11, "Australia/Perth")).toBe("summer");
    expect(seasonFor("nonsense", 3, "Europe/Paris")).toBe("spring");
    expect(SEASON_SETTINGS[0]).toBe("date");
  });
});

describe("a season's colours", () => {
  const linear = (hex: string): number[] => {
    const c = new Color(hex);
    return [c.r, c.g, c.b];
  };
  const built = new Float32Array([
    ...linear(C.leaves[0]),
    ...linear(C.leaves[2]),
    ...linear(tonesFor("paper").grass),
    ...linear(tonesFor("seaside").park),
    ...linear(C.cardRoof),
    ...linear(C.trunk),
    ...linear(C.pizza),
    ...linear(C.card),
  ]);
  const at = (colours: Float32Array, i: number): number[] => Array.from(colours.slice(i * 3, i * 3 + 3));

  it("leaves a model as it was built in summer, and never changes the colours it was given", () => {
    const copy = new Float32Array(built);
    expect(Array.from(recolour(built, "summer"))).toEqual(Array.from(built));
    recolour(built, "winter");
    expect(Array.from(built)).toEqual(Array.from(copy));
  });

  it("changes only what grows: never a trunk, a painted wall, a card wall or a plain roof", () => {
    for (const season of ["spring", "autumn", "winter"] as const) {
      const out = recolour(built, season);
      expect(at(out, 0), season).not.toEqual(at(built, 0));
      expect(at(out, 2), season).not.toEqual(at(built, 2));
      expect(at(out, 3), season).not.toEqual(at(built, 3));
      for (const kept of [4, 5, 6, 7]) expect(at(out, kept), `${season} ${kept}`).toEqual(at(built, kept));
    }
  });

  // What snow lies on (decision 440): the crown of each tree, the middle of each lawn, a plain
  // roof inside its edge. Each is built in `crownOf` its own colour.
  const things = [...C.leaves, tonesFor("paper").grass, tonesFor("seaside").park, C.cardRoof];
  const pairs = new Float32Array(things.flatMap((hex) => [...linear(hex), ...linear(crownOf(hex))]));
  const light = (c: number[]): number => 0.2126 * (c[0] ?? 0) + 0.7152 * (c[1] ?? 0) + 0.0722 * (c[2] ?? 0);

  it("draws where snow lies in a colour no eye tells from the thing's own, and no two alike", () => {
    for (const hex of things) {
      const a = new Color(hex);
      const b = new Color(crownOf(hex));
      expect(Math.abs(a.r - b.r) + Math.abs(a.g - b.g) + Math.abs(a.b - b.b), hex).toBeLessThan(0.01);
      expect(crownOf(hex), hex).not.toBe(hex);
    }
    const all = [...things, ...things.map(crownOf)];
    expect(new Set(all).size).toBe(all.length);
    expect(crownOf("#0000ff")).toBe("#0000fe");
  });

  it("lays snow on those parts in winter, and leaves the thing itself its colour under it", () => {
    const out = recolour(pairs, "winter");
    for (let i = 0; i < things.length; i++) {
      const thing = at(out, i * 2);
      const snow = at(out, i * 2 + 1);
      expect(light(snow), things[i]).toBeGreaterThan(0.85);
      expect(light(thing), things[i]).toBeLessThan(light(snow) - 0.15);
    }
    // A tree and a lawn stay green under their snow: more green than red or blue.
    for (const i of [0, 1, 2, 3, 4, 5]) {
      const [r, g, b] = at(out, i * 2) as [number, number, number];
      expect(g, things[i]).toBeGreaterThan(Math.max(r, b));
    }
  });

  it("paints those parts as the rest of the thing in every other season", () => {
    for (const season of ["spring", "summer", "autumn"] as const) {
      const out = recolour(pairs, season);
      for (let i = 0; i < things.length; i++) {
        const thing = at(out, i * 2);
        const part = at(out, i * 2 + 1);
        const gap = thing.reduce((sum, v, k) => sum + Math.abs(v - (part[k] ?? 0)), 0);
        expect(gap, `${season} ${things[i]}`).toBeLessThan(0.01);
      }
    }
  });

  it("keeps the conifers green when the round trees blossom or turn", () => {
    const leaves = new Float32Array(C.leaves.flatMap((hex) => linear(hex)));
    for (const season of ["spring", "autumn", "winter"] as const) {
      const [r, g, b] = at(recolour(leaves, season), CONIFER_LEAF) as [number, number, number];
      expect(g, season).toBeGreaterThan(Math.max(r, b));
    }
    // And a conifer is the only tree with that leaf.
    for (let kind = 0; kind < 24; kind++)
      expect(treeLeaf(kind) === CONIFER_LEAF, `kind ${kind}`).toBe(kind % 3 === 2);
  });
});
