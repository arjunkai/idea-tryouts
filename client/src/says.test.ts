import { CAST, SPARE_HIRES } from "@agent-city/shared";
import { describe, expect, it } from "vitest";
import prompts from "../../server/src/prompts.ts?raw";
import { SAYS } from "./says";

describe("what people always say", () => {
  const everybody = [...CAST.flatMap((c) => c.members.map((m) => m.id)), ...SPARE_HIRES.map((h) => h.id)];

  it("has one short line for everybody the app comes with, and for nobody else", () => {
    expect(Object.keys(SAYS).sort()).toEqual([...new Set(everybody)].sort());
    for (const [id, line] of Object.entries(SAYS)) {
      expect(line.length, id).toBeLessThan(60);
      expect(line, id).toMatch(/[.?!]$/);
    }
    expect(new Set(Object.values(SAYS)).size).toBe(Object.keys(SAYS).length);
  });

  it("is in no prompt", () => {
    expect(prompts).not.toMatch(/SAYS|says\.ts/);
    for (const line of Object.values(SAYS)) expect(prompts).not.toContain(line);
  });
});
