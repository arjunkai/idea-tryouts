import { randomUUID } from "node:crypto";
import { renameSync, rmSync, writeFileSync } from "node:fs";

/**
 * A small file written whole or not at all: beside its place under another name, then moved over it. Written
 * straight into place it is emptied first, so a full disk or a stop at that moment leaves nothing of it.
 */
export function writeWhole(file: string, text: string, options: { mode?: number } = {}): void {
  const temp = `${file}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temp, text, { encoding: "utf8", ...options });
    // On Windows a virus scanner can hold a new file for a moment: try the move again shortly.
    for (let attempt = 0; ; attempt++) {
      try {
        renameSync(temp, file);
        break;
      } catch (error) {
        const { code } = error as NodeJS.ErrnoException;
        if (attempt >= 4 || (code !== "EPERM" && code !== "EBUSY" && code !== "EACCES")) throw error;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 40 * (attempt + 1));
      }
    }
  } finally {
    rmSync(temp, { force: true });
  }
}
