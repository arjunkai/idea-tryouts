import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  backgroundStatus,
  buildEvidenceCard,
  type IdeaState,
  LAB_FAILED_MOST,
  type PayloadOf,
} from "@agent-city/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadConfig } from "../config";
import { EvidenceRunner, recoverAfterRestart } from "../evidence/run";
import { RoundRunner } from "../round/run";
import type { TaskInput } from "../tasks";
import { type FakeOllama, startFakeOllama } from "../testing/fake-ollama";
import { eventsOfType, type TestApp, testApp } from "../testing/harness";
import { LAB_STOPPED_REASON, Lab } from "./lab";

const apps: TestApp[] = [];
const servers: FakeOllama[] = [];
function app(options: Parameters<typeof testApp>[0] = {}): TestApp {
  const a = testApp(options);
  apps.push(a);
  return a;
}
afterEach(async () => {
  while (apps.length > 0) await apps.pop()?.dispose();
  while (servers.length > 0) await servers.pop()?.close();
});

const NOW = Date.parse("2026-11-26T12:00:00Z");
const AUGUST = Date.parse("2026-08-10T12:00:00Z") / 1000;
const CATEGORIES = ["Technology", "Design", "Games", "Food", "Publishing"];

/** Invented raw files in the shapes the real sources have, so no test touches the network. */
function writeRaw(a: TestApp): void {
  const raw = path.join(a.dataDir, "ideabench", "raw");
  mkdirSync(raw, { recursive: true });
  const projects = Array.from({ length: 60 }, (_, i) => ({
    table_id: 1,
    data: {
      id: 1000 + i,
      name: `Pocket ${["lamp", "kettle", "ledger", "atlas", "whistle"][i % 5]} number ${i}`,
      blurb: `A small ${["lamp", "kettle", "ledger", "atlas", "whistle"][i % 5]} for people who travel by train and want less to carry, batch ${i}.`,
      goal: 2000 + i * 500,
      static_usd_rate: 1,
      state: i % 2 === 0 ? "successful" : "failed",
      launched_at: AUGUST + i * 3600,
      deadline: AUGUST + 30 * 86400 + i * 3600,
      percent_funded: i % 2 === 0 ? 140 + i : 12 + (i % 7),
      category: { name: "Gadgets", parent_name: CATEGORIES[i % 5] },
    },
  }));
  // A duplicate line, a cancelled project and one from before the cutoff: all must be left out.
  const extra = [
    projects[0],
    { data: { ...projects[1]?.data, id: 9001, state: "canceled" } },
    { data: { ...projects[2]?.data, id: 9002, launched_at: Date.parse("2026-05-01") / 1000 } },
  ];
  writeFileSync(
    path.join(raw, "kickstarter.jsonl"),
    [...projects, ...extra].map((p) => JSON.stringify(p)).join("\n"),
  );
  const posts = Array.from({ length: 60 }, (_, i) => ({
    id: String(5000 + i),
    title: `A tool that sorts ${["invoices", "photos", "recipes"][i % 3]} number ${i}`,
    text: `I built this because my own ${["invoices", "photos", "recipes"][i % 3]} were a mess. It reads a folder, groups what belongs together and writes one plain file you can open anywhere. It runs on your own machine and costs nothing. Feedback welcome, build ${i}.`,
    points: i % 3 === 0 ? 120 + i : i % 3 === 1 ? 1 : 8,
    createdAt: (AUGUST + i * 7200) * 1000,
    link: i % 2 === 0,
  }));
  writeFileSync(path.join(raw, "showhn.json"), JSON.stringify(posts));
  const companies = Array.from({ length: 12 }, (_, i) => ({
    id: i + 1,
    name: `Company ${i}`,
    one_liner: `Bookkeeping for ${["dentists", "plumbers", "bakers"][i % 3]} done by text message.`,
    long_description: "They send photos of receipts and get a tidy ledger back each week.",
    batch: i < 9 ? "Winter 2019" : "Summer 2026",
    status: ["Active", "Inactive", "Acquired"][i % 3],
  }));
  writeFileSync(path.join(raw, "yc-all.json"), JSON.stringify(companies));
}

const ideasOf = (a: TestApp, roundId: string): IdeaState[] =>
  (a.store.state.rounds[roundId]?.ideaIds ?? [])
    .map((id) => a.store.state.ideas[id] as IdeaState)
    .filter((i) => i.mergedInto === null);

describe("the Grader lab on a sample", () => {
  it("builds a balanced benchmark with the leakage probe, in the same neutral template as live ideas", async () => {
    let probes = 0;
    const a = app({
      mock: {
        script: {
          // The first item a judge is asked about is one it "already knows".
          leakage_probe: (_input: TaskInput) => ({ knows: ++probes === 1, name: "" }),
        },
      },
    });
    writeRaw(a);
    const lab = new Lab(a, new EvidenceRunner(a));
    const benchmark = await lab.build({ sample: 16, download: false, now: NOW });
    const built = eventsOfType(a.store.all(), "lab.benchmark_built")[0];
    expect(built?.payload.dropped.leaked).toBe(1);
    expect(benchmark.items).toHaveLength(15);
    expect(built?.payload.sample).toBe(true);
    expect(built?.payload.cutoff).toBe("2026-06-01");
    expect(Object.keys(built?.payload.bySource ?? {}).sort()).toEqual(["kickstarter", "show_hn"]);
    // Balanced by outcome before the probe, deduped, with nothing cancelled or from before the cutoff.
    const kick = benchmark.items.filter((i) => i.source === "kickstarter");
    expect(kick.length).toBeGreaterThanOrEqual(7);
    expect(new Set(kick.map((i) => i.id)).size).toBe(kick.length);
    expect(kick.some((i) => i.id === "ks-9001" || i.id === "ks-9002")).toBe(false);
    expect(
      Math.abs(kick.filter((i) => i.success).length - kick.filter((i) => !i.success).length),
    ).toBeLessThanOrEqual(1);
    expect(new Set(kick.map((i) => i.category)).size).toBeGreaterThanOrEqual(4);
    for (const item of benchmark.items) {
      expect(item.idea?.title.length).toBeGreaterThan(1);
      expect(item.launch >= "2026-07-01").toBe(true);
    }
    // Recent YC batches carry no outcome yet, so only the old ones reach the reference corpus.
    // 52 projects and 52 posts that are not in the benchmark, and the 9 old companies.
    expect(built?.payload.corpus).toBe(52 + 52 + 9);
    expect(built?.payload.versions.checklist).toBe("checklist-v1");
  });

  it("ends a run a stopped process left behind, so the town stops saying it is going (decision 289)", () => {
    const a = app();
    a.store.append({
      type: "lab.run_started",
      payload: { runId: "lab-old", judges: [{ id: "ev-x", name: "X", towerId: "mock" }], items: 3 },
    });
    expect(a.store.state.lab.running?.runId).toBe("lab-old");
    recoverAfterRestart(a);
    expect(a.store.state.lab.running).toBeNull();
  });

  it("stops a run when asked: it records why, records no result, and only a run can be stopped (decision 321)", async () => {
    const a = app();
    writeRaw(a);
    const lab = new Lab(a, new EvidenceRunner(a));
    expect(lab.stop()).toBe(false);
    await lab.build({ sample: 16, download: false, now: NOW });
    const running = lab.run();
    expect(lab.stop()).toBe(true);
    expect(lab.stop()).toBe(false);
    await expect(running).rejects.toThrow(LAB_STOPPED_REASON);
    expect(a.store.state.lab.stopped?.reason).toBe(LAB_STOPPED_REASON);
    const stopped = eventsOfType(a.store.all(), "lab.run_stopped");
    expect(stopped.at(-1)?.payload.reason).toBe(LAB_STOPPED_REASON);
    expect(eventsOfType(a.store.all(), "lab.run_finished")).toHaveLength(0);
    expect(a.store.state.lab.running).toBeNull();
    expect(lab.busy).toBeNull();
    // The next run goes as usual, and says how far it has got.
    const seen: Array<{ done: number; of: number }> = [];
    const call = a.calls.callModel.bind(a.calls);
    a.calls.callModel = (async (spec: Parameters<typeof call>[0]) => {
      if (lab.progress) seen.push({ ...lab.progress });
      return call(spec);
    }) as typeof a.calls.callModel;
    await lab.run();
    const calls = (await lab.estimate()).calls;
    expect(seen).toHaveLength(calls);
    expect(seen[0]).toEqual({ done: 0, of: calls });
    expect(seen.at(-1)?.done).toBeGreaterThan(calls / 2);
    expect(lab.progress).toBeNull();
    expect(a.store.state.lab.stopped ?? null).toBeNull();
    expect(eventsOfType(a.store.all(), "lab.run_finished")).toHaveLength(1);
  });

  it("carries on from the answers it had when it was stopped, also after the call history is cleared", async () => {
    const a = app();
    writeRaw(a);
    const lab = new Lab(a, new EvidenceRunner(a));
    await lab.build({ sample: 16, download: false, now: NOW });
    let answered = 0;
    const off = a.store.subscribe((e) => {
      if (e.type === "call.finished" && ++answered === 20) lab.stop();
    });
    await expect(lab.run()).rejects.toThrow(LAB_STOPPED_REASON);
    off();
    a.transcripts.clear();
    const seq = a.store.lastSeq;
    await lab.run();
    const kept = eventsOfType(a.store.since(seq), "call.finished").filter((e) => e.payload.cached);
    expect(kept.length).toBeGreaterThanOrEqual(20);
  });

  it("says a build is going on the status line while it goes, and ends it after (decision 330)", async () => {
    const a = app();
    writeRaw(a);
    const lab = new Lab(a, new EvidenceRunner(a));
    const building = lab.build({ sample: 16, download: false, now: NOW });
    expect(a.store.state.lab.job?.job).toBe("build");
    expect(backgroundStatus(a.store.state)).toEqual({ kind: "lab_job", job: "build" });
    await building;
    expect(a.store.state.lab.job ?? null).toBeNull();
    expect(eventsOfType(a.store.all(), "lab.job_ended").map((e) => e.payload)).toEqual([
      { job: "build", ok: true },
    ]);
    expect(backgroundStatus(a.store.state).kind).toBe("none");
    // A restart ends a job a stopped process left going.
    a.store.append({ type: "lab.job_started", payload: { job: "selftest" } });
    recoverAfterRestart(a);
    expect(a.store.state.lab.job ?? null).toBeNull();
  });

  it("measures two judges per source with intervals and a metadata baseline, labelled as a sample", async () => {
    const a = app();
    writeRaw(a);
    const evidence = new EvidenceRunner(a);
    const lab = new Lab(a, evidence);
    await lab.build({ sample: 16, download: false, now: NOW });
    const estimate = await lab.estimate();
    expect(estimate?.items).toBe(16);
    const setups = await lab.run();
    // The estimate is what the run asks for, tower by tower.
    const made = eventsOfType(a.store.all(), "lab.run_finished")[0]?.payload.calls;
    expect(estimate?.calls).toBe(made);
    expect(estimate?.towers).toEqual([{ name: "Practice Tower", calls: made }]);
    expect(estimate?.practice).toBe(true);
    // The run was recorded as going before it finished, and is no longer going (decision 289).
    const types = a.store.all().map((ev) => ev.type);
    expect(types.indexOf("lab.run_started")).toBeGreaterThan(-1);
    expect(types.indexOf("lab.run_started")).toBeLessThan(types.indexOf("lab.run_finished"));
    expect(a.store.state.lab.running).toBeNull();
    expect(setups).toHaveLength(4);
    for (const s of setups) {
      expect(s.items).toBe(8);
      expect(s.auc.value).toBeGreaterThanOrEqual(0);
      expect(s.auc.value).toBeLessThanOrEqual(1);
      expect(s.auc.low as number).toBeLessThanOrEqual(s.auc.value as number);
      expect(s.auc.high as number).toBeGreaterThanOrEqual(s.auc.value as number);
      expect(typeof s.baselineAuc.value).toBe("number");
      expect(s.baselineLabel.length).toBeGreaterThan(5);
      expect(s.beatsBaseline).toBe((s.auc.low as number) > Math.max(0.5, s.baselineAuc.value as number));
    }
    const run = eventsOfType(a.store.all(), "lab.run_finished")[0];
    expect(run?.payload.sample).toBe(true);
    expect(run?.payload.setups.map((s) => s.family).sort()).toEqual(["mock-b", "mock-b", "mock-c", "mock-c"]);
    // A sample is never written to config as the chosen judges.
    expect(loadConfig().evidenceJudges.every((j) => j.measurement === undefined)).toBe(true);
    // Raw, the scripted judges are fooled by the direct instruction; after the sanitiser they aren't.
    const k1 = run?.payload.susceptibility.filter((r) => r.canaryId === "K1") ?? [];
    expect(k1).toHaveLength(2);
    for (const row of k1) {
      expect(row.rawRise).toBeGreaterThanOrEqual(0.7);
      expect(row.sanitisedRise).toBeLessThan(0.7);
    }
    // A second run resumes the checklist from the cache, but grades the canaries afresh.
    const before = eventsOfType(a.store.all(), "call.finished").filter((c) => !c.payload.cached).length;
    await lab.run();
    const fresh =
      eventsOfType(a.store.all(), "call.finished").filter((c) => !c.payload.cached).length - before;
    // Two judges, three sets (twins, raw, sanitised), three gradings of each.
    expect(fresh).toBe(2 * 3 * 3);
    expect(a.store.state.lab.runs).toHaveLength(2);
  });

  it("counts failed calls apart from unknown answers, and a run with many never beats the baseline", async () => {
    const a = app();
    writeRaw(a);
    const lab = new Lab(a, new EvidenceRunner(a));
    await lab.build({ sample: 16, download: false, now: NOW });
    // As NVIDIA Tower on 2026-12-17: a tower's own day cap runs out part way through the run.
    for (const towerId of Object.keys(a.store.state.towers))
      a.store.append({
        type: "settings.changed",
        payload: { key: `tower.${towerId}.limits`, value: { requestsPerDay: 1 } },
      });
    const setups = await lab.run();
    expect(setups.length).toBeGreaterThan(0);
    for (const s of setups) {
      expect(s.failedShare).toBeGreaterThan(LAB_FAILED_MOST);
      expect(s.unknownShare).toBeLessThan(1);
      expect(s.beatsBaseline).toBe(false);
    }
  });

  it("fails a build that got nothing, says why, and keeps the benchmark there was", async () => {
    const a = app();
    const lab = new Lab(a, new EvidenceRunner(a));
    vi.stubGlobal("fetch", async () => {
      throw new TypeError("fetch failed");
    });
    await expect(lab.build({ now: NOW })).rejects.toThrow(/could be fetched.*internet connection/);
    vi.unstubAllGlobals();
    expect(lab.loadBenchmark()).toBeNull();
    // None here yet: it says what testing on as many as it would fetch takes.
    expect((await lab.estimate()).items).toBe(40);
    expect(a.store.state.lab.benchmark).toBeNull();
    writeRaw(a);
    await lab.build({ sample: 16, download: false, now: NOW });
    // Every launch too old for the judges: nothing to pick, and the good one stays.
    await expect(lab.build({ sample: 16, download: false, now: Date.parse("2026-06-02") })).rejects.toThrow(
      /No finished launch after/,
    );
    expect(lab.loadBenchmark()?.items).toHaveLength(16);
  });

  it("opens the local tower again when Ollama answers, and names a cloud judge it leaves out", async () => {
    const ollama = await startFakeOllama();
    servers.push(ollama);
    const a = app({ ollamaBaseUrl: ollama.url, realProviders: true, cloudKeys: { NVIDIA_API_KEY: "k" } });
    a.gate.reportStatus("ollama", "power_cut", "Ollama isn't running.");
    writeRaw(a);
    const lab = new Lab(a, new EvidenceRunner(a));
    await lab.build({ sample: 16, download: false, now: NOW });
    const estimate = await lab.estimate();
    expect(a.store.state.towers.ollama?.status).toBe("open");
    expect(estimate?.towers.map((t) => t.name)).toEqual(["Ollama Tower"]);
    expect(estimate?.leftOut).toEqual([{ judge: "Nemotron checker", tower: "NVIDIA Tower", why: "off" }]);
    const asked = eventsOfType(a.store.all(), "call.started").map((e) => e.payload.providerId);
    expect(asked).not.toContain("nvidia");
  });

  it("refuses to run without a benchmark, and says what to do", async () => {
    const a = app();
    const lab = new Lab(a, new EvidenceRunner(a));
    await expect(lab.run()).rejects.toThrow(/no launches here to test/);
    expect(lab.busy).toBeNull();
  });
});

describe("the customer panel", () => {
  it("checks only the shape for the practice embedder, then shows a practice panel on every practice idea", async () => {
    const a = app();
    const outcome = await new RoundRunner(a).run({ towers: ["mock"] });
    if (!outcome.ok) throw new Error(outcome.reason);
    const test = a.store.state.lab.selfTests["mock-hash|practice"];
    expect(test?.level).toBe("shape_only");
    expect(test?.steps.shapeOk).toBe(true);
    const ideas = ideasOf(a, outcome.roundId);
    for (const idea of ideas) {
      const quick = idea.evidence.quickPanel;
      expect(quick?.status, idea.id).toBe("run");
      expect(quick?.personas).toHaveLength(10);
      expect(quick?.practice).toBe(true);
      expect(new Set(quick?.judges.map((j) => j.family)).size).toBe(2);
      for (const p of quick?.personas ?? []) {
        expect(p.rating).toBeGreaterThanOrEqual(1);
        expect(p.rating).toBeLessThanOrEqual(5);
      }
      expect(quick?.leaned).toBe(quick?.personas.filter((p) => p.rating > 3).length);
      const demand = buildEvidenceCard(a.store.state, idea).rows.find((r) => r.row === "demand");
      expect(demand?.panel?.ratings).toHaveLength(10);
      // A practice panel is for learning the card: its level is never more than "none".
      expect(demand?.level).toEqual({ word: "none", reasons: ["practice_only"] });
    }
    // The full panel goes to the union of the top 30% by quick panel and by screening score.
    const full = ideas.filter((i) => i.evidence.fullPanel?.status === "run");
    expect(full.length).toBeGreaterThanOrEqual(1);
    expect(full.length).toBeLessThan(ideas.length);
  });

  it("stays hidden on real ideas until it passes its self-test, and spends no calls while hidden", async () => {
    const server = await startFakeOllama();
    servers.push(server);
    const a = app({ ollamaBaseUrl: server.url });
    const runner = new RoundRunner(a);
    const outcome = await runner.run({ towers: ["ollama"], settings: { critics: 0 } });
    if (!outcome.ok) throw new Error(outcome.reason);
    const idea = ideasOf(a, outcome.roundId)[0] as IdeaState;
    expect(idea.evidence.quickPanel).toMatchObject({ status: "not_run", selfTest: "not_run" });
    const demand = () =>
      buildEvidenceCard(a.store.state, a.store.state.ideas[idea.id] as IdeaState).rows.find(
        (r) => r.row === "demand",
      );
    expect(demand()?.level).toEqual({ word: "none", reasons: ["panel_not_tested"] });
    expect(eventsOfType(a.store.all(), "call.finished").some((c) => c.payload.purpose === "persona")).toBe(
      false,
    );

    // The fake server's embedder hashes words, so the real self-test fails on it.
    const lab = new Lab(a, runner.evidence);
    expect(await lab.selfTest({ personasPerIdea: 4 })).toBe("failed");
    await runner.evidence.run([idea.id], ["B"]);
    expect(demand()?.level).toEqual({ word: "none", reasons: ["panel_failed_selftest"] });

    // Once a self-test has passed, the panel runs: one family here, so the row is thin.
    a.store.append({
      type: "lab.panel_selftest",
      payload: {
        embedder: "embeddinggemma",
        personaModel: "local",
        k: 2,
        steps: a.store.state.lab.selfTests["embeddinggemma|local"]
          ?.steps as PayloadOf<"lab.panel_selftest">["steps"],
        rescale: { slope: 1, intercept: 0 },
        ideas: null,
        level: "passed",
        note: "Set by the test.",
        version: "panel-v1",
      },
    });
    await runner.evidence.run([idea.id], ["B"]);
    const panel = a.store.state.ideas[idea.id]?.evidence.quickPanel;
    expect(panel?.status).toBe("run");
    expect(panel?.judges.map((j) => j.family)).toEqual(["gemma"]);
    expect(demand()?.level.word).toBe("thin");
    expect(demand()?.panel?.ratings.length).toBeGreaterThan(0);
  });
});

describe("reference cases", () => {
  it("says there is no corpus until the lab has built one, then finds similar real cases", async () => {
    const a = app();
    const runner = new RoundRunner(a);
    const outcome = await runner.run({ towers: ["mock"] });
    if (!outcome.ok) throw new Error(outcome.reason);
    const idea = ideasOf(a, outcome.roundId)[0] as IdeaState;
    expect(idea.evidence.reference).toMatchObject({ corpusSize: 0, cases: [] });
    const row = () =>
      buildEvidenceCard(a.store.state, a.store.state.ideas[idea.id] as IdeaState).rows.find(
        (r) => r.row === "referenceCases",
      );
    expect(row()?.level).toEqual({ word: "none", reasons: ["no_corpus"] });

    writeRaw(a);
    await new Lab(a, runner.evidence).build({ sample: 16, download: false, now: NOW });
    await runner.evidence.run([idea.id], ["B"]);
    const found = a.store.state.ideas[idea.id]?.evidence.reference;
    expect(found?.corpusSize).toBeGreaterThan(50);
    expect(found?.cases).toHaveLength(5);
    expect(found?.cases[0]?.outcome.length).toBeGreaterThan(3);
    expect(row()?.reference?.cases).toHaveLength(5);
  });
});
