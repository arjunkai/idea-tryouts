import type { WorldState } from "../state";
import { backgroundStatus } from "./hud";

/**
 * What a tower is working on that no agent owns (decision 305): the Grader lab testing its model
 * as a checker, the evidence card's checks, a head-to-head, or side work such as district names.
 * Those calls carry no agent, so every agent reads "Idle" while the building works; the tower's
 * sheet says this instead. From state alone, as the town's lines are.
 */
export type TowerWork = "lab" | "evidence" | "compare" | "side";

export function towerWork(state: WorldState, towerId: string): TowerWork[] {
  const kinds = new Set<TowerWork>();
  for (const call of Object.values(state.calls)) {
    if (call.towerId !== towerId || call.agentId !== null) continue;
    if (call.callId.startsWith("call:lab:")) kinds.add("lab");
    else if (call.callId.startsWith("call:h2h:")) kinds.add("compare");
    else if (call.callId.startsWith("call:ev:")) kinds.add("evidence");
    else if (call.roundId === null) kinds.add("side");
  }
  // Between two of the lab's calls nothing is in flight: the lab still has this tower's judge.
  const status = backgroundStatus(state);
  if (status.kind === "lab" && state.towers[towerId]?.name === status.towerName) kinds.add("lab");
  const order: TowerWork[] = ["lab", "evidence", "compare", "side"];
  return order.filter((k) => kinds.has(k));
}
