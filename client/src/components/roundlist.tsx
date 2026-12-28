import {
  BALANCE,
  calendarFor,
  type FeedItem,
  gradesHidden,
  type IdeaState,
  ideasToMark,
  type RoundState,
  seasonHeld,
  type WorldState,
} from "@agent-city/shared";
import { ChevronRight } from "lucide-react";
import { type ReactNode, useState } from "react";
import { shortTower } from "../feedlines";
import { byAge, byUse, endedLine, someNames } from "../roundwords";
import { listOf, S } from "../strings";
import { shortName } from "../words";
import { AiBuilding } from "./aibuilding";
import { FaceOf } from "./face";
import { FeedPart } from "./feed";
import { shortDate } from "./game";
import { Cols, Fit, Ic } from "./kit";
import { Grade } from "./letters";
import { ON_A_PAGE, Pager, type Part as PartOf, Tabs } from "./turns";
import { nameOf, rowOpens } from "./ui";

/**
 * Everything under the round that is open (the owner's pick of 2026-12-27; decision 607): every other round in one list, by
 * season, newest first; what is still to rate, what is rated and the feed take turns in one place. Nothing folds and
 * nothing is held back behind "Show more": people scroll sooner than they press, and miss what is hidden (GOV.UK and
 * Nielsen Norman on accordions). Only past fifty rounds are there pages, which are also what somebody finds a round again by.
 */

type Part = "rate" | "rated" | "feed";

/** The faces of whoever wrote in a round. */
const FACES = 6;
function Writers({ state, ideas }: { state: WorldState; ideas: readonly IdeaState[] }) {
  const who = [...new Set(byAge(ideas).map((i) => i.agentId))];
  return (
    <span className="faces1" role="img" aria-label={listOf(who.map((id) => nameOf(state, id)))}>
      {who.slice(0, FACES).map((id) => (
        <FaceOf key={id} state={state} id={id} />
      ))}
    </span>
  );
}

/**
 * A season over its rounds, in a band of its own: it is told from them by its ground and not by its size, which is the tabs' (the
 * rounds on Flashscore stand so). It says what a season is for: whose ideas did best, how many rounds are still to rate until
 * that is known, or how far the one being played is.
 */
function SeasonHead({
  state,
  season,
  columns,
  onWatch,
}: {
  state: WorldState;
  season: number;
  columns: number;
  onWatch: (season: number) => void;
}) {
  const ended = state.game.seasons.find((s) => s.season === season);
  const over = ended && !seasonHeld(state, season) ? ended : null;
  const best = state.towers[over?.standings[0]?.towerId ?? ""];
  const its = state.roundOrder
    .map((id) => state.rounds[id])
    .filter((r): r is RoundState => r !== undefined && calendarFor(r.number).season === season);
  const left = its.filter((r) => gradesHidden(state, r.id) && ideasToMark(state, r).length > 0).length;
  return (
    <tr className="grp">
      <td colSpan={columns}>
        <span className="band1">
          <b>{S.body.seasonNumber(season)}</b>
          {best ? (
            <>
              <AiBuilding state={state} id={best.id} />
              <span>{S.body.seasonBest(shortTower(best.name))}</span>
            </>
          ) : ended && left > 0 ? (
            <span>{S.body.seasonToRate(left)}</span>
          ) : ended ? null : (
            <span>{S.body.seasonPlayed(its.length, BALANCE.season.length)}</span>
          )}
          {over ? (
            <button type="button" className="link" onClick={() => onWatch(season)}>
              {S.buttons.watchPrizes}
            </button>
          ) : null}
        </span>
      </td>
    </tr>
  );
}

function Rounds({
  state,
  rounds,
  rated,
  onWatch,
}: {
  state: WorldState;
  rounds: readonly RoundState[];
  rated: boolean;
  onWatch: (season: number) => void;
}) {
  const [page, setPage] = useState(1);
  const pages = Math.max(1, Math.ceil(rounds.length / ON_A_PAGE));
  const at = Math.min(page, pages);
  const shown = rounds.slice((at - 1) * ON_A_PAGE, at * ON_A_PAGE);
  const seasons = [...new Set(shown.map((r) => calendarFor(r.number).season))];
  const turn = (to: number): void => {
    setPage(to);
    document.getElementById("rounds")?.scrollIntoView({ block: "start" });
  };
  const columns = rated ? 7 : 6;
  return (
    <>
      <table className={rated ? "lines rounds1 rated1" : "lines rounds1 wait1"}>
        <Cols of={rated ? [104, null, 200, 92, 92, 72, 28] : [104, null, 176, 76, 72, 28]} />
        {rated ? (
          <thead>
            <tr>
              <th scope="col">
                <span className="sr">{S.labels.wordRound}</span>
              </th>
              <th scope="col">{S.labels.mostUseful}</th>
              <th scope="col">{S.labels.writer}</th>
              <th scope="col">{S.labels.originality}</th>
              <th scope="col">{S.labels.usefulness}</th>
              <th />
              <th />
            </tr>
          </thead>
        ) : null}
        {seasons.map((season) => (
          <tbody key={season}>
            <SeasonHead state={state} season={season} columns={columns} onWatch={onWatch} />
            {shown
              .filter((r) => calendarFor(r.number).season === season)
              .map((r) => {
                const ideas = ideasToMark(state, r);
                const names = byAge(ideas).map((i) => shortName(i.current.title));
                const best = rated ? byUse(ideas.filter((i) => i.score))[0] : undefined;
                const href = `#/round/${encodeURIComponent(r.id)}`;
                const letter = (line: "originality" | "usefulness"): ReactNode =>
                  best ? <Grade line={line} letter={best.score?.dimLetters[line] ?? null} /> : null;
                return (
                  <tr
                    key={r.id}
                    className="go"
                    data-tower={best?.towerId}
                    {...rowOpens(() => {
                      location.hash = href;
                    })}
                  >
                    <td>
                      <a className="t" href={href}>
                        {S.body.roundLabel(r.number)}
                      </a>
                    </td>
                    <td className="pad" colSpan={rated && ideas.length === 0 ? 4 : 1}>
                      {!rated ? (
                        <Fit all={names.join(", ")}>{someNames(names)}</Fit>
                      ) : best ? (
                        <Fit>{shortName(best.current.title)}</Fit>
                      ) : ideas.length === 0 ? (
                        <span className="st">{endedLine(state, r, 0) ?? `${S.body.noIdeasCameIn}.`}</span>
                      ) : (
                        <span className="st">{S.body.ideasUngraded(ideas.length)}</span>
                      )}
                    </td>
                    {rated && ideas.length === 0 ? null : rated ? (
                      <>
                        <td>
                          {best ? (
                            <span className="by1">
                              <FaceOf state={state} id={best.agentId} />
                              <span>{nameOf(state, best.agentId)}</span>
                            </span>
                          ) : null}
                        </td>
                        <td>{letter("originality")}</td>
                        <td>{letter("usefulness")}</td>
                      </>
                    ) : (
                      <>
                        <td>
                          <Writers state={state} ideas={ideas} />
                        </td>
                        <td className="num">{S.body.ideasOf(ideas.length)}</td>
                      </>
                    )}
                    <td className="r sm">{shortDate(r.startedAt)}</td>
                    <td className="go1">
                      <Ic of={ChevronRight} />
                    </td>
                  </tr>
                );
              })}
          </tbody>
        ))}
      </table>
      <Pager at={at} of={pages} label={S.labels.pagesOfRounds} onTurn={turn} />
    </>
  );
}

export function RoundList({
  state,
  others,
  feed,
  rated: onRated,
  onWatch,
}: {
  state: WorldState;
  /** Every round but the one that is open, the newest first. */
  others: readonly RoundState[];
  feed: readonly FeedItem[];
  /** Opens on the rated ones: an address led to the seasons. */
  rated: boolean;
  onWatch: (season: number) => void;
}) {
  const empty = (r: RoundState): boolean => ideasToMark(state, r).length === 0;
  const toRate = others.filter((r) => !empty(r) && gradesHidden(state, r.id));
  const rated = others.filter((r) => !empty(r) && !gradesHidden(state, r.id));
  // A round no idea came out of says so in its place among the rated ones, uncounted: its number was missing, and one asked why.
  const over = others.filter((r) => rated.includes(r) || (empty(r) && r.status !== "running"));
  const [picked, setPicked] = useState<Part | null>(onRated ? "rated" : null);
  // The last one to rate was rated: its part is empty, and the rated ones stand there instead.
  const open: Part =
    picked === "feed" ? "feed" : picked === "rated" || toRate.length === 0 ? "rated" : "rate";
  const parts: ReadonlyArray<PartOf<Part>> = [
    ...(toRate.length > 0 ? [{ id: "rate" as const, name: S.headings.roundsToRate, n: toRate.length }] : []),
    ...(rated.length > 0 ? [{ id: "rated" as const, name: S.headings.ratedRounds, n: rated.length }] : []),
    { id: "feed", name: S.headings.liveFeed },
  ];
  const now = parts.some((p) => p.id === open) ? open : (parts[0]?.id ?? "feed");
  return (
    <section className="gap" id="rounds">
      <Tabs id="rounds-title" label={S.labels.otherRounds} parts={parts} open={now} onOpen={setPicked} />
      {now === "feed" ? (
        <FeedPart items={feed} state={state} />
      ) : (
        <Rounds
          key={now}
          state={state}
          rounds={now === "rate" ? toRate : over}
          rated={now === "rated"}
          onWatch={onWatch}
        />
      )}
    </section>
  );
}
