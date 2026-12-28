import { AUTOPLAY_DEFAULT_MAX, leftOut } from "@agent-city/shared";
import type { App } from "../app";
import type { RoundOptions, RoundRunner } from "../round/run";
import { troubleKind } from "../trouble";
import {
  holdAwake,
  type MachineReading,
  type OvernightCounts,
  overnightStep,
  readMachine,
} from "./overnight";

/**
 * Run several rounds in a row, or keep going within the usage limits.
 *
 * Nothing here runs on a timer: a run starts when the user asks, shows where
 * it is ("3 rounds left"), and stops on a reason the user can read. It stops
 * when the rounds are done, when the user presses Stop, when a tower hits a
 * limit and when a round can't start. A season's end doesn't stop it (decision
 * 580): its report waits under Seasons. Rounds that have run stay run, so the control is Stop, not Cancel.
 */

/** A night run's rounds at most; its stop time usually ends it first. */
export const OVERNIGHT_MAX_ROUNDS = 50;
/** A night run starts no round in its last half hour while customer panels wait (decision 336). */
export const NIGHT_PANEL_MARGIN_MS = 30 * 60_000;
export const NIGHT_PANEL_REASON =
  "It left the last half hour for the customer panels waiting on tonight's ideas.";
/** A night run tries a round that failed again this many times, after a wait, before it stops. */
export const OVERNIGHT_ROUND_RETRIES = 3;

/** What a night run reads and does outside the app; tests put in their own. */
export interface OvernightDeps {
  machine: () => Promise<MachineReading>;
  /** Holds the machine awake until the returned function is called. */
  holdAwake: () => () => void;
  /** Waits; resolves early when `stopped` turns true. */
  wait: (ms: number, stopped: () => boolean) => Promise<void>;
}

/** A real wait in one-second slices, so Stop ends it within a second. No clock read (decision 311). */
const waitUnlessStopped = async (ms: number, stopped: () => boolean): Promise<void> => {
  for (let left = ms; left > 0 && !stopped(); left -= 1000)
    await new Promise((r) => setTimeout(r, Math.min(1000, left)));
};

export class Autoplay {
  private stopReason: string | null = null;
  private loop: Promise<void> | null = null;
  private readonly overnight: OvernightDeps;

  constructor(
    private readonly app: App,
    private readonly runner: RoundRunner,
    overnight?: Partial<OvernightDeps>,
  ) {
    this.overnight = {
      machine:
        overnight?.machine ??
        (() =>
          readMachine(async () => {
            const ollama = app.providers.get("ollama");
            return ollama ? (await ollama.health()).ok : false;
          })),
      holdAwake: overnight?.holdAwake ?? holdAwake,
      wait: overnight?.wait ?? waitUnlessStopped,
    };
    // A server that stopped mid-run must not come back up saying autoplay is on.
    if (app.store.state.autoplay.on) this.announce(false, 0, "The server restarted, so autoplay stopped.");
  }

  get running(): boolean {
    return this.loop !== null;
  }

  private announce(
    on: boolean,
    roundsLeft: number | null,
    reason: string,
    until: number | null = null,
  ): void {
    this.app.store.append({
      type: "autoplay.changed",
      actorId: "user",
      payload: { on, roundsLeft, reason, ...(until !== null ? { until } : {}) },
    });
  }

  /** The towers a night run may use: local ones only (research 70), of those asked for. */
  localTowers(asked: readonly string[] | undefined): string[] {
    // In practice mode no real tower plays, this machine's neither.
    const { config, env } = this.app;
    const local = config.towers
      .filter((t) => t.enabled && t.policy === "local" && (!env.mockOnly || t.providerId === "mock"))
      .map((t) => t.id);
    return asked === undefined ? local : asked.filter((id) => local.includes(id));
  }

  private maxRounds(): number {
    const set = this.app.store.state.settings["autoplay.maxRounds"];
    return typeof set === "number" && set >= 1 ? Math.floor(set) : AUTOPLAY_DEFAULT_MAX;
  }

  /**
   * Start a run. `rounds` is how many to play; null means "until something
   * stops it", which is still capped by the autoplay setting.
   */
  /** The owner's own idea, recorded with the run's first round (decision 339). */
  private ownIdea: string | null = null;

  start(
    rounds: number | null,
    request: RoundOptions,
    night?: { until: number },
    ownIdea?: string,
  ): { ok: true } | { ok: false; reason: string } {
    if (this.loop)
      return { ok: false, reason: "Autoplay is already running. Stop it first, then try again." };
    this.ownIdea = ownIdea?.trim() || null;
    if (this.runner.busy)
      return { ok: false, reason: "A round is running. Wait for it to finish, then try again." };
    if (night) {
      // It plays on this machine's towers whatever is ticked, as the page says: with none of them ticked it
      // was refused, over a form that offers the choice (2026-12-23).
      const ticked = this.localTowers(request.towers);
      const towers = ticked.length > 0 ? ticked : this.localTowers(undefined);
      if (towers.length === 0)
        return {
          ok: false,
          reason:
            "A night run uses towers on this machine only, and none is set up. Check Settings, then try again.",
        };
      if (night.until <= this.app.clock.now())
        return { ok: false, reason: "The stop time has passed. Pick a later time, then try again." };
      const max = Math.min(rounds ?? OVERNIGHT_MAX_ROUNDS, OVERNIGHT_MAX_ROUNDS);
      this.stopReason = null;
      this.announce(
        true,
        max,
        `Night run on this machine's towers until the stop time, ${max} rounds at most.`,
        night.until,
      );
      this.keep(this.play(max, { ...request, towers }, night.until));
      return { ok: true };
    }
    const max = Math.min(rounds ?? this.maxRounds(), 50);
    this.stopReason = null;
    this.announce(
      true,
      max,
      rounds === null
        ? `Up to ${max} rounds, or until a limit stops it.`
        : max === 1
          ? "One round."
          : `${max} rounds in a row.`,
    );
    this.keep(this.play(max, request, null));
    return { ok: true };
  }

  /** Its last word can't be saved on a full disk: `closeLeftOpen` says it once there is room. */
  private keep(run: Promise<void>): void {
    this.loop = run
      .catch((err) => {
        if (troubleKind(err) === null) throw err;
      })
      .finally(() => {
        this.loop = null;
      });
  }

  /** A run that ended while nothing could be saved still says "on": say that it stopped, and why. */
  closeLeftOpen(): void {
    if (this.loop === null && this.app.store.state.autoplay.on)
      this.announce(false, 0, "Nothing could be saved for a while, so autoplay stopped.");
  }

  /** Ask the run to stop. The round in progress finishes first. */
  stop(
    reason = this.runner.busy
      ? "You stopped it. The round in progress finished first."
      : "You stopped it before the next round.",
  ): void {
    if (!this.loop) return;
    const first = this.stopReason === null;
    this.stopReason = reason;
    // Said at once, everywhere a run shows: pressed, the button changed nothing, and three testers
    // thought it had not worked (the playtest of 2026-12-22). No rounds left after this one.
    if (first) this.announce(true, 0, "", this.app.store.state.autoplay.until ?? null);
  }

  /** Resolves when the run has ended. For tests and the CLI. */
  async done(): Promise<void> {
    await this.loop;
  }

  /**
   * Before a night run's round: wait out heat or a missing Ollama, or say why the night ends.
   * Returns the reason to stop, or null to go on.
   */
  private async nightCheck(
    until: number,
    counts: OvernightCounts,
    left: number,
    all: { heatPauses: number },
  ): Promise<string | null> {
    for (;;) {
      if (this.stopReason) return this.stopReason;
      // The last half hour is left for the customer panels waiting between rounds (research 70;
      // decision 336): back-to-back rounds never give them a gap.
      const now = this.app.clock.now();
      if (
        // A panel waiting, or one already running or queued behind a round's checks (decision 339).
        (this.runner.evidence.waitingForFullPanel.length > 0 || this.runner.evidence.active) &&
        now >= until - NIGHT_PANEL_MARGIN_MS &&
        now < until
      )
        return NIGHT_PANEL_REASON;
      const reading = await this.overnight.machine();
      const step = overnightStep(reading, this.app.clock.now(), until, counts);
      if (step.kind === "go") {
        // Only pauses in a row end the night: a hot spell at midnight and another at four don't.
        counts.heatPauses = 0;
        counts.ollamaWaits = 0;
        return null;
      }
      if (step.kind === "stop") return step.reason;
      counts[step.count] += 1;
      if (step.count === "heatPauses") all.heatPauses += 1;
      this.announce(true, left, step.reason, until);
      await this.overnight.wait(step.minutes * 60_000, () => this.stopReason !== null);
    }
  }

  /** Hold the machine awake until the evidence checks are done or the stop time passes. */
  private async awakeWhileChecks(until: number, release: () => void): Promise<void> {
    try {
      // Bounded: at most one look a minute until the stop time.
      const looks = Math.ceil(Math.max(0, until - this.app.clock.now()) / 60_000) + 1;
      for (let i = 0; i < looks; i++) {
        const evidence = this.runner.evidence;
        if (!evidence.active && evidence.waitingForFullPanel.length === 0) break;
        if (this.app.clock.now() >= until) break;
        await this.overnight.wait(60_000, () => false);
      }
    } finally {
      release();
    }
  }

  private async play(max: number, request: RoundOptions, until: number | null): Promise<void> {
    const { state } = this.app.store;
    const night = until !== null;
    const allDone = max === 1 ? "The round is done." : `All ${max} rounds are done.`;
    let reason = allDone;
    let played = 0;
    let lastBrief = request.brief;
    let lastPrivate = request.private;
    const counts: OvernightCounts = { heatPauses: 0, ollamaWaits: 0 };
    // failedRounds counts rounds failed in a row; heatPauses every pause, for the morning line.
    const tally = { ideas: 0, outTokens: 0, outMs: 0, failedRounds: 0, heatPauses: 0 };
    const startSeq = this.app.store.lastSeq;
    const release = night ? this.overnight.holdAwake() : () => undefined;
    try {
      for (let i = 0; i < max; i++) {
        // Let the event loop turn between rounds: practice rounds never wait on anything, and
        // without this a Stop request (or the dashboard's socket) would not get a look in.
        await new Promise<void>((resolve) => setImmediate(resolve));
        if (this.stopReason) {
          reason = this.stopReason;
          break;
        }
        if (until !== null) {
          const stop = await this.nightCheck(until, counts, max - i, tally);
          if (stop) {
            reason = stop;
            break;
          }
        }
        // A brief typed for this run goes first, as it does for a single round. After it, queued
        // briefs in order; with the queue empty, the last brief carries on.
        const typedFirst = i === 0 && !request.queueItemId && (request.brief ?? "").length > 0;
        const queued = typedFirst ? undefined : state.briefQueue[0];
        if (queued) {
          lastBrief = queued.brief;
          lastPrivate = queued.private || request.allPrivate === true;
        }
        // Left out in Usage or Settings while the run goes on: it holds from the next round.
        const out = leftOut(state);
        const started = await this.runner.start({
          ...request,
          ...(i > 0 && request.towers ? { towers: request.towers.filter((id) => !out.has(id)) } : {}),
          brief: lastBrief,
          private: lastPrivate,
          queueItemId: queued?.queueItemId ?? null,
        });
        // The owner's own idea goes with the first round that starts, before its ideas show.
        const ownIdea = this.ownIdea;
        if (started.ok && ownIdea) {
          this.app.store.append({
            type: "round.owner_idea",
            actorId: "user",
            roundId: started.roundId,
            payload: { text: ownIdea },
          });
          this.ownIdea = null;
        }
        const outcome = started.ok ? await started.done : null;
        if (!started.ok || !outcome?.ok) {
          const why = !started.ok
            ? `The next round couldn't start. ${started.reason}`
            : outcome && !outcome.ok && outcome.byOwner
              ? "You stopped the round, and the run with it."
              : `A round stopped early. ${outcome && !outcome.ok ? outcome.reason : ""}`;
          if (outcome && !outcome.ok && outcome.byOwner) {
            reason = why;
            break;
          }
          // A night run waits and tries again: one failed round shouldn't end the night.
          if (night && tally.failedRounds < OVERNIGHT_ROUND_RETRIES) {
            tally.failedRounds += 1;
            // The round it went with came to nothing: it goes with the next.
            this.ownIdea = ownIdea;
            this.announce(true, max - i, `${why} Trying again in 2 minutes.`, until);
            await this.overnight.wait(120_000, () => this.stopReason !== null);
            i -= 1;
            continue;
          }
          reason = why;
          break;
        }
        played += 1;
        tally.failedRounds = 0;
        tally.ideas += state.rounds[outcome.roundId]?.ideaIds.length ?? 0;
        // Only a tower that writes in the run ends it. A tower that only judged (OpenRouter's jury
        // seat on a night of local writers, decision 364) sits out the next rounds' juries instead.
        const playing = new Set(state.rounds[outcome.roundId]?.towers ?? []);
        const stopped = outcome.summary.stopped.find((s) => playing.has(s.towerId));
        if (stopped) {
          reason = `${state.towers[stopped.towerId]?.name ?? stopped.towerId} hit a limit. ${stopped.reason}`;
          break;
        }
        if (i < max - 1 && !this.stopReason) this.announce(true, max - i - 1, "", until);
      }
    } catch (err) {
      reason = `Autoplay stopped on an error. ${err instanceof Error ? err.message : String(err)}`;
    } finally {
      // Stopped to leave the last half hour for the panels: stay awake while they run, up to the
      // stop time (decision 339). Otherwise let the machine sleep now.
      if (night && reason === NIGHT_PANEL_REASON && until !== null)
        void this.awakeWhileChecks(until, release);
      else release();
    }
    if (!night) {
      // "All 2 rounds are done. 2 rounds played." said it twice.
      const count = reason === allDone ? "" : ` ${played === 1 ? "1 round" : `${played} rounds`} played.`;
      this.announce(false, 0, `${reason}${count}`);
      return;
    }
    // The morning line (research 70): what the night did, and how fast the card wrote.
    for (const e of this.app.store.since(startSeq)) {
      if (e.type !== "call.finished" || e.payload.cached || !e.payload.timings) continue;
      tally.outTokens += e.payload.usage.output;
      tally.outMs += e.payload.timings.outputMs;
    }
    const speed =
      tally.outMs > 0
        ? ` The card wrote ${Math.round(tally.outTokens / (tally.outMs / 1000))} tokens a second.`
        : "";
    const pauses =
      tally.heatPauses > 0
        ? ` ${tally.heatPauses === 1 ? "1 pause" : `${tally.heatPauses} pauses`} for heat.`
        : "";
    this.announce(
      false,
      0,
      `${reason} ${played === 1 ? "1 round" : `${played} rounds`} played overnight, ${tally.ideas} ideas.${speed}${pauses}`,
      until,
    );
  }
}
