import { type PowerView, sleepsBefore } from "@agent-city/shared";
import { afterEach, describe, expect, it } from "vitest";
import { buildServer } from "./api/server";
import { awakeProgram } from "./game/overnight";
import {
  KeepAwake,
  openPowerSettings,
  parseCaller,
  parseSetting,
  parseSupply,
  readPower,
  whoSlept,
} from "./power";
import { testApp } from "./testing/harness";

/** What `powercfg` prints on a German Windows: only the figures may be read. */
const SLEEP = `GUID des Energieschemas: 27fa6203-3987-4dcc-918d-748559d549ec  (Leistung)
      Minimal mögliche Einstellung: 0x00000000
      Maximal mögliche Einstellung: 0xffffffff
      Mögliche Einstellungsinkremente: 0x00000001
    Index der aktuellen Wechselstromeinstellung: 0x00000000
    Index der aktuellen Gleichstromeinstellung: 0x00000258\r\n\r\n`;
const LID =
  "    Current AC Power Setting Index: 0x00000000\r\n    Current DC Power Setting Index: 0x00000001\r\n";
const event = (path: string): string =>
  `<Event><EventData><Data Name='ApiCallerNameLength'>9</Data><Data Name='ApiCallerName'>${path}</Data></EventData></Event>`;

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()?.();
});

describe("how the computer is set", () => {
  it("is read from the figures, whatever language Windows speaks", () => {
    expect(parseSetting(SLEEP)).toEqual({ mains: 0, battery: 600 });
    expect(parseSetting("The power scheme, subgroup or setting specified does not exist.")).toBe(null);
    expect(parseSetting(null)).toBe(null);
  });

  it("tells mains from battery, and a desktop from a laptop", () => {
    expect(parseSupply("Online,1\r\n")).toEqual({ onMains: true, battery: true });
    expect(parseSupply("Offline,0")).toEqual({ onMains: false, battery: true });
    expect(parseSupply("Online,128")).toEqual({ onMains: true, battery: false });
    expect(parseSupply(null)).toEqual({ onMains: null, battery: false });
  });

  it("is put together from three programs, and one that fails leaves only its own part out", async () => {
    const asked: string[] = [];
    const run = async (file: string, args: string[]): Promise<string | null> => {
      asked.push(`${file} ${args.join(" ")}`);
      if (file === "powershell") return "Offline,1";
      return args.includes("STANDBYIDLE") ? SLEEP : args.includes("LIDACTION") ? LID : null;
    };
    expect(await readPower(run, "win32")).toEqual({
      onMains: false,
      battery: true,
      sleepAfter: { mains: 0, battery: 600 },
      lid: { mains: "nothing", battery: "sleep" },
    });
    expect(asked).toHaveLength(3);
    const none = await readPower(async () => null, "win32");
    expect(none).toEqual({ onMains: null, battery: false, sleepAfter: null, lid: null });
    expect(await readPower(run, "linux")).toBe(null);
  });

  it("is only ever opened at Windows' own page", async () => {
    const ran: string[][] = [];
    const run = async (file: string, args: string[]): Promise<null> => {
      ran.push([file, ...args]);
      return null;
    };
    expect(await openPowerSettings(run, "win32")).toBe(true);
    expect(await openPowerSettings(run, "linux")).toBe(false);
    expect(ran).toEqual([["explorer.exe", "ms-settings:powersleep"]]);
  });
});

describe("who put the computer to sleep", () => {
  it("is the program Windows wrote down, and nobody where a person did it", async () => {
    const asus = event("\\Device\\HarddiskVolume3\\Windows\\ASUSOptimization\\AsusOptimization.exe");
    expect(parseCaller(asus)).toBe("AsusOptimization");
    expect(parseCaller(event("\\Device\\HarddiskVolume3\\Windows\\System32\\winlogon.exe"))).toBe(null);
    expect(parseCaller("")).toBe(null);
    let query = "";
    const run = async (_file: string, args: string[]): Promise<string> => {
      query = args.join(" ");
      return asus;
    };
    expect(await whoSlept(3_600_000, run, "win32")).toBe("AsusOptimization");
    expect(query).toContain("<= 3690000");
    expect(await whoSlept(3_600_000, run, "darwin")).toBe(null);
  });
});

describe("keeping it awake", () => {
  it("holds once while there is work, as the owner chose, and lets go after", () => {
    const log: string[] = [];
    const awake = new KeepAwake((mainsOnly) => {
      log.push(mainsOnly ? "hold on mains" : "hold");
      return () => log.push("let go");
    });
    awake.look(false, "mains");
    awake.look(true, "mains");
    awake.look(true, "mains");
    expect(log).toEqual(["hold on mains"]);
    awake.look(true, "always");
    awake.look(false, "always");
    awake.look(false, "always");
    expect(log).toEqual(["hold on mains", "let go", "hold", "let go"]);
    awake.look(true, "off");
    awake.stop();
    expect(log).toHaveLength(4);
  });

  it("asks each system's own program, tied to the app that asked", () => {
    expect(awakeProgram("darwin", 4711, true)).toEqual({
      file: "/usr/bin/caffeinate",
      args: ["-s", "-w", "4711"],
    });
    expect(awakeProgram("darwin", 4711, false)?.args).toEqual(["-i", "-w", "4711"]);
    const windows = awakeProgram("win32", 4711, true);
    expect(windows?.file).toBe("powershell");
    expect(windows?.args.at(-1)).toContain("$parent = 4711;");
    expect(awakeProgram("linux", 4711, true)).toBeNull();
  });

  it("warns only where the computer would sleep before the round is done", () => {
    const laptop: PowerView = {
      onMains: false,
      battery: true,
      sleepAfter: { mains: 0, battery: 600 },
      lid: null,
    };
    expect(sleepsBefore(laptop, "mains", 2400)).toBe(600);
    expect(sleepsBefore(laptop, "always", 2400)).toBe(null);
    expect(sleepsBefore(laptop, "mains", 300)).toBe(null);
    expect(sleepsBefore({ ...laptop, onMains: true }, "off", 2400)).toBe(null);
    const short = { ...laptop, onMains: true, sleepAfter: { mains: 300, battery: 300 } };
    expect(sleepsBefore(short, "mains", 2400)).toBe(null);
    expect(sleepsBefore(short, "off", 2400)).toBe(300);
    expect(sleepsBefore(null, "mains", 2400)).toBe(null);
  });
});

describe("the page's way to it", () => {
  it("reads and opens through what the server was given, and says when it can't", async () => {
    const app = testApp();
    const view: PowerView = {
      onMains: true,
      battery: false,
      sleepAfter: { mains: 0, battery: 0 },
      lid: null,
    };
    let opened = 0;
    const { server } = await buildServer(app, {
      power: {
        read: async () => view,
        open: async () => {
          opened += 1;
          return true;
        },
      },
    });
    cleanups.push(async () => {
      await server.close();
      await app.dispose();
    });
    const headers = { host: "127.0.0.1:8787", origin: "http://127.0.0.1:8787" };
    expect((await server.inject({ method: "GET", url: "/api/power", headers })).json()).toEqual({
      power: view,
    });
    expect(
      (await server.inject({ method: "POST", url: "/api/power/open", headers, payload: {} })).statusCode,
    ).toBe(200);
    expect(opened).toBe(1);
    const set = (value: unknown) =>
      server.inject({
        method: "POST",
        url: "/api/settings",
        headers,
        payload: { key: "power.awake", value },
      });
    expect((await set("always")).statusCode).toBe(200);
    expect((await set("perhaps")).statusCode).toBe(400);
  });

  it("says nothing where nothing can be read", async () => {
    const app = testApp();
    const { server } = await buildServer(app, {});
    cleanups.push(async () => {
      await server.close();
      await app.dispose();
    });
    const headers = { host: "127.0.0.1:8787", origin: "http://127.0.0.1:8787" };
    expect((await server.inject({ method: "GET", url: "/api/power", headers })).json()).toEqual({
      power: null,
    });
    const refused = await server.inject({ method: "POST", url: "/api/power/open", headers, payload: {} });
    expect(refused.statusCode).toBe(409);
  });
});
