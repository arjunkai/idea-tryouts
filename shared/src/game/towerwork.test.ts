import { describe, expect, it } from "vitest";
import { feedFor } from "../feed";
import { type LiveCall, reduceEvents } from "../state";
import { towerWork } from "./towerwork";

const ev = (seq: number, type: string, payload: unknown) =>
  ({ seq, ts: seq * 1000, roundId: null, type, actorId: null, towerId: null, v: 1, payload }) as never;

const call = (callId: string, towerId: string, over: Partial<LiveCall> = {}): LiveCall => ({
  callId,
  roundId: null,
  towerId,
  agentId: null,
  providerId: "p",
  model: "m",
  purpose: "checklist",
  state: "running",
  waitReason: null,
  cached: false,
  queuedAt: 0,
  startedAt: 0,
  ...over,
});

describe("what a tower works on that no agent owns (decision 305)", () => {
  it("names the lab, the evidence checks, a head-to-head and side work, not an agent's own calls", () => {
    const state = reduceEvents([]);
    state.calls = {
      a: call("call:lab:lab-1:ev-nvidia:ks-1:Q01:0", "nvidia"),
      b: call("call:ev:idea-1:Q01:ev-qwen:0:job", "ollama"),
      c: call("call:h2h:t1:a:b:h2h-groq", "groq"),
      d: call("call:x:district-names", "ollama", { purpose: "district_names" }),
      e: call("call:round-4:draft:bea", "gemini", { agentId: "bea", roundId: "round-4" }),
    };
    expect(towerWork(state, "nvidia")).toEqual(["lab"]);
    expect(towerWork(state, "ollama")).toEqual(["evidence", "side"]);
    expect(towerWork(state, "groq")).toEqual(["compare"]);
    expect(towerWork(state, "gemini")).toEqual([]);
  });

  it("says an evidence run that ended early ended, and why, never that it finished", () => {
    const state = reduceEvents([]);
    const finished = (note?: string) =>
      feedFor(
        ev(2, "evidence.run_finished", {
          ideaIds: ["a", "b"],
          stages: ["A"],
          calls: 7,
          ...(note ? { note } : {}),
        }),
        state,
      )?.text;
    expect(finished()).toBe("Evidence checks finished for 2 ideas, in 7 calls.");
    expect(finished("The server restarted, so these checks stopped.")).toBe(
      "Evidence checks for 2 ideas ended after 7 calls. The server restarted, so these checks stopped.",
    );
  });

  it("keeps saying the lab between two of its calls", () => {
    const state = reduceEvents([
      ev(1, "lab.run_started", {
        runId: "lab-1",
        judges: [{ id: "ev-nvidia", name: "Nemotron checker", towerId: "nvidia" }],
        items: 35,
      }),
    ]);
    state.towers.nvidia = { name: "nvidia" } as (typeof state.towers)[string];
    expect(towerWork(state, "nvidia")).toEqual(["lab"]);
  });
});
