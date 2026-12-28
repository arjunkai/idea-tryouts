import { baselineBar, leftOut, stopCause } from "@agent-city/shared";
import type { App } from "../app";
import type { SideJudgeConfig } from "../config";
import { CloudProvider } from "../providers/cloud";

/**
 * Which side judges (evidence card, sanitiser, held-out) can work right now.
 *
 * Two hard rules live here:
 * - **Evidence-card stages never use a subscription or paid tower unless the
 *   user enables it for that stage.** The setting is
 *   `evidence.allowPaid.<stage>`; chunk 03 adds it to Settings, and until
 *   then it is off.
 * - Practice judges work only on practice ideas, real judges only on real ones.
 *
 * A cloud judge works only while its provider has a key and its tower isn't
 * stopped by a limit. Cloud judges sit on the held-out set and in stage C's
 * head-to-head order; none fills a checklist until the Grader lab has
 * measured it (docs/providers.md, rule 3).
 */

export type EvidenceStage = "sanitise" | "A" | "B" | "C" | "D" | "heldout" | "lab";

export function paidAllowed(app: App, stage: EvidenceStage): boolean {
  return app.store.state.settings[`evidence.allowPaid.${stage}`] === true;
}

/**
 * The stages a switch in Settings changes something for: those with a judge on a subscription or paid tower,
 * and the lab, which it lets use a cloud tower. Six of seven switches did nothing, since no such judge is
 * set up (2026-12-24).
 */
export function paidStages(config: App["config"]): EvidenceStage[] {
  const paid = (judges: readonly SideJudgeConfig[]): boolean =>
    judges.some((judge) => {
      const policy = config.towers.find((t) => t.id === judge.towerId)?.policy;
      return !judge.evalOnly && (policy === "subscription" || policy === "api");
    });
  return [
    ...(paid(config.evidenceJudges) ? (["sanitise", "A", "B", "D"] as const) : []),
    ...(paid(config.headToHeadJudges) ? (["C"] as const) : []),
    ...(paid(config.heldoutJudges) ? (["heldout"] as const) : []),
    "lab",
  ];
}

export function usableSideJudges(
  app: App,
  kind: "evidence" | "heldout" | "headToHead",
  league: "mock" | "real",
  stage: EvidenceStage,
  ollamaUp: boolean,
  /** Judges for the measures only that a measure names (decision 359): the lab's `--with`. */
  include: readonly string[] = [],
): SideJudgeConfig[] {
  const list =
    kind === "evidence"
      ? app.config.evidenceJudges
      : kind === "heldout"
        ? app.config.heldoutJudges
        : app.config.headToHeadJudges;
  return list.filter((judge) => {
    if (judge.league !== league) return false;
    // A judge for the measures only never grades in a round (decision 316); a measure may name one.
    if (judge.evalOnly && !(stage === "lab" && include.includes(judge.id))) return false;
    const provider = app.providers.get(judge.providerId);
    const tower = app.config.towers.find((t) => t.id === judge.towerId);
    if (!provider || !tower) return false;
    if (judge.providerId === "ollama" && !ollamaUp) return false;
    // An AI the owner left out is asked nothing. The lab alone may, where the owner names what it tests.
    if (stage !== "lab" && leftOut(app.store.state).has(judge.towerId)) return false;
    // No key, no judge.
    if (provider instanceof CloudProvider && !provider.configured) return false;
    // A cloud judge fills no checklist until the Grader lab has measured it (rule 3). The lab is where it
    // is measured (decision 269), when the owner turned the lab's stage on or named the judge: a run spent
    // a tower's whole free day while the page said its calls were local (2026-12-23).
    if (kind === "evidence" && provider instanceof CloudProvider)
      if (stage === "lab" ? !paidAllowed(app, stage) && !include.includes(judge.id) : !isMeasured(judge))
        return false;
    // Rules that don't depend on the tower's status come first, so a judge this stage can't use
    // never reopens its tower as a side effect of being listed.
    if (app.env.realProvidersOff && !provider.local) return false;
    if ((tower.policy === "subscription" || tower.policy === "api") && !paidAllowed(app, stage)) return false;
    // A limit whose reset time has passed lifts here, so the tower's sign is current.
    app.gate.isPaused(judge.towerId);
    // A passing fault (an outage, one bad answer) closed the tower: give it another look now.
    // Nothing else reopens a tower that only judges, and its judges would stay out for good.
    // A recorded usage limit is left alone: it lifts at its own reset time, above.
    const before = app.store.state.towers[judge.towerId];
    if (provider instanceof CloudProvider && before?.status === "maintenance" && !before.limitHit) {
      // A model that was retired is no passing fault: its sign stays, and a judge on another model still sits.
      if (stopCause(before) === "model") return !(before.statusReason ?? "").includes(judge.model);
      app.gate.reopen(judge.towerId);
    }
    // A tower that is stopped (a limit, a power cut) does no side work either.
    const status = app.store.state.towers[judge.towerId]?.status;
    if (status !== undefined && status !== "open") return false;
    return true;
  });
}

/**
 * The real judges that grade something in this town, for the lab's list: not the ones kept for the
 * measures, not a cloud judge with no key, not an unmeasured one for the checklist.
 */
export function judgesInUse(app: App): string[] {
  const has = (j: SideJudgeConfig): boolean => {
    const provider = app.providers.get(j.providerId);
    return (
      j.league === "real" &&
      !j.evalOnly &&
      provider !== undefined &&
      (!(provider instanceof CloudProvider) || provider.configured)
    );
  };
  const { evidenceJudges, headToHeadJudges } = app.config;
  return [
    ...evidenceJudges.filter(
      (j) => has(j) && (!(app.providers.get(j.providerId) instanceof CloudProvider) || isMeasured(j)),
    ),
    ...headToHeadJudges.filter(has),
  ].map((j) => j.id);
}

/** Whether Ollama answers and has its models. */
export async function ollamaIsUp(app: App): Promise<boolean> {
  return (await app.providers.get("ollama")?.health())?.ok === true;
}

/** Whether Ollama may help with what isn't its own round: checks, matching, tidying. Never one that was left out. */
export async function ollamaHelps(app: App): Promise<boolean> {
  return !leftOut(app.store.state).has("ollama") && (await ollamaIsUp(app));
}

/**
 * Measured, and passed: 200 test items or more, and the interval's low end above the better of
 * chance and the baseline, as the Grader lab holds every judge (decision 322). A judge measured
 * and found no better than chance is not "measured" for filling a checklist or showing a rank.
 */
export function isMeasured(judge: SideJudgeConfig): boolean {
  const m = judge.measurement;
  return m !== undefined && m.items >= 200 && m.low > baselineBar(m.baselineAuc ?? null);
}
