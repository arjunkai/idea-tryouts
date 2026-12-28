import type { RoundStep, TowerStatus } from "../domain";
import type { TowerState, WorldState } from "../state";

/**
 * What the town's status line says, from state alone (research 31, part 2,
 * "Status line"). The line appears only when there is something to say: a
 * round running, a run of several rounds, or a tower stopped. A stopped
 * tower wins over a round, since the round is one click away through it.
 * Short-staffed lasts seconds and shows on the building only. So does a
 * tower that was never connected (`neverConnected`): the line is for what
 * changes. The connection (connecting, offline) is the client's to add:
 * it isn't state.
 */
export type TownStatus =
  | { kind: "none" }
  | {
      kind: "round";
      roundNumber: number;
      step: RoundStep | null;
      /** 1-based. */
      stepNumber: number;
      stepCount: number;
      practice: boolean;
      paced: boolean;
      /** Set while several rounds play in a row: how many come after this one. */
      roundsLeft: number | null;
      /** The run was asked to stop: this round is its last. */
      stopping: boolean;
    }
  | {
      kind: "tower";
      towerId: string;
      name: string;
      status: TowerStatus;
      reason: string;
      backAt: number | null;
      /** When it stopped: a notice closed by the user stays closed until this changes. */
      since: number;
      /** The model the provider refused, when that stopped it: the notice offers another (decision 395). */
      refusedModel: string | null;
    }
  | { kind: "towers"; towerIds: string[]; names: string[]; since: number }
  /** A tower's model failing most of its calls in rounds (decision 356): which, and how it fails. */
  | { kind: "failing"; items: Array<{ towerId: string; name: string } & FailingModel> }
  /**
   * Work outside a round (decision 289): a Grader lab run. The judge being tested now and its
   * tower, and which of the run's judges it is (decision 296).
   */
  | { kind: "lab"; judge: string; towerName: string; place: number; of: number }
  /** A lab run with no judge named yet. */
  | { kind: "lab_starting" }
  /** The lab building its benchmark or testing the customer panel (decision 330). */
  | { kind: "lab_job"; job: "build" | "selftest" }
  /** Work outside a round: the evidence card's checks on some ideas. */
  | { kind: "evidence"; ideas: number };

/** The statuses that stop a tower for longer than a moment. */
export const STOPPED_STATUSES: readonly TowerStatus[] = [
  "on_break",
  "closed_week",
  "budget_frozen",
  "maintenance",
  "power_cut",
  "for_lease",
];

/** The three that end with something the user can do: start a program, wait out a fault, add a key. */
export const FIX_STATUSES: readonly TowerStatus[] = ["maintenance", "power_cut", "for_lease"];

/** The two a tower stands in until the user sets something up: a program to start, a key to add. */
export const SETUP_STATUSES: readonly TowerStatus[] = ["power_cut", "for_lease"];

/**
 * A tower that waits on set-up and has never answered a call has always stood like that: it is
 * not news. Its building says so in the town (an amber edge, and the words on its plate) and its
 * sheet says what to do, so the status line leaves it alone (decision 170). Once a tower has
 * worked, its stopping is news and goes on the line.
 */
export function neverConnected(tower: Pick<TowerState, "status" | "totals">): boolean {
  return SETUP_STATUSES.includes(tower.status) && tower.totals.calls === 0;
}

/**
 * An AI that stands in the town as a building site (the owner, 2026-12-25): one that isn't built, or that never
 * answered. Claude and Ollama are in the town from its first minute, as the ones that want a key are (`sites.ts`), and
 * are buildings once they have been found.
 */
export function isSite(tower: Pick<TowerState, "opened" | "status" | "totals" | "policy">): boolean {
  return !tower.opened || (tower.policy !== "mock" && neverConnected(tower));
}

/** The fewest outcomes a model needs before it can be called failing, and the share that must fail. */
export const FAILING_MIN_CALLS = 8;
export const FAILING_SHARE = 0.6;

export interface FailingModel {
  model: string;
  failed: number;
  of: number;
  timeouts: number;
  errors: number;
  invalid: number;
  /** The round of its newest outcome: a notice closed by the user comes back in a later round if it still fails. */
  round: string;
}

/**
 * A model a tower used in its latest round that fails most of its calls (decision 356: Kimi on
 * NVIDIA's free endpoint failed 26 of 32 calls on 2026-12-18 and nothing said so, only a red line
 * per call). Every model the tower used in that round is read, so a tower with a model per rank
 * doesn't flicker as its models take turns; one it no longer uses drops out after a round. A
 * model needs `FAILING_MIN_CALLS` outcomes and `FAILING_SHARE` of them failed; the worst is said.
 */
export function failingModel(tower: Pick<TowerState, "modelOutcomes">): FailingModel | null {
  const entries = Object.entries(tower.modelOutcomes ?? {});
  if (entries.length === 0) return null;
  const newest = entries.reduce((x, y) => (y[1].last > x[1].last ? y : x))[1].lastRound;
  let worst: FailingModel | null = null;
  for (const [model, { outcomes, lastRound }] of entries) {
    if (lastRound !== newest) continue;
    const failed = outcomes.filter((o) => o !== "ok").length;
    if (outcomes.length < FAILING_MIN_CALLS || failed < FAILING_SHARE * outcomes.length) continue;
    if (worst && failed / outcomes.length <= worst.failed / worst.of) continue;
    worst = {
      model,
      failed,
      of: outcomes.length,
      timeouts: outcomes.filter((o) => o === "timeout").length,
      errors: outcomes.filter((o) => o === "error" || o === "refused").length,
      invalid: outcomes.filter((o) => o === "invalid").length,
      round: lastRound,
    };
  }
  return worst;
}

/**
 * The model whose refusal stopped this tower: its newest outcome is a refusal, made since the tower
 * stopped. A refusal is said at once, not after 8 calls (research 79, recommendation 8: a model
 * the provider doesn't know or won't serve fails the same way every time).
 */
export function refusedModel(
  tower: Pick<TowerState, "modelOutcomes" | "statusSince" | "status">,
): string | null {
  if (tower.status === "open") return null;
  for (const [model, { outcomes, last }] of Object.entries(tower.modelOutcomes ?? {}))
    if (outcomes.at(-1) === "refused" && last >= tower.statusSince) return model;
  return null;
}

/** How many ideas the town has to read: the real ones, or the practice ones while there are no others. */
export function ideasToRead(state: Pick<WorldState, "ideas">): number {
  const all = Object.values(state.ideas).filter((i) => i.mergedInto === null);
  return all.filter((i) => !i.mock).length || all.length;
}

/** Whether the owner has rated, saved, tested or set aside any idea: from then on they know what the town is for. */
export const tookUpAny = (state: Pick<WorldState, "ideas">): boolean =>
  Object.values(state.ideas).some((i) => i.vote !== "none" || i.status !== "none" || i.testLogIds.length > 0);

export function townStatus(state: WorldState): TownStatus {
  const stopped = state.towerOrder
    .map((id) => state.towers[id])
    .filter(
      (t): t is TowerState => t?.opened === true && STOPPED_STATUSES.includes(t.status) && !neverConnected(t),
    );
  if (stopped.length === 1) {
    const t = stopped[0] as TowerState;
    return {
      kind: "tower",
      towerId: t.id,
      name: t.name,
      status: t.status,
      reason: t.statusReason,
      backAt: t.backAt,
      since: t.statusSince,
      refusedModel: refusedModel(t),
    };
  }
  if (stopped.length > 1) {
    return {
      kind: "towers",
      towerIds: stopped.map((t) => t.id),
      names: stopped.map((t) => t.name),
      since: Math.max(...stopped.map((t) => t.statusSince)),
    };
  }
  // A failing model is news a round should not hide: the next round's calls would fail the same way.
  // Every tower with one, so closing the notice never hides a second.
  const items = state.towerOrder.flatMap((id) => {
    const t = state.towers[id];
    const failing = t?.opened ? failingModel(t) : null;
    return t && failing ? [{ towerId: t.id, name: t.name, ...failing }] : [];
  });
  if (items.length > 0) return { kind: "failing", items };
  return roundStatus(state);
}

/**
 * What the running round waits for, when everyone still at work in it is waiting: a whole round stood
 * for ten minutes on one judge its provider allows one call a minute, and no page said so (the
 * playtest of 2026-12-22). `computer`: for this computer's graphics card, else for an AI that may answer only so
 * often. Null while anyone is working, or when no round runs.
 */
export function roundWaitsOn(state: WorldState): { names: string[]; computer: boolean } | null {
  const round = state.currentRoundId ? state.rounds[state.currentRoundId] : undefined;
  if (round?.status !== "running") return null;
  const on = (ids: string[], computer: boolean) => ({
    names: [...new Set(ids)].map((id) => state.towers[id]?.name ?? id),
    computer,
  });
  const busy = [
    ...round.roster.map((r) => ({ towerId: r.towerId, activity: state.agents[r.agentId]?.activity })),
    ...round.jury.map((j) => ({ towerId: j.towerId, activity: state.judges[j.judgeId]?.activity })),
    // Somebody whose request has been answered is at nothing: a judge that had handed in its last grade counted as busy, and
    // the round never said that it waited for the only AI left (2026-12-26).
  ].filter((x) => x.activity?.callId && state.calls[x.activity.callId]);
  if (busy.some((x) => x.activity?.state !== "waiting")) return null;
  // One that queues for this computer's own AI goes on as soon as the one before it is done, while the others wait: "waiting
  // for Ollama and NVIDIA, which may answer only a few times a minute" flashed up between two answers.
  const queues = busy.filter((x) => /\bGPU\b/.test(x.activity?.label ?? ""));
  if (queues.length > 0 && queues.length < busy.length) return null;
  if (busy.length > 0)
    return on(
      busy.map((x) => x.towerId),
      queues.length > 0,
    );
  // The outside judges work nowhere in the town, and a round can wait for them alone: read from what they are asked.
  const open = Object.values(state.calls).filter(
    (c) => c.roundId === round.id && (c.state === "queued" || c.state === "running"),
  );
  if (open.length === 0 || open.some((c) => c.state === "running")) return null;
  return on(
    open.flatMap((c) => c.towerId ?? []),
    open.every((c) => c.waitReason === "local_queue"),
  );
}

/** The AIs, by name, with a request out in the running round, an outside judge's among them: whom it is waiting for. */
export function stillAsked(state: WorldState): string[] {
  const asked = Object.values(state.calls).filter((c) => c.roundId === state.currentRoundId && c.towerId);
  return [...new Set(asked.map((c) => state.towers[c.towerId ?? ""]?.name ?? c.towerId ?? ""))];
}

/** How many rounds a run of rounds still has to play, the running one left out. Null when none is on. */
export function runAhead(state: WorldState): { rounds: number } | null {
  const { on, roundsLeft } = state.autoplay;
  if (!on) return null;
  const playing = state.rounds[state.currentRoundId ?? ""]?.status === "running";
  return { rounds: Math.max(0, (roundsLeft ?? 0) - (playing ? 1 : 0)) };
}

/** The line with no tower on it: the round that is running, or nothing. What shows once a tower's notice is closed. */
export function roundStatus(state: WorldState): TownStatus {
  const round = state.currentRoundId ? state.rounds[state.currentRoundId] : undefined;
  if (round?.status === "running") {
    return {
      kind: "round",
      roundNumber: round.number,
      step: round.step,
      stepNumber: Math.max(1, Math.min(round.stepCount, round.stepIndex)),
      stepCount: round.stepCount,
      practice:
        round.towers.length > 0 && round.towers.every((id) => state.towers[id]?.providerId === "mock"),
      paced: round.paced,
      // The run's own count holds the round being played, until it is asked to stop (then it is 0).
      roundsLeft: runAhead(state)?.rounds ?? null,
      stopping: state.autoplay.on && state.autoplay.roundsLeft === 0,
    };
  }
  return backgroundStatus(state);
}

/**
 * Work that goes on outside a round, which the town showed only as deliveries (decision 289: the
 * owner saw a pizza go to NVIDIA Tower and could not tell what it was for). A Grader lab run first,
 * then the evidence card's checks. A round, or a stopped tower, says more and wins the line.
 */
/**
 * The judge a lab run is working on now: the one whose call is in flight, else the one whose call
 * finished last, else the first. A lab call's id is `call:lab:<run>:<judge>:...`, or
 * `call:lab:<run>:canary:<judge>:...` for the canaries at the end.
 */
function labJudgeNow(state: WorldState, runId: string, judgeIds: readonly string[]): string | null {
  const prefix = `call:lab:${runId}:`;
  const judgeOf = (callId: string): string | null => {
    if (!callId.startsWith(prefix)) return null;
    const parts = callId.slice(prefix.length).split(":");
    const id = parts[0] === "canary" ? parts[1] : parts[0];
    return id !== undefined && judgeIds.includes(id) ? id : null;
  };
  for (const call of Object.values(state.calls)) {
    const id = judgeOf(call.callId);
    if (id) return id;
  }
  for (let i = state.recentCalls.length - 1; i >= 0; i--) {
    const id = judgeOf((state.recentCalls[i] as { callId: string }).callId);
    if (id) return id;
  }
  return null;
}

export function backgroundStatus(state: WorldState): TownStatus {
  const lab = state.lab.running;
  if (lab && lab.judges.length > 0) {
    const now = labJudgeNow(
      state,
      lab.runId,
      lab.judges.map((j) => j.id),
    );
    const index = Math.max(
      0,
      lab.judges.findIndex((j) => j.id === now),
    );
    const judge = lab.judges[index] as (typeof lab.judges)[number];
    return {
      kind: "lab",
      judge: judge.name,
      towerName: state.towers[judge.towerId]?.name ?? judge.towerId,
      place: index + 1,
      of: lab.judges.length,
    };
  }
  if (lab) return { kind: "lab_starting" };
  if (state.lab.job) return { kind: "lab_job", job: state.lab.job.job };
  if (state.evidenceRun) return { kind: "evidence", ideas: state.evidenceRun.ideaIds.length };
  return { kind: "none" };
}
