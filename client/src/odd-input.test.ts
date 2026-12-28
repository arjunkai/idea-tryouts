import { type FeedItem, initialState } from "@agent-city/shared";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { feedLines } from "./feedlines";
import { plainNumber, wholeBetween, wholeNumber } from "./number";
import { parsePicked, pickedNow } from "./pickedtowers";
import { PAGE_IDS, parseRoute } from "./routes";

/** Thousands of odd inputs where one was tried before (fast-check, tests only; 2026-12-22). */
describe("whatever is typed", () => {
  it("is read as that number or as none, never as another", () => {
    const typed = fc.oneof(
      fc.string({ maxLength: 20 }),
      fc.stringMatching(/^[-+ ]?[0-9.,e]{0,14} ?$/),
      fc.double().map(String),
      fc.integer().map(String),
    );
    fc.assert(
      fc.property(typed, (text) => {
        const whole = wholeNumber(text);
        if (whole !== null) expect(Number(text)).toBe(whole);
        const plain = plainNumber(text);
        if (plain !== null) expect(Number(text)).toBe(plain);
        const held = wholeBetween(text, 1, 50);
        if (held !== null) expect(held >= 1 && held <= 50 && Number.isInteger(held)).toBe(true);
      }),
      { numRuns: 2000 },
    );
  });

  it("as an address opens a page the app has", () => {
    fc.assert(
      fc.property(fc.string({ unit: "grapheme", maxLength: 60 }), fc.boolean(), (rest, wide) => {
        for (const hash of [`#/${rest}`, `#/board/${rest}`, rest]) {
          const route = parseRoute(hash, wide, null);
          if (route.view === "page") expect(PAGE_IDS).toContain(route.page);
        }
      }),
    );
  });

  it("in the browser's storage never breaks the towers picked", () => {
    fc.assert(
      fc.property(fc.oneof(fc.string(), fc.json()), (text) => {
        expect(pickedNow(parsePicked(text), ["a", "b"], ["a"]).every((t) => ["a", "b"].includes(t))).toBe(
          true,
        );
      }),
    );
  });
});

describe("lists", () => {
  it("fold the feed without losing a line", () => {
    const state = initialState();
    const item = fc.record({
      kind: fc.constantFrom("call.failed", "season.ended"),
      text: fc.constantFrom("The season is over.", "It broke.", "Nothing came."),
      towerId: fc.constantFrom("t1", "t2", null),
    });
    fc.assert(
      fc.property(fc.array(item, { maxLength: 60 }), (items) => {
        const lines = feedLines(
          state,
          items.map((x, seq) => ({ ...x, seq, ts: seq })) as unknown as FeedItem[],
          100,
        );
        expect(lines.reduce((n, l) => n + l.times, 0)).toBe(items.length);
      }),
    );
  });
});
