import { existsSync, statSync } from "node:fs";
import path from "node:path";
import { EVENT_PAYLOADS } from "@agent-city/shared";
import Database from "better-sqlite3";
import { eventsIn, listCopies, type WorldCopy } from "./backup";
import { dbFileIn } from "./db";
import { DamagedCopy, troubleKind } from "./trouble";

/**
 * Why a town isn't opened, in words its owner can act on (decision 549). A damaged file ended the start with
 * "SqliteError: database disk image is malformed" and a stack; a file that had gone, or was empty, was worse:
 * a new town was founded in its place without a word, and five days later the last copy of the old one was deleted.
 */
export class NotOpened extends Error {}

const whenMade = (copy: WorldCopy): string =>
  new Date(copy.at).toLocaleString("en-GB", { dateStyle: "long", timeStyle: "short" });

/** The newest copy that is whole: a damaged one is no way back. */
function wholeCopy(dir: string): WorldCopy | null {
  for (const copy of listCopies(dir)) {
    try {
      if (eventsIn(copy.file, true) > 0) return copy;
    } catch {
      // The one before it, then.
    }
  }
  return null;
}

/** A download has no npm: there the copy is put back by hand. A log left beside it would be read into the copy. */
function wayBack(copy: WorldCopy, { dataDir, root }: Place): string {
  const there = `There is a whole copy from ${whenMade(copy)}.`;
  return existsSync(path.join(root, "release.json"))
    ? `${there} To put it back:\n\n1. Move every file whose name begins with "agent-city.sqlite" out of ${dataDir}\n2. Copy ${copy.file} there, and call it agent-city.sqlite`
    : `${there} To put it back, open a terminal in ${root} and run:\n\nnpm run world:restore -- ${copy.stamp}`;
}

export interface Place {
  dataDir: string;
  /** Where the daily copies are. */
  copies: string;
  /** The folder the command is run in. */
  root: string;
}

/**
 * Look at the town's file before anything is written to it. Throws `NotOpened` when there is no town in it but
 * there are copies of one, and when it holds entries this version doesn't know: opened all the same, a round that
 * had finished in a newer version was "closed off" as stopped, for good.
 */
export function checkTown(place: Place): void {
  const file = dbFileIn(place.dataDir);
  let types: string[] = [];
  if (existsSync(file) && statSync(file).size > 0) {
    // Read-only, so that looking folds nothing from a write-ahead log into a file that may be damaged.
    const db = new Database(file, { readonly: true, fileMustExist: true });
    try {
      const made = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'events'").get();
      if (made)
        types = (db.prepare("SELECT DISTINCT type FROM events").all() as Array<{ type: string }>).map(
          (row) => row.type,
        );
    } finally {
      db.close();
    }
  }
  const unknown = types.filter((type) => !Object.hasOwn(EVENT_PAYLOADS, type));
  if (unknown.length > 0) {
    // A damaged file says such things too, and must not send its owner looking for a newer version.
    eventsIn(file, true);
    const odd = unknown.find((type) => !/^[a-z_]+\.[a-z_]+$/.test(type));
    if (odd !== undefined) throw new DamagedCopy("an entry is of no kind the app ever wrote");
    throw new NotOpened(
      `This town was last used by a newer Idea Tryouts: it holds entries this version doesn't know (${unknown.slice(0, 3).join(", ")}). It wasn't opened, and nothing in it was changed. Start the newer version.`,
    );
  }
  if (types.length > 0) return;
  const copy = wholeCopy(place.copies);
  if (copy)
    throw new NotOpened(
      `There is no town in ${file}, but there are copies of one, so no new town was started. ${wayBack(copy, place)}\n\nTo start a new town instead, move the copies out of ${place.copies} first.`,
    );
}

/** What to tell the owner of a start that failed on the disk, or null when it failed on something else. */
export function whyNotOpened(err: unknown, place: Place): string | null {
  if (err instanceof NotOpened) return err.message;
  const kind = troubleKind(err);
  const file = dbFileIn(place.dataDir);
  if (kind === "full")
    return `The disk is full, so the town can't be opened. Free some space on the drive of ${place.dataDir}, then start Idea Tryouts again.`;
  if (kind === "busy")
    return `Another program is holding the town's file, ${file}. Close it, then start Idea Tryouts again.`;
  if (kind === "disk")
    return `The drive didn't answer as it should while the town was being opened. Check the drive of ${place.dataDir}, then start Idea Tryouts again.`;
  const code = (err as { code?: unknown } | null)?.code;
  const syscall = (err as { syscall?: unknown } | null)?.syscall;
  // The folder can't be made: its drive has gone, or a file has its name.
  const folder =
    syscall === "mkdir" ||
    ((code === "EACCES" || code === "EPERM") && syscall !== "listen" && syscall !== "spawn");
  if (kind === "refused" || folder)
    return `Idea Tryouts can't write in ${place.dataDir}. Check that the drive is there and that the folder and the file agent-city.sqlite aren't read-only, then start Idea Tryouts again.`;
  if (kind !== "damaged") return null;
  const copy = wholeCopy(place.copies);
  return `The town's file is damaged, so it wasn't opened: ${file}.\n\n${
    copy
      ? `${wayBack(copy, place)}\n\nThe damaged file is kept beside it.`
      : `There is no whole copy of it in ${place.copies}. Keep the file: some of it can perhaps still be read. To start a new town, move it out of that folder.`
  }`;
}
