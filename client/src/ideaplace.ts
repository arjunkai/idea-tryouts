import { gradesHidden, type IdeaState, type WorldState } from "@agent-city/shared";
import { ideaOpenedFrom, type PageId } from "./routes";
import { S } from "./strings";

/** Which page an open idea belongs to: the one it was opened from. Its name leads back there, and the menu marks it. */
export interface IdeaPlace {
  page: PageId;
  label: string;
  href: string;
}

export function placeOfIdea(state: WorldState, idea: IdeaState, from = ideaOpenedFrom()): IdeaPlace {
  const [, page, raw] = from.split("/");
  const number = state.rounds[idea.roundId]?.number ?? 0;
  if (page === "myideas")
    return {
      page,
      label: raw === "compare" ? S.headings.sideBySide : S.headings.saved,
      href: raw === "compare" ? from : "#/myideas",
    };
  if (page === "agents") {
    const who = state.agents[decodeURIComponent(raw ?? "")];
    if (who) return { page, label: who.profile.name, href: from };
  }
  // One still to be rated is a round's: its page has the count and the way to the grades.
  const waits = gradesHidden(state, idea.roundId) || state.rounds[idea.roundId]?.status === "running";
  if (page === "round" || (waits && page !== "board"))
    return {
      page: "round",
      label: S.body.roundLabel(number),
      href: `#/round/${encodeURIComponent(idea.roundId)}`,
    };
  return { page: "board", label: S.headings.ideas, href: "#/board" };
}
