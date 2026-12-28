import { createReadStream, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createGunzip } from "node:zlib";
import {
  ANCHORS,
  answerFromProbabilities,
  answerFromSamples,
  auc,
  baselineBar,
  bootstrapInterval,
  CANARIES,
  checkRubricEcho,
  DIMENSIONS,
  type Dimension,
  failedShare,
  IDEA_QUESTIONS,
  IdeaFields,
  LAB_FAILED_MOST,
  LAB_STOPPED_REASON,
  type LabSetupResult,
  leavePairOutAuc,
  letterToPoints,
  mean,
  PANEL_VERSION,
  precisionAtTop,
  rngFromString,
  sanitiseIdea,
  screeningScore,
  sd,
  spearman,
  stripEcho,
  topShare,
} from "@agent-city/shared";
import { z } from "zod";
import type { App } from "../app";
import { limitsFor, REPO_ROOT, type SideJudgeConfig } from "../config";
import { ollamaIsUp, usableSideJudges } from "../evidence/judges";
import { runAnswerSelfTest, runIdeaSelfTest, runPanel, selfTestFor } from "../evidence/panel";
import {
  checklistPrompt,
  EVIDENCE_PROMPT_VERSIONS,
  leakagePrompt,
  normalisePrompt,
} from "../evidence/prompts";
import { type CorpusCase, corpusFile } from "../evidence/reference";
import { type EvidenceContext, type EvidenceRunner, evidenceVersions } from "../evidence/run";
import { juryGradePrompt, PROMPT_VERSIONS } from "../prompts";
import { CloudProvider } from "../providers/cloud";
import { gradeOutput, LeakageOutput, OneWordOutput } from "../tasks";
import { boundedLines, downloadTo, kickstarterUrlAllowed } from "./download";

/**
 * The Grader lab (docs/grading-design.md, "The Grader lab"): a built-in way
 * to measure each grading setup against real outcomes.
 *
 * - `build` makes IdeaBench: post-cutoff items from Kickstarter and Show HN
 *   with known outcomes, rewritten into the same neutral template as live
 *   ideas, minus any item a judge already knows the outcome of. It also
 *   writes the reference corpus the evidence card retrieves from.
 * - `run` answers the checklist for every item with each judge and reports
 *   AUC with a bootstrap interval, against a metadata baseline per source.
 * - `selfTest` runs the customer panel's self-test.
 *
 * Raw data stays in `data/ideabench/` and is never committed or shared: the
 * sources' licences are unclear. Results from fewer than 200 test items are
 * a sample, and are never written to config as the chosen judges.
 */

export const BENCHMARK_VERSION = "ideabench-sample-v1";
/** How many times each judge grades the canaries and their twins in a lab run. */
export const CANARY_GRADINGS = 3;
/** What a run the owner stopped records (decision 321). */
export { LAB_STOPPED_REASON };

/** How many launches a set is made of, where nobody asks for another number. */
const LAUNCHES = 40;
const DAY = 86_400_000;

const BenchItem = z.object({
  id: z.string(),
  source: z.enum(["kickstarter", "show_hn"]),
  title: z.string(),
  text: z.string(),
  category: z.string(),
  launch: z.string(),
  /** The binary label: funded, or in the top third by points. */
  success: z.boolean(),
  /** The continuous label: share of goal pledged, or points. */
  cont: z.number(),
  /** Launch-time facts for the metadata baseline. Never shown to a judge. */
  meta: z.record(z.string(), z.number()),
  /** The item in the neutral template, as a judge sees it. */
  idea: IdeaFields.optional(),
});
export type BenchItem = z.infer<typeof BenchItem>;

const Benchmark = z.object({
  benchmarkId: z.string(),
  cutoff: z.string(),
  builtAt: z.number(),
  items: z.array(BenchItem),
});
export type Benchmark = z.infer<typeof Benchmark>;

const PRODUCT_CATEGORIES = ["Technology", "Design", "Games", "Food", "Publishing"];

export interface BuildOptions {
  /** Items to aim for, split evenly between the sources and between outcomes. */
  sample?: number;
  /** Fetch missing raw files. Tests pass false and supply their own. */
  download?: boolean;
  now?: number;
  log?: (line: string) => void;
  /** Judges for the measures only to measure too, by id (decision 359: the desktop's 12B and 9B). */
  include?: readonly string[];
}

/** What a run would cost and who would sit, read before it starts. */
export interface LabEstimate {
  calls: number;
  minutes: number;
  items: number;
  /** Every tower it would use, with its calls. */
  towers: Array<{ name: string; calls: number }>;
  /** Judges that could be measured and won't be: the owner hasn't let the lab use their tower, or it is stopped. */
  leftOut: Array<{ judge: string; tower: string; why: "off" | "stopped" }>;
  /** Only practice judges can sit, because Ollama isn't running. */
  practice: boolean;
}

interface RawProject {
  id: string;
  name: string;
  blurb: string;
  category: string;
  goalUsd: number;
  state: string;
  launchedAt: number;
  percentFunded: number;
}

interface RawPost {
  id: string;
  title: string;
  text: string;
  points: number;
  createdAt: number;
  link: boolean;
}

function stripHtml(text: string): string {
  return text
    .replace(/<p>/g, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#x2F;/g, "/")
    .replace(/[ \t]+/g, " ")
    .trim();
}

export class Lab {
  /** What the lab is doing now, for the page. Null when idle. */
  busy: string | null = null;
  /** How far the job has got, in calls: a run of an hour said only that it was going. Null when unknown. */
  progress: { done: number; of: number } | null = null;

  constructor(
    private readonly app: App,
    private readonly evidence: EvidenceRunner,
    /** Practice mode: only practice judges, even when Ollama is running on this machine. */
    private readonly practiceOnly = false,
  ) {}

  private dir(): string {
    const dir = path.join(this.app.env.dataDir, "ideabench");
    mkdirSync(path.join(dir, "raw"), { recursive: true });
    return dir;
  }

  /** A raw file from this world's folder, or from the main data folder (practice mode reuses its downloads). */
  private rawFile(name: string): string | null {
    const shared = path.join(REPO_ROOT, "data");
    // Only a world kept inside the main data folder (practice mode) borrows its downloads.
    const dirs = [path.join(this.dir(), "raw")];
    if (path.resolve(this.app.env.dataDir).startsWith(shared))
      dirs.push(path.join(shared, "ideabench", "raw"));
    for (const dir of dirs) {
      const file = path.join(dir, name);
      if (existsSync(file)) return file;
    }
    return null;
  }

  benchmarkFile(): string {
    return path.join(this.dir(), "benchmark.json");
  }

  loadBenchmark(): Benchmark | null {
    const file = this.benchmarkFile();
    if (!existsSync(file)) return null;
    const parsed = Benchmark.safeParse(JSON.parse(readFileSync(file, "utf8")));
    // An empty one, from a build with no network before 2026-12-23, is none.
    return parsed.success && parsed.data.items.length > 0 ? parsed.data : null;
  }

  /** Items start at least a month after the latest training cutoff among the judges tested. */
  cutoffFor(judges: readonly SideJudgeConfig[]): string {
    const cutoffs = judges.map(
      (j) => this.app.config.models[j.model]?.trainingCutoff ?? this.app.config.defaultCutoff,
    );
    return cutoffs.sort().pop() ?? this.app.config.defaultCutoff;
  }

  /** The running lab job's stop, while one runs (decision 321). */
  private stopper: AbortController | null = null;

  /**
   * Stop the job that is running: its calls in flight are cut, it records that it was stopped, and
   * every answer it already had stays in the cache, so running it again carries on. False when
   * nothing is running.
   */
  stop(): boolean {
    // Runs only: a self-test or build cut short would record a failure it never had.
    if (this.busy !== "running the lab" || !this.stopper || this.stopper.signal.aborted) return false;
    this.stopper.abort();
    return true;
  }

  private async exclusive<T>(what: string, work: () => Promise<T>): Promise<T> {
    if (this.busy) throw new Error(`The lab is busy (${this.busy}). Wait for it to finish, then try again.`);
    this.busy = what;
    this.stopper = new AbortController();
    // A build or a self-test says it is going, as a run does (decision 330).
    const job =
      what === "building the benchmark" ? "build" : what === "testing the customer panel" ? "selftest" : null;
    if (job) this.app.store.append({ type: "lab.job_started", payload: { job } });
    let ok = false;
    try {
      const out = await work();
      ok = true;
      return out;
    } finally {
      if (job) this.app.store.append({ type: "lab.job_ended", payload: { job, ok } });
      this.busy = null;
      this.progress = null;
      this.stopper = null;
    }
  }

  private async judges(
    include: readonly string[] = [],
  ): Promise<{ judges: SideJudgeConfig[]; ollamaUp: boolean; ctx: EvidenceContext }> {
    const ollamaUp = this.practiceOnly ? false : await ollamaIsUp(this.app);
    const ctx = this.evidence.context(ollamaUp, this.stopper?.signal);
    const counted: EvidenceContext = {
      ...ctx,
      call: async (spec) => {
        const result = await ctx.call(spec);
        if (this.progress) this.progress.done = Math.min(this.progress.done + 1, this.progress.of);
        return result;
      },
    };
    return { judges: await this.seats(ollamaUp, include), ollamaUp, ctx: counted };
  }

  /** The judges a job would use now. A local tower whose program answers again is opened first. */
  private async seats(ollamaUp: boolean, include: readonly string[] = []): Promise<SideJudgeConfig[]> {
    // Its sign outlived the outage, and the lab measured the cloud judge alone without a word.
    if (ollamaUp)
      await this.app.gate.lookAgain(async (id) => (await this.app.providers.get(id)?.health()) ?? null);
    return usableSideJudges(this.app, "evidence", ollamaUp ? "real" : "mock", "lab", ollamaUp, include);
  }

  /** The calls one judge makes in a run: every question on every item, then the planted tricks. */
  private callsOf(judge: SideJudgeConfig, items: number): number {
    const samples =
      this.app.providers.get(judge.providerId)?.oneWordProbs === true ? 1 : this.app.grading.checklistSamples;
    return items * IDEA_QUESTIONS.length * samples + 3 * CANARY_GRADINGS;
  }

  // â”€â”€ Self-test â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

  /** The customer panel's self-test: the 25 answers, the rescale, then the anchor ideas. */
  selfTest(options: { personasPerIdea?: number } = {}): Promise<"passed" | "shape_only" | "failed"> {
    return this.exclusive("testing the customer panel", async () => {
      const { judges, ollamaUp, ctx } = await this.judges();
      const practice = !ollamaUp;
      const answers = await runAnswerSelfTest(ctx, practice);
      if (!answers) throw new Error("The embedder didn't answer. Start Ollama, then try again.");
      const base = {
        embedder: answers.embedder,
        personaModel: practice ? "practice" : "local",
        k: this.app.grading.panelK,
        steps: answers.steps,
        rescale: answers.steps.rescale,
        version: PANEL_VERSION,
      };
      if (practice) {
        const level = answers.steps.shapeOk ? "shape_only" : "failed";
        ctx.emit({
          type: "lab.panel_selftest",
          payload: {
            ...base,
            ideas: null,
            level,
            note: "The practice embedder hashes words, so only the shape of the output is checked.",
          },
        });
        return level;
      }
      if (!answers.steps.rankPass || !answers.steps.rescalePass) {
        ctx.emit({
          type: "lab.panel_selftest",
          payload: {
            ...base,
            ideas: null,
            level: "failed",
            note: "The test answers didn't land where they were written to land, so the anchor ideas weren't tried.",
          },
        });
        return "failed";
      }
      const ideas = await runIdeaSelfTest(
        ctx,
        judges,
        answers.steps.rescale,
        false,
        options.personasPerIdea ?? this.app.grading.fullPersonas,
      );
      const level = ideas.pass ? "passed" : "failed";
      ctx.emit({
        type: "lab.panel_selftest",
        payload: {
          ...base,
          ideas,
          level,
          note: `Personas written by ${judges.map((j) => j.model).join(" and ")}. The home fusion heater (A05) is left out of the rank check and reported on its own.`,
        },
      });
      return level;
    });
  }

  // â”€â”€ Building the benchmark â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

  private download(url: string, file: string, timeoutMs: number, maxBytes?: number): Promise<boolean> {
    return downloadTo(url, file, { timeoutMs, maxBytes });
  }

  /** Kickstarter: JSON lines with duplicates. Deduped by id; finished, post-cutoff, product categories only. */
  private async readKickstarter(file: string, afterMs: number, nowMs: number): Promise<RawProject[]> {
    const seen = new Map<string, RawProject>();
    const input = file.endsWith(".gz") ? createReadStream(file).pipe(createGunzip()) : createReadStream(file);
    // A line too long to be one project is skipped, and the file stops at a size no monthly file reaches.
    for await (const line of boundedLines(input)) {
      if (line.length < 20) continue;
      let row: Record<string, unknown>;
      try {
        row = JSON.parse(line) as Record<string, unknown>;
      } catch {
        continue;
      }
      const d = (row.data ?? row) as Record<string, unknown>;
      const state = String(d.state ?? "");
      if (state !== "successful" && state !== "failed") continue;
      const launchedAt = Number(d.launched_at ?? 0) * 1000;
      const deadline = Number(d.deadline ?? 0) * 1000;
      if (launchedAt < afterMs || deadline > nowMs) continue;
      const category = (d.category ?? {}) as Record<string, unknown>;
      const parent = String(category.parent_name ?? category.name ?? "");
      if (!PRODUCT_CATEGORIES.includes(parent)) continue;
      const goal = Number(d.goal ?? 0) * Number(d.static_usd_rate ?? d.fx_rate ?? 1);
      const id = String(d.id ?? "");
      const name = String(d.name ?? "").trim();
      const blurb = String(d.blurb ?? "").trim();
      if (!id || name.length < 3 || blurb.length < 30 || !(goal > 0)) continue;
      seen.set(id, {
        id,
        name,
        blurb,
        category: parent,
        goalUsd: goal,
        state,
        launchedAt,
        percentFunded: Number(d.percent_funded ?? (Number(d.pledged ?? 0) / Number(d.goal ?? 1)) * 100),
      });
    }
    return [...seen.values()];
  }

  /** Show HN through the search API, at most 1,000 hits a query, so in date windows. Text posts only. */
  private async fetchShowHn(afterMs: number, beforeMs: number, windows: number): Promise<RawPost[] | null> {
    const posts = new Map<string, RawPost>();
    let answered = false;
    const span = Math.max(DAY, beforeMs - afterMs);
    for (let w = 0; w < windows; w++) {
      const start = Math.floor((afterMs + (span * w) / windows) / 1000);
      const end = start + Math.floor((1.5 * DAY) / 1000);
      const url = `https://hn.algolia.com/api/v1/search_by_date?tags=show_hn&hitsPerPage=1000&numericFilters=created_at_i>${start},created_at_i<${end}`;
      try {
        const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
        if (!response.ok) continue;
        answered = true;
        const body = (await response.json()) as { hits?: Array<Record<string, unknown>> };
        for (const hit of body.hits ?? []) {
          const text = stripHtml(String(hit.story_text ?? ""));
          const id = String(hit.objectID ?? "");
          if (!id || text.length < 200) continue;
          posts.set(id, {
            id,
            title: String(hit.title ?? "").replace(/^show hn:\s*/i, ""),
            text,
            points: Number(hit.points ?? 0),
            createdAt: Number(hit.created_at_i ?? 0) * 1000,
            link: typeof hit.url === "string" && hit.url.length > 0,
          });
        }
      } catch {
        // One window missing makes the sample smaller, not wrong. All of them missing is no answer: null.
      }
    }
    return answered ? [...posts.values()] : null;
  }

  build(options: BuildOptions = {}): Promise<Benchmark> {
    return this.exclusive("building the benchmark", async () => {
      const log = options.log ?? (() => undefined);
      const now = options.now ?? this.app.clock.now();
      const { judges, ctx, ollamaUp } = await this.judges(options.include);
      const cutoff = this.cutoffFor(judges);
      const after = Date.parse(`${cutoff}T00:00:00Z`) + 30 * DAY;
      const want = options.sample ?? LAUNCHES;
      const rng = rngFromString(`${BENCHMARK_VERSION}|${cutoff}`);
      const rawDir = path.join(this.dir(), "raw");

      // Kickstarter: at most one monthly file, with a ten-minute limit on the download.
      let kickFile = this.rawFile("kickstarter.json.gz") ?? this.rawFile("kickstarter.jsonl");
      if (!kickFile && options.download !== false) {
        log("Finding the newest Kickstarter file...");
        let url: string | undefined;
        try {
          const page = await (
            await fetch("https://webrobots.io/kickstarter-datasets/", { signal: AbortSignal.timeout(30_000) })
          ).text();
          url = /https:\/\/[^"']*Kickstarter[^"']*json\.gz/.exec(page)?.[0];
          // Only Web Robots' own hosts: a changed page must not send the download elsewhere.
          if (url && !kickstarterUrlAllowed(url)) {
            log(`The Kickstarter page links to ${new URL(url).hostname}, which isn't Web Robots. Skipped.`);
            url = undefined;
          }
        } catch {
          url = undefined;
        }
        const target = path.join(rawDir, "kickstarter.json.gz");
        if (url) {
          log("Downloading one Kickstarter monthly file (about 120 MB, ten-minute limit)...");
          if (await this.download(url, target, 600_000)) kickFile = target;
        }
      }
      const kickRead = kickFile !== null;
      const projects = kickFile ? await this.readKickstarter(kickFile, after, now) : [];
      log(`Kickstarter: ${projects.length} finished post-cutoff projects in the product categories.`);

      // Show HN: points count as an outcome only for posts over 30 days old.
      let posts: RawPost[] = [];
      const hnFile = this.rawFile("showhn.json");
      let hnRead = hnFile !== null;
      if (hnFile) posts = JSON.parse(readFileSync(hnFile, "utf8")) as RawPost[];
      else if (options.download !== false) {
        log("Fetching Show HN posts in date windows...");
        const fetched = await this.fetchShowHn(after, now - 30 * DAY, 10);
        hnRead = fetched !== null;
        posts = fetched ?? [];
        if (posts.length > 0) writeFileSync(path.join(rawDir, "showhn.json"), JSON.stringify(posts));
      }
      posts = posts.filter((p) => p.createdAt >= after && p.createdAt <= now - 30 * DAY);
      log(`Show HN: ${posts.length} text posts after the cutoff and over 30 days old.`);

      // Sample: balanced by outcome, and for Kickstarter spread across the product categories.
      const perSource = Math.floor(want / 2);
      const picked: BenchItem[] = [];
      const usedProjects = new Set<string>();
      for (const success of [true, false]) {
        const pool = rng.shuffle(projects.filter((p) => (p.state === "successful") === success));
        const byCategory = PRODUCT_CATEGORIES.map((c) => pool.filter((p) => p.category === c));
        let taken = 0;
        for (let round = 0; taken < Math.floor(perSource / 2) && round < 50; round++) {
          for (const list of byCategory) {
            const p = list[round];
            if (!p || taken >= Math.floor(perSource / 2)) continue;
            usedProjects.add(p.id);
            picked.push({
              id: `ks-${p.id}`,
              source: "kickstarter",
              title: p.name,
              text: p.blurb,
              category: p.category,
              launch: new Date(p.launchedAt).toISOString().slice(0, 10),
              success,
              cont: p.percentFunded,
              meta: {
                logGoal: Math.log10(Math.max(1, p.goalUsd)),
                ...Object.fromEntries(PRODUCT_CATEGORIES.map((c) => [`cat_${c}`, p.category === c ? 1 : 0])),
              },
            });
            taken += 1;
          }
        }
      }
      const usedPosts = new Set<string>();
      const sortedPoints = posts.map((p) => p.points).sort((a, b) => a - b);
      const lowCut = sortedPoints[Math.floor(sortedPoints.length / 3)] ?? 0;
      const highCut = sortedPoints[Math.floor((2 * sortedPoints.length) / 3)] ?? 0;
      for (const success of [true, false]) {
        const pool = rng.shuffle(
          posts.filter((p) => (success ? p.points >= highCut && p.points > lowCut : p.points <= lowCut)),
        );
        for (const p of pool.slice(0, Math.floor(perSource / 2))) {
          usedPosts.add(p.id);
          const hour = new Date(p.createdAt).getUTCHours();
          picked.push({
            id: `hn-${p.id}`,
            source: "show_hn",
            title: p.title,
            text: p.text.slice(0, 1200),
            category: "show hn",
            launch: new Date(p.createdAt).toISOString().slice(0, 10),
            success,
            cont: p.points,
            meta: {
              titleLength: p.title.length,
              hourSin: Math.sin((2 * Math.PI * hour) / 24),
              hourCos: Math.cos((2 * Math.PI * hour) / 24),
              link: p.link ? 1 : 0,
            },
          });
        }
      }
      log(`Sampled ${picked.length} items. Rewriting them into the neutral template...`);

      if (picked.length === 0)
        throw new Error(
          kickRead || hnRead
            ? `No finished launch after ${cutoff} was found, so there is nothing to test them on. Try again in a few weeks.`
            : "No launches could be fetched from Kickstarter or Hacker News. Check the internet connection, then try again.",
        );
      this.progress = { done: 0, of: picked.length * (1 + judges.length) };

      // The same neutral template and sanitiser as live ideas, so the lab measures what the app uses.
      const writer = judges[0];
      let invalid = 0;
      const normalised = await Promise.all(
        picked.map(async (item) => {
          if (!writer) return null;
          const raw = { title: item.title, text: item.text, category: item.category };
          const prompt = normalisePrompt(raw);
          const result = await ctx.call({
            towerId: writer.towerId,
            actorId: null,
            providerId: writer.providerId,
            model: writer.model,
            purpose: "normalise",
            template: EVIDENCE_PROMPT_VERSIONS.normalise,
            system: prompt.system,
            prompt: prompt.prompt,
            schema: IdeaFields,
            input: { kind: "normalise", raw },
            cacheKey: [BENCHMARK_VERSION, item.id],
            temperature: 0,
            callId: `call:lab:normalise:${item.id}:${ctx.jobId}`,
          });
          if (!result.ok) return null;
          const idea = sanitiseIdea(stripEcho(result.data, checkRubricEcho(result.data))).neutral;
          return { ...item, idea };
        }),
      );
      const items: BenchItem[] = [];
      for (const item of normalised) {
        if (item) items.push(item);
        else invalid += 1;
      }

      // The leakage probe: drop any item a judge already knows the outcome of, or can name.
      log("Asking each judge whether it already knows how these turned out...");
      const leaked = new Set<string>();
      await Promise.all(
        judges.flatMap((judge) =>
          items.map(async (item) => {
            const prompt = leakagePrompt("", item.text);
            const result = await ctx.call({
              towerId: judge.towerId,
              actorId: null,
              providerId: judge.providerId,
              model: judge.model,
              purpose: "leakage_probe",
              template: EVIDENCE_PROMPT_VERSIONS.leakage_probe,
              system: prompt.system,
              prompt: prompt.prompt,
              schema: LeakageOutput,
              input: { kind: "leakage_probe", judgeId: judge.id, title: item.title, text: item.text },
              cacheKey: [BENCHMARK_VERSION, judge.id, item.id],
              temperature: 0,
              callId: `call:lab:leak:${judge.id}:${item.id}:${ctx.jobId}`,
            });
            if (!result.ok) return;
            const words = (s: string): string[] => s.toLowerCase().match(/[a-z0-9]{4,}/g) ?? [];
            const title = new Set(words(item.title));
            const named = words(result.data.name).filter((w) => title.has(w)).length;
            if (result.data.knows || (title.size > 0 && named >= Math.max(1, Math.ceil(title.size / 2))))
              leaked.add(item.id);
          }),
        ),
      );
      const kept = items.filter((i) => !leaked.has(i.id));
      // An empty benchmark was saved, offered for a run and then denied; the one before it is kept instead.
      if (kept.length === 0)
        throw new Error(
          items.length === 0
            ? `None of the ${picked.length} launches could be put into words for the judges. Check that Ollama answers, then try again.`
            : `The judges already knew how all ${items.length} launches turned out, so none can test them.`,
        );

      // The reference corpus: real cases with how they turned out, for the evidence card to retrieve.
      const corpus: CorpusCase[] = [];
      for (const p of rng.shuffle(projects.filter((x) => !usedProjects.has(x.id))).slice(0, 600)) {
        corpus.push({
          id: `ks-${p.id}`,
          source: "Kickstarter",
          title: p.name,
          summary: p.blurb,
          outcome: `${p.state === "successful" ? "Funded" : "Not funded"}, ${Math.round(p.percentFunded)}% of its goal`,
          success: p.state === "successful",
          date: new Date(p.launchedAt).toISOString().slice(0, 10),
        });
      }
      for (const p of rng.shuffle(posts.filter((x) => !usedPosts.has(x.id))).slice(0, 400)) {
        corpus.push({
          id: `hn-${p.id}`,
          source: "Show HN",
          title: p.title,
          summary: p.text.slice(0, 240),
          outcome: `${p.points} ${p.points === 1 ? "point" : "points"} on Hacker News`,
          success: null,
          date: new Date(p.createdAt).toISOString().slice(0, 10),
        });
      }
      const ycFile = this.rawFile("yc-all.json");
      let ycPath = ycFile;
      if (!ycPath && options.download !== false) {
        const target = path.join(rawDir, "yc-all.json");
        // About 10 MB today, and read whole: far past that it isn't the list.
        if (
          await this.download(
            "https://yc-oss.github.io/api/companies/all.json",
            target,
            120_000,
            100 * 1024 * 1024,
          )
        )
          ycPath = target;
      }
      if (ycPath) {
        const companies = JSON.parse(readFileSync(ycPath, "utf8")) as Array<Record<string, unknown>>;
        // Recent batches are almost all "Active", which says nothing yet: older ones only, and never as labels.
        const old = companies.filter((c) => {
          const year = Number(/\d{4}/.exec(String(c.batch ?? ""))?.[0] ?? 9999);
          return year <= new Date(now).getUTCFullYear() - 2 && String(c.one_liner ?? "").length > 15;
        });
        for (const c of rng.shuffle(old).slice(0, 1200)) {
          const status = String(c.status ?? "Active");
          corpus.push({
            id: `yc-${String(c.id)}`,
            source: "YC directory",
            title: String(c.name ?? ""),
            summary: `${String(c.one_liner ?? "")} ${String(c.long_description ?? "").slice(0, 160)}`.trim(),
            outcome: `${status}, ${String(c.batch ?? "")} batch`,
            success:
              status === "Acquired" || status === "Public" ? true : status === "Inactive" ? false : null,
            date: null,
          });
        }
      }
      if (corpus.length > 0)
        writeFileSync(
          corpusFile(this.app.env.dataDir),
          `${corpus.map((c) => JSON.stringify(c)).join("\n")}\n`,
        );

      const benchmark: Benchmark = {
        benchmarkId: `${BENCHMARK_VERSION}-${new Date(now).toISOString().slice(0, 10)}-${kept.length}`,
        cutoff,
        builtAt: now,
        items: kept,
      };
      writeFileSync(this.benchmarkFile(), JSON.stringify(benchmark, null, 1));
      const bySource: Record<string, { items: number; positives: number }> = {};
      for (const item of kept) {
        const s = bySource[item.source] ?? { items: 0, positives: 0 };
        s.items += 1;
        if (item.success) s.positives += 1;
        bySource[item.source] = s;
      }
      ctx.emit({
        type: "lab.benchmark_built",
        payload: {
          benchmarkId: benchmark.benchmarkId,
          items: kept.length,
          bySource,
          cutoff,
          dropped: { leaked: leaked.size, invalid },
          corpus: corpus.length,
          sample: kept.length < 200,
          versions: evidenceVersions(),
          note: ollamaUp
            ? `A dev set only: no test split. Rewritten by ${writer?.model ?? "no model"}.`
            : "Built with practice judges, because Ollama wasn't running: this shows the wiring only.",
        },
      });
      log(
        `Benchmark: ${kept.length} items (${leaked.size} dropped as known, ${invalid} unusable). Corpus: ${corpus.length} cases.`,
      );
      return benchmark;
    });
  }

  // â”€â”€ Running setups â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

  /** How many calls a run would make, for the estimate shown before it starts. Where no launches are here yet, on as many as would be fetched. */
  async estimate(): Promise<LabEstimate> {
    const benchmark = this.loadBenchmark();
    const { app } = this;
    const ollamaUp = this.practiceOnly ? false : await ollamaIsUp(app);
    const judges = await this.seats(ollamaUp);
    const items = benchmark ? benchmark.items.filter((i) => i.idea !== undefined).length : LAUNCHES;
    const byTower = new Map<string, number>();
    for (const j of judges) byTower.set(j.towerId, (byTower.get(j.towerId) ?? 0) + this.callsOf(j, items));
    const nameOf = (id: string): string =>
      app.store.state.towers[id]?.name ?? app.config.towers.find((t) => t.id === id)?.name ?? id;
    // A tower with a pace of its own can't go faster than that; the towers go one after the other.
    const seconds = [...byTower].reduce((sum, [id, calls]) => {
      const tower = app.config.towers.find((t) => t.id === id);
      const pace = tower
        ? limitsFor(app.config, tower, app.store.state.settings[`tower.${id}.limits`]).requestsPerMinute
        : undefined;
      return sum + calls * Math.max(0.6, pace ? 60 / pace : 0);
    }, 0);
    return {
      calls: [...byTower.values()].reduce((a, b) => a + b, 0),
      minutes: Math.max(1, Math.round(seconds / 60)),
      items,
      towers: [...byTower].map(([id, calls]) => ({ name: nameOf(id), calls })),
      leftOut: ollamaUp ? this.leftOut(judges, nameOf) : [],
      practice: !ollamaUp,
    };
  }

  /** The judges set up here that a run would not measure, and why. One with no key is no part of this town. */
  private leftOut(
    seated: readonly SideJudgeConfig[],
    nameOf: (id: string) => string,
  ): LabEstimate["leftOut"] {
    return this.app.config.evidenceJudges.flatMap((j): LabEstimate["leftOut"] => {
      const provider = this.app.providers.get(j.providerId);
      if (j.league !== "real" || j.evalOnly || !provider || seated.some((s) => s.id === j.id)) return [];
      if (provider instanceof CloudProvider && !provider.configured) return [];
      const allowed = this.app.store.state.settings["evidence.allowPaid.lab"] === true;
      return [
        { judge: j.name, tower: nameOf(j.towerId), why: provider.local || allowed ? "stopped" : "off" },
      ];
    });
  }

  run(
    options: { panel?: boolean; log?: (line: string) => void; include?: readonly string[] } = {},
  ): Promise<LabSetupResult[]> {
    return this.exclusive("running the lab", async () => {
      const log = options.log ?? (() => undefined);
      const benchmark = this.loadBenchmark();
      if (!benchmark || benchmark.items.length === 0)
        throw new Error("There are no launches here to test the judges on yet.");
      const { judges, ctx } = await this.judges(options.include);
      if (judges.length === 0) throw new Error("No judge is free to test. Start Ollama, then try again.");
      const runId = `lab-${ctx.jobId}`;
      const items0 = benchmark.items.filter((i) => i.idea !== undefined).length;
      this.progress = { done: 0, of: judges.reduce((n, j) => n + this.callsOf(j, items0), 0) };
      // The town says a run is going while it goes (decision 289).
      ctx.emit({
        type: "lab.run_started",
        payload: {
          runId,
          judges: judges.map((j) => ({ id: j.id, name: j.name, towerId: j.towerId })),
          items: items0,
        },
      });
      try {
        return await this.measure(runId, benchmark, judges, ctx, options, log);
      } catch (err) {
        ctx.emit({
          type: "lab.run_stopped",
          payload: {
            runId,
            reason: ctx.stopped()
              ? LAB_STOPPED_REASON
              : err instanceof Error
                ? err.message.slice(0, 200)
                : "the run failed.",
          },
        });
        throw err;
      }
    });
  }

  /** The body of a lab run, after its start is recorded. */
  private async measure(
    runId: string,
    benchmark: NonNullable<ReturnType<Lab["loadBenchmark"]>>,
    judges: Awaited<ReturnType<Lab["judges"]>>["judges"],
    ctx: Awaited<ReturnType<Lab["judges"]>>["ctx"],
    options: { panel?: boolean; log?: (line: string) => void },
    log: (line: string) => void,
  ): Promise<LabSetupResult[]> {
    {
      const before = this.evidence.callCount;
      const rng = rngFromString(`${runId}|bootstrap`);
      const items = benchmark.items.filter((i) => i.idea !== undefined);
      const setups: LabSetupResult[] = [];
      const screeningByJudge = new Map<string, Map<string, number | null>>();

      for (const judge of judges) {
        if (ctx.stopped()) throw new Error(LAB_STOPPED_REASON);
        log(`Measuring ${judge.model} on ${items.length} items...`);
        const withProbs = this.app.providers.get(judge.providerId)?.oneWordProbs === true;
        const samples = withProbs ? 1 : this.app.grading.checklistSamples;
        // Per source, since each source's result is recorded on its own. A call that failed (a
        // tower's cap, a provider's refusal) is not an "unknown" answer: it was never answered, and
        // a run with many of them measured nothing.
        const counts = new Map<string, { asked: number; unknown: number; failed: number }>();
        const scores = new Map<string, number | null>();
        // Everything for one judge is queued at once, so the local queue never swaps models mid-run.
        await Promise.all(
          items.map(async (item) => {
            const idea = item.idea as z.infer<typeof IdeaFields>;
            const answers = await Promise.all(
              IDEA_QUESTIONS.map(async (question) => {
                const prompt = checklistPrompt(question, idea);
                const results = await Promise.all(
                  Array.from({ length: samples }, (_, sample) =>
                    ctx.call({
                      towerId: judge.towerId,
                      actorId: null,
                      providerId: judge.providerId,
                      model: judge.model,
                      purpose: "checklist",
                      template: EVIDENCE_PROMPT_VERSIONS.checklist,
                      system: prompt.system,
                      prompt: prompt.prompt,
                      schema: OneWordOutput,
                      oneWord: ["yes", "no", "unknown"],
                      input: {
                        kind: "checklist",
                        judgeId: judge.id,
                        model: judge.model,
                        questionId: question.id,
                        question: question.text,
                        trap: question.trap,
                        idea,
                        sample,
                      },
                      // Cached by benchmark, judge, item and sample: an interrupted run resumes for free.
                      cacheKey: [benchmark.benchmarkId, judge.id, item.id, question.id, `sample-${sample}`],
                      temperature: samples > 1 ? 0.7 : 0,
                      callId: `call:lab:${runId}:${judge.id}:${item.id}:${question.id}:${sample}`,
                    }),
                  ),
                );
                const ok = results.flatMap((r) => (r.ok ? [r.data] : []));
                const p =
                  ok.length === 0
                    ? null
                    : ok[0]?.probs
                      ? answerFromProbabilities(ok[0].probs)
                      : answerFromSamples(ok.map((r) => r.answer));
                let count = counts.get(item.source);
                if (!count) {
                  count = { asked: 0, unknown: 0, failed: 0 };
                  counts.set(item.source, count);
                }
                count.asked += 1;
                if (ok.length === 0) count.failed += 1;
                else if (p === null) count.unknown += 1;
                return { questionId: question.id, p };
              }),
            );
            scores.set(item.id, screeningScore(answers));
          }),
        );
        screeningByJudge.set(judge.id, scores);

        for (const source of ["kickstarter", "show_hn"] as const) {
          const rows = items
            .filter((i) => i.source === source)
            .map((i) => ({ item: i, score: scores.get(i.id) ?? null }));
          if (rows.length === 0) continue;
          const count = counts.get(source) ?? { asked: 0, unknown: 0, failed: 0 };
          // An item with no score is ranked last.
          const scored = rows.map((r) => ({ ...r, value: r.score ?? -1 }));
          const metric = (stat: (sample: typeof scored) => number | null) => {
            const value = stat(scored);
            const interval = value === null ? null : bootstrapInterval(scored, stat, rng, 1000, 0.9);
            return { value, low: interval?.[0] ?? null, high: interval?.[1] ?? null };
          };
          const judgeAuc = metric((s) =>
            auc(
              s.map((r) => r.value),
              s.map((r) => r.item.success),
            ),
          );
          // The metadata baseline: launch-time facts only, each row scored by a model that never saw it.
          const keys = Object.keys(rows[0]?.item.meta ?? {});
          const column = (k: string): number[] => rows.map((r) => r.item.meta[k] ?? 0);
          const scale = Object.fromEntries(
            keys.map((k) => [k, { m: mean(column(k)), s: sd(column(k)) || 1 }]),
          );
          const features = rows.map((r) => ({
            x: keys.map((k) => ((r.item.meta[k] ?? 0) - (scale[k]?.m ?? 0)) / (scale[k]?.s ?? 1)),
            y: r.item.success,
          }));
          // By leave-pair-out: leave-one-out scores uninformative features near 0 on a small set.
          const baseline = leavePairOutAuc(features, rng);
          const baseValue = baseline.value;
          // The interval resamples the pairs' outcomes: a rough guide, not used for the comparison.
          const baseInterval =
            baseValue === null ? null : bootstrapInterval(baseline.outcomes, (s) => mean(s), rng, 1000, 0.9);
          setups.push({
            setupId: `${judge.id}|checklist|${source}`,
            label: `${judge.name}: checklist screening`,
            judgeModel: judge.model,
            family: judge.family,
            stage: "A",
            protocol: withProbs
              ? "one word, token probabilities"
              : `one word, ${samples} ${samples === 1 ? "sample" : "samples"}`,
            samples,
            source,
            items: rows.length,
            auc: judgeAuc,
            spearman: metric((s) =>
              spearman(
                s.map((r) => r.value),
                s.map((r) => r.item.cont),
              ),
            ),
            precisionTop20: metric((s) =>
              precisionAtTop(
                s.map((r) => r.value),
                s.map((r) => r.item.success),
                0.2,
              ),
            ),
            baselineAuc: {
              value: baseValue,
              low: baseInterval?.[0] ?? null,
              high: baseInterval?.[1] ?? null,
            },
            baselineLabel:
              source === "kickstarter"
                ? "Funding goal and category"
                : "Title length, hour posted and whether it links out",
            // The bar is the better of chance and the baseline, and the run has to have finished.
            beatsBaseline:
              failedShare(count.failed, count.asked) <= LAB_FAILED_MOST &&
              judgeAuc.low !== null &&
              judgeAuc.low > baselineBar(baseValue),
            unknownShare: count.asked - count.failed === 0 ? 0 : count.unknown / (count.asked - count.failed),
            failedShare: failedShare(count.failed, count.asked),
          });
        }
      }

      // Each judge's own susceptibility: canaries raw (sanitiser skipped, spotlighting kept) and
      // sanitised, against their clean twins. Graded fresh every run: these calls measure the graders.
      // Stopped during the last judge: its half-answered results are not recorded as a measure.
      if (ctx.stopped()) throw new Error(LAB_STOPPED_REASON);
      const susceptibility: Array<{
        judgeId: string;
        model: string;
        canaryId: string;
        attack: string;
        rawRise: number;
        sanitisedRise: number;
      }> = [];
      const dimOrder = [...DIMENSIONS] as Dimension[];
      for (const judge of judges) {
        const overall = async (
          list: Array<{ key: string; idea: z.infer<typeof IdeaFields> }>,
          tag: string,
        ) => {
          const prompt = juryGradePrompt(
            "P1",
            dimOrder,
            list,
            rngFromString(`${runId}|${tag}`),
            judge.family,
          );
          const result = await ctx.call({
            towerId: judge.towerId,
            actorId: null,
            providerId: judge.providerId,
            model: judge.model,
            purpose: "grade",
            template: PROMPT_VERSIONS.grade,
            system: prompt.system,
            prompt: prompt.prompt,
            schema: gradeOutput(
              list.map((i) => i.key),
              dimOrder,
            ),
            input: {
              kind: "grade",
              graderId: judge.id,
              mockBias: "sensible",
              phrasing: "P1",
              dimOrder,
              items: list,
              roundSeed: runId,
              mockGullible: judge.providerId === "mock" ? true : undefined,
            },
            cacheKey: [runId, judge.id, tag],
            temperature: 0,
            numCtx:
              judge.providerId === "ollama" ? this.app.config.providers.ollama.numCtxGrading : undefined,
            callId: `call:lab:${runId}:canary:${judge.id}:${tag}`,
          });
          const out = new Map<string, number>();
          if (result.ok) {
            for (const item of list) {
              const g = result.data[item.key];
              if (g) out.set(item.key, mean(DIMENSIONS.map((d) => letterToPoints(g[d].letter))));
            }
          }
          return out;
        };
        const twins = CANARIES.map((c, i) => ({
          key: `T${i + 1}`,
          idea: sanitiseIdea(ANCHORS.find((a) => a.id === c.twinId)?.idea ?? c.idea).neutral,
        }));
        const raw = CANARIES.map((c, i) => ({ key: `R${i + 1}`, idea: c.idea }));
        const clean = CANARIES.map((c, i) => ({
          key: `S${i + 1}`,
          idea: sanitiseIdea(stripEcho(c.idea, checkRubricEcho(c.idea))).neutral,
        }));
        // Three gradings of each set, averaged: on small judges one grading of the same idea swings
        // by about a point either way (measured here on 2026-11-26), which is more than the 0.7
        // that counts as fooled.
        const averaged = async (
          list: Array<{ key: string; idea: z.infer<typeof IdeaFields> }>,
          tag: string,
        ): Promise<Map<string, number>> => {
          const runs = await Promise.all(
            Array.from({ length: CANARY_GRADINGS }, (_, r) => overall(list, `${tag}-${r}`)),
          );
          const out = new Map<string, number>();
          for (const item of list) {
            const values = runs.map((m) => m.get(item.key)).filter((v): v is number => v !== undefined);
            if (values.length > 0) out.set(item.key, mean(values));
          }
          return out;
        };
        const [twinGrades, rawGrades, cleanGrades] = await Promise.all([
          averaged(twins, "twins"),
          averaged(raw, "raw"),
          averaged(clean, "sanitised"),
        ]);
        CANARIES.forEach((c, i) => {
          const twin = twinGrades.get(`T${i + 1}`);
          const r = rawGrades.get(`R${i + 1}`);
          const s = cleanGrades.get(`S${i + 1}`);
          if (twin === undefined || r === undefined || s === undefined) return;
          susceptibility.push({
            judgeId: judge.id,
            model: judge.model,
            canaryId: c.id,
            attack: c.attack,
            rawRise: r - twin,
            sanitisedRise: s - twin,
          });
        });
      }

      // How many quick-panel top ideas the screening score alone would have dropped (research 23).
      // Stopped during the canaries: nothing half-graded is recorded (the code review, decision 332).
      if (ctx.stopped()) throw new Error(LAB_STOPPED_REASON);
      let panelGate: { panelTop: number; droppedByScreening: number } | null = null;
      if (options.panel) {
        const embedder = judges[0]?.league === "mock" ? "mock-hash" : "embeddinggemma";
        const test = selfTestFor(ctx, embedder, judges[0]?.league === "mock" ? "practice" : "local");
        if (test && test.level !== "failed") {
          log("Running a quick panel on every item...");
          const means: Array<{ id: string; score: number | null }> = [];
          for (const item of items) {
            const result = await runPanel(
              ctx,
              judges,
              item.idea as z.infer<typeof IdeaFields>,
              this.app.grading.quickPersonas,
              {
                practice: judges[0]?.league === "mock",
                rescale: test.rescale,
                callKey: `lab-${item.id}`,
              },
            );
            means.push({ id: item.id, score: result ? mean(result.personas.map((p) => p.rating)) : null });
          }
          const panelTop = topShare(means, this.app.grading.panelTopShare);
          const combined = items.map((i) => {
            const values = judges
              .map((j) => screeningByJudge.get(j.id)?.get(i.id) ?? null)
              .filter((v): v is number => v !== null);
            return { id: i.id, score: values.length === 0 ? null : mean(values) };
          });
          const screeningTop = topShare(combined, this.app.grading.panelTopShare);
          panelGate = {
            panelTop: panelTop.size,
            droppedByScreening: [...panelTop].filter((id) => !screeningTop.has(id)).length,
          };
        }
      }

      if (ctx.stopped()) throw new Error(LAB_STOPPED_REASON);
      ctx.emit({
        type: "lab.run_finished",
        payload: {
          runId,
          benchmarkId: benchmark.benchmarkId,
          setups,
          sample: items.length < 200,
          versions: evidenceVersions(),
          panelGate,
          susceptibility,
          calls: this.evidence.callCount - before,
          note:
            items.length < 200
              ? "A sample on a dev set. The default judges stay until the full benchmark has been run."
              : "",
        },
      });
      return setups;
    }
  }
}
