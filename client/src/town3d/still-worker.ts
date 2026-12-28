import { drawStill, type StillWork } from "./still";

/** The still town is drawn beside the page, never in it: the page doesn't wait on a single frame of it. */
const here = self as unknown as {
  onmessage: ((e: MessageEvent<StillWork>) => void) | null;
  postMessage(message: unknown): void;
};
here.onmessage = (e) => {
  drawStill(e.data).then(
    (made) => here.postMessage({ made }),
    (err: unknown) => here.postMessage({ failed: err instanceof Error ? err.message : String(err) }),
  );
};
