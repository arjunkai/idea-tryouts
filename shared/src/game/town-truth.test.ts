import { describe, expect, it } from "vitest";
import { type AppEvent, applyEvent, reduceEvents, type WorldState } from "../index";
import { fieldOffices } from "./myideas";

const at = (seq: number, type: string, payload: unknown, more: object = {}): AppEvent =>
  ({ seq, ts: seq, type, roundId: null, towerId: null, actorId: null, payload, ...more }) as never;

describe("a tower that is open again", () => {
  const world = (): WorldState =>
    ({
      ...reduceEvents([]),
      towers: {
        t: {
          id: "t",
          agentIds: ["a", "b"],
          status: "power_cut",
          statusReason: "",
          backAt: null,
          totals: { calls: 3 },
        },
      },
      agents: {
        a: {
          id: "a",
          towerId: "t",
          activity: { state: "blocked", step: null, label: "It isn't running", callId: null, since: 1 },
        },
        b: {
          id: "b",
          towerId: "t",
          activity: { state: "writing", step: null, label: "Drafting", callId: "c", since: 1 },
        },
      },
      judges: {
        j: {
          id: "j",
          towerId: "t",
          activity: { state: "blocked", step: null, label: "It isn't running", callId: null, since: 1 },
        },
        k: {
          id: "k",
          towerId: "other",
          activity: { state: "blocked", step: null, label: "Its own trouble", callId: null, since: 1 },
        },
      },
    }) as never;
  const status = (to: string): AppEvent =>
    at(9, "tower.status_changed", { status: to, reason: "", backAt: null }, { towerId: "t" });

  it("no longer says beside its people what had stopped it", () => {
    const state = world();
    applyEvent(state, status("open"));
    expect(state.agents.a?.activity).toMatchObject({ state: "idle", label: "Idle" });
    expect(state.judges.j?.activity.state).toBe("idle");
    // Someone at work goes on, and another tower's trouble stays.
    expect(state.agents.b?.activity.label).toBe("Drafting");
    expect(state.judges.k?.activity.label).toBe("Its own trouble");
  });
  it("keeps it while the tower is stopped for another reason", () => {
    const state = world();
    applyEvent(state, status("maintenance"));
    expect(state.agents.a?.activity.state).toBe("blocked");
  });
});

describe("an idea in testing", () => {
  const world = (results: Array<string | null>, decision: string | null): WorldState =>
    ({
      ideaOrder: ["i"],
      ideas: {
        i: {
          id: "i",
          current: { title: "One" },
          testLogIds: results.map((_, n) => `t${n}`),
          outcome: decision ? { decision } : null,
        },
      },
      tests: Object.fromEntries(
        results.map((result, n) => [`t${n}`, { testId: "T1", barLockedAt: 1, result }]),
      ),
    }) as never;
  it("is not said to be running once its test has a result", () => {
    expect(fieldOffices(world([null], null))[0]).toMatchObject({ sign: "testing", resultIn: false });
    expect(fieldOffices(world(["pass"], null))[0]).toMatchObject({ sign: "testing", resultIn: true });
    expect(fieldOffices(world(["pass", null], null))[0]?.resultIn).toBe(false);
    expect(fieldOffices(world(["pass"], "kept"))[0]?.sign).toBe("open");
  });
});
