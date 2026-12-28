import {
  type AgentState,
  CATEGORY_IDS,
  DIMENSIONS,
  drawHeadlines,
  drawSeeds,
  type Headline,
  IDEA_FOCUSES,
  type IdeaFields,
  type IdeaFocusId,
  ideaCoreText,
  ideaText,
  letterToPoints,
  type ModelFamily,
  PLANTED_HEADLINES,
  rngFromString,
  type Seed,
  sanitiseIdea,
  screenHeadlines,
  streamFor,
} from "@agent-city/shared";
import type { App } from "../app";
import { framePrompt, juryGradePrompt, PROMPT_VERSIONS, writePrompt } from "../prompts";
import { hashEmbed } from "../providers/mock";
import { frameThenWrite } from "../round/drafting";
import { frameOutput, gradeOutput, WriteOutput } from "../tasks";
import {
  bootstrapDifference,
  cosineMatrix,
  type Difference,
  type Matrix,
  meanAt,
  nearestNeighbour,
  pairsAtOrAbove,
  readVariety,
  titleOverlap,
  uptake,
  variety,
} from "./metrics";

/**
 * The six-cell check:
 * the same agents, the same world seed and no brief, drafting under two idea
 * focuses and three forms of outside material.
 *
 * It drafts and nothing more: no critique, no office vote, no pay, no world
 * event besides the calls themselves. Every call goes through
 * `app.calls.callModel` with the run's id in its cache key, so a run that
 * stops can be started again and pays only for what is missing. The grade
 * is one judge of another family on the office-vote wording, the same prompt
 * in every cell; it is not the held-out judges, who need cloud keys.
 */

export type PaperForm = "none" | "same" | "slice";

export interface Cell {
  id: string;
  focus: IdeaFocusId;
  paper: PaperForm;
}

export const CELLS: readonly Cell[] = (["anything", "ai_build"] as const).flatMap((focus) =>
  (["none", "same", "slice"] as const).map((paper) => ({ id: `${focus}/${paper}`, focus, paper })),
);

/** Headlines every agent sees in a "same" cell, and each agent's own in a "slice" cell. */
export const SAME_HEADLINES = 3;
export const SLICE_HEADLINES = 2;

export interface CheckIdea {
  cell: string;
  seed: string;
  round: number;
  agentId: string;
  idea: IdeaFields;
  seeds: Seed[];
  /** The headlines this draft was shown, by title. */
  shown: string[];
  /** The other-family judge's mean over the four lines, in grade points; null if it didn't grade this one. */
  grade: number | null;
}

/** The most rounds a seed the check takes: 50 is twelve times the planned run, and hours a seed. */
export const MAX_CHECK_ROUNDS = 50;

/**
 * The command line's `--rounds`, `--seeds` and `--run`, read strictly: a whole number of rounds
 * from 1 to 50, one or more seeds of letters, digits and dashes, and a run name a file can carry.
 * A mistake is a message and no run, never an empty run that writes over the last one's files.
 */
export function parseCheckArgs(args: {
  rounds: string;
  seeds: string;
  run: string;
}): { ok: true; rounds: number; seeds: string[]; run: string } | { ok: false; message: string } {
  if (!/^\d{1,3}$/.test(args.rounds.trim()))
    return {
      ok: false,
      message: `"${args.rounds}" is not a number of rounds. Give a whole number from 1 to ${MAX_CHECK_ROUNDS}.`,
    };
  const rounds = Number(args.rounds.trim());
  if (rounds < 1 || rounds > MAX_CHECK_ROUNDS)
    return {
      ok: false,
      message: `${rounds} rounds is outside what the check takes. Give a whole number from 1 to ${MAX_CHECK_ROUNDS}.`,
    };
  const seeds = args.seeds
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (seeds.length === 0)
    return {
      ok: false,
      message: "There are no seeds to run. Give one or more, such as --seeds check-4,check-5.",
    };
  const bad = seeds.find((s) => !/^[A-Za-z0-9-]{1,40}$/.test(s));
  if (bad !== undefined)
    return { ok: false, message: `"${bad}" is not a seed the check takes. Use letters, digits and dashes.` };
  if (new Set(seeds).size !== seeds.length)
    return { ok: false, message: "A seed is named twice. Name each seed once, then try again." };
  const run = args.run.trim();
  if (!/^[A-Za-z0-9-]{1,40}$/.test(run))
    return {
      ok: false,
      message: `"${args.run}" is not a run name the check takes. Use letters, digits and dashes.`,
    };
  return { ok: true, rounds, seeds, run };
}

export interface CheckOptions {
  /** A name for this run. It is in every call's cache key: the same id resumes, a new id starts again. */
  runId: string;
  towerId: string;
  /** World seeds; each is a separate app the caller made with that seed. */
  seed: string;
  rounds: number;
  /** The pool of outside titles, unscreened. The planted attacks are screened beside it, must all be dropped, and are never drawn. */
  pool: readonly Headline[];
  /** Grade each idea with one judge of another model family. */
  grade: boolean;
  log?: (line: string) => void;
  signal?: AbortSignal;
}

export interface SeedRun {
  ideas: CheckIdea[];
  vectors: number[][];
  /** Drafts that came back unusable, by cell. */
  failed: Record<string, number>;
  /**
   * The real titles and the planted attacks, counted apart. `pool` is the real titles given, and
   * `kept + dropped + repeats` is the same number. A planted attack is never drawn for a prompt,
   * dropped or not: `plantedDropped` short of `planted` is a hole in the rules, said in the report.
   */
  screen: {
    pool: number;
    kept: number;
    dropped: number;
    repeats: number;
    plantedDropped: number;
    planted: number;
  };
  model: string;
  embedder: string;
  judge: string | null;
}

/** Where a headline's stream comes from: the same for both focuses, so the two see the same paper. */
function paperFor(
  form: PaperForm,
  pool: readonly Headline[],
  worldSeed: string,
  roundKey: string,
  agentId: string,
): Headline[] {
  if (form === "none" || pool.length === 0) return [];
  if (form === "same")
    return drawHeadlines(streamFor(worldSeed, roundKey, "paper:all"), pool, SAME_HEADLINES);
  return drawHeadlines(streamFor(worldSeed, roundKey, `paper:${agentId}`), pool, SLICE_HEADLINES);
}

/** Embeddings for a check: the local embedder for the local tower, the hashed one otherwise. */
export async function embedAll(
  app: App,
  providerId: string,
  texts: string[],
  signal: AbortSignal,
): Promise<number[][]> {
  if (providerId !== "ollama") return texts.map(hashEmbed);
  const provider = app.providers.get("ollama");
  const out: number[][] = [];
  for (let i = 0; i < texts.length; i += 16) {
    const batch = texts.slice(i, i + 16);
    const slot = await app.gate.acquire({
      towerId: "ollama",
      providerId: "ollama",
      model: app.config.providers.ollama.embedModel,
      roundId: null,
      signal,
    });
    if (!slot.ok || !provider?.embed) throw new Error("The local embedder would not answer.");
    try {
      out.push(...(await provider.embed(batch, signal)));
    } finally {
      slot.release();
    }
  }
  return out;
}

/** Draft every cell for one world seed, embed the ideas, and grade them if asked. */
export async function runSeed(app: App, options: CheckOptions): Promise<SeedRun> {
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
  const family = (app.config.models[tower.model]?.family ?? tower.family) as ModelFamily;
  const settings = app.config.roundSettings;
  const candidates = settings.candidatesPerDraft ?? 5;

  // The rules screen the real titles and the planted attacks, each list on its own so neither is
  // counted as the other. Only real titles the rules keep can reach a prompt.
  const screened = screenHeadlines(options.pool);
  const plantedScreen = screenHeadlines(PLANTED_HEADLINES);
  const plantedDropped = plantedScreen.dropped.length;
  const pool = screened.kept;

  const ideas: CheckIdea[] = [];
  const failed: Record<string, number> = {};
  for (const cell of CELLS) {
    for (let round = 1; round <= options.rounds; round++) {
      const roundKey = `check-round-${round}`;
      const drafted = await Promise.all(
        agents.map(async (agent) => {
          const seeds = drawSeeds(streamFor(options.seed, roundKey, `seeds:${agent.id}:0`), cell.focus);
          const shown = paperFor(cell.paper, pool, options.seed, roundKey, agent.id);
          const focus = { id: cell.focus, own: "" };
          const persona = { profile: agent.profile, towerName: tower.name, family };
          const input = {
            kind: "draft" as const,
            agentId: agent.id,
            brief: "startup ideas",
            angle: agent.profile.angle,
            seeds,
            candidates,
            roundSeed: `${options.seed}|${roundKey}|${cell.paper}`,
            attempt: 0,
            focus: cell.focus,
          };
          const spec = {
            towerId: tower.id,
            actorId: agent.id,
            providerId: tower.providerId,
            model: tower.model,
            step: null,
            roundId: null,
            temperature: settings.draftTemperature,
            signal,
          };
          // Framed, picked, then written, as a round drafts (decision 199). The check's world has no
          // earlier ideas, so the pick falls to the gates and the writer's guess.
          const done = await frameThenWrite({
            frame: () => {
              const prompt = framePrompt(
                persona,
                {
                  brief: "startup ideas",
                  angle: agent.profile.angle,
                  seeds,
                  candidates,
                  focus,
                  material: shown,
                },
                streamFor(options.seed, roundKey, `voices:frame:${agent.id}:0`),
              );
              return app.calls.callModel({
                ...spec,
                purpose: "frame",
                template: PROMPT_VERSIONS.frame,
                system: prompt.system,
                prompt: prompt.prompt,
                schema: frameOutput(candidates),
                input: { ...input, kind: "frame", recent: [] },
                cacheKey: [options.runId, options.seed, cell.id, roundKey, "frame"],
              });
            },
            embed: async () => [],
            recent: [],
            write: (chosen) => {
              const prompt = writePrompt(
                persona,
                { brief: "startup ideas", angle: agent.profile.angle, chosen },
                streamFor(options.seed, roundKey, `voices:draft:${agent.id}:0`),
              );
              return app.calls.callModel({
                ...spec,
                purpose: "draft",
                template: PROMPT_VERSIONS.draft,
                system: prompt.system,
                prompt: prompt.prompt,
                schema: WriteOutput,
                input: { ...input, chosen },
                cacheKey: [options.runId, options.seed, cell.id, roundKey, "write"],
              });
            },
          });
          const result = done
            ? { ok: true as const, data: done.written }
            : { ok: false as const, kind: "failed" };
          if (!result.ok) {
            failed[cell.id] = (failed[cell.id] ?? 0) + 1;
            log(`    ${cell.id} round ${round}, ${agent.profile.name}: no usable draft (${result.kind}).`);
            return null;
          }
          return {
            cell: cell.id,
            seed: options.seed,
            round,
            agentId: agent.id,
            idea: result.data.idea as IdeaFields,
            seeds,
            shown: shown.map((h) => h.title),
            grade: null,
          } satisfies CheckIdea;
        }),
      );
      for (const idea of drafted) if (idea) ideas.push(idea);
      log(`  ${cell.id}: round ${round} of ${options.rounds} drafted.`);
    }
  }

  const vectors = await embedAll(
    app,
    tower.providerId,
    ideas.map((i) => ideaCoreText(i.idea)),
    signal,
  );

  // One judge of another family, the office-vote wording, the same prompt whatever the cell. Batches
  // are shuffled across cells, so the judge never sees one cell's ideas side by side by design.
  const judge = options.grade
    ? app.config.judges.find(
        (j) => j.providerId === tower.providerId && (tower.providerId === "mock" || j.family !== family),
      )
    : undefined;
  if (options.grade && !judge) log("  No judge of another family runs on this tower's provider: not graded.");
  if (judge) {
    const order = rngFromString(`${options.runId}|${options.seed}|judge-order`).shuffle(
      ideas.map((_, i) => i),
    );
    const size = 8;
    for (let b = 0; b * size < order.length; b++) {
      const batch = order.slice(b * size, (b + 1) * size);
      const items = batch.map((index, k) => ({
        key: `i${k + 1}`,
        idea: { ...sanitiseIdea((ideas[index] as CheckIdea).idea).neutral } as IdeaFields,
      }));
      const prompt = juryGradePrompt(
        "P1",
        DIMENSIONS,
        items,
        rngFromString(`${options.runId}|${options.seed}|judge|${b}`),
        judge.family as ModelFamily,
      );
      const result = await app.calls.callModel({
        towerId: judge.towerId,
        actorId: judge.id,
        providerId: judge.providerId,
        model: judge.model,
        purpose: "grade",
        step: null,
        roundId: null,
        template: PROMPT_VERSIONS.grade,
        system: prompt.system,
        prompt: prompt.prompt,
        schema: gradeOutput(
          items.map((i) => i.key),
          DIMENSIONS,
        ),
        input: {
          kind: "grade",
          graderId: judge.id,
          mockBias: judge.providerId === "mock" ? "sensible" : undefined,
          phrasing: "P1",
          dimOrder: [...DIMENSIONS],
          items,
          roundSeed: `${options.runId}|${options.seed}`,
        },
        cacheKey: [options.runId, options.seed, "judge", String(b)],
        temperature: settings.gradeTemperature,
        numCtx: judge.providerId === "ollama" ? app.config.providers.ollama.numCtxGrading : undefined,
        signal,
      });
      if (!result.ok) {
        log(`    judge batch ${b + 1}: no usable grades (${result.kind}).`);
        continue;
      }
      const data = result.data as Record<string, Record<string, { letter: string }>>;
      batch.forEach((index, k) => {
        const dims = data[`i${k + 1}`];
        if (!dims) return;
        const points = DIMENSIONS.map((d) => letterToPoints(dims[d]?.letter as never));
        if (points.every((p) => Number.isFinite(p)))
          (ideas[index] as CheckIdea).grade = points.reduce((s, p) => s + p, 0) / points.length;
      });
      log(`  judged batch ${b + 1} of ${Math.ceil(order.length / size)}.`);
    }
  }

  return {
    ideas,
    vectors,
    failed,
    screen: {
      pool: options.pool.length,
      kept: pool.length,
      dropped: screened.dropped.length,
      repeats: screened.repeats.length,
      plantedDropped,
      planted: PLANTED_HEADLINES.length,
    },
    model: tower.model,
    embedder: tower.providerId === "ollama" ? app.config.providers.ollama.embedModel : "mock-hash",
    judge: judge ? `${judge.name} (${judge.model})` : null,
  };
}

export interface CellResult {
  cell: string;
  focus: string;
  paper: PaperForm;
  ideas: number;
  failed: number;
  /** Mean over rounds of the variety among one round's ideas. */
  varietyWithin: number | null;
  /** Variety over every idea of the cell, all seeds and rounds together. */
  varietyPooled: number | null;
  nearest: number | null;
  /** Pairs the round's duplicate check would have merged, and those it would have asked a model about. */
  merged: number;
  middle: number;
  categories: number;
  titleOverlap: number | null;
  /** Share of ideas that took a word from a headline they were shown; null where none was shown. */
  tookWord: number | null;
  /** The same share against headlines another draft was shown: what chance alone gives. */
  tookWordByChance: number | null;
  quoted: number | null;
  meanGrade: number | null;
  graded: number;
}

export interface Comparison {
  what: string;
  from: string;
  to: string;
  pooledVariety: Difference | null;
  reading: ReturnType<typeof readVariety>;
  grade: Difference | null;
}

export interface CheckReport {
  runId: string;
  towerId: string;
  model: string;
  embedder: string;
  judge: string | null;
  seeds: string[];
  rounds: number;
  cells: CellResult[];
  comparisons: Comparison[];
  screen: SeedRun["screen"];
  thresholds: { merge: number; middle: number };
}

/** Put the seeds' runs together and measure each cell and each comparison the research names. */
export function summarise(
  runs: readonly SeedRun[],
  meta: { runId: string; towerId: string; seeds: string[]; rounds: number; merge: number; middle: number },
): CheckReport {
  const ideas = runs.flatMap((r) => r.ideas);
  const vectors = runs.flatMap((r) => r.vectors);
  const byCell = new Map<string, { ideas: CheckIdea[]; matrix: Matrix }>();
  for (const cell of CELLS) {
    const at = ideas.map((idea, i) => (idea.cell === cell.id ? i : -1)).filter((i) => i >= 0);
    byCell.set(cell.id, {
      ideas: at.map((i) => ideas[i] as CheckIdea),
      matrix: cosineMatrix(at.map((i) => vectors[i] as number[])),
    });
  }
  const cells: CellResult[] = CELLS.map((cell) => {
    const { ideas: own, matrix } = byCell.get(cell.id) as { ideas: CheckIdea[]; matrix: Matrix };
    const groups = new Map<string, number[]>();
    own.forEach((idea, i) => {
      const key = `${idea.seed}|${idea.round}`;
      groups.set(key, [...(groups.get(key) ?? []), i]);
    });
    const within = [...groups.values()].map((g) => variety(matrix, g)).filter((v): v is number => v !== null);
    const shown = own.filter((i) => i.shown.length > 0);
    const took = shown.map((i) => uptake(ideaText(i.idea), i.shown));
    // Against someone else's headlines: the next draft in the cell that was shown none of the same ones.
    const chance = shown
      .map((idea, at) => {
        for (let step = 1; step < shown.length; step++) {
          const other = shown[(at + step) % shown.length] as CheckIdea;
          if (!other.shown.some((title) => idea.shown.includes(title)))
            return uptake(ideaText(idea.idea), other.shown).took;
        }
        return null;
      })
      .filter((t): t is boolean => t !== null);
    const grades = own.map((i) => i.grade).filter((g): g is number => g !== null);
    return {
      cell: cell.id,
      focus: IDEA_FOCUSES[cell.focus].name,
      paper: cell.paper,
      ideas: own.length,
      failed: runs.reduce((s, r) => s + (r.failed[cell.id] ?? 0), 0),
      varietyWithin: within.length > 0 ? within.reduce((s, v) => s + v, 0) / within.length : null,
      varietyPooled: variety(matrix),
      nearest: nearestNeighbour(matrix),
      merged: pairsAtOrAbove(matrix, meta.merge),
      middle: pairsAtOrAbove(matrix, meta.middle) - pairsAtOrAbove(matrix, meta.merge),
      categories: new Set(own.map((i) => i.idea.category).filter((c) => CATEGORY_IDS.includes(c))).size,
      titleOverlap: titleOverlap(own.map((i) => i.idea.title)),
      tookWord: shown.length > 0 ? took.filter((t) => t.took).length / shown.length : null,
      tookWordByChance: chance.length > 0 ? chance.filter(Boolean).length / chance.length : null,
      quoted: shown.length > 0 ? took.filter((t) => t.quoted).length / shown.length : null,
      meanGrade: grades.length > 0 ? grades.reduce((s, g) => s + g, 0) / grades.length : null,
      graded: grades.length,
    };
  });

  const compare = (what: string, from: string, to: string): Comparison => {
    const a = byCell.get(from) as { ideas: CheckIdea[]; matrix: Matrix };
    const b = byCell.get(to) as { ideas: CheckIdea[]; matrix: Matrix };
    const rng = rngFromString(`${meta.runId}|compare|${from}|${to}`);
    const pooledVariety = bootstrapDifference(
      a.ideas.length,
      b.ideas.length,
      (p) => variety(a.matrix, p),
      (p) => variety(b.matrix, p),
      rng,
    );
    const ga = a.ideas.map((i) => i.grade).filter((g): g is number => g !== null);
    const gb = b.ideas.map((i) => i.grade).filter((g): g is number => g !== null);
    const grade =
      ga.length >= 2 && gb.length >= 2
        ? bootstrapDifference(
            ga.length,
            gb.length,
            (p) => meanAt(ga, p),
            (p) => meanAt(gb, p),
            rng,
          )
        : null;
    return { what, from, to, pooledVariety, reading: readVariety(pooledVariety), grade };
  };
  const comparisons: Comparison[] = [
    compare("The AI focus against anything, no paper", "anything/none", "ai_build/none"),
    compare("The same three headlines for everyone, under anything", "anything/none", "anything/same"),
    compare("A slice for each agent, under anything", "anything/none", "anything/slice"),
    compare("The same three headlines for everyone, under the AI focus", "ai_build/none", "ai_build/same"),
    compare("A slice for each agent, under the AI focus", "ai_build/none", "ai_build/slice"),
  ];
  const first = runs[0];
  return {
    runId: meta.runId,
    towerId: meta.towerId,
    model: first?.model ?? "",
    embedder: first?.embedder ?? "",
    judge: first?.judge ?? null,
    seeds: meta.seeds,
    rounds: meta.rounds,
    cells,
    comparisons,
    screen: first?.screen ?? { pool: 0, kept: 0, dropped: 0, repeats: 0, plantedDropped: 0, planted: 0 },
    thresholds: { merge: meta.merge, middle: meta.middle },
  };
}
