declare module "n8ao" {
  import type { Camera, Color, Scene, WebGLRenderer, WebGLRenderTarget } from "three";
  /** The part of N8AO's own pass the still picture uses; the package ships no types. */
  export class N8AOPass {
    constructor(scene: Scene, camera: Camera, width: number, height: number);
    scene: Scene;
    camera: Camera;
    autoDetectTransparency: boolean;
    configuration: {
      transparencyAware: boolean;
      halfRes: boolean;
      gammaCorrection: boolean;
      aoRadius: number;
      distanceFalloff: number;
      intensity: number;
      color: Color;
    };
    setQualityMode(mode: "High"): void;
    render(
      renderer: WebGLRenderer,
      into: WebGLRenderTarget,
      from: null,
      delta: number,
      maskActive: boolean,
    ): void;
    dispose(): void;
  }
}
