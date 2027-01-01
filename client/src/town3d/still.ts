import { type PendingTower, towerSites, townScene, type WorldState } from "@agent-city/shared";
import { N8AOPass } from "n8ao";
import {
  AdditiveBlending,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Color,
  CylinderGeometry,
  DirectionalLight,
  HalfFloatType,
  HemisphereLight,
  InstancedMesh,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  NearestFilter,
  NoBlending,
  NoToneMapping,
  Object3D,
  PCFShadowMap,
  PerspectiveCamera,
  Scene,
  ShaderMaterial,
  SphereGeometry,
  Vector3,
  WebGLRenderer,
  WebGLRenderTarget,
} from "three";
import { FullScreenQuad } from "three/addons/postprocessing/Pass.js";
import { type Box, CARD_WIDE, type TownPlaces } from "../townstill";
import { DESK_LAMP, deskGeometry, SCREEN } from "./build-desk";
import { castDepth } from "./kit";
import { C } from "./look";
import {
  buildGroundModel,
  buildThingsModel,
  CORE_LIGHT_HEIGHT,
  coreLights,
  layoutOf,
  PERSON,
  seatsModel,
} from "./model";
import { shadowRadius } from "./shadow";
import {
  fromHex,
  lampOf,
  type Part,
  type Plot,
  paintOf,
  partOf,
  plotAt,
  type Rgb,
  roomOf,
  type Sky,
  toLinear,
  toScreen,
} from "./still-paint";

/**
 * The picture of the town at the left of every page, drawn from the person's own town (decision 574): the whole of it dark,
 * and each building with its lights on in a small picture of its own that lies over the dark one. The viewpoint, the
 * light and the paint are those the owner picked. It is drawn beside the page, a tile at a time, and thrown away with
 * everything it needed.
 */
export interface StillWork {
  state: WorldState;
  pending: PendingTower[];
  /** 1 for the full picture, 0.5 for the one a window this size can show. */
  scale: number;
}
export interface StillMade {
  places: TownPlaces;
  /** `city-day`, `lit-groq-night` and so on, and each once more for the menu's card: `card-city-day`. */
  pictures: Record<string, Blob>;
  ms: number;
}

/** The picture's own size and, on the look it was cut from, where it starts. */
const SIZE = [3024, 5986] as const;
const FULL = [3850, 3025] as const;
const FROM = [385, 110 - 1900] as const;
const AZ = (127 * Math.PI) / 180;
const LOOK = { x: -0.6, y: 1.2, z: -1.6, az: AZ, el: 0.77, dist: 130, fov: 6.2 };
/** Two columns and five rows, each lying a little over the next: the seams are blended away. */
const TILE = { w: 1632, h: 1522, stepX: 1392, stepY: 1282, rows: 5 };
const AT_ONCE = 2;

interface Light {
  sun: { az: number; el: number; power: number };
  hemi: { power: number; sky: string; ground: string };
  fill: { az: number; el: number; power: number };
  ground: string;
  bloom: number;
  glow: number;
}
const LIGHT: Record<Sky, Light> = {
  day: {
    sun: { az: AZ - 0.95, el: 0.8, power: 2.35 },
    hemi: { power: 1.3, sky: "#ffffff", ground: "#c4c4c4" },
    fill: { az: AZ + 1.2, el: 0.35, power: 0.35 },
    ground: "#d8d8d8",
    bloom: 0.08,
    glow: 0,
  },
  night: {
    sun: { az: AZ - 2.0, el: 0.85, power: 0.33 },
    hemi: { power: 0.4, sky: "#a4a4a4", ground: "#5a5a5a" },
    fill: { az: AZ + 0.4, el: 0.4, power: 0.1 },
    ground: "#141414",
    bloom: 0.5,
    glow: 1,
  },
};

const VERT = "varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }";
const BRIGHT = `uniform sampler2D tIn; varying vec2 vUv;
void main(){ vec4 c = texture2D(tIn, vUv); vec3 rgb = min(c.rgb, vec3(8.0)); float l = dot(rgb, vec3(0.2126, 0.7152, 0.0722)); gl_FragColor = vec4(rgb * smoothstep(1.0, 1.2, l), 1.0); }`;
const FINAL = `uniform sampler2D tIn; uniform sampler2D tBright; uniform int ss; uniform float bloom; varying vec2 vUv;
vec4 cubic(float v){ vec4 n = vec4(1.0,2.0,3.0,4.0) - v; vec4 s = n*n*n; float x=s.x; float y=s.y-4.0*s.x; float z=s.z-4.0*s.y+6.0*s.x; float w=6.0-x-y-z; return vec4(x,y,z,w)*(1.0/6.0); }
vec3 bic(vec2 uv, float lod){
  vec2 size = vec2(textureSize(tBright, int(lod))); vec2 inv = 1.0/size; vec2 tc = uv*size-0.5; vec2 f = fract(tc); tc -= f;
  vec4 xc = cubic(f.x); vec4 yc = cubic(f.y); vec4 c = tc.xxyy + vec2(-0.5,1.5).xyxy; vec4 s = vec4(xc.xz+xc.yw, yc.xz+yc.yw);
  vec4 o = c + vec4(xc.yw, yc.yw)/s; o *= inv.xxyy; float sx = s.x/(s.x+s.y); float sy = s.z/(s.z+s.w);
  return mix(mix(textureLod(tBright,o.yw,lod).rgb, textureLod(tBright,o.xw,lod).rgb, sx), mix(textureLod(tBright,o.yz,lod).rgb, textureLod(tBright,o.xz,lod).rgb, sx), sy);
}
vec3 neutral(vec3 color){
  float x = min(color.r, min(color.g, color.b)); float offset = x < 0.08 ? x - 6.25*x*x : 0.04; color -= offset;
  float peak = max(color.r, max(color.g, color.b)); if (peak < 0.76) return color; float d = 0.24; float np = 1.0 - d*d/(peak + d - 0.76);
  color *= np/peak; float g = 1.0 - 1.0/(0.15*(peak-np)+1.0); return mix(color, vec3(np), g);
}
vec3 enc(vec3 c){ c = clamp(c,0.0,1.0); return mix(c*12.92, 1.055*pow(c, vec3(1.0/2.4))-0.055, step(0.0031308, c)); }
void main(){
  ivec2 base = ivec2(gl_FragCoord.xy) * ss;
  vec3 glow = bic(vUv,1.0)*0.30 + bic(vUv,2.0)*0.26 + bic(vUv,3.0)*0.2 + bic(vUv,4.0)*0.14 + bic(vUv,5.0)*0.1; glow *= bloom;
  vec3 sum = vec3(0.0);
  for (int j = 0; j < ss; j++) for (int i = 0; i < ss; i++) sum += enc(neutral(texelFetch(tIn, base + ivec2(i, j), 0).rgb + glow));
  gl_FragColor = vec4(sum / float(ss * ss), 1.0);
}`;
const AVERAGE = `uniform sampler2D tIn; uniform int ss; varying vec2 vUv;
void main(){ ivec2 b = ivec2(gl_FragCoord.xy) * ss; vec3 t = vec3(0.0); for (int j = 0; j < ss; j++) for (int i = 0; i < ss; i++) t += texelFetch(tIn, b + ivec2(i, j), 0).rgb; gl_FragColor = vec4(t / float(ss * ss), 1.0); }`;

/** Lets the browser draw a frame and answer between two tiles: the graphics card is shared. */
const breathe = (): Promise<void> => new Promise((go) => setTimeout(go, 12));

/** The same geometry with other colours; what `keep` turns down is left out. */
function repaint(
  g: BufferGeometry,
  colour: (at: number, tower: Plot | null, c: Rgb) => Rgb | null,
  plots: readonly Plot[],
): BufferGeometry {
  const pos = g.getAttribute("position");
  const col = g.getAttribute("color");
  const n = pos.count;
  const out = new Float32Array(n * 3);
  const index: number[] = [];
  let dropped = false;
  for (let i = 0; i < n; i += 3) {
    const tower = plotAt(
      plots,
      (pos.getX(i) + pos.getX(i + 1) + pos.getX(i + 2)) / 3,
      (pos.getZ(i) + pos.getZ(i + 1) + pos.getZ(i + 2)) / 3,
    );
    let whole = true;
    for (let v = i; v < i + 3; v++) {
      const c = colour(v, tower, [col.getX(v), col.getY(v), col.getZ(v)]);
      if (c) out.set(c, v * 3);
      else whole = false;
    }
    if (whole) index.push(i, i + 1, i + 2);
    else dropped = true;
  }
  const next = new BufferGeometry();
  for (const [name, attribute] of Object.entries(g.attributes))
    if (name !== "color") next.setAttribute(name, attribute);
  next.setAttribute("color", new BufferAttribute(out, 3));
  if (dropped) next.setIndex(index);
  return next;
}

/** The town's shapes, made once; each picture paints them. */
function modelOf(work: StillWork) {
  const { state } = work;
  const layout = layoutOf(state);
  if (!layout) return null;
  const sites = towerSites(state, work.pending, layout);
  const flat = (g: BufferGeometry | null): BufferGeometry | null => (g?.index ? g.toNonIndexed() : g);
  const ground = buildGroundModel(state, layout, sites);
  const things = buildThingsModel(state, layout, sites);
  const seats = seatsModel(townScene(state), things.towers);
  const plots: Plot[] = things.towers.map((t) => ({
    id: t.spec.towerId,
    x: t.x,
    z: t.z,
    colour: t.spec.colour,
  }));
  return {
    plots,
    tops: new Map(things.towers.map((t) => [t.spec.towerId, t.top])),
    open: things.towers.filter((t) => !t.spec.buildingSite).map((t) => t.spec.towerId),
    seats,
    cores: coreLights(things.towers),
    layers: [
      { solid: flat(ground.solid), glow: flat(ground.glow), night: flat(ground.night), things: false },
      { solid: flat(things.solid), glow: flat(things.glow), night: flat(things.night), things: true },
    ],
  };
}
type Model = NonNullable<ReturnType<typeof modelOf>>;

const unit = {
  desks: deskGeometry(),
  bodies: new CylinderGeometry(0.04, 0.056, 0.15, 14),
  heads: new SphereGeometry(0.05, 16, 11),
  hats: new SphereGeometry(0.053, 16, 6, 0, Math.PI * 2, 0, Math.PI / 2),
  shades: new CylinderGeometry(DESK_LAMP.top, DESK_LAMP.r, DESK_LAMP.h, 10),
  box: new BoxGeometry(1, 1, 1),
};

/** Everything that stands in the town, painted for one sky with these lights on. */
function dress(model: Model, sky: Sky, lit: readonly string[]): { scene: Scene; done: () => void } {
  const scene = new Scene();
  const light = LIGHT[sky];
  const made: Array<{ dispose(): void }> = [];
  const own = <T extends { dispose(): void }>(thing: T): T => {
    made.push(thing);
    return thing;
  };
  const isLit = (id: string | undefined): boolean => id !== undefined && lit.includes(id);
  for (const layer of model.layers) {
    if (layer.solid) {
      const pos = layer.solid.getAttribute("position");
      const nor = layer.solid.getAttribute("normal");
      const memo = new Map<string, Rgb>();
      const g = own(
        repaint(
          layer.solid,
          (v, tower, c) => {
            const on = layer.things ? tower : null;
            // The shaded top of an unlit building's lower floors, by day.
            const under =
              sky === "day" &&
              on !== null &&
              on.id !== "mock" &&
              !isLit(on.id) &&
              nor.getY(v) > 0.9 &&
              pos.getY(v) > 0.7 &&
              pos.getY(v) < 2.2;
            const key = `${on?.id}${under}${c[0].toFixed(3)},${c[1].toFixed(3)},${c[2].toFixed(3)}`;
            let painted = memo.get(key);
            if (!painted) {
              const seen = paintOf([toScreen(c[0]), toScreen(c[1]), toScreen(c[2])], on, isLit(on?.id), sky);
              painted = seen.map((x) => toLinear(Math.max(0, under ? x * 0.8 : x))) as Rgb;
              memo.set(key, painted);
            }
            return painted;
          },
          model.plots,
        ),
      );
      const mesh = new Mesh(g, own(new MeshStandardMaterial({ vertexColors: true, roughness: 0.92 })));
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.customDepthMaterial = own(castDepth());
      scene.add(mesh);
    }
    if (layer.glow) {
      // A door's light belongs to its building: out with the rest of its lights.
      const g = own(
        repaint(layer.glow, (_v, tower, c) => (tower && !isLit(tower.id) ? null : lampOf(c)), model.plots),
      );
      scene.add(
        new Mesh(
          g,
          own(
            new MeshBasicMaterial({
              vertexColors: true,
              toneMapped: false,
              transparent: true,
              depthWrite: false,
              opacity: 0.14 + 0.86 * light.glow,
              color: new Color().setScalar(1 + light.glow * 0.9),
            }),
          ),
        ),
      );
    }
    // Rooms are lit by day too; the street's own lamps only after dark.
    if (layer.night && (layer.things || sky === "night")) {
      const g = own(
        repaint(
          layer.night,
          (_v, tower, c) => (layer.things ? roomOf(c[0], isLit(tower?.id), tower !== null, sky) : lampOf(c)),
          model.plots,
        ),
      );
      const mesh = new Mesh(
        g,
        own(
          new MeshBasicMaterial({
            vertexColors: true,
            toneMapped: false,
            transparent: true,
            depthWrite: false,
            blending: AdditiveBlending,
            polygonOffset: true,
            polygonOffsetFactor: -2,
          }),
        ),
      );
      mesh.renderOrder = 2;
      scene.add(mesh);
    }
  }
  const o = new Object3D();
  const many = (
    part: Part,
    count: number,
    put: (i: number) => { tower: string; colour: Rgb },
    shape: BufferGeometry,
    basic = false,
  ): void => {
    if (count === 0) return;
    const material = own(
      basic
        ? new MeshBasicMaterial({ toneMapped: false })
        : new MeshStandardMaterial({
            roughness: 0.9,
            vertexColors: part === "desks",
            color: part === "heads" ? C.skin : "#ffffff",
          }),
    );
    const mesh = own(new InstancedMesh(shape, material, count));
    const colour = new Color();
    for (let i = 0; i < count; i++) {
      const { tower, colour: c } = put(i);
      o.updateMatrix();
      mesh.setMatrixAt(i, o.matrix);
      mesh.setColorAt(i, colour.setRGB(...partOf(part, c, isLit(tower), sky)));
    }
    mesh.frustumCulled = false;
    mesh.castShadow = part === "desks" || part === "bodies";
    mesh.receiveShadow = part === "desks";
    scene.add(mesh);
  };
  const white: Rgb = [1, 1, 1];
  const linear = (hex: string): Rgb => fromHex(hex).map(toLinear) as Rgb;
  const atDesk =
    (dx: number, dy: number, dz: number, colour: (i: number) => Rgb, size: Rgb = white) =>
    (i: number) => {
      const seat = model.seats[i];
      if (!seat) return { tower: "", colour: white };
      const c = Math.cos(seat.ry);
      const s = Math.sin(seat.ry);
      o.position.set(seat.x + dx * c + dz * s, seat.y + dy, seat.z - dx * s + dz * c);
      o.rotation.set(0, seat.ry, 0);
      o.scale.set(...size);
      return { tower: seat.towerId, colour: colour(i) };
    };
  const n = model.seats.length;
  const coat = (i: number): Rgb => linear(model.seats[i]?.body ?? "#888888");
  const hat = (i: number): Rgb => linear(model.seats[i]?.hat ?? "#888888");
  many(
    "desks",
    n,
    atDesk(0, 0, 0, () => white),
    unit.desks,
  );
  many("bodies", n, atDesk(0, 0.075, -PERSON.back, coat), unit.bodies);
  many(
    "heads",
    n,
    atDesk(0, 0.19, -PERSON.back, () => white),
    unit.heads,
  );
  many("hats", n, atDesk(0, 0.2, -PERSON.back, hat), unit.hats);
  many(
    "lamps",
    n,
    atDesk(SCREEN.x, SCREEN.y, SCREEN.z, () => white, [SCREEN.w, SCREEN.h, SCREEN.d]),
    unit.box,
    true,
  );
  many(
    "shades",
    n,
    atDesk(DESK_LAMP.x, DESK_LAMP.y, DESK_LAMP.z, () => linear(sky === "night" ? C.light : "#d9cdb4")),
    unit.shades,
    true,
  );
  many(
    "cores",
    model.cores.length,
    (i) => {
      const core = model.cores[i];
      if (!core) return { tower: "", colour: white };
      o.position.set(core.x, core.y + CORE_LIGHT_HEIGHT / 2, core.z);
      o.rotation.set(0, core.ry, 0);
      o.scale.set(core.w, CORE_LIGHT_HEIGHT, core.d);
      return { tower: core.towerId, colour: white };
    },
    unit.box,
    true,
  );
  scene.background = new Color(light.ground);
  return {
    scene,
    done: () => {
      for (const thing of made) thing.dispose();
    },
  };
}

/** Which dots are one building's (red) and which another's (green): its lights are cut out by its own exact shape. */
function outlines(model: Model, id: string): { scene: Scene; done: () => void } {
  const scene = new Scene();
  const made: Array<{ dispose(): void }> = [];
  for (const layer of model.layers) {
    if (!layer.solid) continue;
    const pos = layer.solid.getAttribute("position");
    const g = repaint(
      layer.solid,
      (v, tower) => {
        const first = v - (v % 3);
        // The paving under a building is the town's.
        const low = Math.max(pos.getY(first), pos.getY(first + 1), pos.getY(first + 2)) < 0.125;
        if (!layer.things || !tower || low) return [0, 0, 0];
        return tower.id === id ? [1, 0, 0] : [0, 1, 0];
      },
      model.plots,
    );
    const m = new MeshBasicMaterial({ vertexColors: true, toneMapped: false });
    made.push(g, m);
    scene.add(new Mesh(g, m));
  }
  scene.background = new Color(0, 0, 0);
  return {
    scene,
    done: () => {
      for (const thing of made) thing.dispose();
    },
  };
}

interface Piece {
  x: number;
  y: number;
  w: number;
  h: number;
  /** Rows from the top, three bytes a dot. */
  px: Uint8Array;
}

class Studio {
  private readonly gl: WebGLRenderer;
  private readonly cam = new PerspectiveCamera(LOOK.fov, FULL[0] / FULL[1], 60, 240);
  private readonly sun = new DirectionalLight("#ffffff");
  private readonly fill = new DirectionalLight("#ffffff");
  private readonly hemi = new HemisphereLight();
  private sized: { w: number; h: number; ao: N8AOPass; targets: WebGLRenderTarget[] } | null = null;
  private readonly bright = new ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: BRIGHT,
    uniforms: { tIn: { value: null } },
    blending: NoBlending,
    depthTest: false,
  });
  private readonly final = new ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: FINAL,
    uniforms: { tIn: { value: null }, tBright: { value: null }, ss: { value: AT_ONCE }, bloom: { value: 0 } },
    blending: NoBlending,
    depthTest: false,
  });
  private readonly average = new ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: AVERAGE,
    uniforms: { tIn: { value: null }, ss: { value: AT_ONCE } },
    blending: NoBlending,
    depthTest: false,
  });

  constructor(private readonly scale: number) {
    this.gl = new WebGLRenderer({ canvas: new OffscreenCanvas(8, 8), powerPreference: "low-power" });
    this.gl.toneMapping = NoToneMapping;
    this.gl.shadowMap.enabled = true;
    this.gl.shadowMap.type = PCFShadowMap;
    this.gl.setClearColor(0x000000, 0);
    const flat = Math.cos(LOOK.el) * LOOK.dist;
    this.cam.position.set(
      LOOK.x + Math.sin(LOOK.az) * flat,
      LOOK.y + Math.sin(LOOK.el) * LOOK.dist,
      LOOK.z + Math.cos(LOOK.az) * flat,
    );
    this.cam.lookAt(LOOK.x, LOOK.y, LOOK.z);
    this.cam.updateMatrixWorld(true);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(4096, 4096);
    this.sun.shadow.bias = -0.0003;
    this.sun.shadow.normalBias = 0.02;
    Object.assign(this.sun.shadow.camera, {
      left: -9.5,
      right: 9.5,
      top: 9.5,
      bottom: -9.5,
      near: 1,
      far: 140,
    });
    this.sun.shadow.camera.updateProjectionMatrix();
  }

  /** A point of the world on the whole picture, in its full pixels. */
  spot(x: number, y: number, z: number): [number, number] {
    this.cam.clearViewOffset();
    const v = new Vector3(x, y, z).project(this.cam);
    return [((v.x + 1) / 2) * FULL[0] - FROM[0], ((1 - v.y) / 2) * FULL[1] - FROM[1]];
  }

  /** The spot of ground under a dot of the picture. */
  private under(px: number, py: number): { x: number; z: number } {
    const o = this.spot(0, 0, 0);
    const x = this.spot(1, 0, 0);
    const z = this.spot(0, 0, 1);
    const [a, b, c, d] = [x[0] - o[0], z[0] - o[0], x[1] - o[1], z[1] - o[1]];
    const [u, v, all] = [px - o[0], py - o[1], a * d - b * c];
    return { x: (u * d - b * v) / all, z: (a * v - u * c) / all };
  }

  private frame(at: Omit<Piece, "px">): void {
    const k = this.scale;
    this.cam.setViewOffset(FULL[0] * k, FULL[1] * k, FROM[0] * k + at.x, FROM[1] * k + at.y, at.w, at.h);
    this.cam.updateProjectionMatrix();
  }

  private read(target: WebGLRenderTarget, w: number, h: number): Uint8Array {
    const raw = new Uint8Array(w * h * 4);
    this.gl.readRenderTargetPixels(target, 0, 0, w, h, raw);
    const px = new Uint8Array(w * h * 3);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const from = ((h - 1 - y) * w + x) * 4;
        const to = (y * w + x) * 3;
        px[to] = raw[from] as number;
        px[to + 1] = raw[from + 1] as number;
        px[to + 2] = raw[from + 2] as number;
      }
    return px;
  }

  private room(w: number, h: number) {
    if (this.sized?.w === w && this.sized.h === h) return this.sized;
    this.forget();
    const [W, H] = [w * AT_ONCE, h * AT_ONCE];
    const ao = new N8AOPass(new Scene(), this.cam, W, H);
    ao.autoDetectTransparency = false;
    Object.assign(ao.configuration, {
      transparencyAware: false,
      halfRes: true,
      gammaCorrection: false,
      aoRadius: 0.7,
      distanceFalloff: 0.6,
      intensity: 2,
      color: new Color("#101010"),
    });
    ao.setQualityMode("High");
    const half = { type: HalfFloatType, depthBuffer: false } as const;
    this.sized = {
      w,
      h,
      ao,
      targets: [
        new WebGLRenderTarget(W, H, { ...half, minFilter: LinearFilter, magFilter: LinearFilter }),
        new WebGLRenderTarget(w, h, {
          ...half,
          generateMipmaps: true,
          minFilter: LinearMipmapLinearFilter,
          magFilter: LinearFilter,
        }),
        new WebGLRenderTarget(w, h, { depthBuffer: false }),
      ],
    };
    return this.sized;
  }

  /** A piece of the picture in this sky's light. */
  shoot(scene: Scene, sky: Sky, at: Omit<Piece, "px">): Piece {
    const { ao, targets } = this.room(at.w, at.h);
    const [lit, bright, out] = targets as [WebGLRenderTarget, WebGLRenderTarget, WebGLRenderTarget];
    const light = LIGHT[sky];
    const k = this.scale;
    const mid = this.under((at.x + at.w / 2) / k, (at.y + at.h / 2 + 40 * k) / k);
    const aim = (lamp: DirectionalLight, from: { az: number; el: number; power: number }): void => {
      lamp.intensity = from.power;
      lamp.target.position.set(mid.x, 0, mid.z);
      lamp.position
        .set(Math.sin(from.az) * Math.cos(from.el), Math.sin(from.el), Math.cos(from.az) * Math.cos(from.el))
        .multiplyScalar(60)
        .add(lamp.target.position);
    };
    aim(this.sun, light.sun);
    aim(this.fill, light.fill);
    this.sun.shadow.radius = shadowRadius(Math.sin(light.sun.el));
    this.hemi.intensity = light.hemi.power;
    this.hemi.color.set(light.hemi.sky);
    this.hemi.groundColor.set(light.hemi.ground);
    scene.add(this.sun, this.sun.target, this.fill, this.fill.target, this.hemi);
    this.frame(at);
    ao.scene = scene;
    ao.render(this.gl, lit, null, 0, false);
    const pass = new FullScreenQuad(this.bright);
    (this.bright.uniforms.tIn as { value: unknown }).value = lit.texture;
    this.gl.setRenderTarget(bright);
    pass.render(this.gl);
    pass.material = this.final;
    Object.assign(this.final.uniforms.tIn as object, { value: lit.texture });
    Object.assign(this.final.uniforms.tBright as object, { value: bright.texture });
    Object.assign(this.final.uniforms.bloom as object, { value: light.bloom });
    this.gl.setRenderTarget(out);
    pass.render(this.gl);
    pass.dispose();
    this.gl.setRenderTarget(null);
    return { ...at, px: this.read(out, at.w, at.h) };
  }

  /** Flat colours, averaged over the same samples the picture is. */
  shape(scene: Scene, at: Omit<Piece, "px">): Piece {
    const flat = new WebGLRenderTarget(at.w * AT_ONCE, at.h * AT_ONCE, {
      minFilter: NearestFilter,
      magFilter: NearestFilter,
    });
    const out = new WebGLRenderTarget(at.w, at.h, { depthBuffer: false });
    this.frame(at);
    this.gl.setRenderTarget(flat);
    this.gl.clear();
    this.gl.render(scene, this.cam);
    const pass = new FullScreenQuad(this.average);
    (this.average.uniforms.tIn as { value: unknown }).value = flat.texture;
    this.gl.setRenderTarget(out);
    pass.render(this.gl);
    pass.dispose();
    this.gl.setRenderTarget(null);
    const px = this.read(out, at.w, at.h);
    flat.dispose();
    out.dispose();
    return { ...at, px };
  }

  private forget(): void {
    this.sized?.ao.dispose();
    for (const t of this.sized?.targets ?? []) t.dispose();
    this.sized = null;
  }

  close(): void {
    this.forget();
    for (const m of [this.bright, this.final, this.average]) m.dispose();
    this.sun.dispose();
    this.gl.dispose();
    this.gl.forceContextLoss();
  }
}

const toBlob = (
  rgba: Uint8ClampedArray<ArrayBuffer>,
  w: number,
  h: number,
  quality: number,
): Promise<Blob> => {
  const canvas = new OffscreenCanvas(w, h);
  canvas.getContext("2d")?.putImageData(new ImageData(rgba, w, h), 0, 0);
  return canvas.convertToBlob({ type: "image/webp", quality });
};

/**
 * The same picture as small as the menu's card shows it (`CARD_WIDE`). The card took the whole one, 18 million dots, and
 * unpacking it held every first look at a page for 0.13 s (decision 660).
 */
async function forCard(blob: Blob, share: number): Promise<Blob> {
  const whole = await createImageBitmap(blob);
  const [w, h] = [
    Math.max(1, Math.round(whole.width * share)),
    Math.max(1, Math.round(whole.height * share)),
  ];
  const small = await createImageBitmap(whole, { resizeWidth: w, resizeHeight: h, resizeQuality: "high" });
  whole.close();
  const canvas = new OffscreenCanvas(w, h);
  canvas.getContext("2d")?.drawImage(small, 0, 0);
  small.close();
  return canvas.convertToBlob({ type: "image/webp", quality: 0.92 });
}

/** The greatest of a dot and its neighbours, twice: a cut a hair outside the building's own edge. */
function grown(f: Float32Array, w: number, h: number): Float32Array {
  let a = f;
  for (let n = 0; n < 2; n++) {
    const o = new Float32Array(a);
    for (let y = 1; y < h - 1; y++)
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        o[i] = Math.max(
          a[i] as number,
          a[i - 1] as number,
          a[i + 1] as number,
          a[i - w] as number,
          a[i + w] as number,
        );
      }
    a = o;
  }
  return a;
}

/** A box blur, along the rows and then down them. */
function blurred(f: Float32Array, w: number, h: number, r: number): Float32Array {
  const along = (
    from: Float32Array,
    lines: number,
    length: number,
    step: number,
    line: number,
  ): Float32Array => {
    const o = new Float32Array(from.length);
    for (let l = 0; l < lines; l++) {
      const at = (i: number): number =>
        from[l * line + Math.min(length - 1, Math.max(0, i)) * step] as number;
      let s = 0;
      for (let i = -r; i <= r; i++) s += at(i);
      for (let i = 0; i < length; i++) {
        o[l * line + i * step] = s / (2 * r + 1);
        s += at(i + r + 1) - at(i - r);
      }
    }
    return o;
  };
  return along(along(f, h, w, 1, w), w, h, w, 1);
}

/**
 * One building's lights as a picture that lies over the dark town: the building itself wholly, and round it, as far as
 * its glow goes, less and less; nothing of it on a building that stands in front.
 */
export function lightsOver(
  dark: Piece,
  lit: Piece,
  shape: Piece,
  scale: number,
): { rgba: Uint8ClampedArray<ArrayBuffer>; box: [number, number, number, number] } {
  const { w, h } = dark;
  const own = new Float32Array(w * h);
  for (let i = 0; i < own.length; i++) own[i] = (shape.px[i * 3] as number) / 255;
  const edge = grown(own, w, h);
  const reach = Math.max(2, Math.round(16 * scale));
  const halo = blurred(blurred(edge, w, h, reach), w, h, reach);
  const rgba = new Uint8ClampedArray(w * h * 4);
  const box: [number, number, number, number] = [w, h, 0, 0];
  for (let i = 0; i < own.length; i++) {
    const others = (shape.px[i * 3 + 1] as number) / 255;
    const mine = own[i] as number;
    if (mine > 0.5) {
      const x = i % w;
      const y = (i / w) | 0;
      box[0] = Math.min(box[0], x);
      box[1] = Math.min(box[1], y);
      box[2] = Math.max(box[2], x);
      box[3] = Math.max(box[3], y);
    }
    let a = Math.max(
      Math.min(edge[i] as number, Math.max(0, 1 - others)),
      others > 0 ? 0 : Math.min(1, (halo[i] as number) * 1.6),
    );
    if (mine > 0 && others === 0) a = 1;
    const d = [0, 1, 2].map((k) => (lit.px[i * 3 + k] as number) - (dark.px[i * 3 + k] as number));
    if (mine === 0 && a < 0.6 && d.every((v) => v === 0)) a = Math.min(a, halo[i] as number);
    const alpha = a < 0.012 ? 0 : Math.round(a * 255);
    if (alpha === 0) continue;
    for (let k = 0; k < 3; k++)
      rgba[i * 4 + k] = (dark.px[i * 3 + k] as number) + ((d[k] as number) * 255) / alpha;
    rgba[i * 4 + 3] = alpha;
  }
  return { rgba, box };
}

/** Draws the whole set for this town. Null where there is no town to draw. */
export async function drawStill(work: StillWork): Promise<StillMade | null> {
  const began = performance.now();
  const model = modelOf(work);
  if (!model) return null;
  const k = work.scale;
  const studio = new Studio(k);
  const pictures: Record<string, Blob> = {};
  const towers: Record<string, { lit: [number, number, number, number]; box: Box }> = {};
  const [W, H] = [Math.round(SIZE[0] * k), Math.round(SIZE[1] * k)];
  const tile = {
    w: Math.round(TILE.w * k),
    h: Math.round(TILE.h * k),
    dx: Math.round(TILE.stepX * k),
    dy: Math.round(TILE.stepY * k),
  };
  // The top row begins above the picture: the tiles stand where the first ones stood.
  const top = Math.round((1900 - 2 * TILE.stepY) * k);
  try {
    const windows = model.open.flatMap((id) => {
      const plot = model.plots.find((p) => p.id === id);
      if (!plot) return [];
      const high = model.tops.get(id) ?? 3;
      const corners = [-1.56, 1.56].flatMap((dx) =>
        [-1.56, 1.56].flatMap((dz) => [0, high + 0.4].map((y) => studio.spot(plot.x + dx, y, plot.z + dz))),
      );
      const xs = corners.map((c) => c[0] * k);
      const ys = corners.map((c) => c[1] * k);
      const room = 90 * k;
      const x = Math.max(0, Math.floor(Math.min(...xs) - room));
      const y = Math.max(0, Math.floor(Math.min(...ys) - room));
      const w = Math.min(W, Math.ceil(Math.max(...xs) + room)) - x;
      const h = Math.min(H, Math.ceil(Math.max(...ys) + room)) - y;
      return w > 8 && h > 8 ? [{ id, at: { x, y, w, h } }] : [];
    });
    // One size for them all, so the card's buffers are made once.
    const wide = Math.max(8, ...windows.map((v) => v.at.w));
    const tall = Math.max(8, ...windows.map((v) => v.at.h));
    for (const v of windows) {
      v.at.x = Math.min(v.at.x, W - wide);
      v.at.y = Math.min(v.at.y, H - tall);
      v.at.w = wide;
      v.at.h = tall;
    }
    const shapes = new Map<string, Piece>();
    for (const v of windows) {
      const cut = outlines(model, v.id);
      shapes.set(v.id, studio.shape(cut.scene, v.at));
      cut.done();
      await breathe();
    }
    for (const sky of ["night", "day"] as const) {
      const dark = dress(model, sky, []);
      const whole = new Uint8ClampedArray(W * H * 4);
      for (let row = 0; row < TILE.rows; row++)
        for (let col = 0; col < 2; col++) {
          const at = { x: col * tile.dx, y: top + row * tile.dy, w: tile.w, h: tile.h };
          const piece = studio.shoot(dark.scene, sky, at);
          const [overX, overY] = [tile.w - tile.dx, tile.h - tile.dy];
          for (let y = 0; y < at.h; y++) {
            const Y = at.y + y;
            if (Y < 0 || Y >= H) continue;
            const down = row > 0 && y < overY ? (y + 0.5) / overY : 1;
            for (let x = 0; x < at.w; x++) {
              const X = at.x + x;
              if (X >= W) break;
              const across = col > 0 && x < overX ? (x + 0.5) / overX : 1;
              const to = (Y * W + X) * 4;
              const from = (y * at.w + x) * 3;
              // The corner where four meet: the second of a row is laid on what both rows left there.
              const share = Math.min(down, 1) * across;
              for (let c = 0; c < 3; c++)
                whole[to + c] =
                  (whole[to + c] as number) * (1 - share) + (piece.px[from + c] as number) * share;
              whole[to + 3] = 255;
            }
          }
          await breathe();
        }
      pictures[`city-${sky}`] = await toBlob(whole, W, H, 0.88);
      const windowsDark = new Map<string, Piece>();
      for (const v of windows) {
        windowsDark.set(v.id, studio.shoot(dark.scene, sky, v.at));
        await breathe();
      }
      dark.done();
      for (const v of windows) {
        const on = dress(model, sky, [v.id]);
        const lit = studio.shoot(on.scene, sky, v.at);
        on.done();
        const shape = shapes.get(v.id);
        const off = windowsDark.get(v.id);
        if (!shape || !off) continue;
        const { rgba, box } = lightsOver(off, lit, shape, k);
        pictures[`lit-${v.id}-${sky}`] = await toBlob(rgba, v.at.w, v.at.h, 0.92);
        const { x, y, w, h } = v.at;
        const room = 24;
        towers[v.id] = {
          lit: [(x / W) * 100, (y / H) * 100, (w / W) * 100, (h / H) * 100],
          box: [
            (x + box[0]) / k - room,
            (y + box[1]) / k - room,
            (x + box[2]) / k + room,
            (y + box[3]) / k + room,
          ],
        };
        await breathe();
      }
    }
  } finally {
    studio.close();
  }
  for (const [name, blob] of Object.entries(pictures)) {
    pictures[`card-${name}`] = await forCard(blob, CARD_WIDE / W);
    await breathe();
  }
  return { places: { size: SIZE, towers }, pictures, ms: Math.round(performance.now() - began) };
}
