import { type FeedItem, feedLineShown, gradesHidden, type WorldState } from "@agent-city/shared";
import { plainRunEnd, plainStop } from "./plainstop";
import { S } from "./strings";
import { quotes, shortName } from "./words";

/**
 * What the feed says (the design of 2026-12-26): only what somebody would tell. Who wrote what, who won, what an AI
 * couldn't do, who went up a level; each once with how many times it came, and never a provider's own text. The rest of
 * what the town writes down (a district's name, a lesson, a delivery, a check) stands where it is about. Each line leads
 * there. Pure, and tested.
 */
export interface FeedLine {
  key: number;
  text: string;
  ts: number;
  times: number;
  /** The page of what it is about; null where there is none. */
  href: string | null;
}

/** "Ollama" for Ollama Tower: in a list of news the word "Tower" is on every other line. */
export const shortTower = (name: string): string => name.replace(/ Tower$/, "");

/** How far apart the same words may stand and still be one line: about 35 in a row once said one thing. */
const NEAR = 9;

const PROBLEMS = new Set(["call.failed", "usage.limit_hit"]);

/** Every kind of line there is; one that isn't here is no news. */
const TOLD: ReadonlySet<string> = new Set([
  "round.started",
  "round.finished",
  "round.aborted",
  "round.graded_again",
  "round.tower_skipped",
  "round.slept",
  "idea.drafted",
  "award.given",
  "agent.level_up",
  "staff.promoted",
  "season.ended",
  "town.level_up",
  "autoplay.changed",
  "note.captured",
  "tower.status_changed",
  ...PROBLEMS,
]);

/** Whether a line is told. That an AI can answer again is no news: a day of it was half the feed. */
const isTold = (item: FeedItem): boolean =>
  TOLD.has(item.kind) &&
  !(item.kind === "tower.status_changed" && / is open( again)?\.$/.test(item.text)) &&
  // One model's free day used up while the AI goes on with another.
  !(item.kind === "usage.limit_hit" && item.level === "detail");

const place = (page: string, id?: string | null): string =>
  id ? `#/${page}/${encodeURIComponent(id)}` : `#/${page}`;

function hrefOf(state: WorldState, item: FeedItem): string | null {
  if (item.ideaId && state.ideas[item.ideaId]) return place("board", item.ideaId);
  if (item.kind === "season.ended") return place("round", "seasons");
  if (item.kind === "town.level_up") return place("town");
  if (PROBLEMS.has(item.kind) || item.kind.startsWith("tower."))
    return item.towerId ? place("usage", item.towerId) : place("usage");
  if (item.agentId && state.agents[item.agentId]) return place("agents", item.agentId);
  if (item.kind === "note.captured") return place("briefs");
  if (item.roundId && state.rounds[item.roundId]) return place("round", item.roundId);
  return null;
}

/** Why an AI stopped, without the name and the sign the server's line begins with: "Claude Tower stops. Your plan's…". */
function reasonOf(state: WorldState, item: FeedItem): string {
  const name = state.towers[item.towerId ?? ""]?.name ?? "";
  const rest = name !== "" && item.text.startsWith(name) ? item.text.slice(name.length) : "";
  const lead = /^(?:: [^.]+| stops)\. (?=\S)/;
  return lead.test(rest) ? rest.replace(lead, "") : item.text;
}

/** One line's words, with no full stop. */
function words(state: WorldState, item: FeedItem): string {
  const tower = shortTower(state.towers[item.towerId ?? ""]?.name ?? "");
  const round = state.rounds[item.roundId ?? ""];
  const own = (text: string): string => {
    let t = text;
    for (const id of state.towerOrder) {
      const name = state.towers[id]?.name ?? "";
      if (name.endsWith(" Tower")) t = t.replaceAll(name, shortTower(name));
    }
    return t.replace(/\.$/, "");
  };
  switch (item.kind) {
    case "round.started":
      return S.body.feedRoundStarts(round?.number ?? 0);
    case "round.finished": {
      if (!round || gradesHidden(state, round.id)) return S.body.feedRoundDone(round?.number ?? 0);
      if ((round.summary?.topGroup.length ?? 0) > 1) return S.body.feedRoundTied(round.number);
      const first = round.summary?.winnerTitle;
      return first
        ? S.body.feedRoundWon(round.number, shortName(first))
        : S.body.feedRoundEmpty(round.number);
    }
    case "round.aborted":
      return S.body.feedRoundStopped(round?.number ?? 0);
    case "round.tower_skipped":
      return S.body.feedSatOut(tower);
    case "usage.limit_hit":
      return S.body.feedProblem(tower, plainStop(reasonOf(state, item)));
    case "idea.drafted": {
      // By the name it has now: a writer may rename an idea, and the lists have the new one.
      const idea = state.ideas[item.ideaId ?? ""];
      const who = state.agents[item.agentId ?? ""]?.profile.name;
      return idea && who ? S.body.feedWrote(who, shortName(idea.current.title)) : "";
    }
    case "call.failed":
      return tower ? S.body.feedProblem(tower, plainStop(item.text)) : S.body.feedCallFailed;
    case "tower.status_changed":
      return / is connected\.$/.test(item.text)
        ? own(item.text)
        : S.body.feedProblem(tower, plainStop(reasonOf(state, item)));
    case "autoplay.changed":
      return (
        plainRunEnd(item.text.replace(/^Autoplay (starts|stops)\. /, ""))
          .split(". ")[0]
          ?.replace(/\.$/, "") ?? ""
      );
    // The first of what was written down: the prize and whose it is, how large the town is.
    default:
      return own(item.text).split(/(?<=[a-z0-9”])\. /)[0] ?? "";
  }
}

/** The lines to show, newest first. */
export function feedLines(state: WorldState, items: readonly FeedItem[], most: number): FeedLine[] {
  const out: FeedLine[] = [];
  // Past the last line that shows, what follows can still be one of them again.
  for (let i = items.length - 1; i >= 0 && out.length < most + NEAR; i--) {
    const item = feedLineShown(state, items[i] as FeedItem);
    if (!item || !isTold(item)) continue;
    const text = quotes(words(state, item));
    if (text === "") continue;
    const same = out.slice(-NEAR).find((l) => l.text === text);
    if (same) same.times += 1;
    else out.push({ key: item.seq, text, ts: item.ts, times: 1, href: hrefOf(state, item) });
  }
  return out.slice(0, most);
}
