import { ROUND_STEPS, type RoundStep, stepShare } from "@agent-city/shared";
import { S } from "./strings";

/** The three parts a round's steps make, as somebody would tell them. On Rounds and on its sign over the town. */
export const PHASES: ReadonlyArray<{ name: string; last: RoundStep }> = [
  { name: S.body.phaseWriting, last: "duplicates" },
  { name: S.body.phaseImproving, last: "sanitise" },
  { name: S.body.phaseGrading, last: "summary" },
];

export const phaseAt = (step: RoundStep | null): number =>
  Math.max(
    0,
    PHASES.findIndex((p) => ROUND_STEPS.indexOf(step ?? "brief") <= ROUND_STEPS.indexOf(p.last)),
  );

/** How much of a round each part takes, in percent of its time. */
export const phaseShare = (k: number): number => {
  const from = k === 0 ? 0 : ROUND_STEPS.indexOf((PHASES[k - 1] as { last: RoundStep }).last) + 1;
  const to = ROUND_STEPS.indexOf((PHASES[k] as { last: RoundStep }).last) + 1;
  return ROUND_STEPS.slice(from, to).reduce((sum, s) => sum + stepShare(s), 0) * 100;
};

/** How far each part is, 0 to 1, when the whole round is this many percent. */
export function phasesDone(percent: number): number[] {
  let left = percent;
  return PHASES.map((_, k) => {
    const share = phaseShare(k);
    const done = Math.min(1, Math.max(0, left / share));
    left -= share;
    return done;
  });
}
