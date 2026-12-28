import { describe, expect, it } from "vitest";
import type { WorldState } from "../state";
import { PANEL_ANSWER_CAP, passReasons, quoteShown } from "./panel";
import {
  ideasToRank,
  pairAgreement,
  RANK_MAX,
  RANK_ROUNDS_MIN,
  rankingAgreement,
  roundToRank,
} from "./ranking";

describe("the owner's ranking (decision 265)", () => {
  it("counts the pairs a grader puts in the owner's order, ties as half, missing values left out", () => {
    const values: Record<string, number | null> = { a: 3, b: 2, c: 2, d: null };
    const v = (id: string) => values[id] ?? null;
    // Owner: a > b > c > d. Pairs a-b and a-c agree, b-c tie; d has no value.
    expect(pairAgreement(["a", "b", "c", "d"], v)).toEqual({ agree: 2.5, pairs: 3 });
    // Reversed, only the tie is half.
    expect(pairAgreement(["c", "b", "a"], v)).toEqual({ agree: 0.5, pairs: 3 });
    expect(pairAgreement(["a"], v)).toEqual({ agree: 0, pairs: 0 });
  });
});

describe("agreement with the owner's rankings", () => {
  const idea = (id: string, overall: number, judgeLetter: string, peerLetter: string) => ({
    id,
    score: { overall },
    grades: [
      { graderId: "judge-x", graderKind: "jury", grades: { originality: { letter: judgeLetter } } },
      { graderId: "bea", graderKind: "peer", grades: { originality: { letter: peerLetter } } },
    ],
  });
  const state = {
    roundOrder: ["r1", "r2", "r3"],
    rounds: {
      r1: { league: "real", ranking: { order: ["a", "b"], blind: true, skipped: false, at: 1 } },
      r2: { league: "real", ranking: { order: [], blind: false, skipped: true, at: 2 } },
      // A practice round: never counted.
      r3: { league: "mock", ranking: { order: ["b", "a"], blind: true, skipped: false, at: 3 } },
    },
    ideas: { a: idea("a", 3, "B", "C"), b: idea("b", 2, "C", "A") },
  } as unknown as WorldState;

  it("reads the office vote and each grader over real, ranked rounds", () => {
    const rows = rankingAgreement(state);
    expect(rows[0]).toMatchObject({ id: "office", kind: "office", agree: 1, pairs: 1, rounds: 1 });
    expect(rows.find((r) => r.id === "judge-x")).toMatchObject({
      id: "judge-x",
      kind: "jury",
      agree: 1,
      pairs: 1,
      rounds: 1,
    });
    expect(rows.find((r) => r.id === "bea")).toMatchObject({
      id: "bea",
      kind: "peer",
      agree: 0,
      pairs: 1,
      rounds: 1,
    });
    // One ranked round is too few to read.
    expect(rows.every((r) => !r.readable)).toBe(true);
  });

  it("reads Yes and No as well: every Yes against every No, and nothing between two of a kind (decision 575)", () => {
    const marked = (id: string, overall: number, blindMark: number, letter: string) => ({
      ...idea(id, overall, letter, "B"),
      roundId: "r1",
      mergedInto: null,
      blindMark,
    });
    const answered = (blind: number[], league = "real") =>
      ({
        roundOrder: ["r1"],
        rounds: {
          r1: { id: "r1", status: "finished", league, ranking: null, ideaIds: ["a", "b", "c", "d"] },
        },
        ideas: {
          a: marked("a", 4, blind[0] ?? 0, "A"),
          b: marked("b", 3, blind[1] ?? 0, "C"),
          c: marked("c", 2, blind[2] ?? 0, "B"),
          d: marked("d", 1, blind[3] ?? 0, "D"),
        },
      }) as unknown as WorldState;
    // Yes to a and b, No to c, nothing said of d: a over c and b over c.
    const rows = rankingAgreement(answered([1, 1, -1, 0]));
    expect(rows[0]).toMatchObject({ id: "office", agree: 2, pairs: 2, rounds: 1 });
    // The judge put c over b.
    expect(rows.find((r) => r.id === "judge-x")).toMatchObject({ agree: 1, pairs: 2 });
    // Yes to all of them says nothing of which is better, and practice rounds never count.
    expect(rankingAgreement(answered([1, 1, 1, 1]))).toEqual([]);
    expect(rankingAgreement(answered([1, 1, -1, -1], "mock"))).toEqual([]);
  });

  it("is readable past the minimum of ranked rounds, with an interval over rounds (decision 272)", () => {
    const rounds: Record<string, unknown> = {};
    const ideas: Record<string, unknown> = {};
    const order: string[] = [];
    for (let r = 0; r < RANK_ROUNDS_MIN + 1; r++) {
      const ids = [0, 1, 2].map((k) => `r${r}-${k}`);
      order.push(`r${r}`);
      rounds[`r${r}`] = {
        id: `r${r}`,
        league: "real",
        ranking: { order: ids, blind: true, skipped: false, at: r },
      };
      // The office vote agrees with the owner in every round but the first, where it is reversed.
      ids.forEach((id, k) => {
        ideas[id] = idea(id, r === 0 ? k : 3 - k, "B", "B");
      });
    }
    const rows = rankingAgreement({ roundOrder: order, rounds, ideas } as unknown as WorldState);
    const office = rows[0];
    expect(office?.id).toBe("office");
    expect(office?.readable).toBe(true);
    expect(office?.rounds).toBe(RANK_ROUNDS_MIN + 1);
    expect(office?.pairs).toBe(3 * (RANK_ROUNDS_MIN + 1));
    expect((office?.agree ?? 0) / (office?.pairs ?? 1)).toBeCloseTo(0.75);
    expect(office?.low).toBeLessThan(0.75);
    expect(office?.high).toBe(1);
    // Rankings made with the grades showing never count: they may copy the grades.
    const seen = Object.fromEntries(
      Object.entries(rounds).map(([id, r]) => [
        id,
        { ...(r as object), ranking: { ...(r as { ranking: object }).ranking, blind: false } },
      ]),
    );
    expect(rankingAgreement({ roundOrder: order, rounds: seen, ideas } as unknown as WorldState)).toEqual([]);
    // A grader that tied every pair sits at a half, with no spread.
    const judge = rows.find((r) => r.id === "judge-x");
    expect(judge).toMatchObject({ agree: judge ? judge.pairs / 2 : -1, low: 0.5, high: 0.5 });
  });
});

describe("why simulated customers would pass (decision 266)", () => {
  it("keeps up to three different reasons from those who would not buy, lowest first", () => {
    const personas = [
      { rating: 4.5, said: "I'd buy this today, it saves my Mondays." },
      { rating: 2, said: "I already keep a paper diary and it works fine." },
      { rating: 1.2, said: "Too expensive for a shop my size." },
      { rating: 2.4, said: "I already keep a paper diary, and it works fine for me." },
      { rating: 3, said: "My staff would never open another app." },
      { rating: 2.8, said: "I don't trust a stranger with my bookings." },
    ];
    expect(passReasons(personas).map((p) => p.rating)).toEqual([1.2, 2, 2.8]);
    expect(passReasons(personas, 5).map((p) => p.rating)).toEqual([1.2, 2, 2.8, 3]);
    expect(passReasons([{ rating: 5, said: "Yes." }])).toEqual([]);
  });
});

describe("the ideas to rank", () => {
  it("are the first eight drafted, the same whether the grades hide or show", () => {
    const ideas = Object.fromEntries(
      Array.from({ length: 10 }, (_, n) => [
        `i${n}`,
        { id: `i${n}`, createdAt: n, mergedInto: null, score: { overall: n } },
      ]),
    );
    const round = (gradesHidden: boolean) =>
      ({
        rounds: { r: { id: "r", status: "finished", gradesHidden, ideaIds: Object.keys(ideas) } },
        ideas,
      }) as unknown as WorldState;
    const hidden = ideasToRank(round(true), "r").map((i) => i.id);
    expect(hidden).toHaveLength(RANK_MAX);
    expect(hidden[0]).toBe("i0");
    expect(ideasToRank(round(false), "r").map((i) => i.id)).toEqual(hidden);
  });
});

describe("the round offered for ranking", () => {
  const ideas = Object.fromEntries(
    ["a", "b"].flatMap((r) =>
      [0, 1, 2, 3].map((n) => [`${r}${n}`, { id: `${r}${n}`, createdAt: n, mergedInto: null, roundId: r }]),
    ),
  );
  const world = (a: object, b: object) =>
    ({
      roundOrder: ["a", "b"],
      rounds: {
        a: { id: "a", status: "finished", ideaIds: ["a0", "a1", "a2", "a3"], ranking: null, ...a },
        b: { id: "b", status: "finished", ideaIds: ["b0", "b1", "b2", "b3"], ranking: null, ...b },
      },
      ideas,
    }) as unknown as WorldState;

  it("is an older round still blind once the newest is ranked, so it can be ranked blind too", () => {
    const ranked = { gradesHidden: false, ranking: { order: ["b0"], skipped: false, blind: true } };
    expect(roundToRank(world({ gradesHidden: true }, ranked))?.id).toBe("a");
  });

  it("is the newest blind round before an older one", () => {
    expect(roundToRank(world({ gradesHidden: true }, { gradesHidden: true }))?.id).toBe("b");
  });

  it("falls back to the newest round when none is blind, and leaves a skipped blind round alone", () => {
    expect(roundToRank(world({ gradesHidden: false }, { gradesHidden: false }))?.id).toBe("b");
    const skipped = { gradesHidden: true, ranking: { order: [], skipped: true, blind: true } };
    expect(roundToRank(world(skipped, { gradesHidden: false }))?.id).toBe("b");
  });
});

describe("a simulated customer's answer as shown", () => {
  it("ends an answer cut at the cap at a whole word with an ellipsis", () => {
    const cut = `${"ab ".repeat(110)}lost gym swag`.slice(0, PANEL_ANSWER_CAP);
    expect(cut.length).toBe(PANEL_ANSWER_CAP);
    expect(quoteShown(cut).endsWith("lost gym…")).toBe(true);
    // Cut at a word by the schema: the words stay, the ellipsis says it was cut.
    expect(quoteShown("word ".repeat(60).trim())).toBe(`${"word ".repeat(60).trim()}…`);
    expect(quoteShown(`${"a ".repeat(150)}and,`)).toBe(`${"a ".repeat(150)}and…`);
  });

  it("leaves a whole sentence and a short answer as they are", () => {
    expect(quoteShown("Too dear for me.")).toBe("Too dear for me.");
    expect(quoteShown("│ Honestly, too dear for me.│")).toBe("Honestly, too dear for me.");
    expect(quoteShown("Not for me")).toBe("Not for me");
    expect(quoteShown(`${"x ".repeat(170)}done.`)).toBe(`${"x ".repeat(170)}done.`);
  });
});
