import type { WorldState } from "@agent-city/shared";
import { describe, expect, it } from "vitest";
import { judgeTest, minutesToGo } from "./judgetests";

const setup = (label: string, source: string, items: number, value: number | null, more = {}) => ({
  label: `${label}: checklist screening`,
  source,
  items,
  auc: { value, low: null, high: null },
  baselineAuc: { value: source === "show_hn" ? 0.65 : 0.1, low: null, high: null },
  failedShare: 0,
  ...more,
});
const town = (runs: unknown[]): Pick<WorldState, "lab"> => ({ lab: { runs } }) as unknown as WorldState;

describe("how the judges were tested", () => {
  it("is nothing until they were", () => {
    expect(judgeTest(town([]))).toBeNull();
  });

  it("gives each judge a line, a share for each place, and the guess no less than a coin has", () => {
    const run = {
      at: 18_000_000 + 60_000,
      startedAt: 60_000,
      setups: [
        setup("Qwen checker", "kickstarter", 17, 0.407),
        setup("Qwen checker", "show_hn", 18, 0.7125),
        setup("Gemma 12B checker", "kickstarter", 17, 0.464),
        setup("Gemma 12B checker", "show_hn", 18, 0.6375, { failedShare: 0.4 }),
      ],
    };
    expect(judgeTest(town([run]))).toEqual({
      items: 35,
      places: ["Kickstarter", "Hacker News"],
      rows: [
        { name: "Qwen", shares: [41, 71] },
        { name: "Gemma 12B", shares: [46, "unfinished"] },
      ],
      guess: [50, 65],
      took: 300,
    });
  });

  it("says nothing of how long a test took that has no start on record", () => {
    expect(
      judgeTest(town([{ at: 5, setups: [setup("Qwen checker", "show_hn", 18, 0.7)] }]))?.took,
    ).toBeNull();
  });

  it("goes by what was expected at first, and then by its own pace", () => {
    expect(minutesToGo(0.01, 0, 60_000, 100)).toBe(99);
    expect(minutesToGo(0.25, 0, 60 * 60_000, 100)).toBe(180);
    expect(minutesToGo(0, null, 0, null)).toBeNull();
  });
});
