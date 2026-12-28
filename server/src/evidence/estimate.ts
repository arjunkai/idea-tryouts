import type { App } from "../app";

/** The evidence job a round would start, from the town's own recent jobs (decision 107). */
export interface EvidenceJobEstimate {
  calls: number;
  minutes: number;
  /** How many past jobs the figures come from. */
  basedOn: number;
}

/** Jobs looked back over: recent enough to reflect today's judges and models. */
const LOOK_BACK = 5;

/**
 * Calls and minutes per idea over the last few round jobs (stages A and B) of the same league,
 * times the ideas the round would draft. Null until one has finished. A job the server cut
 * short (it carries a note), one with no ideas, and a re-run of ideas already checked are left out. The full panel's own job (stage F)
 * runs between rounds and is not counted: the round doesn't wait for it.
 */
export function estimateEvidenceJob(
  app: App,
  league: "mock" | "real",
  ideas: number,
): EvidenceJobEstimate | null {
  if (ideas <= 0) return null;
  const { state } = app.store;
  const jobs: Array<{ ms: number; calls: number; ideas: number }> = [];
  let open: { ts: number; ideaIds: string[]; mock: boolean } | null = null;
  // Ideas checked before: a job that checks one again is a re-run from an idea's card, not a round's.
  const checked = new Set<string>();
  for (const event of app.store.ofTypes(["evidence.run_started", "evidence.run_finished"])) {
    if (event.type === "evidence.run_started") {
      const stages = event.payload.stages;
      const { ideaIds } = event.payload;
      const cards = stages.length === 2 && stages.includes("A") && stages.includes("B");
      const roundJob = cards && ideaIds.every((id) => !checked.has(id));
      if (cards) for (const id of ideaIds) checked.add(id);
      const first = state.ideas[ideaIds[0] ?? ""];
      open = roundJob && first ? { ts: event.ts, ideaIds, mock: first.mock } : null;
    } else if (event.type === "evidence.run_finished") {
      if (open && !event.payload.note && open.ideaIds.length > 0 && open.mock === (league === "mock"))
        jobs.push({
          ms: Math.max(0, event.ts - open.ts),
          calls: event.payload.calls,
          ideas: open.ideaIds.length,
        });
      open = null;
    }
  }
  const recent = jobs.slice(-LOOK_BACK);
  if (recent.length === 0) return null;
  const perIdea = (pick: (j: (typeof recent)[number]) => number): number =>
    recent.reduce((s, j) => s + pick(j), 0) / recent.reduce((s, j) => s + j.ideas, 0);
  return {
    calls: Math.round(perIdea((j) => j.calls) * ideas),
    minutes: (perIdea((j) => j.ms) * ideas) / 60_000,
    basedOn: recent.length,
  };
}
