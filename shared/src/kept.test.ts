import { describe, expect, it } from "vitest";
import { pickFor } from "./evidence/ranking";
import { DAY_MS } from "./game/balance";
import { remindersFor } from "./game/myideas";
import { applyEvent, type IdeaState, initialState, type WorldState } from "./state";

/** What the owner did stays done (the recheck of 2026-12-23, decision 506). */
const idea = (over: Partial<IdeaState>): IdeaState =>
  ({
    id: "i1",
    current: { title: "Bus bakery" },
    status: "none",
    statusReason: null,
    statusAt: null,
    decision: null,
    outcome: null,
    testLogIds: [],
    mergedInto: null,
    ...over,
  }) as unknown as IdeaState;

function town(ideas: IdeaState[]): WorldState {
  const state = initialState();
  for (const i of ideas) {
    state.ideas[i.id] = i;
    state.ideaOrder.push(i.id);
  }
  return state;
}

describe("a reason for setting an idea aside", () => {
  it("is kept when the idea is taken up again", () => {
    const state = town([idea({})]);
    let seq = 0;
    const set = (status: string, reason?: string): void => {
      seq += 1;
      applyEvent(state, {
        seq,
        ts: seq * 1000,
        type: "idea.status_changed",
        roundId: null,
        towerId: null,
        actorId: "user",
        payload: { ideaId: "i1", status, ...(reason ? { reason } : {}) },
      } as never);
    };
    set("reject", "Too small a market");
    set("build");
    expect(state.ideas.i1?.setAsideBefore).toEqual([
      { status: "reject", reason: "Too small a market", at: 1000 },
    ]);
    set("none");
    expect(state.ideas.i1?.setAsideBefore).toHaveLength(1);
  });
});

describe("the pick asked for before the evidence shows", () => {
  const made = { ideaIds: ["a", "b", "c"], pickedId: "a", skipped: false, at: 1 };
  it("stands for the same ideas, and for fewer of them", () => {
    const state = { shortlistPicks: [made] };
    expect(pickFor(state, ["c", "a", "b"])).toBe(made);
    expect(pickFor(state, ["a", "c"])).toBe(made);
  });
  it("is asked again for an idea not seen before, or once the one picked has gone", () => {
    const state = { shortlistPicks: [made] };
    expect(pickFor(state, ["a", "b", "d"])).toBeNull();
    expect(pickFor(state, ["b", "c"])).toBeNull();
  });
});

describe("an outcome logged before it counts", () => {
  const first = 100 * DAY_MS;
  const at = (loggedAt: number, counted: boolean) => {
    const state = town([
      idea({ testLogIds: ["t1"], outcome: { decision: "kept", note: "", at: loggedAt, counted } as never }),
    ]);
    state.tests.t1 = {
      testLogId: "t1",
      ideaId: "i1",
      testId: "T1",
      result: "pass",
      resultAt: first,
    } as never;
    return remindersFor(state, first + 15 * DAY_MS).map((r) => r.kind);
  };
  it("is asked for again on its day", () => {
    expect(at(first + DAY_MS, false)).toEqual(["outcome_due"]);
  });
  it("is not asked for once it counts, or once logged on time", () => {
    expect(at(first + DAY_MS, true)).toEqual([]);
    expect(at(first + 14 * DAY_MS, false)).toEqual([]);
  });
});

describe("answers to a reminder", () => {
  const T0 = 1_800_000_000_000;
  /** One idea whose first test is late and whose quit date has gone. */
  const late = (): WorldState => {
    const state = town([
      idea({
        testLogIds: ["t1"],
        decision: { why: "w", chanceToPass: 50, killBy: new Date(T0).toISOString().slice(0, 10) } as never,
      }),
    ]);
    plan(state, "t1", T0);
    return state;
  };
  const plan = (state: WorldState, id: string, at: number): void => {
    state.tests[id] = {
      testLogId: id,
      ideaId: "i1",
      testId: "T1",
      startDate: new Date(at).toISOString().slice(0, 10),
      barLockedAt: at,
      criteria: [],
      result: null,
      resultAt: null,
    } as never;
    const logs = state.ideas.i1?.testLogIds;
    if (logs && !logs.includes(id)) logs.push(id);
  };
  const answer = (state: WorldState, kind: string, said: string, ts: number): void => {
    applyEvent(state, {
      seq: 1,
      ts,
      type: "reminder.answered",
      roundId: null,
      towerId: null,
      actorId: "user",
      payload: { ideaId: "i1", kind, answer: said },
    } as never);
  };
  const kinds = (state: WorldState, at: number): string[] =>
    remindersFor(state, at).map((r) => `${r.kind}:${r.show}`);

  it("stop asking for this idea: every kind stops, until another test is planned", () => {
    const state = late();
    expect(kinds(state, T0 + 9 * DAY_MS)).toEqual(["kill_by:due", "test_overdue:due"]);
    answer(state, "test_overdue", "stop", T0 + 9 * DAY_MS);
    expect(kinds(state, T0 + 90 * DAY_MS)).toEqual([]);
    plan(state, "t2", T0 + 91 * DAY_MS);
    expect(kinds(state, T0 + 110 * DAY_MS)).toContain("test_overdue:due");
  });

  it("a new test is asked about afresh, with its own repeat", () => {
    const state = late();
    answer(state, "test_overdue", "not_now", T0 + 9 * DAY_MS);
    answer(state, "test_overdue", "not_now", T0 + 17 * DAY_MS);
    expect(kinds(state, T0 + 60 * DAY_MS)).toContain("test_overdue:waiting");
    plan(state, "t2", T0 + 61 * DAY_MS);
    expect(kinds(state, T0 + 80 * DAY_MS)).toContain("test_overdue:due");
    answer(state, "test_overdue", "not_now", T0 + 80 * DAY_MS);
    expect(kinds(state, T0 + 88 * DAY_MS)).toContain("test_overdue:repeat");
  });
});

describe("the practice tower's name", () => {
  const found = (id: string, name: string, custom: boolean) => {
    const state = initialState();
    applyEvent(state, {
      seq: 1,
      ts: 1,
      type: "tower.founded",
      roundId: null,
      towerId: id,
      actorId: null,
      payload: {
        name,
        custom,
        providerId: "mock",
        family: "mock",
        policy: "mock",
        dataUse: "local",
        colour: "#000000",
        shape: "block",
        blurb: "",
      },
    } as never);
    return { name: state.towers[id]?.name, feed: state.feed.map((l) => l.text).join(" ") };
  };
  it("is Practice in a town founded while it was called Mock, in its feed too", () => {
    const old = found("mock", "Mock Tower", false);
    expect(old.name).toBe("Practice Tower");
    expect(old.feed).not.toContain("Mock");
  });
  it("leaves a name the owner gave alone", () => {
    expect(found("tower-1", "Mock Tower", true).name).toBe("Mock Tower");
  });
});
