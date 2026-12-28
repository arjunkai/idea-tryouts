import type { WorldState } from "@agent-city/shared";
import { useState } from "react";
import { connectedAis } from "../ais";
import { shortTower } from "../feedlines";
import type { Side } from "../pill";
import { listOf, S } from "../strings";
import { Bust } from "./face";
import { Pill } from "./yesno";

const WRITING = ["hamid-farouk", "june-castellanos"] as const;
const GRADING = ["tomasz-wren", "bea-okonkwo"] as const;
/** Whose large pictures stand here, for whoever fetches them ahead. */
export const shownInSteps: readonly string[] = [...WRITING, ...GRADING];

/**
 * The three things that happen, with the figures that do them: on How it works, under a town's first round, and on a page
 * before it.
 */
export function Steps({ state }: { state: WorldState }) {
  // The Yes and No in the last picture: whoever presses it feels what it does. Nothing is kept of it.
  const [side, setSide] = useState<Side>("yes");
  // The practice people count only where nobody else is there.
  const here = connectedAis(state, null);
  const real = here.filter((t) => t.policy !== "mock");
  const ais = real.length > 0 ? real : here;
  const people = ais.reduce((n, t) => n + t.agentIds.length, 0);
  const local = real.length > 0 && real.every((t) => t.policy === "local");
  return (
    <div className="steps">
      <section>
        <div className="pic" aria-hidden="true">
          {WRITING.map((id) => (
            <Bust key={id} id={id} />
          ))}
        </div>
        <h2>{S.body.howWrite}</h2>
        {/* By name where there is one kind only, the free one here; a list of five names said nothing more. */}
        <p>{S.body.howWriteLine(people, local ? listOf(real.map((t) => shortTower(t.name))) : null)}</p>
      </section>
      <section>
        <div className="pic" aria-hidden="true">
          {GRADING.map((id) => (
            <Bust key={id} id={id} />
          ))}
        </div>
        <h2>{S.body.howGrade}</h2>
        <p>
          {S.body.howGradeLine}{" "}
          <a className="link" href="#/lab">
            {S.labels.lettersMean}
          </a>
        </p>
      </section>
      <section>
        <div className="pic" aria-hidden="true">
          <Pill value={side} label={S.body.howDecide} onAnswer={setSide} picture />
        </div>
        <h2>{S.body.howDecide}</h2>
        <p>{S.body.howDecideLine}</p>
      </section>
    </div>
  );
}
