import { gradesHidden, type IdeaState, type WorldState } from "@agent-city/shared";
import type { ReactNode } from "react";
import { shortTower } from "../feedlines";
import { S } from "../strings";
import { shortName, wholeLine } from "../words";
import { FaceOf } from "./face";
import { vars, Who } from "./kit";
import { Grade } from "./letters";
import { isRejected, RejectedMark, SaveMark } from "./saving";
import { nameOf, rowOpens } from "./ui";
import { YesNo } from "./yesno";

/** Beside an idea's name, in grey: that it is practice, put aside, or was flagged. */
export function tagOf(state: WorldState, idea: IdeaState, mixed: boolean): string | null {
  if (idea.status === "shelve") return S.labels.statusShelve;
  if (idea.flagged && !gradesHidden(state, idea.roundId)) return S.labels.flagged;
  return idea.mock && mixed ? S.labels.practice : null;
}

/** Who wrote it, with their AI, for a pointer that rests on the face. */
export const writerOf = (state: WorldState, idea: IdeaState): string =>
  `${nameOf(state, idea.agentId)}, ${shortTower(state.towers[idea.towerId]?.name ?? "")}`;

/** An idea as every list says it: its writer's face, its one name, what it is. */
export function IdeaCell({
  state,
  idea,
  mixed = false,
}: {
  state: WorldState;
  idea: IdeaState;
  /** Practice and real ideas share the list: a practice one says so. */
  mixed?: boolean;
}) {
  return (
    <Who
      face={<FaceOf state={state} id={idea.agentId} title={writerOf(state, idea)} />}
      name={shortName(idea.current.title)}
      href={`#/board/${encodeURIComponent(idea.id)}`}
      tag={tagOf(state, idea, mixed)}
      line={wholeLine(idea.current.oneLiner)}
    />
  );
}

/** The row of an idea, all of which opens it. Rejected, it steps back. */
export function IdeaTr({
  state,
  idea,
  order,
  opened = false,
  children,
}: {
  state: WorldState;
  idea: IdeaState;
  /** How it is tried out stands under it: it is the headline of that part. */
  opened?: boolean;
  /** Its place in the list, for grades that come in one row after the other. */
  order?: number;
  children: ReactNode;
}) {
  const no = !gradesHidden(state, idea.roundId) && isRejected(idea);
  return (
    <tr
      className={`go${no ? " gone" : ""}${opened ? " opened" : ""}`}
      data-idea={idea.id}
      data-tower={idea.towerId}
      style={order === undefined ? undefined : vars({ "--n": order })}
      {...rowOpens(() => {
        location.hash = `#/board/${encodeURIComponent(idea.id)}`;
      })}
    >
      {children}
    </tr>
  );
}

/** The last cells of a graded idea: its two letters, Yes and No where the owner looked early, and the mark that saves it. */
export function GradeCells({ idea, rate = false }: { idea: IdeaState; rate?: boolean }) {
  return (
    <>
      <td>
        <Grade line="originality" letter={idea.score?.dimLetters.originality ?? null} />
      </td>
      <td>
        <Grade line="usefulness" letter={idea.score?.dimLetters.usefulness ?? null} />
      </td>
      {rate ? (
        <td className="r">
          <YesNo idea={idea} />
        </td>
      ) : null}
      <td className="r">{isRejected(idea) ? <RejectedMark idea={idea} /> : <SaveMark idea={idea} />}</td>
    </>
  );
}
