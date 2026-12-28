import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

/** scripts/browser-check.mjs against a stand-in for Chrome: a failed step stops the run cleanly. */

const ROOT = fileURLToPath(new URL("../../..", import.meta.url));
const SCRIPT = path.join(ROOT, "scripts", "browser-check.mjs");
const FAKE = fileURLToPath(new URL("./fake-chrome.mjs", import.meta.url));

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) rmSync(dirs.pop() as string, { recursive: true, force: true });
});

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function check(
  steps: unknown[],
  env: Record<string, string>,
): Promise<{ code: number | null; out: string; err: string; temp: string; pidFile: string }> {
  const temp = mkdtempSync(path.join(os.tmpdir(), "browser-check-test-"));
  dirs.push(temp);
  const stepsFile = path.join(temp, "steps.json");
  writeFileSync(stepsFile, JSON.stringify(steps));
  const pidFile = path.join(temp, "fake.pid");
  // Chrome's profile goes under the system's temporary folder: point that at the test's own, to look in after.
  const child = spawn(process.execPath, [SCRIPT, "1286", "800", stepsFile], {
    env: { ...process.env, TEMP: temp, TMP: temp, TMPDIR: temp, FAKE_CHROME_PID_FILE: pidFile, ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let out = "";
  let err = "";
  child.stdout.on("data", (d) => {
    out += String(d);
  });
  child.stderr.on("data", (d) => {
    err += String(d);
  });
  const code = await new Promise<number | null>((resolve) => child.once("exit", resolve));
  return { code, out, err, temp, pidFile };
}

const profilesLeft = (temp: string): string[] => readdirSync(temp).filter((name) => name.startsWith("cdp-"));

describe("the browser check script", () => {
  it("stops on a step Chrome answers with an error: a message, exit code 1, Chrome stopped and its profile gone", async () => {
    const run = await check([{ goto: "about:blank", settle: 10 }, { shot: "never.png" }, { eval: "1 + 1" }], {
      CHROME_PATH: FAKE,
      FAKE_CHROME_FAIL: "Page.captureScreenshot",
    });
    expect(run.err).toContain("Page.captureScreenshot: Unable to do Page.captureScreenshot");
    expect(run.err).not.toContain("TypeError");
    expect(run.code).toBe(1);
    expect(run.out).not.toContain("eval:");
    expect(profilesLeft(run.temp)).toEqual([]);
    expect(existsSync(run.pidFile)).toBe(true);
    expect(alive(Number(readFileSync(run.pidFile, "utf8")))).toBe(false);
  }, 30_000);

  it("runs every step and cleans up the same way when nothing fails", async () => {
    const run = await check([{ goto: "about:blank", settle: 10 }, { eval: "1 + 1" }], { CHROME_PATH: FAKE });
    expect(run.err).toBe("");
    expect(run.code).toBe(0);
    expect(run.out).toContain("eval:");
    expect(profilesLeft(run.temp)).toEqual([]);
    expect(alive(Number(readFileSync(run.pidFile, "utf8")))).toBe(false);
  }, 30_000);

  it("says so at once when there is no Chrome at the path given", async () => {
    const started = performance.now();
    const run = await check([{ eval: "1" }], { CHROME_PATH: path.join(ROOT, "no-such-chrome.exe") });
    expect(run.code).toBe(1);
    expect(run.err).toContain("Chrome did not start");
    expect(profilesLeft(run.temp)).toEqual([]);
    expect(performance.now() - started).toBeLessThan(8000);
  }, 30_000);
});
