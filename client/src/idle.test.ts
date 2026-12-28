import { initialState } from "@agent-city/shared";
import { describe, expect, it } from "vitest";
import { IDLE_WATCH_MS, type IdleCheck, idleWatchDue, idleWatchEnd, movedEnough, townBusy } from "./idle";

const quiet: IdleCheck = {
  now: IDLE_WATCH_MS + 1_000,
  lastInput: 0,
  lastWork: 0,
  enabled: true,
  still: false,
  visible: true,
  ready: true,
  covered: false,
  watching: false,
  busy: false,
};

describe("watch mode when nobody is there (decision 250)", () => {
  it("starts after two quiet minutes, counted from the later of the last input and the end of the last work", () => {
    expect(idleWatchDue(quiet)).toBe(true);
    expect(idleWatchDue({ ...quiet, lastInput: 5_000 })).toBe(false);
    expect(idleWatchDue({ ...quiet, lastWork: 5_000 })).toBe(false);
  });

  it("never starts with the switch off, under Still view, off screen, before the town is drawn, over a sheet, or twice", () => {
    for (const blocked of [
      { enabled: false },
      { still: true },
      { visible: false },
      { ready: false },
      { covered: true },
      { watching: true },
      { busy: true },
    ])
      expect(idleWatchDue({ ...quiet, ...blocked })).toBe(false);
  });

  it("counts the town busy while a round runs, rounds are queued, evidence runs or a call is out", () => {
    const state = initialState();
    expect(townBusy(state)).toBe(false);
    state.autoplay.on = true;
    expect(townBusy(state)).toBe(true);
    state.autoplay.on = false;
    state.evidenceRun = { ideaIds: ["i1"], stages: ["A"], startedAt: 0 };
    expect(townBusy(state)).toBe(true);
  });

  it("takes a small knock of the mouse for nobody there", () => {
    expect(movedEnough(2, 2)).toBe(false);
    expect(movedEnough(4, 0)).toBe(true);
  });
});

describe("idleWatchEnd: what an input does to a watch the town started by itself (decision 468)", () => {
  it("hands the camera over where it stands to a drag, the wheel and a camera key", () => {
    expect(idleWatchEnd({ kind: "move", far: true, pressed: true })).toBe("take");
    expect(idleWatchEnd({ kind: "wheel" })).toBe("take");
    expect(idleWatchEnd({ kind: "key", camera: true })).toBe("take");
  });

  it("flies back to the view that was left on a move of the pointer, a click and any other key", () => {
    expect(idleWatchEnd({ kind: "move", far: true, pressed: false })).toBe("back");
    expect(idleWatchEnd({ kind: "release", dragged: false })).toBe("back");
    expect(idleWatchEnd({ kind: "key", camera: false })).toBe("back");
  });

  it("leaves the watch alone for a knock of the mouse, and does nothing twice for one drag", () => {
    expect(idleWatchEnd({ kind: "move", far: false, pressed: false })).toBeNull();
    // A press that has not moved yet may still be a click.
    expect(idleWatchEnd({ kind: "move", far: false, pressed: true })).toBeNull();
    // Letting go after a drag: the drag already took the camera.
    expect(idleWatchEnd({ kind: "release", dragged: true })).toBeNull();
  });

  it("never throws a press away: someone coming back who drags at once is panning at once", () => {
    // The whole of a first drag, as the page feeds it: press, two moves, release.
    const seen = [
      idleWatchEnd({ kind: "move", far: false, pressed: true }),
      idleWatchEnd({ kind: "move", far: true, pressed: true }),
      idleWatchEnd({ kind: "release", dragged: true }),
    ];
    expect(seen).toEqual([null, "take", null]);
  });
});
