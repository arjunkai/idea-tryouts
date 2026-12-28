import type { TowerState } from "../state";

/**
 * What stopped a tower, where the answer changes what can be done about it. A sign is put up from several
 * places (a call, a round's plan, Test connection), and not all of them leave a limit on record, so the
 * sign's own words are read as well. Each of these had a button that could only say no (2026-12-23):
 *
 * - `credit`: the service says the account is empty. No limit here holds it, and nobody hears of the credit
 *   added, so only the owner can open it.
 * - `untimed`: a service's own limit that came without a time to end at: the same.
 * - `build`: the build's own test allowance, or real services switched off for this run. No page changes it.
 * - `model`: the service no longer has the model its people run on. Another one is picked in Settings.
 * - `limit`: one of the app's own limits, changed on Usage.
 */
export type StopCause = "credit" | "untimed" | "build" | "model" | "limit";

/** What an AI says while it waits out its own limit. The service refused nothing, and it goes on by itself (8). */
export const OWN_WAIT = "To stay under its own limit. It goes on by itself.";
export const waitsItsTurn = (tower: Pick<TowerState, "status" | "statusReason">): boolean =>
  tower.status === "short_staffed" && tower.statusReason === OWN_WAIT;

/**
 * Which stop it is, told apart as far as one short sentence can: a message in the town is one line, and
 * the reason in full stands in the tower's panel (decision 554).
 */
export type StopKind =
  | "program"
  | "unreachable"
  | "login"
  | "key"
  | "keyRefused"
  | "credit"
  | "build"
  | "limit"
  | "model"
  | "error"
  | "resting"
  | "week";

export function stopKind(
  tower: Pick<TowerState, "status" | "statusReason" | "backAt" | "limitHit" | "providerId" | "policy">,
): StopKind {
  const why = tower.statusReason ?? "";
  const cause = stopCause(tower);
  if (cause === "credit" || cause === "build" || cause === "model" || cause === "limit") return cause;
  switch (tower.status) {
    case "power_cut":
      return tower.providerId === "ollama" ? "program" : "unreachable";
    case "for_lease":
      // Claude on the person's own key wants the key, as every other AI with one does (629).
      if (tower.providerId === "claude-cli" && tower.policy !== "api") return "login";
      return /\brefused (?:the|this) key\b/.test(why) ? "keyRefused" : "key";
    case "closed_week":
      return "week";
    case "on_break":
    case "short_staffed":
      return "resting";
    default:
      return /^Couldn't reach /.test(why) ? "unreachable" : "error";
  }
}

const BUILD_WORDS =
  /^The build's (test allowance|count of calls)[ ,]|never used from the app|switched off for this run/;
const MODEL_WORDS = / no longer lists | doesn't have .+ for this key|doesn't know the model /;

export function stopCause(
  tower: Pick<TowerState, "status" | "statusReason" | "backAt" | "limitHit">,
): StopCause | null {
  const why = tower.statusReason ?? "";
  switch (tower.status) {
    case "budget_frozen":
      if (tower.limitHit?.kind === "credit") return "credit";
      if (tower.limitHit?.kind === "dev_cap" || BUILD_WORDS.test(why)) return "build";
      return "limit";
    case "maintenance":
      return MODEL_WORDS.test(why) ? "model" : null;
    case "on_break":
    case "closed_week":
    case "short_staffed":
      return tower.limitHit && tower.limitHit.resetsAt === null && tower.backAt === null ? "untimed" : null;
    default:
      return null;
  }
}
