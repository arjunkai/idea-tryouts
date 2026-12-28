import {
  gradesHidden,
  type IdeaState,
  ideaFindings,
  LINE_NAMES,
  pickFor,
  tryoutOf,
  type WorldState,
} from "@agent-city/shared";
import { type ReactNode, useState } from "react";
import { api } from "../api";
import { type Found, foundOf, sentence } from "../found";
import { S } from "../strings";
import { cleanEnd, ruleWords, shortName, wholeLine } from "../words";
import { FaceOf } from "./face";
import { ActionError, useAction } from "./game";
import { Page, Top, vars } from "./kit";
import { Grade, LEAD_PAIR } from "./letters";
import { SaveMark } from "./saving";
import { countWords } from "./tryout";
import { useKeptText } from "./unsaved";

/** At most this many stand side by side: more don't fit, and nobody compares them. */
const BESIDE = 4;

/** A table with an idea in each column. A row nobody has anything for isn't there. */
function SideTable({
  ideas,
  head,
  rows,
}: {
  ideas: readonly IdeaState[];
  head?: ReactNode;
  rows: ReadonlyArray<{ name: string; cells: ReactNode[] }>;
}) {
  return (
    <div className="cmpwrap">
      <table className="cmp" style={vars({ "--n": ideas.length })}>
        <colgroup>
          <col style={{ width: 150 }} />
          {ideas.map((i) => (
            <col key={i.id} style={{ width: `${100 / ideas.length}%` }} />
          ))}
        </colgroup>
        {head}
        <tbody>
          {rows
            .filter((r) => r.cells.some(Boolean))
            .map((r) => (
              <tr key={r.name}>
                <td>{r.name}</td>
                {r.cells.map((cell, k) => (
                  <td key={ideas[k]?.id}>{cell || <span className="st">{S.body.noneGiven}</span>}</td>
                ))}
              </tr>
            ))}
        </tbody>
      </table>
    </div>
  );
}

/** Somebody's words in a cell, and under them who they are. */
const said = (x: { who: string; said: string } | undefined): ReactNode =>
  x ? (
    <>
      {x.said}
      <small>{x.who}</small>
    </>
  ) : null;

/**
 * Saved ideas side by side (decisions 314, 386 and 577): their two grades, what each is and for whom, what speaks against it and
 * how it is tried out. No row adds the others up. Up to four at once; with more, the owner picks. Under them stands which one
 * they would try first, and once that is said what the checks found: people who thought before they saw an AI's advice did
 * better. It was behind a line that opens, and a tester came upon the choice by luck (2026-12-27).
 */
export function Compare({ state, ideas }: { state: WorldState; ideas: readonly IdeaState[] }) {
  // Which ideas stand side by side, kept for this window.
  const [kept, setKept] = useKeptText("decide.compared");
  const picking = useAction();
  /** The choice is made anew. */
  const [again, setAgain] = useState(false);
  const choose = async (work: Promise<unknown>): Promise<void> => {
    if ((await picking.run(work as ReturnType<typeof api.skipPick>)) !== null) setAgain(false);
  };
  const many = ideas.length > BESIDE;
  const picks = kept.split(" ").filter((id) => ideas.some((i) => i.id === id));
  const chosen =
    !many || picks.length === 0 ? ideas.slice(0, BESIDE).map((i) => i.id) : picks.slice(0, BESIDE);
  const shown = ideas.filter((i) => chosen.includes(i.id));
  const ids = shown.map((i) => i.id);
  const row = (name: string, cell: (idea: IdeaState) => ReactNode) => ({ name, cells: shown.map(cell) });
  const found = shown.map((i) => (gradesHidden(state, i.roundId) ? null : foundOf(state, i)));
  const checked = (name: string, cell: (f: Found) => ReactNode) => ({
    name,
    cells: found.map((f) => (f ? cell(f) : null)),
  });
  const by = found.find((f) => f && f.by !== "")?.by ?? "";
  const pick = pickFor(state, ids);
  const first = pick?.pickedId ? shown.find((i) => i.id === pick.pickedId) : undefined;
  return (
    <Page>
      <Top
        title={S.headings.sideBySide}
        back={{ text: S.headings.saved, href: "#/myideas" }}
        line={many ? S.body.pickFour : null}
      />
      {many ? (
        <div className="toks pick4">
          {ideas.map((i) => {
            const on = chosen.includes(i.id);
            return (
              <button
                key={i.id}
                type="button"
                className="tok"
                aria-pressed={on}
                disabled={!on && chosen.length >= BESIDE}
                onClick={() => {
                  const next = on ? chosen.filter((id) => id !== i.id) : [...chosen, i.id];
                  if (next.length > 0) setKept(next.join(" "));
                }}
              >
                {shortName(i.current.title)}
              </button>
            );
          })}
        </div>
      ) : null}
      <SideTable
        ideas={shown}
        head={
          <thead>
            <tr>
              <th>
                <span className="sr">{S.labels.idea}</span>
              </th>
              {shown.map((i) => (
                <th key={i.id} scope="col" className="c">
                  <div className="who">
                    <FaceOf state={state} id={i.agentId} />
                    <span>
                      <a className="t" href={`#/board/${encodeURIComponent(i.id)}`}>
                        {shortName(i.current.title)}
                      </a>
                    </span>
                    <SaveMark idea={i} />
                  </div>
                </th>
              ))}
            </tr>
          </thead>
        }
        rows={[
          ...LEAD_PAIR.map((line) =>
            row(LINE_NAMES[line], (i) =>
              i.score && !gradesHidden(state, i.roundId) ? (
                <span className="big">
                  <Grade line={line} letter={i.score.dimLetters[line]} word />
                </span>
              ) : null,
            ),
          ),
          row(S.labels.whatItIs, (i) => wholeLine(i.current.oneLiner)),
          row(S.labels.partFor, (i) => cleanEnd(i.current.whoFor)),
          row(S.labels.arguedAgainst, (i) => {
            if (gradesHidden(state, i.roundId)) return null;
            const f = ideaFindings(i);
            // One that still holds comes first; one the idea was changed for speaks of its first draft.
            const o = f.reverted
              ? f.objections[0]
              : (f.objections.find((x) => x.changes.length === 0) ?? f.objections[0]);
            return o ? (
              <>
                {sentence(o.objection)}
                {!f.reverted && o.changes.length > 0 ? <small>{S.body.changedSince}</small> : null}
              </>
            ) : null;
          }),
          row(S.labels.riskiestGuess, (i) => {
            const guess = ideaFindings(i).riskiest;
            return guess ? sentence(guess) : null;
          }),
          row(S.labels.doFirst, (i) => cleanEnd(tryoutOf(state, i).plan?.what ?? "")),
          row(S.labels.buildIf, (i) => ruleWords(tryoutOf(state, i).plan?.buildIf ?? "") || null),
          row(S.labels.dropIf, (i) => ruleWords(tryoutOf(state, i).plan?.dropIf ?? "") || null),
          row(S.labels.answersSoFar, (i) => countWords(tryoutOf(state, i))),
        ]}
      />
      {shown.length < 2 || !found.some(Boolean) ? null : pick && !again ? (
        <section className="first2">
          <h2>{S.headings.checksFound}</h2>
          <p className="st">
            {first ? `${S.body.wouldTry(shortName(first.current.title))} ` : null}
            <button type="button" className="link" onClick={() => setAgain(true)}>
              {first ? S.buttons.changeIt : S.buttons.pickOne}
            </button>
            {by ? ` ${S.body.customersAre(by)}` : null}
          </p>
          <SideTable
            ideas={shown}
            rows={[
              checked(S.labels.judgesDoubts, (f) => f.doubts),
              checked(S.labels.whyOneNo, (f) => said(f.no[0])),
              checked(S.labels.whyAnother, (f) => said(f.no[1])),
              checked(S.labels.whyOneYes, (f) => f.yes),
              checked(S.labels.takes, (f) => f.takes),
              checked(S.labels.nearestLaunch, (f) => {
                const near = f.past?.close ? f.past.near[0] : undefined;
                return near ? (
                  <>
                    {near.name}
                    <small>{near.from}</small>
                  </>
                ) : null;
              }),
            ]}
          />
        </section>
      ) : (
        <section className="first2">
          <h2>{S.body.whichFirst}</h2>
          <p className="st">{S.body.whichWhy}</p>
          <div className="do un1">
            {shown.map((i) => (
              <button
                key={i.id}
                type="button"
                className="btn"
                aria-pressed={i.id === first?.id}
                disabled={picking.busy}
                onClick={() => void choose(api.pickFirst(ids, i.id))}
              >
                {shortName(i.current.title)}
              </button>
            ))}
            <button
              type="button"
              className="btn bare"
              disabled={picking.busy}
              onClick={() => (pick ? setAgain(false) : void choose(api.skipPick(ids)))}
            >
              {pick ? S.buttons.cancel : S.buttons.skipIt}
            </button>
          </div>
          <ActionError error={picking.error} />
        </section>
      )}
    </Page>
  );
}
