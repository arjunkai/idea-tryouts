import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Room } from "../memory";
import { REST_AFTER_MS, restWhileHidden, townSight } from "./rest";

describe("whether the town is out of sight", () => {
  it("is so for a hidden window and for a parked town, and says each change once", () => {
    let look: () => void = () => undefined;
    const page = {
      visibilityState: "visible" as DocumentVisibilityState,
      addEventListener: (_: string, l: () => void) => {
        look = l;
      },
      removeEventListener: () => {
        look = () => undefined;
      },
    };
    const sight = townSight(page as never);
    const seen: string[] = [];
    const tell = (): void => void seen.push(sight.visibilityState);
    sight.addEventListener("visibilitychange", tell);
    sight.park(true);
    sight.park(true);
    page.visibilityState = "hidden";
    look();
    sight.park(false);
    expect(seen).toEqual(["hidden"]);
    page.visibilityState = "visible";
    look();
    expect(seen).toEqual(["hidden", "visible"]);
    sight.removeEventListener("visibilitychange", tell);
    sight.park(true);
    expect(seen).toHaveLength(2);
  });
});

describe("what a hidden town keeps (decisions 531, 536)", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  function town(first: Room = "short") {
    const said: string[] = [];
    const now = { room: first };
    let listener: () => void = () => undefined;
    const page = {
      visibilityState: "visible" as DocumentVisibilityState,
      addEventListener: (_: string, l: () => void) => {
        listener = l;
      },
      removeEventListener: () => {
        listener = () => undefined;
      },
    };
    const light = { shadow: { map: { dispose: () => said.push("shadow gone") } as unknown } };
    const sized = (name: string) => ({ setSize: (w?: number) => void said.push(`${name} ${w ?? "whole"}`) });
    const stop = restWhileHidden({
      buffers: () => ({
        inputBuffer: sized("in") as never,
        outputBuffer: sized("out") as never,
        passes: [sized("pass")],
      }),
      scene: { traverse: (f: (o: never) => void) => [{}, light].forEach((o) => void f(o as never)) } as never,
      send: () => void said.push("sent"),
      room: () => Promise.resolve(now.room),
      settled: (how) => void said.push(`settled ${how}`),
      back: (how) => void said.push(`back ${how}`),
      page: page as never,
    });
    const show = (state: DocumentVisibilityState): void => {
      page.visibilityState = state;
      listener();
    };
    return { said, now, show, stop, light, minutes: (n: number) => vi.advanceTimersByTimeAsync(n * 60_000) };
  }
  const gone = ["in 1", "out 1", "pass 1", "shadow gone", "sent"];

  it("changes nothing for a glance elsewhere", async () => {
    const t = town();
    t.show("hidden");
    await vi.advanceTimersByTimeAsync(REST_AFTER_MS - 1);
    t.show("visible");
    await t.minutes(3);
    expect(t.said).toEqual([]);
  });

  it("keeps everything for as long as there is memory, and comes back with it", async () => {
    const t = town("enough");
    t.show("hidden");
    await t.minutes(3);
    expect(t.said).toEqual(["settled kept", "settled kept", "settled kept"]);
    t.show("visible");
    t.show("visible");
    expect(t.said.at(-1)).toBe("back kept");
    expect(t.said).toHaveLength(4);
    expect(t.light.shadow.map).not.toBeNull();
  });

  it("lets its buffers go, once, when memory runs short, and tells the card at once", async () => {
    const t = town("enough");
    t.show("hidden");
    await t.minutes(1);
    t.now.room = "short";
    await t.minutes(2);
    expect(t.said).toEqual(["settled kept", ...gone, "settled rested", "settled rested"]);
    expect(t.light.shadow.map).toBeNull();
    t.now.room = "tight";
    await t.minutes(1);
    t.show("visible");
    expect(t.said.slice(-2)).toEqual(["settled tight", "back tight"]);
  });

  it("does nothing with an answer that comes after the window is seen, or the town closed", async () => {
    const t = town();
    t.show("hidden");
    vi.advanceTimersByTime(REST_AFTER_MS);
    t.show("visible");
    await t.minutes(1);
    expect(t.said).toEqual([]);
    t.show("hidden");
    t.stop();
    await t.minutes(3);
    expect(t.said).toEqual([]);
  });
});
