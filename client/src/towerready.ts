import { neverConnected, type WorldState } from "@agent-city/shared";
import { api, failed, type SetupRow } from "./api";

/** Whether any tower but the practice one has an AI behind it that has answered. */
export function realTowerReady(state: Pick<WorldState, "towers">): boolean {
  return Object.values(state.towers).some((t) => t.providerId !== "mock" && t.opened && !neverConnected(t));
}

/** The set-up rows that stand for an AI: a program on this computer, or a key. */
const AIS: readonly string[] = ["ollama", "claude", "keys"];
export function aiAmong(rows: readonly Pick<SetupRow, "id" | "status">[]): boolean {
  return rows.some((r) => AIS.includes(r.id) && r.status === "ready");
}

let answer: Promise<boolean | null> | null = null;
/**
 * Whether a real AI is there, asked and not read off the town: a new town calls every tower open until it has
 * been asked, so with no AI at all the welcome promised a round, and the round could not start (2026-12-23). The
 * same answer serves the welcome and the first round behind it. Null when the app could not say.
 */
export function askForAi(again = false): Promise<boolean | null> {
  if (again || !answer) answer = api.setup().then((result) => (failed(result) ? null : aiAmong(result.rows)));
  return answer;
}
