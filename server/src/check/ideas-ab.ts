import {
  type AgentState,
  capped,
  DIMENSIONS,
  type Dimension,
  drawCard,
  drawSeeds,
  IdeaFields,
  type IdeaFlag,
  ideaCoreText,
  ideaFlags,
  letterToPoints,
  lintGenerated,
  type ModelFamily,
  neutralWordCount,
  PROBLEM_PARTS,
  type Rng,
  rngFromString,
  sanitiseIdea,
  streamFor,
  type TraitId,
} from "@agent-city/shared";
import type { z } from "zod";
import type { App } from "../app";
import { EVIDENCE_PROMPT_VERSIONS, headToHeadPrompt } from "../evidence/prompts";
import {
  describePrompt,
  divergePrompt,
  draftPrompt,
  framePrompt,
  PROMPT_VERSIONS,
  writePrompt,
} from "../prompts";
import { cosine } from "../providers/types";
import { divergeThenWrite, frameThenWrite } from "../round/drafting";
import { HELDOUT_PROMPT_VERSION, heldoutGradePrompt } from "../round/heldout";
import {
  describeOutput,
  divergeOutput,
  draftOutput,
  frameOutput,
  gradeOutput,
  HeadToHeadOutput,
  WriteOutput,
} from "../tasks";
import { embedAll } from "./focus-check";
import { countFaults } from "./test-wording";

/**
 * Before and after for the idea's form (decision 198; research 47, section 6: each step measured
 * before and after). The same writer, persona, angle, seeds and brief draft once with the old
 * prompt (draft@3) and once with the current one, and judges from other families compare them:
 *
 * - **head to head, whole**: which will more of its target customers pay for in the next year,
 *   asked in both orders (the evidence card's stage C prompt);
 * - **head to head, the core only**: the same, with the problem-first parts taken off both (draft@3
 *   never had them), so a longer pitch cannot win on length alone (LLM judges favour longer text:
 *   Zheng et al. 2023). Taken off the new one alone, whatever is tried loses (decisions 344 and 621);
 * - **grades**: both ideas of a pair in one call on the held-out wording, four lines each.
 *
 * Plus what the rules can count: the new form's flags, numbers in the text, length, drafts that
 * failed. Every call goes through `app.calls.callModel` with the run's id in its cache key, so a run
 * that stops carries on where it was.
 */

export const AB_BRIEFS = [
  "ideas for people who work nights",
  "ideas for a town of 2,000",
  "tools for one-person trades",
  "ideas for small care homes",
  "ideas for renters",
  "startup ideas",
] as const;

export interface AbJudge {
  id: string;
  providerId: string;
  towerId: string;
  model: string;
  family: string;
  /** "held-out": the hidden judges on cloud keys. "local": a model on this machine, blind and of another family. */
  kind: "held-out" | "local";
}

export interface AbPair {
  index: number;
  brief: string;
  agentId: string;
  before: IdeaFields | null;
  after: IdeaFields | null;
}

export interface AbVerdict {
  pair: number;
  judgeId: string;
  /** The after idea's share of the two orders: 1 both, 0.5 one, 0 neither. Null if a call failed. */
  wholeWins: number | null;
  coreWins: number | null;
  /** Whether the judge picked the same idea in both orders (whole form). */
  consistent: boolean | null;
  /** Grade points, mean of the four lines, for each side. */
  grades: {
    before: number;
    after: number;
    byDim: Record<Dimension, { before: number; after: number }>;
  } | null;
}

export interface AbRun {
  runId: string;
  forms: { before: AbForm; after: AbForm };
  writer: { towerId: string; model: string; family: string };
  /** The after side's writer when it differs from the tower's (a writer trial); absent otherwise. */
  afterWriter?: { model: string; family: string };
  judges: AbJudge[];
  pairs: AbPair[];
  verdicts: AbVerdict[];
  failed: { before: number; after: number };
  /** Variety within each brief, per side (`varietyByBrief`); empty when the embedder did not answer. */
  variety: Array<{ brief: string; before: number; after: number }>;
}

/** The idea as the old form had it: the problem-first parts taken off. */
export function coreOnly(idea: IdeaFields): IdeaFields {
  const out: IdeaFields = { ...idea };
  for (const part of PROBLEM_PARTS) delete out[part];
  return out;
}

/** The answer draft@3 asked for: the idea's old parts and nothing else, as the model was shown them. */
function draft3Output(candidates: number) {
  return draftOutput(candidates).extend({
    idea: IdeaFields.omit({
      problem: true,
      todayFix: true,
      testAsks: true,
      passIf: true,
      killIf: true,
    }).extend({
      whoFor: capped(160, 3),
    }),
  });
}

/**
 * A drafting form: the one-call prompts draft@3 and draft@4, frame then write (decision 199), or
 * the card, many titles, the shortlist described, then write (decision 264). "order" is steps with the test written as an
 * order and one plain condition (decision 585).
 */
export type AbForm = "draft@3" | "draft@4" | "steps" | "order" | "diverge";

export interface AbOptions {
  runId: string;
  before: AbForm;
  after: AbForm;
  towerId: string;
  pairs: number;
  judges: AbJudge[];
  /**
   * A writer trial (research 70, step 4; decision 318): the after side drafts with this model on the
   * same tower, everything else the same. The two sides then draft one after the other, so two
   * models never share the card at once (decision 317).
   */
  afterModel?: string;
  /**
   * A trait trial (research 78, section 2): the same writer, form, angle and seeds on both sides;
   * the before side drafts without this trait's line, the after side with it.
   */
  trait?: TraitId;
  log?: (line: string) => void;
  signal?: AbortSignal;
}

export async function runAb(app: App, options: AbOptions): Promise<AbRun> {
  const log = options.log ?? (() => undefined);
  const signal = options.signal ?? new AbortController().signal;
  const tower = app.config.towers.find((t) => t.id === options.towerId);
  if (!tower) throw new Error(`There is no tower called "${options.towerId}".`);
  const state = app.store.state;
  const agents = (state.towers[tower.id]?.agentIds ?? [])
    .map((id) => state.agents[id])
    .filter((a): a is AgentState => a !== undefined)
    .sort((a, b) => a.id.localeCompare(b.id));
  if (agents.length === 0) throw new Error(`${tower.name} has nobody on staff in this world.`);
  const familyOf = (model: string) => (app.config.models[model]?.family ?? tower.family) as ModelFamily;
  const family = familyOf(tower.model);
  const afterModel = options.afterModel && options.afterModel !== tower.model ? options.afterModel : null;
  const afterFamily = afterModel ? familyOf(afterModel) : family;
  const settings = app.config.roundSettings;
  const candidates = settings.candidatesPerDraft ?? 5;
  const seed = `ideas-ab|${options.runId}`;

  const pairs: AbPair[] = [];
  const failed = { before: 0, after: 0 };
  for (let index = 0; index < options.pairs; index++) {
    const brief = AB_BRIEFS[index % AB_BRIEFS.length] as string;
    const agent = agents[index % agents.length] as AgentState;
    const key = `pair-${index}`;
    const seeds = drawSeeds(streamFor(seed, key, "seeds"), "anything");
    let model = tower.model;
    // A trait trial: the before side without the trait, the after side with it, nothing else changed.
    const trait = options.trait;
    const withoutTrait = trait ? agent.profile.traits.filter((t) => t !== trait) : agent.profile.traits;
    let persona = { profile: { ...agent.profile, traits: withoutTrait }, towerName: tower.name, family };
    let sideKey: string[] = [];
    const base = { brief, angle: agent.profile.angle, seeds, candidates };
    const focus = { id: "anything" as const, own: "" };
    const call = <T>(spec: {
      purpose: "draft" | "frame";
      template: string;
      prompt: { system: string; prompt: string };
      schema: z.ZodType<T>;
      input: unknown;
      tag: string;
    }) =>
      app.calls.callModel({
        towerId: tower.id,
        actorId: agent.id,
        providerId: tower.providerId,
        model,
        purpose: spec.purpose,
        step: null,
        roundId: null,
        template: spec.template,
        system: spec.prompt.system,
        prompt: spec.prompt.prompt,
        schema: spec.schema,
        input: spec.input,
        // The tower's own model keeps the keys every earlier run used; another writer gets its own.
        cacheKey: [
          ...(model === tower.model ? [options.runId, key, spec.tag] : [options.runId, key, spec.tag, model]),
          ...sideKey,
        ],
        temperature: settings.draftTemperature,
        signal,
      });
    const draftAs = async (form: AbForm): Promise<IdeaFields | null> => {
      const input = {
        kind: "draft" as const,
        agentId: agent.id,
        ...base,
        roundSeed: `${seed}|${key}|${form}`,
        attempt: 0,
        focus: "anything" as const,
      };
      if (form === "diverge") {
        // As a round drafts it (decision 264), with no town history: the shortlist is spread by the
        // embedder, and the floor has nothing to compare with.
        const card = drawCard(streamFor(seed, key, "card"), "anything", true);
        const titles = settings.divergeTitles ?? 24;
        const done = await divergeThenWrite({
          size: candidates,
          diverge: () =>
            call({
              purpose: "frame",
              template: PROMPT_VERSIONS.diverge,
              prompt: divergePrompt(persona, { ...base, card, titles, focus, briefGiven: true }),
              schema: divergeOutput(titles),
              input: { ...input, kind: "diverge", card, titles, recent: [] },
              tag: "diverge-titles",
            }),
          describe: (kept) =>
            call({
              purpose: "frame",
              template: PROMPT_VERSIONS.describe,
              prompt: describePrompt(persona, { ...base, card, titles: kept, focus, briefGiven: true }),
              schema: describeOutput(kept.length),
              input: { ...input, kind: "describe", card, titles: kept, titlesAsked: titles },
              tag: "diverge-describe",
            }),
          embed: (texts) => embedAll(app, tower.providerId, texts, signal),
          recent: [],
          write: (chosen) =>
            call({
              purpose: "draft",
              template: PROMPT_VERSIONS.draftPlain,
              prompt: writePrompt(
                persona,
                { brief, angle: agent.profile.angle, chosen, examples: false },
                streamFor(seed, key, "voices"),
              ),
              schema: WriteOutput,
              input: { ...input, candidates: titles, chosen },
              tag: "diverge-write",
            }),
        });
        return done ? done.written.idea : null;
      }
      if (form !== "steps" && form !== "order") {
        const result = await call({
          purpose: "draft",
          template: form,
          // The same voices for every side: only the form differs.
          prompt: draftPrompt(
            persona,
            { ...base, focus, briefGiven: true },
            streamFor(seed, key, "voices"),
            form,
          ),
          schema: (form === "draft@3" ? draft3Output(candidates) : draftOutput(candidates)) as z.ZodType<{
            idea: IdeaFields;
          }>,
          input,
          tag: form,
        });
        return result.ok ? result.data.idea : null;
      }
      // Frame, pick, write, as a round does (decision 199). No town history here, so the writer's
      // typicality guess breaks ties after the gates.
      const done = await frameThenWrite({
        frame: () =>
          call({
            purpose: "frame",
            template: PROMPT_VERSIONS.frame,
            prompt: framePrompt(
              persona,
              { ...base, focus, briefGiven: true },
              streamFor(seed, key, "voices"),
            ),
            schema: frameOutput(candidates),
            input: { ...input, kind: "frame", recent: [] },
            tag: "steps-frame",
          }),
        embed: async () => [],
        recent: [],
        write: (chosen) =>
          call({
            purpose: "draft",
            template: form === "order" ? "draft@14" : PROMPT_VERSIONS.draft,
            prompt: writePrompt(
              persona,
              { brief, angle: agent.profile.angle, chosen, orderTest: form === "order" },
              streamFor(seed, key, "voices"),
            ),
            schema: WriteOutput,
            input: { ...input, chosen },
            tag: form === "order" ? "order-write" : "steps-write",
          }),
      });
      return done ? done.written.idea : null;
    };
    const draftSide = async (form: AbForm, side: number): Promise<IdeaFields | null> => {
      const idea = await draftAs(form);
      if (!idea) {
        failed[side === 0 ? "before" : "after"] += 1;
        log(
          `  pair ${index + 1}, ${form}${side === 1 && afterModel ? ` on ${afterModel}` : ""}: no usable draft.`,
        );
        return null;
      }
      // What graders see: the sanitiser's rules, as in a round.
      return sanitiseIdea(idea).neutral;
    };
    let sides: Array<IdeaFields | null>;
    if (trait) {
      const first = await draftSide(options.before, 0);
      persona = { ...persona, profile: { ...agent.profile, traits: [...withoutTrait, trait] } };
      sideKey = [`trait:${trait}`];
      sides = [first, await draftSide(options.after, 1)];
    } else if (afterModel) {
      const first = await draftSide(options.before, 0);
      model = afterModel;
      persona = { ...persona, family: afterFamily };
      sides = [first, await draftSide(options.after, 1)];
    } else {
      sides = await Promise.all([options.before, options.after].map((form, side) => draftSide(form, side)));
    }
    pairs.push({ index, brief, agentId: agent.id, before: sides[0] ?? null, after: sides[1] ?? null });
    log(`  pair ${index + 1} of ${options.pairs} drafted.`);
  }

  // How varied each side is within a brief, on the embedder the round's pick uses.
  const both = pairs.filter((p) => p.before && p.after);
  let variety: AbRun["variety"] = [];
  try {
    const vectors = await embedAll(
      app,
      tower.providerId,
      [
        ...both.map((p) => ideaCoreText(p.before as IdeaFields)),
        ...both.map((p) => ideaCoreText(p.after as IdeaFields)),
      ],
      signal,
    );
    variety = varietyByBrief(
      both.map((p) => p.brief),
      vectors,
    );
  } catch {
    log("  The embedder did not answer, so variety is not measured.");
  }

  const verdicts: AbVerdict[] = [];
  for (const judge of options.judges) {
    // Blind and of another family than either writer.
    if (judge.family === family || judge.family === afterFamily) continue;
    for (const pair of pairs) {
      if (!pair.before || !pair.after) continue;
      verdicts.push(await judgePair(app, judge, pair, options.runId, signal));
      log(`  ${judge.id}: pair ${pair.index + 1} judged.`);
    }
  }
  return {
    runId: options.runId,
    forms: { before: options.before, after: options.after },
    writer: { towerId: tower.id, model: tower.model, family },
    ...(afterModel ? { afterWriter: { model: afterModel, family: afterFamily } } : {}),
    judges: options.judges.filter((j) => j.family !== family && j.family !== afterFamily),
    pairs,
    verdicts,
    failed,
    variety,
  };
}

export async function judgePair(
  app: App,
  judge: AbJudge,
  pair: AbPair,
  runId: string,
  signal: AbortSignal,
  /** Only the whole idea in both orders: two calls a pair, for a judge with a small day (decision 337). */
  options: { wholeOnly?: boolean } = {},
): Promise<AbVerdict> {
  const before = pair.before as IdeaFields;
  const after = pair.after as IdeaFields;
  const h2h = async (a: IdeaFields, b: IdeaFields, tag: string): Promise<"A" | "B" | null> => {
    const prompt = headToHeadPrompt(a, b);
    const result = await app.calls.callModel({
      towerId: judge.towerId,
      actorId: null,
      providerId: judge.providerId,
      model: judge.model,
      purpose: "head_to_head",
      step: null,
      roundId: null,
      template: EVIDENCE_PROMPT_VERSIONS.head_to_head,
      system: prompt.system,
      prompt: prompt.prompt,
      schema: HeadToHeadOutput,
      input: { kind: "head_to_head", judgeId: judge.id, a, b },
      cacheKey: [runId, judge.id, `pair-${pair.index}`, tag],
      temperature: 0,
      signal,
    });
    return result.ok ? result.data.choice : null;
  };
  const share = async (a: IdeaFields, b: IdeaFields, tag: string) => {
    // After shown first, then after shown second.
    const first = await h2h(b, a, `${tag}-after-first`);
    const second = await h2h(a, b, `${tag}-after-second`);
    if (first === null || second === null) return { wins: null, consistent: null };
    const wins = (first === "A" ? 1 : 0) + (second === "B" ? 1 : 0);
    return { wins: wins / 2, consistent: wins !== 1 };
  };
  const whole = await share(before, after, "whole");
  if (options.wholeOnly)
    return {
      pair: pair.index,
      judgeId: judge.id,
      wholeWins: whole.wins,
      coreWins: null,
      consistent: whole.consistent,
      grades: null,
    };
  const core = await share(coreOnly(before), coreOnly(after), "core-both");

  // Grades: both sides in one call, in an order and a dimension order drawn for the pair.
  const rng: Rng = rngFromString(`${runId}|${judge.id}|grades|${pair.index}`);
  const dimOrder = rng.sample(DIMENSIONS, DIMENSIONS.length);
  const afterFirst = rng.chance(0.5);
  const items = afterFirst
    ? [
        { key: "X1", idea: after },
        { key: "X2", idea: before },
      ]
    : [
        { key: "X1", idea: before },
        { key: "X2", idea: after },
      ];
  const prompt = heldoutGradePrompt(dimOrder, items, rng, judge.family as ModelFamily);
  const graded = await app.calls.callModel({
    towerId: judge.towerId,
    actorId: null,
    providerId: judge.providerId,
    model: judge.model,
    purpose: "grade",
    step: null,
    roundId: null,
    template: HELDOUT_PROMPT_VERSION,
    system: prompt.system,
    prompt: prompt.prompt,
    schema: gradeOutput(["X1", "X2"], dimOrder),
    input: {
      kind: "grade",
      graderId: judge.id,
      phrasing: "H",
      dimOrder,
      items,
      roundSeed: `${runId}|${pair.index}`,
    },
    cacheKey: [runId, judge.id, `pair-${pair.index}`, "grades"],
    temperature: 0,
    signal,
  });
  let grades: AbVerdict["grades"] = null;
  if (graded.ok) {
    const afterKey = afterFirst ? "X1" : "X2";
    const beforeKey = afterFirst ? "X2" : "X1";
    const byDim = {} as Record<Dimension, { before: number; after: number }>;
    for (const d of DIMENSIONS)
      byDim[d] = {
        before: letterToPoints(graded.data[beforeKey]?.[d]?.letter ?? "C"),
        after: letterToPoints(graded.data[afterKey]?.[d]?.letter ?? "C"),
      };
    const mean = (side: "before" | "after") =>
      DIMENSIONS.reduce((s, d) => s + byDim[d][side], 0) / DIMENSIONS.length;
    grades = { before: mean("before"), after: mean("after"), byDim };
  }
  return {
    pair: pair.index,
    judgeId: judge.id,
    wholeWins: whole.wins,
    coreWins: core.wins,
    consistent: whole.consistent,
    grades,
  };
}

/** A mean with a 90% bootstrap interval over pairs. Null on fewer than three values. */
export function pairedInterval(
  values: readonly number[],
  rng: Rng,
  resamples = 2000,
): { mean: number; low: number; high: number; n: number } | null {
  if (values.length < 3) return null;
  const mean = (xs: readonly number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;
  const draws: number[] = [];
  for (let r = 0; r < resamples; r++)
    draws.push(mean(values.map(() => values[rng.int(values.length)] as number)));
  draws.sort((a, b) => a - b);
  return {
    mean: mean(values),
    low: draws[Math.floor(resamples * 0.05)] as number,
    high: draws[Math.floor(resamples * 0.95)] as number,
    n: values.length,
  };
}

const NUMBER = /\$?\d[\d,.]*%?|\b(?:one|two|three|four|five|six|seven|eight|nine|ten|twelve|twenty|half)\b/gi;

/** What the rules can count on one side's ideas. */
/**
 * The town's own places named in an idea's who, how, line or problem: Idea Tryouts, a tower, a
 * sector, a district. The people an idea is for live in the real world (decision 276); a small
 * writer put these in 4 to 9 of 24 ideas in run diverge-24b.
 */
export const TOWN_PLACE = /\b(Agent City|Idea Tryouts|[A-Z][A-Za-z]+ Tower|Sector \d+|Apartment City)\b/;

export function townPlaceNamed(idea: IdeaFields): boolean {
  return TOWN_PLACE.test([idea.whoFor, idea.howItWorks, idea.oneLiner, idea.problem ?? ""].join(" "));
}

/**
 * Whether the carry-on and stop counts ("N of M") count against a number the test names (decision
 * 283): null when the idea has no "of M" count; true when every M appears in the first test.
 */
export function countsMatchTest(idea: IdeaFields): boolean | null {
  const totals = [idea.passIf ?? "", idea.killIf ?? ""].flatMap((text) =>
    [...text.matchAll(/\bof\s+(\d[\d,]*)/gi)].map((m) => (m[1] as string).replace(/,/g, "")),
  );
  if (totals.length === 0) return null;
  const inTest = new Set((idea.firstTest.match(/\d[\d,]*/g) ?? []).map((n) => n.replace(/,/g, "")));
  return totals.every((t) => inTest.has(t));
}

export function sideStats(ideas: readonly IdeaFields[]): {
  ideas: number;
  /** Ideas that name one of the town's own places (decision 276). */
  townPlaces: number;
  /** Ideas with an "N of M" count, and of those, the ones whose M the test names (decision 283). */
  counted: number;
  countsMatch: number;
  meanWords: number;
  /** Numbers, prices and counts in the six parts every idea has, per idea. */
  numbersInCore: number;
  styleFails: number;
  flags: Record<IdeaFlag, number>;
  /** What is wrong with how the tests are written (decision 585). */
  testFaults: ReturnType<typeof countFaults>;
} {
  const flags: Record<IdeaFlag, number> = { opinion_test: 0, no_current_fix: 0, no_test_numbers: 0 };
  let words = 0;
  let numbers = 0;
  let styleFails = 0;
  let townPlaces = 0;
  let counted = 0;
  let countsMatch = 0;
  for (const idea of ideas) {
    const match = countsMatchTest(idea);
    if (match !== null) {
      counted += 1;
      if (match) countsMatch += 1;
    }
    if (townPlaceNamed(idea)) townPlaces += 1;
    words += neutralWordCount(idea);
    const core = coreOnly(idea);
    numbers +=
      [core.oneLiner, core.whoFor, core.howItWorks, core.whyNow, core.firstTest].join(" ").match(NUMBER)
        ?.length ?? 0;
    if (
      lintGenerated(
        Object.values(core)
          .filter((v) => typeof v === "string")
          .join(". "),
      ).verdict === "fail"
    )
      styleFails += 1;
    for (const flag of ideaFlags(idea)) flags[flag] += 1;
  }
  const n = Math.max(1, ideas.length);
  return {
    ideas: ideas.length,
    townPlaces,
    counted,
    countsMatch,
    meanWords: words / n,
    numbersInCore: numbers / n,
    testFaults: countFaults(ideas),
    styleFails,
    flags,
  };
}

/**
 * How varied each side's ideas are among those written for the same brief (decision 264; Meincke,
 * Mollick & Terwiesch 2024 measured the same thing as mean cosine within a pool): for each brief,
 * 1 minus the mean cosine between that side's ideas, and the after side's figure minus the before
 * side's. `vectors` holds the before side's ideas' embeddings, then the after side's, in the order
 * of `briefs`.
 */
export function varietyByBrief(
  briefs: readonly string[],
  vectors: readonly number[][],
): Array<{ brief: string; before: number; after: number }> {
  const n = briefs.length;
  if (vectors.length !== 2 * n) return [];
  const out: Array<{ brief: string; before: number; after: number }> = [];
  for (const brief of [...new Set(briefs)]) {
    const at = briefs.flatMap((b, i) => (b === brief ? [i] : []));
    if (at.length < 2) continue;
    const spread = (offset: number): number => {
      let sum = 0;
      let pairs = 0;
      for (let a = 0; a < at.length; a++)
        for (let b = a + 1; b < at.length; b++) {
          sum += cosine(
            vectors[offset + (at[a] as number)] as number[],
            vectors[offset + (at[b] as number)] as number[],
          );
          pairs += 1;
        }
      return 1 - sum / pairs;
    };
    out.push({ brief, before: spread(0), after: spread(n) });
  }
  return out;
}
