/**
 * The size the town is drawn at: the window's, once it has settled (decision 536).
 *
 * A new size throws away every buffer of the picture and makes it again, hundreds of megabytes on a dense screen. A
 * maximised Edge app window tells its page of a height six pixels less as it is minimised, and of the old one as it comes
 * back: the town was made anew twice for one glance elsewhere, and the return stood still for 270 ms of it (a trace of
 * 2026-12-23). So a change counts when it has stood for a moment with the window in sight, and what is reported while it
 * is hidden, or on its way there, never does.
 */

/** How long a size has to stand. */
export const SETTLED_MS = 140;
/** While the window is being dragged larger or smaller, the picture follows this often all the same. */
export const FOLLOW_MS = 300;

export interface Size {
  width: number;
  height: number;
}

interface Watched {
  /** The room there is now. */
  room: () => Size;
  /** Tells of every change of it. Returns what stops the telling. */
  onChange: (tell: () => void) => () => void;
  apply: (size: Size) => void;
  page?: Pick<Document, "visibilityState" | "addEventListener" | "removeEventListener">;
}

export function followSettled({ room, onChange, apply, page = document }: Watched): () => void {
  let drawn: Size | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let since: number | null = null;
  const settle = (): void => {
    clearTimeout(timer);
    timer = undefined;
    since = null;
    if (page.visibilityState === "hidden") return;
    const now = room();
    if (now.width < 1 || now.height < 1) return;
    if (drawn && drawn.width === now.width && drawn.height === now.height) return;
    drawn = now;
    apply(now);
  };
  const changed = (): void => {
    // The first size is taken as it comes: there is nothing drawn yet to keep.
    if (!drawn) {
      settle();
      return;
    }
    clearTimeout(timer);
    since ??= Date.now();
    timer = setTimeout(settle, Math.max(0, Math.min(SETTLED_MS, since + FOLLOW_MS - Date.now())));
  };
  const seen = (): void => {
    clearTimeout(timer);
    timer = undefined;
    since = null;
    if (page.visibilityState !== "hidden") changed();
  };
  const stop = onChange(changed);
  page.addEventListener("visibilitychange", seen);
  changed();
  return () => {
    clearTimeout(timer);
    stop();
    page.removeEventListener("visibilitychange", seen);
  };
}
