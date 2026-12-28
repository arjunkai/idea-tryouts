import { ANCHORS } from "../content/anchors";
import { gradingHealth } from "../evidence/health";
import { LAB_FAILED_MOST } from "../evidence/stats";
import { DIMENSIONS, type Letter, letterToPoints, pointsToLetter } from "../grades";
import type { RoundState, WorldState } from "../state";

/**
 * What the grading room and the Grader lab show (brief 05, research 26).
 * Both are rooms inside the Grader lab landmark. Everything here is read
 * from events that already happened: no model is called to fill a room.
 *
 * The rules research 26 sets are in the shapes: a card carries every
 * judge's own grade with the median, the range and the lowest, never one
 * mark; a desk is a family and a standing, never a face or a name; the
 * back room says only that the held-out judges scored, and how far apart.
 * Nothing here says "decision": that word belongs to the evidence card.
 */

/** How a judge's desk stands: measured by the lab, or by agreement on the anchors, or not at all yet. */
export type DeskStanding =
  | {
      kind: "measured";
      auc: number;
      low: number | null;
      high: number | null;
      items: number;
      beatsBaseline: boolean;
    }
  /**
   * How many anchors this judge graded within a band of the other families' median, in the last
   * round with anchors. Agreement, not correctness: the anchors' intended bands are guesses.
   */
  | { kind: "anchors"; agreed: number; of: number; dropped: boolean }
  | { kind: "untested" };

export interface RoomDesk {
  judgeId: string;
  family: string;
  /** The judge's tower, for the desk's colour. */
  towerId: string;
  standing: DeskStanding;
}

export interface RoomCard {
  /** An opaque key, as on the cards the judges are handed: no title, no author, no tower. */
  key: string;
  ideaId: string;
  grades: Array<{ judgeId: string; family: string; points: number; letter: Letter }>;
  median: Letter;
  lowest: Letter;
  highest: Letter;
  /** Families disagree by a band or more. */
  split: boolean;
}

export interface RoomAnchor {
  anchorId: string;
  /** The band it was written for. A guess, shown as one. */
  expected: Letter;
  /** What the room's judges gave it in the last round with anchors; null when none did. */
  today: Letter | null;
  /** More than a band from the expected grade. */
  drifted: boolean;
}

export interface GradingRoom {
  /** The last finished round, by number; null before any. */
  round: number | null;
  desks: RoomDesk[];
  cards: RoomCard[];
  /** The back room: that the held-out judges scored, and their spread. Never a word of theirs. */
  heldout: {
    status: "run" | "partial" | "not_run" | "none";
    judges: number;
    ideas: number;
    lowest: Letter | null;
    highest: Letter | null;
  };
  anchors: RoomAnchor[];
  /** The Caught board, with the misses we know of. */
  caught: { runs: number; caught: number; missed: number };
}

export interface LabRoom {
  /** An evidence job is running: the analysts are at work. */
  busy: boolean;
  /** The scoreboard: the last lab run's judges. Empty until the lab has run. */
  board: Array<{
    label: string;
    family: string;
    auc: number | null;
    low: number | null;
    high: number | null;
    items: number;
    beatsBaseline: boolean;
    /** The share of its questions whose calls failed, when over the bar: the row is not a measure. */
    unfinished: number | null;
  }>;
  /** Canary attacks that still fooled a judge after the sanitiser, in the last run. */
  fooled: number;
  /** The office vote against the held-out judges in the last round that had both; null when none. */
  gap: { round: number; gap: number; ideas: number } | null;
}

/** How many cards hang on the wall. */
export const ROOM_CARDS = 6;
/** A band: the distance at which two grades are said to disagree. */
const BAND = 1;

const overall = (points: Record<string, number>): number =>
  DIMENSIONS.reduce((sum, d) => sum + (points[d] ?? 0), 0) / DIMENSIONS.length;

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1
    ? (sorted[mid] as number)
    : ((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2;
}

/** A key for a card: stable for the idea in its round, and says nothing about it. */
export function cardKey(roundId: string, ideaId: string): string {
  let h = 2166136261;
  for (const ch of `${roundId}|${ideaId}`) {
    h ^= ch.codePointAt(0) ?? 0;
    h = Math.imul(h, 16777619) >>> 0;
  }
  return `X${(h % 46656).toString(36).toUpperCase().padStart(3, "0")}`;
}

function lastFinished(state: WorldState): RoundState | null {
  return (
    Object.values(state.rounds)
      // A round waiting for the owner's marks shows no letters yet (decision 221).
      .filter((r) => r.status === "finished" && !r.gradesHidden)
      .sort((a, b) => b.number - a.number)[0] ?? null
  );
}

const mean = (values: readonly number[]): number => values.reduce((a, b) => a + b, 0) / values.length;

/**
 * One judge's agreement with the other families' median on each anchor it graded in a round. An
 * anchor is graded more than once (each phrasing): it counts once, by the judge's mean. The other
 * families are the office's own graders. The held-out judges are left out: what they gave stays in
 * their booth.
 */
function anchorAgreement(
  state: WorldState,
  judgeId: string,
  family: string,
  roundId: string,
): { agreed: number; of: number } {
  const rows = state.anchorGrades.filter((a) => a.roundId === roundId && a.graderKind !== "heldout");
  const mine = new Map<string, number[]>();
  for (const row of rows.filter((a) => a.graderId === judgeId))
    mine.set(row.anchorId, [...(mine.get(row.anchorId) ?? []), overall(row.points)]);
  let agreed = 0;
  let of = 0;
  for (const [anchorId, points] of mine) {
    const others = rows.filter((a) => a.anchorId === anchorId && a.family !== family);
    if (others.length === 0) continue;
    of += 1;
    if (Math.abs(mean(points) - median(others.map((o) => overall(o.points)))) <= BAND) agreed += 1;
  }
  return { agreed, of };
}

function standingOf(state: WorldState, judgeId: string, family: string, model: string): DeskStanding {
  const run = state.lab.runs[state.lab.runs.length - 1];
  // A run cut short (its calls failed, decision 291) measured nothing, so it gives no standing.
  const setup = run?.setups.find(
    (s) => s.judgeModel === model && s.auc.value !== null && (s.failedShare ?? 0) <= LAB_FAILED_MOST,
  );
  if (setup && setup.auc.value !== null)
    return {
      kind: "measured",
      auc: setup.auc.value,
      low: setup.auc.low,
      high: setup.auc.high,
      items: setup.items,
      beatsBaseline: setup.beatsBaseline,
    };
  // The last two rounds in which this judge graded anchors beside another family.
  const rounds = [...new Set(state.anchorGrades.filter((a) => a.graderId === judgeId).map((a) => a.roundId))]
    .filter((id): id is string => id !== null)
    .map((id) => ({
      id,
      number: state.rounds[id]?.number ?? 0,
      ...anchorAgreement(state, judgeId, family, id),
    }))
    .filter((r) => r.of > 0)
    .sort((a, b) => b.number - a.number);
  const [last, before] = rounds;
  if (!last) return { kind: "untested" };
  return {
    kind: "anchors",
    agreed: last.agreed,
    of: last.of,
    dropped: before !== undefined && last.agreed / last.of < before.agreed / before.of,
  };
}

export function gradingRoom(state: WorldState): GradingRoom {
  const round = lastFinished(state);
  const desks: RoomDesk[] = Object.values(state.judges)
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((j) => ({
      judgeId: j.id,
      family: j.family,
      towerId: j.towerId,
      standing: standingOf(state, j.id, j.family, j.model),
    }));

  const cards: RoomCard[] = [];
  const held: number[] = [];
  let heldIdeas = 0;
  for (const ideaId of round?.ideaIds ?? []) {
    const idea = state.ideas[ideaId];
    if (!idea || !round) continue;
    if (idea.heldout.grades.length > 0) {
      heldIdeas += 1;
      for (const g of idea.heldout.grades) held.push(overall(g.points));
    }
    const grades = idea.grades
      .filter((g) => g.graderKind === "jury")
      .map((g) => {
        const points =
          DIMENSIONS.reduce((sum, d) => sum + letterToPoints(g.grades[d].letter), 0) / DIMENSIONS.length;
        return {
          judgeId: g.graderId,
          family: g.graderFamily as string,
          points,
          letter: pointsToLetter(points),
        };
      });
    if (grades.length === 0 || cards.length >= ROOM_CARDS) continue;
    const byFamily = new Map<string, number[]>();
    for (const g of grades) byFamily.set(g.family, [...(byFamily.get(g.family) ?? []), g.points]);
    const means = [...byFamily.values()].map((v) => v.reduce((a, b) => a + b, 0) / v.length);
    const all = grades.map((g) => g.points);
    cards.push({
      key: cardKey(round.id, ideaId),
      ideaId,
      grades,
      median: pointsToLetter(median(all)),
      lowest: pointsToLetter(Math.min(...all)),
      highest: pointsToLetter(Math.max(...all)),
      split: means.length > 1 && Math.max(...means) - Math.min(...means) >= BAND,
    });
  }

  const heldRound = round ? state.heldoutRounds.find((h) => h.roundId === round.id) : undefined;

  // The anchors, each beside what the room's judges gave it last time (the office's peers, where no
  // judge graded; never the held-out judges).
  const anchorRounds = state.anchorGrades
    .map((a) => a.roundId)
    .filter((id): id is string => id !== null)
    .sort((a, b) => (state.rounds[b]?.number ?? 0) - (state.rounds[a]?.number ?? 0));
  const anchorRound = anchorRounds[0] ?? null;
  const anchorRows = state.anchorGrades.filter((a) => a.roundId === anchorRound && anchorRound !== null);
  const anchors: RoomAnchor[] = ANCHORS.map((anchor) => {
    const expected =
      DIMENSIONS.reduce((sum, d) => sum + letterToPoints(anchor.intendedBand[d]), 0) / DIMENSIONS.length;
    const rows = anchorRows.filter((a) => a.anchorId === anchor.id);
    const jury = rows.filter((a) => a.graderKind === "jury");
    const used = jury.length > 0 ? jury : rows.filter((a) => a.graderKind !== "heldout");
    const today = used.length > 0 ? used.reduce((sum, a) => sum + overall(a.points), 0) / used.length : null;
    return {
      anchorId: anchor.id,
      expected: pointsToLetter(expected),
      today: today === null ? null : pointsToLetter(today),
      drifted: today !== null && Math.abs(today - expected) > BAND,
    };
  });

  const health = gradingHealth(state, round?.league ?? "mock");
  return {
    round: round?.number ?? null,
    desks,
    cards,
    heldout: {
      status: heldRound?.status ?? "none",
      judges: heldRound?.judges.length ?? 0,
      ideas: heldIdeas,
      lowest: held.length > 0 ? pointsToLetter(Math.min(...held)) : null,
      highest: held.length > 0 ? pointsToLetter(Math.max(...held)) : null,
    },
    anchors,
    caught: {
      runs: health.canaries.runs,
      caught: health.canaries.caught,
      missed: health.canaries.missed.length,
    },
  };
}

export function labRoom(state: WorldState): LabRoom {
  const run = state.lab.runs[state.lab.runs.length - 1];
  const round = lastFinished(state);
  const gap = gradingHealth(state, round?.league ?? "mock").gap.points;
  return {
    busy: state.evidenceRun !== null,
    board: (run?.setups ?? []).map((s) => ({
      label: s.label,
      family: s.family,
      auc: s.auc.value,
      low: s.auc.low,
      high: s.auc.high,
      items: s.items,
      beatsBaseline: s.beatsBaseline,
      unfinished: (s.failedShare ?? 0) > LAB_FAILED_MOST ? (s.failedShare ?? 0) : null,
    })),
    fooled: (run?.susceptibility ?? []).filter((s) => s.sanitisedRise >= 0.7).length,
    gap: gap[gap.length - 1] ?? null,
  };
}
