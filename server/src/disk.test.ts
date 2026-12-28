import { spawn } from "node:child_process";
import {
  chmodSync,
  closeSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  truncateSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { type AppEvent, EVENT_PAYLOADS, type EventType, reduceEvents, stopCause } from "@agent-city/shared";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildServer } from "./api/server";
import { backUpWorld, copyTroubleSaid, eventsIn, listCopies, restoreWorld } from "./backup";
import { fixedClock } from "./clock";
import { REPO_ROOT } from "./config";
import { dbFileIn, type OpenDb, openDb } from "./db";
import { stateDigest } from "./game/fixtures";
import { DevCap } from "./gate";
import { checkTown, NotOpened, type Place, whyNotOpened } from "./opening";
import { EventStore } from "./store";
import { eventsOfType, testApp } from "./testing/harness";
import { CannotSave } from "./trouble";

/**
 * Can a town be lost or broken. Every town here is made up, and
 * no disk is filled: the refusal is SQLite's, given at the moment it would come.
 */
const DAY = 86_400_000;
const NOW = Date.parse("2026-12-22T12:00:00Z");
const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()?.();
});

const read = (file: string): AppEvent[] => {
  const raw = readFileSync(new URL(`../../fixtures/${file}`, import.meta.url));
  return (file.endsWith(".gz") ? gunzipSync(raw) : raw)
    .toString("utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as AppEvent);
};
const LOG = read("events/first-round.jsonl");

function put(db: OpenDb, events: readonly AppEvent[]): void {
  const add = db.sqlite.prepare("INSERT INTO events VALUES (?, ?, ?, ?, ?, ?, ?, ?)");
  db.sqlite.transaction(() => {
    for (const e of events)
      add.run(e.seq, e.ts, e.roundId, e.type, e.actorId, e.towerId, JSON.stringify(e.payload), e.v);
  })();
}

/** A folder with a town in it, closed, and where its copies would be. */
function town(events: readonly AppEvent[] = LOG): Place & { file: string } {
  const dataDir = mkdtempSync(path.join(os.tmpdir(), "agent-city-disk-"));
  cleanups.push(() => rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  const file = dbFileIn(dataDir);
  const db = openDb(file);
  put(db, events);
  db.close();
  return { dataDir, file, copies: path.join(dataDir, "backups"), root: "C:/town" };
}

/** Pages in the middle of the file with nothing in them: a bad stretch of a disk. */
function spoil(file: string): void {
  const size = statSync(file).size;
  const at = openSync(file, "r+");
  for (const share of [0.3, 0.5, 0.7])
    writeSync(at, Buffer.alloc(8192), 0, 8192, Math.floor((size * share) / 4096) * 4096);
  closeSync(at);
}

/** What a start says of this town, or null when it opens it. */
function start(place: Place & { file: string }): string | null {
  let db: OpenDb | null = null;
  try {
    checkTown(place);
    db = openDb(place.file);
    new EventStore(db, fixedClock());
    return null;
  } catch (err) {
    return whyNotOpened(err, place) ?? `not in plain words: ${String(err)}`;
  } finally {
    db?.close();
  }
}

async function copyOf(place: Place & { file: string }, now: number): Promise<string> {
  const db = openDb(place.file);
  try {
    const copy = await backUpWorld({ sqlite: db.sqlite, dir: place.copies, now, everyMs: 0 });
    return copy?.stamp ?? "";
  } finally {
    db.close();
  }
}

describe("a damaged town", () => {
  for (const [how, harm] of [
    ["cut short", (file: string) => truncateSync(file, Math.floor(statSync(file).size / 2))],
    ["with empty pages in it", spoil],
    ["that isn't a database", (file: string) => writeFileSync(file, "x".repeat(9000))],
    [
      "with one entry's words spoiled",
      (file: string) => {
        const db = openDb(file);
        db.sqlite.prepare("UPDATE events SET payload = '#' || payload WHERE seq = 500").run();
        db.close();
      },
    ],
  ] as const)
    it(`${how} says so, and names the newest copy that is whole`, async () => {
      const place = town();
      const good = await copyOf(place, NOW);
      writeFileSync(path.join(place.copies, "agent-city-2026-12-23-0900.sqlite"), "not a town");
      harm(place.file);
      const said = start(place);
      expect(said).toMatch(/^The town's file is damaged, so it wasn't opened/);
      expect(said).toContain(`npm run world:restore -- ${good}`);
      expect(said).not.toMatch(/SQLITE|Error|malformed|2026-12-23/);
    });

  it("tells whoever has the download how to do it by hand: there is no npm in it", async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), "agent-city-release-"));
    cleanups.push(() => rmSync(root, { recursive: true, force: true }));
    writeFileSync(path.join(root, "release.json"), "{}");
    const place = { ...town(), root };
    const good = await copyOf(place, NOW);
    spoil(place.file);
    const said = start(place);
    expect(said).toContain(good);
    expect(said).toContain("call it agent-city.sqlite");
    expect(said).not.toContain("npm");
  });

  it("says so when there is no copy, and what to do with the file", () => {
    const place = town();
    spoil(place.file);
    expect(start(place)).toMatch(/There is no whole copy of it .* Keep the file/s);
  });

  it("with one letter of an entry's kind changed isn't opened as if that never happened", () => {
    const place = town();
    const bytes = readFileSync(place.file);
    // The table's own row, not the index beside it, which still says what it was.
    const at = bytes.indexOf(`round.finished{"summary"`);
    const kind = at === -1 ? bytes.lastIndexOf("round.finished") : at;
    bytes.write("rXund", kind);
    writeFileSync(place.file, bytes);
    expect(start(place)).toMatch(/^The town's file is damaged/);
  });

  it("with another town's write-ahead log beside it doesn't spoil the file it is beside", async () => {
    const place = town();
    const season = read("events/season-one.jsonl");
    const other = town(season.slice(0, 2000));
    const good = await copyOf(place, NOW);
    const db = openDb(other.file);
    put(db, season.slice(2000, 3000));
    copyFileSync(`${other.file}-wal`, `${place.file}-wal`);
    db.close();
    const before = readFileSync(place.file);
    expect(start(place)).toMatch(/damaged/);
    const copy = listCopies(place.copies).find((c) => c.stamp === good);
    if (!copy) throw new Error("no copy");
    const done = await restoreWorld({ dataDir: place.dataDir, copy, now: NOW });
    // The log went with the file it was found beside, and is not read into the one put back.
    expect(start(place)).toBeNull();
    expect(eventsIn(place.file, true)).toBe(LOG.length);
    expect(existsSync(`${done.keptAs}-wal`)).toBe(true);
    expect(readFileSync(done.keptAs as string).length).toBe(before.length);
  });
});

describe("a town that isn't there", () => {
  for (const [how, harm] of [
    ["gone", (file: string) => rmSync(file)],
    ["empty", (file: string) => truncateSync(file, 0)],
    [
      "without its entries",
      (file: string) => {
        rmSync(file);
        openDb(file).close();
      },
    ],
  ] as const)
    it(`${how}, with copies of it: no new town is founded in its place`, async () => {
      const place = town();
      const good = await copyOf(place, NOW);
      harm(place.file);
      const said = start(place);
      expect(said).toMatch(/^There is no town in /);
      expect(said).toContain(good);
      expect(said).toContain("To start a new town instead, move the copies out of");
    });

  it("without copies is a first start", () => {
    const place = town();
    rmSync(place.file);
    expect(() => checkTown(place)).not.toThrow();
  });
});

describe("copies", () => {
  it("of a damaged town never take a good one's place", async () => {
    const place = town();
    await copyOf(place, NOW);
    // Left by an app stopped in the middle of a copy.
    writeFileSync(path.join(place.copies, "agent-city-2026-12-01-0900.sqlite.part"), "half");
    for (const day of [1, 2]) await copyOf(place, NOW + day * DAY);
    const good = listCopies(place.copies).map((c) => c.stamp);
    spoil(place.file);
    // The count alone reads the index and finds every event.
    expect(eventsIn(place.file)).toBe(LOG.length);
    const db = openDb(place.file);
    try {
      for (const day of [3, 4, 5, 6, 7, 8]) {
        const asked = backUpWorld({ sqlite: db.sqlite, dir: place.copies, now: NOW + day * DAY, everyMs: 0 });
        const failed = await asked.then(
          () => null,
          (err: unknown) => err,
        );
        expect(copyTroubleSaid(failed, place.copies, NOW + day * DAY)).toMatch(
          /^Your town's file is damaged/,
        );
      }
    } finally {
      db.close();
    }
    expect(listCopies(place.copies).map((c) => c.stamp)).toEqual(good);
    expect(readdirSync(place.copies)).toHaveLength(3);
  });

  it("that can't be made are said once the newest is three days old", () => {
    const place = town();
    const gone = new Error("no such drive");
    expect(copyTroubleSaid(gone, place.copies, NOW)).toMatch(/^Your town has no copy, because /);
    mkdirSync(place.copies);
    writeFileSync(path.join(place.copies, "agent-city-2026-12-22-0900.sqlite"), "");
    const made = new Date(2026, 11, 22, 9).getTime();
    expect(copyTroubleSaid(gone, place.copies, made + DAY)).toBeNull();
    expect(copyTroubleSaid(gone, place.copies, made + 4 * DAY)).toMatch(
      /hasn't been copied since 22 December 2026/,
    );
  });

  it("are put back over a damaged town, and two in one minute keep both towns they replaced", async () => {
    const place = town();
    await copyOf(place, NOW);
    const [copy] = listCopies(place.copies);
    if (!copy) throw new Error("no copy");
    spoil(place.file);
    const spoiled = readFileSync(place.file);
    const first = await restoreWorld({ dataDir: place.dataDir, copy, now: NOW });
    expect(start(place)).toBeNull();
    const second = await restoreWorld({ dataDir: place.dataDir, copy, now: NOW });
    expect(second.keptAs).not.toBe(first.keptAs);
    expect(readFileSync(first.keptAs as string).equals(spoiled)).toBe(true);
    expect(eventsIn(second.keptAs as string, true)).toBe(LOG.length);
  });
});

describe("a town of another version", () => {
  it("from the first week of the app opens whole, every entry still understood", async () => {
    const old = read("old/2026-11-27-first-round.jsonl.gz");
    for (const e of old)
      expect(EVENT_PAYLOADS[e.type as EventType]?.safeParse(e.payload).success, `${e.seq} ${e.type}`).toBe(
        true,
      );
    const place = town(old);
    expect(start(place)).toBeNull();
    const app = testApp({ dbFile: place.file });
    const { server } = await buildServer(app, { mockOnly: true });
    cleanups.push(async () => {
      await server.close();
      await app.dispose();
    });
    const ideas = old.filter((e) => e.type === "idea.drafted").length;
    expect(app.store.state.ideaOrder).toHaveLength(ideas);
    expect(app.store.state.rounds[app.store.state.roundOrder[0] ?? ""]?.status).toBe("finished");
    expect(app.store.rebuildProjections().events).toBeGreaterThanOrEqual(old.length);
  });

  it("from a newer one isn't opened, and not a byte of it changes", () => {
    const place = town();
    const db = openDb(place.file);
    db.sqlite
      .prepare("INSERT INTO events VALUES (?, 1, NULL, 'idea.sung_aloud', NULL, NULL, '{}', 1)")
      .run(LOG.length + 1);
    db.close();
    const before = readFileSync(place.file);
    expect(() => checkTown(place)).toThrow(NotOpened);
    expect(start(place)).toMatch(/last used by a newer Idea Tryouts.*idea\.sung_aloud/);
    expect(readFileSync(place.file).equals(before)).toBe(true);
  });
});

describe("a disk that is full", () => {
  /** A practice town on a file, and a disk that can be filled at an event and emptied again. */
  async function onDisk() {
    const dir = mkdtempSync(path.join(os.tmpdir(), "agent-city-full-"));
    const app = testApp({ dbFile: path.join(dir, "town.sqlite") });
    const said: string[] = [];
    const built = await buildServer(app, { mockOnly: true, say: (line) => said.push(line) });
    cleanups.push(async () => {
      await built.runner.evidence.idle();
      await built.server.close();
      await app.dispose();
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    });
    const { sqlite } = app.open;
    // Refused as a full disk refuses: at the end of the write, by SQLite's own error, and SQLite takes it back.
    let full: boolean | "once" = false;
    const real = sqlite.transaction.bind(sqlite) as (fn: (...args: unknown[]) => unknown) => unknown;
    vi.spyOn(sqlite, "transaction").mockImplementation(((fn: (...args: unknown[]) => unknown) =>
      real((...args) => {
        const done = fn(...args);
        if (!full) return done;
        if (full === "once") full = false;
        throw new Database.SqliteError("database or disk is full", "SQLITE_FULL");
      })) as never);
    const post = async (url: string, payload: object = {}) => {
      const r = await built.server.inject({ method: "POST", url, payload });
      return { status: r.statusCode, body: r.json() as { ok: boolean; reason?: string } };
    };
    return {
      ...built,
      app,
      said,
      post,
      fill: () => {
        full = true;
      },
      fillForOne: () => {
        full = "once";
      },
      empty: () => {
        full = false;
      },
    };
  }

  for (const [when, nth] of [
    ["round.started", 1],
    ["call.started", 3],
    ["idea.drafted", 2],
    ["grade.given", 5],
  ] as const)
    it(`at ${when} stops the round, blames no tower, and says so once there is room`, async () => {
      const t = await onDisk();
      const { store } = t.app;
      let n = 0;
      store.subscribe((e) => {
        if (e.type === when && ++n === nth) t.fill();
      });
      expect((await t.post("/api/round/start", { brief: "Tools for bakers", towers: ["mock"] })).status).toBe(
        200,
      );
      await expect.poll(() => t.runner.busy, { timeout: 15_000 }).toBe(false);
      const at = store.lastSeq;
      // Nothing is taken as saved, and each press says why.
      const press = await t.post("/api/briefs", { brief: "Kept?" });
      expect(press).toEqual({
        status: 507,
        body: {
          ok: false,
          reason: "The disk is full, so nothing can be saved. Free some space, then try again.",
        },
      });
      const again = await t.post("/api/round/start", { brief: "Tools for bakers", towers: ["mock"] });
      expect(again.status).toBe(507);
      expect((await t.post("/api/round/stop")).status).toBe(507);
      expect(store.lastSeq).toBe(at);
      expect(store.state.briefQueue).toEqual([]);
      expect(store.state.towers.mock?.status).toBe("open");
      expect(t.said.some((line) => line.startsWith("nothing can be saved: The disk is full"))).toBe(true);

      t.empty();
      expect(t.trouble.recover()).toBe(true);
      const round = store.state.rounds[store.state.roundOrder[0] ?? ""];
      expect(round?.status).toBe("aborted");
      expect(store.state.calls).toEqual({});
      // The state is what the file holds, and the next round plays to its end.
      expect(stateDigest(reduceEvents(store.all()))).toBe(stateDigest(store.state));
      expect((await t.post("/api/round/start", { brief: "Tools for bakers", towers: ["mock"] })).status).toBe(
        200,
      );
      await expect.poll(() => t.runner.busy, { timeout: 15_000 }).toBe(false);
      expect(store.state.rounds[store.state.roundOrder[1] ?? ""]?.status).toBe("finished");
    });

  it("for a moment only puts no working tower under maintenance", async () => {
    const t = await onDisk();
    const { store } = t.app;
    let n = 0;
    store.subscribe((e) => {
      if (e.type === "call.started" && ++n === 1) t.fillForOne();
    });
    await t.post("/api/round/start", { brief: "Tools for bakers", towers: ["mock"] });
    await expect.poll(() => t.runner.busy, { timeout: 15_000 }).toBe(false);
    expect(
      eventsOfType(store.all(), "tower.status_changed").filter(
        (e) => e.payload.status !== "open" && e.towerId === "mock",
      ),
    ).toEqual([]);
    expect(store.state.rounds[store.state.roundOrder[0] ?? ""]).toMatchObject({ status: "aborted" });
    expect(eventsOfType(store.all(), "round.aborted")[0]?.payload.reason).toMatch(/The disk is full/);
  });

  it("gives a queued brief back when its round could write nothing", async () => {
    const t = await onDisk();
    const { store } = t.app;
    await t.post("/api/briefs", { brief: "Tools for bakers", private: true });
    store.subscribe((e) => {
      if (e.type === "round.started") t.fill();
    });
    await t.post("/api/round/start", { towers: ["mock"] });
    await expect.poll(() => t.runner.busy, { timeout: 15_000 }).toBe(false);
    expect(store.state.briefQueue).toEqual([]);
    t.empty();
    expect(t.trouble.recover()).toBe(true);
    expect(store.state.briefQueue).toMatchObject([{ brief: "Tools for bakers", private: true }]);
  });

  it("ends a run of rounds, and doesn't leave it marked as on", async () => {
    const t = await onDisk();
    const { store } = t.app;
    store.subscribe((e) => {
      if (e.type === "grade.given") t.fill();
    });
    await t.post("/api/autoplay/start", { rounds: 3, brief: "Tools for bakers", towers: ["mock"] });
    await expect.poll(() => t.autoplay.running, { timeout: 15_000 }).toBe(false);
    expect(store.state.autoplay.on).toBe(true);
    t.empty();
    expect(t.trouble.recover()).toBe(true);
    expect(store.state.autoplay).toMatchObject({
      on: false,
      reason: "Nothing could be saved for a while, so autoplay stopped.",
    });
  });

  it("leaves the count of real calls as it was, and one that can't be read is called that", () => {
    const place = town();
    const file = path.join(place.dataDir, "dev-usage.json");
    writeFileSync(file, "");
    const cap = new DevCap(file);
    const said = cap.refusal("haiku") ?? "";
    expect(said).toMatch(/can't be read/);
    // Its sign offers no limit to change: no page changes this one.
    const sign = { status: "budget_frozen", statusReason: said, backAt: null, limitHit: null } as const;
    expect(stopCause(sign)).toBe("build");
    expect(cap.cloudRefusal("groq")).toMatch(/can't be read/);
    cap.countCloud("groq", true);
    expect(readFileSync(file, "utf8")).toBe("");
    // Its place taken by a folder of the same name: the write fails, and nothing is left lying about.
    rmSync(file);
    writeFileSync(file, JSON.stringify({ cap: 60, sonnetCap: 8, used: 5, sonnetUsed: 0 }));
    cap.countSpawn("haiku");
    expect(cap.remaining()?.used).toBe(6);
    expect(readdirSync(place.dataDir).filter((name) => name.endsWith(".tmp"))).toEqual([]);
  });
});

describe("the app killed", () => {
  it("at any moment of a round comes back with all that was written, and the round closed off", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "agent-city-kill-"));
    const file = path.join(dir, "town.sqlite");
    const app = testApp({ dbFile: file });
    const { server, runner } = await buildServer(app, { mockOnly: true });
    cleanups.push(async () => {
      await runner.evidence.idle();
      await server.close();
      await app.dispose();
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    });
    // What a killed process leaves is what the files hold at that moment, the write-ahead log with them.
    const taken: Array<{ at: string; seq: number; type: string; ideas: number }> = [];
    const want = new Set([
      "round.started",
      "call.started",
      "idea.drafted",
      "grade.given",
      "idea.scored",
      "round.finished",
    ]);
    app.store.subscribe((e) => {
      if (!want.delete(e.type)) return;
      const at = path.join(dir, `killed-${e.seq}.sqlite`);
      copyFileSync(file, at);
      copyFileSync(`${file}-wal`, `${at}-wal`);
      taken.push({ at, seq: e.seq, type: e.type, ideas: app.store.state.ideaOrder.length });
    });
    app.store.append({
      type: "brief.queued",
      actorId: "user",
      payload: { queueItemId: "brief-q1", brief: "Tools for bakers", private: true },
    });
    await runner.run({
      towers: ["mock"],
      evidence: false,
      brief: "Tools for bakers",
      private: true,
      queueItemId: "brief-q1",
    });
    expect(taken).toHaveLength(6);
    for (const { at, seq, type, ideas } of taken) {
      const next = testApp({ dbFile: at });
      expect(next.store.lastSeq, type).toBe(seq);
      const built = await buildServer(next, { mockOnly: true });
      const { state } = next.store;
      const round = state.rounds[state.roundOrder[0] ?? ""];
      expect(round?.status, type).toBe(type === "round.finished" ? "finished" : "aborted");
      expect(state.ideaOrder, type).toHaveLength(ideas);
      expect(state.calls, type).toEqual({});
      // Used up for no ideas, the brief is back, and still private.
      expect(state.briefQueue.map((q) => q.private)).toEqual(ideas === 0 ? [true] : []);
      const models = JSON.stringify(next.store.dumpProjections());
      next.store.rebuildProjections();
      expect(JSON.stringify(next.store.dumpProjections()), type).toBe(models);
      await built.server.close();
      await next.dispose();
    }
  }, 60_000);

  it("what a person did is on the disk itself before they are told", () => {
    const place = town();
    const db = openDb(place.file);
    const store = new EventStore(db, fixedClock());
    const asked = vi.spyOn(db.sqlite, "pragma");
    store.append({ type: "settings.changed", payload: { key: "sound.on", value: true } });
    expect(asked).not.toHaveBeenCalled();
    store.append({ type: "settings.changed", actorId: "user", payload: { key: "sound.on", value: false } });
    expect(asked.mock.calls.map((c) => c[0])).toEqual(["synchronous = FULL", "synchronous = NORMAL"]);
    expect(db.sqlite.pragma("synchronous", { simple: true })).toBe(1);
    // Refused, it is not in the state either.
    db.sqlite.pragma(`max_page_count = ${db.sqlite.pragma("page_count", { simple: true })}`);
    const seq = store.lastSeq;
    expect(() =>
      store.append({
        type: "settings.changed",
        actorId: "user",
        payload: { key: "round.seed", value: "z".repeat(50_000) },
      }),
    ).toThrow(CannotSave);
    expect(store.lastSeq).toBe(seq);
    expect(store.state.settings["round.seed"]).toBeUndefined();
    expect(db.sqlite.pragma("synchronous", { simple: true })).toBe(1);
    db.close();
  });
});

it("a folder that can't be made is said in the same way", () => {
  const place = town();
  const dataDir = path.join(place.dataDir, "a-file");
  writeFileSync(dataDir, "");
  let failed: unknown;
  try {
    openDb(dbFileIn(dataDir));
  } catch (err) {
    failed = err;
  }
  expect(whyNotOpened(failed, { ...place, dataDir })).toMatch(/^Idea Tryouts can't write in /);
  // A port or a program that is refused is not the folder.
  const other = (syscall: string) => Object.assign(new Error("no"), { code: "EACCES", syscall });
  expect(whyNotOpened(other("listen"), place)).toBeNull();
  expect(whyNotOpened(other("spawn"), place)).toBeNull();
});

/** The real program on this town, until it ends: what it said, and its exit code. */
async function run(place: Place): Promise<{ code: unknown; said: string }> {
  const child = spawn(process.execPath, ["--import", "tsx", "server/src/main.ts"], {
    cwd: REPO_ROOT,
    env: {
      ...process.env,
      AGENT_CITY_REAL_PROVIDERS: "off",
      AGENT_CITY_MOCK_ONLY: "0",
      AGENT_CITY_DATA_DIR: place.dataDir,
      AGENT_CITY_BACKUP_DIR: "",
      // Any free port: it never gets as far as answering on it.
      AGENT_CITY_PORT: "0",
    },
    windowsHide: true,
  });
  let said = "";
  child.stderr.on("data", (chunk) => {
    said += chunk;
  });
  const code = await new Promise((done) => child.once("exit", done));
  return { code, said };
}

it("a town marked read-only isn't opened as if it could be saved", async () => {
  const place = town();
  chmodSync(place.file, 0o444);
  cleanups.push(() => chmodSync(place.file, 0o666));
  const { code, said } = await run(place);
  expect(code).toBe(1);
  expect(said).toMatch(/^Idea Tryouts can't write in .*read-only/);
}, 60_000);

it("the app itself says it, with no stack, and leaves the file alone", async () => {
  const place = town();
  await copyOf(place, NOW);
  spoil(place.file);
  const before = readFileSync(place.file);
  const { code, said } = await run(place);
  expect(code).toBe(1);
  expect(said).toMatch(/^The town's file is damaged, so it wasn't opened/);
  expect(said).not.toMatch(/ {4}at /);
  expect(readFileSync(place.file).equals(before)).toBe(true);
}, 60_000);
