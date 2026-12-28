import { describe, expect, it } from "vitest";
import {
  AWAY_ALWAYS_MS,
  loadNote,
  type Return,
  returnNote,
  SLOW_MS,
  TASK_MS,
  taskNote,
  wasSlow,
} from "./stalls";

const quiet: Return = {
  awayMs: 90_000,
  hiddenMs: 0,
  worstGapMs: 17,
  tasks: [],
  pressToFrameMs: null,
  lostContext: false,
  redials: 0,
  slept: false,
  frozenMs: 0,
  watching: false,
  where: "town",
  picture: "3D high",
};

describe("what the page writes down about being held up", () => {
  it("says nothing of a short absence in which nothing was slow", () => {
    expect(wasSlow(quiet)).toBe(false);
    expect(returnNote(quiet)).toBeNull();
  });

  it("writes a long absence down even when nothing was slow, so a good return is on record", () => {
    expect(returnNote({ ...quiet, awayMs: AWAY_ALWAYS_MS, hiddenMs: 240_000, pressToFrameMs: 9 })).toBe(
      "back after 5 min (hidden 4 min) on town; nothing slow; longest gap between frames 17 ms; first press to a frame 9 ms; 3D high",
    );
  });

  it("writes down everything that was slow or broke", () => {
    const slow: Return = {
      ...quiet,
      awayMs: 9 * 60_000,
      hiddenMs: 8 * 60_000,
      worstGapMs: 2140.4,
      tasks: [1950.2, 260],
      pressToFrameMs: 1802,
      lostContext: true,
      redials: 2,
      slept: true,
      frozenMs: 7 * 60_000,
      watching: true,
    };
    expect(wasSlow(slow)).toBe(true);
    expect(returnNote(slow)).toBe(
      "back after 9 min (hidden 8 min) on town; slow; longest gap between frames 2,140 ms; tasks of 1,950, 260 ms; first press to a frame 1,802 ms; graphics context lost; dialled the server again 2 times; the computer had slept; the browser had frozen the page for 7 min; the town was watching by itself; 3D high",
    );
  });

  it("counts each kind of trouble as slow by itself", () => {
    expect(wasSlow({ ...quiet, worstGapMs: SLOW_MS })).toBe(true);
    expect(wasSlow({ ...quiet, worstGapMs: SLOW_MS - 1 })).toBe(false);
    expect(wasSlow({ ...quiet, tasks: [SLOW_MS] })).toBe(true);
    expect(wasSlow({ ...quiet, pressToFrameMs: SLOW_MS })).toBe(true);
    expect(wasSlow({ ...quiet, lostContext: true })).toBe(true);
    expect(wasSlow({ ...quiet, redials: 1 })).toBe(true);
    // Sleep and watching explain a slow return; neither is one.
    expect(wasSlow({ ...quiet, slept: true, watching: true })).toBe(false);
    expect(returnNote({ ...quiet, redials: 1 })).toContain("dialled the server again 1 time;");
  });

  it("gives hours for a night away and seconds for a minute", () => {
    expect(returnNote({ ...quiet, awayMs: 8.5 * 3_600_000 })).toContain("back after 8.5 h on town");
    expect(returnNote({ ...quiet, awayMs: 75_000, worstGapMs: 400, where: "board", picture: "" })).toBe(
      "back after 75 s on board; slow; longest gap between frames 400 ms",
    );
  });

  it("writes a long task down by itself, and not a short one", () => {
    expect(taskNote(TASK_MS - 1, "town")).toBeNull();
    expect(taskNote(1240.6, "town")).toBe("a task of 1,241 ms on town");
    expect(taskNote(2766, "town", true)).toBe("a task of 2,766 ms on town, while the town was opening");
  });

  it("says when the browser threw the page away and it had to load again", () => {
    expect(loadNote(false, "town")).toBeNull();
    expect(loadNote(true, "town")).toBe(
      "the browser had thrown the page away while it was hidden; it loaded again on town",
    );
  });
});
