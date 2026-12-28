import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { deserialize, serialize } from "node:v8";
import { type AppEvent, applyEvent, initialState, reduceEvents, type WorldState } from "@agent-city/shared";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fixedClock } from "./clock";
import { type OpenDb, openDb } from "./db";
import { stateDigest } from "./game/fixtures";
import { KeptState, packedBuild } from "./kept-state";
import { EventStore } from "./store";

const log = (name: string): AppEvent[] =>
  readFileSync(new URL(`../../fixtures/events/${name}.jsonl`, import.meta.url), "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as AppEvent);

describe("a kept state is the replayed state (decision 532)", () => {
  for (const name of ["first-round", "season-one", "cloud-towers"])
    it(`${name}: kept at any event and carried on, it ends as the whole log does`, () => {
      const events = log(name);
      const whole = stateDigest(reduceEvents(events));
      for (const share of [0.05, 0.2, 0.37, 0.5, 0.66, 0.81, 0.97, 1]) {
        const cut = Math.floor(events.length * share);
        const state = initialState();
        for (const e of events.slice(0, cut)) applyEvent(state, e);
        const back = deserialize(serialize(state)) as WorldState;
        expect(back, `at ${cut}`).toStrictEqual(state);
        for (const e of events.slice(cut)) applyEvent(back, e);
        expect(stateDigest(back), `cut at ${cut}`).toBe(whole);
      }
    }, 60_000);
});

describe("when it is used", () => {
  let dir: string;
  let open: OpenDb;
  const file = (): string => path.join(dir, "kept.bin");
  const put = (events: readonly AppEvent[]): void => {
    const add = open.sqlite.prepare("INSERT INTO events VALUES (?, ?, ?, ?, ?, ?, ?, ?)");
    for (const e of events)
      add.run(e.seq, e.ts, e.roundId, e.type, e.actorId, e.towerId, JSON.stringify(e.payload), e.v);
  };
  const start = (build = "one"): EventStore =>
    new EventStore(open, fixedClock(), new KeptState(file(), build));
  const events = log("first-round");

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "agent-city-kept-"));
    open = openDb(path.join(dir, "town.sqlite"));
    put(events.slice(0, 900));
    start();
  });
  afterEach(() => {
    open.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const whole = (n: number): string => stateDigest(reduceEvents(events.slice(0, n)));

  it("starts from it and applies what came after", () => {
    expect(start().replayed).toBe(0);
    put(events.slice(900));
    const again = start();
    expect(again.replayed).toBe(events.length - 900);
    expect(again.lastSeq).toBe(events.at(-1)?.seq);
    expect(stateDigest(again.state)).toBe(whole(events.length));
  });

  it("replays everything for another build, another log, a shorter log or a damaged file", () => {
    expect(start("two").replayed).toBe(900);
    start();
    open.sqlite.prepare("UPDATE events SET ts = ts + 1 WHERE seq = 900").run();
    expect(start().replayed).toBe(900);
    open.sqlite.prepare("DELETE FROM events WHERE seq > 700").run();
    const shorter = start();
    expect(shorter.replayed).toBe(700);
    expect(stateDigest(shorter.state)).toBe(whole(700));
    open.sqlite.prepare("DELETE FROM events WHERE seq = 300").run();
    expect(start().replayed).toBe(699);
    writeFileSync(file(), "not a town");
    expect(start().replayed).toBe(699);
  });

  it("is for the packed app alone", () => {
    expect(packedBuild("C:/x/server/src/main.ts")).toBeNull();
    expect(packedBuild("C:/x/server/dist/main.mjs")).toBeNull();
    expect(packedBuild(undefined)).toBeNull();
  });
});
