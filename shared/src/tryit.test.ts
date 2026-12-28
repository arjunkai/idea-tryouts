import { describe, expect, it } from "vitest";
import { listedState, trySentence } from "./tryit";

describe("what Try it says", () => {
  it("says each ending in the app's words", () => {
    expect(trySentence("gpt-oss-120b", { ok: true, seconds: 2.4 })).toBe("gpt-oss-120b answered in 2 s.");
    expect(trySentence("m", { ok: false, kind: "timeout", message: "x" })).toMatch(/didn't answer in time/);
    expect(trySentence("m", { ok: false, kind: "invalid_output", message: "x" })).toMatch(/not in the form/);
    expect(trySentence("m", { ok: false, kind: "usage_limit", message: "Back by 07:59 UTC." })).toBe(
      "m's allowance is used up for now. Back by 07:59 UTC.",
    );
    expect(
      trySentence("m", { ok: false, kind: "provider_error", message: "a ".repeat(200) }).length,
    ).toBeLessThan(170);
  });
  it("marks a configured model the provider no longer lists", () => {
    expect(listedState("a", ["a", "b"])).toBe("listed");
    expect(listedState("c", ["a", "b"])).toBe("gone");
    expect(listedState("c", null)).toBe("unknown");
  });
});
