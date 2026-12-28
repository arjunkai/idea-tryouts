import { listedState, towerSign } from "@agent-city/shared";
import { describe, expect, it } from "vitest";

describe("a stopped tower's sign", () => {
  it("says a refused key is refused, and keeps For lease for a tower with none", () => {
    // Both ways the providers word it (server/src/providers/cloud.ts).
    expect(towerSign("for_lease", "Groq refused this key. Copy it again from your Groq account.")).toBe(
      "Key refused",
    );
    expect(towerSign("for_lease", "Groq refused the key. Change it in Settings. (401)")).toBe("Key refused");
    expect(towerSign("for_lease", "Groq has no key yet.")).toBe("For lease");
    expect(towerSign("maintenance", "Groq refused the key.")).toBe("Down for maintenance");
  });
});

describe("a model in its provider's list", () => {
  it("is gone only from a list that names others", () => {
    expect(listedState("m1", ["m2"])).toBe("gone");
    expect(listedState("m1", [])).toBe("unknown");
    expect(listedState("m1", null)).toBe("unknown");
  });
});
