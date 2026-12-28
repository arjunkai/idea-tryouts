import {
  type AppEvent,
  type FeedItem,
  type IdeaState,
  reduceEvents,
  type WorldState,
} from "@agent-city/shared";
import { describe, expect, it } from "vitest";
import cloudTowers from "../../fixtures/events/cloud-towers.jsonl?raw";
import firstRound from "../../fixtures/events/first-round.jsonl?raw";
import seasonOne from "../../fixtures/events/season-one.jsonl?raw";
import { feedLines } from "./feedlines";
import { S } from "./strings";
import { shortName } from "./words";

const reduced = (raw: string): WorldState =>
  reduceEvents(
    raw
      .split("\n")
      .filter((l) => l.trim() !== "")
      .map((l) => JSON.parse(l) as AppEvent),
  );
const world = (): WorldState => reduced(seasonOne);

describe("the feed", () => {
  const state = world();
  const tower = state.towerOrder[0] as string;
  const name = (state.towers[tower]?.name ?? "").replace(/ Tower$/, "");
  let seq = 1_000_000;
  const item = (kind: string, text: string, more: Partial<FeedItem> = {}): FeedItem => {
    seq += 1;
    return {
      seq,
      ts: seq,
      roundId: null,
      towerId: tower,
      agentId: null,
      level: "milestone",
      kind,
      text,
      ...more,
    };
  };
  const failed = () =>
    item("call.failed", "A background call failed. X is rate limited. Back in 3 seconds. (org_77 quota)");

  it("says a problem once, with how many times, and never the provider's own text", () => {
    const lines = feedLines(
      state,
      [failed(), failed(), item("tower.status_changed", "T is open."), failed()],
      18,
    );
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ text: S.body.feedProblem(name, S.body.whyRate), times: 3 });
    expect(
      feedLines(state, [...state.feed, failed()], 500)
        .map((l) => l.text)
        .join(" "),
    ).not.toMatch(/org_77|\(400\)/);
  });

  it("names an AI that stopped once, whatever the server's line begins with", () => {
    const full = state.towers[tower]?.name ?? "";
    const said = (kind: string, text: string): string | undefined =>
      feedLines(state, [item(kind, text)], 9)[0]?.text;
    const plan = S.body.feedProblem(name, S.body.whyPlan);
    expect(
      said("usage.limit_hit", `${full} stops. Your Claude plan's 5-hour session limit is used up.`),
    ).toBe(plan);
    expect(
      said("tower.status_changed", `${full}: On a break. Your Claude plan's weekly limit is used up.`),
    ).toBe(plan);
    // One no short reason is known for keeps its own first sentence.
    expect(said("usage.limit_hit", `${full} stops. Nothing goes today. Try tomorrow.`)).toBe(
      S.body.feedProblem(name, "Nothing goes today"),
    );
    expect(said("tower.status_changed", `${full} is connected.`)).toBe(`${name} is connected`);
  });

  it("tells only what somebody would tell", () => {
    for (const quiet of [
      item("notebook.updated", "Bea's notebook: 2 lessons written, 0 dropped."),
      item("town.district_named", "A district gets its name: Downtown."),
      item("evidence.run_finished", "Evidence checks finished for 4 ideas, in 280 calls."),
      item("evidence.headtohead_offered", "Season 1 is over. Head-to-head on 8 ideas is ready under Saved."),
      item("lab.panel_selftest", "The customer panel's practice self-test ran."),
      item("call.finished", "Pizza for Bea at Ollama Tower: 900 tokens."),
      item("usage.limit_cleared", "Groq Tower is open again."),
      item("a.kind_to_come", "Something new."),
    ])
      expect(feedLines(state, [quiet], 18), quiet.kind).toEqual([]);
    // Nothing the app no longer has is named, in any recorded town.
    for (const town of [state, reduced(firstRound), reduced(cloudTowers)])
      expect(
        feedLines(town, town.feed, 2000)
          .map((l) => l.text)
          .join("\n"),
      ).not.toMatch(/office vote|head-to-head|evidence|brief|tower|grader lab|autoplay|shortlist|pizza/i);
  });

  it("says who wrote what by its one name, with no letter, and leads there", () => {
    const lines = feedLines(state, state.feed, 2000);
    expect(lines.length).toBeGreaterThan(10);
    expect(lines.map((l) => l.text).join("\n")).not.toMatch(/\b(with|gives|lands) .*an? [A-F][+-]?$/m);
    const wrote = lines.find((l) => l.text.includes(" wrote "));
    const id = decodeURIComponent((wrote?.href ?? "").replace("#/board/", ""));
    const idea = state.ideas[id] as IdeaState;
    expect(wrote?.text).toBe(
      S.body.feedWrote(state.agents[idea.agentId]?.profile.name ?? "", shortName(idea.current.title)),
    );
  });

  it("says nothing of a hidden round's result", () => {
    const held = world();
    const round = held.rounds[held.roundOrder.at(-1) ?? ""] as WorldState["rounds"][string];
    round.gradesHidden = true;
    const lines = feedLines(
      held,
      held.feed.filter((f) => f.roundId === round.id),
      500,
    );
    expect(lines.map((l) => l.text)).toContain(`Round ${round.number} done`);
    expect(lines.some((l) => /winner|comes first|Idea of the Round/.test(l.text))).toBe(false);
  });
});
