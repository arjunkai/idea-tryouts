import { type GraderRow, graderRows, rosterLeague, type WorldState } from "@agent-city/shared";
import { useMemo } from "react";
import { S } from "../strings";
import { FaceOf } from "./face";
import { Page, Top, Who } from "./kit";

/** How a grader stands beside the others who graded the same ideas, in words; null where too few were graded to say. */
export const leanWords = (row: Pick<GraderRow, "gap" | "gapSpread" | "lean">): string | null =>
  row.gap === null || row.gapSpread === null
    ? null
    : row.lean === "level" || Math.abs(row.gap) < 0.05
      ? S.body.inLine
      : S.body.ofALetter(Math.abs(row.gap).toFixed(1), row.gap < 0);

const NAMED = 4;
/** Whose ideas they graded, the most first: four by name. */
const whose = (row: GraderRow): string => {
  const rest = row.of.slice(NAMED);
  return [
    ...row.of.slice(0, NAMED).map((o) => `${o.name} ${o.count}`),
    ...(rest.length > 0
      ? [
          S.body.andByOthers(
            rest.reduce((n, o) => n + o.count, 0),
            rest.length,
          ),
        ]
      : []),
  ].join(", ");
};

/** Who graded whom, a page of its own (decision 578): one row a grader, harshest first. */
export function WhoGradedWhom({ state }: { state: WorldState }) {
  // The world is one object changed in place as events arrive: its sequence number is what moves.
  const all = useMemo(() => graderRows(state, rosterLeague(state)), [state, state.seq]);
  return (
    <Page>
      <Top
        title={S.headings.agentsMatrix}
        back={{ text: S.headings.people, href: "#/agents" }}
        line={all.length === 0 ? S.body.nobodyGradedYet : S.body.someHarsher}
      />
      {all.length === 0 ? null : (
        <table className="whom">
          <colgroup>
            <col style={{ width: "27%" }} />
            <col style={{ width: "33%" }} />
            <col />
          </colgroup>
          <thead>
            <tr>
              <th scope="col">{S.labels.grader}</th>
              <th scope="col">{S.labels.nextToOthers}</th>
              <th scope="col">{S.labels.whoseIdeas}</th>
            </tr>
          </thead>
          <tbody>
            {all.map((row) => {
              const lean = leanWords(row);
              return (
                <tr key={row.id}>
                  <td className="person">
                    <Who
                      face={<FaceOf state={state} id={row.id} />}
                      name={row.person ? row.name : S.body.aJudge(row.name.replace(/ judge$/, ""))}
                      href={row.person ? `#/agents/${encodeURIComponent(row.id)}` : undefined}
                      line={S.body.ideasOf(row.ideas)}
                    />
                  </td>
                  <td className={lean === null ? "st" : undefined}>
                    {lean ?? S.body.tooFewToSay}
                    {lean === null ? null : (
                      <span className="l">{S.body.nextTo(row.others, row.compared)}</span>
                    )}
                  </td>
                  <td className="st">{whose(row)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </Page>
  );
}
