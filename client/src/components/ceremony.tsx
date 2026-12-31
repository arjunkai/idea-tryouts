import { gradesHidden, type IdeaState, ideasToMark, type WorldState } from "@agent-city/shared";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api";
import { shortTower } from "../feedlines";
import { S } from "../strings";
import { shortName, wholeLine } from "../words";
import { City } from "./aibuilding";
import { cardMs } from "./ceremony-lines";
import { Dialog } from "./dialog";
import { Bust, FaceOf } from "./face";
import { Cols, vars, Who } from "./kit";
import { bestOf, prizesOf, seasonRounds } from "./seasons";
import { nameOf } from "./ui";

/**
 * The prize-giving at a season's end: a card for each of
 * the first three AIs, the idea that did best, the prizes, the owner's own picks, and last the whole season. A card stays as
 * long as its words take to read; Pause, Back and Skip are there from the first one (WCAG 2.2.2), and with less motion asked
 * for nothing moves on by itself. Every number is the season's own record.
 */
type Season = WorldState["game"]["seasons"][number];
type Standing = Season["standings"][number];
type Card =
  | { kind: "ai"; at: Standing }
  | { kind: "idea"; idea: IdeaState }
  | { kind: "prizes" }
  | { kind: "picks"; line: string }
  | { kind: "whole" };

/** What the owner said of the season's ideas: how many yes, of those they answered. */
export function picksLine(state: WorldState, season: number): string {
  const answered = seasonRounds(state, season)
    .filter((r) => !gradesHidden(state, r.id))
    .flatMap((r) => ideasToMark(state, r))
    .filter((i) => i.vote === "up" || i.vote === "down");
  const yes = answered.filter((i) => i.vote === "up").length;
  return answered.length === 0 ? S.body.noPicks : S.body.yourPicks(yes, answered.length);
}

/** The cards of a season's prize-giving. A practice AI has one only where no other took part. */
export function cardsOf(state: WorldState, record: Season): Card[] {
  const real = record.standings.filter((s) => state.towers[s.towerId]?.policy !== "mock");
  const best = bestOf(state, record.season);
  return [
    ...(real.length > 0 ? real : record.standings).slice(0, 3).map((at): Card => ({ kind: "ai", at })),
    ...(best ? [{ kind: "idea", idea: best } as const] : []),
    ...(prizesOf(record).length > 0 ? [{ kind: "prizes" } as const] : []),
    { kind: "picks", line: picksLine(state, record.season) },
    { kind: "whole" },
  ];
}

const round1 = (n: number): number => Math.round(n * 10) / 10;

export function Ceremony({
  state,
  season,
  onClose,
}: {
  state: WorldState;
  season: number;
  onClose: () => void;
}) {
  const record = state.game.seasons.find((s) => s.season === season);
  // Built once: a season's record doesn't change after it has ended.
  const [cards] = useState<Card[]>(() => (record ? cardsOf(state, record) : []));
  const [index, setIndex] = useState(0);
  // With less motion asked for no card leaves by itself.
  const [still] = useState(
    () =>
      state.settings["town.stillView"] === true ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  const [paused, setPaused] = useState(still);
  const main = useRef<HTMLButtonElement | null>(null);
  const words = useRef<HTMLDivElement | null>(null);
  const card = cards[index];
  const whole = card?.kind === "whole";
  const seen = useRef(false);
  const watched = useCallback(
    (skipped: boolean): void => {
      if (seen.current) return;
      seen.current = true;
      void api.ceremonyWatched(season, skipped);
    },
    [season],
  );
  const close = (): void => {
    watched(!whole);
    onClose();
  };
  const go = (by: 1 | -1): void => setIndex((k) => Math.min(cards.length - 1, Math.max(0, k + by)));
  // Its time runs only while it can be read: not in a window nobody is looking at.
  // biome-ignore lint/correctness/useExhaustiveDependencies: another card starts its own time.
  useEffect(() => {
    if (whole) return watched(false);
    if (paused) return;
    let left = cardMs(words.current?.textContent ?? "");
    const timer = window.setInterval(() => {
      if (document.hidden) return;
      left -= 100;
      if (left <= 0) go(1);
    }, 100);
    return () => window.clearInterval(timer);
  }, [index, paused, whole, watched]);
  if (!record || !card) return null;
  const ai = card.kind === "ai" ? card.at.towerId : card.kind === "idea" ? card.idea.towerId : null;
  const prizes = prizesOf(record);
  const nameOfAi = (id: string): string => shortTower(state.towers[id]?.name ?? id);
  const title =
    card.kind === "ai"
      ? S.body.cameIn(nameOfAi(card.at.towerId), card.at.position)
      : card.kind === "idea"
        ? S.headings.didBest
        : card.kind === "prizes"
          ? S.headings.prizes
          : card.kind === "picks"
            ? S.headings.myPicks
            : S.headings.wholeSeason;
  return (
    <Dialog className="cer" labelledBy="ceremony-title" first={main} onCancel={close}>
      {whole ? null : card.kind === "prizes" ? (
        <div className="stage1 group" aria-hidden="true" style={vars({ "--n": prizes.length })}>
          {prizes.map((p) => (
            <Bust key={p.name} id={p.agentId} coat={state.agents[p.agentId]?.profile.look.palette[0]} />
          ))}
        </div>
      ) : (
        <div className="stage1">
          <City state={state} lit={ai ? [ai] : null} aim={{ w: 1500, x: 320, y: 150 }} big />
        </div>
      )}
      <div className="words1" aria-live={paused ? "polite" : "off"}>
        <div ref={words}>
          <span className="sm">{S.body.seasonNumber(season)}</span>
          <h1 id="ceremony-title">{title}</h1>
          {card.kind === "ai" ? (
            <div className="three">
              {(
                [
                  [round1(card.at.points), S.labels.points],
                  [card.at.ideas, S.headings.ideas],
                  [card.at.headlineAwards, S.labels.awards],
                ] as const
              ).map(([n, of]) => (
                <span key={of}>
                  <span className="fig num">{n}</span>
                  <span className="sm">{of.toLowerCase()}</span>
                </span>
              ))}
            </div>
          ) : card.kind === "idea" ? (
            <div className="item">
              <Who
                face={<FaceOf state={state} id={card.idea.agentId} />}
                name={shortName(card.idea.current.title)}
                line={wholeLine(card.idea.current.oneLiner)}
              />
            </div>
          ) : card.kind === "prizes" ? (
            <div className="who3" style={vars({ "--n": prizes.length })}>
              {prizes.map((p) => (
                <div key={p.name}>
                  <b className="ink">{nameOf(state, p.agentId)}</b>
                  <span className="l">{p.name}</span>
                </div>
              ))}
            </div>
          ) : card.kind === "picks" ? (
            <p className="picks">{card.line}</p>
          ) : (
            <>
              <table className="lines">
                <Cols of={[null, 100, 72]} />
                <tbody>
                  {record.standings.map((s) => (
                    <tr key={s.towerId}>
                      <td className="ink">
                        {s.position}. {nameOfAi(s.towerId)}
                      </td>
                      <td className="r num">{S.body.pointsOf(round1(s.points))}</td>
                      <td className="r num">{S.body.ideasOf(s.ideas)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {prizes.map((p) => (
                <div className="item" key={p.name}>
                  <Who
                    face={<FaceOf state={state} id={p.agentId} />}
                    name={nameOf(state, p.agentId)}
                    line={p.name}
                  />
                </div>
              ))}
            </>
          )}
        </div>
        <div className="acts1">
          <span className="sm first num">{S.body.stepOf(index + 1, cards.length)}</span>
          {whole ? (
            <button type="button" ref={main} className="btn" onClick={close}>
              {S.buttons.closeForm}
            </button>
          ) : (
            <>
              <button type="button" className="btn" disabled={index === 0} onClick={() => go(-1)}>
                {S.buttons.back}
              </button>
              <button
                type="button"
                ref={main}
                className="btn pause1"
                onClick={() => {
                  if (!paused) return setPaused(true);
                  go(1);
                  setPaused(still);
                }}
              >
                {paused ? S.buttons.goOn : S.buttons.pause}
              </button>
              <button type="button" className="btn bare" onClick={close}>
                {S.buttons.skipWelcome}
              </button>
            </>
          )}
        </div>
      </div>
    </Dialog>
  );
}
