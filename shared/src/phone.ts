import type { RoundStep } from "./domain";
import { countedByHand, tallyOf, testOpen } from "./evidence/counting";
import { gradesHidden, ideasToMark } from "./evidence/marking";
import { ownerMark } from "./evidence/standing";
import { testById } from "./evidence/testplans";
import { nextOwnTestId, tryoutOf } from "./evidence/tryout";
import { roundStatus } from "./game/hud";
import { ideaGroup } from "./game/myideas";
import { roundProgress, secondsLeft } from "./game/pace";
import type { IdeaState, WorldState } from "./state";
import { cleanEnd, ruleWords, shortName } from "./textends";

/**
 * What the owner's phone may see of the town, and nothing else (research 101). The world itself never goes
 * there: every field is named here, one by one, so a new part of the state reaches a phone only when
 * somebody writes it into this file. No letter, rank, score, award or critique, no call, setting, key or
 * profile.
 */

export interface PhoneRound {
  id: string;
  number: number;
  step: RoundStep | null;
  /** How far it is, as Rounds says it. */
  percent: number;
  practice: boolean;
  /** Whole minutes left at this town's own pace; 0 when it has run past it; null when nothing is known. */
  minutesLeft: number | null;
}

export interface PhoneIdea {
  id: string;
  title: string;
  oneLiner: string;
  problem: string | null;
  whoFor: string;
  howItWorks: string;
  firstTest: string;
  round: number;
  practice: boolean;
  private: boolean;
  /** Its round keeps its grades back until every idea is rated. */
  waits: boolean;
}

export interface PhoneCondition {
  label: string;
  bar: number;
  of: number;
  /** Fewer than this many and it is dropped; null where everything under the bar is. */
  below: number | null;
  yes: number;
  no: number;
}

export interface PhoneTest {
  testLogId: string;
  idea: string;
  name: string;
  /** What the owner does, and when to build it and when to drop it, in the words of the computer's page. */
  words: { what: string; buildIf: string; dropIf: string };
  /** The first answer starts it, as on the computer: nobody has been asked, and nothing is locked yet. */
  starts: boolean;
  /** Nobody is counted before it, as no result is taken (decision 523). */
  startDate: string | null;
  /** When its pass bar was set: the day it was planned, not the day it starts. */
  barLockedAt: number;
  /** Any one condition is enough, or all are needed. */
  combine: "all" | "any";
  /** Null for a test a web page counts: its numbers are typed on the computer. */
  conditions: PhoneCondition[] | null;
}

export interface PhoneView {
  round: PhoneRound | null;
  /** Several rounds in a row are on: Stop ends the run too. */
  running: boolean;
  last: { number: number; ideas: number } | null;
  ideas: PhoneIdea[];
  /** How many there are to read in all: `ideas` holds the first of them. */
  unread: number;
  tests: PhoneTest[];
  /** Notes waiting on New round. */
  notes: number;
}

/** The most ideas sent at once: more than anyone reads in one go. */
export const PHONE_IDEAS_MOST = 30;
/** The most rounds sent at once. */
const PHONE_ROUNDS = 3;
/** The most answers one test keeps from the phone. */
export const PHONE_COUNTS_MOST = 1000;

function phoneIdea(state: WorldState, idea: IdeaState): PhoneIdea {
  const round = state.rounds[idea.roundId];
  return {
    id: idea.id,
    title: shortName(idea.current.title),
    oneLiner: idea.current.oneLiner,
    problem: idea.current.problem ?? null,
    whoFor: idea.current.whoFor,
    howItWorks: idea.current.howItWorks,
    firstTest: idea.current.firstTest,
    round: round?.number ?? 0,
    practice: idea.mock,
    private: round?.private === true,
    waits: gradesHidden(state, idea.roundId),
  };
}

/** The ideas the owner has not rated, newest round first, in the order they were written: never by grade. */
function unread(state: WorldState): { first: IdeaState[]; all: number } {
  const finished = state.roundOrder
    .map((id) => state.rounds[id])
    .filter((r) => r?.status === "finished")
    .reverse();
  const real = finished.filter((r) => r?.league === "real");
  const rounds = (real.length > 0 ? real : finished)
    .map((round) => (round ? ideasToMark(state, round).filter((idea) => ownerMark(idea) === 0) : []))
    .filter((ideas) => ideas.length > 0);
  // Marking a round's last idea brings the next older round in, so every round counts towards the sum.
  return {
    first: rounds.slice(0, PHONE_ROUNDS).flat().slice(0, PHONE_IDEAS_MOST),
    all: rounds.flat().length,
  };
}

/**
 * Every saved idea that can be counted on: the test that runs, one whose numbers are set and whose first answer will
 * start it, and one that ended today, with its result, while the last answer can still be taken back.
 */
function phoneTests(state: WorldState, isToday: (at: number) => boolean): PhoneTest[] {
  const saved = state.ideaOrder
    .map((id) => state.ideas[id])
    .filter((idea) => idea && ["shortlisted", "testing"].includes(ideaGroup(idea) ?? ""));
  return saved.flatMap((idea): PhoneTest[] => {
    if (!idea) return [];
    const t = tryoutOf(state, idea);
    const { plan, log } = t;
    if (!plan) return [];
    const about = {
      idea: shortName(idea.current.title),
      words: {
        what: cleanEnd(plan.what),
        buildIf: plan.buildIf ? ruleWords(plan.buildIf) : "",
        dropIf: plan.dropIf ? ruleWords(plan.dropIf) : "",
      },
      starts: log === null,
    };
    if (log === null) {
      if (plan.yes === null || plan.of === null) return [];
      return [
        {
          ...about,
          testLogId: nextOwnTestId(idea),
          name: testById("OWN")?.name ?? "",
          startDate: null,
          barLockedAt: 0,
          combine: "all",
          conditions: [
            { label: plan.countsAs, bar: plan.yes, of: plan.of, below: plan.below, yes: 0, no: 0 },
          ],
        },
      ];
    }
    const test = testById(log.testId);
    // With its result it stands there for the day of it, where the last answer can be undone.
    const undoable = t.byHand && log.resultAt !== null && isToday(log.resultAt);
    if (!test || (!undoable && !testOpen(log))) return [];
    return [
      {
        ...about,
        testLogId: log.testLogId,
        name: test.name,
        startDate: log.startDate,
        barLockedAt: log.barLockedAt,
        combine: log.combine,
        conditions: countedByHand(test)
          ? log.criteria.map((c, i) => ({
              label: c.label,
              bar: c.bar,
              of: c.minSample,
              below: i === 0 ? plan.below : null,
              ...tallyOf(log, i),
            }))
          : null,
      },
    ];
  });
}

export function phoneView(
  state: WorldState,
  now: number,
  /** Whether a moment was today, where the app runs. */
  isToday: (at: number) => boolean = () => false,
): PhoneView {
  const status = roundStatus(state);
  const round = state.currentRoundId ? state.rounds[state.currentRoundId] : undefined;
  const on = status.kind === "round" && round?.status === "running" ? round : undefined;
  const left = on ? secondsLeft(state, on, now) : null;
  const percent = on ? roundProgress(state, on, now).percent : 0;
  const last = [...state.roundOrder].reverse().find((id) => state.rounds[id]?.status === "finished");
  const lastRound = last ? state.rounds[last] : undefined;
  const ideas = unread(state);
  return {
    round:
      on && status.kind === "round"
        ? {
            id: on.id,
            number: on.number,
            step: on.step,
            percent,
            practice: status.practice,
            minutesLeft: left === null ? null : Math.ceil(left / 60),
          }
        : null,
    running: state.autoplay.on,
    last: lastRound ? { number: lastRound.number, ideas: ideasToMark(state, lastRound).length } : null,
    ideas: ideas.first.map((idea) => phoneIdea(state, idea)),
    unread: ideas.all,
    tests: phoneTests(state, isToday),
    notes: state.phoneNotes?.length ?? 0,
  };
}
