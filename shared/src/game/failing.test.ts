import { describe, expect, it } from "vitest";
import { applyEvent, reduceEvents, type TowerState, type WorldState } from "../state";
import { failingModel, townStatus } from "./hud";

/** A tower's model that fails most of its calls in rounds (decision 356). */
describe("a failing model on the status line", () => {
  let seq = 0;
  const ev = (type: string, payload: unknown, roundId: string | null, towerId = "nvidia") =>
    ({ seq: ++seq, ts: seq * 1000, roundId, type, actorId: null, towerId, v: 1, payload }) as never;
  const finished = (
    model: string,
    round: string | null = "round-1",
    extra: object = {},
    towerId = "nvidia",
  ) =>
    ev(
      "call.finished",
      {
        callId: `c${seq}`,
        providerId: towerId,
        model,
        purpose: "draft",
        usage: { input: 10, output: 10 },
        costUsd: null,
        equivCostUsd: null,
        durationMs: 40_000,
        cached: false,
        ...extra,
      },
      round,
      towerId,
    );
  const failed = (
    model: string,
    kind: string,
    round: string | null = "round-1",
    extra: object = {},
    towerId = "nvidia",
  ) =>
    ev(
      "call.failed",
      {
        callId: `c${seq}`,
        providerId: towerId,
        model,
        purpose: "frame",
        kind,
        message: "m",
        willRetry: false,
        started: true,
        ...extra,
      },
      round,
      towerId,
    );
  const tower = (id: string, name: string) =>
    ({
      id,
      name,
      opened: true,
      status: "open",
      totals: { calls: 0, failedCalls: 0 },
      speed: { tokens: 0, ms: 0 },
    }) as unknown as TowerState;
  const world = (): WorldState => {
    const state = reduceEvents([]);
    state.towerOrder = ["nvidia", "groq"];
    state.towers.nvidia = tower("nvidia", "NVIDIA Tower");
    state.towers.groq = tower("groq", "Groq Tower");
    return state;
  };
  const nvidia = (state: WorldState) => state.towers.nvidia as TowerState;
  const KIMI = "moonshotai/kimi-k3.1-pro";
  const ULTRA = "nvidia/nemotron-3-ultra-550b-a55b";

  it("counts no call the app let go of, also one from before it was written down as that", () => {
    const state = world();
    applyEvent(state, failed(KIMI, "aborted"));
    applyEvent(
      state,
      failed(KIMI, "gate_refused", "round-1", {
        started: false,
        message: "The call was cancelled while waiting.",
      }),
    );
    expect(nvidia(state).totals.failedCalls).toBe(0);
    expect(state.feed).toEqual([]);
    applyEvent(
      state,
      failed(KIMI, "gate_refused", "round-1", { started: false, message: "Your limit is 0." }),
    );
    expect(nvidia(state).totals.failedCalls).toBe(1);
  });

  it("records only a round's calls the model itself failed, and flags it at 60% of 8 or more", () => {
    const state = world();
    for (let i = 0; i < 2; i++) applyEvent(state, finished(KIMI));
    for (let i = 0; i < 3; i++) applyEvent(state, failed(KIMI, "timeout"));
    applyEvent(state, failed(KIMI, "provider_error"));
    // Not the model's doing, not final, not in a round, or from the cache: left out. A provider
    // down or keyless (`unavailable`) stops the tower; it says nothing about the model.
    applyEvent(state, failed(KIMI, "usage_limit"));
    applyEvent(state, failed(KIMI, "unavailable"));
    applyEvent(state, failed(KIMI, "gate_refused", "round-1", { started: false }));
    applyEvent(state, failed(KIMI, "timeout", "round-1", { willRetry: true }));
    applyEvent(state, failed(KIMI, "timeout", null));
    applyEvent(state, finished(KIMI, "round-1", { cached: true }));
    expect(nvidia(state).modelOutcomes?.[KIMI]?.outcomes).toEqual([
      "ok",
      "ok",
      "timeout",
      "timeout",
      "timeout",
      "error",
    ]);
    // Six outcomes: too few to say.
    expect(failingModel(nvidia(state))).toBeNull();
    applyEvent(state, failed(KIMI, "invalid_output"));
    applyEvent(state, failed(KIMI, "timeout"));
    expect(failingModel(nvidia(state))).toEqual({
      model: KIMI,
      failed: 6,
      of: 8,
      timeouts: 4,
      errors: 1,
      invalid: 1,
      round: "round-1",
    });
    // It wins the line over a running round: the next round's calls would fail the same way.
    state.currentRoundId = "round-1";
    state.rounds["round-1"] = {
      status: "running",
      number: 1,
      towers: [],
      stepIndex: 1,
      stepCount: 12,
    } as never;
    expect(townStatus(state)).toMatchObject({
      kind: "failing",
      items: [{ towerId: "nvidia", name: "NVIDIA Tower", model: KIMI }],
    });
  });

  it("reads every model a tower used in its latest round, so a model per rank doesn't flicker", () => {
    const state = world();
    // Kimi for one rank, Ultra for another, taking turns in round 1.
    for (let i = 0; i < 10; i++) {
      applyEvent(state, failed(KIMI, "timeout"));
      applyEvent(state, finished(ULTRA));
    }
    expect(failingModel(nvidia(state))?.model).toBe(KIMI);
    // The next round uses Ultra alone: Kimi, last used a round ago, drops out.
    applyEvent(state, finished(ULTRA, "round-2"));
    expect(failingModel(nvidia(state))).toBeNull();
    expect(townStatus(state).kind).not.toBe("failing");
  });

  it("names every tower with one, and keeps only the last 20 outcomes", () => {
    const state = world();
    for (let i = 0; i < 9; i++) {
      applyEvent(state, failed(KIMI, "timeout"));
      applyEvent(state, failed("openai/gpt-oss-20b", "provider_error", "round-1", {}, "groq"));
    }
    const said = townStatus(state);
    expect(said.kind === "failing" ? said.items.map((i) => i.towerId) : []).toEqual(["nvidia", "groq"]);
    for (let i = 0; i < 25; i++) applyEvent(state, finished(KIMI));
    expect(nvidia(state).modelOutcomes?.[KIMI]?.outcomes).toHaveLength(20);
    expect(failingModel(nvidia(state))).toBeNull();
  });

  it("says at once when the provider refused the model itself, and offers another (decision 395)", () => {
    const state = world();
    applyEvent(state, finished(KIMI));
    // The provider stops the tower, and the call that did it says the model was refused.
    const stop = ev(
      "tower.status_changed",
      { status: "maintenance", reason: "NVIDIA doesn't know the model.", backAt: null },
      null,
    );
    applyEvent(state, stop);
    applyEvent(state, failed(KIMI, "unavailable", "round-1", { refused: true }));
    expect(nvidia(state).modelOutcomes?.[KIMI]?.outcomes).toEqual(["ok", "refused"]);
    expect(townStatus(state)).toMatchObject({ kind: "tower", towerId: "nvidia", refusedModel: KIMI });
    // Stopped for another reason: no model to blame.
    const other = world();
    applyEvent(
      other,
      ev("tower.status_changed", { status: "maintenance", reason: "Down.", backAt: null }, null),
    );
    applyEvent(other, failed(KIMI, "provider_error"));
    expect(townStatus(other)).toMatchObject({ kind: "tower", refusedModel: null });
  });
});
