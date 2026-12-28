import { expect, test } from "vitest";
import { cardTime } from "./sound";

const card = { currentTime: 10, outputLatency: 0.04, baseLatency: 0.01 };

test("a note is set so that it is heard on its moment", () => {
  // The card says that its tenth second leaves the speaker at 5,000 ms on the page's clock.
  const told = { ...card, getOutputTimestamp: () => ({ contextTime: 10, performanceTime: 5000 }) };
  expect(cardTime(told, 5450, 4990)).toBeCloseTo(10.45, 5);
});

test("a card that can't say when is taken at its stated delay", () => {
  expect(cardTime(card, 5450, 5000)).toBeCloseTo(10.41, 5);
  // Just woken, it has no answer yet and says 0.
  const waking = {
    ...card,
    outputLatency: 0,
    getOutputTimestamp: () => ({ contextTime: 0, performanceTime: 0 }),
  };
  expect(cardTime(waking, 5450, 5000)).toBeCloseTo(10.44, 5);
});
