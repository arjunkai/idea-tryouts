import type { FeedItem, WorldState } from "@agent-city/shared";
import { useMemo } from "react";
import { feedLines } from "../feedlines";
import { formatClock, formatDateTime, formatShortDay } from "../format";
import { S } from "../strings";

/** As many as fill the window once. */
const LINES = 16;

/** The feed, under a round beside the lists of the others (`feedlines.ts` says what it holds). Every line leads to what it is about. */
export function FeedPart({ items, state }: { items: readonly FeedItem[]; state: WorldState }) {
  // The world is one object changed in place: keyed on its sequence, so this runs once an event.
  // biome-ignore lint/correctness/useExhaustiveDependencies: state.seq is the trigger.
  const lines = useMemo(() => feedLines(state, items, LINES), [state.seq, items, items.length]);
  const today = new Date().toDateString();
  return (
    <>
      {/* The newest line, read out; the list itself is not a live region, or every line would be. */}
      <p className="sr" aria-live="polite">
        {lines[0]?.text ?? ""}
      </p>
      {lines.length === 0 ? <p className="after">{S.body.feedNone}</p> : null}
      <ul className="feed feed1">
        {lines.map((line) => {
          const words = (
            <>
              <span>
                {line.text}
                {line.times > 1 ? `, ${S.body.feedTimes(line.times)}` : null}
              </span>
              <time
                className="num"
                dateTime={new Date(line.ts).toISOString()}
                title={formatDateTime(line.ts)}
              >
                {new Date(line.ts).toDateString() === today ? formatClock(line.ts) : formatShortDay(line.ts)}
              </time>
            </>
          );
          return <li key={line.key}>{line.href ? <a href={line.href}>{words}</a> : <span>{words}</span>}</li>;
        })}
      </ul>
    </>
  );
}
