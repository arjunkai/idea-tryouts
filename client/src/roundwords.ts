import {
  type IdeaState,
  letterToPoints,
  MARKS_FIRST_KEY,
  type RoundState,
  type TowerState,
  type WorldState,
} from "@agent-city/shared";
import { isStopped } from "./ais";
import { shortTower } from "./feedlines";
import { plainStop } from "./plainstop";
import { runRows } from "./runrows";
import { listOf, S } from "./strings";
import { shortName } from "./words";

/** What Rounds says about a round, and how its ideas stand once it is graded. Pure, and tested. */

const points = (idea: IdeaState, line: "usefulness" | "originality"): number => {
  const letter = idea.score?.dimLetters[line];
  return letter ? letterToPoints(letter) : -9;
};
/** The ideas of a round, in the order they came. */
export const byAge = (ideas: readonly IdeaState[]): IdeaState[] =>
  [...ideas].sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));

/** The most useful first; originality settles a tie, and never the two together. */
export const byUse = (ideas: readonly IdeaState[]): IdeaState[] =>
  [...ideas].sort(
    (a, b) =>
      points(b, "usefulness") - points(a, "usefulness") ||
      points(b, "originality") - points(a, "originality") ||
      a.createdAt - b.createdAt,
  );

/**
 * Whether the ideas of a graded round are answered beside their grades: the owner looked early, or this town doesn't hide
 * them. Without it nobody could rate in a town with "Hide the grades" off (2026-12-26).
 */
export const ratesBeside = (state: Pick<WorldState, "settings">, round: RoundState): boolean =>
  round.shownEarly === true || state.settings[MARKS_FIRST_KEY] !== true;

export interface Group {
  title: string;
  ideas: IdeaState[];
}
/**
 * A graded round's ideas: under the owner's Yes and No, as they ranked them, or simply the most useful first.
 * `votes` are the answers as they were when the page opened: where Yes and No still stand on the rows, a row that moved
 * to "You said yes" as it was pressed would run from the hand.
 */
export function gradedGroups(
  round: RoundState,
  ideas: readonly IdeaState[],
  votes: Readonly<Record<string, IdeaState["vote"]>> = {},
): Group[] {
  const order = round.ranking && !round.ranking.skipped ? round.ranking.order : null;
  if (order) {
    const at = (i: IdeaState): number => (order.includes(i.id) ? order.indexOf(i.id) : order.length);
    return [{ title: S.labels.asYouRanked, ideas: [...ideas].sort((a, b) => at(a) - at(b)) }];
  }
  const said = (v: IdeaState["vote"]): IdeaState[] =>
    byUse(ideas.filter((i) => (votes[i.id] ?? i.vote) === v));
  const groups = [
    { title: S.labels.youSaidYes, ideas: said("up") },
    { title: S.labels.youSaidNo, ideas: said("down") },
    { title: S.labels.notRated, ideas: said("none") },
  ];
  if (groups[2]?.ideas.length === ideas.length) return [{ title: S.labels.usefulFirst, ideas: byUse(ideas) }];
  return groups.filter((g) => g.ideas.length > 0);
}

/** The one sentence over a graded round's ideas; none where the owner asked for the grades without an answer. */
export function gradedLine(round: RoundState, ideas: readonly IdeaState[]): string | null {
  const said = ideas.some((i) => i.vote !== "none");
  if (round.shownEarly && !said) return null;
  const top = round.summary?.topGroup ?? [];
  const winner = top.length === 1 ? ideas.find((i) => i.id === top[0]) : undefined;
  if (!said && winner && round.ranking === null) return S.body.cameAhead(shortName(winner.current.title));
  const best = ideas.filter((i) => i.score?.dimLetters.usefulness[0] === "A");
  const yes = best.filter((i) => i.vote === "up").length;
  const no = best.filter((i) => i.vote === "down").length;
  return [
    S.body.gaveAnA(best.length),
    ...(yes + no > 0 ? [S.body.youSaidToThem(yes, no, best.length)] : []),
  ].join(" ");
}

/** Why a round ended before its grades: by whom, after how many of its ideas. */
export function endedLine(state: WorldState, round: RoundState, n: number): string | null {
  if (round.status === "finished") return n === 0 ? `${S.body.noIdeasCameIn}.` : null;
  if (round.status !== "aborted") return null;
  const why = round.abortReason ?? "";
  const of = Math.max(n, runRows(state, round).length);
  const none = n > 0 ? ` ${S.body.haveNoGrades(n)}` : "";
  // Two that were the same as others were written all the same: "after 6 of 8" sounded as if two were lost.
  const all = n > 0 && Math.max(n, round.ideaIds.length) >= of;
  if (why.startsWith("You stopped it"))
    return all ? S.body.youStoppedAll : S.body.youStoppedAfter(n, of) + none;
  if (/^(The app|Agent City|Idea Tryouts) (was )?closed/.test(why))
    return all ? S.body.closedAll : S.body.closedAfter(n, of) + none;
  if (why.startsWith("Nothing could be saved")) return S.body.notSavedAfter(n, of) + none;
  return `${plainStop(why)}.${none}`;
}

const names = (state: WorldState, ids: readonly string[]): string =>
  listOf(ids.map((id) => shortTower(state.towers[id]?.name ?? id)));

/** Once Stop is pressed: whose answers of the round haven't been let go yet. Nothing where all have. */
export function stillFinishing(state: WorldState, round: RoundState): string {
  const out = Object.values(state.calls).filter((c) => c.roundId === round.id && c.state === "running");
  const ais = [...new Set(out.flatMap((c) => c.towerId ?? []))];
  return ais.length === 0 ? "" : S.body.stillFinishing(names(state, ais), ais.length > 1, out.length);
}

/** The AIs of a running round that are stopped at this moment: what a round keeps of its stops is written down as it ends. */
export const stoppedNow = (state: WorldState, round: RoundState): TowerState[] =>
  round.towers.flatMap((id) => {
    const tower = state.towers[id];
    return tower && isStopped(tower) ? [tower] : [];
  });

/** Which AIs gave nothing in a round (`none`) and which stopped part-way (`part`), and why each did. */
export function whatStopped(
  state: WorldState,
  round: RoundState,
): { none: string[]; part: string[]; why: Array<{ id: string; name: string; why: string }> } | null {
  const stopped = [
    ...new Map((round.summary?.stopped ?? round.stopped ?? []).map((s) => [s.towerId, s.reason])).entries(),
  ];
  if (stopped.length === 0) return null;
  const answered = (id: string): boolean => (round.usage[id]?.calls ?? 0) > 0;
  const none = stopped.filter(([id]) => !answered(id)).map(([id]) => id);
  const part = stopped.filter(([id]) => answered(id)).map(([id]) => id);
  return {
    none,
    part,
    why: stopped.map(([id, reason]) => ({ id, name: names(state, [id]), why: plainStop(reason) })),
  };
}

/** Names with how many more there are, the longest line first: as many as the place has room for. */
export const someNames = (names: readonly string[]): string[] =>
  names
    .map((_, k) => names.length - k)
    .map((n) =>
      n === names.length
        ? names.join(", ")
        : S.body.andMoreNames(names.slice(0, n).join(", "), names.length - n),
    );
