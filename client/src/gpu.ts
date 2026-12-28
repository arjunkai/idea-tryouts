/**
 * What the browser says about this computer's graphics, in words a person knows, and what the 3D
 * town measured on it. No three.js: the home reads it before any scene is loaded.
 */

/**
 * A graphics card's name from the renderer string the browser reports, without the drawing
 * layer's wrapping: "ANGLE (AMD, AMD Radeon 780M Graphics (0x00001900) Direct3D11 vs_5_0 ps_5_0,
 * D3D11)" reads "AMD Radeon 780M Graphics". Null when there is nothing to name.
 */
export function cardName(renderer: string | null | undefined): string | null {
  const raw = renderer?.trim();
  if (!raw) return null;
  const angle =
    /^ANGLE \(([^,]*),\s*(.*?)(?:\s*\(0x[0-9a-f]+\))?(?:\s+Direct3D.*|\s+OpenGL.*|\s+Vulkan.*|,.*)?\)$/i.exec(
      raw,
    );
  const name = (angle?.[2] ?? raw).replace(/\s+/g, " ").trim();
  return name === "" ? null : name;
}

let asked: string | null | undefined;
/** The renderer as the browser names it, or null. Asked once: each asking makes a drawing context. */
function renderer(): string | null {
  if (asked === undefined) {
    asked = null;
    try {
      const gl = document.createElement("canvas").getContext("webgl");
      const info = gl?.getExtension("WEBGL_debug_renderer_info");
      if (gl && info) asked = String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL));
      gl?.getExtension("WEBGL_lose_context")?.loseContext();
    } catch {
      // Not said: taken for a graphics card, and measured like one.
    }
  }
  return asked;
}

/** The graphics card this browser draws on, or null where the browser will not say. */
export function graphicsCard(): string | null {
  return cardName(renderer());
}

/**
 * Whether a renderer draws on the processor and not on a graphics card: Chrome's SwiftShader, Mesa's
 * llvmpipe and softpipe, and Windows' own Basic Render Driver. The 3D town held the page for over two
 * minutes on one before it gave way to the 2D map (the pass of 2026-12-23).
 */
export function isSoftware(name: string | null | undefined): boolean {
  return /swiftshader|llvmpipe|softpipe|software (?:rasterizer|adapter)|basic render/i.test(name ?? "");
}

/** Whether this browser draws 3D without a graphics card. */
export function drawsInSoftware(): boolean {
  return isSoftware(renderer());
}

const ANYWAY_KEY = "agent-city.town3dSoftware";
/** The 3D town was asked for on this browser though it draws without a graphics card. */
export function wants3dAnyway(): boolean {
  try {
    return globalThis.localStorage?.getItem(ANYWAY_KEY) === "yes";
  } catch {
    return false;
  }
}
export function keep3dAnyway(): void {
  try {
    globalThis.localStorage?.setItem(ANYWAY_KEY, "yes");
  } catch {
    // Asked again on the next visit.
  }
}

/** What the 3D town found when it was too slow here: a frame's cost at its lowest level, in milliseconds. */
export interface SlowVerdict {
  ms: number;
}

const SLOW_KEY = "agent-city.town3dSlow";
const ASK_KEY = "agent-city.town3dSlowAsk";

/** The verdict kept from an earlier visit, or null. A browser that keeps nothing measures again. */
export function readSlow(): SlowVerdict | null {
  try {
    const raw = globalThis.localStorage?.getItem(SLOW_KEY);
    if (!raw) return null;
    const ms = Number((JSON.parse(raw) as { ms?: unknown }).ms);
    return Number.isFinite(ms) ? { ms } : null;
  } catch {
    return null;
  }
}

export function writeSlow(verdict: SlowVerdict | null): void {
  try {
    if (verdict) globalThis.localStorage?.setItem(SLOW_KEY, JSON.stringify(verdict));
    else globalThis.localStorage?.removeItem(SLOW_KEY);
  } catch {
    // Nothing kept: the next visit measures again.
  }
}

/** Whether to ask before showing the 3D town on a machine it was slow on ("Don't show this again"). */
export function askBefore3d(): boolean {
  try {
    return globalThis.localStorage?.getItem(ASK_KEY) !== "no";
  } catch {
    return true;
  }
}

export function stopAskingBefore3d(): void {
  try {
    globalThis.localStorage?.setItem(ASK_KEY, "no");
  } catch {
    // Asked again next time.
  }
}

/** Frames a second from a frame's cost, rounded down: what a person feels, not a millisecond figure. */
export function framesASecond(ms: number): number {
  return ms > 0 ? Math.floor(1000 / ms) : 0;
}
