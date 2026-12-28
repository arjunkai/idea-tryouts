/**
 * Where the sun's shadow map lies, and how it ends (decision 187), with no three.js in it.
 *
 * The map covered a square round the middle of the view, about four tenths of the camera's
 * distance each way: looking across the town, or after a drag, the far part of the view lay past
 * it, and the shadows stopped on one straight line across the town. Now the square is fitted to
 * the ground the camera sees (as far as the town goes; past it there is nothing to cast one), in
 * the light's own axes, and the shadows fade out over the outer part of the square instead of
 * stopping, as game engines fade them before their shadow distance (research 45).
 */

export interface V3 {
  x: number;
  y: number;
  z: number;
}

/** The share of the square, from its middle, where shadows are whole; past it they fade to none. */
export const SHADOW_FADE_FROM = 0.85;

/** Room in the light's depth range past the ground at both ends of the square, for what stands on it. */
const DEPTH_MARGIN = 20;

export interface ShadowSquare {
  /** The middle, on the ground. */
  x: number;
  z: number;
  /** Half its width, in the light's axes. */
  half: number;
  /** How far along the sun's direction the light stands from the middle. */
  distance: number;
  /** The shadow camera's depth range. */
  near: number;
  far: number;
}

/** How far past the town's borders shadows are kept: a tower at the edge casts its shadow outward. */
const TOWN_MARGIN = 3;

const dot = (a: V3, b: V3): number => a.x * b.x + a.y * b.y + a.z * b.z;
const norm = (a: V3): V3 => {
  const l = Math.hypot(a.x, a.y, a.z) || 1;
  return { x: a.x / l, y: a.y / l, z: a.z / l };
};

/**
 * The shadow camera's axes, as `lookAt` makes them for a light shining from `sun` (the direction
 * from the ground towards the sun) with the world's up: right, and up on the map.
 */
export function lightAxes(sun: V3): { s: V3; right: V3; up: V3 } {
  const s = norm(sun);
  // right = worldUp x s; up = s x right.
  const right = norm({ x: s.z, y: 0, z: -s.x });
  const up = {
    x: s.y * right.z - s.z * right.y,
    y: s.z * right.x - s.x * right.z,
    z: s.x * right.y - s.y * right.x,
  };
  return { s, right, up };
}

/**
 * The square the shadow map covers: its middle on the ground and its half-width, for a camera at
 * `eye` whose window's corners look along `corners`. The ground seen is taken as far as the town's
 * borders (`town`, with a block's margin for shadows cast outward from its edge); the square is made big enough that what is seen lies
 * where shadows are whole, grows in steps of a power of two and moves in whole texels of the map,
 * so shadows do not crawl as the camera moves; and it is never bigger than the whole town.
 */
export function shadowSquare(
  eye: V3,
  corners: readonly V3[],
  sun: V3,
  town: { minX: number; maxX: number; minZ: number; maxZ: number },
  mapSize: number,
): ShadowSquare {
  const m = TOWN_MARGIN;
  const clampToTown = (p: { x: number; z: number }) => ({
    x: Math.max(town.minX - m, Math.min(town.maxX + m, p.x)),
    y: 0,
    z: Math.max(town.minZ - m, Math.min(town.maxZ + m, p.z)),
  });
  const reach = Math.max(town.maxX - town.minX, town.maxZ - town.minZ) + 2 * m;
  const seen: V3[] = [];
  for (const raw of corners) {
    const d = norm(raw);
    // A ray at or above the horizon reaches the town's edge along the ground.
    const t = d.y < -0.02 ? -eye.y / d.y : reach * 4;
    seen.push(clampToTown({ x: eye.x + d.x * t, z: eye.z + d.z * t }));
  }
  const { s, right, up } = lightAxes(sun);
  const span = (points: readonly V3[]) => {
    let u0 = Number.POSITIVE_INFINITY;
    let u1 = Number.NEGATIVE_INFINITY;
    let v0 = Number.POSITIVE_INFINITY;
    let v1 = Number.NEGATIVE_INFINITY;
    for (const p of points) {
      const u = dot(p, right);
      const v = dot(p, up);
      u0 = Math.min(u0, u);
      u1 = Math.max(u1, u);
      v0 = Math.min(v0, v);
      v1 = Math.max(v1, v);
    }
    return { u0, u1, v0, v1 };
  };
  const view = span(seen);
  const whole = span([
    { x: town.minX - m, y: 0, z: town.minZ - m },
    { x: town.maxX + m, y: 0, z: town.minZ - m },
    { x: town.maxX + m, y: 0, z: town.maxZ + m },
    { x: town.minX - m, y: 0, z: town.maxZ + m },
  ]);
  const townHalf = Math.max(whole.u1 - whole.u0, whole.v1 - whole.v0) / 2;
  const need = Math.max(view.u1 - view.u0, view.v1 - view.v0) / 2 / SHADOW_FADE_FROM;
  // Steps of a power of two while it follows the view; the whole town, with its fade, at most.
  const half = Math.min(2 ** Math.ceil(Math.log2(Math.max(4, need))), townHalf / SHADOW_FADE_FROM);
  const texel = (half * 2) / mapSize;
  const uc = Math.round((view.u0 + view.u1) / 2 / texel) * texel;
  const vc = Math.round((view.v0 + view.v1) / 2 / texel) * texel;
  // The ground point at those light coordinates: slide along the sun's direction to the ground.
  const k = -(vc * up.y) / s.y;
  // How far the light stands from the square's middle, and its depth range: the ground at the square's
  // sunward edge lies half x cot(elevation) nearer the light than the middle, and as far again beyond
  // at the other edge; a low sun makes that long. With a fixed distance the sunward ground fell in
  // front of the near plane and cast nothing.
  const along = half * (Math.sqrt(Math.max(0, 1 - s.y * s.y)) / Math.max(0.05, s.y));
  const distance = along + DEPTH_MARGIN;
  return {
    x: uc * right.x + vc * up.x + k * s.x,
    z: uc * right.z + vc * up.z + k * s.z,
    half,
    distance,
    near: 1,
    far: distance + along + DEPTH_MARGIN,
  };
}

/** The least and the most the shadow filter reaches, in texels of the map. */
export const SHADOW_RADIUS_LEAST = 1.25;
export const SHADOW_RADIUS_MOST = 4.5;

/**
 * How far the shadow filter reaches, in texels of the map, for a light at this height (`sunY`: the
 * upward part of the unit direction towards it). A texel of the map lies on flat ground as a strip
 * 1 / sunY texels long, so under a low sun a shadow's edge on a roof or a floor showed the map's
 * own grain as a saw-toothed line, three to five pixels a tooth close up at dusk (seen at the
 * owner's screen density, decision 473). The filter widens as the light gets lower, so the edge
 * is as soft as a long shadow's is; at noon it is nearly what it was. The same five samples a
 * pixel: a frame costs what it did.
 */
export function shadowRadius(sunY: number): number {
  const reach = 1.07 / Math.max(0.05, sunY);
  return Math.min(SHADOW_RADIUS_MOST, Math.max(SHADOW_RADIUS_LEAST, reach));
}

const FADE_MARK = "/* agent-city: shadow edge fade */";

/**
 * Three's shadow test for a directional light, with the shadow fading to none over the outer part
 * of the map instead of stopping at its edge. Point lights' tests are left alone (none casts here).
 * Marked, so a second call changes nothing.
 */
export function fadeShadowEdges(chunk: string): string {
  if (chunk.includes(FADE_MARK)) return chunk;
  return chunk.replace(
    /^\t\t\treturn mix\( 1\.0, shadow, shadowIntensity \);$/gm,
    `\t\t\t${FADE_MARK}\n\t\t\tshadow = mix( shadow, 1.0, smoothstep( ${SHADOW_FADE_FROM.toFixed(2)}, 1.0, 2.0 * max( abs( shadowCoord.x - 0.5 ), abs( shadowCoord.y - 0.5 ) ) ) );\n\t\t\treturn mix( 1.0, shadow, shadowIntensity );`,
  );
}
