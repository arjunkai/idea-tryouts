// Makes "Idea Tryouts.exe" (decision 644) with the C# compiler that comes with every Windows, so nothing has to be installed.
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { WINDOWS_PROGRAM } from "../release-parts.mjs";

const here = import.meta.dirname;
const root = path.resolve(here, "..", "..");

function compiler() {
  const net = path.join(process.env.SystemRoot ?? "C:\\Windows", "Microsoft.NET");
  for (const kind of ["Framework64", "FrameworkArm64", "Framework"]) {
    const at = path.join(net, kind, "v4.0.30319", "csc.exe");
    if (existsSync(at)) return at;
  }
  throw new Error("This Windows has no C# compiler (.NET Framework 4).");
}

/** Writes the program of this version into a folder, and gives back where it stands. */
export function makeProgram(folder, version) {
  const [holder = ""] = readFileSync(path.join(root, "LICENSE"), "utf8").match(/Copyright \(c\) .+/) ?? [];
  const four = [...version.split("."), "0", "0", "0"].slice(0, 4).join(".");
  const to = path.join(folder, WINDOWS_PROGRAM);
  const temp = mkdtempSync(path.join(os.tmpdir(), "idea-tryouts-program-"));
  try {
    // What Windows shows about the file, and what a signature is held to.
    const about = path.join(temp, "about.cs");
    const say = (what, text) => `[assembly: System.Reflection.Assembly${what}(${JSON.stringify(text)})]\n`;
    writeFileSync(
      about,
      say("Title", "Idea Tryouts") +
        say("Product", "Idea Tryouts") +
        say("Copyright", holder.trim()) +
        say("Version", four) +
        say("FileVersion", four) +
        say("InformationalVersion", version),
    );
    const { status, stdout, stderr, error } = spawnSync(
      compiler(),
      [
        "/nologo",
        "/codepage:65001",
        "/target:winexe",
        "/platform:anycpu",
        "/optimize+",
        "/debug-",
        "/warnaserror+",
        `/win32icon:${path.join(root, "client", "public", "agent-city.ico")}`,
        `/win32manifest:${path.join(here, "IdeaTryouts.manifest")}`,
        `/out:${to}`,
        path.join(here, "IdeaTryouts.cs"),
        about,
      ],
      { encoding: "utf8", windowsHide: true },
    );
    if (status !== 0) throw new Error(`The program wasn't made. ${error?.message ?? stdout ?? stderr}`);
    return to;
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}
