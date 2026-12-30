// The Mac download, tried on a Mac as somebody gets it: unpacked, opened, a practice round, updated, gone back, closed and
// opened again. For a Mac that has never had the app (GitHub's): it uses the person's own Library.
//
//   node scripts/mac/try.mjs <the zip> <a zip of a newer version> <folder for the pictures>
import { execFileSync, spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { createReadStream, existsSync, mkdirSync, mkdtempSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import { MAC_APP } from "../release-parts.mjs";

const [zip, newer, pictures] = process.argv.slice(2).map((p) => path.resolve(p));
const home = path.join(os.homedir(), "Library", "Application Support", "Idea Tryouts", "app");
const ID = "io.github.arjunkai.idea-tryouts";
const BASE = "http://127.0.0.1:8787";
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let wrong = 0;
const is = (what, right, more = "") => {
  if (!right) wrong += 1;
  process.stdout.write(`${right ? "right" : "WRONG"}  ${what}${more === "" ? "" : `  (${more})`}\n`);
  return right;
};
const picture = (name) => spawnSync("screencapture", ["-x", path.join(pictures, `${name}.png`)]);
const ask = async (method, at, body) => {
  const headers = { origin: BASE, "x-agent-city": "1", "content-type": "application/json" };
  const res = await fetch(BASE + at, { method, headers, body: body ? JSON.stringify(body) : undefined });
  return res.json();
};
const health = () => ask("GET", "/api/health").catch(() => null);
/** The first answer that will do, within so many seconds. */
async function until(seconds, get, will) {
  const end = Date.now() + seconds * 1000;
  for (;;) {
    const got = await get().catch(() => null);
    if (got && will(got)) return got;
    if (Date.now() > end) return null;
    await sleep(300);
  }
}
const versionThere = (at = home) => JSON.parse(readFileSync(path.join(at, "release.json"), "utf8")).version;
const rounds = async () => Object.values((await ask("GET", "/api/state")).state.rounds);

if (existsSync(home)) throw new Error("This Mac has the app already. Nothing was touched.");
mkdirSync(pictures, { recursive: true });

// A GitHub of its own, which has the newer version.
const name = path.basename(newer);
const later = /"version":"([\d.]+)"/.exec(
  execFileSync("tar", ["-xOf", newer, `${MAC_APP}/Contents/Resources/app/release.json`], {
    encoding: "utf8",
  }),
)[1];
const web = createServer((req, res) => {
  if (req.url.endsWith(".zip")) return createReadStream(newer).pipe(res);
  const digest = `sha256:${createHash("sha256").update(readFileSync(newer)).digest("hex")}`;
  const url = `http://127.0.0.1:${web.address().port}/${name}`;
  const assets = [{ name, size: statSync(newer).size, browser_download_url: url, digest }];
  res.end(JSON.stringify({ tag_name: `v${later}`, body: "- One thing is better", assets }));
});
await new Promise((resolve) => web.listen(0, "127.0.0.1", resolve));

const folder = mkdtempSync(path.join(os.tmpdir(), "idea-tryouts-"));
execFileSync("ditto", ["-x", "-k", zip, folder]);
const app = path.join(folder, MAC_APP);
// As a download that the person has let through under Privacy & Security: macOS then marks whatever it writes.
const MARK = "com.apple.quarantine";
const at = Math.floor(Date.now() / 1000).toString(16);
execFileSync("xattr", ["-r", "-w", MARK, `01e3;${at};Safari;${randomUUID()}`, app]);
const marked = () =>
  spawnSync("xattr", ["-r", home], { encoding: "utf8", maxBuffer: 1e8 })
    .stdout.split("\n")
    .filter((line) => line.endsWith(MARK) && !line.startsWith(path.join(home, "data"))).length;
const open = () =>
  execFileSync("open", ["--env", `AGENT_CITY_UPDATE_URL=http://127.0.0.1:${web.address().port}/latest`, app]);
const quit = () => execFileSync("osascript", ["-e", `tell application id "${ID}" to quit`]);
/** What macOS itself says of the `caffeinate` the app started for itself (646), or nothing where none holds. */
const heldAwake = () => {
  const by = spawnSync("pgrep", ["-f", `caffeinate -s -w ${now?.pid}$`], { encoding: "utf8" }).stdout.trim();
  const all = spawnSync("pmset", ["-g", "assertions"], { encoding: "utf8" }).stdout.split("\n");
  return by && (all.find((l) => l.includes(`pid ${by}(`) && l.includes("PreventSystemSleep")) ?? "").trim();
};
const isOpen = () => spawnSync("pgrep", ["-f", `${MAC_APP}/Contents/MacOS`]).status === 0;

const began = Date.now();
open();
let now = await until(90, health, (h) => h.windows > 0);
is("it opens, and its window shows the page", now !== null, `${((Date.now() - began) / 1000).toFixed(1)} s`);
is("the program lies in the person's Library", existsSync(path.join(home, "release.json")), versionThere());
is("without the mark of a download", marked() === 0, `${marked()} marked`);
await sleep(3000);
picture("1-first");

const started = await ask("POST", "/api/round/start", { towers: ["mock"] });
is("a practice round starts", started.ok === true, started.reason ?? "");
const held = await until(20, async () => heldAwake(), Boolean);
is("the Mac is held awake for it", held !== null, held ?? "");
await sleep(8000);
picture("2-round");
const done = await until(240, rounds, (all) => all[0]?.status === "finished");
is("and ends with ideas", (done?.[0]?.ideaIds.length ?? 0) > 0, `${done?.[0]?.ideaIds.length} ideas`);
picture("3-done");
const letGo = await until(
  30,
  async () => ({ held: heldAwake() }),
  (got) => !got.held,
);
is("and let go after it", letGo !== null);

const before = versionThere();
await ask("POST", "/api/update/look", {});
let pid = now?.pid;
const restarted = (h) => h.pid !== pid && h.windows > 0;
is("the update begins", (await ask("POST", "/api/update/start", {})).ok === true);
now = await until(120, health, restarted);
const said = (await ask("GET", "/api/update").catch(() => null))?.update;
is("it updates itself, in the window that is open", now !== null, said?.problem ?? versionThere());
is("to the newer version", versionThere() === later, versionThere());
is("which has no mark either", marked() === 0, `${marked()} marked`);
is("with the town as it was", (await rounds()).length === 1);
picture("4-updated");
pid = now?.pid;
is("the way back begins", (await ask("POST", "/api/update/back", { withCopy: false })).ok === true);
now = await until(120, health, restarted);
is("and it goes back", now !== null && versionThere() === before, versionThere());
picture("5-back");

quit();
await sleep(3000);
is("Quit closes the window", !isOpen());
is(
  "the program closes by itself after it",
  (await until(
    170,
    async () => [await health()],
    ([h]) => h === null,
  )) !== null,
);
open();
now = await until(60, health, (h) => h.windows > 0);
is("opened again, the town is there", now !== null && (await rounds()).length === 1);
await sleep(4000);
picture("6-again");
quit();
web.close();
process.stdout.write(`${wrong === 0 ? "All right." : `${wrong} wrong.`}\n`);
process.exit(wrong === 0 ? 0 : 1);
