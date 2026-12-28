import type { AgentState, WorldState } from "@agent-city/shared";
import { describe, expect, it } from "vitest";
import { theirRounds, wholeThought } from "./theirrounds";

describe("a note somebody wrote down, cut off at its limit", () => {
  it("ends where a thought does", () => {
    expect(
      wholeThought(
        "Blind callers need live support to navigate tech barriers; five static answers won't solve safety issues like wrong medication dosages, and teams won't pay for",
      ),
    ).toBe(
      "Blind callers need live support to navigate tech barriers; five static answers won’t solve safety issues like wrong medication dosages.",
    );
  });

  it("stays as it is when it is whole, and says that something is missing where there is no better end", () => {
    expect(wholeThought("Labs won't pay twice.")).toBe("Labs won’t pay twice.");
    expect(wholeThought("Freelancers buy what a client asks them to have before the first inv")).toBe(
      "Freelancers buy what a client asks them to have before the first…",
    );
  });
});

describe("what somebody did, round by round (decision 624)", () => {
  const round = (number: number, over: object = {}) => ({
    id: `r${number}`,
    number,
    status: "finished",
    gradesHidden: false,
    ideaIds: [`i${number}`],
    startedAt: number,
    finishedAt: number,
    ...over,
  });
  const idea = (n: number, agentId = "a1") => ({
    id: `i${n}`,
    agentId,
    roundId: `r${n}`,
    mergedInto: null,
    vote: "none",
    flagged: false,
  });
  const state = {
    rounds: {
      r1: round(1),
      r2: round(2, { gradesHidden: true }),
      r3: round(3),
      r4: round(4),
      r5: round(5, { status: "running" }),
    },
    roundOrder: ["r1", "r2", "r3", "r4", "r5"],
    ideas: { i1: idea(1), i2: idea(2), i4: idea(4, "somebody else"), i5: idea(5) },
    ideaOrder: ["i1", "i2", "i4", "i5"],
    ownIdeas: {},
    game: { seasons: [] },
  } as unknown as WorldState;
  const agent = {
    id: "a1",
    awards: [
      { award: "Idea of the Round", kind: "headline", roundId: "r1" },
      { award: "Sharpest Critic", kind: "headline", roundId: "r2" },
      { award: "Loudest Tie", kind: "silly", roundId: "r1" },
    ],
    notebook: [
      { id: "n1", text: "Bakers pay before Easter.", addedRound: 1 },
      { id: "n2", text: "Nobody wants a second app.", addedRound: 2 },
    ],
    history: [
      { ts: 0, round: 0, text: "Joined Ollama as Intern." },
      { ts: 1, round: 1, text: "Reached level 3.", kind: "level" },
      { ts: 1, round: 1, text: "Reached level 4.", kind: "level" },
      { ts: 2, round: 2, text: "Reached level 5.", kind: "level" },
      { ts: 3, round: 3, text: "Promoted from Intern to Junior." },
    ],
  } as unknown as AgentState;
  const { rounds, start, kept } = theirRounds(state, agent);
  const at = (n: number) => rounds.find((r) => r.round.number === n);

  it("puts what they learned, won and reached under the round it came from, the newest first", () => {
    expect(rounds.map((r) => r.round.number)).toEqual([3, 2, 1]);
    expect(at(1)).toMatchObject({
      waits: false,
      learned: ["Bakers pay before Easter."],
      won: ["Idea of the Round"],
      level: 4,
    });
    expect(at(1)?.idea?.id).toBe("i1");
    expect(at(3)).toMatchObject({ idea: null, also: ["Promoted from Intern to Junior"] });
    expect(start).toEqual([{ ts: 0, text: "Joined Ollama as Intern" }]);
  });

  it("tells nothing of a round that waits for the owner's answers but the idea's name", () => {
    expect(at(2)?.idea?.id).toBe("i2");
    expect(at(2)).toMatchObject({ waits: true, learned: [], won: [], level: null, also: [] });
    // And says so once, where something was learned in it: a tester looked for it in vain.
    expect(kept).toBe(true);
    const told = {
      ...agent,
      notebook: agent.notebook.slice(0, 1),
      awards: agent.awards.slice(0, 1),
      history: agent.history.filter((h) => h.round !== 2),
    } as AgentState;
    expect(theirRounds(state, told).kept).toBe(false);
  });

  it("leaves out a round that is running, and one they had no part in", () => {
    expect(at(5)).toBeUndefined();
    expect(at(4)).toBeUndefined();
  });
});
