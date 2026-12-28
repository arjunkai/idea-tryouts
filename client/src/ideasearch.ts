import { gradesHidden, type IdeaState, type WorldState } from "@agent-city/shared";
import { shortTower } from "./feedlines";
import { S } from "./strings";

/**
 * The one search of Ideas (decision 576): it finds an idea by its words, a person, an AI, a round by its number, and
 * practice ideas by that word. Pure, and tested; there is no filter beside it.
 */
const ROUND = /^round\s+(\d+)$/;

export function findIdeas(state: WorldState, ideas: readonly IdeaState[], text: string): IdeaState[] {
  const w = text.trim().toLowerCase();
  if (w === "") return [...ideas];
  const round = ROUND.exec(w)?.[1];
  // "Round 2" is that round, not round 24 as well.
  if (round) return ideas.filter((i) => state.rounds[i.roundId]?.number === Number(round));
  return ideas.filter((i) =>
    [
      i.current.title,
      i.current.oneLiner,
      // Who an idea is for is in its line, not its name: "electricians" found nothing on a board that had one.
      i.current.whoFor,
      state.agents[i.agentId]?.profile.name,
      shortTower(state.towers[i.towerId]?.name ?? ""),
      state.rounds[i.roundId]?.brief,
      i.mock ? S.labels.practice : "",
    ]
      .join(" ")
      .toLowerCase()
      .includes(w),
  );
}

/**
 * What a search found, as a sentence says it: "8 graded ideas by Bea Okonkwo", with those nobody graded beside them. The
 * ideas that wait for the owner's answer have a line of their own.
 */
export function foundWords(state: WorldState, found: readonly IdeaState[], text: string): string {
  const w = text.trim().toLowerCase();
  const shown = found.filter((i) => !gradesHidden(state, i.roundId));
  const graded = shown.filter((i) => i.score).length;
  const never = shown.length - graded;
  const ai = Object.values(state.towers).find((t) => shortTower(t.name).toLowerCase() === w);
  const people =
    w.length > 2 ? Object.values(state.agents).filter((a) => a.profile.name.toLowerCase().includes(w)) : [];
  const [writer] = people;
  // Only where every one of them is theirs: "rosa" also stands in what somebody else wrote.
  const from =
    ai && found.every((i) => i.towerId === ai.id)
      ? S.body.foundAt(shortTower(ai.name))
      : writer && people.length === 1 && found.every((i) => i.agentId === writer.id)
        ? S.body.foundBy(writer.profile.name)
        : ROUND.test(w)
          ? S.body.foundIn(w)
          : S.body.foundWith(text.trim());
  if (graded === 0 && never > 0) return S.body.foundUngraded(never, from);
  return `${S.body.foundIdeas(graded, from)}${never > 0 ? `, ${S.body.andWord} ${S.body.foundMore(never)}` : ""}`;
}
