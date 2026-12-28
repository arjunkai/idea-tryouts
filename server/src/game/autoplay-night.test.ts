import { afterEach, describe, expect, it } from "vitest";
import { loadConfig } from "../config";
import { RoundRunner } from "../round/run";
import { eventsOfType, type TestApp, testApp } from "../testing/harness";
import { Autoplay, NIGHT_PANEL_REASON, type OvernightDeps } from "./autoplay";
import type { MachineReading } from "./overnight";

/** The night run (decision 311): local towers only, the machine checked before each round. */

const apps: TestApp[] = [];
afterEach(async () => {
  while (apps.length > 0) await apps.pop()?.dispose();
});

const fine: MachineReading = { onMains: true, gpuTempC: 60, thermalSlowdown: false, ollamaUp: true };

/** A world where the practice tower stands in for the local one, and a scripted machine. */
function night(readings: MachineReading[]) {
  const config = loadConfig();
  config.towers = config.towers.map((t) => (t.id === "mock" ? { ...t, policy: "local" as const } : t));
  const app = testApp({ config });
  apps.push(app);
  const runner = new RoundRunner(app);
  const log = { awake: 0, released: 0, waits: [] as number[], checks: 0 };
  const deps: OvernightDeps = {
    machine: async () => {
      log.checks += 1;
      return readings.shift() ?? fine;
    },
    holdAwake: () => {
      log.awake += 1;
      return () => {
        log.released += 1;
      };
    },
    wait: async (ms) => {
      log.waits.push(ms);
    },
  };
  return { app, autoplay: new Autoplay(app, runner, deps), log };
}

describe("the night run", () => {
  it("refuses with no tower on this machine set up, and a stop time already past", async () => {
    const config = loadConfig();
    config.towers = config.towers.filter((t) => t.policy !== "local");
    const app = testApp({ config });
    apps.push(app);
    const autoplay = new Autoplay(app, new RoundRunner(app));
    const far = app.clock.now() + 3_600_000;
    const refused = autoplay.start(null, { towers: ["mock"] }, { until: far });
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.reason).toContain("this machine");
    const { autoplay: ok, app: a } = night([]);
    // None of this machine's towers ticked: it plays on them all the same, as the page says (decision 539).
    const other = night([]);
    expect(
      other.autoplay.start(1, { towers: ["claude"] }, { until: other.app.clock.now() + 3_600_000 }).ok,
    ).toBe(true);
    await other.autoplay.done();
    expect(other.app.store.state.roundOrder.length).toBe(1);
    const past = ok.start(null, { towers: ["mock"] }, { until: a.clock.now() - 1 });
    expect(past.ok).toBe(false);
  });

  it("plays on local towers, waits out heat, holds the machine awake, and says what the night did", async () => {
    const { app, autoplay, log } = night([{ ...fine, gpuTempC: 90 }, fine]);
    expect(
      autoplay.start(
        2,
        { towers: ["mock"], brief: "ideas for renters" },
        { until: app.clock.now() + 3_600_000 },
      ),
    ).toEqual({
      ok: true,
    });
    expect(app.store.state.autoplay.until).toBeGreaterThan(0);
    await autoplay.done();
    expect(log.waits).toEqual([5 * 60_000]);
    expect(log.awake).toBe(1);
    expect(log.released).toBe(1);
    const state = app.store.state;
    expect(state.autoplay.on).toBe(false);
    expect(state.autoplay.reason).toContain("2 rounds played overnight");
    expect(state.autoplay.reason).toMatch(/\d+ ideas/);
    expect(state.autoplay.reason).toContain("1 pause for heat");
    const reasons = eventsOfType(app.store.all(), "autoplay.changed").map((e) => e.payload.reason);
    expect(reasons.some((r) => r.includes("cooling down"))).toBe(true);
  });

  it("counts pauses in a row: a hot spell before each of four rounds doesn't end the night", async () => {
    const hot = { ...fine, gpuTempC: 90 };
    const { app, autoplay, log } = night([hot, fine, hot, fine, hot, fine, hot, fine]);
    autoplay.start(4, { towers: ["mock"] }, { until: app.clock.now() + 3_600_000 });
    await autoplay.done();
    expect(log.waits.length).toBe(4);
    expect(app.store.state.autoplay.reason).toContain("4 rounds played overnight");
    expect(app.store.state.autoplay.reason).toContain("4 pauses for heat");
  });

  it("stops when the laptop leaves mains power, after the rounds already played", async () => {
    const { app, autoplay, log } = night([fine, { ...fine, onMains: false }]);
    autoplay.start(5, { towers: ["mock"] }, { until: app.clock.now() + 3_600_000 });
    await autoplay.done();
    expect(app.store.state.autoplay.reason).toContain("mains power");
    expect(app.store.state.autoplay.reason).toContain("1 round played overnight");
    expect(log.released).toBe(1);
  });

  it("tries a failed round again, takes your own idea along, and stops after three tries", async () => {
    const { app, autoplay, log } = night([]);
    // The first two rounds break in the middle; the third goes through.
    let breaks = 2;
    const append = app.store.append.bind(app.store);
    app.store.append = (event) => {
      if (event.type === "round.step_started" && event.payload.step === "critique" && breaks > 0) {
        breaks -= 1;
        throw new Error("the disk was full");
      }
      return append(event);
    };
    autoplay.start(1, { towers: ["mock"] }, { until: app.clock.now() + 3_600_000 }, "A shared tool shelf");
    await autoplay.done();
    const { state } = app.store;
    expect(state.roundOrder.map((id) => state.rounds[id]?.status)).toEqual([
      "aborted",
      "aborted",
      "finished",
    ]);
    expect(log.waits).toEqual([120_000, 120_000]);
    expect(state.autoplay.on).toBe(false);
    expect(state.autoplay.reason).toContain("1 round played overnight");
    expect(state.ownerIdeas?.["round-3"]?.text).toBe("A shared tool shelf");
    breaks = 9;
    autoplay.start(1, { towers: ["mock"] }, { until: app.clock.now() + 3_600_000 });
    await autoplay.done();
    // The try and three more, and no fifth.
    expect(breaks).toBe(5);
    expect(state.autoplay.reason).toContain("A round stopped early.");
    expect(state.currentRoundId === null || state.rounds[state.currentRoundId]?.status !== "running").toBe(
      true,
    );
  });

  it("leaves the last half hour for customer panels that are waiting (decision 336)", async () => {
    const { app, autoplay, log } = night([]);
    const runner = (autoplay as unknown as { runner: RoundRunner }).runner;
    (runner.evidence as unknown as { pendingFull: Set<string> }).pendingFull.add("idea-waiting");
    autoplay.start(5, { towers: ["mock"] }, { until: app.clock.now() + 10 * 60_000 });
    await autoplay.done();
    expect(app.store.state.autoplay.reason).toContain(NIGHT_PANEL_REASON);
    expect(app.store.state.autoplay.reason).toContain("0 rounds played overnight");
    // The machine stays awake, looking each minute while the panels wait, then is let go (decision 339).
    for (let i = 0; i < 50 && log.released === 0; i++) await new Promise((r) => setTimeout(r, 0));
    expect(log.waits.filter((ms) => ms === 60_000).length).toBeGreaterThan(0);
    expect(log.released).toBe(1);
  });

  it("records the owner's own idea with the run's first round (decision 339)", async () => {
    const { app, autoplay } = night([]);
    autoplay.start(2, { towers: ["mock"] }, undefined, "A shelf of shared tools, booked by text.");
    await autoplay.done();
    const ideas = app.store.state.ownerIdeas ?? {};
    expect(Object.values(ideas).map((i) => i.text)).toEqual(["A shelf of shared tools, booked by text."]);
    expect(Object.keys(ideas)).toEqual([app.store.state.roundOrder[0]]);
  });

  it("carries on when a tower that only judged stops, and stops when a playing tower does (decision 364)", async () => {
    const run = async (stoppedTower: string) => {
      const { app, autoplay } = night([]);
      const runner = (autoplay as unknown as { runner: RoundRunner }).runner;
      const start = runner.start.bind(runner);
      // Each round reports a tower stopped for its day, as a cloud judge's limit would.
      runner.start = async (options) => {
        const started = await start(options);
        if (!started.ok) return started;
        return {
          ...started,
          done: started.done.then((outcome) =>
            outcome.ok
              ? {
                  ...outcome,
                  summary: {
                    ...outcome.summary,
                    stopped: [{ towerId: stoppedTower, reason: "Its free allowance for today is used up." }],
                  },
                }
              : outcome,
          ),
        };
      };
      autoplay.start(3, { towers: ["mock"] }, { until: app.clock.now() + 3_600_000 });
      await autoplay.done();
      return app.store.state.autoplay.reason;
    };
    expect(await run("openrouter")).toContain("3 rounds played overnight");
    const stopped = await run("mock");
    expect(stopped).toContain("hit a limit");
    expect(stopped).toContain("1 round played overnight");
  });

  it("an ordinary run is not checked and doesn't hold the machine awake", async () => {
    const { autoplay, log } = night([]);
    autoplay.start(1, { towers: ["mock"] });
    await autoplay.done();
    expect(log.checks).toBe(0);
    expect(log.awake).toBe(0);
  });
});
