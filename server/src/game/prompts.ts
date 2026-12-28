import { BUILDING_PALETTE_IDS, ROOF_STYLES } from "@agent-city/shared";
import type { PromptPair } from "../prompts";

/**
 * Prompts for the game layer's cheap side work: the notebook curator and the
 * town planner. All of it runs on a local or practice model, never on a
 * subscription tower. Versioned like every other prompt.
 */
export const GAME_PROMPT_VERSIONS = {
  curator: "curator@1",
  district_names: "district-names@1",
  building_spec: "building-spec@1",
} as const;

/**
 * The curator keeps an agent's notebook: at most three small operations a
 * round, never a rewrite. It is shown what colleagues objected to and what
 * simulated customers said; it never sees a letter, a score or who graded
 * what, so a notebook can't fill up with lessons about the graders.
 */
export function curatorPrompt(input: {
  agentName: string;
  notebook: ReadonlyArray<{ id: string; text: string }>;
  idea: { title: string; oneLiner: string } | null;
  critiques: ReadonlyArray<{ objection: string; fix: string }>;
  customerObjections: readonly string[];
}): PromptPair {
  const system = [
    `You keep the notebook of ${input.agentName}, who works in an office that comes up with business ideas. The notebook is a short list of lessons about customers, markets and what makes an idea work.`,
    [
      "Rules:",
      "- Propose at most three operations. Each adds one lesson, edits one lesson, or removes one lesson. Never rewrite the notebook.",
      "- A lesson is one plain sentence about customers, markets or ideas, with something specific in it: who, how often, how much.",
      '- Good: "People won\'t pay monthly for something they use twice a year."',
      "- Leave out anything about judges, grades, scores or how to impress a reader. The notebook is for better ideas, nothing else.",
      "- If nothing new was learned this round, propose nothing.",
    ].join("\n"),
  ].join("\n\n");
  const notebook =
    input.notebook.length === 0
      ? "The notebook is empty."
      : `The notebook now:\n${input.notebook.map((l) => `- ${l.id}: ${l.text}`).join("\n")}`;
  const critiques =
    input.critiques.length === 0
      ? "No colleague commented this round."
      : `What colleagues said about it:\n${input.critiques.map((c) => `- ${c.objection} Suggested fix: ${c.fix}`).join("\n")}`;
  const customers =
    input.customerObjections.length === 0
      ? ""
      : `What simulated customers said about their earlier ideas:\n${input.customerObjections.map((o) => `- ${o}`).join("\n")}`;
  const prompt = [
    notebook,
    input.idea
      ? `This round's idea: ${input.idea.title}. ${input.idea.oneLiner}`
      : "No idea was pitched this round.",
    critiques,
    customers,
    'Answer with "operations": a list of up to three, each {"op": "add", "text"}, {"op": "edit", "lessonId", "text"} or {"op": "remove", "lessonId"}.',
  ]
    .filter((part) => part.length > 0)
    .join("\n\n");
  return { system, prompt };
}

export function districtNamesPrompt(districts: ReadonlyArray<{ id: string; theme: string }>): PromptPair {
  return {
    system:
      "You name the districts of a small, slightly odd town. Names are two words at most, the kind a real town would have: an old trade, a tree, a river crossing. No puns on technology, no made-up words.",
    prompt: [
      "Name each district. Give every one a different name.",
      districts.map((d) => `- ${d.id}: ${d.theme}`).join("\n"),
      "Answer with one entry per district, keyed by the id before the colon. Each name is up to 28 characters.",
    ].join("\n\n"),
  };
}

export function buildingSpecPrompt(input: {
  title: string;
  oneLiner: string;
  archetype: string;
}): PromptPair {
  return {
    system:
      "You draw up a small building for a town map. You pick from fixed lists; you never invent a new kind of building, roof or palette.",
    prompt: [
      `The idea that is being built: ${input.title}. ${input.oneLiner}`,
      `It becomes this kind of building: ${input.archetype}.`,
      [
        "Choose:",
        "- name: what the building is called, up to 40 characters. Usually the idea's own name.",
        "- signText: the words on its sign, up to 24 characters.",
        `- paletteId: one of ${BUILDING_PALETTE_IDS.join(", ")}.`,
        `- roofStyle: one of ${ROOF_STYLES.join(", ")}.`,
        "- floors: a whole number from 1 to 5.",
      ].join("\n"),
    ].join("\n\n"),
  };
}
