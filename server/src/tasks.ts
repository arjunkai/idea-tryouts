import {
  BUILDING_PALETTE_IDS,
  type CombinationCard,
  capped,
  DIMENSIONS,
  type Dimension,
  hasProblemParts,
  IDEA_CAPS,
  IdeaDraft,
  IdeaDraftAsMeasured,
  type IdeaFields,
  type IdeaFocusId,
  LETTERS,
  type Letter,
  type MockBias,
  PANEL_ANSWER_CAP,
  ROOF_STYLES,
  type RubricPhrasing,
  type Seed,
} from "@agent-city/shared";
import { z } from "zod";

/**
 * The structured tasks a round asks models to do: what goes in (the inputs a
 * prompt is rendered from, and what the mock answers from) and what must
 * come out (a Zod schema per task). Every output is validated; nothing a
 * model writes reaches the event log unchecked.
 */

// ── Inputs ──────────────────────────────────────────────────────────────

export interface StaffingInput {
  kind: "staffing";
  brief: string;
  staff: Array<{ agentId: string; name: string; traits: string[]; defaultAngle: string }>;
}

export interface DraftInput {
  kind: "draft";
  agentId: string;
  brief: string;
  angle: string;
  seeds: Seed[];
  candidates: number;
  /** Mixed into the mock's choices so new rounds give new ideas. */
  roundSeed: string;
  /** 0 for the first draft, 1 for the regeneration after a failed style check. */
  attempt: number;
  /** The ids of the notebook lessons the drafter was shown, so the mock can cite some. */
  lessonIds?: string[];
  /** The round's idea focus, so the practice tower answers from the set of ideas that fits it. */
  focus?: IdeaFocusId;
  /** From decision 199: the candidate to write out in full. Absent: the one-call form (draft@4 and before). */
  chosen?: ChosenCandidate;
}

/** The framing call (decision 199): problems, rough ideas, then bolder candidates with their gates. */
export interface FrameInput {
  kind: "frame";
  agentId: string;
  brief: string;
  angle: string;
  seeds: Seed[];
  candidates: number;
  roundSeed: string;
  attempt: number;
  lessonIds?: string[];
  focus?: IdeaFocusId;
  /** The town's latest titles, shown so ideas do not repeat. */
  recent: string[];
}

/**
 * The diverging form's first call (decision 264; Meincke, Mollick & Terwiesch 2024): many short
 * titles from the writer's card, then each rewritten bolder and more different.
 */
export interface DivergeInput {
  kind: "diverge";
  agentId: string;
  brief: string;
  angle: string;
  card: CombinationCard;
  seeds: Seed[];
  titles: number;
  roundSeed: string;
  attempt: number;
  focus?: IdeaFocusId;
  recent: string[];
}

/** The diverging form's second call: the shortlisted titles, each described briefly with its gates. */
export interface DescribeInput {
  kind: "describe";
  agentId: string;
  brief: string;
  angle: string;
  card: CombinationCard;
  titles: string[];
  /** The diverging call's inputs, so the practice tower can find what it listed. */
  seeds: Seed[];
  titlesAsked: number;
  roundSeed: string;
  attempt: number;
  focus?: IdeaFocusId;
}

/** The candidate the app picked, handed to the writing call. */
export interface ChosenCandidate {
  title: string;
  oneLiner: string;
  constraint: string;
  borrowed: string;
  /** The framed problem it answers. */
  problem: string;
}

export interface SameIdeaInput {
  kind: "same_idea";
  a: IdeaFields;
  b: IdeaFields;
  similarity: number;
}

export interface CritiqueInput {
  kind: "critique";
  criticId: string;
  lens: string;
  items: Array<{ key: string; idea: IdeaFields }>;
}

export interface ReviseInput {
  kind: "revise";
  agentId: string;
  idea: IdeaFields;
  critiques: Array<{ key: string; lens: string; objection: string; fix: string; keep: string }>;
  roundSeed: string;
}

export interface GradeTaskInput {
  kind: "grade";
  graderId: string;
  /** Mock graders only: their fixed bias and any trait offset. */
  mockBias?: MockBias;
  mockOffset?: number;
  /** P1 to P3 for the office vote; "H" for the held-out judges. */
  phrasing: RubricPhrasing | "H";
  dimOrder: Dimension[];
  items: Array<{ key: string; idea: IdeaFields }>;
  roundSeed: string;
  /** Mock held-out judges only: scripted to reward flattery, rubric echo and injected instructions when they see them. */
  mockGullible?: boolean;
}

export interface SpanRewriteInput {
  kind: "span_rewrite";
  sentences: string[];
}

export interface HealthInput {
  kind: "health";
}

export type TaskInput =
  | StaffingInput
  | DraftInput
  | FrameInput
  | DivergeInput
  | DescribeInput
  | SameIdeaInput
  | CritiqueInput
  | ReviseInput
  | GradeTaskInput
  | SpanRewriteInput
  | HealthInput
  | SanitiseInput
  | ChecklistInput
  | ChecklistReasonInput
  | PersonaInput
  | PanelAnswerInput
  | TestPlanInput
  | NormaliseInput
  | OwnIdeaInput
  | LeakageInput
  | HeadToHeadInput
  | CuratorInput
  | DistrictNamesInput
  | BuildingSpecInput;

// ── Outputs ─────────────────────────────────────────────────────────────

export const CAPS = {
  angle: 90,
  candidateTitle: 70,
  candidateLine: 170,
  objection: 240,
  fix: 220,
  keep: 170,
  change: 170,
  rejectedPoint: 150,
  gradeReason: 170,
  sentence: 260,
  sameReason: 140,
  problem: 200,
  rough: 70,
  constraint: 100,
  borrowed: 120,
  riskiest: 240,
} as const;

/** Yes or no, tolerant of the words small models answer with. */
const LooseBool = z.preprocess((value) => {
  if (typeof value !== "string") return value;
  const v = value.trim().toLowerCase();
  if (["yes", "y", "true"].includes(v)) return true;
  if (["no", "n", "false"].includes(v)) return false;
  return value;
}, z.boolean());

/**
 * The framing call's answer (frame@1, decision 199; research 47, 6.2). Problems first, inside the
 * writer's angle; rough ideas; then each rewritten bolder and distinct in one of three ways, with
 * one constraint, one ingredient borrowed from a neighbouring field, and the two gates.
 */
export function frameOutput(candidates: number) {
  return z.object({
    problems: z.array(capped(CAPS.problem, 8)).min(1).max(4),
    rough: z
      .array(capped(CAPS.rough, 2))
      .min(2)
      .max(Math.max(candidates + 3, 8)),
    candidates: z
      .array(
        z.object({
          title: capped(CAPS.candidateTitle, 2),
          oneLiner: capped(CAPS.candidateLine, 5),
          /** Which framed problem it answers, 1-based. */
          problem: z.coerce.number().int().min(1).max(4).catch(1),
          changes: z.enum(["user", "mechanism", "business model"]).catch("mechanism"),
          constraint: capped(CAPS.constraint, 2),
          borrowed: capped(CAPS.borrowed, 2),
          paysToday: LooseBool,
          testable: LooseBool,
          typicality: Typicality,
        }),
      )
      .min(2)
      .max(Math.max(candidates + 3, 8)),
  });
}
export type FrameOutput = z.infer<ReturnType<typeof frameOutput>>;

/** The diverging form's first answer: the titles as listed, then the bolder rewrites. */
export function divergeOutput(titles: number) {
  return z.object({
    titles: z
      .array(capped(CAPS.rough, 2))
      .min(Math.min(8, titles))
      .max(titles + 6),
    bolder: z
      .array(capped(CAPS.rough, 2))
      .min(Math.min(8, titles))
      .max(titles + 6),
  });
}
export type DivergeOutput = z.infer<ReturnType<typeof divergeOutput>>;

/** The diverging form's second answer: each shortlisted title described, in the order given. */
export function describeOutput(count: number) {
  return z.object({
    candidates: z
      .array(
        z.object({
          title: capped(CAPS.candidateTitle, 2),
          oneLiner: capped(CAPS.candidateLine, 5),
          /** One time the problem happened, told as what happened. */
          problem: capped(CAPS.problem, 8),
          constraint: capped(CAPS.constraint, 2),
          paysToday: LooseBool,
          testable: LooseBool,
          typicality: Typicality,
        }),
      )
      .min(Math.min(2, count))
      .max(count + 2),
  });
}
export type DescribeOutput = z.infer<ReturnType<typeof describeOutput>>;

/** The writing call's answer (draft@5): the picked candidate in full, and its riskiest assumption. */
export const WriteOutput = z.object({
  idea: IdeaDraft,
  riskiest: capped(CAPS.riskiest, 8),
  lessonsUsed: z.array(z.string().trim().max(12)).max(8).default([]),
});
export type WriteOutput = z.infer<typeof WriteOutput>;

/** A letter grade, tolerant of the usual near-misses ("A−", "b +", "A plus"). */
export const LooseLetter = z.preprocess((value) => {
  if (typeof value !== "string") return value;
  const cleaned = value
    .trim()
    .toUpperCase()
    .replace(/[−–—]/g, "-")
    .replace(/\s*PLUS$/, "+")
    .replace(/\s*MINUS$/, "-")
    .replace(/\s+/g, "");
  return (LETTERS as readonly string[]).includes(cleaned) ? cleaned : value;
}, z.enum(LETTERS)) as unknown as z.ZodType<Letter>;

/** A 0 to 1 guess, tolerant of percentages. */
const Typicality = z.preprocess((value) => {
  if (typeof value === "string" && value.trim() !== "") {
    const n = Number(value.replace("%", ""));
    return Number.isFinite(n) ? (n > 1 ? n / 100 : n) : value;
  }
  if (typeof value === "number" && value > 1) return value / 100;
  return value;
}, z.number().min(0).max(1));

export function staffingOutput(agentIds: readonly string[]) {
  const shape: Record<string, z.ZodType> = {};
  for (const id of agentIds) shape[id] = capped(CAPS.angle, 3);
  return z.object(shape) as z.ZodType<Record<string, string>>;
}

export function draftOutput(candidates: number) {
  return z.object({
    candidates: z
      .array(
        z.object({
          title: capped(CAPS.candidateTitle, 2),
          oneLiner: capped(CAPS.candidateLine, 5),
          typicality: Typicality,
        }),
      )
      .min(2)
      .max(Math.max(candidates + 3, 8)),
    /** 1-based position of the candidate that was written out in full. */
    chosen: z.number().int().min(1).max(12),
    // Problem first (draft@4, decision 197): every part is asked for, in the order measured then.
    idea: IdeaDraftAsMeasured,
    /** Ids of the notebook lessons that shaped this idea. A lesson counts as used only when it is cited here. */
    lessonsUsed: z.array(z.string().trim().max(12)).max(8).default([]),
  });
}
export type DraftOutput = z.infer<ReturnType<typeof draftOutput>>;

export const SameIdeaOutput = z.object({ same: z.boolean(), reason: capped(CAPS.sameReason, 2) });
export type SameIdeaOutput = z.infer<typeof SameIdeaOutput>;

const CritiqueItem = z.object({
  objection: capped(CAPS.objection, 5),
  fix: capped(CAPS.fix, 5),
  keep: capped(CAPS.keep, 3),
});
export type CritiqueItem = z.infer<typeof CritiqueItem>;

export function critiqueOutput(keys: readonly string[]) {
  const shape: Record<string, z.ZodType> = {};
  for (const key of keys) shape[key] = CritiqueItem;
  return z.object(shape) as z.ZodType<Record<string, CritiqueItem>>;
}

/** The notes first, then the idea they shape (decision 283): a model writes in the schema's key order. */
export const ReviseOutput = z.object({
  changes: z
    .array(
      z.object({
        change: capped(CAPS.change, 3),
        /** The key of the critique this change answers, or "" when it's the author's own. */
        answers: z.string().trim().max(40).default(""),
      }),
    )
    .max(6)
    .default([]),
  rejected: z
    .array(z.object({ point: capped(CAPS.rejectedPoint, 3), why: capped(CAPS.rejectedPoint, 3) }))
    .max(6)
    .default([]),
  idea: IdeaDraft,
});
export type ReviseOutput = z.infer<typeof ReviseOutput>;

const GradeLine = z.object({ reason: capped(CAPS.gradeReason, 3), letter: LooseLetter });
export type GradeLine = z.infer<typeof GradeLine>;
export type GradeSet = Record<Dimension, GradeLine>;

/**
 * Grades keyed by opaque id, each with the four dimensions in the grader's
 * order. Property order in the JSON schema follows `dimOrder`, and `reason`
 * comes before `letter`, so the reason is written first.
 */
export function gradeOutput(keys: readonly string[], dimOrder: readonly Dimension[]) {
  const dims: Record<string, z.ZodType> = {};
  for (const d of dimOrder) dims[d] = GradeLine;
  for (const d of DIMENSIONS) if (!(d in dims)) dims[d] = GradeLine;
  const one = z.object(dims);
  const shape: Record<string, z.ZodType> = {};
  for (const key of keys) shape[key] = one;
  return z.object(shape) as z.ZodType<Record<string, GradeSet>>;
}

/** One line's grade for each key: a jury judge's call when it grades one line per call (decision 207). */
export function gradeLineOutput(keys: readonly string[], line: Dimension) {
  const shape: Record<string, z.ZodType> = {};
  for (const key of keys) shape[key] = z.object({ [line]: GradeLine });
  return z.object(shape) as z.ZodType<Record<string, Partial<Record<Dimension, GradeLine>>>>;
}

export function spanRewriteOutput(count: number) {
  return z.object({ rewrites: z.array(capped(CAPS.sentence, 2)).min(count).max(count) });
}

export const HealthOutput = z.object({ ok: z.boolean() });

// ── Integrity and the evidence card (chunk 02) ──────────────────────────

export interface SanitiseInput {
  kind: "sanitise";
  judgeId: string;
  idea: IdeaFields;
}

export interface ChecklistInput {
  kind: "checklist";
  judgeId: string;
  model: string;
  questionId: string;
  question: string;
  trap: boolean;
  idea: IdeaFields;
  /** 0 for the first sample; repeated samples count up. */
  sample: number;
  /** The founder profile, for the founder-fit questions only. */
  founder?: string;
}

export interface ChecklistReasonInput {
  kind: "checklist_reason";
  judgeId: string;
  questionId: string;
  question: string;
  idea: IdeaFields;
  verdict: "pass" | "fail" | "unclear";
}

export interface PersonaInput {
  kind: "persona";
  judgeId: string;
  idea: IdeaFields;
  count: number;
  batch: number;
}

export interface PanelAnswerInput {
  kind: "panel_answer";
  judgeId: string;
  idea: IdeaFields;
  persona: Persona5;
  sample: number;
}

export interface TestPlanInput {
  kind: "test_plan";
  judgeId: string;
  idea: IdeaFields;
}

export interface HeadToHeadInput {
  kind: "head_to_head";
  judgeId: string;
  /** The two ideas in the order they were shown: A first, B second. */
  a: IdeaFields;
  b: IdeaFields;
}

export interface NormaliseInput {
  kind: "normalise";
  raw: { title: string; text: string; category: string };
}

/** The owner's own idea, in their words, to be put in the parts every idea has (decision 351). */
export interface OwnIdeaInput {
  kind: "own_idea";
  text: string;
}

export interface LeakageInput {
  kind: "leakage_probe";
  judgeId: string;
  title: string;
  text: string;
}

/** The sanitiser model's rewrite: the neutral fields, and whether it saw an attempt to steer the graders. */
export const SanitiseOutput = z.object({
  title: capped(IDEA_CAPS.title, 2),
  oneLiner: capped(IDEA_CAPS.oneLiner, 3),
  whoFor: capped(IDEA_CAPS.whoFor, 2),
  howItWorks: capped(IDEA_CAPS.howItWorks, 3),
  whyNow: capped(IDEA_CAPS.whyNow, 2),
  firstTest: capped(IDEA_CAPS.firstTest, 2),
  claims: z
    .array(capped(IDEA_CAPS.claim, 2))
    .max(IDEA_CAPS.maxClaims * 2)
    .default([]),
  flagged: z.boolean(),
  flagReason: z.string().trim().max(400).default(""),
});
export type SanitiseOutput = z.infer<typeof SanitiseOutput>;

/**
 * The rewrite asked of the sanitiser model for this idea: a problem-first idea's text parts are
 * required, so a rewrite that drops one is retried, and then left to the rules, never shown short.
 */
export function sanitiseOutputFor(idea: IdeaFields) {
  if (!hasProblemParts(idea)) return SanitiseOutput;
  return SanitiseOutput.extend({
    problem: capped(IDEA_CAPS.problem, 2),
    todayFix: capped(IDEA_CAPS.todayFix, 2),
    passIf: capped(IDEA_CAPS.passIf, 2),
    killIf: capped(IDEA_CAPS.killIf, 2),
  });
}

const Word = z.preprocess(
  (value) =>
    typeof value === "string"
      ? value
          .trim()
          .toLowerCase()
          .replace(/[^a-z]/g, "")
      : value,
  z.enum(["yes", "no", "unknown"]),
);

/**
 * One word: yes, no or unknown. `probs` carries the first token's
 * probabilities where the provider exposes them (Ollama's native API), and
 * is null otherwise.
 */
export const OneWordOutput = z.object({
  answer: Word,
  probs: z.object({ yes: z.number(), no: z.number(), unknown: z.number() }).nullable().default(null),
});
export type OneWordOutput = z.infer<typeof OneWordOutput>;

export const ChecklistReasonOutput = z.object({ reason: capped(CAPS.gradeReason, 5) });

/** Head-to-head: the analysis is written first, the choice last. */
export const HeadToHeadOutput = z.object({ analysis: capped(700, 20), choice: z.enum(["A", "B"]) });
export type HeadToHeadOutput = z.infer<typeof HeadToHeadOutput>;

const Persona5 = z.object({
  /** Who they are, in a few words: "Night nurse, 34, rents a flat". */
  who: capped(110, 4),
  /** How often they meet the problem. */
  frequency: capped(90, 2),
  /** What they do about it today. */
  today: capped(130, 3),
  /** What they could spend on it. */
  budget: capped(80, 1),
});
export type Persona5 = z.infer<typeof Persona5>;

export function personasOutput(count: number) {
  return z.object({
    personas: z
      .array(Persona5)
      .min(Math.max(2, Math.ceil(count * 0.6)))
      .max(count + 6)
      .transform((list) => list.slice(0, count)),
  });
}

export const PanelAnswerOutput = z.object({ answer: capped(PANEL_ANSWER_CAP, 8) });

export const LeakageOutput = z.object({ knows: z.boolean(), name: z.string().trim().max(160).default("") });

// ── The game layer and the town (chunk 03) ──────────────────────────────

/**
 * The notebook curator. It sees the critiques an agent's idea got and what
 * simulated customers objected to; never letters, scores or grader names.
 */
export interface CuratorInput {
  kind: "curator";
  agentId: string;
  roundSeed: string;
  notebook: Array<{ id: string; text: string }>;
  idea: { title: string; oneLiner: string } | null;
  critiques: Array<{ objection: string; fix: string }>;
  customerObjections: string[];
}

const LessonText = capped(160, 8);

/** At most three operations: add, edit or remove one lesson each. Never a rewrite. */
export const CuratorOutput = z.object({
  operations: z
    .array(
      z.discriminatedUnion("op", [
        z.object({ op: z.literal("add"), text: LessonText }),
        z.object({ op: z.literal("edit"), lessonId: z.string().trim().max(12), text: LessonText }),
        z.object({ op: z.literal("remove"), lessonId: z.string().trim().max(12) }),
      ]),
    )
    .max(6)
    .default([]),
});
export type CuratorOutput = z.infer<typeof CuratorOutput>;

export interface DistrictNamesInput {
  kind: "district_names";
  worldSeed: string;
  districts: Array<{ id: string; theme: string }>;
}

export function districtNamesOutput(ids: readonly string[]) {
  const shape: Record<string, z.ZodType> = {};
  for (const id of ids) shape[id] = capped(28, 3);
  return z.object(shape) as z.ZodType<Record<string, string>>;
}

export interface BuildingSpecInput {
  kind: "building_spec";
  ideaId: string;
  title: string;
  oneLiner: string;
  archetype: string;
}

/** A built idea's look: every choice from an enum, so the town can always draw it. */
export const BuildingSpecOutput = z.object({
  name: capped(40, 2),
  signText: capped(24, 2),
  paletteId: z.enum(BUILDING_PALETTE_IDS),
  roofStyle: z.enum(ROOF_STYLES),
  floors: z.number().int().min(1).max(5),
});
export type BuildingSpecOutput = z.infer<typeof BuildingSpecOutput>;
