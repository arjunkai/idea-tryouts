import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * Where Claude Code is on this computer (630). The path in config/providers.json comes first; after it the places its own
 * installers use, and the folders of PATH. It is started directly, with no shell, so npm's `claude.cmd` won't do: beside it
 * lies the program that it starts.
 */
export function placesOfClaude(input: {
  configured: string;
  env: NodeJS.ProcessEnv;
  home?: string;
  platform?: NodeJS.Platform;
}): string[] {
  const { configured, env, home = os.homedir(), platform = process.platform } = input;
  const windows = platform === "win32";
  const p = windows ? path.win32 : path.posix;
  const name = windows ? "claude.exe" : "claude";
  const folders = (env.PATH ?? env.Path ?? "")
    .split(windows ? ";" : ":")
    .map((f) => f.trim().replace(/^"|"$/g, ""))
    // A folder named from where the app stands could hold anybody's program.
    .filter((f) => p.isAbsolute(f));
  const local = env.LOCALAPPDATA ?? p.join(home, "AppData", "Local");
  const roaming = env.APPDATA ?? p.join(home, "AppData", "Roaming");
  const usual = windows
    ? [p.join(home, ".local", "bin"), p.join(local, "Microsoft", "WinGet", "Links"), p.join(roaming, "npm")]
    : [p.join(home, ".local", "bin"), "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin"];
  const places = [configured];
  for (const folder of [...usual, ...folders]) {
    places.push(p.join(folder, name));
    if (windows) places.push(p.join(folder, "node_modules", "@anthropic-ai", "claude-code", "bin", name));
  }
  return [...new Set(places)];
}

/** The first of them that is there, or null. */
export const findClaude = (
  input: Parameters<typeof placesOfClaude>[0],
  there: (file: string) => boolean = existsSync,
): string | null => placesOfClaude(input).find(there) ?? null;
