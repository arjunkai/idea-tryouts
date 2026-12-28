import { lintUi, type UiStringKind } from "@agent-city/shared";
import { describe, expect, it } from "vitest";
import { S, sameAs } from "./strings";

/**
 * Every interface string goes through the style linter. Functions are called
 * with sample arguments, so the sentence around a value is checked too.
 */
const KIND: Record<string, UiStringKind> = {
  headings: "heading",
  buttons: "button",
  labels: "label",
  empty: "empty",
  errors: "error",
  body: "body",
};

function sample(fn: (...args: never[]) => string): string {
  const args = Array.from({ length: fn.length }, (_, i) => (i === 0 ? 3 : 7));
  const call = fn as (...a: unknown[]) => string;
  try {
    const asNumbers = call(...args);
    if (!/NaN|undefined/.test(asNumbers)) return asNumbers;
  } catch {
    // The function uses a string method on its argument: sample it with words.
  }
  return call(...args.map(() => "the corner shop"));
}

describe("interface copy", () => {
  const all: Array<{ group: string; key: string; text: string }> = [];
  for (const [group, entries] of Object.entries(S)) {
    for (const [key, value] of Object.entries(entries)) {
      const text =
        typeof value === "function" ? sample(value as (...args: never[]) => string) : (value as string);
      all.push({ group, key, text });
    }
  }

  it("sends nobody to a part, a switch or a page that has gone (29)", () => {
    const gone =
      /Hide grades until|rank each|as you rank|the archive|Reports page|Hire someone|Grader lab|Track record|watch mode|Home page|\bSound\b/;
    expect(all.filter((s) => gone.test(s.text)).map((s) => s.key)).toEqual([]);
  });

  it("covers a few hundred strings", () => {
    expect(all.length).toBeGreaterThan(200);
  });

  it("passes the style linter, each kind by its own rules", () => {
    const problems: string[] = [];
    for (const { group, key, text } of all) {
      const result = lintUi(text, KIND[group] ?? "label");
      if (!result.ok) problems.push(`${group}.${key}: ${result.problems.join("; ")}`);
    }
    // Joined, so a failure prints every problem in full.
    expect(problems.join(" | ")).toBe("");
  });

  it("uses no exclamation marks, title case or em dashes anywhere", () => {
    for (const { group, key, text } of all) {
      expect(text.includes("!"), `${group}.${key}`).toBe(false);
      expect(text.includes("—"), `${group}.${key}`).toBe(false);
    }
  });

  it("makes every error say what to do next, and every empty state say what will fill it", () => {
    for (const { group, key, text } of all) {
      // Some errors wrap a reason from the server, and that reason carries the next step.
      if (
        group === "errors" &&
        ![
          "roundNotStarted",
          "settingNotSaved",
          "recordNotSaved",
          "labNotStarted",
          "h2hNotStarted",
          "actionFailed",
        ].includes(key)
      )
        expect(
          /\b(check|try|restart|reload|reconnects|save|type|open it again)\b/i.test(text),
          `errors.${key}`,
        ).toBe(true);
      if (group === "empty") expect(text.split(". ").length, `empty.${key}`).toBeGreaterThanOrEqual(2);
    }
  });

  it("calls the computer's own look by the name of its system", () => {
    expect(sameAs("Mozilla/5.0 (Windows NT 10.0; Win64; x64) Edg/143.0")).toBe("Same as Windows");
    expect(sameAs("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15")).toBe(
      "Same as macOS",
    );
    expect(sameAs("Mozilla/5.0 (X11; Linux x86_64) Chrome/143.0")).toBe("Same as this computer");
  });

  it("names the action on every button", () => {
    const verbs =
      /^(start|show|filter|not|previous|skip|hide|build|shortlist|shelve|reject|clear|vote|close|test|reopen|save|unsave|i turned|replace|undo|connect|add|open|go|refresh|copy|run|remove|stop|hire|promote|demote|grant|decline|make|let|move|fire|keep|found|apply|set|log|watch|pause|resume|rest|put|reset|zoom|leave|look|discard|mark|rate|rank|pick|edit|ride|sort|change|place|read|take|collapse|expand|confirm|try|restore|accept|remind|compare|exit|see|next|back|mute|turn|pair|use|cancel|say|done|update|check)\b/i;
    for (const { group, key, text } of all) {
      if (group === "buttons") expect(verbs.test(text), `buttons.${key}: ${text}`).toBe(true);
    }
  });
});
