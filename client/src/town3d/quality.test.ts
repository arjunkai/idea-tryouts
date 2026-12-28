import { describe, expect, it } from "vitest";
import { FrameTimer, type TimerContext } from "./gpu-timer";
import {
  afterProbe,
  DENSE_SCREEN,
  FRAME_BUDGET_MS,
  PICTURES,
  PROBE_EVERY_MS,
  PROBE_FRAMES,
  PROBE_OVER,
  PROBE_SOON_MS,
  PROBES_TO_STEP,
  pictureFor,
  probeDelay,
  type Quality,
  START_FRAMES,
  START_HOPELESS,
  START_RUNS,
  settledLevel,
  startVerdict,
  sustainedMs,
} from "./quality";

describe("the level a town opens on (decision 537)", () => {
  const day = 24 * 3_600_000;
  const now = { pixels: 5_000_000, card: "Intel Arc 140V", at: 100 * day };
  const saved = (over: object) => ({
    quality: "high",
    pixels: 5_000_000,
    card: "Intel Arc 140V",
    at: 99 * day,
    ...over,
  });

  it("is the one settled on before, for the same card and a window no larger", () => {
    expect(settledLevel(saved({}), now)).toBe("high");
    expect(settledLevel(saved({ card: "Another" }), now)).toBeNull();
    expect(settledLevel(saved({ pixels: 2_000_000 }), now)).toBeNull();
  });

  it("asks again sooner about a lower one: something else may have been using the card", () => {
    expect(settledLevel(saved({ quality: "medium", at: now.at - 3_600_000 }), now)).toBe("medium");
    expect(settledLevel(saved({ quality: "medium" }), now)).toBeNull();
    expect(settledLevel(saved({ at: 60 * day }), now)).toBeNull();
  });

  it("measures when what was kept makes no sense", () => {
    for (const odd of [
      null,
      7,
      "high",
      {},
      saved({ quality: "best" }),
      saved({ at: 101 * day }),
      saved({ pixels: "x" }),
    ])
      expect(settledLevel(odd, now)).toBeNull();
  });
});

describe("sustainedMs: what a run of frames says a frame costs", () => {
  it("reads the end of the run, not the frames in which the card wakes", () => {
    // Measured on integrated graphics after the town had rested: a level that then holds 11 ms.
    const rested = [30.6, 15.9, 14.7, 13.7, 12.6, 13.3, 13.3, 13, 12.2, 11.6, 11.6, 10.9];
    expect(sustainedMs(rested)).toBeCloseTo(11.6, 5);
    // The mean of the same run would have said 14.5, over the budget.
    expect(rested.reduce((a, b) => a + b, 0) / rested.length).toBeGreaterThan(FRAME_BUDGET_MS);
  });

  it("is the middle of the last third, so one slow frame at the end does not decide it", () => {
    expect(sustainedMs([20, 20, 20, 8, 8, 8, 8, 8, 40])).toBe(8);
    expect(sustainedMs([9, 9, 9, 9, 9, 9, 5, 7, 6, 8])).toBe(7);
    expect(sustainedMs([1, 2, 3, 4, 5, 6])).toBe(5);
  });

  it("does not answer from a run too short to say", () => {
    expect(sustainedMs([])).toBeNull();
    expect(sustainedMs([12, 12, 12, 12, 12])).toBeNull();
  });

  it("leaves the run it was given as it was", () => {
    const run = [9, 3, 7, 1, 8, 2, 6];
    sustainedMs(run);
    expect(run).toEqual([9, 3, 7, 1, 8, 2, 6]);
  });

  it("has enough frames in both kinds of run to read past the card waking", () => {
    expect(START_FRAMES).toBeGreaterThanOrEqual(12);
    expect(PROBE_FRAMES).toBeGreaterThanOrEqual(START_FRAMES);
  });
});

describe("startVerdict: when a level has been measured enough on opening", () => {
  it("settles at once on a run inside the budget, however the runs before read", () => {
    expect(startVerdict([FRAME_BUDGET_MS])).toBe("fits");
    expect(startVerdict([30, 22, 13.9])).toBe("fits");
  });

  it("gives a level over the budget another run while each is a tenth better than the last", () => {
    expect(startVerdict([])).toBe("again");
    expect(startVerdict([15.6])).toBe("again");
    // Measured on opening at a level that then held 6 ms: 15.6, and falling.
    expect(startVerdict([15.6, 12])).toBe("fits");
    expect(startVerdict([40, 30])).toBe("again");
    expect(startVerdict([40, 30, 24, 20])).toBe("again");
  });

  it("calls a level far over the budget over on its first run, so a slow machine is not kept waiting", () => {
    const hopeless = FRAME_BUDGET_MS * PROBE_OVER * START_HOPELESS;
    expect(startVerdict([hopeless + 1])).toBe("over");
    expect(startVerdict([170])).toBe("over");
    // The worst first run measured for a level that fits read 29.3 ms: that one gets its second run.
    expect(startVerdict([29.3])).toBe("again");
    expect(startVerdict([hopeless])).toBe("again");
  });

  it("calls it over when the reading has stopped falling, or after the last run allowed", () => {
    expect(startVerdict([25, 24])).toBe("over");
    expect(startVerdict([40, 30, 29])).toBe("over");
    const falling = Array.from({ length: START_RUNS }, (_, i) => 50 * 0.85 ** i);
    expect(falling[falling.length - 1]).toBeGreaterThan(FRAME_BUDGET_MS * PROBE_OVER);
    expect(startVerdict(falling.slice(0, START_RUNS - 1))).toBe("again");
    expect(startVerdict(falling)).toBe("over");
  });

  it("keeps a level whose best run was over by less than the quarter the running measure allows", () => {
    // Measured on opening, on a town with every ring open, at a level that then held 10 ms.
    expect(startVerdict([15.1, 15.7])).toBe("fits");
    expect(startVerdict([17, 15.2, 14.6])).toBe("fits");
    // The best run counts, not the last: the last may have had the page's loading in it.
    expect(startVerdict([16, 30])).toBe("fits");
    const edge = FRAME_BUDGET_MS * PROBE_OVER;
    expect(startVerdict([edge, edge])).toBe("fits");
    expect(startVerdict([edge + 0.1, edge + 0.1])).toBe("over");
  });
});

describe("probeDelay: when the town measures again while it runs", () => {
  it("measures a level three times in its first quarter of a minute, then every half minute", () => {
    expect([0, 1, 2].map(probeDelay)).toEqual([PROBE_SOON_MS, PROBE_SOON_MS, PROBE_SOON_MS]);
    expect([3, 4, 50].map(probeDelay)).toEqual([PROBE_EVERY_MS, PROBE_EVERY_MS, PROBE_EVERY_MS]);
    // So a level the opening measure kept on the benefit of the doubt is stepped down within 15 s.
    expect(PROBE_SOON_MS * PROBES_TO_STEP).toBeLessThanOrEqual(15_000);
    expect(PROBE_EVERY_MS).toBe(30_000);
  });
});

describe("afterProbe: stepping down while the town runs (T17, decision 465)", () => {
  const over = FRAME_BUDGET_MS * PROBE_OVER + 0.1;
  const fits = FRAME_BUDGET_MS * PROBE_OVER;

  /** Feed measurements one after another, as the town does, and say where it ends. */
  function run(costs: number[], from: Quality, automatic = true): { quality: Quality; over: number } {
    let quality = from;
    let count = 0;
    for (const ms of costs) {
      const next = afterProbe(count, ms, quality, automatic);
      count = next.over;
      if (next.lower) quality = next.lower;
    }
    return { quality, over: count };
  }

  it("steps down one level after three in a row over the budget by a quarter", () => {
    expect(PROBES_TO_STEP).toBe(3);
    expect(run([over, over], "high")).toEqual({ quality: "high", over: 2 });
    expect(run([over, over, over], "high")).toEqual({ quality: "medium", over: 0 });
  });

  it("starts the count again at the new level, so two levels take six measurements", () => {
    expect(run([over, over, over, over, over], "high").quality).toBe("medium");
    expect(run([over, over, over, over, over, over], "high").quality).toBe("low");
  });

  it("forgets a busy moment: one measurement that fits clears the count", () => {
    expect(run([over, over, fits, over, over], "high")).toEqual({ quality: "high", over: 2 });
  });

  it("counts a frame over the budget but inside the quarter as fitting", () => {
    expect(afterProbe(2, FRAME_BUDGET_MS + 1, "high", true)).toEqual({ over: 0, lower: null });
  });

  it("never steps up, however cheap the frames become", () => {
    expect(run([over, over, over, 1, 1, 1, 1, 1, 1], "high").quality).toBe("medium");
    for (const quality of ["high", "medium", "low"] as const)
      expect(afterProbe(0, 0.5, quality, true).lower).toBeNull();
  });

  it("leaves a level picked by hand alone", () => {
    expect(run([99, 99, 99, 99, 99, 99], "high", false)).toEqual({ quality: "high", over: 0 });
  });

  it("does nothing at the lowest level: only the measure on opening sends a town to the 2D map", () => {
    expect(run([99, 99, 99, 99, 99, 99], "low")).toEqual({ quality: "low", over: 0 });
  });
});

/** A stand-in for a WebGL 2 context: queries answer when the test says the card has finished them. */
function fakeContext(hasTimer = true) {
  const state = {
    made: 0,
    deleted: [] as number[],
    begun: [] as number[],
    ended: 0,
    /** Query id to nanoseconds, for the ones the card has answered. */
    answered: new Map<number, number>(),
    disjoint: false,
  };
  const gl: TimerContext = {
    QUERY_RESULT: 1,
    QUERY_RESULT_AVAILABLE: 2,
    getExtension: (name) =>
      hasTimer && name === "EXT_disjoint_timer_query_webgl2"
        ? { TIME_ELAPSED_EXT: 10, GPU_DISJOINT_EXT: 11 }
        : null,
    createQuery: () => ++state.made,
    deleteQuery: (q) => void state.deleted.push(q as number),
    beginQuery: (_target, q) => void state.begun.push(q as number),
    endQuery: () => void state.ended++,
    getQueryParameter: (q, name) =>
      name === 2 ? state.answered.has(q as number) : state.answered.get(q as number),
    getParameter: (name) => (name === 11 ? state.disjoint : null),
  };
  return { gl, state };
}

describe("pictureFor: Full picked by hand (decisions 449, 471)", () => {
  it("draws four samples a pixel, and two on a screen of two pixels or more to the CSS pixel", () => {
    expect(pictureFor("high", true, 1)).toMatchObject({ edges: "msaa", samples: 4 });
    expect(pictureFor("high", true, 1.5)).toMatchObject({ edges: "msaa", samples: 4 });
    expect(pictureFor("high", true, DENSE_SCREEN)).toMatchObject({ edges: "msaa", samples: 2 });
    expect(pictureFor("high", true, 3)).toMatchObject({ edges: "msaa", samples: 2 });
  });
  it("leaves Automatic's levels, and the lower levels by hand, as the table has them", () => {
    for (const quality of ["high", "medium", "low"] as const)
      for (const density of [1, 1.5, 2, 3])
        expect(pictureFor(quality, false, density)).toEqual(PICTURES[quality]);
    expect(pictureFor("medium", true, 2)).toEqual(PICTURES.medium);
    expect(pictureFor("low", true, 2)).toEqual(PICTURES.low);
  });
});

describe("FrameTimer: a frame's cost from the card's own timer", () => {
  it("is null where the browser has no timer, so the town falls back to the pixel read", () => {
    expect(FrameTimer.for(fakeContext(false).gl)).toBeNull();
  });

  it("gives each frame's milliseconds once the card has answered, oldest first, and no sooner", () => {
    const { gl, state } = fakeContext();
    const timer = FrameTimer.for(gl);
    if (!timer) throw new Error("no timer");
    for (let i = 0; i < 3; i++) {
      timer.begin();
      timer.end();
    }
    expect(timer.pending).toBe(3);
    expect(timer.read()).toEqual([]);
    // The card answers the second before the first: nothing is given out of order.
    state.answered.set(2, 9_000_000);
    expect(timer.read()).toEqual([]);
    state.answered.set(1, 12_500_000);
    expect(timer.read()).toEqual([12.5, 9]);
    expect(timer.pending).toBe(1);
    state.answered.set(3, 8_000_000);
    expect(timer.read()).toEqual([8]);
    expect(timer.read()).toEqual([]);
    // Every answered query is freed.
    expect(state.deleted).toEqual([1, 2, 3]);
  });

  it("times one frame at a time: a second begin before the end opens nothing", () => {
    const { gl, state } = fakeContext();
    const timer = FrameTimer.for(gl);
    if (!timer) throw new Error("no timer");
    timer.begin();
    timer.begin();
    timer.end();
    timer.end();
    expect(state.begun).toEqual([1]);
    expect(state.ended).toBe(1);
    expect(timer.pending).toBe(1);
  });

  it("drops frames timed across a break in the card's clock", () => {
    const { gl, state } = fakeContext();
    const timer = FrameTimer.for(gl);
    if (!timer) throw new Error("no timer");
    timer.begin();
    timer.end();
    state.answered.set(1, 500_000_000);
    state.disjoint = true;
    expect(timer.read()).toEqual([]);
    expect(timer.pending).toBe(0);
    state.disjoint = false;
    timer.begin();
    timer.end();
    state.answered.set(2, 7_000_000);
    expect(timer.read()).toEqual([7]);
  });

  it("gives up on what is waiting when cleared, an open frame included, and holds no more than it should", () => {
    const { gl, state } = fakeContext();
    const timer = FrameTimer.for(gl);
    if (!timer) throw new Error("no timer");
    timer.begin();
    timer.end();
    timer.begin();
    timer.clear();
    expect(timer.pending).toBe(0);
    expect(state.deleted.sort()).toEqual([1, 2]);
    expect(state.ended).toBe(2);
    // A card that never answers: the oldest frames are let go.
    for (let i = 0; i < 200; i++) {
      timer.begin();
      timer.end();
    }
    expect(timer.pending).toBeLessThanOrEqual(96);
  });
});
