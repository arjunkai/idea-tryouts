import { describe, expect, it } from "vitest";
import type { FrameOutput } from "../tasks";
import { divergeThenWrite, frameThenWrite, rarityAgainst, shortlistTitles } from "./drafting";

const frame: FrameOutput = {
  problems: ["On Sunday a renter paid $45 for a drill he will use twice."],
  rough: ["a", "b", "c"],
  candidates: [
    {
      title: "Like the town",
      oneLiner: "x",
      problem: 1,
      changes: "user",
      constraint: "c",
      borrowed: "b",
      paysToday: true,
      testable: true,
      typicality: 0.1,
    },
    {
      title: "Unlike it",
      oneLiner: "y",
      problem: 1,
      changes: "user",
      constraint: "c",
      borrowed: "b",
      paysToday: true,
      testable: true,
      typicality: 0.9,
    },
    {
      title: "Fails a gate",
      oneLiner: "z",
      problem: 1,
      changes: "user",
      constraint: "c",
      borrowed: "b",
      paysToday: false,
      testable: true,
      typicality: 0.0,
    },
  ],
};

describe("frame, pick, write (decision 199)", () => {
  it("measures rarity as one minus the nearest recent idea's similarity, or nothing to compare", () => {
    expect(rarityAgainst([[1, 0]], [])).toEqual([null]);
    const [r] = rarityAgainst(
      [[1, 0]],
      [
        [0, 1],
        [1, 0],
      ],
    );
    expect(r).toBeCloseTo(0, 6);
  });

  it("writes the candidate least like the town's ideas among those passing the gates, in one embedding call", async () => {
    const calls: string[][] = [];
    const vec: Record<string, number[]> = {
      "Like the town. x": [1, 0],
      "Unlike it. y": [0, 1],
      "Fails a gate. z": [0, 1],
      "Town idea. t": [1, 0],
    };
    const written: string[] = [];
    const done = await frameThenWrite({
      frame: async () => ({ ok: true, data: frame }),
      embed: async (texts) => {
        calls.push(texts);
        return texts.map((t) => vec[t] ?? [0, 0]);
      },
      recent: [{ title: "Town idea", oneLiner: "t" }],
      write: async (chosen) => {
        written.push(chosen.title);
        return { ok: true, data: "ok" };
      },
    });
    expect(calls).toHaveLength(1);
    expect(written).toEqual(["Unlike it"]);
    expect(done?.pick).toEqual({ index: 1, by: "rarity", gated: true });
    expect(done?.chosen.problem).toBe(frame.problems[0]);
  });

  it("gives up when the framing call fails, and writes nothing", async () => {
    let wrote = false;
    const done = await frameThenWrite({
      frame: async () => ({ ok: false }),
      embed: async () => [],
      recent: [],
      write: async () => {
        wrote = true;
        return { ok: true, data: null };
      },
    });
    expect(done).toBeNull();
    expect(wrote).toBe(false);
  });
});

describe("the diverging form (decision 264)", () => {
  it("takes out clichés and near-copies, then spreads the shortlist", () => {
    const titles = ["Slip Stitch", "Smart Till", "Slip Stitcher", "Van Diary", "Rota Board", "Town copy"];
    // Two dimensions: Slip Stitch and Slip Stitcher point the same way, Town copy matches the recent idea.
    const vectors = [
      [1, 0],
      [0.7, 0.7],
      [0.99, 0.05],
      [0, 1],
      [0.7, 0.7],
      [-1, 0],
      [-1, 0.01], // the recent idea's title
    ];
    const short = shortlistTitles(titles, 1, vectors, 3);
    expect(short.cliches).toBe(1);
    expect(short.nearDuplicates).toBe(2);
    // First the least like the recent idea, then each the least like those taken.
    expect(short.titles).toEqual(["Slip Stitch", "Van Diary", "Rota Board"]);
  });

  it("keeps the list's order and only the rules without an embedder", () => {
    const short = shortlistTitles(["A one", "Smart two", "a one", "Three"], 0, [], 5);
    expect(short).toEqual({ titles: ["A one", "Three"], cliches: 1, nearDuplicates: 1 });
  });

  it("lets clichés back in rather than leave fewer than two", () => {
    const short = shortlistTitles(["Smart one", "Only one", "Uber for dogs"], 0, [], 5);
    expect(short.titles).toEqual(["Smart one", "Only one", "Uber for dogs"]);
    expect(short.cliches).toBe(0);
  });

  it("describes the shortlist, picks past the floor by quality, and writes it without a borrowed line", async () => {
    const described: string[][] = [];
    const written: string[] = [];
    const done = await divergeThenWrite({
      size: 2,
      diverge: async () => ({
        ok: true,
        data: { titles: ["a", "b", "c"], bolder: ["Plain", "Concrete", "Smart X"] },
      }),
      describe: async (titles) => {
        described.push(titles);
        return {
          ok: true,
          data: {
            candidates: titles.map((title) => ({
              title,
              oneLiner: `${title} line`,
              problem: title === "Concrete" ? "Last Friday a vet lost 2 hours to it." : "It went wrong.",
              constraint: "no app",
              paysToday: true,
              testable: true,
              typicality: 0.5,
            })),
          },
        };
      },
      embed: null,
      recent: [],
      write: async (chosen) => {
        written.push(chosen.title);
        expect(chosen.borrowed).toBe("");
        expect(chosen.problem).toContain("Last Friday");
        return { ok: true, data: "ok" };
      },
    });
    expect(described).toEqual([["Plain", "Concrete"]]);
    expect(written).toEqual(["Concrete"]);
    expect(done?.pick.by).toBe("quality");
    expect(done?.counts).toEqual({
      titles: 3,
      cliches: 1,
      nearDuplicates: 0,
      described: 2,
      floorEmpty: false,
    });
  });
});
