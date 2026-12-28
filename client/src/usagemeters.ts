import type { Limits } from "./api";
import { S } from "./strings";

/** One meter on a tower's card: what is counted, how much is used, and the limit, if one is set. */
export interface UsageMeter {
  label: string;
  /** The same in two words, for a line that holds nothing else: "requests today". */
  short: string;
  /** Which of its limits it is measured against. */
  key: keyof Limits;
  used: number;
  limit: number | undefined;
  /** How the numbers read: calls and tokens as counts, dollars with cents. */
  unit: "count" | "usd";
}

interface Window {
  calls: number;
  tokens: number;
  costUsd: number;
}

/**
 * The meters a tower's card shows: one for each limit the gate enforces on it, so the card never
 * says "no limit set" beside a limit that exists (decisions 303, 304). Calls, tokens and dollars by
 * round, hour, day and week; a tower whose day is counted per model (Groq, Gemini) gets one day
 * meter per model, as the gate counts it. With no limit set, the round, hour and week are counted.
 */
export function usageMeters(view: {
  round: Window;
  hour: Window;
  day: Window;
  week: Window;
  dayByModel?: Array<{ model: string; calls: number; tokens: number }> | null;
  limits: Limits;
}): UsageMeter[] {
  const l = view.limits;
  const meter =
    (unit: UsageMeter["unit"]) =>
    (label: string, used: number, key: keyof Limits, short: string): UsageMeter => ({
      label,
      short,
      key,
      used,
      limit: l[key],
      unit,
    });
  const count = meter("count");
  const usd = meter("usd");
  const perDay: UsageMeter[] = [];
  if (view.dayByModel && view.dayByModel.length > 0) {
    for (const m of view.dayByModel) {
      perDay.push(count(S.labels.lastDayModel(m.model), m.calls, "requestsPerDay", S.body.shortRequests));
      if (l.tokensPerDay !== undefined)
        perDay.push(
          count(S.labels.lastDayModelTokens(m.model), m.tokens, "tokensPerDay", S.body.shortTokensDay),
        );
    }
  } else {
    perDay.push(count(S.labels.lastDay, view.day.calls, "requestsPerDay", S.body.shortRequests));
    if (l.tokensPerDay !== undefined)
      perDay.push(count(S.labels.lastDayTokens, view.day.tokens, "tokensPerDay", S.body.shortTokensDay));
  }
  const all: UsageMeter[] = [
    count(S.labels.thisRound, view.round.calls, "callsPerRound", S.body.shortCallsRound),
    count(S.labels.thisRoundTokens, view.round.tokens, "tokensPerRound", S.body.shortTokensRound),
    usd(S.labels.thisRoundUsd, view.round.costUsd, "usdPerRound", S.body.shortRound),
    count(S.labels.thisHour, view.hour.calls, "callsPerHour", S.body.shortCallsHour),
    ...perDay,
    usd(S.labels.lastDayUsd, view.day.costUsd, "usdPerDay", S.body.shortDay),
    count(S.labels.thisWeek, view.week.calls, "callsPerWeek", S.body.shortCallsWeek),
  ];
  const set = all.filter((m) => m.limit !== undefined);
  if (set.length > 0) return set;
  return [all[0], all[3], all.at(-1)].filter((m): m is UsageMeter => m !== undefined);
}

/** What a round would ask of an AI, and what it may still be asked. */
export interface Shortfall {
  /** Requests it has left today, where that is what runs out; null where it is another of its limits. */
  left: number | null;
  needs: number;
  /** Not even a whole day is enough for one round: so it is every time, and nothing to be done about. */
  always: boolean;
}

/**
 * Whether an AI would stop part-way through `rounds` rounds that each ask `asks` of it. A round with six requests left of a
 * day began without a word, wrote nothing and used the day up (2026-12-26). Where a day is counted for each model, an AI
 * goes on with its next one, so all of them count.
 */
export function fallsShort(
  view: {
    day: Window;
    week: Window;
    dayByModel?: Array<{ model: string; calls: number; tokens: number }> | null;
    limits: Limits;
  },
  asks: { calls: number; tokens: number },
  rounds: number,
): Shortfall | null {
  const { limits } = view;
  const needs = asks.calls * rounds;
  const today = view.dayByModel?.length ? view.dayByModel : [view.day];
  const left = (limit: number | undefined, of: "calls" | "tokens"): number =>
    limit === undefined
      ? Number.POSITIVE_INFINITY
      : today.reduce((sum, m) => sum + Math.max(0, limit - m[of]), 0);
  const day = (limit: number | undefined): number => (limit ?? Number.POSITIVE_INFINITY) * today.length;
  const requests = left(limits.requestsPerDay, "calls");
  if (needs > requests) return { left: requests, needs, always: asks.calls > day(limits.requestsPerDay) };
  if (
    asks.calls > (limits.callsPerRound ?? Number.POSITIVE_INFINITY) ||
    needs > (limits.callsPerWeek ?? Number.POSITIVE_INFINITY) - view.week.calls
  )
    return { left: null, needs, always: false };
  return asks.tokens * rounds > left(limits.tokensPerDay, "tokens")
    ? { left: null, needs, always: asks.tokens > day(limits.tokensPerDay) }
    : null;
}

/** The limit an AI stands closest to; before it has used any, the first that is set. */
export function nearestLimit(meters: readonly UsageMeter[]): UsageMeter | null {
  const share = (m: UsageMeter): number => (m.limit ? m.used / m.limit : 0);
  const most = meters.reduce<UsageMeter | null>((a, m) => (share(m) > (a ? share(a) : 0) ? m : a), null);
  return most ?? meters.find((m) => m.limit !== undefined) ?? null;
}

/** A limit as the pages name it: over its figure, after the count, and in the field that changes it. */
export const LIMIT_WORDS: Readonly<
  Partial<Record<keyof Limits, { head: string; per: string; name: string }>>
> = {
  requestsPerDay: { head: S.labels.usedToday, per: S.body.perDay, name: S.labels.limitDay },
  callsPerRound: { head: S.labels.usedRound, per: S.body.perRound, name: S.labels.limitRound },
  callsPerHour: { head: S.labels.usedHour, per: S.body.perHour, name: S.labels.limitHour },
  callsPerWeek: { head: S.labels.usedWeek, per: S.body.perWeek, name: S.labels.limitWeek },
  tokensPerDay: { head: S.labels.usedToday, per: S.body.perTokensDay, name: S.labels.limitTokensDay },
  tokensPerRound: { head: S.labels.usedRound, per: S.body.perTokensRound, name: S.labels.limitTokensRound },
  usdPerDay: { head: S.labels.usedToday, per: S.body.perDay, name: S.labels.limitUsdDay },
  usdPerRound: { head: S.labels.usedRound, per: S.body.perRound, name: S.labels.limitUsdRound },
};
