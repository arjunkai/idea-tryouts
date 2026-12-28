import { afterEach, describe, expect, it } from "vitest";
import { buildServer } from "./api/server";
import { groupDiskUse, modelsNeeded, parseNvidiaSmi, recentSpeeds } from "./machine";
import { type TestApp, testApp } from "./testing/harness";

/** What the local models run on (decision 282). */

const apps: TestApp[] = [];
afterEach(async () => {
  while (apps.length > 0) await apps.pop()?.dispose();
});

describe("this machine", () => {
  it("reads nvidia-smi's line, and nothing from a line it cannot read", () => {
    expect(parseNvidiaSmi("NVIDIA GeForce RTX 5060 Laptop GPU, 7643, 8151\r\n")).toEqual({
      name: "NVIDIA GeForce RTX 5060 Laptop GPU",
      usedMb: 7643,
      totalMb: 8151,
    });
    expect(parseNvidiaSmi("")).toBeNull();
    expect(parseNvidiaSmi("NVIDIA-SMI has failed because it couldn't communicate")).toBeNull();
    expect(parseNvidiaSmi("Card, lots, 0")).toBeNull();
  });

  it("reads neither the card nor Ollama with real providers off, as in every test", async () => {
    const a = testApp();
    apps.push(a);
    const { server } = await buildServer(a);
    const got = (await server.inject({ method: "GET", url: "/api/machine" })).json();
    expect(got).toEqual({ ok: true, checked: false, gpu: null, models: [] });
    await server.close();
  });
});

describe("each local model's recent writing speed (decision 317)", () => {
  it("takes the median over calls long enough to say, counts reloads, most calls first", () => {
    const speeds = recentSpeeds([
      { model: "qwen3.5:4b", output: 500, outputMs: 10_000, loadMs: 0 },
      { model: "qwen3.5:4b", output: 300, outputMs: 5_000, loadMs: 3_000 },
      { model: "qwen3.5:4b", output: 400, outputMs: 10_000, loadMs: 0 },
      { model: "qwen3.5:4b", output: 5, outputMs: 10, loadMs: 0 },
      { model: "gemma4:e2b-it-qat", output: 200, outputMs: 1_000, loadMs: 0 },
    ]);
    expect(speeds).toMatchObject([
      { model: "qwen3.5:4b", calls: 3, outPerSecond: 50, reloads: 1, slowed: false },
      { model: "gemma4:e2b-it-qat", calls: 1, outPerSecond: 200, reloads: 0, slowed: false },
    ]);
    expect(recentSpeeds([])).toEqual([]);
  });

  it("says a model has slowed when its newest calls run under half its best with no reload", () => {
    const call = (perSecond: number, loadMs = 0) => ({
      model: "qwen3.5:4b",
      output: 400,
      outputMs: (400 / perSecond) * 1000,
      loadMs,
    });
    // Newest first: twenty at 18 tok/s after forty at 55.
    const spilled = [
      ...Array.from({ length: 20 }, () => call(18)),
      ...Array.from({ length: 40 }, () => call(55)),
    ];
    expect(recentSpeeds(spilled)[0]).toMatchObject({ slowed: true, recentPerSecond: 18, bestPerSecond: 55 });
    // A reload among the newest: the slowness is the loading, not the card.
    const reloading = [call(18, 4000), ...spilled.slice(1)];
    expect(recentSpeeds(reloading)[0]?.slowed).toBe(false);
    // Too few calls to know its best.
    expect(recentSpeeds(spilled.slice(0, 30))[0]?.slowed).toBe(false);
    // Steady: not slowed.
    expect(recentSpeeds(Array.from({ length: 60 }, () => call(50)))[0]?.slowed).toBe(false);
  });
});

describe("what the app keeps on disk (decision 329)", () => {
  it("groups the data folder's entries for a person, biggest first", () => {
    const use = groupDiskUse([
      { name: "agent-city.sqlite", bytes: 31e6 },
      { name: "agent-city.sqlite-wal", bytes: 4e6 },
      { name: "ideabench", bytes: 134e6 },
      { name: "ideas-ab", bytes: 25e6 },
      { name: "critique-ab", bytes: 10e6 },
      { name: "mock", bytes: 14e6 },
      { name: "mock-kept-2026-12-02", bytes: 16e6 },
      { name: "logs", bytes: 6e6 },
      { name: "dev-usage.json", bytes: 1e3 },
    ]);
    expect(use.totalBytes).toBe(240_001_000);
    expect(use.parts).toEqual([
      { label: "lab", bytes: 134e6 },
      { label: "world", bytes: 35e6 },
      { label: "measures", bytes: 35e6 },
      { label: "practice", bytes: 30e6 },
      { label: "logs", bytes: 6e6 },
      { label: "other", bytes: 1e3 },
    ]);
  });
});

describe("the local models the app needs at once (decision 335)", () => {
  it("counts the writer, writers set per title and the required models, once each", () => {
    const required = ["qwen3.5:4b", "gemma4:e2b-it-qat", "embeddinggemma:latest"];
    expect(modelsNeeded("qwen3.5:4b", {}, required)).toEqual([
      "qwen3.5:4b",
      "gemma4:e2b-it-qat",
      "embeddinggemma",
    ]);
    expect(modelsNeeded("qwen3.5:4b", { head: "qwen3.5:9b", junior: "qwen3.5:9b" }, required)).toHaveLength(
      4,
    );
  });
});
