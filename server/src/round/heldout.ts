import {
  type Dimension,
  type IdeaFields,
  type ModelFamily,
  type Rng,
  renderRubric,
} from "@agent-city/shared";
import { HELDOUT_PHRASING_ID, HELDOUT_RUBRIC } from "@agent-city/shared/heldout";
import { GRADING_RULES_BASE, gradePromptBody, type PromptPair } from "../prompts";

/**
 * The held-out judges' prompt (docs/grading-design.md, Integrity item 4).
 *
 * This is the only file that reads rubric phrasing H. It never appears in an
 * agent's prompt, agents never see these judges' feedback, and it never
 * reaches a notebook. A test checks that `prompts.ts` and `run.ts` don't
 * import the phrasing themselves.
 */
export const HELDOUT_PROMPT_VERSION = "heldout-grade@1";
export const HELDOUT_PHRASING = HELDOUT_PHRASING_ID;

export function heldoutGradePrompt(
  dimOrder: readonly Dimension[],
  items: Array<{ key: string; idea: IdeaFields }>,
  rng: Rng,
  family: ModelFamily,
): PromptPair {
  const ban =
    family === "anthropic" || family === "google" || family === "openai"
      ? "\nNo em dashes. Don't start with praise."
      : "";
  const system = [
    `You are a careful outsider asked to look over some business ideas. You have no stake in them and you don't know who wrote them.${ban}`,
    `How to judge them:\n\n${renderRubric(HELDOUT_RUBRIC, dimOrder)}`,
    GRADING_RULES_BASE,
  ].join("\n\n");
  return { system, prompt: gradePromptBody(items, dimOrder, rng, "samples") };
}
