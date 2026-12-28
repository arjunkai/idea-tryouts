import type { Tryout } from "@agent-city/shared";
import { describe, expect, it } from "vitest";
import { S } from "../strings";
import { countWords } from "./tryout";

const t = (over: Partial<Tryout>): Tryout =>
  ({ byHand: true, log: null, yes: 0, no: 0, of: 5, need: 3, end: null, full: false, ...over }) as Tryout;

describe("what a count says in one line, beside another idea's", () => {
  it("keeps the count beside its result", () => {
    const line = countWords(t({ yes: 3, no: 2, full: true, end: "build" }));
    expect(line).toContain(S.body.tryBuild);
    expect(line).toContain(S.body.tryTally(3, 2, 5));
  });
  it("says that nobody was asked, and how many were while it goes on", () => {
    expect(countWords(t({}))).toBe(S.body.nobodyAsked);
    expect(countWords(t({ yes: 1 }))).toBe(S.body.tryTally(1, 0, 5));
  });
});
