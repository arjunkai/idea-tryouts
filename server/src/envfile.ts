/**
 * Setting one key in `.env` from the app (decision 428): every other line, comment and blank kept
 * as it was, the file written whole to a temporary file beside it and renamed over it, so a crash
 * never leaves half a file. A value is never logged, never sent back to a page, and never holds a
 * line break, a quote or a space that would let it write a second line.
 */
import { existsSync, readFileSync } from "node:fs";
import { writeWhole } from "./wholefile";

/** A provider's key as `.env` may hold it: printable, no spaces, quotes or line breaks, 8 to 400 characters. */
export function keyLooksRight(value: string): boolean {
  return /^[\x21-\x7e]{8,400}$/.test(value) && !/["'`\\#]/.test(value);
}

/** A variable's name as `.env` may hold it. */
const NAME = /^[A-Z][A-Z0-9_]{1,63}$/;

/**
 * `.env`'s text with `name` set to `value`, or its line taken out when `value` is null. The first
 * line that sets the name (with or without `export `) is replaced; later ones are removed, so the
 * file never says two things. A new name goes at the end.
 */
export function withEnvLine(text: string, name: string, value: string | null): string {
  if (!NAME.test(name)) throw new Error(`Not a variable name: ${name}`);
  if (value !== null && !keyLooksRight(value)) throw new Error("That doesn't look like a key.");
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = text === "" ? [] : text.split(/\r?\n/);
  const sets = new RegExp(`^\\s*(?:export\\s+)?${name}\\s*=`);
  const out: string[] = [];
  let done = false;
  for (const line of lines) {
    if (!sets.test(line)) {
      out.push(line);
      continue;
    }
    if (!done && value !== null) out.push(`${name}=${value}`);
    done = true;
  }
  if (!done && value !== null) {
    // Keep a trailing blank line last, as the file had it.
    const last = out.length > 0 && out[out.length - 1] === "" ? out.pop() : undefined;
    out.push(`${name}=${value}`);
    if (last !== undefined) out.push(last);
  }
  return out.join(eol);
}

/** Set (or with null, remove) one variable in the `.env` at `file`, atomically. */
export function setEnvVar(file: string, name: string, value: string | null): void {
  const text = existsSync(file) ? readFileSync(file, "utf8") : "";
  const next = withEnvLine(text, name, value);
  writeWhole(file, next.endsWith("\n") || next === "" ? next : `${next}\n`, { mode: 0o600 });
}
