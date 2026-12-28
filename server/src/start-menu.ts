import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { type Run, runProgram } from "./power";

/**
 * The app in Windows' Start menu (decision 630). Whoever has the download has no npm, and would have to find the folder
 * again each time. Only a press in Settings puts it there or takes it away, for this user alone (scripts/shortcut.ps1).
 */
export interface StartMenu {
  /** Whether a shortcut to this very folder is there; null where there is no Start menu. */
  there(): boolean | null;
  /** Puts it there or takes it away, and says whether that worked. */
  put(on: boolean): Promise<boolean>;
}

/** A shortcut keeps the folder it starts in as Windows writes text, two bytes a letter: one to another copy is not ours. */
export const leadsHere = (link: Buffer, root: string): boolean =>
  link.toString("utf16le").toLowerCase().includes(root.toLowerCase()) ||
  link.subarray(1).toString("utf16le").toLowerCase().includes(root.toLowerCase());

export function startMenu(
  root: string,
  env: NodeJS.ProcessEnv = process.env,
  run: Run = runProgram,
  platform = process.platform,
): StartMenu {
  const programs = path.join(env.APPDATA ?? "", "Microsoft", "Windows", "Start Menu", "Programs");
  const link = path.join(programs, "Idea Tryouts.lnk");
  const there = (): boolean | null => {
    if (platform !== "win32" || !env.APPDATA || !existsSync(programs)) return null;
    return existsSync(link) && leadsHere(readFileSync(link), root);
  };
  return {
    there,
    put: async (on) => {
      if (there() === null) return false;
      const script = path.join(root, "scripts", "shortcut.ps1");
      await run("powershell", [
        "-NoProfile",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
        script,
        "-Folder",
        programs,
        ...(on ? [] : ["-Remove"]),
      ]);
      return there() === on;
    },
  };
}
