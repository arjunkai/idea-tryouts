import { stopCause, type TowerState, type WorldState, waitsItsTurn } from "@agent-city/shared";
import type { ReactNode } from "react";
import { isStopped, keepsFailing } from "../ais";
import { api, type ConfigView, failed } from "../api";
import { formatBackTime } from "../format";
import { type LastStop, lastStop } from "../laststop";
import { plainStop } from "../plainstop";
import { S } from "../strings";
import { testSays, towerFix } from "./fix";
import { say } from "./said";

/** How an AI is doing, in a few words, and what helps. Usage, Settings and its building in the town say the same. */
export interface AiState {
  /** "Key refused", "Waiting a moment, 40 s"; null while there is nothing to say. */
  word: string | null;
  /** Something is wrong that doesn't mend itself in a moment. */
  trouble: boolean;
  /** One sentence on what helps, with the way to it; null where nothing is needed. */
  help: ReactNode;
  /** When it goes on by itself: "7:00 PM". */
  until: string | null;
  stop: LastStop | null;
}

/** Where an AI is set up: its key, its model, its limits. */
export function settingsOf(tower: TowerState, config: ConfigView | null, what?: "models"): string {
  if (what) return `#/settings/models-${tower.id}`;
  const cloud = config?.cloud.find((c) => c.towerId === tower.id);
  return `#/settings/${cloud ? `cloud-${cloud.id}` : `tower-${tower.id}`}`;
}

/** What an AI costs, in a few words. */
export const costsOf = (policy: TowerState["policy"]): string =>
  policy === "local"
    ? S.body.costsLocal
    : policy === "subscription"
      ? S.body.costsPlan
      : policy === "api"
        ? S.body.costsPaid
        : policy === "mock"
          ? S.body.pretend
          : S.body.costsFree;

/** What an AI is, in a sentence, for whoever has never heard of it. */
export const aboutAi = (tower: Pick<TowerState, "policy">, card: string | null = null): string =>
  tower.policy === "local"
    ? S.body.aboutLocal(card)
    : tower.policy === "subscription"
      ? S.body.aboutPlan
      : tower.policy === "api"
        ? S.body.aboutPaid
        : tower.policy === "mock"
          ? S.body.aboutMock
          : S.body.aboutFree;

const FAILS: Readonly<Record<string, string>> = {
  [S.body.whyRate]: S.body.helpRate,
  [S.body.whyForm]: S.body.helpForm,
  [S.body.whyLarge]: S.body.helpLarge,
};

const tryIt = async (tower: TowerState, reopen: boolean): Promise<void> => {
  if (reopen) {
    const opened = await api.reopenTower(tower.id);
    if (failed(opened)) say(S.body.notReopened(opened.reason));
    return;
  }
  const health = await api.testTower(tower.id);
  say(failed(health) ? S.body.testFailed(health.reason) : testSays(health));
};

/** The one sentence that helps a stopped AI, by what stopped it. */
function fixOf(tower: TowerState, config: ConfigView | null): ReactNode {
  const link = (text: string, href: string): ReactNode => (
    <a className="link" href={href}>
      {text}
    </a>
  );
  const press = (text: string, reopen: boolean): ReactNode => (
    <button type="button" className="link" onClick={() => void tryIt(tower, reopen)}>
      {text}
    </button>
  );
  if (stopCause(tower) === "build") return S.body.helpBuild;
  // Claude has two ways to pay (629): each of these is mended by picking the other one.
  if (tower.providerId === "claude-cli" && tower.policy !== "api") {
    const why = plainStop(tower.statusReason ?? "");
    if (why === S.body.whyExtra || why === S.body.whyNoPlan)
      return (
        <>
          {why === S.body.whyExtra ? S.body.helpExtra : S.body.helpNoPlan}{" "}
          {link(S.body.helpPay, settingsOf(tower, config, "models"))}.
        </>
      );
  }
  const fix = towerFix(tower, config?.cloud ?? []);
  switch (fix?.kind) {
    case "retry-ollama":
      return (
        <>
          {S.body.helpOff} {press(S.buttons.tryAgain, true)}
        </>
      );
    case "connect-claude":
      return (
        <>
          {S.body.helpSignIn} {link(S.body.helpShow, settingsOf(tower, config))}
        </>
      );
    case "key":
      return (
        <>
          {S.body.helpKey} {link(S.body.helpKeyNew, settingsOf(tower, config))}.
        </>
      );
    case "models":
      return <>{link(S.body.helpModel, settingsOf(tower, config, "models"))}.</>;
    case "reopen":
      return stopCause(tower) === "credit" ? (
        <>
          {S.body.helpCredit} {press(S.body.helpCreditOpen, true)}.
        </>
      ) : (
        press(S.buttons.openItAgain, true)
      );
    case "limit":
      return S.body.helpOwnLimit;
    case "test":
      return (
        <>
          {S.body.helpLater} {press(S.buttons.tryAgain, false)}
        </>
      );
    default:
      // A used-up plan of Claude's was told as "Its free requests for today are used up".
      return plainStop(tower.statusReason ?? "") === S.body.whyPlan ? S.body.helpPlan : S.body.helpDay;
  }
}

/** The state of an AI at this moment. `out`: the owner has left it out of rounds. */
export function aiState(
  state: WorldState,
  tower: TowerState,
  config: ConfigView | null,
  out: boolean,
  now: number,
): AiState {
  const stop = lastStop(state, tower);
  const until = tower.backAt && tower.backAt > now ? formatBackTime(tower.backAt, now) : null;
  if (out) return { word: S.labels.leftOut, trouble: false, help: S.body.helpOut, until: null, stop };
  if (waitsItsTurn(tower)) {
    const left = Math.max(1, Math.round(((tower.backAt ?? now) - now) / 1000));
    return {
      word: left < 100 ? S.body.waitsFor(left) : S.body.whyWaits,
      trouble: false,
      help: null,
      until: left < 100 ? null : until,
      stop,
    };
  }
  if (isStopped(tower))
    return {
      word: stop?.why ?? null,
      // One that goes on by itself at a time it says is no trouble: its limit did what it is for.
      trouble: until === null,
      help: fixOf(tower, config),
      until,
      stop,
    };
  if (keepsFailing(state, tower.id))
    return {
      word: stop?.why ?? S.body.keepsFailing,
      trouble: true,
      help: FAILS[stop?.why ?? ""] ?? S.body.helpLater,
      until: null,
      stop,
    };
  return { word: null, trouble: false, help: null, until: null, stop };
}
