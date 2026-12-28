import { describe, expect, it } from "vitest";
import { stampIcons } from "../icon-stamp";
import page from "../index.html?raw";

describe("the icons' addresses", () => {
  it("carry their content, so a new logo is never an old address", () => {
    const first = stampIcons(page, (file) => `one-${file.length}`);
    const next = stampIcons(page, (file) => `two-${file.length}`);
    const icons = [...first.matchAll(/<link rel="(?:icon|apple-touch-icon)" href="([^"]+)"/g)].map(
      (m) => m[1],
    );
    expect(icons).toHaveLength(3);
    for (const href of icons) expect(href).toMatch(/^\/[a-z0-9.-]+\?v=one-\d+$/);
    expect(next).not.toBe(first);
  });

  it("changes nothing else on the page", () => {
    expect(stampIcons(page, () => "x").replaceAll("?v=x", "")).toBe(page);
  });
});
