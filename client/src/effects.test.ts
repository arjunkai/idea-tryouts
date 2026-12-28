import { describe, expect, it } from "vitest";

/**
 * What an effect gives back is run by React as its clean-up. `useEffect(() => box.scrollIntoView())` gave back nothing for
 * years; Chrome now gives a promise there, and leaving the flat town made the whole app black (2026-12-27). The types still
 * say `void`, so nothing but this finds it: a call to the browser stands in braces.
 */
const FILES = import.meta.glob(["./**/*.{ts,tsx}", "!**/*.test.*"], {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;
/** An effect without braces that calls something of an object, except a `ref.current()` or a subscription (`world.onEvent`), which are ours. */
const GIVES_BACK =
  /use(?:Layout|Insertion)?Effect\(\s*\(\) =>\s*(?![\s{(])[^;,]*?\.(?!current\(|on[A-Z])\w+\(/g;

describe("an effect gives React nothing but a clean-up", () => {
  it("finds one that gives back what the browser answers", () => {
    expect(
      "useEffect(() => spot?.scrollIntoView({ block: 'nearest' }), [spot]);".match(GIVES_BACK),
    ).not.toBeNull();
    expect("useEffect(() => {\n  spot?.scrollIntoView();\n}, [spot]);".match(GIVES_BACK)).toBeNull();
    expect("useEffect(() => () => made.dispose(), [made]);".match(GIVES_BACK)).toBeNull();
  });
  it("and there is none in the app", () => {
    expect(Object.keys(FILES).length).toBeGreaterThan(100);
    const found = Object.entries(FILES).flatMap(([file, text]) =>
      (text.match(GIVES_BACK) ?? []).map((m) => `${file}: ${m}`),
    );
    expect(found).toEqual([]);
  });
});
