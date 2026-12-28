import { describe, expect, it } from "vitest";

/**
 * Pages that went into another (decision 561). A sentence that sends somebody to one of them sends them nowhere, and most
 * were written far from the page: by the server, the town, the phone.
 */
const FILES = import.meta.glob(
  ["./**/*.{ts,tsx}", "../../server/src/**/*.ts", "../../shared/src/**/*.ts", "!**/*.test.*"],
  {
    query: "?raw",
    import: "default",
    eager: true,
  },
) as Record<string, string>;
const GONE =
  /\b(Idea board|Saved ideas|My ideas|Track record|Found a tower|Calls page)\b|\b(on|to|in|under|from) (Decide|Staff|Reports|Profile|Briefs|Office)\b/;
const OLD_LINK = /#\/(decide|staff|office|reports|calls|profile)\b/;
/** Words of the code itself: not a comment, whole or at the end of a line. */
const said = (line: string): string =>
  /^\s*(\/\/|\*|\/\*|\{\/\*)/.test(line) ? "" : line.replace(/\s\/\/ .*$/, "");

describe("no sentence or link leads to a page that is gone", () => {
  it("reads the app, the server and what they share", () => {
    expect(Object.keys(FILES).length).toBeGreaterThan(200);
    const found = Object.entries(FILES)
      // The table of where each went names them all.
      .filter(([file]) => !file.endsWith("/routes.ts"))
      .flatMap(([file, text]) =>
        text.split("\n").flatMap((line, i) => {
          const words = said(line);
          const quoted = words.match(/"[^"]*"|`[^`]*`|`[^`]*$|>[^<{]*</g) ?? [];
          return quoted.some((q) => GONE.test(q)) || OLD_LINK.test(words)
            ? [`${file}:${i + 1} ${line.trim()}`]
            : [];
        }),
      );
    expect(found).toEqual([]);
  });
});
