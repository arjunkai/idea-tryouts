import {
  type Box3,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Color,
  CylinderGeometry,
  ExtrudeGeometry,
  Matrix4,
  MeshDepthMaterial,
  Path,
  Shape,
  SphereGeometry,
} from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

/**
 * The model kit: a few soft-edged shapes, coloured per part and merged into
 * one geometry, so a whole district is one draw call. Everything the town is
 * made of comes from here. `y` is always the
 * bottom of a part; `x` and `z` its middle.
 */

const colours = new Map<string, Color>();
function colourOf(hex: string): Color {
  let c = colours.get(hex);
  if (!c) {
    c = new Color(hex);
    colours.set(hex, c);
  }
  return c;
}

/** Mix two hex colours: 0 is the first, 1 the second. */
export function mix(a: string, b: string, t: number): string {
  return `#${colourOf(a).clone().lerp(colourOf(b), t).getHexString()}`;
}

/** A slope's two parts: the whole of it below `from` (0 at the eave, 1 at the top), and above. */
interface Slopes {
  body: BufferGeometry;
  /** The upper part of each slope, where something may lie; null when the roof is all one. */
  crown: BufferGeometry | null;
}

function prismGeometry(w: number, h: number, d: number, from = 1): Slopes {
  const x = w / 2;
  const z = d / 2;
  // A ridge along x: two slopes and two gables.
  const A = [-x, 0, -z];
  const B = [x, 0, -z];
  const C = [x, 0, z];
  const D = [-x, 0, z];
  const E = [-x, h, 0];
  const F = [x, h, 0];
  const gables = [A, D, E, C, B, F];
  if (from >= 1) return { body: triangles([D, C, F, D, F, E, B, A, E, B, E, F, ...gables]), crown: null };
  // Each slope cut along a line `from` of the way up it.
  const y = h * from;
  const back = -z * (1 - from);
  const front = z * (1 - from);
  const A2 = [-x, y, back];
  const B2 = [x, y, back];
  const C2 = [x, y, front];
  const D2 = [-x, y, front];
  return {
    body: triangles([D, C, C2, D, C2, D2, B, A, A2, B, A2, B2, ...gables]),
    crown: triangles([D2, C2, F, D2, F, E, B2, A2, E, B2, E, F]),
  };
}

function wedgeGeometry(w: number, h: number, d: number, from = 1): Slopes {
  const x = w / 2;
  const z = d / 2;
  // A tall back at -z sloping down to +z: one tooth of a sawtooth roof.
  const A = [-x, 0, -z];
  const B = [x, 0, -z];
  const C = [x, 0, z];
  const D = [-x, 0, z];
  const E = [-x, h, -z];
  const F = [x, h, -z];
  const walls = [B, A, E, B, E, F, A, D, E, C, B, F];
  if (from >= 1) return { body: triangles([...walls, D, C, F, D, F, E]), crown: null };
  const y = h * from;
  const at = z - d * from;
  const C2 = [x, y, at];
  const D2 = [-x, y, at];
  return {
    body: triangles([...walls, D, C, C2, D, C2, D2]),
    crown: triangles([D2, C2, F, D2, F, E]),
  };
}

function triangles(points: number[][]): BufferGeometry {
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(new Float32Array(points.flat()), 3));
  g.computeVertexNormals();
  return g;
}

function slabGeometry(w: number, h: number, d: number, r: number, curve = 5): BufferGeometry {
  const x = w / 2;
  const z = d / 2;
  const c = Math.max(0.001, Math.min(r, x, z));
  const s = new Shape();
  s.moveTo(-x + c, -z);
  s.lineTo(x - c, -z);
  s.quadraticCurveTo(x, -z, x, -z + c);
  s.lineTo(x, z - c);
  s.quadraticCurveTo(x, z, x - c, z);
  s.lineTo(-x + c, z);
  s.quadraticCurveTo(-x, z, -x, z - c);
  s.lineTo(-x, -z + c);
  s.quadraticCurveTo(-x, -z, -x + c, -z);
  const g = new ExtrudeGeometry(s, { depth: h, bevelEnabled: false, curveSegments: curve });
  // The shape is drawn in x and y and pushed out along z: lay it down so it rises along y.
  g.rotateX(-Math.PI / 2);
  return g;
}

/** The outline of a plate with rounded corners in plan, w by d, as a path or a shape takes it. */
function roundedOutline(s: Path, w: number, d: number, r: number): void {
  const x = w / 2;
  const z = d / 2;
  const c = Math.max(0.001, Math.min(r, x, z));
  s.moveTo(-x + c, -z);
  s.lineTo(x - c, -z);
  s.quadraticCurveTo(x, -z, x, -z + c);
  s.lineTo(x, z - c);
  s.quadraticCurveTo(x, z, x - c, z);
  s.lineTo(-x + c, z);
  s.quadraticCurveTo(-x, z, -x, z - c);
  s.lineTo(-x, -z + c);
  s.quadraticCurveTo(-x, -z, -x + c, -z);
}

/** A rounded plate with its middle cut out, `thick` wide all round: a wall round a yard, a tier of stands. */
function ringGeometry(w: number, h: number, d: number, r: number, thick: number, curve = 5): BufferGeometry {
  const s = new Shape();
  roundedOutline(s, w, d, r);
  const hole = new Path();
  roundedOutline(hole, w - thick * 2, d - thick * 2, Math.max(0.001, r - thick));
  s.holes.push(hole);
  const g = new ExtrudeGeometry(s, { depth: h, bevelEnabled: false, curveSegments: curve });
  g.rotateX(-Math.PI / 2);
  return g;
}

export interface Point3 {
  x: number;
  y: number;
  z: number;
}

function boxCorners(b: Box3): Point3[] {
  const out: Point3[] = [];
  for (const x of [b.min.x, b.max.x])
    for (const y of [b.min.y, b.max.y]) for (const z of [b.min.z, b.max.z]) out.push({ x, y, z });
  return out;
}

/** How finely a tree's ball is cut: sides round it, and rows from top to bottom. */
const CROWN_SIDES = 16;
const CROWN_ROWS = 11;

/** How many times a drift's rim has its corners cut: each doubles its points and rounds it more. */
const DRIFT_CUTS = 3;

/** The attribute that marks what casts no shadow: 1 on every vertex of a piece drawn in `Bag.fine`. */
export const FINE = "fine";

/**
 * The shadow pass's material for a merged geometry: three's own depth material, with every vertex
 * marked `fine` moved out of the picture, so the piece is never drawn into the shadow map.
 */
export function castDepth(): MeshDepthMaterial {
  const material = new MeshDepthMaterial();
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = `attribute float ${FINE};\n${shader.vertexShader.replace(
      "#include <project_vertex>",
      `#include <project_vertex>\n\tif ( ${FINE} > 0.5 ) gl_Position = vec4( 2.0, 2.0, 2.0, 1.0 );`,
    )}`;
  };
  return material;
}

/** A piece with less than this footprint, in square units (a 0.2 by 0.2 post), is thin. */
const THIN_PIECE = 0.04;

export class Bag {
  private parts: BufferGeometry[] = [];
  /**
   * How finely curves are cut: 1 for the ground and the card filler, 2 for the
   * towers, buildings and places, which are looked at up close.
   */
  constructor(private readonly detail: 1 | 2 = 1) {}

  /** How many vertices have been added: a thing's own stretch of the merged geometry is found from this. */
  get vertices(): number {
    return this.triangles * 3;
  }

  /** How many pieces have been added, to find the extent of what was drawn since. */
  get pieces(): number {
    return this.parts.length;
  }

  /**
   * The corners of the boxes round the pieces added since `from` (a count from `pieces`), in world
   * units: what the camera frames when the thing is picked. A thin piece (a mast, a flue, a rod)
   * is left out when anything else was drawn: it is not where the eye finds the building, and a
   * mast at one corner would pull the frame a third higher.
   */
  cornersSince(from: number): Point3[] {
    const all: Point3[] = [];
    const body: Point3[] = [];
    for (let k = from; k < this.parts.length; k++) {
      const part = this.parts[k];
      if (!part) continue;
      // A piece is never changed once added, and a kept one comes round again with its box.
      if (!part.boundingBox) part.computeBoundingBox();
      const b = part.boundingBox;
      if (!b) continue;
      const corners = boxCorners(b);
      all.push(...corners);
      if ((b.max.x - b.min.x) * (b.max.z - b.min.z) >= THIN_PIECE) body.push(...corners);
    }
    return body.length > 0 ? body : all;
  }

  /**
   * The pieces added since `from` (a count from `pieces`), to be added again later with `again`
   * in place of drawing the same thing a second time. They keep the place they were drawn at.
   */
  partsSince(from: number): KeptParts {
    const parts = this.parts.slice(from);
    return { parts, thin: parts.map((part) => this.thinParts.has(part)) };
  }

  /** Add pieces kept by `partsSince`. They are already placed: the frame in hand is not applied. */
  again(kept: KeptParts): void {
    kept.parts.forEach((part, k) => {
      this.triangles += (part.attributes.position?.count ?? 0) / 3;
      this.parts.push(part);
      if (kept.thin[k]) this.thinParts.add(part);
    });
  }

  private round(sides: number): number {
    return this.detail > 1 ? Math.round(sides * 1.8) : sides;
  }

  private frame = new Matrix4();
  private saved: Matrix4[] = [];
  private thin = false;
  private thinParts = new Set<BufferGeometry>();

  /**
   * Draw rods too thin to throw a clean shadow: a scaffold's bars, a crane's jib and cable
   * (decision 469). They are lit and shaded like everything else and cast no shadow themselves.
   * One shadow map covers everything in sight, so close up a texel of it is three pixels, and a
   * bar a twenty-fifth of a cell thick threw a ragged dark band across whatever stood behind it.
   * What is drawn here is marked in the merged geometry (`fine`, read by `castDepth`).
   */
  fine(draw: () => void): void {
    const was = this.thin;
    this.thin = true;
    draw();
    this.thin = was;
  }
  /** A rough count, for the performance notes. */
  triangles = 0;

  /**
   * Draw in a moved and turned frame: `ry` turns about the vertical, and `rx` then tips the frame
   * forwards about its own side (its top towards +z): a sign leaning to the street. `scale` sizes
   * what is drawn in it.
   */
  at(x: number, y: number, z: number, ry: number, draw: () => void, rx = 0, scale = 1): void {
    this.saved.push(this.frame.clone());
    const turn = new Matrix4().makeRotationY(ry);
    if (rx !== 0) turn.multiply(new Matrix4().makeRotationX(rx));
    // Everything drawn in the frame is `scale` times its size, about the frame's own origin.
    if (scale !== 1) turn.multiply(new Matrix4().makeScale(scale, scale, scale));
    this.frame.multiply(turn.setPosition(x, y, z));
    draw();
    this.frame = this.saved.pop() as Matrix4;
  }

  /**
   * A slice of a round cake `h` high: the part of a cylinder from the angle `from`, `sweep` round
   * (radians, measured from +x towards +z), closed on its two cut faces, which a cylinder cut by
   * angle is not. A pie with a slice out of it, and the slice.
   */
  sector(
    x: number,
    y: number,
    z: number,
    r: number,
    h: number,
    from: number,
    sweep: number,
    colour: string,
    sides = 24,
  ): void {
    const steps = Math.max(2, Math.round((sides * sweep) / (Math.PI * 2)));
    const positions: number[] = [];
    const normals: number[] = [];
    const push = (p: number[], n: number[]): void => {
      positions.push(...p);
      normals.push(...n);
    };
    const rim = (a: number, top: boolean): number[] => [Math.cos(a) * r, top ? h : 0, Math.sin(a) * r];
    for (let i = 0; i < steps; i++) {
      const a = from + (sweep * i) / steps;
      const b = from + (sweep * (i + 1)) / steps;
      const na = [Math.cos(a), 0, Math.sin(a)];
      const nb = [Math.cos(b), 0, Math.sin(b)];
      // The top, the bottom, and the wall between them, rounded by its own normals.
      for (const p of [[0, h, 0], rim(b, true), rim(a, true)]) push(p, [0, 1, 0]);
      for (const p of [[0, 0, 0], rim(a, false), rim(b, false)]) push(p, [0, -1, 0]);
      push(rim(a, false), na);
      push(rim(a, true), na);
      push(rim(b, true), nb);
      push(rim(a, false), na);
      push(rim(b, true), nb);
      push(rim(b, false), nb);
    }
    // The two cut faces, each facing out of the slice.
    const cut = (a: number, out: number): void => {
      const n = [Math.sin(a) * out, 0, -Math.cos(a) * out];
      const quad = [[0, 0, 0], rim(a, false), rim(a, true), [0, 0, 0], rim(a, true), [0, h, 0]];
      // As listed the face looks the way the angle grows: right for the far cut, turned for the near one.
      for (const p of out > 0 ? [...quad].reverse() : quad) push(p, n);
    };
    if (sweep < Math.PI * 2 - 1e-6) {
      cut(from, 1);
      cut(from + sweep, -1);
    }
    const g = new BufferGeometry();
    g.setAttribute("position", new BufferAttribute(new Float32Array(positions), 3));
    g.setAttribute("normal", new BufferAttribute(new Float32Array(normals), 3));
    this.add(g, colour, new Matrix4().setPosition(x, y, z));
  }

  /** Any geometry, in one colour, placed by a matrix in the current frame. */
  add(geometry: BufferGeometry, colour: string, local: Matrix4): void {
    const g = geometry.index ? geometry.toNonIndexed() : geometry;
    for (const name of Object.keys(g.attributes)) {
      if (name !== "position" && name !== "normal") g.deleteAttribute(name);
    }
    g.applyMatrix4(new Matrix4().multiplyMatrices(this.frame, local));
    const count = g.attributes.position?.count ?? 0;
    const c = colourOf(colour);
    const data = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      data[i * 3] = c.r;
      data[i * 3 + 1] = c.g;
      data[i * 3 + 2] = c.b;
    }
    g.setAttribute("color", new BufferAttribute(data, 3));
    this.triangles += count / 3;
    this.parts.push(g);
    if (this.thin) this.thinParts.add(g);
  }

  /** A box; with `r` its edges are softened. */
  box(x: number, y: number, z: number, w: number, h: number, d: number, colour: string, r = 0, ry = 0): void {
    const radius = Math.min(r, w / 2, h / 2, d / 2);
    // A soft edge worth seeing gets more than one cut; a hairline bevel stays a single chamfer.
    const cuts = this.detail > 1 && radius >= 0.03 ? 3 : 1;
    const g = radius > 0.004 ? new RoundedBoxGeometry(w, h, d, cuts, radius) : new BoxGeometry(w, h, d);
    this.add(g, colour, new Matrix4().makeRotationY(ry).setPosition(x, y + h / 2, z));
  }

  /**
   * A card on a wall: `ry` turns the wall it hangs on, and `lean` tips the card on that wall, about
   * its own middle. `y` is the bottom it would have hanging straight.
   */
  card(
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    colour: string,
    ry = 0,
    lean = 0,
  ): void {
    const m = new Matrix4()
      .makeRotationY(ry)
      .multiply(new Matrix4().makeRotationZ(lean))
      .setPosition(x, y + h / 2, z);
    this.add(new BoxGeometry(w, h, d), colour, m);
  }

  /** A flat plate with rounded corners in plan: a pavement, a floor, a roof. */
  slab(
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    colour: string,
    corner: number,
  ): void {
    this.add(
      slabGeometry(w, h, d, corner, this.detail > 1 ? 10 : 5),
      colour,
      new Matrix4().setPosition(x, y, z),
    );
  }

  /** A rounded plate with its middle cut out (`ringGeometry`): `thick` is how wide the ring is all round. */
  ring(
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    colour: string,
    corner: number,
    thick: number,
  ): void {
    this.add(
      ringGeometry(w, h, d, corner, thick, this.detail > 1 ? 10 : 5),
      colour,
      new Matrix4().setPosition(x, y, z),
    );
  }

  /** A cylinder or, with `top` different from `r`, a cone or a taper. */
  cyl(x: number, y: number, z: number, r: number, h: number, colour: string, top = r, sides = 10): void {
    this.add(
      new CylinderGeometry(top, r, h, this.round(sides)),
      colour,
      new Matrix4().setPosition(x, y + h / 2, z),
    );
  }

  /** A cylinder lying on its side along x (or z with `ry` a quarter turn). */
  log(x: number, y: number, z: number, r: number, length: number, colour: string, ry = 0, sides = 10): void {
    const m = new Matrix4()
      .makeRotationY(ry)
      .multiply(new Matrix4().makeRotationZ(Math.PI / 2))
      .setPosition(x, y + r, z);
    this.add(new CylinderGeometry(r, r, length, this.round(sides)), colour, m);
  }

  /**
   * A ball. With `cap` its crown is a second colour, down to `cap.angle` from the top (radians)
   * and tipped over by `cap.lean` towards the direction `cap.turn`: what lies on a tree's crown.
   * The two parts share the ball's own curve, so the join shows only as the change of colour.
   */
  ball(
    x: number,
    y: number,
    z: number,
    r: number,
    colour: string,
    squash = 1,
    cap?: { colour: string; angle: number; lean: number; turn: number },
  ): void {
    // A capped ball is a tree's, and a tree is looked at close: it is cut finer than a ball in the
    // ground's plain kit, whose ten sides showed as corners on its outline and on the snow's edge.
    const across = cap ? Math.max(this.round(10), CROWN_SIDES) : this.round(10);
    const down = cap ? Math.max(this.round(7), CROWN_ROWS) : this.round(7);
    const place = new Matrix4().makeScale(1, squash, 1).setPosition(x, y + r * squash, z);
    if (!cap) {
      this.add(new SphereGeometry(r, across, down), colour, place);
      return;
    }
    const tip = new Matrix4().makeRotationY(cap.turn).multiply(new Matrix4().makeRotationZ(cap.lean));
    const local = new Matrix4().multiplyMatrices(place, tip);
    const rows = Math.max(2, Math.round((down * cap.angle) / Math.PI));
    this.add(new SphereGeometry(r, across, rows, 0, Math.PI * 2, 0, cap.angle), cap.colour, local);
    this.add(
      new SphereGeometry(r, across, Math.max(2, down - rows), 0, Math.PI * 2, cap.angle, Math.PI - cap.angle),
      colour,
      local,
    );
  }

  /** The upper half of a ball. A big one (a hill) asks for more `sides`, or its outline shows its corners. */
  dome(
    x: number,
    y: number,
    z: number,
    r: number,
    colour: string,
    squash = 1,
    sides = 14,
    rows = 6,
    /** Its top is a second colour, down to `angle` from the top (radians). */
    crown?: { colour: string; angle: number },
  ): void {
    const local = new Matrix4().makeScale(1, squash, 1).setPosition(x, y, z);
    const from = crown?.angle ?? 0;
    const band = (start: number, angle: number, c: string): void =>
      this.add(
        new SphereGeometry(
          r,
          this.round(sides),
          Math.max(2, Math.round((this.round(rows) * angle) / (Math.PI / 2))),
          0,
          Math.PI * 2,
          start,
          angle,
        ),
        c,
        local,
      );
    if (crown) band(0, from, crown.colour);
    band(from, Math.PI / 2 - from, colour);
  }

  /**
   * A pitched roof: the ridge runs along x, or along z with `alongZ`. With `crown` the upper part
   * of each slope, from `crown.from` of the way up, is a second colour.
   */
  prism(
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    colour: string,
    alongZ = false,
    crown?: { colour: string; from: number },
  ): void {
    const g = alongZ ? prismGeometry(d, h, w, crown?.from) : prismGeometry(w, h, d, crown?.from);
    const local = new Matrix4().makeRotationY(alongZ ? Math.PI / 2 : 0).setPosition(x, y, z);
    this.add(g.body, colour, local);
    if (g.crown && crown) this.add(g.crown, crown.colour, local);
  }

  /**
   * One tooth of a sawtooth roof, or a ramp: high at the back (-z), down to the front. With
   * `crown` the upper part of the slope, from `crown.from` of the way up, is a second colour.
   */
  wedge(
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    colour: string,
    ry = 0,
    crown?: { colour: string; from: number },
  ): void {
    const g = wedgeGeometry(w, h, d, crown?.from);
    const local = new Matrix4().makeRotationY(ry).setPosition(x, y, z);
    this.add(g.body, colour, local);
    if (g.crown && crown) this.add(g.crown, crown.colour, local);
  }

  /**
   * What lies on a flat thing inside its edge: a patch w by d at most, its rim drawn in from the
   * rectangle by `edge` plus up to `ragged` more, differently at each point (`next` gives numbers
   * from 0 to 1, from the caller's own stream), and its corners rounded off. It sits a little
   * above `y`, over a `flat` at the same height.
   */
  drift(
    x: number,
    y: number,
    z: number,
    w: number,
    d: number,
    colour: string,
    edge: number,
    ragged: number,
    next: () => number,
  ): void {
    const hx = w / 2;
    const hz = d / 2;
    let rim: Array<[number, number]> = [];
    // Round the rectangle clockwise from its -x, -z corner; each side ends before the next corner.
    const sides: Array<[number, number, number, number]> = [
      [-hx, -hz, 1, 0],
      [hx, -hz, 0, 1],
      [hx, hz, -1, 0],
      [-hx, hz, 0, -1],
    ];
    for (const [sx, sz, dx, dz] of sides) {
      const length = dx !== 0 ? w : d;
      const steps = Math.max(2, Math.round(length / 0.6));
      for (let i = 0; i < steps; i++) {
        const t = (i / steps) * length;
        // Inwards is a quarter turn from the way the side runs; a corner is drawn in both ways.
        const inset = edge + next() * ragged;
        const px = sx + dx * t - dz * inset + (i === 0 ? dx * inset : 0);
        const pz = sz + dz * t + dx * inset + (i === 0 ? dz * inset : 0);
        rim.push([Math.max(-hx, Math.min(hx, px)), Math.max(-hz, Math.min(hz, pz))]);
      }
    }
    // Cut every corner, three times over (Chaikin's curve): the rim ends as one soft line with no
    // point on it, where the first cut alone left a torn edge.
    for (let pass = 0; pass < DRIFT_CUTS; pass++) {
      const cut: Array<[number, number]> = [];
      for (let i = 0; i < rim.length; i++) {
        const a = rim[i] as [number, number];
        const b = rim[(i + 1) % rim.length] as [number, number];
        cut.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25]);
        cut.push([a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]);
      }
      rim = cut;
    }
    const positions: number[] = [];
    for (let i = 0; i < rim.length; i++) {
      const a = rim[i] as [number, number];
      const b = rim[(i + 1) % rim.length] as [number, number];
      // Wound so the patch faces up.
      positions.push(0, 0, 0, b[0], 0, b[1], a[0], 0, a[1]);
    }
    const g = new BufferGeometry();
    g.setAttribute("position", new BufferAttribute(new Float32Array(positions), 3));
    const normals = new Float32Array(positions.length);
    for (let i = 1; i < normals.length; i += 3) normals[i] = 1;
    g.setAttribute("normal", new BufferAttribute(normals, 3));
    this.add(g, colour, new Matrix4().setPosition(x, y + 0.014, z));
  }

  /**
   * A flat thing with some of its corners rounded, at the height of a `flat`: `radii` for the corners
   * at -x -z, +x -z, +x +z and -x +z, 0 for a square one.
   */
  patch(
    x: number,
    y: number,
    z: number,
    w: number,
    d: number,
    colour: string,
    radii: readonly [number, number, number, number],
  ): void {
    const signs = [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ] as const;
    const rim: Array<[number, number]> = [];
    signs.forEach(([sx, sz], k) => {
      const r = radii[k] as number;
      const steps = r > 0 ? 6 : 0;
      for (let i = 0; i <= steps; i++) {
        // Clockwise from above, a quarter turn at each corner.
        const a = Math.PI + (k * Math.PI) / 2 + (steps > 0 ? ((i / steps) * Math.PI) / 2 : 0);
        rim.push([sx * (w / 2 - r) + Math.cos(a) * r, sz * (d / 2 - r) + Math.sin(a) * r]);
      }
    });
    const positions: number[] = [];
    for (let i = 0; i < rim.length; i++) {
      const a = rim[i] as [number, number];
      const b = rim[(i + 1) % rim.length] as [number, number];
      positions.push(0, 0, 0, b[0], 0, b[1], a[0], 0, a[1]);
    }
    const g = new BufferGeometry();
    g.setAttribute("position", new BufferAttribute(new Float32Array(positions), 3));
    const normals = new Float32Array(positions.length);
    for (let i = 1; i < normals.length; i += 3) normals[i] = 1;
    g.setAttribute("normal", new BufferAttribute(normals, 3));
    this.add(g, colour, new Matrix4().setPosition(x, y + 0.01, z));
  }

  /** A flat mark on the ground or on a roof: it sits a hair above `y` so it never fights the surface under it. */
  flat(x: number, y: number, z: number, w: number, d: number, colour: string, ry = 0): void {
    const g = new BufferGeometry();
    const hx = w / 2;
    const hz = d / 2;
    g.setAttribute(
      "position",
      new BufferAttribute(
        new Float32Array([-hx, 0, -hz, -hx, 0, hz, hx, 0, hz, -hx, 0, -hz, hx, 0, hz, hx, 0, -hz]),
        3,
      ),
    );
    g.setAttribute(
      "normal",
      new BufferAttribute(new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]), 3),
    );
    this.add(g, colour, new Matrix4().makeRotationY(ry).setPosition(x, y + 0.01, z));
  }

  /**
   * A flat upright pane, w wide and h high from y up, facing +z turned by ry: two triangles where a
   * box takes twelve. For lit windows in the night layer, which only ever face outwards.
   */
  pane(x: number, y: number, z: number, w: number, h: number, ry: number, colour: string): void {
    const g = new BufferGeometry();
    const hx = w / 2;
    g.setAttribute(
      "position",
      new BufferAttribute(
        new Float32Array([-hx, 0, 0, hx, 0, 0, hx, h, 0, -hx, 0, 0, hx, h, 0, -hx, h, 0]),
        3,
      ),
    );
    g.setAttribute(
      "normal",
      new BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]), 3),
    );
    this.add(g, colour, new Matrix4().makeRotationY(ry).setPosition(x, y, z));
  }

  /**
   * A pool of light on the ground: bright in the middle, nothing at the rim. Drawn into the night
   * layer, which is added to the picture, so black means no light.
   */
  pool(x: number, y: number, z: number, r: number, colour: string, sides = 20): void {
    const c = colourOf(colour);
    const positions: number[] = [];
    const colours: number[] = [];
    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * Math.PI * 2;
      const b = ((i + 1) / sides) * Math.PI * 2;
      positions.push(0, 0, 0, Math.sin(a) * r, 0, Math.cos(a) * r, Math.sin(b) * r, 0, Math.cos(b) * r);
      colours.push(c.r, c.g, c.b, 0, 0, 0, 0, 0, 0);
    }
    const g = new BufferGeometry();
    g.setAttribute("position", new BufferAttribute(new Float32Array(positions), 3));
    g.setAttribute("normal", new BufferAttribute(new Float32Array(positions.length).fill(0), 3));
    g.applyMatrix4(new Matrix4().multiplyMatrices(this.frame, new Matrix4().setPosition(x, y, z)));
    g.setAttribute("color", new BufferAttribute(new Float32Array(colours), 3));
    this.triangles += sides;
    this.parts.push(g);
  }

  get empty(): boolean {
    return this.parts.length === 0;
  }

  /** Everything added so far as one geometry, or null if nothing was. */
  build(): BufferGeometry | null {
    if (this.parts.length === 0) return null;
    // Only a bag that drew something fine carries the mark: a geometry without it casts whole.
    // A kept piece may carry the mark of an earlier build; every piece has it or none does.
    for (const part of this.parts) {
      if (this.thinParts.size === 0) {
        if (part.attributes[FINE]) part.deleteAttribute(FINE);
        continue;
      }
      const count = part.attributes.position?.count ?? 0;
      const mark = new Uint8Array(count).fill(this.thinParts.has(part) ? 1 : 0);
      part.setAttribute(FINE, new BufferAttribute(mark, 1));
    }
    const merged = mergeGeometries(this.parts, false);
    // A piece is never drawn itself, so this frees nothing a kept piece needs: its numbers stay.
    for (const part of this.parts) part.dispose();
    this.parts = [];
    this.thinParts.clear();
    return merged;
  }
}

/** The two layers every builder draws into: painted surfaces, and things that give light. */
export interface Layers {
  solid: Bag;
  glow: Bag;
  /** Light that only night shows: pools under lamps, windows of houses. Added to the picture. */
  night: Bag;
  /** Aviation lights on cranes and masts, drawn as one mesh that flashes (decision 159). */
  blink: Bag;
}

export function layers(detail: 1 | 2 = 1): Layers {
  return { solid: new Bag(detail), glow: new Bag(detail), night: new Bag(1), blink: new Bag(1) };
}

/** What one stretch of drawing added to a bag (`Bag.partsSince`). */
export interface KeptParts {
  parts: BufferGeometry[];
  /** For each piece, whether it was drawn in `Bag.fine`. */
  thin: boolean[];
}

/** What one thing drew into every layer, kept so it can be added again without drawing it. */
export interface Kept {
  solid: KeptParts;
  glow: KeptParts;
  night: KeptParts;
  blink: KeptParts;
}

const LAYERS = ["solid", "glow", "night", "blink"] as const;

/**
 * Draw into the layers and keep what was drawn. Rounding a box's edges is most of what a tower
 * costs to draw, and a town is drawn again whenever one thing in it changes: a thing that has not
 * changed is added again from what it drew the last time (`drawAgain`).
 */
export function drawKept(L: Layers, draw: () => void): Kept {
  const from = LAYERS.map((name) => L[name].pieces);
  draw();
  const [solid, glow, night, blink] = LAYERS.map((name, k) => L[name].partsSince(from[k] ?? 0));
  return { solid, glow, night, blink } as Kept;
}

/** Add what `drawKept` kept, where it was drawn. */
export function drawAgain(L: Layers, kept: Kept): void {
  for (const name of LAYERS) L[name].again(kept[name]);
}

/** Each thing's drawing as it was last made, with everything it was made from as one string. */
const keptThings = new Map<string, { key: string; kept: Kept; value: unknown }>();

/**
 * Draw a thing, or add again what it drew the last time when `key` is what it was then. `key`
 * must hold everything the drawing is made from, its place and turn included; what `draw` returns
 * is kept with it. A tower's status sign going up or down used to draw the whole town again (about
 * 0.2 s on the owner's town of seven towers, in which the page could not answer): now only the
 * thing that changed is drawn. One drawing is kept for each id, and `keepOnly` lets the rest go.
 */
export function placeKept<T>(L: Layers, id: string, key: string, draw: () => T): T {
  const had = keptThings.get(id);
  if (had?.key === key) {
    drawAgain(L, had.kept);
    return had.value as T;
  }
  let value: T | undefined;
  const kept = drawKept(L, () => {
    value = draw();
  });
  keptThings.set(id, { key, kept, value });
  return value as T;
}

/** Forget every kept drawing but these: the things that stand in the town now. */
export function keepOnly(ids: ReadonlySet<string>): void {
  for (const id of keptThings.keys()) if (!ids.has(id)) keptThings.delete(id);
}

/** Draw into both layers in a moved and turned frame. */
export function place(L: Layers, x: number, y: number, z: number, ry: number, draw: () => void): void {
  L.solid.at(x, y, z, ry, () =>
    L.glow.at(x, y, z, ry, () => L.night.at(x, y, z, ry, () => L.blink.at(x, y, z, ry, draw))),
  );
}
