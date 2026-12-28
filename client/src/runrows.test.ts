import { type AppEvent, gradersOf, reduceEvents, type WorldState } from "@agent-city/shared";
import { describe, expect, it } from "vitest";
import firstRound from "../../fixtures/events/first-round.jsonl?raw";
import { heldOrder } from "./heldorder";
import { runRows } from "./runrows";
import { S } from "./strings";

const events = firstRound
  .split("\n")
  .filter((l) => l.trim() !== "")
  .map((l) => JSON.parse(l) as AppEvent);
const upTo = (n: number): WorldState => reduceEvents(events.slice(0, n));
const roundOf = (state: WorldState) => {
  const round = state.rounds[state.roundOrder[0] ?? ""];
  if (!round) throw new Error("no round");
  return round;
};
const starts = events.findIndex((e) => e.type === "round.started") + 1;
const ends = events.findIndex((e) => e.type === "round.finished");

describe("a running round's rows", () => {
  it("has the same rows in the same order from the round's first event to its last", () => {
    const state = upTo(starts);
    // A hackathon is said in the event after the start: it is known from then on.
    const first = runRows(upTo(starts + 3), roundOf(upTo(starts + 3))).map((r) => r.key);
    expect(first.length).toBeGreaterThanOrEqual(roundOf(state).roster.length);
    for (let n = starts + 3; n <= ends; n += 7) {
      const now = upTo(n);
      expect(runRows(now, roundOf(now)).map((r) => r.key)).toEqual(first);
    }
  });

  it("goes from waiting to graded, and says how many have graded", () => {
    const said = new Set<string>();
    for (let n = starts; n <= ends; n += 5) {
      const now = upTo(n);
      for (const r of runRows(now, roundOf(now))) said.add(r.says);
    }
    for (const word of [
      S.body.runWaits,
      S.body.phaseWriting,
      S.body.runWritten,
      S.body.runImproving,
      S.body.runImproved,
      S.body.runGraded,
    ])
      expect([...said], word).toContain(word);
    const last = upTo(ends);
    const graded = runRows(last, roundOf(last)).filter((r) => r.idea && r.idea.mergedInto === null);
    expect(graded.every((r) => r.says === S.body.runGraded)).toBe(true);
    // Nobody grades an idea of their own, so the number it is counted against is whoever is left.
    const idea = graded[0]?.idea;
    if (!idea) throw new Error("no idea");
    expect(new Set(idea.grades.map((g) => g.graderId)).size).toBeLessThanOrEqual(
      gradersOf(last, roundOf(last), idea),
    );
  });

  it("stays as it was when the round is over", () => {
    const before = upTo(ends);
    const after = upTo(ends + 1);
    expect(roundOf(after).status).toBe("finished");
    const said = (state: WorldState) => runRows(state, roundOf(state)).map((r) => [r.says, r.graders]);
    expect(said(after)).toEqual(said(before));
    expect(said(after).some(([, graders]) => graders !== null)).toBe(true);
  });

  it("says that no idea came, and that an idea was the same as another, instead of waiting for ever", () => {
    const state = upTo(ends);
    const round = roundOf(state);
    const [one, two] = round.ideaIds.map((id) => state.ideas[id]);
    if (!one || !two) throw new Error("no ideas");
    two.mergedInto = one.id;
    round.ideaIds = round.ideaIds.filter((id) => state.ideas[id]?.agentId !== one.agentId);
    const rows = runRows(state, round);
    expect(rows.find((r) => r.agentId === one.agentId)?.says).toBe(S.body.runNothing);
    if (two.agentId !== one.agentId)
      expect(rows.find((r) => r.idea?.id === two.id)?.says).toBe(S.body.runSame);
  });

  it("gives everybody two rows when each writes two ideas", () => {
    const state = upTo(starts);
    const round = roundOf(state);
    round.settings.ideasPerAgent = 2;
    expect(runRows(state, round)).toHaveLength(round.roster.length * 2);
  });
});

describe("a list's order while it is read", () => {
  it("stays as it was: what is new joins at its end, what has gone leaves", () => {
    expect(heldOrder(["a", "b", "c"], ["c", "d", "a"])).toEqual(["a", "c", "d"]);
    expect(heldOrder([], ["b", "a"])).toEqual(["b", "a"]);
  });
});
