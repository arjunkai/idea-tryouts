// The folder in which the app's window keeps its things: a browser profile of its own (scripts/start.mjs).
//
// Edge signs a new profile in by itself with the account Windows is signed in with, and begins to sync that person's
// passwords, favourites and history into it (the owner, 2027-01-01). The switch in QUIET stops that for a new folder. One that is signed in
// stays signed in, and nothing outside Edge can sign it out. So it is made anew, once, and what the page keeps comes along.
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { rm } from "node:fs/promises";
import path from "node:path";

/**
 * What keeps each browser from signing in by itself. Measured with new profiles: of Edge's switches only this name of a
 * feature does; --disable-sync, --allow-browser-signin=false and the settings in the profile don't. Chrome doesn't sign in.
 */
export const QUIET = { edge: ["--disable-features=msImplicitSignin"], chrome: [] };

/** In a folder begun without an account. Who signs in there after that did it themselves, and stays signed in. */
const BEGUN = "begun-without-account";
/** What the page keeps: its settings and unfinished texts, and the picture of the town. */
const KEPT = ["Local Storage", "IndexedDB"];

const asideOf = (plain) => `${plain}.signed-in`;

function settingsOf(dir) {
  try {
    return JSON.parse(readFileSync(path.join(dir, "Default", "Preferences"), "utf8"));
  } catch {
    return {};
  }
}

/**
 * Edge names a window's taskbar identity after this folder, and Windows keeps one picture for each identity
 * and goes on showing it: under the plain name, that is the logo of early December. So the folder
 * carries the logo's own mark, and moves to a new name with a new logo, with all it holds.
 */
function underItsMark(plain, mark) {
  const base = path.dirname(plain);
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

/** A new folder at `to` with what the page kept in `from`, and how far its window was zoomed. */
function beginWith(from, to) {
  rmSync(to, { recursive: true, force: true });
  mkdirSync(path.join(to, "Default"), { recursive: true });
  for (const name of KEPT) {
    const kept = path.join(from, "Default", name);
    if (existsSync(kept)) cpSync(kept, path.join(to, "Default", name), { recursive: true });
  }
  const zoom = settingsOf(from).partition?.per_host_zoom_levels;
  if (zoom)
    writeFileSync(
      path.join(to, "Default", "Preferences"),
      JSON.stringify({ partition: { per_host_zoom_levels: zoom } }),
    );
  writeFileSync(path.join(to, BEGUN), "");
}

/** Renames, or says that it can't: a file in it is open, or a guard against viruses is reading it. */
function moved(from, to) {
  try {
    renameSync(from, to);
    return true;
  } catch {
    return false;
  }
}

/** Whether this start may move the folders now. Another one is done in a fraction of a second; one that was cut off left its sign lying. */
function alone(sign) {
  for (let i = 0; i < 600; i += 1) {
    try {
      mkdirSync(sign);
      return true;
    } catch {
      if (!putAside(sign)) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
    }
  }
  return false;
}

/**
 * Moves the sign of a start that was cut off out of the way. Its new name is its own age, and that works once: a second start
 * that saw the same one lying can't take away the new sign that stands there by then. What can't be moved right now is waited for, like one in use.
 */
function putAside(sign) {
  try {
    const since = statSync(sign).mtimeMs;
    if (Date.now() - since <= 10_000) return false;
    renameSync(sign, `${sign}.${since}`);
    return true;
  } catch {
    return false;
  }
}

/** Takes this start's sign away, and after it the ones put aside. What can't go now goes at a later start. */
function takeAway(sign) {
  const old = `${path.basename(sign)}.`;
  try {
    rmSync(sign, { recursive: true, force: true, maxRetries: 3 });
    for (const name of readdirSync(path.dirname(sign)))
      if (name.startsWith(old))
        rmSync(path.join(path.dirname(sign), name), { recursive: true, force: true, maxRetries: 3 });
  } catch {
    // The app opens all the same.
  }
}

/**
 * The window's folder on Windows, without an account that Edge put there. `plain` is its path without the logo's mark.
 * One start after the other: pressed twice, the second took the folder away while the first was copying out of it.
 * Whatever fails here, the app opens with the folder there is, and the next start tries again.
 */
export function windowProfile(browser, plain, mark) {
  const sign = `${plain}.moving`;
  mkdirSync(path.dirname(plain), { recursive: true });
  if (!alone(sign)) return underItsMark(plain, mark);
  try {
    return withoutAccount(browser, plain, mark);
  } finally {
    takeAway(sign);
  }
}

function withoutAccount(browser, plain, mark) {
  const dir = underItsMark(plain, mark);
  // Chrome doesn't sign in by itself: an account there is the person's own doing.
  if (browser !== "edge") return dir;
  const aside = asideOf(plain);
  // Cut off between the two moves below: back, and once more.
  if (!existsSync(dir) && existsSync(aside) && !moved(aside, dir)) return aside;
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, BEGUN), "");
    return dir;
  }
  if (existsSync(path.join(dir, BEGUN)) || !(settingsOf(dir).account_info?.length > 0)) return dir;
  // Its window is still open: at the next start.
  if (!moved(dir, aside)) return dir;
  const next = `${plain}.next`;
  try {
    beginWith(aside, next);
    renameSync(next, dir);
    return dir;
  } catch {
    // No room, or a file that can't be read: everything stays as it was.
    return moved(aside, dir) ? dir : aside;
  }
}

/** Takes away the folder that was signed in, once the new one stands: it holds a copy of the person's passwords and history. */
export async function clearSignedIn(plain, dir) {
  const aside = asideOf(plain);
  if (!existsSync(aside) || !existsSync(path.join(dir, BEGUN))) return;
  // What can't go yet goes at the next start.
  await rm(aside, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
}
