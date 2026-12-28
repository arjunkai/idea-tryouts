import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { events, type OpenDb, openDb } from "./db";

/** One prepared statement for each text of SQL, kept and used again (decision 586). */
describe("the database's statements", () => {
  let open: OpenDb;
  beforeEach(() => {
    open = openDb(":memory:");
  });
  afterEach(() => open.close());

  const row = (seq: number) => ({
    seq,
    ts: seq,
    roundId: "r1",
    type: "round.started",
    actorId: null,
    towerId: null,
    payload: "{}",
    v: 1,
  });

  it("are prepared once, whoever asks", () => {
    const { sqlite, db } = open;
    expect(sqlite.prepare("SELECT 1 AS n")).toBe(sqlite.prepare("SELECT 1 AS n"));
    for (let seq = 1; seq <= 50; seq++) db.insert(events).values(row(seq)).run();
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM events").get()).toEqual({ n: 50 });
  });

  it("give rows by name again after Drizzle has read them as lists", () => {
    const { sqlite, db } = open;
    db.insert(events).values(row(1)).run();
    const query = db.select({ seq: events.seq }).from(events).where(eq(events.seq, 1));
    expect(query.all()).toEqual([{ seq: 1 }]);
    const { sql } = query.toSQL();
    expect(sqlite.prepare(sql).all(1)).toEqual([{ seq: 1 }]);
    expect(query.all()).toEqual([{ seq: 1 }]);
  });

  it("don't pile up when the text differs each time", () => {
    const { sqlite } = open;
    const first = sqlite.prepare("SELECT 0 AS n");
    for (let n = 1; n <= 400; n++) sqlite.prepare(`SELECT ${n} AS n`).get();
    expect(sqlite.prepare("SELECT 0 AS n")).not.toBe(first);
    expect(sqlite.prepare("SELECT 0 AS n").get()).toEqual({ n: 0 });
  });
});
