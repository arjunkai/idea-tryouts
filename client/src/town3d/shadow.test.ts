import { ShaderChunk } from "three";
import { describe, expect, it } from "vitest";
import { skyAt } from "./look";
import { cameraPosition, FOV, HOME_AZ, type Rig } from "./rig";
import {
  fadeShadowEdges,
  lightAxes,
  SHADOW_FADE_FROM,
  SHADOW_RADIUS_LEAST,
  SHADOW_RADIUS_MOST,
  shadowRadius,
  shadowSquare,
  type V3,
} from "./shadow";

const dot = (a: V3, b: V3): number => a.x * b.x + a.y * b.y + a.z * b.z;

/** The window's four corner rays for a rig, as the camera draws them. */
function cornersOf(rig: Rig, maxDist: number, aspect: number): { eye: V3; corners: V3[] } {
  const eye = cameraPosition(rig, maxDist);
  const f = { x: rig.tx - eye.x, y: -eye.y, z: rig.tz - eye.z };
  const fl = Math.hypot(f.x, f.y, f.z);
  const fw = { x: f.x / fl, y: f.y / fl, z: f.z / fl };
  const rl = Math.hypot(fw.z, fw.x);
  const r = { x: -fw.z / rl, y: 0, z: fw.x / rl };
  const u = { x: r.y * fw.z - r.z * fw.y, y: r.z * fw.x - r.x * fw.z, z: r.x * fw.y - r.y * fw.x };
  const v = Math.tan((FOV * Math.PI) / 360);
  const corners: V3[] = [];
  for (const sx of [-1, 1])
    for (const sy of [-1, 1])
      corners.push({
        x: fw.x + r.x * sx * v * aspect + u.x * sy * v,
        y: fw.y + r.y * sx * v * aspect + u.y * sy * v,
        z: fw.z + r.z * sx * v * aspect + u.z * sy * v,
      });
  return { eye, corners };
}

describe("the sun's shadow map", () => {
  const sun = { x: 0.5, y: 0.7, z: 0.3 };

  it("has the light's axes square to each other and to the sun, its right level", () => {
    const { s, right, up } = lightAxes(sun);
    expect(right.y).toBe(0);
    expect(dot(right, up)).toBeCloseTo(0, 9);
    expect(dot(right, s)).toBeCloseTo(0, 9);
    expect(dot(up, s)).toBeCloseTo(0, 9);
    expect(up.y).toBeGreaterThan(0);
  });

  it("covers all the ground in view where shadows are whole, after a drag and looking across the town", () => {
    const reach = 28.5;
    for (const rig of [
      { tx: 0, tz: 0, dist: 60, az: HOME_AZ },
      { tx: -14, tz: 10, dist: 24, az: HOME_AZ },
      { tx: 12, tz: -18, dist: 14, az: 2.1 },
    ]) {
      const { eye, corners } = cornersOf(rig, 104, 1.6);
      const town = { minX: -reach, maxX: reach, minZ: -reach, maxZ: reach };
      const sq = shadowSquare(eye, corners, sun, town, 2048);
      const { right, up } = lightAxes(sun);
      const mid = { x: sq.x, y: 0, z: sq.z };
      for (const d of corners) {
        if (d.y >= -0.02) continue;
        const t = -eye.y / d.y;
        const hit = {
          x: Math.max(-reach - 3, Math.min(reach + 3, eye.x + d.x * t)),
          y: 0,
          z: Math.max(-reach - 3, Math.min(reach + 3, eye.z + d.z * t)),
        };
        const du = Math.abs(dot(hit, right) - dot(mid, right));
        const dv = Math.abs(dot(hit, up) - dot(mid, up));
        // A texel's rounding either way, and the cap at the whole town.
        expect(Math.max(du, dv)).toBeLessThanOrEqual(
          sq.half * SHADOW_FADE_FROM + (sq.half * 2) / 2048 + 1e-9,
        );
      }
      // A power of two, or the whole town at most.
      expect(Math.log2(sq.half) % 1 === 0 || sq.half < 64).toBe(true);
    }
  });

  it("keeps the whole square's ground inside the light's depth range, with the sun low", () => {
    const el = 0.24;
    const low = { x: Math.cos(el) * 0.6, y: Math.sin(el), z: Math.cos(el) * 0.8 };
    const reach = 28.5;
    const town = { minX: -reach, maxX: reach, minZ: -reach, maxZ: reach };
    const { eye, corners } = cornersOf({ tx: 0, tz: 0, dist: 60, az: HOME_AZ }, 104, 1.6);
    const sq = shadowSquare(eye, corners, low, town, 2048);
    const { s, right, up } = lightAxes(low);
    const light = { x: sq.x + s.x * sq.distance, y: s.y * sq.distance, z: sq.z + s.z * sq.distance };
    for (const a of [-1, 1])
      for (const b of [-1, 1]) {
        // The ground point under the square's corner (a, b), seen along the sun.
        const u = dot({ x: sq.x, y: 0, z: sq.z }, right) + a * sq.half;
        const v = dot({ x: sq.x, y: 0, z: sq.z }, up) + b * sq.half;
        const k = -(v * up.y) / s.y;
        const p = { x: u * right.x + v * up.x + k * s.x, y: 0, z: u * right.z + v * up.z + k * s.z };
        const depth = dot({ x: light.x - p.x, y: light.y - p.y, z: light.z - p.z }, s);
        expect(depth).toBeGreaterThan(sq.near);
        expect(depth).toBeLessThan(sq.far);
      }
  });

  it("is never bigger than the whole town needs", () => {
    const { eye, corners } = cornersOf({ tx: 0, tz: 0, dist: 300, az: HOME_AZ }, 400, 1.6);
    const small = shadowSquare(eye, corners, sun, { minX: -10, maxX: 10, minZ: -10, maxZ: 10 }, 2048);
    // The town and its margin, 26 across, seen from any side: never past its diagonal with the fade.
    expect(small.half).toBeLessThanOrEqual((26 * Math.SQRT2) / 2 / 0.85 + 1e-9);
  });

  it("fades the directional light's shadow at the map's edge, once, and leaves point lights alone", () => {
    const before = ShaderChunk.shadowmap_pars_fragment;
    const after = fadeShadowEdges(before);
    expect(after.match(/shadow edge fade/g)?.length).toBe(3);
    expect(fadeShadowEdges(after)).toBe(after);
    const points = (text: string) =>
      text.match(/^\t\treturn mix\( 1\.0, shadow, shadowIntensity \);$/gm)?.length;
    expect(points(after)).toBe(points(before));
  });
});

describe("shadowRadius: how far the shadow filter reaches", () => {
  it("widens as the light gets lower, between its least and its most", () => {
    expect(shadowRadius(1)).toBe(SHADOW_RADIUS_LEAST);
    expect(shadowRadius(0.5)).toBeCloseTo(2.14, 2);
    expect(shadowRadius(0.3)).toBeCloseTo(3.57, 2);
    expect(shadowRadius(0.1)).toBe(SHADOW_RADIUS_MOST);
    expect(shadowRadius(0)).toBe(SHADOW_RADIUS_MOST);
    expect(shadowRadius(-0.2)).toBe(SHADOW_RADIUS_MOST);
    let last = Number.POSITIVE_INFINITY;
    for (let y = 0.02; y <= 1; y += 0.02) {
      const r = shadowRadius(y);
      expect(r).toBeLessThanOrEqual(last);
      last = r;
    }
  });
  it("is nearly what it was at noon, and at its widest at dusk and dawn", () => {
    expect(shadowRadius(skyAt(13).sun[1])).toBeLessThan(1.3);
    expect(shadowRadius(skyAt(19).sun[1])).toBe(SHADOW_RADIUS_MOST);
    expect(shadowRadius(skyAt(6.5).sun[1])).toBeGreaterThan(3);
    // The moon stands high: the night's shadows stay nearly as crisp as noon's.
    expect(shadowRadius(skyAt(22).sun[1])).toBeLessThan(1.8);
  });
});
