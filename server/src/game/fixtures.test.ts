import { readFileSync } from "node:fs";
import path from "node:path";
import { type AppEvent, AppEventSchema, reduceEvents, townScene } from "@agent-city/shared";
import { describe, expect, it } from "vitest";
import { REPO_ROOT } from "../config";
import { buildFixture, FIXTURE_NAMES, stateDigest } from "./fixtures";
import { startReplay } from "./replay";

/**
 * The recorded event logs in `fixtures/events/`: each replays to the state
 * its script ended in, holds what the 3D town needs to draw, and carries
 * nothing personal. Regenerate them with `npm run fixtures`.
 */

interface IndexEntry {
  name: string;
  file: string;
  about: string;
  events: number;
  rounds: number;
  towers: string[];
  stateDigest: string;
}

const dir = path.join(REPO_ROOT, "fixtures", "events");
const index = JSON.parse(readFileSync(path.join(dir, "index.json"), "utf8")) as IndexEntry[];
const read = (name: string): { text: string; events: AppEvent[] } => {
  const text = readFileSync(path.join(dir, `${name}.jsonl`), "utf8");
  const events = text
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as AppEvent);
  return { text, events };
};
const count = (events: AppEvent[], type: AppEvent["type"]): number =>
  events.filter((e) => e.type === type).length;

describe("fixtures", () => {
  it("has one log per fixture in the index", () => {
    expect(index.map((f) => f.name)).toEqual([...FIXTURE_NAMES]);
  });

  for (const name of FIXTURE_NAMES) {
    it(`${name}: every event is in the catalogue, in order, and the log replays to the recorded state`, () => {
      const entry = index.find((f) => f.name === name) as IndexEntry;
      const { events } = read(name);
      expect(events).toHaveLength(entry.events);
      events.forEach((event, i) => {
        expect(event.seq).toBe(i + 1);
        expect(AppEventSchema.safeParse(event).success, `${name} seq ${event.seq} ${event.type}`).toBe(true);
        if (i > 0) expect(event.ts).toBeGreaterThanOrEqual((events[i - 1] as AppEvent).ts);
      });
      const state = reduceEvents(events);
      expect(stateDigest(state)).toBe(entry.stateDigest);
      expect(state.roundOrder).toHaveLength(entry.rounds);
      expect(state.towerOrder).toEqual(entry.towers);
      // The scene the 3D town draws from can be built from the log alone.
      const scene = townScene(state);
      expect(scene.towers.length).toBe(entry.towers.length);
    });

    it(`${name}: carries nothing personal`, () => {
      const { text } = read(name);
      // No home folder, no email address, no key, no machine name.
      expect(/[A-Za-z]:\\\\Users|\/Users\/|\/home\//.test(text)).toBe(false);
      expect(/[\w.+-]+@[\w-]+\.[a-z]{2,}/i.test(text)).toBe(false);
      expect(/placeholder|api[_-]?key|Bearer /i.test(text)).toBe(false);
    });
  }

  it("season-one holds a whole season: a building finished, a limit hit, a counter-offer, a resignation, a test and the season's end", () => {
    const { events } = read("season-one");
    expect(count(events, "round.finished")).toBe(10);
    expect(count(events, "idea.launched")).toBeGreaterThanOrEqual(10);
    // Construction from plan to completion.
    expect(count(events, "building.planned")).toBe(1);
    expect(count(events, "building.progressed")).toBeGreaterThanOrEqual(2);
    expect(count(events, "building.completed")).toBe(1);
    // The user's own cap stops the tower mid-round, with its sign.
    const limits = events.filter((e) => e.type === "usage.limit_hit");
    expect(limits.map((e) => (e.payload as { kind: string }).kind)).toContain("round_cap");
    const signs = events
      .filter((e) => e.type === "tower.status_changed")
      .map((e) => `${e.towerId}:${(e.payload as { status: string }).status}`);
    expect(signs).toContain("mock:budget_frozen");
    expect(signs).toContain("mock:on_break");
    expect(signs).toContain("ollama:power_cut");
    // Staff: a hire by the user, and someone let go.
    expect(events.some((e) => e.type === "staff.hired" && e.roundId === null && e.seq > 1000)).toBe(true);
    expect(count(events, "staff.fired")).toBe(1);
    // Nothing in it is about coins (decision 496).
    for (const gone of ["treasury.changed", "payment.made", "staff.notice_given"] as const)
      expect(count(events, gone)).toBe(0);
    // A real test, logged and reviewed, and what the user did next.
    const results = events.filter((e) => e.type === "test.result_logged");
    expect(results.map((e) => (e.payload as { result: string }).result)).toEqual(["pass"]);
    expect(count(events, "test.reviewed")).toBe(1);
    expect(count(events, "outcome.logged")).toBe(1);
    // The season ends: league table, reports, the ceremony, and stage C offered then run.
    expect(count(events, "season.ended")).toBe(1);
    expect(
      events.some((e) => e.type === "report.issued" && (e.payload as { kind: string }).kind === "season"),
    ).toBe(true);
    expect(count(events, "ceremony.watched")).toBe(1);
    expect(count(events, "evidence.headtohead_offered")).toBe(1);
    expect(count(events, "evidence.headtohead_scored")).toBe(1);
    expect(count(events, "town.level_up")).toBeGreaterThanOrEqual(1);
    // What the 3D town reads: the champion's flag, a share price, seats with an activity and a look.
    const scene = townScene(reduceEvents(events));
    const mock = scene.towers.find((t) => t.towerId === "mock");
    expect(mock).toMatchObject({ champion: true, status: "open", providerId: "mock" });
    expect(mock?.sharePrice).toBeGreaterThan(0);
    expect(scene.towers.find((t) => t.towerId === "ollama")?.status).toBe("power_cut");
    expect(scene.seats.every((s) => s.activity.state.length > 0 && s.look.palette.length === 3)).toBe(true);
    expect(scene.buildings[0]?.stage).toBe("complete");
  });

  it("cloud-towers holds seven towers and the signs a provider's limits put up", () => {
    const { events } = read("cloud-towers");
    const state = reduceEvents(events);
    expect(state.towerOrder).toEqual(["claude", "ollama", "gemini", "groq", "openrouter", "nvidia", "mock"]);
    const signs = events
      .filter((e) => e.type === "tower.status_changed")
      .map((e) => `${e.towerId}:${(e.payload as { status: string }).status}`);
    expect(signs).toContain("groq:short_staffed");
    expect(signs).toContain("openrouter:on_break");
    expect(signs).toContain("nvidia:maintenance");
    const onBreak = events.find((e) => e.type === "tower.status_changed" && e.towerId === "openrouter")
      ?.payload as { backAt: number | null };
    expect(onBreak.backAt).toBeGreaterThan(0);
    // Held-out judges from other cloud families graded a real round.
    expect(count(events, "heldout.round_scored")).toBeGreaterThanOrEqual(1);
    expect(state.towers.openrouter?.status).toBe("on_break");
  });

  it("replays a fixture through a real server: the same events in order, and a state that matches its own log", async () => {
    for (const name of ["first-round", "cloud-towers"] as const) {
      const replay = await startReplay({ name, speed: Number.POSITIVE_INFINITY });
      await replay.done;
      const played = replay.app.store.all();
      expect(
        played.map((e) => e.type),
        name,
      ).toEqual(replay.events.map((e) => e.type));
      expect(played.at(-1)?.ts, name).toBe(replay.events.at(-1)?.ts);
      expect(replay.app.store.state.roundOrder, name).toEqual(reduceEvents(replay.events).roundOrder);
      expect(JSON.stringify(reduceEvents(played)), name).toBe(JSON.stringify(replay.app.store.state));
      // The dashboard's snapshot route serves it.
      const snapshot = await replay.server.inject({ method: "GET", url: "/api/state" });
      expect(snapshot.json().seq, name).toBe(replay.events.length);
      await replay.close();
    }
  }, 60_000);

  it("plays a fixture from a later round, waiting only from there", async () => {
    const waits: number[] = [];
    const replay = await startReplay({
      name: "cloud-towers",
      speed: 1000,
      fromRound: 3,
      sleep: async (ms) => {
        waits.push(ms);
      },
    });
    await replay.done;
    // Every event from round 3's first on, its evidence calls (which carry no round id) included.
    const start = replay.events.findIndex((e) => e.roundId === "round-3");
    const fromThree = replay.events.length - start;
    expect(start).toBeGreaterThan(0);
    expect(waits.length).toBeGreaterThan(0);
    expect(waits.length).toBeLessThanOrEqual(fromThree);
    expect(Math.max(...waits)).toBeLessThanOrEqual(4000);
    await replay.close();
  }, 60_000);

  it("refuses a round started by a page while the recording waits for its first", async () => {
    // A slow replay waits a few seconds before the recording's round 1; a page that connected
    // in that time started its first-run round as round-1, and the recording's own round-1 then
    // failed on the round projection's unique key.
    let release = (): void => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let first = true;
    const replay = await startReplay({
      name: "first-round",
      speed: 6,
      sleep: async () => {
        if (first) {
          first = false;
          await held;
        }
      },
    });
    const body = { towers: ["mock"], paced: true };
    const round = await replay.server.inject({ method: "POST", url: "/api/round/start", payload: body });
    expect(round.statusCode).toBe(409);
    expect(round.json().reason).toMatch(/replay/);
    const autoplay = await replay.server.inject({
      method: "POST",
      url: "/api/autoplay/start",
      payload: body,
    });
    expect(autoplay.statusCode).toBe(409);
    // Nor anything else that writes under an id the recording will use: a hire, a tower closed.
    const hire = await replay.server.inject({
      method: "POST",
      url: "/api/staff/hire",
      payload: { towerId: "mock", candidateId: "anyone" },
    });
    expect(hire.statusCode).toBe(409);
    const found = await replay.server.inject({ method: "POST", url: "/api/towers/mock/close", payload: {} });
    expect(found.statusCode).toBe(409);
    // How it is seen is still the viewer's: a setting goes through.
    const setting = await replay.server.inject({
      method: "POST",
      url: "/api/settings",
      payload: { key: "firstRun.done", value: true },
    });
    expect(setting.statusCode).toBe(200);
    release();
    await replay.done;
    expect(replay.app.store.all().filter((e) => e.type === "round.started").length).toBe(
      replay.events.filter((e) => e.type === "round.started").length,
    );
    await replay.close();
  }, 60_000);

  it("writes the same log every time", async () => {
    const built = await buildFixture("first-round");
    const { events } = read("first-round");
    expect(built.events).toEqual(events);
    expect(stateDigest(built.state)).toBe(index[0]?.stateDigest);
  }, 60_000);
});
