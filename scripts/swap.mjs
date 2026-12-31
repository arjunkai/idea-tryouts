// Puts a new version of Idea Tryouts in the place of the one that is there, and undoes every step when one fails (decision 584).
//
// The app can't replace its own folder while it runs, so it starts a copy of this file from the computer's temporary folder
// and closes. The town (data) and the keys (.env) are in the app's folder: they move to the new one, and never leave the
// drive. The old folder is kept beside the new one, for "Go back".
//
//   node swap.mjs plan.json
import { spawn } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** What is the owner's and not the app's. */
export const THEIRS = ["data", ".env"];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Windows holds a folder while anything in it is open, for a moment after a program has ended too. */
async function move(from, to, tries, waitMs) {
  for (let n = 1; ; n += 1) {
    try {
      renameSync(from, to);
      return;
    } catch (err) {
      if (n >= tries) throw err;
      await sleep(waitMs);
    }
  }
}

/**
 * `next` takes the place of `root`; what was there becomes `old`. Throws with everything back where it was when a step
 * can't be done.
 */
export async function swapFolders({ root, next, old, tries = 40, waitMs = 500 }) {
  if (!existsSync(next)) throw new Error("The new version isn't where it was unpacked.");
  if (existsSync(old)) throw new Error("The place for the old version is taken.");
  const undo = [];
  const step = async (from, to) => {
    await move(from, to, tries, waitMs);
    undo.unshift(() => move(to, from, tries, waitMs));
  };
  try {
    await step(root, old);
    await step(next, root);
    for (const name of THEIRS) {
      const from = path.join(old, name);
      if (!existsSync(from)) continue;
      const to = path.join(root, name);
      if (existsSync(to)) throw new Error(`The new version came with a ${name} of its own.`);
      await step(from, to);
    }
  } catch (err) {
    for (const back of undo) await back();
    throw err;
  }
}

/** The program shortcuts and pins start since 1.0.3 (decision 644). This file runs alone, so it can't ask release-parts.mjs. */
const PROGRAM = "Idea Tryouts.exe";

/**
 * Gone back to a version from before there was that program, a pin made since would start nothing. It starts any version, so
 * the older one gets it too.
 */
export function keepProgram({ root, old }) {
  const [from, to] = [path.join(old, PROGRAM), path.join(root, PROGRAM)];
  if (existsSync(from) && !existsSync(to)) copyFileSync(from, to);
}

async function gone(pid, forMs) {
  const until = Date.now() + forMs;
  while (Date.now() < until) {
    try {
      process.kill(pid, 0);
    } catch {
      return true;
    }
    await sleep(200);
  }
  return false;
}

/** Removes what an update before this one kept. Only a folder that is an old app, and holds nobody's town. */
export function clearOld(old) {
  if (!existsSync(old)) return;
  if (!existsSync(path.join(old, "release.json")) || THEIRS.some((name) => existsSync(path.join(old, name))))
    throw new Error("The place for the old version is taken.");
  rmSync(old, { recursive: true, force: true });
}

/** What stood in the way, for the owner. */
export function inWords(err) {
  if (["EPERM", "EBUSY", "EACCES", "ENOTEMPTY"].includes(err?.code))
    return "Another program is holding the app's folder open, so nothing was changed. Close it, then try again.";
  if (err?.code === "ENOSPC") return "There isn't enough room on the disk for the new version.";
  return err instanceof Error ? err.message : String(err);
}

async function main(file) {
  const plan = JSON.parse(readFileSync(file, "utf8"));
  let result = { ok: true };
  try {
    if (!(await gone(plan.pid, 60_000))) throw new Error("The app didn't close in time.");
    clearOld(plan.old);
    await swapFolders(plan);
  } catch (err) {
    result = { ok: false, why: inWords(err) };
  }
  try {
    mkdirSync(path.dirname(plan.result), { recursive: true });
    writeFileSync(plan.result, `${JSON.stringify({ ...plan.note, ...result, at: Date.now() })}\n`);
  } catch {
    // The app starts all the same; it only can't say how it went.
  }
  try {
    if (result.ok) keepProgram(plan);
  } catch {
    // Only a pin is lost, not the version that starts now.
  }
  // Whichever version stands there now is started, on the Node it brings, in the window that is still open.
  const own = path.join(plan.root, plan.ownNode);
  spawn(
    existsSync(own) ? own : plan.node,
    [path.join(plan.root, "scripts", "start.mjs"), "--app", "--no-window", ...plan.args],
    {
      cwd: plan.root,
      env: { ...process.env, ...plan.env },
      detached: true,
      windowsHide: true,
      stdio: "ignore",
    },
  ).unref();
}

// By its real name: a Mac's temporary folder has two, and under the other one this did nothing at all.
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url))
  await main(process.argv[2]);
