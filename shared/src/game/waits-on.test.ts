import { describe, expect, it } from "vitest";
import type { WorldState } from "../state";
import { roundWaitsOn, stillAsked } from "./hud";

const at = (state: string, label = "", callId: string | null = "c") => ({
  activity: { state, label, callId },
});
const world = (more: object): WorldState =>
  ({
    currentRoundId: "r",
    rounds: {
      r: {
        id: "r",
        status: "running",
        roster: [
          { agentId: "bea", towerId: "ollama" },
          { agentId: "kwame", towerId: "groq" },
        ],
        jury: [{ judgeId: "qwen", towerId: "ollama" }],
      },
    },
    towers: { ollama: { name: "Ollama Tower" }, groq: { name: "Groq Tower" } },
    agents: { bea: at("idle", "", null), kwame: at("idle", "", null) },
    judges: { qwen: at("idle", "", null) },
    // The request that everybody at work above is at.
    calls: { c: { callId: "c", roundId: "r", towerId: "groq", state: "running", waitReason: null } },
    ...more,
  }) as unknown as WorldState;
const call = (id: string, state: string, waitReason: string | null, roundId = "r") => ({
  [id]: { callId: id, roundId, towerId: "groq", state, waitReason },
});

describe("what a running round waits for", () => {
  it("is nothing while anybody works", () => {
    const state = world({
      agents: { bea: at("drafting"), kwame: at("waiting", "Waiting out a rate limit") },
    });
    expect(roundWaitsOn(state)).toBeNull();
    expect(roundWaitsOn(world({}))).toBeNull();
  });

  it("is the AI that everybody left at work waits for, or this computer's graphics card", () => {
    expect(roundWaitsOn(world({ agents: { kwame: at("waiting", "Waiting out a rate limit") } }))).toEqual({
      names: ["Groq Tower"],
      computer: false,
    });
    expect(roundWaitsOn(world({ judges: { qwen: at("waiting", "Waiting for the GPU") } }))).toEqual({
      names: ["Ollama Tower"],
      computer: true,
    });
  });

  it("is no limit while somebody queues for this computer's own AI, who goes on in a moment", () => {
    const both = {
      bea: at("waiting", "Waiting for the GPU"),
      kwame: at("waiting", "Waiting out a rate limit"),
    };
    expect(roundWaitsOn(world({ agents: both }))).toBeNull();
  });

  it("isn't held up by a judge that has handed in its last grade", () => {
    const state = world({
      agents: { kwame: at("waiting", "Waiting out a rate limit") },
      judges: { qwen: at("grading", "Grading the batch", "answered") },
    });
    expect(roundWaitsOn(state)).toEqual({ names: ["Groq Tower"], computer: false });
    expect(stillAsked(state)).toEqual(["Groq Tower"]);
  });

  it("can be an outside judge alone, who sits nowhere in the town", () => {
    // Seven grades from Groq held a finished-looking round for ten minutes with no word (2026-12-26).
    const calls = { ...call("1", "queued", "usage_gate"), ...call("2", "queued", "usage_gate") };
    expect(roundWaitsOn(world({ calls }))).toEqual({ names: ["Groq Tower"], computer: false });
    expect(roundWaitsOn(world({ calls: { ...calls, ...call("3", "running", null) } }))).toBeNull();
    expect(roundWaitsOn(world({ calls: call("4", "queued", "usage_gate", "another") }))).toBeNull();
  });
});
