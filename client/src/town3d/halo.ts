import { BlendFunction, Effect, EffectAttribute } from "postprocessing";
import {
  BasicDepthPacking,
  type Camera,
  Color,
  CustomBlending,
  type DepthPackingStrategies,
  MaxEquation,
  type Object3D,
  OneFactor,
  type PerspectiveCamera,
  RGBADepthPacking,
  type Scene,
  ShaderMaterial,
  type Texture,
  Uniform,
  type WebGLRenderer,
  WebGLRenderTarget,
} from "three";

/**
 * The halos round the current thing and round a stopped tower (decision 443, research 83). One
 * line of the same width at any zoom, drawn at the picture's own resolution with smoothed edges:
 * a light line hugging the thing and a dark hairline outside it, so it reads on the pale ground
 * by day and on the dark town at night (WCAG 1.4.11 asks 3:1 of a mark against what is beside it,
 * and no one colour has that against both).
 *
 * How: the marked shapes are drawn once into a mask the size of the picture, four samples a
 * pixel, each shape compared with the depth the picture already has (no second pass over the
 * whole scene, which the library's outline made for every halo). Then each pixel outside a shape
 * looks at a ring of mask samples round it: within the line's width of a shape it is line, a
 * little further out it is hairline. The library's own outline found edges on a half-size mask
 * and blurred them, which is where the fuzz came from.
 *
 * The mask's channels: red is where a current thing is, green where it is also the surface the
 * picture shows (not behind something), blue where a stopped tower is in sight. A current thing's
 * line goes on behind what stands in front of it, fainter, so the thing is still found; a stopped
 * tower's stops there, so the warning is never drawn across another tower's roof.
 */

/** The layers the marked shapes are also put on, so they can be drawn alone. */
export const CURRENT_LAYER = 10;
export const WARNED_LAYER = 11;

const MASK_VERTEX = /* glsl */ `
varying float vViewZ;
varying vec4 vClip;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vViewZ = mv.z;
  gl_Position = projectionMatrix * mv;
  vClip = gl_Position;
}`;

const MASK_FRAGMENT = /* glsl */ `
#include <packing>
uniform highp sampler2D depthBuffer;
uniform float cameraNear;
uniform float cameraFar;
uniform vec3 mark;
uniform vec3 seenMark;
varying float vViewZ;
varying vec4 vClip;
void main() {
  vec2 uv = (vClip.xy / vClip.w) * 0.5 + 0.5;
  #if DEPTH_PACKING == 3201
  float depth = unpackRGBAToDepth(texture2D(depthBuffer, uv));
  #else
  float depth = texture2D(depthBuffer, uv).r;
  #endif
  #ifdef REVERSED_DEPTH
  depth = 1.0 - depth;
  #endif
  float shown = -perspectiveDepthToViewZ(depth, cameraNear, cameraFar);
  // In sight where this surface is the one the picture shows there, give or take the depth's grain.
  float seen = (-vViewZ <= shown * 1.004 + 0.04) ? 1.0 : 0.0;
  gl_FragColor = vec4(mark + seenMark * seen, 1.0);
}`;

const HALO_FRAGMENT = /* glsl */ `
uniform lowp sampler2D maskTexture;
uniform vec3 currentColour;
uniform vec3 warnedColour;
uniform vec3 edgeColour;
uniform float lineWidth;
uniform float edgeWidth;
uniform float edgeStrength;
uniform float behind;
uniform float marked;

// The most of each channel on a ring of eight samples, 'radius' picture pixels out.
vec3 ring(const in vec2 uv, const in float radius, const in vec3 most) {
  vec2 r = radius * texelSize;
  vec2 d = r * 0.7071;
  vec3 m = most;
  m = max(m, texture2D(maskTexture, uv + vec2(r.x, 0.0)).rgb);
  m = max(m, texture2D(maskTexture, uv - vec2(r.x, 0.0)).rgb);
  m = max(m, texture2D(maskTexture, uv + vec2(0.0, r.y)).rgb);
  m = max(m, texture2D(maskTexture, uv - vec2(0.0, r.y)).rgb);
  m = max(m, texture2D(maskTexture, uv + d).rgb);
  m = max(m, texture2D(maskTexture, uv - d).rgb);
  m = max(m, texture2D(maskTexture, uv + vec2(d.x, -d.y)).rgb);
  m = max(m, texture2D(maskTexture, uv - vec2(d.x, -d.y)).rgb);
  return m;
}

void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
  if (marked < 0.5) {
    outputColor = vec4(0.0);
    return;
  }
  vec3 here = texture2D(maskTexture, uv).rgb;
  // A second ring half way out, so a thing thinner than the line (a mast, a pole) is not stepped over.
  vec3 near = ring(uv, lineWidth, ring(uv, lineWidth * 0.5, here));
  vec3 far = ring(uv, lineWidth + edgeWidth, near);

  float warnedLine = near.b * (1.0 - here.b);
  float warnedEdge = far.b * (1.0 - here.b) * (1.0 - near.b) * edgeStrength;
  float lowAlpha = warnedLine + warnedEdge;
  vec3 low = warnedColour * warnedLine + edgeColour * warnedEdge;

  // Behind something, the current thing's line is drawn fainter.
  float sight = mix(behind, 1.0, far.g);
  float currentLine = near.r * (1.0 - here.r) * sight;
  float currentEdge = far.r * (1.0 - here.r) * (1.0 - near.r) * edgeStrength * sight;
  float highAlpha = currentLine + currentEdge;
  vec3 high = currentColour * currentLine + edgeColour * currentEdge;

  // The current thing's line over a stopped tower's.
  float alpha = highAlpha + lowAlpha * (1.0 - highAlpha);
  vec3 colour = high + low * (1.0 - highAlpha);
  outputColor = vec4(alpha > 0.0 ? colour / alpha : vec3(0.0), alpha);
}`;

export interface HaloLook {
  /** The line round the current thing, and round a stopped tower. */
  current: number;
  warned: number;
  /** The hairline outside either line. */
  edge: number;
  /** The line's and the hairline's widths, in CSS pixels. */
  lineWidth: number;
  edgeWidth: number;
  /** How strong the hairline is, 0 to 1. */
  edgeStrength: number;
  /** How strong the current thing's line is where the thing is behind something, 0 to 1. */
  behind: number;
}

function maskMaterial(mark: [number, number, number], seenMark: [number, number, number]): ShaderMaterial {
  return new ShaderMaterial({
    name: "HaloMask",
    defines: { DEPTH_PACKING: String(BasicDepthPacking) },
    uniforms: {
      depthBuffer: new Uniform<Texture | null>(null),
      cameraNear: new Uniform(1),
      cameraFar: new Uniform(1000),
      mark: new Uniform(mark),
      seenMark: new Uniform(seenMark),
    },
    vertexShader: MASK_VERTEX,
    fragmentShader: MASK_FRAGMENT,
    // The most of what is already there and what is drawn: a shape's far side never undoes its
    // near side, and two halos' shapes share one mask, with no depth buffer and no drawing order.
    blending: CustomBlending,
    blendEquation: MaxEquation,
    blendSrc: OneFactor,
    blendDst: OneFactor,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  });
}

export class HaloEffect extends Effect {
  private scene: Scene;
  private camera: Camera;
  private readonly mask: WebGLRenderTarget;
  private readonly currentMask = maskMaterial([1, 0, 0], [0, 1, 0]);
  private readonly warnedMask = maskMaterial([0, 0, 0], [0, 0, 1]);
  private current = new Set<Object3D>();
  private warned = new Set<Object3D>();
  private readonly clearWas = new Color();
  private ratio = 1;
  private look: HaloLook;

  constructor(scene: Scene, camera: Camera, look: HaloLook) {
    super("HaloEffect", HALO_FRAGMENT, {
      blendFunction: BlendFunction.ALPHA,
      // Asked for so the composer keeps a depth texture even where nothing else reads one.
      attributes: EffectAttribute.DEPTH,
      uniforms: new Map<string, Uniform>([
        ["maskTexture", new Uniform(null)],
        ["currentColour", new Uniform(new Color(look.current))],
        ["warnedColour", new Uniform(new Color(look.warned))],
        ["edgeColour", new Uniform(new Color(look.edge))],
        ["lineWidth", new Uniform(look.lineWidth)],
        ["edgeWidth", new Uniform(look.edgeWidth)],
        ["edgeStrength", new Uniform(look.edgeStrength)],
        ["behind", new Uniform(look.behind)],
        ["marked", new Uniform(0)],
      ]),
    });
    this.scene = scene;
    this.camera = camera;
    this.look = look;
    this.mask = new WebGLRenderTarget(1, 1, { depthBuffer: false, samples: 4 });
    this.mask.texture.name = "Halo.Mask";
    (this.uniforms.get("maskTexture") as Uniform).value = this.mask.texture;
  }

  override set mainScene(value: Scene) {
    this.scene = value;
  }

  override set mainCamera(value: Camera) {
    this.camera = value;
  }

  /** The shapes to mark: the current thing's and the stopped towers'. */
  setShapes(current: readonly Object3D[], warned: readonly Object3D[]): void {
    const swap = (was: Set<Object3D>, now: readonly Object3D[], layer: number): Set<Object3D> => {
      const next = new Set(now);
      for (const o of was) if (!next.has(o)) o.layers.disable(layer);
      for (const o of next) o.layers.enable(layer);
      return next;
    };
    this.current = swap(this.current, current, CURRENT_LAYER);
    this.warned = swap(this.warned, warned, WARNED_LAYER);
  }

  /** The colours and widths, when the town's light changes them. */
  setLook(look: HaloLook): void {
    this.look = look;
    const u = this.uniforms;
    ((u.get("currentColour") as Uniform).value as Color).set(look.current);
    ((u.get("warnedColour") as Uniform).value as Color).set(look.warned);
    ((u.get("edgeColour") as Uniform).value as Color).set(look.edge);
    (u.get("edgeStrength") as Uniform).value = look.edgeStrength;
    (u.get("behind") as Uniform).value = look.behind;
    this.sizeLine();
  }

  /** Widths are CSS pixels; the picture may have more than one pixel to each. */
  private sizeLine(): void {
    (this.uniforms.get("lineWidth") as Uniform).value = this.look.lineWidth * this.ratio;
    (this.uniforms.get("edgeWidth") as Uniform).value = this.look.edgeWidth * this.ratio;
  }

  override setDepthTexture(
    depthTexture: Texture,
    depthPacking: DepthPackingStrategies = BasicDepthPacking,
  ): void {
    for (const material of [this.currentMask, this.warnedMask]) {
      (material.uniforms.depthBuffer as Uniform).value = depthTexture;
      const packing = String(depthPacking === RGBADepthPacking ? RGBADepthPacking : BasicDepthPacking);
      if (material.defines.DEPTH_PACKING !== packing) {
        material.defines.DEPTH_PACKING = packing;
        material.needsUpdate = true;
      }
    }
  }

  override update(renderer: WebGLRenderer): void {
    const marked = this.current.size + this.warned.size > 0;
    (this.uniforms.get("marked") as Uniform).value = marked ? 1 : 0;
    if (!marked) return;
    const { scene, camera } = this;
    const lens = camera as PerspectiveCamera;
    const reversed = renderer.capabilities.reversedDepthBuffer === true;
    for (const material of [this.currentMask, this.warnedMask]) {
      (material.uniforms.cameraNear as Uniform).value = lens.near;
      (material.uniforms.cameraFar as Uniform).value = lens.far;
      if ("REVERSED_DEPTH" in material.defines !== reversed) {
        if (reversed) material.defines.REVERSED_DEPTH = "1";
        else delete material.defines.REVERSED_DEPTH;
        material.needsUpdate = true;
      }
    }
    // Everything the drawing changes is put back as it was.
    const layers = camera.layers.mask;
    const background = scene.background;
    const override = scene.overrideMaterial;
    const shadows = renderer.shadowMap.autoUpdate;
    const autoClear = renderer.autoClear;
    const target = renderer.getRenderTarget();
    const clearAlpha = renderer.getClearAlpha();
    renderer.getClearColor(this.clearWas);
    scene.background = null;
    renderer.shadowMap.autoUpdate = false;
    renderer.autoClear = false;
    renderer.setRenderTarget(this.mask);
    renderer.setClearColor(0x000000, 0);
    renderer.clear(true, false, false);
    const draw = (shapes: Set<Object3D>, layer: number, material: ShaderMaterial): void => {
      if (shapes.size === 0) return;
      camera.layers.set(layer);
      scene.overrideMaterial = material;
      renderer.render(scene, camera);
    };
    draw(this.current, CURRENT_LAYER, this.currentMask);
    draw(this.warned, WARNED_LAYER, this.warnedMask);
    camera.layers.mask = layers;
    scene.overrideMaterial = override;
    scene.background = background;
    renderer.shadowMap.autoUpdate = shadows;
    renderer.autoClear = autoClear;
    renderer.setClearColor(this.clearWas, clearAlpha);
    renderer.setRenderTarget(target);
  }

  override setSize(width: number, height: number): void {
    this.mask.setSize(width, height);
  }

  override initialize(renderer: WebGLRenderer): void {
    this.ratio = renderer.getPixelRatio();
    this.sizeLine();
  }

  override dispose(): void {
    this.setShapes([], []);
    this.mask.dispose();
    this.currentMask.dispose();
    this.warnedMask.dispose();
    super.dispose();
  }
}
