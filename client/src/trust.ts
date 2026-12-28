import {
  type Agreement,
  officeVoteStanding,
  STANDING_MIN_PAIRS,
  STANDING_MIN_ROUNDS,
  type WorldState,
} from "@agent-city/shared";
import { S } from "./strings";

/** "Can you trust them?", on the page of what the grades mean. Pure, and tested. */

/** "19" or "18.5": a tie counts half a pair. */
const count = (n: number): string => (Number.isInteger(n) ? String(n) : n.toFixed(1));

/** How many real launches the last lab run tried its judges on, and how many of the judges beat a simple guess there. */
export function testedOn(state: WorldState): { items: number; judges: number; beat: number } | null {
  const run = state.lab.runs.at(-1);
  const first = run?.setups[0];
  if (!run || !first) return null;
  const models = [...new Set(run.setups.map((s) => s.judgeModel))];
  return {
    items: run.setups.filter((s) => s.judgeModel === first.judgeModel).reduce((n, s) => n + s.items, 0),
    judges: models.length,
    beat: models.filter((m) => run.setups.some((s) => s.judgeModel === m && s.beatsBaseline)).length,
  };
}

/**
 * "Can you trust them?", answered from what this town has measured, never typed (decision 571): from the owner's own
 * rounds as soon as one is rated, before that from the test on real launches.
 */
export function trustAnswer(state: WorldState): string {
  const { earned, heldout, owner } = officeVoteStanding(state);
  if (earned && heldout && owner) return S.body.trustYes(count(owner.agreeing), owner.pairs, owner.rounds);
  if (owner) return trustOwner(owner);
  const tested = testedOn(state);
  return tested
    ? `${S.body.trustTested(tested.items, tested.beat, tested.judges)} ${S.body.trustRate}`
    : `${S.body.trustUntested} ${S.body.trustRate}`;
}

/**
 * How far the graders agree with the owner's own answers. The line that asks for one more round stood there for ever: after the
 * rounds it asks for, what was found is said, also where that is nothing (12).
 */
export function trustOwner(owner: Agreement): string {
  const said = count(owner.agreeing);
  if (owner.rounds < STANDING_MIN_ROUNDS)
    return S.body.trustOwner(said, owner.pairs, STANDING_MIN_ROUNDS - owner.rounds);
  if (owner.pairs < STANDING_MIN_PAIRS) return S.body.trustFew(said, owner.pairs, STANDING_MIN_PAIRS);
  return owner.low > 0.5
    ? S.body.trustBetter(said, owner.pairs, owner.rounds)
    : S.body.trustNoBetter(said, owner.pairs, owner.rounds);
}
