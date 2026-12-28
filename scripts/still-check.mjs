// Whether anything moves while a round runs: every heading, menu word, button, row and picture is measured four times a
// second, on Rounds, Usage and People, from the round's first second until two seconds after its last. Words may change
// where they stand; nothing may shift (decision 590). The feed's own lines
// come in at its top and push each other down, so of the feed only its place is measured. First, whether the
// town stands at the menu's foot for somebody who comes in from the town itself: it stayed black there until a reload.
// Two pages at a time, each in a browser of its own, so it plays two rounds.
//
//   node scripts/still-check.mjs [address] [AIs]     default http://127.0.0.1:5173, a slow practice round
//   node scripts/still-check.mjs http://127.0.0.1:5173 ollama,groq
//
// Start the app first (npm run dev:mock), on a copy: it plays a round. Exit code 1 when something moved.
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const at = (process.argv[2] ?? "http://127.0.0.1:5173").replace(/\/$/, "");
const towers = (process.argv[3] ?? "mock").split(",");
const TURNS = [["round", "usage"], ["agents"]];
const WATCHED = [
  "h1, h2, .top > p, nav a, main button, main a.btn, main img",
  ".prog, .prog .h > *, .phases > *, .steps > *",
  "main tr, main th, .feed",
  ".picked, .fg, .firm, .strip a, .fold",
].join(", ");

/** Runs in the page: looks until the round is over or the time is up, and gives what moved so far. */
const watch = (most) => `(async () => {
  const part = (e) => { const p = e.closest('.prog, .writers, .feed, .steps, .lines, .usage, .picked, .firm, nav, main'); return (p?.className?.split?.(' ')[0] ?? p?.tagName ?? '') + ' '; };
  // On its own page it can be stopped; on every other the menu says how far it is.
  const runs = () => document.querySelector(".prog .btn:not(.gold), .menu a[href='#/round'] .end") !== null;
  const look = () => {
    const seen = {}, count = {};
    for (const e of document.querySelectorAll(${JSON.stringify(WATCHED)})) {
      if (!e.checkVisibility() || e.closest(".pop, dialog")) continue;
      const r = e.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      // A row that has become a link is still that row.
      const kind = part(e) + e.tagName.toLowerCase() + (e.tagName === "TR" ? "" : "." + (String(e.className?.baseVal ?? e.className ?? "").split(" ")[0]));
      const right = e.matches(".prog .left, .prog .btn, .menu .end");
      seen[kind + " " + (count[kind] = (count[kind] ?? 0) + 1)] = [Math.round(right ? r.right : r.left), Math.round(r.top + scrollY), e.matches(".feed") ? 0 : Math.round(r.height)];
    }
    return seen;
  };
  const w = (window.__still ??= { was: null, looks: 0, moved: {}, over: false, after: 0 });
  const end = Date.now() + ${most};
  while (!w.over && Date.now() < end) {
    if (!runs() && w.looks === 0) { await new Promise((go) => setTimeout(go, 100)); continue; }
    // Over, it stays as it is for whoever watched it.
    if (!runs() && ++w.after > 8) w.over = true;
    else {
      const now = look();
      w.looks++;
      for (const k in now)
        if (w.was?.[k] && now[k].some((v, i) => Math.abs(v - w.was[k][i]) > 1)) (w.moved[k] ??= []).push(w.was[k] + " -> " + now[k]);
      w.was = now;
    }
    await new Promise((go) => setTimeout(go, 250));
  }
  return JSON.stringify({ looks: w.looks, over: w.over, moved: w.moved });
})()`;

const dir = mkdtempSync(path.join(os.tmpdir(), "agent-city-still-"));
const script = path.join(path.dirname(fileURLToPath(import.meta.url)), "browser-check.mjs");
/** The town at the menu's foot, once a page was pressed beside the town: its picture has loaded and has a size. */
const FROM_TOWN = `(async () => {
  const until = async (look, ms) => { for (const end = Date.now() + ms; Date.now() < end; await new Promise((go) => setTimeout(go, 200))) { const v = look(); if (v) return v; } return null; };
  const way = await until(() => [...document.querySelectorAll(".menu a[href='#/round']")].find((e) => e.checkVisibility()), 20000);
  if (!way) return "no way to the dashboard";
  way.click();
  const seen = await until(() => [...document.querySelectorAll(".menu .town .base")].find((i) => i.complete && i.naturalWidth > 0 && i.clientWidth > 100), 8000);
  return seen ? "there" : "not there";
})()`;
const fromTown = path.join(dir, "from-town.json");
writeFileSync(fromTown, JSON.stringify([{ goto: `${at}/#/town`, settle: 2500 }, { eval: FROM_TOWN }]));
const town = await new Promise((done) => {
  const run = spawn(process.execPath, [script, "1440", "830", fromTown], {
    env: { ...process.env, CDP_PORT: "9370" },
  });
  let out = "";
  for (const s of [run.stdout, run.stderr])
    s.on("data", (d) => {
      out += d;
    });
  run.on("close", () => done(/eval: "([^"]+)"/.exec(out)?.[1] ?? out.slice(-300)));
});
console.log(`from the town, the town at the menu's foot: ${town}`);
let bad = town !== "there";

const watchPage = (page, n) => {
  const file = path.join(dir, `${page}.json`);
  writeFileSync(
    file,
    JSON.stringify([
      { goto: `${at}/#/${page}`, settle: 1500 },
      ...Array.from({ length: 5 }, () => ({ eval: watch(45_000) })),
    ]),
  );
  return new Promise((done) => {
    const run = spawn(process.execPath, [script, "1440", "830", file], {
      env: { ...process.env, CDP_PORT: String(9371 + n) },
    });
    let out = "";
    run.stdout.on("data", (d) => {
      out += d;
    });
    run.stderr.on("data", (d) => {
      out += d;
    });
    run.on("close", () => done({ page, out }));
  });
};
for (const turn of TURNS) {
  const watched = turn.map(watchPage);
  // The pages are open and standing before the round starts: its first second counts too.
  await new Promise((go) => setTimeout(go, 4_500));
  const started = await fetch(`${at}/api/round/start`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: at },
    body: JSON.stringify({ towers, ...(towers.join() === "mock" ? { paced: true } : {}) }),
  });
  if (!started.ok) console.error(`No round started: ${await started.text()}`);
  bad ||= !started.ok;
  for (const { page, out } of await Promise.all(watched)) {
    // `eval:` prints a value as JSON, and the page's answer is JSON itself.
    const last = out
      .split("\n")
      .filter((l) => l.startsWith("eval: ") && l.includes("looks"))
      .at(-1);
    const said = last ? JSON.parse(JSON.parse(last.slice("eval: ".length))) : null;
    if (!said || said.looks === 0) {
      bad = true;
      console.log(`${page}: nothing was seen. ${out.slice(-300)}`);
      continue;
    }
    const moved = Object.entries(said.moved);
    if (moved.length > 0) bad = true;
    console.log(
      `${page}: ${said.looks} looks${said.over ? ", to the round's end and after it" : ""}, ${moved.length} things moved`,
    );
    for (const [what, how] of moved)
      console.log(`  ${what}, ${how.length} times: ${how.slice(0, 3).join("; ")}`);
  }
}
rmSync(dir, { recursive: true, force: true });
process.exitCode = bad ? 1 : 0;
