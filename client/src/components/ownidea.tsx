import type { WorldState } from "@agent-city/shared";
import { useEffect, useLayoutEffect, useRef } from "react";
import type { OwnIdea } from "../ownidea";
import { S } from "../strings";
import { Face } from "./face";
import { shortDate } from "./game";
import { AllSaid, Marks } from "./graded";
import { Fact, Facts, useHeadFocus, vars, type Way, Who } from "./kit";
import { Grade } from "./letters";
import { type Near, OnePage, type PagePart } from "./onepage";
import { rowOpens } from "./ui";

const NOT_GRADED = {
  no_local_writer: S.body.ownIdeaNoWriter,
  rewrite_failed: S.body.ownIdeaRewriteFailed,
  no_local_judge: S.body.ownIdeaNoJudge,
  judges_failed: S.body.ownIdeaJudgesFailed,
} as const;

const hrefOf = (own: OwnIdea): string => `#/board/${encodeURIComponent(own.id)}`;

/** The owner's own idea among a round's: in its place in the list, and marked as theirs. No answer is asked for it. */
export function OwnRow({
  own,
  cells,
  rate = false,
  order,
}: {
  own: OwnIdea;
  cells: "rate" | "grades" | "none";
  /** Yes and No stand between the grades and the save marks. */
  rate?: boolean;
  /** Its place in the list, for grades that come in one row after the other. */
  order?: number;
}) {
  return (
    <tr
      className="go"
      data-idea={own.id}
      style={order === undefined ? undefined : vars({ "--n": order })}
      {...rowOpens(() => {
        location.hash = hrefOf(own);
      })}
    >
      <td className="pad">
        <Who
          face={<Face id="me" />}
          name={own.name}
          href={hrefOf(own)}
          tag={cells === "grades" || own.name === S.labels.yourOwnIdea ? undefined : S.labels.yours}
          line={own.line}
        />
      </td>
      {cells === "grades" ? (
        <>
          <td>
            <Grade line="originality" letter={own.letters?.originality ?? null} />
          </td>
          <td>
            <Grade line="usefulness" letter={own.letters?.usefulness ?? null} />
          </td>
        </>
      ) : null}
      {rate ? <td /> : null}
      <td />
    </tr>
  );
}

/** The owner's own idea, open: its two grades, what the judges said, and how many of the round's ideas it comes before. */
export function OwnIdeaPage({
  own,
  state,
  back,
  before,
  onOpen,
  onClose,
}: {
  own: OwnIdea;
  state: WorldState;
  back: Way;
  /** The last of the round's ideas. */
  before: Near | null;
  onOpen: (id: string) => void;
  onClose: () => void;
}) {
  const title = useHeadFocus();
  const round = state.rounds[own.roundId];
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === "Escape" && !e.defaultPrevented) close.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  useLayoutEffect(() => {
    window.scrollTo(0, 0);
  }, []);
  const { letters, place, grades } = own;
  const parts: PagePart[] = [
    ...(letters && grades.length > 1
      ? [
          {
            id: "said",
            name: S.headings.gradersSaid,
            n: grades.length,
            body: <AllSaid state={state} grades={grades} />,
          },
        ]
      : []),
    {
      id: "made",
      name: S.headings.ideaMaking,
      body: (
        <Facts>
          <Fact name={S.labels.writtenBy}>{S.body.ownIdeaWritten}</Fact>
          {own.line === own.words ? null : <Fact name={S.labels.inYourWords}>{own.words}</Fact>}
          {grades.length > 0 ? (
            <Fact name={S.labels.gradedBy}>{S.body.ownIdeaGraded(grades.length)}</Fact>
          ) : null}
        </Facts>
      ),
    },
  ];
  return (
    <OnePage
      back={back}
      before={before}
      after={null}
      onOpen={onOpen}
      head={
        <>
          <header>
            <h1 ref={title} tabIndex={-1}>
              {own.name}
            </h1>
            <p className="lead">{own.line}</p>
            <div className="by">
              <Face id="me" />
              <span>
                {S.labels.yours}. {S.body.roundOn(round?.number ?? 0, shortDate(round?.startedAt ?? 0))}
              </span>
            </div>
          </header>
          {!letters ? (
            <p className="after">{own.why ? NOT_GRADED[own.why] : S.body.ownIdeaLater}</p>
          ) : place ? (
            <p className="after">{S.body.ownIdeaPlace(place.below, place.above, place.of)}</p>
          ) : null}
        </>
      }
      side={
        letters ? (
          <Marks
            state={state}
            grades={grades}
            letterOf={(line) => letters[line as "originality" | "usefulness"]}
          />
        ) : null
      }
      parts={parts}
    />
  );
}
