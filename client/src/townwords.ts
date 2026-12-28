import {
  BALANCE,
  isSite,
  levelInfo,
  nextLevelNeeds,
  roundProgress,
  roundStatus,
  TOWN_LEVELS,
  type TowerState,
  type TownThing,
  townStatus,
  type WorldState,
} from "@agent-city/shared";
import { shortTower } from "./feedlines";
import { S } from "./strings";

/** What the town's page says: the line at the top, what comes up once and goes, its card, and an AI's panel. Pure, and tested. */

const lower = (text: string): string => text.replace(/^./, (c) => c.toLowerCase());

/** The line at the top, for as long as something goes on: a round, checks, a test of the judges. */
export type TownLine = { text: string; to: string } | { text: string; stop: "checks" };
export function townLine(state: WorldState, now: number): TownLine | null {
  const status = roundStatus(state);
  const round = state.rounds[state.currentRoundId ?? ""];
  if (status.kind === "round" && round?.status === "running")
    return { text: S.body.townRound(round.number, roundProgress(state, round, now).percent), to: "#/round" };
  if (status.kind === "evidence") return { text: S.body.checkingIdeas(status.ideas), stop: "checks" };
  if (status.kind === "lab" || status.kind === "lab_starting" || status.kind === "lab_job")
    return { text: S.body.testingJudges, to: "#/lab/tests" };
  return null;
}

/**
 * What an AI that stopped, or keeps failing, is said to have done: once, and then its building and Usage say it. `key` is
 * the same for as long as it is the same news. `why` gives the reason in the app's own few words.
 */
export function townNews(
  state: WorldState,
  why: (tower: TowerState) => string | null,
): { key: string; text: string; to: string | null } | null {
  const said = townStatus(state);
  const name = (id: string): string => shortTower(state.towers[id]?.name ?? id);
  const reason = (id: string): string | null => {
    const tower = state.towers[id];
    return tower ? why(tower) : null;
  };
  if (said.kind === "tower") {
    const what = reason(said.towerId);
    return {
      key: `${said.towerId}:${said.status}:${said.since}`,
      text: what
        ? S.body.aiStoppedWhy(name(said.towerId), lower(what))
        : S.body.aiStopped(name(said.towerId)),
      to: null,
    };
  }
  if (said.kind === "towers")
    return {
      key: `${said.towerIds.join(",")}:${said.since}`,
      text: S.body.aisStopped(said.towerIds.length),
      to: "#/usage",
    };
  if (said.kind === "failing") {
    const key = said.items.map((i) => `${i.towerId}:failing:${i.model}:${i.round}`).join(",");
    const first = said.items[0];
    if (!first) return null;
    const what = reason(first.towerId);
    return said.items.length > 1
      ? { key, text: S.body.aisFail(said.items.length), to: "#/usage" }
      : {
          key,
          text: what
            ? S.body.aiFailsWhy(name(first.towerId), lower(what))
            : S.body.aiFails(name(first.towerId)),
          to: `#/usage/${encodeURIComponent(first.towerId)}`,
        };
  }
  return null;
}

/** How large the town is, and how far to the next size. `share` is what its bar shows. */
export interface TownSize {
  size: number;
  name: string;
  points: number;
  share: number;
  /** The points of the next size; null at the largest. */
  of: number | null;
}
export function townSize(state: Pick<WorldState, "town">): TownSize {
  const at = levelInfo(state.town.level);
  const needs = nextLevelNeeds(state.town);
  const { points } = state.town;
  return {
    size: at.level,
    name: at.name,
    points,
    share: needs ? Math.min(1, Math.max(0, (points - at.points) / (needs.next.points - at.points))) : 1,
    of: needs?.next.points ?? null,
  };
}

/** Every size the town can have, with what comes with it. */
export const SIZES = TOWN_LEVELS.map((l) => ({ size: l.level, name: l.name, at: l.points }));

/** What a size still takes beside its points; "" when points are all. */
export function sizeAlso(
  state: { town: Pick<WorldState["town"], "testedIdeas" | "outcomeIdeas"> },
  size: number,
): string {
  const { tested, outcomes } = levelInfo(size);
  return S.body.sizeAlso(
    Math.max(0, tested - state.town.testedIdeas.length),
    Math.max(0, outcomes - state.town.outcomeIdeas.length),
  );
}

/** What gives the town points, the small and frequent things first; `had` for what comes once and has come. */
export function pointsFor(
  state: Pick<WorldState, "town">,
  balance: typeof BALANCE = BALANCE,
): Array<{ what: string; n: number; had?: boolean }> {
  const { points: p, outcomeAfterDays } = balance.town;
  return [
    { what: S.body.pointsRound, n: p.round },
    { what: S.body.pointsSave(p.shortlistsPerSeason), n: p.shortlist },
    { what: S.body.pointsBuilding, n: p.buildingCompleted },
    { what: S.body.pointsAbout, n: p.profile, had: state.town.profilePoints },
    { what: S.body.pointsSeason, n: p.seasonEnd },
    { what: S.body.pointsTest, n: p.test },
    { what: S.body.pointsOutcome(Math.round(outcomeAfterDays / 7)), n: p.outcome },
  ];
}

/** What an AI does at this moment, for its panel, in a few words: at work, waiting for a round, or stopped, and by what. */
export function aiNow(
  state: WorldState,
  tower: TowerState,
  /** How it is (`aistate.tsx`): in a word where something keeps it from answering, till when, and whether that needs the owner. */
  is: { word: string | null; until: string | null; trouble: boolean },
): string {
  if (tower.policy === "mock") return S.body.pretendAnswers;
  // One that is open and keeps failing says so as well: "Waiting for a round" stood there in red (2026-12-27).
  if (is.word !== null && (is.trouble || tower.status !== "open"))
    return is.until ? S.body.stopUntil(is.word, is.until) : is.word;
  const round = state.rounds[state.currentRoundId ?? ""];
  return round?.status === "running" && round.towers.includes(tower.id)
    ? S.body.aiAtWork(round.number)
    : S.body.waitsForRound;
}

/** What somebody is doing, in the words Rounds has for it; null while no round has them. */
export function doesNow(
  state: Pick<WorldState, "agents" | "rounds" | "currentRoundId">,
  agentId: string,
): string | null {
  const who = state.agents[agentId];
  const round = state.rounds[state.currentRoundId ?? ""];
  const inIt = round?.status === "running" && who !== undefined && round.towers.includes(who.towerId);
  switch (who?.activity.state) {
    case "waiting":
      return S.body.runWaits;
    case "thinking":
      return S.body.doesThink;
    case "writing":
      return S.body.phaseWriting;
    case "critiquing":
      return S.body.doesArgue;
    case "grading":
      return S.body.phaseGrading;
    // Their part is done and the others are still at theirs: the card said "Waiting for a round" in the middle of one.
    case "done":
      return inIt ? S.body.doesHandedIn : null;
    default:
      return inIt ? S.body.runWaits : null;
  }
}

/** What a thing in the town is called, on its name there and at the head of its panel. */
export function thingTitle(thing: Pick<TownThing, "kind" | "name">): string {
  switch (thing.kind) {
    case "pizzeria":
      return S.headings.pizzeria;
    case "noticeboard":
      return S.headings.noticeboard;
    case "delivery":
      return S.headings.deliveryTo(shortTower(thing.name));
    case "tower":
    case "site":
      return shortTower(thing.name);
    default:
      return thing.name;
  }
}

/** An AI in the town that nobody has connected: a building site, or one that never answered. */
export const isWaiting = (tower: TowerState): boolean => isSite(tower);

/** A stopped AI's sign on its name in the town, in a few words. */
export const SHORT_SIGNS: Record<string, string> = {
  short_staffed: S.labels.signBusy,
  on_break: S.labels.signBreak,
  closed_week: S.labels.signClosed,
  budget_frozen: S.labels.signFrozen,
  maintenance: S.labels.signRepairs,
  power_cut: S.labels.signNoPower,
};
