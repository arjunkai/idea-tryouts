import {
  allowsPrivate,
  answerFromProbabilities,
  answerFromSamples,
  CHECKLIST_VERSION,
  type CheckQuestion,
  combineJudges,
  defaultTestFor,
  ECHO_VERSION,
  eligibleEvidenceJudges,
  evidenceMissing,
  FOUNDER_QUESTIONS,
  IDEA_QUESTIONS,
  type IdeaFields,
  type IdeaState,
  ideaCoreText,
  type NewEvent,
  type NotRunReason,
  panelTestKey,
  questionById,
  RUBRIC_VERSION,
  ruleAssumption,
  screeningScore,
  shortlistedIdeas,
  TESTS_VERSION,
  TestPlanPick,
  verdictOf,
} from "@agent-city/shared";
import type { z } from "zod";
import type { App } from "../app";
import type { CallResult, CallSpec } from "../call";
import type { SideJudgeConfig } from "../config";
import { effectiveDataUse } from "../privacy";
import { hashEmbed } from "../providers/mock";
import { cosine } from "../providers/types";
import { returnBrief } from "../round/stopped";
import { ChecklistReasonOutput, OneWordOutput } from "../tasks";
import { type HeadToHeadOf, planHeadToHead, runHeadToHead } from "./headtohead";
import { type EvidenceStage, isMeasured, ollamaHelps, usableSideJudges } from "./judges";
import { runPanelStage } from "./panel";
import {
  checklistPrompt,
  checklistReasonPrompt,
  EVIDENCE_PROMPT_SET,
  EVIDENCE_PROMPT_VERSIONS,
  testPlanPrompt,
} from "./prompts";
import { runReferenceStage } from "./reference";

/**
 * The evidence card pipeline (docs/grading-design.md). Each stage is a
 * separate, cached step whose results are events.
 *
 * - Stage A, every idea: the checklist (one one-word call per question),
 *   rarity in the brief's pool, founder fit when a profile exists.
 * - Stage B, every idea: a quick customer panel and reference cases; the
 *   full panel on the top 30%, as its own job between rounds (stage F, decision 106).
 * - Stage D, the shortlist: the test plan, and a one-sentence reason per
 *   checklist answer.
 *
 * Rules that hold for every stage:
 * - never a subscription or paid tower unless the user enabled it for that
 *   stage (`usableSideJudges` enforces it);
 * - cross-family only: no judge checks an idea from its own model family;
 * - the office vote never chooses which ideas get evidence;
 * - practice ideas are checked by practice judges and never enter a pool.
 *
 * Evidence calls belong to no round: they carry `roundId: null`, so a
 * round's usage and its caps are the round's alone.
 */

export const NEUTRAL_TEMPLATE_VERSION = "neutral-v1";

/** Take the prompts' data mark out of something a model wrote. */
export function unmark(text: string): string {
  return text
    .replace(/\u2502/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function evidenceVersions() {
  return {
    checklist: CHECKLIST_VERSION,
    prompt: EVIDENCE_PROMPT_SET,
    rubric: RUBRIC_VERSION,
    sanitiser: `${EVIDENCE_PROMPT_VERSIONS.sanitise}+${ECHO_VERSION}`,
    template: NEUTRAL_TEMPLATE_VERSION,
  };
}

export interface EvidenceContext {
  app: App;
  /** Unique per job, so a rerun never reuses a call id. */
  jobId: string;
  ollamaUp: boolean;
  /** Whether the job was cut short: a stage then records nothing it only half did. */
  stopped(): boolean;
  /** Make a call that belongs to no round, and count it. */
  call<T>(spec: Omit<CallSpec<T>, "roundId" | "step" | "signal">): Promise<CallResult<T>>;
  emit(event: NewEvent): void;
  /** Embed with the local embedder for real ideas, the hashed one for practice ideas or when Ollama is down. */
  embed(texts: string[], practice: boolean): Promise<{ vectors: number[][]; embedder: string }>;
  authorFamily(idea: IdeaState): string;
  judgesFor(
    idea: IdeaState,
    stage: EvidenceStage,
  ): { judges: SideJudgeConfig[]; reason: NotRunReason | null };
}

export function judgePayload(judge: SideJudgeConfig) {
  return {
    judgeId: judge.id,
    model: judge.model,
    family: judge.family,
    towerId: judge.towerId,
    measured: isMeasured(judge),
  };
}

/** A to D as in docs/grading-design.md; F is stage B's full panel, run as its own job (decision 106). */
type Stage = "A" | "B" | "D" | "F";

/** Embedded texts kept in memory before the cache is emptied. */
const VECTOR_CACHE_MAX = 20_000;

/**
 * A server that stopped mid-job must not come back up saying the job is still running.
 * Called once when the API server starts: nothing is in flight in a new process, so a round
 * marked running, an evidence run marked open and any call still listed are all left over.
 */
export function recoverAfterRestart(app: App): void {
  closeLeftOpen(app, "restart");
}

/**
 * Close off what is marked as running and isn't: after a restart, or once the disk takes writes again after a
 * time when not even the end of a round could be saved. Only while nothing runs.
 */
export function closeLeftOpen(app: App, why: "restart" | "disk"): void {
  const { store } = app;
  const said = (restart: string, disk: string): string => (why === "restart" ? restart : disk);
  for (const roundId of store.state.roundOrder) {
    const round = store.state.rounds[roundId];
    if (round?.status === "running") {
      store.append({
        type: "round.aborted",
        roundId,
        // Which round, and what is left of it: "this round stopped" said neither (the playtest of 2026-12-22).
        payload: {
          reason: `${said("The app closed", "Nothing could be saved")} while round ${round.number} was running, so it stopped. ${
            round.ideaIds.length === 0
              ? "It had no ideas yet."
              : `${round.ideaIds.length === 1 ? "Its one idea is" : `Its ${round.ideaIds.length} ideas are`} kept, with no office vote.`
          } Start another round when you're ready.`,
        },
      });
      returnBrief(store, roundId);
    }
    if (round?.gradingAgain)
      store.append({
        type: "round.graded_again",
        roundId,
        payload: {
          summary: null,
          reason: said("The app closed before it was done.", "Nothing could be saved for a while."),
        },
      });
  }
  // A lab build or self-test a stopped process left behind ends too (decision 330).
  const job = app.store.state.lab.job;
  if (job) app.store.append({ type: "lab.job_ended", payload: { job: job.job, ok: false } });
  // A Grader lab run a stopped process left behind ends here, so the town stops saying it is going.
  const labRun = store.state.lab.running;
  if (labRun)
    store.append({
      type: "lab.run_stopped",
      payload: {
        runId: labRun.runId,
        reason: `${said("The app closed before it was done.", "Nothing could be saved for a while.")} Testing again goes on from there.`,
      },
    });
  const run = store.state.evidenceRun;
  if (run)
    store.append({
      type: "evidence.run_finished",
      payload: {
        ideaIds: run.ideaIds,
        stages: run.stages,
        calls: 0,
        note: `${said("The server restarted", "Nothing could be saved for a while")}, so these checks stopped. Run them again from the idea's card.`,
      },
    });
  for (const call of Object.values(store.state.calls)) {
    store.append({
      type: "call.failed",
      roundId: call.roundId,
      actorId: call.agentId,
      towerId: call.towerId,
      payload: {
        callId: call.callId,
        providerId: call.providerId,
        model: call.model,
        purpose: call.purpose,
        kind: "aborted",
        message: said(
          "The server restarted before this call finished.",
          "Nothing could be saved when this call ended.",
        ),
        willRetry: false,
        started: false,
      },
    });
  }
}

export class EvidenceRunner {
  private queue: Promise<void> = Promise.resolve();
  private readonly vectors = new Map<string, number[]>();
  private calls = 0;

  constructor(private readonly app: App) {}

  /** The cheap stages for every idea of a round. Resolves when they are done. */
  runForRound(roundId: string, signal?: AbortSignal): Promise<void> {
    const round = this.app.store.state.rounds[roundId];
    if (!round) return Promise.resolve();
    return this.runCards(round.ideaIds, signal);
  }

  /**
   * Stages A and B (the quick panel) now; the full panel waits until nothing else is running
   * (decision 106). Resolves when the quick stages are done and, if it could start straight
   * away, the full panel too: a script that plays rounds one after another gets the same events
   * every time.
   */
  async runCards(ideaIds: readonly string[], signal?: AbortSignal): Promise<void> {
    // The owner running checks again lifts the hold a stop put on full panels (decision 332).
    this.holdFull = false;
    await this.run(ideaIds, ["A", "B"], signal);
    for (const id of ideaIds) this.pendingFull.add(id);
    await this.drainFull();
  }

  /**
   * Stage D for a shortlisted idea, after making sure stage A has run for it. A shortlisted idea
   * is one the user is deciding on, so it gets the full panel too if it hasn't had one.
   */
  async runForShortlist(ideaId: string, signal?: AbortSignal): Promise<void> {
    this.holdFull = false;
    const idea = this.app.store.state.ideas[ideaId];
    if (!idea) return;
    const stages: Stage[] = evidenceMissing(this.app.store.state, idea) ? ["A", "B", "D"] : ["D"];
    await this.run([ideaId], stages, signal);
    if (this.app.store.state.ideas[ideaId]?.evidence.fullPanel?.status !== "run")
      await this.runFullPanel([ideaId], signal);
  }

  /**
   * The checks an outage cut off, for the ideas still being decided on: run when a tower that judges
   * is back. Returns how many ideas it ran for.
   */
  async runMissing(): Promise<number> {
    const ids = shortlistedIdeas(this.app.store.state)
      .filter(
        (i) =>
          evidenceMissing(this.app.store.state, i) &&
          i.evidence.checklist !== null &&
          i.evidence.checklist !== undefined,
      )
      .map((i) => i.id);
    if (ids.length > 0) await this.run(ids, ["A", "B", "D"]);
    return ids.length;
  }

  /**
   * Why a full panel asked for now would record nothing for any of these ideas, or null when it can run: the
   * page said "The checks are running" and nothing ever came (2026-12-23).
   */
  async whyNoFullPanel(ideaIds: readonly string[]): Promise<string | null> {
    const { ideas, lab } = this.app.store.state;
    const asked = ideaIds.map((id) => ideas[id]).filter((i): i is IdeaState => i !== undefined);
    if (asked.length === 0) return "That idea isn't in this town any more. Pick another, then try again.";
    const ollamaUp = await ollamaHelps(this.app);
    const ctx = this.context(ollamaUp);
    let why: string | null = null;
    for (const idea of asked) {
      const test = lab.selfTests[panelTestKey(idea.mock)]?.level ?? null;
      const { judges, reason } = ctx.judgesFor(idea, "B");
      if (!idea.mock && !ollamaUp) why ??= "Ollama isn't answering. Start it, then try again.";
      else if (judges.length === 0)
        why ??=
          reason === "private_no_local_judge"
            ? "This idea came from a private brief, and no AI on this computer can play its customers. Pick another idea to try."
            : "No AI made by another company is free to play the customers. Try again once a stopped tower is open.";
      else if (test === null || test === "failed" || (test === "shape_only" && !idea.mock))
        why ??=
          "The customer panel hasn't passed its own test here. Run it in the Grader lab, then try again.";
      else return null;
    }
    return why;
  }

  /** The full panel for ideas the user asked about, whether or not they are in the top 30%. */
  runFullPanel(ideaIds: readonly string[], signal?: AbortSignal): Promise<void> {
    this.holdFull = false;
    return this.run(ideaIds, ["F"], signal, new Set(ideaIds));
  }

  /** The owner's stop (decision 331): joined to every job when it is queued, renewed after each stop. */
  private ownerStop = new AbortController();
  /** After the owner stops the checks, full panels wait for the next round instead of starting again. */
  private holdFull = false;

  /** A job's own signal joined with the owner's stop. */
  private withOwnerStop(signal?: AbortSignal): AbortSignal {
    return signal ? AbortSignal.any([signal, this.ownerStop.signal]) : this.ownerStop.signal;
  }

  /** Whether any evidence job is running or queued. */
  get active(): boolean {
    return this.waiting > 0 || this.headToHeadWaiting > 0 || this.fullJob !== null;
  }

  /**
   * Stop every evidence job, running or queued, at the owner's word: calls in flight end, each job
   * records that it was stopped, what finished is kept, and full panels wait for the next round.
   * False when nothing was going.
   */
  stopAll(): boolean {
    if (!this.active) return false;
    if (this.fullJob) for (const id of this.fullJob.ideaIds) this.pendingFull.add(id);
    this.holdFull = true;
    this.ownerStop.abort(OWNER_STOP);
    this.ownerStop = new AbortController();
    return true;
  }

  /** Jobs run one after another, so two never interleave their events. */
  run(
    ideaIds: readonly string[],
    stages: readonly Stage[],
    signal?: AbortSignal,
    forceFull: ReadonlySet<string> = new Set(),
  ): Promise<void> {
    this.waiting += 1;
    const joined = this.withOwnerStop(signal);
    const job = this.queue.then(() => this.job(ideaIds, stages, joined, forceFull));
    const settled = job.finally(() => {
      this.waiting -= 1;
      // The last job out starts any full panels still waiting.
      if (this.waiting === 0 && this.pendingFull.size > 0) void this.drainFull();
    });
    this.queue = settled.catch(() => undefined);
    return settled;
  }

  // ── The full panel, between rounds (decision 106) ─────────────────────
  /** Ideas whose quick stages are done and whose full panel hasn't been tried since. */
  private readonly pendingFull = new Set<string>();
  /** Jobs queued or running, of any kind. */
  private waiting = 0;
  private roundRunning = false;
  private fullJob: { controller: AbortController; ideaIds: string[]; done: Promise<void> } | null = null;

  /** A round started: the full panel gives way, and tries again once the round's cards are in. */
  roundStarted(): void {
    this.roundRunning = true;
    this.holdFull = false;
    this.fullJob?.controller.abort();
  }

  /**
   * The round is over, whether it finished, failed or ran without evidence: anything still
   * waiting goes now if nothing else is queued (otherwise the last job out starts it).
   */
  roundFinished(): void {
    this.roundRunning = false;
    if (this.pendingFull.size > 0) void this.drainFull();
  }

  /**
   * After a restart, the ideas that were waiting for a full panel: those of every round job
   * (stages A and B) that finished after the last full-panel job started. Nothing is called
   * here; they go after the next job, or when one of them is shortlisted.
   */
  restorePending(): void {
    const waiting = new Set<string>();
    let roundJob: readonly string[] | null = null;
    for (const event of this.app.store.ofTypes(["evidence.run_started", "evidence.run_finished"])) {
      if (event.type === "evidence.run_started") {
        const { stages, ideaIds } = event.payload;
        if (stages.includes("F")) {
          for (const id of ideaIds) waiting.delete(id);
          roundJob = null;
        } else roundJob = stages.includes("A") && stages.includes("B") ? ideaIds : null;
      } else if (event.type === "evidence.run_finished") {
        if (roundJob && !event.payload.note) for (const id of roundJob) waiting.add(id);
        roundJob = null;
      }
    }
    const { ideas } = this.app.store.state;
    for (const id of waiting) {
      const panels = ideas[id]?.evidence;
      if (panels?.quickPanel?.status === "run" && panels.fullPanel?.status !== "run")
        this.pendingFull.add(id);
    }
  }

  /** The ideas waiting for a full panel, for tests. */
  get waitingForFullPanel(): readonly string[] {
    return [...this.pendingFull];
  }

  /**
   * Start the full panel for every pending idea, if nothing else is running or waiting. A full
   * panel cut short records nothing (`runPanelStage`), so its ideas go back on the list.
   */
  private drainFull(): Promise<void> {
    if (this.fullJob) return this.fullJob.done;
    if (this.holdFull) return Promise.resolve();
    if (this.pendingFull.size === 0 || this.roundRunning || this.waiting > 0) return Promise.resolve();
    const ideaIds = [...this.pendingFull];
    this.pendingFull.clear();
    const controller = new AbortController();
    const done = this.run(ideaIds, ["F"], controller.signal)
      .catch(() => undefined)
      .finally(() => {
        this.fullJob = null;
        // Cut short by a round: back on the list, for after that round's cards. Otherwise any
        // ideas that joined meanwhile go next.
        if (controller.signal.aborted) for (const id of ideaIds) this.pendingFull.add(id);
        else if (this.pendingFull.size > 0) void this.drainFull();
      });
    this.fullJob = { controller, ideaIds, done };
    return done;
  }

  /**
   * Stage C: the head-to-head tournament on the shortlist, or on the top of a brief's pool.
   * Queued like every other evidence job. Resolves when its result is recorded.
   */
  runHeadToHead(given?: AbortSignal, of: HeadToHeadOf = {}): Promise<void> {
    // Set before anything is awaited, so a second request can't slip in behind the first.
    this.headToHeadWaiting += 1;
    const signal = this.withOwnerStop(given);
    const job = this.queue.then(async () => {
      const { app } = this;
      const ollamaUp = await ollamaHelps(app);
      const plan = planHeadToHead(app, ollamaUp, of);
      if (!plan.field) return;
      this.calls = 0;
      const ctx = this.context(ollamaUp, signal);
      const ideaIds = plan.field.ideas.map((i) => i.id);
      ctx.emit({
        type: "evidence.run_started",
        payload: { ideaIds, stages: ["C"], profile: app.grading.name },
      });
      let stopped: string | undefined;
      try {
        await runHeadToHead(ctx, plan);
      } catch (err) {
        stopped = stoppedNote(err, signal);
        throw err;
      } finally {
        if (!stopped && signal?.aborted) stopped = stoppedNote(null, signal);
        ctx.emit({
          type: "evidence.run_finished",
          payload: { ideaIds, stages: ["C"], calls: this.calls, ...(stopped ? { note: stopped } : {}) },
        });
      }
    });
    const settled = job.finally(() => {
      this.headToHeadWaiting -= 1;
    });
    this.queue = settled.catch(() => undefined);
    return settled;
  }

  private headToHeadWaiting = 0;

  /** Whether a head-to-head is queued or running. */
  get headToHeadBusy(): boolean {
    return this.headToHeadWaiting > 0;
  }

  /**
   * Whether any evidence job is queued or running, the full panel's included. Ideas merely
   * waiting for a full panel don't count: they can wait for days (until the next job), and
   * `restorePending` finds them again after a restart. A round's end starts their panel in the
   * same tick (`roundFinished`, the queue's `finally`), so there is no gap where they are lost.
   */
  get busy(): boolean {
    return this.waiting > 0 || this.fullJob !== null || this.headToHeadWaiting > 0;
  }

  /**
   * A season has ended: say that a head-to-head could run and what it would cost. Nothing is
   * called; the user starts it from the Decide page, where the same estimate is shown.
   */
  async offerHeadToHead(season: number): Promise<void> {
    const { app } = this;
    const plan = planHeadToHead(app, await ollamaHelps(app));
    if (!plan.canRun || !plan.field) return;
    // Nothing new to compare since the last tournament: no offer.
    const last = app.store.state.headToHead.last;
    const ideaIds = plan.field.ideas.map((i) => i.id);
    if (last?.status === "run" && ideaIds.every((id) => last.ideaIds.includes(id))) return;
    app.store.append({
      type: "evidence.headtohead_offered",
      payload: {
        season,
        ideaIds,
        source: plan.field.source,
        judges: plan.judges.map((j) => j.name),
        pairs: plan.pairs,
        calls: plan.calls,
      },
    });
  }

  /**
   * Resolves when no evidence job is running or waiting, the full panel's included: a full panel
   * that finishes can start the next one, and one cut short puts its ideas back on the list.
   */
  async idle(): Promise<void> {
    for (;;) {
      const queue = this.queue;
      const full = this.fullJob?.done;
      await queue;
      await full;
      if (queue === this.queue && this.fullJob === null) return;
    }
  }

  /** How many calls the current or last job has made. */
  get callCount(): number {
    return this.calls;
  }

  /**
   * The plumbing every stage uses: calls that belong to no round, events, embeddings and judge
   * selection. The Grader lab builds one for its own work.
   */
  context(ollamaUp: boolean, signal?: AbortSignal): EvidenceContext {
    const { app } = this;
    const state = () => app.store.state;
    const emit = (event: NewEvent): void => {
      app.store.append({ ...event, roundId: null } as NewEvent);
    };
    const authorFamily = (idea: IdeaState): string =>
      state().rounds[idea.roundId]?.roster.find((r) => r.agentId === idea.agentId)?.family ??
      state().towers[idea.towerId]?.family ??
      "other";
    const ctx: EvidenceContext = {
      app,
      jobId: String(app.store.lastSeq),
      ollamaUp,
      stopped: () => signal?.aborted === true,
      emit,
      authorFamily,
      call: async <T>(spec: Omit<CallSpec<T>, "roundId" | "step" | "signal">) => {
        this.calls += 1;
        // No actor: a stage makes hundreds of small calls, and an activity event for each would
        // triple the log for nothing anyone watches.
        return app.calls.callModel<T>({ ...spec, actorId: null, roundId: null, step: null, signal });
      },
      embed: async (texts, practice) => {
        // The hashed embedder is only ever a stand-in for practice ideas. A real idea with no
        // local embedder gets no vectors, so nothing is recorded that word-hashing "measured".
        if (!practice && !ollamaUp) return { vectors: [], embedder: "none" };
        const useLocal = !practice;
        const embedder = useLocal ? "embeddinggemma" : "mock-hash";
        // Answers and corpus texts pile up over a long session; start again rather than grow without end.
        if (this.vectors.size > VECTOR_CACHE_MAX) this.vectors.clear();
        const out: number[][] = new Array(texts.length);
        const missing: number[] = [];
        texts.forEach((text, i) => {
          const hit = this.vectors.get(`${embedder}|${text}`);
          if (hit) out[i] = hit;
          else missing.push(i);
        });
        if (missing.length > 0) {
          let fresh: number[][] | null = null;
          if (useLocal) {
            const provider = app.providers.get("ollama");
            const slot = await app.gate.acquire({
              towerId: "ollama",
              providerId: "ollama",
              model: app.config.providers.ollama.embedModel,
              roundId: null,
              signal,
            });
            if (slot.ok && provider?.embed) {
              try {
                // In requests of 64, so a few thousand reference cases don't go in one body.
                fresh = [];
                for (let at = 0; at < missing.length; at += 64) {
                  const part = await provider.embed(
                    missing.slice(at, at + 64).map((i) => texts[i] as string),
                    signal,
                  );
                  fresh.push(...part);
                }
              } catch {
                fresh = null;
              } finally {
                slot.release();
              }
            }
          }
          // A failed local embed leaves real ideas without vectors rather than mixing two embedders in one pool.
          if (!fresh && useLocal) return { vectors: [], embedder: "none" };
          missing.forEach((i, n) => {
            const vector = fresh ? (fresh[n] as number[]) : hashEmbed(texts[i] as string);
            out[i] = vector;
            this.vectors.set(`${embedder}|${texts[i]}`, vector);
          });
        }
        return { vectors: out, embedder };
      },
      judgesFor: (idea, stage) => {
        const league = idea.mock ? "mock" : "real";
        // An idea from a private brief goes only to local towers and towers that don't train on it.
        const isPrivate = state().rounds[idea.roundId]?.private === true;
        const candidates = usableSideJudges(app, "evidence", league, stage, ollamaUp).filter((judge) => {
          if (!isPrivate) return true;
          const tower = app.config.towers.find((t) => t.id === judge.towerId);
          return tower ? allowsPrivate(effectiveDataUse(state(), tower)) : false;
        });
        const eligible = eligibleEvidenceJudges(candidates, authorFamily(idea));
        // One judge per family, up to the profile's number of families.
        const byFamily = new Map<string, SideJudgeConfig>();
        for (const judge of eligible) if (!byFamily.has(judge.family)) byFamily.set(judge.family, judge);
        const judges = [...byFamily.values()].slice(0, app.grading.judgeFamilies);
        // Say which: no judge at all, or none that may see a private brief (decision 327).
        const wouldHave =
          isPrivate &&
          eligibleEvidenceJudges(
            usableSideJudges(app, "evidence", league, stage, ollamaUp),
            authorFamily(idea),
          ).length > 0;
        return {
          judges,
          reason: judges.length > 0 ? null : wouldHave ? "private_no_local_judge" : "no_independent_judge",
        };
      },
    };
    return ctx;
  }

  private async job(
    ideaIds: readonly string[],
    stages: readonly Stage[],
    signal?: AbortSignal,
    forceFull: ReadonlySet<string> = new Set(),
  ): Promise<void> {
    const { app } = this;
    const state = () => app.store.state;
    const ideas = ideaIds
      .map((id) => state().ideas[id])
      .filter((i): i is IdeaState => i !== undefined && i.mergedInto === null && i.neutral !== null);
    if (ideas.length === 0) return;
    this.calls = 0;
    const ollamaUp = ideas.some((i) => !i.mock) ? await ollamaHelps(app) : false;
    const ctx = this.context(ollamaUp, signal);
    const emit = ctx.emit;
    emit({
      type: "evidence.run_started",
      payload: { ideaIds: ideas.map((i) => i.id), stages: [...stages], profile: app.grading.name },
    });

    let stopped: string | undefined;
    try {
      if (stages.includes("A")) {
        await this.checklistStage(ctx, ideas, "idea");
        if (state().founderProfile) await this.checklistStage(ctx, ideas, "founder_fit");
        await this.rarityStage(ctx, ideas);
      }
      if (stages.includes("B")) {
        await runReferenceStage(ctx, ideas);
        await runPanelStage(ctx, ideas, "quick");
      }
      if (stages.includes("F")) await runPanelStage(ctx, ideas, "full", forceFull);
      if (stages.includes("D")) await this.planStage(ctx, ideas);
    } catch (err) {
      stopped = stoppedNote(err, signal);
      throw err;
    } finally {
      if (!stopped && signal?.aborted) stopped = stoppedNote(null, signal);
      emit({
        type: "evidence.run_finished",
        payload: {
          ideaIds: ideas.map((i) => i.id),
          stages: [...stages],
          calls: this.calls,
          ...(stopped ? { note: stopped } : {}),
        },
      });
    }
  }

  /**
   * The checklist: one one-word call per question and judge. With token
   * probabilities, p = P(yes) / (P(yes) + P(no)); without them, repeated
   * samples. "Unknown" is scored as missing, never as 0.5.
   */
  private async checklistStage(
    ctx: EvidenceContext,
    ideas: readonly IdeaState[],
    kind: "idea" | "founder_fit",
  ): Promise<void> {
    const { app } = ctx;
    const questions = kind === "idea" ? IDEA_QUESTIONS : FOUNDER_QUESTIONS;
    const profile = app.store.state.founderProfile;
    const founder =
      kind === "founder_fit" && profile
        ? [
            `Knows first-hand: ${profile.profile.knows}`,
            `Skills: ${profile.profile.skills}`,
            `Can reach: ${profile.profile.reach}`,
            `Affordable loss: ${profile.profile.affordableLoss}`,
            `Advantage: ${profile.profile.advantage}`,
            `Constraints and interests: ${profile.profile.constraints}`,
          ].join("\n")
        : undefined;
    const versions = evidenceVersions();

    // Every call of the stage is queued at once: the local queue then runs all of one model's
    // calls before it loads the next, so 8 GB of GPU memory never swaps models mid-batch.
    await Promise.all(
      ideas.map(async (idea) => {
        const neutral = idea.neutral as IdeaFields;
        let { judges, reason } = ctx.judgesFor(idea, "A");
        if (founder !== undefined && profile?.private !== false) {
          // The founder profile is private by default: it goes only to local and no-training towers.
          const before = judges.length;
          judges = judges.filter((j) => {
            const tower = app.config.towers.find((t) => t.id === j.towerId);
            return tower ? allowsPrivate(effectiveDataUse(app.store.state, tower)) : false;
          });
          if (judges.length === 0)
            reason = before > 0 ? "private_no_local_judge" : (reason ?? "no_independent_judge");
        }
        if (judges.length === 0) {
          ctx.emit({
            type: "evidence.checklist_answered",
            actorId: idea.agentId,
            towerId: idea.towerId,
            payload: {
              ideaId: idea.id,
              kind,
              status: "not_run",
              reason,
              judges: [],
              answers: [],
              screening: null,
              singleSample: false,
              usedLogprobs: false,
              samples: 0,
              profile: app.grading.name,
              practice: idea.mock,
              versions,
            },
          });
          return;
        }
        let usedLogprobs = true;
        let anyAnswer = false;
        // The fewest samples that stood behind any answer made without token probabilities.
        let fewestSamples = Number.POSITIVE_INFINITY;
        const samples = app.grading.checklistSamples;
        const perJudge = await Promise.all(
          judges.map(async (judge) => {
            const withProbs = app.providers.get(judge.providerId)?.oneWordProbs === true;
            const count = withProbs ? 1 : samples;
            const values = await Promise.all(
              questions.map(async (question) => {
                const results = await Promise.all(
                  Array.from({ length: count }, (_, sample) =>
                    this.askOne(ctx, judge, question, idea, neutral, sample, count, founder),
                  ),
                );
                const ok = results.filter((r): r is NonNullable<typeof r> => r !== null);
                if (ok.length === 0) return null;
                anyAnswer = true;
                const probs = ok[0]?.probs;
                if (probs) return answerFromProbabilities(probs);
                usedLogprobs = false;
                fewestSamples = Math.min(fewestSamples, ok.length);
                return answerFromSamples(ok.map((r) => r.answer));
              }),
            );
            return { judge, values };
          }),
        );
        const answers = questions.map((question, qi) => {
          const byJudge: Record<string, number | null> = {};
          for (const { judge, values } of perJudge) byJudge[judge.id] = values[qi] ?? null;
          return { questionId: question.id, p: combineJudges(Object.values(byJudge)), byJudge };
        });
        // Cut short: no half-answered checklist replaces what the idea had (decision 332).
        if (ctx.stopped()) return;
        ctx.emit({
          type: "evidence.checklist_answered",
          actorId: idea.agentId,
          towerId: idea.towerId,
          payload: {
            ideaId: idea.id,
            kind,
            status: anyAnswer ? "run" : "not_run",
            reason: anyAnswer ? null : "stopped",
            judges: judges.map(judgePayload),
            answers: anyAnswer ? answers : [],
            screening: kind === "idea" && anyAnswer ? screeningScore(answers) : null,
            // What was really asked: a judge that should have given probabilities and didn't
            // answered once, whatever the profile's sample count says.
            singleSample: !usedLogprobs && fewestSamples <= 1,
            usedLogprobs: anyAnswer && usedLogprobs,
            samples: usedLogprobs || !Number.isFinite(fewestSamples) ? 1 : fewestSamples,
            profile: app.grading.name,
            practice: idea.mock,
            versions,
          },
        });
      }),
    );
  }

  private async askOne(
    ctx: EvidenceContext,
    judge: SideJudgeConfig,
    question: CheckQuestion,
    idea: IdeaState,
    neutral: IdeaFields,
    sample: number,
    samples: number,
    founder: string | undefined,
  ): Promise<z.infer<typeof OneWordOutput> | null> {
    const prompt = checklistPrompt(question, neutral, founder);
    const result = await ctx.call({
      towerId: judge.towerId,
      actorId: judge.id,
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
        idea: neutral,
        sample,
        founder,
      },
      // Cached by idea version: the neutral text is in the prompt. Repeated samples carry their index.
      cacheKey: [judge.id, question.id, `sample-${sample}`],
      temperature: samples > 1 ? 0.7 : 0,
      callId: `call:ev:${idea.id}:${question.id}:${judge.id}:${sample}:${ctx.jobId}`,
    });
    return result.ok ? result.data : null;
  }

  /**
   * Originality as rarity: cluster every idea the town has produced for the
   * brief and score how rare each idea's cluster is. Practice ideas get a
   * practice pool of their own; they never enter a real one.
   */
  private async rarityStage(ctx: EvidenceContext, ideas: readonly IdeaState[]): Promise<void> {
    const state = ctx.app.store.state;
    const pools = new Map<string, IdeaState[]>();
    for (const idea of ideas) {
      const key = `${idea.briefId}|${idea.mock}`;
      if (pools.has(key)) continue;
      pools.set(
        key,
        state.ideaOrder
          .map((id) => state.ideas[id] as IdeaState)
          .filter((i) => i.briefId === idea.briefId && i.mock === idea.mock && i.mergedInto === null),
      );
    }
    for (const pool of pools.values()) {
      const practice = pool[0]?.mock === true;
      const { vectors, embedder } = await ctx.embed(
        pool.map((i) => ideaCoreText(i.neutral ?? i.current)),
        practice,
      );
      if (vectors.length !== pool.length) continue;
      const threshold = ctx.app.config.embedders[embedder]?.rarity ?? ctx.app.grading.rarityClusterAt;
      // Single-link clusters: two ideas at or above the threshold are the same kind of idea.
      const parent = pool.map((_, i) => i);
      const find = (i: number): number => {
        let root = i;
        while (parent[root] !== root) root = parent[root] as number;
        return root;
      };
      for (let a = 0; a < pool.length; a++) {
        for (let b = a + 1; b < pool.length; b++) {
          if (cosine(vectors[a] as number[], vectors[b] as number[]) >= threshold) parent[find(a)] = find(b);
        }
      }
      const sizes = new Map<number, number>();
      for (let i = 0; i < pool.length; i++) sizes.set(find(i), (sizes.get(find(i)) ?? 0) + 1);
      pool.forEach((idea, i) => {
        const clusterSize = sizes.get(find(i)) ?? 1;
        const next = {
          clusterSize,
          clusters: sizes.size,
          poolSize: pool.length,
          rarity: pool.length < 2 ? 0 : 1 - clusterSize / pool.length,
          embedder,
          practice,
        };
        const had = idea.evidence.rarity;
        // The whole pool is rescored as it grows, but only changes become events.
        if (
          had &&
          had.clusterSize === next.clusterSize &&
          had.poolSize === next.poolSize &&
          had.clusters === next.clusters &&
          had.embedder === next.embedder
        )
          return;
        ctx.emit({
          type: "evidence.rarity_scored",
          actorId: idea.agentId,
          towerId: idea.towerId,
          payload: { ideaId: idea.id, ...next },
        });
      });
    }
  }

  /**
   * Stage D: pick a test from the library and fill its blanks, and write a
   * one-sentence reason for each checklist answer. The model never invents
   * a test or a pass bar; with no model free to ask, a fixed rule picks.
   */
  private async planStage(ctx: EvidenceContext, ideas: readonly IdeaState[]): Promise<void> {
    await Promise.all(
      ideas.map(async (idea) => {
        const neutral = idea.neutral as IdeaFields;
        const { judges } = ctx.judgesFor(idea, "D");
        const judge = judges[0];
        if (!idea.evidence.testPlan) {
          let pick: z.infer<typeof TestPlanPick> | null = null;
          if (judge) {
            const prompt = testPlanPrompt(neutral);
            const result = await ctx.call({
              towerId: judge.towerId,
              actorId: judge.id,
              providerId: judge.providerId,
              model: judge.model,
              purpose: "test_plan",
              template: EVIDENCE_PROMPT_VERSIONS.test_plan,
              system: prompt.system,
              prompt: prompt.prompt,
              schema: TestPlanPick,
              input: { kind: "test_plan", judgeId: judge.id, idea: neutral },
              cacheKey: [judge.id, TESTS_VERSION],
              temperature: 0,
              callId: `call:ev:${idea.id}:plan:${judge.id}:${ctx.jobId}`,
            });
            if (result.ok) pick = result.data;
          }
          const fromModel = pick !== null;
          pick ??= {
            testId: defaultTestFor(neutral),
            riskiestAssumption: ruleAssumption(neutral.whoFor),
            price: "a price they name",
            segment: neutral.whoFor.replace(/[.!?]+$/, "").slice(0, 140),
            why: "No model was free to choose, so this is the library's default for an idea of this kind.",
          };
          ctx.emit({
            type: "test_plan.created",
            actorId: idea.agentId,
            towerId: idea.towerId,
            payload: {
              ideaId: idea.id,
              pick,
              source: fromModel ? "model" : "rule",
              judgeId: fromModel ? (judge?.id ?? null) : null,
              version: TESTS_VERSION,
            },
          });
        }
        // Reasons: a separate, cached call per answer, only for ideas that reach the Decide page.
        const checklist = ctx.app.store.state.ideas[idea.id]?.evidence.checklist;
        if (!judge || !checklist || checklist.status !== "run") return;
        await Promise.all(
          checklist.answers.map(async (answer) => {
            const question = questionById(answer.questionId);
            if (!question || answer.p === null) return;
            if (ctx.app.store.state.ideas[idea.id]?.evidence.reasons[question.id]) return;
            const verdict = verdictOf(question, answer.p);
            if (verdict === "unknown") return;
            const prompt = checklistReasonPrompt(question, neutral, verdict);
            const result = await ctx.call({
              towerId: judge.towerId,
              actorId: judge.id,
              providerId: judge.providerId,
              model: judge.model,
              purpose: "checklist_reason",
              template: EVIDENCE_PROMPT_VERSIONS.checklist_reason,
              system: prompt.system,
              prompt: prompt.prompt,
              schema: ChecklistReasonOutput,
              input: {
                kind: "checklist_reason",
                judgeId: judge.id,
                questionId: question.id,
                question: question.text,
                idea: neutral,
                verdict,
              },
              cacheKey: [judge.id, question.id, verdict],
              temperature: 0,
              callId: `call:ev:${idea.id}:reason:${question.id}:${ctx.jobId}`,
            });
            if (!result.ok) return;
            ctx.emit({
              type: "evidence.reason_given",
              actorId: idea.agentId,
              towerId: idea.towerId,
              payload: {
                ideaId: idea.id,
                questionId: question.id,
                judgeId: judge.id,
                reason: unmark(result.data.reason),
              },
            });
          }),
        );
      }),
    );
  }
}

/**
 * Why an evidence run ended early, in words for its feed line (decision 305): a run stopped by a
 * new round, a cancelled job or an error must not read as "finished".
 */
/** The reason an owner's stop carries, so a job's note can say who stopped it. */
const OWNER_STOP = "owner";

function stoppedNote(err: unknown, signal: AbortSignal | undefined): string {
  if (signal?.aborted && signal.reason === OWNER_STOP)
    return "You stopped it. What it had finished is kept; run the checks again from the idea's card.";
  if (signal?.aborted) return "It was stopped before the end, so some checks didn't run.";
  const message = err instanceof Error ? err.message : String(err);
  return `It stopped on an error: ${message.slice(0, 160)}`;
}
