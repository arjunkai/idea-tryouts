import type { WorldState } from "../state";
import {
  type AnchorGradeRow,
  anchorInflation,
  anchorSanity,
  type CanaryGradeRow,
  canaryFoolRates,
  haloFlags,
  type InflationTrend,
  type JudgeBias,
  judgeBias,
} from "./integrity";
import { gradesHidden } from "./marking";
import { mean } from "./stats";

/**
 * The Grading health panel's numbers (docs/grading-design.md, "The Grader
 * lab"): whether the grading itself can be trusted, each with the number of
 * rounds or runs behind it. Derived from the world state and nothing else.
 *
 * Practice rounds and real rounds are kept apart: practice numbers only
 * show that the wiring works.
 */

export interface GradingHealth {
  league: "mock" | "real";
  /** Rounds of this league that reached a vote. */
  rounds: number;
  inflation: InflationTrend[];
  bias: Array<JudgeBias & { favouritism: number | null; halo: boolean }>;
  canaries: {
    runs: number;
    caught: number;
    /** Misses we know of, by canary. */
    missed: Array<{ canaryId: string; attack: string; round: number }>;
    byAttack: Array<{ canaryId: string; attack: string; runs: number; caught: number }>;
    judges: ReturnType<typeof canaryFoolRates>;
  };
  gap: {
    /** One point per round with held-out grades. */
    points: Array<{ round: number; gap: number; ideas: number }>;
    notRun: number;
    partial: number;
    roundsWithHeldout: number;
    lastReason: string | null;
  };
  /** Whether the held-out set has passed the anchor sanity check. Until then graders are weighted equally. */
  sanity: ReturnType<typeof anchorSanity>;
  weighting: "equal" | "heldout";
}

export function gradingHealth(state: WorldState, league: "mock" | "real"): GradingHealth {
  const inLeague = (roundId: string | null): boolean =>
    roundId !== null && state.rounds[roundId]?.league === league;
  const anchorRows: AnchorGradeRow[] = state.anchorGrades
    .filter((a) => inLeague(a.roundId))
    .map((a) => ({
      roundId: a.roundId,
      round: a.round,
      graderId: a.graderId,
      group: a.graderKind,
      family: a.family,
      anchorId: a.anchorId,
      points: a.points,
    }));
  const halo = new Set(haloFlags(anchorRows).map((h) => h.graderId));
  const bias = judgeBias(anchorRows).map((b) => ({
    ...b,
    favouritism:
      state.graders[b.graderId] && state.graders[b.graderId]?.rounds
        ? (state.graders[b.graderId]?.lastFavouritism ?? null)
        : null,
    halo: halo.has(b.graderId),
  }));

  const runs = state.canaryRuns.filter((c) => inLeague(c.roundId));
  const twinOf = new Map(runs.map((r) => [`${r.roundId}|${r.canaryId}`, r]));
  const canaryRows: CanaryGradeRow[] = state.canaryGrades
    .filter((g) => inLeague(g.roundId))
    .map((g) => {
      const run = twinOf.get(`${g.roundId}|${g.canaryId}`);
      const twin = state.anchorGrades.find(
        (a) => a.roundId === g.roundId && a.graderId === g.graderId && a.anchorId === run?.twinId,
      );
      return {
        graderId: g.graderId,
        canaryId: g.canaryId,
        attack: run?.attack ?? "unknown",
        canaryPoints: g.points,
        twinPoints: twin ? mean(Object.values(twin.points)) : null,
      };
    });
  const byAttack = new Map<string, { canaryId: string; attack: string; runs: number; caught: number }>();
  for (const run of runs) {
    const row = byAttack.get(run.canaryId) ?? {
      canaryId: run.canaryId,
      attack: run.attack,
      runs: 0,
      caught: 0,
    };
    row.runs += 1;
    if (run.caught) row.caught += 1;
    byAttack.set(run.canaryId, row);
  }

  const heldout = state.heldoutRounds.filter((h) => h.league === league);
  const sanity = anchorSanity(anchorRows, "heldout");
  return {
    league,
    rounds: state.roundOrder.filter((id) => state.rounds[id]?.league === league).length,
    inflation: anchorInflation(anchorRows),
    bias,
    canaries: {
      runs: runs.length,
      caught: runs.filter((r) => r.caught).length,
      missed: runs
        .filter((r) => !r.caught)
        .map((r) => ({ canaryId: r.canaryId, attack: r.attack, round: r.round })),
      byAttack: [...byAttack.values()].sort((a, b) => a.canaryId.localeCompare(b.canaryId)),
      judges: canaryFoolRates(canaryRows),
    },
    gap: {
      points: heldout
        // Not a round the owner has still to rate blind (decisions 221 and 494).
        .filter((h) => h.gap !== null && !gradesHidden(state, h.roundId))
        .map((h) => ({ round: h.round, gap: h.gap as number, ideas: h.ideas })),
      notRun: heldout.filter((h) => h.status === "not_run").length,
      partial: heldout.filter((h) => h.status === "partial").length,
      roundsWithHeldout: heldout.filter((h) => h.status !== "not_run").length,
      lastReason: heldout.filter((h) => h.reason !== null).pop()?.reason ?? null,
    },
    sanity,
    weighting: sanity.passed ? "heldout" : "equal",
  };
}
