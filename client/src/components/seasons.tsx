import {
  calendarFor,
  type IdeaState,
  ideasToMark,
  type RoundState,
  type WorldState,
} from "@agent-city/shared";
import { S } from "../strings";
import { reportsOfSeason } from "./game";

/** The awards a season's lines name, as somebody would say them. */
const PRIZE: Readonly<Record<string, string>> = {
  "Employee of the Season": S.labels.prizePerson,
  "Most Improved": S.labels.prizeImproved,
  "Fairest Grader": S.labels.prizeFairest,
  "Rookie of the Season": S.labels.prizeNewcomer,
};

/** The people's prizes of a season that has ended, in the order it gave them. */
export const prizesOf = (
  season: WorldState["game"]["seasons"][number],
): Array<{ name: string; agentId: string }> =>
  season.awards.flatMap((a) => {
    const name = PRIZE[a.award];
    return a.agentId && name ? [{ name, agentId: a.agentId }] : [];
  });

/** The rounds of a season that have ideas, the newest first. */
export const seasonRounds = (state: WorldState, season: number): RoundState[] =>
  state.roundOrder
    .map((id) => state.rounds[id])
    .filter(
      (r): r is RoundState =>
        r !== undefined &&
        r.status !== "running" &&
        calendarFor(r.number).season === season &&
        ideasToMark(state, r).length > 0,
    )
    .reverse();

/** The idea the graders put first in a season, by the name its report has. */
export function bestOf(state: WorldState, season: number): IdeaState | null {
  const report = reportsOfSeason(state, season).season[0];
  const named = report?.facts.find((f) => /^(Top|Best) idea/.test(f.label))?.value ?? "";
  if (named === "") return null;
  return (
    Object.values(state.ideas).find(
      (i) =>
        calendarFor(state.rounds[i.roundId]?.number ?? 0).season === season &&
        named.startsWith(i.current.title),
    ) ?? null
  );
}
