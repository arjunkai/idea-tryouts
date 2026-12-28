import {
  type AgentState,
  gradesHidden,
  heldRoundNumbers,
  type IdeaState,
  LINE_NAMES,
  type RoundState,
  type WorldState,
} from "@agent-city/shared";
import { ArrowUp, Award, Lightbulb, type LucideIcon, NotebookPen, Star } from "lucide-react";
import { type ReactNode, useRef, useState } from "react";
import { listOf, S } from "../strings";
import { calledBy, quotes, shortName } from "../words";
import { shortDate } from "./game";
import { Ic } from "./kit";
import { Grade, LEAD_PAIR } from "./letters";
import { ON_A_PAGE, Pager } from "./turns";

/** A note was cut at its limit: it ends where a thought does. */
export function wholeThought(text: string): string {
  const said = quotes(text.replace(/\s*—\s*/g, ": ")).trim();
  if (/[.!?…”]$/.test(said)) return said;
  const at = Math.max(said.lastIndexOf(". "), said.lastIndexOf("; "), said.lastIndexOf(", "));
  return at > said.length * 0.45 ? `${said.slice(0, at)}.` : `${said.replace(/\s+\S*$/, "")}…`;
}

/** What a round was for somebody. */
export interface TheirRound {
  round: RoundState;
  idea: IdeaState | null;
  /** It waits for the owner's answers: how it went, and what was said against the idea, isn't told yet (decision 221). */
  waits: boolean;
  learned: string[];
  won: string[];
  /** The level they reached with it. */
  level: number | null;
  /** What else their file has from it: a new title, a move. */
  also: string[];
}

/**
 * Somebody's rounds, the newest first, with all that came of each; what their file has from before the first of them; and
 * whether something they learned, won or reached is kept back, from a round that waits for the owner's answers.
 */
export function theirRounds(
  state: WorldState,
  agent: AgentState,
): { rounds: TheirRound[]; start: Array<{ ts: number; text: string }>; kept: boolean } {
  const held = heldRoundNumbers(state);
  const ideas = Object.values(state.ideas).filter((i) => i.agentId === agent.id && i.mergedInto === null);
  const plain = (text: string): string => text.replace(/\.$/, "");
  const all = Object.values(state.rounds)
    .filter((r) => r.status !== "running")
    .sort((a, b) => b.number - a.number);
  const joined = agent.history.filter((h) => /^Joined /.test(h.text));
  const rest = agent.history.filter((h) => !joined.includes(h));
  const rounds = all.flatMap((round): TheirRound[] => {
    const waits = gradesHidden(state, round.id);
    const told = !waits && !held.has(round.number);
    const file = told ? rest.filter((h) => h.round === round.number) : [];
    const levels = file.filter((h) => h.kind === "level").map((h) => Number(/\d+/.exec(h.text)?.[0] ?? 0));
    const one: TheirRound = {
      round,
      idea: ideas.find((i) => i.roundId === round.id) ?? null,
      waits,
      learned: told
        ? agent.notebook.filter((l) => l.addedRound === round.number).map((l) => wholeThought(l.text))
        : [],
      won: told
        ? agent.awards.filter((a) => a.kind !== "silly" && a.roundId === round.id).map((a) => a.award)
        : [],
      level: levels.length > 0 ? Math.max(...levels) : null,
      also: file.filter((h) => h.kind !== "level").map((h) => plain(h.text)),
    };
    const any =
      one.idea || one.learned.length > 0 || one.won.length > 0 || one.level !== null || one.also.length > 0;
    return any ? [one] : [];
  });
  const known = new Set(all.map((r) => r.number));
  const waiting = new Set(rounds.filter((r) => r.waits).map((r) => r.round.number));
  const kept =
    agent.notebook.some((l) => waiting.has(l.addedRound)) ||
    agent.history.some((h) => waiting.has(h.round)) ||
    rounds.some((r) => r.waits && agent.awards.some((a) => a.roundId === r.round.id && a.kind !== "silly"));
  const start = [...joined, ...rest.filter((h) => h.kind !== "level" && !known.has(h.round))]
    .sort((a, b) => b.ts - a.ts)
    .map((h) => ({ ts: h.ts, text: plain(h.text) }));
  return { rounds, start, kept };
}

function Did({ sign, right, children }: { sign: LucideIcon; right?: ReactNode; children: ReactNode }) {
  return (
    <div className="did1">
      <Ic of={sign} />
      <span>{children}</span>
      {right}
    </div>
  );
}

/**
 * What somebody did, round by round (the owner's pick of three, 2026-12-27; decision 624): the idea they wrote with its two
 * grades, what they learned from it, what they won and the level it brought, under the round it was in; at the end the day
 * they joined. Before, what they learned and what happened to them were two lists that said neither when nor from what.
 */
export function TheirRounds({ state, agent }: { state: WorldState; agent: AgentState }) {
  const { rounds, start, kept } = theirRounds(state, agent);
  const [page, setPage] = useState(1);
  const pages = Math.max(1, Math.ceil(rounds.length / ON_A_PAGE));
  const at = Math.min(page, pages);
  const list = useRef<HTMLOListElement | null>(null);
  // Another page of them begins at its top.
  const turn = (to: number): void => {
    setPage(to);
    list.current?.scrollIntoView({ block: "start" });
  };
  return (
    <>
      {kept ? <p className="st">{S.body.learnedLater(calledBy(agent.profile.name))}</p> : null}
      <ol className="story1" ref={list}>
        {rounds.slice((at - 1) * ON_A_PAGE, at * ON_A_PAGE).map((r) => (
          <li key={r.round.id}>
            <h3>
              {S.body.roundLabel(r.round.number)}
              <span>{shortDate(r.round.finishedAt ?? r.round.startedAt)}</span>
            </h3>
            {r.idea ? (
              <Did
                sign={Lightbulb}
                right={
                  <span className="gr1">
                    {r.waits ? (
                      <a className="st" href={`#/round/${encodeURIComponent(r.round.id)}`}>
                        {S.headings.notRatedYet}
                      </a>
                    ) : r.idea.score ? (
                      LEAD_PAIR.map((l) => (
                        <span key={l} title={LINE_NAMES[l]}>
                          <Grade line={l} letter={r.idea?.score?.dimLetters[l] ?? null} />
                        </span>
                      ))
                    ) : null}
                  </span>
                }
              >
                {S.body.wroteLead}{" "}
                <a className="link" href={`#/board/${encodeURIComponent(r.idea.id)}`}>
                  {shortName(r.idea.current.title)}
                </a>
              </Did>
            ) : null}
            {r.learned.map((text) => (
              <Did key={text} sign={NotebookPen}>
                {S.body.learnedIt(text)}
              </Did>
            ))}
            {r.won.length > 0 ? (
              <Did sign={Award}>{S.body.wonIt(listOf(r.won.map((a) => `“${a}”`)))}</Did>
            ) : null}
            {r.level !== null ? <Did sign={ArrowUp}>{S.body.reachedLevel(r.level)}</Did> : null}
            {r.also.map((text) => (
              <Did key={text} sign={Star}>
                {text}
              </Did>
            ))}
          </li>
        ))}
        {at === pages
          ? start.map((h) => (
              <li key={`${h.ts}-${h.text}`}>
                <h3>
                  {h.text}
                  <span>{shortDate(h.ts)}</span>
                </h3>
              </li>
            ))
          : null}
      </ol>
      <Pager at={at} of={pages} label={S.labels.pagesOfRounds} onTurn={turn} />
    </>
  );
}
