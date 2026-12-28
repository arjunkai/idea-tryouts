import { plainReason, S } from "./strings";

/**
 * Why a call, a tower or a run stopped, in the app's own few words (decision 561). A provider's text holds ids,
 * addresses and advice about its own billing; none of it is shown but in the place that says it is theirs ("What the
 * provider sent back", decision 554). Read from the reason the server wrote down, since a sign, a limit and a failed
 * call each keep one and only some keep a kind.
 */
const KINDS: ReadonlyArray<readonly [RegExp, string]> = [
  [/To stay under its own limit/, S.body.whyWaits],
  [/(test|session) allowance|The build's count of calls|switched off for this run/, S.body.whyBuild],
  [/free allowance|free-models-per-day/i, S.body.whyDay],
  [/rate.?limit(ed|ing)/i, S.body.whyRate],
  [/plan is at \d+%|plan's .+ limit is used up/, S.body.whyPlan],
  [/limit of [\d,]+ .*(round|hour|week|day|minute)|limit for a round is 0/i, S.body.whyLimit],
  [/too large for/i, S.body.whyLarge],
  [/refused (the|this) key/, S.body.whyKey],
  [/has no key/, S.body.whyNoKey],
  [/no longer lists|doesn't have .+ for this key|doesn't know the model|but is missing/, S.body.whyModel],
  [/toward your plan now/, S.body.whyExtra],
  [/isn't signed in with a plan/, S.body.whyNoPlan],
  [/out of credit|account is empty|no credit/i, S.body.whyCredit],
  [
    /validate JSON|generating a valid document|didn't fit the form|the app can read|isn't JSON|doesn't know\. A newer/,
    S.body.whyForm,
  ],
  [/turned the request down|having trouble|(returned|answered with) an error/, S.body.whyDown],
  [/isn't installed/, S.body.whyMissing],
  [/signed in|sign in|signed out|isn't logged in/i, S.body.whySignIn],
  [/isn't running|power cut|couldn't be started/i, S.body.whyOff],
  [/Couldn't reach|isn't answering|gave no answer/i, S.body.whyReach],
  [/took too long/, S.body.whySlow],
  [/is private/, S.body.whyPrivate],
];

/** One short sentence with no full stop: "Too many requests at once". */
export function plainStop(reason: string): string {
  const as = reason.replace(/’/g, "'");
  const known = KINDS.find(([words]) => words.test(as));
  if (known) return known[1];
  // Nothing it knows: the server's own first sentence, without what is in brackets.
  return (plainReason(reason).split(/(?<=[a-z0-9%])\. /)[0] ?? "").replace(/\.$/, "").trim();
}

/** Why a run of rounds ended: its reason may carry a tower's own, which is said in the same few words. */
export function plainRunEnd(reason: string): string {
  const hit = /^(.+?) hit a limit\. (.+)$/s.exec(reason);
  if (hit) return S.body.runHitLimit((hit[1] as string).replace(/ Tower$/, ""), plainStop(hit[2] as string));
  // Towns from before decision 561 hold a sentence that names a page which has gone.
  return reason.replace("Its reports are on the Reports page.", S.body.seasonUnderRounds);
}
