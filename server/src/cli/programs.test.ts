import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "../app";
import { backUpWorld, backupDirIn, listCopies } from "../backup";
import { REPO_ROOT } from "../config";
import { dbFileIn, openDb } from "../db";

/**
 * The programs started from a terminal that open or replace the town, run as they are: the app itself, putting a copy
 * back, rebuilding and a round. None of them may touch a town that the app has open.
 */

const started: ChildProcess[] = [];
const folders: string[] = [];
afterEach(async () => {
  for (const child of started.splice(0)) {
    if (child.exitCode !== null) continue;
    const gone = new Promise((resolve) => child.once("exit", resolve));
    child.kill();
    await gone;
  }
  for (const dir of folders.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
});

const freePort = (): Promise<number> =>
  new Promise((resolve) => {
    const probe = createServer().listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as AddressInfo;
      probe.close(() => resolve(port));
    });
  });

function run(script: string, dataDir: string, port: number, args: string[] = []) {
  const child = spawn(process.execPath, ["--import", "tsx", path.join("server", "src", script), ...args], {
    cwd: REPO_ROOT,
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      ...process.env,
      AGENT_CITY_DATA_DIR: dataDir,
      AGENT_CITY_BACKUP_DIR: path.join(dataDir, "backups"),
      AGENT_CITY_PORT: String(port),
      AGENT_CITY_MOCK_ONLY: "1",
      AGENT_CITY_REAL_PROVIDERS: "off",
      AGENT_CITY_DASHBOARD: "",
      AGENT_CITY_CLOSE_WITH_WINDOWS: "",
      AGENT_CITY_SEED: "programs",
    },
  });
  started.push(child);
  let said = "";
  child.stdout?.on("data", (chunk) => {
    said += chunk;
  });
  child.stderr?.on("data", (chunk) => {
    said += chunk;
  });
  const done = new Promise<{ code: number | null; said: string }>((resolve) =>
    child.once("close", (code) => resolve({ code, said })),
  );
  return { done, said: () => said };
}

/** A town on disk with one copy of it, made before its last event. */
async function townWithCopy() {
  const dataDir = mkdtempSync(path.join(os.tmpdir(), "agent-city-programs-"));
  folders.push(dataDir);
  const app = createApp({ env: { dataDir, worldSeed: "programs", realProvidersOff: true }, cloudKeys: {} });
  const dir = backupDirIn(dataDir, { AGENT_CITY_BACKUP_DIR: path.join(dataDir, "backups") });
  await backUpWorld({ sqlite: app.open.sqlite, dir, now: Date.now() });
  const copied = app.store.lastSeq;
  app.store.append({ type: "brief.queued", payload: { queueItemId: "q1", brief: "later", private: false } });
  await app.close();
  return { dataDir, stamp: listCopies(dir)[0]?.stamp as string, copied };
}

const events = (dataDir: string): number => {
  const { sqlite, close } = openDb(dbFileIn(dataDir));
  try {
    return (sqlite.prepare("SELECT COUNT(*) AS n FROM events").get() as { n: number }).n;
  } finally {
    close();
  }
};

describe("the programs that open a town", () => {
  it("lists the copies, puts one back and keeps the town it replaced", async () => {
    const { dataDir, stamp, copied } = await townWithCopy();
    const port = await freePort();
    const listed = await run("cli/world-restore.ts", dataDir, port).done;
    expect(listed).toMatchObject({ code: 0, said: expect.stringContaining(stamp) });
    const wrong = await run("cli/world-restore.ts", dataDir, port, ["2020-01-01-0000"]).done;
    expect(wrong).toMatchObject({ code: 1, said: expect.stringContaining("There is no copy called") });
    expect(events(dataDir)).toBe(copied + 1);
    const back = await run("cli/world-restore.ts", dataDir, port, [stamp]).done;
    expect(back, back.said).toMatchObject({ code: 0 });
    expect(events(dataDir)).toBe(copied);
    expect(readdirSync(dataDir).filter((f) => f.includes("before-restore"))).toHaveLength(1);
  }, 60_000);

  it("leave a town alone that the app has open, on another port too", async () => {
    const { dataDir, stamp } = await townWithCopy();
    const [port, other] = [await freePort(), await freePort()];
    const app = run("main.ts", dataDir, port);
    for (let i = 0; i < 400 && !existsSync(path.join(dataDir, "running.json")); i++)
      await new Promise((resolve) => setTimeout(resolve, 50));
    expect(JSON.parse(readFileSync(path.join(dataDir, "running.json"), "utf8")), app.said()).toMatchObject({
      port,
    });
    const state = async () =>
      (await (await fetch(`http://127.0.0.1:${port}/api/health`)).json()) as { seq: number };
    const { seq } = await state();
    // All were asked with another port in the environment, as a terminal without the app's own has.
    const asked = await Promise.all([
      run("main.ts", dataDir, other).done,
      run("cli/world-restore.ts", dataDir, other, [stamp]).done,
      run("cli/rebuild.ts", dataDir, other).done,
      run("cli/round.ts", dataDir, other, ["--towers", "mock"]).done,
      run("cli/closest-pairs.ts", dataDir, other).done,
      run("cli/lab.ts", dataDir, other, ["build", "--no-download"]).done,
    ]);
    for (const { code, said } of asked) {
      expect(said).toContain(`on port ${port}`);
      expect(code).toBe(1);
    }
    expect(readdirSync(dataDir).filter((f) => f.includes("before-restore"))).toEqual([]);
    // The app can still save: nobody took its next number.
    const saved = await fetch(`http://127.0.0.1:${port}/api/briefs`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ brief: "ideas for bakers" }),
    });
    expect(await saved.json()).toMatchObject({ ok: true });
    expect((await state()).seq).toBe(seq + 1);
  }, 60_000);
});
