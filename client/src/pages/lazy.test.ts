import { createElement } from "react";
import { renderToStaticMarkup, renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { isChunkGone, PageSlot, pageOf, warmPage } from "./lazy";

describe("a page whose code is already here", () => {
  it("is drawn at once, with no loading line first", async () => {
    const Page = pageOf("test-page", async () => () => createElement("p", null, "the page itself"));
    const draw = () => renderToString(createElement(PageSlot, { page: "x" } as never, createElement(Page)));
    // Not fetched yet: the loading line stands in for it.
    expect(draw()).not.toContain("the page itself");
    warmPage("test-page");
    await new Promise((done) => setTimeout(done, 0));
    expect(renderToStaticMarkup(createElement(Page))).toContain("the page itself");
    expect(draw()).toContain("the page itself");
  });
});

/**
 * A page that cannot be shown says which of two things happened. Told to reload for a stale tab
 * when the page itself is at fault, the user would reload for ever.
 */
describe("a page that cannot be shown", () => {
  it("knows a page's file that did not arrive, in each browser's own words", () => {
    for (const message of [
      "Failed to fetch dynamically imported module: http://127.0.0.1:8787/assets/Board-abc123.js",
      "error loading dynamically imported module: http://127.0.0.1:8787/assets/Board-abc123.js",
      "Importing a module script failed.",
      "TypeError: Failed to fetch",
    ])
      expect(isChunkGone(new Error(message)), message).toBe(true);
    expect(isChunkGone("Failed to fetch dynamically imported module")).toBe(true);
  });

  it("does not take a fault in drawing the page for a missing file", () => {
    for (const error of [
      new TypeError("Cannot read properties of undefined (reading 'letter')"),
      new RangeError("Maximum call stack size exceeded"),
      new Error("Rendered more hooks than during the previous render."),
      "something else",
      null,
      undefined,
    ])
      expect(isChunkGone(error), String(error)).toBe(false);
  });
});
