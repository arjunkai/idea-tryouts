import { describe, expect, it } from "vitest";
import { START_WAITS_MS, startPressNow } from "./startpress";

const press = { standsFor: "Beekeepers", at: 1000 };
const now = { standsFor: "Beekeepers", at: 1200, connected: true, ready: false, cannot: false };

describe("a press on Start", () => {
  it("waits for the estimate and starts once it is there", () => {
    expect(startPressNow(press, now)).toBe("wait");
    expect(startPressNow(press, { ...now, ready: true })).toBe("start");
  });

  it("made while the app is away is said and forgotten, whatever comes later", () => {
    expect(startPressNow(press, { ...now, connected: false })).toBe("say");
    expect(startPressNow(press, { ...now, connected: false, ready: true })).toBe("say");
    expect(startPressNow(press, { ...now, at: press.at + START_WAITS_MS })).toBe("say");
  });

  it("never starts a round other than the one that stood there", () => {
    expect(startPressNow(press, { ...now, standsFor: "Changed my mind, not th", ready: true })).toBe(
      "forget",
    );
    expect(startPressNow(press, { ...now, cannot: true, ready: true })).toBe("forget");
  });
});
