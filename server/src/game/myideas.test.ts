import { DAY_MS, type IdeaState, nextDueDate, remindersFor, type WorldState } from "@agent-city/shared";
import { describe, expect, it } from "vitest";

/**
 * My ideas' next date (shared/src/game/myideas.ts): which date a row shows, and that a date made from
 * a typed calendar day is marked as one, so the page says it in UTC and not a day early (the audit of
 * 2026-12-21). Only the fields the functions read are filled in.
 */

const QUIT = "2026-12-10";

function world(outcome: IdeaState["outcome"]): { state: WorldState; idea: IdeaState } {
  const idea = {
    id: "i1",
    decision: { why: "A hunch.", chanceToPass: 60, killBy: QUIT },
    testLogIds: [],
    outcome,
    status: "shortlist",
    statusAt: null,
    buildingId: null,
  } as unknown as IdeaState;
  const state = {
    ideas: { i1: idea },
    ideaOrder: ["i1"],
    tests: {},
    reminders: {},
  } as unknown as WorldState;
  return { state, idea };
}

describe("an idea's next date on My ideas", () => {
  it("gives the quit date as midnight UTC of the day typed, marked as a calendar day", () => {
    const { state, idea } = world(null);
    expect(nextDueDate(state, idea)).toEqual({
      at: Date.parse(`${QUIT}T00:00:00Z`),
      kind: "kill_by",
      dayOnly: true,
    });
  });

  it("leaves out the quit date once the idea is kept or dropped, and asks nothing about it", () => {
    const after = Date.parse(`${QUIT}T00:00:00Z`) + 30 * DAY_MS;
    for (const decision of ["kept", "dropped"] as const) {
      const { state, idea } = world({
        decision,
        note: "",
        at: Date.parse("2026-12-01T12:00:00Z"),
        counted: true,
      });
      expect(nextDueDate(state, idea)).toBeNull();
      expect(remindersFor(state, after).map((r) => r.kind)).not.toContain("kill_by");
    }
    // Without an outcome the passed quit date is asked about.
    const { state } = world(null);
    expect(remindersFor(state, after).map((r) => r.kind)).toContain("kill_by");
  });
});
