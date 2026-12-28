import {
  gradesHidden,
  type IdeaGrade,
  type Letter,
  ownIdeaStanding,
  type WorldState,
} from "@agent-city/shared";
import { S } from "./strings";
import { cleanEnd, secondName, shortName, wholeLine } from "./words";

/**
 * The owner's own idea for a round (decisions 338 and 351), as a list and its page say it. It is no idea of the town's:
 * nobody there wrote it, it can't be saved or rated, and it stands under an address of its own.
 */
export interface OwnIdea {
  id: string;
  roundId: string;
  name: string;
  line: string;
  /** As the owner wrote it. */
  words: string;
  /** Null while the round waits for the owner's answers, and where nobody graded it. */
  letters: { originality: Letter; usefulness: Letter } | null;
  grades: IdeaGrade[];
  why: "no_local_writer" | "rewrite_failed" | "no_local_judge" | "judges_failed" | null;
  /** How many of the round's ideas the same judges found less useful, and more useful, than this one. */
  place: { below: number; above: number; of: number } | null;
}

const OWN = "own:";
export const ownId = (roundId: string): string => `${OWN}${roundId}`;

/** The idea an address names, where it is one of the owner's own. */
export function ownIdeaAt(state: WorldState, id: string | null): OwnIdea | null {
  return id?.startsWith(OWN) ? ownIdeaOf(state, id.slice(OWN.length)) : null;
}

export function ownIdeaOf(state: WorldState, roundId: string): OwnIdea | null {
  const own = state.ownerIdeas?.[roundId];
  if (!own) return null;
  const { graded } = own;
  const hidden = gradesHidden(state, roundId) || state.rounds[roundId]?.status === "running";
  const standing = hidden ? null : ownIdeaStanding(state, roundId);
  const words = cleanEnd(own.text.trim());
  // Written up for the judges it has a name; until then what stands before a colon is one ("Plant Sitter: a text to …").
  const named = !graded?.neutral && /^.{2,40}?: \S/.test(words);
  return {
    id: ownId(roundId),
    roundId,
    name: graded?.neutral ? shortName(graded.neutral.title) : named ? shortName(words) : S.labels.yourOwnIdea,
    line: graded?.neutral ? wholeLine(graded.neutral.oneLiner) : named ? secondName(words) : words,
    words,
    letters: standing ? { originality: standing.own.originality, usefulness: standing.own.usefulness } : null,
    grades: hidden
      ? []
      : (graded?.grades ?? []).map((g) => ({
          graderId: g.graderId,
          graderKind: "jury" as const,
          graderFamily: g.graderFamily,
          phrasing: "P1" as const,
          grades: g.grades,
          sameFamily: false,
        })),
    why: hidden ? null : (graded?.notGraded ?? null),
    place:
      standing && standing.ideas.length > 0
        ? { ...standing.place.usefulness, of: standing.ideas.length }
        : null,
  };
}
