import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { WINDOWS_PROGRAM } from "../../scripts/release-parts.mjs";
import { keepProgram } from "../../scripts/swap.mjs";
import { makeProgram } from "../../scripts/windows/program.mjs";

const temp = mkdtempSync(path.join(os.tmpdir(), "idea-tryouts-exe-"));
afterAll(() => rmSync(temp, { recursive: true, force: true }));

/** Says what it was started with, and ends with the number it was given. */
const START = `import { writeFileSync } from "node:fs";
writeFileSync("said.json", JSON.stringify({ args: process.argv.slice(2), cwd: process.cwd(), node: process.execPath }));
process.exit(Number(process.env.END_WITH ?? 0));`;

// Now and then Windows holds every new program back for some 20 seconds before its first line runs: seen in six at once.
const PATIENT = 60_000;

describe.runIf(process.platform === "win32")(
  "the program that starts the download (decision 644)",
  { timeout: PATIENT * 2 },
  () => {
    // As Windows names a second download, with a space, brackets and a letter that isn't English.
    const folder = path.join(temp, "idea-tryouts (1) für mich");
    const run = (args: string[], env: NodeJS.ProcessEnv = {}, at = folder) =>
      spawnSync(path.join(at, WINDOWS_PROGRAM), args, {
        cwd: temp,
        env: { ...process.env, ...env },
        encoding: "utf8",
        timeout: PATIENT,
        windowsHide: true,
      });
    const said = () => JSON.parse(readFileSync(path.join(folder, "said.json"), "utf8"));

    beforeAll(() => {
      mkdirSync(path.join(folder, "scripts"), { recursive: true });
      mkdirSync(path.join(folder, "node"));
      writeFileSync(path.join(folder, "scripts", "start.mjs"), START);
      const own = path.join(folder, "node", "node.exe");
      try {
        linkSync(process.execPath, own);
      } catch {
        copyFileSync(process.execPath, own);
      }
      makeProgram(folder, "1.2.3");
    }, PATIENT);

    it("starts the Node it brings in its own folder, and hands on what was typed as it was typed", () => {
      const { status } = run(["--no-window", "two words", 'a "quote"']);
      expect(status).toBe(0);
      expect(said()).toEqual({
        args: ["--app", "--no-window", "two words", 'a "quote"'],
        cwd: folder,
        node: path.join(folder, "node", "node.exe"),
      });
    });

    it("ends as the start did, and speaks only where nobody else has", () => {
      const known = run(["--no-window"], { END_WITH: "1" });
      expect([known.status, known.stderr]).toEqual([1, ""]);
      const unknown = run(["--no-window"], { END_WITH: "7" });
      expect(unknown.status).toBe(7);
      expect(unknown.stderr).toContain("app.log");
    });

    it("says to unzip it first when it was pressed inside the zip", () => {
      const alone = path.join(temp, "alone");
      mkdirSync(alone);
      copyFileSync(path.join(folder, WINDOWS_PROGRAM), path.join(alone, WINDOWS_PROGRAM));
      const { status, stderr } = run(["--no-window"], {}, alone);
      expect(status).toBe(2);
      expect(stderr).toContain("Unzip it first");
    });

    it("asks for Node where there is none", () => {
      const bare = path.join(temp, "bare");
      mkdirSync(path.join(bare, "scripts"), { recursive: true });
      writeFileSync(path.join(bare, "scripts", "start.mjs"), START);
      copyFileSync(path.join(folder, WINDOWS_PROGRAM), path.join(bare, WINDOWS_PROGRAM));
      const system = path.join(process.env.SystemRoot ?? "C:\\Windows", "System32");
      const { status, stderr } = run(["--no-window"], { PATH: system, Path: system }, bare);
      expect(status).toBe(2);
      expect(stderr).toContain("Node.js 24");
    });

    it("says about itself what it is and which version", () => {
      const file = path.join(folder, WINDOWS_PROGRAM);
      const { stdout } = spawnSync(
        "powershell",
        [
          "-NoProfile",
          "-Command",
          "$v = (Get-Item -LiteralPath $env:ASKED).VersionInfo; $v.ProductName, $v.FileDescription, $v.FileVersion, $v.ProductVersion -join '|'",
        ],
        { env: { ...process.env, ASKED: file }, encoding: "utf8", windowsHide: true },
      );
      expect(stdout.trim()).toBe("Idea Tryouts|Idea Tryouts|1.2.3.0|1.2.3");
    });
  },
);

describe("going back to a version from before that program", () => {
  it("leaves the program there for the pins that start it, and never puts one in place of its own", () => {
    const [root, old] = [path.join(temp, "app"), path.join(temp, "app.before")];
    mkdirSync(root);
    mkdirSync(old);
    keepProgram({ root, old });
    expect(existsSync(path.join(root, WINDOWS_PROGRAM))).toBe(false);
    writeFileSync(path.join(old, WINDOWS_PROGRAM), "newer");
    keepProgram({ root, old });
    expect(readFileSync(path.join(root, WINDOWS_PROGRAM), "utf8")).toBe("newer");
    writeFileSync(path.join(root, WINDOWS_PROGRAM), "its own");
    keepProgram({ root, old });
    expect(readFileSync(path.join(root, WINDOWS_PROGRAM), "utf8")).toBe("its own");
  });
});
