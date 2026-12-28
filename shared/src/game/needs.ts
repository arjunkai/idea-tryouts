import { shortlistedIdeas } from "../evidence/card";
import { roundsToMark, seasonHeld } from "../evidence/marking";
import { pickFor } from "../evidence/ranking";
import type { WorldState } from "../state";
import { neverConnected, STOPPED_STATUSES } from "./hud";
import { remindersFor } from "./myideas";

/**
 * What waits for the owner, in one list (the playtest of 2026-12-22 and its recheck: three testers
 * pieced it together from five pages). Only what nobody else will do: a tower that reopens by itself
 * is not here, nor one that was never set up, and an empty list shows nothing.
 */
export type Need =
  /** Every stopped tower in one line. */
  | { kind: "tower"; towerIds: string[] }
  | { kind: "test"; count: number }
  | { kind: "rate"; count: number }
  | { kind: "pick"; count: number }
  | { kind: "ceremony"; season: number };

export function needsYou(state: WorldState, now: number, compared: number): Need[] {
  const out: Need[] = [];
  const stopped: string[] = [];
  for (const id of state.towerOrder) {
    const t = state.towers[id];
    if (!t?.opened || t.closed || !STOPPED_STATUSES.includes(t.status) || neverConnected(t)) continue;
    if (t.backAt === null || t.backAt === undefined) stopped.push(id);
  }
  if (stopped.length > 0) out.push({ kind: "tower", towerIds: stopped });
  // Ideas, as the line says: one with a late test and a quit date gone by is one idea.
  const due = new Set(
    remindersFor(state, now)
      .filter((r) => r.show !== "waiting")
      .map((r) => r.ideaId),
  ).size;
  if (due > 0) out.push({ kind: "test", count: due });
  const rate = roundsToMark(state).filter((r) => r.status === "finished").length;
  if (rate > 0) out.push({ kind: "rate", count: rate });
  const shown = shortlistedIdeas(state)
    .slice(0, compared)
    .map((i) => i.id);
  if (shown.length >= 2 && pickFor(state, shown) === null) out.push({ kind: "pick", count: shown.length });
  // The latest one: older ceremonies wait on Reports, and never ask.
  const season = state.game.seasons.at(-1);
  if (season && !state.ceremonies[season.season] && !seasonHeld(state, season.season))
    out.push({ kind: "ceremony", season: season.season });
  return out;
}
