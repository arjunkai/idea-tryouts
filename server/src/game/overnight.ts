import { type ChildProcess, execFile, spawn } from "node:child_process";

/**
 * "Use the graphics card overnight" (research 70, sections 5 and 6; decision 311): Autoplay on
 * local towers until a stop time, checking the machine before each round. It stops at the stop
 * time, when the laptop leaves mains power, after three pauses for heat, or when Ollama has not
 * answered after three waits; it pauses (and tries again) for heat or a missing Ollama, so a
 * passing hiccup doesn't end the night. While it runs Windows is held awake; a closed lid or the
 * power button still sleeps the machine (the owner leaves the lid open).
 */

export interface MachineReading {
  /** True on mains, false on battery, null with no battery (a desktop) or no reading. */
  onMains: boolean | null;
  gpuTempC: number | null;
  /** The card slowing itself for heat (hardware or driver). */
  thermalSlowdown: boolean | null;
  ollamaUp: boolean;
}

/** Pause between rounds at or above this card temperature (research 70). */
export const OVERNIGHT_HOT_C = 85;
export const OVERNIGHT_HEAT_PAUSE_MIN = 5;
export const OVERNIGHT_OLLAMA_WAIT_MIN = 2;
/** Pauses of each kind in a row (with no round between) before the night stops. */
export const OVERNIGHT_MAX_PAUSES = 3;

export interface OvernightCounts {
  heatPauses: number;
  ollamaWaits: number;
}

export type OvernightStep =
  | { kind: "go" }
  | { kind: "pause"; minutes: number; reason: string; count: "heatPauses" | "ollamaWaits" }
  | { kind: "stop"; reason: string };

const clock = (ms: number): string => {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};

/** What to do before the next round of a night run, from the machine's state alone. */
export function overnightStep(
  reading: MachineReading,
  now: number,
  until: number,
  counts: OvernightCounts,
): OvernightStep {
  if (now >= until) return { kind: "stop", reason: `It reached the stop time, ${clock(until)}.` };
  if (reading.onMains === false)
    return {
      kind: "stop",
      reason: "The laptop came off mains power, so the night run stopped to save the battery.",
    };
  if (!reading.ollamaUp) {
    if (counts.ollamaWaits >= OVERNIGHT_MAX_PAUSES)
      return {
        kind: "stop",
        reason: `Ollama didn't answer after ${OVERNIGHT_MAX_PAUSES} waits. Start Ollama, then start the run again.`,
      };
    return {
      kind: "pause",
      minutes: OVERNIGHT_OLLAMA_WAIT_MIN,
      reason: "Ollama isn't answering; waiting for it.",
      count: "ollamaWaits",
    };
  }
  const hot =
    (reading.gpuTempC !== null && reading.gpuTempC >= OVERNIGHT_HOT_C) || reading.thermalSlowdown === true;
  if (hot) {
    if (counts.heatPauses >= OVERNIGHT_MAX_PAUSES)
      return {
        kind: "stop",
        reason: `The graphics card stayed too hot after ${OVERNIGHT_MAX_PAUSES} pauses. Give the laptop more air, then start again.`,
      };
    return {
      kind: "pause",
      minutes: OVERNIGHT_HEAT_PAUSE_MIN,
      reason: `The graphics card is hot${reading.gpuTempC !== null ? ` (${reading.gpuTempC} °C)` : ""}; cooling down.`,
      count: "heatPauses",
    };
  }
  return { kind: "go" };
}

/** One line of `nvidia-smi --query-gpu=temperature.gpu,clocks_event_reasons.hw_thermal_slowdown,clocks_event_reasons.sw_thermal_slowdown`. */
export function parseGpuHeat(out: string): { tempC: number | null; slowdown: boolean | null } {
  const line = out.split(/\r?\n/).find((l) => l.trim().length > 0);
  if (!line) return { tempC: null, slowdown: null };
  const [temp, hw, sw] = line.split(",").map((p) => p.trim());
  const tempC = Number(temp);
  const active = (x: string | undefined) => (x === undefined ? null : x === "Active");
  const h = active(hw);
  const s = active(sw);
  return {
    tempC: Number.isFinite(tempC) && temp !== "" ? tempC : null,
    slowdown: h === null && s === null ? null : h === true || s === true,
  };
}

/**
 * Windows' power line, as `SystemInformation.PowerStatus.PowerLineStatus` says it: "Online" on mains,
 * "Offline" on battery. Not `Win32_Battery.BatteryStatus`: a full battery on mains reads 3, "fully
 * charged", which looks like battery (the code review, decision 311).
 */
export function parsePowerLine(out: string): boolean | null {
  const status = out.trim().split(/\r?\n/)[0]?.trim().toLowerCase();
  if (status === "online") return true;
  if (status === "offline") return false;
  return null;
}

const run = (file: string, args: string[]): Promise<string | null> =>
  new Promise((resolve) =>
    execFile(file, args, { timeout: 10_000, windowsHide: true }, (err, stdout) =>
      resolve(err ? null : stdout),
    ),
  );

/** Reads this machine: mains, the card's heat. Ollama's answer comes from its provider. */
export async function readMachine(ollamaUp: () => Promise<boolean>): Promise<MachineReading> {
  const [battery, heat, up] = await Promise.all([
    process.platform === "win32"
      ? run("powershell", [
          "-NoProfile",
          "-Command",
          "Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.SystemInformation]::PowerStatus.PowerLineStatus",
        ])
      : Promise.resolve(null),
    run("nvidia-smi", [
      "--query-gpu=temperature.gpu,clocks_event_reasons.hw_thermal_slowdown,clocks_event_reasons.sw_thermal_slowdown",
      "--format=csv,noheader,nounits",
    ]),
    ollamaUp().catch(() => false),
  ]);
  const gpu = heat === null ? { tempC: null, slowdown: null } : parseGpuHeat(heat);
  return {
    onMains: battery === null ? null : parsePowerLine(battery),
    gpuTempC: gpu.tempC,
    thermalSlowdown: gpu.slowdown,
    ollamaUp: up,
  };
}

/**
 * Holds Windows and its screen awake until the returned function is called, through a hidden
 * PowerShell that calls `SetThreadExecutionState` (continuous, system and display required) every
 * 50 s and ends with this process. The display too: on a Modern Standby laptop the screen's idle
 * timeout starts standby whatever "system required" says, and in standby the graphics card is held
 * to 24 W of 55 (measured 2026-12-18, decision 342). `mainsOnly` lets go within half a minute of
 * the plug coming out, and holds again when it is back.
 */
function windowsAwake(pid: number, mainsOnly: boolean): string[] {
  const script = [
    "Add-Type -Namespace W -Name P -MemberDefinition '[DllImport(\"kernel32.dll\")] public static extern uint SetThreadExecutionState(uint f);'",
    `$parent = ${pid}`,
    ...(mainsOnly ? ["Add-Type -AssemblyName System.Windows.Forms"] : []),
    // 0x80000003: from now on, the system and the display. 0x80000000: neither any more.
    mainsOnly
      ? "while (Get-Process -Id $parent -ErrorAction SilentlyContinue) { $f = if ([System.Windows.Forms.SystemInformation]::PowerStatus.PowerLineStatus -eq 'Offline') { 2147483648 } else { 2147483651 }; [W.P]::SetThreadExecutionState([uint32]$f) | Out-Null; Start-Sleep -Seconds 25 }"
      : "while (Get-Process -Id $parent -ErrorAction SilentlyContinue) { [W.P]::SetThreadExecutionState([uint32]2147483651) | Out-Null; Start-Sleep -Seconds 50 }",
  ].join("; ");
  return ["-NoProfile", "-WindowStyle", "Hidden", "-Command", script];
}

/**
 * The program that holds this computer awake for as long as the process `pid` runs, or null where there is none. A Mac brings
 * its own, `caffeinate` (646): `-s` holds it only while it is plugged in, `-i` on battery too, `-w` ends it with the app. Its
 * screen may go dark, which on a Mac stops no work.
 */
export function awakeProgram(
  platform: NodeJS.Platform,
  pid: number,
  mainsOnly: boolean,
): { file: string; args: string[] } | null {
  if (platform === "win32") return { file: "powershell", args: windowsAwake(pid, mainsOnly) };
  if (platform === "darwin")
    return { file: "/usr/bin/caffeinate", args: [mainsOnly ? "-s" : "-i", "-w", String(pid)] };
  return null;
}

/** Holds the computer awake until the returned function is called. */
export function holdAwake(mainsOnly = false): () => void {
  const program = awakeProgram(process.platform, process.pid, mainsOnly);
  if (!program) return () => undefined;
  let child: ChildProcess | null = null;
  try {
    child = spawn(program.file, program.args, {
      stdio: "ignore",
      windowsHide: true,
    });
    child.on("error", () => undefined);
  } catch {
    child = null;
  }
  return () => {
    child?.kill();
    child = null;
  };
}
