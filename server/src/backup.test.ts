import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { BACKUP_EVERY_MS, backUpWorld, eventsIn, listCopies, restoreWorld } from "./backup";
import { dbFileIn, type OpenDb, openDb } from "./db";

const NOW = Date.parse("2026-12-22T12:00:00Z");
const open: OpenDb[] = [];
const dirs: string[] = [];

function world(events: number): { dataDir: string; db: OpenDb; add: () => void } {
  const dataDir = mkdtempSync(path.join(os.tmpdir(), "backup-"));
  dirs.push(dataDir);
  const db = openDb(dbFileIn(dataDir));
  open.push(db);
  const add = (): void => {
    const cols = (
      db.sqlite.pragma("table_info(events)") as Array<{ name: string; type: string; pk: number }>
    ).filter((c) => c.pk === 0);
    db.sqlite
      .prepare(
        `INSERT INTO events (${cols.map((c) => c.name).join(",")}) VALUES (${cols.map(() => "?").join(",")})`,
      )
      .run(...cols.map((c) => (/INT/.test(c.type) ? 1 : "{}")));
  };
  for (let i = 0; i < events; i++) add();
  return { dataDir, db, add };
}

afterEach(() => {
  for (const db of open.splice(0)) db.close();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("copies of the world", () => {
  it("makes one a day while the app has the world open, and keeps the newest few", async () => {
    const { dataDir, db, add } = world(3);
    const dir = path.join(dataDir, "backups");
    const at = (day: number) => NOW + day * BACKUP_EVERY_MS;
    const first = await backUpWorld({ sqlite: db.sqlite, dir, now: NOW, keep: 3, everyMs: 0 });
    expect(first && eventsIn(first.file, true)).toBe(3);
    // Not due again: the newest copy's own time says so.
    expect(await backUpWorld({ sqlite: db.sqlite, dir, now: NOW + BACKUP_EVERY_MS / 2 })).toBeNull();
    for (const day of [1, 2, 3, 4]) {
      add();
      await backUpWorld({ sqlite: db.sqlite, dir, now: at(day), keep: 3, everyMs: 0 });
    }
    const copies = listCopies(dir);
    expect(copies.map((c) => eventsIn(c.file))).toEqual([7, 6, 5]);
    // Nothing half-written is left, and the world itself was not touched.
    expect(readdirSync(dir)).toHaveLength(3);
    expect(eventsIn(dbFileIn(dataDir))).toBe(7);
  });

  it("makes one of a town as large as a real one: the check has let go of the file before it gets its name", async () => {
    const { dataDir, db } = world(3);
    const dir = path.join(dataDir, "backups");
    // Read through, 40 MB fill the check's memory, and it takes a moment to let go. Windows renames no file that is open: none of
    // twelve copies of a real town was made on the owner's computer (2026-12-26).
    const cols = db.sqlite.pragma("table_info(events)") as Array<{ name: string; type: string; pk: number }>;
    const free = cols.filter((c) => c.pk === 0);
    const long = "x".repeat(4000);
    db.sqlite
      .prepare(
        `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 10000)
         INSERT INTO events (${free.map((c) => c.name).join(",")})
         SELECT ${free.map((c) => (/INT/.test(c.type) ? "1" : c.name === "payload" ? "?" : "'{}'")).join(",")} FROM n`,
      )
      .run(long);
    for (const day of [0, 1, 2]) {
      const copy = await backUpWorld({ sqlite: db.sqlite, dir, now: NOW + day * BACKUP_EVERY_MS });
      expect(copy?.bytes ?? 0).toBeGreaterThan(20_000_000);
    }
    expect(readdirSync(dir).filter((name) => name.includes(".part"))).toEqual([]);
  }, 60_000);

  it("goes on after the clock was set back, and doesn't keep the misdated copies over the new ones", async () => {
    const { dataDir, db } = world(3);
    const dir = path.join(dataDir, "backups");
    const ahead = NOW + 300 * BACKUP_EVERY_MS;
    for (const day of [0, 1, 2])
      await backUpWorld({ sqlite: db.sqlite, dir, now: ahead + day * BACKUP_EVERY_MS, keep: 3 });
    expect(listCopies(dir)).toHaveLength(3);
    // The clock is put right. No copy would have been made for ten months, and the first deleted at once.
    const made = await backUpWorld({ sqlite: db.sqlite, dir, now: NOW, keep: 3 });
    expect(made).not.toBeNull();
    expect(listCopies(dir)).toHaveLength(3);
    // And from then on once a day, not at every look.
    expect(await backUpWorld({ sqlite: db.sqlite, dir, now: NOW + 3_600_000, keep: 3 })).toBeNull();
    expect(await backUpWorld({ sqlite: db.sqlite, dir, now: NOW + BACKUP_EVERY_MS, keep: 3 })).not.toBeNull();
  });

  it("makes one on each side of New Year, the newest first", async () => {
    const { dataDir, db } = world(3);
    const dir = path.join(dataDir, "backups");
    const eve = new Date(2026, 11, 31, 9).getTime();
    for (const day of [0, 1, 2])
      expect(await backUpWorld({ sqlite: db.sqlite, dir, now: eve + day * BACKUP_EVERY_MS })).not.toBeNull();
    expect(listCopies(dir).map((c) => c.stamp)).toEqual([
      "2027-01-02-0900",
      "2027-01-01-0900",
      "2026-12-31-0900",
    ]);
  });

  it("does not copy an empty world, nor count a file that is not a copy", async () => {
    const { dataDir, db } = world(0);
    const dir = path.join(dataDir, "backups");
    expect(await backUpWorld({ sqlite: db.sqlite, dir, now: NOW })).toBeNull();
    writeFileSync(path.join(dataDir, "agent-city-notes.sqlite"), "x");
    expect(listCopies(dataDir)).toEqual([]);
  });

  it("puts a copy back and keeps the world it replaced", async () => {
    const { dataDir, db, add } = world(3);
    const dir = path.join(dataDir, "backups");
    const copy = await backUpWorld({ sqlite: db.sqlite, dir, now: NOW });
    if (!copy) throw new Error("no copy");
    add();
    add();
    db.close();
    open.length = 0;
    const done = await restoreWorld({ dataDir, copy, now: NOW });
    expect(done.events).toBe(3);
    expect(eventsIn(dbFileIn(dataDir), true)).toBe(3);
    expect(done.keptAs && eventsIn(done.keptAs, true)).toBe(5);
    // The copy is still there to use again.
    expect(eventsIn(copy.file)).toBe(3);
  });

  it("refuses a damaged copy and leaves the world as it is", async () => {
    const { dataDir, db } = world(3);
    db.close();
    open.length = 0;
    const file = path.join(dataDir, "agent-city-2026-12-01-0900.sqlite");
    writeFileSync(file, "not a database, whatever its name says".repeat(200));
    await expect(
      restoreWorld({ dataDir, copy: { stamp: "2026-12-01-0900", file, bytes: 1, at: 1 }, now: NOW }),
    ).rejects.toThrow();
    expect(eventsIn(dbFileIn(dataDir))).toBe(3);
    expect(readdirSync(dataDir).filter((n) => /restor/.test(n))).toEqual([]);
  });
});
