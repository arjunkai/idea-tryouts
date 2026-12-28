import { judgeSetKey } from "../evidence/integrity";
import { gradesHidden } from "../evidence/marking";
import { daysIn, OWN_TEST } from "../evidence/owntest";
import { endsTest, testById } from "../evidence/testplans";
import type { IdeaState, TestLog, WorldState } from "../state";
import { BALANCE, DAY_MS } from "./balance";

/**
 * My ideas: where an idea lives after the user
 * picks it. Groups come from events, never from drag and drop; reminders
 * come only on dates the user set; and Your calls shows past estimates
 * beside results. All of it is pure functions over the world state and, for
 * reminders, the time now.
 */

/**
 * Whether an idea's building stays when it is taken back out of the town: a finished one does, and so does one
 * whose idea has a test. The page offered to take those away as well, and nothing happened (2026-12-23).
 */
export function buildingStays(
  state: Pick<WorldState, "buildings">,
  idea: Pick<IdeaState, "buildingId" | "testLogIds">,
): boolean {
  const building = idea.buildingId ? state.buildings[idea.buildingId] : undefined;
  return building !== undefined && (building.stage === "complete" || idea.testLogIds.length > 0);
}

export const IDEA_GROUPS = ["shortlisted", "testing", "kept", "dropped", "shelved", "rejected"] as const;
export type IdeaGroup = (typeof IDEA_GROUPS)[number];

/** The most briefs that may wait in the queue. */
export const BRIEFS_MOST = 30;

/** Whether the user has accepted an idea in any way: a record, a test, an outcome, a Build, a shelf or a rejection. */
export function isMine(idea: IdeaState): boolean {
  // Unsaved, its count and its results are kept, and it is out of Saved until it is saved again (decision 577).
  if (idea.status === "none" && idea.unsaved === true) return false;
  return (
    idea.decision !== null || idea.testLogIds.length > 0 || idea.outcome !== null || idea.status !== "none"
  );
}

/**
 * The one group an idea is in. Fixed and exclusive: the user's latest word
 * wins, so an idea shelved after its outcome is shelved, and one whose
 * outcome came after it was shelved is kept or dropped.
 */
export function ideaGroup(idea: IdeaState): IdeaGroup | null {
  if (!isMine(idea)) return null;
  const setAside = idea.status === "reject" || idea.status === "shelve";
  const outcomeIsLater = idea.outcome !== null && idea.outcome.at >= (idea.statusAt ?? 0);
  if (setAside && !outcomeIsLater) return idea.status === "reject" ? "rejected" : "shelved";
  if (idea.outcome) return idea.outcome.decision === "kept" ? "kept" : "dropped";
  if (idea.testLogIds.length > 0) return "testing";
  return "shortlisted";
}

/** Days a test usually takes from its start date, from the library's cost-and-time lines. */
export const TEST_DAYS: Record<string, number> = {
  T1: 7,
  T2: 5,
  T3: 14,
  T4: 14,
  T5: 14,
  T6: 28,
  T7: 28,
  T8: 42,
  T9: 60,
};

function dayStart(iso: string): number | null {
  const ms = Date.parse(`${iso}T00:00:00Z`);
  return Number.isFinite(ms) ? ms : null;
}

/** When a calendar day (kept as midnight UTC) begins where this runs: that is when the day before is over. */
function beginsHere(day: number): number {
  const d = new Date(day);
  return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()).getTime();
}

/** When a started test is due to have a result: its start date plus the test's usual length. */
export function testDueAt(
  log: Pick<TestLog, "startDate" | "testId"> & Partial<Pick<TestLog, "whatWasDone" | "criteria">>,
): number | null {
  if (!log.startDate) return null;
  const start = dayStart(log.startDate);
  // The idea's own test says its own length, in what is done and in what counts.
  const own =
    log.testId === OWN_TEST
      ? daysIn([log.whatWasDone, ...(log.criteria ?? []).map((c) => c.label)].join(". "))
      : null;
  return start === null ? null : start + (own ?? TEST_DAYS[log.testId] ?? 14) * DAY_MS;
}

export type ReminderKind = "test_overdue" | "kill_by" | "outcome_due";

export interface Reminder {
  ideaId: string;
  kind: ReminderKind;
  dueAt: number;
  /**
   * "due": show it on the row and in the inbox. "repeat": the one repeat,
   * seven days after "Not now". "waiting": a quiet label on the row only.
   */
  show: "due" | "repeat" | "waiting";
  testLogId: string | null;
}

/** The tests that have their result. "Not enough data" settles nothing. */
function settled(state: WorldState, idea: IdeaState): TestLog[] {
  return idea.testLogIds
    .map((id) => state.tests[id])
    .filter((t): t is TestLog => t !== undefined && endsTest(t.result));
}

/** No outcome yet, or one logged before it counts: the page says to log it again then, so it is asked then. */
const outcomeAwaited = (idea: IdeaState, firstResultAt: number): boolean =>
  idea.outcome === null ||
  (!idea.outcome.counted && idea.outcome.at < firstResultAt + BALANCE.town.outcomeAfterDays * DAY_MS);

/** When the idea's newest test was planned, or 0. */
const newestTestAt = (state: WorldState, ideaId: string): number =>
  Math.max(0, ...(state.ideas[ideaId]?.testLogIds ?? []).map((id) => state.tests[id]?.barLockedAt ?? 0));

/**
 * The answer that still holds for a reminder. A test planned after it starts the asking again: what
 * was said about the last test says nothing about this one.
 */
export function reminderAnswer(
  state: WorldState,
  ideaId: string,
  kind: ReminderKind,
): WorldState["reminders"][string] | undefined {
  const answer = state.reminders[`${ideaId}|${kind}`];
  return answer && answer.at >= newestTestAt(state, ideaId) ? answer : undefined;
}

const REMINDER_KINDS: readonly ReminderKind[] = ["test_overdue", "kill_by", "outcome_due"];

/**
 * Reminders, only on due dates: a test's end date passed with no result, the
 * quit date passed with no test at its minimum sample, or an outcome due 14
 * days after a test. Each shows once, repeats once after seven days, then
 * becomes a quiet "waiting" label. "Stop asking for this idea" stops every
 * kind, until another test of the idea is planned.
 */
export function remindersFor(state: WorldState, now: number): Reminder[] {
  const out: Reminder[] = [];
  const add = (ideaId: string, kind: ReminderKind, dueAt: number, testLogId: string | null): void => {
    if (dueAt > now) return;
    const answered = reminderAnswer(state, ideaId, kind);
    let show: Reminder["show"] = "due";
    if (answered) {
      const repeatAt = answered.at + BALANCE.reminders.repeatAfterDays * DAY_MS;
      show = answered.times === 1 && now >= repeatAt ? "repeat" : "waiting";
    }
    out.push({ ideaId, kind, dueAt, show, testLogId });
  };
  for (const id of state.ideaOrder) {
    const idea = state.ideas[id] as IdeaState;
    const group = ideaGroup(idea);
    if (group === null || group === "rejected" || group === "shelved") continue;
    if (REMINDER_KINDS.some((kind) => reminderAnswer(state, id, kind)?.answer === "stop")) continue;
    const results = settled(state, idea);
    // One question for the tests that are late, the earliest: two would be the same words twice.
    const late = idea.testLogIds
      .flatMap((logId) => {
        const log = state.tests[logId];
        const due = log && log.result === null ? testDueAt(log) : null;
        return log && due !== null ? [{ due: beginsHere(due), testLogId: log.testLogId }] : [];
      })
      .sort((a, b) => a.due - b.due)[0];
    if (late) add(idea.id, "test_overdue", late.due, late.testLogId);
    // Kept or dropped settles it: a quit date after that asks nothing.
    if (idea.decision?.killBy && results.length === 0 && idea.outcome === null) {
      const due = dayStart(idea.decision.killBy);
      if (due !== null) add(idea.id, "kill_by", beginsHere(due + DAY_MS), null);
    }
    if (results.length > 0) {
      const first = Math.min(...results.map((t) => t.resultAt ?? now));
      if (outcomeAwaited(idea, first))
        add(
          idea.id,
          "outcome_due",
          first + BALANCE.town.outcomeAfterDays * DAY_MS,
          results[0]?.testLogId ?? null,
        );
    }
  }
  return out.sort((a, b) => a.dueAt - b.dueAt);
}

/**
 * The next date that matters for an idea: a test due, the quit date, or an outcome due. Null when none
 * is set. `dayOnly` marks a date made from a calendar day the user typed (a start date, a quit date):
 * it is midnight UTC of that day, so it is said in UTC, or west of Greenwich it reads a day early (the
 * audit of 2026-12-21). An idea with an outcome logged has no quit date left to pass.
 */
export function nextDueDate(
  state: WorldState,
  idea: IdeaState,
): { at: number; kind: ReminderKind; dayOnly: boolean } | null {
  const dates: Array<{ at: number; kind: ReminderKind; dayOnly: boolean }> = [];
  const results = settled(state, idea);
  for (const logId of idea.testLogIds) {
    const log = state.tests[logId];
    if (!log || log.result !== null) continue;
    const due = testDueAt(log);
    if (due !== null) dates.push({ at: due, kind: "test_overdue", dayOnly: true });
  }
  if (idea.decision?.killBy && results.length === 0 && idea.outcome === null) {
    const due = dayStart(idea.decision.killBy);
    if (due !== null) dates.push({ at: due, kind: "kill_by", dayOnly: true });
  }
  const first = Math.min(...results.map((t) => t.resultAt ?? 0));
  if (results.length > 0 && outcomeAwaited(idea, first)) {
    dates.push({ at: first + BALANCE.town.outcomeAfterDays * DAY_MS, kind: "outcome_due", dayOnly: false });
  }
  dates.sort((a, b) => a.at - b.at);
  return dates[0] ?? null;
}

export interface CallRow {
  ideaId: string;
  title: string;
  chance: number;
  result: "pass" | "fail";
  resultAt: number;
}

export interface CallBin {
  id: "under40" | "40to60" | "over60";
  n: number;
  passed: number;
  /** Under five in a bin: too few to tell. */
  tooFew: boolean;
}

/**
 * Your calls: each locked estimate against the first result that settled it.
 * "Not enough data" is left out. From ten resolved calls, three bins with
 * counts; never a Brier score.
 */
export function yourCalls(state: WorldState): { rows: CallRow[]; bins: CallBin[] | null } {
  const rows: CallRow[] = [];
  for (const id of state.ideaOrder) {
    const idea = state.ideas[id] as IdeaState;
    if (!idea.decision) continue;
    // A result in between was neither what the guess was about nor its opposite.
    const first = settled(state, idea)
      .filter((t) => t.result !== "your call")
      .sort((a, b) => (a.resultAt ?? 0) - (b.resultAt ?? 0))[0];
    if (!first || first.resultAt === null) continue;
    rows.push({
      ideaId: idea.id,
      title: idea.current.title,
      chance: idea.decision.chanceToPass,
      result: first.result as "pass" | "fail",
      resultAt: first.resultAt,
    });
  }
  rows.sort((a, b) => b.resultAt - a.resultAt);
  if (rows.length < BALANCE.calls.binsFrom) return { rows, bins: null };
  const bin = (id: CallBin["id"], inBin: (chance: number) => boolean): CallBin => {
    const mine = rows.filter((r) => inBin(r.chance));
    return {
      id,
      n: mine.length,
      passed: mine.filter((r) => r.result === "pass").length,
      tooFew: mine.length < BALANCE.calls.minPerBin,
    };
  };
  return {
    rows,
    bins: [
      bin("under40", (c) => c < 40),
      bin("40to60", (c) => c >= 40 && c <= 60),
      bin("over60", (c) => c > 60),
    ],
  };
}

/** How many ideas are being tested right now. More than five at once earns a soft note. */
export function testingNow(state: WorldState): number {
  return state.ideaOrder.filter((id) => ideaGroup(state.ideas[id] as IdeaState) === "testing").length;
}

export interface FieldOffice {
  ideaId: string;
  title: string;
  /** "testing" until an outcome is logged; then an open sign or a "closed, lesson learned" plaque. Both are good. */
  sign: "testing" | "open" | "closed";
  /** The latest test has its result: it is over, whatever is decided next. */
  resultIn: boolean;
  testName: string;
  since: number;
}

/**
 * The field-office queue: every idea with a real test logged. From level 1
 * it shows as cards on the noticeboard by the towers; once the test-site
 * plot opens, each gets a small field office there.
 */
export function fieldOffices(state: WorldState): FieldOffice[] {
  const out: FieldOffice[] = [];
  for (const id of state.ideaOrder) {
    const idea = state.ideas[id] as IdeaState;
    const logs = idea.testLogIds.map((l) => state.tests[l]).filter((t): t is TestLog => t !== undefined);
    if (logs.length === 0) continue;
    const first = logs[0] as TestLog;
    out.push({
      ideaId: idea.id,
      title: idea.current.title,
      sign: idea.outcome ? (idea.outcome.decision === "kept" ? "open" : "closed") : "testing",
      resultIn: (logs.at(-1) as TestLog).result !== null,
      testName: testById(first.testId)?.name ?? first.testId,
      since: first.barLockedAt,
    });
  }
  return out;
}

export interface MayorCard {
  /** Decisions first. */
  testedForReal: number;
  /** How many of them were tests of practice ideas. */
  testedPractice: number;
  droppedAfterTest: number;
  outcomesLogged: number;
  bestByEvidence: {
    ideaId: string;
    title: string;
    group: IdeaGroup | null;
    /** The judges whose checks the ranking rests on, and how many ideas they all checked. */
    judges: string[];
    /** The same judges by id, for a page that can name them from config. */
    judgeIds: string[];
    /** Whether Grader lab has measured every one of those judges. */
    measured: boolean;
    comparedWith: number;
  } | null;
  /** Then the town. */
  townName: string;
  level: number;
  population: number;
  foundedAt: number | null;
  seasons: number;
  ideasDrafted: number;
  /** How many of them practice ideas, in a town that has real ones too. */
  draftedPractice: number;
  /** Ideas the owner marked Build that stand in the town. */
  ideasBuilt: number;
  /** Towers the owner founded, not the ones the town started with. */
  towersFounded: number;
  longestServing: { agentId: string; name: string; rounds: number } | null;
}

/**
 * The mayor's card. It leads with what the user decided and did; no tokens,
 * calls or hours, and no praise. "Best idea by evidence" is the highest
 * screening score within the largest group of ideas checked by the same
 * judges: never a practice idea, never by office vote.
 */
export function mayorCard(state: WorldState): MayorCard {
  const ideas = state.ideaOrder.map((id) => state.ideas[id] as IdeaState);
  const real = ideas.filter(
    (i) =>
      !i.mock &&
      i.mergedInto === null &&
      // Its checks would give away a round the owner hasn't rated yet.
      !gradesHidden(state, i.roundId) &&
      i.evidence.checklist?.status === "run" &&
      i.evidence.checklist.screening !== null,
  );
  const sets = new Map<string, IdeaState[]>();
  for (const idea of real) {
    const key = judgeSetKey((idea.evidence.checklist?.judges ?? []).map((j) => j.judgeId));
    sets.set(key, [...(sets.get(key) ?? []), idea]);
  }
  const largest = [...sets.values()].sort((a, b) => b.length - a.length)[0] ?? [];
  const best = largest
    .slice()
    .sort((a, b) => (b.evidence.checklist?.screening ?? 0) - (a.evidence.checklist?.screening ?? 0))[0];
  // By rounds worked: someone hired first into a tower that has never been open has served in none.
  const worked = new Map<string, number>();
  for (const round of Object.values(state.rounds ?? {}))
    for (const { agentId } of round.roster) worked.set(agentId, (worked.get(agentId) ?? 0) + 1);
  const roundsOf = (id: string): number => worked.get(id) ?? 0;
  const serving = Object.values(state.agents)
    .filter((a) => a.active && roundsOf(a.id) > 0)
    .sort((a, b) => roundsOf(b.id) - roundsOf(a.id) || a.hiredAt - b.hiredAt || a.id.localeCompare(b.id))[0];
  return {
    testedForReal: state.town.testedIdeas.length,
    testedPractice: state.town.testedIdeas.filter((id) => state.ideas[id]?.mock === true).length,
    droppedAfterTest: ideas.filter((i) => i.outcome?.decision === "dropped").length,
    outcomesLogged: ideas.filter((i) => i.outcome !== null).length,
    // Among one or two there is no most ("Highest of 1 ideas").
    bestByEvidence:
      best && largest.length >= 3
        ? {
            ideaId: best.id,
            title: best.current.title,
            group: ideaGroup(best),
            judges: (best.evidence.checklist?.judges ?? []).map((j) => j.model),
            judgeIds: (best.evidence.checklist?.judges ?? []).map((j) => j.judgeId),
            measured: (best.evidence.checklist?.judges ?? []).every((j) => j.measured),
            comparedWith: largest.length,
          }
        : null,
    townName: state.world?.name ?? "",
    level: state.town.level,
    population: state.town.population,
    foundedAt: state.world?.createdAt ?? null,
    seasons: state.game.seasons.length,
    ideasDrafted: ideas.length,
    draftedPractice: ideas.some((i) => !i.mock) ? ideas.filter((i) => i.mock).length : 0,
    ideasBuilt: ideas.filter((i) => i.buildingId !== null && i.mergedInto === null).length,
    towersFounded: state.towerOrder.filter((id) => state.towers[id]?.custom === true).length,
    longestServing: serving
      ? {
          agentId: serving.id,
          name: serving.profile.name,
          rounds: roundsOf(serving.id),
        }
      : null,
  };
}
