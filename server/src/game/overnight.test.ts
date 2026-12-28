import { describe, expect, it } from "vitest";
import {
  type MachineReading,
  OVERNIGHT_HOT_C,
  OVERNIGHT_MAX_PAUSES,
  overnightStep,
  parseGpuHeat,
  parsePowerLine,
} from "./overnight";

const fine: MachineReading = { onMains: true, gpuTempC: 62, thermalSlowdown: false, ollamaUp: true };
const none = { heatPauses: 0, ollamaWaits: 0 };
const until = 10_000;

describe("the night run's checks before each round (decision 311)", () => {
  it("goes on a cool machine on mains before the stop time, and on a desktop with no battery", () => {
    expect(overnightStep(fine, 0, until, none)).toEqual({ kind: "go" });
    expect(
      overnightStep({ ...fine, onMains: null, gpuTempC: null, thermalSlowdown: null }, 0, until, none).kind,
    ).toBe("go");
  });

  it("stops at the stop time and on battery", () => {
    const late = overnightStep(fine, until, until, none);
    expect(late.kind).toBe("stop");
    if (late.kind === "stop") expect(late.reason).toContain("stop time");
    const battery = overnightStep({ ...fine, onMains: false }, 0, until, none);
    expect(battery.kind).toBe("stop");
    if (battery.kind === "stop") expect(battery.reason).toContain("mains");
  });

  it("pauses for heat or a slowing card, and stops after three pauses", () => {
    const hot = overnightStep({ ...fine, gpuTempC: OVERNIGHT_HOT_C }, 0, until, none);
    expect(hot).toMatchObject({ kind: "pause", count: "heatPauses" });
    expect(overnightStep({ ...fine, thermalSlowdown: true }, 0, until, none).kind).toBe("pause");
    expect(overnightStep({ ...fine, gpuTempC: OVERNIGHT_HOT_C - 1 }, 0, until, none).kind).toBe("go");
    const third = overnightStep({ ...fine, gpuTempC: 90 }, 0, until, {
      ...none,
      heatPauses: OVERNIGHT_MAX_PAUSES,
    });
    expect(third.kind).toBe("stop");
  });

  it("waits for Ollama before giving up on it", () => {
    expect(overnightStep({ ...fine, ollamaUp: false }, 0, until, none)).toMatchObject({
      kind: "pause",
      count: "ollamaWaits",
    });
    const gone = overnightStep({ ...fine, ollamaUp: false }, 0, until, {
      ...none,
      ollamaWaits: OVERNIGHT_MAX_PAUSES,
    });
    expect(gone.kind).toBe("stop");
    if (gone.kind === "stop") expect(gone.reason).toContain("Start Ollama");
  });
});

describe("reading the machine", () => {
  it("reads nvidia-smi's heat line", () => {
    expect(parseGpuHeat("61, Not Active, Not Active\n")).toEqual({ tempC: 61, slowdown: false });
    expect(parseGpuHeat("88, Active, Not Active")).toEqual({ tempC: 88, slowdown: true });
    expect(parseGpuHeat("70, Not Active, Active")).toEqual({ tempC: 70, slowdown: true });
    expect(parseGpuHeat("")).toEqual({ tempC: null, slowdown: null });
    expect(parseGpuHeat("[N/A], [N/A]")).toEqual({ tempC: null, slowdown: false });
  });

  it("reads Windows' power line as mains or not", () => {
    expect(parsePowerLine("Online\r\n")).toBe(true);
    expect(parsePowerLine("Offline")).toBe(false);
    expect(parsePowerLine("Unknown")).toBeNull();
    expect(parsePowerLine("")).toBeNull();
  });
});
