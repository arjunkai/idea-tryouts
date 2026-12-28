import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * The notes Claude reads before it works here. The root's are read in every session, and grew from 96 to 668 lines in
 * four weeks, with one point in seven wrong, clashing or said twice (2026-12-26). What only one part of the code needs
 * stands in a CLAUDE.md in that part's folder, which loads only there.
 */
const ROOT = path.resolve(fileURLToPath(new URL("../../", import.meta.url)));
const MOST_IN_ROOT = 200;
const MOST_BESIDE_CODE = 150;
/** Not written here, or not notes. Folders that start with a dot are left out as well: other copies of the code lie there. */
const LEFT_OUT = new Set(["node_modules", "dist", "data", "fixtures", "release"]);

const notesIn = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const at = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name.startsWith(".") || LEFT_OUT.has(entry.name) ? [] : notesIn(at);
    return entry.name === "CLAUDE.md" ? [at] : [];
  });

describe("the notes for Claude", () => {
  it("stay short: 200 lines in the root, 150 beside the code", () => {
    const files = notesIn(ROOT);
    expect(files).toContain(path.join(ROOT, "CLAUDE.md"));
    const tooLong = files.flatMap((file) => {
      const lines = readFileSync(file, "utf8").trimEnd().split("\n").length;
      const most = path.dirname(file) === ROOT ? MOST_IN_ROOT : MOST_BESIDE_CODE;
      return lines > most
        ? `${path.relative(ROOT, file)} has ${lines} lines, and ${most} is the most: take a line out, or move it beside the code it is about`
        : [];
    });
    expect(tooLong).toEqual([]);
  });

  /** On 2026-12-26 a redesign took fourteen named things out of the code, and the notes went on naming them. */
  it("name nothing that is gone from the code", () => {
    const code: string[] = [];
    const paths: string[] = [];
    const walk = (dir: string): void => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const at = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          // the recordings are named in the notes, and too large to read
          if (!entry.name.startsWith(".") && (entry.name === "fixtures" || !LEFT_OUT.has(entry.name)))
            walk(at);
          continue;
        }
        paths.push(path.relative(ROOT, at).replaceAll("\\", "/"));
        if (
          /\.(?:tsx?|mjs|css|json)$/.test(entry.name) &&
          !/^package-lock|^claude-notes/.test(entry.name) &&
          !at.includes(`${path.sep}fixtures${path.sep}`)
        )
          code.push(readFileSync(at, "utf8"));
      }
    };
    walk(ROOT);
    const all = code.join("\n");
    const isThere = (named: string, file: string): boolean => {
      if (/^[\w./*-]+\.(?:tsx?|mjs|css|jsonl?|md)$/.test(named)) {
        const ends = new RegExp(
          `(?:^|/)${named
            .replace(/^(?:\.\.?\/)+/, "")
            .replaceAll(".", "\\.")
            .replaceAll("*", "[^/]*")}$`,
        );
        // `data/` is the owner's own and in no copy; another folder than this one can't be looked into from a test.
        return (
          named.startsWith("data/") ||
          named.startsWith("../") ||
          paths.some((p) => ends.test(p)) ||
          existsSync(path.join(path.dirname(file), named))
        );
      }
      const name = named.match(/^\.?([A-Za-z_]\w{3,})(?:\(.*\))?$/)?.[1];
      return name === undefined || all.includes(name) || paths.some((p) => p.endsWith(`.${name}`));
    };
    const gone = notesIn(ROOT).flatMap((file) =>
      [...readFileSync(file, "utf8").matchAll(/`([^`\n]+)`/g)]
        .map(([, named = ""]) => named)
        .filter((named) => !isThere(named, file))
        .map((named) => `${path.relative(ROOT, file)} names ${named}, which isn't in the code any more`),
    );
    expect(gone).toEqual([]);
  });
});
