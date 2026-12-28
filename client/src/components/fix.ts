import { stopCause, type TowerState } from "@agent-city/shared";
import type { HealthView } from "../api";
import { S } from "../strings";

/**
 * What a stopped tower's sheet offers to fix it, so the thing seen is the
 * thing fixed (ROADMAP, "A stopped tower's sheet has the fix on it"). The
 * same buttons the set-up list and the Settings page hold: a retry for a
 * local model that was not running, a connect for Claude, the key's name
 * for a cloud tower that has none or a refused one, a test for a provider
 * that failed, and the way to the limit for a tower stopped by one of the app's own: Reopen could only say no there, and the
 * tower opens by itself once the limit allows it (the owner, 2026-12-23, decision 534). A tower that is
 * only waiting (a rate limit, a window, a week) has nothing to press: its
 * sign already says when it is back. What stopped it is read by `stopCause`: an empty account and a limit
 * with no end are opened by hand, a retired model is changed first, and the build's own allowance has no
 * button at all (decision 539).
 */
export type TowerFix =
  | { kind: "retry-ollama" }
  | { kind: "connect-claude" }
  | { kind: "key"; keyVar: string | null }
  | { kind: "test" }
  | { kind: "reopen" }
  | { kind: "models" }
  | { kind: "limit" };

/** The signs a limit puts up: the connection has nothing wrong with it. */
const LIMIT_SIGNS: readonly string[] = ["budget_frozen", "on_break", "short_staffed"];

/** What Test connection found. A plan held at its line was called "Connection failed" (2026-12-23). */
export function testSays(found: Pick<HealthView, "ok" | "status" | "message">): string {
  if (found.ok) return S.body.testOk(found.message);
  return LIMIT_SIGNS.includes(found.status)
    ? S.body.towerStopped(found.message)
    : S.body.testFailed(found.message);
}

/** The cloud providers on file, as the config gives them: which tower each runs, and its key. */
export interface CloudKey {
  towerId: string | null;
  keyVar: string;
}

export function towerFix(
  tower: Pick<
    TowerState,
    "id" | "providerId" | "policy" | "status" | "opened" | "statusReason" | "backAt" | "limitHit"
  >,
  cloud: readonly CloudKey[],
): TowerFix | null {
  if (!tower.opened) return null;
  const cloudKey = cloud.find((c) => c.towerId === tower.id);
  switch (stopCause(tower)) {
    case "credit":
    case "untimed":
      return { kind: "reopen" };
    case "model":
      return { kind: "models" };
    case "limit":
      return { kind: "limit" };
    case "build":
      return null;
  }
  switch (tower.status) {
    case "power_cut":
      return tower.providerId === "ollama" ? { kind: "retry-ollama" } : { kind: "test" };
    case "for_lease":
      if (tower.providerId === "claude-cli")
        return tower.policy === "api" ? { kind: "key", keyVar: null } : { kind: "connect-claude" };
      if (tower.providerId === "ollama" || tower.providerId === "mock") return { kind: "test" };
      return { kind: "key", keyVar: cloudKey?.keyVar ?? null };
    case "maintenance":
      return { kind: "test" };
    default:
      return null;
  }
}
