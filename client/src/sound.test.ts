import { describe, expect, it } from "vitest";
import { clockRuns, LOUDEST, OPENING } from "./sound";
import sound from "./sound.ts?raw";

const sources = import.meta.glob("./**/*.{ts,tsx}", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

describe("the app's one sound", () => {
  it("is short and quiet", () => {
    expect(Math.max(...OPENING.map((n) => n.at + n.lasts))).toBeLessThanOrEqual(1.2);
    for (const n of OPENING) {
      expect(n.level).toBeLessThanOrEqual(LOUDEST);
      // Between a low hum and a whistle, where a small speaker is even.
      expect(n.pitch).toBeGreaterThan(200);
      expect(n.pitch).toBeLessThan(1000);
    }
  });

  it("is the opening's, and there is no switch for it (the owner, 2026-12-26)", () => {
    expect(sound).not.toContain("settings");
    const makes = Object.entries(sources).filter(
      ([file, text]) => !/\.test\./.test(file) && /\bAudioContext\(|createOscillator|new Audio\(/.test(text),
    );
    expect(makes.map(([file]) => file)).toEqual(["./sound.ts"]);
  });
});

describe("a sound card just started", () => {
  it("is asked again until it knows its own time, and is not waited for where it never says", () => {
    const at = (contextTime: number) => ({ getOutputTimestamp: () => ({ contextTime, performanceTime: 0 }) });
    expect(clockRuns(at(0))).toBe(false);
    expect(clockRuns(at(0.05))).toBe(false);
    expect(clockRuns(at(0.2))).toBe(true);
    expect(clockRuns({})).toBe(true);
  });
});
