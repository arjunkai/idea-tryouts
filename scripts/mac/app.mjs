// The Mac app starts here, with the Node inside it (scripts/mac/IdeaTryouts.swift).
//
// An app on a Mac shouldn't change itself, and whoever puts a new one in its place throws the old one away with all that is in
// it. So the program that runs, the town (data) and the keys (.env) live in the person's own Library, in one folder like the
// one a Windows download makes, and update themselves there in the same way (server/src/update.ts, scripts/swap.mjs).
//
//   ~/Library/Application Support/Idea Tryouts/app
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { OWN_NODE } from "../release-parts.mjs";
import { clearOld, swapFolders } from "../swap.mjs";

const versionIn = (root) => {
  try {
    return String(JSON.parse(readFileSync(path.join(root, "release.json"), "utf8")).version);
  } catch {
    return null;
  }
};

/** As numbers: 1.10 comes after 1.9. */
const isNewer = (a, b) => a.localeCompare(b, "en", { numeric: true }) > 0;

/**
 * Without the mark a download carries: the person let the app through once, and that goes for what it is made of. Leaving it
 * out of the copy isn't enough, since macOS marks every file that a marked app writes.
 */
function dittoCopy(from, to) {
  const { status, stderr } = spawnSync("/usr/bin/ditto", ["--noqtn", from, to], { encoding: "utf8" });
  if (status !== 0) throw new Error(`The app couldn't be put in its place. ${stderr ?? ""}`.trim());
  spawnSync("/usr/bin/xattr", ["-dr", "com.apple.quarantine", to]);
}

/** Whether the person pressed "Go back" from this very version: the app around the program still is that version, and put it back. */
function wentBackFrom(root, version) {
  try {
    const note = JSON.parse(readFileSync(path.join(root, "data", "update.json"), "utf8"));
    return note.ok === true && note.back === true && note.from === version;
  } catch {
    return false;
  }
}

/** Whether a copy started from there still answers: its files stay as they are until it has closed. */
async function answers(root) {
  try {
    const note = JSON.parse(readFileSync(path.join(root, "data", "running.json"), "utf8"));
    const res = await fetch(`http://127.0.0.1:${note.port}/api/health`, {
      signal: AbortSignal.timeout(2000),
    });
    return (await res.json()).pid === note.pid;
  } catch {
    return false;
  }
}

/**
 * Puts the program that came with the app (`from`) at `to`, where nothing is or something older. What stands there and is as
 * new or newer stays: the program updates itself, and the app around it does not. Says what it did.
 */
export async function bring({ from, to, copy = dittoCopy, running = answers }) {
  const [mine, there] = [versionIn(from), versionIn(to)];
  if (mine === null) throw new Error("The app isn't whole. Download it again.");
  if (there !== null && (!isNewer(mine, there) || wentBackFrom(to, mine))) return "kept";
  // Opened again within two minutes of closing the old one: the next start takes the new one.
  if (there !== null && (await running(to))) return "later";
  if (there === null && existsSync(to)) throw new Error(`Something else is in the app's place: ${to}`);
  const next = `${to}.next`;
  rmSync(next, { recursive: true, force: true });
  mkdirSync(path.dirname(to), { recursive: true });
  copy(from, next);
  if (there === null) {
    renameSync(next, to);
    return "new";
  }
  const old = `${to}.before`;
  clearOld(old);
  await swapFolders({ root: to, next, old });
  // As after an update from inside: Settings, Updates offers the way back.
  mkdirSync(path.join(to, "data"), { recursive: true });
  writeFileSync(
    path.join(to, "data", "update.json"),
    `${JSON.stringify({ ok: true, from: there, to: mine, copy: null, copyAt: null, at: Date.now() })}\n`,
  );
  return "newer";
}

async function main() {
  const from = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
  const to = path.join(os.homedir(), "Library", "Application Support", "Idea Tryouts", "app");
  await bring({ from, to });
  // Its own words go on to the window, with the address in them or with what went wrong.
  const { status } = spawnSync(
    path.join(to, OWN_NODE),
    [path.join(to, "scripts", "start.mjs"), "--app", "--no-window"],
    { cwd: to, stdio: "inherit" },
  );
  process.exit(status ?? 1);
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url))
  main().catch((err) => {
    process.stderr.write(`${err instanceof Error ? err.message : err}\n`);
    process.exit(1);
  });
