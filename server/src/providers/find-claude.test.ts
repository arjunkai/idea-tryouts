import { describe, expect, it } from "vitest";
import { findClaude, placesOfClaude } from "./find-claude";

const windows = {
  configured: "C:\\Users\\someone\\.local\\bin\\claude.exe",
  home: "C:\\Users\\someone",
  platform: "win32" as const,
  env: {
    PATH: 'C:\\Windows;"D:\\tools with room";.;bin',
    LOCALAPPDATA: "C:\\Users\\someone\\AppData\\Local",
    APPDATA: "C:\\Users\\someone\\AppData\\Roaming",
  },
};
const mac = {
  configured: "/Users/someone/.local/bin/claude.exe",
  home: "/Users/someone",
  platform: "darwin" as const,
  env: { PATH: "/usr/bin:/opt/elsewhere" },
};
const only = (file: string) => (asked: string) => asked === file;

describe("where Claude Code is (decision 630)", () => {
  it("is the configured place first", () => {
    expect(findClaude(windows, () => true)).toBe(windows.configured);
  });

  it("is found however it was installed", () => {
    for (const file of [
      "C:\\Users\\someone\\AppData\\Local\\Microsoft\\WinGet\\Links\\claude.exe",
      "C:\\Users\\someone\\AppData\\Roaming\\npm\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe",
      "D:\\tools with room\\claude.exe",
    ])
      expect(findClaude(windows, only(file)), file).toBe(file);
    for (const file of [
      "/Users/someone/.local/bin/claude",
      "/opt/homebrew/bin/claude",
      "/opt/elsewhere/claude",
    ])
      expect(findClaude(mac, only(file)), file).toBe(file);
  });

  it("is never a script, nor in a folder named from where the app stands", () => {
    for (const file of placesOfClaude(windows)) {
      expect(file).toMatch(/^[A-Z]:\\.*\.exe$/);
    }
  });

  it("is nowhere when it isn't installed", () => {
    expect(findClaude(windows, () => false)).toBeNull();
  });
});
