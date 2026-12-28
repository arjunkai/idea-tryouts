import {
  type AgentState,
  type AppEvent,
  BALANCE,
  type RoundState,
  reduceEvents,
  TOWN_LEVELS,
  type TowerState,
  type WorldState,
} from "@agent-city/shared";
import { describe, expect, it } from "vitest";
import firstRound from "../../fixtures/events/first-round.jsonl?raw";
import seasonOne from "../../fixtures/events/season-one.jsonl?raw";
import { S } from "./strings";
import { aiNow, doesNow, pointsFor, SIZES, sizeAlso, townLine, townNews, townSize } from "./townwords";

const log = (raw: string): AppEvent[] =>
  raw
    .split("\n")
    .filter((l) => l.trim() !== "")
    .map((l) => JSON.parse(l) as AppEvent);
const first = log(firstRound);
const season = (): WorldState => reduceEvents(log(seasonOne));
const running = (): WorldState => {
  const drafts = first.filter((e) => e.type === "idea.drafted");
  return reduceEvents(first.filter((e) => e.seq <= (drafts[1]?.seq ?? 0)));
};

describe("the line at the top of the town", () => {
  it("is there while a round runs, with how far it is, and leads to it", () => {
    const state = running();
    const round = state.rounds[state.currentRoundId ?? ""] as RoundState;
    const line = townLine(state, state.lastTs);
    expect(line?.text).toMatch(new RegExp(`^Round ${round.number}, \\d+%$`));
    expect(line).toMatchObject({ to: "#/round" });
  });

  it("isn't there while nothing goes on", () => {
    expect(townLine(season(), Date.now())).toBeNull();
  });
});

describe("what comes up once and goes", () => {
  const stopped = (state: WorldState): TowerState => {
    const tower = Object.values(state.towers).find((t) => t.policy !== "mock") as TowerState;
    tower.totals.calls = 9;
    return Object.assign(tower, {
      opened: true,
      status: "maintenance",
      statusReason: "It broke.",
      backAt: null,
    });
  };

  it("names an AI that stopped, with why, and is the same news until something changes", () => {
    const state = season();
    expect(townNews(state, () => null)).toBeNull();
    const tower = stopped(state);
    const name = tower.name.replace(/ Tower$/, "");
    const news = townNews(state, () => "Service down");
    expect(news?.text).toBe(S.body.aiStoppedWhy(name, "service down"));
    expect(townNews(state, () => null)).toMatchObject({ key: news?.key, text: S.body.aiStopped(name) });
    tower.status = "for_lease";
    expect(townNews(state, () => null)?.key).not.toBe(news?.key);
  });
});

describe("how large the town is", () => {
  it("says the size, the points and what comes next, and at the largest that it is", () => {
    const state = season();
    const size = townSize(state);
    expect(SIZES).toHaveLength(8);
    expect(SIZES[size.size - 1]?.name).toBe(size.name);
    expect(size.points).toBe(state.town.points);
    expect(size.share).toBeGreaterThanOrEqual(0);
    expect(size.share).toBeLessThanOrEqual(1);
    expect(size.of).toBe(TOWN_LEVELS[size.size]?.points);
    state.town.level = 8;
    expect(townSize(state)).toMatchObject({ size: 8, share: 1, of: null });
  });

  it("says of every size what it takes beside its points, and leaves out what is there already (decision 620)", () => {
    const town = { testedIdeas: [] as string[], outcomeIdeas: [] as string[] };
    for (const l of TOWN_LEVELS)
      expect(sizeAlso({ town }, l.level) !== "", l.name).toBe(l.tested + l.outcomes > 0);
    expect(sizeAlso({ town }, 8)).toContain("3 ideas");
    town.testedIdeas.push("one", "two", "three");
    expect(sizeAlso({ town }, 6)).toBe("");
    expect(sizeAlso({ town }, 7)).not.toContain("tried out");
    town.outcomeIdeas.push("one", "two");
    expect(sizeAlso({ town }, 8)).toBe("");
  });

  it("lists everything that gives points, each with the number the rules give", () => {
    const given = pointsFor({ town: { profilePoints: true } } as unknown as Parameters<typeof pointsFor>[0]);
    expect(given.every((g) => g.n > 0 && g.what.length > 3)).toBe(true);
    const { points } = BALANCE.town;
    expect(given.map((g) => g.n).sort((a, b) => a - b)).toEqual(
      [
        points.round,
        points.shortlist,
        points.buildingCompleted,
        points.profile,
        points.seasonEnd,
        points.test,
        points.outcome,
      ].sort((a, b) => a - b),
    );
  });
});

describe("what an AI does now", () => {
  it("waits, works or stands still, and for how long", () => {
    const state = running();
    const mock = state.towers.mock as TowerState;
    const well = { word: null, until: null, trouble: false };
    expect(aiNow(state, mock, well)).toBe(S.body.pretendAnswers);
    const tower = { ...mock, id: "ollama", policy: "local", status: "open" } as TowerState;
    expect(aiNow(state, tower, well)).toBe(S.body.waitsForRound);
    // Open, and most of what it is asked goes wrong.
    expect(aiNow(state, tower, { word: "Keeps failing", until: null, trouble: true })).toBe("Keeps failing");
    const round = state.rounds[state.currentRoundId ?? ""] as RoundState;
    round.towers = [...round.towers, "ollama"];
    expect(aiNow(state, tower, well)).toBe(S.body.aiAtWork(round.number));
    tower.status = "power_cut";
    const out = { word: "Not running", until: null, trouble: true };
    expect(aiNow(state, tower, out)).toBe("Not running");
    expect(aiNow(state, tower, { ...out, word: "At its limit", until: "4 PM" })).toBe(
      "At its limit, until 4 PM",
    );
  });

  // "Framing the problem" and "Waiting for a free slot" stood on people's cards (the owner's city, 2026-12-26).
  it("says what somebody does in the words Rounds has for it", () => {
    const state = running();
    const its = state.rounds[state.currentRoundId ?? ""] as RoundState;
    const who = Object.values(state.agents).find((a) => its.towers.includes(a.towerId)) as AgentState;
    const said = (["waiting", "thinking", "writing", "critiquing", "grading"] as const).map((activity) => {
      who.activity = { ...who.activity, state: activity, label: "Framing the problem" };
      return doesNow(state, who.id);
    });
    expect(said).toEqual(["Waiting", "Thinking", "Writing", "Arguing", "Grading"]);
    // Between two steps of a round they wait for the others; the card said "Waiting for a round" in the middle of one.
    who.activity = { ...who.activity, state: "idle" };
    expect(doesNow(state, who.id)).toBe("Waiting");
    who.activity = { ...who.activity, state: "done" };
    expect(doesNow(state, who.id)).toBe("Handed in");
    its.towers = its.towers.filter((t) => t !== who.towerId);
    expect(doesNow(state, who.id)).toBeNull();
    who.activity = { ...who.activity, state: "idle" };
    expect(doesNow(state, who.id)).toBeNull();
  });
});
