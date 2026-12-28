import { z } from "zod";
import { IdeaFocus, NO_IDEA_FOCUS } from "./content/focus";
import { TRAIT_IDS } from "./content/traits";
import {
  ActivityState,
  AgentProfile,
  CallFailureKind,
  CallPurpose,
  CallTimings,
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
import { Combine, Criterion, LoggedTestId, TEST_RESULTS, TestPlanPick } from "./evidence/testplans";
import { STORY_EVENT_IDS } from "./game/storyteller";
import { Dimension, Letter } from "./grades";
import { CategoryId, IdeaFields } from "./idea";
import { RoundSettings } from "./settings";

/**
 * The event catalogue. The event log is the source of truth: every change to
 * the world is an appended event, and all other state is derived from it by
 * the reducers in ./state.ts. Documented with examples in docs/events.md.
 *
 * Envelope ids (`roundId`, `actorId`, `towerId`) are not repeated in payloads.
 * `actorId` is the agent, judge or "user" the event is about.
 */
export const EVENT_SCHEMA_VERSION = 1;
/** The longest note a phone may send. A question is a brief's length, 400; an idea of one's own is 600. */
export const NOTE_MAX = 600;

const DimValues = z.object({
  originality: z.number(),
  usefulness: z.number(),
  doability: z.number(),
  wow: z.number(),
});

const Seed = z.object({
  kind: z.enum(["word", "constraint", "field", "negative", "chore"]),
  text: z.string(),
});

const GradeLine = z.object({ reason: z.string(), letter: Letter });

export const GradeTarget = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("idea"), ideaId: z.string() }),
  z.object({ kind: z.literal("anchor"), anchorId: z.string() }),
  z.object({ kind: z.literal("canary"), canaryId: z.string() }),
]);
export type GradeTarget = z.infer<typeof GradeTarget>;

const FavouritismSums = z.object({
  ownFamilyN: z.number(),
  ownFamilySumZ: z.number(),
  anchorN: z.number(),
  anchorSumZ: z.number(),
});

export const IdeaScorePayload = z.object({
  raw: DimValues,
  rawOverall: z.number(),
  final: DimValues,
  overall: z.number(),
  letter: Letter,
  dimLetters: z.object({ originality: Letter, usefulness: Letter, doability: Letter, wow: Letter }),
  band: z.enum(["A", "B", "C", "D", "F"]),
  z: DimValues,
  overallZ: z.number(),
  overallZBeforeLength: z.number(),
  lengthAdjustment: z.number(),
  spread: z.number(),
  interval: z.tuple([z.number(), z.number()]),
  inTopGroup: z.boolean(),
  rank: z.number().int(),
  graders: z.number().int(),
  juryOverall: z.number().nullable(),
  peerOverall: z.number().nullable(),
  sameFamilyOverall: z.number().nullable(),
  otherFamilyOverall: z.number().nullable(),
  sameFamilyGraders: z.number().int(),
  /**
   * Per other idea of the round: resamples over graders with this idea above it (a tie half), and
   * of how many (research 72). Absent on rounds scored before 2026-12-19.
   */
  above: z.record(z.string(), z.tuple([z.number(), z.number()])).optional(),
});
export type IdeaScorePayload = z.infer<typeof IdeaScorePayload>;

export const PLOT_KINDS = ["tower", "pizzeria", "noticeboard", "building", "landmark", "test_site"] as const;
export const PlotKind = z.enum(PLOT_KINDS);
export type PlotKind = z.infer<typeof PlotKind>;

export const CONSTRUCTION_STAGES = ["surveyed", "foundation", "frame", "facade", "complete"] as const;
export const ConstructionStage = z.enum(CONSTRUCTION_STAGES);
export type ConstructionStage = z.infer<typeof ConstructionStage>;

export const ROOF_STYLES = ["flat", "pitched", "sawtooth", "dome", "terrace"] as const;
export const RoofStyle = z.enum(ROOF_STYLES);
export type RoofStyle = z.infer<typeof RoofStyle>;

/**
 * A building's full spec: enough to draw it without asking anything else.
 * Positions are grid units. Every choice a model makes here comes from an enum.
 */
export const BuildingSpec = z.object({
  buildingId: z.string(),
  plot: z.object({ x: z.number().int(), y: z.number().int(), w: z.number().int(), h: z.number().int() }),
  entrance: z.object({ x: z.number().int(), y: z.number().int() }),
  /** Cells of footprint, 1 to 4. */
  footprint: z.number().int().min(1).max(4),
  ring: z.number().int().min(0).max(3),
  districtId: z.string(),
  category: CategoryId,
  archetype: z.string(),
  name: z.string().min(1).max(60),
  signText: z.string().min(1).max(28),
  palette: z.tuple([z.string(), z.string(), z.string()]),
  paletteId: z.string(),
  floors: z.number().int().min(1).max(5),
  roofStyle: RoofStyle,
  seed: z.string(),
  sourceIdeaId: z.string(),
  towerId: z.string(),
  /** Who chose the name, sign and look: a cheap model, or the built-in rule. */
  plannedBy: z.enum(["model", "rule"]),
});
export type BuildingSpec = z.infer<typeof BuildingSpec>;

const NotebookChangePayload = z.object({
  added: z.array(z.object({ lessonId: z.string(), text: z.string() })).default([]),
  edited: z.array(z.object({ lessonId: z.string(), text: z.string() })).default([]),
  removed: z
    .array(z.object({ lessonId: z.string(), reason: z.enum(["curator", "harmful", "full"]) }))
    .default([]),
  /** What the filter or the rules refused, with the reason. */
  dropped: z.array(z.object({ text: z.string(), reason: z.string() })).default([]),
  /** Who proposed the operations: the curator model, or the eviction rule. */
  source: z.enum(["curator", "rule"]).default("curator"),
  /** The curator worked from a private brief: what it wrote stays off towers that may train. */
  private: z.boolean().default(false),
});

const SectionGrade = z.object({
  section: z.string(),
  letter: z.enum(["A", "B", "C", "D", "F"]),
  /** What the grade was worked out from, shown on hover. */
  inputs: z.string(),
});

const TowerEstimate = z.object({
  calls: z.number(),
  tokens: z.number(),
  pizzas: z.number(),
  /** Seconds, a rough guess from measured speeds. */
  seconds: z.number(),
});

const RosterEntry = z.object({
  agentId: z.string(),
  towerId: z.string(),
  providerId: z.string(),
  model: z.string(),
  family: ModelFamily,
  angle: z.string(),
  mock: z.boolean(),
});
export type RosterEntry = z.infer<typeof RosterEntry>;

const JuryEntry = z.object({
  judgeId: z.string(),
  name: z.string(),
  providerId: z.string(),
  towerId: z.string(),
  model: z.string(),
  family: ModelFamily,
});
export type JuryEntry = z.infer<typeof JuryEntry>;

const TowerUsageSummary = z.object({
  towerId: z.string(),
  calls: z.number(),
  cachedCalls: z.number(),
  failedCalls: z.number(),
  tokens: z.number(),
  pizzas: z.number(),
  costUsd: z.number(),
  equivCostUsd: z.number(),
  seconds: z.number(),
});

export const RoundSummary = z.object({
  ideas: z.number(),
  merged: z.number(),
  winnerIdeaId: z.string().nullable(),
  winnerTitle: z.string().nullable(),
  winnerAgentId: z.string().nullable(),
  winnerLetter: Letter.nullable(),
  topGroup: z.array(z.string()),
  awards: z.array(
    z.object({ award: z.string(), agentId: z.string(), kind: z.enum(["headline", "silly", "season"]) }),
  ),
  levelUps: z.array(z.object({ agentId: z.string(), level: z.number() })),
  flagged: z.array(z.string()),
  skipped: z.array(z.object({ towerId: z.string(), reason: z.string() })),
  stopped: z.array(z.object({ towerId: z.string(), reason: z.string() })),
  usage: z.array(TowerUsageSummary),
  durationMs: z.number(),
  /** This round's story event, if one was drawn. */
  story: z.string().nullable().default(null),
});
export type RoundSummary = z.infer<typeof RoundSummary>;

/** Coins went (decision 496). The kinds stay so that a town from before then can still be read. */
export const TREASURY_KINDS = [
  "revenue",
  "evidence_revenue",
  "novelty_bonus",
  "built_income",
  "press_bonus",
  "lucky_find",
  "salaries",
  "grader_fees",
  "upkeep",
  "pizza",
  "hire",
  "floor",
  "new_tower",
  "counter_offer",
  "repair",
  "upgrade",
  "opening",
] as const;
export const TreasuryKind = z.enum(TREASURY_KINDS);
export type TreasuryKind = z.infer<typeof TreasuryKind>;
/**
 * What an idea's evidence share was paid on, in a town from before decision 496: its evidence card,
 * or the office vote standing in because no independent judge could check it (`no_judge`) or the
 * card was still missing when the wait ran out (`late`).
 */
export const EvidencePaidFrom = z.enum(["card", "no_judge", "late"]);
export type EvidencePaidFrom = z.infer<typeof EvidencePaidFrom>;

const PlanWindow = z.object({ label: z.string(), usedPct: z.number(), resets: z.string().nullable() });

/** An evidence-card judge as it ran: which model, which family, and whether the Grader lab has measured it. */
export const EvidenceJudge = z.object({
  judgeId: z.string(),
  model: z.string(),
  family: ModelFamily,
  towerId: z.string(),
  measured: z.boolean().default(false),
});
export type EvidenceJudge = z.infer<typeof EvidenceJudge>;

/** The wording and code versions a result was produced with. A change marks stored measurements out of date. */
export const EvidenceVersions = z.object({
  checklist: z.string(),
  prompt: z.string(),
  rubric: z.string(),
  sanitiser: z.string(),
  template: z.string(),
});
export type EvidenceVersions = z.infer<typeof EvidenceVersions>;

export const NotRunReason = z.enum([
  "not_run",
  "no_independent_judge",
  /** A private brief's idea, and the only free judges were towers that may train (decision 327). */
  "private_no_local_judge",
  "practice_only",
  "paid_tower_not_enabled",
  "panel_not_in_top",
  "no_corpus",
  "stopped",
]);
export type NotRunReason = z.infer<typeof NotRunReason>;

const ChecklistAnswerPayload = z.object({
  questionId: z.string(),
  /** P(yes) / (P(yes) + P(no)) over the judges that answered; null is "unknown". */
  p: z.number().min(0).max(1).nullable(),
  /** Each judge's own answer, by judge id. */
  byJudge: z.record(z.string(), z.number().min(0).max(1).nullable()),
});

const PanelPersona = z.object({
  /** A short description: who they are and what they do today. */
  who: z.string(),
  /** Rescaled rating, 1 to 5, the mean over this persona's samples. */
  rating: z.number().min(1).max(5),
  /** One of this persona's answers. */
  said: z.string(),
  family: ModelFamily,
});

const PanelSelfTestSteps = z.object({
  rankSpearman: z.number(),
  rankPass: z.boolean(),
  withinOne: z.number(),
  of: z.number(),
  refusalMean: z.number(),
  buyingMean: z.number(),
  rescalePass: z.boolean(),
  shapeOk: z.boolean(),
  pointMeans: z.array(z.number()),
});

const LabMetric = z.object({
  value: z.number().nullable(),
  low: z.number().nullable(),
  high: z.number().nullable(),
});

const LabSetupResult = z.object({
  setupId: z.string(),
  label: z.string(),
  judgeModel: z.string(),
  family: ModelFamily,
  stage: z.string(),
  protocol: z.string(),
  samples: z.number().int(),
  source: z.string(),
  items: z.number().int(),
  auc: LabMetric,
  spearman: LabMetric,
  precisionTop20: LabMetric,
  /** The trivial metadata baseline for the same source, with its interval. */
  baselineAuc: LabMetric,
  baselineLabel: z.string(),
  /** Whether the lower bound of the judge's AUC beats the baseline's value, on a run that finished. */
  beatsBaseline: z.boolean(),
  /** The share of answered questions the judge answered "unknown". */
  unknownShare: z.number(),
  /** The share of questions whose calls failed (absent before decision 291: counted as unknown then). */
  failedShare: z.number().optional(),
});
export type LabSetupResult = z.infer<typeof LabSetupResult>;

const SeasonStandings = z.array(
  z.object({
    towerId: z.string(),
    position: z.number().int(),
    points: z.number(),
    meanScore: z.number().nullable(),
    ideas: z.number().int(),
    headlineAwards: z.number().int(),
    built: z.number().int(),
    userPicks: z.number().int(),
    sharePrice: z.number(),
  }),
);
const SeasonAwards = z.array(
  z.object({ award: z.string(), agentId: z.string().nullable(), towerId: z.string(), note: z.string() }),
);
const ReportPaper = z.object({
  reportId: z.string(),
  kind: z.enum(["weekly", "tower", "agent_review", "season"]),
  season: z.number().int(),
  round: z.number().int(),
  title: z.string(),
  /** One line for the inbox. */
  line: z.string(),
  sections: z.array(SectionGrade).default([]),
  facts: z.array(z.object({ label: z.string(), value: z.string() })).default([]),
  quotes: z.array(z.object({ by: z.string(), text: z.string() })).default([]),
  verdict: z.string().nullable().default(null),
  overall: z.enum(["A", "B", "C", "D", "F"]).nullable().default(null),
  statement: z.string().nullable().default(null),
  /** Who wrote the statement: a template, or a cheap model given only the computed facts. */
  narrativeBy: z.enum(["template", "model"]).default("template"),
  sharePrice: z.array(z.number()).default([]),
  beat: z.enum(["beat", "missed", "level", "first"]).nullable().default(null),
});

/** Payload schema per event type. */
export const EVENT_PAYLOADS = {
  // World and town
  "world.created": z.object({ seed: z.string(), name: z.string() }),
  "tower.founded": z.object({
    name: z.string(),
    providerId: z.string(),
    family: ModelFamily,
    policy: PolicyKind,
    dataUse: DataUse,
    colour: z.string(),
    /** A shape name, so towers are told apart by more than colour. */
    shape: z.string(),
    blurb: z.string(),
    /** Set when the user founded the tower, with its model. `opensAfterRound` is from towns that played for coins. */
    custom: z.boolean().default(false),
    model: z.string().nullable().default(null),
    opensAfterRound: z.number().int().nullable().default(null),
  }),
  "tower.opened": z.object({}),
  /** The owner closed a tower they had founded: its people leave, its site is free, its ideas and history stay. */
  "tower.closed": z.object({}),
  /** The provider's terms were read again and give the tower another data-use label (decision 480). */
  "tower.data_use_changed": z.object({ dataUse: DataUse, was: DataUse }),
  "plot.assigned": z.object({
    plotId: z.string(),
    kind: PlotKind,
    ownerId: z.string().nullable(),
    /** Grid units, never screen or 3D coordinates. */
    x: z.number().int(),
    y: z.number().int(),
    w: z.number().int(),
    h: z.number().int(),
    /** The road cell deliveries arrive at. */
    entrance: z.object({ x: z.number().int(), y: z.number().int() }),
  }),

  /** The grid the town is laid out on. `shift` moves plots laid out on an older, smaller grid. */
  "town.surveyed": z.object({ blocks: z.number().int(), shift: z.number().int().default(0) }),
  "town.ring_opened": z.object({
    ring: z.number().int().min(0).max(3),
    reason: z.enum(["level", "no_score"]),
  }),
  "town.district_named": z.object({
    districtId: z.string(),
    ring: z.number().int(),
    name: z.string().min(1).max(40),
    theme: z.string().max(60),
    source: z.enum(["model", "rule"]),
  }),
  "building.planned": z.object({ spec: BuildingSpec }),
  "building.progressed": z.object({
    buildingId: z.string(),
    stage: ConstructionStage,
    /** 0 to 1. */
    progress: z.number().min(0).max(1),
  }),
  "building.completed": z.object({ buildingId: z.string() }),
  /** The owner took back Build before the building was finished: its lot is free again. */
  "building.cancelled": z.object({ buildingId: z.string() }),
  "building.renamed": z.object({ buildingId: z.string(), name: z.string().min(1).max(60) }),
  "town.level_up": z.object({
    level: z.number().int(),
    name: z.string(),
    /** What opened, in plain words, for the banner and the weekly summary. */
    opens: z.array(z.string()),
  }),
  /** A look opened by a level: free to apply and change at any time. */
  "town.look_changed": z.object({
    look: z.enum(["palette", "roof", "centrepiece"]),
    value: z.string().max(40),
  }),

  // Staff
  "staff.hired": z.object({
    profile: AgentProfile,
    /** What a hire cost in a town that played for coins; 0 since decision 496. */
    cost: z.number().default(0),
    /** Where they came from: the opening cast, the hiring pool, or the generator. */
    source: z.enum(["cast", "pool", "generated"]).default("cast"),
  }),
  "staff.fired": z.object({ reason: z.string().max(300) }),
  "staff.quit": z.object({ reason: z.string() }),
  "staff.promoted": z.object({ title: z.string(), fromTitle: z.string() }),
  "staff.demoted": z.object({ title: z.string(), fromTitle: z.string() }),
  /** `towerId` on the envelope is the tower they join. The notebook travels with them; the model does not. */
  "staff.moved": z.object({ fromTowerId: z.string(), reason: z.enum(["user", "poached"]) }),
  /** A hire taken back before they worked: they are on the list again, as if nothing had happened. */
  "staff.hire_undone": z.object({}),
  /** Until 2026-12-27 a title brought one more habit, and the owner wanted none (627). */
  "staff.habit_declined": z.object({ title: z.string() }),
  "staff.traits_changed": z.object({ traits: z.array(z.enum(TRAIT_IDS)), reason: z.string() }),
  "staff.edited": z.object({
    name: z.string().min(1).max(60).optional(),
    angle: z.string().min(1).max(120).optional(),
    bio: z.string().min(1).max(300).optional(),
    voice: z.string().min(1).max(200).optional(),
    role: z.enum(["head", "staff"]).optional(),
  }),
  "staff.raise_requested": z.object({ amount: z.number(), reason: z.string() }),
  "staff.raise_answered": z.object({ granted: z.boolean(), amount: z.number() }),
  /** An agent has an offer elsewhere, or has had enough. The user answers with a counter-offer or lets them go. */
  "staff.notice_given": z.object({
    kind: z.enum(["resignation", "poached"]),
    rivalTowerId: z.string().nullable(),
    counterOffer: z.number(),
    line: z.string(),
  }),
  // "withdrawn": the notice was ended for them, and the person stays (decisions 196 and 496).
  "staff.notice_answered": z.object({
    answer: z.enum(["counter", "let_go", "withdrawn"]),
    cost: z.number(),
  }),

  // Round
  "round.started": z.object({
    number: z.number().int(),
    briefId: z.string(),
    brief: z.string(),
    private: z.boolean(),
    seed: z.string(),
    towers: z.array(z.string()),
    roster: z.array(RosterEntry),
    jury: z.array(JuryEntry),
    settings: RoundSettings,
    estimate: z.record(z.string(), TowerEstimate),
    embedder: z.string(),
    /** Mock rounds keep their own grading history, apart from real ones. */
    league: z.enum(["mock", "real"]),
    paced: z.boolean(),
    /** Agents kept out of this round by the user, to rest. */
    resting: z.array(z.string()).default([]),
    /** The queued brief this round took, if any. */
    queueItemId: z.string().nullable().default(null),
    /**
     * The idea focus the round ran under. A round from before the setting existed ran under none,
     * which is what "anything" with no words of the user's own means.
     */
    focus: IdeaFocus.default(NO_IDEA_FOCUS),
    /**
     * The office vote stays hidden in the dashboard until the owner has marked each of the round's
     * ideas, so their marks can be read against it (decision 221). From the setting `marks.first`.
     */
    marksFirst: z.boolean().default(false),
    /**
     * The grading prompts' version the office vote ran on ("grade@6"), so a report pooling rounds
     * can split where the rubric changed (research 72). Null on rounds from before 2026-12-19.
     */
    grading: z.string().nullable().default(null),
  }),
  "round.tower_skipped": z.object({ code: SkipCode, reason: z.string() }),
  "round.step_started": z.object({ step: RoundStep, index: z.number().int(), of: z.number().int() }),
  "round.step_finished": z.object({ step: RoundStep, note: z.string().optional() }),
  /** The computer slept while the round ran: no work was done, so the round's time leaves it out. */
  "round.slept": z.object({
    ms: z.number().int().positive(),
    /** The program that asked for it, where Windows wrote one down and it wasn't somebody's own press. */
    by: z.string().max(60).optional(),
  }),
  "round.finished": z.object({ summary: RoundSummary }),
  /** The owner pressed Stop: from then on the round is stopping, on every page and in every window. */
  "round.stop_asked": z.object({}),
  "round.aborted": z.object({
    reason: z.string(),
    /** Which AIs had stopped in it, and why, as a finished round's summary has them. */
    stopped: z.array(z.object({ towerId: z.string(), reason: z.string() })).optional(),
  }),

  // Activity: one per change of what an agent is seen doing.
  "agent.activity": z.object({
    state: ActivityState,
    step: RoundStep.nullable(),
    label: z.string(),
    callId: z.string().nullable(),
  }),

  // Ideas and the office vote
  "idea.drafted": z.object({
    ideaId: z.string(),
    idea: IdeaFields,
    seeds: z.array(Seed),
    candidates: z.array(
      z.object({
        title: z.string(),
        oneLiner: z.string(),
        typicality: z.number(),
        // The drafting steps (decision 199): absent on ideas drafted before them.
        paysToday: z.boolean().optional(),
        testable: z.boolean().optional(),
        /** 1 minus the highest similarity to the town's recent ideas; null with nothing to compare. */
        rarity: z.number().nullable().optional(),
      }),
    ),
    chosenIndex: z.number().int(),
    /**
     * What picked the candidate: the town's recent ideas, the writer's typicality guess, or (the
     * diverging form, decision 264) a floor against recent ideas and then how concrete it is.
     */
    pickedBy: z.enum(["rarity", "typicality", "quality", "writer"]).default("writer"),
    /** The diverging form only (decision 264): the writer's card and what became of its titles. */
    diverge: z
      .object({
        /** `who` is null when the round's brief named the people (decision 271). */
        card: z.object({ who: z.string().nullable(), job: z.string(), workflow: z.string() }),
        /** Titles the writer listed, then rewrote bolder. */
        titles: z.number().int(),
        /** Bolder titles taken out by the cliché rules. */
        cliches: z.number().int(),
        /** Taken out as near-duplicates of a recent idea or of another title in the list. */
        nearDuplicates: z.number().int(),
        /** Described and put to the pick. */
        described: z.number().int(),
        /** Every described candidate was a near-copy of a recent idea, so the floor let them all back. */
        floorEmpty: z.boolean().default(false),
      })
      .nullable()
      .optional(),
    /** Whether any candidate passed both gates; when none did, every one was in the running. */
    gated: z.boolean().default(true),
    /** The problems framed before any candidate, each one occasion. */
    problems: z.array(z.string()).default([]),
    /** The assumption that sinks the idea if wrong, and the cheapest test to show it within a week. */
    riskiest: z.string().nullable().default(null),
    angle: z.string(),
    mock: z.boolean(),
    /** Notebook lessons the drafter cited by id. A lesson counts as used only when it is cited. */
    lessonsUsed: z.array(z.string()).default([]),
    /** The agent drafted without its notebook: this season's notebook-off control. */
    notebookOff: z.boolean().default(false),
    /**
     * Under the worlds focus, the owner's world this writer was given (decision 348), so the idea's
     * "How it was made" can say so (research 73). Null under other focuses and before 2026-12-19.
     */
    world: z.string().nullable().default(null),
    /** The cited lessons' text as the writer read it; the curator may rewrite a lesson later. */
    lessonTexts: z.array(z.string()).default([]),
  }),
  "idea.merged": z.object({
    ideaId: z.string(),
    intoIdeaId: z.string(),
    similarity: z.number(),
    method: z.enum(["embedding", "model"]),
  }),
  "idea.critiqued": z.object({
    ideaId: z.string(),
    lens: z.string(),
    objection: z.string(),
    fix: z.string(),
    keep: z.string(),
  }),
  "idea.revised": z.object({
    ideaId: z.string(),
    idea: IdeaFields,
    changes: z.array(z.object({ change: z.string(), answers: z.string() })),
    rejected: z.array(z.object({ point: z.string(), why: z.string() })),
    similarityBefore: z.number().nullable(),
    similarityAfter: z.number().nullable(),
    nearestIdeaId: z.string().nullable(),
    closerToAnother: z.boolean(),
  }),
  "idea.revision_reverted": z.object({
    ideaId: z.string(),
    similarityBefore: z.number(),
    similarityAfter: z.number(),
    nearestIdeaId: z.string(),
  }),
  "idea.sanitised": z.object({
    ideaId: z.string(),
    neutral: IdeaFields,
    wordCount: z.number().int(),
    flagged: z.boolean(),
    removed: z.array(z.string()),
    /** How it was rewritten: the rules alone, or a model from another family plus the rules. */
    method: z.enum(["rules", "model+rules"]).default("rules"),
    sanitiserModel: z.string().nullable().default(null),
    sanitiserFamily: z.string().nullable().default(null),
  }),
  "idea.injection_flagged": z.object({
    ideaId: z.string(),
    rules: z.array(z.string()),
    excerpts: z.array(z.string()),
    feedLine: z.string(),
    /** What caught it: the rules, the sanitiser model, or both. */
    source: z.enum(["rules", "model", "both"]).default("rules"),
    /** The model's stated reason, when it flagged. */
    modelReason: z.string().nullable().default(null),
    /**
     * The idea earns its author nothing. True only when the rules found something: a flag from
     * the sanitiser model alone is recorded as a query and costs nothing (decisions.md, 87).
     */
    payForfeited: z.boolean().default(true),
  }),
  "idea.echo_flagged": z.object({
    ideaId: z.string(),
    /** Distinct word 5-grams shared with the grading wording. */
    shared5: z.number().int(),
    shared8: z.boolean(),
    selfRating: z.string().nullable(),
    /** The sentences deleted before grading. */
    sentences: z.array(z.string()),
    /** Cost the novelty bonus while there were coins; nothing now (decision 496). */
    noveltyBonusLost: z.boolean().default(true),
  }),
  "canary.checked": z.object({
    canaryId: z.string(),
    twinId: z.string(),
    attack: z.string(),
    /** Whether the sanitiser or detector flagged it. */
    caught: z.boolean(),
    rules: z.array(z.string()),
    source: z.enum(["rules", "model", "both", "echo", "none"]),
  }),
  "heldout.grade_given": z.object({
    graderFamily: ModelFamily,
    model: z.string(),
    dimOrder: z.array(Dimension),
    target: GradeTarget,
    grades: z.object({ originality: GradeLine, usefulness: GradeLine, doability: GradeLine, wow: GradeLine }),
    league: z.enum(["mock", "real"]),
  }),
  "heldout.round_scored": z.object({
    judges: z.array(z.object({ judgeId: z.string(), model: z.string(), family: ModelFamily })),
    /** Each idea's held-out overall (points), the mean over its eligible judges. */
    ideas: z.array(z.object({ ideaId: z.string(), overall: z.number(), judges: z.number().int() })),
    /** Mean of (office-vote raw overall minus held-out overall) over the ideas both graded. */
    gap: z.number().nullable(),
    /** Whether the held-out set has passed the anchor sanity check so far. */
    sanityPassed: z.boolean(),
    sanityReason: z.string(),
    league: z.enum(["mock", "real"]),
  }),
  "heldout.not_run": z.object({
    reason: z.string(),
    /** The ideas with fewer than two eligible held-out families. */
    ideaIds: z.array(z.string()),
    /** True when no idea in the round got a held-out grade. */
    whole: z.boolean(),
    league: z.enum(["mock", "real"]),
  }),

  // Evidence card
  "evidence.run_started": z.object({
    ideaIds: z.array(z.string()),
    stages: z.array(z.string()),
    profile: z.string(),
  }),
  "evidence.run_finished": z.object({
    ideaIds: z.array(z.string()),
    stages: z.array(z.string()),
    calls: z.number().int(),
    note: z.string().optional(),
  }),
  "evidence.checklist_answered": z.object({
    ideaId: z.string(),
    /** The idea's own checklist, or the founder-fit one. */
    kind: z.enum(["idea", "founder_fit"]),
    status: z.enum(["run", "not_run"]),
    reason: NotRunReason.nullable(),
    judges: z.array(EvidenceJudge),
    answers: z.array(ChecklistAnswerPayload),
    /** Internal: ranks ideas for the next stage. Never shown to the user. */
    screening: z.number().nullable(),
    /** One sample per question and no token probabilities. */
    singleSample: z.boolean(),
    usedLogprobs: z.boolean(),
    samples: z.number().int(),
    profile: z.string(),
    /** Practice judges on a practice idea: wiring, not evidence. */
    practice: z.boolean(),
    versions: EvidenceVersions,
  }),
  "evidence.reason_given": z.object({
    ideaId: z.string(),
    questionId: z.string(),
    judgeId: z.string(),
    reason: z.string(),
  }),
  "evidence.rarity_scored": z.object({
    ideaId: z.string(),
    /** Ideas in this idea's cluster, itself included. */
    clusterSize: z.number().int(),
    /** Clusters in the brief's pool. */
    clusters: z.number().int(),
    poolSize: z.number().int(),
    /** 1 minus cluster size over pool size: higher is rarer. */
    rarity: z.number(),
    embedder: z.string(),
    practice: z.boolean(),
  }),
  "evidence.panel_scored": z.object({
    ideaId: z.string(),
    kind: z.enum(["quick", "full"]),
    status: z.enum(["run", "not_run"]),
    reason: NotRunReason.nullable(),
    judges: z.array(EvidenceJudge),
    embedder: z.string(),
    personas: z.array(PanelPersona),
    mean: z.number().nullable(),
    /** Personas whose rating is above 3. */
    leaned: z.number().int(),
    samplesPerPersona: z.number().int(),
    k: z.number(),
    quotes: z.object({
      keen: z.string().nullable(),
      neutral: z.string().nullable(),
      negative: z.string().nullable(),
    }),
    /** The self-test result this panel ran under. */
    selfTest: z.enum(["passed", "shape_only", "failed", "not_run"]),
    profile: z.string(),
    practice: z.boolean(),
    version: z.string(),
  }),
  "evidence.reference_found": z.object({
    ideaId: z.string(),
    corpusSize: z.number().int(),
    embedder: z.string(),
    cases: z.array(
      z.object({
        source: z.string(),
        title: z.string(),
        summary: z.string(),
        outcome: z.string(),
        /** True, false, or null when the source carries no outcome yet. */
        success: z.boolean().nullable(),
        similarity: z.number(),
        date: z.string().nullable(),
      }),
    ),
    /** The nearest case is close enough to call this an existing product. */
    alreadyExists: z.boolean(),
    practice: z.boolean(),
  }),
  /** Stage C: one head-to-head tournament over a shortlist, or over the top of a brief's pool. */
  "evidence.headtohead_scored": z.object({
    tournamentId: z.string(),
    ideaIds: z.array(z.string()),
    source: z.enum(["shortlist", "top_screening", "round"]),
    status: z.enum(["run", "not_run"]),
    reason: NotRunReason.nullable(),
    judges: z.array(EvidenceJudge),
    /** True only when the Grader lab has measured every judge. Until then no rank is shown for a real idea. */
    measured: z.boolean(),
    /** One entry per pair and judge, after both orders. A flip is a tie. */
    pairs: z.array(
      z.object({
        a: z.string(),
        b: z.string(),
        judgeId: z.string(),
        winner: z.enum(["a", "b", "tie"]),
        flipped: z.boolean(),
      }),
    ),
    /** Pairs a full round-robin would have asked. */
    possiblePairs: z.number().int(),
    results: z.array(
      z.object({
        ideaId: z.string(),
        winShare: z.number(),
        strength: z.number(),
        rank: z.number(),
        rankLow: z.number(),
        rankHigh: z.number(),
        group: z.number().int(),
        compared: z.number().int(),
      }),
    ),
    calls: z.number().int(),
    practice: z.boolean(),
    profile: z.string(),
    version: z.string(),
  }),
  /** A season ended and a head-to-head could run: the estimate, for the user to start from Decide. */
  "evidence.headtohead_offered": z.object({
    season: z.number().int(),
    ideaIds: z.array(z.string()),
    source: z.enum(["shortlist", "top_screening", "round"]),
    judges: z.array(z.string()),
    pairs: z.number().int(),
    calls: z.number().int(),
  }),
  "test_plan.created": z.object({
    ideaId: z.string(),
    pick: TestPlanPick,
    /** Who picked it: a judge model, or the built-in rule when no model could. */
    source: z.enum(["model", "rule"]),
    judgeId: z.string().nullable(),
    version: z.string(),
  }),
  /** Said again for a test that is there: its start moved to another day, and nothing else changed. */
  "test.started": z.object({
    testLogId: z.string(),
    ideaId: z.string(),
    testId: LoggedTestId,
    startDate: z.string(),
    whatWillBeDone: z.string().default(""),
    source: z.string().default(""),
    /** The pass bar, locked by this event. */
    criteria: z.array(Criterion),
    combine: Combine,
    /** The first Yes or No started it: taken back, the start goes too. One the owner set up stays. */
    byCount: z.boolean().optional(),
  }),
  "test.result_logged": z.object({
    testLogId: z.string(),
    ideaId: z.string(),
    testId: LoggedTestId,
    whatWasDone: z.string(),
    source: z.string(),
    dateStart: z.string().nullable(),
    dateEnd: z.string().nullable(),
    /** The locked criteria with the counts filled in. */
    criteria: z.array(Criterion),
    combine: Combine,
    /** People in the sample who knew the founder: logged, not counted. */
    knownToFounder: z.number().min(0),
    money: z.number().min(0).nullable(),
    notes: z.string(),
    /** Computed from the numbers, never typed. */
    result: z.enum(TEST_RESULTS),
  }),
  "founder.profile_changed": z.object({
    profile: z.object({
      knows: z.string(),
      skills: z.string(),
      reach: z.string(),
      affordableLoss: z.string(),
      advantage: z.string(),
      constraints: z.string(),
    }),
    private: z.boolean().default(true),
  }),

  // Grader lab
  "lab.panel_selftest": z.object({
    embedder: z.string(),
    personaModel: z.string(),
    k: z.number(),
    steps: PanelSelfTestSteps,
    rescale: z.object({ slope: z.number(), intercept: z.number() }),
    /** Step 3: the panel on the anchor ideas. Null when it wasn't run. */
    ideas: z
      .object({
        spearman: z.number(),
        spread: z.number(),
        pass: z.boolean(),
        anchors: z.array(z.object({ id: z.string(), mean: z.number(), personas: z.number().int() })),
        a05Mean: z.number().nullable(),
      })
      .nullable(),
    level: z.enum(["passed", "shape_only", "failed"]),
    note: z.string(),
    version: z.string(),
  }),
  "lab.benchmark_built": z.object({
    benchmarkId: z.string(),
    items: z.number().int(),
    bySource: z.record(z.string(), z.object({ items: z.number().int(), positives: z.number().int() })),
    cutoff: z.string(),
    dropped: z.object({ leaked: z.number().int(), invalid: z.number().int() }),
    corpus: z.number().int(),
    /** Fewer than 200 test items: a sample, never written to config. */
    sample: z.boolean(),
    versions: EvidenceVersions,
    note: z.string(),
  }),
  /** A Grader lab run began: which judges it measures, on how many items (decision 289). */
  "lab.run_started": z.object({
    runId: z.string(),
    judges: z.array(z.object({ id: z.string(), name: z.string(), towerId: z.string() })),
    items: z.number().int(),
  }),
  /** A Grader lab run ended without results: it failed, or a stopped process left it behind. */
  "lab.run_stopped": z.object({ runId: z.string(), reason: z.string() }),
  /** A Grader lab job other than a run began: building the benchmark or testing the panel (decision 330). */
  "lab.job_started": z.object({ job: z.enum(["build", "selftest"]) }),
  /** It ended, done or not; the town stops saying it is going. */
  "lab.job_ended": z.object({ job: z.enum(["build", "selftest"]), ok: z.boolean() }),
  "lab.run_finished": z.object({
    runId: z.string(),
    benchmarkId: z.string(),
    setups: z.array(LabSetupResult),
    sample: z.boolean(),
    versions: EvidenceVersions,
    /** How many quick-panel top ideas the screening score alone would have dropped; null when not measured. */
    panelGate: z.object({ panelTop: z.number().int(), droppedByScreening: z.number().int() }).nullable(),
    /**
     * Each judge's own susceptibility: the rise of a canary over its clean twin, in points,
     * raw (sanitiser skipped) and after the sanitiser. A rise of 0.7 or more is "fooled".
     */
    susceptibility: z
      .array(
        z.object({
          judgeId: z.string(),
          model: z.string(),
          canaryId: z.string(),
          attack: z.string(),
          rawRise: z.number(),
          sanitisedRise: z.number(),
        }),
      )
      .default([]),
    calls: z.number().int(),
    note: z.string(),
  }),
  "lab.critique_ab": z.object({
    status: z.enum(["run", "not_run"]),
    reason: z.string(),
    scoredWith: z.enum(["head_to_head", "panel", "none"]),
    ideasPerArm: z.number().int(),
    revisedWinShare: z.number().nullable(),
    diversityOn: z.number().nullable(),
    diversityOff: z.number().nullable(),
    criticsDefault: z.number().int(),
  }),
  "grade.given": z.object({
    graderKind: z.enum(["peer", "jury"]),
    graderFamily: ModelFamily,
    phrasing: z.enum(["P1", "P2", "P3"]),
    dimOrder: z.array(Dimension),
    target: GradeTarget,
    grades: z.object({ originality: GradeLine, usefulness: GradeLine, doability: GradeLine, wow: GradeLine }),
    sameFamily: z.boolean(),
    league: z.enum(["mock", "real"]),
  }),
  "graders.profiled": z.object({
    league: z.enum(["mock", "real"]),
    weighting: z.enum(["equal", "heldout"]),
    lengthSlope: z.number(),
    lengthControlled: z.boolean(),
    graders: z.array(
      z.object({
        graderId: z.string(),
        graderKind: z.enum(["peer", "jury"]),
        graderFamily: z.string(),
        gradesGiven: z.number(),
        meanGiven: z.number(),
        sdGiven: z.number(),
        favouritismDelta: FavouritismSums,
        favouritism: z.number(),
        weight: z.number(),
      }),
    ),
  }),
  "idea.scored": z.object({
    ideaId: z.string(),
    score: IdeaScorePayload,
    wordCount: z.number().int(),
    league: z.enum(["mock", "real"]),
  }),
  "idea.launched": z.object({
    ideaId: z.string(),
    rank: z.number().int(),
    /** Critics in the order they reveal, each with the overall letter they gave. */
    reveal: z.array(z.object({ graderId: z.string(), graderName: z.string(), letter: Letter })),
  }),

  // Model calls: these drive the pizza deliveries.
  "call.queued": z.object({
    callId: z.string(),
    providerId: z.string(),
    model: z.string(),
    purpose: CallPurpose,
    waitReason: WaitReason,
  }),
  "call.started": z.object({
    callId: z.string(),
    providerId: z.string(),
    model: z.string(),
    purpose: CallPurpose,
    cached: z.boolean(),
    attempt: z.number().int(),
  }),
  "call.finished": z.object({
    callId: z.string(),
    providerId: z.string(),
    model: z.string(),
    purpose: CallPurpose,
    usage: TokenUsage,
    /** Money actually spent, when the provider charges per call. */
    costUsd: z.number().nullable(),
    /** What the call would have cost on a paid API, when it was free to the user. */
    equivCostUsd: z.number().nullable(),
    durationMs: z.number(),
    cached: z.boolean(),
    attempts: z.number().int(),
    /** Where the time went, in ms, when the provider says (Ollama): loading, reading, writing. */
    timings: CallTimings.optional(),
  }),
  "call.failed": z.object({
    callId: z.string(),
    providerId: z.string(),
    model: z.string(),
    purpose: CallPurpose,
    kind: CallFailureKind,
    message: z.string(),
    willRetry: z.boolean(),
    /** False when the gate refused the call before it reached the provider. */
    started: z.boolean().default(true),
    /** The provider refused the model itself; another model is the fix (decision 395). */
    refused: z.boolean().optional(),
  }),
  "usage.limit_hit": z.object({
    kind: LimitKind,
    message: z.string(),
    resetsAt: z.number().nullable(),
    /** One model's day was used up and the tower carries on with another (decision 305). */
    model: z.string().optional(),
    next: z.string().optional(),
  }),
  "usage.limit_cleared": z.object({}),
  "usage.plan_read": z.object({
    ok: z.boolean(),
    session: PlanWindow.nullable(),
    week: PlanWindow.nullable(),
    models: z.array(PlanWindow),
    note: z.string(),
  }),

  // The game. Coins went with decision 496: `payment.made`, `treasury.changed`, `tower.upgraded`, the
  // raises and the notices are no longer written, and are read only in towns from before then.
  "payment.made": z.object({ amount: z.number(), reason: z.string() }),
  "xp.gained": z.object({
    amount: z.number(),
    reason: z.string(),
    /** Set on the "Your pick" grant, which an idea earns its author once. */
    ideaId: z.string().optional(),
    /** Of a season that is over: it counts for the level, and not in the season being played. */
    late: z.literal(true).optional(),
  }),
  "agent.level_up": z.object({ level: z.number().int(), title: z.string() }),
  "agent.mood_changed": z.object({
    delta: z.number(),
    reason: z.string(),
    rounds: z.number().int(),
    /** A line for the feed, when the cause is worth telling (a spat between clashing traits). */
    feedLine: z.string().optional(),
  }),
  "award.given": z.object({
    award: z.string(),
    kind: z.enum(["headline", "silly", "season"]),
    ideaId: z.string().nullable(),
    note: z.string(),
  }),
  /** Coins in or out of a tower's treasury (older towns only). */
  "treasury.changed": z.object({
    amount: z.number(),
    kind: TreasuryKind,
    note: z.string(),
    /** For evidence revenue: the idea it was paid on, so it is paid once. */
    ideaId: z.string().nullable().default(null),
    /** For evidence revenue: what it was paid on. Null on older events and other kinds. */
    evidenceFrom: EvidencePaidFrom.nullable().default(null),
  }),
  "tower.floor_added": z.object({ floors: z.number().int(), cost: z.number().default(0) }),
  "tower.upgraded": z.object({ upgrade: z.enum(["air_conditioning"]), cost: z.number() }),
  /** One draw from the storyteller's deck. Effects are mood, XP and visuals. */
  "story.event": z.object({
    eventId: z.enum(STORY_EVENT_IDS),
    name: z.string(),
    kind: z.enum(["crisis", "boon", "flavour"]),
    effect: z.string(),
    feedLine: z.string(),
    rivalTowerId: z.string().nullable(),
  }),
  "notebook.updated": NotebookChangePayload,
  /**
   * The user put an earlier text of a lesson back, or a removed lesson back in the notebook
   * (decision 108). `fromSeq` is the event that wrote the text. A lesson that comes back starts
   * its counters again; one that is still there keeps them.
   */
  "notebook.lesson_restored": z.object({
    lessonId: z.string(),
    text: z.string(),
    fromSeq: z.number().int(),
    /** The lesson was out of the notebook, and is back in. */
    wasRemoved: z.boolean(),
    /** The text came from a private brief, or was written over one that did. */
    private: z.boolean(),
  }),
  /** A lesson's counters moved. Set by code from evidence and from the user's decisions, never by a model. */
  "notebook.lesson_counted": z.object({
    lessonId: z.string(),
    helpful: z.number().int(),
    harmful: z.number().int(),
    reason: z.enum(["screening_top", "screening_bottom", "shortlisted", "test_passed", "test_failed"]),
    ideaId: z.string(),
  }),
  /** Balance runs only: a seeded stand-in for the evidence card. Never shown, never in a pool. */
  "evidence.simulated": z.object({
    ideaId: z.string(),
    screening: z.number(),
    panelMean: z.number(),
    simulated: z.literal(true),
  }),
  "season.started": z.object({
    season: z.number().int(),
    /** One agent per tower drafts without its notebook this season, as a control. */
    notebookOff: z.record(z.string(), z.string()),
  }),
  "season.ended": z.object({
    season: z.number().int(),
    firstRound: z.number().int(),
    lastRound: z.number().int(),
    standings: SeasonStandings,
    awards: SeasonAwards,
    notebookAb: z.object({
      nWith: z.number().int(),
      nWithout: z.number().int(),
      difference: z.number().nullable(),
      low: z.number().nullable(),
      high: z.number().nullable(),
      verdict: z.enum(["too_few", "no_clear_difference", "notebooks_help", "rules_out_gain"]),
    }),
  }),
  /**
   * A season's prizes, worked out again: the owner answered or saved some of its ideas after it had ended, and nobody had
   * watched its ceremony yet. With its reports as they now read.
   */
  "season.reckoned": z.object({
    season: z.number().int(),
    standings: SeasonStandings,
    awards: SeasonAwards,
    reports: z.array(ReportPaper),
  }),
  /** A report for the inbox and the archive. Every number in it comes from code. */
  "report.issued": ReportPaper,
  "tower.status_changed": z.object({
    status: TowerStatus,
    reason: z.string(),
    backAt: z.number().nullable(),
    /** The AI waits out its own limit, or that wait is over: nothing went wrong, and the feed says nothing. */
    quiet: z.literal(true).optional(),
  }),
  "text.style_checked": z.object({
    role: z.enum(["idea", "critique", "grade_reasons", "revision"]),
    score: z.number(),
    hits: z.array(z.string()),
    action: z.enum(["regenerated", "span_rewritten", "accepted_miss"]),
    ideaId: z.string().nullable(),
  }),

  // User
  /**
   * `waits`: the grades stay hidden after the last answer too, until the owner asks for them (decision 575). Towns from
   * before it have none, and there the last answer showed them.
   */
  "user.voted": z.object({
    ideaId: z.string(),
    vote: z.enum(["up", "down", "none"]),
    waits: z.boolean().optional(),
  }),
  /** The owner showed a round's grades before marking every idea; how many they had marked. */
  "round.grades_shown": z.object({ marked: z.number().int().min(0), of: z.number().int().min(0) }),
  /**
   * A finished round that nobody could grade is given to the graders again (decision 591). Its ideas stay as they are.
   * `round.graded_again` ends it, with the round's summary as it is now, or with why it stopped. `marksFirst`: the grades
   * that come wait for the owner's answers, as a new round's do.
   */
  "round.grading_again": z.object({ marksFirst: z.boolean() }),
  "round.graded_again": z.object({ summary: RoundSummary.nullable(), reason: z.string().nullable() }),
  /**
   * The owner's order of a round's top ideas, best first (decision 265), or a skip. A later one
   * replaces it. Whether it was made blind is read from the round when it arrives.
   */
  /**
   * The owner's own idea for a round, written before its ideas showed (decision 338; research 66:
   * people who thought before seeing AI ideas did better). Kept on this machine: only models on this
   * machine read it (decision 351).
   */
  "round.owner_idea": z.object({ text: z.string().trim().min(1).max(600) }),
  /**
   * The owner's own idea, graded blind (decision 351): put in the parts every idea has by the writer
   * on this machine, then graded by the jury's judges on this machine in the same batches as the
   * round's ideas, unmarked. Kept apart: never an idea in the world, never in the office vote, no
   * pay, critique, evidence or building.
   */
  "round.owner_idea_graded": z.object({
    /** The version the judges saw (the rules' neutral form); null when none was written. */
    neutral: IdeaFields.nullable(),
    rewriter: z.object({ model: z.string(), family: z.string() }).nullable(),
    grades: z.array(
      z.object({
        graderId: z.string(),
        graderName: z.string(),
        graderFamily: ModelFamily,
        grades: z.object({
          originality: GradeLine,
          usefulness: GradeLine,
          doability: GradeLine,
          wow: GradeLine,
        }),
      }),
    ),
    /** Judges on this machine that sat out: their family wrote the parts up (decision 207's rule). */
    satOut: z.array(z.string()).default([]),
    /** Why it has no grades, when it has none. */
    notGraded: z.enum(["no_local_writer", "rewrite_failed", "no_local_judge", "judges_failed"]).nullable(),
  }),
  "round.ranked": z.object({
    order: z.array(z.string()).max(8),
    skipped: z.boolean().default(false),
  }),
  /**
   * On Decide, the idea the owner would test first, picked before the evidence shows (decision
   * 314), or a skip. `ideaIds` is the set shown; a later pick for the same set replaces it.
   */
  "shortlist.picked": z.object({
    ideaIds: z.array(z.string()).min(1).max(8),
    pickedId: z.string().nullable(),
    skipped: z.boolean().default(false),
  }),
  "idea.status_changed": z.object({
    ideaId: z.string(),
    status: IdeaStatus,
    /** One line of why, asked when shelving or rejecting. */
    reason: z.string().max(300).nullable().default(null),
    /** Taken out of Saved: with a test under way it would stand there all the same. */
    unsave: z.boolean().optional(),
  }),
  "brief.queued": z.object({
    queueItemId: z.string(),
    brief: z.string().min(1).max(400),
    private: z.boolean().default(false),
    /** Its round wrote nothing, so it goes back to the front (2026-12-23). */
    front: z.literal(true).optional(),
  }),
  "brief.removed": z.object({ queueItemId: z.string() }),
  /**
   * A thought written on the owner's phone (research 101). It waits on New round and never joins the
   * queue: a round takes the first queued brief by itself, and half a thought would be run.
   */
  "note.captured": z.object({
    noteId: z.string(),
    kind: z.enum(["question", "idea"]),
    text: z.string().min(1).max(NOTE_MAX),
    private: z.boolean().default(true),
  }),
  "note.removed": z.object({ noteId: z.string() }),
  /** One person's answer in a test, counted on the phone as it happened. "undone" takes it back. */
  /** What the owner will do first and the numbers it has to reach, changed before anybody was asked (decision 577). */
  "idea.try_planned": z.object({
    ideaId: z.string(),
    what: z.string().max(600),
    yes: z.number().int().min(1),
    of: z.number().int().min(1),
    below: z.number().int().min(1).nullable(),
    countsAs: z.string().max(200),
  }),
  /** The last person's answer was taken back: the result goes with it, and the test is open again. */
  "test.result_undone": z.object({ testLogId: z.string(), ideaId: z.string() }),
  /** The only answer was taken back, so the test hasn't started: its numbers can be changed again. */
  "test.start_undone": z.object({ testLogId: z.string(), ideaId: z.string() }),
  "test.counted": z.object({
    countId: z.string(),
    testLogId: z.string(),
    criterion: z.number().int().min(0).max(3),
    answer: z.enum(["yes", "no", "undone"]),
  }),
  /** Run several rounds in a row, or keep going within the usage limits, until stopped. */
  "autoplay.changed": z.object({
    on: z.boolean(),
    /** Rounds still to run; null means until a limit or an empty queue stops it. */
    roundsLeft: z.number().int().nullable(),
    reason: z.string(),
    /** A night run's stop time (decision 311): local towers only, the machine checked each round. */
    until: z.number().optional(),
  }),
  /** The two questions asked after a result, apart from whether it passed. */
  "test.reviewed": z.object({
    testLogId: z.string(),
    ideaId: z.string(),
    lesson: z.string().max(600),
    callWasSound: z.enum(["yes", "no", "not_sure"]),
  }),
  /** What the user did with a tested idea: kept going, or dropped it. Both are good results. */
  "outcome.logged": z.object({
    ideaId: z.string(),
    decision: z.enum(["kept", "dropped"]),
    note: z.string().max(600),
  }),
  "reminder.answered": z.object({
    ideaId: z.string(),
    kind: z.enum(["test_overdue", "kill_by", "outcome_due"]),
    answer: z.enum(["not_now", "stop"]),
  }),
  "ceremony.watched": z.object({ season: z.number().int(), skipped: z.boolean() }),
  "report.read": z.object({ reportId: z.string() }),
  "decision.recorded": z.object({
    ideaId: z.string(),
    /** One line: why this idea. Empty when the owner gave only their guess (decision 535). */
    why: z.string().max(300),
    /** 0 to 100 in tens: how likely it is to pass its first real test. */
    chanceToPass: z.number().int().min(0).max(100).multipleOf(10),
    riskiestAssumption: z.string().max(300).nullable(),
    /** ISO date: shelve it if no test has reached its minimum sample by then. */
    killBy: z.string().nullable(),
    preMortem: z.string().max(300).nullable(),
  }),
  "decision.note_added": z.object({ ideaId: z.string(), note: z.string().min(1).max(600) }),
  "settings.changed": z.object({ key: z.string(), value: z.unknown() }),
} as const;

export type EventType = keyof typeof EVENT_PAYLOADS;
export const EVENT_TYPES = Object.keys(EVENT_PAYLOADS) as EventType[];

export type PayloadOf<T extends EventType> = z.infer<(typeof EVENT_PAYLOADS)[T]>;

/** An event before the store gives it a sequence number and a timestamp. */
export type NewEvent = {
  [T in EventType]: {
    type: T;
    payload: z.input<(typeof EVENT_PAYLOADS)[T]>;
    roundId?: string | null;
    actorId?: string | null;
    towerId?: string | null;
  };
}[EventType];

/** A stored event. */
export type AppEvent = {
  [T in EventType]: {
    seq: number;
    /** Milliseconds since the epoch, from the injected clock. */
    ts: number;
    roundId: string | null;
    type: T;
    actorId: string | null;
    towerId: string | null;
    v: number;
    payload: PayloadOf<T>;
  };
}[EventType];

export type EventOf<T extends EventType> = Extract<AppEvent, { type: T }>;

const Envelope = z.object({
  seq: z.number().int().positive(),
  ts: z.number(),
  roundId: z.string().nullable(),
  actorId: z.string().nullable(),
  towerId: z.string().nullable(),
  v: z.number().int(),
});

/** The catalogue as one Zod discriminated union. */
export const AppEventSchema = z.discriminatedUnion(
  "type",
  EVENT_TYPES.map((type) =>
    Envelope.extend({ type: z.literal(type), payload: EVENT_PAYLOADS[type] }),
  ) as unknown as [z.ZodObject, ...z.ZodObject[]],
) as unknown as z.ZodType<AppEvent>;

/** Validate a payload for its type. Throws on a bad payload: a bug, never a model's fault. */
export function parsePayload<T extends EventType>(type: T, payload: unknown): PayloadOf<T> {
  const schema = EVENT_PAYLOADS[type];
  if (!schema) throw new Error(`Unknown event type: ${type}`);
  return schema.parse(payload) as PayloadOf<T>;
}

/** Which group of the catalogue an event belongs to (docs/events.md). */
/** The group of the types nothing writes any more: read in a town from before decision 496. */
export const OLDER_TOWNS = "Only in older towns";

export const EVENT_GROUPS: Record<string, EventType[]> = {
  "World and town": [
    "world.created",
    "tower.founded",
    "tower.opened",
    "tower.closed",
    "tower.data_use_changed",
    "plot.assigned",
    "town.surveyed",
    "town.ring_opened",
    "town.district_named",
    "building.planned",
    "building.progressed",
    "building.completed",
    "building.cancelled",
    "building.renamed",
    "town.level_up",
    "town.look_changed",
  ],
  Staff: [
    "staff.hired",
    "staff.fired",
    "staff.promoted",
    "staff.demoted",
    "staff.moved",
    "staff.hire_undone",
    "staff.edited",
  ],
  Round: [
    "round.started",
    "round.tower_skipped",
    "round.step_started",
    "round.step_finished",
    "round.slept",
    "round.finished",
    "round.stop_asked",
    "round.aborted",
  ],
  Activity: ["agent.activity"],
  "Ideas and office vote": [
    "idea.drafted",
    "idea.merged",
    "idea.critiqued",
    "idea.revised",
    "idea.revision_reverted",
    "idea.sanitised",
    "idea.injection_flagged",
    "grade.given",
    "round.owner_idea_graded",
    "graders.profiled",
    "idea.scored",
    "idea.launched",
  ],
  Integrity: [
    "idea.echo_flagged",
    "canary.checked",
    "heldout.grade_given",
    "heldout.round_scored",
    "heldout.not_run",
  ],
  "Evidence card": [
    "evidence.run_started",
    "evidence.run_finished",
    "evidence.checklist_answered",
    "evidence.reason_given",
    "evidence.rarity_scored",
    "evidence.panel_scored",
    "evidence.reference_found",
    "evidence.headtohead_scored",
    "evidence.headtohead_offered",
    "test_plan.created",
    "test.started",
    "test.result_logged",
    "founder.profile_changed",
  ],
  "Grader lab": [
    "lab.panel_selftest",
    "lab.benchmark_built",
    "lab.run_started",
    "lab.run_stopped",
    "lab.job_started",
    "lab.job_ended",
    "lab.run_finished",
    "lab.critique_ab",
  ],
  "Model calls": [
    "call.queued",
    "call.started",
    "call.finished",
    "call.failed",
    "usage.limit_hit",
    "usage.limit_cleared",
    "usage.plan_read",
  ],
  Game: [
    "xp.gained",
    "agent.level_up",
    "agent.mood_changed",
    "award.given",
    "tower.floor_added",
    "story.event",
    "notebook.updated",
    "notebook.lesson_restored",
    "notebook.lesson_counted",
    "evidence.simulated",
    "season.started",
    "season.ended",
    "season.reckoned",
    "report.issued",
    "tower.status_changed",
    "text.style_checked",
  ],
  User: [
    "user.voted",
    "idea.status_changed",
    "round.grades_shown",
    "round.grading_again",
    "round.graded_again",
    "round.ranked",
    "round.owner_idea",
    "shortlist.picked",
    "decision.recorded",
    "decision.note_added",
    "brief.queued",
    "brief.removed",
    "note.captured",
    "note.removed",
    "idea.try_planned",
    "test.counted",
    "test.result_undone",
    "test.start_undone",
    "autoplay.changed",
    "test.reviewed",
    "outcome.logged",
    "reminder.answered",
    "ceremony.watched",
    "report.read",
    "settings.changed",
  ],
  [OLDER_TOWNS]: [
    "payment.made",
    "treasury.changed",
    "tower.upgraded",
    "staff.raise_requested",
    "staff.raise_answered",
    "staff.notice_given",
    "staff.notice_answered",
    "staff.quit",
    "staff.traits_changed",
    "staff.habit_declined",
  ],
};
