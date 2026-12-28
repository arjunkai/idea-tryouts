import { execFile } from "node:child_process";
import type { AwakeChoice, LidAction, PowerView } from "@agent-city/shared";
import { holdAwake } from "./game/overnight";

/**
 * What the computer does when it is left alone, and keeping it awake while there is work (decision 556).
 * The owner asked what becomes of a round when the computer sleeps (2026-12-24): a round then simply stood
 * still, for seven hours one night, and nothing in the app said that it would.
 */

const LID: readonly LidAction[] = ["nothing", "sleep", "hibernate", "shutdown"];

/**
 * The two values `powercfg /q` ends with, mains then battery. Its words are in the language of Windows, so
 * only the figures are read: the last two in hexadecimal.
 */
export function parseSetting(out: string | null): { mains: number; battery: number } | null {
  const all = [...(out ?? "").matchAll(/:\s*0x([0-9a-f]{8})\s*$/gim)].map((m) =>
    Number.parseInt(m[1] ?? "", 16),
  );
  const [mains, battery] = all.slice(-2);
  return mains === undefined || battery === undefined ? null : { mains, battery };
}

/** "Online,128": the line, and the battery's flags, of which 128 is "there is none". */
export function parseSupply(out: string | null): Pick<PowerView, "onMains" | "battery"> {
  const [line = "", flags = ""] = (out ?? "").trim().toLowerCase().split(",");
  const known = Number.parseInt(flags, 10);
  return {
    onMains: line === "online" ? true : line === "offline" ? false : null,
    battery: line === "offline" || (Number.isFinite(known) && (known & 128) === 0 && known !== 255),
  };
}

/** Runs a program of Windows and gives what it printed, or null. A test hands in its own. */
export type Run = (file: string, args: string[]) => Promise<string | null>;
export const runProgram: Run = (file, args) =>
  new Promise((resolve) =>
    execFile(file, args, { timeout: 8_000, windowsHide: true }, (err, stdout) =>
      resolve(err ? null : stdout),
    ),
  );

/** How the computer is set, or null on one that isn't Windows. */
export async function readPower(
  run: Run = runProgram,
  platform = process.platform,
): Promise<PowerView | null> {
  if (platform !== "win32") return null;
  const [supply, sleep, lid] = await Promise.all([
    run("powershell", [
      "-NoProfile",
      "-Command",
      'Add-Type -AssemblyName System.Windows.Forms; $p = [System.Windows.Forms.SystemInformation]::PowerStatus; "$($p.PowerLineStatus),$([int]$p.BatteryChargeStatus)"',
    ]),
    run("powercfg", ["/q", "SCHEME_CURRENT", "SUB_SLEEP", "STANDBYIDLE"]),
    // Hidden from the plain list on most laptops: /qh shows it.
    run("powercfg", ["/qh", "SCHEME_CURRENT", "SUB_BUTTONS", "LIDACTION"]),
  ]);
  const action = parseSetting(lid);
  const [mains, battery] = [LID[action?.mains ?? -1], LID[action?.battery ?? -1]];
  const view = { ...parseSupply(supply), sleepAfter: parseSetting(sleep) };
  return { ...view, lid: view.battery && mains && battery ? { mains, battery } : null };
}

/** Opens Windows' own page for it. Nothing from the page that asks goes into the command. */
export async function openPowerSettings(
  run: Run = runProgram,
  platform = process.platform,
): Promise<boolean> {
  if (platform !== "win32") return false;
  // explorer answers 1 when it has done as asked, so its answer says nothing.
  await run("explorer.exe", ["ms-settings:powersleep"]);
  return true;
}

/** Programs by which a person puts a computer to sleep: then nobody has to be named. */
const BY_HAND = /^(winlogon|explorer|startmenuexperiencehost|shutdown|logonui)$/i;

/** The program in Windows' record of who asked it to sleep, or null: a timer, the lid, or somebody's own press. */
export function parseCaller(xml: string | null): string | null {
  const path = /Name=['"]ApiCallerName['"]>([^<]+)</.exec(xml ?? "")?.[1];
  const name =
    path
      ?.split("\\")
      .at(-1)
      ?.replace(/\.exe$/i, "")
      .trim() ?? "";
  return name === "" || BY_HAND.test(name) ? null : name.slice(0, 60);
}

/** Which program put the computer to sleep in the last `ms`, as Windows wrote it down. */
export async function whoSlept(
  ms: number,
  run: Run = runProgram,
  platform = process.platform,
): Promise<string | null> {
  if (platform !== "win32") return null;
  // A little before the last look: the request comes seconds before the sleep.
  const within = Math.round(ms + 90_000);
  const query = `*[System[Provider[@Name='Microsoft-Windows-Kernel-Power'] and (EventID=187) and TimeCreated[timediff(@SystemTime) <= ${within}]]]`;
  return parseCaller(await run("wevtutil", ["qe", "System", `/q:${query}`, "/c:1", "/rd:true", "/f:xml"]));
}

/**
 * Holds the computer awake while there is work and lets it go after. Told what is so every few seconds; a gap
 * between two rounds of a run is still work. A closed lid, the power button and a program that asks for sleep
 * are stronger: the round pauses then, and goes on when the computer wakes.
 */
export class KeepAwake {
  private release: (() => void) | null = null;
  private as: AwakeChoice = "off";
  constructor(private readonly hold: (mainsOnly: boolean) => () => void = holdAwake) {}

  look(working: boolean, choice: AwakeChoice): void {
    const want = working ? choice : "off";
    if (want === this.as) return;
    this.as = want;
    this.release?.();
    this.release = want === "off" ? null : this.hold(want === "mains");
  }
  stop(): void {
    this.look(false, "off");
  }
}
