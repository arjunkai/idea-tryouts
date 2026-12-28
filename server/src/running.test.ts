import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { clearRunning, noteRunning, openElsewhere } from "./running";

let dir = "";
beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), "ac-running-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const answers = (body: unknown): typeof fetch => (async () => new Response(JSON.stringify(body))) as never;

test("a town another live copy has open is found by its port", async () => {
  expect(await openElsewhere(dir, answers({}))).toBeNull();
  noteRunning(dir, 8790);
  expect(await openElsewhere(dir, answers({ app: "agent-city", pid: process.pid }))).toBe(8790);
});

test("a note left behind stops nobody", async () => {
  noteRunning(dir, 8790);
  // The port is free, something else answers there, or another town's copy has taken it since.
  const refused = (async () => {
    throw new TypeError("fetch failed");
  }) as never;
  expect(await openElsewhere(dir, refused)).toBeNull();
  expect(await openElsewhere(dir, answers({ app: "another" }))).toBeNull();
  expect(await openElsewhere(dir, answers({ app: "agent-city", pid: 1 }))).toBeNull();
  writeFileSync(path.join(dir, "running.json"), "not json");
  expect(await openElsewhere(dir, answers({ app: "agent-city", pid: process.pid }))).toBeNull();
});

test("only the copy that wrote the note takes it away", () => {
  noteRunning(dir, 8790);
  clearRunning(dir);
  expect(() => readFileSync(path.join(dir, "running.json"))).toThrow();
  writeFileSync(path.join(dir, "running.json"), JSON.stringify({ pid: 1, port: 8787 }));
  clearRunning(dir);
  expect(readFileSync(path.join(dir, "running.json"), "utf8")).toContain("8787");
});
