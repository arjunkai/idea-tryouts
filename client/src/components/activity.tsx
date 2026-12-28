import {
  DECIDE_MAX,
  gradesHidden,
  ideasInRound,
  ideasToMark,
  needsYou,
  type RoundState,
  roundStatus,
  type WorldState,
} from "@agent-city/shared";
import { useEffect, useMemo, useRef, useState } from "react";
import { shortTower } from "../feedlines";
import { ceremonyWaitsSince, isNews, roundEndedAt, runEndedAt } from "../news";
import { plainStop } from "../plainstop";
import { stoppedNow } from "../roundwords";
import { RATE } from "../routes";
import { S } from "../strings";
import { say } from "./said";

/** Kept in this browser: when the end of a run, the end of a round and a waiting ceremony were last seen. */
const READ_KEY = "agentCity.runRead";
const ROUND_READ_KEY = "agentCity.roundRead";
const SEASON_READ_KEY = "agentCity.seasonRead";

/** What was last read, kept in this browser and shared by its windows. One that kept nothing starts from now: old rounds are not news. */
function useRead(key: string): [number, (at: number) => void] {
  const [at, setAt] = useState(() => {
    const kept = Number(globalThis.localStorage?.getItem(key) ?? 0);
    if (kept > 0) return kept;
    const now = Date.now();
    globalThis.localStorage?.setItem(key, String(now));
    return now;
  });
  useEffect(() => {
    const onStorage = (e: StorageEvent): void => {
      if (e.key === key && Number(e.newValue) > 0) setAt(Number(e.newValue));
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [key]);
  const read = (next: number): void => {
    setAt(next);
    globalThis.localStorage?.setItem(key, String(next));
  };
  return [at, read];
}

const leads = (label: string, to: string) => ({
  label,
  to,
  run: () => {
    location.hash = to;
  },
});

/** A round that ended while something else was looked at, the town or a page: once, with the way to it. */
export function sayRoundOver(state: WorldState, round: RoundState): void {
  const its = `#/round/${encodeURIComponent(round.id)}`;
  const n = ideasToMark(state, round).length;
  if (round.status === "aborted")
    say(S.body.roundStopped(round.number, ideasInRound(state, round.id)), leads(S.buttons.openIt, its));
  else if (n > 0 && gradesHidden(state, round.id))
    say(S.body.roundToRate(round.number, n), leads(S.buttons.rateThem, `#/round/${RATE}`));
  else say(S.body.roundOver(round.number), leads(S.buttons.openIt, its));
}

/** An AI that stops while a round runs: said once on every page but the two that show it. */
function useStops(state: WorldState, page: string | null): void {
  const round = state.rounds[state.currentRoundId ?? ""];
  // One that is held back for a moment goes on by itself: no news.
  const stops =
    round?.status === "running" ? stoppedNow(state, round).filter((t) => t.status !== "short_staffed") : [];
  // Only what stops while this window is open.
  const heard = useRef({ round: round?.id, n: stops.length });
  // biome-ignore lint/correctness/useExhaustiveDependencies: one more stop is the trigger.
  useEffect(() => {
    const was = heard.current.round === round?.id ? heard.current.n : 0;
    heard.current = { round: round?.id, n: stops.length };
    const last = stops.at(-1);
    if (!last || stops.length <= was || page === null || page === "round" || page === "usage") return;
    const why = plainStop(last.statusReason ?? "");
    say(
      S.body.aiStoppedWhy(shortTower(last.name), why.charAt(0).toLowerCase() + why.slice(1)),
      leads(S.buttons.seeWhy, `#/usage/${encodeURIComponent(last.id)}`),
    );
  }, [round?.id, stops.length]);
}

export interface News {
  /** The pages with something not seen yet: a mark beside each in the side menu. */
  round: boolean;
  /** A season ended whose ceremony nobody has seen: said beside Rounds, where the seasons stand. */
  season: boolean;
  /** A saved idea's date has come. It is marked until that is dealt with, not until the page is opened: a date missed is a loss. */
  due: boolean;
  /** Why a run of rounds ended: said on Round, during the first visit after it. */
  runEnded: string | null;
}

/**
 * What ended and hasn't been looked at (decision 522), instead of a box at the top of every page. A mark beside the page that shows it, until that page is opened. A round that ends while another
 * page is open is also said once at the window's foot, and that line leaves by itself.
 */
export function useNews(state: WorldState, page: string | null): News {
  const [roundRead, readRound] = useRead(ROUND_READ_KEY);
  const [runRead, readRun] = useRead(READ_KEY);
  const [seasonRead, readSeason] = useRead(SEASON_READ_KEY);
  const [visit, setVisit] = useState<number | null>(null);
  const round = roundEndedAt(state);
  const run = runEndedAt(state);
  const season = ceremonyWaitsSince(state);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the page and what ended are the triggers.
  useEffect(() => {
    if (page === "round") {
      if (isNews(round, roundRead)) readRound(round as number);
      if (isNews(run, runRead)) {
        setVisit(run);
        readRun(run as number);
      }
      if (isNews(season, seasonRead)) readSeason(season as number);
    } else setVisit(null);
  }, [page, round, run, season]);
  const needs = useMemo(() => needsYou(state, Date.now(), DECIDE_MAX), [state, state.seq]);
  // Only what ends while this window is open: a round that ended before has its mark.
  const opened = useRef(Date.now());
  // biome-ignore lint/correctness/useExhaustiveDependencies: said once, when the round ends.
  useEffect(() => {
    const last = state.rounds[state.roundOrder.at(-1) ?? ""];
    if (last && isNews(round, opened.current) && page !== null && page !== "round") sayRoundOver(state, last);
  }, [round]);
  useStops(state, page);
  return {
    round: isNews(round, roundRead) && page !== "round",
    season: isNews(season, seasonRead) && page !== "round",
    due: needs.some((n) => n.kind === "test"),
    runEnded: page === "round" && run !== null && visit === run ? state.autoplay.reason : null,
  };
}

/** What a run of rounds is doing while no round plays: starting the next, waiting for something, or stopping. */
export function runBetween(autoplay: WorldState["autoplay"]): string {
  if (autoplay.roundsLeft === 0) return S.body.runEnding;
  return autoplay.until && autoplay.reason ? S.body.runWaiting(autoplay.reason) : S.body.betweenRounds;
}

/** What the mark beside a page says, for someone who hears the page: also the link's name while the menu is icons. */
export function navNote(state: WorldState, page: string, news: News): string {
  if (page === "round") {
    if (roundStatus(state).kind === "round") return S.body.roundMark;
    if (state.autoplay.on) return S.body.runMark;
    if (news.round || news.season) return S.body.newMark;
  }
  return page === "myideas" && news.due ? S.body.dueMark : "";
}
