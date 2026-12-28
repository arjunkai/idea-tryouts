import { ROUND_STEPS, type RoundStep } from "../domain";
import type { IdeaState, RoundState, WorldState } from "../state";
import { roundWaitsOn } from "./hud";

/**
 * How long this town's rounds really take against their estimate (the pass of 2026-12-23: 18 of 22 real
 * rounds on the owner's town ran longer than the page had said, up to 3.4 times). The estimate knows the
 * calls; it cannot know how fast this machine and these services answer. So the time shown is the
 * estimate times the middle one of the last ten rounds' own ratios. On those 22 rounds that cut the
 * usual miss from 1.4 times to 1.1. Worked out from the log each time, so nothing new is stored.
 */
const ROUNDS = 10;
/** Fewer than this says nothing yet. */
const FEWEST = 3;
/** One stuck service or one stopped tower never moves it further than this. */
const LEAST = 0.4;
const MOST = 4;

const slowest = (estimate: Record<string, { seconds: number }>): number =>
  Math.max(0, ...Object.values(estimate).map((e) => e.seconds));

/** How long a round has worked, or took: its own time without the hours the computer slept. */
export function roundWorkedMs(
  round: Pick<RoundState, "startedAt" | "finishedAt" | "sleptMs">,
  now: number,
): number {
  return Math.max(0, (round.finishedAt ?? now) - round.startedAt - (round.sleptMs ?? 0));
}

/** What to multiply an estimate's seconds by; 1 until there is something to go by. */
export function roundPace(
  state: Pick<WorldState, "roundOrder" | "rounds">,
  /** Only rounds before this one: what the page said when it started. */
  before: string | null = null,
): number {
  const at = before === null ? -1 : state.roundOrder.indexOf(before);
  const ids = at < 0 ? state.roundOrder : state.roundOrder.slice(0, at);
  const ratios: number[] = [];
  for (let i = ids.length - 1; i >= 0 && ratios.length < ROUNDS; i--) {
    const round = state.rounds[ids[i] as string];
    if (round?.status !== "finished" || round.finishedAt === null) continue;
    const said = slowest(round.estimate);
    // Practice rounds estimate no time, and take none.
    if (said <= 0) continue;
    ratios.push(roundWorkedMs(round, round.finishedAt) / 1000 / said);
  }
  return middleOf(ratios);
}

/**
 * What to multiply a tower's estimated tokens by: what its calls really took in its last ten rounds against what
 * was said, call for call, so that a round it was stopped in counts for what it did. The owner's local tower took 25 to
 * 42% more than its estimate in 13 rounds of 22, and nothing said so (2026-12-23).
 */
export function tokenPace(state: Pick<WorldState, "roundOrder" | "rounds">, towerId: string): number {
  const ratios: number[] = [];
  for (let i = state.roundOrder.length - 1; i >= 0 && ratios.length < ROUNDS; i--) {
    const round = state.rounds[state.roundOrder[i] as string];
    const said = round?.estimate[towerId];
    const used = round?.usage[towerId];
    if (round?.status !== "finished" || !said?.calls || !said.tokens || !used?.calls) continue;
    ratios.push(used.tokens / used.calls / (said.tokens / said.calls));
  }
  return middleOf(ratios);
}

/** The middle one, within reason; 1 until there are enough to go by. */
function middleOf(ratios: number[]): number {
  if (ratios.length < FEWEST) return 1;
  const sorted = ratios.sort((a, b) => a - b);
  const half = Math.floor(sorted.length / 2);
  const middle =
    sorted.length % 2 === 1
      ? (sorted[half] as number)
      : ((sorted[half - 1] as number) + (sorted[half] as number)) / 2;
  return Math.min(MOST, Math.max(LEAST, middle));
}

/** The whole round's time in seconds: towers work side by side, so the slowest one's, at this town's pace. */
export function expectedSeconds(estimate: Record<string, { seconds: number }>, pace: number): number {
  return Math.round(slowest(estimate) * pace);
}

/** A town's first practice round goes slowly on purpose, to be watched: 91 s in the download (2026-12-27). The later ones take a second. */
const FIRST_PRACTICE_SECONDS = 90;

/** What a practice round takes, which no estimate knows. "Under a minute" stood on the card before the first one. */
export function practiceSeconds(state: Pick<WorldState, "roundOrder">): number {
  return state.roundOrder.length === 0 ? FIRST_PRACTICE_SECONDS : 0;
}

/**
 * Each step's usual share of a round's time: the middle of the owner's 22 real rounds (2026-12-24). Most of a
 * round is two steps, the drafting and the vote, so "step 3 of 12" says little about how far along it is.
 */
const SHARE: Record<RoundStep, number> = {
  brief: 2,
  staffing: 3,
  draft: 36,
  duplicates: 0.5,
  critique: 3,
  revise: 10,
  sanitise: 4,
  vote: 40,
  combine: 0.25,
  reveal: 0.25,
  payout: 3,
  summary: 0.5,
};
const ALL = ROUND_STEPS.reduce((sum, step) => sum + SHARE[step], 0);
/** A step that takes longer than it usually does stops here, short of its end: only its end is the end. */
const STEP_MOST = 0.9;

/** A step's part of the whole, from 0 to 1: how wide it stands in the round's bar. */
export function stepShare(step: RoundStep): number {
  return SHARE[step] / ALL;
}

export interface RoundProgress {
  /** How far along the round is, in whole percent; never 100 while it runs. */
  percent: number;
  /** How far along the step it is on is, from 0 to 1. */
  inStep: number;
}

/** How long the step a round is on has taken, and how long it should here; both in milliseconds. */
function stepTime(
  state: Pick<WorldState, "roundOrder" | "rounds">,
  round: Pick<RoundState, "id" | "step" | "stepAt" | "estimate">,
  now: number,
): { spent: number; should: number } {
  const whole = expectedSeconds(round.estimate, roundPace(state, round.id)) * 1000;
  return {
    spent: round.stepAt === undefined ? 0 : Math.max(0, now - round.stepAt),
    should: round.step === null ? 0 : whole * stepShare(round.step),
  };
}

/** Who may grade an idea: the judges, and everybody in the round but its writer and those whose AI only writes. */
export function gradersOf(
  state: Pick<WorldState, "towers">,
  round: Pick<RoundState, "roster" | "jury" | "league" | "settings">,
  idea: Pick<IdeaState, "agentId">,
): number {
  const peers = round.roster.filter((r) => {
    const policy = state.towers[r.towerId]?.policy;
    return (
      r.agentId !== idea.agentId &&
      !(r.mock && round.league === "real") &&
      (round.settings.paidPeers || (policy !== "subscription" && policy !== "api"))
    );
  });
  return peers.length + round.jury.length;
}

/** Whether somebody's AI has stopped and the round goes on without them: they are no longer waited for. */
export const givenUp = (
  state: Pick<WorldState, "agents" | "towers">,
  who: { agentId: string; towerId: string },
): boolean =>
  state.agents[who.agentId]?.activity.state === "blocked" && state.towers[who.towerId]?.status !== "open";

/** What has come in of what this step waits for, from 0 to 1, where a page counts it: ideas written, and grades given. */
function cameIn(
  state: Pick<WorldState, "ideas" | "towers" | "agents">,
  round: Pick<RoundState, "step" | "ideaIds" | "roster" | "jury" | "league" | "settings">,
): number {
  let by = 0;
  let of = 0;
  if (round.step === "draft") {
    for (const who of round.roster) {
      const wrote = round.ideaIds.filter((id) => state.ideas[id]?.agentId === who.agentId).length;
      by += wrote;
      of += givenUp(state, who) ? wrote : Math.max(wrote, round.settings.ideasPerAgent ?? 1);
    }
    return of > 0 ? by / of : 0;
  }
  if (round.step !== "vote") return 0;
  for (const id of round.ideaIds) {
    const idea = state.ideas[id];
    if (!idea || idea.mergedInto !== null) continue;
    by += new Set(idea.grades.map((g) => g.graderId)).size;
    of += gradersOf(state, round, idea);
  }
  return of > 0 ? by / of : 0;
}

/**
 * How far along a running round is: the usual shares of the steps it is past, and of this one the time it has been on it
 * against what it should take here, or what has come in, whichever is further. By the time alone "7%" stood beside
 * "Writing, 19 of 23" where the AIs were faster than the estimate (2026-12-26). On the owner's 28 real rounds it is usually
 * 5.6 points from the truth, and by the time alone 6.0; it never went back in one of them.
 */
export function roundProgress(
  state: Pick<WorldState, "roundOrder" | "rounds" | "ideas" | "towers" | "agents">,
  round: Pick<
    RoundState,
    "id" | "status" | "step" | "stepAt" | "estimate" | "ideaIds" | "roster" | "jury" | "league" | "settings"
  >,
  now: number,
): RoundProgress {
  if (round.status !== "running") return { percent: 100, inStep: 1 };
  const step = round.step as RoundStep | null;
  if (step === null) return { percent: 0, inStep: 0 };
  const before = ROUND_STEPS.slice(0, ROUND_STEPS.indexOf(step)).reduce((sum, s) => sum + stepShare(s), 0);
  const { spent, should } = stepTime(state, round, now);
  const inStep = Math.min(STEP_MOST, Math.max(should > 0 ? spent / should : 0, cameIn(state, round)));
  return { percent: Math.min(99, Math.floor((before + stepShare(step) * inStep) * 100)), inStep };
}

/** Past this many times what it should take, and half a minute more, a step says nothing any more about the rest. */
const LATE = 1.5;
const LATE_GRACE_MS = 30_000;
/** How much the estimate still weighs against how the round has gone so far. */
const TRUST = 0.2;

/** Whether the step a round is on takes much longer than it should: somebody is slower than usual. */
export function stepIsLate(
  state: Pick<WorldState, "roundOrder" | "rounds">,
  round: Pick<RoundState, "id" | "step" | "stepAt" | "estimate">,
  now: number,
): boolean {
  const { spent, should } = stepTime(state, round, now);
  return should > 0 && spent > LATE * should + LATE_GRACE_MS;
}

/**
 * How many seconds a running round still takes: what the estimate has left, stretched by how late the round is so far. Null
 * where nobody can tell: no estimate, a step that takes far longer than it should, or everybody waiting for an AI that may
 * answer only so often. "About 2 min left" stood for eighteen minutes (2026-12-26). On the owner's 28 real rounds it is off
 * by 5 minutes on average, where the estimate alone was by 6, and it says far too little for a quarter of the time that did.
 */
export function secondsLeft(state: WorldState, round: RoundState, now: number): number | null {
  const whole = expectedSeconds(round.estimate, roundPace(state, round.id));
  if (whole <= 0 || round.status !== "running" || stepIsLate(state, round, now)) return null;
  if (roundWaitsOn(state)?.computer === false) return null;
  const done = roundProgress(state, round, now).percent / 100;
  const worked = roundWorkedMs(round, now) / 1000;
  return (whole * (1 - done) * (worked + TRUST * whole)) / ((done + TRUST) * whole);
}
