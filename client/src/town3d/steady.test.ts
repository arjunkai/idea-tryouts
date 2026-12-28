import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FOLLOW_MS, followSettled, SETTLED_MS, type Size } from "./steady";

describe("the size the town is drawn at", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  function town(first: Size) {
    let room = first;
    let tell: () => void = () => undefined;
    let onVisible: () => void = () => undefined;
    const page = {
      visibilityState: "visible" as DocumentVisibilityState,
      addEventListener: (_: string, l: () => void) => {
        onVisible = l;
      },
      removeEventListener: () => undefined,
    };
    const drawn: string[] = [];
    const stop = followSettled({
      room: () => room,
      onChange: (t) => {
        tell = t;
        return () => undefined;
      },
      apply: (s) => void drawn.push(`${s.width}x${s.height}`),
      page: page as never,
    });
    return {
      drawn,
      stop,
      size: (width: number, height: number) => {
        room = { width, height };
        tell();
      },
      show: (state: DocumentVisibilityState) => {
        page.visibilityState = state;
        onVisible();
      },
    };
  }

  it("is taken at once the first time", () => {
    expect(town({ width: 1439, height: 829 }).drawn).toEqual(["1439x829"]);
  });

  it("stays as it was through a window minimised and brought back", () => {
    const t = town({ width: 1439, height: 829 });
    // What Edge says: a little less on the way down, the old size on the way up.
    t.size(1439, 823);
    vi.advanceTimersByTime(30);
    t.show("hidden");
    vi.advanceTimersByTime(600_000);
    t.show("visible");
    t.size(1439, 829);
    vi.advanceTimersByTime(2_000);
    expect(t.drawn).toEqual(["1439x829"]);
  });

  it("follows a size that holds, and one still being dragged now and then", () => {
    const t = town({ width: 1000, height: 800 });
    t.size(1100, 800);
    vi.advanceTimersByTime(SETTLED_MS);
    expect(t.drawn).toEqual(["1000x800", "1100x800"]);
    for (let w = 1100; w < 1160; w += 1) {
      t.size(w + 1, 800);
      vi.advanceTimersByTime(16);
    }
    const during = t.drawn.length - 2;
    expect(during).toBeGreaterThanOrEqual(2);
    expect(during).toBeLessThanOrEqual(Math.ceil((60 * 16) / FOLLOW_MS));
    vi.advanceTimersByTime(SETTLED_MS);
    expect(t.drawn.at(-1)).toBe("1160x800");
  });

  it("takes the size of a window that came back another one", () => {
    const t = town({ width: 1439, height: 829 });
    t.show("hidden");
    t.size(900, 600);
    vi.advanceTimersByTime(5_000);
    expect(t.drawn).toHaveLength(1);
    t.show("visible");
    vi.advanceTimersByTime(SETTLED_MS);
    expect(t.drawn.at(-1)).toBe("900x600");
  });

  it("never draws at no size at all, and stops with the town", () => {
    const t = town({ width: 1439, height: 829 });
    t.size(0, 0);
    vi.advanceTimersByTime(SETTLED_MS);
    t.size(1200, 700);
    t.stop();
    vi.advanceTimersByTime(SETTLED_MS);
    expect(t.drawn).toEqual(["1439x829"]);
  });
});
