import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { Worker } from "node:worker_threads";
import Database from "better-sqlite3";
import { dbFileIn, type Sqlite } from "./db";
import { DamagedCopy, troubleKind } from "./trouble";

/**
 * Copies of the world (decision 487). The world is one file, and everything the owner has put into
 * it (rankings, decision records, test results) is in no other place. Once a day the running app
 * copies it with SQLite's own online backup, which gives a whole and consistent file while the app
 * goes on writing, and keeps the newest few. `npm run world:restore` puts one back.
 *
 * A copy in the same folder is no help if the disk goes: AGENT_CITY_BACKUP_DIR names another place
 * (a second drive, a synced folder).
 */
export const BACKUPS_KEPT = 5;
export const BACKUP_EVERY_MS = 24 * 3_600_000;
/** A town not copied for this long is said on the page: until then a drive may only be out for the day. */
export const BACKUP_LATE_MS = 3 * BACKUP_EVERY_MS;

const NAME = /^agent-city-((\d{4})-(\d{2})-(\d{2})-(\d{2})(\d{2}))\.sqlite$/;

export interface WorldCopy {
  /** "2026-12-22-1605": the computer's own day and time, which is also the order. */
  stamp: string;
  file: string;
  bytes: number;
  /** When it was made, from its name: a synced folder gives its files times of its own. */
  at: number;
}

export function backupDirIn(dataDir: string, env: NodeJS.ProcessEnv = process.env): string {
  return env.AGENT_CITY_BACKUP_DIR ? path.resolve(env.AGENT_CITY_BACKUP_DIR) : path.join(dataDir, "backups");
}

/** The copies there are, newest first. */
export function listCopies(dir: string): WorldCopy[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .flatMap((name) => {
      const m = NAME.exec(name);
      if (!m) return [];
      const file = path.join(dir, name);
      const [y, month, d, h, min] = m.slice(2).map(Number) as [number, number, number, number, number];
      const at = new Date(y, month - 1, d, h, min).getTime();
      return [{ stamp: m[1] as string, file, bytes: statSync(file).size, at }];
    })
    .sort((a, b) => b.stamp.localeCompare(a.stamp));
}

function stampOf(now: number): string {
  const d = new Date(now);
  const two = (n: number): string => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}`;
}

/** How many events a world's file holds; throws when the file is no world or is damaged. */
export function eventsIn(file: string, check = false): number {
  const db = new Database(file, { readonly: true, fileMustExist: true });
  try {
    if (check) {
      const [row] = db.pragma("quick_check") as Array<{ quick_check: string }>;
      if (row?.quick_check !== "ok") throw new DamagedCopy(row?.quick_check ?? "no answer");
    }
    return (db.prepare("SELECT COUNT(*) AS n FROM events").get() as { n: number }).n;
  } finally {
    db.close();
  }
}

/**
 * The same count with the check, on a thread of its own: reading 80 MB through takes a third of a second and more
 * on a busy laptop, and the server answers nobody meanwhile.
 */
function eventsApart(file: string): Promise<number> {
  const script = `
    const { parentPort, workerData } = require("node:worker_threads");
    const db = new (require(workerData.sqlite))(workerData.file, { readonly: true, fileMustExist: true });
    try {
      const said = db.pragma("quick_check")[0].quick_check;
      parentPort.postMessage({ said, events: said === "ok" ? db.prepare("SELECT COUNT(*) AS n FROM events").get().n : 0 });
    } catch (err) {
      if (!/^SQLITE_(CORRUPT|NOTADB)/.test(err.code)) throw err;
      parentPort.postMessage({ said: err.message, events: 0 });
    } finally {
      db.close();
    }`;
  const sqlite = createRequire(import.meta.url).resolve("better-sqlite3");
  return new Promise((resolve, reject) => {
    const worker = new Worker(script, { eval: true, workerData: { sqlite, file } });
    let answer: { said: string; events: number } | null = null;
    worker.once("message", (found: { said: string; events: number }) => {
      answer = found;
    });
    worker.once("error", reject);
    // Only once the thread has ended: it tells what it found before it lets go of the file, and Windows renames no file that
    // is open. Four of seven daily copies of the owner's town failed on that (2026-12-26).
    worker.once("exit", () => {
      if (answer === null) reject(new Error("The copy's check ended without an answer."));
      else if (answer.said === "ok") resolve(answer.events);
      else reject(new DamagedCopy(answer.said));
    });
  });
}

/**
 * What the owner is told of a copy that couldn't be made, or null while it can wait: the newest one is recent.
 * It was a line in the log alone, and a folder that had gone could stay unnoticed for months.
 */
export function copyTroubleSaid(err: unknown, dir: string, now: number): string | null {
  if (troubleKind(err) === "damaged")
    return "Your town's file is damaged: today's copy of it failed its check, so the older copies were kept. Close Idea Tryouts, then put the newest one back. The user guide says how, under Copies of your town.";
  const newest = listCopies(dir).find((c) => c.at <= now);
  if (newest && now - newest.at < BACKUP_LATE_MS) return null;
  const since = newest
    ? `hasn't been copied since ${new Date(newest.at).toLocaleDateString("en-GB", { dateStyle: "long" })}`
    : "has no copy";
  return `Your town ${since}, because ${dir} can't be written. Check that the drive is there and has room.`;
}

/**
 * Copy the world if the newest copy is a day old or there is none. Null when it was not due. The
 * copy is written under another name and only takes its own once it has been opened and holds as
 * many events as the world had when it began, so a copy cut short never stands as a good one, and
 * no older copy goes before the new one is in place.
 */
export async function backUpWorld(input: {
  sqlite: Sqlite;
  dir: string;
  now: number;
  keep?: number;
  everyMs?: number;
}): Promise<WorldCopy | null> {
  const { sqlite, dir, now, keep = BACKUPS_KEPT, everyMs = BACKUP_EVERY_MS } = input;
  // A copy from later than now was made before the clock was set back. It says nothing about when the
  // next is due, or none would be made until that day came, and it is the first to go.
  const ahead = (c: WorldCopy): boolean => c.at > now;
  const newest = listCopies(dir).find((c) => !ahead(c));
  if (newest && now - newest.at < everyMs) return null;
  const events = (sqlite.prepare("SELECT COUNT(*) AS n FROM events").get() as { n: number }).n;
  if (events === 0) return null;
  mkdirSync(dir, { recursive: true });
  const stamp = stampOf(now);
  const file = path.join(dir, `agent-city-${stamp}.sqlite`);
  const part = `${file}.part`;
  try {
    // One cut short when the app was stopped would lie there for good, as large as the town.
    for (const name of readdirSync(dir))
      if (/^agent-city-[\d-]+\.sqlite\.part/.test(name)) rmSync(path.join(dir, name), { force: true });
    await sqlite.backup(part);
    // One plain file, with no write-ahead log of its own to be lost from beside it.
    const copy = new Database(part);
    try {
      copy.pragma("journal_mode = DELETE");
    } finally {
      copy.close();
    }
    // Read through, not only counted: a copy of a damaged world has all its events by the count, and took the
    // place of a good one each day until none was left.
    if ((await eventsApart(part)) < events) throw new Error("The copy came out short.");
    renameSync(part, file);
  } finally {
    for (const left of [part, `${part}-wal`, `${part}-shm`]) rmSync(left, { force: true });
  }
  const copies = listCopies(dir);
  for (const old of [...copies.filter((c) => !ahead(c)), ...copies.filter(ahead)].slice(keep))
    rmSync(old.file, { force: true });
  return listCopies(dir).find((c) => c.stamp === stamp) ?? null;
}

/**
 * Fold the write-ahead log into the file, so that the one file set aside is whole. Looked at first: with a log
 * that isn't its own, or damaged, the two are set aside as they are, or a good file would be spoiled by the folding.
 */
function foldIn(world: string): void {
  try {
    eventsIn(world, true);
  } catch (err) {
    if (troubleKind(err) === "damaged") return;
    // A file with no table of events has nothing to fold.
    if (!/no such table/.test(err instanceof Error ? err.message : "")) throw err;
  }
  const old = new Database(world, { fileMustExist: true });
  try {
    old.pragma("wal_checkpoint(TRUNCATE)");
  } finally {
    old.close();
  }
}

/** A name nothing has yet: two restores in one minute wrote the second world over the first. */
function freeName(dataDir: string, stamp: string): string {
  for (let n = 1; ; n++) {
    const file = path.join(dataDir, `agent-city.before-restore-${stamp}${n === 1 ? "" : `-${n}`}.sqlite`);
    if (!existsSync(file)) return file;
  }
}

/**
 * Put a copy back as the world. The world that was there is kept beside it under a name of its own,
 * never deleted, and it need not be readable: a damaged one is what copies are for. The app has to be stopped: on Windows a running one holds the file, and the first
 * rename then fails with nothing changed.
 */
export async function restoreWorld(input: {
  dataDir: string;
  copy: WorldCopy;
  now: number;
}): Promise<{ events: number; keptAs: string | null }> {
  const { dataDir, copy, now } = input;
  const events = eventsIn(copy.file, true);
  const world = dbFileIn(dataDir);
  const next = `${world}.restoring`;
  rmSync(next, { force: true });
  let keptAs: string | null = null;
  try {
    const source = new Database(copy.file, { readonly: true, fileMustExist: true });
    try {
      await source.backup(next);
    } finally {
      source.close();
    }
    if (eventsIn(next) !== events) throw new Error("The copy didn't arrive whole. Check the disk has room.");
    if (existsSync(world)) {
      foldIn(world);
      keptAs = freeName(dataDir, stampOf(now));
      try {
        renameSync(world, keptAs);
      } catch (err) {
        throw new Error("The world's file is in use. Stop Idea Tryouts, then try again.", { cause: err });
      }
    }
    // A log left beside the old world is the old world's. Read into another file it damages it.
    for (const left of ["-wal", "-shm"])
      if (existsSync(`${world}${left}`))
        renameSync(`${world}${left}`, `${keptAs ?? freeName(dataDir, stampOf(now))}${left}`);
    renameSync(next, world);
  } finally {
    for (const left of [next, `${next}-wal`, `${next}-shm`]) rmSync(left, { force: true });
  }
  return { events, keptAs };
}
