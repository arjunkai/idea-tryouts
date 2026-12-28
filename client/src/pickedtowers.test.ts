import { describe, expect, it } from "vitest";
import { parsePicked, pickedNow } from "./pickedtowers";

describe("the towers picked on Briefs", () => {
  it("keeps the choice, drops a tower that has gone and picks one built since", () => {
    const kept = parsePicked(JSON.stringify({ on: ["mock", "gone"], known: ["mock", "claude", "gone"] }));
    expect(pickedNow(kept, ["claude", "mock", "groq"], ["claude", "groq"])).toEqual(["mock", "groq"]);
    expect(pickedNow(null, ["claude", "mock"], ["claude"])).toEqual(["claude"]);
  });

  it("falls back to the usual towers on anything it can't read", () => {
    for (const bad of [null, "", "{", "[]", '{"on":3}', '{"on":["a"],"known":[1]}'])
      expect(parsePicked(bad)).toBeNull();
  });
});
