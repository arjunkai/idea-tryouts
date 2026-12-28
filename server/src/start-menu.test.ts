import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildServer } from "./api/server";
import { REPO_ROOT } from "./config";
import { runProgram } from "./power";
import { leadsHere, startMenu } from "./start-menu";
import { testApp } from "./testing/harness";

const made: Array<() => unknown> = [];
afterEach(async () => {
  while (made.length > 0) await made.pop()?.();
});
/** A Start menu of the test's own: never this computer's. */
function menuAt(): { env: NodeJS.ProcessEnv; programs: string } {
  const at = mkdtempSync(path.join(os.tmpdir(), "agent-city-menu-"));
  made.push(() => rmSync(at, { recursive: true, force: true }));
  const programs = path.join(at, "Microsoft", "Windows", "Start Menu", "Programs");
  mkdirSync(programs, { recursive: true });
  return { env: { APPDATA: at }, programs };
}

describe("the app in the Start menu (decision 630)", () => {
  it("knows a shortcut to this folder from one to another copy", () => {
    const link = (folder: string) => Buffer.concat([Buffer.from([1, 2, 3]), Buffer.from(folder, "utf16le")]);
    expect(leadsHere(link("C:\\apps\\idea (1)\\Idea Tryouts.cmd"), "C:\\Apps\\idea (1)")).toBe(true);
    expect(leadsHere(link("C:\\other"), "C:\\Apps\\idea (1)")).toBe(false);
  });

  it("is nowhere on a computer without one", async () => {
    const { env } = menuAt();
    const menu = startMenu("/app", env, async () => "", "linux");
    expect(menu.there()).toBeNull();
    expect(await menu.put(true)).toBe(false);
  });

  it("says when it didn't work", async () => {
    const { env, programs } = menuAt();
    const menu = startMenu("C:\\app", env, async () => null, "win32");
    expect(menu.there()).toBe(false);
    expect(await menu.put(true)).toBe(false);
    writeFileSync(path.join(programs, "Idea Tryouts.lnk"), Buffer.from("C:\\app\\", "utf16le"));
    expect(menu.there()).toBe(true);
  });

  it.runIf(process.platform === "win32")(
    "is put there and taken away by Windows itself",
    async () => {
      const { env } = menuAt();
      const menu = startMenu(REPO_ROOT, env, runProgram);
      expect(await menu.put(true)).toBe(true);
      expect(menu.there()).toBe(true);
      expect(await menu.put(false)).toBe(true);
      expect(menu.there()).toBe(false);
    },
    30_000,
  );

  it("is pressed from Settings, and isn't offered where the app wasn't given one", async () => {
    let on = false;
    const app = testApp();
    const { server } = await buildServer(app, {
      startMenu: {
        there: () => on,
        put: async (to) => {
          on = to;
          return true;
        },
      },
    });
    const bare = testApp();
    const without = await buildServer(bare, {});
    made.push(
      () => server.close(),
      () => app.dispose(),
      () => without.server.close(),
      () => bare.dispose(),
    );
    const headers = {
      origin: `http://127.0.0.1:${app.env.port}`,
      "x-agent-city": "1",
      "content-type": "application/json",
    };
    const ask = (from: typeof server, method: "GET" | "POST", payload?: object) =>
      from.inject({ method, url: "/api/start-menu", headers, ...(payload ? { payload } : {}) });
    expect((await ask(server, "GET")).json()).toEqual({ there: false });
    expect((await ask(server, "POST", { on: true })).json()).toEqual({ ok: true, there: true });
    expect((await ask(server, "POST", { on: "yes" })).statusCode).toBe(400);
    expect((await ask(server, "GET")).json()).toEqual({ there: true });
    expect((await ask(without.server, "GET")).json()).toEqual({ there: null });
    expect((await ask(without.server, "POST", { on: true })).statusCode).toBe(409);
  });
});
