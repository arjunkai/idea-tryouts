import type { WorldState } from "./state";

/** Who writes, one choice for New round, Usage and Settings (decision 579): the AIs that are on, and those there were then. */
export const WRITERS_KEY = "round.towers";

const ids = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((i): i is string => typeof i === "string") : [];

/**
 * The AIs the owner has left out: there when the choice was made, and not among those that are on. Left out means not
 * asked at all (decision 591): no writing, no arguing, no grading, no outside judge, no comparison, no check. It meant
 * "doesn't write", so an AI that may learn from what it is sent still got every idea to grade. Practice is never among
 * them: beside real AIs it is off by itself, and only it can check a practice idea.
 */
export function leftOut(state: Pick<WorldState, "settings" | "towers">): ReadonlySet<string> {
  const kept = state.settings[WRITERS_KEY] as { on?: unknown; known?: unknown } | null | undefined;
  if (kept === null || typeof kept !== "object") return new Set();
  const on = ids(kept.on);
  return new Set(ids(kept.known).filter((id) => !on.includes(id) && state.towers[id]?.policy !== "mock"));
}
