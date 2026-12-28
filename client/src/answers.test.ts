import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** A browser's store, as far as this needs one. */
function fakeStorage(): Storage {
  const all = new Map<string, string>();
  return {
    getItem: (k: string) => all.get(k) ?? null,
    setItem: (k: string, v: string) => void all.set(k, v),
    removeItem: (k: string) => void all.delete(k),
    clear: () => all.clear(),
    key: () => null,
    length: 0,
  };
}

describe("what a page shows before its answer is there", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubGlobal("localStorage", fakeStorage());
  });
  afterEach(() => void vi.unstubAllGlobals());

  it("is the last answer to that question, and nothing before there was one", async () => {
    const { keepAnswer, lastAnswer } = await import("./answers");
    expect(lastAnswer("usage")).toBeNull();
    expect(keepAnswer("usage", { asked: 12 })).toEqual({ asked: 12 });
    expect(lastAnswer("usage")).toEqual({ asked: 12 });
    expect(lastAnswer("calls")).toBeNull();
  });

  it("is there after the next start only for what hardly ever changes", async () => {
    const before = await import("./answers");
    before.keepAnswer("card", "Intel Arc", true);
    before.keepAnswer("usage", { asked: 12 });
    vi.resetModules();
    const after = await import("./answers");
    expect(after.lastAnswer("card")).toBe("Intel Arc");
    expect(after.lastAnswer("usage")).toBeNull();
  });

  it("works where the browser keeps nothing", async () => {
    vi.stubGlobal("localStorage", undefined);
    const { keepAnswer, lastAnswer } = await import("./answers");
    expect(lastAnswer("card")).toBeNull();
    keepAnswer("card", "Intel Arc", true);
    expect(lastAnswer("card")).toBe("Intel Arc");
  });
});
