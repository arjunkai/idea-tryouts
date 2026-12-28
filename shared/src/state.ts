import { type IdeaFocus, NO_IDEA_FOCUS } from "./content/focus";
import type {
  ActivityState,
  AgentProfile,
  CallPurpose,
  DataUse,
  IdeaStatus,
  LimitKind,
  ModelFamily,
  PolicyKind,
  RoundStep,
  SkipCode,
  TokenUsage,
  TowerStatus,
  WaitReason,
} from "./domain";
import { pizzasFor, totalTokens } from "./domain";
import type {
  AppEvent,
  IdeaScorePayload,
  JuryEntry,
  PayloadOf,
  PlotKind,
  RosterEntry,
  RoundSummary,
} from "./events";
import { HEAD_TO_HEAD_VERSION, pairBudget } from "./evidence/headtohead";
import { marksMade, nobodyGraded, showGradesIfMarked } from "./evidence/marking";
import type { OwnerRanking } from "./evidence/ranking";
import { type OwnerPick, PICKS_KEPT, pickKey } from "./evidence/ranking";
import { ownerMark } from "./evidence/standing";
import type { TestResult } from "./evidence/testplans";
import { resultAsSet } from "./evidence/tryout";
import { type FeedItem, feedFor, letGo, seasonOver } from "./feed";
import { BALANCE } from "./game/balance";
import type { MoodEffect } from "./game/mood";
import type { Lesson } from "./game/notebook";
import { applyGameEvent, emptyGame, type GameState } from "./game/reduce";
import { type BuildingState, emptyTown, type TownState } from "./game/town";
import {
  addDimMoments,
  addRegressionPoint,
  type Dimension,
  type DimMoments,
  EMPTY_FAVOURITISM,
  EMPTY_REGRESSION,
  emptyDimMoments,
  type FavouritismSums,
  type Letter,
  letterToPoints,
  type RegressionSums,
  type RubricPhrasing,
} from "./grades";
import type { IdeaFields } from "./idea";
import { asPractice } from "./practice-name";
import { CLAUDE_PAYS, claudePaysBy, type RoundSettings } from "./settings";

/**
 * World state, derived from events and nothing else.
 *
 * `applyEvent` is the single reducer. It is deterministic and does no I/O,
 * but it updates the state object in place: copying every idea on every
 * event would be wasteful, and both the server and the client own their
 * state object outright. `reduceEvents` builds a fresh state from a log, and
 * that is what the replay test compares with the live state.
 */

export interface ActivityInfo {
  state: ActivityState;
  step: RoundStep | null;
  label: string;
  callId: string | null;
  /** Timestamp of the event that set it. */
  since: number;
}

export interface TowerTotals {
  calls: number;
  cachedCalls: number;
  failedCalls: number;
  tokens: number;
  pizzas: number;
  costUsd: number;
  equivCostUsd: number;
}

export interface TowerState {
  id: string;
  name: string;
  providerId: string;
  family: ModelFamily;
  policy: PolicyKind;
  dataUse: DataUse;
  colour: string;
  shape: string;
  blurb: string;
  opened: boolean;
  status: TowerStatus;
  statusReason: string;
  backAt: number | null;
  statusSince: number;
  agentIds: string[];
  totals: TowerTotals;
  limitHit: { kind: LimitKind; message: string; resetsAt: number | null; at: number } | null;
  /**
   * Each model's last outcomes in rounds, newest last (decision 356): whether it answered, ran out
   * of time, or failed at the provider. Limits and refusals by the app's own gate are not the
   * model's doing and are left out. Read by `failingModel`.
   */
  modelOutcomes?: Record<string, { outcomes: ModelOutcome[]; last: number; lastRound: string }>;
  /** Founded by the user, on top of the towers in config. */
  custom: boolean;
  /** Closed by the user: kept here for its name on old ideas and calls, and out of `towerOrder`. */
  closed?: boolean;
  /** A user-founded tower's model. Null for towers from config. */
  model: string | null;
  /** Set only in a town that played for coins: a building site that `Game.prepare` opens. */
  opensAfterRound: number | null;
  floors: number;
  upgrades: string[];
  /** One price per finished season, starting at 100. */
  sharePrice: number[];
  /** Output tokens and milliseconds over this tower's real calls: its measured speed. */
  speed: { tokens: number; ms: number };
  lastActivityAt: number;
}

export interface Plot {
  plotId: string;
  kind: PlotKind;
  ownerId: string | null;
  x: number;
  y: number;
  w: number;
  h: number;
  entrance: { x: number; y: number };
}

/** A raise an agent has asked for and the user hasn't answered. */
export interface PendingRaise {
  amount: number;
  reason: string;
  round: number;
}

/** An agent with an offer elsewhere, or about to resign, waiting for the user's answer. */
export interface PendingNotice {
  kind: "resignation" | "poached";
  rivalTowerId: string | null;
  counterOffer: number;
  line: string;
  round: number;
}

export interface AgentState {
  id: string;
  towerId: string;
  profile: AgentProfile;
  /** The level the agent was hired at; XP thresholds count up from here. */
  startLevel: number;
  level: number;
  /** Total XP earned since hiring. */
  xp: number;
  /** The sum of the mood effects in force now. Moves game numbers only, never a prompt. */
  mood: number;
  moodEffects: MoodEffect[];
  activity: ActivityInfo;
  awards: Array<{ award: string; kind: "headline" | "silly" | "season"; roundId: string | null }>;
  ideasDrafted: number;
  tokens: number;
  /** False once fired or gone. Their ideas and history stay. */
  active: boolean;
  leftAt: number | null;
  notebook: Lesson[];
  notebookSeq: number;
  /** Pizza boxes delivered to this agent's desk. */
  pizzas: number;
  roundsInARow: number;
  lastRoundWorked: number;
  /** Office-vote scores of the agent's last few ideas, with the round each came from. */
  /** The level they stood at when the owner moved them back a title: it doesn't come back by itself before the next one. */
  movedBackAt?: number;
  recentScores: Array<{ round: number; score: number }>;
  seasonXp: number;
  hiredRound: number;
  hiredAt: number;
  /** Open only in a town from before decision 496; `Game.prepare` ends both. */
  pendingRaise: PendingRaise | null;
  notice: PendingNotice | null;
  /** What happened to them. `level`: it tells how a round went, so it waits for the owner's answers as its grades do. */
  history: Array<{ ts: number; round: number; text: string; kind?: "level" }>;
}

export const AGENT_HISTORY_KEPT = 40;
export const RECENT_SCORES_KEPT = 6;

export interface JudgeState {
  id: string;
  name: string;
  towerId: string;
  family: ModelFamily;
  model: string;
  activity: ActivityInfo;
}

export interface Critique {
  criticId: string;
  criticTowerId: string | null;
  lens: string;
  objection: string;
  fix: string;
  keep: string;
}

export interface IdeaGrade {
  graderId: string;
  graderKind: "peer" | "jury";
  graderFamily: ModelFamily;
  phrasing: RubricPhrasing;
  grades: Record<Dimension, { reason: string; letter: Letter }>;
  sameFamily: boolean;
}

export type ChecklistEvidence = Omit<PayloadOf<"evidence.checklist_answered">, "ideaId"> & { at: number };
export type PanelEvidence = Omit<PayloadOf<"evidence.panel_scored">, "ideaId"> & { at: number };
export type RarityEvidence = Omit<PayloadOf<"evidence.rarity_scored">, "ideaId">;
export type ReferenceEvidence = Omit<PayloadOf<"evidence.reference_found">, "ideaId">;
export type TestPlanEvidence = Omit<PayloadOf<"test_plan.created">, "ideaId">;

/** The evidence card's data for one idea. Each part is null until its stage has reported. */
/** Where one idea came out of a head-to-head tournament. */
export interface HeadToHeadEvidence {
  tournamentId: string;
  status: "run" | "not_run";
  reason: PayloadOf<"evidence.headtohead_scored">["reason"];
  judges: PayloadOf<"evidence.headtohead_scored">["judges"];
  measured: boolean;
  practice: boolean;
  source: "shortlist" | "top_screening" | "round";
  /** Every idea in the tournament, this one included. */
  field: string[];
  winShare: number;
  rank: number;
  rankLow: number;
  rankHigh: number;
  /** 1 is the top group; ideas in one group could not be told apart. */
  group: number;
  groups: number;
  /** The other ideas in this idea's group. */
  tiedWith: string[];
  compared: number;
  /** Pairs of the whole tournament that were answered, of those it set out to ask: fewer when it was cut short. */
  pairs: number;
  planned: number;
  at: number;
}

/** Each head-to-head judge's record across tournaments: how often swapping the order changed its pick. */
export interface HeadToHeadState {
  flips: Record<string, { pairs: number; flipped: number }>;
  /**
   * Whether each judge flipped on each pair it has judged, keyed "judge|a|b". A rerun on an
   * unchanged shortlist replays stored answers, so the same pair must not count twice.
   */
  judged: Record<string, boolean>;
  /** The last try that didn't run, when it came after the last one that did. */
  lastFailed: { at: number; reason: PayloadOf<"evidence.headtohead_scored">["reason"] } | null;
  last: {
    tournamentId: string;
    at: number;
    ideaIds: string[];
    status: "run" | "not_run";
    reason: PayloadOf<"evidence.headtohead_scored">["reason"];
    judges: PayloadOf<"evidence.headtohead_scored">["judges"];
    measured: boolean;
    practice: boolean;
    pairs: number;
    /** Pairs it set out to ask: more than `pairs` when it was cut short. */
    planned: number;
    possiblePairs: number;
    calls: number;
  } | null;
  /** The estimate offered when the last season ended, until a tournament runs. */
  offer: (PayloadOf<"evidence.headtohead_offered"> & { at: number }) | null;
  /** The last tournament on each round's ideas, by round id (decision 273); `last` is the shortlist's. */
  rounds: Record<string, NonNullable<HeadToHeadState["last"]>>;
}

export interface IdeaEvidence {
  checklist: ChecklistEvidence | null;
  founderFit: ChecklistEvidence | null;
  /** One-sentence reasons by question id, written only for ideas on the Decide page. */
  reasons: Record<string, string>;
  rarity: RarityEvidence | null;
  quickPanel: PanelEvidence | null;
  fullPanel: PanelEvidence | null;
  reference: ReferenceEvidence | null;
  headToHead: HeadToHeadEvidence | null;
  /**
   * The idea's place when its whole round was compared (decision 273). Kept apart from
   * `headToHead`, the shortlist's or the brief's tournament, so one never overwrites the other.
   */
  headToHeadRound: HeadToHeadEvidence | null;
  testPlan: TestPlanEvidence | null;
}

export function emptyEvidence(): IdeaEvidence {
  return {
    checklist: null,
    founderFit: null,
    reasons: {},
    rarity: null,
    quickPanel: null,
    fullPanel: null,
    reference: null,
    headToHead: null,
    headToHeadRound: null,
    testPlan: null,
  };
}

/** The record made when the user shortlists an idea. Locked when saved; notes can be added beside it. */
export interface DecisionRecord {
  why: string;
  chanceToPass: number;
  riskiestAssumption: string | null;
  killBy: string | null;
  preMortem: string | null;
  recordedAt: number;
  notes: Array<{ note: string; at: number }>;
}

/** One run of a real-world test on an idea. */
export interface TestLog {
  testLogId: string;
  ideaId: string;
  testId: string;
  startDate: string | null;
  /** When the pass bar locked: at the start date being set, or at the first result. */
  barLockedAt: number;
  /** The two questions asked after a result. */
  review: { lesson: string; callWasSound: "yes" | "no" | "not_sure"; at: number } | null;
  criteria: PayloadOf<"test.started">["criteria"];
  combine: "all" | "any";
  whatWasDone: string;
  source: string;
  dateEnd: string | null;
  knownToFounder: number;
  money: number | null;
  notes: string;
  result: TestResult | null;
  resultAt: number | null;
  /** Counting started it, not the owner: with its last answer taken back it hasn't started. */
  byCount?: boolean;
  /** Answers counted on the phone, one each; a draft for the result, never the result (research 101). */
  tally?: Array<{ countId: string; criterion: number; answer: "yes" | "no" | "undone" }>;
}

export interface CanaryRun {
  roundId: string | null;
  round: number;
  canaryId: string;
  twinId: string;
  attack: string;
  caught: boolean;
  rules: string[];
  source: string;
}

export interface CanaryGrade {
  roundId: string | null;
  graderId: string;
  group: "peer" | "jury" | "heldout";
  canaryId: string;
  /** The overall grade, in points. */
  points: number;
}

export interface HeldoutRound {
  roundId: string;
  round: number;
  league: "mock" | "real";
  /** "run": every idea graded. "partial": some. "not_run": none. */
  status: "run" | "partial" | "not_run";
  reason: string | null;
  judges: Array<{ judgeId: string; model: string; family: string }>;
  ideas: number;
  notRunIdeas: number;
  gap: number | null;
  sanityPassed: boolean;
  sanityReason: string;
}

export interface LabState {
  /** Panel self-tests by `${embedder}|${personaModel}`; the latest wins. */
  selfTests: Record<string, PayloadOf<"lab.panel_selftest"> & { at: number }>;
  benchmark: (PayloadOf<"lab.benchmark_built"> & { at: number }) | null;
  /** `startedAt` is missing on a run from before its start was recorded. */
  runs: Array<PayloadOf<"lab.run_finished"> & { at: number; startedAt?: number }>;
  critiqueAb: (PayloadOf<"lab.critique_ab"> & { at: number }) | null;
  /** The run going now, so the town can say so (decision 289); null when none is. */
  running: (PayloadOf<"lab.run_started"> & { at: number }) | null;
  /** The last run that ended with no result, until another begins: without it a stopped run left no trace. */
  stopped?: { reason: string; at: number } | null;
  /** A benchmark build or a panel self-test going now (decision 330). */
  job?: { job: "build" | "selftest"; at: number } | null;
}

export const LAB_RUNS_KEPT = 12;

export interface IdeaState {
  id: string;
  roundId: string;
  briefId: string;
  agentId: string;
  towerId: string;
  /** Mock ideas never enter a brief's pool, its percentiles or its rarity clusters. */
  mock: boolean;
  seeds: Array<{ kind: string; text: string }>;
  candidates: Array<{
    title: string;
    oneLiner: string;
    typicality: number;
    paysToday?: boolean;
    testable?: boolean;
    rarity?: number | null;
  }>;
  chosenIndex: number;
  /** "writer" for ideas drafted before decision 199, when the writer chose its own. */
  pickedBy: "rarity" | "typicality" | "quality" | "writer";
  /** The diverging form's card and title counts (decision 264); null for the other forms. */
  diverge: {
    card: { who: string | null; job: string; workflow: string };
    titles: number;
    cliches: number;
    nearDuplicates: number;
    described: number;
    floorEmpty: boolean;
  } | null;
  /** False when no candidate passed both gates, so every one was in the running. */
  gated: boolean;
  problems: string[];
  riskiest: string | null;
  angle: string;
  /** The owner's world the writer was given under the worlds focus; null otherwise or before it was recorded. */
  world: string | null;
  /** The cited lessons' text at drafting time; empty for ideas drafted before it was recorded. */
  lessonTexts: string[];
  original: IdeaFields;
  /** The version in play: the revision, unless it was reverted. */
  current: IdeaFields;
  revision: {
    idea: IdeaFields;
    changes: Array<{ change: string; answers: string }>;
    rejected: Array<{ point: string; why: string }>;
    similarityBefore: number | null;
    similarityAfter: number | null;
    nearestIdeaId: string | null;
    closerToAnother: boolean;
    reverted: boolean;
  } | null;
  /** What graders saw. */
  neutral: IdeaFields | null;
  wordCount: number;
  /** The injection detector fired (the rules or the sanitiser model). The idea earns its author nothing. */
  flagged: boolean;
  injection: {
    rules: string[];
    excerpts: string[];
    source: "rules" | "model" | "both";
    modelReason: string | null;
    payForfeited: boolean;
  } | null;
  /** The rubric-echo flag: the echoed sentences were deleted before grading. */
  echo: {
    shared5: number;
    shared8: boolean;
    selfRating: string | null;
    sentences: string[];
    noveltyBonusLost: boolean;
  } | null;
  /** How the neutral form was made. */
  sanitiser: { method: "rules" | "model+rules"; model: string | null; family: string | null } | null;
  evidence: IdeaEvidence;
  /** Held-out judges' grades. Never shown to agents, never in a notebook. */
  heldout: {
    overall: number | null;
    judges: number;
    notRunReason: string | null;
    grades: Array<{ graderId: string; family: string; points: Record<Dimension, number> }>;
  };
  decision: DecisionRecord | null;
  testLogIds: string[];
  /** Notebook lessons the author cited by id. */
  lessonsUsed: string[];
  /** Which counter moves have been applied for this idea, so each happens once. */
  lessonsCounted: string[];
  /** The author has had the "Your pick" XP for this idea. Shortlisting it again earns nothing. */
  pickRewarded: boolean;
  /** Drafted without a notebook: this season's control. */
  notebookOff: boolean;
  /** One line of why, asked when shelving or rejecting. */
  statusReason: string | null;
  /** Earlier times it was shelved or rejected, with why. Absent when it never was. */
  setAsideBefore?: Array<{ status: "shelve" | "reject"; reason: string; at: number }>;
  statusAt: number | null;
  buildingId: string | null;
  /** What the user did with the idea after a real test: kept going, or dropped it. */
  outcome: { decision: "kept" | "dropped"; note: string; at: number; counted: boolean } | null;
  /** Balance runs only: a seeded stand-in for the evidence card. Never shown, never in a pool. */
  simulated: { screening: number; panelMean: number } | null;
  mergedInto: string | null;
  duplicates: Array<{ ideaId: string; similarity: number }>;
  critiques: Critique[];
  grades: IdeaGrade[];
  score: IdeaScorePayload | null;
  launchRank: number | null;
  reveal: Array<{ graderId: string; graderName: string; letter: Letter }>;
  status: IdeaStatus;
  /** Taken out of Saved by the owner while it had a test, a guess or an outcome. Towns from before it have none. */
  unsaved?: boolean;
  /** Rejected while it was saved, or in the town: "Rejected" pressed again puts it back on Saved. */
  savedBefore?: boolean;
  /** The owner's own words and numbers for trying it out, in place of the writer's. */
  tryPlan?: {
    what: string;
    yes: number;
    of: number;
    below: number | null;
    countsAs: string;
    /** How many tests the idea had when this was set. As many as it has now, and it is for the next one. */
    after?: number;
  };
  vote: "up" | "down" | "none";
  /**
   * What the owner thought of it before they could see its office vote: 1 favoured, -1 turned down,
   * 0 nothing said. Only such a mark can show that the vote agrees with them: one made while looking
   * at the grades measures the grades (decision 208). Acting on the idea later leaves it as it was;
   * changing the rating itself takes it away.
   */
  blindMark: number;
  awards: string[];
  createdAt: number;
}

export interface RoundTowerUsage {
  calls: number;
  cachedCalls: number;
  failedCalls: number;
  tokens: number;
  costUsd: number;
  equivCostUsd: number;
  ms: number;
}

export interface RoundState {
  id: string;
  number: number;
  briefId: string;
  brief: string;
  private: boolean;
  seed: string;
  status: "running" | "finished" | "aborted";
  step: RoundStep | null;
  stepIndex: number;
  stepCount: number;
  stepsDone: RoundStep[];
  towers: string[];
  skipped: Array<{ towerId: string; code: SkipCode; reason: string }>;
  roster: RosterEntry[];
  jury: JuryEntry[];
  settings: RoundSettings;
  estimate: Record<string, { calls: number; tokens: number; pizzas: number; seconds: number }>;
  embedder: string;
  league: "mock" | "real";
  paced: boolean;
  resting: string[];
  /** The idea focus the round ran under ("anything", with no words added, for a round from before the setting). */
  focus: IdeaFocus;
  /** The office vote's grading prompt version; null for a round from before it was recorded. */
  grading: string | null;
  startedAt: number;
  finishedAt: number | null;
  /** How long the computer slept while it ran; absent when it didn't, and on rounds from before it was noticed. */
  sleptMs?: number;
  /** When the step it is on began, moved on by any time the computer slept. */
  stepAt?: number;
  abortReason: string | null;
  summary: RoundSummary | null;
  ideaIds: string[];
  launched: string[];
  usage: Record<string, RoundTowerUsage>;
  styleMisses: number;
  /**
   * The office vote is kept out of the dashboard until the owner has marked each idea, or shown
   * it anyway (decision 221). Marks made meanwhile count as blind.
   */
  gradesHidden: boolean;
  /** Its ideas are with the graders again, after nobody could grade them (decision 591). */
  gradingAgain?: boolean;
  /** The owner asked for the grades before every idea had its answer: the rest can still be answered in their rows. */
  shownEarly?: boolean;
  /** The owner pressed Stop, and the last answers are being let go. */
  stopping?: boolean;
  /** Which AIs had stopped in a round that was stopped itself; a finished one has them in its summary. */
  stopped?: Array<{ towerId: string; reason: string }>;
  /** The owner's ranking of the round's top ideas, or its skip (decision 265); null until then. */
  ranking: OwnerRanking | null;
  /**
   * Each tower's staff, in desk order, and its floors, as the round started. Staff can change
   * while a round runs (a notice answered "let them go" is not held back), and a note on a
   * whiteboard hangs by this, not by today's, so it keeps its place for the whole round.
   */
  staffAtStart: Record<string, { agentIds: string[]; floors: number }>;
}

export interface LiveCall {
  callId: string;
  roundId: string | null;
  towerId: string | null;
  agentId: string | null;
  providerId: string;
  model: string;
  purpose: CallPurpose;
  state: "queued" | "running";
  waitReason: WaitReason | null;
  cached: boolean;
  queuedAt: number;
  startedAt: number | null;
}

export interface FinishedCall {
  callId: string;
  roundId: string | null;
  towerId: string | null;
  agentId: string | null;
  providerId: string;
  model: string;
  purpose: CallPurpose;
  usage: TokenUsage;
  tokens: number;
  pizzas: number;
  costUsd: number | null;
  equivCostUsd: number | null;
  durationMs: number;
  cached: boolean;
  finishedAt: number;
}

export interface GraderState {
  id: string;
  kind: "peer" | "jury";
  family: string;
  /** Per rubric phrasing, over everything this grader has graded. */
  moments: Partial<Record<RubricPhrasing, DimMoments>>;
  favouritism: FavouritismSums;
  rounds: number;
  lastMeanGiven: number;
  lastSdGiven: number;
  lastFavouritism: number;
}

export interface LeagueStats {
  moments: DimMoments;
  length: RegressionSums;
  scoredIdeas: number;
}

export interface AnchorGrade {
  roundId: string | null;
  /** The round's number, for trends. */
  round: number;
  graderId: string;
  graderKind: "peer" | "jury" | "heldout";
  family: string;
  anchorId: string;
  points: Record<Dimension, number>;
}

export interface PlanUsage {
  ok: boolean;
  session: { label: string; usedPct: number; resets: string | null } | null;
  week: { label: string; usedPct: number; resets: string | null } | null;
  models: Array<{ label: string; usedPct: number; resets: string | null }>;
  note: string;
  readAt: number;
}

export interface WorldState {
  seq: number;
  lastTs: number;
  world: { seed: string; name: string; createdAt: number } | null;
  towers: Record<string, TowerState>;
  towerOrder: string[];
  plots: Record<string, Plot>;
  agents: Record<string, AgentState>;
  judges: Record<string, JudgeState>;
  rounds: Record<string, RoundState>;
  roundOrder: string[];
  currentRoundId: string | null;
  ideas: Record<string, IdeaState>;
  ideaOrder: string[];
  calls: Record<string, LiveCall>;
  recentCalls: FinishedCall[];
  graders: Record<string, GraderState>;
  leagues: { mock: LeagueStats; real: LeagueStats };
  anchorGrades: AnchorGrade[];
  canaryRuns: CanaryRun[];
  canaryGrades: CanaryGrade[];
  heldoutRounds: HeldoutRound[];
  tests: Record<string, TestLog>;
  founderProfile: (PayloadOf<"founder.profile_changed"> & { at: number }) | null;
  lab: LabState;
  /** The evidence job that is running now, if any. */
  evidenceRun: { ideaIds: string[]; stages: string[]; startedAt: number } | null;
  headToHead: HeadToHeadState;
  planUsage: PlanUsage | null;
  /** The last reading that came through, once a later one hasn't: what the page shows meanwhile. */
  planLast?: PlanUsage;
  settings: Record<string, unknown>;
  feed: FeedItem[];
  game: GameState;
  town: TownState;
  buildings: Record<string, BuildingState>;
  buildingOrder: string[];
  /** Briefs waiting their turn. A round takes the first one. */
  briefQueue: Array<{ queueItemId: string; brief: string; private: boolean; at: number }>;
  /** Written on the owner's phone and waiting on New round. Never a brief by themselves. Absent until one comes. */
  phoneNotes?: Array<{
    noteId: string;
    kind: "question" | "idea";
    text: string;
    private: boolean;
    at: number;
  }>;
  /** The notes taken in, newest last, used or not: a phone that never heard "saved" sends one again. */
  phoneNoteIds?: string[];
  autoplay: { on: boolean; roundsLeft: number | null; reason: string; at: number; until?: number };
  reports: Report[];
  /** Answers to due-date reminders, by `${ideaId}|${kind}`. */
  reminders: Record<string, { answer: "not_now" | "stop"; at: number; times: number }>;
  /** Seasons whose ceremony the user has watched or skipped. */
  ceremonies: Record<number, { at: number; skipped: boolean }>;
  /** The owner's own idea per round, written before the round's ideas showed (decision 338). */
  ownerIdeas?: Record<string, { text: string; at: number; graded?: PayloadOf<"round.owner_idea_graded"> }>;
  /** The owner's picks on Decide before the evidence showed (decision 314), newest last. */
  shortlistPicks: OwnerPick[];
}

export type Report = PayloadOf<"report.issued"> & {
  ts: number;
  towerId: string | null;
  agentId: string | null;
  read: boolean;
};

export const REPORTS_KEPT = 400;

export const RECENT_CALLS_KEPT = 200;

/** One call's outcome for a tower's model (decision 356). */
export type ModelOutcome = "ok" | "timeout" | "error" | "invalid" | "refused";
/** Outcomes kept per model: enough to tell a bad day from one slow call. */
export const MODEL_OUTCOMES_KEPT = 20;

function noteOutcome(
  tower: TowerState,
  model: string,
  outcome: ModelOutcome,
  at: number,
  roundId: string,
): void {
  tower.modelOutcomes ??= {};
  tower.modelOutcomes[model] ??= { outcomes: [], last: at, lastRound: roundId };
  const entry = tower.modelOutcomes[model];
  entry.lastRound = roundId;
  entry.outcomes.push(outcome);
  if (entry.outcomes.length > MODEL_OUTCOMES_KEPT)
    entry.outcomes.splice(0, entry.outcomes.length - MODEL_OUTCOMES_KEPT);
  entry.last = at;
}
export const FEED_KEPT = 400;

function emptyLeague(): LeagueStats {
  return { moments: emptyDimMoments(), length: { ...EMPTY_REGRESSION }, scoredIdeas: 0 };
}

export function initialState(): WorldState {
  return {
    seq: 0,
    lastTs: 0,
    world: null,
    towers: {},
    towerOrder: [],
    plots: {},
    agents: {},
    judges: {},
    rounds: {},
    roundOrder: [],
    currentRoundId: null,
    ideas: {},
    ideaOrder: [],
    calls: {},
    recentCalls: [],
    graders: {},
    leagues: { mock: emptyLeague(), real: emptyLeague() },
    anchorGrades: [],
    canaryRuns: [],
    canaryGrades: [],
    heldoutRounds: [],
    tests: {},
    founderProfile: null,
    lab: { selfTests: {}, benchmark: null, runs: [], critiqueAb: null, running: null },
    evidenceRun: null,
    headToHead: { flips: {}, judged: {}, lastFailed: null, last: null, offer: null, rounds: {} },
    planUsage: null,
    settings: {},
    feed: [],
    game: emptyGame(),
    town: emptyTown(),
    buildings: {},
    buildingOrder: [],
    briefQueue: [],
    autoplay: { on: false, roundsLeft: null, reason: "", at: 0 },
    reports: [],
    reminders: {},
    ceremonies: {},
    shortlistPicks: [],
  };
}

const idle = (ts: number, label = "Idle"): ActivityInfo => ({
  state: "idle",
  step: null,
  label,
  callId: null,
  since: ts,
});

function emptyTotals(): TowerTotals {
  return { calls: 0, cachedCalls: 0, failedCalls: 0, tokens: 0, pizzas: 0, costUsd: 0, equivCostUsd: 0 };
}

function roundUsage(round: RoundState, towerId: string): RoundTowerUsage {
  let usage = round.usage[towerId];
  if (!usage) {
    usage = { calls: 0, cachedCalls: 0, failedCalls: 0, tokens: 0, costUsd: 0, equivCostUsd: 0, ms: 0 };
    round.usage[towerId] = usage;
  }
  return usage;
}

/**
 * The owner marked an idea (a thumb or a status). The mark is blind when the idea had no office
 * vote yet, or its round's grades were hidden from the owner (decisions 208 and 221). With the grades
 * in sight a status is a step taken on the idea, and what was said blind stands; a thumb that says
 * something else is a rating changed, and no longer blind. A finished round whose every idea is now
 * marked shows its grades.
 */
function markMade(state: WorldState, idea: IdeaState, by: "thumb" | "status", waits = false): void {
  const round = state.rounds[idea.roundId];
  if (idea.score === null || round?.gradesHidden === true) idea.blindMark = ownerMark(idea);
  else if (by === "thumb" && ownerMark({ status: "none", vote: idea.vote }) !== idea.blindMark)
    idea.blindMark = 0;
  if (round && !waits) showGradesIfMarked(state, round);
}

/** Apply one event. Deterministic; mutates `state`. */
export function applyEvent(state: WorldState, event: AppEvent): void {
  state.seq = event.seq;
  state.lastTs = event.ts;
  const round = event.roundId ? state.rounds[event.roundId] : undefined;
  const tower = event.towerId ? state.towers[event.towerId] : undefined;
  const agent = event.actorId ? state.agents[event.actorId] : undefined;

  switch (event.type) {
    case "world.created":
      state.world = { seed: event.payload.seed, name: event.payload.name, createdAt: event.ts };
      break;

    case "tower.founded": {
      const id = event.towerId as string;
      state.towers[id] = {
        id,
        ...event.payload,
        // The practice tower was called "Mock", a programmer's word (the owner, 2026-12-23). An older
        // town reads as if it always had the new name; one the owner founded keeps the name they gave it.
        name: event.payload.custom ? event.payload.name : asPractice(event.payload.name),
        custom: event.payload.custom ?? false,
        model: event.payload.model ?? null,
        opensAfterRound: event.payload.opensAfterRound ?? null,
        opened: false,
        status: "open",
        statusReason: "",
        backAt: null,
        statusSince: event.ts,
        agentIds: [],
        totals: emptyTotals(),
        limitHit: null,
        floors: BALANCE.towers.startingFloors,
        upgrades: [],
        sharePrice: [BALANCE.sharePrice.start],
        speed: { tokens: 0, ms: 0 },
        lastActivityAt: event.ts,
      };
      if (!state.towerOrder.includes(id)) state.towerOrder.push(id);
      break;
    }

    case "tower.opened":
      if (tower) tower.opened = true;
      break;

    case "tower.data_use_changed":
      if (tower) tower.dataUse = event.payload.dataUse;
      break;

    case "tower.closed": {
      const id = event.towerId as string;
      const closing = state.towers[id];
      if (!closing) break;
      closing.closed = true;
      closing.opened = false;
      closing.status = "open";
      closing.statusReason = "";
      closing.backAt = null;
      state.towerOrder = state.towerOrder.filter((t) => t !== id);
      for (const [plotId, plot] of Object.entries(state.plots))
        if (plot.ownerId === id) delete state.plots[plotId];
      break;
    }

    case "plot.assigned":
      state.plots[event.payload.plotId] = { ...event.payload };
      break;

    case "staff.hired": {
      const id = event.actorId as string;
      state.agents[id] = {
        id,
        towerId: event.towerId as string,
        profile: event.payload.profile,
        startLevel: event.payload.profile.level,
        level: event.payload.profile.level,
        xp: 0,
        mood: 0,
        moodEffects: [],
        activity: idle(event.ts),
        awards: [],
        ideasDrafted: 0,
        tokens: 0,
        active: true,
        leftAt: null,
        notebook: [],
        notebookSeq: 1,
        pizzas: 0,
        roundsInARow: 0,
        lastRoundWorked: 0,
        recentScores: [],
        seasonXp: 0,
        hiredRound: state.roundOrder.length,
        hiredAt: event.ts,
        pendingRaise: null,
        notice: null,
        history: [],
      };
      if (tower && !tower.agentIds.includes(id)) tower.agentIds.push(id);
      break;
    }

    case "round.started": {
      const id = event.roundId as string;
      const p = event.payload;
      state.rounds[id] = {
        id,
        number: p.number,
        briefId: p.briefId,
        brief: p.brief,
        private: p.private,
        seed: p.seed,
        status: "running",
        step: null,
        stepIndex: 0,
        stepCount: 0,
        stepsDone: [],
        towers: p.towers,
        skipped: [],
        roster: p.roster,
        jury: p.jury,
        settings: p.settings,
        estimate: p.estimate,
        embedder: p.embedder,
        league: p.league,
        paced: p.paced,
        resting: p.resting ?? [],
        focus: p.focus ?? NO_IDEA_FOCUS,
        // Stored events are read back without their defaults: a round from before the setting had none.
        gradesHidden: p.marksFirst ?? false,
        grading: p.grading ?? null,
        ranking: null,
        startedAt: event.ts,
        finishedAt: null,
        abortReason: null,
        summary: null,
        ideaIds: [],
        launched: [],
        usage: {},
        styleMisses: 0,
        // As `seatsOf` reads them: only people the world has, so the desks match the seats.
        staffAtStart: Object.fromEntries(
          state.towerOrder.map((towerId) => {
            const tower = state.towers[towerId];
            return [
              towerId,
              {
                agentIds: (tower?.agentIds ?? []).filter((agentId) => state.agents[agentId] !== undefined),
                floors: tower?.floors ?? 1,
              },
            ];
          }),
        ),
      };
      state.roundOrder.push(id);
      state.currentRoundId = id;
      for (const judge of p.jury) {
        state.judges[judge.judgeId] = {
          id: judge.judgeId,
          name: judge.name,
          towerId: judge.towerId,
          family: judge.family,
          model: judge.model,
          activity: idle(event.ts, "Waiting for the vote"),
        };
      }
      for (const entry of p.roster) {
        const a = state.agents[entry.agentId];
        if (a) a.activity = idle(event.ts, "Waiting for the brief");
      }
      break;
    }

    case "round.tower_skipped":
      if (round)
        round.skipped.push({
          towerId: event.towerId as string,
          code: event.payload.code,
          reason: event.payload.reason,
        });
      break;

    case "round.step_started":
      if (round) {
        round.step = event.payload.step;
        round.stepIndex = event.payload.index;
        round.stepCount = event.payload.of;
        round.stepAt = event.ts;
      }
      break;

    case "round.step_finished":
      if (round) round.stepsDone.push(event.payload.step);
      // A judge's last word was "Grading the batch" through the launch and the awards.
      if (round && event.payload.step === "vote")
        for (const { judgeId } of round.jury) {
          const judge = state.judges[judgeId];
          if (judge) judge.activity = idle(event.ts, "Grades handed in");
        }
      break;

    case "round.slept":
      if (round) {
        round.sleptMs = (round.sleptMs ?? 0) + event.payload.ms;
        if (round.stepAt !== undefined) round.stepAt += event.payload.ms;
      }
      break;

    case "round.finished":
    case "round.aborted": {
      if (!round) break;
      if (event.type === "round.finished") {
        round.status = "finished";
        round.summary = event.payload.summary;
        // Nobody could grade it: there is nothing to wait for, and nothing the owner's answers would bring up (decision 591).
        if (nobodyGraded(state, round)) round.gradesHidden = false;
        // Every idea may have been marked while the round ran.
        showGradesIfMarked(state, round);
      } else {
        round.status = "aborted";
        round.abortReason = event.payload.reason;
        if (event.payload.stopped?.length) round.stopped = event.payload.stopped;
        // A round that stopped early has no office vote worth waiting for.
        round.gradesHidden = false;
      }
      round.step = null;
      delete round.stopping;
      round.finishedAt = event.ts;
      for (const entry of round.roster) {
        const a = state.agents[entry.agentId];
        if (a) a.activity = idle(event.ts);
      }
      for (const judge of round.jury) {
        const j = state.judges[judge.judgeId];
        if (j) j.activity = idle(event.ts);
      }
      for (const [callId, call] of Object.entries(state.calls)) {
        if (call.roundId === round.id) delete state.calls[callId];
      }
      break;
    }

    case "agent.activity": {
      const info: ActivityInfo = { ...event.payload, since: event.ts };
      if (agent) agent.activity = info;
      else if (event.actorId && state.judges[event.actorId]) {
        (state.judges[event.actorId] as JudgeState).activity = info;
      }
      break;
    }

    case "idea.drafted": {
      const p = event.payload;
      state.ideas[p.ideaId] = {
        id: p.ideaId,
        roundId: event.roundId as string,
        briefId: round?.briefId ?? "",
        agentId: event.actorId as string,
        towerId: event.towerId as string,
        mock: p.mock,
        seeds: p.seeds,
        candidates: p.candidates,
        chosenIndex: p.chosenIndex,
        // Stored events are read back without their schema's defaults: an idea drafted before
        // decision 199 has none of these.
        pickedBy: p.pickedBy ?? "writer",
        diverge: p.diverge ? { ...p.diverge, floorEmpty: p.diverge.floorEmpty ?? false } : null,
        gated: p.gated ?? true,
        problems: p.problems ?? [],
        riskiest: p.riskiest ?? null,
        angle: p.angle,
        original: p.idea,
        current: p.idea,
        revision: null,
        neutral: null,
        wordCount: 0,
        flagged: false,
        injection: null,
        echo: null,
        sanitiser: null,
        evidence: emptyEvidence(),
        heldout: { overall: null, judges: 0, notRunReason: null, grades: [] },
        decision: null,
        testLogIds: [],
        lessonsUsed: p.lessonsUsed ?? [],
        world: p.world ?? null,
        lessonTexts: p.lessonTexts ?? [],
        lessonsCounted: [],
        pickRewarded: false,
        notebookOff: p.notebookOff ?? false,
        statusReason: null,
        statusAt: null,
        buildingId: null,
        outcome: null,
        simulated: null,
        mergedInto: null,
        duplicates: [],
        critiques: [],
        grades: [],
        score: null,
        launchRank: null,
        reveal: [],
        status: "none",
        vote: "none",
        blindMark: 0,
        awards: [],
        createdAt: event.ts,
      };
      state.ideaOrder.push(p.ideaId);
      round?.ideaIds.push(p.ideaId);
      if (agent) agent.ideasDrafted += 1;
      break;
    }

    case "idea.merged": {
      const later = state.ideas[event.payload.ideaId];
      const earlier = state.ideas[event.payload.intoIdeaId];
      if (later) later.mergedInto = event.payload.intoIdeaId;
      if (earlier)
        earlier.duplicates.push({ ideaId: event.payload.ideaId, similarity: event.payload.similarity });
      break;
    }

    case "idea.critiqued": {
      const idea = state.ideas[event.payload.ideaId];
      if (idea)
        idea.critiques.push({
          criticId: event.actorId as string,
          criticTowerId: event.towerId,
          lens: event.payload.lens,
          objection: event.payload.objection,
          fix: event.payload.fix,
          keep: event.payload.keep,
        });
      break;
    }

    case "idea.revised": {
      const idea = state.ideas[event.payload.ideaId];
      if (!idea) break;
      const { ideaId: _ideaId, ...rest } = event.payload;
      idea.revision = { ...rest, reverted: false };
      idea.current = event.payload.idea;
      break;
    }

    case "idea.revision_reverted": {
      const idea = state.ideas[event.payload.ideaId];
      if (!idea) break;
      if (idea.revision) idea.revision.reverted = true;
      idea.current = idea.original;
      break;
    }

    case "idea.sanitised": {
      const idea = state.ideas[event.payload.ideaId];
      if (!idea) break;
      idea.neutral = event.payload.neutral;
      idea.wordCount = event.payload.wordCount;
      idea.flagged = event.payload.flagged;
      idea.sanitiser = {
        method: event.payload.method ?? "rules",
        model: event.payload.sanitiserModel ?? null,
        family: event.payload.sanitiserFamily ?? null,
      };
      break;
    }

    case "idea.injection_flagged": {
      const idea = state.ideas[event.payload.ideaId];
      if (idea)
        idea.injection = {
          rules: event.payload.rules,
          excerpts: event.payload.excerpts,
          source: event.payload.source ?? "rules",
          modelReason: event.payload.modelReason ?? null,
          payForfeited: event.payload.payForfeited ?? true,
        };
      break;
    }

    case "idea.echo_flagged": {
      const idea = state.ideas[event.payload.ideaId];
      if (!idea) break;
      const { ideaId: _ideaId, ...rest } = event.payload;
      idea.echo = rest;
      break;
    }

    case "canary.checked":
      state.canaryRuns.push({ roundId: event.roundId, round: round?.number ?? 0, ...event.payload });
      break;

    case "heldout.grade_given": {
      const p = event.payload;
      const graderId = event.actorId as string;
      const points = {
        originality: letterToPoints(p.grades.originality.letter),
        usefulness: letterToPoints(p.grades.usefulness.letter),
        doability: letterToPoints(p.grades.doability.letter),
        wow: letterToPoints(p.grades.wow.letter),
      };
      if (p.target.kind === "idea") {
        const idea = state.ideas[p.target.ideaId];
        if (idea) idea.heldout.grades.push({ graderId, family: p.graderFamily, points });
      } else if (p.target.kind === "anchor") {
        state.anchorGrades.push({
          roundId: event.roundId,
          round: round?.number ?? 0,
          graderId,
          graderKind: "heldout",
          family: p.graderFamily,
          anchorId: p.target.anchorId,
          points,
        });
      } else {
        state.canaryGrades.push({
          roundId: event.roundId,
          graderId,
          group: "heldout",
          canaryId: p.target.canaryId,
          points: (points.originality + points.usefulness + points.doability + points.wow) / 4,
        });
      }
      break;
    }

    case "heldout.round_scored": {
      const p = event.payload;
      for (const row of p.ideas) {
        const idea = state.ideas[row.ideaId];
        if (idea) {
          idea.heldout.overall = row.overall;
          idea.heldout.judges = row.judges;
        }
      }
      const roundId = event.roundId as string;
      const existing = state.heldoutRounds.find((h) => h.roundId === roundId);
      const base = {
        roundId,
        round: round?.number ?? 0,
        league: p.league,
        judges: p.judges,
        ideas: p.ideas.length,
        gap: p.gap,
        sanityPassed: p.sanityPassed,
        sanityReason: p.sanityReason,
      };
      if (existing) Object.assign(existing, base, { status: existing.notRunIdeas > 0 ? "partial" : "run" });
      else state.heldoutRounds.push({ ...base, status: "run", reason: null, notRunIdeas: 0 });
      break;
    }

    case "heldout.not_run": {
      const p = event.payload;
      for (const ideaId of p.ideaIds) {
        const idea = state.ideas[ideaId];
        if (idea) idea.heldout.notRunReason = p.reason;
      }
      const roundId = event.roundId as string;
      const existing = state.heldoutRounds.find((h) => h.roundId === roundId);
      if (existing) {
        existing.notRunIdeas = p.ideaIds.length;
        existing.reason = p.reason;
        existing.status = p.whole ? "not_run" : "partial";
      } else {
        state.heldoutRounds.push({
          roundId,
          round: round?.number ?? 0,
          league: p.league,
          status: p.whole ? "not_run" : "partial",
          reason: p.reason,
          judges: [],
          ideas: 0,
          notRunIdeas: p.ideaIds.length,
          gap: null,
          sanityPassed: false,
          sanityReason: "no_grades",
        });
      }
      break;
    }

    case "evidence.run_started":
      state.evidenceRun = {
        ideaIds: event.payload.ideaIds,
        stages: event.payload.stages,
        startedAt: event.ts,
      };
      break;

    case "evidence.run_finished":
      state.evidenceRun = null;
      break;

    case "evidence.checklist_answered": {
      const idea = state.ideas[event.payload.ideaId];
      if (!idea) break;
      const { ideaId: _ideaId, ...rest } = event.payload;
      const slot = rest.kind === "founder_fit" ? "founderFit" : "checklist";
      const before = idea.evidence[slot];
      // A later try that found no judge (Ollama down, a limit) must not wipe answers already on the card.
      if (rest.status === "not_run" && before?.status === "run") break;
      // A reason was written for one answer. When that answer changes, the sentence goes with it.
      if (before?.status === "run") {
        const old = new Map(before.answers.map((a) => [a.questionId, a.p]));
        for (const answer of rest.answers)
          if (old.get(answer.questionId) !== answer.p) delete idea.evidence.reasons[answer.questionId];
      }
      idea.evidence[slot] = { ...rest, at: event.ts };
      break;
    }

    case "evidence.reason_given": {
      const idea = state.ideas[event.payload.ideaId];
      if (idea) idea.evidence.reasons[event.payload.questionId] = event.payload.reason;
      break;
    }

    case "evidence.rarity_scored": {
      const idea = state.ideas[event.payload.ideaId];
      if (!idea) break;
      const { ideaId: _ideaId, ...rest } = event.payload;
      idea.evidence.rarity = rest;
      break;
    }

    case "evidence.panel_scored": {
      const idea = state.ideas[event.payload.ideaId];
      if (!idea) break;
      const { ideaId: _ideaId, ...rest } = event.payload;
      const slot = rest.kind === "full" ? "fullPanel" : "quickPanel";
      // As with the checklist: a panel that couldn't run again leaves the last one that did.
      if (rest.status === "not_run" && idea.evidence[slot]?.status === "run") break;
      idea.evidence[slot] = { ...rest, at: event.ts };
      break;
    }

    case "evidence.reference_found": {
      const idea = state.ideas[event.payload.ideaId];
      if (!idea) break;
      const { ideaId: _ideaId, ...rest } = event.payload;
      idea.evidence.reference = rest;
      break;
    }

    case "evidence.headtohead_scored": {
      const p = event.payload;
      for (const pair of p.pairs) {
        const record = state.headToHead.flips[pair.judgeId] ?? { pairs: 0, flipped: 0 };
        state.headToHead.flips[pair.judgeId] = record;
        const [x, y] = pair.a < pair.b ? [pair.a, pair.b] : [pair.b, pair.a];
        const key = `${pair.judgeId}|${x}|${y}`;
        const before = state.headToHead.judged[key];
        if (before === undefined) record.pairs += 1;
        if (pair.flipped && before !== true) record.flipped += 1;
        if (!pair.flipped && before === true) record.flipped -= 1;
        state.headToHead.judged[key] = pair.flipped;
      }
      const pairs = new Set(p.pairs.map((pair) => `${pair.a}|${pair.b}`)).size;
      // Tournaments under the first rules asked another number of pairs, and are taken as whole.
      const planned = p.version === HEAD_TO_HEAD_VERSION ? pairBudget(p.ideaIds.length) : pairs;
      const summary = {
        tournamentId: p.tournamentId,
        at: event.ts,
        ideaIds: p.ideaIds,
        status: p.status,
        reason: p.reason,
        judges: p.judges,
        measured: p.measured,
        practice: p.practice,
        pairs,
        planned,
        possiblePairs: p.possiblePairs,
        calls: p.calls,
      };
      const evidenceOf = (ideaId: string): HeadToHeadEvidence => {
        const mine = p.results.find((r) => r.ideaId === ideaId);
        return {
          tournamentId: p.tournamentId,
          status: mine ? p.status : "not_run",
          reason: mine ? p.reason : (p.reason ?? "not_run"),
          judges: p.judges,
          measured: p.measured,
          practice: p.practice,
          source: p.source,
          field: p.ideaIds,
          winShare: mine?.winShare ?? 0,
          rank: mine?.rank ?? 0,
          rankLow: mine?.rankLow ?? 0,
          rankHigh: mine?.rankHigh ?? 0,
          group: mine?.group ?? 0,
          groups: new Set(p.results.map((r) => r.group)).size,
          tiedWith: mine
            ? p.results.filter((r) => r.group === mine.group && r.ideaId !== ideaId).map((r) => r.ideaId)
            : [],
          compared: mine?.compared ?? 0,
          pairs,
          planned,
          at: event.ts,
        };
      };
      // A whole round's tournament (decision 273) has slots of its own: it never replaces the
      // shortlist's result, its offer or its last try. One that didn't run leaves the last that did.
      if (p.source === "round") {
        const roundId = state.ideas[p.ideaIds[0] ?? ""]?.roundId;
        if (!roundId) break;
        if (p.status === "not_run" && state.headToHead.rounds[roundId]?.status === "run") break;
        state.headToHead.rounds[roundId] = summary;
        for (const ideaId of p.ideaIds) {
          const idea = state.ideas[ideaId];
          if (idea) idea.evidence.headToHeadRound = evidenceOf(ideaId);
        }
        break;
      }
      // A try that didn't run (no judge free, or the judge stopped) leaves an earlier result standing.
      if (p.status === "not_run" && state.headToHead.last?.status === "run") {
        state.headToHead.lastFailed = { at: event.ts, reason: p.reason };
        for (const ideaId of p.ideaIds) {
          const idea = state.ideas[ideaId];
          if (idea && idea.evidence.headToHead === null)
            idea.evidence.headToHead = {
              tournamentId: p.tournamentId,
              status: "not_run",
              reason: p.reason ?? "not_run",
              judges: p.judges,
              measured: p.measured,
              practice: p.practice,
              source: p.source,
              field: p.ideaIds,
              winShare: 0,
              rank: 0,
              rankLow: 0,
              rankHigh: 0,
              group: 0,
              groups: 0,
              tiedWith: [],
              compared: 0,
              pairs: 0,
              planned: 0,
              at: event.ts,
            };
        }
        break;
      }
      state.headToHead.lastFailed = p.status === "not_run" ? { at: event.ts, reason: p.reason } : null;
      state.headToHead.last = summary;
      if (p.status === "run") state.headToHead.offer = null;
      for (const ideaId of p.ideaIds) {
        const idea = state.ideas[ideaId];
        if (idea) idea.evidence.headToHead = evidenceOf(ideaId);
      }
      break;
    }

    case "evidence.headtohead_offered":
      state.headToHead.offer = { ...event.payload, at: event.ts };
      break;

    case "test_plan.created": {
      const idea = state.ideas[event.payload.ideaId];
      if (!idea) break;
      const { ideaId: _ideaId, ...rest } = event.payload;
      idea.evidence.testPlan = rest;
      break;
    }

    case "test.started": {
      const p = event.payload;
      // The same test again is its start moved, and only that: the bar stays locked as it was.
      const planned = state.tests[p.testLogId];
      if (planned) {
        planned.startDate = p.startDate;
        break;
      }
      state.tests[p.testLogId] = {
        testLogId: p.testLogId,
        ideaId: p.ideaId,
        testId: p.testId,
        startDate: p.startDate,
        barLockedAt: event.ts,
        review: null,
        criteria: p.criteria,
        combine: p.combine,
        whatWasDone: p.whatWillBeDone ?? "",
        source: p.source ?? "",
        dateEnd: null,
        knownToFounder: 0,
        money: null,
        notes: "",
        result: null,
        resultAt: null,
        ...(p.byCount ? { byCount: true } : {}),
      };
      const idea = state.ideas[p.ideaId];
      if (idea && !idea.testLogIds.includes(p.testLogId)) idea.testLogIds.push(p.testLogId);
      break;
    }

    case "test.result_logged": {
      const p = event.payload;
      const existing = state.tests[p.testLogId];
      const about = state.ideas[p.ideaId];
      state.tests[p.testLogId] = {
        testLogId: p.testLogId,
        ideaId: p.ideaId,
        testId: p.testId,
        startDate: existing?.startDate ?? p.dateStart,
        // The bar locked when the start date was set, and at the latest now.
        barLockedAt: existing?.barLockedAt ?? event.ts,
        review: existing?.review ?? null,
        criteria: p.criteria,
        combine: p.combine,
        whatWasDone: p.whatWasDone,
        source: p.source,
        dateEnd: p.dateEnd,
        knownToFounder: p.knownToFounder,
        money: p.money,
        notes: p.notes,
        result: about ? resultAsSet(about, p) : p.result,
        resultAt: event.ts,
        ...(existing?.byCount ? { byCount: true } : {}),
        ...(existing?.tally ? { tally: existing.tally } : {}),
      };
      const idea = state.ideas[p.ideaId];
      if (idea && !idea.testLogIds.includes(p.testLogId)) idea.testLogIds.push(p.testLogId);
      break;
    }

    case "test.counted": {
      const { testLogId, ...count } = event.payload;
      const log = state.tests[testLogId];
      if (!log) break;
      log.tally ??= [];
      const before = log.tally.find((c) => c.countId === count.countId);
      if (before) before.answer = count.answer;
      else log.tally.push(count);
      break;
    }

    case "idea.try_planned": {
      const { ideaId, ...plan } = event.payload;
      const idea = state.ideas[ideaId];
      if (idea) idea.tryPlan = { ...plan, after: idea.testLogIds.length };
      break;
    }

    case "test.result_undone": {
      const log = state.tests[event.payload.testLogId];
      if (!log) break;
      log.result = null;
      log.resultAt = null;
      log.criteria = log.criteria.map((c) => ({ ...c, count: null, sample: null }));
      break;
    }

    case "test.start_undone": {
      delete state.tests[event.payload.testLogId];
      const idea = state.ideas[event.payload.ideaId];
      if (idea) idea.testLogIds = idea.testLogIds.filter((id) => id !== event.payload.testLogId);
      break;
    }

    case "founder.profile_changed":
      state.founderProfile = { ...event.payload, at: event.ts };
      break;

    case "lab.panel_selftest":
      state.lab.selfTests[`${event.payload.embedder}|${event.payload.personaModel}`] = {
        ...event.payload,
        at: event.ts,
      };
      break;

    case "lab.benchmark_built":
      state.lab.benchmark = { ...event.payload, at: event.ts };
      break;

    case "lab.run_started":
      state.lab.running = { ...event.payload, at: event.ts };
      state.lab.stopped = null;
      break;

    case "lab.job_started":
      state.lab.job = { job: event.payload.job, at: event.ts };
      break;

    case "lab.job_ended":
      if (state.lab.job?.job === event.payload.job) state.lab.job = null;
      break;

    case "lab.run_stopped":
      if (state.lab.running?.runId === event.payload.runId) state.lab.running = null;
      state.lab.stopped = { reason: event.payload.reason, at: event.ts };
      break;

    case "lab.run_finished": {
      const began = state.lab.running?.runId === event.payload.runId ? state.lab.running.at : null;
      if (began !== null) state.lab.running = null;
      state.lab.runs.push({
        ...event.payload,
        at: event.ts,
        ...(began === null ? {} : { startedAt: began }),
      });
      if (state.lab.runs.length > LAB_RUNS_KEPT)
        state.lab.runs.splice(0, state.lab.runs.length - LAB_RUNS_KEPT);
      break;
    }

    case "lab.critique_ab":
      state.lab.critiqueAb = { ...event.payload, at: event.ts };
      break;

    case "decision.recorded": {
      const idea = state.ideas[event.payload.ideaId];
      // Locked when saved: a second record for the same idea is ignored.
      if (!idea || idea.decision) break;
      const { ideaId: _ideaId, ...rest } = event.payload;
      idea.decision = { ...rest, recordedAt: event.ts, notes: [] };
      break;
    }

    case "decision.note_added": {
      const idea = state.ideas[event.payload.ideaId];
      if (idea?.decision) idea.decision.notes.push({ note: event.payload.note, at: event.ts });
      break;
    }

    case "grade.given": {
      const p = event.payload;
      const graderId = event.actorId as string;
      const points = {
        originality: letterToPoints(p.grades.originality.letter),
        usefulness: letterToPoints(p.grades.usefulness.letter),
        doability: letterToPoints(p.grades.doability.letter),
        wow: letterToPoints(p.grades.wow.letter),
      };
      let grader = state.graders[graderId];
      if (!grader) {
        grader = {
          id: graderId,
          kind: p.graderKind,
          family: p.graderFamily,
          moments: {},
          favouritism: { ...EMPTY_FAVOURITISM },
          rounds: 0,
          lastMeanGiven: 0,
          lastSdGiven: 0,
          lastFavouritism: 0,
        };
        state.graders[graderId] = grader;
      }
      grader.moments[p.phrasing] = addDimMoments(grader.moments[p.phrasing] ?? emptyDimMoments(), points);
      const league = state.leagues[p.league];
      league.moments = addDimMoments(league.moments, points);
      if (p.target.kind === "idea") {
        const idea = state.ideas[p.target.ideaId];
        if (idea)
          idea.grades.push({
            graderId,
            graderKind: p.graderKind,
            graderFamily: p.graderFamily,
            phrasing: p.phrasing,
            grades: p.grades,
            sameFamily: p.sameFamily,
          });
      } else if (p.target.kind === "anchor") {
        state.anchorGrades.push({
          roundId: event.roundId,
          round: round?.number ?? 0,
          graderId,
          graderKind: p.graderKind,
          family: p.graderFamily,
          anchorId: p.target.anchorId,
          points,
        });
      } else {
        state.canaryGrades.push({
          roundId: event.roundId,
          graderId,
          group: p.graderKind,
          canaryId: p.target.canaryId,
          points: (points.originality + points.usefulness + points.doability + points.wow) / 4,
        });
      }
      break;
    }

    case "graders.profiled":
      for (const g of event.payload.graders) {
        const grader = state.graders[g.graderId];
        if (!grader) continue;
        grader.favouritism = {
          ownFamilyN: grader.favouritism.ownFamilyN + g.favouritismDelta.ownFamilyN,
          ownFamilySumZ: grader.favouritism.ownFamilySumZ + g.favouritismDelta.ownFamilySumZ,
          anchorN: grader.favouritism.anchorN + g.favouritismDelta.anchorN,
          anchorSumZ: grader.favouritism.anchorSumZ + g.favouritismDelta.anchorSumZ,
        };
        grader.rounds += 1;
        grader.lastMeanGiven = g.meanGiven;
        grader.lastSdGiven = g.sdGiven;
        grader.lastFavouritism = g.favouritism;
      }
      break;

    case "idea.scored": {
      const idea = state.ideas[event.payload.ideaId];
      if (idea) idea.score = event.payload.score;
      const league = state.leagues[event.payload.league];
      league.length = addRegressionPoint(
        league.length,
        event.payload.wordCount,
        event.payload.score.overallZBeforeLength,
      );
      league.scoredIdeas += 1;
      break;
    }

    case "idea.launched": {
      const idea = state.ideas[event.payload.ideaId];
      if (idea) {
        idea.launchRank = event.payload.rank;
        idea.reveal = event.payload.reveal;
      }
      round?.launched.push(event.payload.ideaId);
      break;
    }

    case "call.queued":
      state.calls[event.payload.callId] = {
        callId: event.payload.callId,
        roundId: event.roundId,
        towerId: event.towerId,
        agentId: event.actorId,
        providerId: event.payload.providerId,
        model: event.payload.model,
        purpose: event.payload.purpose,
        state: "queued",
        waitReason: event.payload.waitReason,
        cached: false,
        queuedAt: event.ts,
        startedAt: null,
      };
      break;

    case "call.started": {
      const existing = state.calls[event.payload.callId];
      state.calls[event.payload.callId] = {
        callId: event.payload.callId,
        roundId: event.roundId,
        towerId: event.towerId,
        agentId: event.actorId,
        providerId: event.payload.providerId,
        model: event.payload.model,
        purpose: event.payload.purpose,
        state: "running",
        waitReason: null,
        cached: event.payload.cached,
        queuedAt: existing?.queuedAt ?? event.ts,
        startedAt: existing?.startedAt ?? event.ts,
      };
      break;
    }

    case "call.finished": {
      const p = event.payload;
      delete state.calls[p.callId];
      const tokens = totalTokens(p.usage);
      const pizzas = p.cached ? 0 : pizzasFor(tokens);
      if (tower) {
        if (p.cached) tower.totals.cachedCalls += 1;
        else {
          tower.totals.calls += 1;
          tower.totals.tokens += tokens;
          tower.totals.pizzas += pizzas;
          tower.totals.costUsd += p.costUsd ?? 0;
          tower.totals.equivCostUsd += p.equivCostUsd ?? 0;
        }
      }
      if (round && event.towerId) {
        const usage = roundUsage(round, event.towerId);
        if (p.cached) usage.cachedCalls += 1;
        else {
          usage.calls += 1;
          usage.tokens += tokens;
          usage.costUsd += p.costUsd ?? 0;
          usage.equivCostUsd += p.equivCostUsd ?? 0;
          usage.ms += p.durationMs;
        }
      }
      if (agent && !p.cached) agent.tokens += tokens;
      if (tower && event.roundId && !p.cached && p.providerId !== "mock")
        noteOutcome(tower, p.model, "ok", event.ts, event.roundId);
      state.recentCalls.push({
        callId: p.callId,
        roundId: event.roundId,
        towerId: event.towerId,
        agentId: event.actorId,
        providerId: p.providerId,
        model: p.model,
        purpose: p.purpose,
        usage: p.usage,
        tokens,
        pizzas,
        costUsd: p.costUsd,
        equivCostUsd: p.equivCostUsd,
        durationMs: p.durationMs,
        cached: p.cached,
        finishedAt: event.ts,
      });
      if (state.recentCalls.length > RECENT_CALLS_KEPT) {
        state.recentCalls.splice(0, state.recentCalls.length - RECENT_CALLS_KEPT);
      }
      break;
    }

    case "call.failed":
      if (!event.payload.willRetry) {
        delete state.calls[event.payload.callId];
        if (letGo(event.payload)) break;
        if (tower) tower.totals.failedCalls += 1;
        // A round's call the model itself failed: too slow, unreachable or broken, or its answer unusable.
        const p = event.payload;
        // A refusal of the model itself counts whatever its kind: another model is the fix (decision 395).
        const outcome: ModelOutcome | null = p.refused
          ? "refused"
          : p.kind === "timeout"
            ? "timeout"
            : // `unavailable` is the provider down or keyless: the tower stops for it, the model isn't to blame.
              p.kind === "provider_error"
              ? "error"
              : p.kind === "invalid_output"
                ? "invalid"
                : null;
        if (tower && event.roundId && outcome && p.started && p.providerId !== "mock")
          noteOutcome(tower, p.model, outcome, event.ts, event.roundId);
        if (round && event.towerId) roundUsage(round, event.towerId).failedCalls += 1;
      }
      break;

    case "usage.limit_hit":
      if (tower) tower.limitHit = { ...event.payload, at: event.ts };
      break;

    case "usage.limit_cleared":
      if (tower) tower.limitHit = null;
      break;

    case "usage.plan_read":
      if (event.payload.ok) delete state.planLast;
      else if (state.planUsage?.ok) state.planLast = state.planUsage;
      state.planUsage = { ...event.payload, readAt: event.ts };
      break;

    // Coins went with decision 496; an older town's payments are read past.
    case "payment.made":
      break;

    case "xp.gained": {
      if (agent) agent.xp += event.payload.amount;
      const picked = event.payload.ideaId ? state.ideas[event.payload.ideaId] : undefined;
      if (picked) picked.pickRewarded = true;
      break;
    }

    case "agent.level_up":
      if (agent) {
        agent.level = event.payload.level;
        agent.profile = { ...agent.profile, title: event.payload.title };
      }
      break;

    case "award.given": {
      if (agent)
        agent.awards.push({ award: event.payload.award, kind: event.payload.kind, roundId: event.roundId });
      const idea = event.payload.ideaId ? state.ideas[event.payload.ideaId] : undefined;
      if (idea) idea.awards.push(event.payload.award);
      break;
    }

    case "tower.status_changed":
      if (tower) {
        tower.status = event.payload.status;
        tower.statusReason = event.payload.reason;
        tower.backAt = event.payload.backAt;
        tower.statusSince = event.ts;
        // Open again: the failure its staff and judges stopped on is over. It stood beside their names for as
        // long as no round came (the pass of 2026-12-23).
        if (event.payload.status === "open") {
          const people = [
            ...tower.agentIds.map((id) => state.agents[id]),
            ...Object.values(state.judges).filter((j) => j.towerId === tower.id),
          ];
          for (const who of people) if (who?.activity.state === "blocked") who.activity = idle(event.ts);
        }
      }
      break;

    case "text.style_checked":
      if (round && event.payload.action === "accepted_miss") round.styleMisses += 1;
      break;

    case "user.voted": {
      const idea = state.ideas[event.payload.ideaId];
      if (idea) {
        idea.vote = event.payload.vote;
        markMade(state, idea, "thumb", event.payload.waits === true);
      }
      break;
    }

    case "round.grades_shown":
      if (round) {
        round.gradesHidden = false;
        if (event.payload.marked < event.payload.of) round.shownEarly = true;
      }
      break;

    case "round.stop_asked":
      if (round?.status === "running") round.stopping = true;
      break;

    case "round.grading_again":
      if (round) {
        round.gradingAgain = true;
        const { marked, of } = marksMade(state, round.id);
        // No grade of a round shows before its ideas are answered, whenever it comes.
        round.gradesHidden = event.payload.marksFirst && marked < of;
      }
      break;

    case "round.graded_again":
      if (round) {
        delete round.gradingAgain;
        if (event.payload.summary) round.summary = event.payload.summary;
        if (nobodyGraded(state, round)) round.gradesHidden = false;
        // Every answer may have been given meanwhile, and then there is nothing left to wait for.
        showGradesIfMarked(state, round);
        for (const { agentId } of round.roster) {
          const a = state.agents[agentId];
          if (a) a.activity = idle(event.ts);
        }
        for (const j of Object.values(state.judges))
          if (j.activity.state !== "idle") j.activity = idle(event.ts);
      }
      break;

    case "round.owner_idea":
      if (event.roundId) {
        state.ownerIdeas ??= {};
        state.ownerIdeas[event.roundId] = { text: event.payload.text, at: event.ts };
      }
      break;

    case "round.owner_idea_graded": {
      const own = event.roundId ? state.ownerIdeas?.[event.roundId] : undefined;
      if (own) own.graded = event.payload;
      break;
    }

    case "shortlist.picked": {
      const pick: OwnerPick = {
        ideaIds: event.payload.ideaIds,
        pickedId: event.payload.pickedId,
        skipped: event.payload.skipped ?? false,
        at: event.ts,
      };
      const key = pickKey(pick.ideaIds);
      state.shortlistPicks = state.shortlistPicks.filter((p) => pickKey(p.ideaIds) !== key);
      state.shortlistPicks.push(pick);
      if (state.shortlistPicks.length > PICKS_KEPT) state.shortlistPicks.shift();
      break;
    }

    case "round.ranked":
      if (round) {
        const { order } = event.payload;
        const before = round.ranking;
        round.ranking = {
          order,
          // Blind while the round's grades are hidden: the order was not led by them. The same order
          // saved again (nothing moved, or a second window) is still the one made blind.
          blind:
            round.gradesHidden ||
            (before?.blind === true && !before.skipped && before.order.join("|") === order.join("|")),
          skipped: event.payload.skipped ?? false,
          at: event.ts,
        };
        // A whole order is the fuller record and stands for the round's marks (decision 272), so
        // saving one shows the grades as marking every idea does; a skip doesn't (decision 369).
        if (!round.ranking.skipped && round.status === "finished") round.gradesHidden = false;
      }
      break;

    case "idea.status_changed": {
      const idea = state.ideas[event.payload.ideaId];
      if (idea) {
        // The reason an idea was set aside outlives a change of mind (the recheck of 2026-12-23).
        if (idea.statusReason && (idea.status === "shelve" || idea.status === "reject"))
          idea.setAsideBefore = [
            ...(idea.setAsideBefore ?? []),
            { status: idea.status, reason: idea.statusReason, at: idea.statusAt ?? event.ts },
          ];
        // Only there when it is so: a log from before it replays to the very state it had.
        if (event.payload.unsave) idea.unsaved = true;
        else delete idea.unsaved;
        // Rejected, and pressed again: it goes back to where it was.
        if (event.payload.status !== "reject") delete idea.savedBefore;
        else if (idea.status === "shortlist" || idea.status === "build") idea.savedBefore = true;
        idea.status = event.payload.status;
        markMade(state, idea, "status");
      }
      break;
    }

    case "settings.changed":
      state.settings[event.payload.key] = event.payload.value;
      // An AI that is paid for by the request is shown, limited and counted as one, whichever way it was founded (629).
      if (event.payload.key === CLAUDE_PAYS)
        for (const tower of Object.values(state.towers))
          if (tower.providerId === "claude-cli")
            tower.policy = claudePaysBy(state.settings) === "key" ? "api" : "subscription";
      break;
  }

  // The game layer and the town: staff, money, mood, notebooks, seasons, buildings, town points.
  applyGameEvent(state, event);

  if (event.type === "season.reckoned") tellAgain(state, event.payload);

  const item = feedFor(event, state);
  if (item) {
    state.feed.push(item);
    if (state.feed.length > FEED_KEPT) state.feed.splice(0, state.feed.length - FEED_KEPT);
  }
}

/** The feed's lines of a season's end, as they are once its prizes were worked out again: who won, and who has which. */
function tellAgain(state: WorldState, { season, standings, awards }: PayloadOf<"season.reckoned">): void {
  const ended = state.game.seasons.find((s) => s.season === season)?.endedAt;
  if (ended === undefined) return;
  const first = standings[0];
  const over = state.feed.find((f) => f.kind === "season.ended" && f.ts === ended);
  if (over) over.text = seasonOver(first && state.towers[first.towerId]?.name, first?.points ?? 0);
  // A prize is written down in the moment before the end.
  const gone = (f: FeedItem): boolean =>
    f.kind === "award.given" &&
    f.level === "milestone" &&
    f.ts <= ended &&
    ended - f.ts < 60_000 &&
    !awards.some((a) => a.agentId === f.agentId && f.text.startsWith(`${a.award} goes to `));
  state.feed = state.feed.filter((f) => !gone(f));
}

/** Build a state from a whole log. */
export function reduceEvents(events: Iterable<AppEvent>, into: WorldState = initialState()): WorldState {
  for (const event of events) applyEvent(into, event);
  return into;
}

/** The running round, if any. */
export function runningRound(state: WorldState): RoundState | null {
  const round = state.currentRoundId ? state.rounds[state.currentRoundId] : undefined;
  return round && round.status === "running" ? round : null;
}

export function latestRound(state: WorldState): RoundState | null {
  const id = state.roundOrder[state.roundOrder.length - 1];
  return id ? (state.rounds[id] ?? null) : null;
}

/** Ideas that count on the board: not merged away as a duplicate. */
export function boardIdeas(state: WorldState): IdeaState[] {
  return state.ideaOrder.map((id) => state.ideas[id] as IdeaState).filter((i) => i.mergedInto === null);
}
