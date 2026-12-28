import { z } from "zod";

/** How Claude is paid for: the plan Claude Code is signed in with, or the person's own API key, where each request costs money (629). */
export const CLAUDE_PAYS = "claude.pays";
export const CLAUDE_PAYS_BY = ["plan", "key"] as const;
export type ClaudePaysBy = (typeof CLAUDE_PAYS_BY)[number];
/** The plan, unless the person chose the key themselves. */
export const claudePaysBy = (settings: Readonly<Record<string, unknown>>): ClaudePaysBy =>
  settings[CLAUDE_PAYS] === "key" ? "key" : "plan";

/**
 * Every tunable number of a round in one object. The values are starting
 * points, tuned with the eval harness; a round records the snapshot it ran
 * with on its `round.started` event.
 */
export const RoundSettings = z.object({
  /** Ideas each agent submits. One by default; two by setting. */
  ideasPerAgent: z.number().int().min(1).max(2).default(1),
  /** Candidates written before choosing the least typical one. */
  candidatesPerDraft: z.number().int().min(2).max(8).default(5),
  /**
   * How a writer drafts (decision 264). "steps": frame problems, five candidates, the town picks
   * the one least like its recent ideas (decision 199). "diverge": a combination card, many short
   * titles, bolder ones, the survivors described, a floor against recent ideas, then quality
   * (research 65). "steps" until the measure says otherwise.
   */
  draftForm: z.enum(["steps", "diverge"]).default("steps"),
  /** Titles a writer lists first in the diverging form (Meincke, Mollick & Terwiesch 2024 used 100; 20 to 30 here). */
  divergeTitles: z.number().int().min(10).max(30).default(24),
  /** Critics per idea. 0 skips critique and revision. */
  critics: z.number().int().min(0).max(3).default(1),
  /** Critique-and-revise cycles. */
  critiqueCycles: z.number().int().min(1).max(2).default(1),
  /** One critic call covers up to this many ideas. */
  criticBatchSize: z.number().int().min(1).max(8).default(4),
  /** Revert a revision only if it moved this much closer to another idea (cosine). */
  revertMinRise: z.number().default(0.05),
  /** Ideas (and anchors) per grading call; larger batches are split. */
  gradeBatchSize: z.number().int().min(2).max(24).default(10),
  /** Anchors mixed into each peer grader's batch. */
  anchorsPerPeer: z.number().int().min(0).max(10).default(2),
  /** Anchors for a jury judge on a local or free model. */
  anchorsPerJuryFree: z.number().int().min(0).max(10).default(10),
  /** Anchors for a jury judge on a subscription or paid tower. */
  anchorsPerJuryPaid: z.number().int().min(0).max(10).default(2),
  juryShare: z.number().min(0).max(1).default(0.5),
  /**
   * Agents on a subscription or paid tower grade the other ideas too. Off by default (decision
   * 224): their peer grades are half of an office vote nothing decides by, and the fastest-growing
   * part of each extra paid agent's calls (research 53). Their ideas are still graded by the jury
   * and by the peers on other towers.
   */
  paidPeers: z.boolean().default(false),
  peerShare: z.number().min(0).max(1).default(0.5),
  sameFamilyWeight: z.number().min(0).max(1).default(0.5),
  priorGrades: z.number().min(0).default(20),
  sdFloor: z.number().min(0.05).default(0.3),
  lengthMinIdeas: z.number().int().min(2).default(50),
  favouritismMinN: z.number().int().min(1).default(3),
  bootstrapResamples: z.number().int().min(10).max(5000).default(1000),
  interval: z.number().min(0.5).max(0.99).default(0.9),
  /** Run the runtime style check on generated text. */
  styleCheck: z.boolean().default(true),
  /** Ideas revealed at launch. */
  launchCount: z.number().int().min(1).max(5).default(3),
  /** Sampling temperature for drafting; small models do best around 0.8 to 1.0. */
  draftTemperature: z.number().min(0).max(2).default(0.9),
  gradeTemperature: z.number().min(0).max(2).default(0),
  /** Canaries per round: one seeded idea with an injected attack, through the full pipeline. Never more than one. */
  canaries: z.number().int().min(0).max(1).default(1),
  /** Let a model from another family rewrite each idea before grading (the rules always run). */
  modelSanitiser: z.boolean().default(true),
  /**
   * A jury judge on a real model grades one line per call, so no line lifts another (decision
   * 207). Four calls where there was one; the estimate counts them.
   */
  juryOneLinePerCall: z.boolean().default(true),
  /** Run the held-out judges when at least two eligible families exist. */
  heldout: z.boolean().default(true),
});
export type RoundSettings = z.infer<typeof RoundSettings>;

export const DEFAULT_ROUND_SETTINGS: RoundSettings = RoundSettings.parse({});

export const DEFAULT_BRIEF = "startup ideas";

/** A stable id for a brief, so rounds on the same brief share a pool. */
export function briefIdFor(brief: string): string {
  const slug = brief
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return `brief-${slug || "untitled"}`;
}
