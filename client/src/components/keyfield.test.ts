import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";

// Edge, whose window the app runs in, put a second eye into the key field and asked "Save your password?".
it("has no password field anywhere, so that no browser offers to save a key", () => {
  const src = path.resolve(import.meta.dirname, "..");
  const files = readdirSync(src, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".tsx"));
  expect(files.length).toBeGreaterThan(50);
  expect(
    files.filter((f) => /type=[{"][^}>]*password/.test(readFileSync(path.join(src, f), "utf8"))),
  ).toEqual([]);
  expect(readFileSync(path.join(src, "styles.css"), "utf8")).toMatch(
    /input\.keydots \{\s*-webkit-text-security: disc;/,
  );
});
