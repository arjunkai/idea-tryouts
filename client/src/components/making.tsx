import {
  type IdeaState,
  ideaMaking,
  type MakingSource,
  pitchLines,
  type WorldState,
  wordingMarks,
} from "@agent-city/shared";
import { Fragment, type ReactNode, useEffect, useRef, useState } from "react";
import { madeOf } from "../found";
import { S } from "../strings";
import { calledBy, cleanEnd } from "../words";
import { Fact, Facts } from "./kit";
import { nameOf } from "./ui";

/** Where wording comes from that an idea shares, in the words the small note says it in. */
function sourceWords(source: MakingSource, writer: string): string {
  switch (source.kind) {
    case "world":
      return S.body.markWorld;
    case "seed":
      return S.body.markSeed;
    case "card":
      return S.body.markCard(writer);
    case "lesson":
      return S.body.markLesson(writer);
    case "critique":
      return "";
  }
}

/** Words with dots under them: pressed, a small note over them says whose wording it is. A press anywhere takes it away. */
function Dotted({ children, says }: { children: string; says: string }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLSpanElement | null>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: Event): void => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !box.current?.contains(e.target as Node))
        setOpen(false);
    };
    document.addEventListener("pointerdown", away, true);
    document.addEventListener("keydown", away, true);
    return () => {
      document.removeEventListener("pointerdown", away, true);
      document.removeEventListener("keydown", away, true);
    };
  }, [open]);
  return (
    <span className="dotted" ref={box}>
      <button type="button" className="dots" aria-expanded={open} onClick={() => setOpen(!open)}>
        {children}
      </button>
      <span role="status">{open ? <span className="pop tip">{says}</span> : null}</span>
    </span>
  );
}

/** One line of a pitch, the wording it shares under dots. */
function Marked({
  text,
  sources,
  firstDraft,
  writer,
}: {
  text: string;
  sources: readonly MakingSource[];
  firstDraft: string;
  writer: string;
}) {
  const marks = wordingMarks(text, sources, firstDraft);
  const parts: ReactNode[] = [];
  let at = 0;
  for (const m of marks) {
    const source = sources.find((s) => s.id === m.sourceId) as MakingSource;
    parts.push(
      <Fragment key={m.start}>
        {text.slice(at, m.start)}
        <Dotted says={sourceWords(source, writer)}>{text.slice(m.start, m.end)}</Dotted>
      </Fragment>,
    );
    at = m.end;
  }
  return (
    <>
      {parts}
      {text.slice(at)}
    </>
  );
}

/** What an idea is, part by part: the problem, who it is for, what they do now, what it does. */
export function PitchRows({ idea, state }: { idea: IdeaState; state: WorldState }) {
  // The world is one object changed in place, and a pitch changes only with a new text: worked out on each draw.
  const making = ideaMaking(state, idea);
  // What it shares with the argument against it is no news: it was changed for that, and the rows below say so.
  const sources = making.sources.filter((s) => s.step !== "critiqued");
  const firstDraft = pitchLines(idea.original)
    .map((l) => l.text)
    .concat(idea.original.title)
    .join(" ");
  const p = idea.current;
  const writer = calledBy(nameOf(state, idea.agentId));
  const rows = (
    [
      [S.labels.partProblem, p.problem],
      [S.labels.partFor, p.whoFor],
      [S.labels.partToday, p.todayFix],
      [S.labels.partHow, p.howItWorks],
    ] as const
  ).filter((r) => r[1]);
  return rows.map(([name, text], k) => (
    // The writer invents the occasion it is asked for (decision 197): said once, by the first of them.
    <Fact key={name} name={name} small={k === 0 ? S.body.pitchInvented : undefined}>
      <Marked text={cleanEnd(text ?? "")} sources={sources} firstDraft={firstDraft} writer={writer} />
    </Fact>
  ));
}

/** How an idea was made, a line each. */
export function MadeRows({ idea, state, hidden }: { idea: IdeaState; state: WorldState; hidden: boolean }) {
  return (
    <Facts>
      {madeOf(state, idea, hidden).map((r) => (
        <Fact key={r.name} name={r.name} small={r.small}>
          {r.text}
        </Fact>
      ))}
      {/* What was written for the graders and taken out before they saw it. */}
      {idea.flagged && (idea.injection?.excerpts ?? []).length > 0 ? (
        <Fact name={S.labels.takenOut}>
          {(idea.injection?.excerpts ?? []).map((e) => (
            <p key={e}>“{e}”</p>
          ))}
        </Fact>
      ) : null}
    </Facts>
  );
}
