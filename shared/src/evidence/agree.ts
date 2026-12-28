import { rngFromString } from "../rng";

/**
 * The share of pairs two orders put the same way round, with a 90% interval by bootstrap over
 * rounds: pairs within a round share ideas, so rounds are the unit. Used by the office vote's
 * standing (decision 208) and by the graders' agreement with the owner's rankings (decision 272).
 */

export interface RoundPair {
  round: string;
  /** 1 the two agree, 0 they disagree, 0.5 a tie. */
  agree: number;
}

export interface Agreement {
  /** Share of pairs put the same way round; 0.5 is chance. */
  share: number;
  low: number;
  high: number;
  pairs: number;
  rounds: number;
  /** Pairs put the same way round (a tie counts half), so a page can say "19 of 28". */
  agreeing: number;
  /**
   * How often orders drawn at random within each round agree at least as well (a one-sided
   * permutation test, research 72): null where the values each round was ordered by aren't kept.
   */
  p: number | null;
}

/** One round's items, each with the value of the two orders being compared. */
export interface RoundValues {
  round: string;
  values: ReadonlyArray<{ mine: number; other: number }>;
}

/** Every pair of a round's items the other order separates, and whether `mine` puts it the same way. */
export function pairsFromValues(rounds: readonly RoundValues[]): RoundPair[] {
  const out: RoundPair[] = [];
  for (const { round, values } of rounds) {
    for (let i = 0; i < values.length; i++) {
      for (let j = i + 1; j < values.length; j++) {
        const a = values[i] as { mine: number; other: number };
        const b = values[j] as { mine: number; other: number };
        const other = a.other - b.other;
        if (Math.abs(other) < 1e-9) continue;
        const mine = a.mine - b.mine;
        out.push({
          round,
          agree: Math.abs(mine) < 1e-9 ? 0.5 : Math.sign(mine) === Math.sign(other) ? 1 : 0,
        });
      }
    }
  }
  return out;
}

const shareOf = (list: readonly RoundPair[]): number => list.reduce((s, p) => s + p.agree, 0) / list.length;

/**
 * A one-sided permutation p-value for agreement above chance (research 72, statistics 1): each
 * round's `other` values are shuffled among its items, which keeps the rounds apart and the ties
 * as they were, and the share recomputed. (1 + as good or better) / (1 + permutations).
 */
export function permutationP(
  rounds: readonly RoundValues[],
  seed: string,
  permutations = 2000,
): number | null {
  const pairs = pairsFromValues(rounds);
  if (pairs.length === 0) return null;
  const observed = shareOf(pairs);
  const rng = rngFromString(`permutation|${seed}`);
  // Plain arrays shuffled in place: no allocation per draw (a page may ask for this while a round runs).
  const mines = rounds.map((r) => r.values.map((v) => v.mine));
  const others = rounds.map((r) => r.values.map((v) => v.other));
  let asGood = 0;
  for (let k = 0; k < permutations; k++) {
    let agree = 0;
    let count = 0;
    for (let r = 0; r < others.length; r++) {
      const o = others[r] as number[];
      const m = mines[r] as number[];
      for (let i = o.length - 1; i > 0; i--) {
        const j = rng.int(i + 1);
        const t = o[i] as number;
        o[i] = o[j] as number;
        o[j] = t;
      }
      for (let i = 0; i < o.length; i++) {
        for (let j = i + 1; j < o.length; j++) {
          const other = (o[i] as number) - (o[j] as number);
          if (Math.abs(other) < 1e-9) continue;
          const mine = (m[i] as number) - (m[j] as number);
          count += 1;
          agree += Math.abs(mine) < 1e-9 ? 0.5 : Math.sign(mine) === Math.sign(other) ? 1 : 0;
        }
      }
    }
    if (count > 0 && agree / count >= observed - 1e-12) asGood += 1;
  }
  return (1 + asGood) / (1 + permutations);
}

/** The share of agreeing pairs, with a 90% interval by bootstrap over rounds. */
export function agreementOver(pairs: readonly RoundPair[], seed: string, resamples = 1000): Agreement | null {
  if (pairs.length === 0) return null;
  const byRound = new Map<string, RoundPair[]>();
  for (const p of pairs) byRound.set(p.round, [...(byRound.get(p.round) ?? []), p]);
  const rounds = [...byRound.keys()].sort();
  const rng = rngFromString(`standing|${seed}`);
  const draws: number[] = [];
  for (let r = 0; r < resamples; r++) {
    const sample = rounds.flatMap(() => byRound.get(rounds[rng.int(rounds.length)] as string) ?? []);
    if (sample.length > 0) draws.push(shareOf(sample));
  }
  draws.sort((x, y) => x - y);
  return {
    share: shareOf(pairs),
    low: draws[Math.floor(draws.length * 0.05)] ?? 0,
    high: draws[Math.floor(draws.length * 0.95)] ?? 1,
    pairs: pairs.length,
    rounds: rounds.length,
    agreeing: pairs.reduce((s, p) => s + p.agree, 0),
    p: null,
  };
}

/** `agreementOver` on each round's values, with the permutation p-value beside it. */
export function agreementOfValues(
  rounds: readonly RoundValues[],
  seed: string,
  withP = true,
): Agreement | null {
  const a = agreementOver(pairsFromValues(rounds), seed);
  return a ? { ...a, p: withP ? permutationP(rounds, seed) : null } : null;
}
