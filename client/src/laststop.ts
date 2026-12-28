import { type TowerState, type WorldState, waitsItsTurn } from "@agent-city/shared";
import { plainStop } from "./plainstop";
import { S } from "./strings";

/** When an AI last stopped and why, in a few words; it stays said after the AI has opened again. */
export interface LastStop {
  /** The round it stopped in; null for a stop outside one, which is the one it is in now. */
  round: number | null;
  why: string;
  /** It is stopped at this moment. */
  now: boolean;
  /** It has answered in a round after that one: "open again" alone read as "working again" (a tester, 2026-12-24). */
  workedSince: boolean;
}

/** Why the newest request of an AI's that failed in a round did, as the town's last lines have it; null once they have moved on. */
function failedWhy(state: WorldState, roundId: string, towerId: string): string | null {
  const line = state.feed?.findLast(
    (f) => f.kind === "call.failed" && f.towerId === towerId && f.roundId === roundId,
  );
  if (!line) return null;
  if (/couldn['’]t be read/.test(line.text)) return S.body.whyForm;
  return plainStop(line.text.replace(/^.*? failed\. /, "")) || null;
}

/**
 * Groq had failed 22 of its 28 calls and Usage said "Open", nothing else: once an AI was back, no page said why it had
 * stopped (2026-12-24). Read from the rounds, each of which keeps who stopped in it and why; where it is stopped now, its
 * own sign is the newer word. An AI can also fail most of what it is asked and never stop: "Answered 2 of 14" stood in red
 * with nothing beside it (2026-12-26).
 */
export function lastStop(state: WorldState, tower: TowerState): LastStop | null {
  if (tower.opened && tower.status !== "open" && !waitsItsTurn(tower))
    return { round: null, why: plainStop(tower.statusReason ?? ""), now: true, workedSince: false };
  let workedSince = false;
  for (const id of [...state.roundOrder].reverse()) {
    const round = state.rounds[id];
    // A round the owner stopped has them as well: "Never" stood there a minute after an AI had failed in one (21).
    const stop = (round?.summary?.stopped ?? round?.stopped ?? []).find((s) => s.towerId === tower.id);
    if (round && stop) return { round: round.number, why: plainStop(stop.reason), now: false, workedSince };
    if ((round?.usage[tower.id]?.calls ?? 0) > 0) workedSince = true;
    if (round && (round.usage[tower.id]?.failedCalls ?? 0) > 0) {
      const why = failedWhy(state, id, tower.id);
      // What it was asked beside that one, it answered.
      if (why !== null) return { round: round.number, why, now: false, workedSince };
    }
  }
  return null;
}
