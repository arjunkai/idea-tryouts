import {
  allowsPrivate,
  HEAD_TO_HEAD_PAIR_VERSION,
  HEAD_TO_HEAD_VERSION,
  type HeadToHeadField,
  headToHeadField,
  type IdeaFields,
  type IdeaState,
  ideasField,
  type JudgedPair,
  type NotRunReason,
  pairBudget,
  pairKey,
  pickHeadToHeadJudges,
  resolveBothOrders,
  scoreTournament,
  streamFor,
  swissPairs,
  toPairResult,
} from "@agent-city/shared";
import type { App } from "../app";
import type { SideJudgeConfig } from "../config";
import { effectiveDataUse } from "../privacy";
import { HeadToHeadOutput } from "../tasks";
import { isMeasured, usableSideJudges } from "./judges";
import { EVIDENCE_PROMPT_VERSIONS, headToHeadPrompt } from "./prompts";
import { type EvidenceContext, judgePayload } from "./run";

/**
 * Stage C of the evidence card: the head-to-head tournament.
 *
 * It runs when the user asks from the Decide page, with the estimate shown
 * first; a season's end only offers it. The judges are the one or two best
 * measured ones from families other than every author's. Until the Grader lab
 * has measured any, the first eligible cloud judge in the order kept in
 * `config/judges.json` is used, else the local pair. Never a subscription or
 * paid tower unless the user enabled that for stage C.
 */

export interface HeadToHeadPlan {
  /** Whether a tournament can run now. Not `ok`: the page took a plan that can't run for a failed request. */
  canRun: boolean;
  /** Plain words for the page when it can't. */
  reason: string | null;
  notRun: NotRunReason | null;
  field: HeadToHeadField | null;
  judges: SideJudgeConfig[];
  measured: boolean;
  /** Pairs that will be asked, and the pairs a full round-robin would ask. */
  pairs: number;
  possiblePairs: number;
  /** Model calls: each pair is asked in both orders by every judge. */
  calls: number;
}

/** The author's model family, as recorded on the round that produced the idea. */
function authorFamily(app: App, idea: IdeaState): string {
  const state = app.store.state;
  return (
    state.rounds[idea.roundId]?.roster.find((r) => r.agentId === idea.agentId)?.family ??
    state.towers[idea.towerId]?.family ??
    "other"
  );
}

/** What is compared: a round's ideas, the ones named, or with neither of those saved last. */
export interface HeadToHeadOf {
  roundId?: string | undefined;
  ideaIds?: readonly string[] | undefined;
}

/**
 * Work out who would be compared, by whom, and at what cost. Makes no model call. With a round
 * named, that round's ideas (decision 273); else the shortlist, or the top of a brief's pool.
 */
export function planHeadToHead(
  app: App,
  ollamaUp: boolean,
  { roundId, ideaIds }: HeadToHeadOf = {},
): HeadToHeadPlan {
  const state = app.store.state;
  const field = ideaIds
    ? ideasField(
        state,
        ideaIds.map((id) => ({ id })),
      )
    : headToHeadField(state, roundId);
  const none = (reason: string, notRun: NotRunReason | null): HeadToHeadPlan => ({
    canRun: false,
    reason,
    notRun,
    field,
    judges: [],
    measured: false,
    pairs: 0,
    possiblePairs: 0,
    calls: 0,
  });
  if (!field) {
    return none(
      roundId !== undefined
        ? "Head-to-head needs a finished round with two ideas or more to compare."
        : "Head-to-head needs two ideas to compare. Shortlist two, or play a round so a brief has ideas with checklists.",
      null,
    );
  }
  const n = field.ideas.length;
  const possiblePairs = (n * (n - 1)) / 2;
  const anyPrivate = field.ideas.some((i) => state.rounds[i.roundId]?.private === true);
  const free = usableSideJudges(app, "headToHead", field.practice ? "mock" : "real", "C", ollamaUp);
  const usable = free.filter((judge) => {
    if (!anyPrivate) return true;
    // An idea from a private brief goes only to local towers and towers that don't train on it.
    const tower = app.config.towers.find((t) => t.id === judge.towerId);
    return tower ? allowsPrivate(effectiveDataUse(state, tower)) : false;
  });
  const families = [...new Set(field.ideas.map((i) => authorFamily(app, i)))];
  const picked = pickHeadToHeadJudges(
    usable.map((judge) => ({
      id: judge.id,
      family: judge.family,
      local: app.providers.get(judge.providerId)?.local === true,
      auc: isMeasured(judge) ? (judge.measurement?.auc ?? null) : null,
      judge,
    })),
    families,
  );
  if (picked.judges.length === 0) {
    // Say which: no judge at all, or none that may see a private brief, as the checks do (decision 327).
    const heldBack = free.some((judge) => !usable.includes(judge) && !families.includes(judge.family));
    return {
      ...none(
        heldBack
          ? "Not run: one of these ideas is from a private brief, and the judges that are free may train on what they're sent."
          : "Not run: no judge from another model family is free. A head-to-head judge may not share a model family with any idea's author.",
        heldBack ? "private_no_local_judge" : "no_independent_judge",
      ),
      possiblePairs,
    };
  }
  const pairs = pairBudget(n);
  return {
    canRun: true,
    reason: null,
    notRun: null,
    field,
    judges: picked.judges.map((p) => p.judge),
    measured: picked.measured,
    pairs,
    possiblePairs,
    calls: pairs * 2 * picked.judges.length,
  };
}

/** Run the tournament a plan describes and record it as one event. */
export async function runHeadToHead(ctx: EvidenceContext, plan: HeadToHeadPlan): Promise<void> {
  const { app } = ctx;
  const field = plan.field;
  if (!field) return;
  const tournamentId = `h2h-${ctx.jobId}`;
  const ideaIds = field.ideas.map((i) => i.id);
  const base = {
    tournamentId,
    ideaIds,
    source: field.source,
    judges: plan.judges.map(judgePayload),
    measured: plan.measured,
    possiblePairs: plan.possiblePairs,
    practice: field.practice,
    profile: app.grading.name,
    version: HEAD_TO_HEAD_VERSION,
  };
  if (!plan.canRun) {
    ctx.emit({
      type: "evidence.headtohead_scored",
      payload: {
        ...base,
        status: "not_run",
        reason: plan.notRun ?? "not_run",
        pairs: [],
        results: [],
        calls: 0,
      },
    });
    return;
  }

  // Start from the screening order, best first, so the first pairs asked are neighbours; a round's
  // ideas start in the order drafted, as the page says, so no grade decides who meets whom first.
  const order =
    field.source === "round"
      ? field.ideas.slice()
      : field.ideas
          .slice()
          .sort(
            (a, b) =>
              (b.evidence.checklist?.screening ?? -1) - (a.evidence.checklist?.screening ?? -1) ||
              a.id.localeCompare(b.id),
          );
  const ids = order.map((i) => i.id);
  const neutralOf = new Map(order.map((i) => [i.id, i.neutral as IdeaFields]));
  const asked = new Set<string>();
  const judged: JudgedPair[] = [];
  let calls = 0;

  const ask = async (judge: SideJudgeConfig, first: string, second: string): Promise<"A" | "B" | null> => {
    const a = neutralOf.get(first) as IdeaFields;
    const b = neutralOf.get(second) as IdeaFields;
    const prompt = headToHeadPrompt(a, b);
    calls += 1;
    const result = await ctx.call({
      towerId: judge.towerId,
      actorId: judge.id,
      providerId: judge.providerId,
      model: judge.model,
      purpose: "head_to_head",
      template: EVIDENCE_PROMPT_VERSIONS.head_to_head,
      system: prompt.system,
      prompt: prompt.prompt,
      schema: HeadToHeadOutput,
      input: { kind: "head_to_head", judgeId: judge.id, a, b },
      // The two ideas' texts are in the prompt, so a rerun on an unchanged shortlist costs nothing.
      // Keyed on the question's version, not the schedule's: a pair asked under head-to-head@1 is reused.
      cacheKey: [judge.id, HEAD_TO_HEAD_PAIR_VERSION],
      temperature: 0,
      callId: `call:h2h:${tournamentId}:${first}:${second}:${judge.id}`,
    });
    return result.ok ? result.data.choice : null;
  };

  // Swiss rounds (decision 273): each round pairs every idea once, by the standing so far.
  const budget = plan.pairs;
  while (asked.size < budget) {
    const pairs = swissPairs(ids, asked, judged.map(toPairResult)).slice(0, budget - asked.size);
    if (pairs.length === 0) break;
    for (const [a, b] of pairs) asked.add(pairKey(a, b));
    const answers = await Promise.all(
      pairs.flatMap(([a, b]) =>
        plan.judges.map(async (judge): Promise<JudgedPair | null> => {
          // Both orders. A judge that picks by position contradicts itself, and the pair is a tie.
          const [forward, swapped] = await Promise.all([ask(judge, a, b), ask(judge, b, a)]);
          if (forward === null || swapped === null) return null;
          const { winner, flipped } = resolveBothOrders(forward, swapped);
          return {
            a,
            b,
            judgeId: judge.id,
            winner: winner === "first" ? "a" : winner === "second" ? "b" : "tie",
            flipped,
          };
        }),
      ),
    );
    const got = answers.filter((x): x is JudgedPair => x !== null);
    judged.push(...got);
    // A judge that has stopped answering (a limit, an outage) ends the tournament with what it has.
    if (got.length === 0) break;
  }

  // Stopped by the owner: record nothing, so the last complete tournament stands (decision 332).
  if (ctx.stopped()) return;
  if (judged.length === 0) {
    ctx.emit({
      type: "evidence.headtohead_scored",
      payload: { ...base, status: "not_run", reason: "stopped", pairs: [], results: [], calls },
    });
    return;
  }
  const rng = streamFor(app.store.state.world?.seed ?? "agent-city", tournamentId, "head-to-head");
  const results = scoreTournament(
    ids,
    judged,
    rng,
    Math.min(app.grading.bootstrap, 300),
    app.grading.rankInterval,
  );
  ctx.emit({
    type: "evidence.headtohead_scored",
    payload: { ...base, status: "run", reason: null, pairs: judged, results, calls },
  });
}
