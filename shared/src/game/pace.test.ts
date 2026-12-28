import { describe, expect, it } from "vitest";
import { ROUND_STEPS } from "../domain";
import {
  expectedSeconds,
  practiceSeconds,
  roundPace,
  roundProgress,
  secondsLeft,
  stepIsLate,
  stepShare,
  tokenPace,
} from "./pace";

const town = (ratios: number[], said = 100) => {
  const rounds: Record<string, unknown> = {};
  const roundOrder = ratios.map((r, i) => {
    rounds[`r${i}`] = {
      status: "finished",
      startedAt: 0,
      finishedAt: r * said * 1000,
      estimate: { a: { seconds: said }, b: { seconds: said / 2 } },
    };
    return `r${i}`;
  });
  return { roundOrder, rounds } as unknown as Parameters<typeof roundPace>[0];
};

describe("how far along a round is", () => {
  type World = Parameters<typeof roundProgress>[0];
  type Round = Parameters<typeof roundProgress>[1];
  const people = ["ann", "ben", "cas", "dee"];
  const none = {
    roundOrder: [],
    rounds: {},
    ideas: Object.fromEntries(people.map((agentId) => [agentId, { agentId, mergedInto: null, grades: [] }])),
    towers: {},
    agents: {},
  } as unknown as World;
  const at = (step: string, stepAt: number | undefined, seconds = 1000, more: object = {}) =>
    ({
      id: "r",
      status: "running",
      step,
      stepAt,
      estimate: { a: { seconds } },
      ideaIds: [],
      roster: people.map((agentId) => ({ agentId, towerId: "a", mock: false })),
      jury: [],
      league: "real",
      settings: { ideasPerAgent: 1, paidPeers: true },
      ...more,
    }) as unknown as Round;

  it("counts what has come in where that is further: never 7% beside 19 of 23 written", () => {
    const wrote = (n: number, now = 0) =>
      roundProgress(none, at("draft", 0, 1000, { ideaIds: people.slice(0, n) }), now);
    expect(wrote(0).inStep).toBe(0);
    expect(wrote(2).inStep).toBe(0.5);
    expect(wrote(3).inStep).toBe(0.75);
    // All four are in, and the step has not ended yet: short of its end.
    expect(wrote(4).percent).toBeLessThan(roundProgress(none, at("duplicates", 0), 0).percent);
    // Nothing in after a while: the time says how far.
    expect(wrote(0, 100_000).inStep).toBeGreaterThan(0);
    expect(wrote(3, 100_000).inStep).toBe(0.75);
  });

  it("waits for nobody whose AI has stopped, as the count beside it doesn't", () => {
    const stopped = {
      ...none,
      towers: { a: { status: "open" }, b: { status: "on_break" } },
      agents: Object.fromEntries(
        people.map((id) => [id, { activity: { state: id === "dee" ? "blocked" : "drafting" } }]),
      ),
    } as unknown as World;
    const roster = people.map((agentId) => ({
      agentId,
      towerId: agentId === "dee" ? "b" : "a",
      mock: false,
    }));
    const two = at("draft", 0, 1000, { roster, ideaIds: ["ann", "ben"] });
    expect(roundProgress(stopped, two, 0).inStep).toBeCloseTo(2 / 3);
    // What they had handed in before it stopped still counts.
    const three = at("draft", 0, 1000, { roster, ideaIds: ["ann", "ben", "dee"] });
    expect(roundProgress(stopped, three, 0).inStep).toBe(0.75);
  });

  it("counts the grades given, without an idea that was the same as another", () => {
    const ideas = Object.fromEntries(
      people.map((agentId, k) => [
        `i${k}`,
        {
          agentId,
          mergedInto: k === 3 ? "i0" : null,
          grades: k === 0 ? people.slice(1).map((graderId) => ({ graderId })) : [],
        },
      ]),
    );
    const state = { ...none, ideas, towers: { a: { policy: "local" } } } as unknown as World;
    // Three ideas are graded by three people each, and one of the three has all of its grades.
    const vote = at("vote", 0, 1000, { ideaIds: Object.keys(ideas) });
    expect(roundProgress(state, vote, 0).inStep).toBeCloseTo(1 / 3);
  });

  it("goes on with the time spent in a step, and never past the step's own end", () => {
    const start = roundProgress(none, at("draft", 0), 0);
    const later = roundProgress(none, at("draft", 0), 100_000);
    const stuck = roundProgress(none, at("draft", 0), 9_000_000);
    const next = roundProgress(none, at("duplicates", 0), 0);
    expect(start.percent).toBeLessThan(later.percent);
    expect(later.percent).toBeLessThan(stuck.percent);
    expect(stuck.percent).toBeLessThan(next.percent);
  });

  it("never goes back from one step to the next, and never says 100 while it runs", () => {
    let last = -1;
    for (const step of ROUND_STEPS)
      for (const now of [0, 50_000, 9_000_000]) {
        const { percent } = roundProgress(none, at(step, 0), now);
        expect(percent).toBeGreaterThanOrEqual(last);
        expect(percent).toBeLessThan(100);
        last = percent;
      }
  });

  it("goes by the steps alone where there is no time to go by: a practice round, a round from before", () => {
    expect(roundProgress(none, at("vote", 0, 0), 9_000_000)).toEqual(
      roundProgress(none, at("vote", 0, 0), 0),
    );
    expect(roundProgress(none, at("vote", undefined), 9_000_000).inStep).toBe(0);
  });

  describe("and how long it still takes", () => {
    const min = 60_000;
    const state = { ...none, calls: {}, currentRoundId: null, judges: {} } as unknown as Parameters<
      typeof secondsLeft
    >[0];
    /** A round said to take ten minutes, whose grading began `began` minutes after its start. */
    const grading = (began: number): Parameters<typeof secondsLeft>[1] =>
      at("vote", began * min, 600, { startedAt: 0, finishedAt: null }) as Parameters<typeof secondsLeft>[1];
    const left = (began: number, now: number): number =>
      (secondsLeft(state, grading(began), now * min) ?? 0) / 60;

    it("is what the estimate has left while the round keeps to it", () => {
      expect(left(5.6, 7.6)).toBeGreaterThan(1.8);
      expect(left(5.6, 7.6)).toBeLessThan(3);
    });

    it("grows with how late the round is so far, and shrinks where it is early", () => {
      expect(left(20, 22)).toBeGreaterThan(2 * left(5.6, 7.6));
      expect(left(0.2, 0.4)).toBeLessThan(1.5);
    });

    it("isn't said once a step takes far longer than it should: two minutes stood there for eighteen", () => {
      expect(stepIsLate(state, grading(5.6), 9 * min)).toBe(false);
      expect(stepIsLate(state, grading(5.6), 13 * min)).toBe(true);
      expect(secondsLeft(state, grading(5.6), 13 * min)).toBeNull();
      // Nor of a practice round, which has no estimate.
      const practice = { ...grading(1), estimate: { a: { seconds: 0 } } } as unknown as Parameters<
        typeof secondsLeft
      >[1];
      expect(secondsLeft(state, practice, 2 * min)).toBeNull();
    });
  });

  it("is whole once the round has ended, and its steps' shares make one", () => {
    expect(roundProgress(none, { ...at("summary", 0), status: "finished" }, 0).percent).toBe(100);
    expect(ROUND_STEPS.reduce((sum, s) => sum + stepShare(s), 0)).toBeCloseTo(1);
  });
});

describe("the tokens a tower takes against its estimate", () => {
  const rounds = (used: Array<{ calls: number; tokens: number } | null>) =>
    ({
      roundOrder: used.map((_, i) => `r${i}`),
      rounds: Object.fromEntries(
        used.map((u, i) => [
          `r${i}`,
          {
            status: "finished",
            estimate: { a: { calls: 10, tokens: 1000, seconds: 1 } },
            usage: u ? { a: u } : {},
          },
        ]),
      ),
    }) as unknown as Parameters<typeof tokenPace>[0];
  it("is worked out call for call, so a tower stopped half way counts for what it did", () => {
    expect(
      tokenPace(
        rounds([{ calls: 10, tokens: 1300 }, { calls: 5, tokens: 650 }, null, { calls: 10, tokens: 1300 }]),
        "a",
      ),
    ).toBeCloseTo(1.3);
  });
  it("says nothing on fewer than three rounds, or of a tower with none", () => {
    expect(tokenPace(rounds([{ calls: 10, tokens: 2000 }]), "a")).toBe(1);
    expect(tokenPace(rounds([null, null, null]), "b")).toBe(1);
  });
});

describe("how long this town's rounds take against their estimate", () => {
  it("says nothing until three rounds have run", () => {
    expect(roundPace(town([]))).toBe(1);
    expect(roundPace(town([2, 2]))).toBe(1);
    expect(roundPace(town([2, 2, 2]))).toBe(2);
  });
  it("takes the middle of the last ten, so one stuck round does not move it", () => {
    expect(roundPace(town([1.4, 30, 1.2]))).toBe(1.4);
    expect(roundPace(town([9, 9, 9, ...Array(10).fill(1.5)]))).toBe(1.5);
  });
  it("stays within reason", () => {
    expect(roundPace(town([50, 50, 50]))).toBe(4);
    expect(roundPace(town([0.01, 0.01, 0.01]))).toBe(0.4);
  });
  it("leaves practice rounds out, and reads only the rounds before one", () => {
    expect(roundPace(town([0, 0, 0, 0], 0))).toBe(1);
    expect(roundPace(town([2, 2, 2, 5, 5, 5, 5]), "r3")).toBe(2);
  });
  it("is the slowest tower's time, at that pace", () => {
    expect(expectedSeconds({ a: { seconds: 60 }, b: { seconds: 100 } }, 1.5)).toBe(150);
    expect(expectedSeconds({}, 2)).toBe(0);
  });
});

it("knows that a town's first practice round is a slow one, and only that one", () => {
  expect(practiceSeconds(town([]))).toBeGreaterThan(60);
  expect(practiceSeconds(town([1]))).toBe(0);
});
