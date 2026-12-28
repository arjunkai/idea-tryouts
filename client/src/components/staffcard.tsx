import { type AgentState, type TowerState, type WorldState, xpIntoLevel } from "@agent-city/shared";
import { type ReactNode, useEffect, useState } from "react";
import { shortTower } from "../feedlines";
import { formatCount } from "../format";
import { S } from "../strings";
import { AiBuilding } from "./aibuilding";
import { Bust } from "./face";
import { Bar, useHeadFocus, useStays, vars } from "./kit";

/** Each AI's own colour, as its building wears it; one founded before has the colour it was given. */
const HUE: Readonly<Record<string, string>> = {
  ollama: "#1d8f5c",
  gemini: "#2f62d9",
  claude: "#c2552c",
  groq: "#c9820f",
  nvidia: "#6f9d12",
  openrouter: "#12877f",
  mock: "#6b6f78",
};

/** Cards hanging here now. The next person's is drawn while the last one's still hangs: stepping doesn't set it swinging again. */
let hanging = 0;

/**
 * Somebody's staff card, hanging at the left of their page (decision 583): their AI and its building, their photo on that
 * building's colour, their name, title, level and the points to the next. Nothing on it is made up. It swings once, a
 * little, as it opens, and not where motion is reduced.
 */
export function StaffCard({
  state,
  agent,
  tower,
  children,
}: {
  state: WorldState;
  agent: AgentState;
  tower: TowerState | undefined;
  /** Under the card, which stays in sight while the page beside it scrolls. */
  children?: ReactNode;
}) {
  const [swings] = useState(() => state.settings["town.stillView"] !== true && hanging === 0);
  useEffect(() => {
    hanging += 1;
    return () => {
      hanging -= 1;
    };
  }, []);
  const name = useHeadFocus();
  const box = useStays<HTMLElement>(0);
  const { into, need } = xpIntoLevel(agent);
  return (
    <aside
      ref={box}
      className="card1"
      aria-label={S.body.staffCardOf(agent.profile.name)}
      style={vars({ "--hue": HUE[agent.towerId] ?? tower?.colour ?? "#6b6f78" })}
    >
      <div className={swings ? "hang" : "hang still"}>
        <i className="strap" aria-hidden="true" />
        <i className="clip" aria-hidden="true" />
        <section className="staff">
          <div className="from">
            <AiBuilding state={state} id={agent.towerId} />
            <span>{shortTower(tower?.name ?? "")}</span>
            <span className="sm">{S.labels.appName}</span>
          </div>
          <div className="photo">
            <Bust id={agent.id} coat={agent.profile.look.palette[0]} />
          </div>
          <h1 ref={name} tabIndex={-1}>
            {agent.profile.name}
          </h1>
          <p className="job">{tower?.policy === "mock" ? S.labels.practice : agent.profile.title}</p>
          <div className="lvl">
            <p>
              <b>{S.body.levelIs(agent.level)}</b>
              <span className="sm num">
                {S.body.pointsTo(formatCount(Math.max(0, need - into)), agent.level + 1)}
              </span>
            </p>
            <Bar at={(into / need) * 100} />
          </div>
        </section>
      </div>
      {children}
    </aside>
  );
}
