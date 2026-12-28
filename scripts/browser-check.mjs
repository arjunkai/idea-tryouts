// Look at the running dashboard without the Playwright tools: drive a headless Chrome over the
// DevTools protocol at a window size, run steps, save screenshots.
//
//   node scripts/browser-check.mjs <width> <height> <steps.json>
//   CDP_PORT=9411 DEVICE_SCALE=2 node scripts/browser-check.mjs ...   its own port; two device pixels a CSS pixel
//
// steps.json is a list of:
//   { "goto": url, "settle": ms }        open a page and wait (default 2500 ms)
//   { "eval": "js expression" }          print its value (promises are awaited)
//   { "wait": ms }
//   { "hold": ["address regex", ms] }    hold back matching requests that long (a slow load)
//   { "shot": "file.png" }               the window as it stands
//   { "axe": "name" }                    accessibility rules broken on the page as it stands (axe-core, tests only)
//   { "shotOf": ["css selector", "file.png"] }   one element, whole, even where it runs off the window
//
// Start the app first (npm run dev:mock, with AGENT_CITY_DATA_DIR set to a throwaway folder if the
// check changes anything). The 3D town does draw in this headless Chrome. Chrome is found at its
// usual Windows path; set CHROME_PATH for another.
//
// A step that fails stops the run with its message and exit code 1. Whatever happens, Chrome is
// stopped and its throwaway profile removed.
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";

const [width, height, stepsFile] = process.argv.slice(2);
if (!width || !height || !stepsFile) {
  console.error("Usage: node scripts/browser-check.mjs <width> <height> <steps.json>");
  process.exit(1);
}
const steps = JSON.parse(readFileSync(stepsFile, "utf8"));
// CDP_PORT lets two runs at one width go side by side; DEVICE_SCALE draws at that many device
// pixels to the CSS pixel (the owner's screen is 2: decision 471).
const port = Number(process.env.CDP_PORT ?? 9333 + Math.floor(Number(width) % 7));
const scale = process.env.DEVICE_SCALE;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** How long one DevTools call may take before the run gives up on it. */
const CALL_TIMEOUT_MS = 60_000;

const profile = mkdtempSync(path.join(os.tmpdir(), "cdp-"));
let chrome;
let ws;

async function run() {
  const chromePath = process.env.CHROME_PATH ?? "C:/Program Files/Google/Chrome/Application/chrome.exe";
  const chromeArgs = [
    "--headless=new",
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profile}`,
    `--window-size=${width},${height}`,
    "--hide-scrollbars",
    ...(scale ? [`--force-device-scale-factor=${scale}`] : []),
    "--no-first-run",
    "about:blank",
  ];
  // A script in CHROME_PATH stands in for Chrome and runs under this Node (the test does this).
  chrome = /\.m?js$/.test(chromePath)
    ? spawn(process.execPath, [chromePath, ...chromeArgs], { stdio: "ignore" })
    : spawn(chromePath, chromeArgs, { stdio: "ignore" });
  let chromeDone = false;
  const exited = new Promise((_, reject) => {
    chrome.once("exit", (code) => {
      chromeDone = true;
      reject(new Error(`Chrome stopped (exit code ${code}).`));
    });
    chrome.once("error", (err) => {
      chromeDone = true;
      reject(new Error(`Chrome did not start (${err.message}). Check CHROME_PATH, then try again.`));
    });
  });
  exited.catch(() => {});
  let target;
  for (let i = 0; i < 40 && !target && !chromeDone; i++) {
    await sleep(250);
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
      target = list.find((t) => t.type === "page");
    } catch {}
  }
  if (!target) {
    // Chrome failed to start or stopped: its own reason says more than the timeout's.
    if (chromeDone) await exited;
    throw new Error("Chrome did not start. Check CHROME_PATH, then try again.");
  }

  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve, { once: true });
    ws.addEventListener("error", () => reject(new Error("The DevTools connection failed.")), { once: true });
  });
  let id = 0;
  const pending = new Map();
  /** Requests held back by a `hold` step: an address pattern and how long. */
  const holds = [];
  ws.addEventListener("message", (m) => {
    const msg = JSON.parse(m.data);
    if (msg.method === "Fetch.requestPaused") {
      const held = holds.find((h) => h.pattern.test(msg.params.request.url));
      const go = () => send("Fetch.continueRequest", { requestId: msg.params.requestId }).catch(() => {});
      if (held) setTimeout(go, held.ms);
      else go();
      return;
    }
    const waiter = msg.id ? pending.get(msg.id) : undefined;
    if (!waiter) return;
    pending.delete(msg.id);
    clearTimeout(waiter.timer);
    if (msg.error)
      waiter.reject(new Error(`${waiter.method}: ${msg.error.message ?? JSON.stringify(msg.error)}`));
    else waiter.resolve(msg.result ?? {});
  });
  ws.addEventListener("close", () => {
    for (const waiter of pending.values()) {
      clearTimeout(waiter.timer);
      waiter.reject(new Error(`${waiter.method}: the DevTools connection closed.`));
    }
    pending.clear();
  });
  /** One DevTools call. Resolves with its result; rejects on an error answer, a closed connection or a timeout. */
  const send = (method, params = {}) =>
    Promise.race([
      exited,
      new Promise((resolve, reject) => {
        id += 1;
        const callId = id;
        const timer = setTimeout(() => {
          pending.delete(callId);
          reject(new Error(`${method}: no answer in ${CALL_TIMEOUT_MS / 1000} seconds.`));
        }, CALL_TIMEOUT_MS);
        pending.set(callId, { resolve, reject, method, timer });
        ws.send(JSON.stringify({ id: callId, method, params }));
      }),
    ]);

  await send("Page.enable");
  await send("Runtime.enable");
  await send("Emulation.setDeviceMetricsOverride", {
    width: Number(width),
    height: Number(height),
    deviceScaleFactor: scale ? Number(scale) : 1,
    mobile: false,
  });
  for (const step of steps) {
    if (step.hold) {
      // Hold back every request whose address matches, to see what a slow load looks like.
      const [pattern, ms] = step.hold;
      holds.push({ pattern: new RegExp(pattern), ms });
      if (holds.length === 1) await send("Fetch.enable", { patterns: [{ urlPattern: "*" }] });
      console.log("hold:", pattern, ms);
    } else if (step.goto) {
      await send("Page.navigate", { url: step.goto });
      await sleep(step.settle ?? 2500);
    } else if (step.eval) {
      const out = await send("Runtime.evaluate", {
        expression: step.eval,
        awaitPromise: true,
        returnByValue: true,
      });
      const r = out.result;
      console.log("eval:", JSON.stringify(r?.value ?? r?.description ?? out.exceptionDetails?.text ?? null));
    } else if (step.axe) {
      // Its colour rule reads the page's own colours, so it is no use in forced colours; none are forced here.
      await send("Runtime.evaluate", {
        expression: readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8"),
      });
      const out = await send("Runtime.evaluate", {
        expression: `axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] }).then((r) => r.violations.map((v) => v.id + " (" + v.nodes.length + "): " + v.nodes.slice(0, 2).map((n) => n.target.join(" ")).join(" ; ")))`,
        awaitPromise: true,
        returnByValue: true,
      });
      const broken = out.result?.value ?? ["axe did not run"];
      for (const line of broken) console.log(`axe: ${step.axe}: ${line}`);
      if (broken.length > 0) process.exitCode = 1;
    } else if (step.wait) {
      await sleep(step.wait);
    } else if (step.shot) {
      const out = await send("Page.captureScreenshot", {
        format: "png",
        captureBeyondViewport: step.full === true,
      });
      writeFileSync(step.shot, Buffer.from(out.data, "base64"));
      console.log("shot:", step.shot);
    } else if (step.shotOf) {
      const [selector, file] = step.shotOf;
      const box = await send("Runtime.evaluate", {
        expression: `(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return null; e.scrollIntoView({block:"center"}); const r = e.getBoundingClientRect(); return {x:r.x+window.scrollX,y:r.y+window.scrollY,width:r.width,height:r.height}; })()`,
        returnByValue: true,
      });
      const clip = box.result?.value;
      if (!clip) {
        console.log("shotOf: not found", selector);
        continue;
      }
      const out = await send("Page.captureScreenshot", {
        format: "png",
        captureBeyondViewport: true,
        clip: { ...clip, scale: 1 },
      });
      writeFileSync(file, Buffer.from(out.data, "base64"));
      console.log("shotOf:", file, JSON.stringify(clip));
    } else {
      throw new Error(`A step names nothing this script does: ${JSON.stringify(step)}`);
    }
  }
}

try {
  await run();
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
} finally {
  try {
    ws?.close();
  } catch {}
  if (chrome && chrome.exitCode === null) {
    const gone = new Promise((r) => chrome.once("exit", r));
    chrome.kill();
    await Promise.race([gone, sleep(3000)]);
  }
  // Chrome lets go of its profile a moment after it stops; try a few times.
  for (let i = 0; i < 5; i++) {
    try {
      rmSync(profile, { recursive: true, force: true });
      break;
    } catch {
      await sleep(300);
    }
  }
}
