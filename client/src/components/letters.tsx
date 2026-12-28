import { type Dimension, type Letter, LINE_NAMES, levelOf } from "@agent-city/shared";
import { S } from "../strings";

/** The two lines shown first and side by side, never averaged (decision 206). */
export const LEAD_PAIR: readonly Dimension[] = ["originality", "usefulness"];

/** The minus of the typeface, as wide as its plus. */
export const signed = (letter: Letter): string => letter.replace("-", "\u2212");

/**
 * A grade in a list (decisions 559 and 575): the letter alone, coloured only where it stands out. Its word comes up on
 * resting on it and is read out; it stands beside the letter where an idea is read or compared (`word`).
 */
export function Grade({
  line,
  letter,
  word = false,
}: {
  line: Dimension;
  letter: Letter | null;
  word?: boolean;
}) {
  if (!letter)
    return (
      <span className="st">
        <span className="sr">{LINE_NAMES[line]}: </span>
        <span aria-hidden="true">{S.labels.emptyCell}</span>
        <span className="sr">{S.labels.notGraded}</span>
      </span>
    );
  const said = levelOf(line, letter).word;
  return (
    <>
      <span className={`gr g${letter[0]}`} title={word ? undefined : said}>
        <span className="sr">{LINE_NAMES[line]}: </span>
        {signed(letter)}
        {word ? null : <span className="sr">, {said}</span>}
      </span>
      {word ? <span>{said}</span> : null}
    </>
  );
}
