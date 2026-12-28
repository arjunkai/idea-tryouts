import { describe, expect, it } from "vitest";
import type { AppEvent } from "../events";
import type { FeedItem } from "../feed";
import { calendarFor } from "../game/calendar";
import { rosterRows } from "../game/roster";
import { applyEvent, type WorldState } from "../state";
import {
  agentShown,
  feedLineShown,
  gradesHidden,
  heldRoundNumbers,
  marksMade,
  reportHeld,
  reportsWaiting,
  roundsToMark,
  seasonHeld,
  showGradesIfMarked,
} from "./marking";

/** One finished round of three ideas, one merged away, its grades hidden or not. */
function world(hidden: boolean): WorldState {
  const idea = (id: string, extra: Record<string, unknown> = {}) => ({
    id,
    roundId: "r1",
    agentId: "a1",
    towerId: "t1",
    mergedInto: null,
    status: "none",
    vote: "none",
    score: { letter: "B", overall: 3 },
    grades: [],
    createdAt: 0,
    current: { title: id },
    ...extra,
  });
  return {
    rounds: {
      r1: {
        id: "r1",
        number: 4,
        status: "finished",
        league: "real",
        gradesHidden: hidden,
        ideaIds: ["i1", "i2", "i3"],
      },
    },
    roundOrder: ["r1"],
    ideas: { i1: idea("i1"), i2: idea("i2"), i3: idea("i3", { mergedInto: "i1" }) },
    towers: { t1: { agentIds: ["a1"] } },
    towerOrder: ["t1"],
    agents: { a1: { id: "a1", active: true, profile: { name: "Ann" }, activity: { state: "idle" } } },
    judges: {},
  } as unknown as WorldState;
}

const line = (kind: string, text = "a line"): FeedItem => ({
  seq: 1,
  ts: 0,
  roundId: "r1",
  towerId: null,
  agentId: null,
  level: "milestone",
  kind,
  text,
});

describe("a season's result in the feed (decision 575)", () => {
  const season = (held: boolean): WorldState => {
    const state = world(held);
    // Another round of the same season has been rated already.
    const r2 = { ...state.rounds.r1, id: "r2", number: 10, gradesHidden: false } as never;
    state.rounds.r2 = r2;
    state.roundOrder.push("r2");
    state.game = { seasons: [{ season: 1, endedAt: 1000 }] } as never;
    return state;
  };
  const won = (roundId: string | null) => ({
    ...line("season.ended", "Ollama tops the table."),
    roundId,
    ts: 1000,
  });
  const prize = (roundId: string | null) => ({
    ...line("award.given", "A prize goes to Ann."),
    roundId,
    ts: 1001,
  });

  it("waits for every round of the season, not only for its last one", () => {
    for (const roundId of ["r2", null]) {
      const waiting = season(true);
      expect(feedLineShown(waiting, won(roundId))).toBeNull();
      expect(feedLineShown(waiting, prize(roundId))).toBeNull();
      const rated = season(false);
      expect(feedLineShown(rated, won(roundId))?.text).toBe("Ollama tops the table.");
      expect(feedLineShown(rated, prize(roundId))?.text).toBe("A prize goes to Ann.");
    }
  });
});

describe("marking a round before its grades show (decision 221)", () => {
  it("keeps them hidden after the last answer until they are asked for, but in a town from before that", () => {
    const vote = (ideaId: string, waits?: true): AppEvent =>
      ({
        seq: 1,
        ts: 1,
        type: "user.voted",
        roundId: "r1",
        payload: { ideaId, vote: "up", ...(waits ? { waits } : {}) },
      }) as unknown as AppEvent;
    const now = world(true);
    applyEvent(now, vote("i1", true));
    applyEvent(now, vote("i2", true));
    expect(marksMade(now, "r1")).toEqual({ marked: 2, of: 2 });
    expect(gradesHidden(now, "r1")).toBe(true);
    const old = world(true);
    applyEvent(old, vote("i1"));
    applyEvent(old, vote("i2"));
    expect(gradesHidden(old, "r1")).toBe(false);
  });

  it("counts the marks over the ideas not merged away", () => {
    const state = world(true);
    expect(marksMade(state, "r1")).toEqual({ marked: 0, of: 2 });
    (state.ideas.i1 as { vote: string }).vote = "up";
    (state.ideas.i2 as { status: string }).status = "shelve";
    expect(marksMade(state, "r1")).toEqual({ marked: 2, of: 2 });
    showGradesIfMarked(state, state.rounds.r1 as never);
    expect(gradesHidden(state, "r1")).toBe(false);
  });

  it("keeps a running round hidden however many are marked", () => {
    const state = world(true);
    (state.rounds.r1 as { status: string }).status = "running";
    for (const id of ["i1", "i2"]) (state.ideas[id] as { vote: string }).vote = "down";
    showGradesIfMarked(state, state.rounds.r1 as never);
    expect(gradesHidden(state, "r1")).toBe(true);
  });

  it("keeps the grade lines out of the feed and the winner out of the round's end", () => {
    const state = world(true);
    expect(feedLineShown(state, line("grade.given"))).toBeNull();
    expect(feedLineShown(state, line("idea.launched"))).toBeNull();
    expect(feedLineShown(state, line("award.given"))).toBeNull();
    expect(feedLineShown(state, line("round.finished", "“X” by Ann comes first with a B."))?.text).toBe(
      "Round 4 done. Its grades show once you have rated its ideas.",
    );
    expect(feedLineShown(state, line("idea.drafted"))?.text).toBe("a line");
    const shown = world(false);
    expect(feedLineShown(shown, line("grade.given"))?.text).toBe("a line");
  });

  it("lists the rounds to mark, holds their weekly reports and keeps them off the Agents page", () => {
    expect(roundsToMark(world(true)).map((r) => r.id)).toEqual(["r1"]);
    expect([...heldRoundNumbers(world(true))]).toEqual([4]);
    expect(roundsToMark(world(false))).toEqual([]);
    expect(rosterRows(world(true), "real")[0]?.graded).toEqual([]);
    expect(rosterRows(world(false), "real")[0]?.graded.length).toBe(3);
  });

  it("holds a season's results, reports and ceremony while one of its rounds waits", () => {
    const season = calendarFor(4).season;
    const state = world(true);
    expect(seasonHeld(state, season)).toBe(true);
    expect(seasonHeld(state, season + 1)).toBe(false);
    expect(seasonHeld(world(false), season)).toBe(false);
    expect(reportHeld(state, { kind: "weekly", round: 4, season })).toBe(true);
    expect(reportHeld(state, { kind: "weekly", round: 3, season })).toBe(false);
    expect(reportHeld(state, { kind: "season", round: 0, season })).toBe(true);
    expect(reportHeld(state, { kind: "tower", round: 0, season: season + 1 })).toBe(false);
    expect(feedLineShown(state, line("season.ended"))).toBeNull();
  });

  it("says which reports wait and on which rounds' ratings", () => {
    const season = calendarFor(4).season;
    const state = world(true);
    (state as { reports: unknown[] }).reports = [
      { kind: "weekly", round: 3, season },
      { kind: "weekly", round: 4, season },
      { kind: "season", round: 10, season },
      { kind: "tower", round: 10, season: season + 1 },
    ];
    expect(reportsWaiting(state)).toEqual({ reports: 2, rounds: [4] });
    (state.rounds.r1 as { gradesHidden: boolean }).gradesHidden = false;
    expect(reportsWaiting(state)).toEqual({ reports: 0, rounds: [] });
  });

  it("keeps a waiting round's awards, scores and moods off the Staff and Office pages", () => {
    const agent = {
      awards: [
        { award: "Best pitch", kind: "headline" as const, roundId: "r1" },
        { award: "Old prize", kind: "headline" as const, roundId: "r0" },
      ],
      recentScores: [
        { round: 3, score: 2 },
        { round: 4, score: 4 },
      ],
      moodEffects: [
        { delta: 8, reason: "Best pitch", untilRound: 6, since: 4 },
        { delta: -2, reason: "Rent rise", untilRound: 6, since: 3 },
        { delta: 1, reason: "From before the field", untilRound: 6 },
      ],
    };
    const hidden = agentShown(world(true), agent);
    expect(hidden.awards.map((a) => a.award)).toEqual(["Old prize"]);
    expect(hidden.recentScores).toEqual([2]);
    expect(hidden.moodEffects.map((m) => m.reason)).toEqual(["Rent rise", "From before the field"]);
    const shown = agentShown(world(false), agent);
    expect(shown.awards).toHaveLength(2);
    expect(shown.recentScores).toEqual([2, 4]);
    expect(shown.moodEffects).toHaveLength(3);
  });
});
