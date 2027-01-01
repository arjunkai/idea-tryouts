import { roundProgress, type WorldState } from "@agent-city/shared";
import type { LucideIcon } from "lucide-react";
import {
  ArrowLeft,
  ArrowUpRight,
  Bookmark,
  BookOpen,
  Gauge,
  Layers,
  Lightbulb,
  Plus,
  Settings as SettingsSign,
  Users,
} from "lucide-react";
import type { ReactNode } from "react";
import { litAis } from "../ais";
import type { ConfigView } from "../api";
import { useHeldLights } from "../lights";
import { type PageId, settingsOpenedFrom } from "../routes";
import { S } from "../strings";
import { CARD_SHOWN } from "../townstill";
import { type News, navNote } from "./activity";
import { City } from "./aibuilding";
import { Ic } from "./kit";
import { useNow } from "./ui";
import { UpdateLine } from "./update";

interface Place {
  id: PageId;
  label: string;
  sign: LucideIcon;
}
const PLACES: readonly Place[] = [
  { id: "round", label: S.headings.rounds, sign: Layers },
  { id: "board", label: S.headings.ideas, sign: Lightbulb },
  { id: "myideas", label: S.headings.saved, sign: Bookmark },
  { id: "agents", label: S.headings.people, sign: Users },
  { id: "usage", label: S.headings.usage, sign: Gauge },
];
const HELP: readonly Place[] = [
  { id: "how", label: S.labels.howItWorks, sign: BookOpen },
  { id: "settings", label: S.headings.settings, sign: SettingsSign },
];

/** How far the running round is, on every page but its own. */
function Percent({ state }: { state: WorldState }) {
  const now = useNow();
  const round = state.rounds[state.currentRoundId ?? ""];
  if (round?.status !== "running") return null;
  return <span className="end num">{S.body.percentDone(roundProgress(state, round, now).percent)}</span>;
}

/** Beside a page: how far the round is, "Due" where a test's day has come, or a dot for what nobody has looked at yet. */
function Beside({
  state,
  page,
  on,
  news,
}: {
  state: WorldState;
  page: PageId;
  on: PageId | null;
  news: News;
}) {
  const note = navNote(state, page, news);
  if (!note) return null;
  if (note === S.body.roundMark && on === page) return null;
  return (
    <>
      <span className="sr">{note}</span>
      {note === S.body.roundMark ? (
        <Percent state={state} />
      ) : note === S.body.dueMark ? (
        <span className="end" aria-hidden="true">
          {S.labels.isDue}
        </span>
      ) : (
        <span className="dot" aria-hidden="true" />
      )}
    </>
  );
}

// On the Town page at #/town already (the window widened while it was open), a link to the same address changes nothing
// and the town would never open: it is #/town/ then.
const townHref = (): string => (location.hash === "#/town" ? "#/town/" : "#/town");

/** The app's name, which leads to the town, and at its right the connection while that isn't ordinary. */
function Brand({ word = null }: { word?: string | null }) {
  return (
    <div className="brand">
      <a className="home" href={townHref()} aria-label={S.labels.homeTown}>
        <img src="/icon.svg" alt="" />
        <span>{S.headings.app}</span>
      </a>
      <span className="word" role="status">
        {word}
      </span>
    </div>
  );
}

/**
 * The top of Settings' own menu, the name and the way back, and under it its parts. By itself it holds the place until that
 * page is here, and stays where the page broke.
 */
export function BackMenu({ state, children }: { state?: WorldState; children?: ReactNode }) {
  return (
    <nav className="menu" aria-label={S.headings.settings}>
      <Brand />
      <ul>
        <li>
          <a href={settingsOpenedFrom()}>
            <Ic of={ArrowLeft} />
            <span>{S.buttons.goBack}</span>
            {state ? <Percent state={state} /> : null}
          </a>
        </li>
      </ul>
      {children}
    </nav>
  );
}

/** Where the town stands in its card: its middle, a little from above. */
const CARD = { w: CARD_SHOWN, x: -24, y: -150 };

/**
 * The menu, at the left of every page: the way to a new round, the five places, help and settings, and at its foot the
 * owner's own town, which opens. Its name at the top leads there too.
 */
export function Menu({
  state,
  config,
  page,
  marked,
  news,
  word,
  foot,
}: {
  state: WorldState;
  config: ConfigView | null;
  page: PageId | null;
  /** The place the page belongs to: an open idea to the list it was opened from. */
  marked: PageId | null;
  news: News;
  /** What isn't ordinary about the connection, in a word; null while it is. */
  word: string | null;
  /** What stands at its foot beside the town itself, where the way to the town would lead nowhere. */
  foot?: ReactNode;
}) {
  const held = useHeldLights();
  const place = ({ id, label, sign }: Place) => (
    <li key={id}>
      <a href={`#/${id}`} aria-current={marked === id ? "page" : undefined} title={label}>
        <Ic of={sign} />
        <span>{label}</span>
        <Beside state={state} page={id} on={page} news={news} />
      </a>
    </li>
  );
  return (
    <nav className="menu" aria-label={S.labels.mainNav} data-over-town={foot !== undefined || undefined}>
      <Brand word={word} />
      <a
        className="new"
        href="#/briefs"
        aria-current={page === "briefs" ? "page" : undefined}
        title={S.headings.briefs}
      >
        <Ic of={Plus} />
        <span>{S.headings.briefs}</span>
      </a>
      <ul>{PLACES.map(place)}</ul>
      <ul>
        {HELP.map(place)}
        <UpdateLine state={state} />
      </ul>
      {foot !== undefined ? (
        foot
      ) : page === "briefs" ? null : (
        <a className="town" href={townHref()} aria-label={S.buttons.openTown}>
          <City state={state} lit={held ?? litAis(state, config)} at={CARD} card />
          <span className="name">
            {S.buttons.openTown}
            <Ic of={ArrowUpRight} />
          </span>
        </a>
      )}
    </nav>
  );
}
