import { existsSync } from "node:fs";
import { CAST, generateCandidate, SPARE_HIRES } from "@agent-city/shared";
import { describe, expect, it } from "vitest";
import { faceName, hasOwnFace, SPARE_COATS } from "./faces";

const there = (name: string): boolean =>
  ["dark", "light"].every((look) =>
    ["", "-s"].every((size) =>
      existsSync(new URL(`../public/people/${name}-${look}${size}.webp`, import.meta.url)),
    ),
  );

describe("everybody's face", () => {
  it("is their own for all the app comes with, in both looks and both sizes", () => {
    const ids = [...CAST.flatMap((t) => t.members.map((m) => m.id)), ...SPARE_HIRES.map((h) => h.id)];
    expect(ids.length).toBeGreaterThan(30);
    for (const id of ids) {
      expect(hasOwnFace(id), id).toBe(true);
      expect(there(faceName(id)), id).toBe(true);
    }
    expect(there(faceName(null))).toBe(true);
  });

  it("is a spare one for anybody hired later, in the coat they wear in the town, and always the same", () => {
    for (let i = 0; i < 200; i++) {
      const { id, profile } = generateCandidate("seed", i);
      const coat = profile.look.palette[0];
      const set = SPARE_COATS.indexOf(coat);
      expect(set, coat).toBeGreaterThanOrEqual(0);
      const name = faceName(id, coat);
      expect(name).toMatch(new RegExp(`^spare-${set}-[0-4]$`));
      expect(faceName(id, coat)).toBe(name);
      expect(there(name), name).toBe(true);
    }
  });

  it("is never missing for somebody made by hand, whatever they wear", () => {
    expect(there(faceName("somebody-of-mine", "#123456"))).toBe(true);
  });
});
