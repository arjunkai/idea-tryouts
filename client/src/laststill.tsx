import { useLayoutEffect, useRef } from "react";

/**
 * The 3D town as it was when it was left, as a picture. Coming back it stands there at once, at the same view, and the living
 * town takes over from it as soon as it moves: on a computer short of memory the town is given up while the dashboard is
 * open, and its loading picture stood there for up to three seconds every time. As sharp as the town was: some 16 MB, where the town itself holds up to 750.
 */
let last: ImageBitmap | null = null;
let turn = 0;

/** Keeps what stands on the canvas now. Asked in the same task as the drawing: a moment later the browser has let it go. */
export function keepStill(canvas: HTMLCanvasElement): void {
  if (canvas.width < 2 || canvas.height < 2) return;
  const mine = ++turn;
  void createImageBitmap(canvas).then(
    (picture) => {
      if (mine !== turn) return picture.close();
      last?.close();
      last = picture;
    },
    // Without one the town's outline stands there, as at a first start.
    () => undefined,
  );
}

export const hasStill = (): boolean => last !== null;

/** That picture over the whole place of the town. */
export function LastStill() {
  const canvas = useRef<HTMLCanvasElement | null>(null);
  useLayoutEffect(() => {
    const el = canvas.current;
    if (!el || !last) return;
    el.width = last.width;
    el.height = last.height;
    el.getContext("2d")?.drawImage(last, 0, 0);
  }, []);
  return <canvas className="still1" ref={canvas} />;
}
