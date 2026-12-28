// Idea Tryouts as an app: the built dashboard and the server on one port, in a window of its own.
//
//   npm start                    build the dashboard if it changed, then run the server here
//   npm start -- --open          ... and open the app window
//   npm start -- --app           run the server in the background, open the window, and return;
//                                the server closes itself once the window has been closed
//                                (Idea Tryouts.cmd and the Start menu shortcut do this)
//   --mock                       the practice tower only, real providers off, its own data folder
//   --no-build                   use the build that is there
//   --no-window                  with --app: don't open a window (an update restarts under the one that is open)
//
// A second start finds the copy already running and brings its window forward, or opens one,
// instead of starting another server. Port: AGENT_CITY_PORT, set or in .env (default 8787).
//
// The window is Edge (or Chrome) in app mode: no tabs or address bar, its own profile under
// %LOCALAPPDATA%\AgentCity, so it never mixes with the user's browsing. Without either, the
// default browser opens the page. The window is allowed to slow down
// when it is minimised or covered: a hidden town should leave the graphics card to the models.
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = new Set(process.argv.slice(2));
const appMode = args.has("--app");
const open = (appMode && !args.has("--no-window")) || args.has("--open");
/** A release comes built and packed (scripts/release.mjs); a copy of the source makes its own after each change. */
const released = existsSync(path.join(root, "release.json"));
const mock = args.has("--mock");
/** A port written into `.env`, where the server reads it too: that line alone is read here, none of the keys. */
function portInEnvFile() {
  try {
    return readFileSync(path.join(root, ".env"), "utf8").match(
      /^[ \t]*AGENT_CITY_PORT[ \t]*=[ \t]*["']?(\d+)/m,
    )?.[1];
  } catch {
    return undefined;
  }
}
let port = Number(process.env.AGENT_CITY_PORT ?? portInEnvFile() ?? 8787);
let url = `http://127.0.0.1:${port}`;

function say(text) {
  process.stdout.write(`${text}\n`);
}

function fail(text) {
  process.stderr.write(`${text}\n`);
  // Started from the shortcut, the console is minimised: say it where it will be seen. The text
  // goes in through the environment, never into the command.
  if (appMode && process.platform === "win32")
    spawnSync(
      "powershell",
      [
        "-NoProfile",
        "-Command",
        "Add-Type -AssemblyName PresentationFramework; [void][System.Windows.MessageBox]::Show($env:AGENT_CITY_MESSAGE, 'Idea Tryouts')",
      ],
      { env: { ...process.env, AGENT_CITY_MESSAGE: text }, windowsHide: true },
    );
  process.exit(1);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * What answers on the port: "free" (nothing listens), "ours" (an Idea Tryouts server, with its
 * health answer) or "other" (something that listens but isn't Idea Tryouts, or hasn't answered yet).
 */
async function probe() {
  try {
    const res = await fetch(`${url}/api/health`, { signal: AbortSignal.timeout(2000) });
    const body = await res.json().catch(() => null);
    if (res.ok && body && (body.app === "agent-city" || (body.ok === true && typeof body.seq === "number")))
      return { kind: "ours", health: body };
    return { kind: "other" };
  } catch (err) {
    const code = err?.cause?.code;
    return code === "ECONNREFUSED" ? { kind: "free" } : { kind: "other" };
  }
}

/**
 * A copy that already has this town open on another port (server/src/running.ts): its window is the one to
 * show. Starting a second server on the same town made the other's saves fail (2026-12-23).
 */
async function useCopyThatIsOpen() {
  const env = serverEnv();
  const dir = env.AGENT_CITY_DATA_DIR ? path.resolve(env.AGENT_CITY_DATA_DIR) : path.join(root, "data");
  try {
    const note = JSON.parse(readFileSync(path.join(dir, "running.json"), "utf8"));
    if (note.port === port) return;
    const res = await fetch(`http://127.0.0.1:${note.port}/api/health`, {
      signal: AbortSignal.timeout(2000),
    });
    const health = await res.json();
    if (health.app !== "agent-city" || health.pid !== note.pid) return;
    port = note.port;
    url = `http://127.0.0.1:${port}`;
  } catch {
    // No copy has it open.
  }
}

/** The newest change under the dashboard's sources, in ms. */
function newestSource(
  sources = [
    "client/src",
    "client/public",
    "client/index.html",
    "client/phone.html",
    "client/vite.config.ts",
    "client/package.json",
    "shared/src",
    // A package update changes what the build bundles.
    "package-lock.json",
  ],
) {
  let newest = 0;
  const walk = (at) => {
    if (!existsSync(at)) return;
    const stat = statSync(at);
    if (!stat.isDirectory()) {
      newest = Math.max(newest, stat.mtimeMs);
      return;
    }
    for (const name of readdirSync(at)) if (name !== "node_modules") walk(path.join(at, name));
  };
  for (const at of sources) walk(path.join(root, at));
  return newest;
}

/**
 * The server as one file, made again after a change (decision 530). Read as its 700 separate files, each translated and
 * checked on the way, it took 4.6 s to answer, with nothing on the screen; as one, 1.6 s. Null when it can't be
 * made: the server then starts from its sources, as before.
 */
async function serverBundle() {
  const file = path.join(root, "server", "dist", "main.mjs");
  if (released) return file;
  try {
    const newest = newestSource(["server/src", "shared/src", "package-lock.json", "scripts/start.mjs"]);
    if (existsSync(file) && statSync(file).mtimeMs >= newest) return file;
    // Written beside and moved into place: two starts at once never run half a file.
    const made = `${file}.${process.pid}.tmp`;
    const began = new Date();
    const { packServer } = await import("./pack-server.mjs");
    await packServer(root, made);
    // Dated by when it was begun: a change made meanwhile is newer, and the next start packs again.
    utimesSync(made, began, began);
    renameSync(made, file);
    return file;
  } catch (err) {
    say(
      `The server starts from its sources this time, a few seconds slower. ${err instanceof Error ? err.message.split("\n")[0] : err}`,
    );
    return null;
  }
}

function buildIfChanged() {
  const index = path.join(root, "client", "dist", "index.html");
  if (args.has("--no-build") || released) {
    if (!existsSync(index)) fail("There is no built dashboard yet. Run npm start without --no-build.");
    return;
  }
  if (existsSync(index) && statSync(index).mtimeMs >= newestSource()) return;
  say("Building the dashboard (once after each change; a few seconds)...");
  const vite = path.join(root, "node_modules", "vite", "bin", "vite.js");
  const result = spawnSync(process.execPath, [vite, "build"], {
    cwd: path.join(root, "client"),
    stdio: "inherit",
    windowsHide: true,
  });
  if (result.status !== 0) fail("The dashboard didn't build. The lines above say why.");
}

function serverEnv() {
  const env = { ...process.env, AGENT_CITY_DASHBOARD: "1" };
  if (mock) {
    env.AGENT_CITY_REAL_PROVIDERS = "off";
    env.AGENT_CITY_MOCK_ONLY = "1";
    env.AGENT_CITY_DATA_DIR = env.AGENT_CITY_DATA_DIR ?? path.join(root, "data", "mock");
  }
  if (appMode) env.AGENT_CITY_CLOSE_WITH_WINDOWS = "1";
  return env;
}

/** data/app.log, kept under 1 MB: what the background server printed, start and close reasons. */
function appLog(env) {
  const dir = env.AGENT_CITY_DATA_DIR ? path.resolve(env.AGENT_CITY_DATA_DIR) : path.join(root, "data");
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "app.log");
  if (existsSync(file) && statSync(file).size > 1_000_000)
    writeFileSync(file, readFileSync(file, "utf8").slice(-250_000));
  return file;
}

async function startServer() {
  const env = serverEnv();
  // Node itself with tsx's loader, never tsx's own command: that starts a second Node with nothing to hide
  // its console, and the owner had a terminal standing open whose close button ended the app (2026-12-23).
  const bundle = await serverBundle();
  const argv = bundle ? [bundle] : ["--import", "tsx", "server/src/main.ts"];
  if (!appMode) {
    const child = spawn(process.execPath, argv, { cwd: root, env, stdio: "inherit" });
    // On Windows the server shares this console and gets Ctrl+C itself, then closes the
    // database and logs why; killing it from here would cut that short. Wait for it instead.
    process.on("SIGINT", () => {
      if (process.platform !== "win32") child.kill("SIGINT");
    });
    process.on("SIGTERM", () => child.kill("SIGTERM"));
    return { child, log: null, from: 0 };
  }
  const log = appLog(env);
  const fd = openSync(log, "a");
  const from = statSync(log).size;
  const child = spawn(process.execPath, argv, {
    cwd: root,
    env,
    detached: true,
    windowsHide: true,
    stdio: ["ignore", fd, fd],
  });
  child.unref();
  return { child, log, from };
}

/** Whether somebody is at the door: the server takes its port first and lets those who come early wait (frontdoor.ts). */
function atTheDoor() {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host: "127.0.0.1" });
    socket.once("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.once("error", () => resolve(false));
  });
}

/** What the server wrote to the log since this start, its last lines: what an earlier start said is not the reason. */
function saidSince(log, from) {
  const said = readFileSync(log).subarray(from).toString("utf8").trim();
  return said.split("\n").slice(-15).join("\n");
}

/**
 * Whether Windows refused to load the database module, the one file in a release without a signature. Its reason comes in the
 * language of the computer, so next to the English words this asks whether Smart App Control is on (1). Tried with a policy like it.
 */
function blockedByWindows(said) {
  if (process.platform !== "win32" || !said.includes("Object..node")) return false;
  if (/application control policy/i.test(said)) return true;
  const key = "HKLM\\SYSTEM\\CurrentControlSet\\Control\\CI\\Policy";
  const asked = spawnSync("reg", ["query", key, "/v", "VerifiedAndReputablePolicyState"], {
    encoding: "utf8",
    windowsHide: true,
  });
  return /0x1\b/.test(asked.stdout ?? "");
}

const BLOCKED = `Windows blocked a file that Idea Tryouts needs, because the app isn't signed.

This is Smart App Control. It makes no exception for a single app, so Idea Tryouts can't run while it is on. You find it in Windows Security, App & browser control, Smart App Control settings.

On a computer from work or school it may be a rule set there.`;

/** Wait until the server answers, or say why it didn't. */
async function waitForServer(child, log, from) {
  let exited = null;
  child.once("exit", (code) => {
    exited = code ?? 1;
  });
  const end = Date.now() + 90_000;
  while (Date.now() < end) {
    if (exited !== null) {
      const said = log ? saidSince(log, from) : "";
      if (blockedByWindows(said)) fail(BLOCKED);
      fail(`Idea Tryouts didn't start.${said ? `\n\n${said}\n\n(From ${log})` : ""}`);
    }
    const found = await probe();
    if (found.kind === "ours") return;
    await sleep(100);
  }
  fail(`The server didn't answer within 90 seconds.${log ? ` See ${log}.` : ""}`);
}

function findBrowser() {
  if (process.platform === "win32") {
    const bases = [
      process.env["ProgramFiles(x86)"],
      process.env.ProgramFiles,
      process.env.LOCALAPPDATA,
    ].filter(Boolean);
    for (const [name, rel] of [
      ["edge", ["Microsoft", "Edge", "Application", "msedge.exe"]],
      ["chrome", ["Google", "Chrome", "Application", "chrome.exe"]],
    ])
      for (const base of bases) {
        const exe = path.join(base, ...rel);
        if (existsSync(exe)) return { name, exe };
      }
    return null;
  }
  if (process.platform === "darwin") {
    for (const [name, app] of [
      ["edge", "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"],
      ["chrome", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"],
    ])
      if (existsSync(app)) return { name, exe: app };
    return null;
  }
  for (const [name, exe] of [
    ["edge", "/usr/bin/microsoft-edge"],
    ["chrome", "/usr/bin/google-chrome"],
    ["chrome", "/usr/bin/chromium"],
  ])
    if (existsSync(exe)) return { name, exe };
  return null;
}

function profileDir(browser) {
  const base =
    process.platform === "win32"
      ? path.join(process.env.LOCALAPPDATA ?? path.join(os.homedir(), "AppData", "Local"), "AgentCity")
      : process.platform === "darwin"
        ? path.join(os.homedir(), "Library", "Application Support", "AgentCity")
        : path.join(process.env.XDG_DATA_HOME ?? path.join(os.homedir(), ".local", "share"), "agent-city");
  // One profile per browser: Edge and Chrome must never share one.
  const plain = path.join(base, browser === "edge" ? "window" : `window-${browser}`);
  if (process.platform !== "win32") return plain;
  // Edge names a window's taskbar identity after this folder, and Windows keeps one picture for each identity
  // and goes on showing it: under the plain name, that is the logo of early December. So the folder
  // carries the logo's own mark, and moves to a new name with a new logo, with all it holds.
  const mark = createHash("sha256")
    .update(readFileSync(path.join(root, "client", "public", "agent-city.ico")))
    .digest("hex")
    .slice(0, 12);
  const named = `${plain}-${mark}`;
  if (existsSync(named) || !existsSync(base)) return named;
  const start = `${path.basename(plain)}-`;
  const older = readdirSync(base).filter(
    (n) =>
      n === path.basename(plain) || (n.startsWith(start) && /^[0-9a-f]{12}$/.test(n.slice(start.length))),
  );
  const last = older.sort(
    (a, b) => statSync(path.join(base, b)).mtimeMs - statSync(path.join(base, a)).mtimeMs,
  )[0];
  if (!last) return named;
  try {
    renameSync(path.join(base, last), named);
    return named;
  } catch {
    // Still open somewhere: it moves at the next start.
    return path.join(base, last);
  }
}

function openWindow() {
  const browser = findBrowser();
  if (browser) {
    // Started from the home folder, so the window never holds the repository's folder open.
    spawn(
      browser.exe,
      [
        `--app=${url}/`,
        // In front and filling the screen, as an app opens (the owner, 2026-12-23).
        "--start-maximized",
        `--user-data-dir=${profileDir(browser.name)}`,
        "--no-first-run",
        "--no-default-browser-check",
        // The app's own window, with a profile of its own: its opening may sound before the first press.
        "--autoplay-policy=no-user-gesture-required",
      ],
      { cwd: os.homedir(), detached: true, stdio: "ignore" },
    )
      .on("error", openByHand)
      .unref();
    return;
  }
  const [cmd, cmdArgs] =
    process.platform === "win32"
      ? ["rundll32", ["url.dll,FileProtocolHandler", url]]
      : process.platform === "darwin"
        ? ["open", [url]]
        : ["xdg-open", [url]];
  spawn(cmd, cmdArgs, { detached: true, stdio: "ignore" }).on("error", openByHand).unref();
}

function openByHand() {
  say(`Couldn't open a window here. Open ${url} in a browser.`);
}

/** Bring an open Idea Tryouts window forward (Windows). True when one was found. */
function focusWindow() {
  if (process.platform !== "win32") return false;
  const result = spawnSync(
    "powershell",
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(root, "scripts", "focus-window.ps1")],
    { encoding: "utf8", windowsHide: true, timeout: 15_000 },
  );
  return result.stdout?.trim() === "True";
}

async function main() {
  if (
    !released &&
    (!existsSync(path.join(root, "node_modules", "tsx")) ||
      !existsSync(path.join(root, "node_modules", "vite")))
  )
    fail("The packages aren't installed. Run npm install in this folder, then start again.");

  await useCopyThatIsOpen();
  // Already running? Show it rather than start a second copy. A copy that is still starting
  // holds the port before it answers, so wait for it.
  let found = await probe();
  for (let i = 0; i < 40 && found.kind === "other"; i += 1) {
    await sleep(500);
    found = await probe();
  }
  if (found.kind === "other")
    fail(
      `Another program is using port ${port}, which this app needs. Close that program, or write the line AGENT_CITY_PORT=${port + 3} into the file .env in the app's folder.`,
    );
  if (found.kind === "ours") {
    if (!found.health.build)
      fail(
        `npm run dev is already running on port ${port}; its dashboard is at http://127.0.0.1:${process.env.AGENT_CITY_CLIENT_PORT ?? 5173}. Stop it first to start the app.`,
      );
    // The copy running must be the world asked for: never the real town for a practice start,
    // nor the other way round.
    if (Boolean(found.health.mockOnly) !== mock)
      fail(
        found.health.mockOnly
          ? `Idea Tryouts is running in practice mode on port ${port}. Stop it first (close its window and wait two minutes, or press Ctrl+C in its terminal), then start again.`
          : `Idea Tryouts is running with your real town on port ${port}. Stop it first (close its window and wait two minutes, or press Ctrl+C in its terminal), or set AGENT_CITY_PORT to another port for practice mode.`,
      );
    say(`Idea Tryouts is already running at ${url}`);
    if (open && !(found.health.windows > 0 && focusWindow())) openWindow();
    return;
  }

  buildIfChanged();
  const { child, log, from } = await startServer();
  // The browser takes about as long to start as the server: side by side, not one after the other.
  let gone = false;
  child.once("exit", () => {
    gone = true;
  });
  const patience = Date.now() + 90_000;
  while (open && !gone && Date.now() < patience && !(await atTheDoor())) await sleep(20);
  if (open && !gone) openWindow();
  await waitForServer(child, log, from);
  if (appMode)
    say(`Idea Tryouts is running at ${url}. It closes by itself after its window is closed. Log: ${log}`);
  else child.on("exit", (code) => process.exit(code ?? 0));
}

main().catch((err) => fail(err instanceof Error ? (err.stack ?? err.message) : String(err)));
