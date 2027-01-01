import { spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { clearSignedIn, QUIET, windowProfile } from "../../scripts/window-profile.mjs";

const MARK = "4f20e5f26a88";
let base: string;
let plain: string;
let own: string;
beforeEach(() => {
  base = mkdtempSync(path.join(os.tmpdir(), "idea-tryouts-profile-"));
  plain = path.join(base, "window");
  own = `${plain}-${MARK}`;
});
afterEach(() => rmSync(base, { recursive: true, force: true }));

/** A profile as a browser leaves it: what the page keeps, the account, and what Edge synced into it. */
function used(at: string, accounts: number, more: object = {}) {
  const put = (name: string, text: string) => {
    mkdirSync(path.dirname(path.join(at, "Default", name)), { recursive: true });
    writeFileSync(path.join(at, "Default", name), text);
  };
  put("Local Storage/leveldb/000003.log", "theme: dark");
  put("IndexedDB/http_127.0.0.1_8787.indexeddb.leveldb/000003.log", "the town");
  put("Login Data", "passwords");
  put(
    "Preferences",
    JSON.stringify({ account_info: Array(accounts).fill({ email: "a@example.com" }), ...more }),
  );
}
const kept = (at: string) =>
  readFileSync(path.join(at, "Default", "Local Storage", "leveldb", "000003.log"), "utf8");

it("tells Edge not to sign in by itself", () => {
  expect(QUIET.edge).toContain("--disable-features=msImplicitSignin");
});

it("begins a new folder, and whoever signs in there afterwards stays signed in", () => {
  expect(windowProfile("edge", plain, MARK)).toBe(own);
  used(own, 1);
  expect(windowProfile("edge", plain, MARK)).toBe(own);
  expect(existsSync(path.join(own, "Default", "Login Data"))).toBe(true);
});

it("makes a signed-in folder anew, with what the page keeps and how far it was zoomed", async () => {
  const zoom = { x: { "127.0.0.1": { zoom_level: 1.2 } } };
  used(own, 1, { partition: { per_host_zoom_levels: zoom } });
  expect(windowProfile("edge", plain, MARK)).toBe(own);
  expect(kept(own)).toBe("theme: dark");
  expect(readdirSync(path.join(own, "Default", "IndexedDB"))).toHaveLength(1);
  expect(existsSync(path.join(own, "Default", "Login Data"))).toBe(false);
  expect(JSON.parse(readFileSync(path.join(own, "Default", "Preferences"), "utf8"))).toEqual({
    partition: { per_host_zoom_levels: zoom },
  });
  await clearSignedIn(plain, own);
  expect(readdirSync(base)).toEqual([path.basename(own)]);
});

it("leaves a folder without an account as it is, and Chrome's with one", () => {
  used(own, 0);
  used(`${plain}-chrome-${MARK}`, 1);
  windowProfile("edge", plain, MARK);
  windowProfile("chrome", `${plain}-chrome`, MARK);
  for (const at of [own, `${plain}-chrome-${MARK}`])
    expect(existsSync(path.join(at, "Default", "Login Data"))).toBe(true);
});

it("takes the folder of an older logo along, and signs that out too", () => {
  used(`${plain}-77deb50d39d1`, 1);
  expect(windowProfile("edge", plain, MARK)).toBe(own);
  expect(kept(own)).toBe("theme: dark");
  expect(existsSync(path.join(own, "Default", "Login Data"))).toBe(false);
});

it("goes on after a start that was cut off in the middle, and takes nothing away before the new folder stands", async () => {
  used(`${plain}.signed-in`, 1);
  mkdirSync(`${plain}.next`);
  await clearSignedIn(plain, own);
  expect(kept(`${plain}.signed-in`)).toBe("theme: dark");
  expect(windowProfile("edge", plain, MARK)).toBe(own);
  expect(kept(own)).toBe("theme: dark");
  await clearSignedIn(plain, own);
  expect(readdirSync(base)).toEqual([path.basename(own)]);
});

it("lets starts at the same moment wait for each other, also after one that was cut off", async () => {
  used(own, 1);
  mkdirSync(`${plain}.moving`);
  const long = new Date(Date.now() - 60_000);
  utimesSync(`${plain}.moving`, long, long);
  const start = `import { clearSignedIn, windowProfile } from ${JSON.stringify(new URL("../../scripts/window-profile.mjs", import.meta.url).href)};
const dir = windowProfile("edge", ${JSON.stringify(plain)}, "${MARK}");
await clearSignedIn(${JSON.stringify(plain)}, dir);
process.stdout.write(dir);`;
  const opened = await Promise.all(
    Array.from({ length: 6 }, async () => {
      const one = spawn(process.execPath, ["--input-type=module", "-e", start]);
      let said = "";
      one.stdout.on("data", (text) => {
        said += text;
      });
      const code = await new Promise((resolve) => one.once("close", resolve));
      return [code, said];
    }),
  );
  expect(opened).toEqual(Array(6).fill([0, own]));
  expect(kept(own)).toBe("theme: dark");
  expect(readdirSync(base)).toEqual([path.basename(own)]);
});

it.runIf(process.platform === "win32")(
  "waits for the sign of a cut-off start that can't be moved right now",
  async () => {
    used(own, 1);
    const sign = `${plain}.moving`;
    mkdirSync(sign);
    // Another program stands in it for a moment: until then Windows neither moves nor removes it.
    const held = spawn(process.execPath, ["-e", "console.log(1); setTimeout(() => {}, 500)"], { cwd: sign });
    const ended = new Promise((resolve) => held.once("exit", resolve));
    await new Promise((resolve) => held.stdout.once("data", resolve));
    const long = new Date(Date.now() - 60_000);
    utimesSync(sign, long, long);
    expect(windowProfile("edge", plain, MARK)).toBe(own);
    await ended;
    await clearSignedIn(plain, own);
    expect(kept(own)).toBe("theme: dark");
    expect(readdirSync(base)).toEqual([path.basename(own)]);
  },
);

it.runIf(process.platform === "win32")("waits while the window is still open", async () => {
  used(own, 1);
  // Another program that stands in the folder holds it, as an open Edge does.
  const open = spawn(process.execPath, ["-e", "console.log(1); setInterval(() => {}, 1000)"], { cwd: own });
  await new Promise((resolve) => open.stdout.once("data", resolve));
  expect(windowProfile("edge", plain, MARK)).toBe(own);
  expect(existsSync(path.join(own, "Default", "Login Data"))).toBe(true);
  const ended = new Promise((resolve) => open.once("exit", resolve));
  open.kill();
  await ended;
  windowProfile("edge", plain, MARK);
  expect(existsSync(path.join(own, "Default", "Login Data"))).toBe(false);
});
