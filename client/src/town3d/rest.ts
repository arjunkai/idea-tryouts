import type { DirectionalLight, Object3D, WebGLRenderTarget } from "three";
import type { Room } from "../memory";

/** What the town did while it was hidden: kept everything, let its buffers go, or let go on a computer all but out of memory. */
export type How = "kept" | "rested" | "tight";

/**
 * What a hidden town lets go of (decision 531). The picture is drawn through a dozen buffers as large as the screen's own
 * dots, and the shadows through one of 4,096 by 4,096: hundreds of megabytes that integrated graphics takes from
 * the computer's own memory. Held while the window was hidden, Windows put them on the disk when memory ran short, and the
 * first press after eight minutes away waited 6 s for them (`data/app.log`, 2026-12-23 20:13). They hold nothing that isn't
 * drawn again each frame, so they go, and are made again on the way back. The last picture stays on the canvas meanwhile.
 */

/**
 * How long a window is hidden before its buffers may go, and how often it is asked again: a glance at another window costs
 * nothing, and neither does an hour on a computer with memory to spare. Only where that is short do they go (decision
 * 536): kept, the town came back without a gap, and let go it stood still for 80 to 250 ms while they were made.
 */
export const REST_AFTER_MS = 60_000;

/** The parts of the composer this needs. */
export interface Buffers {
  inputBuffer: Pick<WebGLRenderTarget, "setSize">;
  outputBuffer: Pick<WebGLRenderTarget, "setSize">;
  passes: ReadonlyArray<{ setSize(width: number, height: number): void }>;
}

/** Every buffer to a single dot, and the shadows' picture gone. Three makes the latter again when it next draws one. */
export function letGo(
  buffers: Buffers,
  scene: Pick<Object3D, "traverse">,
  /** Sends the card what it has been told so far. */
  send: () => void,
): void {
  buffers.inputBuffer.setSize(1, 1);
  buffers.outputBuffer.setSize(1, 1);
  for (const pass of buffers.passes) pass.setSize(1, 1);
  scene.traverse((thing) => {
    const shadow = (thing as Partial<DirectionalLight>).shadow;
    if (!shadow?.map) return;
    shadow.map.dispose();
    shadow.map = null;
  });
  // A hidden window sends nothing by itself: the orders to let go stood unsent, and the graphics process of a real window
  // kept 1,050 MB of its 1,103. Sent, it fell to 453 to 730 (Edge at 2880 by 1658, 2026-12-23).
  send();
}

type Page = Pick<Document, "visibilityState" | "addEventListener" | "removeEventListener">;

/**
 * Whether the town is out of sight: its window hidden, or the town parked while the dashboard is up (`keeptown.tsx`). It
 * answers as a page does, so that both are one thing to whoever asks.
 */
export function townSight(page: Page = document): Page & { park: (parked: boolean) => void } {
  let parked = false;
  const state = (): DocumentVisibilityState => (parked ? "hidden" : page.visibilityState);
  let was = state();
  let tell: () => void = () => undefined;
  const look = (): void => {
    if (state() === was) return;
    was = state();
    tell();
  };
  return {
    get visibilityState() {
      return state();
    },
    addEventListener: (type: string, listener: unknown) => {
      was = state();
      tell = listener as () => void;
      page.addEventListener(type, look);
    },
    removeEventListener: (type: string) => {
      tell = () => undefined;
      page.removeEventListener(type, look);
    },
    park: (now) => {
      parked = now;
      look();
    },
  };
}

/**
 * Settles, once a minute while the window is hidden, what the town keeps: everything, or, where the computer is short of
 * memory, no buffers. Returns what stops the watching.
 */
export function restWhileHidden(options: {
  buffers: () => Buffers | null;
  scene: Pick<Object3D, "traverse">;
  send: () => void;
  room: () => Promise<Room>;
  /** Told each time it is settled. */
  settled?: (how: How) => void;
  /** The window is seen again, after it was settled at least once. */
  back: (how: How) => void;
  page?: Page;
  after?: number;
}): () => void {
  const page = options.page ?? document;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let resting = false;
  let how: How | null = null;
  let turn = 0;
  const wait = (): void => {
    timer = setTimeout(() => void settle(turn), options.after ?? REST_AFTER_MS);
  };
  const settle = async (mine: number): Promise<void> => {
    const room = await options.room();
    // Seen again, or the town gone, while the answer was on its way.
    if (mine !== turn || page.visibilityState !== "hidden") return;
    const buffers = options.buffers();
    if (room !== "enough" && !resting && buffers) {
      letGo(buffers, options.scene, options.send);
      resting = true;
    }
    how = resting ? (room === "tight" ? "tight" : "rested") : "kept";
    options.settled?.(how);
    wait();
  };
  const look = (): void => {
    clearTimeout(timer);
    turn += 1;
    if (page.visibilityState === "hidden") {
      wait();
      return;
    }
    if (how === null) return;
    const was = how;
    how = null;
    resting = false;
    options.back(was);
  };
  page.addEventListener("visibilitychange", look);
  if (page.visibilityState === "hidden") wait();
  return () => {
    clearTimeout(timer);
    turn += 1;
    page.removeEventListener("visibilitychange", look);
  };
}
