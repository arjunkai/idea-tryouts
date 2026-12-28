import { describe, expect, it } from "vitest";
import type { WorldState } from "../state";
import { leagueTable, seasonAwards } from "./seasons";

/** A season's first rounds: who played in each, and whose ideas got how many points. */
const town = (towers: string[][]): WorldState => {
  const state = {
    roundOrder: towers.map((_, k) => `r${k + 1}`),
    rounds: {} as Record<string, unknown>,
    ideas: {} as Record<string, unknown>,
    towers: {
      mock: { id: "mock", policy: "mock", sharePrice: [100] },
      ollama: { id: "ollama", policy: "local", sharePrice: [100] },
    },
    agents: {
      tess: { id: "tess", towerId: "mock", active: true, seasonXp: 900, hiredRound: 0, awards: [] },
      bea: { id: "bea", towerId: "ollama", active: true, seasonXp: 100, hiredRound: 0, awards: [] },
    } as Record<string, unknown>,
    game: { seasons: [] },
    world: { seed: "s" },
  };
  towers.forEach((played, k) => {
    const id = `r${k + 1}`;
    state.rounds[id] = {
      id,
      number: k + 1,
      status: "finished",
      towers: played,
      roster: played.map((towerId) => ({ towerId, agentId: towerId === "mock" ? "tess" : "bea" })),
      ideaIds: played.map((t) => `${id}-${t}`),
    };
    for (const t of played)
      state.ideas[`${id}-${t}`] = {
        id: `${id}-${t}`,
        roundId: id,
        towerId: t,
        agentId: t === "mock" ? "tess" : "bea",
        mergedInto: null,
        // Practice's grades are the best ones, and win nothing.
        score: { overall: t === "mock" ? 4 : 2 },
        vote: "none",
        status: "none",
        buildingId: null,
        decision: null,
        grades: [],
        heldout: { grades: [], overall: null },
      };
  });
  return state as unknown as WorldState;
};

describe("who can win a season", () => {
  it("is no practice AI as soon as another played in it: its ideas never count", () => {
    const state = town([["mock"], ["mock"], ["ollama"], ["mock", "ollama"]]);
    const table = leagueTable(state, 1);
    expect(table.map((s) => s.towerId)).toEqual(["ollama"]);
    const prizes = seasonAwards(state, 1, table);
    expect(prizes.length).toBeGreaterThan(1);
    expect(new Set(prizes.map((a) => a.towerId))).toEqual(new Set(["ollama"]));
  });

  it("is practice in a town that has nobody else", () => {
    expect(leagueTable(town([["mock"], ["mock"]]), 1).map((s) => s.towerId)).toEqual(["mock"]);
  });
});
