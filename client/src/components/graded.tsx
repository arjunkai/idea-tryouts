import {
  copiedReason,
  type Dimension,
  type IdeaGrade,
  type Letter,
  LINE_NAMES,
  levelOf,
  type WorldState,
} from "@agent-city/shared";
import { modelName, sentence } from "../found";
import { S } from "../strings";
import { standsOf } from "../votes";
import { FaceOf } from "./face";
import { Grade, LEAD_PAIR, signed } from "./letters";
import { nameOf } from "./ui";

/** Who gave a grade: a person by their name, a judge as one ("Qwen, a judge"). */
export const graderOf = (state: WorldState, g: IdeaGrade): string =>
  g.graderKind === "jury"
    ? S.body.aJudge(nameOf(state, g.graderId).replace(/ judge$/, "") || modelName(g.graderId))
    : nameOf(state, g.graderId);

const byKind = (grades: readonly IdeaGrade[], jury: boolean): IdeaGrade[] =>
  grades.filter((g) => (g.graderKind === "jury") === jury);

/**
 * The two grades, each with its word, and under it a row for each letter with the faces of those who gave it: how far apart
 * they are is seen at a glance. A judge is a pair of scales among them.
 */
export function Marks({
  state,
  grades,
  letterOf,
  why,
}: {
  state: WorldState;
  grades: readonly IdeaGrade[];
  letterOf: (line: Dimension) => Letter | undefined;
  /** Why a letter is lower than the one most of them gave, which is the first thing anybody asks here. */
  why?: (line: Dimension, letter: Letter) => string | null;
}) {
  return (
    <div className="box marks1">
      {LEAD_PAIR.map((line) => {
        const letter = letterOf(line);
        const reason = letter ? why?.(line, letter) : null;
        return letter ? (
          <section key={line} aria-label={LINE_NAMES[line]}>
            <span className="sm">{LINE_NAMES[line]}</span>
            <div className="big">
              <span className={`fig g${letter[0]}`}>{signed(letter)}</span>
              <span>{levelOf(line, letter).word}</span>
            </div>
            {grades.length > 1 ? (
              <ul className="gave1">
                {standsOf(grades, line).map((s) => (
                  <li key={s.band}>
                    <span className="sr">{S.body.gaveN(s.grades.length, s.band)}</span>
                    <span className={`gr g${s.band}`} aria-hidden="true">
                      {s.band}
                    </span>
                    <span className="fs">
                      {s.grades.map((g) => (
                        <FaceOf key={g.graderId} state={state} id={g.graderId} title={graderOf(state, g)} />
                      ))}
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}
            {reason ? <p className="sm">{reason}</p> : null}
          </section>
        ) : null;
      })}
    </div>
  );
}

/** Every grader's letter and words on both lines, side by side. */
export function AllSaid({ state, grades }: { state: WorldState; grades: readonly IdeaGrade[] }) {
  const both = byKind(grades, true).length > 0 && byKind(grades, false).length > 0;
  return (
    <>
      {both ? <p className="sm how2">{S.body.notAverage}</p> : null}
      <div className="cols2 seats">
        {LEAD_PAIR.map((line) => (
          <div key={line}>
            <h3>{LINE_NAMES[line]}</h3>
            {standsOf(grades, line)
              .flatMap((s) => s.grades)
              .map((g) => {
                const words = g.grades[line].reason;
                return (
                  <div className="said1" key={g.graderId}>
                    <FaceOf state={state} id={g.graderId} />
                    <Grade line={line} letter={g.grades[line].letter} />
                    <p>
                      {copiedReason(words) || words === "" ? S.body.copiedReason : sentence(words)}
                      <span className="sm">{graderOf(state, g)}</span>
                    </p>
                  </div>
                );
              })}
          </div>
        ))}
      </div>
    </>
  );
}
