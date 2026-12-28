import {
  type AgentState,
  agentShown,
  gradesHidden,
  type IdeaState,
  LINE_NAMES,
  levelOf,
  ROSTER_MIN,
  type RosterRow,
  type WorldState,
} from "@agent-city/shared";
import { ChevronRight } from "lucide-react";
import { Fragment, useEffect, useRef, useState } from "react";
import { ideasBy, typicalOf } from "../peoplegrades";
import { SAYS } from "../says";
import { S } from "../strings";
import { calledBy, quotes, shortName } from "../words";
import { awardRows } from "./awards";
import { leanWords } from "./graders";
import { Habits } from "./habits";
import { Back, Cols, Ic, useStep } from "./kit";
import { Grade, LEAD_PAIR, signed } from "./letters";
import { say } from "./said";
import { StaffCard } from "./staffcard";
import { TheirRounds } from "./theirrounds";
import { type Part as PartOf, Tabs } from "./turns";
import { navigate, rowOpens } from "./ui";

/** Who left because of a press in this window: their page closing is no news here. */
export const leftFromHere = new Set<string>();

const YOU: Readonly<Record<IdeaState["vote"], string | null>> = {
  up: S.labels.yes,
  down: S.labels.no,
  none: null,
};

/** Somebody's ideas: the rated ones with what the owner said and their two letters, then by name those that wait for an answer. */
function TheirIdeas({
  state,
  rated,
  toRate,
}: {
  state: WorldState;
  rated: IdeaState[];
  toRate: IdeaState[];
}) {
  // Where the owner has answered none of them the column would stand there empty.
  const answered = rated.some((i) => i.vote !== "none");
  const columns = answered ? 5 : 4;
  const line = (i: IdeaState, letters: boolean) => {
    const href = `#/board/${encodeURIComponent(i.id)}`;
    return (
      <tr
        key={i.id}
        className="go"
        {...rowOpens(() => {
          location.hash = href;
        })}
      >
        <td className="pad">
          <a className="t plain wrap" href={href}>
            {shortName(i.current.title)}
          </a>
        </td>
        <td className="num st">{state.rounds[i.roundId]?.number}</td>
        {answered ? <td className="st">{YOU[i.vote]}</td> : null}
        {LEAD_PAIR.map((l) => (
          <td key={l}>{letters ? <Grade line={l} letter={i.score?.dimLetters[l] ?? null} /> : null}</td>
        ))}
      </tr>
    );
  };
  return (
    <table className="lines rounds1">
      <Cols of={answered ? [null, 84, 88, 88, 78] : [null, 96, 88, 78]} />
      <thead>
        <tr>
          <th scope="col">{S.labels.idea}</th>
          <th scope="col">{S.labels.wordRound}</th>
          {answered ? <th scope="col">{S.labels.youSaidHead}</th> : null}
          {LEAD_PAIR.map((l) => (
            <th key={l} scope="col">
              {LINE_NAMES[l]}
            </th>
          ))}
        </tr>
      </thead>
      {rated.length > 0 ? <tbody>{rated.map((i) => line(i, true))}</tbody> : null}
      {toRate.length > 0 ? (
        <tbody>
          <tr className="grp">
            <td colSpan={columns}>
              <b>{S.body.stillToRate(toRate.length)}</b>
            </td>
          </tr>
          {toRate.map((i) => line(i, false))}
        </tbody>
      ) : null}
    </table>
  );
}

type Part = "ideas" | "rounds";

/**
 * Somebody, open as a page (decisions 568, 583, 608 and 624; the owner's picks of 2026-12-27): their staff card at the left,
 * with who they are and their habits in a few words under it; beside it what they always say, their two typical grades, and in
 * turn their ideas and what they did round by round. Nothing folds. Nobody is hired, let go or changed here: their name,
 * background and habits are what the AI is told, and each AI has its people (decision 590).
 */
export function Person({
  agent,
  state,
  row,
  before,
  after,
}: {
  agent: AgentState;
  state: WorldState;
  /** How they stand among everybody: whom they graded, and beside whom. */
  row: RosterRow | undefined;
  before: AgentState | null;
  after: AgentState | null;
}) {
  const tower = state.towers[agent.towerId];
  const [part, setPart] = useState<Part>("ideas");
  const who = agent.profile.name;
  const first = calledBy(who);
  // Someone let go from another window takes their page with them: said.
  const file = useRef(agent);
  file.current = agent;
  useEffect(
    () => () => {
      const a = file.current;
      if (!a.active && !leftFromHere.has(a.id)) say(S.body.fileClosed(a.profile.name, false));
    },
    [],
  );
  const close = useRef((): void => navigate("agents"));
  // Escape leads back to everybody, as it closes an open idea; in a field or a window it answers those first.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (e.target instanceof Element && e.target.closest("input, textarea, select, dialog")) return;
      close.current();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: another person is the trigger.
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [agent.id]);
  const go = (to: AgentState): void => navigate("agents", to.id);
  useStep(before && (() => go(before)), after && (() => go(after)));
  const typical = typicalOf(state, ideasBy(state, { agentId: agent.id }));
  const missing = ROSTER_MIN - typical.graded;
  const awards = awardRows(
    // A round waiting for the owner's answers keeps its awards off this page (decision 221).
    agentShown(state, agent).awards.filter((a) => a.kind !== "silly"),
    (id) => state.rounds[id]?.number ?? null,
  );
  const lean = row && row.gave.length > 0 ? leanWords(row) : null;
  const says = SAYS[agent.id];
  const own = ideasBy(state, { agentId: agent.id })
    .filter((i) => i.mergedInto === null)
    .sort((a, b) => b.createdAt - a.createdAt);
  const rated = own.filter((i) => i.score !== null && !gradesHidden(state, i.roundId));
  const toRate = own.filter((i) => gradesHidden(state, i.roundId));
  const parts: ReadonlyArray<PartOf<Part>> = [
    { id: "ideas", name: S.headings.ideas, n: rated.length + toRate.length },
    { id: "rounds", name: S.headings.roundByRound },
  ];
  return (
    <div className="one2">
      <StaffCard state={state} agent={agent} tower={tower}>
        <dl className="about1">
          <div>
            <dt>{S.headings.background}</dt>
            <dd>{quotes(agent.profile.bio)}</dd>
          </div>
          <Habits agent={agent} />
          {lean !== null && row ? (
            <div>
              <dt>{S.headings.asAGrader}</dt>
              <dd>
                {lean === S.body.inLine
                  ? S.body.gradesInLine(row.gave.length)
                  : S.body.gradesApart(lean, row.gave.length)}
              </dd>
            </div>
          ) : null}
          {awards.length > 0 ? (
            <div>
              <dt>{S.labels.awards}</dt>
              <dd>
                {awards.map((a, k) => (
                  <Fragment key={a.name}>
                    {k > 0 ? ", " : null}
                    {a.name}
                    {a.count > 1 ? <span className="nb"> {S.body.feedTimes(a.count)}</span> : null}
                  </Fragment>
                ))}
              </dd>
            </div>
          ) : null}
        </dl>
      </StaffCard>
      <main id="main" className="read" tabIndex={-1}>
        <div className="step2">
          <Back to={{ text: S.headings.people, href: "#/agents" }} />
          {after ? (
            <a
              href={`#/agents/${encodeURIComponent(after.id)}`}
              aria-label={S.body.nextPersonIs(after.profile.name)}
            >
              {after.profile.name}
              <Ic of={ChevronRight} />
            </a>
          ) : null}
        </div>
        {says ? <p className="h1 says1">“{says}”</p> : null}
        {typical.originality && typical.usefulness ? (
          <div className="pair">
            {(["originality", "usefulness"] as const).map((line) => {
              const letter = typical[line];
              return letter ? (
                <section key={line} className="box">
                  <span className="sm">{S.labels.typical(LINE_NAMES[line])}</span>
                  <div className="big">
                    <span className={`fig g${letter[0]}`}>{signed(letter)}</span>
                    <span>{levelOf(line, letter).word}</span>
                  </div>
                </section>
              ) : null;
            })}
          </div>
        ) : typical.all === 0 ? null : (
          <p className="st">
            {typical.waiting >= missing ? S.body.rateMoreOf(missing, first) : S.body.needsThree}
          </p>
        )}
        <Tabs label={who} parts={parts} open={part} onOpen={setPart} />
        {part === "ideas" ? (
          rated.length + toRate.length > 0 ? (
            <TheirIdeas state={state} rated={rated} toRate={toRate} />
          ) : (
            <p className="st">{S.body.noIdeasBy}</p>
          )
        ) : (
          <TheirRounds key={agent.id} state={state} agent={agent} />
        )}
      </main>
    </div>
  );
}
