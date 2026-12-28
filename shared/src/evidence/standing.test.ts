import { describe, expect, it } from "vitest";
import type { WorldState } from "../state";
import {
  blindRankValue,
  officeVoteStanding,
  ownerMark,
  STANDING_MIN_PAIRS,
  STANDING_MIN_ROUNDS,
} from "./standing";

/** A world with `rounds` real rounds of four ideas each, graded by office and held-out alike. */
function world(options: {
  rounds: number;
  league?: "real" | "mock";
  /** Held-out points for the idea at a rank (0 best by office vote). */
  heldout?: (rank: number) => number | null;
  owner?: (rank: number) => { status?: string; vote?: string; blind?: boolean };
  /** The owner's ranking of each round, as office-vote ranks best first (0 best by office vote). */
  ranking?: { order: number[]; blind: boolean };
}): WorldState {
  const ideas: Record<string, unknown> = {};
  const rounds: Record<string, unknown> = {};
  for (let r = 0; r < options.rounds; r++) {
    rounds[`r${r}`] = {
      league: options.league ?? "real",
      number: r + 1,
      ranking: options.ranking
        ? {
            order: options.ranking.order.map((k) => `r${r}-i${k}`),
            blind: options.ranking.blind,
            skipped: false,
            at: r,
          }
        : null,
    };
    for (let k = 0; k < 4; k++) {
      const held = options.heldout?.(k) ?? null;
      const mark = options.owner?.(k) ?? {};
      ideas[`r${r}-i${k}`] = {
        id: `r${r}-i${k}`,
        roundId: `r${r}`,
        score: { overall: 4 - k },
        status: mark.status ?? "none",
        vote: mark.vote ?? "none",
        blindMark:
          (mark as { blind?: boolean }).blind === false
            ? 0
            : ownerMark({ status: "none", vote: "none", ...mark } as Parameters<typeof ownerMark>[0]),
        heldout: {
          grades:
            held === null
              ? []
              : [{ points: { originality: held, usefulness: held, doability: held, wow: held } }],
        },
      };
    }
  }
  return { ideas, rounds } as unknown as WorldState;
}

describe("the office vote's standing (decision 208)", () => {
  it("counts a blind ranking in place of the round's marks, never one made after the grades (decision 272)", () => {
    const n = STANDING_MIN_ROUNDS + 1;
    // The owner ranks in the office vote's order: six pairs a round, all agreeing.
    const agreeing = officeVoteStanding(world({ rounds: n, ranking: { order: [0, 1, 2, 3], blind: true } }));
    expect(agreeing.owner).toMatchObject({ share: 1, pairs: 6 * n, rounds: n });
    // The marks would say the opposite; the ranking stands for the round instead.
    const marked = officeVoteStanding(
      world({
        rounds: n,
        ranking: { order: [0, 1, 2, 3], blind: true },
        owner: (rank) => (rank === 0 ? { status: "reject" } : rank === 3 ? { status: "build" } : {}),
      }),
    );
    expect(marked.owner?.share).toBe(1);
    // A ranking made with the grades showing never counts, and the blind marks count as before.
    const seen = officeVoteStanding(
      world({
        rounds: n,
        ranking: { order: [3, 2, 1, 0], blind: false },
        owner: (rank) => (rank === 0 ? { status: "build" } : rank === 3 ? { status: "reject" } : {}),
      }),
    );
    expect(seen.owner).toMatchObject({ share: 1, pairs: n });
    const state = world({ rounds: 1, ranking: { order: [1, 0], blind: true } });
    expect(blindRankValue(state, { id: "r0-i1", roundId: "r0" })).toBe(2);
    expect(blindRankValue(state, { id: "r0-i0", roundId: "r0" })).toBe(1);
    expect(blindRankValue(state, { id: "r0-i3", roundId: "r0" })).toBeNull();
    expect(blindRankValue(world({ rounds: 1 }), { id: "r0-i0", roundId: "r0" })).toBeUndefined();
  });

  it("reads the owner's marks, what they did outranking a thumb", () => {
    expect(ownerMark({ status: "shortlist", vote: "down" })).toBe(1);
    expect(ownerMark({ status: "reject", vote: "up" })).toBe(-1);
    expect(ownerMark({ status: "none", vote: "up" })).toBe(1);
    expect(ownerMark({ status: "none", vote: "none" })).toBe(0);
  });

  it("stays an opinion with no held-out grades and no marks, as every world today", () => {
    const standing = officeVoteStanding(world({ rounds: 8 }));
    expect(standing).toEqual({ heldout: null, owner: null, earned: false });
  });

  it("is earned when both agree above chance on enough pairs and rounds", () => {
    const standing = officeVoteStanding(
      world({
        rounds: STANDING_MIN_ROUNDS + 1,
        heldout: (rank) => 4 - rank,
        owner: (rank) => (rank === 0 ? { status: "shortlist" } : rank === 3 ? { vote: "down" } : {}),
      }),
    );
    expect(standing.heldout?.share).toBe(1);
    expect(standing.owner?.share).toBe(1);
    expect(standing.heldout?.pairs).toBeGreaterThanOrEqual(STANDING_MIN_PAIRS);
    // One owner pair a round is too few pairs, however well it agrees.
    expect(standing.owner?.pairs).toBe(STANDING_MIN_ROUNDS + 1);
    expect(standing.earned).toBe(false);
  });

  it("is earned with enough of both, and not on practice rounds or on chance", () => {
    const agreeing = {
      heldout: (rank: number) => 4 - rank,
      owner: (rank: number) => (rank < 2 ? { status: "build" } : { status: "reject" }),
    };
    expect(officeVoteStanding(world({ rounds: 8, ...agreeing })).earned).toBe(true);
    // Marks made while looking at the grades never count (the review of decision 208).
    const seen = { ...agreeing, owner: (rank: number) => ({ ...agreeing.owner(rank), blind: false }) };
    expect(officeVoteStanding(world({ rounds: 8, ...seen })).owner).toBeNull();
    expect(officeVoteStanding(world({ rounds: 8, league: "mock", ...agreeing })).earned).toBe(false);
    expect(officeVoteStanding(world({ rounds: 3, ...agreeing })).earned).toBe(false);
    // Held-out judges who see it the other way round.
    const reversed = officeVoteStanding(world({ rounds: 8, ...agreeing, heldout: (rank) => rank }));
    expect(reversed.heldout?.share).toBe(0);
    expect(reversed.earned).toBe(false);
  });
  it("adds the permutation p-values only when asked, as the Lab does (decision 365)", () => {
    const w = world({ rounds: STANDING_MIN_ROUNDS + 1, ranking: { order: [0, 1, 2, 3], blind: true } });
    expect(officeVoteStanding(w).owner?.p).toBeNull();
    const withP = officeVoteStanding(w, { withP: true }).owner;
    expect(withP?.p).toBeLessThan(0.01);
    expect(withP?.agreeing).toBe(withP?.pairs);
  });
});
