import type { TestLog } from "../state";
import { endsTest, type TestDefinition } from "./testplans";

/** Counting people for a test, one answer each: the same on the computer and on the phone. */

/** Whether a test is counted person by person, by hand: not money, not a page's visitors. */
export function countedByHand(test: Pick<TestDefinition, "money" | "criteria"> | undefined): boolean {
  return (
    test !== undefined &&
    test.money !== true &&
    test.criteria.every((c) => c.kind === "count" && c.minSample <= 30)
  );
}

/** Yes and no so far for one condition of a test. */
export function tallyOf(log: Pick<TestLog, "tally">, criterion: number): { yes: number; no: number } {
  const of = (answer: string): number =>
    (log.tally ?? []).filter((c) => c.criterion === criterion && c.answer === answer).length;
  return { yes: of("yes"), no: of("no") };
}

/** Whether a test still takes answers: started, and with no result that ends it. */
export function testOpen(log: TestLog | undefined): log is TestLog {
  return log !== undefined && !endsTest(log.result);
}
