import type { FeedItem } from "../feed";
import { calendarFor } from "../game/calendar";
import type { MoodEffect } from "../game/mood";
import type { AgentState, IdeaState, RoundState, WorldState } from "../state";
import { ownerMark } from "./standing";

/**
 * Marking a round's ideas before their grades show (decision 221; ROADMAP "ideas worth testing",
 * item 4).
 *
 * "For evidence" needs the owner's own marks made blind (decision 208): a mark made while looking
 * at the office vote mostly shows the owner followed it. With the setting on, a round started
 * then keeps its office vote out of the dashboard (letters, places, awards, critiques, the grade
 * lines in the feed) until the owner has given each of its ideas a thumb or a status, or chosen
 * to show the grades anyway. Marks made while the grades are hidden count as blind.
 */

/** The setting: rounds started while it is on keep their grades hidden until marked. */
export const MARKS_FIRST_KEY = "marks.first";

/** The ideas of a round the owner is asked to mark: every one not merged into another. */
export function ideasToMark(state: WorldState, round: RoundState): IdeaState[] {
  return round.ideaIds
    .map((id) => state.ideas[id])
    .filter((idea): idea is IdeaState => idea !== undefined && idea.mergedInto === null);
}

/** How many of a round's ideas the owner has marked, of how many. */
export function marksMade(state: WorldState, roundId: string): { marked: number; of: number } {
  const round = state.rounds[roundId];
  if (!round) return { marked: 0, of: 0 };
  const ideas = ideasToMark(state, round);
  return { marked: ideas.filter((idea) => ownerMark(idea) !== 0).length, of: ideas.length };
}

/** Whether a round's office vote is hidden from the owner. */
export function gradesHidden(state: WorldState, roundId: string | null | undefined): boolean {
  return roundId ? state.rounds[roundId]?.gradesHidden === true : false;
}

/**
 * Whether a round is over and nobody could grade it: no grader answered, or there was none. It has no grades to wait
 * for, and the page that said "The AIs graded all 8" of such a round was wrong (2026-12-25).
 */
export function nobodyGraded(state: WorldState, round: RoundState): boolean {
  if (round.status !== "finished") return false;
  const ideas = ideasToMark(state, round);
  return ideas.length > 0 && ideas.every((idea) => idea.score === null);
}

/** The rounds whose grades wait for the owner's marks, newest first. */
export function roundsToMark(state: WorldState): RoundState[] {
  return state.roundOrder
    .map((id) => state.rounds[id])
    .filter((round): round is RoundState => round?.gradesHidden === true)
    .reverse();
}

/**
 * The reducer's step after a mark or a round's end: a finished round whose every idea is marked
 * shows its grades. A round still running keeps them hidden, since more ideas may come.
 */
export function showGradesIfMarked(state: WorldState, round: RoundState): void {
  if (!round.gradesHidden || round.status !== "finished") return;
  const { marked, of } = marksMade(state, round.id);
  if (marked === of) round.gradesHidden = false;
}

/**
 * Feed lines that carry the office vote: a grade, a place, an award, and what the places paid in
 * levels and mood.
 */
const GRADE_LINES = new Set([
  "grade.given",
  "idea.launched",
  "award.given",
  "agent.level_up",
  "agent.mood_changed",
  "season.ended",
]);

/** A season's end and its prizes are written within the same moment. */
const SAME_MOMENT_MS = 60_000;
/** The feed's line of a season's winner, or of one of its prizes (a round's own awards are detail). */
const isSeasonResult = (item: FeedItem): boolean =>
  item.kind === "season.ended" || (item.kind === "award.given" && item.level === "milestone");

/**
 * A feed line as the owner may see it: lines that carry a hidden round's grades are left out, and
 * the round's end says only that it is done.
 */
export function feedLineShown(state: WorldState, item: FeedItem): FeedItem | null {
  const round = item.roundId ? state.rounds[item.roundId] : undefined;
  if (isSeasonResult(item)) {
    // Who won a season and who its prizes went to wait for all of its rounds, also once its last one is rated
    // (decision 575): the feed gave away what the line of the season beside it still held back.
    const season = round
      ? calendarFor(round.number).season
      : state.game.seasons.filter((s) => s.endedAt <= item.ts + SAME_MOMENT_MS).at(-1)?.season;
    if (season !== undefined && seasonHeld(state, season)) return null;
  }
  if (!round?.gradesHidden) return item;
  if (GRADE_LINES.has(item.kind)) return null;
  if (item.kind === "round.finished")
    return { ...item, text: `Round ${round.number} done. Its grades show once you have rated its ideas.` };
  return item;
}

/**
 * Whether a season's results wait for the owner: one of its rounds still has its grades hidden.
 * The season's standings, awards, reports and ceremony all read that round's office vote.
 */
export function seasonHeld(state: WorldState, season: number): boolean {
  return roundsToMark(state).some((round) => calendarFor(round.number).season === season);
}

/** Whether a report waits for the owner's marks: a week's by its round, the others by their season. */
export function reportHeld(
  state: WorldState,
  report: { kind: string; round: number; season: number },
): boolean {
  return report.kind === "weekly"
    ? heldRoundNumbers(state).has(report.round)
    : seasonHeld(state, report.season);
}

/**
 * What the Staff and Office pages may show of an agent while rounds wait for the owner's marks:
 * awards, recent scores (the promotion flag) and mood reasons that came from such a round wait too.
 * Levels and XP are totals and stay.
 */
export function agentShown(
  state: WorldState,
  agent: Pick<AgentState, "awards" | "recentScores" | "moodEffects">,
): {
  awards: AgentState["awards"];
  recentScores: number[];
  moodEffects: MoodEffect[];
} {
  const held = heldRoundNumbers(state);
  return {
    awards: agent.awards.filter((a) => !gradesHidden(state, a.roundId)),
    recentScores: agent.recentScores.filter((s) => !held.has(s.round)).map((s) => s.score),
    moodEffects: agent.moodEffects.filter((m) => m.since === undefined || !held.has(m.since)),
  };
}

/** The numbers of the rounds whose grades wait for the owner: their weekly reports are held. */
export function heldRoundNumbers(state: WorldState): Set<number> {
  return new Set(roundsToMark(state).map((round) => round.number));
}

/**
 * The reports that wait for the owner's marks, and the rounds whose ratings would let them show,
 * oldest first: a week's report waits on its own round, a season's on that season's rounds. The
 * Inbox says so in one line rather than leaving them out without a word (the audit of 2026-12-21).
 */
export function reportsWaiting(state: WorldState): { reports: number; rounds: number[] } {
  const held = roundsToMark(state);
  const rounds = new Set<number>();
  let reports = 0;
  for (const report of state.reports) {
    if (!reportHeld(state, report)) continue;
    reports += 1;
    if (report.kind === "weekly") rounds.add(report.round);
    else
      for (const round of held)
        if (calendarFor(round.number).season === report.season) rounds.add(round.number);
  }
  return { reports, rounds: [...rounds].sort((a, b) => a - b) };
}
