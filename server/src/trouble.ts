/**
 * What the disk said, when it was the disk (decision 549). A full disk came out as a tower "under maintenance"
 * with "database or disk is full" on its sign, and then ended the app: the round's own word that it had stopped
 * couldn't be saved either. Everything that saves names its trouble here, in one set of sentences.
 */
export type TroubleKind = "full" | "refused" | "damaged" | "busy" | "disk";

/** While the app runs: what is wrong, that it isn't saved, and what to do. */
export const TROUBLE_SAID: Record<TroubleKind, string> = {
  full: "The disk is full, so nothing can be saved. Free some space, then try again.",
  refused:
    "Idea Tryouts isn't allowed to write to its data folder, so nothing can be saved. Check the folder and the drive it is on, then try again.",
  damaged:
    "The town's file is damaged, so nothing can be saved. Close Idea Tryouts, then put a copy back with npm run world:restore.",
  busy: "Another program is holding the town's file, so nothing can be saved. Close it, then try again.",
  disk: "The disk didn't take what was written, so it isn't saved. Check the drive, then try again.",
};

/** Something could not be saved, and the town in memory is as it was before. */
export class CannotSave extends Error {
  constructor(
    readonly kind: TroubleKind,
    cause?: unknown,
  ) {
    super(TROUBLE_SAID[kind], { cause });
  }
}

/** Do it, or leave it when the disk won't take it: `store.trouble` says so, and what is left open is closed later. */
export function unlessTrouble(save: () => void): void {
  try {
    save();
  } catch (err) {
    if (troubleKind(err) === null) throw err;
  }
}

/** An entry of the log that isn't what the app wrote there. */
export class DamagedEntry extends Error {
  readonly code = "SQLITE_CORRUPT";
  constructor(seq: number, cause?: unknown) {
    super(`Entry ${seq} of the town's file can't be read.`, { cause });
  }
}

/** A copy that doesn't pass SQLite's own check. */
export class DamagedCopy extends Error {
  readonly code = "SQLITE_CORRUPT";
  constructor(said: string) {
    super(`The file is damaged: ${said}.`);
  }
}

/** Which trouble with the disk an error is, or null when it is about something else. */
export function troubleKind(err: unknown): TroubleKind | null {
  for (let at = err; at instanceof Error; at = at.cause) {
    if (at instanceof CannotSave) return at.kind;
    const { code } = at as { code?: unknown };
    if (typeof code !== "string") continue;
    if (/^(SQLITE_FULL|ENOSPC|EDQUOT)/.test(code)) return "full";
    // Not EACCES or EPERM: a program that may not be started says those too.
    if (/^(SQLITE_READONLY|SQLITE_CANTOPEN|SQLITE_PERM|EROFS)/.test(code)) return "refused";
    if (/^(SQLITE_CORRUPT|SQLITE_NOTADB)/.test(code)) return "damaged";
    if (/^(SQLITE_BUSY|SQLITE_LOCKED)/.test(code)) return "busy";
    if (/^SQLITE_IOERR/.test(code)) return "disk";
  }
  return null;
}
