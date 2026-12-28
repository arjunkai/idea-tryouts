import {
  ANCHOR_SETS,
  ANCHORS,
  applyRescale,
  bootstrapRankGroups,
  expectedRating,
  type IdeaFields,
  type IdeaState,
  leanedTowardsBuying,
  letterToPoints,
  type ModelFamily,
  mean,
  PANEL_VERSION,
  panelTestKey,
  type Rescale,
  representativeQuotes,
  rngFromString,
  SELF_TEST_ANSWERS,
  sanitiseIdea,
  selfTestAnswers,
  selfTestIdeas,
  ssrDistribution,
  topShare,
} from "@agent-city/shared";
import type { SideJudgeConfig } from "../config";
import { PanelAnswerOutput, type Persona5, personasOutput } from "../tasks";
import { EVIDENCE_PROMPT_VERSIONS, panelAnswerPrompt, personaPrompt } from "./prompts";
import { type EvidenceContext, judgePayload, unmark } from "./run";

/**
 * Stage B: the simulated customer panel (docs/grading-design.md, item 6).
 *
 * Personas are written from the idea's stated audience, each answers in
 * free text, and the answers are scored by meaning against anchor
 * sentences. The method is untested on small models, so it runs a
 * self-test first and stays hidden until it passes.
 */

const PERSONAS_PER_CALL = 10;

export interface PanelPersonaResult {
  who: string;
  rating: number;
  said: string;
  family: ModelFamily;
}

/** Embed the six anchor sets with one embedder. */
async function anchorVectors(ctx: EvidenceContext, practice: boolean): Promise<number[][][] | null> {
  const flat = ANCHOR_SETS.flat();
  const { vectors } = await ctx.embed(flat, practice);
  if (vectors.length !== flat.length) return null;
  return ANCHOR_SETS.map((set, s) => set.map((_, r) => vectors[s * 5 + r] as number[]));
}

/** The self-test on record for an embedder and persona model, if any. */
export function selfTestFor(ctx: EvidenceContext, embedder: string, personaModel: string) {
  return ctx.app.store.state.lab.selfTests[`${embedder}|${personaModel}`] ?? null;
}

/**
 * Self-test steps 1 and 2 (the 25 fixed answers). Cheap: embeddings only.
 * The hashed practice embedder can't pass the accuracy bar, so for it only
 * the shape of the output is checked.
 */
export async function runAnswerSelfTest(ctx: EvidenceContext, practice: boolean) {
  const anchors = await anchorVectors(ctx, practice);
  const { vectors, embedder } = await ctx.embed(
    SELF_TEST_ANSWERS.map((a) => a.text),
    practice,
  );
  if (!anchors || vectors.length !== SELF_TEST_ANSWERS.length) return null;
  return { embedder, steps: selfTestAnswers(vectors, anchors, ctx.app.grading.panelK) };
}

/** Write personas for an idea with one judge, in calls of ten. */
async function writePersonas(
  ctx: EvidenceContext,
  judge: SideJudgeConfig,
  idea: IdeaFields,
  count: number,
  firstBatch: number,
  callKey: string,
): Promise<Persona5[]> {
  const batches = Math.ceil(count / PERSONAS_PER_CALL);
  const lists = await Promise.all(
    Array.from({ length: batches }, async (_, b) => {
      const size = Math.min(PERSONAS_PER_CALL, count - b * PERSONAS_PER_CALL);
      // Never one alone: an answer of one person is refused, and a panel of 22 came back as 20, one of 2 empty.
      const ask = Math.max(2, size);
      const batch = firstBatch + b;
      const prompt = personaPrompt(idea, ask, batch, Math.max(batches, batch + 1));
      const spec = {
        towerId: judge.towerId,
        actorId: judge.id,
        providerId: judge.providerId,
        model: judge.model,
        purpose: "persona" as const,
        template: EVIDENCE_PROMPT_VERSIONS.persona,
        system: prompt.system,
        prompt: prompt.prompt,
        schema: personasOutput(ask),
        input: { kind: "persona" as const, judgeId: judge.id, idea, count: ask, batch },
        temperature: ctx.app.grading.panelTemperature,
      };
      let result = await ctx.call({
        ...spec,
        cacheKey: [judge.id, `batch-${batch}`, `n-${size}`],
        callId: `call:ev:${callKey}:persona:${judge.id}:${batch}:${ctx.jobId}`,
      });
      // A failed persona call is retried once before the idea goes without (rubric.md, step 3).
      if (!result.ok) {
        result = await ctx.call({
          ...spec,
          cacheKey: [judge.id, `batch-${batch}`, `n-${size}`, "retry"],
          callId: `call:ev:${callKey}:persona:${judge.id}:${batch}:retry:${ctx.jobId}`,
        });
      }
      return result.ok ? result.data.personas.slice(0, size) : [];
    }),
  );
  return lists.flat();
}

/**
 * Run a panel of `count` personas on one idea, split across the judges'
 * families. Returns one rating per persona (the mean over its samples of
 * the rescaled expected rating), or null when nothing could be scored.
 */
export async function runPanel(
  ctx: EvidenceContext,
  judges: readonly SideJudgeConfig[],
  idea: IdeaFields,
  count: number,
  options: { practice: boolean; rescale: Rescale; callKey: string; firstBatch?: number; samples?: number },
): Promise<{ personas: PanelPersonaResult[]; embedder: string } | null> {
  if (judges.length === 0 || count <= 0) return null;
  const anchors = await anchorVectors(ctx, options.practice);
  if (!anchors) return null;
  const samples = options.samples ?? ctx.app.grading.samplesPerPersona;
  const per = Math.ceil(count / judges.length);
  const perJudge = await Promise.all(
    judges.map(async (judge, j) => {
      const want = Math.min(per, count - j * per);
      if (want <= 0) return [];
      const personas = await writePersonas(ctx, judge, idea, want, options.firstBatch ?? 0, options.callKey);
      const answered = await Promise.all(
        personas.map(async (persona, p) => {
          const texts = await Promise.all(
            Array.from({ length: samples }, async (_, sample) => {
              const prompt = panelAnswerPrompt(persona, idea);
              const result = await ctx.call({
                towerId: judge.towerId,
                actorId: judge.id,
                providerId: judge.providerId,
                model: judge.model,
                purpose: "panel_answer",
                template: EVIDENCE_PROMPT_VERSIONS.panel_answer,
                system: prompt.system,
                prompt: prompt.prompt,
                schema: PanelAnswerOutput,
                input: { kind: "panel_answer", judgeId: judge.id, idea, persona, sample },
                cacheKey: [judge.id, `sample-${sample}`],
                temperature: ctx.app.grading.panelTemperature,
                callId: `call:ev:${options.callKey}:answer:${judge.id}:${options.firstBatch ?? 0}:${p}:${sample}:${ctx.jobId}`,
              });
              // A small model sometimes copies the prompt's data mark into its answer.
              return result.ok ? unmark(result.data.answer) : null;
            }),
          );
          return { persona, judge, texts: texts.filter((t): t is string => t !== null) };
        }),
      );
      return answered.filter((a) => a.texts.length > 0);
    }),
  );
  const all = perJudge.flat();
  if (all.length === 0) return null;
  const { vectors, embedder } = await ctx.embed(
    all.flatMap((a) => a.texts),
    options.practice,
  );
  if (vectors.length === 0) return null;
  let at = 0;
  const personas = all.map((a) => {
    const ratings = a.texts.map((text) => {
      const raw = expectedRating(ssrDistribution(vectors[at++] as number[], anchors, ctx.app.grading.panelK));
      // The practice embedder can't read, and put a "no" under "who says yes" on a new person's first idea. A practice
      // customer answers with one of the fixed sentences, whose rating is known.
      const known = options.practice ? SELF_TEST_ANSWERS.find((s) => s.text === text)?.rating : undefined;
      return known ?? applyRescale(raw, options.rescale);
    });
    return {
      who: a.persona.who,
      rating: mean(ratings),
      said: a.texts[0] as string,
      family: a.judge.family,
    };
  });
  return { personas, embedder };
}

/**
 * Self-test step 3: the panel on the anchor ideas whose intended doability
 * is above F (all but A05, reported on its own). Pass at a rank correlation
 * of 0.6 with their intended usefulness and a spread of 0.25 between means.
 */
export async function runIdeaSelfTest(
  ctx: EvidenceContext,
  judges: readonly SideJudgeConfig[],
  rescale: Rescale,
  practice: boolean,
  personasPerIdea: number,
) {
  const rows: Array<{ id: string; intendedUsefulness: number; panelMean: number; personas: number }> = [];
  let a05Mean: number | null = null;
  for (const anchor of ANCHORS) {
    const result = await runPanel(ctx, judges, sanitiseIdea(anchor.idea).neutral, personasPerIdea, {
      practice,
      rescale,
      callKey: `selftest-${anchor.id}`,
    });
    if (!result) continue;
    const panelMean = mean(result.personas.map((p) => p.rating));
    if (letterToPoints(anchor.intendedBand.doability) === 0) {
      a05Mean = panelMean;
      continue;
    }
    rows.push({
      id: anchor.id,
      intendedUsefulness: letterToPoints(anchor.intendedBand.usefulness),
      panelMean,
      personas: result.personas.length,
    });
  }
  return {
    ...selfTestIdeas(rows),
    anchors: rows.map((r) => ({ id: r.id, mean: r.panelMean, personas: r.personas })),
    a05Mean,
  };
}

function panelEvent(
  idea: IdeaState,
  kind: "quick" | "full",
  judges: readonly SideJudgeConfig[],
  result: { personas: PanelPersonaResult[]; embedder: string },
  ctx: EvidenceContext,
  selfTest: "passed" | "shape_only",
) {
  const ratings = result.personas.map((p) => p.rating);
  const quotes = representativeQuotes(result.personas.map((p) => ({ rating: p.rating, text: p.said })));
  return {
    type: "evidence.panel_scored" as const,
    actorId: idea.agentId,
    towerId: idea.towerId,
    payload: {
      ideaId: idea.id,
      kind,
      status: "run" as const,
      reason: null,
      judges: judges.map(judgePayload),
      embedder: result.embedder,
      personas: result.personas,
      mean: mean(ratings),
      leaned: leanedTowardsBuying(ratings),
      samplesPerPersona: ctx.app.grading.samplesPerPersona,
      k: ctx.app.grading.panelK,
      quotes: {
        keen: quotes.keen?.text ?? null,
        neutral: quotes.neutral?.text ?? null,
        negative: quotes.negative?.text ?? null,
      },
      selfTest,
      profile: ctx.app.grading.name,
      practice: idea.mock,
      version: PANEL_VERSION,
    },
  };
}

/**
 * The panel for a set of ideas, in two parts that run as separate jobs (decision 106):
 * - `quick`, with every round: a quick panel on every idea;
 * - `full`, between rounds or on request: the full panel on the union of the pool's top 30%
 *   by quick panel and its top 30% by screening score, plus any idea in `force` (asked for by
 *   the user), with one top-up for top-five ideas still tied with a neighbour.
 * The office vote plays no part in who gets a panel. The full part records nothing for an idea
 * whose quick panel hasn't run.
 */
export async function runPanelStage(
  ctx: EvidenceContext,
  ideas: readonly IdeaState[],
  part: "quick" | "full" = "quick",
  force: ReadonlySet<string> = new Set(),
): Promise<void> {
  const { app } = ctx;
  const grading = app.grading;
  const state = () => app.store.state;
  const notRun = (
    idea: IdeaState,
    reason: "no_independent_judge" | "private_no_local_judge" | "not_run",
    selfTest: "failed" | "not_run",
  ) => {
    // The quick part has said so already; the full part has nothing to add.
    if (part === "full") return;
    ctx.emit({
      type: "evidence.panel_scored",
      actorId: idea.agentId,
      towerId: idea.towerId,
      payload: {
        ideaId: idea.id,
        kind: "quick",
        status: "not_run",
        reason,
        judges: [],
        embedder: "none",
        personas: [],
        mean: null,
        leaned: 0,
        samplesPerPersona: grading.samplesPerPersona,
        k: grading.panelK,
        quotes: { keen: null, neutral: null, negative: null },
        selfTest,
        profile: grading.name,
        practice: idea.mock,
        version: PANEL_VERSION,
      },
    });
  };

  // The practice embedder's self-test is a shape check, and runs by itself the first time.
  if (part === "quick" && ideas.some((i) => i.mock) && !selfTestFor(ctx, "mock-hash", "practice")) {
    const test = await runAnswerSelfTest(ctx, true);
    if (test) {
      ctx.emit({
        type: "lab.panel_selftest",
        payload: {
          embedder: "mock-hash",
          personaModel: "practice",
          k: grading.panelK,
          steps: test.steps,
          rescale: test.steps.rescale,
          ideas: null,
          level: test.steps.shapeOk ? "shape_only" : "failed",
          note: "The practice embedder hashes words, so only the shape of the output is checked.",
          version: PANEL_VERSION,
        },
      });
    }
  }

  const ready: Array<{
    idea: IdeaState;
    judges: SideJudgeConfig[];
    rescale: Rescale;
    selfTest: "passed" | "shape_only";
  }> = [];
  for (const idea of ideas) {
    const { judges, reason: noJudge } = ctx.judgesFor(idea, "B");
    const test = ctx.app.store.state.lab.selfTests[panelTestKey(idea.mock)] ?? null;
    const level = test?.level ?? null;
    if (level === null || level === "failed") {
      // Hidden until it passes: no persona calls are spent on a panel nobody may see.
      notRun(idea, "not_run", level === "failed" ? "failed" : "not_run");
      continue;
    }
    if (judges.length === 0) {
      notRun(idea, noJudge === "private_no_local_judge" ? noJudge : "no_independent_judge", "not_run");
      continue;
    }
    if (level === "shape_only" && !idea.mock) {
      notRun(idea, "not_run", "not_run");
      continue;
    }
    ready.push({ idea, judges, rescale: test?.rescale ?? { slope: 1, intercept: 0 }, selfTest: level });
  }

  // Quick panel on every idea.
  if (part === "quick") {
    await Promise.all(
      ready.map(async ({ idea, judges, rescale, selfTest }) => {
        if (state().ideas[idea.id]?.evidence.quickPanel?.status === "run") return;
        const result = await runPanel(ctx, judges, idea.neutral as IdeaFields, grading.quickPersonas, {
          practice: idea.mock,
          rescale,
          callKey: idea.id,
        });
        if (!result) {
          notRun(idea, "not_run", "not_run");
          return;
        }
        ctx.emit(panelEvent(idea, "quick", judges, result, ctx, selfTest));
      }),
    );
    return;
  }

  // Full panel: the union of the pool's top 30% by quick panel and its top 30% by screening score.
  const fullFor = new Set<string>();
  const pools = new Map<string, IdeaState[]>();
  for (const { idea } of ready) {
    const key = `${idea.briefId}|${idea.mock}`;
    if (!pools.has(key)) {
      pools.set(
        key,
        state()
          .ideaOrder.map((id) => state().ideas[id] as IdeaState)
          .filter((i) => i.briefId === idea.briefId && i.mock === idea.mock && i.mergedInto === null),
      );
    }
  }
  for (const pool of pools.values()) {
    const byPanel = topShare(
      pool.map((i) => ({ id: i.id, score: i.evidence.quickPanel?.mean ?? null })),
      grading.panelTopShare,
    );
    const byScreening = topShare(
      pool.map((i) => ({ id: i.id, score: i.evidence.checklist?.screening ?? null })),
      grading.panelTopShare,
    );
    for (const id of [...byPanel, ...byScreening]) fullFor.add(id);
  }
  for (const id of force) fullFor.add(id);
  await Promise.all(
    ready
      .filter(({ idea }) => fullFor.has(idea.id))
      .map(async ({ idea, judges, rescale, selfTest }) => {
        const now = state().ideas[idea.id];
        const quick = now?.evidence.quickPanel;
        if (quick?.status !== "run" || now?.evidence.fullPanel?.status === "run") return;
        // From the customers this idea really had: the quick panel's size may have been changed since, and a
        // full panel of 6 was then recorded with 4 (2026-12-24).
        const extra = grading.fullPersonas - quick.personas.length;
        const more =
          extra > 0
            ? await runPanel(ctx, judges, idea.neutral as IdeaFields, extra, {
                practice: idea.mock,
                rescale,
                callKey: idea.id,
                firstBatch: 100,
              })
            : null;
        // The extra customers didn't come (a limit, Ollama stopped): record nothing, so a later job
        // tries again, instead of calling the quick panel's ten a full panel for good.
        if (extra > 0 && !more) return;
        // Cut short by a round (decision 106): the customers who did answer are cached, and the
        // next try finishes the panel. Half a panel recorded now would stand for good.
        if (ctx.stopped()) return;
        const personas = [...quick.personas, ...(more?.personas ?? [])];
        ctx.emit(panelEvent(idea, "full", judges, { personas, embedder: quick.embedder }, ctx, selfTest));
      }),
  );

  // One top-up of 30 more for top-five ideas still tied with a neighbour, up to the cap.
  const fullPanels = app.store
    .ofTypes(["evidence.panel_scored"])
    .flatMap((e) =>
      e.type === "evidence.panel_scored" && e.payload.kind === "full" ? [e.payload.ideaId] : [],
    );
  for (const pool of pools.values()) {
    // Practice pools are never ranked, so they get no top-up.
    if (pool[0]?.mock) continue;
    const withFull = pool
      .map((i) => state().ideas[i.id] as IdeaState)
      .filter((i) => i.evidence.fullPanel?.status === "run");
    if (withFull.length < 2) continue;
    const groups = bootstrapRankGroups(
      withFull.map((i) => ({ id: i.id, values: i.evidence.fullPanel?.personas.map((p) => p.rating) ?? [] })),
      rngFromString(`panel-groups|${withFull[0]?.briefId}`),
      grading.bootstrap,
      grading.rankInterval,
    );
    const tied = groups
      .filter((g) => g.rank <= 5 && groups.some((o) => o.id !== g.id && o.group === g.group))
      .map((g) => g.id);
    await Promise.all(
      ready
        .filter(({ idea }) => tied.includes(idea.id))
        .map(async ({ idea, judges, rescale, selfTest }) => {
          const full = state().ideas[idea.id]?.evidence.fullPanel;
          if (!full || full.personas.length + 30 > grading.panelTopUpTo) return;
          // One top-up, once: asking again would replay the same stored customers and count each twice. Told by the
          // log, not by the panel's size, which the size set for a full panel may since have passed.
          if (fullPanels.filter((id) => id === idea.id).length > 1) return;
          const more = await runPanel(ctx, judges, idea.neutral as IdeaFields, 30, {
            practice: idea.mock,
            rescale,
            callKey: idea.id,
            firstBatch: 200,
          });
          if (!more || ctx.stopped()) return;
          ctx.emit(
            panelEvent(
              idea,
              "full",
              judges,
              { personas: [...full.personas, ...more.personas], embedder: full.embedder },
              ctx,
              selfTest,
            ),
          );
        }),
    );
  }
}
