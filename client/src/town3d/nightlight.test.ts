import type { FieldOffice, TowerSpec } from "@agent-city/shared";
import type { BufferGeometry } from "three";
import { describe, expect, it } from "vitest";
import { drawNoticeboard } from "./build-places";
import { besideGaps, coreThrough, drawTower } from "./build-towers";
import { layers } from "./kit";

/**
 * How near in front of a light another face may stand. The night layer is drawn nearer than it is,
 * the more the flatter it is looked at, so from further off a light comes through a face that lies
 * just in front of it, and at one angle half of it does, in teeth.
 */
const NEAR = 0.065;
type P3 = [number, number, number];
interface Face {
  at: [P3, P3, P3];
  out: P3;
}

function upright(g: BufferGeometry | null): Face[] {
  if (!g) return [];
  const p = g.getAttribute("position");
  const faces: Face[] = [];
  const index = g.index;
  const count = index ? index.count : p.count;
  for (let i = 0; i < count; i += 3) {
    const at = [0, 1, 2].map((k): P3 => {
      const v = index ? index.getX(i + k) : i + k;
      return [p.getX(v), p.getY(v), p.getZ(v)];
    }) as Face["at"];
    const [a, b, c] = at;
    const [u, v] = [b, c].map((q) => [q[0] - a[0], q[1] - a[1], q[2] - a[2]] as P3) as [P3, P3];
    const n: P3 = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const long = Math.hypot(...n);
    if (long < 1e-9 || Math.abs(n[1]) / long > 0.02) continue;
    faces.push({ at, out: [n[0] / long, n[1] / long, n[2] / long] });
  }
  return faces;
}

const dot = (a: P3, b: P3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

function covers(face: Face, q: P3): boolean {
  return [0, 1, 2].every((i) => {
    const a = face.at[i] as P3;
    const b = face.at[(i + 1) % 3] as P3;
    const e: P3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const w: P3 = [q[0] - a[0], q[1] - a[1], q[2] - a[2]];
    const turn: P3 = [e[1] * w[2] - e[2] * w[1], e[2] * w[0] - e[0] * w[2], e[0] * w[1] - e[1] * w[0]];
    return dot(turn, face.out) >= -1e-9;
  });
}

/**
 * Every place where an upright light has a face just in front of it. A round's notes hang on their
 * whiteboard like that and are left so: with the light in front of them it lay over the frame's post.
 */
function hidden(night: BufferGeometry | null, solids: BufferGeometry | null): string[] {
  const solid = upright(solids);
  const found = new Set<string>();
  const lights = upright(night);
  expect(lights.length).toBeGreaterThan(0);
  for (const light of lights) {
    const near = solid
      .map((s) => ({ s, by: dot(s.at[0], light.out) - dot(light.at[0], light.out) }))
      .filter(({ s, by }) => dot(s.out, light.out) > 0.999 && by > -1e-6 && by < NEAR);
    for (let i = 1; i < 12; i++)
      for (let j = 1; j < 12 - i; j++) {
        const [a, b, c] = light.at;
        const q = [0, 1, 2].map(
          (k) => ((a[k] as number) * (12 - i - j) + (b[k] as number) * i + (c[k] as number) * j) / 12,
        ) as P3;
        for (const { s, by } of near)
          if (covers(s, q))
            found.add(`${by.toFixed(4)} in front of a light facing ${light.out.map(Math.round)}`);
      }
  }
  return [...found];
}

const tower = (shape: string, floors: number): TowerSpec =>
  ({
    towerId: "t",
    shape,
    floors,
    colour: "#1f9e8f",
    status: "open",
    lobbyTrophies: [],
    champion: false,
    kitchen: shape === "garage" ? { side: 1 } : null,
    buildingSite: false,
  }) as unknown as TowerSpec;

describe("what is lit after dark (decision 657)", () => {
  for (const shape of ["slab", "garage", "campus", "wedge", "arcade", "lab", "depot", "block"])
    it(`has nothing just in front of it on a ${shape}: no lift core, no door, no mullion`, () => {
      const L = layers(2);
      drawTower(L, tower(shape, 2), false, "#d9d4c8", 0);
      expect(hidden(L.night.build(), L.solid.build())).toEqual([]);
    });

  it("has nothing just in front of it on the noticeboard, cards and all", () => {
    const L = layers();
    const office = (sign: FieldOffice["sign"], i: number): FieldOffice =>
      ({ ideaId: `i${i}`, title: "", sign, resultIn: false, testName: "", since: 0 }) as FieldOffice;
    drawNoticeboard(L, 2, 2, (["testing", "open", "closed"] as const).map(office));
    expect(hidden(L.night.build(), L.solid.build())).toEqual([]);
  });

  it("finds the lift core where it stands through a wall, and leaves that stretch out", () => {
    // The arcade's core is 0.9 wide in the middle of the back wall, and on no other.
    const plate = { x: 0, z: 0 };
    const back = coreThrough("arcade", plate, 0.73, Math.PI);
    expect(back?.[0]).toBeCloseTo(-0.45, 9);
    expect(back?.[1]).toBeCloseTo(0.45, 9);
    expect(coreThrough("arcade", plate, 0.73, 0)).toBeNull();
    expect(coreThrough("arcade", plate, 1.08, Math.PI / 2)).toBeNull();
    // A campus's core stands between its two wings, through neither one's wall.
    expect(coreThrough("campus", { x: -0.74, z: 0 }, 0.34, Math.PI / 2)).toBeNull();
    expect(besideGaps(-1, 1, [])).toEqual([[-1, 1]]);
    expect(besideGaps(-1, 1, [[-0.4, 0.5]])).toEqual([
      [-1, -0.4],
      [0.5, 1],
    ]);
    // At a corner nothing is left on one side, and a sliver is none.
    expect(besideGaps(-1, 1, [[0.6, 1.2]])).toEqual([[-1, 0.6]]);
    expect(besideGaps(-1, 1, [[0.6, 0.98]])).toEqual([[-1, 0.6]]);
  });
});
