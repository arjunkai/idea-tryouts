import {
  type AgentState,
  LINE_NAMES,
  ROSTER_MIN,
  rosterRows,
  type TowerState,
  type WorldState,
} from "@agent-city/shared";
import { ArrowDown } from "lucide-react";
import { type ReactNode, useEffect, useLayoutEffect, useMemo, useState } from "react";
import { connectedAis } from "../ais";
import type { ConfigView } from "../api";
import { AiBuilding } from "../components/aibuilding";
import { FaceOf } from "../components/face";
import { WhoGradedWhom } from "../components/graders";
import { Cols, Page, Top, Who } from "../components/kit";
import { Grade } from "../components/letters";
import { Person } from "../components/person";
import { say } from "../components/said";
import { rowOpens } from "../components/ui";
import { shortTower } from "../feedlines";
import { useHeldOrder } from "../heldorder";
import { byGrade, ideasBy, type LeadLine, noneOf, type Typical, typicalOf } from "../peoplegrades";
import { SAYS } from "../says";
import { landOn, takeLanding } from "../scrollplace";
import { world } from "../store";
import { S } from "../strings";

interface One {
  agent: AgentState;
  typical: Typical;
}
const bare = (p: One): boolean => p.typical.originality === null;
const hrefOf = (agent: AgentState): string => `#/agents/${encodeURIComponent(agent.id)}`;

/** An AI with its building at the left, and its people beside it. */
function Firm({ state, tower, children }: { state: WorldState; tower: TowerState; children: ReactNode }) {
  return (
    <section className="firm" data-firm={tower.id} aria-label={shortTower(tower.name)}>
      <div className="ai">
        <AiBuilding state={state} id={tower.id} />
        <h2>{shortTower(tower.name)}</h2>
      </div>
      {children}
    </section>
  );
}

/** Somebody on a line: their face, their two typical grades and how many of their ideas the owner has rated. */
function PersonRow({ state, one, meet }: { state: WorldState; one: One; meet: boolean }) {
  const { agent, typical } = one;
  const says = SAYS[agent.id];
  return (
    <tr
      className="go"
      {...rowOpens(() => {
        location.hash = hrefOf(agent);
      })}
    >
      <td className="pad">
        <Who face={<FaceOf state={state} id={agent.id} />} name={agent.profile.name} href={hrefOf(agent)} />
      </td>
      {meet ? (
        <td>{says ? `“${says}”` : agent.profile.bio}</td>
      ) : (
        <>
          {(["originality", "usefulness"] as const).map((line) => (
            <td key={line}>
              {typical[line] ? (
                <Grade line={line} letter={typical[line]} />
              ) : (
                <span className="st" title={S.body.noGradeYet}>
                  –
                </span>
              )}
            </td>
          ))}
          <td className="r num">{S.body.soManyOf(typical.graded, typical.graded + typical.waiting)}</td>
        </>
      )}
    </tr>
  );
}

/** An AI's people without grades yet: a face and a name each. */
function Strip({ state, people }: { state: WorldState; people: One[] }) {
  return (
    <div className="strip">
      {people.map(({ agent, typical }) => {
        const all = typical.graded + typical.waiting;
        return (
          <a
            key={agent.id}
            href={hrefOf(agent)}
            title={all > 0 ? S.body.ratedOfTheirs(typical.graded, all) : noneOf(typical)}
          >
            <FaceOf state={state} id={agent.id} />
            <span>
              <span className="t">{agent.profile.name}</span>
            </span>
          </a>
        );
      })}
    </div>
  );
}

/**
 * People (decisions 568 and 578; the design of 2026-12-26): everybody by their AI, with the middle grade of their rated ideas
 * for originality and for usefulness. Whoever has too few stands under a heading of its own. A town whose people have no
 * grade at all introduces them instead. Who graded whom is a page of its own.
 */
export function AgentsPage({
  state,
  openId,
  config = null,
}: {
  state: WorldState;
  openId: string | null;
  config?: ConfigView | null;
}) {
  // The heads sort, as on Ideas.
  const [by, setBy] = useState<LeadLine | null>(null);
  // The world is one object changed in place: key on its sequence too.
  const { groups: sorted, rows } = useMemo(() => {
    // An AI the owner never connected has people who can do nothing yet: they come with it (decision 579).
    const towers = connectedAis(state, config).map((tower) => ({
      tower,
      all: typicalOf(state, ideasBy(state, { towerId: tower.id })).all,
      people: tower.agentIds
        .map((id) => state.agents[id])
        .filter((a): a is AgentState => a?.active === true)
        .map((agent): One => ({ agent, typical: typicalOf(state, ideasBy(state, { agentId: agent.id })) })),
    }));
    // Whoever has written most first, and practice last: it stands for nobody's work.
    towers.sort(
      (a, b) => Number(a.tower.policy === "mock") - Number(b.tower.policy === "mock") || b.all - a.all,
    );
    return { groups: towers, rows: [...rosterRows(state, "real"), ...rosterRows(state, "mock")] };
  }, [state, state.seq, config]);
  const every = useHeldOrder(sorted, (g) => g.tower.id, "");
  // Practice people stand for nobody's work: they go once a real AI is connected.
  const practiceOnly = every.every((g) => g.tower.policy === "mock");
  const groups = practiceOnly ? every : every.filter((g) => g.tower.policy !== "mock");
  const rowOf = (agent: AgentState) =>
    rows.find((r) => r.agentId === agent.id && (r.gave.length > 0 || r.graded.length > 0)) ??
    rows.find((r) => r.agentId === agent.id);
  const everybody = groups.flatMap((g) => g.people);
  const former = Object.values(state.agents).filter((a) => !a.active);
  const open = openId ? state.agents[openId] : undefined;
  // Somebody who has left has no page: their name stands under "People who left", and a link to them ends there.
  useEffect(() => {
    const left = openId ? world.state.agents[openId] : undefined;
    if (left && !left.active) say(`${S.body.leftLine(left.profile.name, left.history.at(-1)?.round ?? 0)}.`);
    else if (openId && !left && openId !== "graded" && !openId.startsWith("at:")) say(S.body.nobodyHere);
  }, [openId]);
  // An address that names an AI leads to its people.
  const at = openId?.startsWith("at:") ? openId.slice(3) : null;
  useLayoutEffect(() => {
    if (at !== null) landOn(`[data-firm="${CSS.escape(at)}"]`);
    takeLanding();
  }, [at]);

  if (openId === "graded") return <WhoGradedWhom state={state} />;
  if (open?.active) {
    const agents = everybody.map((p) => p.agent);
    const place = agents.indexOf(open);
    return (
      <Person
        key={open.id}
        agent={open}
        state={state}
        row={rowOf(open)}
        before={agents[place - 1] ?? null}
        after={place >= 0 ? (agents[place + 1] ?? null) : null}
      />
    );
  }
  const graded = everybody.filter((p) => !bare(p));
  const written = everybody.some((p) => p.typical.all > 0);
  const meet = graded.length === 0 && (practiceOnly || groups.length === 1);
  const towerOf = (p: One): TowerState | undefined => state.towers[p.agent.towerId];
  const cols = meet ? <Cols of={[260, null]} /> : <Cols of={[null, 228, 112, 100]} />;
  const heads = meet ? (
    <tr>
      <th scope="col">{S.labels.person}</th>
      <th scope="col">{S.labels.alwaysSay}</th>
    </tr>
  ) : (
    <tr>
      <th scope="col">{S.labels.person}</th>
      {(["originality", "usefulness"] as const).map((line) => (
        <th key={line} scope="col" aria-sort={by === line ? "descending" : undefined}>
          <button
            type="button"
            aria-pressed={by === line}
            title={S.body.typicalIs}
            onClick={() => setBy(by === line ? null : line)}
          >
            {S.labels.typical(LINE_NAMES[line])}
            {by === line ? <ArrowDown className="ic" aria-hidden="true" /> : null}
          </button>
        </th>
      ))}
      <th scope="col" className="r">
        {S.labels.youRated}
      </th>
    </tr>
  );
  const table = (people: One[]): ReactNode => (
    <table>
      {cols}
      <tbody>
        {people.map((p) => (
          <PersonRow key={p.agent.id} state={state} one={p} meet={meet} />
        ))}
      </tbody>
    </table>
  );
  // Sorted, each stands beside their AI's building in the order of the grade; else each AI with all of its people.
  const up = meet
    ? groups.map((g) => ({ key: g.tower.id, tower: g.tower, people: g.people }))
    : by
      ? byGrade(graded, by).flatMap((p) => {
          const tower = towerOf(p);
          return tower ? [{ key: p.agent.id, tower, people: [p] }] : [];
        })
      : groups
          .filter((g) => !g.people.every(bare))
          .map((g) => ({ key: g.tower.id, tower: g.tower, people: g.people }));
  const low = meet
    ? []
    : groups
        .map((g) => ({ tower: g.tower, people: by || g.people.every(bare) ? g.people.filter(bare) : [] }))
        .filter((g) => g.people.length > 0);
  return (
    <Page>
      <Top
        title={S.headings.people}
        line={
          practiceOnly ? (
            S.body.practicePeople
          ) : written ? (
            <>
              {S.body.gradesNeed(ROSTER_MIN)}{" "}
              <a className="link" href="#/agents/graded">
                {S.labels.seeWhoGraded}
              </a>
            </>
          ) : (
            S.body.meetPeople(everybody.length)
          )
        }
      />
      {up.length > 0 ? (
        <div className="firm h">
          <span className="sm">{S.labels.filterTower}</span>
          <table>
            {cols}
            <thead>{heads}</thead>
          </table>
        </div>
      ) : (
        <div className="firm h" />
      )}
      {up.map((g) => (
        <Firm key={g.key} state={state} tower={g.tower}>
          {table(g.people)}
        </Firm>
      ))}
      {up.length > 0 && low.length > 0 ? <h2 className="later">{S.headings.noGradesYet}</h2> : null}
      {low.map((g) => (
        <Firm key={g.tower.id} state={state} tower={g.tower}>
          <Strip state={state} people={g.people} />
        </Firm>
      ))}
      {former.length > 0 ? (
        <section id="former">
          <h2 className="later">{S.headings.formerStaff}</h2>
          {former.map((a) => (
            <p key={a.id}>{S.body.leftLine(a.profile.name, a.history.at(-1)?.round ?? 0)}</p>
          ))}
        </section>
      ) : null}
    </Page>
  );
}
