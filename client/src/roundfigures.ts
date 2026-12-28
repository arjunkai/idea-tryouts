import { IDEA_FOCUS_KEY, type WorldState, waitsItsTurn } from "@agent-city/shared";
import { connectedAis } from "./ais";
import { keepAnswer, lastAnswer } from "./answers";
import { api, type ConfigView, type EstimateView, failed, type RoundRequest } from "./api";
import { readKeptText } from "./components/unsaved";
import { readKeptBrief } from "./keptbrief";
import { writersNow } from "./pickedtowers";

/** What New round is set to, as far as its figures go. */
export interface RoundPlan {
  brief: string;
  isPrivate: boolean;
  /** The AIs that write. */
  selected: string[];
  /** The outside judges sit this one out. */
  outsideOff: boolean;
  connected: boolean;
}

export const roundRequest = (plan: RoundPlan): RoundRequest => ({
  brief: plan.brief.trim() || undefined,
  private: plan.isPrivate,
  towers: plan.selected,
  resting: [],
  ...(plan.outsideOff ? { settings: { heldout: false } } : {}),
});

/** A round goes on, or a run of them: nothing to work out until it is over. */
export const isBusy = (state: WorldState): boolean =>
  state.rounds[state.currentRoundId ?? ""]?.status === "running" || state.autoplay.on;

/** Picked, but closed right now: the round goes without them unless they reopen first. */
export const stoppedOf = (state: WorldState, selected: readonly string[]): string[] =>
  selected.filter((id) => {
    const tower = state.towers[id];
    return tower !== undefined && tower.status !== "open" && !waitsItsTurn(tower);
  });

/**
 * Everything the figures depend on: who works, what kind is picked, what is private, and whether anything is typed at all,
 * since an empty box takes the queue's first brief, which may be private and go to other towers than a typed one.
 */
export function figuresFor(state: WorldState, plan: RoundPlan): string {
  return JSON.stringify([
    plan.selected,
    plan.outsideOff,
    plan.isPrivate,
    plan.brief.trim() === "",
    state.briefQueue[0]?.private === true,
    state.settings[IDEA_FOCUS_KEY] ?? null,
    state.settings["round.settings"] ?? null,
    // Judges, models and limits, which another window may change.
    Object.entries(state.settings).filter(([key]) => /^(jury|tower)\./.test(key)),
    state.briefQueue[0]?.queueItemId ?? null,
    stoppedOf(state, plan.selected),
    // Read meanwhile, and no longer waited for: a plan that is nearly used up keeps Claude out of the round.
    [state.planUsage?.week?.usedPct ?? 0, state.planUsage?.session?.usedPct ?? 0],
    // Asked again when the app is back.
    plan.connected,
    plan.selected.reduce((n, id) => n + (state.towers[id]?.agentIds.length ?? 0), 0),
    state.roundOrder.length,
    isBusy(state),
  ]);
}

const PLACE = "figures";
/** The figures as they were last worked out, if they are of this very round. */
export function keptFigures(asksFor: string): EstimateView | null {
  const kept = lastAnswer<{ for: string; estimate: EstimateView }>(PLACE);
  return kept?.for === asksFor ? kept.estimate : null;
}
export const keepFigures = (asksFor: string, estimate: EstimateView): EstimateView =>
  keepAnswer(PLACE, { for: asksFor, estimate }).estimate;

/** New round as it would open now. */
export const planNow = (state: WorldState, config: ConfigView | null, connected: boolean): RoundPlan => {
  const { brief, private: isPrivate } = readKeptBrief();
  return {
    brief,
    isPrivate,
    selected: writersNow(state, connectedAis(state, config)),
    outsideOff: readKeptText("briefs.outside") === "off",
    connected,
  };
};

/** Works the figures out before the page is opened, so that they stand there with it. */
export async function warmFigures(state: WorldState, config: ConfigView | null): Promise<void> {
  const plan = planNow(state, config, true);
  if (isBusy(state) || plan.selected.length === 0) return;
  const asksFor = figuresFor(state, plan);
  if (keptFigures(asksFor)) return;
  const [estimate, usage] = await Promise.all([api.estimate(roundRequest(plan)), api.usage()]);
  if (!failed(estimate)) keepFigures(asksFor, estimate);
  if (!failed(usage)) keepAnswer("usage", usage);
}
