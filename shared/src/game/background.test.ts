import { describe, expect, it } from "vitest";
import { reduceEvents } from "../state";
import { backgroundStatus, townStatus } from "./hud";

/** Work outside a round on the town's status line (decision 289). */
describe("the status line for work outside a round", () => {
  const ev = (seq: number, type: string, payload: unknown) =>
    ({ seq, ts: seq * 1000, roundId: null, type, actorId: null, towerId: null, v: 1, payload }) as never;

  it("says a Grader lab run is going, which judge it is testing now and where, until it finishes or stops", () => {
    const started = ev(1, "lab.run_started", {
      runId: "lab-1",
      judges: [
        { id: "ev-qwen", name: "Qwen checker", towerId: "ollama" },
        { id: "ev-nvidia", name: "Nemotron checker", towerId: "nvidia" },
      ],
      items: 35,
    });
    const state = reduceEvents([started]);
    // Before any call, the first judge.
    expect(townStatus(state)).toEqual({
      kind: "lab",
      judge: "Qwen checker",
      towerName: "ollama",
      place: 1,
      of: 2,
    });
    // A call for the second judge in flight: that one.
    state.calls["call:lab:lab-1:ev-nvidia:ks-1:Q01:0"] = {
      callId: "call:lab:lab-1:ev-nvidia:ks-1:Q01:0",
    } as (typeof state.calls)[string];
    expect(townStatus(state)).toMatchObject({ judge: "Nemotron checker", place: 2, of: 2 });
    // A canary call names its judge after "canary"; another run's calls don't count.
    state.calls = {
      "call:lab:lab-0:ev-nvidia:x:Q:0": { callId: "call:lab:lab-0:ev-nvidia:x:Q:0" },
      "call:lab:lab-1:canary:ev-qwen:twins-0": { callId: "call:lab:lab-1:canary:ev-qwen:twins-0" },
    } as unknown as typeof state.calls;
    expect(townStatus(state)).toMatchObject({ judge: "Qwen checker", place: 1 });
    const stopped = reduceEvents([started, ev(2, "lab.run_stopped", { runId: "lab-1", reason: "restart" })]);
    expect(backgroundStatus(stopped)).toEqual({ kind: "none" });
  });

  it("still says a lab run is going before it names a judge", () => {
    const state = reduceEvents([ev(1, "lab.run_started", { runId: "lab-2", judges: [], items: 35 })]);
    expect(backgroundStatus(state)).toEqual({ kind: "lab_starting" });
  });

  it("says the evidence card's checks are going when no lab run is", () => {
    const state = reduceEvents([
      ev(1, "evidence.run_started", { ideaIds: ["a", "b"], stages: ["A"], profile: "default" }),
    ]);
    expect(backgroundStatus(state)).toEqual({ kind: "evidence", ideas: 2 });
  });
});
