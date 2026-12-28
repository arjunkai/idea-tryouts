import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { addGuard, answerLeave, askToLeave, resetUnsaved, unlessAsking } from "../unsaved";
import { usePressBeside } from "./backdrop";
import { ownPress } from "./saving";
import { useForOneRound } from "./unsaved";

describe("a box that is saved as it is left", () => {
  beforeEach(() => resetUnsaved());
  it("isn't saved by the question that takes the cursor out of it, so that Discard has something to discard", async () => {
    let saves = 0;
    const save = (): void => {
      saves += 1;
    };
    unlessAsking(save);
    expect(saves).toBe(1);
    let words = "I keep bees";
    const guard = {
      dirty: () => words !== "",
      save: async () => true,
      what: "x",
      discard: () => {
        words = "";
      },
    };
    addGuard(guard);
    const left = askToLeave([guard]);
    unlessAsking(save);
    expect(saves).toBe(1);
    await answerLeave("discard");
    expect(await left).toBe(true);
    expect(words).toBe("");
    unlessAsking(save);
    expect(saves).toBe(2);
  });
});

describe("a press beside a box", () => {
  it("closes it, and one that begins inside and ends outside doesn't", () => {
    let closed = 0;
    let on: ReturnType<typeof usePressBeside> | null = null;
    renderToStaticMarkup(
      createElement(() => {
        on = usePressBeside(() => {
          closed += 1;
        });
        return null;
      }),
    );
    const { onPointerDown, onClick } = on as unknown as ReturnType<typeof usePressBeside>;
    const box = { getBoundingClientRect: () => ({ left: 100, top: 100, right: 500, bottom: 300 }) };
    const inside = {};
    type At = { on: object; x: number; y: number };
    const press = (from: At, to: At): void => {
      onPointerDown({ target: from.on, currentTarget: box, clientX: from.x, clientY: from.y } as never);
      onClick({ target: to.on, currentTarget: box, clientX: to.x, clientY: to.y } as never);
    };
    const words = { on: inside, x: 200, y: 200 };
    const edge = { on: box, x: 104, y: 104 };
    const beside = { on: box, x: 40, y: 200 };
    // Words picked with the mouse, let go outside: the browser calls that a click on the box itself.
    press(words, beside);
    press(words, words);
    // Its own padding is the box as well.
    press(edge, edge);
    expect(closed).toBe(0);
    press(beside, beside);
    expect(closed).toBe(1);
  });
});

describe("the mark that saves an idea", () => {
  it("takes the second half of a double press for what it is, and the next idea's own press for its own", () => {
    expect(ownPress("a", 1000)).toBe(true);
    expect(ownPress("a", 1180)).toBe(false);
    expect(ownPress("b", 1200)).toBe(true);
    expect(ownPress("a", 2000)).toBe(true);
  });
});

describe("what is set for one round (42)", () => {
  it("is over once that round has started, whoever rested in it too", () => {
    const held = new Map([
      ["kept.briefs.resting", "bea-okonkwo,june-castellanos"],
      ["kept.briefs.runs", "3"],
      ["kept.briefs.outside", "off"],
      ["kept.board.text", "bees"],
    ]);
    vi.stubGlobal("sessionStorage", {
      getItem: (k: string) => held.get(k) ?? null,
      setItem: (k: string, v: string) => void held.set(k, v),
      removeItem: (k: string) => void held.delete(k),
    });
    let once: ReturnType<typeof useForOneRound> | null = null;
    renderToStaticMarkup(
      createElement(() => {
        once = useForOneRound();
        return null;
      }),
    );
    const kept = once as unknown as ReturnType<typeof useForOneRound>;
    expect([kept.resting, kept.runs, kept.outside]).toEqual(["bea-okonkwo,june-castellanos", "3", "off"]);
    kept.over();
    expect([...held].filter(([, v]) => v !== "")).toEqual([["kept.board.text", "bees"]]);
    vi.unstubAllGlobals();
  });
});
