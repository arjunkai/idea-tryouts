import {
  countProblem,
  fillBlanks,
  type IdeaState,
  type TestLog,
  tallyOf,
  testById,
  testResult,
} from "@agent-city/shared";
import { useState } from "react";
import { api } from "../api";
import { plainNumber } from "../number";
import { S } from "../strings";
import { quotes } from "../words";
import { confirmAction } from "./confirm";
import { ActionError, isoToday, onlyByButton, useAction } from "./game";
import { Input, Named } from "./kit";
import { useKeptText } from "./unsaved";

/** The library's tests, as somebody would say them. */
export const KIND: Readonly<Record<string, string>> = {
  T1: S.labels.kindTalk,
  T2: S.labels.kindAd,
  T3: S.labels.kindSignUp,
  T4: S.labels.kindBuy,
  T5: S.labels.kindPresale,
  T6: S.labels.kindByHand,
  T7: S.labels.kindBehind,
  T8: S.labels.kindPromise,
  T9: S.labels.kindFund,
};

/** A line of the library, with the price and the people filled in from the idea. */
export function fillFor(idea: IdeaState, testId: string, text: string): string {
  const pick = idea.evidence.testPlan?.pick;
  return quotes(
    fillBlanks(
      text,
      pick?.testId === testId
        ? { price: pick.price, segment: pick.segment }
        : { price: "", segment: idea.current.whoFor.split(/(?<=[.!?])\s+/)[0] ?? "" },
    ),
  );
}

/** Whether a test that was set for a later day hasn't begun. */
export const isToCome = (log: Pick<TestLog, "startDate" | "result"> | null): boolean =>
  log !== null && log.result === null && log.startDate !== null && log.startDate > isoToday();

export const RESULT_WORD = {
  pass: S.labels.resultPass,
  fail: S.labels.resultFail,
  "your call": S.labels.resultYours,
  "not enough data": S.labels.resultNotEnough,
} as const;

/** The numbers of a test that isn't counted person by person: for each thing it looks at, how many did it and out of how many. */
export function ResultFields({ idea, log }: { idea: IdeaState; log: TestLog }) {
  // What was counted on the phone as it happened stands there to be saved (research 101).
  const start = log.criteria.map((c, i) => {
    const { yes, no } = tallyOf(log, i);
    const of = yes + no;
    return [c.count ?? (of > 0 ? yes : ""), c.sample ?? (of > 0 ? of : "")].map(String);
  });
  const [kept, keep] = useKeptText(`result.${log.testLogId}`, true);
  const typed: string[][] = kept === "" ? start : (JSON.parse(kept) as string[][]);
  const type = (i: number, k: number, text: string): void =>
    keep(JSON.stringify(typed.map((pair, n) => pair.map((v, j) => (n === i && j === k ? text : v)))));
  const [wrong, setWrong] = useState<{ at: string; words: string } | null>(null);
  const action = useAction();
  const done = log.result !== null && log.result !== "not enough data";
  if (done && log.result)
    return (
      <>
        <p className="ink">{S.body.resultLine(RESULT_WORD[log.result])}</p>
        {log.criteria.map((c) => (
          <p key={c.label} className="sm">
            {S.body.phoneCountLine(quotes(c.label), c.count ?? 0, c.sample ?? 0)}
          </p>
        ))}
      </>
    );
  const save = async (): Promise<void> => {
    if (action.busy) return;
    const numbers = typed.map(([count, sample]) => ({
      count: plainNumber(count ?? "") ?? Number.NaN,
      sample: plainNumber(sample ?? "") ?? Number.NaN,
    }));
    const missing = numbers.findIndex((n) => Number.isNaN(n.count) || Number.isNaN(n.sample));
    if (missing >= 0) {
      const at = Number.isNaN(numbers[missing]?.count) ? 0 : 1;
      return setWrong({ at: `${missing}-${at}`, words: S.errors.resultNeedsNumbers });
    }
    const problem = countProblem(testById(log.testId) ?? {}, numbers);
    if (problem) {
      const at = Math.max(
        0,
        numbers.findIndex((n) => (problem === "over" ? n.count > n.sample : !Number.isInteger(n.count))),
      );
      return setWrong({
        at: `${at}-0`,
        words: problem === "over" ? S.errors.resultOver : S.errors.resultNeedsNumbers,
      });
    }
    setWrong(null);
    // A result is final, so a slip of the hand is caught here, with the numbers read back.
    const result = testResult(
      log.criteria.map((c, i) => ({ ...c, ...numbers[i] })),
      log.combine,
    );
    if (
      result !== "not enough data" &&
      !(await confirmAction({
        title: S.body.resultAsk(RESULT_WORD[result]),
        body: S.body.resultAskBody(
          log.criteria
            .map((c, i) =>
              S.body.phoneCountLine(quotes(c.label), numbers[i]?.count ?? 0, numbers[i]?.sample ?? 0),
            )
            .join(". "),
        ),
        confirm: S.buttons.saveResult,
        cancel: S.buttons.editNumbers,
        final: true,
      }))
    )
      return;
    const kept1 = await action.run(
      api.logResult(idea.id, {
        testLogId: log.testLogId,
        counts: numbers,
        knownToFounder: log.knownToFounder,
        money: log.money ?? null,
        whatWasDone: log.whatWasDone,
        source: log.source,
        dateEnd: log.dateEnd ?? null,
        notes: log.notes,
      }),
    );
    if (kept1 !== null) keep("");
  };
  const field = (i: number, k: number, name: string) => (
    <Named name={name} bad={wrong?.at === `${i}-${k}` ? wrong.words : null}>
      <Input
        inputMode="numeric"
        maxLength={12}
        value={typed[i]?.[k] ?? ""}
        wrong={wrong?.at === `${i}-${k}`}
        onChange={(e) => {
          type(i, k, e.target.value);
          setWrong(null);
        }}
      />
    </Named>
  );
  return (
    <form
      onKeyDown={onlyByButton}
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <div className="fields">
        {log.criteria.map((c, i) => (
          <div className="fields two2" key={c.label}>
            {field(i, 0, quotes(c.label))}
            {field(i, 1, S.labels.sampleSize)}
          </div>
        ))}
      </div>
      <button type="submit" className="btn" disabled={action.busy}>
        {S.buttons.saveTheResult}
      </button>
      <ActionError error={action.error} />
    </form>
  );
}
