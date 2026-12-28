import { ideaGroup } from "../game/myideas";
import type { IdeaState, PanelEvidence, TestLog, WorldState } from "../state";
import {
  CHECK_AGAINST,
  type ChecklistRow,
  type CheckVerdict,
  questionById,
  type RowSummary,
  summariseRows,
  verdictOf,
} from "./checklist";
import { judgeSetKey } from "./integrity";
import { OWN_TEST, ownSignal, ownTestOf } from "./owntest";
import { passReasons, quoteShown } from "./panel";
import { shareBehind } from "./stats";
import { criterionResult, SIGNAL_RANK, shareRange, testById } from "./testplans";
import {
  type ChecklistFacts,
  checklistLevel,
  DECIDE_ROWS,
  type DecideRow,
  type EvidenceLevel,
  founderFitLevel,
  headToHeadLevel,
  panelLevel,
  rarityLevel,
  realTestLevel,
  referenceLevel,
} from "./words";

/**
 * The evidence card for one idea, as plain data: one entry per Decide row,
 * each with its evidence word and the numbers behind it. No overall score.
 * The dashboard, the Markdown export and later the 3D town all render from
 * this, so they can't disagree.
 */

export interface CheckItem {
  questionId: string;
  /** What the judges hold, for or against; with no clear answer, the good one they were asked about. */
  said: string;
  trap: boolean;
  verdict: CheckVerdict;
  reason: string | null;
}

export interface ChecksView extends RowSummary {
  items: CheckItem[];
  /** Share of the other ideas in the comparable pool that this idea's pass share is ahead of, 0 to 100; null when there is no pool to compare with. */
  percentile: number | null;
  /** Ideas in the comparable pool (same brief, same judges), this one included. */
  poolSize: number;
}

export interface PanelView {
  kind: "quick" | "full";
  /** One rating per simulated customer, 1 to 5. */
  ratings: number[];
  leaned: number;
  total: number;
  /** Rank by panel mean among pool ideas with the same kind of panel, 1 = best; null with no pool. */
  rank: number | null;
  rankedAmong: number;
  quotes: PanelEvidence["quotes"];
  /** Up to three different reasons simulated customers gave for passing, lowest rated first (decision 266). */
  passReasons: Array<{ who: string; said: string }>;
  /** The judges that played the customers: an id to name each by, and its model. */
  judges: Array<{ judgeId: string; model: string }>;
  families: number;
  embedder: string;
}

export interface TestView {
  testLogId: string;
  testId: string;
  name: string;
  signal: string;
  result: TestLog["result"];
  startDate: string | null;
  criteria: Array<{
    label: string;
    count: number | null;
    sample: number | null;
    minSample: number;
    bar: number;
    kind: string;
    result: string;
    /** Where the true share could be (95%), 0 to 1; null for sums of money or before the numbers are in. */
    range: { low: number; high: number } | null;
  }>;
  knownToFounder: number;
  weak: boolean;
}

export interface CardRow {
  row: DecideRow;
  level: EvidenceLevel;
  checks?: ChecksView;
  panel?: PanelView;
  rarity?: { percentile: number | null; clusterSize: number; poolSize: number; alreadyExists: boolean };
  reference?: {
    corpusSize: number;
    alreadyExists: boolean;
    cases: Array<{
      source: string;
      title: string;
      summary: string;
      outcome: string;
      success: boolean | null;
      similarity: number;
      date: string | null;
    }>;
  };
  tests?: TestView[];
  headToHead?: HeadToHeadView;
}

export interface HeadToHeadView {
  /**
   * False while the judge is unmeasured: the tournament ran, but the page gets no rank, group
   * or win share to draw. Practice ideas show theirs, under the "Practice judges" label.
   */
  shown: boolean;
  /** The judges: an id to name each by, and its model. */
  judges: Array<{ judgeId: string; model: string }>;
  /** Ideas in the tournament, this one included. */
  fieldSize: number;
  /** Comparisons this idea took part in; each was asked in both orders. */
  compared: number;
  /** Pairs answered of those the tournament set out to ask, when it was cut short; else null. */
  cutShort: { pairs: number; planned: number } | null;
  winShare: number | null;
  /** 1 is the top group. Ideas in one group could not be told apart. */
  group: number | null;
  groups: number | null;
  /** The other ideas in this idea's group. */
  tiedWith: Array<{ ideaId: string; title: string }>;
  source: "shortlist" | "top_screening" | "round";
  at: number;
}

export interface EvidenceCard {
  ideaId: string;
  rows: CardRow[];
  /** The checklist judges, with whether the Grader lab has measured each. */
  judges: Array<{ judgeId: string; model: string; family: string; measured: boolean }>;
  judgesMeasured: boolean;
  profile: string | null;
  /** Practice judges on a practice idea: for learning the card, not evidence. */
  practice: boolean;
  /** No stage has reported yet. */
  empty: boolean;
}

const CHECK_ROWS: ChecklistRow[] = ["problemCustomer", "solution", "business", "feasibility", "founderFit"];

function passShare(summary: RowSummary): number | null {
  return summary.answered === 0 ? null : summary.passes / summary.answered;
}

/** The pool an idea is compared in: the same brief, real ideas only, not merged. Practice ideas have none. */
export function poolOf(state: WorldState, idea: IdeaState): IdeaState[] {
  if (idea.mock) return [];
  return state.ideaOrder
    .map((id) => state.ideas[id] as IdeaState)
    .filter((i) => i.briefId === idea.briefId && !i.mock && i.mergedInto === null);
}

/** The minimum pool before a percentile says anything. */
export const MIN_POOL = 5;

export function buildEvidenceCard(state: WorldState, idea: IdeaState): EvidenceCard {
  const ev = idea.evidence;
  const checklist = ev.checklist;
  const practice = idea.mock;
  const ran = checklist?.status === "run";
  const pool = poolOf(state, idea);
  // Ranked only against ideas judged by the same set of judges.
  const setKey = ran ? judgeSetKey(checklist.judges.map((j) => j.judgeId)) : "none";
  const peers = pool.filter(
    (i) =>
      i.evidence.checklist?.status === "run" &&
      judgeSetKey(i.evidence.checklist.judges.map((j) => j.judgeId)) === setKey,
  );
  const summaries = ran ? summariseRows(checklist.answers) : null;
  const founderSummaries = ev.founderFit?.status === "run" ? summariseRows(ev.founderFit.answers) : null;

  // A stage's own facts: founder fit runs with its own judges (only those that may see a private
  // profile), so it never borrows the checklist's (decision 328).
  const factsOf = (source: typeof checklist, answered: number): ChecklistFacts => {
    const done = source?.status === "run";
    return {
      ran: done,
      notRunReason:
        source?.reason === "no_independent_judge" || source?.reason === "private_no_local_judge"
          ? source.reason
          : source?.reason === "practice_only"
            ? "practice_only"
            : "not_run",
      judgeFamilies: done ? new Set(source.judges.map((j) => j.family)).size : 0,
      judgesMeasured: done && source.judges.every((j) => j.measured),
      singleSample: done ? source.singleSample : false,
      answered,
    };
  };
  const facts = (answered: number): ChecklistFacts => factsOf(checklist, answered);

  const checksFor = (row: ChecklistRow): ChecksView | undefined => {
    const source = row === "founderFit" ? ev.founderFit : checklist;
    const summary = row === "founderFit" ? founderSummaries?.[row] : summaries?.[row];
    if (source?.status !== "run" || !summary) return undefined;
    const items: CheckItem[] = source.answers
      .map((answer) => ({ answer, question: questionById(answer.questionId) }))
      .filter((x) => x.question?.row === row)
      .map(({ answer, question }) => ({
        questionId: answer.questionId,
        said:
          (verdictOf(question ?? { trap: false }, answer.p) === "fail"
            ? CHECK_AGAINST[answer.questionId]
            : null) ??
          question?.short ??
          answer.questionId,
        trap: question?.trap ?? false,
        verdict: verdictOf(question ?? { trap: false }, answer.p),
        reason: ev.reasons[answer.questionId] ?? null,
      }));
    const mine = passShare(summary);
    const shares =
      row === "founderFit"
        ? []
        : peers.flatMap((i) => {
            const share = passShare(summariseRows(i.evidence.checklist?.answers ?? [])[row]);
            return share === null ? [] : [{ id: i.id, share }];
          });
    const others = shares.filter((s) => s.id !== idea.id).map((s) => s.share);
    return {
      ...summary,
      items,
      percentile: mine !== null && shares.length >= MIN_POOL ? shareBehind(mine, others) : null,
      poolSize: shares.length,
    };
  };

  const practiceLevel: EvidenceLevel = { word: "none", reasons: ["practice_only"] };
  const rows: CardRow[] = DECIDE_ROWS.map((row): CardRow => {
    if ((CHECK_ROWS as string[]).includes(row)) {
      const checks = checksFor(row as ChecklistRow);
      if (row === "founderFit") {
        const level = founderFitLevel({
          hasProfile: state.founderProfile !== null,
          checklist: factsOf(ev.founderFit, checks?.answered ?? 0),
        });
        return { row, level: practice && checks ? practiceLevel : level, checks };
      }
      const level = checklistLevel(facts(checks?.answered ?? 0));
      return { row, level: practice && ran ? practiceLevel : level, checks };
    }
    if (row === "demand") {
      const panel = ev.fullPanel?.status === "run" ? ev.fullPanel : ev.quickPanel;
      const selfTest =
        panel?.selfTest === "passed" || (practice && panel?.selfTest === "shape_only")
          ? "passed"
          : panel?.selfTest === "failed"
            ? "failed"
            : panel
              ? "not_run"
              : "passed";
      const level = panelLevel({
        ran: panel?.status === "run",
        notRunReason:
          panel?.reason === "no_independent_judge" ||
          panel?.reason === "private_no_local_judge" ||
          panel?.reason === "panel_not_in_top"
            ? panel.reason
            : "not_run",
        selfTest,
        quickOnly: panel?.kind === "quick",
        families: panel ? new Set(panel.judges.map((j) => j.family)).size : 0,
      });
      if (panel?.status !== "run" || selfTest !== "passed") return { row, level };
      const same = pool.filter((i) => {
        const p = i.evidence.fullPanel?.status === "run" ? i.evidence.fullPanel : i.evidence.quickPanel;
        return p?.status === "run" && p.kind === panel.kind && p.mean !== null;
      });
      const means = same.map((i) => {
        const p = i.evidence.fullPanel?.status === "run" ? i.evidence.fullPanel : i.evidence.quickPanel;
        return p?.mean ?? 0;
      });
      const rank =
        panel.mean !== null && same.length >= 2
          ? 1 + means.filter((m) => m > (panel.mean as number) + 1e-9).length
          : null;
      return {
        row,
        level: practice ? practiceLevel : level,
        panel: {
          kind: panel.kind,
          ratings: panel.personas.map((p) => p.rating),
          leaned: panel.leaned,
          total: panel.personas.length,
          rank,
          rankedAmong: same.length,
          quotes: {
            keen: panel.quotes.keen === null ? null : quoteShown(panel.quotes.keen),
            neutral: panel.quotes.neutral === null ? null : quoteShown(panel.quotes.neutral),
            negative: panel.quotes.negative === null ? null : quoteShown(panel.quotes.negative),
          },
          passReasons: passReasons(panel.personas).map((p) => ({ who: p.who, said: quoteShown(p.said) })),
          judges: panel.judges.map((j) => ({ judgeId: j.judgeId, model: j.model })),
          families: new Set(panel.judges.map((j) => j.family)).size,
          embedder: panel.embedder,
        },
      };
    }
    if (row === "originality") {
      const rarity = ev.rarity;
      const level = rarityLevel({ ran: rarity !== null, poolSize: rarity?.poolSize ?? 0, practice });
      if (!rarity) return { row, level };
      const scored = pool.flatMap((i) =>
        i.evidence.rarity ? [{ id: i.id, rarity: i.evidence.rarity.rarity }] : [],
      );
      const others = scored.filter((s) => s.id !== idea.id).map((s) => s.rarity);
      return {
        row,
        level,
        rarity: {
          percentile: !practice && scored.length >= MIN_POOL ? shareBehind(rarity.rarity, others) : null,
          clusterSize: rarity.clusterSize,
          poolSize: rarity.poolSize,
          alreadyExists: ev.reference?.alreadyExists === true,
        },
      };
    }
    if (row === "referenceCases") {
      const reference = ev.reference;
      const level = referenceLevel({
        corpusSize: reference?.corpusSize ?? 0,
        found: reference?.cases.length ?? 0,
      });
      if (!reference || reference.cases.length === 0) return { row, level };
      return {
        row,
        level: practice ? practiceLevel : level,
        reference: {
          corpusSize: reference.corpusSize,
          alreadyExists: reference.alreadyExists,
          cases: reference.cases,
        },
      };
    }
    if (row === "headToHead") {
      // The shortlist's or the brief's tournament first; else the idea's whole round (decision 273).
      const h = ev.headToHead ?? ev.headToHeadRound;
      const ranRow = h?.status === "run";
      const level = headToHeadLevel({
        ran: ranRow,
        judgeMeasured: h?.measured === true,
        notRunReason:
          h?.reason === "no_independent_judge" || h?.reason === "private_no_local_judge"
            ? h.reason
            : "not_run",
        practice,
      });
      if (!h || !ranRow) return { row, level };
      // An unmeasured judge's result is never handed to a page as a rank.
      const shown = h.measured || practice;
      return {
        row,
        level,
        headToHead: {
          shown,
          judges: h.judges.map((j) => ({ judgeId: j.judgeId, model: j.model })),
          fieldSize: h.field.length,
          compared: h.compared,
          cutShort: h.pairs < h.planned ? { pairs: h.pairs, planned: h.planned } : null,
          winShare: shown ? h.winShare : null,
          group: shown ? h.group : null,
          groups: shown ? h.groups : null,
          tiedWith: shown
            ? h.tiedWith.map((id) => ({ ideaId: id, title: state.ideas[id]?.current.title ?? id }))
            : [],
          source: h.source,
          at: h.at,
        },
      };
    }
    // Real tests: the only source of "strong".
    const tests: TestView[] = idea.testLogIds
      .map((id) => state.tests[id])
      .filter((t): t is TestLog => t !== undefined)
      .map((log) => {
        const test = testById(log.testId);
        return {
          testLogId: log.testLogId,
          testId: log.testId,
          name: test?.name ?? log.testId,
          signal:
            log.testId === OWN_TEST
              ? ownSignal(ownTestOf(idea.current)?.asks)
              : (test?.signal ?? "conversation"),
          result: log.result,
          startDate: log.startDate,
          criteria: log.criteria.map((c) => ({
            label: c.label,
            count: c.count,
            sample: c.sample,
            minSample: c.minSample,
            bar: c.bar,
            kind: c.kind,
            result: criterionResult(c),
            range:
              test?.money || c.count === null || c.sample === null ? null : shareRange(c.count, c.sample),
          })),
          knownToFounder: log.knownToFounder,
          weak: test?.weak ?? false,
        };
      })
      .sort(
        (a, b) =>
          (SIGNAL_RANK[a.signal as keyof typeof SIGNAL_RANK] ?? 9) -
          (SIGNAL_RANK[b.signal as keyof typeof SIGNAL_RANK] ?? 9),
      );
    const logged = tests.filter((t) => t.result !== null);
    const settled = logged.filter((t) => t.result === "pass" || t.result === "fail");
    return {
      row,
      level: realTestLevel({
        logged: logged.length,
        reachedMinimum: settled.length,
        acted: settled.filter((t) => t.signal !== "conversation").length,
        passed: settled.filter((t) => t.result === "pass").length,
      }),
      tests: tests.length > 0 ? tests : undefined,
    };
  });

  return {
    ideaId: idea.id,
    rows,
    judges: ran
      ? checklist.judges.map((j) => ({
          judgeId: j.judgeId,
          model: j.model,
          family: j.family,
          measured: j.measured,
        }))
      : [],
    judgesMeasured: ran && checklist.judges.every((j) => j.measured),
    profile: checklist?.profile ?? null,
    practice,
    empty:
      checklist === null &&
      ev.rarity === null &&
      ev.quickPanel === null &&
      ev.reference === null &&
      ev.headToHead === null &&
      ev.headToHeadRound === null,
  };
}

/**
 * Whether an idea's checks or its customer panel have never run: not asked yet, or tried while no judge
 * was free. "Tried with no judge" counted as done, so checks an outage cut off never came back (the
 * playtest of 2026-12-22). A panel left out on purpose (not in the top) is not missing, nor is one that
 * waits for its self-test: running the checks again can't fill either.
 */
export function evidenceMissing(state: Pick<WorldState, "lab">, idea: IdeaState): boolean {
  if (!idea.neutral || idea.mergedInto !== null) return false;
  const { checklist, quickPanel, fullPanel } = idea.evidence;
  if (checklist?.status !== "run") return true;
  return quickPanel?.status !== "run" && fullPanel?.status !== "run" && !panelWaits(state, idea);
}

/** The self-test that lets the customer panel answer for an idea; the practice one runs by itself. */
export const panelTestKey = (practice: boolean): string =>
  practice ? "mock-hash|practice" : "embeddinggemma|local";

/** No customer panel runs on a real idea until its self-test has passed in the Grader lab. */
function panelWaits(state: Pick<WorldState, "lab">, idea: IdeaState): boolean {
  return !idea.mock && state.lab.selfTests[panelTestKey(false)]?.level !== "passed";
}

/** Whether its checks were tried and no judge was free, rather than never asked for. */
export function noJudgeWasFree(idea: IdeaState): boolean {
  const { checklist, quickPanel } = idea.evidence;
  return [checklist, quickPanel].some(
    (e) =>
      e?.status === "not_run" &&
      (e.reason === "no_independent_judge" || e.reason === "private_no_local_judge"),
  );
}

/**
 * The ideas still being decided on: saved, in the town or in a test, the last one saved first. One
 * meaning on every page (the playtest of 2026-12-22 counted 23, 15 and 8 on three): what My ideas
 * lists under Shortlisted and Testing is what Decide offers to compare.
 */
export const shortlistedIdeas = (state: WorldState): IdeaState[] => inGroups(state, DECIDING);
/** Everything on Saved: those, and the ones kept or dropped after their test. */
export const savedIdeas = (state: WorldState): IdeaState[] => inGroups(state, SAVED_GROUPS);

function inGroups(state: WorldState, groups: readonly string[]): IdeaState[] {
  return state.ideaOrder
    .map((id) => state.ideas[id] as IdeaState)
    .filter((i) => i.mergedInto === null && groups.includes(ideaGroup(i) ?? ""))
    .sort((a, b) => savedAt(b) - savedAt(a));
}

/** When the owner last did something with an idea: saved it, or wrote its record. */
const savedAt = (i: IdeaState): number => Math.max(i.statusAt ?? 0, i.decision?.recordedAt ?? 0);

const DECIDING: readonly string[] = ["shortlisted", "testing"];
export const SAVED_GROUPS: readonly string[] = [...DECIDING, "kept", "dropped"];

export const DECIDE_MAX = 5;
