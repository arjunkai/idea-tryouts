import {
  givenUp,
  gradersOf,
  type IdeaState,
  ROUND_STEPS,
  type RoundState,
  type RoundStep,
  type WorldState,
} from "@agent-city/shared";
import { S } from "./strings";

/**
 * A running round as one list that never moves: a row for
 * each idea somebody will write, from the round's first second to its last, in the round's own order of people. Only the
 * words in a row change: who is writing it, then the idea, and at its end how far it is.
 */
export interface RunRow {
  key: string;
  agentId: string;
  towerId: string;
  idea: IdeaState | null;
  says: string;
  /** Somebody is at it this moment. */
  now: boolean;
  /** How many have graded it, and how many will: once the grading has begun. */
  graders: [number, number] | null;
}

const at = (step: RoundStep): number => ROUND_STEPS.indexOf(step);
/** How far the round is. One that has finished is past all of them: what its rows said last stays while it is looked at. */
const stepOf = (round: RoundState): number =>
  round.status === "finished" ? ROUND_STEPS.length : at((round.step as RoundStep | null) ?? "brief");

/** How many ideas each person writes in this round: the setting, or two on the practice AI in a hackathon. */
function ideasEach(state: WorldState, round: RoundState, towerId: string): number {
  const story = state.game.story.current;
  const doubled =
    story?.eventId === "hackathon" && story.roundId === round.id && state.towers[towerId]?.policy === "mock";
  return doubled ? 2 : (round.settings.ideasPerAgent ?? 1);
}

function ofIdea(state: WorldState, round: RoundState, idea: IdeaState): string {
  if (idea.mergedInto !== null) return S.body.runSame;
  const step = stepOf(round);
  const written = idea.revision ? S.body.runImproved : S.body.runWritten;
  if (step < at("critique")) return S.body.runWritten;
  if (step <= at("revise"))
    return idea.revision || round.settings.critics === 0 ? written : S.body.runImproving;
  if (step < at("vote")) return written;
  const by = new Set(idea.grades.map((g) => g.graderId)).size;
  const of = gradersOf(state, round, idea);
  if (step > at("vote")) return by > 0 ? S.body.runGraded : S.labels.notGraded;
  if (by === 0) return written;
  return by < of ? S.body.runGradedBy(by, of) : S.body.runGraded;
}

/** How far the grading of one idea is; null before it, and for one that was the same as another. */
function gradersAt(state: WorldState, round: RoundState, idea: IdeaState): [number, number] | null {
  if (idea.mergedInto !== null || stepOf(round) < at("vote")) return null;
  const by = new Set(idea.grades.map((g) => g.graderId)).size;
  return [by, Math.max(by, gradersOf(state, round, idea))];
}

export function runRows(state: WorldState, round: RoundState): RunRow[] {
  const step = stepOf(round);
  const wrote = new Map<string, IdeaState[]>();
  for (const id of round.ideaIds) {
    const idea = state.ideas[id];
    if (idea) wrote.set(idea.agentId, [...(wrote.get(idea.agentId) ?? []), idea]);
  }
  return round.roster.flatMap(({ agentId, towerId }) => {
    const ideas = wrote.get(agentId) ?? [];
    const doing = state.agents[agentId]?.activity.state ?? "idle";
    const stopped = givenUp(state, { agentId, towerId });
    return Array.from(
      { length: Math.max(ideasEach(state, round, towerId), ideas.length) },
      (_, k): RunRow => {
        const idea = ideas[k] ?? null;
        const row = { key: `${agentId}-${k}`, agentId, towerId, idea, graders: null };
        if (idea)
          return {
            ...row,
            says: ofIdea(state, round, idea),
            now: false,
            graders: gradersAt(state, round, idea),
          };
        if (step > at("draft")) return { ...row, says: S.body.runNothing, now: false };
        if (stopped) return { ...row, says: S.body.runNoAnswer, now: false };
        // Their first idea before their second.
        const now =
          step === at("draft") && k === ideas.length && !["idle", "waiting", "done"].includes(doing);
        return { ...row, says: now ? S.body.phaseWriting : S.body.runWaits, now };
      },
    );
  });
}
