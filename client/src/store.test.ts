import { initialState } from "@agent-city/shared";
import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => vi.unstubAllGlobals());

describe("the page's copy of the world", () => {
  it("moves its version in the same step as its state, before any timer", async () => {
    const heard: Record<string, (e: { data: string }) => void> = {};
    vi.stubGlobal("location", { protocol: "http:", host: "x", reload: () => undefined });
    vi.stubGlobal(
      "WebSocket",
      class {
        addEventListener(name: string, run: (e: { data: string }) => void): void {
          heard[name] = run;
        }
        close(): void {}
      },
    );
    const { world } = await import("./store");
    world.connect();
    const before = world.getVersion();
    heard.open?.({ data: "" });
    heard.message?.({ data: JSON.stringify({ type: "snapshot", state: initialState() }) });
    // React reads the state while it draws and compares versions: the two may never disagree.
    expect(world.connection).toBe("connected");
    expect(world.getVersion()).toBeGreaterThan(before);
  });
});
