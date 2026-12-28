import { z } from "zod";
import { TRAIT_IDS } from "./content/traits";

/** Shared domain vocabulary. Everything here is plain data. */

export const MODEL_FAMILIES = [
  "mock",
  // Two more practice families, so cross-family rules can be exercised with no real model.
  "mock-b",
  "mock-c",
  "anthropic",
  "qwen",
  "gemma",
  "google",
  "openai",
  "meta",
  "mistral",
  "deepseek",
  "moonshot",
  "xai",
  "zhipu",
  // NVIDIA's own Nemotron models (decision 269).
  "nvidia",
  // Cohere's Command models: a back-room judge for the measures (decision 316).
  "cohere",
  "other",
] as const;
export const ModelFamily = z.enum(MODEL_FAMILIES);
export type ModelFamily = z.infer<typeof ModelFamily>;

/** Data-use labels (docs/providers.md rule 2). */
export const DATA_USE = ["local", "no training", "may train", "trial terms"] as const;
export const DataUse = z.enum(DATA_USE);
export type DataUse = z.infer<typeof DataUse>;

/** Private material goes only to towers with one of these labels. */
export function allowsPrivate(label: DataUse): boolean {
  return label === "local" || label === "no training";
}

export const POLICY_KINDS = ["mock", "local", "subscription", "api", "free"] as const;
export const PolicyKind = z.enum(POLICY_KINDS);
export type PolicyKind = z.infer<typeof PolicyKind>;

/** The eight tower statuses. */
export const TOWER_STATUSES = [
  "open",
  "short_staffed",
  "on_break",
  "closed_week",
  "budget_frozen",
  "maintenance",
  "power_cut",
  "for_lease",
] as const;
export const TowerStatus = z.enum(TOWER_STATUSES);
export type TowerStatus = z.infer<typeof TowerStatus>;

export const ACTIVITY_STATES = [
  "idle",
  "thinking",
  "writing",
  "critiquing",
  "grading",
  "waiting",
  "blocked",
  "done",
] as const;
export const ActivityState = z.enum(ACTIVITY_STATES);
export type ActivityState = z.infer<typeof ActivityState>;

export const ROUND_STEPS = [
  "brief",
  "staffing",
  "draft",
  "duplicates",
  "critique",
  "revise",
  "sanitise",
  "vote",
  "combine",
  "reveal",
  "payout",
  "summary",
] as const;
export const RoundStep = z.enum(ROUND_STEPS);
export type RoundStep = z.infer<typeof RoundStep>;

/** What a model call is for. Each maps to one activity state for animation. */
export const CALL_PURPOSES = [
  "staffing",
  // Framing problems and candidates before the draft is written (decision 199).
  "frame",
  "draft",
  "same_idea",
  "critique",
  "revise",
  "grade",
  "span_rewrite",
  "health",
  "eval",
  // Integrity and the evidence card (chunk 02)
  "sanitise",
  "heldout_grade",
  "checklist",
  "checklist_reason",
  "persona",
  "panel_answer",
  "test_plan",
  "normalise",
  "leakage_probe",
  // The owner's own idea, put in the parts every idea has before the jury grades it (decision 351)
  "own_idea",
  // Stage C of the evidence card (chunk 04)
  "head_to_head",
  // The game layer and the town (chunk 03): cheap side work, never on a subscription tower
  "curator",
  "district_names",
  "building_spec",
  "report_narrative",
] as const;
export const CallPurpose = z.enum(CALL_PURPOSES);
export type CallPurpose = z.infer<typeof CallPurpose>;

/** The one mapping from a call's purpose to what the agent is seen doing. */
export const ACTIVITY_FOR_PURPOSE: Record<CallPurpose, { state: ActivityState; label: string }> = {
  staffing: { state: "thinking", label: "Handing out angles" },
  frame: { state: "thinking", label: "Framing the problem" },
  draft: { state: "writing", label: "Drafting an idea" },
  same_idea: { state: "thinking", label: "Checking for a duplicate" },
  critique: { state: "critiquing", label: "Writing a critique" },
  revise: { state: "writing", label: "Revising" },
  grade: { state: "grading", label: "Grading the batch" },
  span_rewrite: { state: "writing", label: "Tidying a sentence" },
  health: { state: "thinking", label: "Testing the connection" },
  eval: { state: "thinking", label: "Running a test" },
  sanitise: { state: "writing", label: "Tidying an idea for the graders" },
  heldout_grade: { state: "grading", label: "Grading as an outside judge" },
  checklist: { state: "grading", label: "Answering the checklist" },
  checklist_reason: { state: "writing", label: "Writing down a reason" },
  persona: { state: "thinking", label: "Imagining customers" },
  panel_answer: { state: "writing", label: "Answering as a customer" },
  test_plan: { state: "thinking", label: "Picking a real-world test" },
  normalise: { state: "writing", label: "Rewriting a benchmark item" },
  leakage_probe: { state: "thinking", label: "Checking for a known outcome" },
  own_idea: { state: "writing", label: "Writing up the owner's idea" },
  head_to_head: { state: "grading", label: "Comparing two ideas" },
  curator: { state: "writing", label: "Updating a notebook" },
  district_names: { state: "thinking", label: "Naming districts" },
  building_spec: { state: "thinking", label: "Drawing up a building" },
  report_narrative: { state: "writing", label: "Writing up the season" },
};

export const AgentProfile = z.object({
  name: z.string(),
  role: z.enum(["head", "staff"]),
  title: z.string(),
  level: z.number().int().min(1),
  traits: z.array(z.enum(TRAIT_IDS)),
  angle: z.string(),
  bio: z.string(),
  voice: z.string(),
  look: z.object({ palette: z.tuple([z.string(), z.string(), z.string()]), detail: z.string() }),
  mockBias: z.enum(["sensible", "generous", "harsh", "random"]).optional(),
});
export type AgentProfile = z.infer<typeof AgentProfile>;

export const TokenUsage = z.object({
  input: z.number(),
  output: z.number(),
  cacheRead: z.number(),
  cacheWrite: z.number(),
  reasoning: z.number(),
});
export type TokenUsage = z.infer<typeof TokenUsage>;
/** Where a call's time went, in ms, when the provider says: loading the model, reading the prompt, writing. */
export const CallTimings = z.object({ loadMs: z.number(), promptMs: z.number(), outputMs: z.number() });
export type CallTimings = z.infer<typeof CallTimings>;
export const ZERO_USAGE: TokenUsage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0 };

export function totalTokens(u: TokenUsage): number {
  return u.input + u.output + u.cacheRead + u.cacheWrite + u.reasoning;
}

/** Tokens arrive as pizza: one box per 1,000 tokens, at least one per real call. */
export const TOKENS_PER_PIZZA = 1000;
export function pizzasFor(tokens: number): number {
  return tokens <= 0 ? 0 : Math.max(1, Math.round(tokens / TOKENS_PER_PIZZA));
}

export const IDEA_STATUSES = ["none", "build", "shortlist", "shelve", "reject"] as const;
export const IdeaStatus = z.enum(IDEA_STATUSES);
export type IdeaStatus = z.infer<typeof IdeaStatus>;

/** Why a tower didn't take part in a round. */
export const SKIP_CODES = [
  "unavailable",
  "privacy",
  "mock_sits_out",
  "budget",
  "not_configured",
  "real_providers_off",
  "no_staff",
  "building_site",
] as const;
export const SkipCode = z.enum(SKIP_CODES);
export type SkipCode = z.infer<typeof SkipCode>;

/** Why a call is waiting before it starts. */
export const WAIT_REASONS = ["usage_gate", "rate_limit", "local_queue"] as const;
export const WaitReason = z.enum(WAIT_REASONS);
export type WaitReason = z.infer<typeof WaitReason>;

export const CALL_FAILURE_KINDS = [
  "invalid_output",
  "timeout",
  "provider_error",
  "usage_limit",
  "gate_refused",
  "unavailable",
  "aborted",
] as const;
export const CallFailureKind = z.enum(CALL_FAILURE_KINDS);
export type CallFailureKind = z.infer<typeof CallFailureKind>;

/** Which limit stopped a tower. */
export const LIMIT_KINDS = [
  "session",
  "week",
  "model_week",
  "rate",
  // A cloud provider's daily free allowance, and an account with no credit left.
  "day",
  "credit",
  "own_cap",
  "reserve",
  "dev_cap",
  "round_cap",
] as const;
export const LimitKind = z.enum(LIMIT_KINDS);
export type LimitKind = z.infer<typeof LimitKind>;
