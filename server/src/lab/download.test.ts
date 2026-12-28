import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { afterEach, describe, expect, it } from "vitest";
import { boundedLines, downloadTo, kickstarterUrlAllowed } from "./download";

/** The lab's download limits, with a scripted fetch: no test reaches the network. */

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const tempDir = (): string => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "agent-city-download-"));
  dirs.push(dir);
  return dir;
};
const serve = (body: string): typeof fetch => (async () => new Response(body)) as typeof fetch;

const collect = async (input: AsyncIterable<Buffer | string>, maxLine?: number, maxTotal?: number) => {
  const out: string[] = [];
  for await (const line of boundedLines(input, maxLine, maxTotal)) out.push(line);
  return out;
};

describe("the lab's downloads", () => {
  it("keeps a finished download under its real name", async () => {
    const file = path.join(tempDir(), "all.json");
    expect(
      await downloadTo("https://example.test/all.json", file, { timeoutMs: 5000, fetch: serve("[1,2]") }),
    ).toBe(true);
    expect(readFileSync(file, "utf8")).toBe("[1,2]");
    expect(existsSync(`${file}.part`)).toBe(false);
  });

  it("stops past its size and leaves no file behind, whole or partial", async () => {
    const file = path.join(tempDir(), "big.json.gz");
    const ok = await downloadTo("https://example.test/big", file, {
      timeoutMs: 5000,
      maxBytes: 10,
      fetch: serve("x".repeat(100)),
    });
    expect(ok).toBe(false);
    expect(existsSync(file)).toBe(false);
    expect(existsSync(`${file}.part`)).toBe(false);
  });

  it("follows the Kickstarter page only to Web Robots' own hosts", () => {
    expect(
      kickstarterUrlAllowed(
        "https://s3.amazonaws.com/weruns/forfun/Kickstarter/Kickstarter_2026-11-12.json.gz",
      ),
    ).toBe(true);
    expect(kickstarterUrlAllowed("https://webrobots.io/Kickstarter_2026.json.gz")).toBe(true);
    expect(kickstarterUrlAllowed("https://weruns.s3.us-east-1.amazonaws.com/Kickstarter.json.gz")).toBe(true);
    expect(kickstarterUrlAllowed("https://evil.example/Kickstarter.json.gz")).toBe(false);
    expect(kickstarterUrlAllowed("https://s3.amazonaws.com/anybody/Kickstarter.json.gz")).toBe(false);
    expect(kickstarterUrlAllowed("https://anybody.s3.amazonaws.com/Kickstarter.json.gz")).toBe(false);
    expect(kickstarterUrlAllowed("https://s3.amazonaws.com.evil.example/Kickstarter.json.gz")).toBe(false);
    expect(kickstarterUrlAllowed("http://s3.amazonaws.com/Kickstarter.json.gz")).toBe(false);
  });
});

describe("boundedLines", () => {
  it("splits lines across chunks, drops a carriage return, and keeps a last line with no newline", async () => {
    const input = Readable.from([Buffer.from('{"a":1}\r\n{"b"'), Buffer.from(":2}\nlast")]);
    expect(await collect(input)).toEqual(['{"a":1}', '{"b":2}', "last"]);
  });

  it("skips a line too long to be a record, even when it spans chunks, and reads on", async () => {
    const input = Readable.from([Buffer.from("ok\nxxxxxx"), Buffer.from("xxxxxx\nfine\n")]);
    expect(await collect(input, 8)).toEqual(["ok", "fine"]);
  });

  it("stops past the size limit", async () => {
    const input = Readable.from([Buffer.from("a\n".repeat(10))]);
    await expect(collect(input, 100, 5)).rejects.toThrow(/unpacked/);
  });
});
